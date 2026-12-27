# Release Checklist (v1.8.0-rc1)

- [x] Zero-effort broker CSV import (Zerodha Kite, Groww, Upstox, generic; 100% browser-side, zero upload)
- [x] Plain-English paste parser (`"50 HDFCBANK, 20 TCS"`, `"40% Reliance, 60% Gold"`, `"₹2 lakh HDFCBANK"`)
- [x] 4 1-click Indian portfolio starter archetypes in `WorkspaceModal`
- [x] Zero-click auto-run on Parallel Futures, Portfolio Optimizer, and Backtesting tabs
- [x] Auto-ranked "All Scenarios at a Glance" + Overview "Top Risk" vulnerability pill & >40% sector concentration alert
- [x] `₹`/`$` monetary impact shown alongside `%` for quantity-based portfolios (never fabricated for weight-only)
- [x] 1-click `Apply as Portfolio` / `Apply Weights` + Rebalance Actions list in Optimizer
- [x] 1-click printable Risk Report (`window.print()`) with safe HTML escaping & disclosures
- [x] Real-data fixes: dynamic mobile summary bar status, real NIFTY Peak / Max Drawdown / Peak Volatility / Latest buttons in Historical Time Machine, guest `My Universe` sign-in prompt
- [x] `pytest -v backend/tests/`: **13/13 passed** (1.82s)
- [x] `node --check frontend/worker/index.js`: **passed**
- [x] `tsc -b && vite build`: **passed** (594ms)
- [x] `dist/` secret scan: **clean**
- [ ] **External setup:** Execute `frontend/migrations/0003_market_data_holdings.sql` in Cloudflare D1 Console if not yet run
