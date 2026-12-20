"""FastF1 wrapper: session loading, caching, and serialization to plain dicts.

The only module that touches FastF1. Routes call these functions; strategy and
tyre logic never see FastF1 objects. Sessions are memoised in-process because
fastf1.get_session + load() is expensive even with a disk cache.
"""
import gc
import os
import threading
from functools import lru_cache

import fastf1
import pandas as pd

from app.core.config import settings
from app.services import jolpica, openf1

settings.cache_dir.mkdir(parents=True, exist_ok=True)
fastf1.Cache.enable_cache(str(settings.cache_dir))
# The live-timing archive refuses anonymous requests; FastF1 logs every refusal
# with a traceback. The OpenF1 fallback handles it, so keep logs to real problems.
fastf1.set_log_level("ERROR")

# ONE lock guards every FastF1 session load process-wide. Picking a GP fires
# ~5 requests at once (forecast, strategy, stints, replay, championship); on a
# 512MB host, each cold-loading its own session at the same time is the fast
# path to an OOM kill (which drops the connections → "Failed to fetch" in the
# UI). Because the lock wraps the cache lookup, a burst for the SAME session
# loads it once and the rest hit the warm cache — no stampede, no doubled peak.
_session_load_lock = threading.RLock()


# Official team colours for seasons whose results carry none (FastF1 fills
# colours only from F1's live timing, which needs an account for old races).
_TEAM_COLOURS = {
    "mercedes": "#00D2BE", "ferrari": "#DC0000", "red bull": "#1E41FF", "mclaren": "#FF8700",
    "renault": "#FFF500", "alpine": "#0090FF", "racing point": "#F596C8", "force india": "#F596C8",
    "aston martin": "#006F62", "williams": "#005AFF", "toro rosso": "#469BFF", "alphatauri": "#2B4562",
    "alfa romeo": "#900000", "sauber": "#9B0000", "haas": "#B6BABD", "rb": "#6692FF", "kick": "#52E252",
}


def _colour(value, team=None) -> str | None:
    """'#RRGGBB' from FastF1's TeamColor, falling back to a per-team default."""
    if isinstance(value, str) and len(value.strip().lstrip("#")) == 6:
        return "#" + value.strip().lstrip("#")
    name = str(team or "").lower()
    for key, colour in sorted(_TEAM_COLOURS.items(), key=lambda kv: -len(kv[0])):
        if key in name:
            return colour
    return None


def _td_to_s(value) -> float | None:
    """FastF1 stores times as pandas Timedelta; the API speaks float seconds."""
    if value is None or pd.isna(value):
        return None
    return round(value.total_seconds(), 3)


def _archive_cached(session, filename: str) -> bool:
    """Whether FastF1's disk cache already holds this part of the session.

    F1's live-timing archive answers 401 without a paid F1 TV token, so asking
    it for anything not already cached only burns time on doomed retries
    (10-20 s per session) before the OpenF1 fallback runs.
    """
    if os.environ.get("F1_USERNAME"):  # signed-in FastF1 can use the archive
        return True
    rel = str(getattr(session, "api_path", "") or "").replace("/static/", "", 1).strip("/")
    return bool(rel) and (settings.cache_dir / rel / filename).is_file()


@lru_cache(maxsize=8)
def _load_timing_session(year: int, round_num: int, session_type: str):
    session = fastf1.get_session(year, round_num, session_type)
    laps = _archive_cached(session, "_extended_timing_data.ff1pkl")
    session.load(laps=laps, telemetry=False, weather=laps, messages=False)
    # No cached archive laps: fill laps, weather and colours from OpenF1
    # (2023+), else lap times and pit stops from Jolpica (older seasons).
    session = openf1.ensure_laps(session, year, session_type)
    return jolpica.ensure_laps(session, year, round_num, session_type)


@lru_cache(maxsize=1)  # car+GPS streams are hundreds of MB in memory — keep exactly one
def _load_telemetry_session(year: int, round_num: int, session_type: str):
    session = fastf1.get_session(year, round_num, session_type)
    cached = _archive_cached(session, "car_data.ff1pkl")
    session.load(laps=cached, telemetry=cached, weather=False, messages=False)
    gc.collect()  # reclaim the evicted session's memory before returning the new one
    session = openf1.ensure_laps(session, year, session_type)
    return jolpica.ensure_laps(session, year, round_num, session_type)


def get_session(year: int, round_num: int, session_type: str = "R"):
    """Timing/lap session, memoised. Loads are serialized (see _session_load_lock)."""
    with _session_load_lock:
        return _load_timing_session(year, round_num, session_type)


def get_session_with_telemetry(year: int, round_num: int, session_type: str = "R"):
    """Full car+GPS session — heavy. Shares the load lock with timing sessions
    so a telemetry load and a timing load never run (and peak) at once."""
    with _session_load_lock:
        return _load_telemetry_session(year, round_num, session_type)


# Training scripts call get_session.cache_clear() between races to bound memory.
get_session.cache_clear = _load_timing_session.cache_clear
get_session_with_telemetry.cache_clear = _load_telemetry_session.cache_clear


def get_schedule(year: int) -> list[dict]:
    schedule = fastf1.get_event_schedule(year, include_testing=False)
    return [
        {
            "year": year,
            "round": int(row["RoundNumber"]),
            "event_name": str(row["EventName"]),
            "country": str(row["Country"]),
            "date": str(row["EventDate"].date()) if pd.notna(row["EventDate"]) else None,
        }
        for _, row in schedule.iterrows()
    ]


def get_results(year: int, round_num: int, session_type: str = "R") -> list[dict]:
    session = get_session(year, round_num, session_type)
    results = []
    for _, row in session.results.iterrows():
        results.append(
            {
                "position": int(row["Position"]) if pd.notna(row["Position"]) else None,
                "driver_code": str(row["Abbreviation"]),
                "full_name": str(row["FullName"]),
                "team": str(row["TeamName"]),
                "team_color": _colour(row["TeamColor"], row.get("TeamName")),
                "grid_position": int(row["GridPosition"]) if pd.notna(row["GridPosition"]) else None,
                "status": str(row["Status"]) if pd.notna(row["Status"]) else None,
                "points": float(row["Points"]) if pd.notna(row["Points"]) else None,
            }
        )
    return results


def get_driver_laps(year: int, round_num: int, driver_code: str, session_type: str = "R") -> list[dict]:
    session = get_session(year, round_num, session_type)
    laps = session.laps.pick_drivers(driver_code)
    return [
        {
            "lap_number": int(lap["LapNumber"]),
            "lap_time_s": _td_to_s(lap["LapTime"]),
            "compound": str(lap["Compound"]) if pd.notna(lap["Compound"]) else None,
            "tyre_life": int(lap["TyreLife"]) if pd.notna(lap["TyreLife"]) else None,
            "stint": int(lap["Stint"]) if pd.notna(lap["Stint"]) else None,
            "position": int(lap["Position"]) if pd.notna(lap["Position"]) else None,
            "is_pit_out": pd.notna(lap["PitOutTime"]),
            "is_pit_in": pd.notna(lap["PitInTime"]),
            # "1" = green flag; anything else (SC/VSC/yellow) is not representative pace
            "track_status": str(lap["TrackStatus"]) if pd.notna(lap["TrackStatus"]) else None,
        }
        for _, lap in laps.iterrows()
    ]


def get_stint_state(year: int, round_num: int, driver_code: str, up_to_lap: int) -> dict:
    """Current-stint snapshot for the tyre model: compound, age, clean lap times."""
    laps = [l for l in get_driver_laps(year, round_num, driver_code) if l["lap_number"] <= up_to_lap]
    if not laps:
        return {"compound": None, "tyre_age": 0, "stint_lap_times": [], "total_laps": 0}

    current_stint = laps[-1]["stint"]
    stint_laps = [l for l in laps if l["stint"] == current_stint]
    # Exclude in/out laps: pit entry/exit time makes them useless for deg fitting.
    times = [
        l["lap_time_s"]
        for l in stint_laps
        if l["lap_time_s"] is not None and not l["is_pit_out"] and not l["is_pit_in"]
    ]
    session = get_session(year, round_num)
    return {
        "compound": laps[-1]["compound"],
        "tyre_age": laps[-1]["tyre_life"] or len(stint_laps),
        "stint_lap_times": times,
        "total_laps": int(session.total_laps or 0),
    }


# Cap samples per lap so a two-lap comparison payload stays ~100-150 KB.
MAX_TELEMETRY_SAMPLES = 700


def telemetry_stride(n_rows: int, max_samples: int = MAX_TELEMETRY_SAMPLES) -> int:
    """Every k-th row so at most max_samples survive. Pure; unit-tested."""
    if n_rows <= max_samples:
        return 1
    return -(-n_rows // max_samples)  # ceil division


def _serialize_lap_telemetry(lap, session=None) -> dict:
    """One lap's merged car+GPS telemetry as plain dicts (~5 Hz, downsampled)."""
    if isinstance(session, openf1.OpenF1Session):
        tel = openf1.lap_telemetry(lap, session.openf1["session_key"])
    else:
        tel = lap.get_telemetry()
    t0 = tel["Time"].iloc[0]
    stride = telemetry_stride(len(tel))
    samples = []
    for _, r in tel.iloc[::stride].iterrows():
        samples.append(
            {
                "t": round((r["Time"] - t0).total_seconds(), 3),
                "x": round(float(r["X"]), 1) if pd.notna(r["X"]) else None,
                "y": round(float(r["Y"]), 1) if pd.notna(r["Y"]) else None,
                "speed_kmh": round(float(r["Speed"]), 1),
                "throttle_pct": round(float(r["Throttle"]), 1),
                "brake": bool(r["Brake"]),
                "gear": int(r["nGear"]) if pd.notna(r["nGear"]) else 0,
                "distance_m": round(float(r["Distance"]), 1),
            }
        )
    return {
        "lap_number": int(lap["LapNumber"]),
        "lap_time_s": _td_to_s(lap["LapTime"]),
        "compound": str(lap["Compound"]) if pd.notna(lap["Compound"]) else None,
        "samples": samples,
    }


def get_lap_telemetry_comparison(
    year: int, round_num: int, driver_code: str, lap_number: int
) -> dict | None:
    """Selected lap vs the driver's fastest lap of the session, with team colour.

    Returns None when the driver or lap doesn't exist. Raises if FastF1 has no
    telemetry for the session (pre-2018 or data gaps) — routes turn that into 404.
    """
    session = get_session_with_telemetry(year, round_num)
    driver_laps = session.laps.pick_drivers(driver_code)
    if len(driver_laps) == 0:
        return None
    selected_rows = driver_laps[driver_laps["LapNumber"] == lap_number]
    if len(selected_rows) == 0:
        return None
    selected = selected_rows.iloc[0]
    best = driver_laps.pick_fastest()

    result_rows = session.results[session.results["Abbreviation"] == driver_code]
    team = str(result_rows.iloc[0]["TeamName"]) if len(result_rows) else None
    team_color = (
        _colour(result_rows.iloc[0]["TeamColor"], result_rows.iloc[0]["TeamName"])
        if len(result_rows)
        else None
    )

    best_payload = None
    if best is not None and pd.notna(best["LapNumber"]):
        # Comparing a lap against itself is pointless — the map shows one dot.
        if int(best["LapNumber"]) != lap_number:
            best_payload = _serialize_lap_telemetry(best, session)

    return {
        "driver_code": driver_code,
        "team": team,
        "team_color": team_color,
        "event_name": str(session.event["EventName"]),
        "selected": _serialize_lap_telemetry(selected, session),
        "best": best_payload,
    }


def get_race_stints(year: int, round_num: int) -> dict:
    """What every driver actually did: stints, compounds and pit laps.

    Drivers come in classification order so the frontend can draw the classic
    strategy chart (winner at the top) without re-sorting.
    """
    session = get_session(year, round_num)
    total_laps = int(session.total_laps or 0)
    drivers = []
    for _, row in session.results.iterrows():
        code = str(row["Abbreviation"])
        laps = get_driver_laps(year, round_num, code)
        stints: list[dict] = []
        for lap in laps:
            if lap["stint"] is None:
                continue
            if stints and stints[-1]["stint"] == lap["stint"]:
                stints[-1]["to_lap"] = lap["lap_number"]
                stints[-1]["laps"] += 1
            else:
                stints.append(
                    {
                        "stint": lap["stint"],
                        "compound": lap["compound"],
                        "from_lap": lap["lap_number"],
                        "to_lap": lap["lap_number"],
                        "laps": 1,
                    }
                )
        drivers.append(
            {
                "driver_code": code,
                "position": int(row["Position"]) if pd.notna(row["Position"]) else None,
                "team": str(row["TeamName"]),
                "team_color": _colour(row["TeamColor"], row.get("TeamName")),
                "status": str(row["Status"]) if pd.notna(row["Status"]) else None,
                "stints": [{k: v for k, v in s.items() if k != "stint"} for s in stints],
                "pit_laps": [l["lap_number"] for l in laps if l["is_pit_in"]],
                "laps_completed": len(laps),
            }
        )
    return {
        "event_name": str(session.event["EventName"]),
        "total_laps": total_laps,
        "drivers": drivers,
    }


def get_race_replay(year: int, round_num: int) -> dict:
    """Per-driver cumulative race clocks for the timing-ring replay.

    clocks[i] = seconds from race start to the end of lap i+1. Odd missing lap
    times (red flags, timing gaps) are filled with the driver's median lap so
    the clock keeps moving instead of teleporting.
    """
    import numpy as np

    session = get_session(year, round_num)
    drivers = []
    for _, row in session.results.iterrows():
        code = str(row["Abbreviation"])
        laps = get_driver_laps(year, round_num, code)
        if not laps:
            continue
        times = [l["lap_time_s"] for l in laps]
        known = [t for t in times if t is not None]
        if not known:
            continue
        fill = float(np.median(known))
        clock = 0.0
        clocks = []
        for t in times:
            clock += t if t is not None else fill
            clocks.append(round(clock, 3))
        drivers.append(
            {
                "driver_code": code,
                "team_color": _colour(row["TeamColor"], row.get("TeamName")),
                "position": int(row["Position"]) if pd.notna(row["Position"]) else None,
                "clocks": clocks,
            }
        )
    return {
        "event_name": str(session.event["EventName"]),
        "total_laps": int(session.total_laps or 0),
        "drivers": drivers,
    }


def get_duel_payload(
    year: int, round_num: int, driver_codes: list[str], session_type: str = "R"
) -> dict:
    """Fastest-lap telemetry per driver + official corner positions.

    Raw material for the duel analysis: telemetry serialized exactly like the
    single-lap endpoint, corners from FastF1's circuit info (apex x/y plus
    distance along the lap). Works for qualifying too — Q fastest laps are the
    purest pace comparison there is.
    """
    session = get_session_with_telemetry(year, round_num, session_type)
    circuit = session.get_circuit_info()
    corners = [
        {
            "number": int(row["Number"]),
            "letter": str(row["Letter"]) if row["Letter"] else "",
            "x": round(float(row["X"]), 1),
            "y": round(float(row["Y"]), 1),
            "distance_m": round(float(row["Distance"]), 1),
        }
        for _, row in circuit.corners.iterrows()
    ]

    drivers = []
    for code in driver_codes:
        laps = session.laps.pick_drivers(code)
        if len(laps) == 0:
            raise ValueError(f"No laps for {code} in {year} round {round_num}")
        best = laps.pick_fastest()
        if best is None:
            raise ValueError(f"No timed lap for {code}")
        result_rows = session.results[session.results["Abbreviation"] == code]
        drivers.append(
            {
                "driver_code": code,
                "team": str(result_rows.iloc[0]["TeamName"]) if len(result_rows) else None,
                "team_color": (
                    _colour(result_rows.iloc[0]["TeamColor"], result_rows.iloc[0]["TeamName"])
        if len(result_rows)
        else None
                ),
                **_serialize_lap_telemetry(best, session),
            }
        )
    return {"event_name": str(session.event["EventName"]), "corners": corners, "drivers": drivers}


def get_gaps(year: int, round_num: int, driver_code: str, lap_number: int) -> dict:
    """Gaps to the cars directly ahead/behind at a given lap, plus their tyre ages."""
    session = get_session(year, round_num)
    lap_frame = session.laps[session.laps["LapNumber"] == lap_number].sort_values("Position")

    rows = list(lap_frame.iterrows())
    idx = next((i for i, (_, r) in enumerate(rows) if r["Driver"] == driver_code), None)
    if idx is None:
        return {"gap_ahead_s": None, "gap_behind_s": None, "ahead_tyre_age": None, "behind_tyre_age": None}

    def gap_between(a, b) -> float | None:
        ta, tb = a["Time"], b["Time"]
        if pd.isna(ta) or pd.isna(tb):
            return None
        return abs(round((tb - ta).total_seconds(), 3))

    me = rows[idx][1]
    ahead = rows[idx - 1][1] if idx > 0 else None
    behind = rows[idx + 1][1] if idx < len(rows) - 1 else None

    return {
        "gap_ahead_s": gap_between(ahead, me) if ahead is not None else None,
        "gap_behind_s": gap_between(me, behind) if behind is not None else None,
        "ahead_tyre_age": int(ahead["TyreLife"]) if ahead is not None and pd.notna(ahead["TyreLife"]) else None,
        "behind_tyre_age": int(behind["TyreLife"]) if behind is not None and pd.notna(behind["TyreLife"]) else None,
        "ahead_driver": str(ahead["Driver"]) if ahead is not None else None,
        "ahead_compound": str(ahead["Compound"]) if ahead is not None and pd.notna(ahead["Compound"]) else None,
    }
