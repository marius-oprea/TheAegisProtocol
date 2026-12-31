const fs = require('fs');
const path = require('path');
const { getHistoricalRates } = require('dukascopy-node');
const { DATA_DIR } = require('./config');

const JOBS = [
    { instrument: 'gbpusd', outFile: 'AEGIS_GBPUSD_t1_20190101_20261230.csv', startYear: 2019, endYear: 2026 },
    { instrument: 'eurusd', outFile: 'AEGIS_EURUSD_t1_20190101_20261230.csv', startYear: 2019, endYear: 2026 },
    { instrument: 'audusd', outFile: 'AEGIS_AUDUSD_t1_20190101_20261230.csv', startYear: 2019, endYear: 2026 },
    { instrument: 'usdjpy', outFile: 'AEGIS_USDJPY_t1_20190101_20261230.csv', startYear: 2019, endYear: 2026 }
];

function getMonthRanges(startYear, endYear) {
    const ranges = [];
    for (let y = startYear; y <= endYear; y++) {
        for (let m = 1; m <= 12; m++) {
            const mm = String(m).padStart(2, '0');
            const lastDay = (y === 2026 && m === 12)
                ? 30
                : new Date(Date.UTC(y, m, 0)).getUTCDate();
            ranges.push({
                tag: `${y}-${mm}`,
                from: `${y}-${mm}-01`,
                to: `${y}-${mm}-${String(lastDay).padStart(2, '0')}`
            });
        }
    }
    return ranges;
}

function writeChunkToFile(outPath, ticks) {
    return new Promise((resolve, reject) => {
        const stream = fs.createWriteStream(outPath, { flags: 'a' });
        stream.on('error', reject);
        let i = 0;
        function push() {
            let ok = true;
            while (i < ticks.length && ok) {
                const t = ticks[i++];
                const iso = new Date(t.timestamp).toISOString();
                const line = `${iso.slice(0, 10)},${iso.slice(11, 23)},${t.bidPrice},${t.askPrice}\n`;
                ok = stream.write(line);
            }
            if (i < ticks.length) stream.once('drain', push);
            else stream.end(resolve);
        }
        push();
    });
}

async function downloadAll() {
    if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
    const targetFilter = (process.argv[2] || '').toLowerCase();

    for (const job of JOBS) {
        if (targetFilter && job.instrument !== targetFilter) continue;

        const outPath = path.join(DATA_DIR, job.outFile);
        const statePath = outPath + '.done.json';
        const completed = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, 'utf8')) : {};
        const months = getMonthRanges(job.startYear, job.endYear);

        console.log(`\n[FETCH] ${job.instrument.toUpperCase()} -> ${job.outFile} (${Object.keys(completed).length}/${months.length} months done)`);

        for (const m of months) {
            if (completed[m.tag]) continue;
            process.stdout.write(`  ${m.tag} (${m.from} -> ${m.to})... `);

            const ticks = await getHistoricalRates({
                instrument: job.instrument,
                dates: { from: m.from, to: m.to },
                timeframe: 'tick',
                format: 'json',
                batchSize: 12,
                pauseBetweenBatchesMs: 300
            });

            await writeChunkToFile(outPath, ticks);
            completed[m.tag] = ticks.length;
            fs.writeFileSync(statePath, JSON.stringify(completed, null, 2));
            console.log(`${ticks.length.toLocaleString()} ticks`);
        }
        console.log(`[COMPLETE] ${job.outFile}`);
    }
}

downloadAll().catch(err => {
    console.error('\n[FETCH ERROR]', err.message);
    process.exit(1);
});
