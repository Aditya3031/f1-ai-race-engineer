"""Race-outcome forecasting tests: form tracking, simulation, service, route."""
import joblib
import numpy as np
import pytest
from sklearn.linear_model import Ridge

from app.core.config import settings
from app.services import results_model
from app.services.results_features import (
    MIDFIELD,
    RESULTS_FEATURE_NAMES,
    FormTracker,
    RaceEntry,
)

F = {name: i for i, name in enumerate(RESULTS_FEATURE_NAMES)}


def entry(driver="VER", team="Red Bull", season=2026, rnd=1, grid=1, pos=1, dnf=False):
    return RaceEntry(
        season=season, round=rnd, event="Test GP", driver=driver, team=team,
        grid=grid, position=pos, dnf=dnf,
    )


class TestFormTracker:
    def test_unknown_driver_defaults_to_midfield(self):
        t = FormTracker()
        f = t.features_for("NEW", "NewTeam", "Test GP", 2026, 1, grid=None)
        assert f[F["avg_finish_last5"]] == MIDFIELD
        assert f[F["grid_known"]] == 0.0
        assert f[F["grid"]] == MIDFIELD  # imputed from form
        assert f[F["career_races"]] == 0.0

    def test_rolling_form_updates(self):
        t = FormTracker()
        for rnd, pos in enumerate([1, 3, 2], start=1):
            t.update(entry(rnd=rnd, pos=pos, grid=pos))
        f = t.features_for("VER", "Red Bull", "Test GP", 2026, 4, grid=2)
        assert f[F["avg_finish_last5"]] == pytest.approx(2.0)
        assert f[F["grid"]] == 2.0 and f[F["grid_known"]] == 1.0
        assert f[F["career_races"]] == 3.0

    def test_dnf_rate(self):
        t = FormTracker()
        t.update(entry(rnd=1, pos=1, dnf=False))
        t.update(entry(rnd=2, pos=20, dnf=True))
        f = t.features_for("VER", "Red Bull", "Test GP", 2026, 3, grid=1)
        assert f[F["dnf_rate_last10"]] == pytest.approx(0.5)

    def test_team_form_covers_both_cars(self):
        t = FormTracker()
        t.update(entry(driver="VER", pos=1))
        t.update(entry(driver="PER", pos=5))
        f = t.features_for("VER", "Red Bull", "Test GP", 2026, 2, grid=1)
        assert f[F["team_avg_finish_last5"]] == pytest.approx(3.0)
        assert f[F["team_season_avg_finish"]] == pytest.approx(3.0)

    def test_track_history_excludes_current_season(self):
        t = FormTracker()
        t.update(entry(season=2025, rnd=10, pos=2))          # past year, same event
        t.update(entry(season=2026, rnd=1, pos=8))           # this season, same event
        f = t.features_for("VER", "Red Bull", "Test GP", 2026, 2, grid=1)
        assert f[F["track_avg_finish"]] == pytest.approx(2.0)

    def test_feature_vector_matches_names(self):
        f = FormTracker().features_for("VER", "RB", "Test GP", 2026, 1, grid=3)
        assert len(f) == len(RESULTS_FEATURE_NAMES)

    def test_quali_gap_feature(self):
        from app.services.results_features import QUALI_GAP_UNKNOWN

        t = FormTracker()
        with_gap = t.features_for("VER", "RB", "Test GP", 2026, 1, grid=2, quali_gap=0.31)
        without = t.features_for("VER", "RB", "Test GP", 2026, 1, grid=2)
        assert with_gap[F["quali_gap_s"]] == pytest.approx(0.31)
        assert without[F["quali_gap_s"]] == QUALI_GAP_UNKNOWN


def make_artifact(tmp_path, sigma=3.0):
    """Ridge trained so lower grid => lower predicted delta spread (realistic-ish)."""
    rng = np.random.default_rng(1)
    X = rng.uniform(1, 22, size=(300, len(RESULTS_FEATURE_NAMES)))
    y_delta = 0.3 * (X[:, F["avg_finish_last5"]] - X[:, F["grid"]]) + rng.normal(0, 1, 300)
    model = Ridge().fit(X, y_delta)
    path = tmp_path / "results_model.joblib"
    joblib.dump(
        {
            "model": model,
            "feature_names": RESULTS_FEATURE_NAMES,
            "version": "1.0",
            "predicts_delta_to_grid": True,
            "sigma": sigma,
            "metrics": {"selected_model": "ridge", "spearman": 0.6, "winner_hit_rate": 0.5,
                        "podium_overlap": 0.6, "test_season": 2026, "train_seasons": "2018-2026",
                        "train_samples": 300, "results": {"ridge": {"races": 9}}},
        },
        path,
    )
    return path


def fake_season(n_drivers=6, rounds=2):
    entries = []
    for rnd in range(1, rounds + 1):
        for i in range(n_drivers):
            entries.append(
                RaceEntry(season=2026, round=rnd, event=f"GP{rnd}", driver=f"D{i:02d}",
                          team=f"T{i // 2}", grid=i + 1, position=i + 1, dnf=False)
            )
    return entries


@pytest.fixture(autouse=True)
def _isolate_artifact(monkeypatch):
    # Keep tests offline: no schedule lookups for future-round event names,
    # no qualifying fetches.
    monkeypatch.setattr(results_model, "_event_name", lambda y, r: f"Round {r}")
    monkeypatch.setattr(results_model, "fetch_round_quali_gaps", lambda s, r: {})
    monkeypatch.setattr(results_model, "fetch_fp_longrun_gaps", lambda s, r: {})
    original = settings.results_model_path
    results_model._load_artifact.cache_clear()
    results_model.forecast_race.cache_clear()
    yield
    settings.results_model_path = original
    results_model._load_artifact.cache_clear()
    results_model.forecast_race.cache_clear()


class TestDnfSimulation:
    def test_dnf_risk_bleeds_probability(self):
        import numpy as np

        # 12 identical cars; only the last one carries retirement risk.
        expected = np.full(12, 6.0)
        p_dnf = np.zeros(12)
        p_dnf[-1] = 0.30
        sim = results_model._simulate(expected, 3.0, np.random.default_rng(0), p_dnf)
        assert sim["p_win"][-1] < sim["p_win"][0]
        assert sim["p_points"][-1] < sim["p_points"][0]  # DNFs fall out of the top 10
        # Still exactly one winner per simulated race.
        assert sim["p_win"].sum() == pytest.approx(1.0, abs=1e-9)

    def test_team_noise_keeps_probability_mass_and_symmetry(self):
        import numpy as np

        expected = np.full(6, 3.0)
        teams = ["A", "A", "B", "B", "C", "C"]
        sim = results_model._simulate(expected, 3.0, np.random.default_rng(1), None, teams)
        assert sim["p_win"].sum() == pytest.approx(1.0, abs=1e-9)
        # Identical drivers stay statistically interchangeable.
        assert sim["p_win"].std() < 0.03
        assert sim["p_podium"].sum() == pytest.approx(3.0, abs=1e-9)


class TestScorecard:
    def test_grades_completed_rounds(self, tmp_path, monkeypatch):
        settings.results_model_path = make_artifact(tmp_path)
        results_model._load_artifact.cache_clear()
        results_model.season_scorecard.cache_clear()
        entries = fake_season(n_drivers=6, rounds=2)
        monkeypatch.setattr(results_model, "fetch_season_entries", lambda s: entries)
        monkeypatch.setattr(results_model, "fetch_qualifying_grid", lambda s, r: {})
        result = results_model.season_scorecard(2026)
        try:
            assert result is not None
            assert len(result["rounds"]) == 2
            for r in result["rounds"]:
                assert 0 <= r["podium_overlap"] <= 1
                assert r["actual_winner"] == "D00"  # grid order == finish in fake data
            assert result["summary"]["winner_hit_rate"] is not None
        finally:
            results_model.season_scorecard.cache_clear()


class TestForecast:
    def test_forecast_future_round(self, tmp_path, monkeypatch):
        settings.results_model_path = make_artifact(tmp_path)
        monkeypatch.setattr(results_model, "fetch_season_entries", lambda s: fake_season())
        monkeypatch.setattr(results_model, "fetch_qualifying_grid", lambda s, r: {})
        fc = results_model.forecast_race(2026, 3)  # round 3 hasn't "happened"
        assert fc is not None
        assert not fc.grid_known
        assert len(fc.drivers) == 6
        # One winner per simulated race: win probabilities sum to 1
        # (loose tolerance: each probability is rounded to 3 decimals).
        assert sum(d.p_win for d in fc.drivers) == pytest.approx(1.0, abs=0.01)
        assert sum(d.p_podium for d in fc.drivers) == pytest.approx(3.0, abs=0.01)
        # Sorted by expected finish, consistent front-runner.
        fins = [d.expected_finish for d in fc.drivers]
        assert fins == sorted(fins)
        assert fc.reasoning and fc.assumptions

    def test_quali_grid_used_when_available(self, tmp_path, monkeypatch):
        settings.results_model_path = make_artifact(tmp_path)
        monkeypatch.setattr(results_model, "fetch_season_entries", lambda s: fake_season())
        monkeypatch.setattr(
            results_model, "fetch_qualifying_grid",
            lambda s, r: {f"D{i:02d}": i + 1 for i in range(6)},
        )
        fc = results_model.forecast_race(2026, 3)
        assert fc.grid_known

    def test_missing_artifact_returns_none(self, tmp_path):
        settings.results_model_path = tmp_path / "nope.joblib"
        assert results_model.forecast_race(2026, 3) is None

    def test_route(self, tmp_path, monkeypatch):
        from fastapi.testclient import TestClient
        from app.main import app

        settings.results_model_path = make_artifact(tmp_path)
        monkeypatch.setattr(results_model, "fetch_season_entries", lambda s: fake_season())
        monkeypatch.setattr(results_model, "fetch_qualifying_grid", lambda s, r: {})
        res = TestClient(app).get("/api/predict/2026/3/results")
        assert res.status_code == 200
        body = res.json()
        assert body["engine"] == "race-outcome"
        assert len(body["drivers"]) == 6
        assert body["drivers"][0]["key_factors"]

    def test_route_503_without_artifact(self, tmp_path):
        from fastapi.testclient import TestClient
        from app.main import app

        settings.results_model_path = tmp_path / "nope.joblib"
        res = TestClient(app).get("/api/predict/2026/3/results")
        assert res.status_code == 503
