# Backend image — runs anywhere Docker does (Hugging Face Spaces, Fly, Railway, local compose).
# HF Spaces expects the app on port 7860.
FROM python:3.12-slim

WORKDIR /app

# System deps FastF1/pandas occasionally need for wheels
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential libgomp1 && rm -rf /var/lib/apt/lists/*

COPY backend/requirements.txt ./backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt

# App code + committed model artifacts (config.py resolves ml/artifacts as
# <repo-root>/ml/artifacts, i.e. /app/ml/artifacts here).
COPY backend/ ./backend/
COPY ml/artifacts/ ./ml/artifacts/

WORKDIR /app/backend

# 16GB RAM: everything on, including telemetry. Cache to /tmp (or mount HF
# persistent storage at /data and set F1_CACHE_DIR=/data/cache). Override
# F1_CORS_ORIGINS in the Space's Settings → Variables with your Vercel URL.
ENV F1_CACHE_DIR=/tmp/fastf1-cache \
    F1_ENABLE_TELEMETRY=true \
    F1_ENABLE_FP_PACE=true \
    F1_CORS_ORIGINS='["http://localhost:3000"]'

EXPOSE 7860
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "7860"]
