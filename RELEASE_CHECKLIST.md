# Release Checklist (v1.9.0-rc1)

- [x] Real overnight global cues pipeline (`^IXIC`, `^GSPC`, `^VIX`, `^INDIAVIX`, `BZ=F`, `GC=F`, `INR=X`, `^NSEI`) in backend, Worker D1 (`global_cues`), and 6h cron
- [x] Honest `503` when global cues cache missing & provider unreachable (never fabricated cues)
- [x] **Pre-Market Brief** tab: opening bias + VIX-scaled 95% 1-day range (`%` & `₹`/`$`), Top Drags vs Offsets, 1-click Load Into 3D Universe
- [x] **Regime Radar** tab: 20d vs 252d vol ratio, correlation breakdown shift, Euler effective independent bets (`N_eff`), and empirical OLS macro betas with `R²`
- [x] **Pre-Trade Check** tab: instant Before/After volatility, daily 95% VaR, worst crisis, `N_eff`, verdict badge, and 1-click Apply Trade
- [x] **Hedge Solver** tab: minimum shift into `GOLD`, `ITC`, `USDINR`, or `Cash` reserve to cap worst crisis loss (with honest infeasibility handling at 50% cap)
- [x] `pytest -v backend/tests/`: **14/14 passed**
- [x] `node --check frontend/worker/index.js`: **passed**
- [x] `tsc -b && vite build`: **passed**
- [x] `dist/` secret scan: **clean**
- [ ] **External setup:** Execute `frontend/migrations/0003_market_data_holdings.sql` in Cloudflare D1 Console if not yet run
