# Deployment & Authentication Guide

## 1. Local Development
```sh
# Backend
cd backend && pip install -r requirements.txt
python3 -m uvicorn app.main:app --host 127.0.0.1 --port 8000

# Frontend
cd frontend && npm install && npm run dev
```
Without Google OAuth env vars, `/api/auth/status` returns `configured: false` and the public Sample Workspace operates normally.

## 2. Google Cloud Console OAuth 2.0 Setup
1. Open Google Cloud Console → **APIs & Services → Credentials → Create Credentials → OAuth client ID** (Web application).
2. Configure OAuth consent screen with scopes **`openid`**, **`email`**, and **`profile`** only.
3. Add **Authorized redirect URIs**:
   - Local FastAPI: `http://127.0.0.1:8000/api/auth/google/callback`
   - Cloudflare Worker: `https://<your-worker-domain>/api/auth/google/callback`
4. Copy the generated `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

## 3. Cloudflare Workers + D1 Multi-User Deployment
```sh
cd frontend

# 1. Create D1 database
npx wrangler d1 create chronos-db

# 2. Uncomment "d1_databases" in frontend/wrangler.jsonc and paste the returned database_id

# 3. Apply database schema migration
npx wrangler d1 migrations apply chronos-db --remote

# 4. Configure secrets (never commit these values)
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
npx wrangler secret put GOOGLE_REDIRECT_URI   # https://<your-worker-domain>/api/auth/google/callback
npx wrangler secret put FRONTEND_URL          # https://<your-worker-domain>

# 5. Build and deploy
npm run build && npx wrangler deploy
```

## 4. Optional Live FastAPI Backend (Render)
Set `BACKEND_URL` on the Cloudflare Worker (or `VITE_API_URL` at Vite build time) to proxy quantitative endpoints to Render (`render.yaml`). When unset, Cloudflare serves the verified static snapshot at `/data/static_snapshot.json` while `/api/auth/*`, `/api/account*`, and `/api/workspace*` run on the Worker + D1.

## 5. Required Environment Variables
See [.env.example](.env.example): `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, `FRONTEND_URL`, `CORS_ORIGINS`, `COOKIE_SECURE`, `CHRONOS_DB_PATH`, `VITE_API_URL`, `GEMINI_API_KEY`.
