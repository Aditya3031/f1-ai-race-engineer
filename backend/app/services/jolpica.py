"""Lap-time fallback for seasons OpenF1 does not cover (before 2023).

F1's live-timing archive now refuses requests without an F1 account, and
OpenF1 starts in 2023, so for 2018-2022 FastF1 loads results but no laps.
Jolpica (the community successor of the Ergast API) has every race's lap
times, positions and pit stops back to 1996. That is enough for the lap
chart, replay, stints and pace views.

What Jolpica does NOT have, and is therefore left empty rather than guessed:
tyre compounds, sector times, track status (safety cars) and car telemetry.
"""
from __future__ import annotations

import hashlib
import json
import logging
import threading
import time
from pathlib import Path

import numpy as np
import pandas as pd
import requests

from app.core.config import BACKEND_ROOT, settings
from app.services.openf1 import GREEN, Laps

logger = logging.getLogger(__name__)

BASE_URL = "https://api.jolpi.ca/ergast/f1"
# Lap data for 2018-2022 shipped with the app (scripts/seed_jolpica.py), so old
# seasons load instantly and never depend on Jolpica's shared rate limit.
SEED_DIR = BACKEND_ROOT / "seed" / "jolpica"
PAGE = 100            # Jolpica's maximum page size
MIN_INTERVAL_S = 0.3  # stay well under the 4 requests/second limit
ATTEMPTS = 5
TIMEOUT_S = 30

_http_lock = threading.Lock()
_last_request = 0.0


class JolpicaError(RuntimeError):
    pass


def _get(path: str) -> dict:
    cache = Path(settings.cache_dir) / "jolpica" / f"{hashlib.sha1(path.encode()).hexdigest()[:20]}.json"
    if cache.is_file():
        try:
            return json.loads(cache.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            pass
    global _last_request
    error = ""
    for attempt in range(ATTEMPTS):
        with _http_lock:
            wait = MIN_INTERVAL_S - (time.monotonic() - _last_request)
            if wait > 0:
                time.sleep(wait)
            _last_request = time.monotonic()
        try:
            res = requests.get(f"{BASE_URL}/{path}", timeout=TIMEOUT_S)
            if res.status_code == 200:
                data = res.json()["MRData"]
                try:
                    cache.parent.mkdir(parents=True, exist_ok=True)
                    cache.write_text(json.dumps(data), encoding="utf-8")
                except OSError:
                    pass
                return data
            error = f"HTTP {res.status_code}"
            if res.status_code < 500 and res.status_code != 429:
                break
            retry_after = res.headers.get("Retry-After")
            if res.status_code == 429 and retry_after and retry_after.isdigit() and int(retry_after) <= 30:
                time.sleep(int(retry_after))
                continue
        except requests.RequestException as exc:
            error = f"{type(exc).__name__}: {exc}"
        time.sleep(min(20.0, 1.5 * 2**attempt))
    raise JolpicaError(f"Jolpica {path}: {error}")


def _races(year: int, rnd: int, what: str) -> list[dict]:
    """Every page of /{year}/{rnd}/{what}, merged into one list of races."""
    out: list[dict] = []
    offset, total = 0, 1
    while offset < total:
        data = _get(f"{year}/{rnd}/{what}.json?limit={PAGE}&offset={offset}")
        total = int(data.get("total", 0))
        out.extend(data.get("RaceTable", {}).get("Races", []))
        offset += PAGE
    return out


def _seconds(text: str | None) -> float | None:
    """'1:41.711' -> 101.711."""
    if not text:
        return None
    try:
        parts = text.split(":")
        return float(parts[-1]) + (60 * int(parts[-2]) if len(parts) > 1 else 0) + (
            3600 * int(parts[-3]) if len(parts) > 2 else 0)
    except ValueError:
        return None


def _seed(year: int, rnd: int) -> dict | None:
    path = SEED_DIR / f"{year}-{rnd:02d}.json"
    if not path.is_file():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def fetch_lap_rows(year: int, rnd: int) -> list[dict]:
    seed = _seed(year, rnd)
    if seed is not None:
        return [{"driver_id": d, "lap": n, "time_s": t, "position": p} for d, n, t, p in seed["laps"]]
    rows = []
    for race in _races(year, rnd, "laps"):
        for lap in race.get("Laps", []):
            for t in lap.get("Timings", []):
                rows.append({"driver_id": t["driverId"], "lap": int(lap["number"]),
                             "time_s": _seconds(t.get("time")), "position": int(t["position"]) if t.get("position") else None})
    return rows


def fetch_pit_rows(year: int, rnd: int) -> list[dict]:
    seed = _seed(year, rnd)
    if seed is not None:
        return [{"driver_id": d, "lap": n, "stop": k} for d, n, k in seed["pits"]]
    return [
        {"driver_id": p["driverId"], "lap": int(p["lap"]), "stop": int(p["stop"])}
        for race in _races(year, rnd, "pitstops")
        for p in race.get("PitStops", [])
    ]


def build_laps(lap_rows: list[dict], pit_rows: list[dict], drivers: dict[str, tuple[str, str]]) -> Laps:
    """Jolpica rows -> FastF1-shaped lap table.

    `drivers` maps Jolpica driverId -> (three-letter code, car number).
    A pit stop on lap N makes lap N the in-lap and lap N+1 the out-lap of
    the next stint.
    """
    if not lap_rows:
        return Laps()
    df = pd.DataFrame(lap_rows)
    df = df[df["driver_id"].isin(drivers)].copy()
    df["Driver"] = df["driver_id"].map(lambda d: drivers[d][0])
    df["DriverNumber"] = df["driver_id"].map(lambda d: drivers[d][1])
    df = df.sort_values(["driver_id", "lap"]).reset_index(drop=True)
    df["LapNumber"] = df["lap"].astype(float)
    df["LapTime"] = pd.to_timedelta(df["time_s"], unit="s")
    df["Time"] = df.groupby("driver_id")["LapTime"].cumsum()
    df["Position"] = pd.to_numeric(df["position"], errors="coerce").astype(float)

    pits = pd.DataFrame(pit_rows, columns=["driver_id", "lap", "stop"])
    in_laps = set(zip(pits["driver_id"], pits["lap"]))
    out_laps = set(zip(pits["driver_id"], pits["lap"] + 1))
    keys = list(zip(df["driver_id"], df["lap"]))
    is_in = np.array([k in in_laps for k in keys])
    is_out = np.array([k in out_laps for k in keys])
    df["PitInTime"] = df["Time"].where(is_in, pd.NaT)
    df["PitOutTime"] = (df["Time"] - df["LapTime"]).where(is_out, pd.NaT)
    df["Stint"] = (df.groupby("driver_id")["PitOutTime"].transform(lambda s: s.notna().cumsum()) + 1).astype(float)
    df["TyreLife"] = (df.groupby(["driver_id", "Stint"]).cumcount() + 1).astype(float)
    df["Compound"] = None          # not in Jolpica
    df["TrackStatus"] = GREEN      # not in Jolpica: treated as green
    for col in ("LapStartDate", "LapEndDate"):
        df[col] = pd.NaT
    for i in (1, 2, 3):
        df[f"Sector{i}Time"] = pd.NaT
    columns = [
        "Driver", "DriverNumber", "LapNumber", "LapTime", "Time", "Stint", "Compound", "TyreLife",
        "Position", "PitInTime", "PitOutTime", "TrackStatus", "LapStartDate", "LapEndDate",
        "Sector1Time", "Sector2Time", "Sector3Time",
    ]
    return Laps(df[columns].sort_values(["Time", "Driver"], na_position="last").reset_index(drop=True))


class JolpicaSession:
    """A FastF1 session whose missing laps were filled from Jolpica."""

    source = "jolpica"

    def __init__(self, base, laps: Laps):
        self._base = base
        self.laps = laps
        self.weather_data = pd.DataFrame()
        finishers = laps[laps["Position"] == 1]["LapNumber"]
        self.total_laps = int(finishers.max() if len(finishers) else (laps["LapNumber"].max() if len(laps) else 0))

    def __getattr__(self, name):
        return getattr(self._base, name)

    @property
    def event(self):
        return self._base.event

    @property
    def results(self):
        return self._base.results


def _has_laps(session) -> bool:
    try:
        return len(session.laps) > 0
    except Exception:  # noqa: BLE001 — FastF1 raises DataNotLoadedError
        return False


def ensure_laps(session, year: int, rnd: int, session_type: str = "R"):
    """`session` if it has laps; else a Jolpica-filled copy (races only)."""
    if _has_laps(session) or session_type != "R":
        return session
    try:
        results = session.results
        drivers = {
            str(r["DriverId"]): (str(r["Abbreviation"]), str(r["DriverNumber"]))
            for _, r in results.iterrows()
            if pd.notna(r.get("DriverId")) and r.get("DriverId")
        }
        laps = build_laps(fetch_lap_rows(year, rnd), fetch_pit_rows(year, rnd), drivers)
    except JolpicaError as exc:
        # Raise instead of returning the lap-less session: the session loader is
        # memoised, and a cached failure would keep this race broken until restart.
        logger.warning("Jolpica lap fallback failed for %s round %s: %s", year, rnd, exc)
        raise JolpicaError(f"Lap times are temporarily unavailable (Jolpica: {exc}). Try again in a minute.") from exc
    if laps.empty:
        return session
    logger.info("Laps for %s round %s filled from Jolpica (%d rows)", year, rnd, len(laps))
    return JolpicaSession(session, laps)
