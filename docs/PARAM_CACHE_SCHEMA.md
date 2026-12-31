# Parameter Deduplication & Evaluation Registry

- **Storage Format:** `cache/<StrategyName>_<Symbol>_<Timeframe>_registry.json` (or SQLite `evaluations.db`).
- **Hash Key:** SHA-256 of canonical sorted JSON string of parameter key-value pairs (excluding non-trading metadata).
- **Stored Record:**
  - `param_hash`: string
  - `params`: object
  - `is_metrics`: { netProfit, maxDD, profitFactor, sharpe, trades, winRate }
  - `oos_metrics`: { ... }
  - `wfo_efficiency`: float
  - `mc_p95_dd`: float
  - `status`: `"REJECTED_IS" | "REJECTED_WFO" | "REJECTED_MC" | "PASSED"`
