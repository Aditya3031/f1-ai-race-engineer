"""Request logging, timing, rate limiting, snapshot fallback and JSON errors."""
from __future__ import annotations

import json
import logging
import threading
import time
import uuid
from collections import defaultdict, deque
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.core.config import settings

logger = logging.getLogger("f1api")

# Never rate-limited or replaced by a snapshot: platform health probes.
_EXEMPT = {"/api/health", "/api/ready"}


def configure_logging(level: str = "INFO") -> None:
    logging.basicConfig(
        level=level,
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )


class RateLimiter:
    """Sliding-window limiter keyed by client IP (in-process, per replica)."""

    def __init__(self, per_minute: int | None = None) -> None:
        self._fixed = per_minute  # None = follow settings (live-configurable)
        self._hits: dict[str, deque] = defaultdict(deque)
        self._lock = threading.Lock()

    def allow(self, key: str) -> tuple[bool, int]:
        """(allowed, seconds until a slot frees up)."""
        per_minute = self._fixed if self._fixed is not None else settings.rate_limit_per_minute
        if per_minute <= 0:
            return True, 0
        now = time.monotonic()
        with self._lock:
            window = self._hits[key]
            while window and now - window[0] > 60:
                window.popleft()
            if len(window) >= per_minute:
                return False, max(1, int(60 - (now - window[0])) + 1)
            window.append(now)
            if len(self._hits) > 10_000:  # bound memory under a scan
                self._hits.clear()
            return True, 0


def client_ip(request: Request) -> str:
    # Behind a proxy (Hugging Face, Render, Vercel) the client is the first hop.
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def snapshot_response(path: str) -> JSONResponse | None:
    """A saved response for this API path, if the snapshot has one."""
    root = Path(settings.snapshot_dir)
    target = (root / f"{path.lstrip('/')}.json").resolve()
    try:
        target.relative_to(root.resolve())  # no path traversal out of the snapshot
    except ValueError:
        return None
    if not target.is_file():
        return None
    try:
        data = json.loads(target.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if isinstance(data, dict):
        data.setdefault("stale", True)
    return JSONResponse(data, headers={"X-Served-From": "snapshot"})


def install(app: FastAPI) -> None:
    """Attach the middleware stack and JSON exception handlers."""
    limiter = RateLimiter()

    @app.middleware("http")
    async def request_context(request: Request, call_next):
        request_id = request.headers.get("x-request-id") or uuid.uuid4().hex[:12]
        path = request.url.path
        start = time.perf_counter()

        allowed, retry_after = (True, 0)
        if path.startswith("/api/") and path not in _EXEMPT:
            allowed, retry_after = limiter.allow(client_ip(request))
        if not allowed:
            response = JSONResponse(
                {"error": "rate_limited", "detail": f"Too many requests — retry in {retry_after}s"},
                status_code=429,
                headers={"Retry-After": str(retry_after)},
            )
        else:
            try:
                response = await call_next(request)
            except Exception:
                logger.exception("unhandled error id=%s %s %s", request_id, request.method, path)
                response = JSONResponse(
                    {"error": "internal_error", "detail": "Unexpected server error", "request_id": request_id},
                    status_code=500,
                )
            # Upstream data down or a computation failed: serve the saved answer
            # for this exact path instead of an error, when one exists.
            if response.status_code >= 500 and request.method == "GET" and path not in _EXEMPT:
                fallback = snapshot_response(path)
                if fallback is not None:
                    logger.warning("serving snapshot for %s after %s id=%s", path, response.status_code, request_id)
                    response = fallback

        elapsed_ms = (time.perf_counter() - start) * 1000
        response.headers["X-Request-ID"] = request_id
        response.headers["Server-Timing"] = f"app;dur={elapsed_ms:.1f}"
        logger.info("%s %s -> %s in %.0fms id=%s", request.method, path, response.status_code, elapsed_ms, request_id)
        return response

    @app.exception_handler(StarletteHTTPException)
    async def http_error(request: Request, exc: StarletteHTTPException):
        return JSONResponse(
            {"error": _code(exc.status_code), "detail": exc.detail},
            status_code=exc.status_code,
            headers=getattr(exc, "headers", None),
        )


def _code(status: int) -> str:
    return {
        400: "bad_request",
        404: "not_found",
        422: "unprocessable",
        429: "rate_limited",
        502: "upstream_error",
        503: "model_unavailable",
    }.get(status, "error")
