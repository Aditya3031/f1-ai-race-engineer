"""Download lap times and pit stops for older seasons into backend/seed/jolpica/.

Jolpica allows about 500 requests an hour per client and every race needs
~10 pages, so this paces itself and resumes where it left off.

    python scripts/seed_jolpica.py 2018 2022
"""
import json
import sys
import time
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "backend"))

from app.services import jolpica  # noqa: E402

jolpica.MIN_INTERVAL_S = 7.5  # ~480 requests an hour


def rounds(year: int) -> list[int]:
    data = jolpica._get(f"{year}.json?limit=100")
    return [int(r["round"]) for r in data["RaceTable"]["Races"]]


def main(first: int, last: int) -> None:
    jolpica.SEED_DIR.mkdir(parents=True, exist_ok=True)
    for year in range(first, last + 1):
        for rnd in rounds(year):
            target = jolpica.SEED_DIR / f"{year}-{rnd:02d}.json"
            if target.is_file():
                continue
            while True:
                try:
                    laps = jolpica.fetch_lap_rows(year, rnd)
                    pits = jolpica.fetch_pit_rows(year, rnd)
                    break
                except jolpica.JolpicaError as exc:
                    print(f"{year}-{rnd}: {exc}; waiting 10 min", flush=True)
                    time.sleep(600)
            target.write_text(json.dumps({
                "laps": [[r["driver_id"], r["lap"], r["time_s"], r["position"]] for r in laps],
                "pits": [[r["driver_id"], r["lap"], r["stop"]] for r in pits],
            }, separators=(",", ":")), encoding="utf-8")
            print(f"{year}-{rnd:02d}: {len(laps)} laps, {len(pits)} stops", flush=True)


if __name__ == "__main__":
    main(int(sys.argv[1]), int(sys.argv[2]))
