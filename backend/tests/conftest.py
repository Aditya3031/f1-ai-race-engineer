import pytest

from app.core.config import settings


@pytest.fixture(autouse=True)
def _isolated_store(tmp_path, monkeypatch):
    """Every test gets its own empty prediction store."""
    monkeypatch.setattr(settings, "db_path", tmp_path / "forecasts.db")
