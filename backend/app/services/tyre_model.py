"""Rule-based tyre degradation model.

Pure functions over plain Python data — no FastF1 objects — so this module is
unit-testable offline and swappable for a learned model behind the same
interface.

Method: fit a linear trend (numpy polyfit, degree 1) to clean lap times in the
current stint. The slope is the degradation rate in s/lap. Remaining life is
the compound's base life scaled by how the observed slope compares to the
expected slope for that compound.
"""
from dataclasses import dataclass

import numpy as np

# Typical dry-compound characteristics. Named constants now; learned per-track
# parameters in the learned tyre model.
COMPOUND_BASE_LIFE = {"SOFT": 20, "MEDIUM": 30, "HARD": 40, "INTERMEDIATE": 30, "WET": 30}
EXPECTED_DEG_S_PER_LAP = {"SOFT": 0.15, "MEDIUM": 0.08, "HARD": 0.05, "INTERMEDIATE": 0.10, "WET": 0.10}
OUTLIER_THRESHOLD = 1.07  # laps slower than 107% of stint median are traffic/errors, not deg
MIN_LAPS_FOR_FIT = 4


@dataclass
class DegradationEstimate:
    degradation_s_per_lap: float
    estimated_life_laps: int
    laps_remaining: int
    life_used_pct: float
    confidence: float
    reasoning: list[str]


def clean_stint_laps(lap_times_s: list[float]) -> list[float]:
    """Drop outliers (traffic, mistakes, safety car) that would corrupt the fit."""
    if not lap_times_s:
        return []
    median = float(np.median(lap_times_s))
    return [t for t in lap_times_s if t <= median * OUTLIER_THRESHOLD]


def fit_degradation_rate(lap_times_s: list[float]) -> float | None:
    """Linear trend of clean lap times. Positive slope = losing time each lap.

    Returns None when the stint is too short to fit reliably.
    """
    clean = clean_stint_laps(lap_times_s)
    if len(clean) < MIN_LAPS_FOR_FIT:
        return None
    x = np.arange(len(clean), dtype=float)
    slope, _ = np.polyfit(x, np.array(clean), 1)
    return float(slope)


def estimate_degradation(
    compound: str | None,
    tyre_age_laps: int,
    stint_lap_times_s: list[float],
) -> DegradationEstimate:
    """Estimate tyre state from stint history.

    Life scaling: if the tyre degrades twice as fast as expected for its
    compound, its usable life is roughly halved (clamped to 0.5x-1.5x so one
    noisy stint can't produce absurd estimates).
    """
    unknown = not compound
    compound = (compound or "MEDIUM").upper()
    base_life = COMPOUND_BASE_LIFE.get(compound, 30)
    expected_deg = EXPECTED_DEG_S_PER_LAP.get(compound, 0.08)

    reasoning: list[str] = []
    if unknown:
        reasoning.append("Tyre compound not recorded for this race (no tyre data before 2023) — MEDIUM assumed")
    slope = fit_degradation_rate(stint_lap_times_s)

    if slope is None:
        # Not enough data: fall back to compound averages at low confidence.
        deg = expected_deg
        confidence = 0.4
        reasoning.append(
            f"Stint too short ({len(stint_lap_times_s)} laps) for trend fit; "
            f"using {compound} average of {expected_deg:.2f} s/lap"
        )
    else:
        deg = max(slope, 0.0)  # negative slope = track evolution; treat as no deg
        confidence = min(0.9, 0.5 + 0.05 * len(stint_lap_times_s))
        reasoning.append(
            f"Fitted degradation of {deg:.2f} s/lap from {len(stint_lap_times_s)}-lap stint"
        )
        if slope < 0:
            reasoning.append("Lap times improving (fuel burn/track evolution outweighs deg)")

    scale = np.clip(expected_deg / deg, 0.5, 1.5) if deg > 0 else 1.5
    estimated_life = int(round(base_life * float(scale)))
    laps_remaining = max(estimated_life - tyre_age_laps, 0)
    life_used = min(tyre_age_laps / estimated_life, 1.0) if estimated_life else 1.0

    reasoning.append(
        f"{compound} base life {base_life} laps, adjusted to {estimated_life} "
        f"for observed wear; {tyre_age_laps} laps used ({life_used:.0%})"
    )

    return DegradationEstimate(
        degradation_s_per_lap=round(deg, 3),
        estimated_life_laps=estimated_life,
        laps_remaining=laps_remaining,
        life_used_pct=round(life_used * 100, 1),
        confidence=round(confidence * (0.7 if unknown else 1.0), 2),
        reasoning=reasoning,
    )
