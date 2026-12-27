"""Official timing on the race clock: line crossings, positions, gaps, pit stops."""
from __future__ import annotations

import numpy as np


def line_crossings(laps: list[dict], clock, results: list[dict] = ()) -> dict[int, dict[int, float]]:
    """``out[car][n]`` = when the car started lap n (n = laps + 1: when it finished).

    OpenF1's ``date_start`` is only good to ~0.1 s, but lap durations are
    official to the millisecond. Consecutive durations are chained, and each
    chain is placed by the median of its date_start values, which averages the
    timestamp noise away while keeping lap times exact. Chains that reach the
    flag on the lead lap are then placed by the official finishing gaps, which
    makes the gaps between those cars exact too.
    """
    out: dict[int, dict[int, float]] = {}
    last_chain: dict[int, list[int]] = {}      # lap keys that move with the finish time
    by_car: dict[int, list[dict]] = {}
    for lap in laps:
        by_car.setdefault(lap["driver_number"], []).append(lap)
    for car, rows in by_car.items():
        rows = sorted(rows, key=lambda r: r["lap_number"])
        starts = clock([r.get("date_start") for r in rows])
        times: dict[int, float] = {}
        if rows[0]["lap_number"] == 1 and np.isfinite(starts[0]):
            times[1] = float(starts[0])        # lights out, the same instant for everyone
        i = 1 if rows[0]["lap_number"] == 1 else 0
        if i and rows[0].get("lap_duration") is not None and len(rows) == 1 and 1 in times:
            times[2] = times[1] + float(rows[0]["lap_duration"])
        while i < len(rows):
            j, offsets, keys = i, [0.0], [rows[i]["lap_number"]]
            while rows[j].get("lap_duration") is not None:
                offsets.append(offsets[-1] + float(rows[j]["lap_duration"]))
                keys.append(rows[j]["lap_number"] + 1)
                if j + 1 == len(rows) or rows[j + 1]["lap_number"] != keys[-1]:
                    break
                j += 1
            s = np.array([starts[i + k] - offsets[k] for k in range(j - i + 1)])
            if np.isfinite(s).any():
                base = float(np.nanmedian(s))
                chain = [n for n in keys if n not in times]
                times.update({n: base + off for n, off in zip(keys, offsets) if n not in times})
                last_chain[car] = chain
            i = j + 1
        out[car] = times

    # Official gaps at the flag for cars on the lead lap.
    lead = {r["driver_number"]: r for r in results if isinstance(r.get("gap_to_leader"), (int, float)) and not r.get("dnf") and not r.get("dns")}
    if len(lead) >= 3:
        distance = max((r.get("number_of_laps") or 0) for r in lead.values())
        lead = {c: float(r["gap_to_leader"]) for c, r in lead.items() if r.get("number_of_laps") == distance and distance + 1 in out.get(c, {}) and distance + 1 in last_chain.get(c, [])}
    if len(lead) >= 3:
        end = {c: out[c][distance + 1] - gap for c, gap in lead.items()}
        winner_end = float(np.median(list(end.values())))
        for c in lead:
            shift = winner_end - end[c]
            if abs(shift) < 0.6:               # larger means a penalty was added to the result
                for n in last_chain[c]:
                    out[c][n] += shift
    return out


def step_series(rows: list[dict], clock, key: str) -> dict[int, list[list[float]]]:
    """Per car: [[t, value], ...] with repeats removed."""
    t = clock([r["date"] for r in rows])
    out: dict[int, list[list[float]]] = {}
    for ti, r in sorted(zip(t, rows), key=lambda p: p[0]):
        series = out.setdefault(r["driver_number"], [])
        if not series or series[-1][1] != r[key]:
            series.append([round(float(ti), 2), r[key]])
    return out
