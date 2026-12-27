# CHRONOS — Financial Digital Twin & Systemic Risk Intelligence

**Release:** `v1.5.0-rc1` · **Tagline:** *See Risk Before It Spreads.*

Multi-user spatial financial intelligence platform combining a 3D cross-asset digital twin, fat-tailed Monte Carlo simulation (GBM, Student-t, GARCH(1,1)), bounded systemic contagion scenarios, constrained CVaR/Markowitz/Ledoit-Wolf portfolio optimization, zero-lookahead walk-forward backtesting, and optional Google OAuth 2.0 / OIDC personal workspaces.

## Product Modes
- **Guest (Sample Workspace):** Opens immediately with zero login required. Full access to all 9 modules using calibrated offline synthetic data (seed `2026`).
- **Authenticated Personal Workspace:** Sign in with Google (`openid email profile` only, PKCE `S256`) to create, rename, duplicate, and delete portfolios, save custom stress scenarios, log reproducible simulation history, export JSON data, or delete your account and all data.

## Quick Start (Local)
```sh
# Terminal 1 — FastAPI backend (Python 3.11+)
cd backend && pip install -r requirements.txt
python3 -m uvicorn app.main:app --host 127.0.0.1 --port 8000

# Terminal 2 — React + Vite frontend
cd frontend && npm install && npm run dev
```
Open `http://localhost:5173`.

## Verification
```sh
cd backend && python3 -m pytest -v tests/
cd frontend && node --check worker/index.js && npm run build
```

## Documentation
- [DEPLOYMENT.md](DEPLOYMENT.md) — Google OAuth setup, Cloudflare D1 migrations, Worker secrets & deploy
- [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md) — Security, responsive, and release gate status
- [PROGRESS.md](PROGRESS.md) — Milestone history
- [METHODOLOGY.md](METHODOLOGY.md) — Quantitative equations, covariance regularization & limitations

## Disclosure
CHRONOS is a **financial research and educational platform**, not investment advisory or a certified trading service. Built-in market series are deterministic offline synthetic calibrated datasets; hypothetical stress tests are conditional vulnerability analyses, never market forecasts.
