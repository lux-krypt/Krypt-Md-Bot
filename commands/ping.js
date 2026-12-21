'use strict';
/**
 * Lux Krypt Md — .ping / system status.
 * All metrics are real measurements: round-trip edit latency, message
 * processing latency, process RSS/heap, OS memory, uptime and live
 * connection state. Nothing hardcoded or random.
 */
const os = require('os');
const settings = require('../settings.js');
const PREFIX = settings.prefix || '.';

const RULE = '──────────────────────────';

function fmtUptime(sec) {
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = Math.floor(sec % 60);
    if (d) return `${d}d ${h}h ${m}m`;
    if (h) return `${h}h ${m}m`;
    if (m) return `${m}m ${s}s`;
    return `${s}s`;
}

function mem(bytes) {
    const mb = bytes / 1048576;
    return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(0)} MB`;
}

function speedLabel(ms) {
    if (ms < 200) return 'excellent';
    if (ms < 600) return 'good';
    if (ms < 1200) return 'fair';
    return 'slow';
}

async function pingCommand(sock, chatId, message) {
    try {
        const tRecv = (message?.messageTimestamp || 0) * 1000;
        const procMs = tRecv ? Math.max(0, Date.now() - tRecv) : null;

        const t0 = Date.now();
        const sentMsg = await sock.sendMessage(chatId, { text: '⌬ measuring…' }, { quoted: message });
        const rttMs = Date.now() - t0;
        if (message?.key && typeof sock.readMessages === 'function') await sock.readMessages([message.key]).catch(() => {});

        const mem_ = process.memoryUsage();
        const sysFree = os.freemem();
        const sysTotal = os.totalmem();
        const load = os.loadavg()[0];
        const connected = Boolean(sock?.user?.id);
        const conn = connected
            ? `Online · ${String(sock.user.id).split(':')[0].split('@')[0]}`
            : 'Reconnecting…';
        const ver = settings.version || '1.0.0';
        const procStart = process.uptime();
        const hostUp = os.uptime();

        const rows = [
            `┏━━〔 ⌬ SYSTEM STATUS 〕━━┓`,
            `┃  ◈ LUX KRYPT MD`,
            `┣━━━━━━━━━━━━━━━━━━━━━━━┫`,
            `┃  Latency   : ${rttMs} ms (${speedLabel(rttMs)})`,
            procMs !== null ? `┃  Processing: ${procMs} ms` : null,
            `┃  Status    : ${conn}`,
            `┃  Uptime    : ${fmtUptime(procStart)} (host ${fmtUptime(hostUp)})`,
            `┃  Memory    : ${mem(mem_.rss)} rss · ${mem(mem_.heapUsed)} heap`,
            `┃  Host mem  : ${mem(sysTotal - sysFree)} / ${mem(sysTotal)}`,
            `┃  Load      : ${load.toFixed(2)} · Node ${process.version.replace('v', '')}`,
            `┃  Version   : v${ver}`,
            `┣━━━━━━━━━━━━━━━━━━━━━━━┫`,
            `┃  ${PREFIX}menu · ${PREFIX}alive`,
            `┗━━━━━━━━━━━━━━━━━━━━━━━┛`,
        ].filter(Boolean).join('\n');

        await sock.sendMessage(chatId, { text: rows, edit: sentMsg.key });
    } catch (error) {
        console.error('Error in ping command:', error);
        await sock.sendMessage(chatId, { text: '⌬ Status check failed — retry in a moment.' });
    }
}

module.exports = pingCommand;
