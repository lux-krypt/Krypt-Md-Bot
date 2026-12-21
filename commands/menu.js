'use strict';
/**
 * Lux Krypt Md — menu system v7 (approved design).
 * Boxed Unicode terminal aesthetic: mathematical typography for headings and
 * branding, readable command names, tree-style layouts, consistent ◈ ⌬ ⌁ ▸
 * symbols, menu artwork at the top of the main menu. Everything generated
 * from the live command registry — counts and listings are never hardcoded.
 */
const PREFIX = require('../settings').prefix || '.';
const fs = require('fs');
const path = require('path');
const settings = require('../settings');
const { CATEGORIES, findCategory } = require('../lib/categories');
const { isPrimaryOwner } = require('../lib/isOwner');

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

function sendText(sock, chatId, message, text, withImage = false) {
    try {
        if (withImage && MENU_HEADER_BUFFER) {
            return sock.sendMessage(chatId, { image: MENU_HEADER_BUFFER, caption: text, mimetype: 'image/png' }, { quoted: message });
        }
    } catch { /* fall through */ }
    return sock.sendMessage(chatId, { text }, { quoted: message });
}

// ── Main menu ────────────────────────────────────────────────────────────────
// Commands per category shown in the index tree (long categories summarize;
// nothing is dropped — each category is listed with its real count).
const INDEX_CMDS_PER_CAT = 6;

function wrapCommands(cmds, perLine = 3) {
    const rows = [];
    for (let i = 0; i < cmds.length; i += perLine) rows.push(cmds.slice(i, i + perLine).join('  '));
    return rows;
}

async function sendOverview(sock, chatId, message) {
    const cats = visibleCategories();
    const ver = settings.version || '1.0.0';
    const user = (message.pushName || 'User').slice(0, 24);

    const lines = [
        `╭━━━〔 ⌬ ${m('LUX KRYPT MD')} 〕━━━╮`,
        `┃       ${m('WHATSAPP AUTOMATION')}`,
        `┃`,
        `┃  ◈ ${m('USER')}    ⟶ ${user}`,
        `┃  ◈ ${m('PREFIX')}   ⟶ ${PREFIX}`,
        `┃  ◈ ${m('RUNTIME')}  ⟶ ${uptimeStr()}`,
        `┃  ◈ ${m('STATUS')}   ⟶ ${connectionStatus(sock)} · ${currentMode()}`,
        `┃`,
        `┣${RULE}`,
        `┃  〔 ⌬ ${m('COMMAND INDEX')} 〕`,
        `┃`,
    ];
    cats.forEach((cat, i) => {
        const cmds = getRealCmds(cat.cmds);
        const count = cmds.length;
        const head = i === cats.length - 1 ? '└─' : '├─';
        lines.push(`┃  ${head} ◈ ${m(cat.title)} (${count})`);
        const shown = cmds.slice(0, INDEX_CMDS_PER_CAT);
        wrapCommands(shown, 3).forEach(r => lines.push(`┃  │  ${r}`));
        if (count > INDEX_CMDS_PER_CAT) lines.push(`┃  │  … and ${count - INDEX_CMDS_PER_CAT} more`);
    });
    lines.push(
        `┃`,
        `┣${RULE}`,
        `┃  〔 ⌘ ${m('NAVIGATION')} 〕`,
        `┃`,
        `┃  ▸ ${PREFIX}menu <category>`,
        `┃  ▸ ${PREFIX}menu search <query>`,
        `┃  ▸ ${PREFIX}menu details <command>`,
        `┃`,
        `╰━━━━━━〔 ${m('LUX KRYPT')} 〕━━━━━━╯`,
    );

    await sendText(sock, chatId, message, lines.join('\n'), true);
}

// ── Category menu (tree numbering, 12 per page) ──────────────────────────────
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
            `┃  ${m('MODULE NOT FOUND')}`,
            `┃`,
            `┃  "${input}" is not a registered category.`,
            `┃`,
            `┃  ${m('Try')}: ${cats.slice(0, 4).map(c => `${PREFIX}menu ${c.slug}`).join(' · ')}`,
            `┃  ${m('Or')}: ${PREFIX}menu`,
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
        `┃        ${m((cat.title) + ' COMMANDS')}`,
        `┃       ━━━━━━━━━━━━━━━━━`,
        `┃`,
    ];
    slice.forEach((cmd, i) => {
        const branch = i === slice.length - 1 && (page * CMDS_PER_PAGE) >= count ? '└─' : '├─';
        lines.push(`┃  ${branch} ${pad2((page - 1) * CMDS_PER_PAGE + i + 1)}  ⌁ ${cmd}`);
    });
    lines.push(
        `┃`,
        `┣${RULE}`,
        `┃  ◈ ${m('PAGE')}    ⟶ ${pad2(page)} / ${pad2(pages)}`,
        `┃  ◈ ${m('TOTAL')}   ⟶ ${pad2(count)} ${m('COMMANDS')}`,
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

// ── Command details (profile) ────────────────────────────────────────────────
async function sendDetailsMenu(sock, chatId, message, query) {
    if (!query) {
        return sock.sendMessage(chatId, { text:
            `⌘ ${m('Usage')}: ${PREFIX}menu details <command>\n⌘ ${m('Example')}: ${PREFIX}menu details ${PREFIX}tostickervid` },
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
                `┃        ${m('COMMAND PROFILE')}`,
                `┃       ━━━━━━━━━━━━━━━━━`,
                `┃`,
                `┃  ◈ ${m('COMMAND')}`,
                `┃  └─ ${cmd.split(' ')[0]}`,
                `┃`,
                `┃  ◈ ${m('CATEGORY')}`,
                `┃  └─ ${cat.title}`,
                `┃`,
                `┃  ◈ ${m('USAGE')}`,
                `┃  └─ ${cmd}`,
                `┃`,
                `┃  ◈ ${m('STATUS')}`,
                `┃  └─ ● ${cmd.includes('(owner)') ? 'OWNER ONLY' : 'ACTIVE'}`,
                `┃`,
                `┣${RULE}`,
                `┃  ${desc || `Registered command — ${PREFIX}help ${cat.slug}`}`,
                `╰━━━━━━〔 ${m('LUX KRYPT')} 〕━━━━━━╯`,
            ].join('\n') }, { quoted: message });
        }
    }
    await sock.sendMessage(chatId, { text:
        `⌬ "${query}" is not a registered command. ${m('Try')}: ${PREFIX}menu search ${q}` },
        { quoted: message });
}

// ── Search ───────────────────────────────────────────────────────────────────
async function sendSearchMenu(sock, chatId, message, query) {
    if (!query) {
        return sock.sendMessage(chatId, { text:
            `⌘ ${m('Usage')}: ${PREFIX}menu search <query>\n⌘ ${m('Example')}: ${PREFIX}menu search sticker` },
            { quoted: message });
    }
    const q = query.toLowerCase().replace(/^[$.]/, '');
    const results = [];
    for (const cat of CATEGORIES) {
        const matches = cat.cmds.filter(c => c.startsWith(PREFIX) && c.toLowerCase().replace(/^[$.]/, '').includes(q));
        if (matches.length) results.push({ cat, matches });
    }
    const total = results.reduce((n, r) => n + r.matches.length, 0);
    let n = 0;
    const lines = total
        ? [
            `╭━━━〔 ⌬ ${m('SEARCH')} 〕━━━╮`,
            `┃  "${query}" ⟶ ${total} matches`,
            `┃       ━━━━━━━━━━━━━━━━━`,
            `┃`,
            ...results.flatMap(({ cat, matches }) => [
                `┃  ◈ ${m(cat.title)}`,
                ...matches.map(mm => `┃  ${++n < total ? '├─' : '└─'} ${pad2(n)}  ⌁ *${mm}*`),
            ]),
            `┃`,
            `┣${RULE}`,
            `┃  ▸ ${PREFIX}menu details <command>`,
            `╰━━━━━━〔 ${m('LUX KRYPT')} 〕━━━━━━╯`,
        ].join('\n')
        : [
            `╭━━━〔 ⌬ ${m('SEARCH')} 〕━━━╮`,
            `┃  "${query}" ⟶ 0 matches`,
            `┣${RULE}`,
            `┃  ▸ ${PREFIX}menu for the full index`,
            `╰━━━━━━〔 ${m('LUX KRYPT')} 〕━━━━━━╯`,
        ].join('\n');
    await sock.sendMessage(chatId, { text: lines }, { quoted: message });
}

// ── Browser (.menu browse) ───────────────────────────────────────────────────
async function sendCategoryBrowser(sock, chatId, message) {
    const cats = visibleCategories();
    const lines = cats.map((c, i) => `${pad2(i + 1)}  ${m(c.display || c.title)}  ⟶ ${PREFIX}menu ${c.slug} (${pad2(getRealCmds(c.cmds).length)})`);
    await sock.sendMessage(chatId, { text: [
        `╭━━━〔 ⌬ ${m('MODULE BROWSER')} 〕━━━╮`,
        `┃`,
        ...lines.map(l => `┃  ${l}`),
        `┃`,
        `┣${RULE}`,
        `┃  ${getTotalCommands()} commands total`,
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
