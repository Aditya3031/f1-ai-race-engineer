"""Fastest-lap duel analysis: who gains where, and why.

Pure functions over serialized telemetry (plain dicts from fastf1_service) so
the whole module is unit-testable offline. The lap is segmented around the
official corners; per segment we time each driver and extract the three
mechanics that explain most corner deltas — brake onset point, apex speed and
back-to-full-throttle point — then generate coaching notes for a driver's weak
corners by referencing what the segment-best driver measurably does.
"""
from dataclasses import dataclass, field

BRAKE_SEARCH_BEFORE_M = 250.0   # how far before the apex a braking zone can start
APEX_WINDOW_M = 80.0            # apex speed = min speed within +/- this of the corner
EXIT_SEARCH_AFTER_M = 350.0     # how far past the apex to find full throttle
FULL_THROTTLE_PCT = 95.0
WEAK_THRESHOLD_S = 0.06         # losing more than this in one corner = a weakness
MAX_WEAKNESSES = 3


@dataclass
class CornerMetrics:
    seg_time_s: float | None = None
    apex_speed_kmh: float | None = None
    brake_onset_m: float | None = None      # distance along lap where braking starts
    full_throttle_m: float | None = None    # distance where throttle >= 95% after apex


@dataclass
class DriverDuelResult:
    driver_code: str
    strengths: list[str] = field(default_factory=list)
    weaknesses: list[dict] = field(default_factory=list)


def _interp(samples: list[dict], d: float, key: str) -> float | None:
    """Linear interpolation of `key` at lap distance d."""
    if not samples:
        return None
    if d <= samples[0]["distance_m"]:
        return samples[0][key]
    if d >= samples[-1]["distance_m"]:
        return samples[-1][key]
    lo, hi = 0, len(samples) - 1
    while hi - lo > 1:
        mid = (lo + hi) // 2
        if samples[mid]["distance_m"] <= d:
            lo = mid
        else:
            hi = mid
    a, b = samples[lo], samples[hi]
    span = b["distance_m"] - a["distance_m"]
    f = 0.0 if span == 0 else (d - a["distance_m"]) / span
    return a[key] + f * (b[key] - a[key])


def segment_bounds(corner_distances: list[float], lap_length: float) -> list[tuple[float, float]]:
    """One segment per corner: midpoint-to-midpoint between neighbouring apexes."""
    bounds = []
    for i, d in enumerate(corner_distances):
        start = 0.0 if i == 0 else (corner_distances[i - 1] + d) / 2
        end = lap_length if i == len(corner_distances) - 1 else (d + corner_distances[i + 1]) / 2
        bounds.append((start, end))
    return bounds


def corner_metrics(samples: list[dict], corner_dist: float) -> CornerMetrics:
    m = CornerMetrics()
    window = [
        s
        for s in samples
        if corner_dist - BRAKE_SEARCH_BEFORE_M <= s["distance_m"] <= corner_dist + EXIT_SEARCH_AFTER_M
    ]
    if not window:
        return m

    apex_zone = [s for s in window if abs(s["distance_m"] - corner_dist) <= APEX_WINDOW_M]
    if apex_zone:
        m.apex_speed_kmh = min(s["speed_kmh"] for s in apex_zone)

    braking = [s for s in window if s["brake"] and s["distance_m"] <= corner_dist + 30]
    if braking:
        m.brake_onset_m = braking[0]["distance_m"]

    exit_full = [
        s
        for s in window
        if s["distance_m"] >= corner_dist and s["throttle_pct"] >= FULL_THROTTLE_PCT
    ]
    if exit_full:
        m.full_throttle_m = exit_full[0]["distance_m"]
    return m


def _corner_label(corner: dict) -> str:
    return f"T{corner['number']}{corner['letter']}"


def _coach(label: str, mine: CornerMetrics, best: CornerMetrics, best_code: str, delta: float) -> str:
    tips: list[str] = []
    if mine.brake_onset_m is not None and best.brake_onset_m is not None:
        brake_diff = best.brake_onset_m - mine.brake_onset_m  # positive = best brakes later
        if brake_diff > 12:
            tips.append(f"{best_code} brakes {brake_diff:.0f}m later into {label}")
        elif brake_diff < -12:
            tips.append(
                f"{best_code} brakes {-brake_diff:.0f}m earlier and settles the car — "
                f"you're deep on entry and paying at the apex"
            )
    if mine.apex_speed_kmh is not None and best.apex_speed_kmh is not None:
        v = best.apex_speed_kmh - mine.apex_speed_kmh
        if v > 3:
            tips.append(f"carries {v:.0f} km/h more through the apex")
    if mine.full_throttle_m is not None and best.full_throttle_m is not None:
        t = mine.full_throttle_m - best.full_throttle_m  # positive = best on power earlier
        if t > 15:
            tips.append(f"back to full throttle {t:.0f}m earlier on exit")
    if not tips:
        return f"Loses {delta:.2f}s to {best_code} through {label} — line/phase difference, no single mechanic stands out"
    return f"{'; '.join(tips)} (net {delta:+.2f}s in {label})"


def analyze_duel(corners: list[dict], drivers: list[dict]) -> dict:
    """Per-corner segment times + strengths/weaknesses with coaching notes.

    `drivers`: list of dicts with driver_code and samples (serialized telemetry).
    Returns corner rows (with per-driver segment times and the best driver) and
    per-driver analysis, JSON-ready.
    """
    lap_length = max(
        (d["samples"][-1]["distance_m"] for d in drivers if d["samples"]), default=0.0
    )
    distances = [c["distance_m"] for c in corners]
    bounds = segment_bounds(distances, lap_length)

    corner_rows: list[dict] = []
    metrics: dict[str, list[CornerMetrics]] = {d["driver_code"]: [] for d in drivers}
    for corner, (start, end) in zip(corners, bounds):
        times: dict[str, float] = {}
        for d in drivers:
            code = d["driver_code"]
            t0 = _interp(d["samples"], start, "t")
            t1 = _interp(d["samples"], end, "t")
            m = corner_metrics(d["samples"], corner["distance_m"])
            m.seg_time_s = round(t1 - t0, 3) if t0 is not None and t1 is not None else None
            metrics[code].append(m)
            if m.seg_time_s is not None:
                times[code] = m.seg_time_s
        best_code = min(times, key=times.get) if times else None
        corner_rows.append(
            {
                "number": corner["number"],
                "letter": corner["letter"],
                "x": corner["x"],
                "y": corner["y"],
                "distance_m": corner["distance_m"],
                "best_driver": best_code,
                "times": times,
            }
        )

    analyses: list[DriverDuelResult] = []
    for d in drivers:
        code = d["driver_code"]
        result = DriverDuelResult(driver_code=code)
        losses: list[tuple[float, int]] = []
        for i, row in enumerate(corner_rows):
            if row["best_driver"] is None or code not in row["times"]:
                continue
            label = _corner_label(row)
            if row["best_driver"] == code:
                result.strengths.append(label)
            else:
                delta = row["times"][code] - row["times"][row["best_driver"]]
                if delta >= WEAK_THRESHOLD_S:
                    losses.append((delta, i))
        for delta, i in sorted(losses, reverse=True)[:MAX_WEAKNESSES]:
            row = corner_rows[i]
            best_code = row["best_driver"]
            label = _corner_label(row)
            result.weaknesses.append(
                {
                    "corner": label,
                    "delta_s": round(delta, 3),
                    "vs_driver": best_code,
                    "suggestion": _coach(
                        label, metrics[code][i], metrics[best_code][i], best_code, delta
                    ),
                }
            )
        analyses.append(result)

    return {
        "corners": corner_rows,
        "analyses": [
            {
                "driver_code": a.driver_code,
                "strengths": a.strengths,
                "weaknesses": a.weaknesses,
            }
            for a in analyses
        ],
    }
