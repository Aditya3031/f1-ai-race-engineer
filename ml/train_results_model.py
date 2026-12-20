"""Train the race-outcome model and evaluate it on the 2026 season.

Usage (from repo root, backend venv active):
    python ml/train_results_model.py                     # train 2018-2025, test 2026
    python ml/train_results_model.py --test-season 2025 --rows data/results_rows.npz

Rows are built strictly walk-forward: every feature for a race uses only races
before it, so the 2026 test is exactly what serving would have predicted on
each race morning (with the real grid, since these races have happened).

Candidates:
  ridge / gbm   regress the correction to the grid slot
  lgbm-ranker   LightGBM LambdaRank — optimises the finishing ORDER of each race
                directly, with within-race field-context features
Baselines: grid-as-finish (the one to beat — grid decides a lot in F1) and
driver form (avg finish last 5). Metrics that matter for "predict the GP":
winner hit rate, podium overlap, and Spearman rank correlation per race.
The shipped model is the candidate with the best mean of Spearman and podium
overlap (ranking quality), not the lowest MAE: the product is an order.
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
from scipy.stats import spearmanr  # noqa: E402
from lightgbm import LGBMRanker  # noqa: E402
from sklearn.ensemble import HistGradientBoostingRegressor  # noqa: E402
from sklearn.linear_model import Ridge  # noqa: E402
from sklearn.pipeline import make_pipeline  # noqa: E402
from sklearn.preprocessing import StandardScaler  # noqa: E402

from app.services.fp_pace import fetch_fp_longrun_gaps  # noqa: E402
from app.services.tree_ensemble import TreeEnsemble  # noqa: E402
from app.services.results_features import (  # noqa: E402
    RANKER_FEATURE_NAMES,
    RESULTS_FEATURE_NAMES,
    FormTracker,
    add_field_context,
    fetch_season_entries,
    fetch_season_quali_gaps,
)

FP_SEASONS = (2024, 2026)  # seasons with practice laps in the local cache

ARTIFACT_DIR = REPO / "ml" / "artifacts"
I_GRID = RESULTS_FEATURE_NAMES.index("grid")
I_FORM = RESULTS_FEATURE_NAMES.index("avg_finish_last5")


def build_rows(first_season: int, last_season: int):
    """(X, y, race_keys) for all seasons, chronological, walk-forward."""
    tracker = FormTracker()
    X, y, keys = [], [], []
    for season in range(first_season, last_season + 1):
        print(f"  fetching {season} …", flush=True)
        entries = fetch_season_entries(season)
        try:
            quali_gaps = fetch_season_quali_gaps(season)
        except Exception as exc:
            print(f"    quali gaps unavailable ({exc})", flush=True)
            quali_gaps = {}
        rounds = sorted({e.round for e in entries})
        for rnd in rounds:
            fp_gaps = (
                fetch_fp_longrun_gaps(season, rnd) if season in FP_SEASONS else {}
            )
            race = [e for e in entries if e.round == rnd]
            for e in race:
                X.append(
                    tracker.features_for(
                        e.driver, e.team, e.event, season, rnd, e.grid,
                        quali_gap=quali_gaps.get((rnd, e.driver)),
                        fp_gap=fp_gaps.get(e.driver),
                    )
                )
                y.append(float(e.position))
                keys.append((season, rnd))
            for e in race:  # update only after the whole field is featurized
                tracker.update(e)
        print(f"    {len(rounds)} rounds", flush=True)
    return np.array(X), np.array(y), keys


def per_race_metrics(y, pred, keys) -> dict:
    """Ranking quality per race, averaged."""
    races = sorted(set(keys))
    rhos, winners, podiums = [], [], []
    for race in races:
        idx = [i for i, k in enumerate(keys) if k == race]
        yt, yp = y[idx], pred[idx]
        rho = spearmanr(yt, yp).statistic
        if not np.isnan(rho):
            rhos.append(rho)
        winners.append(1.0 if np.argmin(yp) == np.argmin(yt) else 0.0)
        top3_t = set(np.argsort(yt)[:3])
        top3_p = set(np.argsort(yp)[:3])
        podiums.append(len(top3_t & top3_p) / 3)
    return {
        "mae_positions": round(float(np.abs(y - pred).mean()), 3),
        "spearman": round(float(np.mean(rhos)), 3),
        "winner_hit_rate": round(float(np.mean(winners)), 3),
        "podium_overlap": round(float(np.mean(podiums)), 3),
        "races": len(races),
    }


def calibrate_sigma(y_te: np.ndarray, pred: np.ndarray, keys_te: list) -> tuple[float, dict]:
    """Pick the Monte Carlo noise level by calibration, not by residual std.

    For each candidate sigma, simulate every walk-forward test race and score
    P(win) and P(podium) against the actual outcomes (Brier). The residual std
    overstates per-race noise (it includes model bias), which flattens the
    probabilities; the Brier-optimal sigma is what makes '23% win' mean 23%.
    """
    from app.services.results_model import _simulate

    races = sorted(set(keys_te))
    per_race = []
    for race in races:
        idx = [i for i, k in enumerate(keys_te) if k == race]
        per_race.append((pred[idx], y_te[idx]))

    scores = {}
    for sigma in np.arange(1.5, 7.51, 0.5):
        brier = []
        for expected, actual in per_race:
            sim = _simulate(expected, float(sigma), np.random.default_rng(7))
            won = (actual == actual.min()).astype(float)
            podium = (actual <= 3).astype(float)
            brier.append(
                float(np.mean((sim["p_win"] - won) ** 2))
                + float(np.mean((sim["p_podium"] - podium) ** 2))
            )
        scores[round(float(sigma), 1)] = round(float(np.mean(brier)), 5)
    best_sigma = min(scores, key=scores.get)

    # Reliability at the chosen sigma: does predicted p_win match reality?
    buckets = {"0-10%": [0, 0], "10-25%": [0, 0], "25%+": [0, 0]}
    for expected, actual in per_race:
        sim = _simulate(expected, best_sigma, np.random.default_rng(7))
        won = (actual == actual.min()).astype(float)
        for p, w in zip(sim["p_win"], won):
            key = "0-10%" if p < 0.10 else "10-25%" if p < 0.25 else "25%+"
            buckets[key][0] += w
            buckets[key][1] += 1
    reliability = {
        k: {"observed_win_rate": round(w / n, 3) if n else None, "n": n}
        for k, (w, n) in buckets.items()
    }
    return best_sigma, {"sigma_sweep_brier": scores, "reliability_at_chosen": reliability}


RANKER_PARAMS = dict(
    objective="lambdarank",
    n_estimators=300,
    learning_rate=0.03,
    num_leaves=15,
    min_child_samples=40,
    subsample=0.8,
    subsample_freq=1,
    colsample_bytree=0.8,
    reg_lambda=1.0,
    lambdarank_truncation_level=10,
    random_state=42,
    verbose=-1,
)


def relevance(positions: np.ndarray) -> np.ndarray:
    """LambdaRank labels: winner 20, P20 and below 0 (higher = better)."""
    return np.clip(21 - positions, 0, 30).astype(int)


def race_ids(keys) -> np.ndarray:
    return np.array([k[0] * 100 + k[1] for k in keys])


def group_sizes(keys) -> np.ndarray:
    """Rows per race, in the (chronological) order the races appear."""
    ids = race_ids(keys)
    _, first = np.unique(ids, return_index=True)
    starts = np.sort(first)
    return np.diff(np.append(starts, len(ids)))


def to_positions(scores: np.ndarray) -> np.ndarray:
    return (np.argsort(np.argsort(-scores, kind="stable"), kind="stable") + 1).astype(float)


class RegressorCandidate:
    """Learns the correction to the grid slot."""

    def __init__(self, estimator):
        self.model = estimator

    def fit(self, X, y, keys):
        self.model.fit(X, y - X[:, I_GRID])
        return self

    def positions(self, X, keys):
        return self.model.predict(X) + X[:, I_GRID]


class RankerCandidate:
    """LambdaRank over base + field-context features."""

    def __init__(self):
        self.model = LGBMRanker(**RANKER_PARAMS)

    def fit(self, X, y, keys):
        self.model.fit(add_field_context(X, race_ids(keys)), relevance(y), group=group_sizes(keys))
        return self

    def positions(self, X, keys):
        ids = race_ids(keys)
        scores = self.model.predict(add_field_context(X, ids))
        out = np.empty(len(X))
        for race in np.unique(ids):
            m = ids == race
            out[m] = to_positions(scores[m])
        return out


def make_candidates():
    return {
        "ridge": RegressorCandidate(make_pipeline(StandardScaler(), Ridge(alpha=1.0))),
        "gbm": RegressorCandidate(
            HistGradientBoostingRegressor(
                max_depth=4, learning_rate=0.06, max_iter=400, l2_regularization=1.0, random_state=42
            )
        ),
        "lgbm-ranker": RankerCandidate(),
    }


def ranking_score(m: dict) -> float:
    return (m["spearman"] + m["podium_overlap"]) / 2


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--first-season", type=int, default=2018)
    parser.add_argument("--test-season", type=int, default=2026)
    parser.add_argument("--rows", type=Path, help="Optional .npz cache of the built dataset")
    args = parser.parse_args()

    if args.rows and args.rows.exists():
        data = np.load(args.rows, allow_pickle=True)
        X, y, keys = data["X"], data["y"], [tuple(int(v) for v in k) for k in data["keys"]]
        print(f"Loaded dataset from {args.rows}")
    else:
        print("Building dataset…")
        X, y, keys = build_rows(args.first_season, args.test_season)
        if args.rows:
            np.savez(args.rows, X=X, y=y, keys=np.array(keys))
    test_rounds = sorted({k[1] for k in keys if k[0] == args.test_season})
    print(f"Samples: {len(y)} | test: {args.test_season} rounds {test_rounds}")

    # Walk-forward with retraining: before each test race, every candidate
    # learns from all races before it — including earlier test-season rounds.
    # This is exactly the serving situation.
    names = list(make_candidates())
    preds: dict[str, list] = {"grid-as-finish": [], "form-last5": [], **{n: [] for n in names}}
    y_te_all: list[float] = []
    keys_te: list[tuple] = []
    for rnd in test_rounds:
        before = np.array([k < (args.test_season, rnd) for k in keys])
        at = np.array([k == (args.test_season, rnd) for k in keys])
        k_tr = [k for k, b in zip(keys, before) if b]
        k_at = [k for k, a in zip(keys, at) if a]
        for name, cand in make_candidates().items():
            cand.fit(X[before], y[before], k_tr)
            preds[name].extend(cand.positions(X[at], k_at))
        preds["grid-as-finish"].extend(X[at][:, I_GRID])
        preds["form-last5"].extend(X[at][:, I_FORM])
        y_te_all.extend(y[at])
        keys_te.extend(k_at)
        print(f"  round {rnd}: trained on {int(before.sum())} rows", flush=True)

    y_te = np.array(y_te_all)
    results = {name: per_race_metrics(y_te, np.array(p, dtype=float), keys_te) for name, p in preds.items()}

    header = f"{'model':<16}{'MAE':>7}{'Spear':>8}{'Win%':>7}{'Pod%':>7}"
    print(f"\n{header}   ({args.test_season} season, walk-forward)")
    for name, m in results.items():
        print(
            f"{name:<16}{m['mae_positions']:>7.2f}{m['spearman']:>8.3f}"
            f"{m['winner_hit_rate']:>7.2f}{m['podium_overlap']:>7.2f}"
        )

    best_name = max(names, key=lambda n: ranking_score(results[n]))
    best = results[best_name]
    best_pred = np.array(preds[best_name], dtype=float)
    residual_sigma = float(np.std(y_te - best_pred))
    sigma, calibration = calibrate_sigma(y_te, best_pred, keys_te)
    print(f"\nSelected: {best_name} | calibrated sigma {sigma:.1f} (Brier-optimal — drives the Monte Carlo)")
    print("Reliability at chosen sigma:", calibration["reliability_at_chosen"])

    # The shipped artifact learns from EVERYTHING, including all completed
    # test-season races — it exists to forecast the next GP.
    final = make_candidates()[best_name].fit(X, y, keys)
    is_ranker = isinstance(final, RankerCandidate)

    feature_importance = None
    if is_ranker:
        gains = final.model.booster_.feature_importance(importance_type="gain")
        total = float(gains.sum()) or 1.0
        feature_importance = {
            n: round(float(g) / total, 4)
            for n, g in sorted(zip(RANKER_FEATURE_NAMES, gains), key=lambda t: -t[1])
        }

    metrics = {
        "selected_model": best_name,
        "selection_rule": "max mean(spearman, podium_overlap) over walk-forward races",
        "train_seasons": f"{args.first_season}-{args.test_season} (walk-forward eval; final fit on all)",
        "test_season": args.test_season,
        "train_samples": int(len(y)),
        "test_samples": int(len(y_te)),
        "results": results,
        "test_mae_positions": best["mae_positions"],
        "spearman": best["spearman"],
        "winner_hit_rate": best["winner_hit_rate"],
        "podium_overlap": best["podium_overlap"],
        "residual_sigma": round(residual_sigma, 3),
        "calibrated_sigma": round(float(sigma), 2),
        "calibration": calibration,
        "feature_importance": feature_importance,
        # Per-race walk-forward predictions of the selected model (expected
        # finishing position per entry, in classification-row order). The API
        # scorecard grades THESE — each race predicted by a model that never
        # saw it — instead of re-predicting with the final model.
        "walk_forward_predictions": {
            "season": args.test_season,
            "rounds": {
                str(rnd): [round(float(v), 3) for v, k in zip(best_pred, keys_te) if k[1] == rnd]
                for rnd in test_rounds
            },
        },
        "trained_date": date.today().isoformat(),
    }

    ARTIFACT_DIR.mkdir(parents=True, exist_ok=True)
    path = ARTIFACT_DIR / "results_model.joblib"
    joblib.dump(
        {
            # LightGBM models are saved as numpy trees: identical predictions, and
            # the API can serve them on hosts without LightGBM's OpenMP runtime.
            "model": TreeEnsemble.from_lightgbm(final.model) if hasattr(final.model, "booster_") else final.model,
            "kind": "ranker" if is_ranker else "regressor",
            "feature_names": RESULTS_FEATURE_NAMES,
            "version": "1.0",
            "predicts_delta_to_grid": not is_ranker,
            "sigma": sigma,
            "metrics": metrics,
        },
        path,
    )
    (ARTIFACT_DIR / "results_metrics.json").write_text(json.dumps(metrics, indent=2))
    print(f"Saved {path}")


if __name__ == "__main__":
    main()
