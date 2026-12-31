const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const {
    CTRADER_CLI, CTID, PWD_FILE_PATH, ACCOUNT_ID,
    INITIAL_BALANCE, TIMEFRAME_CONFIG, DATA_DIR
} = require('./config');
const { normalizeParameters, readCbotset } = require('./cache');

function formatCliDate(dateStr, isStart) {
    const [y, m, d] = dateStr.split('-');
    return `${d}/${m}/${y} ${isStart ? '00:00' : '23:59'}`;
}

function writeOptParamsFile(filePath, targetCfg) {
    const parameters = [];
    for (const [name, spec] of Object.entries(targetCfg.paramGrid)) {
        parameters.push({
            Name: name,
            Min: spec.min,
            Max: spec.max,
            Step: spec.step,
            Optimize: true
        });
    }
    fs.writeFileSync(filePath, JSON.stringify({ Parameters: parameters }, null, 2));
}

function runBacktest({ algoPath, cbotsetPath, symbol, timeframe, tickCsv, startDate, endDate, reportJsonPath }) {
    return new Promise((resolve, reject) => {
        const csvPath = path.join(DATA_DIR, tickCsv);
        const args = [
            'backtest', algoPath, cbotsetPath,
            `--start=${formatCliDate(startDate, true)}`,
            `--end=${formatCliDate(endDate, false)}`,
            `--ctid=${CTID}`,
            `--pwd-file=${PWD_FILE_PATH}`,
            `--account=${ACCOUNT_ID}`,
            `--symbol=${symbol}`,
            `--period=${timeframe}`,
            '--data-mode=tick-csv',
            `--data-file=${csvPath}`,
            `--balance=${INITIAL_BALANCE}`,
            '--commission-auto',
            `--report-json=${reportJsonPath}`,
            '--exit-on-stop'
        ];

        execFile(CTRADER_CLI, args, { windowsHide: true, maxBuffer: 50 * 1024 * 1024, timeout: 30 * 60 * 1000 }, (err, stdout, stderr) => {
            if (err) return reject(new Error(`CLI Backtest failed: ${err.message}\nSTDERR: ${stderr}\nSTDOUT: ${(stdout || '').slice(-400)}`));
            if (!fs.existsSync(reportJsonPath)) return reject(new Error(`Missing report JSON: ${reportJsonPath}`));
            try {
                const rawReport = JSON.parse(fs.readFileSync(reportJsonPath, 'utf8'));
                const parsed = parseCTraderReport(rawReport);
                fs.unlinkSync(reportJsonPath);
                resolve(parsed);
            } catch (e) {
                reject(e);
            }
        });
    });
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

    let consistencyScore = 0;
    if (equityPoints.length >= 3) {
        const y = equityPoints.map(p => p.balance);
        const n = y.length;
        const sumX = (n * (n - 1)) / 2;
        const sumY = y.reduce((a, b) => a + b, 0);
        const sumXY = y.reduce((a, b, i) => a + i * b, 0);
        const sumX2 = (n * (n - 1) * (2 * n - 1)) / 6;
        const sumY2 = y.reduce((a, b) => a + b * b, 0);
        const num = n * sumXY - sumX * sumY;
        const den = Math.sqrt((n * sumX2 - sumX * sumX) * (n * sumY2 - sumY * sumY));
        consistencyScore = den > 0 ? Number(Math.max(0, Math.pow(num / den, 2)).toFixed(4)) : 0;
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
        consistencyScore,
        tradePnLs: extractTradePnLsFromReport(data, totalTrades)
    };
}

function extractTradePnLsFromReport(report, expectedTrades) {
    const fields = ['netProfit', 'profit', 'grossProfit', 'pnl'];
    const found = [];
    (function walk(node, depth) {
        if (depth > 6 || !node || typeof node !== 'object') return;
        if (Array.isArray(node)) {
            if (node.length >= 5 && node.every(x => x && typeof x === 'object' && !Array.isArray(x))) {
                for (const f of fields) {
                    if (node.every(x => typeof x[f] === 'number' && isFinite(x[f]))) {
                        found.push({ list: node.map(x => x[f]), len: node.length });
                        break;
                    }
                }
            }
            node.forEach(x => walk(x, depth + 1));
        } else {
            Object.values(node).forEach(x => walk(x, depth + 1));
        }
    })(report, 0);

    if (found.length === 0) return [];
    found.sort((a, b) => Math.abs(a.len - expectedTrades) - Math.abs(b.len - expectedTrades));
    const best = found[0];
    if (expectedTrades && Math.abs(best.len - expectedTrades) > Math.max(2, expectedTrades * 0.15)) return [];
    return best.list;
}

function runGeneticOptimizationPass({ algoPath, seedCbotset, optParamsPath, symbol, timeframe, tickCsv, startDate, endDate, optOutputDir }) {
    return new Promise((resolve, reject) => {
        const csvPath = path.join(DATA_DIR, tickCsv);
        const args = [
            'optimize', algoPath, seedCbotset,
            `--params=${optParamsPath}`,
            `--start=${formatCliDate(startDate, true)}`,
            `--end=${formatCliDate(endDate, false)}`,
            `--ctid=${CTID}`,
            `--pwd-file=${PWD_FILE_PATH}`,
            `--account=${ACCOUNT_ID}`,
            `--symbol=${symbol}`,
            `--timeframe=${timeframe}`,
            '--data-mode=tick-csv',
            `--data-file=${csvPath}`,
            `--balance=${INITIAL_BALANCE}`,
            '--commission-auto',
            '--method=genetic',
            '--fitness',
            '--skip-empty-passes',
            `--passes-dir=${optOutputDir}`,
            '--exit-on-stop'
        ];

        execFile(CTRADER_CLI, args, { windowsHide: true, maxBuffer: 50 * 1024 * 1024, timeout: 4 * 60 * 60 * 1000 }, (err, stdout, stderr) => {
            if (err) return reject(new Error(`GA Optimization failed: ${err.message}\nSTDERR: ${stderr}\nSTDOUT: ${(stdout || '').slice(-400)}`));
            resolve();
        });
    });
}

function harvestOptimizationPasses(optOutputDir, targetCfg, registry) {
    const harvested = [];
    if (!fs.existsSync(optOutputDir)) return harvested;

    const subdirs = fs.readdirSync(optOutputDir, { withFileTypes: true }).filter(d => d.isDirectory());
    for (const dir of subdirs) {
        const passDir = path.join(optOutputDir, dir.name);
        const paramFile = path.join(passDir, 'parameters.cbotset');
        const reportFile = path.join(passDir, 'report.html');
        if (!fs.existsSync(paramFile) || !fs.existsSync(reportFile)) continue;

        try {
            const cleanParams = normalizeParameters(readCbotset(paramFile), targetCfg);
            if (registry.has(cleanParams)) continue;

            const html = fs.readFileSync(reportFile, 'utf8');
            const match = html.match(/<script type="application\/json" id="backtesting-report">([\s\S]*?)<\/script>/);
            if (!match) continue;

            const isStats = parseCTraderReport(JSON.parse(match[1].trim()));
            const tfCfg = TIMEFRAME_CONFIG[targetCfg.timeframe] || TIMEFRAME_CONFIG.H4;

            const isViable = isStats.netProfit > 150 &&
                isStats.totalTrades >= tfCfg.minTradesIS &&
                isStats.profitFactor >= tfCfg.minPF &&
                isStats.maxEquityDrawdownPercent <= tfCfg.maxDD &&
                isStats.sharpeRatio >= tfCfg.minSharpe;

            registry.upsert(cleanParams, {
                isStats: { ...isStats, tradePnLs: undefined },
                status: isViable ? 'IS_CANDIDATE' : 'REJECTED_IS',
                source: 'GA_DISCOVERY'
            });

            if (isViable) harvested.push({ params: cleanParams, isStats });
        } catch (e) { /* skip malformed */ }
    }

    harvested.sort((a, b) => {
        const sA = (a.isStats.profitFactor * Math.max(0.1, a.isStats.sharpeRatio)) / Math.max(1, a.isStats.maxEquityDrawdownPercent);
        const sB = (b.isStats.profitFactor * Math.max(0.1, b.isStats.sharpeRatio)) / Math.max(1, b.isStats.maxEquityDrawdownPercent);
        return sB - sA;
    });
    return harvested;
}

module.exports = { writeOptParamsFile, runBacktest, parseCTraderReport, runGeneticOptimizationPass, harvestOptimizationPasses };
