"""Application settings.

Centralised so deployment (Railway/Render) can override via env vars,
e.g. F1_CACHE_DIR=/data/cache F1_CORS_ORIGINS='["https://myapp.vercel.app"]'
"""
from pathlib import Path

from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    # FastF1 downloads ~50-100MB per session; cache makes reloads instant.
    cache_dir: Path = Path(__file__).resolve().parents[3] / "data" / "cache"
    # The API is public and read-only (GET only, no credentials), so any origin
    # may call it by default. Restrict with F1_CORS_ORIGINS='["https://you.vercel.app"]'.
    cors_origins: list[str] = ["*"]
    # Typical total time lost for a pit stop (pit lane + stop) in seconds.
    # Track-specific in reality (Monaco ~19s, Spa ~24s); the baseline uses one default.
    default_pit_loss_s: float = 22.0
    # Trained pace regression artifact (ml/train_pace_model.py). When the
    # file is absent the API serves the rule-based fallback instead.
    model_path: Path = Path(__file__).resolve().parents[3] / "ml" / "artifacts" / "pace_model.joblib"
    # Trained race-outcome artifact (ml/train_results_model.py). No rule
    # fallback exists for this one — the endpoint returns 503 until trained.
    results_model_path: Path = Path(__file__).resolve().parents[3] / "ml" / "artifacts" / "results_model.joblib"
    # Trained tyre degradation curves (ml/train_tyre_model.py); required by
    # the strategy optimizer.
    tyre_model_path: Path = Path(__file__).resolve().parents[3] / "ml" / "artifacts" / "tyre_curves.joblib"
    # Track map + driver duel load full-field car/GPS telemetry, which can run
    # into the hundreds of MB per session — too much for a 512MB host. Every
    # other feature (forecasts, strategy, results, replay, scorecard) uses
    # only lightweight timing/Ergast data and is unaffected by this flag.
    # Set F1_ENABLE_TELEMETRY=false on RAM-constrained deployments; leave it
    # on locally or on a host with 2GB+ (e.g. Render Starter).
    enable_telemetry: bool = True
    # The race forecast can fold in a driver's FP long-run pace, but loading a
    # practice session adds ~30s to the first forecast of each round on an
    # ephemeral-cache host — and the pre-quali backtest proved the feature adds
    # no predictive value (redundant with team-season form; see ml/README.md).
    # Off = faster, lighter forecasts with identical accuracy. Leave on locally
    # where the session is cached and the FP gap is shown in key factors.
    enable_fp_pace: bool = True

    # SQLite prediction store (forecast history + fallback when upstream is down).
    db_path: Path = Path(__file__).resolve().parents[3] / "data" / "forecasts.db"
    log_level: str = "INFO"
    # Last-resort fallback: saved API responses (written by
    # scripts/export_snapshot.py) served when a live computation fails.
    snapshot_dir: Path = Path(__file__).resolve().parents[3] / "frontend" / "public" / "snapshot"
    # Per-client request budget (requests per minute); 0 disables.
    rate_limit_per_minute: int = 120
    # Pre-fetch season results in the background at startup.
    warm_caches: bool = True

    model_config = {"env_prefix": "F1_"}


settings = Settings()
