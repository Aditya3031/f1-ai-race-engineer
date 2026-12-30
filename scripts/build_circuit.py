"""Build a circuit file for the race replay from F1 position data and open map data.

    python scripts/build_circuit.py --session 9574 [--cache DIR] [--rows DIR]

What comes from where:

- racing line, pit lane and elevation: F1's position feed. Every car is snapped
  to one line in that feed, so averaging a few laps gives it to a few cm.
- track edges: TUMFTM racetrack-database widths (from satellite images) where
  the circuit is covered, else a nominal 13 m (``width_source`` says which).
- surroundings: OpenStreetMap buildings, grandstands, woods, water, roads,
  gravel, barriers.
- hills: AWS open terrain tiles, shifted to meet the measured track height.

The F1 frame has an arbitrary origin and rotation. It is located on the map by
matching the racing line's shape to the mapped roads, and the residual of that
match is stored in the file.
"""
from __future__ import annotations

import argparse
import gzip
import io
import json
import math
import sys
import time
from pathlib import Path

import numpy as np
import requests
from scipy.interpolate import CubicSpline
from scipy.ndimage import gaussian_filter1d, map_coordinates
from scipy.spatial import cKDTree

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "backend"))
from app.services import openf1  # noqa: E402
from app.services.replay import fusion, pitlane  # noqa: E402
from app.services.replay.feeds import RaceFeeds  # noqa: E402

OUT = REPO / "frontend" / "public" / "replay" / "circuits"
UA = {"User-Agent": "circuit-map-builder/1.0"}
STEP = 2.0
MARGIN = 1300.0
DEM_N = 193

# OpenF1 circuit_short_name -> (lat, lon, TUMFTM file or None)
PLACES = {
    "Spa-Francorchamps": (50.4372, 5.9714, "Spa"), "Interlagos": (-23.7036, -46.6997, "SaoPaulo"),
    "Sakhir": (26.0325, 50.5106, "Sakhir"), "Jeddah": (21.6319, 39.1044, None), "Melbourne": (-37.8497, 144.968, None),
    "Baku": (40.3725, 49.8533, None), "Miami": (25.9581, -80.2389, None), "Imola": (44.3439, 11.7167, None),
    "Monte Carlo": (43.7347, 7.4206, None), "Catalunya": (41.57, 2.2611, "Catalunya"), "Montreal": (45.5, -73.5228, "Montreal"),
    "Spielberg": (47.2197, 14.7647, "Spielberg"), "Silverstone": (52.0786, -1.0169, "Silverstone"),
    "Hungaroring": (47.5789, 19.2486, "Budapest"), "Zandvoort": (52.3888, 4.5409, None), "Monza": (45.6156, 9.2811, "Monza"),
    "Singapore": (1.2914, 103.864, None), "Suzuka": (34.8431, 136.541, "Suzuka"), "Lusail": (25.49, 51.4542, None),
    "Austin": (30.1328, -97.6411, "Austin"), "Mexico City": (19.4042, -99.0907, "MexicoCity"),
    "Las Vegas": (36.1147, -115.173, None), "Yas Marina Circuit": (24.4672, 54.6031, None),
    "Shanghai": (31.3389, 121.22, "Shanghai"), "Kuala Lumpur": (2.7608, 101.738, "Sepang"), "Madring": (40.465, -3.615, None),
}

# Usual road width in metres where no satellite survey exists: rounded published figures, the same all the way round.
WIDTH = {"Monte Carlo": 10.0, "Baku": 12.0, "Singapore": 12.0, "Jeddah": 12.0, "Melbourne": 13.0, "Miami": 13.5, "Imola": 12.0,
         "Zandvoort": 11.0, "Lusail": 12.0, "Las Vegas": 13.0, "Yas Marina Circuit": 13.5, "Madring": 12.0}

# Lined with walls that stand only for the race, so no map has them. The builder puts them this far from the white line.
STREET = {"Monte Carlo": 0.9, "Baku": 1.0, "Singapore": 1.3, "Jeddah": 1.6, "Las Vegas": 1.4, "Miami": 3.0, "Melbourne": 6.0, "Montreal": 4.0, "Madring": 3.0}

# Races through the middle of a city: what the map leaves blank there is pavement, not grass.
CITY = {"Monte Carlo", "Baku", "Singapore", "Las Vegas"}


# --- measured line ---------------------------------------------------------------

def resample(p: np.ndarray, step: float, closed: bool) -> np.ndarray:
    q = np.vstack([p, p[:1]]) if closed else p
    s = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(q[:, :2], axis=0).T))])
    n = max(int(round(s[-1] / step)), 8)
    g = np.linspace(0, s[-1], n, endpoint=not closed)
    return np.column_stack([np.interp(g, s, q[:, k]) for k in range(q.shape[1])])


def normals(p: np.ndarray, closed: bool) -> np.ndarray:
    d = (np.roll(p, -1, 0) - np.roll(p, 1, 0)) if closed else np.gradient(p, axis=0)
    d = d[:, :2] / np.maximum(np.hypot(d[:, 0], d[:, 1]), 1e-9)[:, None]
    return np.column_stack([-d[:, 1], d[:, 0]])      # points to the driver's left


def smooth(p: np.ndarray, metres: float, closed: bool) -> np.ndarray:
    return gaussian_filter1d(p, metres / STEP, axis=0, mode="wrap" if closed else "nearest")


def measured_line(feeds: RaceFeeds, windows: list[tuple[float, float]], line_times: dict) -> tuple[np.ndarray, list[np.ndarray]]:
    """The line every car is snapped to, starting at the timing line, plus pit-lane passes."""
    samples, passes, seed = [], [], None
    for t0, t1 in windows:
        pos, car = feeds.window(t0, t1)
        tau = fusion.dejitter(pos, car)
        grid = np.arange(t0, t1, 0.1)
        fused = {}
        for c in pos.cars:
            if c >= 200:
                continue
            x, y, z = (pos.column(c, k) for k in "xyz")
            samples.append(np.column_stack([x, y, z]))
            try:
                fused[c] = fusion.fuse_track(grid, tau, x, y, car.t, car.column(c, "speed"))
            except ValueError:
                continue
        if seed is None:
            best = None
            for c, tr in fused.items():
                for n, t in line_times.get(c, {}).items():
                    t2 = line_times[c].get(n + 1)
                    if n >= 2 and t2 and t0 < t < t2 < t1 - 1 and (best is None or t2 - t < best[0]):
                        best = (t2 - t, c, t, t2)
            _, c, a, b = best
            m = (grid >= a) & (grid <= b)
            seed = np.column_stack([fused[c].x[m], fused[c].y[m]])
        passes.append((grid, fused))
    line = resample(seed, STEP, True)
    pts = np.vstack(samples)
    pts = pts[np.isfinite(pts).all(1)]
    # pull the seed lap onto the mean of all samples, twice
    for width in (6.0, 2.0):
        nrm = normals(line, True)
        d, i = cKDTree(line).query(pts[:, :2])
        ok = d < width
        lat = ((pts[:, :2] - line[i]) * nrm[i]).sum(1)
        s = np.bincount(i[ok], lat[ok], len(line)), np.bincount(i[ok], minlength=len(line))
        num, den = (gaussian_filter1d(a.astype(float), 2.0, mode="wrap") for a in s)
        line = line + (num / np.maximum(den, 1e-6))[:, None] * nrm
        line = resample(smooth(line, 3.0, True), STEP, True)
    d, i = cKDTree(line).query(pts[:, :2])
    ok = d < 1.5
    zsum, cnt = np.bincount(i[ok], pts[ok, 2], len(line)), np.bincount(i[ok], minlength=len(line))
    zsum, cnt = (gaussian_filter1d(a.astype(float), 5.0, mode="wrap") for a in (zsum, cnt))
    z = zsum / np.maximum(cnt, 1e-6)
    # Where the road crosses over itself, samples of both levels fall on the same spot: take the height from either side.
    n = len(line)
    mixed = np.zeros(n, bool)
    for k, near in enumerate(cKDTree(line).query_ball_point(line, 14.0)):
        gap = np.abs(np.array(near) - k)
        mixed[k] = (np.minimum(gap, n - gap) * STEP > 80).any() and abs(np.dot(*(np.roll(line, -1, 0) - line)[[k, near[int(np.argmax(np.minimum(gap, n - gap)))]]])) < 0.9 * STEP**2
    if mixed.any() and not mixed.all():
        # the average along the road has carried the other level some way out on both sides
        mixed = np.max([np.roll(mixed, k) for k in range(-14, 15)], axis=0)
        good = np.flatnonzero(~mixed)
        z = CubicSpline(np.r_[good[-6:] - n, good, good[:6] + n], np.r_[z[good[-6:]], z[good], z[good[:6]]])(np.arange(n))
        print(f"  road crosses itself: heights bridged over {mixed.sum() * STEP:.0f} m")
    z = smooth(z, 12.0, True)
    if mixed.any():
        z = headroom(line, z)
    line = np.column_stack([line, z])
    print(f"  line {len(line) * STEP:.0f} m, residual of {ok.sum()} samples: {np.median(d[ok]):.3f} m, z range {np.ptp(line[:, 2]):.1f} m")

    # The timing line is where cars were when the official clock says they crossed it.
    tree = cKDTree(line[:, :2])
    crossed = []
    for grid, fused in passes:
        for c, tr in fused.items():
            for n, t in line_times.get(c, {}).items():
                if n >= 2 and grid[0] + 1 < t < grid[-1] - 1:
                    d, i = tree.query([np.interp(t, grid, tr.x), np.interp(t, grid, tr.y)])
                    if d < 1.5:
                        crossed.append((i + len(line) // 2) % len(line) - len(line) // 2)
    if len(crossed) >= 10:
        line = np.roll(line, -int(round(np.median(crossed))), axis=0)
        print(f"  timing line from {len(crossed)} crossings, spread {np.std(crossed) * STEP:.1f} m")
        tree = cKDTree(line[:, :2])

    pits = []
    for grid, fused in passes:
        for tr in fused.values():
            p = np.column_stack([tr.x, tr.y])
            off = tree.query(p)[0]
            away = (off > 1.0) & tr.measured
            edges = np.flatnonzero(np.diff(np.concatenate([[0], away.astype(int), [0]])))
            for a, b in zip(edges[::2], edges[1::2]):
                a, b = max(a - 3, 0), min(b + 3, len(p) - 1)
                length = np.hypot(*np.diff(p[a:b], axis=0).T).sum()
                stop = tr.v[a:b].min()
                if 200 < length < 1600 and stop < 3 and off[a] < 3 and off[b] < 3 and off[a:b].max() < 130:
                    pits.append(p[a:b])
    return line, pits


def headroom(line: np.ndarray, z: np.ndarray, need: float = 5.2) -> np.ndarray:
    """Smoothing flattens a bridge a little: give the road below it room again, half by raising one and half by lowering the other."""
    n, z = len(line), z.copy()
    pairs = [(i, j) for i, j in cKDTree(line).query_pairs(STEP * 1.1) if min(abs(i - j), n - abs(i - j)) * STEP > 80]
    if pairs:
        i, j = min(pairs, key=lambda q: np.hypot(*(line[q[0]] - line[q[1]])))
        up, low = (i, j) if z[i] > z[j] else (j, i)
        lack = need - (z[up] - z[low])
        print(f"  bridge: {z[up] - z[low]:.1f} m between the roads" + (f", opened by {lack:.1f} m" if lack > 0 else ""))
        for k, sign in ((up, 1), (low, -1)):
            d = np.abs((np.arange(n) - k + n // 2) % n - n // 2) * STEP
            z += sign * max(lack, 0) / 2 * np.exp(-((d / 45) ** 2))
    return z


def pit_line(passes: list[np.ndarray], line: np.ndarray) -> np.ndarray | None:
    if not passes:
        return None
    lengths = np.array([np.hypot(*np.diff(p, axis=0).T).sum() for p in passes])
    order = np.argsort(np.abs(lengths - np.median(lengths)))
    base = resample(gaussian_filter1d(resample(passes[order[0]], STEP, False), 3, axis=0, mode="nearest"), STEP, False)
    # height from the nearest track point
    dist, idx = cKDTree(line[:, :2]).query(base)
    print(f"  pit lane {len(base) * STEP:.0f} m from {len(passes)} stops")
    return np.column_stack([base, gaussian_filter1d(line[idx, 2], 10, mode="nearest")])


# --- locating the F1 frame -------------------------------------------------------

def rigid(a: np.ndarray, b: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    ca, cb = a.mean(0), b.mean(0)
    u, _, vt = np.linalg.svd((a - ca).T @ (b - cb))
    r = (u @ np.diag([1, np.sign(np.linalg.det(u @ vt))]) @ vt).T
    return r, cb - r @ ca


def icp(src: np.ndarray, dst: np.ndarray, r: np.ndarray, t: np.ndarray, trim: float = 0.85, rounds: int = 60):
    tree = cKDTree(dst)
    for _ in range(rounds):
        p = src @ r.T + t
        d, i = tree.query(p)
        ok = d <= np.quantile(d, trim)
        r, t = rigid(src[ok], dst[i[ok]])
    d = tree.query(src @ r.T + t)[0]
    return r, t, d


def coarse(src: np.ndarray, dst: np.ndarray, cell: float = 12.0) -> list[tuple[float, np.ndarray, np.ndarray]]:
    """Best rotations + translations by correlating rasterised outlines."""
    n = 1024
    lo = dst.mean(0) - n * cell / 2
    img = np.zeros((n, n))
    ij = ((dst - lo) / cell).astype(int)
    ij = ij[((ij >= 0) & (ij < n)).all(1)]
    img[ij[:, 0], ij[:, 1]] = 1
    f = np.fft.rfft2(np.minimum(gaussian_filter1d(gaussian_filter1d(img, 1.2, 0), 1.2, 1) * 6, 1))
    c0 = src.mean(0)
    found = []
    for deg in range(0, 360, 4):
        a = math.radians(deg)
        r = np.array([[math.cos(a), -math.sin(a)], [math.sin(a), math.cos(a)]])
        q = ((src - c0) @ r.T) / cell + n / 2
        im = np.zeros((n, n))
        qi = q.astype(int)
        qi = qi[((qi >= 0) & (qi < n)).all(1)]
        im[qi[:, 0], qi[:, 1]] = 1
        cc = np.fft.irfft2(f * np.conj(np.fft.rfft2(im)), (n, n))
        k = np.unravel_index(int(cc.argmax()), cc.shape)
        sh = np.array([(v + n // 2) % n - n // 2 for v in k], float)
        found.append((float(cc.max() / len(qi)), r, lo + (sh + n / 2) * cell - r @ c0))
    return sorted(found, key=lambda e: -e[0])[:6]


def upright(src: np.ndarray, dst: np.ndarray, reach: float = 1500.0) -> list[tuple[float, np.ndarray, np.ndarray]]:
    """Placements with north up, which is how F1 draws every circuit. Needed among city streets, where any shape fits somewhere."""
    tree, c0, g, found = cKDTree(dst), src.mean(0), np.arange(-reach, reach + 1, 30.0), []
    q0 = src[:: max(1, len(src) // 160)] - c0
    for deg in (-3, 0, 3):
        a = math.radians(deg)
        r = np.array([[math.cos(a), -math.sin(a)], [math.sin(a), math.cos(a)]])
        q = q0 @ r.T
        for dx in g:
            d = tree.query((q[None] + np.column_stack([np.full(len(g), dx), g])[:, None]).reshape(-1, 2), distance_upper_bound=30)[0].reshape(len(g), -1)
            m = np.minimum(d, 30).mean(1)
            for k in np.argsort(m)[:2]:
                found.append((float(m[k]), r, np.array([dx, g[k]]) - r @ c0))
    return sorted(found, key=lambda e: e[0])[:10]


# --- open data -------------------------------------------------------------------

class Geo:
    def __init__(self, lat: float, lon: float):
        self.lat, self.lon = lat, lon
        self.kx, self.ky = 111412.84 * math.cos(math.radians(lat)) - 93.5 * math.cos(3 * math.radians(lat)), 111132.92 - 559.82 * math.cos(2 * math.radians(lat))

    def enu(self, lat, lon) -> np.ndarray:
        return np.column_stack([(np.asarray(lon) - self.lon) * self.kx, (np.asarray(lat) - self.lat) * self.ky])

    def ll(self, e, n):
        return self.lat + np.asarray(n) / self.ky, self.lon + np.asarray(e) / self.kx


def fetch(url: str, cache: Path, name: str, **kw) -> bytes:
    path = cache / name
    if path.is_file():
        return path.read_bytes()
    for attempt in range(5):
        r = requests.request("POST" if "data" in kw else "GET", url, headers=UA, timeout=70, **kw)
        if r.status_code == 200:
            cache.mkdir(parents=True, exist_ok=True)
            path.write_bytes(r.content)
            return r.content
        if r.status_code == 404:
            raise FileNotFoundError(url)
        time.sleep(3 * (attempt + 1))
    raise RuntimeError(f"{url}: HTTP {r.status_code}")


def osm(geo: Geo, cache: Path, key: str, reach: float = 3200) -> list[dict]:
    dlat, dlon = reach / geo.ky, reach / geo.kx
    bb = f"({geo.lat - dlat:.5f},{geo.lon - dlon:.5f},{geo.lat + dlat:.5f},{geo.lon + dlon:.5f})"
    parts = ['way["highway"]["highway"!~"footway|path|steps|cycleway|proposed|construction|corridor"]', 'way["building"]', 'way["natural"]', 'way["landuse"]',
             'way["leisure"~"track|pitch|park|golf_course|stadium|sports_centre|marina"]', 'way["surface"~"gravel|sand|asphalt"]["highway"!~"."]',
             'way["barrier"~"wall|fence|guard_rail|retaining_wall|jersey_barrier"]', 'way["amenity"="parking"]', 'way["water"]', 'way["man_made"~"bridge|tower|mast"]',
             'relation["natural"]["type"="multipolygon"]', 'relation["landuse"]["type"="multipolygon"]', 'relation["building"]["type"="multipolygon"]']
    q = "[out:json][timeout:60];(" + "".join(p + bb + ";" for p in parts) + ");out tags geom;"
    raw = fetch("https://overpass-api.de/api/interpreter", cache, f"osm-{key}.json", data={"data": q})
    return json.loads(raw)["elements"]


def coast(geo: Geo, cache: Path, key: str) -> list[np.ndarray]:
    """Coastlines near the circuit in ENU metres; the sea is on the right-hand side of each."""
    dlat, dlon = 6000 / geo.ky, 6000 / geo.kx
    q = f'[out:json][timeout:60];way["natural"="coastline"]({geo.lat - dlat:.5f},{geo.lon - dlon:.5f},{geo.lat + dlat:.5f},{geo.lon + dlon:.5f});out geom;'
    els = json.loads(fetch("https://overpass-api.de/api/interpreter", cache, f"coast-{key}.json", data={"data": q}))["elements"]
    return [geo.enu([p["lat"] for p in e["geometry"]], [p["lon"] for p in e["geometry"]]) for e in els if len(e.get("geometry") or []) > 1]


def sea(shores: list[np.ndarray], mid: np.ndarray, size: float) -> tuple[list[np.ndarray], callable]:
    """Outlines of the sea, and a test for points. A place belongs to the sea if the nearest stretch of coast has it on its right."""
    from contourpy import contour_generator

    pts, nrm = [], []
    for s in shores:
        p = resample(s, 6.0, False)
        pts.append(p)
        nrm.append(gaussian_filter1d(normals(p, False), 1.0, axis=0, mode="nearest"))
    tree, nrm = cKDTree(np.vstack(pts)), np.vstack(nrm)

    def depth(p: np.ndarray) -> np.ndarray:
        d, i = tree.query(p)
        return np.where(((p - tree.data[i]) * nrm[i]).sum(1) < 0, d, -d)

    fine, far = np.arange(-size / 2, size / 2 + 1, 12.0), np.linspace(60, 9000, 14)
    ax = np.concatenate([fine[0] - far[::-1], fine, fine[-1] + far])
    gx, gy = np.meshgrid(mid[0] + ax, mid[1] + ax)
    z = depth(np.column_stack([gx.ravel(), gy.ravel()])).reshape(gx.shape)
    z[[0, -1]], z[:, [0, -1]] = -1, -1                       # closed at the far edge
    out = []
    for poly, offs in zip(*contour_generator(gx, gy, z, fill_type="OuterOffset").filled(0, 1e9)):
        ring = poly[offs[0]:offs[1]]                         # islands stand up through the water by themselves
        a = 0.5 * abs(np.dot(ring[:-1, 0], ring[1:, 1]) - np.dot(ring[1:, 0], ring[:-1, 1]))
        if a > 2500:
            out.append(simplify(ring, 1.2))
    return out, depth


def terrain(geo: Geo, cache: Path, e: np.ndarray, n: np.ndarray, zoom: int = 14) -> np.ndarray:
    """Heights at ENU points from the terrarium tile set."""
    from PIL import Image

    lat, lon = geo.ll(e, n)
    k = 2**zoom
    px = (lon + 180) / 360 * k * 256
    rad = np.radians(lat)
    py = (1 - np.log(np.tan(rad) + 1 / np.cos(rad)) / math.pi) / 2 * k * 256
    x0, x1, y0, y1 = (int(v) // 256 for v in (px.min() - 2, px.max() + 2, py.min() - 2, py.max() + 2))
    img = np.zeros(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256))
    for tx in range(x0, x1 + 1):
        for ty in range(y0, y1 + 1):
            raw = fetch(f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{zoom}/{tx}/{ty}.png", cache, f"dem-{zoom}-{tx}-{ty}.png")
            a = np.asarray(Image.open(io.BytesIO(raw)).convert("RGB"), float)
            img[(ty - y0) * 256 : (ty - y0 + 1) * 256, (tx - x0) * 256 : (tx - x0 + 1) * 256] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
    return map_coordinates(img, [py - y0 * 256 - 0.5, px - x0 * 256 - 0.5], order=1, mode="nearest")


def rings(el: dict) -> list[list[dict]]:
    """Outer rings of a way or multipolygon as lists of {lat, lon}."""
    if el["type"] == "way":
        return [el["geometry"]] if el.get("geometry") else []
    segs = [m["geometry"][:] for m in el.get("members", []) if m.get("role") == "outer" and m.get("geometry")]
    out = []
    key = lambda p: (p["lat"], p["lon"])  # noqa: E731
    while segs:
        ring = segs.pop()
        grew = True
        while grew and key(ring[0]) != key(ring[-1]):
            grew = False
            for k, s in enumerate(segs):
                if key(s[0]) == key(ring[-1]):
                    ring = ring + s[1:]
                elif key(s[-1]) == key(ring[-1]):
                    ring = ring + s[::-1][1:]
                else:
                    continue
                segs.pop(k)
                grew = True
                break
        out.append(ring)
    return out


def beside(centre: np.ndarray, reach: float = 17.0) -> tuple[np.ndarray, np.ndarray]:
    """Where another part of the lap runs alongside at the same height: how far to the left its middle is (nan: nowhere), and which station."""
    n, nrm = len(centre), normals(centre, True)
    lat, who = np.full(n, np.nan), np.full(n, -1)
    for i, near in enumerate(cKDTree(centre[:, :2]).query_ball_point(centre[:, :2], reach)):
        near = [j for j in near if min((i - j) % n, (j - i) % n) * STEP > 90 and abs(nrm[i] @ nrm[j]) > 0.9
                and (centre.shape[1] < 3 or abs(centre[i, 2] - centre[j, 2]) < 2.5)]
        if near:
            r = centre[near, :2] - centre[i, :2]
            j = int(np.argmin((r**2).sum(1)))
            lat[i], who[i] = r[j] @ nrm[i], near[j]
    return lat, who


def move_apart(centre: np.ndarray, wl: np.ndarray, wr: np.ndarray, need: float = 13.2) -> tuple[np.ndarray, np.ndarray, np.ndarray, int]:
    """Two parts of the lap on the two roadways of one avenue: room for a barrier between them. Their widths are nominal, the roadways are real."""
    centre, wl, wr = centre.copy(), wl.copy(), wr.copy()
    lat, _ = beside(centre)
    on = np.isfinite(lat)
    if on.sum() * STEP < 60:                          # a crossing, not an avenue
        return centre, wl, wr, 0
    for _ in range(10):
        push = np.where(np.isfinite(lat), -np.sign(lat) * np.clip(need - np.abs(lat), 0, None) / 2, 0.0)
        centre[:, :2] += smooth(push, 8, True)[:, None] * normals(centre, True)
        lat, _ = beside(centre)
    on = np.isfinite(lat)
    half = np.abs(np.where(on, lat, 99.0)) / 2 - 0.6
    wl = np.where(on & (lat > 0), np.minimum(wl, half), wl)
    wr = np.where(on & (lat < 0), np.minimum(wr, half), wr)
    return centre, smooth(wl, 4, True), smooth(wr, 4, True), int(on.sum())


def street_walls(centre: np.ndarray, wl: np.ndarray, wr: np.ndarray, pit: np.ndarray | None, gap: float) -> list[np.ndarray]:
    """Walls along both sides of the road, with room to run wide outside slow corners and an opening where the pit lane passes."""
    n, nrm = len(centre), normals(centre, True)
    d = np.roll(centre, -1, 0) - np.roll(centre, 1, 0)
    k = smooth(np.gradient(np.unwrap(np.arctan2(d[:, 1], d[:, 0]))) / STEP, 8, True)
    k[:12], k[-12:] = k[12], k[-12]
    tree, out = cKDTree(centre), []
    lat, who = beside(centre)
    pits = cKDTree(pit[:, :2]) if pit is not None else None
    for side, w in ((1, wl), (-1, wr)):
        # outside of a bend: the car leaves the road there, a little after the apex
        out_k = np.roll(np.clip(-side * k, 0, 0.05), 10)
        off = w + gap + smooth(gaussian_max(np.clip((out_k - 0.008) * 260, 0, min(7.0, gap * 2.6)), 6), 14, True)
        inner = np.clip(side * k, 0, None)
        off = np.minimum(off, np.where(inner > 0.004, np.maximum(w + 0.6, 0.85 / np.maximum(inner, 1e-6)), 1e9))
        shared = side * lat > 0                               # one barrier between two roadways, built once
        off = np.where(shared, np.minimum(off, np.abs(lat) / 2), off)
        p = centre + side * off[:, None] * nrm
        dist, j = tree.query(p)
        ok = dist > np.where(side > 0, wl, wr)[j] + 0.45      # another piece of road runs here
        ok &= ~(shared & (who < np.arange(n)))
        if pits is not None:
            ok &= pits.query(p)[0] > 5.6
        start = int(np.flatnonzero(~ok)[0]) if (~ok).any() else 0
        run: list[int] = []
        for i in [(start + m) % n for m in range(n + 1)] + [None]:
            if i is not None and ok[i]:
                run.append(i)
            else:
                if len(run) > 5:
                    out.append(p[run])
                run = []
    return out


def covered(centre: np.ndarray, wl: np.ndarray, wr: np.ndarray, buildings: list[dict]) -> list[list[int]]:
    """Stretches of road that run underneath a building, in metres from the finish line. Marks those buildings with `o`."""
    n, under = len(centre), np.zeros(len(centre), bool)
    for b in buildings:
        q = np.array(b["p"], float).reshape(-1, 2) / 10
        i = np.flatnonzero((centre >= q.min(0)).all(1) & (centre <= q.max(0)).all(1))
        if not len(i):
            continue
        side = normals(centre, True)[i]
        x, y = np.vstack([centre[i], centre[i] + side * (wl[i, None] + 0.6), centre[i] - side * (wr[i, None] + 0.6)]).T
        on = np.zeros(len(x), bool)
        for (ax, ay), (bx, by) in zip(q, np.roll(q, -1, 0)):
            c = (ay > y) != (by > y)
            on ^= c & (x < (bx - ax) * (y - ay) / np.where(c, by - ay, 1) + ax)
        if on.any():
            hit = i[on[:len(i)]]
            slim = 0 < len(hit) * STEP < 24                  # a footbridge or a gantry
            b["o"] = 2 if slim else 1                        # also when only a corner of it leans over the road
            if b["k"] == "grandstand" and len(hit):
                b["k"] = "building"                          # a wing over the straight, not steps beside it
            if not slim:
                under[hit] = True
    # short gaps between two buildings stay covered
    for i in np.flatnonzero(under):
        for g in range(2, 9):
            if under[(i + g) % n]:
                under[[(i + m) % n for m in range(g)]] = True
                break
    if not under.any() or under.all():
        return []
    start, out, run = int(np.flatnonzero(~under)[0]), [], None
    for m in range(n + 1):
        i = (start + m) % n
        if under[i] and run is None:
            run = i
        elif not under[i] and run is not None:
            out.append([int(run * STEP), int(i * STEP)])
            run = None
    return out


# --- assembly ----------------------------------------------------------------------

def mapped_middle(line: np.ndarray, ways: list[np.ndarray], wide: float) -> np.ndarray | None:
    """How far left of the driven line the map draws the road, metres, where the map has the circuit as a road of its own."""
    ways = [resample(w, STEP, False) for w in ways if len(w) > 1 and np.hypot(*np.diff(w, axis=0).T).sum() > 12]
    if not ways:
        return None
    pts, dirs = np.vstack(ways), np.vstack([normals(w, False) for w in ways])
    nrm, off = normals(line, True), np.full(len(line), np.nan)
    for i, near in enumerate(cKDTree(pts).query_ball_point(line[:, :2], 9.0)):
        near = [j for j in near if abs(dirs[j] @ nrm[i]) > 0.94]
        if near:
            r = pts[near] - line[i, :2]
            off[i] = (r[int(np.argmin((r**2).sum(1)))] * nrm[i]).sum()
    good = np.flatnonzero(np.isfinite(off))
    if len(good) < 0.9 * len(line):
        return None
    off = np.interp(np.arange(len(line)), good, off[good], period=len(line))
    off = np.median([np.roll(off, k) for k in range(-6, 7)], axis=0)
    return np.clip(smooth(off, 14, True), 1.6 - wide / 2, wide / 2 - 1.6)


def track_edges(line: np.ndarray, tum: str | None, cache: Path, wide: float = 13.0, ways: list[np.ndarray] = ()) -> tuple[np.ndarray, np.ndarray, np.ndarray, dict]:
    """(centre xyz, width left, width right, info) in the F1 frame."""
    if tum:
        raw = fetch(f"https://raw.githubusercontent.com/TUMFTM/racetrack-database/master/tracks/{tum}.csv", cache, f"tum-{tum}.csv")
        t = np.loadtxt(io.BytesIO(raw), delimiter=",")
        dense = resample(t, STEP, True)
        best = None
        for _, r, tr in coarse(line[::3, :2], dense[:, :2]):
            r, tr, d = icp(line[::3, :2], dense[:, :2], r, tr, trim=0.9)
            if best is None or np.median(d) < best[0]:
                best = (float(np.median(d)), r, tr, float(np.percentile(d, 95)))
        med, r, tr, p95 = best
        print(f"  TUMFTM {tum}: racing line to centreline median {med:.2f} m, p95 {p95:.2f} m")
        if med < 4 and p95 < 9:
            c = (dense[:, :2] - tr) @ r            # inverse of p = r x + t
            c = resample(np.column_stack([c, dense[:, 2], dense[:, 3]]), STEP, True)
            i = cKDTree(c[:, :2]).query(line[:40, :2])[1]
            if (np.diff(np.unwrap(i / len(c) * 2 * np.pi)) < 0).mean() > 0.5:      # opposite direction
                c = c[::-1][:, [0, 1, 3, 2]]
            start = int(cKDTree(c[:, :2]).query(line[0, :2])[1])
            c = np.roll(c, -start, axis=0)
            centre, wr, wl = smooth(c[:, :2], 4, True), smooth(c[:, 2], 12, True), smooth(c[:, 3], 12, True)
            nrm = normals(centre, True)
            d, j = cKDTree(centre).query(line[:, :2])
            lat = ((line[:, :2] - centre[j]) * nrm[j]).sum(1)
            # The recorded line must be on the road: widen where the images disagree.
            need_l, need_r = np.zeros(len(centre)), np.zeros(len(centre))
            np.maximum.at(need_l, j, lat + 1.4)
            np.maximum.at(need_r, j, -lat + 1.4)
            grow = lambda w, need: smooth(np.maximum(w, gaussian_max(need)), 10, True)  # noqa: E731
            wl2, wr2 = grow(wl, need_l), grow(wr, need_r)
            widened = float(((wl2 - wl > 0.5) | (wr2 - wr > 0.5)).mean())
            # the nearest point of the same part of the lap: under a bridge the nearest of all may be the other road
            dist, near = cKDTree(line[:, :2]).query(centre, k=24)
            gap = np.abs(near - (np.arange(len(centre)) * len(line) / len(centre))[:, None])
            z = line[near[np.arange(len(centre)), np.argmin(dist + 1e3 * (np.minimum(gap, len(line) - gap) > 120), 1)], 2]
            info = {"width_source": "satellite", "line_to_centre_median_m": round(med, 2), "widened_share": round(widened, 3)}
            return np.column_stack([centre, smooth(z, 8, True)]), wl2, wr2, info
    # No survey of the width: a road of the usual width, its middle where the map has it.
    off = mapped_middle(line, list(ways), wide)
    if off is not None:
        print(f"  middle of the road from the map, {np.percentile(np.abs(off), 90):.1f} m from the driven line (p90)")
        w = np.full(len(line), wide / 2)
        return np.column_stack([smooth(line[:, :2] + off[:, None] * normals(line, True), 6, True), line[:, 2]]), w, w.copy(), {"width_source": "nominal", "middle_source": "map"}
    # Neither: shifted so the racing line uses the width through corners.
    d = np.roll(line, -1, 0)[:, :2] - np.roll(line, 1, 0)[:, :2]
    h = np.unwrap(np.arctan2(d[:, 1], d[:, 0]))
    k = smooth(np.gradient(h) / STEP, 25, True)
    k[:20], k[-20:] = k[20], k[-20]
    shift = smooth(-np.clip(k * 260, 2.9 - wide / 2, wide / 2 - 2.9), 30, True)
    centre = line[:, :2] + shift[:, None] * normals(line, True)
    z = line[:, 2]
    w = np.full(len(line), wide / 2)
    return np.column_stack([smooth(centre, 6, True), z]), w, w.copy(), {"width_source": "nominal"}


def gaussian_max(a: np.ndarray, reach: int = 8) -> np.ndarray:
    return np.max([np.roll(a, k) for k in range(-reach, reach + 1)], axis=0)


def simplify(p: np.ndarray, tol: float) -> np.ndarray:
    """Douglas-Peucker."""
    if len(p) < 3:
        return p
    keep = np.zeros(len(p), bool)
    keep[[0, -1]] = True
    stack = [(0, len(p) - 1)]
    while stack:
        a, b = stack.pop()
        if b - a < 2:
            continue
        v = p[b] - p[a]
        w = p[a + 1 : b] - p[a]
        L = np.hypot(*v)
        d = np.abs(v[0] * w[:, 1] - v[1] * w[:, 0]) / L if L > 1e-6 else np.hypot(*w.T)
        k = int(d.argmax())
        if d[k] > tol:
            keep[a + 1 + k] = True
            stack += [(a, a + 1 + k), (a + 1 + k, b)]
    return p[keep]


def classify(tags: dict) -> tuple[str, str] | None:
    """(layer, kind) for an OSM element, or None to drop it."""
    b = tags.get("building")
    if b:
        name = (tags.get("name") or "").lower()
        if b in ("grandstand", "stadium") or "tribune" in name or "grandstand" in name or "arquibancada" in name or "stand" in name.split():
            return "buildings", "grandstand"
        if b in ("house", "residential", "detached", "farm", "church", "terrace"):
            return "buildings", "house"
        return "buildings", "building"
    if tags.get("natural") in ("wood", "scrub", "tree_row") or tags.get("landuse") == "forest":
        return "areas", "wood" if tags.get("natural") != "scrub" else "scrub"
    if tags.get("natural") == "water" or tags.get("water") or tags.get("landuse") in ("basin", "reservoir"):
        return "areas", "water"
    if tags.get("natural") in ("sand", "beach") or (tags.get("surface") in ("gravel", "sand") and not tags.get("highway")):
        return "areas", "gravel"
    if tags.get("amenity") == "parking" or (tags.get("surface") == "asphalt" and not tags.get("highway")):
        return "areas", "paved"
    if tags.get("landuse") in ("grass", "meadow", "village_green", "recreation_ground", "farmland", "orchard") or tags.get("natural") in ("grassland", "heath") or tags.get("leisure") in ("park", "pitch", "golf_course"):
        return "areas", "farmland" if tags.get("landuse") == "farmland" else "grass"
    if tags.get("landuse") in ("residential", "commercial", "industrial", "retail"):
        return "areas", "urban"
    if tags.get("barrier"):
        return "lines", "barrier"
    h = tags.get("highway")
    if h == "raceway":
        return "lines", "kart" if "kart" in (tags.get("sport") or "") else "raceway"
    if h:
        return "lines", {"motorway": "major", "trunk": "major", "primary": "major", "secondary": "major", "tertiary": "road"}.get(h, "track" if h == "track" else "minor")
    return None


def build(session: dict, cache: Path, get=None) -> dict:
    name = session["circuit_short_name"]
    lat, lon, tum = PLACES[name]
    key = str(session["circuit_key"])
    print(f"{name} (key {key}) from session {session['session_key']}")
    from app.services.replay.timing import line_crossings

    feeds = RaceFeeds.load(session, get)
    times = line_crossings(feeds.tables["laps"], feeds.clock)
    # Under a red flag the field parks in the pit lane: only normal stops show its shape.
    stops = [p for p in feeds.tables["pit"] if (p.get("lane_duration") or p.get("pit_duration") or 999) < 60]
    pit_t = np.sort(feeds.clock([p["date"] for p in stops])) if stops else np.array([])
    pit_t = pit_t[(pit_t > 200)]
    windows = [(240.0, 540.0)]
    if len(pit_t):                                    # the five minutes with the most stops
        cnt = [((pit_t >= t - 220) & (pit_t < t + 40)).sum() for t in pit_t]
        c = pit_t[int(np.argmax(cnt))]
        windows.append((float(c - 240), float(c + 60)))
    line, passes = measured_line(feeds, windows, times)
    pit = pit_line(passes, line)

    geo = Geo(lat, lon)
    elements = osm(geo, cache, key)
    roads, race = [], []
    for el in elements:
        tg = el.get("tags", {})
        if el["type"] == "way" and tg.get("highway") and el.get("geometry"):
            g = geo.enu([p["lat"] for p in el["geometry"]], [p["lon"] for p in el["geometry"]])
            (race if tg["highway"] == "raceway" else roads).append(resample(g, 4.0, False) if len(g) > 1 else g)
    best = None
    for label, sets in (("raceway", race), ("raceway + roads", race + roads)):
        if not sets:
            continue
        dst = np.vstack(sets)
        for _, r, t in upright(line[::3, :2], dst) if len(sets) > len(race) or not race else coarse(line[::3, :2], dst):
            r, t, d = icp(line[::3, :2], dst, r, t)
            if best is None or np.median(d) < best[0]:
                best = (float(np.median(d)), r, t, float(np.percentile(d, 90)), label)
        if best[0] < 4 and best[3] < 12:
            break
    med, R, T, p90, label = best
    print(f"  map match ({label}): median {med:.2f} m, p90 {p90:.2f} m, rotation {math.degrees(math.atan2(R[1, 0], R[0, 0])):.1f} deg")
    if med > 5 or p90 > 25:
        raise SystemExit(f"{name}: could not place the circuit on the map")
    return dress(name, key, geo, elements, line, pit, R, T, med, p90, race, tum, cache)


def dress(name: str, key: str, geo: Geo, elements: list[dict], line: np.ndarray, pit: np.ndarray | None, R: np.ndarray, T: np.ndarray,
          med: float, p90: float, race: list[np.ndarray], tum: str | None, cache: Path, edges: tuple | None = None, lane_known: bool = False) -> dict:
    """The circuit file: the road and everything around it. `edges` when the middle and the width of the road are known already."""
    lat, lon = geo.lat, geo.lon
    local = lambda en: (en - T) @ R  # noqa: E731  ENU -> F1 frame (metres)

    centre, wl, wr, info = edges or track_edges(line, tum, cache, WIDTH.get(name, 13.0), [local(w) for w in race])
    centre, wl, wr, moved = move_apart(centre, wl, wr) if not edges else (centre, wl, wr, 0)
    if moved:
        print(f"  two parts of the lap side by side for {moved * STEP / 2:.0f} m: moved apart, a barrier between them")
        # the driven line keeps to its own roadway
        d, j = cKDTree(centre[:, :2]).query(line[:, :2])
        same = np.round(np.arange(len(line)) * len(centre) / len(line)).astype(int) % len(centre)
        far = np.isfinite(beside(centre)[0])[same]
        nrm = normals(centre, True)
        for i in np.flatnonzero(far):
            near = [(same[i] + q) % len(centre) for q in range(-12, 13)]
            k = near[int(np.argmin(((centre[near, :2] - line[i, :2]) ** 2).sum(1)))]
            a = (line[i, :2] - centre[k, :2]) @ nrm[k]
            line[i, :2] += (np.clip(a, 1.3 - wr[k], wl[k] - 1.3) - a) * nrm[k]
    tree = cKDTree(line[:, :2])

    if pit is not None and not lane_known:
        ways = [local(geo.enu([p["lat"] for p in el["geometry"]], [p["lon"] for p in el["geometry"]]))
                for el in elements if el["type"] == "way" and el.get("tags", {}).get("highway") == "raceway" and len(el.get("geometry") or []) > 1]
        lane = pitlane.mapped_lane(ways, centre[:, :2], pit[:, :2])
        if lane is None:
            print("  pit lane: no usable map route, keeping the measured ends")
        else:
            around, height = np.vstack([line[:, :2], pit[:, :2]]), np.concatenate([line[:, 2], pit[:, 2]])
            dist, idx = cKDTree(around).query(lane, k=6)
            near = 1 / (dist + 1.0) ** 2
            pit = np.column_stack([lane, gaussian_filter1d((height[idx] * near).sum(1) / near.sum(1), 6, mode="nearest")])
            print(f"  pit lane on the map: {len(lane) * STEP:.0f} m")
    pit_tree = cKDTree(pit[:, :2]) if pit is not None else None

    # surroundings within reach of the track
    layers: dict[str, list] = {"buildings": [], "areas": [], "lines": []}
    for el in elements:
        tg = el.get("tags", {})
        c = classify(tg)
        if not c:
            continue
        layer, kind = c
        for ring in rings(el):
            if len(ring) < 2:
                continue
            p = local(geo.enu([q["lat"] for q in ring], [q["lon"] for q in ring]))
            reach = {"buildings": 900 if kind != "house" and np.ptp(p, axis=0).max() > 14 else 420, "areas": MARGIN + 400, "lines": 1100}[layer]
            if kind in ("barrier", "track", "minor"):
                reach = 450
            if tree.query(p)[0].min() > reach and layer != "areas":
                continue
            if layer == "areas" and tree.query(p)[0].min() > reach and np.ptp(p, axis=0).max() < 3000:
                continue
            p = simplify(p, 0.4 if layer == "buildings" else 1.5 if layer == "lines" else 2.5)
            if layer != "lines" and (len(p) < 4):
                continue
            item = {"k": kind, "p": np.round(p * 10).astype(int).ravel().tolist()}
            if layer == "buildings":
                if pit is not None and np.ptp(p, axis=0).max() > 70 and pit_tree.query(resample(p, 5.0, True))[0].min() < 24 and (
                    # on the pit side of the lane, not across the track
                    tree.query(resample(p, 5.0, True))[0].min() > pit_tree.query(resample(p, 5.0, True))[0].min() + 4
                ):
                    if pit_tree.query(resample(p, 5.0, True))[0].max() < 7:
                        continue                                 # a canopy on the pit wall, not garages
                    item["k"] = "pit"
                h = None
                try:
                    h = float(str(tg.get("height", "")).replace("m", "").strip() or "nan")
                    h = None if math.isnan(h) else h
                except ValueError:
                    h = None
                if h is None and tg.get("building:levels"):
                    try:
                        h = float(tg["building:levels"]) * 3.3 + 1
                    except ValueError:
                        pass
                item["h"] = round(h, 1) if h else None       # None: height not mapped
                if tg.get("name") and item["k"] == "grandstand":
                    item["n"] = tg["name"][:40]
            if layer == "lines" and tg.get("width"):
                try:
                    item["w"] = float(str(tg["width"]).split()[0])
                except ValueError:
                    pass
            if tg.get("bridge") or tg.get("tunnel"):
                item["b"] = 1 if tg.get("bridge") else -1
            layers[layer].append(item)

    tunnels = covered(centre[:, :2], wl, wr, layers["buildings"])
    if tunnels:
        print("  road under buildings:", tunnels)
    if name in STREET:
        # what the map has on or right beside the road is a kerb stone or a railing that the race removes
        road = cKDTree(centre[:, :2])
        layers["lines"] = [l for l in layers["lines"] if l["k"] != "barrier" or road.query(resample(np.array(l["p"], float).reshape(-1, 2) / 10, 4.0, False))[0].min() > float(max(wl.max(), wr.max())) + STREET[name] + 8]
        walls = street_walls(centre[:, :2], wl, wr, pit, STREET[name])
        layers["lines"] += [{"k": "barrier", "p": np.round(simplify(w, 0.12) * 10).astype(int).ravel().tolist()} for w in walls]
        layers["lines"].append({"k": "minor", "p": np.round(simplify(np.vstack([centre[:, :2], centre[:1, :2]]), 0.3) * 10).astype(int).ravel().tolist(), "w": round(float((wl + wr).max()) + 2 * STREET[name] + 7, 1)})
        print(f"  street walls: {len(walls)} runs, {sum(np.hypot(*np.diff(w, axis=0).T).sum() for w in walls):.0f} m")
        info["walls"] = "modelled"

    # terrain grid in the F1 frame
    lo = centre[:, :2].min(0) - MARGIN
    hi = centre[:, :2].max(0) + MARGIN
    size = float(max(hi - lo))
    mid = (lo + hi) / 2
    ax = np.linspace(-size / 2, size / 2, DEM_N)
    gx, gy = np.meshgrid(mid[0] + ax, mid[1] + ax)
    en = np.column_stack([gx.ravel(), gy.ravel()]) @ R.T + T
    dem = terrain(geo, cache, en[:, 0], en[:, 1]).reshape(DEM_N, DEM_N)
    en_line = line[:, :2] @ R.T + T
    diff = line[:, 2] - terrain(geo, cache, en_line[:, 0], en_line[:, 1])
    offset = float(np.median(diff))
    print(f"  terrain: track sits {offset:.1f} m from the DEM datum, spread {np.percentile(np.abs(diff - offset), 90):.1f} m (p90)")
    # Meet the measured track height near the road, fade to the DEM away from it.
    pts = np.column_stack([gx.ravel(), gy.ravel()])
    sub = line[::6]
    d2 = ((pts[:, None, :] - sub[None, :, :2]) ** 2).sum(2)
    w = 1 / (d2 + 900) ** 2
    corr = (w * (diff[::6] - offset)).sum(1) / w.sum(1)
    near = np.exp(-np.sqrt(d2.min(1)) / 260)
    height = dem.ravel() + offset + corr * near
    z0 = float(line[:, 2].min())
    if name in CITY:
        m = size / 2
        layers["areas"].append({"k": "city", "p": [int(round(v * 10)) for x, y in ((-m, -m), (m, -m), (m, m), (-m, m), (-m, -m)) for v in (mid[0] + x, mid[1] + y)]})
    level = None
    shores = coast(geo, cache, key)
    if shores and min(np.hypot(*(local(s) - mid).T).min() for s in shores) < size:
        outlines, depth = sea([local(s) for s in shores], mid, size)
        d = depth(pts)
        # the terrain model knows sea level only to a few metres; quays by the road settle it
        quay = line[depth(line[:, :2]) > -90, 2]
        level = float(np.percentile(quay, 5) - 1.6) if len(quay) else offset
        height = np.where(d > 0, np.minimum(height, level - np.clip(d * 0.25, 1.5, 9.0)), height)
        layers["areas"] += [{"k": "sea", "p": np.round(o * 10).astype(int).ravel().tolist()} for o in outlines]
        print(f"  sea: {len(outlines)} outlines, covers {100 * (d > 0).mean():.0f} % of the land grid")

    q = lambda a, f: np.round(np.asarray(a) * f).astype(int).ravel().tolist()  # noqa: E731
    out = {
        "format": 1, "key": int(key), "name": name, "lat": lat, "lon": lon,
        "north_deg": round(math.degrees(math.atan2(R[1, 0], R[0, 0])), 3),   # F1 x axis, degrees from east
        "step_m": round(float(np.hypot(*np.diff(np.vstack([centre, centre[:1]])[:, :2], axis=0).T).mean()), 4),
        "z0_m": round(z0, 2),
        "altitude_m": round(z0 - offset, 1), **({"sea_m": round(level - z0, 2)} if level is not None else {}),
        "centre_cm": q(centre[:, :2], 100), "z_cm": q(centre[:, 2] - z0, 100), "left_cm": q(wl, 100), "right_cm": q(wr, 100),
        "line_cm": q(line[:, :2], 100), "line_length_m": round(float(np.hypot(*np.diff(np.vstack([line, line[:1]])[:, :2], axis=0).T).sum()), 1),
        "pit_cm": q(pit[:, :2], 100) if pit is not None else None, "pit_z_cm": q(pit[:, 2] - z0, 100) if pit is not None else None,
        "terrain": {"n": DEM_N, "size_m": round(size, 1), "centre_m": [round(float(mid[0]), 1), round(float(mid[1]), 1)], "z_dm": q(height - z0, 10)},
        **layers, **({"tunnels": tunnels} if tunnels else {}),
        "accuracy": {"map_match_median_m": round(med, 2), "map_match_p90_m": round(p90, 2), **info},
        "credits": ["© OpenStreetMap contributors (ODbL)", "Terrain Tiles (AWS Open Data)"] + (["Track widths: TUMFTM racetrack-database (LGPL-3.0)"] if info["width_source"] == "satellite" else []),
    }
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--session", type=int, action="append", required=True, help="OpenF1 session_key of a race at the circuit")
    ap.add_argument("--cache", type=Path, default=REPO / "data" / "cache" / "circuits")
    args = ap.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    for key in args.session:
        session = openf1._get("sessions", f"session_key={key}")[0]
        data = build(session, args.cache)
        path = OUT / f"{data['key']}.json.gz"
        path.write_bytes(gzip.compress(json.dumps(data, separators=(",", ":")).encode(), 9, mtime=0))
        print(f"  wrote {path.relative_to(REPO)} ({path.stat().st_size / 1024:.0f} KB): "
              f"{len(data['buildings'])} buildings, {len(data['areas'])} areas, {len(data['lines'])} lines")


if __name__ == "__main__":
    main()
