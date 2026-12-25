# CHRONOS — 10-Slide Pitch Outline & Judge Q&A

## Slides
1. **Title**: CHRONOS — Financial Digital Twin & Systemic Risk Intelligence.
2. **Problem**: Static VaR and siloed spreadsheets miss cascading macro shocks across Indian banks, exporters, FX, and commodities.
3. **Solution**: Interactive 3D digital twin + fat-tailed Monte Carlo + CVaR optimization + walk-forward validation.
4. **Architecture**: FastAPI + NumPy/SciPy/scikit-learn/SQLite backend; React/TS/Vite/Tailwind + 3D Canvas frontend.
5. **Financial Digital Twin**: Exposure-sized nodes, solid economic vs dashed statistical edges, contagion waves, 2D fallback.
6. **Quantitative Engine**: 10,000 paths (GBM, Student-t, GARCH(1,1)), Ledoit-Wolf covariance, VaR/CVaR 95/99.
7. **Systemic Risk Lab**: 7 preset + custom multi-factor shocks; transparent first-order vs cascading decomposition.
8. **Portfolio Optimizer**: SLSQP constrained Markowitz, Min-Var, Max-Sharpe, CVaR-Min, Robust Ledoit-Wolf.
9. **Validation & Explainability**: Zero-lookahead walk-forward backtest + deterministic NL scenario parser with human review.
10. **Roadmap**: Live NSE/BSE/FRED feeds, regime-switching HMMs, multi-currency institutional mandates.

## Concise Judge Q&A
- **Q: Is the data real?** A: It is a deterministic, offline-calibrated synthetic sample (seed 2026) matching stylized facts of Indian cross-asset markets so the demo never breaks without paid APIs. It is labeled everywhere.
- **Q: Does correlation imply causation in the 3D graph?** A: No. Solid edges are documented economic channels; dashed edges are statistical correlations.
- **Q: Does the AI invent numbers?** A: Never. The analyst only parses natural-language parameters for human review; every metric comes from the Python quantitative engine.
