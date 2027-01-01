const { INITIAL_BALANCE } = require('./config');

function extractTradePnLsFromReport(report) {
    if (report && report.history && Array.isArray(report.history.items)) {
        return report.history.items
            .map(row => (typeof row.net === 'number' ? row.net : Number(row.net)))
            .filter(v => Number.isFinite(v));
    }
    return [];
}

function parseCTraderReport(data) {
    const stats = data.tradeStatistics || {};
    const equity = data.equity || {};
    const equityPoints = Array.isArray(equity.points) ? equity.points : [];

    const totalTrades     = stats.totalTrades?.all || 0;
    const winningTrades   = stats.winningTrades?.all || 0;
    const netProfit       = stats.netProfit?.all || 0;
    const profitFactor    = stats.profitFactor?.all || 0;
    const maxDDPct        = equity.maxEquityDrawdownPercent || 0;
    const maxDDMoney      = (maxDDPct / 100) * INITIAL_BALANCE;
    const maxConsecLosses = stats.maxConsecutiveLosingTrades?.all || 0;
    const winRate         = totalTrades > 0 ? Number(((winningTrades / totalTrades) * 100).toFixed(2)) : 0;
    const roiPercent      = Number(((netProfit / INITIAL_BALANCE) * 100).toFixed(2));
    const recoveryFactor  = maxDDMoney > 0 ? Number((netProfit / maxDDMoney).toFixed(2)) : (netProfit > 0 ? 5.0 : 0);

    let sharpeRatio = 0;
    if (equityPoints.length > 2) {
        const returns = [];
        for (let i = 1; i < equityPoints.length; i++) {
            const prev = equityPoints[i - 1].balance;
            const curr = equityPoints[i].balance;
            if (prev > 0) returns.push((curr - prev) / prev);
        }
        if (returns.length > 1) {
            const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
            const variance = returns.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / returns.length;
            const stdDev = Math.sqrt(variance);
            if (stdDev > 0) sharpeRatio = Number(((mean / stdDev) * Math.sqrt(252)).toFixed(4));
        }
    }

    return {
        netProfit: Number(netProfit.toFixed(2)),
        roiPercent,
        totalTrades,
        winningTrades,
        winRate,
        profitFactor: Number(profitFactor.toFixed(2)),
        maxEquityDrawdownPercent: Number(maxDDPct.toFixed(2)),
        maxConsecutiveLosses: maxConsecLosses,
        recoveryFactor,
        sharpeRatio,
        tradePnLs: extractTradePnLsFromReport(data)
    };
}

module.exports = { parseCTraderReport };
