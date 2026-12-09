'use strict';
/**
 * Per-user preference store for user-level automation toggles.
 *
 * Model:
 *  - data/user-settings.json maps user JID → { key: bool } overrides.
 *  - A user override applies ONLY to that user's interactions with the bot.
 *  - If the user has no override, the owner's global configuration applies.
 *  - Owner global config files are never written by regular users.
 */
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'data', 'user-settings.json');

const KEYS = [
    'autostatus', 'antidelete', 'antiviewonce', 'autoreact', 'autotyping',
    'autoread', 'autorecording', 'statuslike', 'alwaysonline',
];

let cache = null;

function load() {
    if (cache) return cache;
    try {
        const parsed = JSON.parse(fs.readFileSync(FILE, 'utf8'));
        cache = parsed && typeof parsed === 'object' ? parsed : {};
    }
    catch { cache = {}; }
    return cache;
}

function save() {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    const tmp = FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(cache, null, 2));
    fs.renameSync(tmp, FILE);
}

function get(userId, key) {
    if (!KEYS.includes(key)) return undefined;
    const rec = load()[normalize(userId)];
    if (!rec || typeof rec[key] !== 'boolean') return undefined; // no override
    return rec[key];
}

function set(userId, key, value) {
    if (!KEYS.includes(key) || typeof value !== 'boolean') return false;
    const db = load();
    const id = normalize(userId);
    db[id] = db[id] || {};
    db[id][key] = value;
    save();
    return true;
}

function hasOverride(userId, key) { return get(userId, key) !== undefined; }

/** Test/utility: drop a user's override so the global default applies again. */
function dropOverride(userId, key) {
    const db = load();
    const id = normalize(userId);
    if (db[id]) { delete db[id][key]; if (!Object.keys(db[id]).length) delete db[id]; save(); return true; }
    return false;
}

function normalize(jid) {
    if (!jid) return '';
    // Keep only the user number part; normalize :device suffixes.
    const base = String(jid).split('@')[0].split(':')[0];
    return base;
}

module.exports = { KEYS, get, set, hasOverride, dropOverride, normalize, _flush: save };
