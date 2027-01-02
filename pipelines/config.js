const path = require('path');

const AEGIS_ROOT      = String.raw`C:\TheAegisProtocol`;
const ALGOS_DIR       = path.join(AEGIS_ROOT, 'algos');
const BASELINES_DIR   = path.join(AEGIS_ROOT, 'baselines');
const DATA_DIR        = path.join(AEGIS_ROOT, 'data');
const CACHE_DIR       = path.join(AEGIS_ROOT, 'cache');
const VAULT_ROOT      = path.join(AEGIS_ROOT, 'Vault');
const PWD_FILE_PATH   = path.join(AEGIS_ROOT, 'pipelines', 'ctid_pwd.txt');

const CTRADER_CLI     = String.raw`C:\Users\MARIUS\AppData\Local\Spotware\cTrader\362be1be0d8dc2cb587c1c6753135785\ctrader-cli.exe`;
const ACCOUNT_ID      = '4012219';
const CTID            = 'oprea_marius@yahoo.com';
const INITIAL_BALANCE = 1000;

const PORTFOLIO_TARGETS = {
    BollingerMeanReversion: {
        symbol: 'GBPUSD',
        timeframe: 'H4',
        baselineFile: 'BollingerMeanReversion, GBPUSD h4.cbotset',
        tickCsv: 'AEGIS_GBPUSD_t1_IS_2019_2024H1.csv',
        riskProfile: 'CONSERVATIVE',
        fixedParams: { UseHtfFilter: true, HtfTimeFrame: 'D1', RiskPercent: 1.0 },
        coupledParams: { SlAtrForSizing: 'HardSlAtr' },
        paramGrid: {
            BbPeriod:      { type: 'int',   min: 14,   max: 36,   step: 2 },
            BbStdDev:      { type: 'float', min: 1.7,  max: 2.8,  step: 0.1 },
            MaxBBWidth:    { type: 'float', min: 0.03, max: 0.09, step: 0.005 },
            HtfMaPeriod:   { type: 'int',   min: 30,   max: 120,  step: 10 },
            RsiPeriod:     { type: 'int',   min: 8,    max: 18,   step: 2 },
            RsiOversold:   { type: 'int',   min: 25,   max: 45,   step: 5 },
            RsiOverbought: { type: 'int',   min: 55,   max: 75,   step: 5 },
            HardSlAtr:     { type: 'float', min: 2.0,  max: 5.5,  step: 0.5 },
            BreakevenAtr:  { type: 'float', min: 0.0,  max: 2.0,  step: 0.5 }
        }
    },
    DeepDipV2: {
        symbol: 'EURUSD',
        timeframe: 'H4',
        baselineFile: 'DeepDipV2, EURUSD h4.cbotset',
        tickCsv: 'AEGIS_EURUSD_t1_IS_2019_2024H1.csv',
        riskProfile: 'CONSERVATIVE',
        fixedParams: { RiskPercent: 1.0 },
        coupledParams: { SlAtrMultiplier: 'HardSlAtr' },
        paramGrid: {
            TrendSmaPeriod: { type: 'int',   min: 80,  max: 220,  step: 15 },
            ExitSmaPeriod:  { type: 'int',   min: 4,   max: 20,   step: 2 },
            RsiPeriod:      { type: 'int',   min: 2,   max: 10,   step: 1 },
            RsiOversold:    { type: 'int',   min: 10,  max: 25,   step: 3 },
            RsiOverbought:  { type: 'int',   min: 75,  max: 90,   step: 3 },
            AdxMax:         { type: 'int',   min: 20,  max: 45,   step: 5 },
            HardSlAtr:      { type: 'float', min: 5.0, max: 15.0, step: 1.0 }
        }
    },
    Hedge: {
        symbol: 'AUDUSD',
        timeframe: 'H1',
        baselineFile: 'Hedge, AUDUSD h1.cbotset',
        tickCsv: 'AEGIS_AUDUSD_t1_IS_2019_2024H1.csv',
        riskProfile: 'ULTRA_CONSERVATIVE',
        fixedParams: { RiskPercent: 1.0 },
        coupledParams: {},
        paramGrid: {
            BBPeriod:     { type: 'int',   min: 14,   max: 40,   step: 2 },
            BBDev:        { type: 'float', min: 2.0,  max: 3.5,  step: 0.1 },
            AdxThreshold: { type: 'int',   min: 18,   max: 36,   step: 3 },
            MaxBBWidth:   { type: 'float', min: 0.02, max: 0.08, step: 0.005 },
            InitialSlAtr: { type: 'float', min: 2.5,  max: 7.0,  step: 0.5 }
        }
    },
    TrendFollow: {
        symbol: 'USDJPY',
        timeframe: 'H4',
        baselineFile: 'TrendFollow, USDJPY h4.cbotset',
        tickCsv: 'AEGIS_USDJPY_t1_IS_2019_2024H1.csv',
        riskProfile: 'MODERATE_AGGRESSIVE',
        fixedParams: { UseHtfFilter: true, HtfTimeFrame: 'D1', MaType: 0, UseSlopeFilter: true, RiskPercent: 1.0 },
        coupledParams: {},
        paramGrid: {
            FastPeriod:          { type: 'int',   min: 10,  max: 35,  step: 3 },
            SlowPeriod:          { type: 'int',   min: 45,  max: 110, step: 5 },
            MaxDeviationAtr:     { type: 'float', min: 1.2, max: 3.0, step: 0.2 },
            TrailBufferAtr:      { type: 'float', min: 1.2, max: 3.2, step: 0.2 },
            BreakevenTriggerAtr: { type: 'float', min: 0.0, max: 2.5, step: 0.5 },
            InitialSlAtr:        { type: 'float', min: 2.0, max: 5.5, step: 0.5 }
        }
    }
};

const TIMEFRAME_CONFIG = {
    'H1': { minTradesIS: 80, minTradesOOS: 40, mcMinTrades: 80, maxDD: 20.0, minPF: 1.35, minSharpe: 0.45 },
    'H4': { minTradesIS: 45, minTradesOOS: 22, mcMinTrades: 35, maxDD: 22.0, minPF: 1.40, minSharpe: 0.45 },
    'D1': { minTradesIS: 25, minTradesOOS: 12, mcMinTrades: 25, maxDD: 22.0, minPF: 1.40, minSharpe: 0.45 }
};

function getWalkForwardSchedule() {
    return {
        isMain:  { start: '2019-07-08', end: '2024-06-28', fileTag: 'IS_2019_2024H1' },
        oosMain: { start: '2024-07-01', end: '2026-12-29' },
        rollingWindows: [
            { name: 'W1_2020_CovidVolatility', start: '2020-01-02', end: '2020-12-30', fileTag: '2020' },
            { name: 'W2_2021_ReflationRange',  start: '2021-01-04', end: '2021-12-30', fileTag: '2021' },
            { name: 'W3_2022_InflationShock',  start: '2022-01-03', end: '2022-12-30', fileTag: '2022' },
            { name: 'W4_2023_RateCycle',       start: '2023-01-02', end: '2023-12-29', fileTag: '2023' },
            { name: 'W5_2024_Consolidation',   start: '2024-01-02', end: '2024-12-30', fileTag: '2024' },
            { name: 'W6_2025_TrendTransition', start: '2025-01-02', end: '2025-12-30', fileTag: '2025' },
            { name: 'W7_2026_LiveRegime',      start: '2026-01-02', end: '2026-12-29', fileTag: '2026' }
        ]
    };
}

module.exports = {
    AEGIS_ROOT, ALGOS_DIR, BASELINES_DIR, DATA_DIR, CACHE_DIR, VAULT_ROOT, PWD_FILE_PATH,
    CTRADER_CLI, ACCOUNT_ID, CTID, INITIAL_BALANCE,
    PORTFOLIO_TARGETS, TIMEFRAME_CONFIG, getWalkForwardSchedule
};
