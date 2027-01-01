# Quantitative Research & Pipeline Lessons

1. **Bar Data vs. Tick Data:** Your current CSVs (`Hour` and `Hour4`) do not capture intrabar drawdown, spread widening, or trailing stop ticks. True validation requires `--data-mode=ticks` from IC Markets servers or Dukascopy tick CSVs (`--data-mode=tick-csv`).
2. **GA Convergence Trap:** A single Genetic Algorithm (GA) run often converges on a narrow local peak (curve-fit). Running 3–5 independent GA passes with different random seeds/population sizes and pooling top candidates into a shared deduplication database prevents local-optima bias.
3. **Parameter Stability Over Peak Profit:** A parameter set that yields +120% with fragile neighbors is inferior to a parameter plateau yielding +85% across ±15% parameter perturbations.


# Lessons Learned: TheAegisProtocol
1. **Never Re-Evaluate Identical Parameter Vectors:** Every parameter set is normalized (sorted keys, rounded floats, coupled sizing SL = hard SL) and hashed via SHA-256 into `cache/<Strategy>_<Symbol>_<TF>_registry.json`. Both GA passes and neighborhood perturbation checks query this cache first.
2. **True Neighborhood Perturbation Replaces Fake IS/OOS Param Comparison:** Legacy `pipeline.js` compared the same `.cbotset` before and after OOS backtesting (always yielding 0% drift). Aegis perturbs every numeric parameter by ±1 step, runs backtests (using cache), and requires >= 75% of neighbors to remain profitable with <= 35% profit degradation.
3. **Anchored Multi-Window Walk-Forward + Holdout:** Instead of a single 70/30 cut, Aegis validates surviving candidates across 4 rolling OOS regimes (2021-2026) plus an untouched recent holdout window, requiring >= 75% profitable windows and Walk-Forward Efficiency >= 0.50.
4. **Stationary Block Bootstrap Monte Carlo:** Integrated `runRobustMonteCarlo()` from `new_pipeline.js` (1,000 block-bootstrap paths, 10% missed-trade simulation, top-5% winner removal, and 10% win/loss cost shock).

# Lessons Learned: TheAegisProtocol

1. **Output & Architecture Modularity:** Large monolithic JS blocks (>350 lines) break chat Markdown code-block rendering and risk array bracket stripping. Always split pipeline scripts into modular CommonJS files (`config.js`, `cache.js`, `runner.js`, `validation.js`, `aegis-master-pipeline.js`) under ~180 lines each.
2. **Focus on Proven Edge Pairs Only:** Across extensive multi-symbol/multi-timeframe testing, only 4 combinations survived `pipeline.js` and generated live profit:
   - `BollingerMeanReversion` on `GBPUSD H4`
   - `DeepDipV2` on `EURUSD H4`
   - `Hedge` on `AUDUSD H1`
   - `TrendFollow` on `USDJPY H4`
   Do not waste compute scanning untested symbols; focus 100% on finding superior parameter plateaus for these 4 pairs using Multi-Seed Genetic Algorithms.
3. **Custom `GetFitness()` in `Hedge.cs`:** `Hedge.cs` lacked a `GetFitness()` override, causing cTrader's GA to chase raw net profit without drawdown or trade-frequency discipline. Adding `GetFitness()` aligns `Hedge` with the other 3 cBots.
4. **Coupled SL & Sizing Parameters:** Always lock `SlAtrForSizing = HardSlAtr` (`BollingerMeanReversion`) and `SlAtrMultiplier = HardSlAtr` (`DeepDipV2`) so the GA cannot cheat drawdown by shrinking position risk.
5. **SHA-256 Deduplication Cache:** Hash canonical parameter JSONs before every GA evaluation and neighbor test so identical parameter combinations are never simulated twice.

• Keep Individual JS Modules Under 140 Lines & Avoid Complex Nested Template Literals in Chat Output: Splitting into 6 modules (config.js, cache.js, runner.js, validation.js, orchestrator.js, aegis-master-pipeline.js) guarantees clean copy-paste without Markdown renderer truncation.

* cTrader .cbotset Encoding: cTrader Desktop saves .cbotset files as UTF-16 LE with BOM (FF FE). Always inspect the first two bytes in readCbotset() and decode as utf16le before calling JSON.parse().

• cTrader CLI Algo Host Tick-Data Memory Limit: Streaming >3–4 years of raw tick data (--data-mode=ticks) in a single ctrader-cli.exe backtest call causes the cTrader algo host process to crash mid-run (The algo host stopped unexpectedly). Splitting evaluation into 6 annual 1-year tick slices (2020–2026) eliminates algo host crashes while simultaneously providing multi-regime Walk-Forward validation.

• Local cTrader Exported Tick Data (t1 CSVs): Stored in C:\TheAegisProtocol\data\. Covers 2013-02-04 to 2026-12-31 (GBPUSD, EURUSD, USDJPY) and 2017-11-24 to 2026-12-31 (AUDUSD). Using local t1 tick CSVs eliminates broker server tick-download crashes and accelerates multi-run Genetic Algorithm optimization.

• Local Tick CSV Data Mode: ctrader-cli.exe requires --data-mode=tick-csv (for t1 tick CSV exports) or --data-mode=m1-csv (for 1-minute bar CSVs) when specifying --data-file=<path>.

• cTrader Export Cutoff Discovery: cTrader Desktop's manual tick exports (* t1 *.csv) stopped in late 2019 (2019-09-19 to 2019-12-12) despite filenames reading 20261231.
• cTrader Tick CSV Schema: Verified exact format: YYYY-MM-DD,HH:mm:ss.fff,Bid,Ask (comma-separated, no header row).
• Institutional Tick Pipeline (fetch-ticks.js): Uses dukascopy-node to generate clean, gap-free 2019-01-01 to 2026-12-30 tick CSVs in cTrader's native schema (AEGIS_<SYMBOL>_t1_20190101_20261230.csv).

• Max-Min Diversity Seeding + Sub-Space Partitioning: Upgrade generateSeedParameters() and writeOptParamsFile() to query ParameterRegistry before each GA pass, biasing seeds and sub-ranges toward unexplored regions of the parameter space so repeated --optimize runs progressively cover the full grid.

• ctrader-cli.exe Linear CSV Seek WaitTimeout: Passing an 8-year monolithic tick CSV (~240M rows) forces ctrader-cli.exe to linearly scan from 2019 on every single call, triggering Algo stop reason: WaitTimeout (~5.5 min) for windows starting in 2023+. Splitting into annual tick files (AEGIS_<SYM>_t1_<YEAR>.csv) cuts per-window runtime from >5 minutes to ~25 seconds with zero timeouts.

• ctrader-cli.exe CSV Boundary Rule: ctrader-cli.exe rejects a CSV with No historical data for the specified period if --start precedes the first tick timestamp or --end exceeds the last tick timestamp (such as Sunday Jan 1 or weekend Dec 31). Including Oct–Dec warmup ticks from the prior year and setting --start / --end on active weekday dates (Jan 2 to Dec 29/30) prevents boundary errors and warms up D1 indicators cleanly.

• Rule of Parameter Parsimony: Strategies with 5–7 independent parameters (DeepDipV2, TrendFollow V1, BollingerMeanReversion, Hedge) generalize across 7-year Walk-Forward windows; stacking 10+ filters (TrendFollowV4, DeepDipV3) induces trade starvation and OOS collapse.
• Match GetFitness Win-Rate Gates to Strategy Archetype: Mean-reversion bots naturally win 55–70% of trades; trend/breakout bots naturally win 35–45% of trades with larger R-multiples.
