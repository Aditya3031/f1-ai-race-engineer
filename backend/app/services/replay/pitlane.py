"""Pit entry and exit.

F1's feed snaps a car to the racing line or to the pit lane, whichever it thinks
fits, and changes its mind late: at Spa cars appear 20 m into the final corner,
then jump sideways and backwards into the pit lane. ``mapped_lane`` finds the real
lane on the map, junction to junction, and ``drive`` moves a car along it using its
own recorded speed, pinned to the samples taken once it is clearly in the lane.
"""
from __future__ import annotations

import heapq

import numpy as np

STEP = 2.0
LEAD_M = 170.0   # racing line kept at each end of a route


def _resample(p: np.ndarray, step: float = STEP) -> np.ndarray:
    d = np.concatenate([[0], np.cumsum(np.hypot(*np.diff(p, axis=0).T))])
    s = np.linspace(0, d[-1], max(2, int(round(d[-1] / step)) + 1))
    return np.c_[np.interp(s, d, p[:, 0]), np.interp(s, d, p[:, 1])]


def _smooth(p: np.ndarray, r: int) -> np.ndarray:
    """Moving average that keeps the ends in place."""
    q = np.concatenate([2 * p[0] - p[r:0:-1], p, 2 * p[-1] - p[-2:-r - 2:-1]])
    k = np.hanning(2 * r + 3)[1:-1]
    k /= k.sum()
    return np.c_[np.convolve(q[:, 0], k, "valid"), np.convolve(q[:, 1], k, "valid")]


def nearest(path: np.ndarray, pts: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    d = np.hypot(path[None, :, 0] - pts[:, 0, None], path[None, :, 1] - pts[:, 1, None])
    i = d.argmin(1)
    return i, d[np.arange(len(pts)), i]


def mapped_lane(raceways: list[np.ndarray], centre: np.ndarray, measured: np.ndarray) -> np.ndarray | None:
    """Pit lane from leaving the track to rejoining it, following mapped raceways.

    ``measured`` is the lane as the feed shows it: right in the middle, wrong at
    both ends. It decides which mapped way is the pit lane.
    """
    core = measured[len(measured) // 8: -len(measured) // 8]
    nodes: dict[tuple[int, int], int] = {}
    xy: list[np.ndarray] = []
    edges: dict[int, list[tuple[int, float]]] = {}

    def node(p):
        key = (int(round(p[0] * 5)), int(round(p[1] * 5)))
        if key not in nodes:
            nodes[key] = len(xy)
            xy.append(np.array(p, float))
        return nodes[key]

    for way in raceways:
        dense = [way[0]]
        for a, b in zip(way, way[1:]):
            m = max(1, int(np.hypot(*(b - a)) // 8))
            dense += [a + (b - a) * (k + 1) / m for k in range(m)]
        for a, b in zip(dense, dense[1:]):
            i, j = node(a), node(b)
            if i == j:
                continue
            L = float(np.hypot(*(xy[i] - xy[j])))
            mid = ((xy[i] + xy[j]) / 2)[None]
            cost = L * (0.15 if nearest(core, mid)[1][0] < 6 else 1.0)
            edges.setdefault(i, []).append((j, cost))
            edges.setdefault(j, []).append((i, cost))
    if not xy:
        return None
    pts = np.array(xy)
    ci, cd = nearest(centre, pts)
    n = len(centre)
    step = float(np.hypot(*(centre[1] - centre[0])))
    ends = nearest(centre, measured[[0, -1]])[0]

    def anchor(i, off):
        want = (i + int(off / step)) % n
        gap = np.abs((ci - want + n // 2) % n - n // 2) * step + cd * 4
        k = int(gap.argmin())
        return k if gap[k] < 80 else None

    a, b = anchor(ends[0], -160), anchor(ends[1], 260)
    if a is None or b is None:
        return None
    dist, back, heap = {a: 0.0}, {}, [(0.0, a)]
    while heap:
        d, i = heapq.heappop(heap)
        if i == b:
            break
        if d > dist.get(i, np.inf):
            continue
        for j, c in edges.get(i, []):
            if d + c < dist.get(j, np.inf):
                dist[j], back[j] = d + c, i
                heapq.heappush(heap, (d + c, j))
    if b not in back:
        return None
    route = [b]
    while route[-1] != a:
        route.append(back[route[-1]])
    p = _resample(pts[route[::-1]])
    # keep only the part away from the track
    _, off = nearest(centre, p)
    core_i = nearest(p, core)[0]
    lo, hi = int(core_i.min()), int(core_i.max())
    if hi - lo < 60 or np.median(nearest(p, core)[1]) > 6:
        return None
    while lo > 0 and off[lo] > 2.0:
        lo -= 1
    while hi < len(p) - 1 and off[hi] > 2.0:
        hi += 1
    p = p[lo:hi + 1]
    # the feed's own line is the better survey once the car is properly in the lane
    k, d = nearest(core, p)
    inner = (k > 0) & (k < len(core) - 1) & (d < 6)
    w = np.convolve(inner.astype(float), np.ones(21) / 21, "same")
    w = np.clip(w * 2 - 1, 0, 1)[:, None]
    return _resample(_smooth(_resample(p * (1 - w) + core[k] * w), 5))


def route(line: np.ndarray, lane: np.ndarray) -> tuple[np.ndarray, float, float]:
    """Racing line, pit lane, racing line as one path; and where the lane starts and ends on it."""
    n = len(line)
    m = int(LEAD_M / float(np.hypot(*(line[1] - line[0]))))
    i, j = nearest(line, lane[[0, -1]])[0]
    before = line[np.arange(i - m, i - 8) % n]
    after = line[np.arange(j + 8, j + m) % n]
    p = _resample(np.concatenate([before, lane, after]))
    s = nearest(p, lane[[0, -1]])[0]
    return _smooth(p, 7), s[0] * STEP, s[1] * STEP


def drive(t: np.ndarray, x: np.ndarray, y: np.ndarray, v: np.ndarray, t_pos: np.ndarray, px: np.ndarray, py: np.ndarray,
          way: tuple[np.ndarray, float, float], line: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Replace each pass through the pit lane with travel along ``way``.

    Returns x, y and a mask of the moments whose place comes from speed alone.
    """
    path, s_in, s_out = way
    x, y, guess = x.copy(), y.copy(), np.zeros(len(t), bool)
    ok = np.isfinite(px) & np.isfinite(py)
    tp, pts = t_pos[ok], np.c_[px[ok], py[ok]]
    if len(tp) < 8:
        return x, y, guess
    i, d = nearest(path, pts)
    s = i * STEP
    clear = nearest(line, pts)[1] > 6.0
    inside = (d < 4.0) & clear & (s > s_in + 35) & (s < s_out - 25)
    if not inside.any():
        return x, y, guess
    trip = np.concatenate([[0], np.cumsum((v[1:] + v[:-1]) / 2 * np.diff(t))])
    hits = np.flatnonzero(inside)
    for run in np.split(hits, np.flatnonzero(np.diff(tp[hits]) > 12) + 1):
        if len(run) < 5 or np.ptp(s[run]) < 40 and t[0] + 14 < tp[run[0]] and tp[run[-1]] < t[-1] - 14:
            continue
        lead = s[run] - np.interp(tp[run], t, trip)
        # recorded place minus distance driven: nearly constant, so smooth it hard
        lead = np.array([np.median(lead[max(0, k - 6):k + 7]) for k in range(len(lead))])
        lead = np.convolve(np.pad(lead, 6, mode="edge"), np.ones(13) / 13, "valid")
        along = trip + np.interp(t, tp[run], lead)
        along = np.maximum.accumulate(along)
        a, b = tp[run[0]], tp[run[-1]]
        top = (len(path) - 1) * STEP
        use = (along > 25) & (along < top - 25) & (t > a - 25) & (t < b + 25)
        # ease on and off while both descriptions are still on the racing line
        w = np.clip((along - 30) / 70, 0, 1) * np.clip((top - 30 - along) / 70, 0, 1) * use
        w = w * w * (3 - 2 * w)
        k = np.arange(len(path)) * STEP
        rx, ry = np.interp(along, k, path[:, 0]), np.interp(along, k, path[:, 1])
        x, y = x * (1 - w) + rx * w, y * (1 - w) + ry * w
        guess |= (w > 0.5) & ((t < a) | (t > b)) & (along > s_in) & (along < s_out)
    return x, y, guess


def boxes(stops: dict[str, list[float]], tol: float = 4.5) -> list[list]:
    """Each team's pit box, from where its cars came to rest: [team, metres along the lane, stops that agree].

    Boxes are evenly spaced with one per team, so the spacing and order that match
    the most stops win. That matters when cars queue in the lane (red flags, both
    cars at once): a queue does not fit the pattern. A team that never stopped gets
    a slot nobody else took, with 0 stops.
    """
    from scipy.optimize import linear_sum_assignment

    teams = [t for t, v in stops.items() if v] + [t for t, v in stops.items() if not v]
    every = np.concatenate([np.asarray(v, float) for v in stops.values()] or [np.zeros(0)])
    n = len(teams)
    if n < 2 or len(every) < n:
        return []
    best, fit = -1.0, None
    for gap in np.arange(20, 36, 0.5):
        for start in np.arange(every.min() - gap, every.max() - gap * (n - 2) + 1, 1.0):
            slot = start + gap * np.arange(n)
            near = np.array([[np.maximum(0, 1 - np.abs(np.asarray(stops[t]) - x) / tol).sum() if stops[t] else 0.0 for x in slot] for t in teams])
            r, c = linear_sum_assignment(-near)
            score = float(near[r, c].sum()) + 0.5 * int((near[r, c] > 0).sum())
            if score > best:
                best, fit = score, (slot, c)
    if fit is None:
        return []
    out = []
    for t, k in zip(teams, fit[1]):
        agree = [x for x in stops[t] if abs(x - fit[0][k]) < tol]
        out.append([t, round(float(np.median(agree)) if agree else float(fit[0][k]), 1), len(agree)])
    return sorted(out, key=lambda b: b[1])
