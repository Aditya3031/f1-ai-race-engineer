"""Free-practice long-run pace — the strongest 'this weekend' signal.

Pit walls trust FP2 long runs over anything historical: they show the actual
car on actual fuel at the actual track. Per driver we take the best stint of
5+ laps (median of its clean laps) and express it as a gap to the session's
best long run. Fed to the race forecast as `fp_longrun_gap_s`.

Sessions are loaded via FastF1 (FP2, falling back to FP1/FP3 on sprint
weekends) and come from the same disk cache as everything else.
"""
import logging

import numpy as np

from app.services.tyre_model import clean_stint_laps

logger = logging.getLogger(__name__)

MIN_LONGRUN_LAPS = 5
PRACTICE_ORDER = ("FP2", "FP1", "FP3")


def fetch_fp_longrun_gaps(season: int, round_number: int) -> dict[str, float]:
    """driver code -> long-run pace gap to the best car (s/lap).

    Empty dict when no practice session is available (future race, testing
    formats, data gaps) — callers impute.
    """
    from app.services import fastf1_service  # enables the FastF1 cache

    session = None
    for session_type in PRACTICE_ORDER:
        try:
            import fastf1

            session = fastf1.get_session(season, round_number, session_type)
            session.load(telemetry=False, weather=False, messages=False)
            break
        except Exception:
            session = None
    if session is None:
        return {}

    longruns: dict[str, float] = {}
    try:
        for driver in session.laps["Driver"].unique():
            laps = session.laps.pick_drivers(driver)
            best = None
            for _, stint_laps in laps.groupby("Stint"):
                times = [
                    t.total_seconds()
                    for t, pit_in, pit_out in zip(
                        stint_laps["LapTime"], stint_laps["PitInTime"], stint_laps["PitOutTime"]
                    )
                    if t == t and pit_in != pit_in and pit_out != pit_out  # NaN checks
                ]
                clean = clean_stint_laps(times)
                if len(clean) < MIN_LONGRUN_LAPS:
                    continue
                pace = float(np.median(clean))
                if best is None or pace < best:
                    best = pace
            if best is not None:
                longruns[str(driver)] = best
    except Exception:
        logger.exception("Long-run extraction failed for %s R%s", season, round_number)
        return {}

    if not longruns:
        return {}
    fastest = min(longruns.values())
    return {code: round(pace - fastest, 3) for code, pace in longruns.items()}
