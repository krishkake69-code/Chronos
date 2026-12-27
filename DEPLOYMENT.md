# Deployment & Market Data Guide (Q17)

## 1. Local Development
```sh
cd backend && pip install -r requirements.txt
python3 scripts/fetch_real_market_data.py
python3 -m uvicorn app.main:app --host 127.0.0.1 --port 8000

cd frontend && npm install && npm run dev
```

## 2. Database Migrations (Cloudflare D1)
Apply migrations in order (`0001_init.sql`, `0002_auth_onboarding.sql` already applied remotely; run `0003_market_data_holdings.sql` next):
```sh
cd frontend
npx wrangler d1 migrations apply chronos-db --remote
# Or paste frontend/migrations/0003_market_data_holdings.sql in Cloudflare D1 Console.
```
FastAPI automatically applies all 3 migrations idempotently at startup via `init_db()`.

## 3. Shared Market Data Caching & Cron Trigger
- **Worker Endpoint:** `GET /api/market/data` fetches real Yahoo Chart v8 histories for all 13 instruments and caches them in D1 `market_data_cache`.
- **Cron Schedule:** `frontend/wrangler.jsonc` configures `"crons": ["0 */6 * * *"]` calling the Worker `scheduled()` handler to refresh D1 every 6 hours.
- **Stale / Failure Behavior:** Temporary provider failures preserve the last valid D1 cache marked `is_stale: true` (`Cached Market Data`). Without cache, endpoints return `503 Data Unavailable` — never silent synthetic prices.
- **Attribution:** Daily EOD data via Yahoo Finance Chart v8; ECB reference FX backup via Frankfurter (`USDINR`). Optional `ALPHA_VANTAGE_API_KEY` and `TWELVE_DATA_API_KEY` hooks are ready if configured.

## 4. Google OAuth 2.0 & Transactional Email
- Production redirect URI: `https://chronos.krishkake69.workers.dev/api/auth/google/callback`
- Cloudflare secrets: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, optional `RESEND_API_KEY`, `EMAIL_FROM`.
- Non-secret `vars` in `frontend/wrangler.jsonc`: `FRONTEND_URL`, `GOOGLE_REDIRECT_URI`.

## 5. Build & Deploy
```sh
cd frontend && npm run build && npx wrangler deploy
```

See [.env.example](.env.example). Never commit actual secret values.
