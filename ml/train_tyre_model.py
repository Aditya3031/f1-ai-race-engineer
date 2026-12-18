"""Train the tyre degradation curves from cached race laps + weather.

Usage (from repo root, backend venv active):
    python ml/train_tyre_model.py --races 2024:1-19 2026:1-9

Only uses races already in the FastF1 cache plus whatever it can download.
The target is each clean lap's delta to the driver's race-median pace, so the
model learns compound offsets + fuel effect + degradation together — exactly
the callable the strategy simulator needs.

Evaluation: leave-one-race-out style GroupKFold by race, MAE in s/lap.
"""
import argparse
import json
import sys
from datetime import date
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "backend"))

import joblib  # noqa: E402
import numpy as np  # noqa: E402
from sklearn.ensemble import HistGradientBoostingRegressor  # noqa: E402
from sklearn.model_selection import GroupKFold, cross_val_predict  # noqa: E402

from app.services import fastf1_service  # noqa: E402
from app.services.tyre_curves import TYRE_FEATURE_NAMES, build_race_samples  # noqa: E402

ARTIFACT_DIR = REPO / "ml" / "artifacts"


def parse_races(specs: list[str]) -> list[tuple[int, int]]:
    races = []
    for spec in specs:
        year_s, rounds_s = spec.split(":")
        if "-" in rounds_s:
            a, b = rounds_s.split("-")
            rounds = range(int(a), int(b) + 1)
        else:
            rounds = [int(r) for r in rounds_s.split(",")]
        races.extend((int(year_s), r) for r in rounds)
    return races


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--races", nargs="+", default=["2024:1-19", "2025:1-24", "2026:1-9"]
    )
    args = parser.parse_args()

    X_all, y_all, groups = [], [], []
    for year, rnd in parse_races(args.races):
        try:
            session = fastf1_service.get_session(year, rnd)
            temp = float(session.weather_data["TrackTemp"].mean())
            total = int(session.total_laps or 0)
            drivers = [str(r["Abbreviation"]) for _, r in session.results.iterrows()]
            laps_by_driver = {
                d: fastf1_service.get_driver_laps(year, rnd, d) for d in drivers
            }
            X, y = build_race_samples(laps_by_driver, total, temp)
            fastf1_service.get_session.cache_clear()  # bound memory across many races
        except Exception as exc:
            print(f"  {year} R{rnd}: skipped ({exc})", flush=True)
            continue
        X_all.extend(X)
        y_all.extend(y)
        groups.extend([f"{year}-{rnd}"] * len(y))
        print(f"  {year} R{rnd}: {len(y)} samples @ {temp:.0f}C track", flush=True)

    X = np.array(X_all)
    y = np.array(y_all)
    groups = np.array(groups)
    print(f"\nTotal: {len(y)} clean laps from {len(set(groups.tolist()))} races")

    model = HistGradientBoostingRegressor(
        max_depth=5, learning_rate=0.07, max_iter=500, l2_regularization=1.0, random_state=42
    )
    cv_pred = cross_val_predict(model, X, y, groups=groups, cv=GroupKFold(n_splits=5))
    mae = float(np.abs(y - cv_pred).mean())
    sigma = float(np.std(y - cv_pred))
    print(f"GroupKFold MAE {mae:.3f} s/lap | residual sigma {sigma:.3f}")

    model.fit(X, y)

    # Sanity check the learned physics: deg by age per compound at median temp.
    temp_med = float(np.median(X[:, TYRE_FEATURE_NAMES.index("track_temp_c")]))
    print(f"\nLearned curves at {temp_med:.0f}C track, mid-race fuel:")
    print(f"{'age':>4} {'SOFT':>8} {'MEDIUM':>8} {'HARD':>8}")
    rows = {}
    for compound_idx, name in enumerate(["SOFT", "MEDIUM", "HARD"]):
        onehot = [0.0, 0.0, 0.0]
        onehot[compound_idx] = 1.0
        ages = np.array([1, 5, 10, 15, 20, 25])
        Xq = np.column_stack(
            [ages, np.full(6, 0.5), np.full(6, temp_med), np.tile(onehot, (6, 1))]
        )
        rows[name] = model.predict(Xq)
    for i, age in enumerate([1, 5, 10, 15, 20, 25]):
        print(f"{age:>4} {rows['SOFT'][i]:>8.2f} {rows['MEDIUM'][i]:>8.2f} {rows['HARD'][i]:>8.2f}")

    metrics = {
        "races": sorted(set(groups.tolist())),
        "samples": int(len(y)),
        "cv_mae_s": round(mae, 4),
        "residual_sigma": round(sigma, 4),
        "trained_date": date.today().isoformat(),
    }
    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    joblib.dump(
        {
            "model": model,
            "feature_names": TYRE_FEATURE_NAMES,
            "version": "1.0",
            "sigma": sigma,
            "metrics": metrics,
        },
        ARTIFACT_DIR / "tyre_curves.joblib",
    )
    (ARTIFACT_DIR / "tyre_metrics.json").write_text(json.dumps(metrics, indent=2))
    print(f"\nSaved {ARTIFACT_DIR / 'tyre_curves.joblib'}")


if __name__ == "__main__":
    main()
