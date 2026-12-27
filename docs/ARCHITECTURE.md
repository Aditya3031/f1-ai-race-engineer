# Architecture

## Design principles

1. **Explainability first.** Every prediction returns `confidence`, `reasoning[]`, `data_used[]` and `assumptions[]`. The contract is shared by rules and models alike.
2. **Baselines before models.** A rule-based engine came first; every learned model must beat a simple baseline on data it never saw, and the rules remain the fallback when a model is missing.
3. **One feature module per model.** Training scripts in `ml/` import the same feature code the API serves with, artifacts store their feature list, and serving refuses a mismatch — train/serve skew is impossible by construction.
4. **Thin frontend.** All logic lives in the backend; the dashboard renders API responses.

## System overview

```
                 ┌──────────────────────────── backend (FastAPI) ────────────────────────────┐
 Next.js  ──────▶│ middleware: request id · timing · JSON errors · CORS                      │
 dashboard       │ routes:  sessions · strategy · predict · telemetry · models · forecasts  │
    ▲            │ services: feature modules ─▶ trained artifacts (joblib) ─▶ Monte Carlo     │
    │ fallback   │ store:   SQLite forecast history (audit trail + stale-while-error)       │
    │            └───────────────┬─────────────────────────────────┬─────────────────────────┘
 static snapshot                 │ FastF1 (timing, telemetry)      │ Jolpica/Ergast (results)
 (public/snapshot)               ▼                                 ▼ Open-Meteo (weather)
```

## Backend (`backend/app/`)

```
app/
├── main.py                  # app factory: routers, CORS, middleware, /health + /ready
├── core/
│   ├── config.py            # env-driven settings (F1_ prefix)
│   ├── cache.py             # in-process TTL cache for expensive endpoints
│   ├── middleware.py        # request id, Server-Timing, structured logs, JSON errors
│   └── store.py             # prediction store (Postgres or SQLite)
├── api/routes/              # sessions, strategy, predict, telemetry, models
├── services/
│   ├── fastf1_service.py    # the ONLY module touching FastF1
│   ├── tyre_model.py        # rule-based degradation (pure functions)
│   ├── strategy.py          # rule-based pit decisions
│   ├── pace_features.py     # lap-pace features — shared by trainer and API
│   ├── pace_model.py        # lap-pace artifact + rule fallback
│   ├── tyre_curves.py       # learned degradation curves (compound/age/temp/fuel)
│   ├── weather.py           # FastF1 actuals → Open-Meteo forecast → climatology
│   ├── strategy_optimizer.py# tyre-split optimizer + undercut EV
│   ├── results_features.py  # walk-forward form features + field context
│   ├── results_model.py     # race forecast: ranker → calibrated Monte Carlo
│   ├── championship.py      # season simulation → title odds
│   └── duel.py              # corner-by-corner lap comparison
└── schemas/                 # Pydantic response models = API contract
```

### Models

| Model | Question | Algorithm | Evaluation |
|---|---|---|---|
| Rule baseline | pit now / stay out / undercut? | thresholds | — |
| Lap pace | what will the next lap cost? | gradient boosting on stint features | held-out races vs persistence and rules |
| Tyre degradation | what does a 12-lap-old medium cost at 38 °C? | gradient boosting | GroupKFold by race |
| Strategy optimizer | which tyre split wins? | search over ~800 plans priced by the tyre model + Monte Carlo | — |
| Race outcome | who wins? podium? points? | LightGBM LambdaRank (+ ridge/GBM candidates) → Monte Carlo | walk-forward over the test season |

### Race-outcome pipeline

1. **Features** (`results_features.py`) — for every driver: grid, qualifying gap, rolling driver and team form, season form, track history, DNF rate, experience. Built strictly walk-forward: a race's features only use races before it.
2. **Field context** — each driver's rank and gap-to-best within *that race's* field for the key features. A P5 form average means little alone; being second-best in today's field is what wins races.
3. **Ranking model** — LightGBM LambdaRank trained with one query per race, so it optimises the finishing order directly instead of regressing positions independently.
4. **Uncertainty** — the predicted order feeds a Monte Carlo (5,000 races) with team-correlated noise and per-driver retirement rolls. The noise level is chosen by Brier score on the walk-forward races, so "23% win" means 23%.
5. **Grading** — `/api/predict/{year}/scorecard` compares each stored forecast with the real result.

### Prediction store

Every forecast the API computes is upserted into Postgres when `DATABASE_URL` is set and into SQLite (`data/forecasts.db`) otherwise, keyed by year, round and pre/post-qualifying. If upstream timing data is unavailable, `/api/predict/{year}/{round}/results` serves the stored forecast with `stale: true` instead of failing; `/api/forecasts/latest` answers from the store without touching FastF1.

### Static snapshot

`scripts/export_snapshot.py` runs the prediction endpoints in-process and writes the responses to `frontend/public/snapshot/`, mirroring API paths. The frontend's API client falls back to these files on network errors and 5xx responses, so the deployed site always shows forecasts even when a free-tier backend is asleep. A weekly GitHub Action retrains the race model and refreshes the snapshot.

## Frontend (`frontend/`)

Next.js App Router, TypeScript, Tailwind, Recharts. State lives in `DashboardContext`; pages are thin and the selection is URL-encoded.

## API contract example

```json
{
  "recommendation": "UNDERCUT",
  "confidence": 0.84,
  "reasoning": [
    "Tyres at 78% of estimated life (medium, 23 laps old)",
    "Gap to car ahead (14.2s) is within undercut range (pit loss 22.0s)"
  ],
  "data_used": ["lap_times", "stint_history", "gaps"],
  "assumptions": ["pit_loss=22.0s", "no rain", "no safety car"]
}
```
