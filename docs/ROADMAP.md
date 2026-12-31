# Project Roadmap: TheAegisProtocol

## Phase 1: Setup & Reference Baselines (Current)
- [x] Establish `C:\TheAegisProtocol\` directory structure and copy `.algo`, `.cbotset`, `.cs`, and `ctid_pwd.txt`.
- [x] Audit `pipeline.js`, `new_pipeline.js`, `.cbotset` schemas, and C# `[Parameter]` bounds.
- [ ] Run `node aegis-master-pipeline.js --baseline-all` to execute tick-data reference backtests for all 4 live `.cbotset` files and record benchmark scores in `MEMORY.md`.

## Phase 2: Multi-Run GA + Rolling WFO + Stationary Bootstrap MC
- [ ] **Target 1:** `BollingerMeanReversion` (`GBPUSD`, `H4`) — 4 GA passes -> WFO -> Neighborhood Stability -> Bootstrap MC -> Export `AEGIS_BollingerMeanReversion_GBPUSD_H4.cbotset`
- [ ] **Target 2:** `DeepDipV2` (`EURUSD`, `H4`) — 4 GA passes -> WFO -> Neighborhood Stability -> Bootstrap MC -> Export `AEGIS_DeepDipV2_EURUSD_H4.cbotset`
- [ ] **Target 3:** `Hedge` (`AUDUSD`, `H1`) — 4 GA passes -> WFO -> Neighborhood Stability -> Bootstrap MC -> Export `AEGIS_Hedge_AUDUSD_H1.cbotset`
- [ ] **Target 4:** `TrendFollow` (`USDJPY`, `H4`) — 4 GA passes -> WFO -> Neighborhood Stability -> Bootstrap MC -> Export `AEGIS_TrendFollow_USDJPY_H4.cbotset`

## Phase 3: Portfolio Verification
- [ ] Compare all 4 Aegis-validated `.cbotset` files head-to-head against legacy live baselines.
- [ ] Verify combined correlation and max concurrent drawdown on IC Markets account `4012219`.

• Max-Min Diversity Seeding + Sub-Space Partitioning: Upgrade generateSeedParameters() and writeOptParamsFile() to query ParameterRegistry before each GA pass, biasing seeds and sub-ranges toward unexplored regions of the parameter space so repeated --optimize runs progressively cover the full grid.
