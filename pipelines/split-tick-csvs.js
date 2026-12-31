const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { DATA_DIR } = require('./config');

const SYMBOLS = ['GBPUSD', 'EURUSD', 'AUDUSD', 'USDJPY'];

function writeLineSafe(stream, line) {
    if (!stream.write(line)) {
        return new Promise(resolve => stream.once('drain', resolve));
    }
    return null;
}

async function splitSymbol(sym) {
    const srcFile = path.join(DATA_DIR, `AEGIS_${sym}_t1_20190101_20261230.csv`);
    if (!fs.existsSync(srcFile)) return;

    console.log(`[SPLIT] Splitting ${sym} with 90-day warmup buffers...`);
    const streams = {};
    for (let y = 2020; y <= 2026; y++) {
        streams[String(y)] = fs.createWriteStream(path.join(DATA_DIR, `AEGIS_${sym}_t1_${y}.csv`));
    }
    streams['IS'] = fs.createWriteStream(path.join(DATA_DIR, `AEGIS_${sym}_t1_IS_2019_2024H1.csv`));

    const rl = readline.createInterface({ input: fs.createReadStream(srcFile, { highWaterMark: 256 * 1024 }), crlfDelay: Infinity });
    for await (const line of rl) {
        if (!line) continue;
        const datePart = line.slice(0, 10);
        const year = Number(line.slice(0, 4));
        const month = Number(line.slice(5, 7));

        // Write to current year slice (2020..2026)
        if (streams[String(year)]) {
            const p = writeLineSafe(streams[String(year)], line + '\n');
            if (p) await p;
        }
        // Also write Oct-Dec (months 10-12) into NEXT year's slice as D1/H4 indicator warmup!
        if (month >= 10 && streams[String(year + 1)]) {
            const pWarm = writeLineSafe(streams[String(year + 1)], line + '\n');
            if (pWarm) await pWarm;
        }
        // IS window with warmup: 2019-04-01 -> 2024-06-30
        if (datePart >= '2019-04-01' && datePart <= '2024-06-30') {
            const pIs = writeLineSafe(streams['IS'], line + '\n');
            if (pIs) await pIs;
        }
    }

    for (const s of Object.values(streams)) {
        await new Promise(r => s.end(r));
    }
    console.log(`[DONE]  ${sym} warmup-buffered slices ready.`);
}

(async () => {
    for (const sym of SYMBOLS) await splitSymbol(sym);
})();
