# Lessons Learned: TheAegisProtocol

1. **Modular Architecture & Chat Formatting:** Keep individual Node.js modules under ~140 lines (`config.js`, `cache.js`, `report-parser.js`, `runner.js`, `validation.js`, `orchestrator.js`, `aegis-master-pipeline.js`) so code blocks never truncate or corrupt during rendering.
2. **cTrader `.cbotset` Encoding:** cTrader Desktop exports `.cbotset` files in UTF-16 LE with BOM (`FF FE`). Always inspect the first two bytes in `readCbotset()` and decode `utf16le` before calling `JSON.parse()`.
3. **cTrader CLI CSV Flags & Boundaries:**
   - Local tick CSVs require `--data-mode=tick-csv --data-file=<path>` with no spaces in filenames, formatted as `YYYY-MM-DD,HH:mm:ss.fff,Bid,Ask` (no header).
   - Passing a monolithic 8-year CSV triggers linear seek `WaitTimeout` (~5.5 min) on later years. Split with stream backpressure (`drain`) into annual files (`2020–2026`) containing **90-day Oct–Dec prior-year warmup buffers**, and set `--start`/`--end` on active weekday trading dates (`Jan 2–4` to `Dec 29–30`).
4. **Crash-Resilient Atomic Checkpointing & Ownership:**
   - Write all state files (`registry.json`, `ga_state.json`, `BASELINE_BENCHMARK.json`) via `.tmp` + `fs.renameSync`.
   - Save per-window WFO results immediately and always salvage partial `ga_run_*` passes in `finally` before cleanup.
   - Never mutate `registry.json` externally while an active `aegis-master-pipeline.js` process holds it in RAM; run `promote-candidates.js` *after* the pipeline exits, then trigger `--optimize <Strategy> 0`.
5. **Unlimited Optimizer Runtime & Clean Progress Display:**
   - Never set a `setTimeout` kill switch on `ctrader-cli.exe optimize` (`timeoutMs = 0`) so multi-day GA or exhaustive grid sweeps never abort early.
   - Use `child_process.spawn` with `\r...\x1b[K` to render live `%` and `y mo w d h m s` ETA on a single terminal line without polluting `.log` files.
6. **Trade PnL Extraction & Per-Trade Sharpe Calibration:**
   - cTrader `--report-json` stores closed trade PnLs in `report.history.items[i].net`.
   - Because `equity.points` logs one point per closed trade (~25–35/yr on H4), multiplying per-trade Sharpe by `sqrt(252)` produces `0.50–0.75` for elite low-drawdown strategies (`PF > 2.5, DD < 3.5%`). Use `minSharpe = 0.45` and `netProfit > 75` for IS candidate harvesting.
7. **Strategy Parsimony & Parameter Coupling:**
   - Keep optimizable parameters focused (`5–7` orthogonal parameters); stacking 10+ filters (`TrendFollowV4`, `DeepDipV3`) induces trade starvation and OOS failure.
   - Lock `SlAtrForSizing = HardSlAtr` (`BollingerMeanReversion`) and `SlAtrMultiplier = HardSlAtr` (`DeepDipV2`) so the GA cannot game drawdown by shrinking position size.
   - Use Max-Min Euclidean diversity seeding + alternating unexplored sub-cube bounds so repeated GA sweeps progressively cover the full grid.
