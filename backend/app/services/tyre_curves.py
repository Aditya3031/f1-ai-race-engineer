"""Learned tyre model — shared by ml/train_tyre_model.py and the strategy optimizer.

The learned quantity is a lap's pace delta vs the driver's race-median clean
lap, as a function of compound, tyre age, race progress (fuel proxy) and track
temperature. Normalizing per driver-race removes car/driver/track base pace
while KEEPING what strategy needs: compound base-pace offsets, fuel gain and
degradation shape are all in the target.

The heuristic tyre_model.py stays as the per-stint live estimator; this model
answers "what will lap N on a 12-lap-old medium cost at 38°C track temp?" —
the question a strategy simulator has to ask thousands of times.
"""
import logging
from functools import lru_cache

import numpy as np

from app.core.config import settings
from app.services.tyre_model import clean_stint_laps

logger = logging.getLogger(__name__)

TYRE_FEATURE_NAMES = [
    "tyre_age",
    "race_progress",   # lap / total_laps — fuel load proxy
    "track_temp_c",
    "is_soft",
    "is_medium",
    "is_hard",
]

DRY = ("SOFT", "MEDIUM", "HARD")
MIN_STINT_CLEAN_LAPS = 5
DEFAULT_TRACK_TEMP = 35.0


def compound_onehot(compound: str) -> list[float]:
    c = (compound or "").upper()
    return [1.0 if c == k else 0.0 for k in DRY]


def build_race_samples(laps_by_driver: dict[str, list[dict]], total_laps: int, track_temp: float):
    """(X, y) rows for one race from serialized laps (fastf1_service.get_driver_laps).

    Target: clean-lap time minus the driver's race median clean-lap time.
    Skips wet/inter stints and stints too short to carry signal.
    """
    X: list[list[float]] = []
    y: list[float] = []
    for laps in laps_by_driver.values():
        clean = [
            l
            for l in laps
            if l["lap_time_s"] is not None
            and not l["is_pit_in"]
            and not l["is_pit_out"]
            and l.get("track_status") == "1"
            and (l["compound"] or "").upper() in DRY
        ]
        if len(clean) < 15:
            continue
        # 107% filter guards the median against straggling laps behind SC etc.
        times = clean_stint_laps([l["lap_time_s"] for l in clean])
        if not times:
            continue
        race_median = float(np.median(times))

        stints: dict[int, list[dict]] = {}
        for l in clean:
            if l["stint"] is not None:
                stints.setdefault(l["stint"], []).append(l)
        for stint_laps in stints.values():
            if len(stint_laps) < MIN_STINT_CLEAN_LAPS:
                continue
            for l in stint_laps:
                age = l["tyre_life"]
                if age is None or age <= 0:
                    continue
                X.append(
                    [
                        float(age),
                        l["lap_number"] / total_laps if total_laps else 0.0,
                        track_temp,
                        *compound_onehot(l["compound"]),
                    ]
                )
                y.append(l["lap_time_s"] - race_median)
    return X, y


@lru_cache(maxsize=1)
def _load_artifact() -> dict | None:
    path = settings.tyre_model_path
    if not path.exists():
        logger.info("No tyre curve artifact at %s", path)
        return None
    try:
        import joblib

        artifact = joblib.load(path)
    except Exception:
        logger.exception("Failed to load tyre curve artifact %s", path)
        return None
    if artifact.get("feature_names") != TYRE_FEATURE_NAMES:
        logger.warning("Tyre curve artifact features are stale — retrain; ignoring artifact")
        return None
    return artifact


def curves_available() -> bool:
    return _load_artifact() is not None


def curve_sigma() -> float:
    art = _load_artifact()
    return float(art.get("sigma", 0.6)) if art else 0.6


def predict_lap_deltas(
    compound: str,
    ages: np.ndarray,
    lap_numbers: np.ndarray,
    total_laps: int,
    track_temp_c: float | None,
) -> np.ndarray | None:
    """Pace delta vs race-median for each (age, lap) pair. None without artifact."""
    artifact = _load_artifact()
    if artifact is None:
        return None
    temp = track_temp_c if track_temp_c is not None else DEFAULT_TRACK_TEMP
    onehot = compound_onehot(compound)
    X = np.column_stack(
        [
            ages.astype(float),
            lap_numbers.astype(float) / max(total_laps, 1),
            np.full(len(ages), temp),
            np.tile(onehot, (len(ages), 1)),
        ]
    )
    return np.asarray(artifact["model"].predict(X), dtype=float)
