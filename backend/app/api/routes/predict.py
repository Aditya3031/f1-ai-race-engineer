"""Prediction endpoints — ML forecasts with the same explainable contract."""
from dataclasses import asdict

import logging

from fastapi import APIRouter, HTTPException, Query

from app.core import store

from dataclasses import asdict as dc_asdict

from app.schemas.models import (
    ChampionshipForecast,
    PacePrediction,
    ResultsForecast,
    StrategyForecast,
    UndercutAnalysis,
)
from app.services import championship, fastf1_service, pace_model, results_model, strategy_optimizer, weather
from app.services.pace_features import MIN_CLEAN_LAPS
from app.services.results_model import _event_name

router = APIRouter(prefix="/api/predict", tags=["predict"])
logger = logging.getLogger(__name__)


@router.get(
    "/{year}/{round_num}/results",
    response_model=ResultsForecast,
    summary="Full-field race outcome forecast",
)
def results_forecast(year: int, round_num: int):
    try:
        forecast = results_model.forecast_race(year, round_num)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except Exception as exc:
        # Upstream timing data unavailable: serve the last stored forecast
        # for this round rather than failing the dashboard.
        stored = store.get_forecast(year, round_num)
        if stored is not None:
            stored["stale"] = True
            return stored
        raise HTTPException(502, f"Could not build forecast: {exc}") from exc
    if forecast is None:
        raise HTTPException(
            503,
            "No trained results model — run ml/train_results_model.py first",
        )
    response = ResultsForecast(
        year=forecast.year,
        round=forecast.round,
        event_name=forecast.event_name,
        grid_known=forecast.grid_known,
        drivers=[asdict(d) for d in forecast.drivers],
        confidence=forecast.confidence,
        reasoning=forecast.reasoning,
        data_used=["season_results_2018+", "qualifying_grid", "rolling_driver_form", "team_form", "track_history"],
        assumptions=forecast.assumptions,
    )
    try:
        store.save_forecast(response.model_dump(), model=results_model.model_name())
    except Exception:  # the store is best-effort; never fail a forecast over it
        logger.exception("could not persist forecast %s/%s", year, round_num)
    return response


@router.get("/{year}/scorecard", summary="Model accuracy vs reality, round by round")
def scorecard(year: int):
    try:
        result = results_model.season_scorecard(year)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except Exception as exc:
        raise HTTPException(502, f"Could not build scorecard: {exc}") from exc
    if result is None:
        raise HTTPException(503, "No trained results model — run ml/train_results_model.py first")
    return result


@router.get(
    "/{year}/championship",
    response_model=ChampionshipForecast,
    summary="Season title probabilities (season simulation)",
)
def championship_forecast(year: int):
    try:
        result = championship.project_championship(year)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    except Exception as exc:
        raise HTTPException(502, f"Could not project championship: {exc}") from exc
    if result is None:
        raise HTTPException(503, "No trained results model — run ml/train_results_model.py first")
    return ChampionshipForecast(
        year=result["year"],
        rounds_completed=result["rounds_completed"],
        rounds_remaining=result["rounds_remaining"],
        drivers=[dc_asdict(d) for d in result["drivers"]],
        teams=[dc_asdict(t) for t in result["teams"]],
        confidence=0.5,
        reasoning=[
            f"{result['rounds_completed']} rounds scored (Ergast points, sprints included); "
            f"{result['rounds_remaining']} rounds simulated {result['n_sims']} times each",
            "Every remaining round uses its pre-quali race forecast and the same "
            "calibrated race noise model — per-race and title odds tell one story",
        ],
        data_used=["season_points", "per_round_forecasts", "dnf_rates", "team_correlation"],
        assumptions=[
            "current lineup finishes the season",
            "no sprint or fastest-lap points for future rounds",
            "no mid-season car development shocks",
        ],
    )


@router.get(
    "/{year}/{round_num}/strategy",
    response_model=StrategyForecast,
    summary="Optimal tyre-split plans (strategy optimizer)",
)
def strategy_forecast(year: int, round_num: int):
    try:
        result = strategy_optimizer.optimize(year, round_num)
    except Exception as exc:
        raise HTTPException(502, f"Could not optimize strategy: {exc}") from exc
    if result is None:
        raise HTTPException(503, "No trained tyre curves — run ml/train_tyre_model.py first")

    wx = result["weather"]
    reasoning = [
        f"Priced {result['n_plans_considered']} candidate plans over {result['total_laps']} laps "
        f"with learned per-compound degradation curves (tyre model)",
        f"Track temp {wx.track_temp_c if wx.track_temp_c is not None else '?'}°C "
        f"({wx.source}) — degradation scales with temperature",
        "Monte Carlo over ±15% compound deg uncertainty and a 60% safety-car lottery "
        "(a stop under SC costs ~45% of normal pit loss)",
        "Stint realism guard: no stint beyond 125% of typical compound life "
        "(S20/M30/H40), and every lap past life pays an escalating wear penalty",
    ]
    if wx.rain_probability is not None and wx.rain_probability >= 0.3:
        reasoning.append(
            f"Rain probability {wx.rain_probability:.0%} — dry plans below become invalid if it rains"
        )
    confidence = 0.6 if wx.source.startswith("fastf1") else 0.5 if "forecast" in wx.source else 0.4

    return StrategyForecast(
        year=year,
        round=round_num,
        event_name=_event_name(year, round_num),
        total_laps=result["total_laps"],
        track_temp_c=wx.track_temp_c,
        air_temp_c=wx.air_temp_c,
        rain_probability=wx.rain_probability,
        weather_source=wx.source,
        plans=[
            {
                "stints": p.stints,
                "pit_laps": p.pit_laps,
                "stops": p.stops,
                "expected_delta_s": p.expected_delta_s,
                "p_best": p.p_best,
            }
            for p in result["plans"]
        ],
        confidence=confidence,
        reasoning=reasoning,
        data_used=["tyre_curves (26k laps, 28 races)", "race_weather", "pit_loss_default"],
        assumptions=[
            f"pit_loss={result['pit_loss_s']:.0f}s uniform",
            "dry race",
            "no traffic/position modelling — pure pace",
            f"P(safety car)={strategy_optimizer.P_SAFETY_CAR:.0%}",
        ],
    )


@router.get(
    "/{year}/{round_num}/undercut/{driver_code}",
    response_model=UndercutAnalysis,
    summary="Learned undercut EV vs the car ahead (strategy optimizer)",
)
def undercut_analysis(year: int, round_num: int, driver_code: str, lap: int = Query(ge=1)):
    driver_code = driver_code.upper()
    try:
        state = fastf1_service.get_stint_state(year, round_num, driver_code, lap)
        gaps = fastf1_service.get_gaps(year, round_num, driver_code, lap)
    except Exception as exc:
        raise HTTPException(502, f"Could not load session data: {exc}") from exc

    base = dict(
        driver_code=driver_code,
        lap=lap,
        data_used=["gaps", "rival_compound_and_age", "tyre_curves", "track_temp"],
        assumptions=[
            "equal car pace (curves are race-median-relative)",
            f"out-lap penalty {strategy_optimizer.OUT_LAP_PENALTY_S:.0f}s",
            "rival covers the stop one lap later",
        ],
    )
    if gaps["gap_ahead_s"] is None:
        return UndercutAnalysis(
            **base,
            verdict="NO_TARGET",
            confidence=0.9,
            reasoning=["Leading the race — no car ahead to undercut"],
        )

    wx = weather.get_race_weather(year, round_num)
    result = strategy_optimizer.undercut_ev(
        our_compound=state["compound"],
        our_age=state["tyre_age"],
        rival_compound=gaps["ahead_compound"],
        rival_age=gaps["ahead_tyre_age"],
        gap_ahead_s=gaps["gap_ahead_s"],
        lap=lap,
        total_laps=state["total_laps"] or lap + 20,
        track_temp_c=wx.track_temp_c,
    )
    if result is None:
        raise HTTPException(503, "No trained tyre curves — run ml/train_tyre_model.py first")

    ev = result["ev_s"]
    verdict = "UNDERCUT_WORKS" if ev > 0.3 else "MARGINAL" if ev > -0.5 else "UNDERCUT_FAILS"
    rival = gaps["ahead_driver"]
    reasoning = [
        f"Gap to {rival}: {gaps['gap_ahead_s']:.1f}s; they are on "
        f"{gaps['ahead_compound'] or '?'} aged {gaps['ahead_tyre_age'] or '?'} laps",
        f"Fresh {result['best_compound']} out-lap (+{result['out_lap_penalty_s']:.0f}s cold-tyre "
        f"penalty) vs their worn lap prices the undercut at {ev:+.2f}s",
        f"If neither car stops, the gap trends {result['stay_out_drift_s']:+.2f}s over 5 laps"
        if result["stay_out_drift_s"] is not None
        else "Stay-out drift unavailable",
    ]
    return UndercutAnalysis(
        **base,
        verdict=verdict,
        rival_ahead=rival,
        gap_ahead_s=gaps["gap_ahead_s"],
        ev_s=ev,
        best_compound=result["best_compound"],
        stay_out_drift_s=result["stay_out_drift_s"],
        confidence=0.55,
        reasoning=reasoning,
    )


@router.get(
    "/{year}/{round_num}/pace/{driver_code}",
    response_model=PacePrediction,
    summary="Next-lap pace prediction",
)
def pace_prediction(year: int, round_num: int, driver_code: str, lap: int = Query(ge=1)):
    driver_code = driver_code.upper()
    try:
        state = fastf1_service.get_stint_state(year, round_num, driver_code, lap)
    except Exception as exc:
        raise HTTPException(502, f"Could not load session data: {exc}") from exc
    if not state["stint_lap_times"] and state["tyre_age"] == 0:
        raise HTTPException(404, f"No stint data for {driver_code} at lap {lap}")

    result = pace_model.predict_next_lap(
        compound=state["compound"],
        tyre_age=state["tyre_age"],
        stint_lap_times_s=state["stint_lap_times"],
        lap_number=lap,
        total_laps=state["total_laps"],
    )
    if result is None:
        raise HTTPException(
            422,
            f"Current stint has fewer than {MIN_CLEAN_LAPS} clean laps at lap {lap} — "
            "pick a lap deeper into the stint",
        )

    return PacePrediction(
        driver_code=driver_code,
        lap=lap,
        engine=result.engine,
        predicted_next_lap_s=result.predicted_next_lap_s,
        predicted_delta_s=result.predicted_delta_s,
        baseline_s=result.baseline_s,
        last_lap_s=result.last_lap_s,
        rule_next_lap_s=result.rule_next_lap_s,
        model_mae_s=result.model_mae_s,
        confidence=result.confidence,
        reasoning=result.reasoning,
        data_used=["stint_lap_times", "tyre_age", "compound", "race_progress"],
        assumptions=result.assumptions,
    )
