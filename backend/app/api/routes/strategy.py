"""Strategy & tyre analysis endpoints — the explainable-AI surface of the rule baseline."""
from fastapi import APIRouter, HTTPException, Query

from app.core.config import settings
from app.schemas.models import StrategyRecommendation, TyreAnalysis
from app.services import fastf1_service
from app.services.strategy import RaceContext, recommend
from app.services.tyre_model import estimate_degradation

router = APIRouter(prefix="/api/strategy", tags=["strategy"])


@router.get("/{year}/{round_num}/tyres/{driver_code}", response_model=TyreAnalysis, summary="Tyre degradation analysis")
def tyre_analysis(year: int, round_num: int, driver_code: str, lap: int = Query(ge=1)):
    driver_code = driver_code.upper()
    try:
        state = fastf1_service.get_stint_state(year, round_num, driver_code, lap)
    except Exception as exc:
        raise HTTPException(502, f"Could not load session data: {exc}") from exc
    if not state["stint_lap_times"] and state["tyre_age"] == 0:
        raise HTTPException(404, f"No stint data for {driver_code} at lap {lap}")

    est = estimate_degradation(state["compound"], state["tyre_age"], state["stint_lap_times"])
    return TyreAnalysis(
        driver_code=driver_code,
        compound=state["compound"],
        tyre_age_laps=state["tyre_age"],
        estimated_life_laps=est.estimated_life_laps,
        life_used_pct=est.life_used_pct,
        degradation_s_per_lap=est.degradation_s_per_lap,
        laps_remaining_estimate=est.laps_remaining,
        confidence=est.confidence,
        reasoning=est.reasoning,
        data_used=["stint_lap_times", "tyre_age", "compound"],
        assumptions=["dry conditions", "linear degradation within stint"],
    )


@router.get(
    "/{year}/{round_num}/recommendation/{driver_code}",
    response_model=StrategyRecommendation,
    summary="Pit strategy recommendation",
)
def strategy_recommendation(year: int, round_num: int, driver_code: str, lap: int = Query(ge=1)):
    driver_code = driver_code.upper()
    try:
        state = fastf1_service.get_stint_state(year, round_num, driver_code, lap)
        gaps = fastf1_service.get_gaps(year, round_num, driver_code, lap)
    except Exception as exc:
        raise HTTPException(502, f"Could not load session data: {exc}") from exc
    if not state["stint_lap_times"] and state["tyre_age"] == 0:
        raise HTTPException(404, f"No stint data for {driver_code} at lap {lap}")

    est = estimate_degradation(state["compound"], state["tyre_age"], state["stint_lap_times"])
    ctx = RaceContext(
        lap=lap,
        total_laps=state["total_laps"] or lap + 20,
        gap_ahead_s=gaps["gap_ahead_s"],
        gap_behind_s=gaps["gap_behind_s"],
        rival_ahead_tyre_age=gaps["ahead_tyre_age"],
        rival_behind_tyre_age=gaps["behind_tyre_age"],
        pit_loss_s=settings.default_pit_loss_s,
    )
    decision = recommend(est, ctx, state["tyre_age"])
    return StrategyRecommendation(
        driver_code=driver_code,
        lap=lap,
        recommendation=decision.action,
        expected_gain_s=decision.expected_gain_s,
        confidence=decision.confidence,
        reasoning=decision.reasoning,
        data_used=["stint_lap_times", "tyre_age", "gaps_to_rivals", "rival_tyre_ages"],
        assumptions=decision.assumptions,
    )
