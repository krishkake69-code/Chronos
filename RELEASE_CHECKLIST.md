# Release Checklist (v1.0.0-rc1)

- [x] All 9 modules preserved and styled consistently (`Overview`, `Financial Universe`, `Scenario Lab`, `Parallel Futures`, `Portfolio Optimizer`, `Historical Time Machine`, `Backtesting`, `AI Risk Analyst`, `Methodology`)
- [x] Backend quantitative & API tests pass (`7/7 OK`)
- [x] Frontend TypeScript check and Vite production build pass (`tsc -b && vite build`)
- [x] Zero exposed API keys or committed secrets (`.env.example` provided)
- [x] Synthetic calibrated sample data & hypothetical stress-test disclaimers displayed clearly
- [x] Accessible 2D table fallback and `prefers-reduced-motion` support active
- [x] Error boundary, loading states, and cancellable 90s Judge Demo verified in code
- [x] Vercel (`frontend/vercel.json`) and Render (`render.yaml`) configs prepared
- [ ] Manual physical-device QA across all 9 target viewports (desktop 2560×1440 down to mobile 360×800)
- [ ] External live deployment & real-time CORS origin lock-down (deferred; no external deploy requested)
