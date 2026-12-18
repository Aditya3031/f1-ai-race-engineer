"""race-outcome forecasting service.

Builds walk-forward form features for every driver in a requested race (the
same FormTracker the trainer used), predicts an expected finishing position,
then runs a Monte Carlo simulation over the model's residual sigma to turn
point estimates into full-field probabilities: P(win), P(podium), P(points).

Works for past races (uses the real grid — a pre-race backtest view) and for
upcoming races (quali grid if it has happened, otherwise form-imputed grid,
flagged in the assumptions).
"""
import logging
from dataclasses import dataclass
from functools import lru_cache

import numpy as np

from app.core.cache import ttl_cache
from app.core.config import settings
from app.services.fp_pace import fetch_fp_longrun_gaps
from app.services.results_features import (
    RESULTS_FEATURE_NAMES,
    add_field_context,
    FormTracker,
    fetch_qualifying_grid,
    fetch_round_quali_gaps,
    fetch_season_entries,
)

logger = logging.getLogger(__name__)

N_SIMULATIONS = 5000
FORM_SEASONS_BACK = 2  # how far back to warm the tracker before the target season


@dataclass
class DriverForecast:
    driver_code: str
    team: str
    grid: int | None
    expected_finish: float
    p_win: float
    p_podium: float
    p_points: float
    p_dnf: float
    key_factors: list[str]


@dataclass
class ResultsForecast:
    year: int
    round: int
    event_name: str
    grid_known: bool
    drivers: list[DriverForecast]  # sorted by expected finish
    confidence: float
    reasoning: list[str]
    assumptions: list[str]


def expected_positions(artifact: dict, X: np.ndarray) -> np.ndarray:
    """Model output for one race on the finishing-position scale (1 = winner).

    Two artifact kinds are supported:
      * ``ranker``     — learning-to-rank scores (higher = better) over the
                         base features plus within-race field context; the
                         score order becomes the expected finishing order.
      * ``regressor``  — predicts the correction to the grid slot.
    """
    if artifact.get("kind") == "ranker":
        scores = np.asarray(artifact["model"].predict(add_field_context(X)), dtype=float)
        return (np.argsort(np.argsort(-scores, kind="stable"), kind="stable") + 1).astype(float)
    pred = np.asarray(artifact["model"].predict(X), dtype=float)
    if artifact.get("predicts_delta_to_grid"):
        pred = pred + X[:, RESULTS_FEATURE_NAMES.index("grid")]
    return pred


@lru_cache(maxsize=1)
def _load_artifact() -> dict | None:
    path = settings.results_model_path
    if not path.exists():
        logger.info("No results model artifact at %s", path)
        return None
    try:
        import joblib

        artifact = joblib.load(path)
    except Exception:
        logger.exception("Failed to load results model artifact %s", path)
        return None
    if artifact.get("feature_names") != RESULTS_FEATURE_NAMES:
        logger.warning("Results artifact feature list is stale — retrain; refusing to serve it")
        return None
    return artifact


BASE_DNF_RATE = 0.10          # modern-era per-driver retirement rate per race
DNF_BLEND = 0.6               # weight on the driver's own history vs the base rate
DNF_CLAMP = (0.03, 0.35)
TEAM_NOISE_SHARE = 0.4        # fraction of race-day variance shared by teammates


def draw_ranks(
    expected: np.ndarray,
    sigma: float,
    rng: np.random.Generator,
    p_dnf: np.ndarray | None = None,
    teams: list[str] | None = None,
    n_sims: int = N_SIMULATIONS,
) -> np.ndarray:
    """(n_sims, n_drivers) finishing ranks under the race noise model.

    Race-day noise splits into a car component shared by teammates (a team
    brings one upgrade, one setup direction, one strategy book) and an
    individual component — total variance stays sigma². Retirements are rolled
    per driver: a DNF drops behind every runner. Shared by the per-race
    forecast and the championship simulator so both tell the same story.
    """
    n = len(expected)
    if teams is not None:
        team_sd = sigma * np.sqrt(TEAM_NOISE_SHARE)
        driver_sd = sigma * np.sqrt(1 - TEAM_NOISE_SHARE)
        unique = sorted(set(teams))
        idx = np.array([unique.index(t) for t in teams])
        team_noise = rng.normal(0.0, team_sd, size=(n_sims, len(unique)))
        draws = expected[None, :] + team_noise[:, idx] + rng.normal(0.0, driver_sd, size=(n_sims, n))
    else:
        draws = expected[None, :] + rng.normal(0.0, sigma, size=(n_sims, n))
    if p_dnf is not None:
        dnf = rng.random(size=(n_sims, n)) < p_dnf[None, :]
        draws = np.where(dnf, 99.0 + draws, draws)  # to the back, original order kept
    return np.argsort(np.argsort(draws, axis=1), axis=1) + 1  # 1-based per sim


def _simulate(
    expected: np.ndarray,
    sigma: float,
    rng: np.random.Generator,
    p_dnf: np.ndarray | None = None,
    teams: list[str] | None = None,
):
    """Rank statistics over the shared noise model."""
    ranks = draw_ranks(expected, sigma, rng, p_dnf, teams)
    return {
        "expected": ranks.mean(axis=0),
        "p_win": (ranks == 1).mean(axis=0),
        "p_podium": (ranks <= 3).mean(axis=0),
        "p_points": (ranks <= 10).mean(axis=0),
    }


@ttl_cache(seconds=900)
def forecast_race(year: int, round_number: int) -> ResultsForecast | None:
    """Full-field forecast. None when the model artifact is missing.

    TTL-cached: inputs only move when a session finishes or the artifact is
    retrained (tests clear via forecast_race.cache_clear()).
    """
    artifact = _load_artifact()
    if artifact is None:
        return None

    # Warm the form tracker on the seasons before the target, then walk the
    # target season up to (not including) the requested round.
    tracker = FormTracker()
    for season in range(year - FORM_SEASONS_BACK, year):
        try:
            for entry in fetch_season_entries(season):
                tracker.update(entry)
        except Exception:
            logger.warning("Could not fetch season %s for form history", season)

    season_entries = fetch_season_entries(year)
    prior = [e for e in season_entries if e.round < round_number]
    for entry in prior:
        tracker.update(entry)

    # Field for the requested round: its own classification if the race
    # happened, else the lineup from the season's most recent round.
    target = [e for e in season_entries if e.round == round_number]
    race_happened = bool(target)
    event_name = target[0].event if race_happened else _event_name(year, round_number)
    if not race_happened:
        if not prior:
            raise ValueError(
                f"No {year} races have run yet — cannot infer a lineup or form for round {round_number}"
            )
        last_round = max(e.round for e in prior)
        lineup = [e for e in prior if e.round == last_round]
        quali = fetch_qualifying_grid(year, round_number)
        grids = {e.driver: quali.get(e.driver) for e in lineup}
    else:
        lineup = target
        grids = {e.driver: e.grid for e in lineup}

    grid_known = any(g is not None and g > 0 for g in grids.values())
    quali_gaps = fetch_round_quali_gaps(year, round_number)
    fp_gaps: dict[str, float] = {}
    if settings.enable_fp_pace:  # off on ephemeral-cache hosts: ~30s load, no accuracy gain
        try:
            fp_gaps = fetch_fp_longrun_gaps(year, round_number)
        except Exception:
            fp_gaps = {}

    rows, meta = [], []
    for e in lineup:
        grid = grids.get(e.driver)
        features = tracker.features_for(
            e.driver, e.team, event_name, year, round_number, grid,
            quali_gap=quali_gaps.get(e.driver),
            fp_gap=fp_gaps.get(e.driver),
        )
        rows.append(features)
        meta.append((e.driver, e.team, grid, features))

    X = np.array(rows)
    expected_raw = expected_positions(artifact, X)
    sigma = float(artifact.get("sigma", 3.0))
    dnf_rates = X[:, RESULTS_FEATURE_NAMES.index("dnf_rate_last10")]
    p_dnf = np.clip(DNF_BLEND * dnf_rates + (1 - DNF_BLEND) * BASE_DNF_RATE, *DNF_CLAMP)
    sim = _simulate(
        expected_raw, sigma, np.random.default_rng(42), p_dnf, teams=[m[1] for m in meta]
    )

    f = {name: i for i, name in enumerate(RESULTS_FEATURE_NAMES)}
    drivers = []
    for i, (code, team, grid, features) in enumerate(meta):
        factors = [
            f"grid P{grid}" if grid else "grid unknown — imputed from form",
            f"avg finish last 5: P{features[f['avg_finish_last5']]:.1f}",
            f"{year} season avg: P{features[f['season_avg_finish']]:.1f}",
        ]
        if code in quali_gaps:
            factors.insert(1, f"quali gap to pole {quali_gaps[code]:+.3f}s")
        if code in fp_gaps:
            factors.insert(1, f"FP long-run pace {fp_gaps[code]:+.2f}s/lap vs best")
        track = features[f["track_avg_finish"]]
        if abs(track - features[f["avg_finish_last5"]]) > 1.5:
            factors.append(f"track history here: P{track:.1f}")
        if p_dnf[i] >= 0.15:
            factors.append(f"elevated DNF risk {p_dnf[i]:.0%} (recent attrition)")
        drivers.append(
            DriverForecast(
                driver_code=code,
                team=team,
                grid=grid,
                expected_finish=round(float(sim["expected"][i]), 2),
                p_win=round(float(sim["p_win"][i]), 3),
                p_podium=round(float(sim["p_podium"][i]), 3),
                p_points=round(float(sim["p_points"][i]), 3),
                p_dnf=round(float(p_dnf[i]), 3),
                key_factors=factors,
            )
        )
    drivers.sort(key=lambda d: d.expected_finish)

    metrics = artifact.get("metrics", {})
    reasoning = [
        f"{metrics.get('selected_model', 'model')} trained on {metrics.get('train_seasons', '?')} "
        f"({metrics.get('train_samples', '?')} race entries), tested walk-forward on {metrics.get('test_season', '?')}",
        f"On {metrics.get('results', {}).get('gbm', {}).get('races', metrics.get('results', {}).get('ridge', {}).get('races', '?'))} "
        f"unseen {metrics.get('test_season', '')} races: winner hit rate {metrics.get('winner_hit_rate', 0):.0%}, "
        f"podium overlap {metrics.get('podium_overlap', 0):.0%}, rank correlation {metrics.get('spearman', 0):.2f}",
        f"Probabilities from {N_SIMULATIONS} simulated races (residual sigma {sigma:.1f} positions), "
        "with per-driver retirement rolls from recent DNF rates",
    ]
    if not grid_known:
        reasoning.append("Qualifying hasn't happened — grid imputed from form; expect probabilities to sharpen after quali")

    assumptions = ["no weather model", "lineup = most recent race entry list", "DNFs only via historical rates"]
    if race_happened:
        assumptions.append("pre-race view: uses the real grid but no in-race information")

    confidence = round(min(0.75, max(0.35, metrics.get("spearman", 0.5) * (0.9 if grid_known else 0.7))), 2)

    return ResultsForecast(
        year=year,
        round=round_number,
        event_name=event_name,
        grid_known=grid_known,
        drivers=drivers,
        confidence=confidence,
        reasoning=reasoning,
        assumptions=assumptions,
    )


@ttl_cache(seconds=1800)
def season_scorecard(year: int) -> dict | None:
    """The model grading itself: forecast vs reality for every completed round.

    Uses the pre-race view (real grid, no in-race info) — the same forecast a
    user would have seen on race morning. None without a trained artifact.
    """
    from scipy.stats import spearmanr

    artifact = _load_artifact()
    if artifact is None:
        return None
    entries = fetch_season_entries(year)
    if not entries:
        raise ValueError(f"No {year} races have run yet")

    metrics = artifact.get("metrics", {})
    walk_forward = metrics.get("walk_forward_predictions") or {}
    wf_rounds = walk_forward.get("rounds", {}) if walk_forward.get("season") == year else {}

    rounds = []
    hits, overlaps, rhos = [], [], []
    n_walk_forward = 0
    for rnd in sorted({e.round for e in entries}):
        race_entries = [e for e in entries if e.round == rnd]
        race = {e.driver: e.position for e in race_entries}
        actual_order = [d for d, _ in sorted(race.items(), key=lambda kv: kv[1])]
        wf = wf_rounds.get(str(rnd))
        if wf is not None and len(wf) == len(race_entries):
            # Honest path: the prediction made by a model trained only on earlier races.
            order = np.argsort(np.asarray(wf), kind="stable")
            predicted_order = [race_entries[i].driver for i in order]
            n_walk_forward += 1
        else:
            fc = forecast_race(year, rnd)
            if fc is None:
                continue
            predicted_order = [d.driver_code for d in fc.drivers if d.driver_code in race]
        if len(predicted_order) < 3:
            continue
        winner_hit = predicted_order[0] == actual_order[0]
        overlap = len(set(predicted_order[:3]) & set(actual_order[:3])) / 3
        common = [d for d in predicted_order if d in race]
        rho = float(
            spearmanr(
                [predicted_order.index(d) for d in common], [race[d] for d in common]
            ).statistic
        )
        hits.append(winner_hit)
        overlaps.append(overlap)
        rhos.append(rho)
        rounds.append(
            {
                "round": rnd,
                "event_name": next(e.event for e in entries if e.round == rnd),
                "predicted_winner": predicted_order[0],
                "actual_winner": actual_order[0],
                "winner_hit": winner_hit,
                "podium_overlap": round(overlap, 2),
                "spearman": round(rho, 3),
            }
        )

    return {
        "year": year,
        "evaluation": (
            "walk-forward: each race predicted by a model trained only on earlier races"
            if rounds and n_walk_forward == len(rounds)
            else f"{n_walk_forward} of {len(rounds)} rounds walk-forward; the rest re-predicted by the current model"
        ),
        "rounds": rounds,
        "summary": {
            "winner_hit_rate": round(float(np.mean(hits)), 3) if hits else None,
            "podium_overlap": round(float(np.mean(overlaps)), 3) if overlaps else None,
            "spearman": round(float(np.mean(rhos)), 3) if rhos else None,
        },
        "model_info": {
            "selected_model": metrics.get("selected_model"),
            "train_samples": metrics.get("train_samples"),
            "calibrated_sigma": metrics.get("calibrated_sigma"),
            "reliability": metrics.get("calibration", {}).get("reliability_at_chosen"),
        },
    }


def _event_name(year: int, round_number: int) -> str:
    try:
        import fastf1

        schedule = fastf1.get_event_schedule(year, include_testing=False)
        row = schedule[schedule["RoundNumber"] == round_number]
        if len(row):
            return str(row.iloc[0]["EventName"])
    except Exception:
        pass
    return f"Round {round_number}"


def model_name() -> str:
    """Algorithm behind the loaded artifact, for the prediction store."""
    artifact = _load_artifact()
    if artifact is None:
        return "none"
    return str(artifact.get("metrics", {}).get("selected_model", "unknown"))
