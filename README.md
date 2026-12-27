# CHRONOS — Financial Digital Twin & Systemic Risk Intelligence

**Release:** `v1.7.0-rc1` · **Tagline:** *See Risk Before It Spreads.*

Multi-user spatial financial intelligence platform powered by **real historical market data** (Yahoo Finance Chart v8, NSE equities, NIFTY 50, COMEX Gold, ICE Brent, USD/INR with Frankfurter ECB FX backup), a 3D cross-asset digital twin (**Market Universe** and **My Universe** modes), fat-tailed Monte Carlo simulation (GBM, Student-t, GARCH(1,1)), bounded systemic contagion scenarios, constrained CVaR/Markowitz/Ledoit-Wolf portfolio optimization, zero-lookahead walk-forward backtesting, Google OAuth 2.0 / OIDC (PKCE `S256`), email/password auth (PBKDF2-SHA256), and isolated private workspaces.

## Data Provenance & Attribution
- **Real Daily EOD Market Data:** 739 aligned NSE trading days (`2023-12-27` to `2026-12-24`) fetched via Yahoo Finance Chart v8 (`adjclose` with `close` fallback). Not real-time streaming quotes.
- **Corporate Action Note:** Tata Motors tracks post-demerger `TMPV.NS` (`TATAMOTORS.NS` returns 404/delisted).
- **Currency Basis:** `GOLD` (`GC=F`) and `BRENT` (`BZ=F`) quote in USD and convert to INR using the latest `USDINR` (`INR=X`) rate for portfolio valuation.
- **Sample Mode:** Explicit opt-in only via `CHRONOS_DATA_MODE=sample`. Market data failures never silently fall back to synthetic data.

## Quick Start
```sh
cd backend && pip install -r requirements.txt && python3 scripts/fetch_real_market_data.py
python3 -m uvicorn app.main:app --host 127.0.0.1 --port 8000
cd frontend && npm install && npm run dev
```

## Verification
```sh
cd backend && python3 -m pytest -v tests/
cd frontend && node --check worker/index.js && npm run build
```

See [DEPLOYMENT.md](DEPLOYMENT.md) for Cloudflare D1 migrations (`0001`–`0003`), cron caching, Google OAuth, and optional API keys. See [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md) for release status.
