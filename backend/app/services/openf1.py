"""OpenF1 fallback for lap-level session data.

FastF1 reads laps, stints and telemetry from F1's live-timing archive, which
now answers 401 to anyone without an F1 TV subscription token. Results and
the calendar still come through FastF1 (Jolpica), but a fresh server can no
longer download a single lap from the archive.

OpenF1 (https://openf1.org) publishes the same timing feed for free. When a
FastF1 session comes back without laps, :func:`ensure_laps` builds the lap
table from OpenF1 in FastF1's column layout, so every service keeps working
unchanged. Telemetry is fetched per lap on demand (``lap_telemetry``), and
circuit corners come from the MultiViewer API that FastF1 itself uses.

Responses for finished sessions are cached on disk; requests are paced and
retried because OpenF1 rate-limits free clients.
"""
from __future__ import annotations

import hashlib
import json
import logging
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path

import numpy as np
import pandas as pd
import requests

from app.core.config import settings

logger = logging.getLogger(__name__)

BASE_URL = "https://api.openf1.org/v1"
SESSION_NAMES = {
    "R": "Race",
    "Q": "Qualifying",
    "S": "Sprint",
    "SQ": "Sprint Qualifying",
    "FP1": "Practice 1",
    "FP2": "Practice 2",
    "FP3": "Practice 3",
}
MIN_INTERVAL_S = 0.4  # free tier: a few requests per second
TIMEOUT_S = 30
ATTEMPTS = 5

# FastF1 track-status codes used by the services ("1" = green).
GREEN, YELLOW, SAFETY_CAR, RED, VSC = "1", "2", "4", "5", "6"


class OpenF1Error(RuntimeError):
    pass


# --- HTTP ---------------------------------------------------------------------

_http_lock = threading.Lock()
_last_request = 0.0


def _cache_path(query: str) -> Path:
    digest = hashlib.sha1(query.encode()).hexdigest()[:20]
    return Path(settings.cache_dir) / "openf1" / f"{digest}.json"


def _get(endpoint: str, query: str, cacheable: bool = True) -> list[dict]:
    """GET /v1/<endpoint>?<query>. ``query`` is pre-built because OpenF1 uses
    comparison operators in keys (``date>=...``) that ``requests`` would escape."""
    full = f"{endpoint}?{query}"
    path = _cache_path(full)
    if cacheable and path.is_file():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            pass

    global _last_request
    for attempt in range(ATTEMPTS):
        with _http_lock:
            wait = MIN_INTERVAL_S - (time.monotonic() - _last_request)
            if wait > 0:
                time.sleep(wait)
            _last_request = time.monotonic()
        try:
            response = requests.get(f"{BASE_URL}/{full}", timeout=TIMEOUT_S)
        except requests.RequestException as exc:
            error = f"{type(exc).__name__}: {exc}"
        else:
            if response.status_code == 200:
                data = response.json()
                break
            if response.status_code == 404:  # OpenF1's "No results found."
                data = []
                break
            error = f"HTTP {response.status_code}"
            if response.status_code < 500 and response.status_code != 429:
                raise OpenF1Error(f"OpenF1 {endpoint}: {error}")
        if attempt == ATTEMPTS - 1:
            raise OpenF1Error(f"OpenF1 {endpoint} failed after {ATTEMPTS} attempts: {error}")
        delay = min(20.0, 1.5 * 2**attempt)
        logger.warning("openf1 retry %d/%d in %.1fs (%s): %s", attempt + 1, ATTEMPTS, delay, endpoint, error)
        time.sleep(delay)

    if cacheable:
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(data), encoding="utf-8")
        except OSError:
            pass
    return data


def _utc(values) -> pd.Series:
    """Parse ISO timestamps to one dtype (merge_asof refuses mixed precisions)."""
    return pd.to_datetime(values, utc=True, format="ISO8601").astype("datetime64[ns, UTC]")


def _iso(ts: pd.Timestamp) -> str:
    # No "+00:00": a literal "+" in a query string decodes to a space.
    return ts.tz_convert("UTC").strftime("%Y-%m-%dT%H:%M:%S.%f")


# --- Session lookup -----------------------------------------------------------

def find_session(year: int, event_date, session_type: str = "R") -> dict:
    """The OpenF1 session for a weekend, matched by date to FastF1's calendar."""
    name = SESSION_NAMES.get(session_type)
    if name is None:
        raise OpenF1Error(f"Unsupported session type {session_type!r}")
    sessions = _get("sessions", f"year={year}&session_name={name.replace(' ', '%20')}", cacheable=False)
    race_day = pd.Timestamp(event_date).date()
    for s in sessions:
        start = pd.Timestamp(s["date_start"]).date()
        if race_day - timedelta(days=4) <= start <= race_day + timedelta(days=1) and not s.get("is_cancelled"):
            return s
    raise OpenF1Error(f"No OpenF1 {name} session for the {year} event on {race_day}")


def _finished(session_info: dict, hours: float = 3.0) -> bool:
    end = pd.Timestamp(session_info.get("date_end") or session_info["date_start"])
    return datetime.now(timezone.utc) - end.to_pydatetime() > timedelta(hours=hours)


# --- Pure transforms (unit-tested) --------------------------------------------

class Laps(pd.DataFrame):
    """DataFrame with the two FastF1 Laps helpers the services use."""

    @property
    def _constructor(self):
        return Laps

    def pick_drivers(self, identifiers) -> "Laps":
        codes = [identifiers] if isinstance(identifiers, str) else list(identifiers)
        return self[self["Driver"].isin(codes)]

    def pick_fastest(self):
        timed = self[self["LapTime"].notna()]
        if timed.empty:
            return None
        return timed.loc[timed["LapTime"].idxmin()]


def track_status_by_lap(race_control: list[dict]) -> dict[int, str]:
    """Lap → FastF1 track-status code from race-control messages."""
    status: dict[int, str] = {}
    active: tuple[str, int] | None = None  # (code, lap deployed)
    for msg in sorted(race_control, key=lambda m: m.get("date") or ""):
        lap = msg.get("lap_number")
        text = (msg.get("message") or "").upper()
        if lap is None:
            continue
        if msg.get("category") == "Flag" and (msg.get("flag") or "").upper() == "RED":
            status[lap] = RED
        if msg.get("category") != "SafetyCar":
            continue
        code = VSC if "VIRTUAL" in text or "VSC" in text else SAFETY_CAR
        if "DEPLOYED" in text:
            active = (code, lap)
        elif active and ("ENDING" in text or "IN THIS LAP" in text or "WITHDRAWN" in text):
            for n in range(active[1], lap + 1):
                status.setdefault(n, active[0])
            active = None
    if active:
        status.setdefault(active[1], active[0])
    return status


def build_laps(
    laps: list[dict],
    stints: list[dict],
    pits: list[dict],
    positions: list[dict],
    race_control: list[dict],
    drivers: dict[int, str],
    session_start,
) -> Laps:
    """OpenF1 rows → FastF1-shaped lap table (one row per driver lap)."""
    if not laps:
        return Laps()
    df = pd.DataFrame(laps)
    df = df[df["driver_number"].isin(drivers)].copy()
    df["Driver"] = df["driver_number"].map(drivers)
    df["DriverNumber"] = df["driver_number"].astype(str)
    df["LapNumber"] = df["lap_number"].astype(float)
    df["LapStartDate"] = _utc(df["date_start"])
    df = df.sort_values(["driver_number", "lap_number"]).reset_index(drop=True)

    # Lap time: OpenF1's duration, else the gap to the driver's next lap start
    # (lap 1 usually has no duration but its start time is known).
    next_start = df.groupby("driver_number")["LapStartDate"].shift(-1)
    duration = pd.to_timedelta(df["lap_duration"], unit="s")
    df["LapTime"] = duration.where(duration.notna(), next_start - df["LapStartDate"])
    lap_end = df["LapStartDate"] + df["LapTime"]
    start = pd.Timestamp(session_start)
    start = start.tz_localize("UTC") if start.tzinfo is None else start.tz_convert("UTC")
    df["Time"] = lap_end - start  # session time at the end of the lap
    df["LapEndDate"] = lap_end.astype("datetime64[ns, UTC]")
    for i in (1, 2, 3):
        col = f"duration_sector_{i}"
        values = df[col] if col in df else pd.Series(np.nan, index=df.index)
        df[f"Sector{i}Time"] = pd.to_timedelta(pd.to_numeric(values, errors="coerce"), unit="s")

    # Stints, compounds, tyre age.
    df["Stint"] = np.nan
    df["Compound"] = None
    df["TyreLife"] = np.nan
    for s in stints:
        lo, hi = s.get("lap_start"), s.get("lap_end")
        if lo is None or hi is None:
            continue
        mask = (df["driver_number"] == s["driver_number"]) & df["lap_number"].between(lo, hi)
        df.loc[mask, "Stint"] = float(s["stint_number"])
        df.loc[mask, "Compound"] = (s.get("compound") or "UNKNOWN").upper()
        df.loc[mask, "TyreLife"] = (s.get("tyre_age_at_start") or 0) + df.loc[mask, "lap_number"] - lo + 1

    # Pit markers (FastF1 stores times; the services only test for presence).
    pit_in = {(p["driver_number"], p["lap_number"]) for p in pits if p.get("lap_number") is not None}
    is_in = [(d, n) in pit_in for d, n in zip(df["driver_number"], df["lap_number"])]
    df["PitInTime"] = pd.Series([t if flag else pd.NaT for t, flag in zip(df["Time"], is_in)], dtype="timedelta64[ns]")
    out = df.get("is_pit_out_lap", pd.Series(False, index=df.index)).fillna(False).astype(bool)
    df["PitOutTime"] = df["Time"].where(out, pd.NaT) - df["LapTime"].where(out, pd.NaT)

    # Position at the end of each lap: last position update before the lap ended.
    df["Position"] = np.nan
    if positions:
        pos = pd.DataFrame(positions)
        pos["date"] = _utc(pos["date"])
        pos = pos.sort_values("date")
        timed = df[df["LapEndDate"].notna()].sort_values("LapEndDate")
        merged = pd.merge_asof(
            timed[["LapEndDate", "driver_number"]].reset_index(),
            pos[["date", "driver_number", "position"]],
            left_on="LapEndDate",
            right_on="date",
            by="driver_number",
            direction="backward",
        ).set_index("index")
        df.loc[merged.index, "Position"] = merged["position"].astype(float)

    status = track_status_by_lap(race_control)
    df["TrackStatus"] = df["lap_number"].map(lambda n: status.get(int(n), GREEN))

    columns = [
        "Driver", "DriverNumber", "LapNumber", "LapTime", "Time", "Stint", "Compound", "TyreLife",
        "Position", "PitInTime", "PitOutTime", "TrackStatus", "LapStartDate", "LapEndDate",
        "Sector1Time", "Sector2Time", "Sector3Time",
    ]
    return Laps(df[columns].sort_values(["Time", "Driver"], na_position="last").reset_index(drop=True))


def build_weather(rows: list[dict]) -> pd.DataFrame:
    if not rows:
        return pd.DataFrame()
    df = pd.DataFrame(rows)
    return pd.DataFrame(
        {
            "AirTemp": df.get("air_temperature"),
            "TrackTemp": df.get("track_temperature"),
            "Humidity": df.get("humidity"),
            "Pressure": df.get("pressure"),
            "WindSpeed": df.get("wind_speed"),
            "WindDirection": df.get("wind_direction"),
            "Rainfall": df.get("rainfall", pd.Series(0, index=df.index)).fillna(0).astype(float) > 0,
        }
    )


def build_telemetry(car: list[dict], location: list[dict], lap_start) -> pd.DataFrame:
    """Car + GPS samples for one lap in FastF1 telemetry column names.

    Car data (~4-5 Hz) and positions (~4 Hz) arrive on separate clocks.
    Positions are linearly interpolated to each car sample's timestamp rather
    than snapped to the nearest one, so a car at 300 km/h is placed where it
    actually was at that instant instead of up to ~10 m off.
    """
    if not car:
        raise OpenF1Error("No car data for this lap")
    c = pd.DataFrame(car)
    c["date"] = _utc(c["date"])
    c = c.sort_values("date").reset_index(drop=True)
    t_car = c["date"].astype("int64").to_numpy() / 1e9
    for axis in ("x", "y", "z"):
        c[axis] = np.nan
    if location:
        loc = pd.DataFrame(location)
        loc["date"] = _utc(loc["date"])
        loc = loc.sort_values("date").drop_duplicates("date")
        t_loc = loc["date"].astype("int64").to_numpy() / 1e9
        for axis in ("x", "y", "z"):
            if axis in loc:
                c[axis] = np.interp(t_car, t_loc, loc[axis].astype(float).to_numpy())
    start = pd.Timestamp(lap_start)
    dt = c["date"].diff().dt.total_seconds().fillna(0.0)
    speed = c["speed"].astype(float)
    distance = (speed / 3.6 * dt).cumsum()
    drs = c["drs"] if "drs" in c else pd.Series(np.nan, index=c.index)
    rpm = c["rpm"] if "rpm" in c else pd.Series(np.nan, index=c.index)
    return pd.DataFrame(
        {
            "Time": c["date"] - start,
            "X": c["x"].astype(float),
            "Y": c["y"].astype(float),
            "Z": c["z"].astype(float),
            "Speed": speed,
            "RPM": pd.to_numeric(rpm, errors="coerce").astype(float),
            "Throttle": c["throttle"].astype(float).clip(0, 100),
            "Brake": c["brake"].astype(float) > 0,
            "nGear": c["n_gear"],
            "DRS": pd.to_numeric(drs, errors="coerce").astype(float),
            "Distance": distance,
        }
    ).reset_index(drop=True)


# --- Session assembly ---------------------------------------------------------

class OpenF1Session:
    """FastF1 session whose missing lap data was filled from OpenF1.

    Delegates everything else (event, results, total_laps…) to the FastF1
    session it wraps.
    """

    def __init__(self, base, info: dict, laps: Laps, weather: pd.DataFrame, results: pd.DataFrame):
        self._base = base
        self.openf1 = info
        self.laps = laps
        self.weather_data = weather
        self.results = results
        finishers = laps[laps["Position"] == 1]["LapNumber"]
        self.total_laps = int(finishers.max() if len(finishers) else (laps["LapNumber"].max() if len(laps) else 0))

    def __getattr__(self, name):
        return getattr(self._base, name)

    @property
    def event(self):
        return self._base.event

    def get_circuit_info(self):
        from fastf1.mvapi import get_circuit_info

        circuit = get_circuit_info(year=int(self.openf1["year"]), circuit_key=int(self.openf1["circuit_key"]))
        if circuit is None:
            raise OpenF1Error("No circuit information available")
        best = self.laps.pick_fastest()
        if best is not None:
            tel = lap_telemetry(best, self.openf1["session_key"])
            points = tel[["X", "Y"]].to_numpy()
            if len(points) and not np.isnan(points).all():
                distances = []
                for _, corner in circuit.corners.iterrows():
                    d2 = (points[:, 0] - corner["X"]) ** 2 + (points[:, 1] - corner["Y"]) ** 2
                    distances.append(float(tel["Distance"].iloc[int(np.nanargmin(d2))]))
                circuit.corners["Distance"] = distances
        return circuit


def lap_telemetry(lap, session_key: int) -> pd.DataFrame:
    """Telemetry for one lap row of an OpenF1-built lap table."""
    start, end = lap["LapStartDate"], lap["LapEndDate"]
    if pd.isna(start) or pd.isna(end):
        raise OpenF1Error("Lap has no timing window")
    number = int(lap["DriverNumber"])
    window = f"session_key={session_key}&driver_number={number}&date>={_iso(start)}&date<={_iso(end)}"
    car = _get("car_data", window)
    location = _get("location", window)
    return build_telemetry(car, location, start)


def _results_with_colours(base_results: pd.DataFrame, drivers: list[dict], session_result: list[dict]) -> pd.DataFrame:
    """FastF1 results (from Jolpica) lack team colours; fill them from OpenF1.
    If Jolpica had nothing, build the classification from OpenF1 alone."""
    colours = {d.get("name_acronym"): d.get("team_colour") for d in drivers}
    if base_results is not None and len(base_results):
        results = base_results.copy()
        missing = results["TeamColor"].isna() | (results["TeamColor"].astype(str).str.strip() == "")
        results.loc[missing, "TeamColor"] = results.loc[missing, "Abbreviation"].map(colours)
        return results

    by_number = {d["driver_number"]: d for d in drivers}
    rows = []
    for r in sorted(session_result, key=lambda r: (r.get("position") is None, r.get("position") or 99)):
        d = by_number.get(r["driver_number"], {})
        status = "Disqualified" if r.get("dsq") else "Did not start" if r.get("dns") else "Retired" if r.get("dnf") else "Finished"
        rows.append(
            {
                "Position": r.get("position"),
                "Abbreviation": d.get("name_acronym"),
                "FullName": (d.get("full_name") or "").title(),
                "TeamName": d.get("team_name"),
                "TeamColor": d.get("team_colour"),
                "GridPosition": np.nan,
                "Status": status,
                "Points": r.get("points"),
            }
        )
    return pd.DataFrame(rows)


def _has_laps(session) -> bool:
    try:
        return len(session.laps) > 0
    except Exception:  # noqa: BLE001 — FastF1 raises DataNotLoadedError
        return False


def ensure_laps(session, year: int, session_type: str = "R"):
    """Return ``session`` if FastF1 loaded laps, else an OpenF1-filled copy.

    Falls back to returning the original session when OpenF1 has nothing, so
    callers fail with FastF1's own error exactly as before.
    """
    if _has_laps(session):
        return session
    try:
        info = find_session(year, session.event["EventDate"], session_type)
        key = info["session_key"]
        cacheable = _finished(info)
        q = f"session_key={key}"

        drivers_raw = _get("drivers", q, cacheable)
        drivers = {d["driver_number"]: d["name_acronym"] for d in drivers_raw if d.get("name_acronym")}
        laps = build_laps(
            laps=_get("laps", q, cacheable),
            stints=_get("stints", q, cacheable),
            pits=_get("pit", q, cacheable),
            positions=_get("position", q, cacheable),
            race_control=_get("race_control", q, cacheable),
            drivers=drivers,
            session_start=info["date_start"],
        )
        if laps.empty:
            return session
        weather = build_weather(_get("weather", q, cacheable))
        try:
            base_results = session.results
        except Exception:  # noqa: BLE001
            base_results = None
        results = _results_with_colours(base_results, drivers_raw, _get("session_result", q, cacheable))
        logger.info("laps for %s %s %s loaded from OpenF1 (%d rows)", year, session.event["EventName"], session_type, len(laps))
        return OpenF1Session(session, info, laps, weather, results)
    except Exception:  # noqa: BLE001 — never make things worse than FastF1 alone
        logger.exception("OpenF1 fallback failed for %s %s", year, session_type)
        return session
