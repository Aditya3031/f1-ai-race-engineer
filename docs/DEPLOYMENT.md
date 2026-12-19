# Deployment

| Part | Host | How it updates |
|---|---|---|
| Backend (FastAPI) | Hugging Face Space, Docker SDK, free CPU tier (2 vCPU / 16 GB) | GitHub Action `deploy-backend.yml` on every push to `main` that touches the backend |
| Frontend (Next.js) | Vercel, root directory `frontend` | Vercel's GitHub integration |

If the backend is asleep or unreachable, the dashboard keeps working from the static snapshot in
`frontend/public/snapshot/`, and shows "offline · showing saved forecasts".

## One-time setup

### 1. Hugging Face token

1. Create a free account at https://huggingface.co.
2. **Settings → Access Tokens → Create new token**, type **Write**. Copy it.

### 2. Connect GitHub to the Space

In this GitHub repo: **Settings → Secrets and variables → Actions**

- **Secrets → New repository secret**: `HF_TOKEN` = the token from step 1
- **Variables → New repository variable**: `HF_SPACE` = `<your-hf-username>/f1-race-engineer-api`

Then **Actions → Deploy backend → Run workflow**. The action creates the Space if it does not
exist, uploads the backend, model artifacts and snapshot, and waits until `/api/ready` answers
(the first Docker build takes about 5 minutes).

The API is then live at `https://<your-hf-username>-f1-race-engineer-api.hf.space`
(interactive docs at `/docs`).

### 3. Point the frontend at it

Vercel → project → **Settings → Environment Variables**:

```
NEXT_PUBLIC_API_URL = https://<your-hf-username>-f1-race-engineer-api.hf.space
```

Redeploy the frontend (Deployments → ⋯ → Redeploy) so the new value is built in.

## How the backend stays up

- **Data sources.** Results, grids and the calendar come from Jolpica (Ergast API). Lap timing,
  stints, positions, weather and car telemetry come from FastF1's cache when present, otherwise
  from [OpenF1](https://openf1.org): F1's own live-timing archive now refuses requests without a
  paid F1 TV account, so a fresh server could not load any laps without this fallback.
- **Retries.** Jolpica and OpenF1 calls retry with exponential backoff on rate limits, timeouts
  and 5xx responses; OpenF1 requests are also paced.
- **Caching.** Finished seasons and sessions are cached for the life of the container; the current
  season refreshes hourly. Season results are pre-fetched in the background at startup.
- **Fallbacks.** Race forecasts are stored in SQLite as they are computed; if a recomputation
  fails, the last stored forecast is served with `stale: true`. Any other GET that fails with a
  server error is answered from the saved snapshot when one exists (`X-Served-From: snapshot`).
  At startup the store is seeded from the snapshot, so even a brand-new container can answer.
- **Protection.** 120 requests per minute per client IP (`F1_RATE_LIMIT_PER_MINUTE`), gzip
  responses, request IDs and timing headers, JSON errors, and a container health check on
  `/api/health`.

## Configuration

All settings are environment variables with the `F1_` prefix (see `backend/app/core/config.py`):

| Variable | Default | Purpose |
|---|---|---|
| `F1_CORS_ORIGINS` | `["*"]` | Allowed browser origins (the API is read-only and public) |
| `F1_RATE_LIMIT_PER_MINUTE` | `120` | Per-client request budget; `0` disables |
| `F1_ENABLE_TELEMETRY` | `true` | Car/GPS telemetry endpoints (set `false` on 512 MB hosts) |
| `F1_WARM_CACHES` | `true` | Pre-fetch season results at startup |
| `F1_CACHE_DIR` / `F1_DB_PATH` | `data/…` | FastF1/OpenF1 cache and forecast store locations |

A free Space sleeps after 48 hours without visitors and wakes on the next request (about a
minute); the frontend serves the snapshot in the meantime.

## Other hosts

The root `Dockerfile` runs anywhere Docker does (Fly.io, Railway, Render, a VPS):

```bash
docker build -t f1-api . && docker run -p 7860:7860 f1-api
```

Or with the frontend: `docker compose up`.
