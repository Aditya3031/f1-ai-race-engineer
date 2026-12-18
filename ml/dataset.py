"""Build the lap-time regression training set from FastF1 race data.

Each sample is: features from a stint *as it looked after lap N* (built by the
same backend/app/services/pace_features.py the API serves with — deliberate,
so training and serving share one code path) and a target of lap N+1's time
expressed as a delta to the stint's clean-lap baseline.

Targets are only taken from representative laps: green flag, dry compound,
no pit-in/out. Feature inputs keep whatever the stint contains, exactly as
serving sees it — the 107% outlier rule inside pace_features handles SC noise.
"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))

import numpy as np

from app.services import fastf1_service  # noqa: E402
from app.services.pace_features import DRY_COMPOUNDS, FEATURE_NAMES, build_features  # noqa: E402


def _is_clean_target(lap: dict) -> bool:
    return (
        lap["lap_time_s"] is not None
        and not lap["is_pit_in"]
        and not lap["is_pit_out"]
        and lap["track_status"] == "1"
        and (lap["compound"] or "").upper() in DRY_COMPOUNDS
    )


def build_race_samples(year: int, round_num: int) -> tuple[list[list[float]], list[float], list[str]]:
    """All (features, target_delta, group) samples for one race."""
    session = fastf1_service.get_session(year, round_num)
    total_laps = int(session.total_laps or 0)
    drivers = [str(r["Abbreviation"]) for _, r in session.results.iterrows()]
    group = f"{year}-{round_num:02d}"

    X: list[list[float]] = []
    y: list[float] = []
    groups: list[str] = []

    for driver in drivers:
        laps = fastf1_service.get_driver_laps(year, round_num, driver)
        stints: dict[int, list[dict]] = {}
        for lap in laps:
            if lap["stint"] is not None:
                stints.setdefault(lap["stint"], []).append(lap)

        for stint_laps in stints.values():
            for i in range(len(stint_laps) - 1):
                nxt = stint_laps[i + 1]
                if not _is_clean_target(nxt):
                    continue
                history = stint_laps[: i + 1]
                times = [
                    l["lap_time_s"]
                    for l in history
                    if l["lap_time_s"] is not None and not l["is_pit_in"] and not l["is_pit_out"]
                ]
                cur = history[-1]
                row = build_features(
                    compound=cur["compound"],
                    tyre_age=cur["tyre_life"] or len(times),
                    stint_lap_times_s=times,
                    lap_number=cur["lap_number"],
                    total_laps=total_laps,
                )
                if row is None:
                    continue
                X.append(row.features)
                y.append(nxt["lap_time_s"] - row.baseline_s)
                groups.append(group)

    return X, y, groups


def build_dataset(races: list[tuple[int, int]]) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Stack samples for many races. Downloads/caches sessions as needed."""
    X_all: list[list[float]] = []
    y_all: list[float] = []
    g_all: list[str] = []
    for year, round_num in races:
        print(f"  building samples: {year} round {round_num} …", flush=True)
        try:
            X, y, g = build_race_samples(year, round_num)
        except Exception as exc:  # a missing/broken session shouldn't sink the run
            print(f"    skipped ({exc})", flush=True)
            continue
        print(f"    {len(X)} samples", flush=True)
        X_all.extend(X)
        y_all.extend(y)
        g_all.extend(g)
    if not X_all:
        raise RuntimeError("No samples built — check the race list and network access")
    assert len(FEATURE_NAMES) == len(X_all[0])
    return np.array(X_all), np.array(y_all), np.array(g_all)
