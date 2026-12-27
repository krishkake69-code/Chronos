# Release Checklist (v1.7.0-rc1)

- [x] Real 3-year historical market data ingested (739 aligned trading days, `2023-12-27` to `2026-12-24`, Yahoo Finance Chart v8)
- [x] Corporate action verified: `TATAMOTORS` mapped to `TMPV.NS` with note; `GOLD`/`BRENT` USD proxies convert via `USDINR`
- [x] No silent synthetic fallback (`503 Data Unavailable` / stale `Cached Market Data` warning when provider unreachable)
- [x] Honest dynamic data-status pill with provider, latest observation date, coverage, warnings & refresh button
- [x] Clean authenticated empty workspace (0 portfolios, no forced sample data, no fabricated balances or VaR/CVaR)
- [x] Real Portfolio Builder: `INR`/`USD` base currency, asset search, Weight % vs Quantity + optional avg buy price, `Sample Import` label
- [x] Genuine portfolio-specific calculations across backend & client-side `quant.ts` (Monte Carlo, Optimization, Backtest, Scenarios)
- [x] `Market Universe` / `My Universe` 3D modes + Watchlist CRUD with server-side user isolation
- [x] Cloudflare Worker D1 `market_data_cache` + 6h cron trigger (`scheduled()`)
- [x] `pytest -v backend/tests/`: **13/13 passed** (1.62s)
- [x] `node --check frontend/worker/index.js`: **passed**
- [x] `tsc -b && vite build`: **passed** (587ms)
- [x] `dist/` secret scan: **clean**
- [ ] **External setup after push:** Execute `frontend/migrations/0003_market_data_holdings.sql` in Cloudflare D1 Console
- [ ] **Optional:** Configure `RESEND_API_KEY` / `EMAIL_FROM` for live verification & reset emails
