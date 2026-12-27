"""Assemble a race replay: a manifest (timing, events) and motion chunks.

``manifest`` needs only the light tables. ``chunk`` reconstructs five minutes of
every car. Both are deterministic: the same feeds give the same bytes.

Vocabulary used here and in the player:

- recorded: straight from F1's timing feeds (order, gaps, laps, pit stops,
  overtakes, flags, weather, speed, pedals, gear, RPM).
- reconstructed: distance along the track over time, fused from recorded
  position, recorded speed and official line crossings.
- illustrative: anything the feeds do not contain, e.g. where across the road a
  car was. F1 snaps every car to one line, so that is never in the data.
"""
from __future__ import annotations

import gzip
import json
from functools import lru_cache
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree

from app.core.config import settings
from app.services.replay import codec, fusion, pitlane, timing
from app.services.replay.feeds import SUPPORT_CARS, RaceFeeds

CHUNK_S = 300.0
PAD_S = 12.0
LEAD_IN_S = 30.0          # grid before lights out
LEAD_OUT_S = 75.0         # after the last car takes the flag
OUT_HZ = 5.0
OVERLAP_S = 4.0       # neighbouring chunks are blended over +- this around each join
EDGE_S = 0.4          # shared samples past each end, so curves match across a join
BATTLE_GAP_S = 1.0
WET = {"INTERMEDIATE", "WET"}


class ReplayUnavailable(ValueError):
    """This race cannot be reconstructed from the available data."""


# --- circuits ---------------------------------------------------------------------

def circuits_dir() -> Path:
    return Path(settings.replay_dir) / "circuits"


@lru_cache(maxsize=4)
def circuit(key: int) -> dict:
    path = circuits_dir() / f"{key}.json.gz"
    if not path.is_file():
        raise ReplayUnavailable("The 3D circuit for this race has not been built yet")
    return json.loads(gzip.decompress(path.read_bytes()))


# --- events --------------------------------------------------------------------------

def pit_windows(feeds: RaceFeeds) -> dict[int, list[dict]]:
    """Per car: when it was in the pit lane, ``t`` being the entry.

    The feed stamps a stop when the car *leaves* the lane: against the recorded
    positions of 94 stops in three races, ``date`` falls 28-31 s after the car
    turns in and within a few seconds of it rejoining.
    """
    out: dict[int, list[dict]] = {}
    for p in feeds.tables["pit"]:
        lane = p.get("lane_duration") or p.get("pit_duration")
        t = float(feeds.clock([p["date"]])[0]) - (lane or 25.0)
        out.setdefault(p["driver_number"], []).append(
            {"t": round(t, 2), "lap": p.get("lap_number"), "lane_s": lane, "stop_s": p.get("stop_duration")}
        )
    for rows in out.values():
        rows.sort(key=lambda r: r["t"])
    return out


def track_status(feeds: RaceFeeds) -> list[list]:
    """[[t, status]] with GREEN / YELLOW / SC / VSC / RED / FINISHED."""
    out: list[list] = [[-LEAD_IN_S, "GRID"], [0.0, "GREEN"]]
    yellow: set = set()
    base = "GREEN"
    rows = sorted(feeds.tables["race_control"], key=lambda r: r["date"])
    for t, r in zip(feeds.clock([r["date"] for r in rows]), rows):
        if t < 1:
            continue
        text, flag, cat = (r.get("message") or "").upper(), (r.get("flag") or "").upper(), r.get("category")
        if cat == "SafetyCar":
            virtual = "VIRTUAL" in text or "VSC" in text
            if "DEPLOYED" in text:
                base = "VSC" if virtual else "SC"
            elif virtual and "ENDING" in text:
                base = "GREEN"
        elif flag == "RED":
            base = "RED"
        elif cat == "SessionStatus" and "STARTED" in text:
            base = "SC" if base == "SC" else "GREEN"
        elif flag in ("GREEN", "CLEAR") and r.get("scope") == "Track":
            base, yellow = "GREEN", set()
        elif flag in ("YELLOW", "DOUBLE YELLOW"):
            yellow.add(r.get("sector"))
        elif flag == "CLEAR":
            yellow.discard(r.get("sector"))
        elif flag == "CHEQUERED":
            base = "FINISHED"
        status = base if base != "GREEN" else ("YELLOW" if yellow else "GREEN")
        if status != out[-1][1]:
            out.append([round(float(t), 2), status])
        if base == "FINISHED":
            break
    return out


def status_at(status: list[list], t: float) -> str:
    cur = status[0][1]
    for ts, s in status:
        if ts > t:
            break
        cur = s
    return cur


def overtakes(feeds: RaceFeeds, pits: dict[int, list[dict]], status: list[list]) -> list[dict]:
    """Recorded passes, tagged with how they happened."""

    def pitting(car: int, t: float) -> bool:
        return any(p["t"] - 4 <= t <= p["t"] + (p["lane_s"] or 30) + 12 for p in pits.get(car, []))

    rows = feeds.tables["overtakes"]
    out = []
    for t, r in zip(feeds.clock([r["date"] for r in rows]), rows):
        a, b = r["overtaking_driver_number"], r["overtaken_driver_number"]
        kind = "track"
        if t < 25:
            kind = "start"
        elif pitting(a, t) or pitting(b, t):
            kind = "pit"
        elif status_at(status, t) in ("SC", "VSC", "RED", "FINISHED", "GRID"):
            kind = "neutral"
        out.append({"t": round(float(t), 2), "by": a, "on": b, "pos": r.get("position"), "kind": kind})
    return sorted(out, key=lambda e: e["t"])


def battles(intervals: dict[int, list[list]], positions: dict[int, list[list]], status: list[list], end: float) -> list[dict]:
    """Spells of 12 s or more in which a car ran within a second of the one ahead."""
    grid = np.arange(20.0, end, 2.0)
    cars = [c for c in intervals if len(intervals[c]) > 3]

    def sample(series, idx):
        t = np.array([p[0] for p in series])
        v = np.array([p[idx] if isinstance(p[idx], (int, float)) else np.nan for p in series], float)
        k = np.searchsorted(t, grid, side="right") - 1
        fresh = (k >= 0) & (grid - t[np.maximum(k, 0)] < 12)
        return np.where(fresh, v[np.maximum(k, 0)], np.nan)

    pos = {}
    for c in cars:
        t = np.array([p[0] for p in positions.get(c, [[0, 99]])])
        v = np.array([p[1] for p in positions.get(c, [[0, 99]])])
        pos[c] = v[np.maximum(np.searchsorted(t, grid, side="right") - 1, 0)]
    racing = np.array([status_at(status, t) in ("GREEN", "YELLOW") for t in grid])
    out = []
    for c in cars:
        gap = sample(intervals[c], 2)
        close = np.nan_to_num(gap, nan=99) < BATTLE_GAP_S
        ahead = np.full(len(grid), -1)
        for o in cars:
            ahead[(pos[o] == pos[c] - 1)] = o
        close &= (ahead >= 0) & racing
        start = None
        for k in range(len(grid) + 1):
            on = k < len(grid) and close[k] and (start is None or ahead[k] == ahead[start])
            if on and start is None:
                start = k
            elif not on and start is not None:
                if grid[k - 1] - grid[start] >= 12:
                    out.append({"t0": float(grid[start]), "t1": float(grid[k - 1]), "ahead": int(ahead[start]), "behind": c,
                                "pos": int(pos[c][start]) - 1, "min_gap": round(float(np.nanmin(gap[start:k])), 3)})
                start = k if k < len(grid) and close[k] else None
    return sorted(out, key=lambda b: b["t0"])


# --- manifest ------------------------------------------------------------------------

def _interval_series(feeds: RaceFeeds) -> dict[int, list[list]]:
    rows = feeds.tables["intervals"]
    out: dict[int, list[list]] = {}
    for t, r in zip(feeds.clock([r["date"] for r in rows]), rows):
        if not np.isfinite(t) or t < 0:
            continue
        gap, ivl = r.get("gap_to_leader"), r.get("interval")
        s = out.setdefault(r["driver_number"], [])
        if not s or s[-1][1:] != [gap, ivl]:
            s.append([round(float(t), 1), gap, ivl])
    for s in out.values():
        s.sort(key=lambda p: p[0])
    return out


def crossings(feeds: RaceFeeds) -> dict[int, dict[int, float]]:
    return timing.line_crossings(feeds.tables["laps"], feeds.clock, feeds.tables["session_result"])


def race_end(feeds: RaceFeeds, cross: dict[int, dict[int, float]]) -> float:
    return max(max(c.values()) for c in cross.values() if c) + LEAD_OUT_S


def manifest(feeds: RaceFeeds, year: int, rnd: int, event_name: str) -> dict:
    cross = crossings(feeds)
    end = race_end(feeds, cross)
    pos, _ = feeds.window(end - 2 * LEAD_OUT_S, end)
    if pos is not None and len(pos.t):
        end = min(end, float(pos.t[-1]))        # some feeds stop before the slowing-down lap is over
    pits, status = pit_windows(feeds), track_status(feeds)
    positions = timing.step_series(feeds.tables["position"], feeds.clock, "position")
    intervals = _interval_series(feeds)
    results = {r["driver_number"]: r for r in feeds.tables["session_result"]}
    laps: dict[int, list[dict]] = {}
    for lap in feeds.tables["laps"]:
        laps.setdefault(lap["driver_number"], []).append(lap)
    total = max((r.get("number_of_laps") or 0 for r in results.values()), default=0)

    drivers = []
    for d in feeds.tables["drivers"]:
        n = d["driver_number"]
        if n not in cross and n not in results:
            continue
        r = results.get(n, {})
        before = [p for t, p in positions.get(n, []) if t <= 0]
        rows = sorted(laps.get(n, []), key=lambda x: x["lap_number"])
        stints = sorted((s for s in feeds.tables["stints"] if s["driver_number"] == n and s.get("lap_start") is not None), key=lambda s: s["stint_number"])
        drivers.append({
            "number": n, "code": d.get("name_acronym") or str(n), "name": (d.get("full_name") or "").title(), "team": d.get("team_name"),
            "color": "#" + (d.get("team_colour") or "888888"),
            "grid": before[-1] if before else None, "result": r.get("position"), "laps": r.get("number_of_laps"),
            "status": "DSQ" if r.get("dsq") else "DNS" if r.get("dns") else "DNF" if r.get("dnf") else "FIN",
            "lap_start": [round(v, 3) for _, v in sorted(cross.get(n, {}).items())],
            "lap_first": min(cross[n]) if cross.get(n) else None,
            "sectors": [[x.get("duration_sector_1"), x.get("duration_sector_2"), x.get("duration_sector_3"), x.get("lap_duration")] for x in rows],
            "stints": [{"from": s["lap_start"], "to": s["lap_end"], "compound": (s.get("compound") or "UNKNOWN").upper(), "age": s.get("tyre_age_at_start") or 0} for s in stints],
            "pits": pits.get(n, []),
            "positions": [p for p in positions.get(n, []) if p[0] > -LEAD_IN_S or p is positions[n][0]],
            "gaps": intervals.get(n, []),
        })

    wt = feeds.clock([w["date"] for w in feeds.tables["weather"]])
    weather = [[round(float(t)), w.get("air_temperature"), w.get("track_temperature"), w.get("humidity"), 1 if (w.get("rainfall") or 0) > 0 else 0, w.get("wind_speed"), w.get("wind_direction")]
               for t, w in zip(wt, feeds.tables["weather"]) if t > -600]
    rc = feeds.clock([m["date"] for m in feeds.tables["race_control"]])
    messages = [{"t": round(float(t), 1), "lap": m.get("lap_number"), "flag": m.get("flag"), "category": m.get("category"), "text": m.get("message")}
                for t, m in zip(rc, feeds.tables["race_control"]) if t > -LEAD_IN_S]
    return {
        "format": 1, "year": year, "round": rnd, "event_name": event_name,
        "session_key": feeds.session["session_key"], "circuit": feeds.session["circuit_key"], "circuit_name": feeds.session["circuit_short_name"],
        "start_epoch": round(feeds.zero, 3), "t_min": -LEAD_IN_S, "t_max": round(end, 1),
        "chunk_s": CHUNK_S, "chunks": int(np.ceil((end + LEAD_IN_S) / CHUNK_S)), "total_laps": total,
        "drivers": drivers, "status": status, "pauses": pauses(status),
        "overtakes": overtakes(feeds, pits, status),
        "battles": battles(intervals, positions, status, end - LEAD_OUT_S),
        "wetness": wetness(drivers, weather, end),
        "weather": weather, "messages": messages,
        "source": "OpenF1 (F1 live timing)",
    }


def garages(man: dict, blobs: list[bytes], lane: np.ndarray) -> list[list]:
    """Team pit boxes from the finished motion: where along ``lane`` each car stood still during its stops."""
    far = np.r_[0, np.cumsum(np.hypot(*np.diff(lane, axis=0).T))]
    stops: dict[str, list[float]] = {d["team"]: [] for d in man["drivers"]}
    for head, cars in map(codec.decode, blobs):
        for d in man["drivers"]:
            a = cars.get(d["number"])
            if a is None:
                continue
            t = head["t0"] + np.arange(head["n"]) * head["dt"]
            still = np.hypot(np.gradient(a["x"]), np.gradient(a["y"])) < 0.6 * head["dt"]
            for p in d["pits"]:
                w = still & (t > p["t"] - 2) & (t < p["t"] + 45)
                if w.sum() < 3:
                    continue
                i, off = pitlane.nearest(lane, np.array([[np.median(a["x"][w]), np.median(a["y"][w])]]))
                if off[0] < 12:
                    stops[d["team"]].append(float(far[i[0]]))
    return pitlane.boxes(stops)


def pauses(status: list[list]) -> list[list[float]]:
    """Red-flag stoppages, so the player can offer to skip them."""
    return [[t, status[k + 1][0] if k + 1 < len(status) else t] for k, (t, s) in enumerate(status) if s == "RED"]


def wetness(drivers: list[dict], weather: list[list], end: float) -> list[list[float]]:
    """[[t, share of the field on wet-weather tyres, raining]] once a minute.

    No feed reports how wet the road was. What the whole field chose to run is
    the best recorded evidence, so the player scales the wet look with it.
    """
    out = []
    for t in np.arange(-LEAD_IN_S, end, 60.0):
        wet = n = 0
        for d in drivers:
            starts = d["lap_start"]
            if not starts or t > starts[-1] + 120:
                continue
            lap = int(np.searchsorted(starts, max(t, 0.01))) + (d["lap_first"] or 1) - 1
            stint = next((s for s in d["stints"] if s["from"] <= lap <= s["to"]), None)
            if stint:
                n += 1
                wet += stint["compound"] in WET
        rain = next((w[4] for w in reversed(weather) if w[0] <= t), 0)
        out.append([round(float(t)), round(wet / n, 2) if n else (out[-1][1] if out else 0), rain])
    return out


# --- motion ---------------------------------------------------------------------------

def chunk(feeds: RaceFeeds, index: int, cross: dict[int, dict[int, float]], stats: list | None = None, anchor: bool = True) -> dict[int, dict]:
    """Reconstruct five minutes of every car, plus OVERLAP_S either side for `stitch`."""
    c = circuit(feeds.session["circuit_key"])
    line = np.array(c["line_cm"], float).reshape(-1, 2) / 100
    h = line[4] - line[-4]
    h /= np.hypot(*h)
    way = pitlane.route(line, np.array(c["pit_cm"], float).reshape(-1, 2) / 100) if c.get("pit_cm") else None
    t0 = -LEAD_IN_S + index * CHUNK_S
    lo, hi = t0 - PAD_S, t0 + CHUNK_S + PAD_S
    pos, car = feeds.window(lo, hi)
    out = {}
    if pos is None or car is None:
        return out
    tau = fusion.dejitter(pos, car)
    dt = 1 / fusion.GRID_HZ
    grid = lo + np.arange(int(round((hi - lo) / dt)) + 1) * dt
    keep = slice(int(round((PAD_S - OVERLAP_S) / dt)), int(round((PAD_S + CHUNK_S + OVERLAP_S) / dt)) + 1, int(fusion.GRID_HZ / OUT_HZ))
    for number in pos.cars:
        support = number in SUPPORT_CARS
        x, y = pos.column(number, "x"), pos.column(number, "y")
        if number not in car.cars and not support:
            continue
        speed = car.column(number, "speed") if number in car.cars else np.full(len(car.t), np.nan)
        lost = np.zeros(len(tau), bool) if support else _frozen(tau, x, y, car.t, speed)
        x, y = np.where(lost, np.nan, x), np.where(lost, np.nan, y)
        marks = [] if support else [(t, *line[0], *h) for n, t in cross.get(number, {}).items() if n >= 2]
        try:
            free = fusion.fuse_track(grid, tau, x, y, car.t, speed)
            tr = free
            if marks and anchor:
                near = [m for m in marks if grid[0] < m[0] < grid[-1] and _plausible(free, m)]
                tr = fusion.fuse_track(grid, tau, x, y, car.t, speed, crossings=near) if near else free
        except ValueError:
            continue
        px, py, guess = tr.x, tr.y, np.zeros(len(grid), bool)
        if way is not None and np.isfinite(speed).any():
            vg = np.interp(grid, car.t[np.isfinite(speed)], speed[np.isfinite(speed)])
            px, py, guess = pitlane.drive(grid, tr.x, tr.y, vg, tau, x, y, way, line)
        if support and np.ptp(tr.x) + np.ptp(tr.y) < 100:
            continue            # parked safety car
        if stats is not None and not support:
            stats += [(number, m[0], _late(free, m), _late(tr, m)) for m in marks if t0 <= m[0] < t0 + CHUNK_S]
        g = grid[keep]
        col = lambda key, kind: _channel(car, number, key, g, kind)  # noqa: E731
        kmh = tr.v[keep] * 3.6 if support else np.clip(col("speed", "linear") * 3.6, 0, 400)
        flags = np.clip(col("gear", "step"), 0, 8).astype(int)
        flags = flags | np.where(col("brake", "step") > 0, codec.FLAG_BRAKE, 0) | np.where(col("drs", "step") >= 10, codec.FLAG_DRS, 0)
        flags = flags | np.where(tr.measured[keep] & ~guess[keep], codec.FLAG_MEASURED, 0)
        gone = np.interp(g, tau, lost.astype(float)) > 0.5
        flags = np.where(gone, (flags & ~codec.FLAG_MEASURED) | codec.FLAG_LOST, flags)
        out[number] = {"x": px[keep], "y": py[keep], "speed": kmh, "throttle": col("throttle", "linear"), "rpm": np.clip(col("rpm", "linear"), 0, 16000), "flags": flags}
    return out


def one_safety_car(parts: list[dict[int, dict]]) -> None:
    """Keep the support car that drives furthest, as number 241 (the feed's own number varies by race)."""
    far: dict[int, float] = {}
    for part in parts:
        for car in part.keys() & set(SUPPORT_CARS):
            far[car] = far.get(car, 0.0) + float(np.hypot(np.diff(part[car]["x"]), np.diff(part[car]["y"])).sum())
    if not far:
        return
    keep = max(far, key=far.get)
    for part in parts:
        found = part.get(keep)
        for car in far:
            part.pop(car, None)
        if found is not None:
            part[SUPPORT_CARS[0]] = found


def stitch(parts: list[dict[int, dict]]) -> list[bytes]:
    """Blend each chunk into its neighbours and encode them.

    Chunks are solved separately, so where two meet they differ by a few
    centimetres. Both sides of a join get the same blended samples.
    """
    n = int(round((CHUNK_S + 2 * OVERLAP_S) * OUT_HZ)) + 1
    span, both = int(round(CHUNK_S * OUT_HZ)), int(round(2 * OVERLAP_S * OUT_HZ)) + 1
    u = np.linspace(0, 1, both)
    w = u * u * (3 - 2 * u)
    done = [{car: {k: np.array(v) for k, v in ch.items()} for car, ch in part.items()} for part in parts]
    for a, b, src_a, src_b in zip(done, done[1:], parts, parts[1:]):
        for car in a.keys() & b.keys():
            for key in a[car]:
                left, right = src_a[car][key][span:n], src_b[car][key][:both]
                mix = np.where(w < 0.5, left, right) if key == "flags" else left * (1 - w) + right * w
                a[car][key][span:n] = mix
                b[car][key][:both] = mix
    cut = int(round((OVERLAP_S - EDGE_S) * OUT_HZ))
    return [
        codec.encode(-LEAD_IN_S + i * CHUNK_S - EDGE_S, 1 / OUT_HZ, {car: {k: v[cut:n - cut] for k, v in ch.items()} for car, ch in part.items()})
        for i, part in enumerate(done)
    ]


def _late(tr: fusion.Track, mark: tuple) -> float:
    """Seconds by which a path reaches the timing line after the official time."""
    t, x, y, hx, hy = mark
    along = (np.interp(t, tr.t, tr.x) - x) * hx + (np.interp(t, tr.t, tr.y) - y) * hy
    return float(-along / max(np.interp(t, tr.t, tr.v), 5.0))


def _plausible(tr: fusion.Track, mark: tuple) -> bool:
    """Use an official crossing only where the recorded position roughly agrees."""
    return abs(_late(tr, mark)) < 0.6


def _frozen(t: np.ndarray, x: np.ndarray, y: np.ndarray, t_speed: np.ndarray, speed: np.ndarray) -> np.ndarray:
    """Samples where a car's transmitter has died: position stuck while its speed reads as moving.

    Russell's car did this for the last 14 laps of Bahrain 2025. Such a car must
    not be shown parked on the road; its true position is simply unknown. Norris's
    froze for 17 s in the same race, and the feed then delivered the missed part
    late, in leaps: until the last leap the car is not where the feed says either.
    """
    out = np.zeros(len(t), bool)
    has = np.isfinite(x) & np.isfinite(y)
    ok = np.isfinite(speed)
    if has.sum() < 10 or not ok.any():
        return out
    tt, xx, yy = t[has], x[has], y[has]
    a, b = np.searchsorted(tt, tt - 2.0), np.minimum(np.searchsorted(tt, tt + 2.0), len(tt) - 1)
    stuck = (np.hypot(xx[b] - xx[a], yy[b] - yy[a]) < 2.0) & (np.interp(tt, t_speed[ok], speed[ok]) > 8.0)
    edges = np.flatnonzero(np.diff(np.concatenate([[0], stuck.astype(int), [0]])))
    for i, j in zip(edges[::2], edges[1::2]):
        if tt[j - 1] - tt[i] >= 20.0:   # longer than any normal pit stop
            out |= (t >= tt[i] - 2.0) & (t <= tt[j - 1] + 2.0)
    # shorter spells count only if the very same reading is repeated at speed
    step = np.hypot(np.diff(xx), np.diff(yy))
    same = np.concatenate([[False], (step == 0) & (np.interp(tt[1:], t_speed[ok], speed[ok]) > 8.0)])
    leaps = tt[1:][(step > 45.0) & (step > 120.0 * (np.diff(tt) + 0.35))]
    edges = np.flatnonzero(np.diff(np.concatenate([[0], same.astype(int), [0]])))
    for i, j in zip(edges[::2], edges[1::2]):
        if tt[j - 1] - tt[i] >= 3.0:
            end = tt[j - 1]
            for leap in leaps:
                if end < leap < end + 15.0:
                    end = leap
            out |= (t >= tt[max(i - 1, 0)]) & (t < end + 0.01)
    return out


def _channel(car: fusion.Batches, number: int, key: str, t: np.ndarray, kind: str) -> np.ndarray:
    if number not in car.cars or key not in car.values:
        return np.zeros(len(t))
    v = car.column(number, key)
    ok = np.isfinite(v)
    if not ok.any():
        return np.zeros(len(t))
    ts, vs = car.t[ok], v[ok]
    if kind == "linear":
        return np.interp(t, ts, vs)
    i = np.clip(np.searchsorted(ts, t), 1, max(len(ts) - 1, 1))
    i = np.where((i > 0) & (np.abs(t - ts[i - 1]) <= np.abs(ts[np.minimum(i, len(ts) - 1)] - t)), i - 1, np.minimum(i, len(ts) - 1))
    return vs[i]
