# Project Roadmap: TheAegisProtocol

## Phase 1: Infrastructure, Tick Data & Reference Baselines (Completed)
- [x] Establish `C:\TheAegisProtocol\` modular architecture (`config.js`, `cache.js`, `report-parser.js`, `runner.js`, `validation.js`, `orchestrator.js`, `aegis-master-pipeline.js`, `inspect-registry.js`, `promote-candidates.js`).
- [x] Fetch 96 months (2019–2026) of Dukascopy tick data (`GBPUSD`, `EURUSD`, `AUDUSD`, `USDJPY`) and slice into 90-day warmup-buffered annual (`2020`–`2026`) + `IS_2019_2024H1` CSVs (36 verified files in `data\`).
- [x] Execute Phase 1 Reference Baseline Benchmarks (`--baseline-all`) across all 4 legacy live `.cbotset` configurations and record results in `MEMORY.md`.
- [x] Audit all 21 C# strategy files (`4` active + `17` variants) and document structural rules in `LESSONS_LEARNED.md`.

## Phase 2: Multi-Run GA & Deep Validation (In Progress)
- [ ] **Strategy 1 — `DeepDipV2` (`EURUSD H4`)** *(Active)*:
  - [x] Run 4 Diversity-Guided GA sweeps (`1,519+` unique sets evaluated and cached).
  - [ ] Run `node promote-candidates.js DeepDipV2` once GA Run 4 exits.
  - [ ] Run `node aegis-master-pipeline.js --optimize DeepDipV2 0` to deep-validate Top 12 finalists (7-Year WFO, Pure 2025–2026 OOS, ±1 Step Stability, 1,000-Path Bootstrap MC) and export `AEGIS_APPROVED` `.cbotset` winners.
- [ ] **Strategy 2 — `TrendFollow` (`USDJPY H4`)**:
  - [ ] Run `node aegis-master-pipeline.js --optimize TrendFollow 4` -> validate & export winners.
- [ ] **Strategy 3 — `BollingerMeanReversion` (`GBPUSD H4`)**:
  - [ ] Optional: Add `AdxMax` (`20–35`) regime filter in `BollingerMeanReversion.cs` to block trend-fading losses seen in 2025–2026, then run `node aegis-master-pipeline.js --optimize BollingerMeanReversion 4`.
- [ ] **Strategy 4 — `Hedge` (`AUDUSD H1`)**:
  - [ ] Verify `GetFitness()` is compiled into `Hedge.algo`, then run `node aegis-master-pipeline.js --optimize Hedge 4`.

## Phase 3: Uncorrelated Metals Expansion & Portfolio Deployment
- [ ] Fix the `Bars.HighPrices.Skip(...)` lookback bug in `VolatilityRangeExpansion.cs` and test on `XAUUSD H4` as a 5th uncorrelated metals edge.
- [ ] Compare all Aegis-approved `.cbotset` files head-to-head against legacy live baselines and verify combined drawdown correlation on IC Markets Account `4012219`.
