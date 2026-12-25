from __future__ import annotations
import re
from typing import List
from .schemas import (
    AnalystExplainRequest,
    AnalystExplainResponse,
    AnalystParseRequest,
    AnalystParseResponse,
    FactorShock,
)


def parse_natural_language_scenario(req: AnalystParseRequest) -> AnalystParseResponse:
    """Deterministic, auditable NLP-to-parameter parser (zero invented numbers)."""
    text = req.prompt.lower()
    clauses: List[str] = []
    oil_pct = 0.0
    inrusd_pct = 0.0
    rate_bps = 0.0
    banking_stress = 0.0
    tech_crash = 0.0
    global_recession = 0.0

    # Oil shock
    m_oil = re.search(r"(?:oil|crude|brent)[^0-9\-+]{0,24}(rises?|jumps?|surges?|up|falls?|drops?|down)?\s*([\-+]?\d+(?:\.\d+)?)\s*%", text)
    if m_oil:
        val = float(m_oil.group(2))
        verb = (m_oil.group(1) or "").lower()
        if verb.startswith(("fall", "drop", "down")) and val > 0:
            val = -val
        oil_pct = max(-80.0, min(200.0, val))
        clauses.append(f"Oil shock parsed as {oil_pct:+.1f}%")

    # INR depreciation / appreciation
    m_fx = re.search(r"(?:inr|rupee|usdinr|currency)[^0-9\-+]{0,28}(depreciat\w*|weaken\w*|falls?|drops?|appreciat\w*|strengthen\w*)?[^0-9\-+]{0,12}([\-+]?\d+(?:\.\d+)?)\s*%", text)
    if m_fx:
        val = float(m_fx.group(2))
        verb = (m_fx.group(1) or "").lower()
        if verb.startswith(("apprec", "strength")) and val > 0:
            val = -val
        inrusd_pct = max(-30.0, min(50.0, val))
        clauses.append(f"INR/USD move parsed as {inrusd_pct:+.1f}% (positive = INR weaker)")

    # Interest rates (bps or %)
    m_bps = re.search(r"(?:rate|rates|interest|repo|rbi)[^0-9\-+]{0,28}(rises?|hikes?|increases?|cuts?|drops?|falls?)?[^0-9\-+]{0,12}([\-+]?\d+(?:\.\d+)?)\s*(bps|basis points|%)", text)
    if m_bps:
        val = float(m_bps.group(2))
        unit = m_bps.group(3)
        if unit == "%":
            val *= 100.0
        verb = (m_bps.group(1) or "").lower()
        if verb.startswith(("cut", "drop", "fall")) and val > 0:
            val = -val
        rate_bps = max(-400.0, min(600.0, val))
        clauses.append(f"Interest-rate shift parsed as {rate_bps:+.0f} bps")

    # Qualitative stress flags
    if any(k in text for k in ("bank crisis", "banking crisis", "npa", "credit crunch", "bank stress")):
        banking_stress = 0.65
        clauses.append("Banking stress flag set to 0.65")
    if any(k in text for k in ("tech crash", "it crash", "tech bubble", "ai bubble", "software crash")):
        tech_crash = 0.70
        clauses.append("Technology crash flag set to 0.70")
    if any(k in text for k in ("recession", "global slowdown", "downturn")):
        global_recession = 0.65
        clauses.append("Global recession flag set to 0.65")

    if not clauses:
        clauses.append("No explicit numeric shocks matched; review and adjust sliders before running.")

    shocks = FactorShock(
        oil_pct=oil_pct,
        inrusd_pct=inrusd_pct,
        rate_bps=rate_bps,
        banking_stress=banking_stress,
        tech_crash=tech_crash,
        global_recession=global_recession,
    )

    return AnalystParseResponse(
        prompt=req.prompt,
        mode="deterministic",
        parsed_shocks=shocks,
        confidence_note="Parsed deterministically using rule-based extraction. Human review is required before execution.",
        extracted_clauses=clauses,
        requires_review=True,
        explanation_preview=f"Ready to simulate Oil {oil_pct:+.1f}%, INR {inrusd_pct:+.1f}%, Rates {rate_bps:+.0f} bps with bounded network contagion.",
    )


def explain_results(req: AnalystExplainRequest) -> AnalystExplainResponse:
    sc = req.scenario
    sim = req.simulation

    worst = sorted(sc.asset_impacts, key=lambda a: a.portfolio_loss_contrib_pct)[:3]
    best = sorted(sc.asset_impacts, key=lambda a: a.portfolio_loss_contrib_pct, reverse=True)[:2]

    summary = (
        f"Under '{sc.name}', the modeled portfolio experiences {sc.portfolio_first_order_pct:+.2f}% direct "
        f"factor impact and {sc.portfolio_cascading_pct:+.2f}% cascading network impact, totaling "
        f"{sc.portfolio_total_pct:+.2f}%."
    )
    if sim is not None:
        summary += (
            f" Across {sim.n_paths:,} {sim.model.upper()} paths ({sim.horizon_days}d), annualized volatility is "
            f"{sim.volatility_annual * 100:.1f}%, VaR(95%) is {sim.var_95 * 100:.1f}%, and CVaR(95%) is {sim.cvar_95 * 100:.1f}%."
        )

    drivers = [
        f"{a.symbol} ({a.sector}): {a.total_pct:+.2f}% total ({a.portfolio_loss_contrib_pct:+.2f}% portfolio contribution)"
        for a in worst
    ]
    if best and best[0].portfolio_loss_contrib_pct > 0:
        drivers.append(f"Natural hedge — {best[0].symbol}: {best[0].total_pct:+.2f}% ({best[0].portfolio_loss_contrib_pct:+.2f}% offset)")

    assumptions = [
        "All numeric results come strictly from the deterministic quantitative engine (no LLM-invented figures).",
        "First-order shocks use linear factor betas; cascading effects use damped propagation over documented edges.",
        "Offline sample series use Student-t fat-tailed dynamics calibrated to stylized Indian market behavior.",
    ]
    limitations = [
        "Statistical correlation in the network does not imply causal contagion during regime breaks.",
        "Hypothetical stress tests illustrate conditional vulnerability, not probabilistic forecasts.",
        "Static linear betas may underestimate non-linear convexity and liquidity freezes in extreme crises.",
    ]
    actions = [
        "Compare the current allocation against CVaR-Minimized and Robust Ledoit-Wolf portfolios in the Optimizer.",
        "Inspect banking and cyclical exposure concentrations driving tail-risk contributions.",
        "Validate out-of-sample turnover and VaR exception rates in the Backtesting view before reallocating.",
    ]

    return AnalystExplainResponse(
        mode="deterministic",
        summary=summary,
        top_risk_drivers=drivers,
        assumptions=assumptions,
        limitations=limitations,
        suggested_actions=actions,
    )
