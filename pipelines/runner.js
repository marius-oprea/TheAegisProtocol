const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { CTRADER_CLI, CTID, PWD_FILE_PATH, ACCOUNT_ID, INITIAL_BALANCE, TIMEFRAME_CONFIG, DATA_DIR } = require('./config');
const { normalizeParameters, readCbotset } = require('./cache');
const { parseCTraderReport } = require('./report-parser');

function startSpinner(label) {
    const frames = ['|', '/', '-', '\\'];
    let idx = 0;
    const startTime = Date.now();
    const timer = setInterval(() => {
        const sec = Math.floor((Date.now() - startTime) / 1000);
        const mm = String(Math.floor(sec / 60)).padStart(2, '0');
        const ss = String(sec % 60).padStart(2, '0');
        process.stdout.write(`\r  [${frames[idx++ % frames.length]}] ${label} (${mm}:${ss})   `);
    }, 500);
    return () => {
        clearInterval(timer);
        process.stdout.write('\r\x1b[K');
    };
}

function formatCliDate(dateStr, isStart) {
    const [y, m, d] = dateStr.split('-');
    return `${d}/${m}/${y} ${isStart ? '00:00' : '23:59'}`;
}

function writeOptParamsFile(filePath, targetCfg) {
    const parameters = Object.entries(targetCfg.paramGrid).map(([name, spec]) => ({
        Name: name, Min: spec.min, Max: spec.max, Step: spec.step, Optimize: true
    }));
    fs.writeFileSync(filePath, JSON.stringify({ Parameters: parameters }, null, 2));
}

function runBacktest({ algoPath, cbotsetPath, symbol, timeframe, tickCsv, startDate, endDate, reportJsonPath }) {
    return new Promise((resolve, reject) => {
        const csvPath = path.join(DATA_DIR, tickCsv);
        const args = [
            'backtest', algoPath, cbotsetPath,
            `--start=${formatCliDate(startDate, true)}`, `--end=${formatCliDate(endDate, false)}`,
            `--ctid=${CTID}`, `--pwd-file=${PWD_FILE_PATH}`, `--account=${ACCOUNT_ID}`,
            `--symbol=${symbol}`, `--period=${timeframe}`, '--data-mode=tick-csv', `--data-file=${csvPath}`,
            `--balance=${INITIAL_BALANCE}`, '--commission-auto', `--report-json=${reportJsonPath}`, '--exit-on-stop'
        ];
        const stopSpinner = startSpinner(`Backtesting ${symbol} ${timeframe} [${startDate} -> ${endDate}]`);
        execFile(CTRADER_CLI, args, { windowsHide: true, maxBuffer: 50 * 1024 * 1024, timeout: 30 * 60 * 1000 }, (err, stdout, stderr) => {
            stopSpinner();
            if (err) return reject(new Error(`CLI Backtest failed: ${err.message}\nSTDERR: ${stderr}\nSTDOUT: ${(stdout || '').slice(-400)}`));
            if (!fs.existsSync(reportJsonPath)) return reject(new Error(`Missing report JSON: ${reportJsonPath}`));
            try {
                const parsed = parseCTraderReport(JSON.parse(fs.readFileSync(reportJsonPath, 'utf8')));
                fs.unlinkSync(reportJsonPath);
                resolve(parsed);
            } catch (e) { reject(e); }
        });
    });
}

function runGeneticOptimizationPass({ algoPath, seedCbotset, optParamsPath, symbol, timeframe, tickCsv, startDate, endDate, optOutputDir }) {
    return new Promise((resolve, reject) => {
        const csvPath = path.join(DATA_DIR, tickCsv);
        const args = [
            'optimize', algoPath, seedCbotset, `--params=${optParamsPath}`,
            `--start=${formatCliDate(startDate, true)}`, `--end=${formatCliDate(endDate, false)}`,
            `--ctid=${CTID}`, `--pwd-file=${PWD_FILE_PATH}`, `--account=${ACCOUNT_ID}`,
            `--symbol=${symbol}`, `--timeframe=${timeframe}`, '--data-mode=tick-csv', `--data-file=${csvPath}`,
            `--balance=${INITIAL_BALANCE}`, '--commission-auto', '--method=genetic', '--fitness', '--skip-empty-passes',
            `--passes-dir=${optOutputDir}`, '--exit-on-stop'
        ];
        const stopSpinner = startSpinner(`GA Optimizing ${symbol} ${timeframe} [${startDate} -> ${endDate}]`);
        execFile(CTRADER_CLI, args, { windowsHide: true, maxBuffer: 50 * 1024 * 1024, timeout: 4 * 60 * 60 * 1000 }, (err, stdout, stderr) => {
            stopSpinner();
            if (err) return reject(new Error(`GA Optimization failed: ${err.message}\nSTDERR: ${stderr}\nSTDOUT: ${(stdout || '').slice(-400)}`));
            resolve();
        });
    });
}

function harvestOptimizationPasses(optOutputDir, targetCfg, registry) {
    const harvested = [];
    if (!fs.existsSync(optOutputDir)) return harvested;
    for (const dir of fs.readdirSync(optOutputDir, { withFileTypes: true }).filter(d => d.isDirectory())) {
        const passDir = path.join(optOutputDir, dir.name);
        const paramFile = path.join(passDir, 'parameters.cbotset');
        const reportFile = path.join(passDir, 'report.html');
        if (!fs.existsSync(paramFile) || !fs.existsSync(reportFile)) continue;
        try {
            const cleanParams = normalizeParameters(readCbotset(paramFile), targetCfg);
            if (registry.has(cleanParams)) continue;
            const match = fs.readFileSync(reportFile, 'utf8').match(/<script type="application\/json" id="backtesting-report">([\s\S]*?)<\/script>/);
            if (!match) continue;
            const isStats = parseCTraderReport(JSON.parse(match[1].trim()));
            const tfCfg = TIMEFRAME_CONFIG[targetCfg.timeframe] || TIMEFRAME_CONFIG.H4;
            const isViable = isStats.netProfit > 150 && isStats.totalTrades >= tfCfg.minTradesIS &&
                isStats.profitFactor >= tfCfg.minPF && isStats.maxEquityDrawdownPercent <= tfCfg.maxDD && isStats.sharpeRatio >= tfCfg.minSharpe;
            registry.upsert(cleanParams, { isStats: { ...isStats, tradePnLs: undefined }, status: isViable ? 'IS_CANDIDATE' : 'REJECTED_IS', source: 'GA_DISCOVERY' });
            if (isViable) harvested.push({ params: cleanParams, isStats });
        } catch (e) { /* skip malformed */ }
    }
    harvested.sort((a, b) => ((b.isStats.profitFactor * Math.max(0.1, b.isStats.sharpeRatio)) / Math.max(1, b.isStats.maxEquityDrawdownPercent)) - ((a.isStats.profitFactor * Math.max(0.1, a.isStats.sharpeRatio)) / Math.max(1, a.isStats.maxEquityDrawdownPercent)));
    return harvested;
}

module.exports = { writeOptParamsFile, runBacktest, parseCTraderReport, runGeneticOptimizationPass, harvestOptimizationPasses };
