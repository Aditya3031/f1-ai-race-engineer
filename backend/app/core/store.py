"""Persistent prediction store (SQLite, standard library only).

Every race forecast the API computes is written here. That gives the backend
three things an in-memory cache cannot:

* **Resilience** — if the upstream timing API is slow or down, the endpoint
  serves the last stored forecast (flagged ``stale``) instead of failing.
* **Audit trail** — forecasts are kept per (year, round, pre/post-quali), so
  the model can be graded against what it actually said before the race.
* **Fast cold starts** — ``/api/forecasts/latest`` answers from disk without
  touching FastF1 at all.
"""
from __future__ import annotations

import json
import sqlite3
import threading
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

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

_lock = threading.Lock()


def _db_path() -> Path:
    return Path(settings.db_path)


@contextmanager
def _connect() -> Iterator[sqlite3.Connection]:
    path = _db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, timeout=10)
    conn.row_factory = sqlite3.Row
    try:
        conn.executescript(_SCHEMA)
        yield conn
        conn.commit()
    finally:
        conn.close()


def save_forecast(payload: dict[str, Any], model: str) -> None:
    """Upsert one forecast. One row per (year, round, pre/post-quali)."""
    with _lock, _connect() as conn:
        conn.execute(
            """
            INSERT INTO forecasts (year, round, grid_known, event_name, model, created_at, payload)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT (year, round, grid_known) DO UPDATE SET
                event_name = excluded.event_name,
                model      = excluded.model,
                created_at = excluded.created_at,
                payload    = excluded.payload
            """,
            (
                int(payload["year"]),
                int(payload["round"]),
                int(bool(payload.get("grid_known"))),
                str(payload.get("event_name", "")),
                model,
                datetime.now(timezone.utc).isoformat(timespec="seconds"),
                json.dumps(payload),
            ),
        )


def _row_to_dict(row: sqlite3.Row) -> dict[str, Any]:
    data = json.loads(row["payload"])
    data["stored_at"] = row["created_at"]
    data["model"] = row["model"]
    return data


def get_forecast(year: int, round_number: int) -> dict[str, Any] | None:
    """Most informed stored forecast for a round (post-quali wins over pre-quali)."""
    with _connect() as conn:
        row = conn.execute(
            "SELECT * FROM forecasts WHERE year = ? AND round = ? ORDER BY grid_known DESC LIMIT 1",
            (year, round_number),
        ).fetchone()
    return _row_to_dict(row) if row else None


def latest_forecast() -> dict[str, Any] | None:
    """The forecast for the furthest-ahead round on record."""
    with _connect() as conn:
        row = conn.execute(
            "SELECT * FROM forecasts ORDER BY year DESC, round DESC, grid_known DESC LIMIT 1"
        ).fetchone()
    return _row_to_dict(row) if row else None


def list_forecasts(year: int | None = None) -> list[dict[str, Any]]:
    """Index of stored forecasts (metadata only, no driver tables)."""
    query = "SELECT year, round, grid_known, event_name, model, created_at FROM forecasts"
    params: tuple = ()
    if year is not None:
        query += " WHERE year = ?"
        params = (year,)
    query += " ORDER BY year, round, grid_known"
    with _connect() as conn:
        rows = conn.execute(query, params).fetchall()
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
    for path in sorted(root.glob("*/*/results.json")):
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
            year, rnd = int(payload["year"]), int(payload["round"])
        except (OSError, ValueError, KeyError, TypeError):
            continue
        if get_forecast(year, rnd) is not None:
            continue
        save_forecast(payload, model=str(payload.get("engine", "snapshot")))
        seeded += 1
    return seeded
