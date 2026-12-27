# Deployment

| Part | Host | How it updates |
|---|---|---|
| Backend (FastAPI, Docker) | Render, free web service (512 MB) — defined in `render.yaml` | Render auto-deploys every push to `main` |
| Frontend (Next.js) | Vercel, root directory `frontend` | Vercel's GitHub integration |

The backend peaks at about 220 MB under a full load (forecasts, replays, strategy, telemetry), so
the free 512 MB plan is enough. A free Render service sleeps after 15 minutes without traffic and
wakes on the next request in about a minute; meanwhile the dashboard serves the static snapshot in
`frontend/public/snapshot/` and shows "offline · showing saved forecasts".

## One-time setup

1. **Backend:** Render → **New → Blueprint** → connect this GitHub repo → **Apply**. Render reads
   `render.yaml`, builds the `Dockerfile` and checks `/api/health`. The first build takes about
   5–8 minutes. The API is then at `https://f1-race-engineer-api.onrender.com` (docs at `/docs`).
2. **Frontend:** Vercel → project → Settings → Environment Variables:
   `NEXT_PUBLIC_API_URL = https://f1-race-engineer-api.onrender.com`, then redeploy.

## How the backend stays up

- **Data sources.** Results, grids and the calendar come from Jolpica (Ergast API). Lap timing,
  stints, positions, weather and car telemetry come from FastF1's cache when present, otherwise
  from [OpenF1](https://openf1.org): F1's own live-timing archive now refuses requests without a
  paid F1 TV account, so a fresh server could not load any laps without this fallback.
- **Retries.** Jolpica and OpenF1 calls retry with exponential backoff on rate limits, timeouts
  and 5xx responses; OpenF1 requests are also paced.
- **Caching.** Finished seasons and sessions are cached for the life of the container; the current
  season refreshes hourly. Season results are pre-fetched in the background at startup.
- **Fallbacks.** Race forecasts are stored as they are computed (Postgres if `DATABASE_URL` is set, else SQLite); if a recomputation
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
| `F1_ENABLE_TELEMETRY` | `true` | Car/GPS telemetry endpoints (fetched per lap, so fine on 512 MB) |
| `F1_WARM_CACHES` | `true` | Pre-fetch season results at startup |
| `DATABASE_URL` / `DATABASE_URL_POOLED` | unset | Postgres for the forecast store; set by the Prisma Postgres integration on Vercel. `/api/ready` reports `"store": "postgres"` when in use |
| `F1_CACHE_DIR` / `F1_DB_PATH` | `data/…` | FastF1/OpenF1 cache and forecast store locations |

## Other hosts

The root `Dockerfile` runs anywhere Docker does (Hugging Face Spaces, Fly.io, Railway, a VPS):

```bash
docker build -t f1-api . && docker run -p 7860:7860 f1-api
```

Or with the frontend: `docker compose up`.
