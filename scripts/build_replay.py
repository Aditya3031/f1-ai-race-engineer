"""Build a race replay as static files the player streams.

    python scripts/build_replay.py --year 2024 --round 14 [--jobs 4]

Writes frontend/public/replay/races/{year}-{round}/ (manifest + motion chunks)
and updates races/index.json. The circuit must exist (scripts/build_circuit.py).
"""
from __future__ import annotations

import argparse
import gzip
import json
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "backend"))
from app.services.replay import build  # noqa: E402
from app.services.replay.feeds import RaceFeeds  # noqa: E402

OUT = REPO / "frontend" / "public" / "replay" / "races"


def export(feeds: RaceFeeds, year: int, rnd: int, event_name: str, jobs: int = 4) -> dict:
    man = build.manifest(feeds, year, rnd, event_name)
    cross = build.crossings(feeds)
    folder = OUT / f"{year}-{rnd}"
    folder.mkdir(parents=True, exist_ok=True)
    stats: list = []
    with ThreadPoolExecutor(jobs) as pool:
        parts = list(pool.map(lambda i: build.chunk(feeds, i, cross, stats), range(man["chunks"])))
    build.one_safety_car(parts)
    blobs = build.stitch(parts)
    for i, blob in enumerate(blobs):
        (folder / f"{i}.bin").write_bytes(blob)
    lane = build.circuit(man["circuit"]).get("pit_cm")
    man["boxes"] = build.garages(man, blobs, np.array(lane, float).reshape(-1, 2) / 100) if lane else []
    free, fixed = (np.abs(np.array([s[k] for s in stats])) for k in (2, 3))
    on_track = free < 0.6
    man["accuracy"] = {
        "crossings": len(stats),
        "used": round(float(on_track.mean()), 4),
        "before_median_s": round(float(np.median(free[on_track])), 4), "before_p95_s": round(float(np.percentile(free[on_track], 95)), 4),
        "after_median_s": round(float(np.median(fixed[on_track])), 4), "after_p95_s": round(float(np.percentile(fixed[on_track], 95)), 4),
    }
    (folder / "manifest.json.gz").write_bytes(gzip.compress(json.dumps(man, separators=(",", ":")).encode(), 9, mtime=0))
    index = OUT / "index.json"
    races = json.loads(index.read_text(encoding="utf-8")) if index.is_file() else []
    races = [r for r in races if (r["year"], r["round"]) != (year, rnd)]
    win = next((d for d in man["drivers"] if d["result"] == 1), None)
    races.append({"year": year, "round": rnd, "event_name": event_name, "circuit": man["circuit"], "circuit_name": man["circuit_name"],
                  "laps": man["total_laps"], "winner": win["code"] if win else None, "wet": max(w[1] for w in man["wetness"]) > 0.3})
    index.write_text(json.dumps(sorted(races, key=lambda r: (r["year"], r["round"])), indent=1), encoding="utf-8")
    size = sum(p.stat().st_size for p in folder.iterdir())
    print(f"{year} R{rnd} {event_name}: {man['chunks']} chunks, {size / 1e6:.2f} MB, {len(man['overtakes'])} overtakes, {len(man['battles'])} battles")
    print("  accuracy", man["accuracy"])
    return man


def main() -> None:
    from app.services import fastf1_service, openf1

    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--year", type=int, required=True)
    ap.add_argument("--round", type=int, required=True)
    ap.add_argument("--jobs", type=int, default=3)
    args = ap.parse_args()
    event = next(e for e in fastf1_service.get_schedule(args.year) if e["round"] == args.round)
    session = openf1.find_session(args.year, event["date"], "R")
    export(RaceFeeds.load(session), args.year, args.round, event["event_name"], args.jobs)


if __name__ == "__main__":
    main()
