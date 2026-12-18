"""Telemetry serialization + route tests (no FastF1 network access)."""
from fastapi.testclient import TestClient

from app.core.config import settings
from app.main import app
from app.services import fastf1_service
from app.services.fastf1_service import MAX_TELEMETRY_SAMPLES, telemetry_stride


class TestStride:
    def test_small_lap_keeps_every_sample(self):
        assert telemetry_stride(500) == 1

    def test_large_lap_downsampled_under_cap(self):
        for n in (701, 1400, 5000, 99999):
            stride = telemetry_stride(n)
            kept = -(-n // stride)  # ceil(n / stride) samples survive
            assert kept <= MAX_TELEMETRY_SAMPLES, f"{n} rows -> {kept} kept"

    def test_boundary(self):
        assert telemetry_stride(MAX_TELEMETRY_SAMPLES) == 1
        assert telemetry_stride(MAX_TELEMETRY_SAMPLES + 1) == 2


def sample(t: float) -> dict:
    return {
        "t": t,
        "x": 100.0 * t,
        "y": 50.0 * t,
        "speed_kmh": 250.0,
        "throttle_pct": 100.0,
        "brake": False,
        "gear": 7,
        "distance_m": 70.0 * t,
    }


def canned_comparison() -> dict:
    return {
        "driver_code": "VER",
        "team": "Red Bull Racing",
        "team_color": "#3671C6",
        "event_name": "Dutch Grand Prix",
        "selected": {
            "lap_number": 25,
            "lap_time_s": 76.652,
            "compound": "MEDIUM",
            "samples": [sample(0.0), sample(1.0)],
        },
        "best": {
            "lap_number": 30,
            "lap_time_s": 74.752,
            "compound": "MEDIUM",
            "samples": [sample(0.0), sample(1.0)],
        },
    }


class TestTelemetryRoute:
    def test_comparison_payload(self, monkeypatch):
        monkeypatch.setattr(
            fastf1_service, "get_lap_telemetry_comparison", lambda *a, **kw: canned_comparison()
        )
        res = TestClient(app).get("/api/telemetry/2024/15/comparison/ver?lap=25")
        assert res.status_code == 200
        body = res.json()
        assert body["team_color"] == "#3671C6"
        assert body["selected"]["lap_number"] == 25
        assert body["best"]["lap_number"] == 30
        assert body["selected"]["samples"][1]["x"] == 100.0

    def test_best_is_none_when_selected_is_best(self, monkeypatch):
        canned = canned_comparison()
        canned["best"] = None
        monkeypatch.setattr(
            fastf1_service, "get_lap_telemetry_comparison", lambda *a, **kw: canned
        )
        res = TestClient(app).get("/api/telemetry/2024/15/comparison/VER?lap=30")
        assert res.status_code == 200
        assert res.json()["best"] is None

    def test_404_when_lap_missing(self, monkeypatch):
        monkeypatch.setattr(
            fastf1_service, "get_lap_telemetry_comparison", lambda *a, **kw: None
        )
        res = TestClient(app).get("/api/telemetry/2024/15/comparison/VER?lap=999")
        assert res.status_code == 404

    def test_502_when_fastf1_fails(self, monkeypatch):
        def boom(*a, **kw):
            raise RuntimeError("no telemetry source")

        monkeypatch.setattr(fastf1_service, "get_lap_telemetry_comparison", boom)
        res = TestClient(app).get("/api/telemetry/2018/1/comparison/VER?lap=10")
        assert res.status_code == 502


class TestTelemetryDisabled:
    """F1_ENABLE_TELEMETRY=false must 503 both routes before touching FastF1
    at all — this is the RAM-constrained-host guard (see render.yaml)."""

    def test_comparison_503_when_disabled(self, monkeypatch):
        monkeypatch.setattr(settings, "enable_telemetry", False)
        monkeypatch.setattr(
            fastf1_service,
            "get_lap_telemetry_comparison",
            lambda *a, **kw: (_ for _ in ()).throw(AssertionError("should not be called")),
        )
        res = TestClient(app).get("/api/telemetry/2024/15/comparison/VER?lap=25")
        assert res.status_code == 503
        assert "disabled" in res.json()["detail"].lower()

    def test_duel_503_when_disabled(self, monkeypatch):
        monkeypatch.setattr(settings, "enable_telemetry", False)
        monkeypatch.setattr(
            fastf1_service,
            "get_duel_payload",
            lambda *a, **kw: (_ for _ in ()).throw(AssertionError("should not be called")),
        )
        res = TestClient(app).get("/api/telemetry/2024/15/duel?drivers=VER,HAM")
        assert res.status_code == 503

    def test_enabled_by_default(self):
        assert settings.enable_telemetry is True
