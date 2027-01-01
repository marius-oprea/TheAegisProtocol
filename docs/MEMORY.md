# Project Memory & State: TheAegisProtocol

## Paths & Credentials
- **Root:** `C:\TheAegisProtocol\`
- **CLI:** `C:\Users\MARIUS\AppData\Local\Spotware\cTrader\362be1be0d8dc2cb587c1c6753135785\ctrader-cli.exe`
- **Algos:** `C:\TheAegisProtocol\algos\<Strategy>.algo`
- **Baselines:** `C:\TheAegisProtocol\baselines\<Strategy>, <Symbol> <tf>.cbotset`
- **Cache:** `C:\TheAegisProtocol\cache\<Strategy>_<Symbol>_<TF>_registry.json`
- **Vault:** `C:\TheAegisProtocol\Vault\<Strategy>\<Symbol>\<TF>\`
- **Account:** IC Markets `4012219` | CTID: `oprea_marius@yahoo.com` | Pwd: `C:\TheAegisProtocol\pipelines\ctid_pwd.txt`

## Baseline Reference Table (To be populated by `--baseline-all`)

| Strategy | Symbol | TF | Legacy Live Params | Net Profit | PF | Max DD % | Sharpe | Trades | Aegis Score |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| BollingerMeanReversion | GBPUSD | H4 | BB(20,2.0), Width 0.05, HTF D1(50), RSI(14,40/60), SL 3.0, BE 1.0 | TBD | TBD | TBD | TBD | TBD | TBD |
| DeepDipV2 | EURUSD | H4 | TrendSMA 195, ExitSMA 9, RSI(4,20/80), AdxMax 30, SL 12.0 | TBD | TBD | TBD | TBD | TBD | TBD |
| Hedge | AUDUSD | H1 | BB(26,3.1), AdxMax 27, Width 0.05, SL 5.0 | TBD | TBD | TBD | TBD | TBD | TBD |
| TrendFollow | USDJPY | H4 | HTF D1, Fast 20, Slow 68, Slope true, MaxDev 1.7, Trail 1.9, BE 0, SL 4.0 | TBD | TBD | TBD | TBD | TBD | TBD |


# Project Memory & State: TheAegisProtocol

## Project Paths
- **Root:** `C:\TheAegisProtocol\`
- **Pipelines (Modular):** `C:\TheAegisProtocol\pipelines\`
  - `config.js`
  - `cache.js`
  - `runner.js`
  - `validation.js`
  - `aegis-master-pipeline.js`
  - `ctid_pwd.txt`
- **Algos:** `C:\TheAegisProtocol\algos\<Strategy>.algo`
- **Baselines:** `C:\TheAegisProtocol\baselines\<Strategy>, <Symbol> <tf>.cbotset`
- **Cache:** `C:\TheAegisProtocol\cache\<Strategy>_<Symbol>_<TF>_registry.json`
- **Vault:** `C:\TheAegisProtocol\Vault\<Strategy>\<Symbol>\<TF>\`
- **Account:** IC Markets `4012219` | CTID: `oprea_marius@yahoo.com`

## Confirmed Winning Portfolio Scope (4 Pairs)
1. `BollingerMeanReversion` | `GBPUSD` | `H4`
2. `DeepDipV2` | `EURUSD` | `H4`
3. `Hedge` | `AUDUSD` | `H1`
4. `TrendFollow` | `USDJPY` | `H4`

• Local cTrader Exported Tick Data (t1 CSVs): Stored in C:\TheAegisProtocol\data\. Covers 2013-02-04 to 2026-12-31 (GBPUSD, EURUSD, USDJPY) and 2017-11-24 to 2026-12-31 (AUDUSD). Using local t1 tick CSVs eliminates broker server tick-download crashes and accelerates multi-run Genetic Algorithm optimization.

I have logged this milestone into our persistent state:
• Tick Datasets Ready (96/96 Months Verified):
	• AEGIS_GBPUSD_t1_20190101_20261230.csv
	• AEGIS_EURUSD_t1_20190101_20261230.csv
	• AEGIS_AUDUSD_t1_20190101_20261230.csv
	• AEGIS_USDJPY_t1_20190101_20261230.csv
• Next Milestone: Run Phase 1 reference baseline backtests (--baseline-all) on all four live .cbotset configurations to establish the exact benchmark metrics to beat.

I have noted the new log directory in our project state:
• Persistent Execution Logs: C:\TheAegisProtocol\logs\aegis_YYYY-MM-DD.log (auto-appends all console.log and console.error output with ISO timestamps and ANSI color codes stripped for clean searching).

• Data Inventory Verified (36 files total in C:\TheAegisProtocol\data\):
	• 4 symbols × 7 annual slices (2020–2026) = 28 files
	• 4 symbols × 1 IS slice (IS_2019_2024H1) = 4 files
	• 4 symbols × 1 .done.json checkpoint = 4 files
• Current Stage: Phase 1 Reference Baseline Benchmarking (node aegis-master-pipeline.js --baseline-all) running on IC Markets Account 4012219.

• C:\TheAegisProtocol\pipelines\report-parser.js (JSON report extraction + Sharpe/PF calculation)
• C:\TheAegisProtocol\pipelines\runner.js (CLI execution + non-logging terminal heartbeat spinner + GA pass harvester)

• Rule of Parameter Parsimony: Strategies with 5–7 independent parameters (DeepDipV2, TrendFollow V1, BollingerMeanReversion, Hedge) generalize across 7-year Walk-Forward windows; stacking 10+ filters (TrendFollowV4, DeepDipV3) induces trade starvation and OOS collapse.
• Match GetFitness Win-Rate Gates to Strategy Archetype: Mean-reversion bots naturally win 55–70% of trades; trend/breakout bots naturally win 35–45% of trades with larger R-multiples.
