'use strict';
/**
 * Lux Krypt Md — menu system v6.
 * Premium terminal aesthetic: readable typography (no decorative Unicode
 * fonts), thin separators instead of heavy boxes, compact numbered layouts.
 * Everything is generated from the live command registry — no hardcoded
 * counts or sample commands.
 */
const PREFIX = require('../settings').prefix || '.';
const fs = require('fs');
const path = require('path');
const settings = require('../settings');
const { CATEGORIES, findCategory } = require('../lib/categories');
const { isAuthorizedOwnerSession, isPairingOwnerNumber, isPrimaryOwner } = require('../lib/isOwner');

// ─── Typography: readable, with selective accents ────────────────────────────
// Kept only for legacy consumers (interactiveMenu fallbacks). The v6 renderer
// uses plain readable text everywhere.
const MONO_MAP = {};
'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach((c, i) => MONO_MAP[c] = String.fromCodePoint(0x1D670 + i));
'abcdefghijklmnopqrstuvwxyz'.split('').forEach((c, i) => MONO_MAP[c] = String.fromCodePoint(0x1D68A + i));
'0123456789'.split('').forEach((c, i) => MONO_MAP[c] = String.fromCodePoint(0x1D7F6 + i));
const m = (s) => String(s).split('').map(c => MONO_MAP[c] || c).join('');

const RULE = '──────────────────────────';

function visibleCategories() { return CATEGORIES.filter(c => getRealCmds(c.cmds).length > 0); }
function getRealCmds(cmds) { return cmds.filter(c => c.startsWith(PREFIX)); }
function getTotalCommands() {
    let t = 0;
    for (const cat of CATEGORIES) t += getRealCmds(cat.cmds).length;
    return t;
}

// ─── Shared info ─────────────────────────────────────────────────────────────
function sessionOwnerName(sock, message) {
    const fromSock = String((sock && (sock._sessionOwnerName || sock.user?.name || sock.user?.verifiedName)) || '').trim();
    if (fromSock) return fromSock.slice(0, 24);
    if (message?.key?.fromMe && message.pushName) return String(message.pushName).trim().slice(0, 24) || settings.botName;
    return settings.botName || 'Lux Krypt Md';
}

function uptimeStr() {
    const t = process.uptime();
    const d = Math.floor(t / 86400), h = Math.floor((t % 86400) / 3600), mnt = Math.floor((t % 3600) / 60);
    return [d && `${d}d`, h && `${h}h`, mnt && `${mnt}m`].filter(Boolean).join(' ') || '<1m';
}

function connectionStatus(sock) {
    return sock && sock.user && sock.user.id ? 'Online' : 'Reconnecting…';
}

function currentMode() {
    try {
        const modeData = JSON.parse(fs.readFileSync('./data/messageCount.json', 'utf8'));
        if (typeof modeData.isPublic === 'boolean') return modeData.isPublic ? 'public' : 'private';
    } catch { /* default */ }
    return 'public';
}

function pad2(n) { return String(n).padStart(2, '0'); }

// ─── Overview (main menu) ────────────────────────────────────────────────────
async function sendOverview(sock, chatId, message) {
    const cats = visibleCategories();
    const ver = settings.version || '1.0.0';
    const user = (message.pushName || 'User').slice(0, 24);

    const lines = [
        `┏━━━━━━━━━━━━━━━━━━━━━━━━━━┓`,
        `┃  ⌬ LUX KRYPT MD`,
        `┃  WhatsApp Assistant`,
        `┣━━━━━━━━━━━━━━━━━━━━━━━━━━┫`,
        `┃  ◈ SYSTEM`,
        `┃  User    : ${user}`,
        `┃  Host    : ${sessionOwnerName(sock, message)}`,
        `┃  Prefix  : ${PREFIX}`,
        `┃  Runtime : ${uptimeStr()}`,
        `┃  Status  : ${connectionStatus(sock)} · ${currentMode()}`,
        `┣━━━━━━━━━━━━━━━━━━━━━━━━━━┫`,
        `┃  ◈ COMMAND DIRECTORY`,
        `┃`,
    ];
    cats.forEach((cat, i) => {
        const count = getRealCmds(cat.cmds).length;
        lines.push(`┃  ${pad2(i + 1)}  ${(cat.display || cat.title).padEnd(14)} ${pad2(count)}`);
    });
    lines.push(
        `┣━━━━━━━━━━━━━━━━━━━━━━━━━━┫`,
        `┃  ◈ QUICK GUIDE`,
        `┃  ${PREFIX}menu <category>`,
        `┃  ${PREFIX}menu search <query>`,
        `┃  ${PREFIX}menu details <command>`,
        `┃  ${PREFIX}help <category>`,
        `┣━━━━━━━━━━━━━━━━━━━━━━━━━━┫`,
        `┃  ${getTotalCommands()} commands · v${ver}`,
        `┃  ${settings.botName || 'Lux Krypt Md'}`,
        `┗━━━━━━━━━━━━━━━━━━━━━━━━━━┛`,
    );

    await sock.sendMessage(chatId, { text: lines.join('\n') }, { quoted: message });
}

// ─── Category detail (numbered, paginated — 12 per page) ─────────────────────
const CMDS_PER_PAGE = 12;

function helpMap(cat) {
    const map = {};
    for (const line of (cat.help || [])) {
        if (!line.startsWith(PREFIX)) continue;
        const names = line.split(/\s+/).filter(w => w.startsWith(PREFIX))
            .map(w => w.replace(/[^\w./-]/g, '').toLowerCase());
        const desc = line.split('→')[1]?.trim() || line.split('—')[1]?.trim() || '';
        for (const n of names) {
            const bare = n.slice(PREFIX.length);
            if (bare && desc && !map[bare]) map[bare] = desc;
        }
    }
    return map;
}

async function sendCategoryMenu(sock, chatId, message, input) {
    const cats = visibleCategories();
    // `.menu neural 2` → page 2
    let pageArg = '';
    let slugInput = String(input).trim();
    const pageMatch = slugInput.match(/^(.*?)\s+(\d+)$/);
    if (pageMatch) { slugInput = pageMatch[1]; pageArg = pageMatch[2]; }

    const cat = findCategory(slugInput);
    if (!cat) {
        return sock.sendMessage(chatId, { text: [
            `⌬ NOT FOUND`,
            RULE,
            `"${input}" is not a registered module.`,
            ``,
            `Try: ${cats.slice(0, 6).map(c => `${PREFIX}menu ${c.slug}`).join(' · ')}`,
            `Or: ${PREFIX}menu — full directory`,
        ].join('\n') }, { quoted: message });
    }

    const senderJid = message.key?.participant || message.key?.remoteJid || '';
    const ownerSee = isPrimaryOwner(senderJid, sock, message);
    const visibleCmds = ownerSee ? cat.cmds : cat.cmds.filter(c => !c.includes('(owner)'));
    const cmds = getRealCmds(visibleCmds);
    const count = cmds.length;
    const hMap = helpMap(cat);

    const pages = Math.max(1, Math.ceil(count / CMDS_PER_PAGE));
    const page = Math.min(Math.max(1, parseInt(pageArg, 10) || 1), pages);
    const slice = cmds.slice((page - 1) * CMDS_PER_PAGE, page * CMDS_PER_PAGE);

    const body = [
        `┏━━〔 ⌬ LUX KRYPT MD 〕━━┓`,
        `┃  ${(cat.display || cat.title)} COMMANDS`,
        `┃  ${count} available commands`,
        `┣━━━━━━━━━━━━━━━━━━━━━━━┫`,
        `┃`,
        ...slice.map((cmd, i) => {
            const bare = cmd.slice(PREFIX.length).split(' ')[0].toLowerCase();
            const desc = hMap[bare];
            return `┃  ${pad2((page - 1) * CMDS_PER_PAGE + i + 1)}  *${cmd}*${desc ? `  ⌞ _${desc}_` : ''}`;
        }),
        `┃`,
        `┣━━━━━━━━━━━━━━━━━━━━━━━┫`,
        `┃  Page ${page}/${pages}` + (pages > 1 ? `  ·  ${PREFIX}menu ${cat.slug} <page>` : ''),
        `┃  Usage: ${PREFIX}menu ${cat.slug}  ·  ${PREFIX}help ${cat.slug}`,
        `┗━━━━━━━━━━━━━━━━━━━━━━━┛`,
    ].join('\n');

    await sock.sendMessage(chatId, { text: body }, { quoted: message });
}

// ─── Search ──────────────────────────────────────────────────────────────────
async function sendSearchMenu(sock, chatId, message, query) {
    if (!query) {
        return sock.sendMessage(chatId, { text:
            `⌘ Usage: ${PREFIX}menu search <name>\nExample: ${PREFIX}menu search sticker` },
            { quoted: message });
    }
    const q = query.toLowerCase().replace(/^[$.]/, '');
    const results = [];
    for (const cat of CATEGORIES) {
        const matches = cat.cmds.filter(c => c.toLowerCase().replace(/^[$.]/, '').includes(q));
        if (matches.length) results.push({ cat, matches });
    }
    const total = results.reduce((n, r) => n + r.matches.filter(x => x.startsWith(PREFIX)).length, 0);
    const text = results.length
        ? [
            `┏━━〔 ⌬ SEARCH 〕━━┓`,
            `┃  "${query}" — ${total} match${total === 1 ? '' : 'es'}`,
            `┣━━━━━━━━━━━━━━━━━━━━━━━┫`,
            `┃`,
            ...results.flatMap(({ cat, matches }) => [
                `┃  ◈ ${cat.display || cat.title}`,
                ...matches.filter(x => x.startsWith(PREFIX)).map(x => `┃    › *${x}*`),
            ]),
            `┃`,
            `┣━━━━━━━━━━━━━━━━━━━━━━━┫`,
            `┃  Usage: ${PREFIX}menu details <command>`,
            `┗━━━━━━━━━━━━━━━━━━━━━━━┛`,
        ].join('\n')
        : [
            `┏━━〔 ⌬ SEARCH 〕━━┓`,
            `┃  "${query}" — no matches`,
            `┣━━━━━━━━━━━━━━━━━━━━━━━┫`,
            `┃  Try ${PREFIX}menu for the directory`,
            `┗━━━━━━━━━━━━━━━━━━━━━━━┛`,
        ].join('\n');
    await sock.sendMessage(chatId, { text }, { quoted: message });
}

// ─── Command details ─────────────────────────────────────────────────────────
async function sendDetailsMenu(sock, chatId, message, query) {
    if (!query) {
        return sock.sendMessage(chatId, { text:
            `⌘ Usage: ${PREFIX}menu details <command>\nExample: ${PREFIX}menu details ${PREFIX}ping` },
            { quoted: message });
    }
    const q = query.toLowerCase().replace(/^[$.]/, '');
    for (const cat of CATEGORIES) {
        const ownerSee = isPrimaryOwner(message.key?.participant || message.key?.remoteJid || '', sock, message);
        for (const cmd of cat.cmds) {
            if (!cmd.startsWith(PREFIX)) continue;
            const bare = cmd.slice(PREFIX.length).split(' ')[0].toLowerCase();
            if (bare !== q) continue;
            if (!ownerSee && cmd.includes('(owner)')) continue;
            const hMap = helpMap(cat);
            return sock.sendMessage(chatId, { text: [
                `┏━━〔 ⌬ LUX KRYPT MD 〕━━┓`,
                `┃  COMMAND INFORMATION`,
                `┣━━━━━━━━━━━━━━━━━━━━━━━┫`,
                `┃  Command : *${cmd.split(' ')[0]}*`,
                `┃  Category: ${cat.display || cat.title}`,
                `┃  Usage   : ${cmd}`,
                `┃  Status  : Available${cmd.includes('(owner)') ? ' · owner-only' : ''}`,
                `┣━━━━━━━━━━━━━━━━━━━━━━━┫`,
                `┃  ${hMap[bare] || 'Registered command — see ' + PREFIX + 'help ' + cat.slug + ' for full usage.'}`,
                `┗━━━━━━━━━━━━━━━━━━━━━━━┛`,
            ].join('\n') }, { quoted: message });
        }
    }
    await sock.sendMessage(chatId, { text:
        `⌬ "${query}" is not a registered command.\nTry: ${PREFIX}menu search ${q}` },
        { quoted: message });
}

// ─── Category browser (kept for .menu browse) ────────────────────────────────
async function sendCategoryBrowser(sock, chatId, message) {
    const cats = visibleCategories();
    const lines = cats.map((c, i) => `${pad2(i + 1)}  ${(c.display || c.title).padEnd(14)} ${PREFIX}menu ${c.slug} (${pad2(getRealCmds(c.cmds).length)})`);
    await sock.sendMessage(chatId, { text: [
        `⌬ MODULE BROWSER`,
        RULE,
        ...lines,
        RULE,
        `${getTotalCommands()} commands total`,
    ].join('\n') }, { quoted: message });
}

// ─── Main export ─────────────────────────────────────────────────────────────
async function menuCommand(sock, chatId, message, catArg) {
    if (catArg && catArg.trim()) {
        const arg = catArg.trim();
        const parts = arg.split(/\s+/);
        const sub = parts[0].toLowerCase();
        const rest = parts.slice(1).join(' ').trim();
        if (sub === 'search' && rest) return sendSearchMenu(sock, chatId, message, rest);
        if (sub === 'details' && rest) return sendDetailsMenu(sock, chatId, message, rest);
        if (sub === 'browse' || sub === 'list') return sendCategoryBrowser(sock, chatId, message);
        return sendCategoryMenu(sock, chatId, message, arg);
    }
    return sendOverview(sock, chatId, message);
}

module.exports = menuCommand;
module.exports.m = m;
module.exports.RULE = RULE;
module.exports.getRealCmds = getRealCmds;
module.exports.visibleCategories = visibleCategories;
module.exports.getTotalCommands = getTotalCommands;
module.exports.sendCategoryMenu = sendCategoryMenu;
module.exports.sendOverview = sendOverview;
module.exports.helpMap = helpMap;
module.exports.menuCommand = menuCommand;
module.exports.menuFullCommand = menuCommand;
module.exports.sessionOwnerName = sessionOwnerName;
module.exports.uptimeStr = uptimeStr;
module.exports.connectionStatus = connectionStatus;
module.exports.currentMode = currentMode;
