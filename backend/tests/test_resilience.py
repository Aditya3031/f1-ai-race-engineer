"""Rate limiting, snapshot fallback and startup seeding — offline."""
import json

from fastapi.testclient import TestClient

from app.core import store
from app.core.config import settings
from app.core.middleware import RateLimiter
from app.main import app
from app.services import results_model

client = TestClient(app)


def _write_snapshot(root, path, payload):
    target = root / f"{path.lstrip('/')}.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(payload), encoding="utf-8")


def test_rate_limiter_window():
    limiter = RateLimiter(per_minute=2)
    assert limiter.allow("a")[0] and limiter.allow("a")[0]
    allowed, retry = limiter.allow("a")
    assert not allowed and retry >= 1
    assert limiter.allow("b")[0]  # per-client


def test_rate_limit_returns_429(monkeypatch):
    monkeypatch.setattr(settings, "rate_limit_per_minute", 2)
    headers = {"x-forwarded-for": "203.0.113.9"}
    codes = [client.get("/api/models", headers=headers).status_code for _ in range(3)]
    assert codes == [200, 200, 429]
    assert client.get("/api/health", headers=headers).status_code == 200  # probes exempt


def test_server_error_falls_back_to_snapshot(monkeypatch):
    _write_snapshot(settings.snapshot_dir, "/api/predict/2026/scorecard", {"year": 2026, "rounds": []})

    monkeypatch.setattr(results_model, "season_scorecard", lambda year: (_ for _ in ()).throw(RuntimeError("down")))
    res = client.get("/api/predict/2026/scorecard")
    assert res.status_code == 200
    assert res.headers["X-Served-From"] == "snapshot"
    assert res.json()["stale"] is True


def test_no_snapshot_keeps_the_error(monkeypatch):
    monkeypatch.setattr(results_model, "season_scorecard", lambda year: (_ for _ in ()).throw(RuntimeError("down")))
    assert client.get("/api/predict/2031/scorecard").status_code == 502


def test_snapshot_path_traversal_blocked():
    _write_snapshot(settings.snapshot_dir.parent, "/secret", {"x": 1})
    from app.core.middleware import snapshot_response

    assert snapshot_response("/../secret") is None


def test_seed_from_snapshot_is_idempotent():
    payload = {"year": 2026, "round": 23, "event_name": "Abu Dhabi", "grid_known": True, "drivers": []}
    _write_snapshot(settings.snapshot_dir, "/api/predict/2026/23/results", payload)
    assert store.seed_from_snapshot(settings.snapshot_dir) == 1
    assert store.seed_from_snapshot(settings.snapshot_dir) == 0
    assert store.latest_forecast()["round"] == 23


def test_root_and_gzip():
    assert client.get("/").json()["docs"] == "/api/docs"
    assert client.get("/api/docs").status_code == 200
    assert client.get("/api/openapi.json").status_code == 200
    res = client.get("/api/openapi.json", headers={"accept-encoding": "gzip"})
    assert res.headers.get("content-encoding") == "gzip"


def test_assets_fall_back_to_bundled_copy(tmp_path, monkeypatch):
    """On Vercel only backend/ is deployed; assets come from backend/bundled/."""
    from app.core import config

    monkeypatch.setattr(config, "REPO_ROOT", tmp_path / "missing-repo")
    monkeypatch.setattr(config, "BUNDLED", tmp_path / "bundled")
    (tmp_path / "bundled" / "snapshot").mkdir(parents=True)
    assert config._asset("frontend/public/snapshot", "snapshot") == tmp_path / "bundled" / "snapshot"
    # without a bundled copy the in-repo path is kept (and simply reported missing)
    assert config._asset("ml/artifacts/x.joblib", "artifacts/x.joblib") == tmp_path / "missing-repo" / "ml/artifacts/x.joblib"
