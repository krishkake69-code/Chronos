# CHRONOS — Financial Digital Twin & Systemic Risk Intelligence

**Release:** `v1.6.0-rc1` · **Tagline:** *See Risk Before It Spreads.*

Multi-user spatial financial intelligence platform featuring a 3D cross-asset digital twin, fat-tailed Monte Carlo simulation (GBM, Student-t, GARCH(1,1)), bounded systemic contagion scenarios, constrained CVaR/Markowitz/Ledoit-Wolf portfolio optimization, zero-lookahead walk-forward backtesting, Google OAuth 2.0 / OIDC (PKCE `S256`), email/password auth (PBKDF2-SHA256), verified account linking, and isolated private workspaces.

## User Modes
- **Guest (Sample Workspace):** Opens immediately with zero login required and full access to all 9 modules using calibrated offline synthetic data (seed `2026`).
- **New User Onboarding:** First-time authenticated users receive a clean isolated workspace with optional **Explore walkthrough**, **Create my first portfolio** (with optional sample import), or **Skip for now** (persisted server-side).
- **Returning User:** Recovers saved portfolios, weight edits, scenarios, simulation/optimization history, and preferences. Optional walkthrough replay is inside **Help** / profile menu.

## Quick Start
```sh
cd backend && pip install -r requirements.txt && python3 -m uvicorn app.main:app --host 127.0.0.1 --port 8000
cd frontend && npm install && npm run dev
```

## Verification
```sh
cd backend && python3 -m pytest -v tests/
cd frontend && node --check worker/index.js && npm run build
```

See [DEPLOYMENT.md](DEPLOYMENT.md) for Cloudflare D1 migrations (`0001_init.sql`, `0002_auth_onboarding.sql`), Google OAuth, and Resend email configuration. See [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md) for release gates.
