'use strict';
/**
 * Lux Krypt Md — menu system V8 (approved design).
 * Boxed Unicode terminal aesthetic: mathematical typography for headings and
 * branding only; commands and dynamic values readable. Owner-aware system
 * info, artwork on the main menu, tree layouts with generous section spacing.
 * Everything generated from the live registry — counts and listings are
 * never hardcoded.
 */
const PREFIX = require('../settings').prefix || '.';
const fs = require('fs');
const path = require('path');
const settings = require('../settings');
const { CATEGORIES, findCategory } = require('../lib/categories');
const { isPrimaryOwner, resolveOwnerNumber } = require('../lib/isOwner');

// ── Artwork ──────────────────────────────────────────────────────────────────
const MENU_HEADER_PATH = path.join(__dirname, '../assets/menu-header.png');
let MENU_HEADER_BUFFER = null;
try { MENU_HEADER_BUFFER = fs.readFileSync(MENU_HEADER_PATH); } catch { /* text-only */ }

// ── Typography: mathematical monospace for HEADINGS/BRANDING only ────────────
const MONO_MAP = {};
'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach((c, i) => MONO_MAP[c] = String.fromCodePoint(0x1D670 + i));
'abcdefghijklmnopqrstuvwxyz'.split('').forEach((c, i) => MONO_MAP[c] = String.fromCodePoint(0x1D68A + i));
'0123456789'.split('').forEach((c, i) => MONO_MAP[c] = String.fromCodePoint(0x1D7F6 + i));
const m = (s) => String(s).split('').map(c => MONO_MAP[c] || c).join('');

const RULE = '━━━━━━━━━━━━━━━━━━━━━━━━━━';
const pad2 = (n) => String(n).padStart(2, '0');

function visibleCategories() { return CATEGORIES.filter(c => getRealCmds(c.cmds).length > 0); }
function getRealCmds(cmds) { return cmds.filter(c => c.startsWith(PREFIX)); }
function getTotalCommands() {
    let t = 0;
    for (const cat of CATEGORIES) t += getRealCmds(cat.cmds).length;
    return t;
}

// ── Owner identification ─────────────────────────────────────────────────────
// OWNER only for the configured primary owner (phone JID, LID, senderPn, or
// lid-map resolution) — never merely for using an owner session.
function requesterIsOwner(sock, message) {
    const jid = (message.key && (message.key.participant || message.key.senderPn || message.key.remoteJid)) || '';
    return isPrimaryOwner(jid, sock, message);
}

function ownerDisplayNumber(sock, message) {
    for (const candidate of [
        message.key && message.key.senderPn,
        message.key && message.key.remoteJid,
        message.key && message.key.participant,
    ]) {
        if (candidate && String(candidate).endsWith('@s.whatsapp.net')) {
            return String(candidate).split('@')[0].split(':')[0];
        }
    }
    const lid = message.key && message.key.participant;
    if (lid && String(lid).endsWith('@lid')) {
        try {
            const map = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/lid-map.json'), 'utf8'));
            const resolved = map[String(lid).split('@')[0]];
            if (resolved) return resolved;
        } catch { /* fall through */ }
    }
    const configured = resolveOwnerNumber && resolveOwnerNumber();
    if (configured && requesterIsOwner(sock, message)) return configured;
    return null;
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

function sendText(sock, chatId, message, text, withImage = false) {
    try {
        if (withImage && MENU_HEADER_BUFFER) {
            return sock.sendMessage(chatId, { image: MENU_HEADER_BUFFER, caption: text, mimetype: 'image/png' }, { quoted: message });
        }
    } catch { /* fall through */ }
    return sock.sendMessage(chatId, { text }, { quoted: message });
}

// ── Main menu (V8) ───────────────────────────────────────────────────────────
const INDEX_DETAIL_CATS = 6;   // categories rendered as full trees in the index
const INDEX_CMDS_PER_CAT = 6;  // commands shown per detailed category

function wrapCommands(cmds, perLine = 3) {
    const rows = [];
    for (let i = 0; i < cmds.length; i += perLine) rows.push(cmds.slice(i, i + perLine).join('  '));
    return rows;
}

async function sendOverview(sock, chatId, message) {
    const cats = visibleCategories();
    const owner = requesterIsOwner(sock, message);
    const num = owner ? ownerDisplayNumber(sock, message) : null;

    const lines = [
        `╭━━━〔 ⌬ ${m('LUX KRYPT MD')} 〕━━━╮`,
        `┃`,
        `┃       ${m('WHATSAPP AUTOMATION')}`,
        `┃`,
        `┣${RULE}`,
        `┃`,
        `┃  ◈ ${m('SYSTEM INFO')}`,
        `┃`,
        `┃  ACCOUNT    ⟶ ${owner ? 'OWNER' : 'USER'}`,
    ];
    if (owner && num) lines.push(`┃  NUMBER     ⟶ ${num}`);
    lines.push(
        `┃  PREFIX     ⟶ ${PREFIX}`,
        `┃  RUNTIME    ⟶ ${uptimeStr()}`,
        `┃  STATUS     ⟶ ${connectionStatus(sock)} · ${currentMode()}`,
        `┃`,
        `┣${RULE}`,
        `┃`,
        `┃  ⌬ ${m('COMMAND INDEX')}`,
        `┃`,
    );
    const detailed = cats.slice(0, INDEX_DETAIL_CATS);
    detailed.forEach((cat, ci) => {
        const cmds = getRealCmds(cat.cmds);
        const head = ci === detailed.length - 1 ? '└─' : '├─';
        lines.push(`┃  ${head} ◈ ${m(cat.title)}`);
        lines.push(`┃  │`);
        wrapCommands(cmds.slice(0, INDEX_CMDS_PER_CAT), 3).forEach(r => lines.push(`┃  │  ${r}`));
        if (cmds.length > INDEX_CMDS_PER_CAT) lines.push(`┃  │  … and ${cmds.length - INDEX_CMDS_PER_CAT} more`);
        lines.push(`┃  │`);
    });
    const rest = cats.slice(INDEX_DETAIL_CATS);
    if (rest.length) {
        lines.push(`┃     ${m('MORE MODULES')}`);
        lines.push(`┃`);
        const names = rest.map(c => c.title);
        const rows = [];
        for (let i = 0; i < names.length; i += 3) rows.push(names.slice(i, i + 3).join(' • '));
        rows.forEach(r => lines.push(`┃     ${r}`));
    }
    lines.push(
        `┃`,
        `┣${RULE}`,
        `┃`,
        `┃  ⌘ ${m('NAVIGATION')}`,
        `┃`,
        `┃  ▸ ${PREFIX}menu <category>`,
        `┃  ▸ ${PREFIX}menu search <query>`,
        `┃  ▸ ${PREFIX}menu details <command>`,
        `┃`,
        `╰━━━━━━〔 ${m('LUX KRYPT')} 〕━━━━━━╯`,
    );

    await sendText(sock, chatId, message, lines.join('\n'), true);
}

// ── Category menu (V8: module info + spaced tree) ────────────────────────────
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
    let slugInput = String(input).trim();
    let pageArg = '';
    const pageMatch = slugInput.match(/^(.*?)\s+(\d+)$/);
    if (pageMatch) { slugInput = pageMatch[1]; pageArg = pageMatch[2]; }

    const cat = findCategory(slugInput);
    if (!cat) {
        return sock.sendMessage(chatId, { text: [
            `╭━━━〔 ⌬ ${m('LUX KRYPT MD')} 〕━━━╮`,
            `┃`,
            `┃       ${m('MODULE NOT FOUND')}`,
            `┃`,
            `┣${RULE}`,
            `┃`,
            `┃  "${input}" is not a registered category.`,
            `┃`,
            `┃  Try: ${cats.slice(0, 4).map(c => `${PREFIX}menu ${c.slug}`).join(' · ')}`,
            `┃  Or:  ${PREFIX}menu`,
            `┃`,
            `╰━━━━━━〔 ${m('LUX KRYPT')} 〕━━━━━━╯`,
        ].join('\n') }, { quoted: message });
    }

    const senderJid = message.key?.participant || message.key?.remoteJid || '';
    const ownerSee = isPrimaryOwner(senderJid, sock, message);
    const visibleCmds = ownerSee ? cat.cmds : cat.cmds.filter(c => !c.includes('(owner)'));
    const cmds = getRealCmds(visibleCmds);
    const count = cmds.length;

    const pages = Math.max(1, Math.ceil(count / CMDS_PER_PAGE));
    const page = Math.min(Math.max(1, parseInt(pageArg, 10) || 1), pages);
    const slice = cmds.slice((page - 1) * CMDS_PER_PAGE, page * CMDS_PER_PAGE);

    const lines = [
        `╭━━━〔 ⌬ ${m('LUX KRYPT MD')} 〕━━━╮`,
        `┃`,
        `┃       ${m((cat.title) + ' COMMANDS')}`,
        `┃       ━━━━━━━━━━━━━━━━━`,
        `┃`,
        `┃  ◈ ${m('MODULE INFO')}`,
        `┃  TOTAL      ⟶ ${count} COMMANDS`,
        `┃  CATEGORY   ⟶ ${cat.title}`,
        `┃`,
        `┣${RULE}`,
        `┃`,
    ];
    slice.forEach((cmd, i) => {
        const branch = i === slice.length - 1 && (page * CMDS_PER_PAGE) >= count ? '└─' : '├─';
        lines.push(`┃  ${branch} ${pad2((page - 1) * CMDS_PER_PAGE + i + 1)}  ⌁ ${cmd}`);
        if (i < slice.length - 1) lines.push(`┃  │`);
    });
    lines.push(
        `┃`,
        `┣${RULE}`,
        `┃`,
        `┃  ◈ PAGE       ⟶ ${pad2(page)} / ${pad2(pages)}`,
        `┃  ◈ COMMANDS   ⟶ ${count}`,
        `┃`,
    );
    if (page < pages) lines.push(`┃  ▸ ${PREFIX}menu ${cat.slug} ${page + 1}`);
    lines.push(
        `┃  ▸ ${PREFIX}help ${cat.slug}`,
        `┃`,
        `╰━━━━━━〔 ${m('LUX KRYPT')} 〕━━━━━━╯`,
    );

    await sock.sendMessage(chatId, { text: lines.join('\n') }, { quoted: message });
}

// ── Command details (V8 profile) ─────────────────────────────────────────────
async function sendDetailsMenu(sock, chatId, message, query) {
    if (!query) {
        return sock.sendMessage(chatId, { text:
            `⌘ Usage: ${PREFIX}menu details <command>\n⌘ Example: ${PREFIX}menu details ${PREFIX}tostickervid` },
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
            const desc = hMap[bare];
            return sock.sendMessage(chatId, { text: [
                `╭━━━〔 ⌬ ${m('LUX KRYPT MD')} 〕━━━╮`,
                `┃`,
                `┃       ${m('COMMAND PROFILE')}`,
                `┃       ━━━━━━━━━━━━━━━━━`,
                `┃`,
                `┃  ◈ ${m('COMMAND')}`,
                `┃`,
                `┃     ${cmd.split(' ')[0]}`,
                `┃`,
                `┃  ◈ ${m('CATEGORY')}`,
                `┃`,
                `┃     ${cat.title}`,
                `┃`,
                `┃  ◈ ${m('DESCRIPTION')}`,
                `┃`,
                ...(desc ? desc.split('\n').map(d => `┃     ${d}`) : [`┃     Registered command — ${PREFIX}help ${cat.slug}`]),
                `┃`,
                `┃  ◈ ${m('USAGE')}`,
                `┃`,
                `┃     ${cmd}`,
                `┃`,
                `┃  ◈ ${m('STATUS')}`,
                `┃`,
                `┃     ● ${cmd.includes('(owner)') ? 'OWNER ONLY' : 'ACTIVE'}`,
                `┃`,
                `╰━━━━━━〔 ${m('LUX KRYPT')} 〕━━━━━━╯`,
            ].join('\n') }, { quoted: message });
        }
    }
    await sock.sendMessage(chatId, { text:
        `⌬ "${query}" is not a registered command. Try: ${PREFIX}menu search ${q}` },
        { quoted: message });
}

// ── Search (V8) ──────────────────────────────────────────────────────────────
async function sendSearchMenu(sock, chatId, message, query) {
    if (!query) {
        return sock.sendMessage(chatId, { text:
            `⌘ Usage: ${PREFIX}menu search <query>\n⌘ Example: ${PREFIX}menu search sticker` },
            { quoted: message });
    }
    const q = query.toLowerCase().replace(/^[$.]/, '');
    const found = [];
    for (const cat of CATEGORIES) {
        for (const c of cat.cmds) {
            if (!c.startsWith(PREFIX)) continue;
            if (c.toLowerCase().replace(/^[$.]/, '').includes(q)) found.push({ cmd: c, cat });
        }
    }
    const total = found.length;
    const lines = [
        `╭━━━〔 ⌬ ${m('LUX KRYPT MD')} 〕━━━╮`,
        `┃`,
        `┃        ${m('COMMAND SEARCH')}`,
        `┃`,
        `┣${RULE}`,
        `┃`,
        `┃  QUERY      ⟶ ${query}`,
        `┃  MATCHES    ⟶ ${pad2(total)}`,
        `┃`,
    ];
    if (total) {
        lines.push(`┃  ┌─ ${pad2(1)}  ⌁ *${found[0].cmd}*`);
        found.slice(1).forEach((f, i) => {
            const branch = i === found.length - 2 ? '└─' : '├─';
            lines.push(`┃  ${branch} ${pad2(i + 2)}  ⌁ *${f.cmd}*`);
        });
        lines.push(
            `┃`,
            `┣${RULE}`,
            `┃`,
            `┃  ▸ ${PREFIX}menu details <command>`,
        );
    } else {
        lines.push(
            `┃  No registered command matches "${query}".`,
            `┃`,
            `┃  ▸ ${PREFIX}menu for the full index`,
        );
    }
    lines.push(`┃`, `╰━━━━━━〔 ${m('LUX KRYPT')} 〕━━━━━━╯`);
    await sock.sendMessage(chatId, { text: lines.join('\n') }, { quoted: message });
}

// ── Browser (.menu browse) ───────────────────────────────────────────────────
async function sendCategoryBrowser(sock, chatId, message) {
    const cats = visibleCategories();
    const lines = cats.map((c, i) => `${pad2(i + 1)}  ${c.title}  ⟶ ${PREFIX}menu ${c.slug} (${pad2(getRealCmds(c.cmds).length)})`);
    await sock.sendMessage(chatId, { text: [
        `╭━━━〔 ⌬ ${m('MODULE BROWSER')} 〕━━━╮`,
        `┃`,
        ...lines.map(l => `┃  ${l}`),
        `┃`,
        `┣${RULE}`,
        `┃`,
        `┃  ${getTotalCommands()} commands total`,
        `┃`,
        `╰━━━━━━〔 ${m('LUX KRYPT')} 〕━━━━━━╯`,
    ].join('\n') }, { quoted: message });
}

// ── Main dispatch ────────────────────────────────────────────────────────────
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

function sessionOwnerName(sock, message) {
    const fromSock = String((sock && (sock._sessionOwnerName || sock.user?.name || sock.user?.verifiedName)) || '').trim();
    if (fromSock) return fromSock.slice(0, 24);
    if (message?.key?.fromMe && message.pushName) return String(message.pushName).trim().slice(0, 24) || settings.botName;
    return settings.botName || 'Lux Krypt Md';
}
