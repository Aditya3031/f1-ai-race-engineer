"""Payload for the 3D circuit lab: track, fastest laps, lines and comparisons.

One call returns everything the 3D page needs for a session:

- the circuit centreline with measured elevation, the official corners and the
  sector boundaries, all in a local metre frame;
- every driver's best lap time and sectors (for the selector);
- for the selected drivers, their fastest lap as columnar samples: time, lap
  distance `s`, lateral offset from the reference line, 3D position and the
  car channels (speed, throttle, brake, gear, RPM, DRS);
- comparisons: a delta-time trace against the fastest selected lap and a
  per-corner table (segment time, brake point, apex speed, full-throttle
  point). ``apex_offset_m`` is kept for older clients, but the feed snaps every
  car to one line, so it measures noise and the page no longer shows it.

Everything is measured data from F1's timing feed (via OpenF1 or FastF1's
archive). Fields the feed does not carry are returned as null and listed in
`availability`, never estimated.
"""
from __future__ import annotations

import logging
from functools import lru_cache

import numpy as np
import pandas as pd

from app.services import circuit3d, duel, fastf1_service, jolpica, openf1

logger = logging.getLogger(__name__)

MAX_DRIVERS = 4
DEFAULT_DRIVERS = 3
DELTA_STEP_M = 10.0
# A car further than this from the reference line is off the track surface,
# which in practice means the position feed glitched (a dropout interpolated
# across a corner). Those positions are nulled, not drawn.
MAX_LATERAL_M = 9.0


class LabUnavailable(ValueError):
    """The session exists but has no car position data to build a lab from."""


# --- pure helpers (unit-tested) ------------------------------------------------

def _seconds(value) -> float | None:
    if value is None or pd.isna(value):
        return None
    return float(pd.Timedelta(value).total_seconds())


def sector_flags(lap_sectors: list[float | None], personal_best: list[float | None],
                 session_best: list[float | None]) -> list[str | None]:
    """F1 timing colours per sector: 'session' (purple), 'personal' (green) or None."""
    out = []
    for mine, pb, sb in zip(lap_sectors, personal_best, session_best):
        if mine is None:
            out.append(None)
        elif sb is not None and mine <= sb + 1e-6:
            out.append("session")
        elif pb is not None and mine <= pb + 1e-6:
            out.append("personal")
        else:
            out.append(None)
    return out


def monotonic_time_at(s: np.ndarray, t: np.ndarray, grid: np.ndarray) -> np.ndarray:
    """Elapsed time when a car reached each lap distance in `grid`."""
    order = np.argsort(s, kind="stable")
    s_sorted = np.maximum.accumulate(s[order])
    return np.interp(grid, s_sorted, t[order])


def line_crossing_time(s: np.ndarray, t: np.ndarray, speed_kmh: np.ndarray) -> float:
    """When the car crossed the timing line (s = 0), from its own samples.

    OpenF1's lap start timestamps are approximate (often 0.1-0.3 s off), so
    the crossing is located in the position trace instead: interpolated
    between the samples either side of the line, or extrapolated back from
    the first sample at its measured speed.
    """
    valid = ~(np.isnan(s) | np.isnan(t))
    idx = np.flatnonzero(valid & (s >= 0))
    if not len(idx):
        return 0.0
    k = int(idx[0])
    prev = np.flatnonzero(valid[:k])
    if len(prev) and s[prev[-1]] < 0:
        j = int(prev[-1])
        return float(t[j] + (t[k] - t[j]) * (-s[j]) / (s[k] - s[j]))
    v = max(float(speed_kmh[k]) / 3.6, 1.0)
    return float(t[k] - s[k] / v)


def speed_distance(t: np.ndarray, speed_kmh: np.ndarray, lap_time: float, length: float) -> np.ndarray:
    """Lap distance from integrated speed, scaled to the measured lap length.

    Projecting GPS points onto the centreline gives distance with ~1-2 m of
    jitter, which at 80 m/s becomes tenths of a second of noise in a delta
    trace. Speed comes from the car's own sensors and integrates smoothly;
    scaling it so the lap ends exactly at the track length removes the
    small drift. This is how broadcast and team delta traces are built.
    """
    v = np.nan_to_num(speed_kmh.astype(float)) / 3.6
    cum = np.concatenate([[0.0], np.cumsum((v[1:] + v[:-1]) / 2 * np.diff(t))])
    cum = cum + v[0] * t[0]                      # distance already covered at the first sample
    end = cum[-1] + v[-1] * (lap_time - t[-1])   # distance at the official lap time
    return cum * (length / end) if end > 0 else cum


def anchored(s: np.ndarray, t: np.ndarray, length: float, lap_time: float | None) -> dict:
    """Distance/time trace pinned to the official timing line.

    Telemetry starts a fraction of a second after the line and ends just
    before it. The lap is known to start at (s=0, t=0) and end at
    (s=length, t=lap_time), so those two official points are added and the
    samples outside the lap dropped. That makes the final delta equal the
    real lap-time difference instead of drifting by a sampling interval.
    """
    keep = (s > 0) & (s < length) & ~np.isnan(s) & ~np.isnan(t)
    s2, t2 = s[keep], t[keep]
    if lap_time is not None:
        keep2 = t2 < lap_time
        s2 = np.concatenate([[0.0], s2[keep2], [length]])
        t2 = np.concatenate([[0.0], t2[keep2], [lap_time]])
    return {"s": s2, "t": t2}


def delta_trace(ref: dict, other: dict, length: float, step: float = DELTA_STEP_M) -> dict:
    """Time gap of `other` to `ref` at every `step` metres (+ = other is slower)."""
    grid = np.append(np.arange(0.0, length, step), length)
    if len(ref["s"]) < 2 or len(other["s"]) < 2:
        return {"s": [], "delta": []}
    d = monotonic_time_at(other["s"], other["t"], grid) - monotonic_time_at(ref["s"], ref["t"], grid)
    return {"s": np.round(grid, 1).tolist(), "delta": np.round(d, 3).tolist()}


# --- data access --------------------------------------------------------------

def _session(year: int, rnd: int, session_type: str):
    session = fastf1_service.get_session(year, rnd, session_type)
    if isinstance(session, jolpica.JolpicaSession) or not jolpica._has_laps(session):
        raise LabUnavailable(
            f"{year} has lap times only: F1's car position and telemetry feed is public from 2023, "
            "and older seasons need an F1 account. Pick a 2023 or later race."
        )
    if isinstance(session, openf1.OpenF1Session):
        return session
    # FastF1 archive data cached locally (development machines): needs the telemetry load.
    return fastf1_service.get_session_with_telemetry(year, rnd, session_type)


def _lap_telemetry(session, lap) -> pd.DataFrame:
    if isinstance(session, openf1.OpenF1Session):
        return openf1.lap_telemetry(lap, session.openf1["session_key"])
    tel = lap.get_telemetry()
    for col in ("Z", "RPM", "DRS"):
        if col not in tel:
            tel[col] = np.nan
    return tel


def _corners(session, year: int) -> tuple[list[dict], float | None]:
    """Official corner positions (raw dm) and the broadcast map rotation."""
    try:
        if isinstance(session, openf1.OpenF1Session):
            from fastf1.mvapi import get_circuit_info

            info = get_circuit_info(year=year, circuit_key=int(session.openf1["circuit_key"]))
        else:
            info = session.get_circuit_info()
    except Exception:  # noqa: BLE001 — corners are optional decoration
        logger.warning("No circuit info for %s", year, exc_info=True)
        return [], None
    if info is None:
        return [], None
    corners = [
        {"number": int(r["Number"]), "letter": str(r["Letter"] or ""), "x": float(r["X"]), "y": float(r["Y"])}
        for _, r in info.corners.iterrows()
    ]
    return corners, float(getattr(info, "rotation", 0.0) or 0.0)


def _team(session, code: str) -> tuple[str | None, str | None, str | None]:
    rows = session.results[session.results["Abbreviation"] == code]
    if not len(rows):
        return None, None, None
    r = rows.iloc[0]
    return (
        str(r["TeamName"]) if pd.notna(r.get("TeamName")) else None,
        fastf1_service._colour(r.get("TeamColor"), r.get("TeamName")),
        str(r["FullName"]) if pd.notna(r.get("FullName")) else None,
    )


def _round(a, nd):
    return [None if (v is None or (isinstance(v, float) and np.isnan(v))) else round(float(v), nd) for v in a]


# --- builder ------------------------------------------------------------------

def _driver_table(session) -> tuple[list[dict], list[float | None]]:
    laps = session.laps
    timed = laps[laps["LapTime"].notna()]
    sector_cols = [c for c in ("Sector1Time", "Sector2Time", "Sector3Time") if c in laps]
    session_best = [
        _seconds(timed[c].min()) if c in timed and timed[c].notna().any() else None
        for c in ("Sector1Time", "Sector2Time", "Sector3Time")
    ]
    rows = []
    for code, group in timed.groupby("Driver"):
        best = group.loc[group["LapTime"].idxmin()]
        team, colour, name = _team(session, code)
        rows.append({
            "code": str(code),
            "name": name,
            "team": team,
            "team_color": colour,
            "best_lap_s": round(_seconds(best["LapTime"]), 3),
            "lap_number": int(best["LapNumber"]),
            "sectors_s": [_seconds(best[c]) if c in sector_cols else None for c in ("Sector1Time", "Sector2Time", "Sector3Time")],
            "personal_best_sectors_s": [
                _seconds(group[c].min()) if c in sector_cols and group[c].notna().any() else None
                for c in ("Sector1Time", "Sector2Time", "Sector3Time")
            ],
        })
    rows.sort(key=lambda r: r["best_lap_s"])
    return rows, session_best


@lru_cache(maxsize=12)
def build_lab(year: int, rnd: int, session_type: str, codes: tuple[str, ...]) -> dict:
    session = _session(year, rnd, session_type)
    table, session_best = _driver_table(session)
    if not table:
        raise LabUnavailable("No timed laps in this session")
    by_code = {r["code"]: r for r in table}
    unknown = [c for c in codes if c not in by_code]
    if unknown:
        raise ValueError(f"No timed lap for {', '.join(unknown)} in this session")
    selected = list(codes) or [r["code"] for r in table[:DEFAULT_DRIVERS]]
    selected = sorted(selected, key=lambda c: by_code[c]["best_lap_s"])[:MAX_DRIVERS]

    # Telemetry of each selected driver's fastest lap.
    tels = {}
    for code in selected:
        lap = session.laps.pick_drivers(code).pick_fastest()
        tel = _lap_telemetry(session, lap)
        tel = tel[tel["X"].notna() & tel["Y"].notna()].reset_index(drop=True)
        if len(tel) < 30:
            raise LabUnavailable(f"No position data for {code}'s fastest lap")
        tels[code] = tel

    # Reference line: the fastest selected lap. Every driver is measured against it.
    ref_code = selected[0]
    ref = tels[ref_code]
    center = circuit3d.build_centerline(ref["X"], ref["Y"], ref["Z"].fillna(0.0))
    length = center["length_m"]
    has_z = bool(ref["Z"].notna().any())

    drivers = []
    traces = {}
    for code in selected:
        tel = tels[code]
        local = circuit3d.to_local(tel["X"], tel["Y"], tel["Z"].fillna(0.0), center["origin_m"])
        s, lat = circuit3d.project(center, local[:, :2])
        s = circuit3d.unwrap_lap_distance(s, length)
        speed = tel["Speed"].to_numpy(dtype=float)
        t = tel["Time"].dt.total_seconds().to_numpy()
        t = t - line_crossing_time(s, t, speed)
        s = speed_distance(t, speed, by_code[code]["best_lap_s"], length)
        glitch = np.abs(lat) > MAX_LATERAL_M
        local[glitch] = np.nan
        lat[glitch] = np.nan
        ok = ~np.isnan(s) & ~glitch
        traces[code] = anchored(s[ok], t[ok], length, by_code[code]["best_lap_s"])
        drs = circuit3d.drs_open(tel["DRS"].to_numpy())
        info = by_code[code]
        flags = sector_flags(info["sectors_s"], info["personal_best_sectors_s"], session_best)
        drivers.append({
            **{k: info[k] for k in ("code", "name", "team", "team_color", "best_lap_s", "lap_number")},
            "sectors_s": info["sectors_s"],
            "sector_flags": flags,
            "delta_to_fastest_s": round(info["best_lap_s"] - by_code[ref_code]["best_lap_s"], 3),
            "max_speed_kmh": round(float(np.nanmax(speed)), 1),
            "avg_speed_kmh": round(length / info["best_lap_s"] * 3.6, 1),
            "samples": {
                "t": _round(t[ok], 3),
                "s": _round(s[ok], 1),
                "lat": _round(lat[ok], 2),
                "x": _round(local[ok, 0], 2),
                "y": _round(local[ok, 1], 2),
                "z": _round(local[ok, 2], 2) if has_z else None,
                "speed": _round(speed[ok], 1),
                "throttle": _round(tel["Throttle"].to_numpy(dtype=float)[ok], 0),
                "brake": [int(b) for b in tel["Brake"].to_numpy()[ok]],
                "gear": [int(g) if pd.notna(g) else 0 for g in tel["nGear"].to_numpy()[ok]],
                "rpm": _round(tel["RPM"].to_numpy(dtype=float)[ok], 0) if tel["RPM"].notna().any() else None,
                "drs": [int(v) for v in np.asarray(drs)[ok]] if drs is not None else None,
            },
        })

    # Corners and per-corner metrics on the shared distance axis.
    raw_corners, rotation = _corners(session, year)
    corners = circuit3d.locate_corners(center, raw_corners)
    duel_input = []
    for d in drivers:
        smp = d["samples"]
        duel_input.append({
            "driver_code": d["code"],
            "samples": [
                {"t": smp["t"][i], "distance_m": smp["s"][i], "speed_kmh": smp["speed"][i],
                 "throttle_pct": smp["throttle"][i], "brake": bool(smp["brake"][i])}
                for i in range(len(smp["t"]))
            ],
        })
    corner_table = []
    if corners:
        analysis = duel.analyze_duel(
            [{**c, "x": 0.0, "y": 0.0, "distance_m": c["s_m"]} for c in corners], duel_input
        )
        for c, row in zip(corners, analysis["corners"]):
            per = {}
            for d, inp in zip(drivers, duel_input):
                m = duel.corner_metrics(inp["samples"], c["s_m"])
                s_arr = np.array(d["samples"]["s"], dtype=float)
                lat_arr = np.array(d["samples"]["lat"], dtype=float)
                order = np.argsort(s_arr)
                apex_lat = float(np.interp(c["s_m"], s_arr[order], lat_arr[order]))
                per[d["code"]] = {
                    "segment_s": row["times"].get(d["code"]),
                    "brake_m": m.brake_onset_m,
                    "apex_kmh": m.apex_speed_kmh,
                    "full_throttle_m": m.full_throttle_m,
                    "apex_offset_m": round(apex_lat, 2),
                }
            corner_table.append({**c, "best": row["best_driver"], "drivers": per})
        strengths = {a["driver_code"]: a for a in analysis["analyses"]}
        for d in drivers:
            d["strengths"] = strengths[d["code"]]["strengths"]
            d["weaknesses"] = strengths[d["code"]]["weaknesses"]

    # Sector boundaries: where the reference car was when sectors 1 and 2 ended.
    ref_info = by_code[ref_code]
    sectors_m = []
    if ref_info["sectors_s"][0] is not None and ref_info["sectors_s"][1] is not None:
        tr = traces[ref_code]
        order = np.argsort(tr["t"])
        for when in (ref_info["sectors_s"][0], ref_info["sectors_s"][0] + ref_info["sectors_s"][1]):
            sectors_m.append(round(circuit3d.s_at_time(tr["t"][order], tr["s"][order], when), 1))

    deltas = {
        d["code"]: delta_trace(traces[ref_code], traces[d["code"]], length)
        for d in drivers if d["code"] != ref_code
    }

    src = "OpenF1 (F1 live timing)" if isinstance(session, openf1.OpenF1Session) else "F1 timing archive (FastF1)"
    drs_missing = all(d["samples"]["drs"] is None for d in drivers)
    return {
        "year": year,
        "round": rnd,
        "session": session_type,
        "event_name": str(session.event["EventName"]),
        "source": src,
        "reference_driver": ref_code,
        "track": {
            "length_m": round(length, 1),
            "points": np.round(center["points"], 2).tolist(),
            "has_elevation": has_z,
            "rotation_deg": rotation,
            "corners": corners,
            "sector_ends_m": sectors_m,
        },
        "drivers_available": [
            {k: r[k] for k in ("code", "name", "team", "team_color", "best_lap_s")} for r in table
        ],
        "drivers": drivers,
        "delta_to_reference": deltas,
        "corners": corner_table,
        "availability": {
            "measured": [
                "track centreline and elevation (reference lap position feed, ~4 Hz, about ±1 m)",
                "speed, throttle, gear and RPM (car data feed, ~4 Hz)",
                "lap and sector times (official timing)",
            ],
            "modelled": [
                "track width, kerbs, run-off, barriers and grandstands are drawn for context, not surveyed",
            ],
            "limits": [
                "brake is on/off only — the feed carries no brake pressure",
                "F1's position feed places every car on one shared line, so where a car was across the road is not known; sideways differences between drivers are measurement noise, not different racing lines",
                "the feed sometimes drops samples for a second; positions there are interpolated, and a delta trace can step",
            ] + (["DRS: not applicable (removed from F1 in 2026)" if year >= 2026 else "DRS: not in this feed"]
                 if drs_missing else []),
        },
    }
