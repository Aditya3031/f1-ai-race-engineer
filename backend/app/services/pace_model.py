"""pace prediction service.

Loads the regression artifact trained by ml/train_pace_model.py and predicts
the next lap time for a stint. The rule-based linear extrapolation is always computed
alongside as a comparison — and is the fallback engine when no artifact exists
(fresh clone, failed training, or a stale artifact whose feature list no longer
matches pace_features.FEATURE_NAMES).
"""
import logging
from dataclasses import dataclass, field
from functools import lru_cache

from app.core.config import settings
from app.services.pace_features import (
    FEATURE_NAMES,
    MIN_CLEAN_LAPS,
    FeatureRow,
    build_features,
    rule_based_next_lap,
)

logger = logging.getLogger(__name__)

ENGINE_ML = "lap-time-regression"
ENGINE_FALLBACK = "rules-fallback"

# Confidence mapping: a model with held-out MAE of 0.25s/lap is very good for
# race pace; past ~1.4s the prediction is barely better than guessing.
_CONF_BEST, _CONF_WORST = 0.9, 0.35


@dataclass
class PacePredictionResult:
    predicted_next_lap_s: float
    predicted_delta_s: float          # vs stint clean-lap baseline
    baseline_s: float
    last_lap_s: float
    rule_next_lap_s: float | None     # rule-based extrapolation, for comparison
    engine: str
    confidence: float
    model_mae_s: float | None
    reasoning: list[str]
    assumptions: list[str] = field(default_factory=list)


@lru_cache(maxsize=1)
def _load_artifact() -> dict | None:
    """Load and validate the trained artifact once per process.

    Tests mutate settings.model_path and call _load_artifact.cache_clear().
    """
    path = settings.model_path
    if not path.exists():
        logger.info("No pace model artifact at %s — serving rule-based fallback", path)
        return None
    try:
        import joblib

        artifact = joblib.load(path)
    except Exception:
        logger.exception("Failed to load pace model artifact %s", path)
        return None
    if artifact.get("feature_names") != FEATURE_NAMES:
        logger.warning(
            "Pace model artifact features %s do not match current FEATURE_NAMES — "
            "retrain with ml/train_pace_model.py; serving rule-based fallback",
            artifact.get("feature_names"),
        )
        return None
    return artifact


def model_status() -> str:
    """Engine description for the health endpoint."""
    if _load_artifact() is not None:
        return "rules + lap-time regression"
    return "rule-based only — no trained pace artifact"


def _confidence_from_mae(mae: float | None, clean_laps: int) -> float:
    if mae is None:
        conf = 0.6
    else:
        span = _CONF_BEST - _CONF_WORST
        conf = _CONF_BEST - span * min(max((mae - 0.25) / (1.4 - 0.25), 0.0), 1.0)
    if clean_laps < 5:  # early-stint predictions rest on very little evidence
        conf -= 0.1
    return round(min(max(conf, 0.05), 0.95), 2)


def predict_next_lap(
    compound: str | None,
    tyre_age: int,
    stint_lap_times_s: list[float],
    lap_number: int,
    total_laps: int,
) -> PacePredictionResult | None:
    """Predict the next lap time. Returns None when the stint is too short."""
    row = build_features(compound, tyre_age, stint_lap_times_s, lap_number, total_laps)
    if row is None:
        return None

    rule_next = rule_based_next_lap(stint_lap_times_s)
    artifact = _load_artifact()
    assumptions = ["dry conditions", "green-flag lap (no SC/VSC)", "no traffic"]

    if artifact is None:
        return _fallback(row, rule_next, compound, assumptions)

    delta = float(artifact["model"].predict([row.features])[0])
    predicted = round(row.baseline_s + delta, 3)
    mae = artifact.get("metrics", {}).get("test_mae_s")
    confidence = _confidence_from_mae(mae, row.clean_lap_count)

    reasoning = [
        f"Stint baseline {row.baseline_s:.3f}s (median of {row.clean_lap_count} clean laps"
        + (f" on {compound}" if compound else "")
        + ")",
        f"Model predicts {delta:+.3f}s vs baseline for tyre age {tyre_age + 1} "
        f"→ {predicted:.3f}s next lap",
    ]
    if rule_next is not None:
        diff = predicted - rule_next
        if abs(diff) < 0.15:
            reasoning.append(
                f"rule-based linear extrapolation agrees ({rule_next:.3f}s, within {abs(diff):.2f}s)"
            )
        else:
            reasoning.append(
                f"rule-based linear extrapolation says {rule_next:.3f}s — model deviates {diff:+.2f}s, "
                "trusting learned tyre-age behaviour over straight-line trend"
            )
    if mae is not None:
        reasoning.append(f"Model held-out MAE {mae:.3f}s/lap across unseen races")

    return PacePredictionResult(
        predicted_next_lap_s=predicted,
        predicted_delta_s=round(delta, 3),
        baseline_s=row.baseline_s,
        last_lap_s=row.last_lap_s,
        rule_next_lap_s=rule_next,
        engine=ENGINE_ML,
        confidence=confidence,
        model_mae_s=round(mae, 3) if mae is not None else None,
        reasoning=reasoning,
        assumptions=assumptions,
    )


def _fallback(
    row: FeatureRow,
    rule_next: float | None,
    compound: str | None,
    assumptions: list[str],
) -> PacePredictionResult:
    predicted = rule_next if rule_next is not None else row.last_lap_s
    slope = row.deg_slope
    reasoning = [
        "No trained pace model available — using rule-based linear extrapolation",
        f"Stint baseline {row.baseline_s:.3f}s (median of {row.clean_lap_count} clean laps"
        + (f" on {compound}" if compound else "")
        + ")",
    ]
    if slope is None:
        reasoning.append(
            f"Stint too short to fit a trend ({row.clean_lap_count} clean laps, "
            f"need {MIN_CLEAN_LAPS + 1}+) — repeating last clean lap"
        )
        confidence = 0.4
    else:
        reasoning.append(f"Last clean lap {row.last_lap_s:.3f}s + fitted slope {max(slope, 0):.3f} s/lap")
        confidence = 0.55
    return PacePredictionResult(
        predicted_next_lap_s=predicted,
        predicted_delta_s=round(predicted - row.baseline_s, 3),
        baseline_s=row.baseline_s,
        last_lap_s=row.last_lap_s,
        rule_next_lap_s=rule_next,
        engine=ENGINE_FALLBACK,
        confidence=confidence,
        model_mae_s=None,
        reasoning=reasoning,
        assumptions=assumptions,
    )
