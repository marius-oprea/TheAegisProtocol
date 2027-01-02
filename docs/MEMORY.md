# Project Memory & State: TheAegisProtocol

## Mandatory Continuity Protocol
- **Assistant Prefix Rule:** Every response MUST start with **`Marius`** to confirm alignment with `ROADMAP.md`, `MEMORY.md`, `LESSONS_LEARNED.md`, and `PARAM_CACHE_SCHEMA.md`.

## Environment & Directory Map
- **Root:** `C:\TheAegisProtocol\` (Legacy read-only reference: `C:\TheChimeraProtocol\`)
- **cTrader CLI:** `C:\Users\MARIUS\AppData\Local\Spotware\cTrader\362be1be0d8dc2cb587c1c6753135785\ctrader-cli.exe`
- **Account:** IC Markets `4012219` | **CTID:** `oprea_marius@yahoo.com` | **Pwd:** `C:\TheAegisProtocol\pipelines\ctid_pwd.txt`
- **Folders:**
  - `src\` — C# source files (`4` core + `17` variants)
  - `algos\` — Compiled `.algo` binaries (`BollingerMeanReversion.algo`, `DeepDipV2.algo`, `Hedge.algo`, `TrendFollow.algo`)
  - `baselines\` — Legacy live `.cbotset` files (`BollingerMeanReversion, GBPUSD h4.cbotset`, `DeepDipV2, EURUSD h4.cbotset`, `Hedge, AUDUSD h1.cbotset`, `TrendFollow, USDJPY h4.cbotset`)
  - `data\` — 36 files (`4` symbols × `7` warmup-buffered annual slices `2020–2026` + `4` `IS_2019_2024H1.csv` + `4` `.done.json` checkpoints)
  - `cache\` — Atomic SHA-256 deduplication registries (`<Strategy>_<Symbol>_<TF>_registry.json`)
  - `logs\` — Timestamped execution logs (`aegis_YYYY-MM-DD.log`)
  - `Vault\` — `BASELINE_BENCHMARK.json`, `ga_state.json`, and `approved_cbotsets\`
  - `pipelines\` — `config.js`, `cache.js`, `report-parser.js`, `runner.js`, `validation.js`, `orchestrator.js`, `aegis-master-pipeline.js`, `inspect-registry.js`, `promote-candidates.js`

## Phase 1 Baseline Reference Table (7-Year Tick Walk-Forward 2020–2026)

| Strategy | Symbol / TF | Profitable Years | 7Y Net Profit | Recent OOS (2024–2026) | Max Annual DD | Plateau Score | Status & Notes |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **DeepDipV2** | `EURUSD H4` | **7 / 7** | **+$164.39** | **+$67.69** (85 trades) | **3.26%** | **14/14 (100/100)** | Top GA candidate `#3` (`a64231b0e05c53fd`) already found: `+$180.33`, `PF 2.57`, `DD 3.05%` |
| **TrendFollow** | `USDJPY H4` | **4 / 7** | **+$370.01** | **+$106.15** (167 trades) | **10.78%** | **11/11 (100/100)** | Strong in trends (`2022–2025`), weak in choppy ranges (`2020`, `2021`, `2026`) |
| **Hedge** | `AUDUSD H1` | **4 / 7** | **+$116.44** | **+$85.67** (301 trades) | **5.63%** | **1/10 (34.4/100)** | Fragile parameter cliff; `GetFitness()` added to find true plateau |
| **BollingerMeanReversion** | `GBPUSD H4` | **3 / 7** | **-$20.68** | **-$35.71** (82 trades) | **6.12%** | **9/18 (30/100)** | Degraded in `2025–2026` trends; candidate for `AdxMax` regime filter |
