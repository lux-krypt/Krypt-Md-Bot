'use strict';
/**
 * Lux Krypt Md — .alive / .runtime / .health status response.
 * Accurate metrics only: process uptime, host uptime, live connection state,
 * actual current mode (read from the runtime store, same source main.js uses).
 */
const os = require('os');
const fs = require('fs');
const settings = require('../settings');
const PREFIX = settings.prefix || '.';

const RULE = '──────────────────────────';

function fmtUptime(sec) {
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    if (d) return `${d}d ${h}h ${m}m`;
    if (h) return `${h}h ${m}m`;
    return `${m}m`;
}

function actualMode() {
    try {
        const modeData = JSON.parse(fs.readFileSync('./data/messageCount.json', 'utf8'));
        if (typeof modeData.isPublic === 'boolean') return modeData.isPublic ? 'public' : 'private';
    } catch { /* default */ }
    return 'public';
}

async function aliveCommand(sock, chatId, message) {
    try {
        const connected = Boolean(sock?.user?.id);
        const mem = process.memoryUsage();
        const ver = settings.version || '1.0.0';
        const name = (sock?.user?.name || sock?.user?.verifiedName || settings.botName || 'Lux Krypt Md');

        const msg = [
            `┏━━〔 ⌬ LUX KRYPT MD 〕━━┓`,
            `┃  ◈ BOT STATUS`,
            `┣━━━━━━━━━━━━━━━━━━━━━━━┫`,
            `┃  State   : ${connected ? 'Alive & connected' : 'Alive · reconnecting…'}`,
            `┃  Account : ${name}`,
            `┃  Mode    : ${actualMode()}`,
            `┃  Uptime  : ${fmtUptime(process.uptime())} (host ${fmtUptime(os.uptime())})`,
            `┃  Memory  : ${(mem.rss / 1048576).toFixed(0)} MB rss`,
            `┃  Version : v${ver} · Baileys 7.2.4`,
            `┣━━━━━━━━━━━━━━━━━━━━━━━┫`,
            `┃  ${PREFIX}menu — directory · ${PREFIX}ping — metrics`,
            `┗━━━━━━━━━━━━━━━━━━━━━━━┛`,
        ].join('\n');

        await sock.sendMessage(chatId, { text: msg }, { quoted: message });
    } catch (error) {
        console.error('Error in alive command:', error);
        await sock.sendMessage(chatId, { text: '⌬ Status check failed.' }, { quoted: message });
    }
}

module.exports = aliveCommand;
