# Deployment

**Frontend:** Vercel (root directory `frontend`, env `NEXT_PUBLIC_API_URL` = your API URL).
Even with no backend running, the dashboard renders forecasts from the static snapshot in
`frontend/public/snapshot/`.

**Backend:** any Docker host. A free Hugging Face Space gives **16 GB RAM and 2 vCPU**, so
everything runs including telemetry; 512 MB hosts work with `F1_ENABLE_TELEMETRY=false`.
The `Dockerfile` at the repo root is all it needs.

## Hugging Face Spaces

## 1. Create the Space

1. https://huggingface.co/new-space
2. **Owner**: you · **Space name**: `f1-race-engineer` · **License**: MIT
3. **SDK: Docker** → **Blank** template
4. Hardware: **CPU basic (free, 16 GB)** · Visibility: Public
5. Create.

## 2. Push this repo to the Space

The Space is a git repo. From the project root:

```bash
git remote add hf https://huggingface.co/spaces/<your-username>/f1-race-engineer
git push hf master:main        # HF Spaces build from the `main` branch
```

(If it asks for a password, use a Hugging Face **access token** with *write*
scope from https://huggingface.co/settings/tokens — not your account password.)

HF detects the `Dockerfile`, builds, and boots on port 7860. First build is
~4–5 min; watch the **Logs** tab. When it's live the API is at
`https://<your-username>-f1-race-engineer.hf.space`.

## 3. Point CORS + the frontend at it

- **Space → Settings → Variables and secrets** → add
  `F1_CORS_ORIGINS` = `["https://f1-ai-race-engineer.vercel.app"]`
  (this restarts the Space). Telemetry is already on by default here.
- **Vercel → project → Settings → Environment Variables** → change
  `NEXT_PUBLIC_API_URL` to `https://<your-username>-f1-race-engineer.hf.space`
  → **Redeploy**.

Verify: `https://<your-username>-f1-race-engineer.hf.space/api/ready` should
list every engine **without** "telemetry disabled".

## Notes

- **Sleep**: free Spaces pause after 48 h idle and wake on
  the next request.
- **Persistent cache** (optional, kills the cold re-download): enable a small
  persistent disk in Space settings, mounted at `/data`, then set
  `F1_CACHE_DIR=/data/fastf1-cache` in Variables.
- The same `Dockerfile` also deploys to **Fly.io**, **Google Cloud Run**, or any
  container host if you'd rather — HF is just the most RAM for zero cost.
