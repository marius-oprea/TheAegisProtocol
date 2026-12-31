const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { CACHE_DIR } = require('./config');

class ParameterRegistry {
    constructor(strategy, symbol, timeframe) {
        if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });
        this.filePath = path.join(CACHE_DIR, `${strategy}_${symbol}_${timeframe}_registry.json`);
        this.records = {};
        this.load();
    }

    load() {
        if (!fs.existsSync(this.filePath)) return;
        try {
            this.records = JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
        } catch (e) {
            console.error(`[Cache] Resetting corrupt registry: ${e.message}`);
            this.records = {};
        }
    }

    save() {
        const tmpPath = this.filePath + '.tmp';
        fs.writeFileSync(tmpPath, JSON.stringify(this.records, null, 2));
        fs.renameSync(tmpPath, this.filePath);
    }

    canonicalize(params) {
        const clean = {};
        Object.keys(params).sort().forEach(k => {
            const val = params[k];
            clean[k] = typeof val === 'number' ? Number(val.toFixed(6)) : val;
        });
        return clean;
    }

    hash(params) {
        const canonical = JSON.stringify(this.canonicalize(params));
        return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 16);
    }

    has(params) {
        return Boolean(this.records[this.hash(params)]);
    }

    get(params) {
        return this.records[this.hash(params)] || null;
    }

    upsert(params, data) {
        const h = this.hash(params);
        this.records[h] = {
            ...(this.records[h] || {}),
            paramHash: h,
            params: this.canonicalize(params),
            ...data,
            updatedAt: new Date().toISOString()
        };
        this.save();
        return h;
    }

    count() {
        return Object.keys(this.records).length;
    }
}

function normalizeParameters(rawParams, targetCfg) {
    const params = { ...rawParams, ...(targetCfg.fixedParams || {}) };
    if (targetCfg.coupledParams) {
        for (const [slave, master] of Object.entries(targetCfg.coupledParams)) {
            if (params[master] !== undefined) {
                params[slave] = params[master];
            }
        }
    }
    for (const [k, v] of Object.entries(params)) {
        if (typeof v === 'number' && !Number.isInteger(v)) {
            params[k] = Number(v.toFixed(4));
        }
    }
    return params;
}

function writeCbotset(filePath, symbol, period, params) {
    const payload = {
        Chart: { Symbol: symbol, Period: period.toLowerCase() },
        Parameters: params
    };
    fs.writeFileSync(filePath, JSON.stringify(payload, null, 2));
}

function readCbotset(filePath) {
    const buf = fs.readFileSync(filePath);
    let text;
    if (buf.length >= 2 && buf[0] === 0xFF && buf[1] === 0xFE) {
        text = buf.toString('utf16le').replace(/^\uFEFF/, '');
    } else if (buf.length >= 2 && buf[0] === 0xFE && buf[1] === 0xFF) {
        text = buf.swap16().toString('utf16le').replace(/^\uFEFF/, '');
    } else {
        text = buf.toString('utf8').replace(/^\uFEFF/, '');
    }
    const raw = JSON.parse(text.trim());
    return raw.Parameters || raw;
}


module.exports = { ParameterRegistry, normalizeParameters, writeCbotset, readCbotset };
