# Deployment Guide

## Local Development
```sh
# Backend (FastAPI, Python 3.11+)
cd backend
pip install -r requirements.txt
python3 -m uvicorn app.main:app --host 127.0.0.1 --port 8000

# Frontend (React + Vite)
cd frontend
npm install
npm run dev
```
Open `http://localhost:5173`. Vite proxies `/api/*` to `http://127.0.0.1:8000`.

## Production Build Verification
```sh
cd frontend && npm run build
```
Outputs static assets to `frontend/dist/`.

## Backend on Render
1. Push repository to GitHub/GitLab.
2. Create a new **Blueprint** or **Web Service** pointing to `render.yaml` (`rootDir: backend`).
3. Health check path is `/api/health`.
4. Note the live HTTPS URL (e.g. `https://chronos-api.onrender.com`).

## Frontend on Vercel
1. Import repository in Vercel with **Root Directory** set to `frontend`.
2. `frontend/vercel.json` handles SPA routing and security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`).
3. Set environment variable `VITE_API_URL=https://chronos-api.onrender.com` (no trailing slash).
4. Redeploy.

## Operational Notes
- All sample market series run offline with zero paid API keys.
- `GEMINI_API_KEY` is optional; deterministic scenario parsing and grounded explanations work without credentials.
- For production hardening, restrict `allow_origins=["*"]` in `backend/app/main.py` to your deployed Vercel origin.
