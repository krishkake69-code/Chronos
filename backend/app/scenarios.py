from __future__ import annotations
from typing import Dict, List
import numpy as np
from .data import ALL_SYMBOLS, ASSET_MAP, ECONOMIC_EDGES, FACTOR_EXPOSURES, normalize_weights
from .schemas import (
    ContagionFrame,
    FactorShock,
    ScenarioAssetImpact,
    ScenarioRequest,
    ScenarioResponse,
)

SCENARIO_LIBRARY: Dict[str, Dict[str, object]] = {
    "oil_shock": {
        "name": "Oil Price Shock",
        "description": "Brent crude surges 40%, raising Indian inflation and current-account pressure.",
        "shocks": FactorShock(oil_pct=40.0, inrusd_pct=4.5, rate_bps=50.0),
    },
    "rate_hike": {
        "name": "Interest Rate Hike",
        "description": "Central bank tightens policy by 150 bps to anchor inflation, compressing credit and multiples.",
        "shocks": FactorShock(rate_bps=150.0, banking_stress=0.18),
    },
    "inr_depreciation": {
        "name": "INR Depreciation",
        "description": "Rupee weakens 10% vs USD; IT exporters and gold cushion domestic cyclicals and banks.",
        "shocks": FactorShock(inrusd_pct=10.0, rate_bps=40.0),
    },
    "banking_crisis": {
        "name": "Banking Sector Crisis",
        "description": "Acute liquidity and NPA stress propagates through private and sovereign-backed lenders.",
        "shocks": FactorShock(banking_stress=0.75, rate_bps=75.0, inrusd_pct=4.0),
    },
    "tech_collapse": {
        "name": "Technology Bubble Collapse",
        "description": "Global enterprise IT spending contracts sharply, hitting Indian software exporters.",
        "shocks": FactorShock(tech_crash=0.80, inrusd_pct=2.0),
    },
    "global_recession": {
        "name": "Global Recession",
        "description": "Synchronized global demand slowdown lowers crude and pressures cyclicals, banks, and IT.",
        "shocks": FactorShock(global_recession=0.75, oil_pct=-25.0, inrusd_pct=6.0, banking_stress=0.25),
    },
    "combined_macro": {
        "name": "Combined Oil, FX & Rate Shock",
        "description": "Flagship stress test: Oil +40%, INR -10%, Rates +150 bps cascading through the Indian network.",
        "shocks": FactorShock(oil_pct=40.0, inrusd_pct=10.0, rate_bps=150.0),
    },
}


def _adjacency_matrix(symbols: List[str]) -> np.ndarray:
    n = len(symbols)
    idx = {s: i for i, s in enumerate(symbols)}
    adj = np.zeros((n, n), dtype=float)
    for src, dst, w, _ in ECONOMIC_EDGES:
        if src in idx and dst in idx:
            adj[idx[dst], idx[src]] += w
    # Bound spectral norm so propagation stays stable
    row_sum = np.sum(np.abs(adj), axis=1, keepdims=True)
    scale = np.maximum(1.0, row_sum)
    return adj / scale


def run_scenario(req: ScenarioRequest) -> ScenarioResponse:
    if req.custom_shocks is not None:
        shocks = req.custom_shocks
        scenario_id = req.scenario_id or "custom"
        meta = SCENARIO_LIBRARY.get(scenario_id, {
            "name": "Custom Multi-Factor Shock",
            "description": "User-defined multi-factor stress scenario propagated through documented asset dependencies.",
        })
        name = str(meta["name"])
        description = str(meta["description"])
    else:
        scenario_id = req.scenario_id or "combined_macro"
        meta = SCENARIO_LIBRARY.get(scenario_id, SCENARIO_LIBRARY["combined_macro"])
        shocks = meta["shocks"]  # type: ignore[assignment]
        name = str(meta["name"])
        description = str(meta["description"])

    w = normalize_weights(req.weights or {})
    factor_vec = np.array([
        shocks.oil_pct / 10.0,
        shocks.inrusd_pct / 10.0,
        shocks.rate_bps / 100.0,
        shocks.banking_stress,
        shocks.tech_crash,
        shocks.global_recession,
    ], dtype=float)

    n = len(ALL_SYMBOLS)
    first_order = np.zeros(n, dtype=float)
    for i, s in enumerate(ALL_SYMBOLS):
        beta = np.array(FACTOR_EXPOSURES[s], dtype=float)
        first_order[i] = float(np.clip(beta @ factor_vec, -0.55, 0.55))

    # Bounded network contagion propagation
    adj = _adjacency_matrix(ALL_SYMBOLS)
    cumulative = first_order.copy()
    prev_delta = first_order.copy()

    timeline: List[ContagionFrame] = [
        ContagionFrame(
            step=0,
            label="Direct factor shock",
            asset_impacts_pct={ALL_SYMBOLS[i]: round(float(cumulative[i] * 100.0), 2) for i in range(n)},
            cumulative_portfolio_pct=round(float((w @ cumulative) * 100.0), 2),
        )
    ]

    for step in range(1, req.propagation_steps + 1):
        delta = (req.damping ** step) * (adj @ prev_delta)
        delta = np.clip(delta, -0.18, 0.18)
        cumulative = np.clip(cumulative + delta, -0.65, 0.65)
        prev_delta = delta
        timeline.append(
            ContagionFrame(
                step=step,
                label=f"Contagion wave {step}",
                asset_impacts_pct={ALL_SYMBOLS[i]: round(float(cumulative[i] * 100.0), 2) for i in range(n)},
                cumulative_portfolio_pct=round(float((w @ cumulative) * 100.0), 2),
            )
        )

    cascading = cumulative - first_order
    port_first = float((w @ first_order) * 100.0)
    port_casc = float((w @ cascading) * 100.0)
    port_total = float((w @ cumulative) * 100.0)

    sector_buckets: Dict[str, List[float]] = {}
    impacts: List[ScenarioAssetImpact] = []
    for i, s in enumerate(ALL_SYMBOLS):
        meta_a = ASSET_MAP[s]
        tot_pct = float(cumulative[i] * 100.0)
        fo_pct = float(first_order[i] * 100.0)
        ca_pct = float(cascading[i] * 100.0)
        contrib = float(w[i] * tot_pct)
        stress = min(1.0, abs(tot_pct) / 28.0)
        sector_buckets.setdefault(meta_a.sector, []).append(tot_pct)
        impacts.append(ScenarioAssetImpact(
            symbol=s,
            name=meta_a.name,
            sector=meta_a.sector,
            first_order_pct=round(fo_pct, 2),
            cascading_pct=round(ca_pct, 2),
            total_pct=round(tot_pct, 2),
            portfolio_loss_contrib_pct=round(contrib, 2),
            stress_score=round(stress, 3),
        ))

    impacts.sort(key=lambda x: x.portfolio_loss_contrib_pct)
    sector_vuln = {sec: round(float(np.mean(vals)), 2) for sec, vals in sector_buckets.items()}
    edges_out = [{"source": s, "target": d, "weight": wt, "kind": k} for s, d, wt, k in ECONOMIC_EDGES]

    return ScenarioResponse(
        scenario_id=scenario_id,
        name=name,
        description=description,
        is_hypothetical=True,
        disclaimer="Hypothetical stress test using transparent factor sensitivities and bounded network propagation. Not a market forecast.",
        shocks=shocks,
        portfolio_first_order_pct=round(port_first, 2),
        portfolio_cascading_pct=round(port_casc, 2),
        portfolio_total_pct=round(port_total, 2),
        sector_vulnerability=sector_vuln,
        asset_impacts=impacts,
        contagion_timeline=timeline,
        network_edges=edges_out,
    )
