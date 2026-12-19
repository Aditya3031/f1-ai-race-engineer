"""Resilience for the upstream data sources.

The results API (Jolpica, Ergast-compatible) rate-limits bursts and
occasionally times out. A forecast needs three seasons of results, and a
dashboard load fires several endpoints at once, so without protection a cold
server turns one page view into a wall of 429s. This module:

* retries Ergast requests with exponential backoff on 429s, timeouts and 5xx;
* warms the season caches in a background thread at startup, so the first
  visitor does not pay for the downloads.
"""
from __future__ import annotations

import logging
import threading
import time
from datetime import date

logger = logging.getLogger(__name__)

_RETRYABLE = ("Too Many Requests", "429", "timed out", "Timeout", "502", "503", "504", "Connection")
_installed = False


def install_ergast_retry(attempts: int = 6, base_delay: float = 2.0) -> None:
    """Wrap fastf1's Ergast HTTP call with retry + exponential backoff. Idempotent."""
    global _installed
    if _installed:
        return
    import fastf1.ergast.interface as interface

    original = interface.Ergast._get.__func__

    def _get_with_retry(cls, url, params):
        for attempt in range(attempts):
            try:
                return original(cls, url, params)
            except Exception as exc:  # noqa: BLE001 — classify by message below
                message = str(exc)
                if attempt == attempts - 1 or not any(m in message for m in _RETRYABLE):
                    raise
                delay = min(30.0, base_delay * 2**attempt)
                logger.warning("ergast retry %d/%d in %.0fs: %s", attempt + 1, attempts, delay, message[:120])
                time.sleep(delay)
        return original(cls, url, params)

    interface.Ergast._get = classmethod(_get_with_retry)
    _installed = True


def warm_caches_async() -> threading.Thread:
    """Pre-fetch the seasons every forecast needs, off the request path."""

    def _warm():
        from app.services.results_features import fetch_season_entries

        year = date.today().year
        for season in (year, year - 1, year - 2):
            try:
                fetch_season_entries(season)
                logger.info("warmed season %s", season)
            except Exception as exc:  # noqa: BLE001 — warm-up is best effort
                logger.warning("warm-up of season %s failed: %s", season, exc)

    thread = threading.Thread(target=_warm, name="cache-warmup", daemon=True)
    thread.start()
    return thread
