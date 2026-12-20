"""Geometry for the 3D circuit lab: centreline, projection, corners.

Pure numpy over plain arrays, so every function is unit-tested offline.

Where the numbers come from:
- F1's car position feed (FastF1 / OpenF1) gives x, y, z in decimetres at
  about 4 Hz, accurate to roughly a metre. The centreline is the session's
  fastest lap, resampled every few metres and lightly smoothed. Elevation is
  the same lap's z, smoothed harder because z is the noisiest axis.
- Each driver sample is then *projected* onto that centreline. That gives
  `s` (metres along the lap, identical meaning for every driver, so speeds can
  be compared "at the same place on track") and `lat` (metres left (+) or
  right (-) of the reference line, which is what a racing line comparison is).

Everything is in metres in a local frame: x east-ish, y north-ish, z up,
centred on the circuit, with the lowest point of the track at z = 0.
"""
from __future__ import annotations

import numpy as np

DM_TO_M = 0.1
DRS_OPEN_MIN = 10  # F1 DRS codes: 10/12/14 = flap open; 0/1/8 = closed/eligible


# --- Centreline ----------------------------------------------------------------

def _circular_smooth(values: np.ndarray, sigma: float) -> np.ndarray:
    """Gaussian smoothing on a closed loop (wraps around the start line)."""
    if sigma <= 0:
        return values.copy()
    radius = int(np.ceil(3 * sigma))
    k = np.exp(-0.5 * (np.arange(-radius, radius + 1) / sigma) ** 2)
    k /= k.sum()
    padded = np.concatenate([values[-radius:], values, values[:radius]])
    return np.convolve(padded, k, mode="valid")


def _trim_to_one_lap(xy: np.ndarray) -> int:
    """Index where the lap closes: the point in the last 15% nearest the start."""
    n = len(xy)
    tail = max(int(n * 0.85), 1)
    d = np.hypot(*(xy[tail:] - xy[0]).T)
    return tail + int(np.argmin(d)) if len(d) else n


def build_centerline(x, y, z, step_m: float = 4.0, smooth_xy_m: float = 6.0,
                     smooth_z_m: float = 80.0) -> dict:
    """Closed, evenly spaced centreline from one lap of position samples (dm).

    Returns the points in the local metre frame plus the transform used, so
    other laps can be mapped into exactly the same frame.
    """
    pts = np.column_stack([x, y, z]).astype(float) * DM_TO_M
    pts = pts[~np.isnan(pts).any(axis=1)]
    if len(pts) < 20:
        raise ValueError("Not enough position samples to build a track")
    keep = np.concatenate([[True], np.hypot(*np.diff(pts[:, :2], axis=0).T) > 0.05])
    pts = pts[keep]
    pts = pts[: _trim_to_one_lap(pts[:, :2])]

    closed = np.vstack([pts, pts[:1]])
    seg = np.hypot(*np.diff(closed[:, :2], axis=0).T)
    cum = np.concatenate([[0.0], np.cumsum(seg)])
    length = cum[-1]
    n = max(int(round(length / step_m)), 20)
    s = np.linspace(0.0, length, n, endpoint=False)
    res = np.column_stack([np.interp(s, cum, closed[:, k]) for k in range(3)])

    sigma_xy = smooth_xy_m / (length / n)
    sigma_z = smooth_z_m / (length / n)
    res[:, 0] = _circular_smooth(res[:, 0], sigma_xy)
    res[:, 1] = _circular_smooth(res[:, 1], sigma_xy)
    res[:, 2] = _circular_smooth(res[:, 2], sigma_z)

    origin = np.array([(res[:, 0].min() + res[:, 0].max()) / 2, (res[:, 1].min() + res[:, 1].max()) / 2, res[:, 2].min()])
    res -= origin
    closed = np.vstack([res, res[:1]])
    cum = np.concatenate([[0.0], np.cumsum(np.hypot(*np.diff(closed[:, :2], axis=0).T))])
    return {
        "points": res,               # (n, 3) metres, local frame
        "s": cum[:-1],               # arc length at each point
        "length_m": float(cum[-1]),
        "origin_m": origin,          # subtract from raw (dm * 0.1) to get local
    }


def to_local(x, y, z, origin_m: np.ndarray) -> np.ndarray:
    """Raw decimetre samples -> local metre frame of a centreline."""
    return np.column_stack([x, y, z]).astype(float) * DM_TO_M - origin_m


# --- Projection ----------------------------------------------------------------

def project(center: dict, xy: np.ndarray, window: int = 120) -> tuple[np.ndarray, np.ndarray]:
    """Arc length `s` and signed lateral offset `lat` (+ = left) of each point.

    Samples come in lap order, so after the first point the search stays
    within `window` centreline segments of the previous match. That stops a
    point on one straight snapping to a parallel straight 20 m away.
    """
    a = center["points"][:, :2]
    b = np.roll(a, -1, axis=0)
    ab = b - a
    seg_len2 = (ab ** 2).sum(axis=1)
    n = len(a)
    s_out = np.full(len(xy), np.nan)
    lat_out = np.full(len(xy), np.nan)
    prev = None
    for k, p in enumerate(xy):
        if np.isnan(p).any():
            continue
        idx = np.arange(n) if prev is None else (prev + np.arange(-window, window + 1)) % n
        ap = p - a[idx]
        t = np.clip((ap * ab[idx]).sum(axis=1) / seg_len2[idx], 0.0, 1.0)
        foot = a[idx] + t[:, None] * ab[idx]
        d2 = ((p - foot) ** 2).sum(axis=1)
        j = int(np.argmin(d2))
        i = int(idx[j])
        prev = i
        seg = np.sqrt(seg_len2[i])
        s_out[k] = center["s"][i] + t[j] * seg
        cross = ab[i, 0] * (p[1] - a[i, 1]) - ab[i, 1] * (p[0] - a[i, 0])
        lat_out[k] = np.sign(cross) * np.sqrt(d2[j])
    return s_out, lat_out


def unwrap_lap_distance(s: np.ndarray, length: float) -> np.ndarray:
    """Make s increase through the lap: samples before the line read as ~0, not ~L."""
    out = s.copy()
    valid = ~np.isnan(out)
    if not valid.any():
        return out
    first = int(np.argmax(valid))
    if out[first] > length / 2:   # first sample is just before the line
        out[first] -= length
    for k in range(first + 1, len(out)):
        if np.isnan(out[k]):
            continue
        prev = out[:k][~np.isnan(out[:k])][-1]
        while out[k] - prev < -length / 2:
            out[k] += length
    return out


# --- Corners -------------------------------------------------------------------

def heading_change(center: dict, s: float, span_m: float = 40.0) -> float:
    """Signed heading change (radians, + = left turn) across s ± span."""
    pts, length = center["points"][:, :2], center["length_m"]
    n = len(pts)

    def idx(d):
        return int(round((d % length) / length * n)) % n

    def heading(i):
        p, q = pts[i], pts[(i + 1) % n]
        return np.arctan2(q[1] - p[1], q[0] - p[0])

    d = heading(idx(s + span_m)) - heading(idx(s - span_m))
    return float((d + np.pi) % (2 * np.pi) - np.pi)


def locate_corners(center: dict, corners: list[dict]) -> list[dict]:
    """Official corners (raw dm x/y) -> s along the centreline and turn direction."""
    if not corners:
        return []
    raw = np.array([[c["x"], c["y"]] for c in corners], dtype=float) * DM_TO_M - center["origin_m"][:2]
    out = []
    for c, p in zip(corners, raw):
        s, _ = project(center, p[None, :])        # global search per corner
        turn = heading_change(center, float(s[0]))
        out.append({
            "number": c["number"],
            "letter": c.get("letter", ""),
            "s_m": round(float(s[0]), 1),
            "direction": "L" if turn > 0 else "R",
            "angle_deg": round(abs(np.degrees(turn)), 1),
        })
    return sorted(out, key=lambda c: c["s_m"])


def s_at_time(t: np.ndarray, s: np.ndarray, when: float) -> float | None:
    """Lap distance a car had covered at elapsed time `when` (for sector lines)."""
    ok = ~(np.isnan(t) | np.isnan(s))
    if ok.sum() < 2 or when is None:
        return None
    return float(np.interp(when, t[ok], s[ok]))


def drs_open(values: np.ndarray) -> list[bool] | None:
    """DRS flap state per sample; None when the feed has no DRS at all (2026+)."""
    v = np.asarray(values, dtype=float)
    if np.isnan(v).all():
        return None
    return [bool(x >= DRS_OPEN_MIN) for x in np.nan_to_num(v, nan=0.0)]
