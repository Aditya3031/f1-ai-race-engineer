"""Session data endpoints: schedule, results, laps, stints."""
from fastapi import APIRouter, HTTPException, Query

from app.schemas.models import DriverResult, Lap, RaceReplayResponse, RaceStintsResponse
from app.services import fastf1_service

router = APIRouter(prefix="/api/sessions", tags=["sessions"])


@router.get(
    "/{year}/{round_num}/replay",
    response_model=RaceReplayResponse,
    summary="Timing data for the full-field race replay",
)
def race_replay(year: int, round_num: int):
    try:
        data = fastf1_service.get_race_replay(year, round_num)
    except Exception as exc:
        raise HTTPException(502, f"Could not load replay data: {exc}") from exc
    if not data["drivers"]:
        raise HTTPException(404, f"No replay data for {year} round {round_num}")
    return data


@router.get(
    "/{year}/{round_num}/stints",
    response_model=RaceStintsResponse,
    summary="Actual pit strategies of every driver, as raced",
)
def race_stints(year: int, round_num: int):
    try:
        data = fastf1_service.get_race_stints(year, round_num)
    except Exception as exc:
        raise HTTPException(502, f"Could not load race stints: {exc}") from exc
    if not data["drivers"]:
        raise HTTPException(404, f"No stint data for {year} round {round_num}")
    return data


@router.get("/{year}/{round_num}/qualifying", summary="Qualifying classification with gaps to pole")
def qualifying(year: int, round_num: int):
    from app.services.results_features import fetch_qualifying_grid, fetch_round_quali_gaps

    try:
        positions = fetch_qualifying_grid(year, round_num)
        gaps = fetch_round_quali_gaps(year, round_num)
    except Exception as exc:
        raise HTTPException(502, f"Could not load qualifying: {exc}") from exc
    if not positions:
        raise HTTPException(404, f"No qualifying data for {year} round {round_num}")
    return [
        {"position": p, "driver_code": code, "gap_to_pole_s": gaps.get(code)}
        for code, p in sorted(positions.items(), key=lambda kv: kv[1])
    ]


@router.get("/{year}/schedule", summary="Race calendar for a season")
def schedule(year: int):
    if not 2018 <= year <= 2026:
        raise HTTPException(400, "Year must be between 2018 and 2026 (FastF1 coverage)")
    try:
        return fastf1_service.get_schedule(year)
    except Exception as exc:  # FastF1 raises assorted errors for missing data
        raise HTTPException(502, f"Could not load {year} schedule: {exc}") from exc


@router.get("/{year}/{round_num}/results", response_model=list[DriverResult], summary="Session classification")
def results(year: int, round_num: int, session_type: str = Query("R", pattern="^(R|Q|S|FP1|FP2|FP3)$")):
    try:
        return fastf1_service.get_results(year, round_num, session_type)
    except Exception as exc:
        raise HTTPException(502, f"Could not load session: {exc}") from exc


@router.get("/{year}/{round_num}/laps/{driver_code}", response_model=list[Lap], summary="All laps for a driver")
def laps(year: int, round_num: int, driver_code: str):
    try:
        data = fastf1_service.get_driver_laps(year, round_num, driver_code.upper())
    except Exception as exc:
        raise HTTPException(502, f"Could not load laps: {exc}") from exc
    if not data:
        raise HTTPException(404, f"No laps found for driver '{driver_code}'")
    return data
