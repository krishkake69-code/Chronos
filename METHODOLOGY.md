# CHRONOS Methodology & Limitations

## 1. Covariance Estimation
Daily returns matrix $R \in \mathbb{R}^{T \times N}$ is converted to a positive-definite covariance matrix using Ledoit-Wolf shrinkage (`sklearn.covariance.LedoitWolf`) with an eigenvalue floor (`1e-9`) to prevent numerical instability.

## 2. Correlated Monte Carlo Simulation
- **GBM:** $r_{t} = (\mu - \frac{1}{2}\sigma^2) + L z_t$, $z_t \sim \mathcal{N}(0, I)$ with antithetic variates.
- **Student-t:** Heavy-tailed innovations scaled by $\sqrt{(\nu - 2) / \chi^2_\nu}$ ($\nu = 5$).
- **GARCH(1,1):** Portfolio conditional variance $h_t = \omega + \alpha r_{t-1}^2 + \beta h_{t-1}$ estimated via L-BFGS-B MLE with variance targeting; falls back cleanly to $(\alpha=0.08, \beta=0.84)$ if MLE fails stationarity checks.
- **Risk Metrics:** $\text{VaR}_\alpha$ is the $\alpha$-quantile of loss $L = -r_T$; $\text{CVaR}_\alpha = \mathbb{E}[L \mid L \ge \text{VaR}_\alpha]$.

## 3. Systemic Risk Contagion
Each scenario computes first-order linear factor shocks $\mathbf{f}_0 = B \mathbf{s}$ and propagates waves across a row-normalized dependency graph:
$$\Delta_k = \gamma^k A \Delta_{k-1}, \quad \mathbf{x}_k = \operatorname{clip}(\mathbf{x}_{k-1} + \Delta_k, -0.65, 0.65)$$
Solid edges denote documented economic transmission channels; dashed edges denote statistical correlations (explicitly not causation).

## 4. Constrained Portfolio Optimization
Uses `scipy.optimize.minimize` (SLSQP) under identical fully invested budget and min/max weight constraints for Equal Weight, Minimum Variance, Markowitz ($\lambda=3$), Maximum Sharpe, smooth 95% CVaR minimization, and Robust Ledoit-Wolf (with L2 diversification penalty).

## 5. Out-of-Sample Walk-Forward Backtest
At every rebalance step $t$, weights and 95% VaR thresholds are computed strictly from historical data $[t - W, t)$. Transaction costs (`bps`) are deducted from realized portfolio returns on rebalance days.

## 6. Honest Limitations
- Sample market data is offline synthetic calibrated data, not live NSE/BSE exchange feeds.
- Linear factor betas may understate non-linear convexity and liquidity freezes during extreme crises.
- Stress tests are conditional vulnerability analyses, never probabilistic forecasts.
