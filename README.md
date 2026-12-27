# F1 AI Race Engineer

[![CI](https://github.com/Aditya3031/f1-ai-race-engineer/actions/workflows/ci.yml/badge.svg)](https://github.com/Aditya3031/f1-ai-race-engineer/actions/workflows/ci.yml)

A machine-learning race engineer for Formula 1. It forecasts every Grand Prix (win, podium and
points probabilities for the whole field), learns tyre degradation from real laps to rank pit
strategies, predicts lap pace, and compares drivers corner by corner from telemetry. Every
prediction ships with its confidence, reasoning and assumptions.

![Race view: full-field forecast and optimal tyre strategy for the 2026 Abu Dhabi Grand Prix](docs/img/race.jpg)

**Stack:** Python · FastAPI · LightGBM · scikit-learn · FastF1 · Postgres / SQLite · Next.js 15 · TypeScript · Tailwind · Docker · GitHub Actions

## Headline result

The race-outcome model is a **LightGBM LambdaRank** learning-to-rank model. It is evaluated
walk-forward on the 2026 season: before each of the 23 races it is retrained on everything up
to that race and then predicts it blind.

| Model | Winner hit rate | Podium overlap | Rank correlation | MAE (positions) |
|---|---|---|---|---|
| Baseline: finish = starting grid | 65% | 59% | 0.652 | 3.53 |
| Baseline: recent form (avg of last 5) | 17% | 39% | 0.637 | 3.74 |
| Ridge regression (correction to grid) | 43% | 59% | 0.692 | **3.36** |
| Gradient boosting (correction to grid) | 52% | 52% | 0.682 | 3.51 |
| **LambdaRank + field context (shipped)** | **74%** | **68%** | **0.696** | 3.46 |

Beating "finish where you start" is the hard part in F1: the grid already encodes most of a
weekend's pace. The regression models matched the grid on podiums but picked the winner far less
often. Ranking the field directly, with features expressed *relative to the rest of that day's
field*, is what moved the needle. The most important feature is a driver's qualifying-pace rank
within the field (45% of total gain), followed by team form ranks.

Full metrics, the calibration sweep and feature importances are in
[`ml/artifacts/results_metrics.json`](ml/artifacts/results_metrics.json).

| Telemetry duel with corner-by-corner coaching | The model grading its own pre-race forecasts |
|---|---|
| ![Fastest-lap duel](docs/img/duel.jpg) | ![Walk-forward scorecard](docs/img/model.jpg) |

## What it does

| | |
|---|---|
| **Race forecast** | Full-field P(win) / P(podium) / P(points) from 5,000 Monte Carlo races with team-correlated noise and per-driver retirement risk; noise level chosen by Brier score so probabilities are calibrated |
| **Championship** | Season simulations → driver and constructor title odds |
| **Scorecard** | The model grades its own past forecasts against real results, race by race |
| **Tyre strategy** | Per-compound degradation curves learned from ~47k clean laps (tyre age, fuel, track temperature), priced at the live weather forecast to rank ~800 one- and two-stop plans |
| **Lap pace** | Gradient-boosting next-lap prediction, compared against a rule-based baseline in every response |
| **3D race replay** | Whole races rebuilt in 3D from F1's timing feed: every car placed from recorded data on a mapped circuit, with a TV-style camera director. [How it works and what is real](docs/RACE_REPLAY.md) |
| **Telemetry** | Lap replays on the circuit map, speed/throttle/brake traces, 2–4 driver duels with corner-by-corner coaching notes |

## Machine learning

| Model | Task | Algorithm | Evaluation |
|---|---|---|---|
| Race outcome | Rank the field for a GP | LightGBM LambdaRank (one query per race) → Monte Carlo | Walk-forward over the 2026 season vs grid and form baselines |
| Tyre degradation | Lap-time loss vs tyre age/fuel/temp | Gradient boosting | GroupKFold by race (MAE 0.80 s/lap) |
| Lap pace | Next lap time within a stint | Gradient boosting on stint features | Held-out races vs persistence and rules |

Engineering choices that keep the evaluation honest:

- **No leakage.** Every race-outcome feature is computed only from races before it; the test season is predicted race by race exactly as it would have been on race morning.
- **Train/serve parity.** Feature code lives in `backend/app/services/*_features.py` and is imported by both the training scripts and the API. Artifacts store their feature list; the API refuses a mismatched artifact rather than mis-predict.
- **Calibration, not just accuracy.** The Monte Carlo noise is picked by Brier score over the walk-forward races, and a reliability table is saved with the model.
- **Negative results are documented** in [`ml/README.md`](ml/README.md) (e.g. practice-session pace added nothing once qualifying is known).

## Backend

FastAPI service (`backend/`) with:

- **REST API** for sessions, strategy, predictions, telemetry, model registry — interactive docs at `/api/docs`
- **Prediction store** (Postgres on Vercel, SQLite locally): every forecast is persisted, giving an audit trail for grading and a fallback — if upstream timing data is down, the last stored forecast is served with `stale: true`
- **Middleware**: request IDs, `Server-Timing` headers, structured logs, uniform JSON errors
- **Health and readiness** endpoints (`/api/health`, `/api/ready`) and a model registry (`/api/models`)
- **Caching**: TTL cache for expensive simulations; disk cache for raw timing data; season results warmed at startup
- **Resilience**: OpenF1 fallback for lap data, retries with backoff on every upstream, stored-forecast and snapshot fallbacks, per-client rate limiting
- **90 offline tests** (pytest) and CI on every push

```
GET /api/predict/{year}/{round}/results     race forecast (stored + served)
GET /api/predict/{year}/championship        title odds
GET /api/predict/{year}/scorecard           forecasts vs reality
GET /api/predict/{year}/{round}/strategy    ranked tyre plans at the race-day weather
GET /api/forecasts/latest                   most recent stored forecast (no upstream calls)
GET /api/models                             trained models + metrics
```

Architecture details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Automation

A weekly GitHub Action retrains the race model with the latest results, regenerates the forecast
snapshot in `frontend/public/snapshot/`, and commits both. The dashboard falls back to that
snapshot whenever the API is unreachable, so the deployed site always shows forecasts.

## Run it

**Docker (whole stack):**

```bash
docker compose up --build
# API: http://localhost:8000/api/docs   Dashboard: http://localhost:3000
```

**Manually:**

```bash
# backend
cd backend
python -m venv .venv && .venv/Scripts/activate      # Linux/Mac: source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000

# frontend (new terminal)
cd frontend
npm install
npm run dev
```

The first load of a race downloads its lap data (about 10 s); it is cached afterwards.

**Retrain the race model:**

```bash
python ml/train_results_model.py --rows data/results_rows.npz
```

**Tests:** `cd backend && python -m pytest tests -q`

Deployment (backend on Render's free tier via `render.yaml`; frontend on Vercel): [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Data

Results and calendar via the Jolpica (Ergast-compatible) API and [FastF1](https://github.com/theOehrly/Fast-F1);
lap timing, stints and telemetry via FastF1's cache or, when F1's live-timing archive refuses anonymous
access, [OpenF1](https://openf1.org); weather via Open-Meteo. The 3D replay circuits use © OpenStreetMap
contributors (ODbL), Terrain Tiles on AWS and TUMFTM track widths (LGPL-3.0); see
[their licence notes](frontend/public/replay/circuits/LICENSE.md). Its road, grass and gravel textures and
tree models are CC0 from Poly Haven and ambientCG ([list](frontend/public/replay/surfaces/LICENSE.md)); the
cars are modelled and painted by the scripts in `scripts/car`. This project is unofficial and not
associated with Formula 1 companies.

## License

MIT. See [LICENSE](LICENSE).

## Behind the project

Why I built this, what I tried, what was hard and what I would improve next: [STORY.md](STORY.md).
