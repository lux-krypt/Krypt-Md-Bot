'use strict';
/**
 * Lux Krypt Md — menu system V13 (approved thin-frame design).
 * `│` framed cards, `▸ command   description` rows, per-module icons,
 * tree-style account block. Commands, categories and counts come from the
 * live registry; descriptions only from registry help metadata — never
 * invented. Text-only, no interactive elements. No phone numbers/JIDs.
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

// ── Typography: math font for headings/branding only ────────────────────────
const MONO_MAP = {};
'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach((c, i) => MONO_MAP[c] = String.fromCodePoint(0x1D670 + i));
'abcdefghijklmnopqrstuvwxyz'.split('').forEach((c, i) => MONO_MAP[c] = String.fromCodePoint(0x1D68A + i));
'0123456789'.split('').forEach((c, i) => MONO_MAP[c] = String.fromCodePoint(0x1D7F6 + i));
const m = (s) => String(s).split('').map(c => MONO_MAP[c] || c).join('');

// ── Frame (approved thin design) ─────────────────────────────────────────────
const BODY_W = 34;                          // inner width between │ bars
const pad2 = (n) => String(n).padStart(2, '0');

// Display width: mathematical-alphabet glyphs render ~2 cells on WhatsApp.
const isMathCh = (ch) => {
    const c = ch.codePointAt(0);
    return c >= 0x1D400 && c <= 0x1D7FF;
};
function dispW(s) { return [...String(s)].length; }
function rpad(s, w) { s = String(s); const d = dispW(s); return d >= w ? s : s + ' '.repeat(w - d); }
function clip(s, w) {
    s = String(s);
    if (dispW(s) <= w) return s;
    let out = ''; let d = 0;
    for (const ch of s) { if (d + 1 > w - 1) break; out += ch; d += 1; }
    return out + '…';
}

const TOP = (icon, label) => {
    const inner = `${icon || ''} ${m(label)}`.trim();
    return `╭─〔 ${inner} 〕${'─'.repeat(Math.max(3, BODY_W + 2 - dispW(inner) - 3))}╮`;
};
const DIV = '├' + '─'.repeat(BODY_W) + '┤';
const BOTTOM = (label) => {
    const inner = label ? `〔 ${label} 〕` : '';
    const dashes = Math.max(3, BODY_W + 2 - dispW(inner) - 3);
    const left = Math.floor(dashes / 2);
    return `╰${'─'.repeat(left)}${inner}${'─'.repeat(dashes - left)}╯`;
};
const ROW = (s) => `│${rpad(s, BODY_W)}│`;
const BLANK = () => ROW('');

// ── Modules: icons + presentation labels (registry slugs unchanged) ──────────
const FEATURED = [
    { slug: 'main',   label: 'CORE SYSTEM',       icon: '⌬', nav: 'Core' },
    { slug: 'ai',     label: 'NEURAL ENGINE',     icon: '✦', nav: 'Neural' },
    { slug: 'aiimg',  label: 'IMAGE STUDIO',      icon: '◰', nav: 'Studio' },
    { slug: 'media',  label: 'MEDIA SUITE',       icon: '▷', nav: 'Media' },
    { slug: 'groups', label: 'GROUP CONTROL',     icon: '◎', nav: 'Group' },
    { slug: 'mod',    label: 'MODERATION SHIELD', icon: '⛨', nav: 'Shield' },
];
const MODULE_ICONS = { main: '⌬', ai: '✦', aiimg: '◰', download: '⤓', media: '▷',
    groups: '◎', mod: '⛨', automation: '✦', status: '◔', search: '⌕',
    utils: '⚙', fun: '♪', economy: '◆', owner: '⌘', config: '⚙', multi: '⇄' };

function visibleCategories() { return CATEGORIES.filter(c => getRealCmds(c.cmds).length > 0); }
function getRealCmds(cmds) { return cmds.filter(c => c.startsWith(PREFIX)); }
function getTotalCommands() {
    let t = 0;
    for (const cat of CATEGORIES) t += getRealCmds(cat.cmds).length;
    return t;
}

// ── Owner identification (unchanged authorization paths) ─────────────────────
function requesterIsOwner(sock, message) {
    const jid = (message.key && (message.key.participant || message.key.senderPn || message.key.remoteJid)) || '';
    return isPrimaryOwner(jid, sock, message);
}

// Profile name for the menu — never a phone number or JID.
function profileName(sock, message) {
    const push = String((message && message.pushName) || '').trim();
    if (push) return push.slice(0, 24);
    const fromSock = String((sock && (sock.user && (sock.user.name || sock.user.verifiedName))) || '').trim();
    if (fromSock) return fromSock.slice(0, 24);
    return 'Lux Krypt User';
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

// ── Registry help metadata (descriptions never invented) ─────────────────────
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

// `▸ .cmd      <desc>` — display-width padded; desc only when metadata exists
function cmdRows(cmds, descs) {
    const rows = [];
    for (const cmd of cmds) {
        const bare = cmd.slice(PREFIX.length).split(' ')[0];
        const desc = descs && descs[bare];
        const label = rpad(`  ▸ ${cmd}`, 17);
        rows.push(desc ? clip(`${label} ${desc}`, BODY_W - 1) : label.trimEnd());
    }
    return rows;
}

// ── Main menu (V13) ──────────────────────────────────────────────────────────
async function sendOverview(sock, chatId, message) {
    const owner = requesterIsOwner(sock, message);
    const name = profileName(sock, message);
    const cats = visibleCategories();
    const featuredSlugs = FEATURED.map(f => f.slug);
    const extras = cats.filter(c => !featuredSlugs.includes(c.slug));

    const lines = [
        TOP('⬡', 'LUX KRYPT MD'),
        ROW(`  ${m('WHATSAPP')} • ${m('AUTOMATION')}`),
        DIV,
        BLANK(),
        ROW(`  ◈ ${m('ACCOUNT')}`),
        ROW(`  ├─ User     › ${name}`),
        ROW(`  ├─ Access   › ${owner ? 'OWNER' : 'USER'}`),
        ROW(`  └─ Prefix   › [ ${PREFIX} ]`),
        BLANK(),
        ROW(`  ◈ ${m('SYSTEM')}`),
        ROW(`  ├─ Uptime   › ${uptimeStr()}`),
        ROW(`  └─ Status   › ● ${connectionStatus(sock)}`),
        BLANK(),
        DIV,
        ROW(`  ⬡ ${m('MODULES')}`),
        BLANK(),
    ];
    FEATURED.forEach((f, i) => {
        const cat = cats.find(c => c.slug === f.slug);
        if (!cat) return;
        lines.push(ROW(`  [${pad2(i + 1)}] ${f.icon} ${rpad(f.nav, 9)}› ${PREFIX}menu ${cat.slug}`));
    });
    lines.push(
        BLANK(),
        ROW(`  ⊞ ${m('EXTRA')}`),
    );
    const exNames = extras.map(c => c.title);
    for (let i = 0; i < exNames.length; i += 2) {
        const n1 = rpad(clip(exNames[i], 14), 16);
        const n2 = clip(exNames[i + 1] || '', 14);
        lines.push(ROW(`    ${n1}${n2 ? ' ' + n2 : ''}`));
    }
    lines.push(
        BLANK(),
        DIV,
        ROW(`  ⌘ ${m('NAVIGATION')}`),
        ROW(`  ▸ ${PREFIX}menu <category>`),
        ROW(`  ▸ ${PREFIX}menu search <query>`),
        ROW(`  ▸ ${PREFIX}menu details <cmd>`),
        BLANK(),
        BOTTOM('v2.0'),
    );

    await sendText(sock, chatId, message, lines.join('\n'), true);
}

// ── Category card (V13: ▸ rows, paged, Usage line when metadata exists) ─────
const CMDS_PER_PAGE = 12;

async function sendCategoryMenu(sock, chatId, message, input) {
    const cats = visibleCategories();
    let slugInput = String(input).trim();
    let pageArg = '';
    const pageMatch = slugInput.match(/^(.*?)\s+(\d+)$/);
    if (pageMatch) { slugInput = pageMatch[1]; pageArg = pageMatch[2]; }

    const cat = findCategory(slugInput);
    if (!cat) {
        return sock.sendMessage(chatId, { text: [
            TOP('⬡', 'MODULE NOT FOUND'),
            BLANK(),
            ROW(`  "${clip(input, 24)}" is not a`),
            ROW('  registered category.'),
            BLANK(),
            ROW(`  Try: ${cats.slice(0, 3).map(c => `${PREFIX}menu ${c.slug}`).join(' ')}`),
            ROW(`  Or:  ${PREFIX}menu`),
            BLANK(),
            BOTTOM('.menu to return'),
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

    const feat = FEATURED.find(f => f.slug === cat.slug);
    const icon = feat ? feat.icon : (MODULE_ICONS[cat.slug] || '◈');
    const label = feat ? feat.label : cat.title;
    const descs = helpMap(cat);
    const firstUsage = slice.find(c => descs[c.slice(PREFIX.length).split(' ')[0]]);

    const lines = [
        TOP(icon, label),
        BLANK(),
        ...cmdRows(slice, descs).map(r => ROW(r)),
        BLANK(),
    ];
    if (pages > 1) {
        lines.push(ROW(`  Page › ${pad2(page)} / ${pad2(pages)}   Total › ${count}`));
        if (page < pages) lines.push(ROW(`  Next › ${PREFIX}menu ${cat.slug} ${page + 1}`));
    }
    if (firstUsage) lines.push(ROW(`  Usage › ${clip(firstUsage, BODY_W - 10)}`));
    lines.push(BLANK(), BOTTOM('.menu to return'));

    await sock.sendMessage(chatId, { text: lines.join('\n') }, { quoted: message });
}

// ── Command profile (V13 framing) ────────────────────────────────────────────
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
            const descs = helpMap(cat);
            const desc = descs[bare];
            return sock.sendMessage(chatId, { text: [
                TOP('⌬', 'COMMAND PROFILE'),
                BLANK(),
                ROW(`  ▸ ${m('COMMAND')}   ${cmd.split(' ')[0]}`),
                ROW(`  ▸ ${m('CATEGORY')} ${clip(cat.title, 22)}`),
                BLANK(),
                ROW(`  ${m('DESCRIPTION')}`),
                ROW(`  ${clip(desc || 'Registered command', BODY_W - 4)}`),
                BLANK(),
                ROW(`  ▸ ${m('USAGE')}    ${cmd}`),
                ROW(`  ▸ ${m('STATUS')}   ● ${cmd.includes('(owner)') ? 'OWNER ONLY' : 'ACTIVE'}`),
                BLANK(),
                BOTTOM('.menu to return'),
            ].join('\n') }, { quoted: message });
        }
    }
    await sock.sendMessage(chatId, { text:
        `⌬ "${query}" is not a registered command. Try: ${PREFIX}menu search ${q}` },
        { quoted: message });
}

// ── Search (V13) ─────────────────────────────────────────────────────────────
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
            if (c.toLowerCase().replace(/^[$.]/, '').includes(q)) found.push(c);
        }
    }
    const total = found.length;
    const shown = Math.min(total, 12);
    const lines = [
        TOP('⌕', 'COMMAND SEARCH'),
        BLANK(),
        ROW(`  Query › ${clip(query, 24)}`),
        ROW(`  Matches › ${pad2(total)}`),
        BLANK(),
        ...found.slice(0, shown).map((c, i) =>
            ROW(`  ${i === shown - 1 ? '└─' : '├─'} ${pad2(i + 1)}  › ${c}`)),
    ];
    if (total > shown) lines.push(ROW(`  … and ${total - shown} more`));
    lines.push(
        BLANK(),
        total ? ROW(`  ▸ ${PREFIX}menu details <cmd>`) : ROW(`  ▸ ${PREFIX}menu for the full index`),
        BLANK(),
        BOTTOM('.menu to return'),
    );
    await sock.sendMessage(chatId, { text: lines.join('\n') }, { quoted: message });
}

// ── Browser (.menu browse) ───────────────────────────────────────────────────
async function sendCategoryBrowser(sock, chatId, message) {
    const cats = visibleCategories();
    const lines = [];
    cats.forEach((c, i) => {
        lines.push(ROW(`  [${pad2(i + 1)}] ${(MODULE_ICONS[c.slug] || '◈') + ' ' + clip(c.title, 22)}`));
        lines.push(ROW(`      › ${PREFIX}menu ${c.slug} (${getRealCmds(c.cmds).length})`));
    });
    await sock.sendMessage(chatId, { text: [
        TOP('⬡', 'MODULE BROWSER'),
        BLANK(),
        ...lines,
        BLANK(),
        ROW(`  ${getTotalCommands()} commands total`),
        BLANK(),
        BOTTOM('.menu to return'),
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

function sessionOwnerName(sock, message) {
    const fromSock = String((sock && (sock._sessionOwnerName || sock.user?.name || sock.user?.verifiedName)) || '').trim();
    if (fromSock) return fromSock.slice(0, 24);
    if (message?.key?.fromMe && message.pushName) return String(message.pushName).trim().slice(0, 24) || settings.botName;
    return settings.botName || 'Lux Krypt Md';
}

module.exports = menuCommand;
module.exports.m = m;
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
