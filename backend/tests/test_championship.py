"""Championship simulator tests with a controlled two-team, one-round world."""
import numpy as np
import pytest

from app.services import championship, results_model
from app.services.results_features import RaceEntry
from app.services.results_model import DriverForecast


def entry(driver, team, rnd, pos, pts):
    return RaceEntry(
        season=2026, round=rnd, event=f"GP{rnd}", driver=driver, team=team,
        grid=pos, position=pos, dnf=False, points=pts,
    )


def fake_forecast(year, rnd):
    """AAA clearly quickest, DDD slowest; two teams."""
    drivers = [
        DriverForecast("AAA", "T1", 1, 1.5, 0.5, 0.9, 1.0, 0.05, []),
        DriverForecast("BBB", "T1", 2, 3.0, 0.2, 0.6, 1.0, 0.05, []),
        DriverForecast("CCC", "T2", 3, 3.5, 0.2, 0.5, 1.0, 0.05, []),
        DriverForecast("DDD", "T2", 4, 5.0, 0.1, 0.3, 0.9, 0.05, []),
    ]

    class FC:
        pass

    fc = FC()
    fc.drivers = drivers
    return fc


@pytest.fixture(autouse=True)
def _wire(monkeypatch):
    championship.project_championship.cache_clear()
    entries = [
        # Two completed rounds: AAA leads on 50, BBB 36, CCC 30, DDD 24.
        entry("AAA", "T1", 1, 1, 25), entry("BBB", "T1", 1, 2, 18),
        entry("CCC", "T2", 1, 3, 15), entry("DDD", "T2", 1, 4, 12),
        entry("AAA", "T1", 2, 1, 25), entry("BBB", "T1", 2, 2, 18),
        entry("CCC", "T2", 2, 3, 15), entry("DDD", "T2", 2, 4, 12),
    ]
    monkeypatch.setattr(championship, "fetch_season_entries", lambda y: entries)
    monkeypatch.setattr(results_model, "forecast_race", lambda y, r: fake_forecast(y, r))

    import fastf1
    import pandas as pd

    monkeypatch.setattr(
        fastf1,
        "get_event_schedule",
        lambda y, include_testing=False: pd.DataFrame({"RoundNumber": [1, 2, 3, 4]}),
    )
    yield
    championship.project_championship.cache_clear()


class TestChampionship:
    def test_title_probabilities_are_coherent(self):
        result = championship.project_championship(2026)
        assert result["rounds_completed"] == 2
        assert result["rounds_remaining"] == 2
        drivers = result["drivers"]
        assert sum(d.p_title for d in drivers) == pytest.approx(1.0, abs=0.01)
        # The points leader with the best pace must be the title favourite.
        assert drivers[0].driver_code == "AAA"
        assert drivers[0].p_title > 0.6
        assert drivers[0].expected_points > drivers[0].current_points
        teams = result["teams"]
        assert sum(t.p_title for t in teams) == pytest.approx(1.0, abs=0.01)
        assert teams[0].team == "T1"

    def test_route(self):
        from fastapi.testclient import TestClient
        from app.main import app

        res = TestClient(app).get("/api/predict/2026/championship")
        assert res.status_code == 200
        body = res.json()
        assert body["engine"] == "championship-sim"
        assert len(body["drivers"]) == 4
        assert body["drivers"][0]["p_title"] > 0.5
