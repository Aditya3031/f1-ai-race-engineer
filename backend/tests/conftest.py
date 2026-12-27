import pytest

from app.core.config import settings


@pytest.fixture(autouse=True)
def _isolated_settings(tmp_path, monkeypatch):
    """Every test gets an empty prediction store, no snapshot, no rate limit."""
    monkeypatch.setattr(settings, "database_url", "")  # never a real database
    monkeypatch.setattr(settings, "db_path", tmp_path / "forecasts.db")
    monkeypatch.setattr(settings, "snapshot_dir", tmp_path / "snapshot")
    monkeypatch.setattr(settings, "rate_limit_per_minute", 0)
