const fs = require('fs');
const path = require('path');
const { ALGOS_DIR, BASELINES_DIR, VAULT_ROOT, PORTFOLIO_TARGETS, getWalkForwardSchedule } = require('./config');
const { ParameterRegistry, writeCbotset, readCbotset } = require('./cache');
const { writeOptParamsFile, runGeneticOptimizationPass, harvestOptimizationPasses } = require('./runner');
const { ensureDirs, writeJsonAtomic, generateSeedParameters, validateCandidateFull } = require('./orchestrator');

const LOGS_DIR = path.join(String.raw`C:\TheAegisProtocol`, 'logs');
if (!fs.existsSync(LOGS_DIR)) fs.mkdirSync(LOGS_DIR, { recursive: true });
const LOG_FILE = path.join(LOGS_DIR, `aegis_${new Date().toISOString().slice(0, 10)}.log`);
const logStream = fs.createWriteStream(LOG_FILE, { flags: 'a' });

function writeLog(level, args) {
    const msg = args.map(a => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ');
    const clean = msg.replace(/\x1b\[[0-9;]*m/g, '');
    logStream.write(`[${new Date().toISOString()}] [${level}] ${clean}\n`);
}
const origLog = console.log.bind(console);
const origErr = console.error.bind(console);
console.log = (...args) => { origLog(...args); writeLog('INFO', args); };
console.error = (...args) => { origErr(...args); writeLog('ERROR', args); };


async function runBaselineForStrategy(strategy, force = false) {
    const targetCfg = PORTFOLIO_TARGETS[strategy];
    if (!targetCfg) throw new Error('Unknown strategy: ' + strategy);

    const vaultDir = path.join(VAULT_ROOT, strategy, targetCfg.symbol, targetCfg.timeframe);
    ensureDirs([vaultDir]);
    const benchmarkFile = path.join(vaultDir, 'BASELINE_BENCHMARK.json');

    if (!force && fs.existsSync(benchmarkFile)) {
        const cached = JSON.parse(fs.readFileSync(benchmarkFile, 'utf8'));
        console.log(`[RESUME SKIP] Baseline already exists for ${strategy} (Score: ${cached.aegisScore?.total || 0}/100). Use --force to re-run.`);
        return cached;
    }

    const baselinePath = path.join(BASELINES_DIR, targetCfg.baselineFile);
    if (!fs.existsSync(baselinePath)) throw new Error('Missing baseline: ' + baselinePath);

    const registry = new ParameterRegistry(strategy, targetCfg.symbol, targetCfg.timeframe);
    const result = await validateCandidateFull({
        strategy, targetCfg, params: readCbotset(baselinePath), registry, label: 'LEGACY_LIVE_BASELINE'
    });

    writeJsonAtomic(benchmarkFile, result);
    return result;
}

function recoverInterruptedGaDirs(vaultDir, targetCfg, registry) {
    if (!fs.existsSync(vaultDir)) return [];
    const recovered = [];
    const entries = fs.readdirSync(vaultDir, { withFileTypes: true });
    for (const entry of entries) {
        if (entry.isDirectory() && entry.name.startsWith('ga_run_')) {
            const dirPath = path.join(vaultDir, entry.name);
            console.log(`[RECOVERY] Harvesting leftover passes from interrupted run: ${entry.name}`);
            const viable = harvestOptimizationPasses(dirPath, targetCfg, registry);
            recovered.push(...viable);
            fs.rmSync(dirPath, { recursive: true, force: true });
        }
    }
    return recovered;
}

async function runMultiGAOptimization(strategy, gaRuns = 4, topCandidates = 12) {
    const targetCfg = PORTFOLIO_TARGETS[strategy];
    if (!targetCfg) throw new Error('Unknown strategy: ' + strategy);

    const algoPath = path.join(ALGOS_DIR, `${strategy}.algo`);
    const vaultDir = path.join(VAULT_ROOT, strategy, targetCfg.symbol, targetCfg.timeframe);
    const approvedDir = path.join(vaultDir, 'approved_cbotsets');
    ensureDirs([vaultDir, approvedDir]);

    const baseline = await runBaselineForStrategy(strategy, false);
    const registry = new ParameterRegistry(strategy, targetCfg.symbol, targetCfg.timeframe);
    const schedule = getWalkForwardSchedule();

    const optParamsPath = path.join(vaultDir, 'opt_params.json');
    writeOptParamsFile(optParamsPath, targetCfg);

    // Load crash-recovery state for GA runs
    const gaStatePath = path.join(vaultDir, 'ga_state.json');
    const gaState = fs.existsSync(gaStatePath)
        ? JSON.parse(fs.readFileSync(gaStatePath, 'utf8'))
        : { completedRuns: 0 };

    // Harvest any uncleaned passes from a sudden reboot
    recoverInterruptedGaDirs(vaultDir, targetCfg, registry);

    console.log('\n>>> MULTI-RUN GA (' + gaState.completedRuns + '/' + gaRuns + ' DONE) FOR ' + strategy + ' (' + targetCfg.symbol + ' ' + targetCfg.timeframe + ')');
    console.log('>>> Baseline Score to Beat: ' + baseline.aegisScore.total + '/100 | Cached Sets: ' + registry.count() + '\n');

    for (let run = gaState.completedRuns + 1; run <= gaRuns; run++) {
        const seedFile = path.join(vaultDir, `ga_seed_${run}.cbotset`);
        const optOutDir = path.join(vaultDir, `ga_run_${run}_${Date.now()}`);
        writeCbotset(seedFile, targetCfg.symbol, targetCfg.timeframe, generateSeedParameters(targetCfg));

        console.log('[GA Run ' + run + '/' + gaRuns + '] Optimizing ' + schedule.isMain.start + ' -> ' + schedule.isMain.end);
        try {
            await runGeneticOptimizationPass({
                algoPath, seedCbotset: seedFile, optParamsPath, symbol: targetCfg.symbol, timeframe: targetCfg.timeframe,
                tickCsv: targetCfg.tickCsv, startDate: schedule.isMain.start, endDate: schedule.isMain.end, optOutputDir
            });
            const viable = harvestOptimizationPasses(optOutDir, targetCfg, registry);
            console.log('  Harvested ' + viable.length + ' new IS candidates | Total Registry: ' + registry.count());

            gaState.completedRuns = run;
            writeJsonAtomic(gaStatePath, gaState);

            if (fs.existsSync(optOutDir)) fs.rmSync(optOutDir, { recursive: true, force: true });
        } catch (e) {
            console.error('  [GA Run ' + run + ' Error]: ' + e.message);
        } finally {
            if (fs.existsSync(seedFile)) fs.unlinkSync(seedFile);
        }
    }

    // Pool ALL viable IS_CANDIDATE & already-validated records from the persistent registry
    const allCandidates = Object.values(registry.records).filter(r => r.isStats && r.status !== 'REJECTED_IS');
    allCandidates.sort((a, b) => {
        const sA = (a.isStats.profitFactor * Math.max(0.1, a.isStats.sharpeRatio)) / Math.max(1, a.isStats.maxEquityDrawdownPercent);
        const sB = (b.isStats.profitFactor * Math.max(0.1, b.isStats.sharpeRatio)) / Math.max(1, b.isStats.maxEquityDrawdownPercent);
        return sB - sA;
    });

    const finalists = allCandidates.slice(0, topCandidates);
    const approved = [];
    for (let i = 0; i < finalists.length; i++) {
        const res = await validateCandidateFull({
            strategy, targetCfg, params: finalists[i].params, registry, label: 'GA_FINALIST_' + (i + 1)
        });
        if (res.status === 'AEGIS_APPROVED') approved.push(res);
    }

    approved.sort((a, b) => b.aegisScore.total - a.aegisScore.total);
    approved.forEach((winner, idx) => {
        const tag = winner.aegisScore.total > baseline.aegisScore.total ? 'BEATS_BASELINE' : 'ALT_CANDIDATE';
        const outName = `AEGIS_Rank${idx + 1}_Score${winner.aegisScore.total}_${tag}_${strategy}_${targetCfg.symbol}_${targetCfg.timeframe}.cbotset`;
        writeCbotset(path.join(approvedDir, outName), targetCfg.symbol, targetCfg.timeframe, winner.params);
    });

    console.log('\n=== SUMMARY: ' + strategy + ' | Baseline: ' + baseline.aegisScore.total + '/100 | Approved: ' + approved.length + ' ===\n');
}

(async () => {
    const args = process.argv.slice(2);
    const mode = args[0];
    const force = args.includes('--force');
    const strategyArg = args[1] && !args[1].startsWith('--') ? args[1] : null;
    const gaRuns = parseInt(args[2] && !args[2].startsWith('--') ? args[2] : '4', 10);

    try {
        if (mode === '--baseline-all') {
            for (const strat of Object.keys(PORTFOLIO_TARGETS)) await runBaselineForStrategy(strat, force);
        } else if (mode === '--baseline' && strategyArg) {
            await runBaselineForStrategy(strategyArg, force);
        } else if (mode === '--optimize' && strategyArg) {
            await runMultiGAOptimization(strategyArg, gaRuns, 12);
        } else {
            console.log('Usage:\n  node aegis-master-pipeline.js --baseline-all [--force]\n  node aegis-master-pipeline.js --baseline <Strategy> [--force]\n  node aegis-master-pipeline.js --optimize <Strategy> [gaRuns]');
        }
    } catch (err) {
        console.error('[FATAL] ' + err.message);
        process.exit(1);
    }
})();
