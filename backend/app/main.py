"""F1 AI Race Engineer — FastAPI entrypoint."""
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import models, predict, sessions, strategy, telemetry
from app.core import middleware
from app.core.config import settings
from app.services.pace_model import model_status

middleware.configure_logging(settings.log_level)

app = FastAPI(
    title="F1 AI Race Engineer API",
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
    expose_headers=["X-Request-ID", "Server-Timing"],
)
middleware.install(app)

app.include_router(sessions.router)
app.include_router(strategy.router)
app.include_router(predict.router)
app.include_router(telemetry.router)
app.include_router(models.router)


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
    return {"status": "ok", "version": app.version, "engine": " + ".join(engines)}
