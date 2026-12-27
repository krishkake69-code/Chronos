# Release Checklist (v1.5.0-rc1)

- [x] Public Guest Sample Workspace opens without authentication
- [x] Prominent `90s Demo`, `Reset`, `Demo complete`, and manual intro replay buttons removed
- [x] Automatic cinematic intro plays on initial load and every refresh (StrictMode-safe)
- [x] Mobile header/filter/nav overlap structurally eliminated via flex-column shell
- [x] Google OAuth 2.0 / OIDC + PKCE `S256` + RS256 JWKS verification implemented (backend + Worker)
- [x] HttpOnly, SameSite=Lax cookies + CSRF token enforcement on all state-changing private routes
- [x] Strict per-user data isolation verified (User A vs User B tests pass)
- [x] Account JSON export & cascading account deletion implemented and tested
- [x] Backend tests pass (`11/11` in `pytest`)
- [x] Worker JS syntax check passes (`node --check frontend/worker/index.js`)
- [x] Frontend TypeScript & Vite production build pass (`tsc -b && vite build`)
- [x] Zero secrets bundled in `frontend/dist/`
- [x] Privacy Policy, Terms of Use, synthetic-data & non-advisory disclosures included
- [ ] **Manual configuration required:** Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI`, and bind Cloudflare D1 `chronos-db`
- [ ] **Manual live verification:** End-to-end Google sign-in on deployed HTTPS domain + physical-device viewport check (`320×568`–`1920×1080`)
