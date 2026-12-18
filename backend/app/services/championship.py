"""Championship projections: simulate the rest of the season, count titles.

Current standings come from Ergast points (sprints included). Every remaining
round gets a race forecast (pre-quali mode), and thousands of simulated
season-ends accumulate points under the same race noise model the per-race
forecast uses — so "HAM 47% to win Spa" and "HAM x% WDC" are one consistent
story. Points use the standard 25-18-15-12-10-8-6-4-2-1 table; sprints and
fastest-lap bonuses for FUTURE rounds are not modelled (stated assumption).
"""
import logging
from dataclasses import dataclass

import numpy as np

from app.core.cache import ttl_cache
from app.services import results_model
from app.services.results_features import fetch_season_entries

logger = logging.getLogger(__name__)

POINTS = np.zeros(30)
POINTS[1:11] = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1]
N_SEASON_SIMS = 3000


@dataclass
class DriverTitle:
    driver_code: str
    team: str
    current_points: float
    expected_points: float
    p_title: float


@dataclass
class TeamTitle:
    team: str
    current_points: float
    expected_points: float
    p_title: float


@ttl_cache(seconds=1800)
def project_championship(year: int) -> dict | None:
    """Title probabilities from simulated season-ends. None without a model."""
    entries = fetch_season_entries(year)
    if not entries:
        raise ValueError(f"No {year} races have run yet")
    completed = sorted({e.round for e in entries})
    last_round = completed[-1]

    import fastf1

    schedule = fastf1.get_event_schedule(year, include_testing=False)
    all_rounds = [int(r) for r in schedule["RoundNumber"]]
    remaining = [r for r in all_rounds if r > last_round]

    # Standings now (drivers and constructors), sprints included via Ergast.
    driver_points: dict[str, float] = {}
    driver_team: dict[str, str] = {}
    team_points: dict[str, float] = {}
    for e in entries:
        driver_points[e.driver] = driver_points.get(e.driver, 0.0) + e.points
        driver_team[e.driver] = e.team
        team_points[e.team] = team_points.get(e.team, 0.0) + e.points

    # One pre-quali forecast per remaining round (TTL-cached individually).
    lineup: list[str] | None = None
    round_params = []
    for rnd in remaining:
        fc = results_model.forecast_race(year, rnd)
        if fc is None:
            return None  # no trained model
        codes = [d.driver_code for d in fc.drivers]
        if lineup is None:
            lineup = codes
        order = {c: i for i, c in enumerate(codes)}
        # Align to a fixed lineup; drivers missing from a forecast sit last.
        expected = np.array(
            [fc.drivers[order[c]].expected_finish if c in order else len(lineup) for c in lineup]
        )
        p_dnf = np.array(
            [fc.drivers[order[c]].p_dnf or 0.1 if c in order else 0.1 for c in lineup]
        )
        round_params.append((expected, p_dnf))
    if lineup is None:
        raise ValueError(f"The {year} season is complete — nothing left to project")

    teams = [driver_team.get(c, "?") for c in lineup]
    sigma = 2.5
    artifact = results_model._load_artifact()
    if artifact is not None:
        sigma = float(artifact.get("sigma", sigma))

    rng = np.random.default_rng(42)
    totals = np.tile(
        np.array([driver_points.get(c, 0.0) for c in lineup]), (N_SEASON_SIMS, 1)
    )
    for expected, p_dnf in round_params:
        ranks = results_model.draw_ranks(
            expected, sigma, rng, p_dnf, teams, n_sims=N_SEASON_SIMS
        )
        totals += POINTS[np.clip(ranks, 0, len(POINTS) - 1)]

    champions = np.argmax(totals, axis=1)
    drivers = [
        DriverTitle(
            driver_code=c,
            team=teams[i],
            current_points=round(driver_points.get(c, 0.0), 1),
            expected_points=round(float(totals[:, i].mean()), 1),
            p_title=round(float((champions == i).mean()), 3),
        )
        for i, c in enumerate(lineup)
    ]
    drivers.sort(key=lambda d: -d.expected_points)

    unique_teams = sorted(set(teams))
    team_totals = np.zeros((N_SEASON_SIMS, len(unique_teams)))
    for i, t in enumerate(teams):
        team_totals[:, unique_teams.index(t)] += totals[:, i]
    team_base = {
        t: team_points.get(t, 0.0) - sum(driver_points.get(c, 0.0) for c, tt in zip(lineup, teams) if tt == t)
        for t in unique_teams
    }  # points scored by drivers no longer in the lineup still count for the team
    for t, base in team_base.items():
        team_totals[:, unique_teams.index(t)] += base
    team_champs = np.argmax(team_totals, axis=1)
    team_rows = [
        TeamTitle(
            team=t,
            current_points=round(team_points.get(t, 0.0), 1),
            expected_points=round(float(team_totals[:, i].mean()), 1),
            p_title=round(float((team_champs == i).mean()), 3),
        )
        for i, t in enumerate(unique_teams)
    ]
    team_rows.sort(key=lambda t: -t.expected_points)

    return {
        "year": year,
        "rounds_completed": len(completed),
        "rounds_remaining": len(remaining),
        "drivers": drivers,
        "teams": team_rows,
        "n_sims": N_SEASON_SIMS,
    }
