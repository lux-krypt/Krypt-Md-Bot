'use strict';
/**
 * Runtime command enable/disable toggle, managed from the web admin panel.
 * data/disabled-commands.json holds an array of bare command names (no prefix),
 * e.g. ["tiktok","manga"]. Disabled commands respond with a short notice.
 */
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'data', 'disabled-commands.json');

function getDisabled() {
    try {
        const arr = JSON.parse(fs.readFileSync(FILE, 'utf8'));
        return Array.isArray(arr) ? arr.map(String) : [];
    } catch { return []; }
}

function setDisabled(list) {
    const clean = [...new Set((Array.isArray(list) ? list : []).map(s => String(s).toLowerCase().trim()).filter(Boolean))];
    fs.writeFileSync(FILE, JSON.stringify(clean, null, 2));
    return clean;
}

function isDisabled(userMessage) {
    const disabled = getDisabled();
    if (!disabled.length) return false;
    const base = String(userMessage || '').slice(1).split(/[\s@]/)[0].toLowerCase();
    return base && disabled.includes(base);
}

module.exports = { getDisabled, setDisabled, isDisabled };
