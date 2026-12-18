"""Race weather: actuals for past races, Open-Meteo forecasts for future ones.

Three sources, best first:
  1. FastF1 session weather (real per-minute TrackTemp) for races we have run
  2. Open-Meteo hourly forecast (free, keyless) inside its ~16-day horizon
  3. Open-Meteo archive for the same date last year — climatology fallback

Circuit coordinates come from the Jolpica circuits API. Track temperature is
only measured in source 1; forecasts estimate it as air + 11°C (typical sunny
offset), stated in `source` so downstream reasoning can flag it.
"""
import logging
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from functools import lru_cache

import requests

logger = logging.getLogger(__name__)

FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
ARCHIVE_URL = "https://archive-api.open-meteo.com/v1/archive"
TRACK_TEMP_OFFSET_C = 11.0
HTTP_TIMEOUT = 15


@dataclass
class RaceWeather:
    air_temp_c: float | None
    track_temp_c: float | None
    rain_probability: float | None  # 0-1; None when unknown
    source: str


@lru_cache(maxsize=64)
def circuit_coords(year: int, round_number: int) -> tuple[float, float] | None:
    """Circuit lat/lon from Jolpica; cached per (year, round)."""
    try:
        from fastf1.ergast import Ergast

        frame = Ergast().get_circuits(season=year, round=round_number, limit=10)
        row = frame.iloc[0]
        return float(row["lat"]), float(row["long"])
    except Exception:
        logger.exception("Could not resolve circuit coordinates for %s R%s", year, round_number)
        return None


def race_start_utc(year: int, round_number: int) -> datetime | None:
    try:
        import fastf1

        schedule = fastf1.get_event_schedule(year, include_testing=False)
        row = schedule[schedule["RoundNumber"] == round_number]
        if not len(row):
            return None
        ts = row.iloc[0]["Session5DateUtc"]  # the race
        return ts.to_pydatetime().replace(tzinfo=timezone.utc)
    except Exception:
        logger.exception("Could not resolve race start for %s R%s", year, round_number)
        return None


def _fastf1_actuals(year: int, round_number: int) -> RaceWeather | None:
    """Real session weather — only attempted when the session exists."""
    try:
        from app.services import fastf1_service

        session = fastf1_service.get_session(year, round_number)
        wd = session.weather_data
        if wd is None or not len(wd):
            return None
        return RaceWeather(
            air_temp_c=round(float(wd["AirTemp"].mean()), 1),
            track_temp_c=round(float(wd["TrackTemp"].mean()), 1),
            rain_probability=1.0 if bool(wd["Rainfall"].any()) else 0.0,
            source="fastf1-actual",
        )
    except Exception:
        return None


def _open_meteo(url: str, lat: float, lon: float, day: datetime, hourly: str) -> dict | None:
    try:
        response = requests.get(
            url,
            params={
                "latitude": lat,
                "longitude": lon,
                "hourly": hourly,
                "start_date": day.strftime("%Y-%m-%d"),
                "end_date": day.strftime("%Y-%m-%d"),
                "timezone": "UTC",
            },
            timeout=HTTP_TIMEOUT,
        )
        response.raise_for_status()
        return response.json().get("hourly")
    except Exception:
        logger.warning("Open-Meteo request failed (%s)", url)
        return None


def _window_stats(hourly: dict, start: datetime, hours: int = 3) -> tuple[float | None, float | None]:
    """Mean temp and max precip metric over the race window."""
    times = hourly.get("time", [])
    temps = hourly.get("temperature_2m", [])
    precip = hourly.get("precipitation_probability") or hourly.get("precipitation") or []
    idx = [
        i
        for i, t in enumerate(times)
        if start <= datetime.fromisoformat(t).replace(tzinfo=timezone.utc) < start + timedelta(hours=hours)
    ]
    if not idx:
        return None, None
    temp = sum(temps[i] for i in idx if i < len(temps)) / max(len(idx), 1)
    wet = max((precip[i] for i in idx if i < len(precip)), default=None)
    return temp, wet


def get_race_weather(year: int, round_number: int) -> RaceWeather:
    """Best available weather for a race. Never raises; degrades in steps."""
    start = race_start_utc(year, round_number)
    now = datetime.now(timezone.utc)

    if start is not None and start < now:
        actual = _fastf1_actuals(year, round_number)
        if actual is not None:
            return actual

    coords = circuit_coords(year, round_number)
    if coords is None or start is None:
        return RaceWeather(None, None, None, source="unavailable")
    lat, lon = coords

    if start < now + timedelta(days=15):
        hourly = _open_meteo(FORECAST_URL, lat, lon, start, "temperature_2m,precipitation_probability")
        if hourly:
            temp, prob = _window_stats(hourly, start)
            if temp is not None:
                return RaceWeather(
                    air_temp_c=round(temp, 1),
                    track_temp_c=round(temp + TRACK_TEMP_OFFSET_C, 1),
                    rain_probability=round(prob / 100, 2) if prob is not None else None,
                    source="open-meteo-forecast (track = air + 11C)",
                )

    # Beyond the horizon: same date last year as climatology.
    last_year = start.replace(year=start.year - 1)
    hourly = _open_meteo(ARCHIVE_URL, lat, lon, last_year, "temperature_2m,precipitation")
    if hourly:
        temp, precip_mm = _window_stats(hourly, last_year)
        if temp is not None:
            return RaceWeather(
                air_temp_c=round(temp, 1),
                track_temp_c=round(temp + TRACK_TEMP_OFFSET_C, 1),
                rain_probability=0.3 if (precip_mm or 0) > 0.1 else 0.1,
                source="climatology (same date last year)",
            )
    return RaceWeather(None, None, None, source="unavailable")
