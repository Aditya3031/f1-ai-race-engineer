"""Request logging, timing and uniform JSON errors."""
from __future__ import annotations

import logging
import time
import uuid

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger("f1api")


def configure_logging(level: str = "INFO") -> None:
    logging.basicConfig(
        level=level,
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )


def install(app: FastAPI) -> None:
    """Attach request-id/timing middleware and JSON exception handlers."""

    @app.middleware("http")
    async def request_context(request: Request, call_next):
        request_id = request.headers.get("x-request-id") or uuid.uuid4().hex[:12]
        start = time.perf_counter()
        try:
            response = await call_next(request)
        except Exception:
            logger.exception("unhandled error id=%s %s %s", request_id, request.method, request.url.path)
            response = JSONResponse(
                {"error": "internal_error", "detail": "Unexpected server error", "request_id": request_id},
                status_code=500,
            )
        elapsed_ms = (time.perf_counter() - start) * 1000
        response.headers["X-Request-ID"] = request_id
        response.headers["Server-Timing"] = f"app;dur={elapsed_ms:.1f}"
        logger.info(
            "%s %s -> %s in %.0fms id=%s",
            request.method, request.url.path, response.status_code, elapsed_ms, request_id,
        )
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
        502: "upstream_error",
        503: "model_unavailable",
    }.get(status, "error")
