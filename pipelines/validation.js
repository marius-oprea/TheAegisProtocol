const fs = require('fs');
const path = require('path');
const { INITIAL_BALANCE, TIMEFRAME_CONFIG } = require('./config');
const { normalizeParameters, writeCbotset } = require('./cache');
const { runBacktest } = require('./runner');

const MONTE_CARLO_SIMULATIONS = 1000;
const MC_ROBUST = {
    probMargin: 0.03,
    minProbFloor: 0.88,
    skipRate: 0.10,
    dropTopWinnersPct: 0.05,
    winHaircut: 0.10,
    lossPenalty: 0.10,
    ruinLevel: 0.50
};

function percentile(sortedAsc, p) {
    if (sortedAsc.length === 0) return 0;
    const idx = Math.min(sortedAsc.length - 1, Math.max(0, Math.ceil((p / 100) * sortedAsc.length) - 1));
    return sortedAsc[idx];
}

function runRobustMonteCarlo(trades, timeframe, riskProfile, simulationCount = MONTE_CARLO_SIMULATIONS) {
    const tfCfg = TIMEFRAME_CONFIG[timeframe] || TIMEFRAME_CONFIG.H4;
    const n = trades.length;

    if (n < tfCfg.mcMinTrades) {
        return { passed: false, reason: `Insufficient trades (${n} < ${tfCfg.mcMinTrades})`, probabilityProfit: 0, maxDrawdownPercentile95: 100, p5Profit: -1000, ruinProbability: 100 };
    }

    const profileProb = riskProfile === 'ULTRA_CONSERVATIVE' ? 0.95 : riskProfile === 'CONSERVATIVE' ? 0.93 : 0.90;
    const profitProbThreshold = Math.max(MC_ROBUST.minProbFloor, profileProb - MC_ROBUST.probMargin);
    const ddThreshold = riskProfile === 'ULTRA_CONSERVATIVE' ? 22 : riskProfile === 'CONSERVATIVE' ? 28 : 35;

    const meanBlock = Math.max(2, Math.round(Math.sqrt(n)));
    const pNewBlock = 1 / meanBlock;
    const maxAllowedStreak = Math.ceil(Math.sqrt(n)) + 2;

    const finals = [];
    const dds = [];
    let positive = 0, ruined = 0, streakViolations = 0;

    for (let s = 0; s < simulationCount; s++) {
        let balance = INITIAL_BALANCE, peak = INITIAL_BALANCE, minBal = INITIAL_BALANCE;
        let maxDD = 0, streak = 0, maxStreak = 0;
        let idx = Math.floor(Math.random() * n);

        for (let i = 0; i < n; i++) {
            if (i > 0 && Math.random() < pNewBlock) idx = Math.floor(Math.random() * n);
            else if (i > 0) idx = (idx + 1) % n;

            if (Math.random() < MC_ROBUST.skipRate) continue;

            const pnl = trades[idx];
            if (pnl < 0) { streak++; if (streak > maxStreak) maxStreak = streak; }
            else if (pnl > 0) { streak = 0; }

            balance += pnl;
            if (balance > peak) peak = balance;
            if (balance < minBal) minBal = balance;
            const dd = peak > 0 ? ((peak - balance) / peak) * 100 : 100;
            if (dd > maxDD) maxDD = Math.min(100, dd);
        }

        finals.push(balance);
        dds.push(maxDD);
        if (balance > INITIAL_BALANCE) positive++;
        if (minBal <= INITIAL_BALANCE * MC_ROBUST.ruinLevel) ruined++;
        if (maxStreak > maxAllowedStreak) streakViolations++;
    }

    finals.sort((a, b) => a - b);
    dds.sort((a, b) => a - b);

    const probabilityProfit = Number(((positive / simulationCount) * 100).toFixed(2));
    const p5Profit = Number((percentile(finals, 5) - INITIAL_BALANCE).toFixed(2));
    const medianProfit = Number((percentile(finals, 50) - INITIAL_BALANCE).toFixed(2));
    const dd95 = Number(percentile(dds, 95).toFixed(2));
    const ruinProbability = Number(((ruined / simulationCount) * 100).toFixed(2));

    const winnersDesc = trades.filter(t => t > 0).sort((a, b) => b - a);
    const dropCount = Math.max(1, Math.ceil(n * MC_ROBUST.dropTopWinnersPct));
    const removedProfit = winnersDesc.slice(0, dropCount).reduce((a, b) => a + b, 0);
    const netAfterDrop = Number((trades.reduce((a, b) => a + b, 0) - removedProfit).toFixed(2));

    const stressed = trades.map(t => t > 0 ? t * (1 - MC_ROBUST.winHaircut) : t * (1 + MC_ROBUST.lossPenalty));
    const stressNet = Number(stressed.reduce((a, b) => a + b, 0).toFixed(2));
    const gw = stressed.filter(t => t > 0).reduce((a, b) => a + b, 0);
    const gl = Math.abs(stressed.filter(t => t < 0).reduce((a, b) => a + b, 0));
    const stressPF = gl > 0 ? Number((gw / gl).toFixed(2)) : 99;

    const checks = {
        profit: (probabilityProfit / 100) >= profitProbThreshold,
        drawdown: dd95 <= ddThreshold,
        ruin: ruinProbability <= 1.0,
        streak: (streakViolations / simulationCount) <= 0.12,
        dropWinners: netAfterDrop > 0,
        costStress: stressNet > 0 && stressPF >= 1.05
    };

    const passed = Object.values(checks).every(Boolean);
    const reason = passed ? 'PASSED' : 'FAILED: ' + Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k).join(', ');
    return { passed, reason, probabilityProfit, p5Profit, medianProfit, maxDrawdownPercentile95: dd95, ruinProbability, netAfterDrop, stressNet, stressPF, checks };
}

function generateNeighbors(baseParams, targetCfg) {
    const neighbors = [];
    for (const [paramName, spec] of Object.entries(targetCfg.paramGrid)) {
        const currentVal = baseParams[paramName];
        if (currentVal === undefined) continue;
        for (const dir of [-1, 1]) {
            let nextVal = currentVal + dir * spec.step;
            if (nextVal < spec.min || nextVal > spec.max) continue;
            nextVal = spec.type === 'int' ? Math.round(nextVal) : Number(nextVal.toFixed(4));
            if (nextVal === currentVal) continue;
            neighbors.push({
                mutatedParam: `${paramName} (${currentVal} -> ${nextVal})`,
                params: normalizeParameters({ ...baseParams, [paramName]: nextVal }, targetCfg)
            });
        }
    }
    return neighbors;
}

async function evaluateNeighborhoodStability({ targetCfg, algoPath, baseParams, baseStats, registry, workDir, period }) {
    const neighbors = generateNeighbors(baseParams, targetCfg);
    if (neighbors.length === 0) return { passed: true, plateauScore: 100, profitableNeighbors: 0, totalNeighbors: 0, avgRetention: 100 };

    let profitableNeighbors = 0;
    let totalProfitRatio = 0;

    for (let i = 0; i < neighbors.length; i++) {
        const nb = neighbors[i];
        let stats = registry.get(nb.params)?.fullStats;
        if (!stats) {
            const tempSet = path.join(workDir, `nb_${Date.now()}_${i}.cbotset`);
            const tempRep = path.join(workDir, `nb_${Date.now()}_${i}.json`);
            writeCbotset(tempSet, targetCfg.symbol, targetCfg.timeframe, nb.params);
            try {
                stats = await runBacktest({
                    algoPath, cbotsetPath: tempSet, symbol: targetCfg.symbol, timeframe: targetCfg.timeframe,
                    tickCsv: 'AEGIS_' + targetCfg.symbol + '_t1_IS_2019_2024H1.csv', startDate: period.start, endDate: period.end, reportJsonPath: tempRep
                });
                registry.upsert(nb.params, { fullStats: { ...stats, tradePnLs: undefined }, source: 'NEIGHBOR_CHECK' });
            } finally {
                if (fs.existsSync(tempSet)) fs.unlinkSync(tempSet);
            }
        }
        if (stats.netProfit > 0 && stats.profitFactor >= 1.15) profitableNeighbors++;
        const ratio = baseStats.netProfit > 0 ? Math.max(0, Math.min(1.5, stats.netProfit / baseStats.netProfit)) : 0;
        totalProfitRatio += ratio;
    }

    const passRatio = profitableNeighbors / neighbors.length;
    const avgRetention = totalProfitRatio / neighbors.length;
    const plateauScore = Number(((passRatio * 60) + (Math.min(1, avgRetention) * 40)).toFixed(1));
    return {
        passed: passRatio >= 0.75 && avgRetention >= 0.65,
        plateauScore,
        profitableNeighbors,
        totalNeighbors: neighbors.length,
        avgRetention: Number((avgRetention * 100).toFixed(1))
    };
}

function computeAegisScore({ oosStats, wfoSummary, stability, mc }) {
    const wfoPct = wfoSummary.profitableWindows / wfoSummary.totalWindows;
    const wfeScore = Math.min(1, Math.max(0, wfoSummary.wfe / 0.80));
    const wfo = Math.round((wfoPct * 18) + (wfeScore * 12));

    const mcProbPts = Math.max(0, ((mc.probabilityProfit - 80) / 20)) * 20;
    const mcDDPts = Math.max(0, ((30 - mc.maxDrawdownPercentile95) / 22)) * 10;
    const mcPts = Math.round(Math.min(30, mcProbPts + mcDDPts));

    const stabPts = Math.round((stability.plateauScore / 100) * 20);

    const sharpePts = Math.min(10, Math.max(0, (oosStats.sharpeRatio / 2.0) * 10));
    const ddPts = Math.min(10, Math.max(0, ((25 - oosStats.maxEquityDrawdownPercent) / 18) * 10));
    const riskAdjusted = Math.round(sharpePts + ddPts);

    const total = Math.min(100, Math.max(0, wfo + mcPts + stabPts + riskAdjusted));
    return { total, breakdown: { wfo, mc: mcPts, stability: stabPts, riskAdjusted } };
}

module.exports = { MONTE_CARLO_SIMULATIONS, runRobustMonteCarlo, evaluateNeighborhoodStability, computeAegisScore };
