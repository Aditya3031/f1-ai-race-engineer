# Backend image — runs on Hugging Face Spaces (Docker SDK), Fly, Railway or locally.
FROM python:3.12-slim

# libgomp1: OpenMP runtime LightGBM needs. curl: container health check.
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 curl \
    && rm -rf /var/lib/apt/lists/*

# Hugging Face Spaces run the container as uid 1000; everything it writes
# (FastF1 cache, prediction store) must be owned by that user.
RUN useradd -m -u 1000 app && mkdir -p /data && chown app /data  # /data: optional volume (docker-compose)
WORKDIR /app

COPY --chown=app backend/requirements.txt ./backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt

# App code, trained model artifacts and the saved-forecast snapshot (fallback
# for when upstream timing data is unavailable). config.py resolves both
# relative to the repo root, i.e. /app here.
COPY --chown=app backend/ ./backend/
COPY --chown=app ml/artifacts/ ./ml/artifacts/
COPY --chown=app frontend/public/snapshot/ ./frontend/public/snapshot/

USER app
WORKDIR /app/backend

ENV PYTHONUNBUFFERED=1 \
    PORT=7860 \
    F1_CACHE_DIR=/tmp/fastf1-cache \
    F1_DB_PATH=/tmp/forecasts.db \
    F1_ENABLE_TELEMETRY=true \
    F1_ENABLE_FP_PACE=false \
    MPLCONFIGDIR=/tmp/mpl

EXPOSE 7860
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
    CMD curl -fsS "http://localhost:${PORT}/api/health" || exit 1

# One worker: sessions are memoised in-process and loads are serialised by a
# lock — several workers would multiply memory for no gain on a 2-vCPU box.
CMD uvicorn app.main:app --host 0.0.0.0 --port ${PORT} --proxy-headers --forwarded-allow-ips="*" --timeout-keep-alive 75
