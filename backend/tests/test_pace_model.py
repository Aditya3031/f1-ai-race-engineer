"""Pace prediction service tests: ML path, fallbacks, and the API route."""
import joblib
import numpy as np
import pytest
from sklearn.linear_model import Ridge

from app.core.config import settings
from app.services import pace_model
from app.services.pace_features import FEATURE_NAMES, build_features

STINT = [90.0, 90.1, 90.2, 90.3, 90.4]


@pytest.fixture(autouse=True)
def _isolate_artifact_cache():
    """Each test decides its own artifact; never leak between tests."""
    original = settings.model_path
    pace_model._load_artifact.cache_clear()
    yield
    settings.model_path = original
    pace_model._load_artifact.cache_clear()


def make_artifact(tmp_path, feature_names=None, mae=0.35):
    """Tiny but real sklearn model trained on synthetic deg-shaped data."""
    rng = np.random.default_rng(0)
    X = rng.normal(size=(200, len(FEATURE_NAMES)))
    y = 0.1 * X[:, FEATURE_NAMES.index("next_tyre_age")] + rng.normal(scale=0.05, size=200)
    model = Ridge().fit(X, y)
    path = tmp_path / "pace_model.joblib"
    joblib.dump(
        {
            "model": model,
            "feature_names": feature_names or FEATURE_NAMES,
            "version": "1.0",
            "metrics": {"test_mae_s": mae},
        },
        path,
    )
    return path


class TestMLPath:
    def test_predicts_with_trained_artifact(self, tmp_path):
        settings.model_path = make_artifact(tmp_path)
        r = pace_model.predict_next_lap("SOFT", 5, STINT, 10, 50)
        assert r.engine == pace_model.ENGINE_ML
        assert r.baseline_s == pytest.approx(90.2)
        # Prediction is baseline + model delta: sane lap-time territory.
        assert 85.0 < r.predicted_next_lap_s < 95.0
        assert r.model_mae_s == pytest.approx(0.35)
        assert r.rule_next_lap_s == pytest.approx(90.5, abs=1e-3)
        assert r.reasoning and r.assumptions
        assert 0.0 <= r.confidence <= 1.0

    def test_confidence_degrades_with_worse_mae(self, tmp_path):
        settings.model_path = make_artifact(tmp_path, mae=0.3)
        good = pace_model.predict_next_lap("SOFT", 5, STINT, 10, 50).confidence
        settings.model_path = make_artifact(tmp_path, mae=1.2)
        pace_model._load_artifact.cache_clear()
        bad = pace_model.predict_next_lap("SOFT", 5, STINT, 10, 50).confidence
        assert good > bad


class TestFallbacks:
    def test_missing_artifact_falls_back_to_rules(self, tmp_path):
        settings.model_path = tmp_path / "does_not_exist.joblib"
        r = pace_model.predict_next_lap("MEDIUM", 8, STINT, 20, 57)
        assert r.engine == pace_model.ENGINE_FALLBACK
        assert r.predicted_next_lap_s == pytest.approx(90.5, abs=1e-3)
        assert r.model_mae_s is None
        assert any("rule-based" in line for line in r.reasoning)

    def test_stale_feature_list_falls_back(self, tmp_path):
        settings.model_path = make_artifact(tmp_path, feature_names=["old_feature"])
        r = pace_model.predict_next_lap("SOFT", 5, STINT, 10, 50)
        assert r.engine == pace_model.ENGINE_FALLBACK

    def test_too_short_stint_returns_none(self, tmp_path):
        settings.model_path = make_artifact(tmp_path)
        assert pace_model.predict_next_lap("SOFT", 1, [90.0], 3, 50) is None

    def test_model_status_reflects_artifact(self, tmp_path):
        settings.model_path = tmp_path / "missing.joblib"
        assert "rule-based only" in pace_model.model_status()
        settings.model_path = make_artifact(tmp_path)
        pace_model._load_artifact.cache_clear()
        assert "regression" in pace_model.model_status()


class TestPredictRoute:
    def test_route_returns_explainable_prediction(self, tmp_path, monkeypatch):
        from fastapi.testclient import TestClient

        from app.main import app
        from app.services import fastf1_service

        settings.model_path = make_artifact(tmp_path)
        monkeypatch.setattr(
            fastf1_service,
            "get_stint_state",
            lambda *a, **kw: {
                "compound": "SOFT",
                "tyre_age": 5,
                "stint_lap_times": STINT,
                "total_laps": 50,
            },
        )
        res = TestClient(app).get("/api/predict/2024/1/pace/ver?lap=10")
        assert res.status_code == 200
        body = res.json()
        assert body["driver_code"] == "VER"
        assert body["engine"] == pace_model.ENGINE_ML
        assert body["reasoning"] and body["data_used"]

    def test_route_422_when_stint_too_short(self, monkeypatch):
        from fastapi.testclient import TestClient

        from app.main import app
        from app.services import fastf1_service

        monkeypatch.setattr(
            fastf1_service,
            "get_stint_state",
            lambda *a, **kw: {
                "compound": "SOFT",
                "tyre_age": 1,
                "stint_lap_times": [90.0],
                "total_laps": 50,
            },
        )
        res = TestClient(app).get("/api/predict/2024/1/pace/VER?lap=2")
        assert res.status_code == 422
