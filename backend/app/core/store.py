"""Persistent prediction store: Postgres when a database URL is set, else SQLite.

Serverless hosts wipe their disk between instances, so a deployment there needs
Postgres to keep its history. Locally and in Docker the SQLite file is enough.

Every race forecast the API computes is written here. That gives the backend
three things an in-memory cache cannot:

* **Resilience** — if the upstream timing API is slow or down, the endpoint
  serves the last stored forecast (flagged ``stale``) instead of failing.
* **Audit trail** — forecasts are kept per (year, round, pre/post-quali), so
  the model can be graded against what it actually said before the race.
* **Fast cold starts** — ``/api/forecasts/latest`` answers from the store
  without touching FastF1 at all.
"""
from __future__ import annotations

import json
import sqlite3
import ssl
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator
from urllib.parse import parse_qs, unquote, urlsplit

from app.core.config import settings

_SCHEMA = """
CREATE TABLE IF NOT EXISTS forecasts (
    year        INTEGER NOT NULL,
    round       INTEGER NOT NULL,
    grid_known  INTEGER NOT NULL,
    event_name  TEXT    NOT NULL,
    model       TEXT    NOT NULL,
    created_at  TEXT    NOT NULL,
    payload     TEXT    NOT NULL,
    PRIMARY KEY (year, round, grid_known)
);
CREATE INDEX IF NOT EXISTS idx_forecasts_created ON forecasts (created_at);
"""

_UPSERT = """
INSERT INTO forecasts (year, round, grid_known, event_name, model, created_at, payload)
VALUES (?, ?, ?, ?, ?, ?, ?)
ON CONFLICT (year, round, grid_known) DO """
_OVERWRITE = """UPDATE SET
    event_name = excluded.event_name,
    model      = excluded.model,
    created_at = excluded.created_at,
    payload    = excluded.payload
"""

_lock = threading.Lock()
_pg_ready: set[str] = set()  # database URLs whose table is known to exist


def backend() -> str:
    """Which database the store is using."""
    return "postgres" if settings.database_url else "sqlite"


class _Connection:
    """The one call both drivers share: run SQL, get rows back as dicts."""

    def __init__(self, raw: Any, placeholder: str) -> None:
        self._raw = raw
        self._placeholder = placeholder

    def execute(self, sql: str, params: tuple = ()) -> list[dict[str, Any]]:
        cursor = self._raw.cursor()
        try:
            cursor.execute(sql.replace("?", self._placeholder), params)
            if cursor.description is None:
                return []
            names = [column[0] for column in cursor.description]
            return [dict(zip(names, row)) for row in cursor.fetchall()]
        finally:
            cursor.close()


def _open_sqlite() -> Any:
    path = Path(settings.db_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = sqlite3.connect(path, timeout=10)
    raw.executescript(_SCHEMA)
    return raw


def _open_postgres(url: str) -> Any:
    # Imported here so a SQLite-only install does not need the driver. pg8000 is
    # pure Python, which keeps the serverless bundle small.
    import pg8000.dbapi

    parts = urlsplit(url)
    sslmode = parse_qs(parts.query).get("sslmode", ["require"])[0]
    raw = pg8000.dbapi.connect(
        user=unquote(parts.username or ""),
        password=unquote(parts.password or ""),
        host=parts.hostname or "localhost",
        port=parts.port or 5432,
        database=unquote(parts.path.lstrip("/")) or None,
        ssl_context=None if sslmode == "disable" else ssl.create_default_context(),
        timeout=10,
    )
    if url not in _pg_ready:
        try:
            cursor = raw.cursor()
            # The lock stops parallel cold starts from creating the table twice.
            cursor.execute("SELECT pg_advisory_xact_lock(727002)")
            for statement in filter(str.strip, _SCHEMA.split(";")):
                cursor.execute(statement)
            raw.commit()
        except Exception:
            raw.close()
            raise
        _pg_ready.add(url)
    return raw


@contextmanager
def _connect() -> Iterator[_Connection]:
    url = settings.database_url
    raw = _open_postgres(url) if url else _open_sqlite()
    try:
        yield _Connection(raw, "%s" if url else "?")
        raw.commit()
    finally:
        raw.close()  # rolls back anything uncommitted


def _row_values(payload: dict[str, Any], model: str) -> tuple:
    return (
        int(payload["year"]),
        int(payload["round"]),
        int(bool(payload.get("grid_known"))),
        str(payload.get("event_name", "")),
        model,
        datetime.now(timezone.utc).isoformat(timespec="seconds"),
        json.dumps(payload),
    )


def save_forecast(payload: dict[str, Any], model: str) -> None:
    """Upsert one forecast. One row per (year, round, pre/post-quali)."""
    with _lock, _connect() as conn:
        conn.execute(_UPSERT + _OVERWRITE, _row_values(payload, model))


def _row_to_dict(row: dict[str, Any]) -> dict[str, Any]:
    data = json.loads(row["payload"])
    data["stored_at"] = row["created_at"]
    data["model"] = row["model"]
    return data


def get_forecast(year: int, round_number: int) -> dict[str, Any] | None:
    """Most informed stored forecast for a round (post-quali wins over pre-quali)."""
    with _connect() as conn:
        rows = conn.execute(
            "SELECT * FROM forecasts WHERE year = ? AND round = ? ORDER BY grid_known DESC LIMIT 1",
            (year, round_number),
        )
    return _row_to_dict(rows[0]) if rows else None


def latest_forecast() -> dict[str, Any] | None:
    """The forecast for the furthest-ahead round on record."""
    with _connect() as conn:
        rows = conn.execute(
            "SELECT * FROM forecasts ORDER BY year DESC, round DESC, grid_known DESC LIMIT 1"
        )
    return _row_to_dict(rows[0]) if rows else None


def list_forecasts(year: int | None = None) -> list[dict[str, Any]]:
    """Index of stored forecasts (metadata only, no driver tables)."""
    query = "SELECT year, round, grid_known, event_name, model, created_at FROM forecasts"
    params: tuple = ()
    if year is not None:
        query += " WHERE year = ?"
        params = (year,)
    query += " ORDER BY year, round, grid_known"
    with _connect() as conn:
        rows = conn.execute(query, params)
    return [
        {
            "year": r["year"],
            "round": r["round"],
            "grid_known": bool(r["grid_known"]),
            "event_name": r["event_name"],
            "model": r["model"],
            "stored_at": r["created_at"],
        }
        for r in rows
    ]


def seed_from_snapshot(snapshot_dir: Path) -> int:
    """Load saved race forecasts into an empty store (e.g. a fresh container).

    Existing rows are never overwritten — live forecasts always win.
    """
    root = Path(snapshot_dir) / "api" / "predict"
    if not root.is_dir():
        return 0
    seeded = 0
    with _lock, _connect() as conn:
        stored = {(r["year"], r["round"]) for r in conn.execute("SELECT year, round FROM forecasts")}
        for path in sorted(root.glob("*/*/results.json")):
            try:
                payload = json.loads(path.read_text(encoding="utf-8"))
                values = _row_values(payload, model=str(payload.get("engine", "snapshot")))
            except (OSError, ValueError, KeyError, TypeError, AttributeError):
                continue
            if values[:2] in stored:
                continue
            # Another instance may have stored a live forecast since the SELECT.
            conn.execute(_UPSERT + "NOTHING", values)
            seeded += 1
    return seeded
