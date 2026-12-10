'use strict';
/**
 * Lux Krypt Md — system administration commands (owner-only).
 * All handlers verify authorization server-side before acting.
 */
const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const os = require('os');
const settings = require('../settings');
const { isAuthorizedOwnerSession, isPairingOwnerNumber } = require('../lib/isOwner');

const APP = path.join(__dirname, '..');
const BLUE = '🔷';

function bold(s) {
    const M = { 'A':'𝗔','B':'𝗕','C':'𝗖','D':'𝗗','E':'𝗘','F':'𝗙','G':'𝗚','H':'𝗛','I':'𝗜','J':'𝗝','K':'𝗞','L':'𝗟','M':'𝗠','N':'𝗡','O':'𝗢','P':'𝗣','Q':'𝗤','R':'𝗥','S':'𝗦','T':'𝗧','U':'𝗨','V':'𝗩','W':'𝗪','X':'𝗫','Y':'𝗬','Z':'𝗭' };
    return String(s).toUpperCase().split('').map(c => M[c] || c).join('');
}

function isAuthorized(sock, message) {
    const sender = message.key?.participant || message.key?.remoteJid || '';
    return message.key?.fromMe || (isAuthorizedOwnerSession(sock) && isPairingOwnerNumber(sender, sock));
}

function deny(sock, chatId, message) {
    return sock.sendMessage(chatId, { text: `${BLUE} 𝗔𝗖𝗖𝗘𝗦𝗦 𝗗𝗘𝗡𝗜𝗘𝗗\nOwner-only command.` }, { quoted: message });
}

function uptimeStr() {
    const t = process.uptime();
    const d = Math.floor(t / 86400), h = Math.floor((t % 86400) / 3600), m = Math.floor((t % 3600) / 60);
    return [d && `${d}d`, h && `${h}h`, m && `${m}m`].filter(Boolean).join(' ') || '<1m';
}

// ── .shutdown ── owner-only; stops the bot (supervisor will idle unless restarted)
async function shutdownCommand(sock, chatId, message) {
    if (!isAuthorized(sock, message)) return deny(sock, chatId, message);
    await sock.sendMessage(chatId, { text: `${BLUE} 𝗦𝗛𝗨𝗧𝗗𝗢𝗪𝗡\nStopping the bot process. Use the dashboard or \`.restart\` on next boot.` }, { quoted: message });
    setTimeout(() => process.exit(0), 1200);
}

// ── .reconnect ── close the WhatsApp socket; Baileys auto-reconnects
async function reconnectCommand(sock, chatId, message) {
    if (!isAuthorized(sock, message)) return deny(sock, chatId, message);
    await sock.sendMessage(chatId, { text: `${BLUE} 𝗥𝗘𝗖𝗢𝗡𝗡𝗘𝗖𝗧\nClosing the WhatsApp socket — it will re-login automatically (session preserved).` }, { quoted: message });
    setTimeout(() => sock.end(new Error('manual reconnect')), 1200);
}

// ── .runtime ── process/runtime info
async function runtimeCommand(sock, chatId, message) {
    if (!isAuthorized(sock, message)) return deny(sock, chatId, message);
    const mem = process.memoryUsage();
    const text = [
        `${BLUE} ${bold('RUNTIME')}`,
        `╭────────────────────────╮`,
        `◈ uptime       ${uptimeStr()}`,
        `◈ node         ${process.version}`,
        `◈ platform     ${os.type()} ${os.arch()}`,
        `◈ rss          ${(mem.rss / 1048576).toFixed(1)} MB`,
        `◈ heap used    ${(mem.heapUsed / 1048576).toFixed(1)} MB`,
        `◈ heap total   ${(mem.heapTotal / 1048576).toFixed(1)} MB`,
        `◈ uptime(host) ${Math.floor(os.uptime() / 3600)}h`,
        `╰────────────────────────╯`,
    ].join('\n');
    return sock.sendMessage(chatId, { text }, { quoted: message });
}

// ── .health ── session/dashboard/store health
async function healthCommand(sock, chatId, message) {
    if (!isAuthorized(sock, message)) return deny(sock, chatId, message);
    const store = require('../lib/lightweight_store');
    const stats = store.getStats();
    const creds = (() => { try { return JSON.parse(fs.readFileSync(path.join(APP, 'session', 'creds.json'), 'utf8')); } catch { return {}; } })();
    const rows = [
        `${BLUE} ${bold('HEALTH')}`,
        `╭────────────────────────╮`,
        `◈ whatsapp     ${sock.user ? '◉ connected' : '◌ disconnected'}`,
        `◈ registered   ${creds.registered ? '◉ yes' : '◌ no'}`,
        `◈ store msgs   ${stats.messages}`,
        `◈ contacts     ${stats.contacts}`,
        `◈ media index  ${Object.keys(store.mediaIndex || {}).length}`,
        `◈ store file   ${fs.existsSync(path.join(APP, 'baileys_store.json')) ? '◉ persisted' : '◌ missing'}`,
        `◈ autoupdate   ${(JSON.parse(fs.readFileSync(path.join(APP, 'data', 'autoupdate.json'), 'utf8').toString() || '{}').enabled) ? '⚠ enabled' : '◉ disabled'}`,
        `╰────────────────────────╯`,
    ];
    return sock.sendMessage(chatId, { text: rows.join('\n') }, { quoted: message });
}

// ── .logs ── last lines of bot.log
async function logsCommand(sock, chatId, message, args) {
    if (!isAuthorized(sock, message)) return deny(sock, chatId, message);
    const n = Math.min(parseInt(args, 10) || 15, 40);
    try {
        const lines = fs.readFileSync(path.join(APP, 'bot.log'), 'utf8').trimEnd().split('\n').slice(-n);
        return sock.sendMessage(chatId, { text: `${BLUE} ${bold('LOGS')} — last ${n}\n\`\`\`\n${lines.join('\n').slice(-2800)}\n\`\`\`` }, { quoted: message });
    } catch (e) {
        return sock.sendMessage(chatId, { text: `⌞ Log file unavailable: ${e.message}` }, { quoted: message });
    }
}

// ── .speed ── quick latency probe
async function speedCommand(sock, chatId, message) {
    if (!isAuthorized(sock, message)) return deny(sock, chatId, message);
    const start = Date.now();
    const sent = await sock.sendMessage(chatId, { text: '…' }, { quoted: message });
    const ms = Date.now() - start;
    return sock.sendMessage(chatId, { text: `${BLUE} ${bold('SPEED')}\n● ${bold(ms + ' MS')} round-trip`, edit: sent.key });
}

// ── .enable / .disable <command> ── delegates to commandToggle
async function toggleCommand(sock, chatId, message, args, disable) {
    if (!isAuthorized(sock, message)) return deny(sock, chatId, message);
    const name = String(args || '').trim().toLowerCase().replace(/^[.!]/, '');
    const { getDisabled, setDisabled } = require('../lib/commandToggle');
    if (!name) {
        const disabled = getDisabled();
        return sock.sendMessage(chatId, {
            text: `${BLUE} ${bold(disable ? 'DISABLED' : 'ENABLE')} \`${'<command>'}\`\n` +
                (disabled.length ? `currently disabled: ${disabled.map(c => PREFIX + c).join(' ')}` : 'no commands disabled'),
        }, { quoted: message });
    }
    let disabled = getDisabled();
    if (disable) {
        if (disabled.includes(name)) return sock.sendMessage(chatId, { text: `⌞ ${PREFIX}${name} is already disabled.` }, { quoted: message });
        disabled.push(name);
    } else {
        if (!disabled.includes(name)) return sock.sendMessage(chatId, { text: `⌞ ${PREFIX}${name} is not disabled.` }, { quoted: message });
        disabled = disabled.filter(c => c !== name);
    }
    setDisabled(disabled);
    return sock.sendMessage(chatId, {
        text: `${BLUE} ${bold(disable ? 'DISABLED' : 'ENABLED')}\n${PREFIX}${name} is now ${disable ? 'off (replies with a notice)' : 'on'}.`,
    }, { quoted: message });
}

// ── .commandlist ── disabled + counts
async function commandListCommand(sock, chatId, message) {
    if (!isAuthorized(sock, message)) return deny(sock, chatId, message);
    const { getDisabled } = require('../lib/commandToggle');
    const { CATEGORIES } = require('../lib/categories');
    const disabled = getDisabled();
    const text = [
        `${BLUE} ${bold('COMMANDS')}`,
        `╭────────────────────────╮`,
        `◈ categories   ${CATEGORIES.length}`,
        `◈ registered   ${CATEGORIES.reduce((n, c) => n + c.cmds.filter(x => x.startsWith(PREFIX)).length, 0)}`,
        `◈ disabled     ${disabled.length}`,
        `╰────────────────────────╯`,
        disabled.length ? `off: ${disabled.map(c => PREFIX + c).join(' ')}` : 'none disabled',
    ].join('\n');
    return sock.sendMessage(chatId, { text }, { quoted: message });
}

// ── .reload ── clear require cache of command modules (no session restart)
async function reloadCommand(sock, chatId, message) {
    if (!isAuthorized(sock, message)) return deny(sock, chatId, message);
    let n = 0;
    for (const key of Object.keys(require.cache)) {
        if (key.startsWith(path.join(APP, 'commands')) || key.startsWith(path.join(APP, 'lib'))) {
            delete require.cache[key]; n++;
        }
    }
    return sock.sendMessage(chatId, { text: `${BLUE} ${bold('RELOADED')}\n${n} modules re-evaluated on next use.` }, { quoted: message });
}

// ── .backup ── zip session + data into backups/ (owner DM)
async function backupCommand(sock, chatId, message) {
    if (!isAuthorized(sock, message)) return deny(sock, chatId, message);
    try {
        const dir = path.join(APP, 'backups');
        fs.mkdirSync(dir, { recursive: true });
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const out = path.join(dir, `lux-krypt-backup-${stamp}.tar.gz`);
        execSync(`tar czf "${out}" session data/bot-status.json data/autoupdate.json data/disabled-commands.json settings.js .env 2>/dev/null`, { cwd: APP, shell: '/bin/bash' });
        const size = (fs.statSync(out).size / 1024).toFixed(1);
        const doc = await sock.sendMessage(chatId, { document: fs.readFileSync(out), fileName: path.basename(out), mimetype: 'application/gzip', caption: `${BLUE} ${bold('BACKUP')}\nSession + settings archived (${size} KB). Keep it private.` }, { quoted: message });
        fs.unlinkSync(out); // remove from server after sending
        return doc;
    } catch (e) {
        return sock.sendMessage(chatId, { text: `⌞ Backup failed: ${e.message}` }, { quoted: message });
    }
}

// ── .sessions / .cache / .database / .config / .maintenance
async function sessionsCommand(sock, chatId, message) {
    if (!isAuthorized(sock, message)) return deny(sock, chatId, message);
    const dir = path.join(APP, 'session');
    const files = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
    const creds = files.includes('creds.json');
    return sock.sendMessage(chatId, { text: `${BLUE} ${bold('SESSIONS')}\n◈ session dir  ${files.length} files\n◈ creds.json   ${creds ? '◉ present' : '◌ missing'}\n◈ linked as    ${sock.user?.id?.split(':')[0] || '—'}` }, { quoted: message });
}

async function cacheCommand(sock, chatId, message) {
    if (!isAuthorized(sock, message)) return deny(sock, chatId, message);
    const tmp = path.join(APP, 'tmp');
    let removed = 0, bytes = 0;
    if (fs.existsSync(tmp)) {
        for (const f of fs.readdirSync(tmp)) {
            const p = path.join(tmp, f);
            try { bytes += fs.statSync(p).size; fs.unlinkSync(p); removed++; } catch { /* skip */ }
        }
    }
    const mem = process.memoryUsage();
    return sock.sendMessage(chatId, { text: `${BLUE} ${bold('CACHE')}\n◈ tmp cleared  ${removed} files (${(bytes / 1048576).toFixed(1)} MB)\n◈ rss          ${(mem.rss / 1048576).toFixed(1)} MB` }, { quoted: message });
}

async function databaseCommand(sock, chatId, message) {
    if (!isAuthorized(sock, message)) return deny(sock, chatId, message);
    const store = require('../lib/lightweight_store');
    const stats = store.getStats();
    const file = path.join(APP, 'baileys_store.json');
    const size = fs.existsSync(file) ? (fs.statSync(file).size / 1048576).toFixed(1) + ' MB' : '—';
    return sock.sendMessage(chatId, { text: `${BLUE} ${bold('DATABASE')}\n◈ store file   ${size}\n◈ messages     ${stats.messages}\n◈ chats        ${Object.keys(store.chats || {}).length}\n◈ contacts     ${stats.contacts}\n◈ media index  ${Object.keys(store.mediaIndex || {}).length}` }, { quoted: message });
}

async function configCommand(sock, chatId, message) {
    if (!isAuthorized(sock, message)) return deny(sock, chatId, message);
    const cfg = {};
    try {
        for (const line of fs.readFileSync(path.join(APP, '.env'), 'utf8').split('\n')) {
            const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
            if (m) cfg[m[1]] = m[2];
        }
    } catch { /* none */ }
    // Values that are non-secret are shown; anything secret-shaped is masked.
    const show = { prefix: (cfg.BOT_PREFIX || '.'), owner: cfg.BOT_OWNER || 'Lux Krypt Md', packname: cfg.BOT_PACKNAME || 'Frannzi Lux DA Techmind' };
    const secrets = ['DASHBOARD_ADMIN_HASH', 'PAIRING_NUMBER', 'SESSION_ID', 'GITHUB_TOKEN', 'GIPHY_API_KEY']
        .map(k => `${k}: ${cfg[k] ? '◉ set' : '◌ empty'}`);
    return sock.sendMessage(chatId, { text: [`${BLUE} ${bold('CONFIG')}`, `╭────────────────────────╮`, `◈ prefix       ${show.prefix}`, `◈ owner        ${show.owner}`, `◈ packname     ${show.packname}`, ...secrets.map(s => `◈ ${s}`), `╰────────────────────────╯`].join('\n') }, { quoted: message });
}

async function maintenanceCommand(sock, chatId, message, args) {
    if (!isAuthorized(sock, message)) return deny(sock, chatId, message);
    const on = String(args || '').trim().toLowerCase() === 'on';
    const file = path.join(APP, 'data', 'maintenance.json');
    const current = (() => { try { return JSON.parse(fs.readFileSync(file, 'utf8')).enabled; } catch { return false; } })();
    const target = args === undefined || args === '' ? !current : on;
    fs.writeFileSync(file, JSON.stringify({ enabled: target }, null, 2));
    return sock.sendMessage(chatId, { text: `${BLUE} ${bold('MAINTENANCE')}\nMaintenance mode ${target ? '◉ ON — non-owner commands will be declined' : '◌ OFF'}.` }, { quoted: message });
}

async function pluginListCommand(sock, chatId, message) {
    if (!isAuthorized(sock, message)) return deny(sock, chatId, message);
    const { CATEGORIES } = require('../lib/categories');
    const text = `${BLUE} ${bold('PLUGINS')}\n` + CATEGORIES.map(c => `◇ ${c.slug}  ·  ${c.cmds.filter(x => x.startsWith(PREFIX)).length}`).join('\n');
    return sock.sendMessage(chatId, { text }, { quoted: message });
}

module.exports = {
    shutdownCommand, reconnectCommand, runtimeCommand, healthCommand, logsCommand,
    speedCommand, toggleCommand, commandListCommand, reloadCommand, backupCommand,
    sessionsCommand, cacheCommand, databaseCommand, configCommand, maintenanceCommand,
    pluginListCommand,
};
