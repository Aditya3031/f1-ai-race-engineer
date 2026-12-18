"""Train the lap-time regression model and evaluate it against baseline rules.

Usage (from repo root, backend venv active):
    python ml/train_pace_model.py --train 2024:1-14 --test 2024:15-19
    python ml/train_pace_model.py --train 2023:1-22 2024:1-14 --test 2024:15-24

Race specs are YEAR:A-B (round range) or YEAR:A,B,C. Test races are never
trained on — evaluation is strictly on unseen races, because the model must
work on circuits outside the training calendar.

Compares four predictors of next-lap delta-to-baseline on the test set:
  persistence   next lap = last clean lap                       (naive)
  baseline-rules      next lap = last clean lap + fitted deg slope    (what the rule baseline implies)
  ridge         linear model on pace_features                   (pace model candidate)
  gbm           HistGradientBoostingRegressor on pace_features  (pace model candidate)

The better pace model candidate is saved to ml/artifacts/pace_model.joblib with its
metrics; metrics also land in ml/artifacts/metrics.json for the record.
"""
import argparse
import json
import sys
from datetime import date
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO / "backend"))
sys.path.insert(0, str(REPO / "ml"))

import joblib  # noqa: E402
import numpy as np  # noqa: E402
from sklearn.ensemble import HistGradientBoostingRegressor  # noqa: E402
from sklearn.inspection import permutation_importance  # noqa: E402
from sklearn.linear_model import Ridge  # noqa: E402
from sklearn.pipeline import make_pipeline  # noqa: E402
from sklearn.preprocessing import StandardScaler  # noqa: E402

from app.services.pace_features import FEATURE_NAMES  # noqa: E402
from dataset import build_dataset  # noqa: E402

ARTIFACT_DIR = REPO / "ml" / "artifacts"

# Feature column indices used by the non-ML baselines.
I_LAST_DELTA = FEATURE_NAMES.index("last_delta_s")
I_SLOPE = FEATURE_NAMES.index("deg_slope_s_per_lap")


def parse_races(specs: list[str]) -> list[tuple[int, int]]:
    races: list[tuple[int, int]] = []
    for spec in specs:
        year_s, rounds_s = spec.split(":")
        year = int(year_s)
        if "-" in rounds_s:
            a, b = rounds_s.split("-")
            rounds = range(int(a), int(b) + 1)
        else:
            rounds = [int(r) for r in rounds_s.split(",")]
        races.extend((year, r) for r in rounds)
    return races


def evaluate(name: str, y_true: np.ndarray, y_pred: np.ndarray) -> dict:
    err = np.abs(y_true - y_pred)
    return {
        "name": name,
        "mae_s": round(float(err.mean()), 4),
        "p50_s": round(float(np.median(err)), 4),
        "p90_s": round(float(np.percentile(err, 90)), 4),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--train", nargs="+", required=True, help="e.g. 2024:1-14")
    parser.add_argument("--test", nargs="+", required=True, help="e.g. 2024:15-19")
    args = parser.parse_args()

    train_races, test_races = parse_races(args.train), parse_races(args.test)
    overlap = set(train_races) & set(test_races)
    if overlap:
        raise SystemExit(f"Races in both train and test: {sorted(overlap)}")

    print(f"Train races: {len(train_races)}, test races: {len(test_races)}")
    print("Building training set…")
    X_train, y_train, _ = build_dataset(train_races)
    print("Building test set…")
    X_test, y_test, _ = build_dataset(test_races)
    print(f"Samples: train={len(y_train)}, test={len(y_test)}")

    # Baselines predict the next-lap delta directly from stint features.
    persistence = X_test[:, I_LAST_DELTA]
    baseline_rules = X_test[:, I_LAST_DELTA] + np.maximum(X_test[:, I_SLOPE], 0.0)

    ridge = make_pipeline(StandardScaler(), Ridge(alpha=1.0))
    gbm = HistGradientBoostingRegressor(
        max_depth=4, learning_rate=0.06, max_iter=400, l2_regularization=1.0, random_state=42
    )
    ridge.fit(X_train, y_train)
    gbm.fit(X_train, y_train)

    results = [
        evaluate("persistence", y_test, persistence),
        evaluate("baseline-rules", y_test, baseline_rules),
        evaluate("ridge", y_test, ridge.predict(X_test)),
        evaluate("gbm", y_test, gbm.predict(X_test)),
    ]

    print(f"\n{'model':<14}{'MAE':>8}{'P50':>8}{'P90':>8}   (abs error, s/lap, unseen races)")
    for r in results:
        print(f"{r['name']:<14}{r['mae_s']:>8.3f}{r['p50_s']:>8.3f}{r['p90_s']:>8.3f}")

    best_name, best_model = min(
        [("ridge", ridge), ("gbm", gbm)],
        key=lambda nm: next(r["mae_s"] for r in results if r["name"] == nm[0]),
    )
    best_mae = next(r["mae_s"] for r in results if r["name"] == best_name)
    baseline_mae = next(r["mae_s"] for r in results if r["name"] == "baseline-rules")
    verdict = "beats" if best_mae < baseline_mae else "DOES NOT beat"
    print(f"\nBest: {best_name} (MAE {best_mae:.3f}s) — {verdict} baseline rules (MAE {baseline_mae:.3f}s)")

    imp = permutation_importance(best_model, X_test, y_test, n_repeats=5, random_state=42)
    importances = sorted(
        zip(FEATURE_NAMES, imp.importances_mean.round(4).tolist()),
        key=lambda kv: -kv[1],
    )
    print("Top features:", ", ".join(f"{k}={v}" for k, v in importances[:4]))

    metrics = {
        "trained_on": [f"{y}:{r}" for y, r in train_races],
        "tested_on": [f"{y}:{r}" for y, r in test_races],
        "train_samples": int(len(y_train)),
        "test_samples": int(len(y_test)),
        "results": results,
        "selected_model": best_name,
        "test_mae_s": best_mae,
        "beats_baseline_rules": bool(best_mae < baseline_mae),
        "permutation_importance": importances,
        "trained_date": date.today().isoformat(),
    }

    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    artifact_path = ARTIFACT_DIR / "pace_model.joblib"
    joblib.dump(
        {
            "model": best_model,
            "feature_names": FEATURE_NAMES,
            "version": "1.0",
            "metrics": metrics,
        },
        artifact_path,
    )
    (ARTIFACT_DIR / "metrics.json").write_text(json.dumps(metrics, indent=2))
    print(f"\nSaved {artifact_path}")
    print(f"Saved {ARTIFACT_DIR / 'metrics.json'}")


if __name__ == "__main__":
    main()
