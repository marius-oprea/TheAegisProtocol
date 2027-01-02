const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { CTRADER_CLI, CTID, PWD_FILE_PATH, ACCOUNT_ID, INITIAL_BALANCE, TIMEFRAME_CONFIG, DATA_DIR } = require('./config');
const { normalizeParameters, readCbotset } = require('./cache');
const { parseCTraderReport } = require('./report-parser');

function fmtSec(sec) {
    let rem = Math.max(0, Math.floor(sec));
    const units = [
        { label: 'y',  secs: 31536000 }, // 365 days
        { label: 'mo', secs: 2592000 },  // 30 days
        { label: 'w',  secs: 604800 },   // 7 days
        { label: 'd',  secs: 86400 },    // 24 hours
        { label: 'h',  secs: 3600 },
        { label: 'm',  secs: 60 },
        { label: 's',  secs: 1 }
    ];
    const parts = [];
    for (const u of units) {
        if (rem >= u.secs || (u.label === 's' && parts.length === 0)) {
            const count = Math.floor(rem / u.secs);
            rem %= u.secs;
            const val = (u.label === 'h' || u.label === 'm' || u.label === 's') && parts.length > 0
                ? String(count).padStart(2, '0')
                : String(count);
            parts.push(`${val}${u.label}`);
        }
    }
    return parts.join(' ');
}

function startProgressSpinner(label) {
    const frames = ['|', '/', '-', '\\'];
    let idx = 0, pct = 0;
    const startTime = Date.now();
    const timer = setInterval(() => {
        const elapsed = (Date.now() - startTime) / 1000;
        const pctStr = pct > 0 ? `${pct.toFixed(1)}%` : 'starting';
        const etaStr = pct >= 1.5 ? ` | ETA ${fmtSec((elapsed / pct) * (100 - pct))}` : '';
        process.stdout.write(`\r  [${frames[idx++ % frames.length]}] ${label} | ${pctStr} | Elapsed ${fmtSec(elapsed)}${etaStr}\x1b[K`);

    }, 500);
    return {
        updateFromChunk(chunk) {
            const matches = chunk.toString().match(/(\d+(?:\.\d+)?)\s*%/g);
            if (matches) {
                const val = parseFloat(matches[matches.length - 1]);
                if (Number.isFinite(val) && val >= 0 && val <= 100) pct = val;
            }
        },
        stop() {
            clearInterval(timer);
            process.stdout.write('\r\x1b[K');
        }
    };
}

function runCliCommand(args, label, timeoutMs = 0) {
    return new Promise((resolve, reject) => {
        const spinner = startProgressSpinner(label);
        let stdoutTail = '', stderrTail = '';
        const child = spawn(CTRADER_CLI, args, { windowsHide: true });
        const timer = timeoutMs > 0 ? setTimeout(() => { child.kill(); }, timeoutMs) : null;

        child.stdout.on('data', d => {
            spinner.updateFromChunk(d);
            stdoutTail = (stdoutTail + d.toString()).slice(-1500);
        });
        child.stderr.on('data', d => { stderrTail = (stderrTail + d.toString()).slice(-1500); });
        child.on('error', err => { if (timer) clearTimeout(timer); spinner.stop(); reject(err); });
        child.on('close', code => {
            if (timer) clearTimeout(timer);
            spinner.stop();
            if (code !== 0) return reject(new Error(`CLI exited (${code})\nSTDERR: ${stderrTail}\nSTDOUT: ${stdoutTail.slice(-400)}`));
            resolve();
        });
    });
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

async function runBacktest({ algoPath, cbotsetPath, symbol, timeframe, tickCsv, startDate, endDate, reportJsonPath }) {
    const csvPath = path.join(DATA_DIR, tickCsv);
    const args = [
        'backtest', algoPath, cbotsetPath,
        `--start=${formatCliDate(startDate, true)}`, `--end=${formatCliDate(endDate, false)}`,
        `--ctid=${CTID}`, `--pwd-file=${PWD_FILE_PATH}`, `--account=${ACCOUNT_ID}`,
        `--symbol=${symbol}`, `--period=${timeframe}`, '--data-mode=tick-csv', `--data-file=${csvPath}`,
        `--balance=${INITIAL_BALANCE}`, '--commission-auto', `--report-json=${reportJsonPath}`, '--exit-on-stop'
    ];
    await runCliCommand(args, `Backtest ${symbol} ${timeframe} [${startDate}..${endDate}]`, 30 * 60 * 1000);
    if (!fs.existsSync(reportJsonPath)) throw new Error(`Missing report JSON: ${reportJsonPath}`);
    const parsed = parseCTraderReport(JSON.parse(fs.readFileSync(reportJsonPath, 'utf8')));
    fs.unlinkSync(reportJsonPath);
    return parsed;
}

async function runGeneticOptimizationPass({ algoPath, seedCbotset, optParamsPath, symbol, timeframe, tickCsv, startDate, endDate, optOutputDir }) {
    const csvPath = path.join(DATA_DIR, tickCsv);
    const args = [
        'optimize', algoPath, seedCbotset, `--params=${optParamsPath}`,
        `--start=${formatCliDate(startDate, true)}`, `--end=${formatCliDate(endDate, false)}`,
        `--ctid=${CTID}`, `--pwd-file=${PWD_FILE_PATH}`, `--account=${ACCOUNT_ID}`,
        `--symbol=${symbol}`, `--timeframe=${timeframe}`, '--data-mode=tick-csv', `--data-file=${csvPath}`,
        `--balance=${INITIAL_BALANCE}`, '--commission-auto', '--method=genetic', '--fitness', '--skip-empty-passes',
        `--passes-dir=${optOutputDir}`, '--exit-on-stop'
    ];
    await runCliCommand(args, `GA Optimize ${symbol} ${timeframe} [${startDate}..${endDate}]`, 0);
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
