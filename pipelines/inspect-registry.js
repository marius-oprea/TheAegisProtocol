const fs = require('fs');
const path = require('path');
const { CACHE_DIR, PORTFOLIO_TARGETS, TIMEFRAME_CONFIG } = require('./config');

const strategy = process.argv[2] || 'DeepDipV2';
const targetCfg = PORTFOLIO_TARGETS[strategy];
const tfCfg = TIMEFRAME_CONFIG[targetCfg.timeframe];
const regPath = path.join(CACHE_DIR, `${strategy}_${targetCfg.symbol}_${targetCfg.timeframe}_registry.json`);

const records = Object.values(JSON.parse(fs.readFileSync(regPath, 'utf8'))).filter(r => r.isStats);
console.log(`\n=== REGISTRY DIAGNOSTIC: ${strategy} (${records.length} GA-evaluated sets) ===`);

let passProfit = 0, passTrades = 0, passPF = 0, passDD = 0, passSharpe = 0;
for (const r of records) {
    const s = r.isStats;
    if (s.netProfit > 75) passProfit++;
    if (s.totalTrades >= tfCfg.minTradesIS) passTrades++;
    if (s.profitFactor >= tfCfg.minPF) passPF++;
    if (s.maxEquityDrawdownPercent <= tfCfg.maxDD) passDD++;
    if (s.sharpeRatio >= tfCfg.minSharpe) passSharpe++;
}

console.log(`Filter Breakdown (out of ${records.length}):`);
console.log(`  NetProfit > $75:       ${passProfit} (${((passProfit/records.length)*100).toFixed(1)}%)`);
console.log(`  Trades >= ${tfCfg.minTradesIS}:          ${passTrades} (${((passTrades/records.length)*100).toFixed(1)}%)`);
console.log(`  ProfitFactor >= ${tfCfg.minPF}:  ${passPF} (${((passPF/records.length)*100).toFixed(1)}%)`);
console.log(`  MaxDD <= ${tfCfg.maxDD}%:        ${passDD} (${((passDD/records.length)*100).toFixed(1)}%)`);
console.log(`  Sharpe >= ${tfCfg.minSharpe}:        ${passSharpe} (${((passSharpe/records.length)*100).toFixed(1)}%)`);

const profitable = records.filter(r => r.isStats.netProfit > 0 && r.isStats.totalTrades >= 30);
profitable.sort((a, b) => {
    const scoreA = (a.isStats.netProfit / Math.max(0.5, a.isStats.maxEquityDrawdownPercent)) * a.isStats.profitFactor;
    const scoreB = (b.isStats.netProfit / Math.max(0.5, b.isStats.maxEquityDrawdownPercent)) * b.isStats.profitFactor;
    return scoreB - scoreA;
});

console.log(`\nTop 10 Combinations by (Return/DD * PF):`);
profitable.slice(0, 10).forEach((r, i) => {
    const s = r.isStats;
    console.log(`  #${i+1} [${r.paramHash}] Profit=$${s.netProfit} | PF=${s.profitFactor} | DD=${s.maxEquityDrawdownPercent}% | Sharpe=${s.sharpeRatio} | Trades=${s.totalTrades} | WR=${s.winRate}%`);
});
