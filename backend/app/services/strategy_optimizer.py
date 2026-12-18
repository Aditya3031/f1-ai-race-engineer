"""Tyre-split optimizer: which stops, which compounds, which laps.

Enumerates realistic 1- and 2-stop plans, prices every lap of each plan with
the learned tyre curves at the forecast track temperature, then runs a
Monte Carlo over the two things a pit wall actually sweats: compound
degradation uncertainty (±15% on the age-dependent part) and the safety-car
lottery (a stop under SC costs roughly half). Plans are ranked by expected
race time; p_best is the share of simulations each plan wins.

Only the deltas between plans matter — car/driver base pace cancels because
every plan is priced with the same race-median-relative curves.
"""
import logging
from dataclasses import dataclass
from itertools import product

import numpy as np

from app.core.cache import ttl_cache
from app.core.config import settings
from app.services import tyre_curves, weather
from app.services.tyre_model import COMPOUND_BASE_LIFE

logger = logging.getLogger(__name__)

COMPOUNDS = ("SOFT", "MEDIUM", "HARD")
MIN_STINT = 6
# Trees extrapolate FLAT beyond the stint ages seen in training, so without a
# guard the optimizer thinks a 39-lap soft costs nothing extra. Two defences:
# stints longer than 125% of the compound's typical life are never enumerated,
# and every lap past typical life pays an escalating cliff penalty.
MAX_STINT_FACTOR = 1.25
CLIFF_S_PER_LAP = 0.20
N_SIMS = 400
TOP_K_SIMULATED = 30       # MC only the strongest plans by deterministic time
P_SAFETY_CAR = 0.6         # chance of at least one SC/VSC window in a race
SC_WINDOW_LAPS = 6
SC_PIT_DISCOUNT = 0.45     # a stop under SC costs this fraction of pit loss
DEG_NOISE_SD = 0.15
DEFAULT_TOTAL_LAPS = 60


@dataclass
class PlanResult:
    stints: list[dict]          # [{compound, laps}]
    pit_laps: list[int]
    stops: int
    expected_delta_s: float     # vs the best plan (MC mean)
    p_best: float


def resolve_total_laps(year: int, round_number: int) -> int:
    """Race distance: the session if it ran, last year's same event otherwise."""
    try:
        from app.services import fastf1_service

        session = fastf1_service.get_session(year, round_number)
        if session.total_laps:
            return int(session.total_laps)
    except Exception:
        pass
    try:
        import fastf1
        from fastf1.ergast import Ergast

        name = str(
            fastf1.get_event_schedule(year, include_testing=False)
            .set_index("RoundNumber")
            .loc[round_number, "EventName"]
        )
        prev = fastf1.get_event_schedule(year - 1, include_testing=False)
        prev_round = int(prev[prev["EventName"] == name].iloc[0]["RoundNumber"])
        results = Ergast().get_race_results(season=year - 1, round=prev_round, limit=5).content[0]
        return int(results.iloc[0]["laps"])
    except Exception:
        logger.warning("Could not resolve total laps for %s R%s — using %s", year, round_number, DEFAULT_TOTAL_LAPS)
        return DEFAULT_TOTAL_LAPS


def max_stint_laps(compound: str) -> int:
    return int(COMPOUND_BASE_LIFE.get(compound, 30) * MAX_STINT_FACTOR)


def _legal(plan: list[tuple[str, int]]) -> bool:
    return all(MIN_STINT <= n <= max_stint_laps(c) for c, n in plan)


def enumerate_plans(total_laps: int) -> list[list[tuple[str, int]]]:
    """1-stop and 2-stop compound plans on a coarse pit-lap grid.

    F1 dry-race rule: at least two distinct compounds. Stints longer than a
    compound can physically live (125% of typical life) are never proposed.
    """
    plans: list[list[tuple[str, int]]] = []
    step1 = max(1, total_laps // 18)
    for c1, c2 in product(COMPOUNDS, repeat=2):
        if c1 == c2:
            continue
        for k in range(MIN_STINT, total_laps - MIN_STINT + 1, step1):
            plan = [(c1, k), (c2, total_laps - k)]
            if _legal(plan):
                plans.append(plan)
    step2 = max(2, total_laps // 9)
    for c1, c2, c3 in product(COMPOUNDS, repeat=3):
        if len({c1, c2, c3}) < 2:
            continue
        for k1 in range(MIN_STINT, total_laps - 2 * MIN_STINT + 1, step2):
            for k2 in range(k1 + MIN_STINT, total_laps - MIN_STINT + 1, step2):
                plan = [(c1, k1), (c2, k2 - k1), (c3, total_laps - k2)]
                if _legal(plan):
                    plans.append(plan)
    return plans


def _price_plans(
    plans: list[list[tuple[str, int]]], total_laps: int, track_temp: float | None
) -> tuple[np.ndarray, np.ndarray] | None:
    """Deterministic time for every plan and its age-dependent (deg) part.

    One batched model call for all (plan, lap) rows — ~20k predictions.
    """
    rows_ages, rows_laps, rows_compound, plan_slices = [], [], [], []
    cursor = 0
    for plan in plans:
        lap_no = 1
        for compound, stint_len in plan:
            rows_ages.extend(range(1, stint_len + 1))
            rows_laps.extend(range(lap_no, lap_no + stint_len))
            rows_compound.extend([compound] * stint_len)
            lap_no += stint_len
        plan_slices.append((cursor, cursor + total_laps))
        cursor += total_laps

    ages = np.array(rows_ages, dtype=float)
    laps = np.array(rows_laps, dtype=float)
    deltas = np.empty(len(ages))
    fresh = {}
    for compound in COMPOUNDS:
        mask = np.array([c == compound for c in rows_compound])
        if not mask.any():
            continue
        pred = tyre_curves.predict_lap_deltas(compound, ages[mask], laps[mask], total_laps, track_temp)
        if pred is None:
            return None
        # Cliff guard: the learned curve flattens where training data runs out,
        # so each lap past the compound's typical life pays an escalating cost.
        over = np.maximum(ages[mask] - COMPOUND_BASE_LIFE.get(compound, 30), 0.0)
        deltas[mask] = pred + CLIFF_S_PER_LAP * over
        f = tyre_curves.predict_lap_deltas(
            compound, np.array([2.0]), np.array([total_laps / 2]), total_laps, track_temp
        )
        fresh[compound] = float(f[0])

    times = np.empty(len(plans))
    deg_parts = np.empty(len(plans))
    for i, ((a, b), plan) in enumerate(zip(plan_slices, plans)):
        seg = deltas[a:b]
        times[i] = seg.sum()
        base = sum(fresh[c] * n for c, n in plan)
        deg_parts[i] = max(seg.sum() - base, 0.0)
    return times, deg_parts


OUT_LAP_PENALTY_S = 2.0    # curves are flying-lap only; cold tyres + pit exit cost extra
STAY_OUT_HORIZON = 5       # laps for the "what if nobody stops" gap drift


def undercut_ev(
    our_compound: str | None,
    our_age: int,
    rival_compound: str | None,
    rival_age: int | None,
    gap_ahead_s: float,
    lap: int,
    total_laps: int,
    track_temp_c: float | None,
) -> dict | None:
    """Price the classic undercut: we pit now, the rival covers us next lap.

    Both pit losses cancel; the whole play is our fresh out-lap against their
    one extra lap on worn rubber. EV > 0 means we emerge ahead by that many
    seconds. Assumes equal car pace (curves are race-median-relative) and a
    flat out-lap penalty since training excluded in/out laps. Returns None
    when tyre curves are unavailable.
    """
    if not tyre_curves.curves_available():
        return None
    next_lap = np.array([float(lap + 1)])

    best: tuple[float, str] | None = None
    for fresh in COMPOUNDS:
        out_lap = tyre_curves.predict_lap_deltas(fresh, np.array([1.0]), next_lap, total_laps, track_temp_c)
        if out_lap is None:
            return None
        cost = float(out_lap[0]) + OUT_LAP_PENALTY_S
        if best is None or cost < best[0]:
            best = (cost, fresh)
    our_out_lap_cost, best_compound = best

    r_age = float((rival_age if rival_age is not None else our_age) + 1)
    rival_old_lap = tyre_curves.predict_lap_deltas(
        (rival_compound or "MEDIUM").upper(), np.array([r_age]), next_lap, total_laps, track_temp_c
    )
    if rival_old_lap is None:
        return None
    ev = float(rival_old_lap[0]) - our_out_lap_cost - gap_ahead_s

    # Gap drift if both stay out for a few more laps (positive = we close in).
    horizon = min(STAY_OUT_HORIZON, max(total_laps - lap, 1))
    laps_ahead = np.arange(lap + 1, lap + horizon + 1, dtype=float)
    ours_stay = tyre_curves.predict_lap_deltas(
        (our_compound or "MEDIUM").upper(),
        np.arange(our_age + 1, our_age + horizon + 1, dtype=float),
        laps_ahead,
        total_laps,
        track_temp_c,
    )
    rival_stay = tyre_curves.predict_lap_deltas(
        (rival_compound or "MEDIUM").upper(),
        np.arange((rival_age or our_age) + 1, (rival_age or our_age) + horizon + 1, dtype=float),
        laps_ahead,
        total_laps,
        track_temp_c,
    )
    drift = (
        round(float(rival_stay.sum() - ours_stay.sum()), 2)
        if ours_stay is not None and rival_stay is not None
        else None
    )
    return {
        "ev_s": round(ev, 2),
        "best_compound": best_compound,
        "stay_out_drift_s": drift,
        "out_lap_penalty_s": OUT_LAP_PENALTY_S,
    }


@ttl_cache(seconds=900)
def optimize(year: int, round_number: int) -> dict | None:
    """Ranked tyre-split plans for a race. None when tyre curves are missing.

    TTL-cached like the forecast (tests clear via optimize.cache_clear())."""
    if not tyre_curves.curves_available():
        return None

    wx = weather.get_race_weather(year, round_number)
    total_laps = resolve_total_laps(year, round_number)
    pit_loss = settings.default_pit_loss_s

    plans = enumerate_plans(total_laps)
    priced = _price_plans(plans, total_laps, wx.track_temp_c)
    if priced is None:
        return None
    det_times, deg_parts = priced
    det_times = det_times + np.array([(len(p) - 1) * pit_loss for p in plans])

    top = np.argsort(det_times)[:TOP_K_SIMULATED]
    rng = np.random.default_rng(42)
    sim_times = np.empty((N_SIMS, len(top)))
    for s in range(N_SIMS):
        deg_mult = {c: rng.normal(1.0, DEG_NOISE_SD) for c in COMPOUNDS}
        sc = rng.random() < P_SAFETY_CAR
        sc_start = rng.integers(5, max(total_laps - SC_WINDOW_LAPS, 6)) if sc else -99
        for j, i in enumerate(top):
            plan = plans[i]
            # compound-level deg uncertainty on the age-dependent part
            mult = float(np.mean([deg_mult[c] for c, _ in plan]))
            t = det_times[i] + deg_parts[i] * (mult - 1.0)
            if sc:
                lap_no = 0
                for compound, stint_len in plan[:-1]:
                    lap_no += stint_len
                    if sc_start <= lap_no < sc_start + SC_WINDOW_LAPS:
                        t -= pit_loss * (1 - SC_PIT_DISCOUNT)
            sim_times[s, j] = t

    mean_times = sim_times.mean(axis=0)
    wins = (sim_times == sim_times.min(axis=1, keepdims=True)).mean(axis=0)
    order = np.argsort(mean_times)

    results: list[PlanResult] = []
    best_time = mean_times[order[0]]
    for j in order[:5]:
        plan = plans[top[j]]
        pit_laps = list(np.cumsum([n for _, n in plan[:-1]]).astype(int))
        results.append(
            PlanResult(
                stints=[{"compound": c, "laps": int(n)} for c, n in plan],
                pit_laps=[int(p) for p in pit_laps],
                stops=len(plan) - 1,
                expected_delta_s=round(float(mean_times[j] - best_time), 2),
                p_best=round(float(wins[j]), 3),
            )
        )

    return {
        "total_laps": total_laps,
        "pit_loss_s": pit_loss,
        "weather": wx,
        "plans": results,
        "n_plans_considered": len(plans),
    }
