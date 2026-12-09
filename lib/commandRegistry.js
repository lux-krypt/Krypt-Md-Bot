'use strict';
/**
 * Lux Krypt Md — command registry overlay (managed from the web admin panel).
 * data/command-overrides.json: { "cmdname": { "alias": "newname", "description": "..." } }
 *  - alias:  an additional dispatch name for the same command (old name keeps working)
 *  - description: shown on the web command browser (menus remain registry-driven)
 * Also exposes stats helpers used by the dashboard.
 */
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'data', 'command-overrides.json');

function readOverrides() {
    try {
        const o = JSON.parse(fs.readFileSync(FILE, 'utf8'));
        return (o && typeof o === 'object' && !Array.isArray(o)) ? o : {};
    } catch { return {}; }
}

function writeOverrides(obj) {
    fs.writeFileSync(FILE, JSON.stringify(obj, null, 2));
}

function setOverride(name, patch) {
    const nameL = String(name || '').toLowerCase().replace(/^\./, '').trim();
    if (!nameL) throw new Error('command name required');
    const o = readOverrides();
    if (!patch || (patch.alias === undefined && patch.description === undefined)) {
        delete o[nameL];
    } else {
        o[nameL] = Object.assign({}, o[nameL]);
        if (patch.alias !== undefined) {
            const a = String(patch.alias).toLowerCase().replace(/^\./, '').trim();
            if (a && /^[a-z0-9]{1,20}$/.test(a)) o[nameL].alias = a; else delete o[nameL].alias;
        }
        if (patch.description !== undefined) {
            const d = String(patch.description).trim().slice(0, 140);
            if (d) o[nameL].description = d; else delete o[nameL].description;
        }
        if (!Object.keys(o[nameL]).length) delete o[nameL];
    }
    writeOverrides(o);
    return readOverrides();
}

// Reverse map: aliasName → canonicalName
function aliasMap() {
    const o = readOverrides();
    const m = {};
    for (const [canon, v] of Object.entries(o)) {
        if (v && v.alias) m[v.alias] = canon;
    }
    return m;
}

// Resolve a raw user message: if the first token is an alias, rewrite it to the
// canonical command name so the existing dispatch handles it.
function resolveMessage(userMessage) {
    const map = aliasMap();
    if (!Object.keys(map).length) return userMessage;
    const m = /^(\S)([a-z0-9]+)([\s\S]*)$/.exec(String(userMessage || ''));
    if (!m) return userMessage;
    const canon = map[m[2].toLowerCase()];
    if (!canon) return userMessage;
    return m[1] + canon + m[3];
}

module.exports = { readOverrides, setOverride, aliasMap, resolveMessage };
