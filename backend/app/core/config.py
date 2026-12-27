"""Application settings.

Centralised so deployment (Railway/Render) can override via env vars,
e.g. F1_CACHE_DIR=/data/cache F1_CORS_ORIGINS='["https://myapp.vercel.app"]'
"""
import os
from pathlib import Path

from pydantic_settings import BaseSettings

REPO_ROOT = Path(__file__).resolve().parents[3]
BACKEND_ROOT = Path(__file__).resolve().parents[2]
# On Vercel the backend is deployed from backend/ alone, so files that live
# elsewhere in the repo are copied into backend/bundled/ by the service's build
# command (see vercel.json). Everywhere else they are read in place.
BUNDLED = BACKEND_ROOT / "bundled"
ON_VERCEL = bool(os.environ.get("VERCEL"))
# Serverless filesystems are read-only except /tmp.
WRITABLE = Path("/tmp") if ON_VERCEL else REPO_ROOT / "data"


def _asset(in_repo: str, bundled: str) -> Path:
    """The file in place if it exists, else its copy in backend/bundled/."""
    path = REPO_ROOT / in_repo
    return path if path.exists() or not (BUNDLED / bundled).exists() else BUNDLED / bundled


class Settings(BaseSettings):
    # FastF1 downloads ~50-100MB per session; cache makes reloads instant.
    cache_dir: Path = WRITABLE / "cache"
    # The API is public and read-only (GET only, no credentials), so any origin
    # may call it by default. Restrict with F1_CORS_ORIGINS='["https://you.vercel.app"]'.
    cors_origins: list[str] = ["*"]
    # Typical total time lost for a pit stop (pit lane + stop) in seconds.
    # Track-specific in reality (Monaco ~19s, Spa ~24s); the baseline uses one default.
    default_pit_loss_s: float = 22.0
    # Trained pace regression artifact (ml/train_pace_model.py). When the
    # file is absent the API serves the rule-based fallback instead.
    model_path: Path = _asset("ml/artifacts/pace_model.joblib", "artifacts/pace_model.joblib")
    # Trained race-outcome artifact (ml/train_results_model.py). No rule
    # fallback exists for this one — the endpoint returns 503 until trained.
    results_model_path: Path = _asset("ml/artifacts/results_model.joblib", "artifacts/results_model.joblib")
    # Trained tyre degradation curves (ml/train_tyre_model.py); required by
    # the strategy optimizer.
    tyre_model_path: Path = _asset("ml/artifacts/tyre_curves.joblib", "artifacts/tyre_curves.joblib")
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

    # Prediction store (forecast history + fallback when upstream is down).
    # Postgres when a URL is set — the Prisma Postgres integration on Vercel
    # provides these variables — otherwise the SQLite file at db_path.
    database_url: str = os.environ.get("DATABASE_URL_POOLED") or os.environ.get("DATABASE_URL") or ""
    db_path: Path = WRITABLE / "forecasts.db"
    log_level: str = "INFO"
    # Last-resort fallback: saved API responses (written by
    # scripts/export_snapshot.py) served when a live computation fails.
    snapshot_dir: Path = _asset("frontend/public/snapshot", "snapshot")
    # Race replay assets (3D circuits, pre-built races) served from the frontend.
    replay_dir: Path = _asset("frontend/public/replay", "replay")
    # Per-client request budget (requests per minute); 0 disables.
    rate_limit_per_minute: int = 120
    # Pre-fetch season results in the background at startup. Off on Vercel:
    # a serverless function is frozen between requests, so background work
    # would only slow down cold starts.
    warm_caches: bool = not ON_VERCEL

    model_config = {"env_prefix": "F1_"}


settings = Settings()
