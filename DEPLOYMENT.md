# Deployment & Authentication Guide (Q16)

## 1. Local Development
```sh
cd backend && pip install -r requirements.txt
python3 -m uvicorn app.main:app --host 127.0.0.1 --port 8000

cd frontend && npm install && npm run dev
```

## 2. Database Migrations (Cloudflare D1)
Apply both migrations in order:
```sh
cd frontend
npx wrangler d1 migrations apply chronos-db --remote
# Or execute frontend/migrations/0001_init.sql then 0002_auth_onboarding.sql in D1 Console.
```
FastAPI automatically applies both migrations idempotently at startup via `init_db()`.

## 3. Google OAuth 2.0 Setup
1. Google Cloud Console → **Google Auth Platform → Clients → Web application**.
2. Authorized redirect URI:
   - Production: `https://chronos.krishkake69.workers.dev/api/auth/google/callback`
   - Local: `http://127.0.0.1:8000/api/auth/google/callback`
3. Scopes: `openid`, `email`, `profile` only.
4. Set secrets in Cloudflare:
   ```sh
   npx wrangler secret put GOOGLE_CLIENT_ID
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   ```
   (`FRONTEND_URL` and `GOOGLE_REDIRECT_URI` are already configured as non-secret `vars` in `frontend/wrangler.jsonc`.)

## 4. Transactional Email Provider (Resend — optional)
Required for live email verification and password reset delivery (app honestly reports unconfigured status until set):
```sh
npx wrangler secret put RESEND_API_KEY
npx wrangler secret put EMAIL_FROM   # e.g. noreply@your-verified-domain.com
```

## 5. Build & Deploy
```sh
cd frontend && npm run build && npx wrangler deploy
```

## 6. Required Environment Variables
See [.env.example](.env.example). Never commit actual secret values.
