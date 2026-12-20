"""Telemetry endpoints — per-lap car+GPS data for the track map and traces.

First request for a session downloads car and position streams (~1-2 min);
they land in the same FastF1 disk cache as timing data, instant afterwards.
"""
from fastapi import APIRouter, HTTPException, Query

from app.core.config import settings
from app.schemas.models import DuelResponse, TelemetryComparison
from app.services import duel, fastf1_service

router = APIRouter(prefix="/api/telemetry", tags=["telemetry"])

_TELEMETRY_DISABLED_MSG = (
    "Telemetry is disabled on this deployment — full-field car+GPS data can run "
    "into hundreds of MB per session, more than this host's memory budget. "
    "Every other feature (forecasts, strategy, results, replay) is unaffected. "
    "Run the app locally, or deploy the backend with F1_ENABLE_TELEMETRY=true "
    "on a host with 2GB+ RAM, to use this feature."
)


def _require_telemetry_enabled() -> None:
    if not settings.enable_telemetry:
        raise HTTPException(503, _TELEMETRY_DISABLED_MSG)


@router.get(
    "/{year}/{round_num}/duel",
    response_model=DuelResponse,
    summary="Fastest-lap duel between 2-4 drivers with corner analysis",
)
def fastest_lap_duel(
    year: int,
    round_num: int,
    drivers: str = Query(min_length=2),
    session: str = Query("R", pattern="^(R|Q)$"),
):
    _require_telemetry_enabled()
    codes = list(dict.fromkeys(c.strip().upper() for c in drivers.split(",") if c.strip()))
    if not 2 <= len(codes) <= 4:
        raise HTTPException(422, "Pass 2-4 comma-separated driver codes, e.g. drivers=VER,HAM")
    try:
        payload = fastf1_service.get_duel_payload(year, round_num, codes, session)
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc
    except Exception as exc:
        raise HTTPException(502, f"Telemetry unavailable for this session (FastF1: {exc})") from exc

    analysis = duel.analyze_duel(payload["corners"], payload["drivers"])
    by_code = {a["driver_code"]: a for a in analysis["analyses"]}
    return DuelResponse(
        event_name=payload["event_name"],
        corners=analysis["corners"],
        drivers=[
            {
                **d,
                "strengths": by_code[d["driver_code"]]["strengths"],
                "weaknesses": by_code[d["driver_code"]]["weaknesses"],
            }
            for d in payload["drivers"]
        ],
    )


@router.get(
    "/{year}/{round_num}/comparison/{driver_code}",
    response_model=TelemetryComparison,
    summary="Selected lap vs session-best lap telemetry",
)
def telemetry_comparison(year: int, round_num: int, driver_code: str, lap: int = Query(ge=1)):
    _require_telemetry_enabled()
    driver_code = driver_code.upper()
    try:
        data = fastf1_service.get_lap_telemetry_comparison(year, round_num, driver_code, lap)
    except Exception as exc:
        raise HTTPException(
            502, f"Telemetry unavailable for this session (FastF1: {exc})"
        ) from exc
    if data is None:
        raise HTTPException(404, f"No lap {lap} for {driver_code} in {year} round {round_num}")
    if not data["selected"]["samples"]:
        raise HTTPException(404, f"No telemetry recorded for {driver_code} lap {lap}")
    return data


@router.get(
    "/{year}/{round_num}/lab",
    summary="3D circuit lab: track geometry, fastest laps, racing lines and comparisons",
)
def circuit_lab(
    year: int,
    round_num: int,
    drivers: str = Query("", description="Up to 4 comma-separated codes; default = the 3 fastest"),
    session: str = Query("Q", pattern="^(R|Q)$"),
):
    from app.services import lab

    codes = tuple(dict.fromkeys(c.strip().upper() for c in drivers.split(",") if c.strip()))
    if len(codes) > lab.MAX_DRIVERS:
        raise HTTPException(422, f"Pick at most {lab.MAX_DRIVERS} drivers")
    try:
        return lab.build_lab(year, round_num, session, codes)
    except lab.LabUnavailable as exc:
        raise HTTPException(404, str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(404, str(exc)) from exc
    except Exception as exc:
        raise HTTPException(502, f"Could not build the circuit lab: {exc}") from exc
