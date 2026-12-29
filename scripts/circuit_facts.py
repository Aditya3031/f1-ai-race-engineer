"""What the game needs to know about a circuit besides its shape, read out of a recorded race.

    python scripts/circuit_facts.py --session 9912 --out DIR

Grid position, timing lines, DRS zones, pit lane limits, boxes and usual weather come from
OpenF1; the circuit file must exist (scripts/build_circuit.py). Metres count from the finish
line along the centre line, or along the pit lane. Writes DIR/<key>.json.
"""
from __future__ import annotations

import argparse
import gzip
import json
import sys
from pathlib import Path

import numpy as np

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "backend"))
from app.services import openf1  # noqa: E402
from app.services.replay import fusion, pitlane  # noqa: E402
from app.services.replay.feeds import RaceFeeds  # noqa: E402
from app.services.replay.timing import line_crossings  # noqa: E402


def facts(session: dict) -> dict:
    f = json.loads(gzip.decompress((REPO / "frontend/public/replay/circuits" / f"{session['circuit_key']}.json.gz").read_bytes()))
    c = np.array(f["centre_cm"], float).reshape(-1, 2) / 100
    n, d = len(c), np.roll(c, -1, 0) - np.roll(c, 1, 0)
    d /= np.hypot(*d.T)[:, None]
    left = np.c_[-d[:, 1], d[:, 0]]
    step = float(np.hypot(*(np.roll(c, -1, 0) - c).T).mean())
    L = step * n
    from scipy.spatial import cKDTree
    tree = cKDTree(c)

    def on(p):
        off, i = tree.query(p)
        r = p - c[i]
        return (i * step + (r * d[i]).sum(-1)) % L, (r * left[i]).sum(-1), off

    feeds = RaceFeeds.load(session)
    times = line_crossings(feeds.tables["laps"], feeds.clock)
    out: dict = {"key": f["key"], "name": f["name"], "length": round(L), "session": session["session_key"]}

    # grid: every car stands in its slot just before the lights
    pos, _ = feeds.window(-9.0, -1.0)
    first = {}
    for r in sorted(feeds.tables["position"], key=lambda r: r["date"]):
        first.setdefault(r["driver_number"], r["position"])
    est, side = [], []
    for car in pos.cars if pos else []:
        if car not in first:
            continue
        p = np.array([[np.nanmedian(pos.column(car, "x")), np.nanmedian(pos.column(car, "y"))]])
        if not np.isfinite(p).all():
            continue
        s, lat, off = (v[0] for v in on(p))
        s = s - L if s > L / 2 else s
        if off < 15 and abs(s) < 500:
            est.append(s + (first[car] - 1) * 8)
            side.append((first[car], s))
    out["gridS"], out["gridSpread"], out["gridCars"] = (round(float(np.median(est)), 1), round(float(np.std(est)), 1), len(est)) if len(est) > 5 else (None, None, len(est))

    # the same two stretches of the race the circuit was built from
    stops = [p for p in feeds.tables["pit"] if (p.get("lane_duration") or p.get("pit_duration") or 999) < 60]
    pit_t = np.sort(feeds.clock([p["date"] for p in stops])) if stops else np.array([])
    pit_t = pit_t[pit_t > 200]
    windows = [(240.0, 540.0)]
    if len(pit_t):
        k = pit_t[int(np.argmax([((pit_t >= t - 220) & (pit_t < t + 40)).sum() for t in pit_t]))]
        windows.append((float(k - 240), float(k + 60)))
    lane = np.array(f["pit_cm"], float).reshape(-1, 2) / 100 if f["pit_cm"] else None
    far = np.r_[0, np.cumsum(np.hypot(*np.diff(lane, axis=0).T))] if lane is not None else None
    seen, opened, fast = np.zeros(n), np.zeros(n), np.zeros(n)
    s1, s2, lim = [], [], []
    team = {r["driver_number"]: r.get("team_name") or "?" for r in feeds.tables["drivers"]}
    boxes: dict[str, list[float]] = {t: [] for t in team.values()}
    split = {(r["driver_number"], r["lap_number"]): (r.get("duration_sector_1"), r.get("duration_sector_2")) for r in feeds.tables["laps"]}
    for t0, t1 in windows:
        pos, car = feeds.window(t0, t1)
        tau, grid = fusion.dejitter(pos, car), np.arange(t0, t1, 0.1)
        for who in pos.cars:
            if who >= 200 or who not in car.cars:
                continue
            try:
                tr = fusion.fuse_track(grid, tau, pos.column(who, "x"), pos.column(who, "y"), car.t, car.column(who, "speed"))
            except ValueError:
                continue
            p = np.c_[tr.x, tr.y]
            s, _, off = on(p)
            j = np.minimum((s / step).astype(int), n - 1)
            drs = np.interp(grid, car.t, np.nan_to_num(car.column(who, "drs")) >= 10) > 0.5
            ok = (off < 25) & tr.measured & (tr.v > 17)
            np.add.at(seen, j[ok], 1)
            np.add.at(opened, j[ok & drs], 1)
            np.maximum.at(fast, j[ok], tr.v[ok])
            for lap, t in times.get(who, {}).items():
                a, b = split.get((who, lap), (None, None))
                if lap < 2 or t < t0 + 1 or t + 130 > t1 or not a or not b:
                    continue
                for store, at in ((s1, t + a), (s2, t + a + b)):
                    k = int(np.searchsorted(grid, at))
                    if k < len(grid) and off[k] < 20 and tr.v[k] > 20:
                        store.append(s[k])
            if lane is None:
                continue
            near, gap = pitlane.nearest(lane, p)
            inside = gap < 4
            for q in stops:
                t = float(feeds.clock([q["date"]])[0])
                if q["driver_number"] != who or t < t0 + 45 or t > t1 - 35:
                    continue
                w = (grid > t - 45) & (grid < t + 35) & inside & (tr.v > 1)
                slow = w & (tr.v < 23.4)
                rest = (grid > t - 45) & (grid < t + 35) & (tr.v < 0.8) & (gap < 12)
                if rest.sum() >= 5:
                    boxes[team.get(who, "?")].append(float(far[int(np.median(near[rest]))]))
                if slow.sum() > 20 and rest.sum() >= 5:
                    lim.append((far[near[slow]].min(), far[near[slow]].max()))
    # the clock wraps: put sector lines near each other
    def middle(v):
        if not v:
            return None
        a = np.exp(2j * np.pi * np.array(v) / L)
        return round(float(np.angle(np.median(a.real) + 1j * np.median(a.imag)) / (2 * np.pi) * L) % L)
    out["sectors"], out["counted"] = [middle(s1), middle(s2)], [len(s1), len(s2)]
    ker = np.ones(9)
    roll = lambda v: np.convolve(np.r_[v[-4:], v, v[:4]], ker, "valid")  # noqa: E731
    share = roll(opened) / np.maximum(roll(seen), 1)
    top = float(share.max())
    zones = []
    if top > 0.08:
        want = share > max(0.3 * top, 0.04)
        start = int(np.flatnonzero(~want)[0])
        idx = [(start + k) % n for k in range(n)]
        run = None
        for m, i in enumerate(idx + [idx[0]]):
            if want[i] and run is None and m < n:
                run = m
            elif not want[i] and run is not None:
                if (m - run) * step > 150:
                    zones.append([round(idx[run] * step), round(idx[m % n] * step)])
                run = None
    out["drs"], out["drsTop"] = sorted(zones), round(top, 3)
    out["fast"] = [round(float(v) * 3.6) for v in fast[:: max(1, round(10 / step))]]
    if lane is not None:
        out["pitLength"] = round(float(far[-1]))
        out["pitLimit"] = [round(float(np.median([a for a, _ in lim]))), round(float(np.median([b for _, b in lim])))] if lim else None
        # teams that did not stop in those minutes: look up one of their other stops
        for t in boxes:
            for q in [q for q in stops if team.get(q["driver_number"]) == t][:3]:
                if len(boxes[t]) > 1:
                    break
                k = float(feeds.clock([q["date"]])[0])
                rows = feeds.get("location", f"session_key={session['session_key']}&driver_number={q['driver_number']}&date>={feeds._iso(k - 40)}&date<{feeds._iso(k + 35)}")
                p = np.array([[r["x"] / 10, r["y"] / 10] for r in rows if r["x"] or r["y"]])
                if len(p) < 20:
                    continue
                i, gap = pitlane.nearest(lane, p)
                still = np.r_[np.hypot(*np.diff(p, axis=0).T) < 0.15, False] & (gap < 12)
                if still.sum() >= 3:
                    boxes[t].append(float(far[int(np.median(i[still]))]))
        got = pitlane.boxes(boxes)
        out["teams"] = sum(1 for v in boxes.values() if v)
        at = sorted(b[1] for b in got)
        out["box"], out["boxGap"] = (round(at[0], 1), round(float(np.median(np.diff(at))), 1)) if len(at) > 2 else (None, None)
        out["stops"] = len(lim)
    laps = [r["lap_duration"] for r in feeds.tables["laps"] if r.get("lap_duration")]
    out["best"] = min(laps)
    out["laps"] = max((r.get("number_of_laps") or 0) for r in feeds.tables["session_result"]) if feeds.tables["session_result"] else max(r["lap_number"] for r in feeds.tables["laps"])
    w = feeds.tables["weather"]
    out["air"], out["track"] = (round(float(np.median([r[k] for r in w]))) for k in ("air_temperature", "track_temperature"))
    out["wet"] = any(r["rainfall"] for r in w)
    h, m = (int(v) for v in str(session["gmt_offset"]).lstrip("+-").split(":")[:2])
    sign = -1 if str(session["gmt_offset"]).startswith("-") else 1
    utc = session["date_start"][11:16].split(":")
    out["start"] = (int(utc[0]) + int(utc[1]) / 60 + sign * (h + m / 60)) % 24
    return out


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--session", type=int, action="append", required=True)
    ap.add_argument("--out", type=Path, required=True)
    a = ap.parse_args()
    a.out.mkdir(parents=True, exist_ok=True)
    for key in a.session:
        o = facts(openf1._get("sessions", f"session_key={key}")[0])
        (a.out / f"{o['key']}.json").write_text(json.dumps(o))
        print(json.dumps({k: v for k, v in o.items() if k != "fast"}))
