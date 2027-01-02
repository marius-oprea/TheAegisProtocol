const fs = require('fs');
const path = require('path');
const { CACHE_DIR, PORTFOLIO_TARGETS, TIMEFRAME_CONFIG } = require('./config');

const strategy = process.argv[2] || 'DeepDipV2';
const targetCfg = PORTFOLIO_TARGETS[strategy];
const tfCfg = TIMEFRAME_CONFIG[targetCfg.timeframe];
const regPath = path.join(CACHE_DIR, `${strategy}_${targetCfg.symbol}_${targetCfg.timeframe}_registry.json`);

const records = JSON.parse(fs.readFileSync(regPath, 'utf8'));
let promoted = 0;

for (const rec of Object.values(records)) {
    const s = rec.isStats;
    if (!s || rec.status === 'AEGIS_APPROVED' || rec.status === 'REJECTED') continue;
    const isViable = s.netProfit > 75 &&
        s.totalTrades >= tfCfg.minTradesIS &&
        s.profitFactor >= tfCfg.minPF &&
        s.maxEquityDrawdownPercent <= tfCfg.maxDD &&
        s.sharpeRatio >= tfCfg.minSharpe;
    if (isViable) {
        rec.status = 'IS_CANDIDATE';
        promoted++;
    }
}

fs.writeFileSync(regPath, JSON.stringify(records, null, 2));
console.log(`[PROMOTED] ${promoted} candidates marked IS_CANDIDATE in ${path.basename(regPath)}`);
