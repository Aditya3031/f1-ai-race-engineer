"""Prediction store + model registry + middleware — offline."""
from fastapi.testclient import TestClient

from app.core import store
from app.main import app

client = TestClient(app)


def _payload(round_number=3, grid_known=False, winner="VER"):
    return {
        "year": 2026, "round": round_number, "event_name": "Test GP", "grid_known": grid_known,
        "drivers": [{"driver_code": winner, "p_win": 0.4}],
    }


def test_save_and_read_back():
    store.save_forecast(_payload(), model="lgbm-ranker")
    got = store.get_forecast(2026, 3)
    assert got["drivers"][0]["driver_code"] == "VER"
    assert got["model"] == "lgbm-ranker"
    assert "stored_at" in got


def test_post_quali_forecast_preferred_and_upserted():
    store.save_forecast(_payload(grid_known=False, winner="NOR"), model="m")
    store.save_forecast(_payload(grid_known=True, winner="LEC"), model="m")
    store.save_forecast(_payload(grid_known=True, winner="PIA"), model="m")  # overwrite
    assert store.get_forecast(2026, 3)["drivers"][0]["driver_code"] == "PIA"
    assert len(store.list_forecasts(2026)) == 2


def test_latest_is_furthest_round():
    store.save_forecast(_payload(round_number=2), model="m")
    store.save_forecast(_payload(round_number=5), model="m")
    assert store.latest_forecast()["round"] == 5


def test_latest_endpoint_404_when_empty():
    res = client.get("/api/forecasts/latest")
    assert res.status_code == 404
    assert res.json()["error"] == "not_found"


def test_latest_endpoint_serves_stored():
    store.save_forecast(_payload(round_number=7), model="m")
    res = client.get("/api/forecasts/latest")
    assert res.status_code == 200 and res.json()["round"] == 7


def test_models_registry_lists_three_models():
    names = {m["name"] for m in client.get("/api/models").json()}
    assert names == {"race-outcome", "lap-pace", "tyre-degradation"}


def test_request_id_and_timing_headers():
    res = client.get("/api/health", headers={"x-request-id": "abc123"})
    assert res.headers["X-Request-ID"] == "abc123"
    assert res.headers["Server-Timing"].startswith("app;dur=")
