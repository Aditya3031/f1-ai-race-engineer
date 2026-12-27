"""Model registry and stored-forecast endpoints."""
from __future__ import annotations

import json
from pathlib import Path

from fastapi import APIRouter, HTTPException

from app.core import store
from app.core.config import settings

router = APIRouter(prefix="/api", tags=["models"])


def _metrics(path: Path) -> dict | None:
    try:
        return json.loads(path.read_text())
    except (OSError, ValueError):
        return None


@router.get("/models", summary="Trained models, their evaluation metrics and training dates")
def list_models():
    artifacts = settings.results_model_path.parent
    results = _metrics(artifacts / "results_metrics.json") or {}
    pace = _metrics(artifacts / "metrics.json") or {}
    tyre = _metrics(artifacts / "tyre_metrics.json") or {}
    return [
        {
            "name": "race-outcome",
            "task": "Rank the full field for a Grand Prix; Monte Carlo turns scores into win/podium/points odds",
            "algorithm": results.get("selected_model"),
            "available": settings.results_model_path.exists(),
            "trained_date": results.get("trained_date"),
            "evaluation": "walk-forward over the test season (retrained before every race)",
            "metrics": {
                k: results.get(k)
                for k in ("winner_hit_rate", "podium_overlap", "spearman", "test_mae_positions", "test_season")
            },
            "baselines": {
                k: v for k, v in results.get("results", {}).items() if k in ("grid-as-finish", "form-last5")
            },
        },
        {
            "name": "lap-pace",
            "task": "Predict the next lap time within a stint",
            "algorithm": pace.get("selected_model"),
            "available": settings.model_path.exists(),
            "trained_date": pace.get("trained_date"),
            "evaluation": "held-out races",
            "metrics": {k: pace.get(k) for k in ("test_mae_s", "beats_baseline_rules")},
        },
        {
            "name": "tyre-degradation",
            "task": "Per-compound lap-time loss vs tyre age, fuel and track temperature",
            "algorithm": "gradient boosting",
            "available": settings.tyre_model_path.exists(),
            "trained_date": tyre.get("trained_date"),
            "evaluation": "GroupKFold by race",
            "metrics": {k: tyre.get(k) for k in ("cv_mae_s", "samples")},
        },
    ]


@router.get("/forecasts", summary="Index of stored race forecasts")
def forecasts(year: int | None = None):
    return store.list_forecasts(year)


@router.get("/forecasts/latest", summary="Most recent stored race forecast (no upstream calls)")
def latest():
    forecast = store.latest_forecast()
    if forecast is None:
        raise HTTPException(404, "No forecasts stored yet — run scripts/refresh_forecasts.py")
    return forecast
