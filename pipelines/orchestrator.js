const fs = require('fs');
const path = require('path');
const { ALGOS_DIR, VAULT_ROOT, INITIAL_BALANCE, getWalkForwardSchedule } = require('./config');
const { normalizeParameters, writeCbotset } = require('./cache');
const { runBacktest } = require('./runner');
const { MONTE_CARLO_SIMULATIONS, runRobustMonteCarlo, evaluateNeighborhoodStability, computeAegisScore } = require('./validation');

function ensureDirs(dirs) {
    dirs.forEach(d => { if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true }); });
}

function writeJsonAtomic(filePath, data) {
    const tmpPath = filePath + '.tmp';
    fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2));
    fs.renameSync(tmpPath, filePath);
}

function generateSeedParameters(targetCfg) {
    const seeded = { ...(targetCfg.fixedParams || {}) };
    for (const [paramName, spec] of Object.entries(targetCfg.paramGrid)) {
        const steps = Math.floor((spec.max - spec.min) / spec.step);
        const randomStep = Math.floor(Math.random() * (steps + 1));
        const val = spec.min + randomStep * spec.step;
        seeded[paramName] = spec.type === 'int' ? Math.round(val) : Number(val.toFixed(4));
    }
    return normalizeParameters(seeded, targetCfg);
}

function stitchWindowStats(windowResults) {
    const allPnLs = [];
    let totalTrades = 0, winningTrades = 0, netProfit = 0;
    let maxDDPct = 0, maxConsec = 0;
    let grossWin = 0, grossLoss = 0;

    for (const w of windowResults) {
        totalTrades += w.totalTrades;
        winningTrades += w.winningTrades;
        netProfit += w.netProfit;
        if (w.maxEquityDrawdownPercent > maxDDPct) maxDDPct = w.maxEquityDrawdownPercent;
        if (w.maxConsecutiveLosses > maxConsec) maxConsec = w.maxConsecutiveLosses;
        if (Array.isArray(w.tradePnLs)) {
            for (const p of w.tradePnLs) {
                allPnLs.push(p);
                if (p > 0) grossWin += p;
                else if (p < 0) grossLoss += Math.abs(p);
            }
        }
    }

    const profitFactor = grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : (grossWin > 0 ? 5.0 : 0);
    const winRate = totalTrades > 0 ? Number(((winningTrades / totalTrades) * 100).toFixed(2)) : 0;
    const roiPercent = Number(((netProfit / INITIAL_BALANCE) * 100).toFixed(2));
    const maxDDMoney = (maxDDPct / 100) * INITIAL_BALANCE;
    const recoveryFactor = maxDDMoney > 0 ? Number((netProfit / maxDDMoney).toFixed(2)) : (netProfit > 0 ? 5.0 : 0);
    const sharpes = windowResults.filter(w => w.totalTrades > 2).map(w => w.sharpeRatio);
    const avgSharpe = sharpes.length > 0 ? Number((sharpes.reduce((a, b) => a + b, 0) / sharpes.length).toFixed(4)) : 0;

    return {
        netProfit: Number(netProfit.toFixed(2)),
        roiPercent,
        totalTrades,
        winningTrades,
        winRate,
        profitFactor,
        maxEquityDrawdownPercent: Number(maxDDPct.toFixed(2)),
        maxConsecutiveLosses: maxConsec,
        recoveryFactor,
        sharpeRatio: avgSharpe,
        tradePnLs: allPnLs
    };
}

async function validateCandidateFull({ strategy, targetCfg, params, registry, label }) {
    const algoPath = path.join(ALGOS_DIR, `${strategy}.algo`);
    const vaultDir = path.join(VAULT_ROOT, strategy, targetCfg.symbol, targetCfg.timeframe);
    const workDir  = path.join(vaultDir, 'tmp');
    ensureDirs([vaultDir, workDir]);

    const schedule = getWalkForwardSchedule();
    const cleanParams = normalizeParameters(params, targetCfg);
    const paramHash = registry.hash(cleanParams);
    const existing = registry.get(cleanParams) || {};

    // Resume check: if full validation already finished before a crash, return cached record
    if (existing.status === 'AEGIS_APPROVED' || existing.status === 'REJECTED') {
        console.log(`[RESUME SKIP] ${strategy} (${paramHash}) already validated -> ${existing.status} (Score: ${existing.aegisScore?.total || 0}/100)`);
        return existing;
    }

    console.log('\n================================================================================');
    console.log('[AEGIS] ' + strategy + ' (' + targetCfg.symbol + ' ' + targetCfg.timeframe + ') | ' + label + ' | Hash: ' + paramHash);
    console.log('================================================================================');

    const tempSet = path.join(workDir, `cand_${paramHash}.cbotset`);
    writeCbotset(tempSet, targetCfg.symbol, targetCfg.timeframe, cleanParams);

    try {
        console.log('  [1/4] 7-Year Rolling Annual Tick Walk-Forward (2020 -> 2026)...');
        const savedWindows = existing.windowCache || {};
        const windowResults = [];
        let profitableWindows = 0;

        for (const win of schedule.rollingWindows) {
            let wEntry = savedWindows[win.name];
            if (wEntry) {
                console.log(`        [CACHED] ${win.name}: Profit=${wEntry.netProfit}, PF=${wEntry.profitFactor}, DD=${wEntry.maxEquityDrawdownPercent}%`);
            } else {
                const wStats = await runBacktest({
                    algoPath, cbotsetPath: tempSet, symbol: targetCfg.symbol, timeframe: targetCfg.timeframe,
                    tickCsv: `AEGIS_${targetCfg.symbol}_t1_${win.fileTag}.csv`,
                    startDate: win.start, endDate: win.end,
                    reportJsonPath: path.join(workDir, `${win.name}_${paramHash}.json`)
                });

                const winPassed = wStats.netProfit > 0 && wStats.profitFactor >= 1.15 && wStats.maxEquityDrawdownPercent <= 25;
                wEntry = { window: win.name, ...wStats, passed: winPassed };
                savedWindows[win.name] = wEntry;
                // Checkpoint window immediately to disk
                registry.upsert(cleanParams, { windowCache: savedWindows });
                console.log(`        ${winPassed ? 'PASS' : 'FAIL'} ${win.name}: Profit=${wStats.netProfit}, PF=${wStats.profitFactor}, DD=${wStats.maxEquityDrawdownPercent}%, Trades=${wStats.totalTrades}`);
            }
            if (wEntry.passed) profitableWindows++;
            windowResults.push(wEntry);
        }

        const fullStats = stitchWindowStats(windowResults);
        const oosWindows = windowResults.slice(-3);
        const oosStats = stitchWindowStats(oosWindows);

        const wfe = profitableWindows > 0 ? Number((profitableWindows / schedule.rollingWindows.length).toFixed(2)) : 0;
        const wfoPassed = profitableWindows >= 5 && wfe >= 0.70;
        const wfoSummary = { passed: wfoPassed, profitableWindows, totalWindows: schedule.rollingWindows.length, wfe, windowResults: windowResults.map(w => ({ ...w, tradePnLs: undefined })) };
        console.log(`        Stitched 7Y: Profit=${fullStats.netProfit} | PF=${fullStats.profitFactor} | MaxDD=${fullStats.maxEquityDrawdownPercent}% | Trades=${fullStats.totalTrades}`);
        console.log(`        Recent OOS:  Profit=${oosStats.netProfit} | PF=${oosStats.profitFactor} | MaxDD=${oosStats.maxEquityDrawdownPercent}% | Trades=${oosStats.totalTrades}`);

        console.log('  [2/4] Neighborhood Stability (+/- 1 Step on IS Window)...');
        const stability = await evaluateNeighborhoodStability({
            targetCfg, algoPath, baseParams: cleanParams, baseStats: oosStats, registry, workDir,
            period: schedule.isMain
        });
        console.log(`        Plateau: ${stability.profitableNeighbors}/${stability.totalNeighbors} profitable | Retention=${stability.avgRetention}% | Score=${stability.plateauScore}/100 -> ${stability.passed ? 'PASSED' : 'FAILED'}`);

        console.log(`  [3/4] Stationary Block-Bootstrap Monte Carlo (${MONTE_CARLO_SIMULATIONS} paths)...`);
        const mc = runRobustMonteCarlo(fullStats.tradePnLs, targetCfg.timeframe, targetCfg.riskProfile, MONTE_CARLO_SIMULATIONS);
        console.log(`        MC:   ProbProfit=${mc.probabilityProfit}% | P5=${mc.p5Profit} | DD95=${mc.maxDrawdownPercentile95}% | StressPF=${mc.stressPF} -> ${mc.passed ? 'PASSED' : 'FAILED'}`);

        const aegisScore = computeAegisScore({ oosStats, wfoSummary, stability, mc });
        const allGatesPassed = oosStats.netProfit > 0 && oosStats.profitFactor >= 1.25 && oosStats.maxEquityDrawdownPercent <= 22.0 && wfoPassed && stability.passed && mc.passed;

        const record = {
            label, paramHash, params: cleanParams,
            fullStats: { ...fullStats, tradePnLs: undefined },
            oosStats: { ...oosStats, tradePnLs: undefined },
            wfoSummary, stability, mc, aegisScore,
            windowCache: undefined, // Clear raw trade arrays after full validation completes
            status: allGatesPassed ? 'AEGIS_APPROVED' : 'REJECTED'
        };

        registry.upsert(cleanParams, record);
        console.log(`\n  >>> AEGIS SCORE: ${aegisScore.total}/100 | STATUS: ${record.status}`);
        return record;
    } finally {
        if (fs.existsSync(tempSet)) fs.unlinkSync(tempSet);
    }
}

module.exports = { ensureDirs, writeJsonAtomic, generateSeedParameters, validateCandidateFull };
