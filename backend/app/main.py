"""F1 AI Race Engineer — FastAPI entrypoint."""
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware

from app.api.routes import models, predict, sessions, strategy, telemetry
from app.core import middleware, store, upstream
from app.core.config import settings
from app.services.pace_model import model_status

middleware.configure_logging(settings.log_level)
upstream.install_ergast_retry()
logger = logging.getLogger("f1api")


@asynccontextmanager
async def lifespan(app: FastAPI):
    try:
        seeded = store.seed_from_snapshot(settings.snapshot_dir)
        logger.info("prediction store ready (%d forecasts seeded from snapshot)", seeded)
    except Exception:  # noqa: BLE001 — never block startup on the store
        logger.exception("could not seed prediction store")
    if settings.warm_caches:
        upstream.warm_caches_async()
    yield


app = FastAPI(
    lifespan=lifespan,
    title="F1 AI Race Engineer API",
    # Everything lives under /api so one domain can serve the dashboard at /
    # and the API at /api (Vercel services, or any reverse proxy).
    docs_url="/api/docs",
    redoc_url=None,
    openapi_url="/api/openapi.json",
    version="1.0.0",
    description=(
        "Race data, tyre analysis and explainable pit strategy, plus three trained "
        "models: lap pace regression, tyre degradation curves and a learning-to-rank "
        "race-outcome forecaster with Monte Carlo probabilities."
    ),
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_methods=["GET"],
    allow_headers=["*"],
    expose_headers=["X-Request-ID", "Server-Timing", "X-Served-From"],
)
app.add_middleware(GZipMiddleware, minimum_size=1024)
middleware.install(app)

app.include_router(sessions.router)
app.include_router(strategy.router)
app.include_router(predict.router)
app.include_router(telemetry.router)
app.include_router(models.router)


@app.get("/", include_in_schema=False)
def root():
    return {"name": "F1 AI Race Engineer API", "docs": "/api/docs", "health": "/api/health"}


@app.get("/api/health", tags=["health"], summary="Liveness: the process is up")
def health():
    return {"status": "ok"}


@app.get("/api/ready", tags=["health"], summary="Readiness: which engines are loaded")
def ready():
    from app.services import results_model, tyre_curves

    engines = ["rules"]
    if "regression" in model_status():
        engines.append("pace regression")
    if tyre_curves.curves_available():
        engines.append("tyre curves + strategy optimizer")
    if results_model._load_artifact() is not None:
        engines.append("race outcomes")
    if not settings.enable_telemetry:
        engines.append("telemetry disabled (RAM-limited host)")
    return {"status": "ok", "version": app.version, "engine": " + ".join(engines), "store": store.backend()}
