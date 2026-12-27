"""Turn F1's noisy position feed into motion that can be played back.

Two feeds describe where a car is:

- *location*: x, y, z of every car at the same instants, ~4 Hz. Good to well
  under a metre, but the timestamps are wrong by up to ~0.15 s. At 80 m/s that
  is 12 m, so interpolating the raw feed makes cars surge and stall.
- *car data*: speed (and pedals, gear, RPM) from the car's own sensors, ~4 Hz.
  Smooth and accurate, but it says nothing about where the car is.

The reconstruction uses each for what it is good at:

1. :func:`dejitter` recovers the true sample instants. A timestamp error hits
   every car at once (they share the timestamp), so the shift that best
   reconciles all cars' travelled distance with their measured speed is the
   clock error and not something a driver did.
2. :func:`fuse_track` solves one least-squares problem per car for the path that
   passes through the measured positions, moves at the measured speed and
   crosses the timing line at the official times. The only thing added is
   smoothness between samples.

Pure numpy/scipy over plain arrays; metres, seconds, m/s.
"""
from __future__ import annotations

import warnings
from dataclasses import dataclass

import numpy as np
from scipy.linalg import solveh_banded
from scipy.ndimage import median_filter

GRID_HZ = 10.0
MAX_GAP_S = 2.0        # longer holes in the position feed are reported as estimated
MOVING_MS = 15.0       # cars slower than this say nothing about the clock


@dataclass
class Batches:
    """A feed as a (time x car) matrix; NaN where a car has no sample."""

    t: np.ndarray
    cars: list[int]
    values: dict[str, np.ndarray]

    def column(self, car: int, key: str) -> np.ndarray:
        return self.values[key][:, self.cars.index(car)]


def to_batches(t: np.ndarray, car: np.ndarray, columns: dict[str, np.ndarray]) -> Batches:
    ts, ti = np.unique(np.asarray(t, float), return_inverse=True)
    cars, ci = np.unique(np.asarray(car, int), return_inverse=True)
    values = {}
    for key, col in columns.items():
        m = np.full((len(ts), len(cars)), np.nan)
        m[ti, ci] = np.asarray(col, float)
        values[key] = m
    return Batches(ts, [int(c) for c in cars], values)


def _distance_integral(tc: np.ndarray, v: np.ndarray) -> np.ndarray:
    v = np.nan_to_num(v)
    return np.concatenate([[0.0], np.cumsum((v[1:] + v[:-1]) / 2 * np.diff(tc))])


def dejitter(pos: Batches, speed: Batches, iterations: int = 6, window: int = 25) -> np.ndarray:
    """Corrected sample instants for the shared position timestamps."""
    cars = [c for c in pos.cars if c in speed.cars]
    if len(cars) < 4 or len(pos.t) < window:
        return pos.t.copy()     # too few cars to separate clock error from driving
    x = np.stack([pos.column(c, "x") for c in cars], 1)
    y = np.stack([pos.column(c, "y") for c in cars], 1)
    travelled = np.vstack([np.zeros(len(cars)), np.cumsum(np.nan_to_num(np.hypot(np.diff(x, axis=0), np.diff(y, axis=0))), axis=0)])
    v = np.stack([speed.column(c, "speed") for c in cars], 1)
    integral = np.stack([_distance_integral(speed.t, v[:, j]) for j in range(len(cars))], 1)
    tau = pos.t.copy()
    for _ in range(iterations):
        d = np.stack([np.interp(tau, speed.t, integral[:, j]) for j in range(len(cars))], 1)
        vk = np.stack([np.interp(tau, speed.t, np.nan_to_num(v[:, j])) for j in range(len(cars))], 1)
        r = travelled - d
        r = r - median_filter(r, size=(window, 1), mode="nearest")   # slow drift is not jitter
        shift = np.where(vk > MOVING_MS, r / np.maximum(vk, 1.0), np.nan)
        with warnings.catch_warnings():
            warnings.simplefilter("ignore", RuntimeWarning)
            m = np.nanmedian(shift, axis=1)
        m[np.sum(np.isfinite(shift), axis=1) < 4] = 0.0
        tau = tau + np.clip(np.nan_to_num(m), -0.2, 0.2)
    # Samples must stay in order whatever the noise did.
    return np.maximum.accumulate(tau + np.arange(len(tau)) * 1e-6)


@dataclass
class Track:
    """One car on a uniform time grid."""

    t: np.ndarray
    x: np.ndarray
    y: np.ndarray
    v: np.ndarray            # speed along the path
    measured: np.ndarray     # False where the feed had a hole longer than MAX_GAP_S


class _Normal:
    """Banded normal equations for interleaved unknowns x0, y0, x1, y1, ..."""

    BAND = 8    # third differences reach 3 grid steps = 6 unknowns, +1 for x-y terms

    def __init__(self, n: int):
        self.n = n
        self.ab = np.zeros((self.BAND, 2 * n))    # lower form: ab[i - j, j]
        self.b = np.zeros(2 * n)

    def add(self, idx: list[np.ndarray], coef: list[np.ndarray], rhs: np.ndarray, w: np.ndarray) -> None:
        """Rows sum(coef[k] * u[idx[k]]) = rhs with weight w (vectorised over rows)."""
        for i, ci in zip(idx, coef):
            np.add.at(self.b, i, w * ci * rhs)
            for j, cj in zip(idx, coef):
                keep = i >= j
                if keep.all():
                    np.add.at(self.ab, (i - j, j), w * ci * cj)
                elif keep.any():
                    np.add.at(self.ab, ((i - j)[keep], j[keep]), (w * ci * cj)[keep])

    def solve(self) -> np.ndarray:
        self.ab[0] += 1e-9
        return solveh_banded(self.ab, self.b, lower=True)


def fuse_track(
    grid: np.ndarray,
    t_pos: np.ndarray,
    x: np.ndarray,
    y: np.ndarray,
    t_speed: np.ndarray,
    speed: np.ndarray,
    crossings: list[tuple[float, float, float, float, float]] = (),
    sigma_cross: float = 0.35,
    sigma_along: float = 0.5,
    sigma_clock: float = 0.03,
    sigma_speed: float = 0.7,
    sigma_jerk: float = 60.0,
    iterations: int = 4,
) -> Track:
    """Least-squares path of one car on ``grid`` (uniform).

    ``crossings`` are official timing-line passages ``(t, x, y, hx, hy)``: at time
    t the car's coordinate along the unit vector (hx, hy) equalled that of (x, y).
    """
    n = len(grid)
    dt = float(grid[1] - grid[0])
    ok = np.isfinite(x) & np.isfinite(y) & (t_pos >= grid[0]) & (t_pos <= grid[-1])
    tp, px, py = t_pos[ok], x[ok], y[ok]
    if len(tp) < 4:
        raise ValueError("Not enough position samples for this car")
    oks = np.isfinite(speed)
    vg = np.interp(grid, t_speed[oks], speed[oks]) if oks.sum() > 1 else None

    i0 = np.clip(((tp - grid[0]) / dt).astype(int), 0, n - 2)
    u = (tp - grid[0]) / dt - i0
    gx, gy = np.interp(grid, tp, px), np.interp(grid, tp, py)
    robust = np.ones(len(tp))
    tm = (grid[1:] + grid[:-1]) / 2
    vm = np.interp(tm, grid, vg) if vg is not None else None
    # Speed samples are ~0.25 s apart, so trust them less where speed changes fast.
    accel = np.abs(np.gradient(vg, dt)) if vg is not None else None

    for it in range(iterations):
        hx, hy = _heading(gx, gy, dt)
        eq = _Normal(n)
        # smoothness: third differences (jerk)
        k = np.arange(n - 3)
        wj = np.full(n - 3, dt / (sigma_jerk * dt**3) ** 2)
        for axis in (0, 1):
            eq.add([2 * (k + m) + axis for m in range(4)], [np.full(n - 3, c) for c in (-1.0, 3.0, -3.0, 1.0)], np.zeros(n - 3), wj)
        # positions, split along / across the direction of travel
        hxk, hyk = np.interp(tp, grid, hx), np.interp(tp, grid, hy)
        norm = np.maximum(np.hypot(hxk, hyk), 1e-9)
        hxk, hyk = hxk / norm, hyk / norm
        vk = np.interp(tp, grid, vg) if vg is not None else np.zeros(len(tp))
        for ex, ey, sigma in ((hxk, hyk, sigma_along + sigma_clock * vk), (-hyk, hxk, np.full(len(tp), sigma_cross))):
            eq.add([2 * i0, 2 * i0 + 1, 2 * i0 + 2, 2 * i0 + 3],
                   [(1 - u) * ex, (1 - u) * ey, u * ex, u * ey], px * ex + py * ey, robust / sigma**2)
        # speed along the direction of travel
        if vm is not None and it > 0:
            hxm, hym = (hx[1:] + hx[:-1]) / 2, (hy[1:] + hy[:-1]) / 2
            m = np.arange(n - 1)
            am = (accel[1:] + accel[:-1]) / 2
            wv = dt * GRID_HZ / 2.5 / (sigma_speed + 0.06 * am) ** 2
            eq.add([2 * m, 2 * m + 1, 2 * m + 2, 2 * m + 3],
                   [-hxm / dt, -hym / dt, hxm / dt, hym / dt], vm, np.full(n - 1, 1.0) * wv)
        # official line crossings
        for tc, cx, cy, chx, chy in crossings:
            if not grid[0] <= tc < grid[-1]:
                continue
            i = np.array([int((tc - grid[0]) / dt)])
            uc = (tc - grid[0]) / dt - i
            eq.add([2 * i, 2 * i + 1, 2 * i + 2, 2 * i + 3],
                   [(1 - uc) * chx, (1 - uc) * chy, uc * chx, uc * chy], np.array([cx * chx + cy * chy]), np.array([1 / 0.5**2]))
        sol = eq.solve()
        gx, gy = sol[0::2], sol[1::2]
        # down-weight position glitches (dropouts interpolated across a corner)
        rx = px - ((1 - u) * gx[i0] + u * gx[i0 + 1])
        ry = py - ((1 - u) * gy[i0] + u * gy[i0 + 1])
        cross = np.abs(-hyk * rx + hxk * ry)
        robust = 1.0 / (1.0 + (cross / (4 * sigma_cross)) ** 2)

    v = np.hypot(np.gradient(gx, dt), np.gradient(gy, dt))
    nearest = np.clip(np.searchsorted(tp, grid), 1, len(tp) - 1)
    hole = tp[nearest] - tp[nearest - 1]
    measured = (hole <= MAX_GAP_S) & (grid >= tp[0] - 0.5) & (grid <= tp[-1] + 0.5)
    return Track(grid, gx, gy, v, measured)


def _heading(x: np.ndarray, y: np.ndarray, dt: float) -> tuple[np.ndarray, np.ndarray]:
    """Unit direction of travel; held through standstills, where it is undefined."""
    vx, vy = np.gradient(x, dt), np.gradient(y, dt)
    v = np.hypot(vx, vy)
    good = np.flatnonzero(v > 1.5)
    if not len(good):
        return np.ones_like(x), np.zeros_like(x)
    pick = good[np.clip(np.searchsorted(good, np.arange(len(x))), 0, len(good) - 1)]
    prev = good[np.clip(np.searchsorted(good, np.arange(len(x)), side="right") - 1, 0, len(good) - 1)]
    pick = np.where(np.arange(len(x)) - prev >= 0, prev, pick)
    return vx[pick] / v[pick], vy[pick] / v[pick]
