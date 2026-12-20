"""Precompute forecasts and export them as a static snapshot for the frontend.

Runs every prediction endpoint for a season through the real FastAPI app
(in-process, no server needed), stores each race forecast in the SQLite
prediction store, and writes the JSON responses to
``frontend/public/snapshot/<api path>.json``. The frontend falls back to these
files whenever the live API is asleep or unreachable, so the site always
shows predictions.

Usage (from repo root):
    python scripts/export_snapshot.py --year 2026
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "backend"))

from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402

OUT = REPO / "frontend" / "public" / "snapshot"


def dump(client: TestClient, path: str) -> dict | list | None:
    res = client.get(path)
    if res.status_code != 200:
        print(f"  skip {path}: {res.status_code} {res.text[:120]}", flush=True)
        return None
    data = res.json()
    target = OUT / f"{path.lstrip('/')}.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(data, separators=(",", ":")))
    print(f"  wrote {target.relative_to(REPO)}", flush=True)
    return data


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--year", type=int, required=True)
    parser.add_argument("--lab-round", type=int, help="also export this round's 3D lab (qualifying, default drivers)")
    args = parser.parse_args()
    year = args.year

    if args.lab_round:
        client = TestClient(app)
        res = client.get(f"/api/telemetry/{year}/{args.lab_round}/lab?session=Q")
        if res.status_code == 200:
            target = OUT / "api" / "telemetry" / str(year) / str(args.lab_round) / "lab-Q.json"
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(json.dumps(res.json(), separators=(",", ":")))
            print(f"  wrote {target.relative_to(REPO)}", flush=True)
        else:
            print(f"  skip lab: {res.status_code} {res.text[:120]}", flush=True)

    client = TestClient(app)
    schedule = dump(client, f"/api/sessions/{year}/schedule") or []
    dump(client, f"/api/predict/{year}/scorecard")
    dump(client, f"/api/predict/{year}/championship")

    for event in schedule:
        rnd = event.get("round") or event.get("round_number")
        if not rnd:
            continue
        forecast = dump(client, f"/api/predict/{year}/{rnd}/results")
        if forecast is None:
            break  # past the last round we can forecast
        dump(client, f"/api/sessions/{year}/{rnd}/results")
        dump(client, f"/api/sessions/{year}/{rnd}/qualifying")
    dump(client, "/api/models")


if __name__ == "__main__":
    main()
