"""Strategy optimizer + weather tests — offline, with a fake learned curve."""
import joblib
import pytest

from app.core.config import settings
from app.services import strategy_optimizer, tyre_curves
from app.services.strategy_optimizer import MIN_STINT, enumerate_plans, optimize
from app.services.tyre_curves import TYRE_FEATURE_NAMES
from app.services.weather import RaceWeather, _window_stats


class FakeCurve:
    """delta = 0.04*age + compound offset — soft fast but degrading."""

    def predict(self, X):
        import numpy as np

        X = np.asarray(X)
        age, soft, hard = X[:, 0], X[:, 3], X[:, 5]
        return 0.04 * age - 0.5 * soft + 0.25 * hard


@pytest.fixture()
def fake_curves(tmp_path):
    path = tmp_path / "tyre_curves.joblib"
    joblib.dump(
        {"model": FakeCurve(), "feature_names": TYRE_FEATURE_NAMES, "version": "1.0",
         "sigma": 0.5, "metrics": {}},
        path,
    )
    original = settings.tyre_model_path
    settings.tyre_model_path = path
    tyre_curves._load_artifact.cache_clear()
    strategy_optimizer.optimize.cache_clear()
    yield
    settings.tyre_model_path = original
    tyre_curves._load_artifact.cache_clear()
    strategy_optimizer.optimize.cache_clear()


class TestEnumeration:
    def test_plans_are_legal(self):
        total = 50
        for plan in enumerate_plans(total):
            assert sum(n for _, n in plan) == total
            assert all(n >= MIN_STINT for _, n in plan)
            assert len({c for c, _ in plan}) >= 2  # two-compound rule
            assert 2 <= len(plan) <= 3

    def test_healthy_plan_count_at_all_race_lengths(self):
        # Pruning absurd stints must still leave a rich candidate set.
        for total in (44, 57, 70, 78):
            assert len(enumerate_plans(total)) > 50, total

    def test_no_physically_absurd_stints(self):
        # The 39-lap-soft bug: stints past 125% of compound life must never
        # be proposed, on any race length.
        from app.services.strategy_optimizer import max_stint_laps

        for total in (44, 57, 70, 78):
            for plan in enumerate_plans(total):
                for compound, laps in plan:
                    assert laps <= max_stint_laps(compound), (total, plan)

    def test_over_life_laps_pay_the_cliff(self, fake_curves):
        from app.services.strategy_optimizer import CLIFF_S_PER_LAP, _price_plans

        def fake_delta(compound, age):
            return 0.04 * age + {"SOFT": -0.5, "MEDIUM": 0.0, "HARD": 0.25}[compound]

        def expected_time(plan):
            life = {"SOFT": 20, "MEDIUM": 30, "HARD": 40}
            t = 0.0
            for compound, laps in plan:
                for age in range(1, laps + 1):
                    t += fake_delta(compound, age)
                    t += CLIFF_S_PER_LAP * max(age - life[compound], 0)
            return t

        plan_a = [("SOFT", 25), ("HARD", 25)]   # soft runs 5 laps past its life
        plan_b = [("SOFT", 15), ("HARD", 35)]   # everything within life
        times, _ = _price_plans([plan_a, plan_b], 50, 38.0)
        assert times[0] == pytest.approx(expected_time(plan_a), abs=0.05)
        assert times[1] == pytest.approx(expected_time(plan_b), abs=0.05)
        # And the cliff itself is 0.2*(1+2+3+4+5) = 3.0s of plan A's price.
        assert expected_time(plan_a) - expected_time(plan_b) == pytest.approx(
            times[0] - times[1], abs=0.05
        )


class TestOptimize:
    def test_ranked_plans_with_probabilities(self, fake_curves, monkeypatch):
        monkeypatch.setattr(strategy_optimizer, "resolve_total_laps", lambda y, r: 50)
        monkeypatch.setattr(
            strategy_optimizer.weather,
            "get_race_weather",
            lambda y, r: RaceWeather(25.0, 38.0, 0.1, "test"),
        )
        result = optimize(2026, 10)
        assert result is not None
        plans = result["plans"]
        assert len(plans) == 5
        assert plans[0].expected_delta_s == 0.0
        deltas = [p.expected_delta_s for p in plans]
        assert deltas == sorted(deltas)
        for p in plans:
            assert 0.0 <= p.p_best <= 1.0
            assert sum(s["laps"] for s in p.stints) == 50
            assert len(p.pit_laps) == p.stops
            assert all(0 < lap < 50 for lap in p.pit_laps)

    def test_none_without_artifact(self, tmp_path):
        original = settings.tyre_model_path
        settings.tyre_model_path = tmp_path / "missing.joblib"
        tyre_curves._load_artifact.cache_clear()
        strategy_optimizer.optimize.cache_clear()
        try:
            assert optimize(2026, 10) is None
        finally:
            settings.tyre_model_path = original
            tyre_curves._load_artifact.cache_clear()
            strategy_optimizer.optimize.cache_clear()


class TestTtlCache:
    def test_caches_within_ttl_and_expires(self, monkeypatch):
        from app.core import cache as cache_mod
        from app.core.cache import ttl_cache

        clock = {"t": 0.0}
        monkeypatch.setattr(cache_mod.time, "monotonic", lambda: clock["t"])
        calls = {"n": 0}

        @ttl_cache(seconds=10)
        def slow(x):
            calls["n"] += 1
            return x * 2

        assert slow(3) == 6 and slow(3) == 6
        assert calls["n"] == 1          # second call served from cache
        clock["t"] = 11.0
        assert slow(3) == 6
        assert calls["n"] == 2          # TTL expired -> recomputed
        slow.cache_clear()
        assert slow(3) == 6
        assert calls["n"] == 3


class TestUndercutEV:
    def test_fails_when_gap_too_big(self, fake_curves):
        r = strategy_optimizer.undercut_ev(
            our_compound="SOFT", our_age=20, rival_compound="HARD", rival_age=25,
            gap_ahead_s=0.5, lap=30, total_laps=50, track_temp_c=38.0,
        )
        # fresh SOFT out-lap: (0.04 - 0.5) + 2.0 = 1.54; rival worn lap: 0.25 + 0.04*26 = 1.29
        assert r["ev_s"] == pytest.approx(1.29 - 1.54 - 0.5, abs=0.01)
        assert r["best_compound"] == "SOFT"

    def test_works_against_heavily_worn_rival(self, fake_curves):
        r = strategy_optimizer.undercut_ev(
            our_compound="MEDIUM", our_age=15, rival_compound="HARD", rival_age=45,
            gap_ahead_s=0.2, lap=30, total_laps=50, track_temp_c=38.0,
        )
        assert r["ev_s"] > 0  # rival's rubber is gone; the undercut prints
        assert r["stay_out_drift_s"] > 0  # and we'd close in anyway

    def test_none_without_curves(self, tmp_path):
        original = settings.tyre_model_path
        settings.tyre_model_path = tmp_path / "missing.joblib"
        tyre_curves._load_artifact.cache_clear()
        try:
            assert (
                strategy_optimizer.undercut_ev("SOFT", 5, "HARD", 10, 1.0, 20, 50, 38.0) is None
            )
        finally:
            settings.tyre_model_path = original
            tyre_curves._load_artifact.cache_clear()


class TestWeather:
    def test_window_stats(self):
        from datetime import datetime, timezone

        hourly = {
            "time": [f"2026-07-26T{h:02d}:00" for h in range(24)],
            "temperature_2m": list(range(24)),
            "precipitation_probability": [0] * 13 + [40, 80, 20] + [0] * 8,
        }
        start = datetime(2026, 7, 26, 13, 0, tzinfo=timezone.utc)
        temp, wet = _window_stats(hourly, start)
        assert temp == pytest.approx(14.0)  # mean of hours 13-15
        assert wet == 80


class TestRoute:
    def test_strategy_route(self, fake_curves, monkeypatch):
        from fastapi.testclient import TestClient

        from app.api.routes import predict as predict_route
        from app.main import app

        monkeypatch.setattr(strategy_optimizer, "resolve_total_laps", lambda y, r: 44)
        monkeypatch.setattr(
            strategy_optimizer.weather,
            "get_race_weather",
            lambda y, r: RaceWeather(19.0, 30.0, 0.4, "open-meteo-forecast"),
        )
        monkeypatch.setattr(predict_route, "_event_name", lambda y, r: "Belgian Grand Prix")
        res = TestClient(app).get("/api/predict/2026/10/strategy")
        assert res.status_code == 200
        body = res.json()
        assert body["engine"] == "strategy-optimizer"
        assert body["total_laps"] == 44
        assert len(body["plans"]) == 5
        assert any("Rain probability" in r for r in body["reasoning"])
