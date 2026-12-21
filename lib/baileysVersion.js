/**
 * Cached Baileys WhatsApp web version.
 * fetchLatestBaileysVersion() makes a network round-trip on EVERY socket start —
 * on a slow host it added 0.3–5s directly to the click→pairing-code latency.
 * Cache the resolved version in data/baileys-version.json for 24h and fall back
 * to a known-good baked version instantly when offline or on first boot.
 */
const fs = require('fs');
const path = require('path');
const CACHE_FILE = path.join(__dirname, '..', 'data', 'baileys-version.json');
const CACHE_TTL = 24 * 60 * 60 * 1000;
const FALLBACK_VERSION = [2, 3000, 1058448691];

function readCache() {
    try {
        const c = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8'));
        if (Array.isArray(c.version) && Date.now() - c.at < CACHE_TTL) return c.version;
    } catch {}
    return null;
}

function writeCache(version) {
    try {
        fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
        fs.writeFileSync(CACHE_FILE, JSON.stringify({ version, at: Date.now() }));
    } catch {}
}

/**
 * Returns { version, isLatest } — cache first (instant), otherwise fetch with a
 * 3s timeout, otherwise the baked fallback. Never blocks pairing for long.
 */
async function getVersion() {
    const cached = readCache();
    if (cached) return { version: cached, isLatest: true };
    try {
        const fetchLatestBaileysVersion = require('@whiskeysockets/baileys').fetchLatestBaileysVersion;
        const res = await Promise.race([
            fetchLatestBaileysVersion(),
            new Promise((_, rej) => setTimeout(() => rej(new Error('version fetch timeout')), 3000)),
        ]);
        if (Array.isArray(res.version)) { writeCache(res.version); return res; }
    } catch {}
    return { version: FALLBACK_VERSION, isLatest: false };
}

module.exports = { getVersion, FALLBACK_VERSION };
