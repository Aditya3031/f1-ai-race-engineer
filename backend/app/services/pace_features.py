"""Feature engineering for the lap-time regression model.

This module builds features for BOTH training (ml/train_pace_model.py) and
serving (pace_model.py) so the two can never drift apart — the artifact stores
FEATURE_NAMES and serving refuses artifacts built against a different list.

Everything is computed relative to the current stint's clean-lap median (the
"baseline"): the model predicts the next lap's *delta* vs that baseline rather
than an absolute time. That removes track/car/driver base pace from the
problem, so one model generalizes to circuits and drivers it has never seen.
"""
from dataclasses import dataclass

import numpy as np

from app.services.tyre_model import clean_stint_laps, fit_degradation_rate

FEATURE_NAMES = [
    "next_tyre_age",        # tyre age the predicted lap will be driven on
    "stint_clean_laps",     # how much evidence the stint has produced
    "last_delta_s",         # last clean lap vs stint baseline
    "mean3_delta_s",        # mean of last 3 clean laps vs baseline
    "deg_slope_s_per_lap",  # fitted linear degradation within the stint
    "race_progress",        # lap / total_laps — fuel load proxy
    "is_soft",
    "is_medium",
    "is_hard",
]

MIN_CLEAN_LAPS = 3  # below this a stint baseline/trend is meaningless
DRY_COMPOUNDS = ("SOFT", "MEDIUM", "HARD")


@dataclass
class FeatureRow:
    """Feature vector plus the stint context needed to interpret a prediction."""

    features: list[float]        # ordered as FEATURE_NAMES
    baseline_s: float            # stint clean-lap median; predictions are deltas to this
    last_lap_s: float            # most recent clean lap
    clean_lap_count: int
    deg_slope: float | None      # None when the stint is too short to fit


def build_features(
    compound: str | None,
    tyre_age: int,
    stint_lap_times_s: list[float],
    lap_number: int,
    total_laps: int,
) -> FeatureRow | None:
    """Feature row for predicting the lap AFTER the last one in the stint list.

    Returns None when there are fewer than MIN_CLEAN_LAPS clean laps — callers
    must fall back to compound averages rather than trust a fit on noise.
    """
    usable = [t for t in stint_lap_times_s if t is not None]
    clean = clean_stint_laps(usable)
    if len(clean) < MIN_CLEAN_LAPS:
        return None

    baseline = float(np.median(clean))
    slope = fit_degradation_rate(usable)
    compound = (compound or "").upper()
    progress = lap_number / total_laps if total_laps > 0 else 0.0

    features = [
        float(tyre_age + 1),
        float(len(clean)),
        clean[-1] - baseline,
        float(np.mean(clean[-3:])) - baseline,
        slope if slope is not None else 0.0,
        min(progress, 1.0),
        1.0 if compound == "SOFT" else 0.0,
        1.0 if compound == "MEDIUM" else 0.0,
        1.0 if compound == "HARD" else 0.0,
    ]
    return FeatureRow(
        features=features,
        baseline_s=round(baseline, 3),
        last_lap_s=round(clean[-1], 3),
        clean_lap_count=len(clean),
        deg_slope=slope,
    )


def rule_based_next_lap(stint_lap_times_s: list[float]) -> float | None:
    """Rule-baseline prediction: last clean lap plus the fitted degradation slope.

    This is what the rule-based tyre model's linear fit implies for the next lap, and is
    both the comparison baseline the ML model must beat and the serving fallback
    when no artifact is available.
    """
    usable = [t for t in stint_lap_times_s if t is not None]
    clean = clean_stint_laps(usable)
    if not clean:
        return None
    slope = fit_degradation_rate(usable)
    deg = max(slope, 0.0) if slope is not None else 0.0
    return round(clean[-1] + deg, 3)
