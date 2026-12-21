'use strict';
/**
 * Lux Krypt Md — menu system v5.
 * Mathematical-monospace typography (𝙼𝙰𝙸𝙽 𝚂𝚈𝚂𝚃𝙴𝙼 style), framed header
 * and per-category boxes, commands in normal readable format, channel CTA.
 * Counts come live from the command registry.
 */
const PREFIX = require('../settings').prefix || '.';
const fs = require('fs');
const path = require('path');
const settings = require('../settings');
const { CATEGORIES, findCategory } = require('../lib/categories');
const { isAuthorizedOwnerSession, isPairingOwnerNumber } = require('../lib/isOwner');

const MENU_HEADER_PATH = path.join(__dirname, '../assets/menu-header.png');
let MENU_HEADER_BUFFER = null;
try { MENU_HEADER_BUFFER = fs.readFileSync(MENU_HEADER_PATH); } catch { /* text-only */ }

// ─── Typography: mathematical monospace ──────────────────────────────────────
const MONO_MAP = {};
'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach((c, i) => MONO_MAP[c] = String.fromCodePoint(0x1D670 + i));
'abcdefghijklmnopqrstuvwxyz'.split('').forEach((c, i) => MONO_MAP[c] = String.fromCodePoint(0x1D68A + i));
'0123456789'.split('').forEach((c, i) => MONO_MAP[c] = String.fromCodePoint(0x1D7F6 + i));
const m = (s) => String(s).split('').map(c => MONO_MAP[c] || c).join('');

const GLYPHS = ['⌘', '⟡', '◇', '⌬', '⊹', '◈', '✦', '⬡'];

function visibleCategories() { return CATEGORIES.filter(c => getRealCmds(c.cmds).length > 0); }
function getRealCmds(cmds) { return cmds.filter(c => c.startsWith(PREFIX)); }
function getTotalCommands() {
    let t = 0;
    for (const cat of CATEGORIES) t += getRealCmds(cat.cmds).length;
    return t;
}

// ─── Frames ──────────────────────────────────────────────────────────────────
// ┏━━〔 ⌬ 𝚃𝙸𝚃𝙻𝙴 〔𝟶𝟼〕〕━━┓  /  ┗━━━━━━━━━━…┓
const FRAME_W = 26;

function frameTop(title, count) {
    const t = count === undefined ? `〔 ⌬ ${m(title)} 〕` : `〔 ⌬ ${m(title)} 〔${m(String(count))}〕〕`;
    return `┏━━${t}━━┓`;
}
const frameBottom = () => `┗${'━'.repeat(FRAME_W)}┛`;

// ─── Header info ─────────────────────────────────────────────────────────────
/**
 * The bot owner/name shown in the menu is THIS session's authenticated WhatsApp
 * identity — resolved per session, never from a global owner variable. A paired
 * user's session shows their own profile name; the primary owner's session
 * shows theirs. One session's menu can never display another session's identity.
 */
function sessionOwnerName(sock, message) {
    const fromSock = String((sock && (sock._sessionOwnerName || sock.user?.name || sock.user?.verifiedName)) || '').trim();
    if (fromSock) return fromSock.slice(0, 24);
    // fromMe messages carry the account's own pushName (its WhatsApp profile).
    if (message?.key?.fromMe && message.pushName) return String(message.pushName).trim().slice(0, 24) || settings.botName;
    return settings.botName || 'Lux Krypt Md';
}

function greeting() {
    const h = parseInt(new Date().toLocaleString('en-GB', { timeZone: 'Africa/Lagos', hour: '2-digit', hour12: false }), 10);
    return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : h < 21 ? 'Good evening' : 'Good night';
}

function dateStr() {
    return new Date().toLocaleDateString('en-GB', {
        timeZone: 'Africa/Lagos', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
    });
}

function timeStr() {
    return new Date().toLocaleTimeString('en-GB', { timeZone: 'Africa/Lagos', hour: '2-digit', minute: '2-digit' });
}

function uptimeStr() {
    const t = process.uptime();
    const d = Math.floor(t / 86400), h = Math.floor((t % 86400) / 3600), mnt = Math.floor((t % 3600) / 60);
    return [d && `${d}d`, h && `${h}h`, mnt && `${mnt}m`].filter(Boolean).join(' ') || '<1m';
}

function userMeta(sock, message) {
    const sender = message.key?.participant || message.key?.remoteJid || '';
    const owner = message.key?.fromMe || (isAuthorizedOwnerSession(sock) && isPairingOwnerNumber(sender, sock));
    let level = null, xp = null;
    try {
        const eco = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'economy.json'), 'utf8'));
        const jidRaw = (message.key?.participant || '').split(':')[0].split('@')[0];
        const entry = eco.users?.[`${jidRaw}@s.whatsapp.net`] || eco.users?.[sender] || null;
        if (entry) { level = entry.level ?? null; xp = entry.xp ?? null; }
    } catch { /* no economy data */ }
    return { owner, level, xp };
}

// ─── Send helpers ────────────────────────────────────────────────────────────
function sendText(sock, chatId, message, text, withImage = false) {
    try {
        if (withImage && MENU_HEADER_BUFFER) {
            return sock.sendMessage(chatId, { image: MENU_HEADER_BUFFER, caption: text, mimetype: 'image/png' }, { quoted: message });
        }
    } catch { /* fall through */ }
    return sock.sendMessage(chatId, { text }, { quoted: message });
}

// Interactive quick-action buttons under the overview menu (native buttons
// where supported, clean numbered/text fallback otherwise).
async function sendMenuButtons(sock, chatId, message) {
    try {
        const { sendButtons } = require('../lib/buttons');
        await sendButtons(sock, chatId, {
            text: '⚡ *Quick actions*',
            footer: 'Tap a button or keep using dot commands',
            buttons: [
                { id: 'menu_downloads', label: '⬇️ Downloads menu', hint: PREFIX + 'menu downloader' },
                { id: 'menu_owner', label: '👑 Owner menu', hint: PREFIX + 'menu owner' },
                { id: 'menu_group', label: '👥 Group menu', hint: PREFIX + 'menu group' },
            ],
            quoted: message,
        });
    } catch (err) { console.error('[menu] buttons error:', err.message); }
}

async function channelCTA(sock, chatId, message) {
    const { sendChannelFooter } = require('../lib/channelFooter');
    return sendChannelFooter(sock, chatId, message, '');
}

// ─── Overview ────────────────────────────────────────────────────────────────
async function sendOverview(sock, chatId, message) {
    const cats = visibleCategories();
    const ver = settings.version || '1.0.0';
    const user = (message.pushName || 'User').slice(0, 24);
    const { owner, level, xp } = userMeta(sock, message);
    const role = owner ? 'Owner' : 'User';
    // Actual current mode, read fresh from disk (mirrors main.js enforcement)
    let mode = 'public';
    let modeNote;
    try {
        const modeData = JSON.parse(require('fs').readFileSync('./data/messageCount.json', 'utf8'));
        if (typeof modeData.isPublic === 'boolean') mode = modeData.isPublic ? 'public' : 'private';
    } catch {}
    if (mode === 'private') {
        const { isPrimaryOwner } = require('../lib/isOwner');
        const sender = message.key.participant || message.key.remoteJid;
        modeNote = isPrimaryOwner(sender, sock, message)
            ? 'private — you may use commands'
            : 'private — owner commands only (you are restricted)';
    } else {
        modeNote = 'public — everyone can use public commands';
    }

    const head = [
        frameTop('LUX KRYPT MD'),
        `┃ ⚡ ${m(greeting())}`,
        `┃ 👤 ${m('User')}: ${m(user)}`,
        `┃ ◈ ${m('Bot owner')}: ${m(sessionOwnerName(sock, message))}`,
        `┃ ◈ ${m('Role')}: ${m(role)}`,
        `┃ ◈ ${m('Mode')}: ${m(modeNote)}`,
        level !== null ? `┃ ◈ ${m('Level')}: ${m(String(level))}  │  ${m('XP')}: ${m(String(xp ?? 0))}` : null,
        `┃ ⏳ ${m('Uptime')}: ${m(uptimeStr())}`,
        `┃ 📅 ${m(dateStr())}`,
        `┃ ⏰ ${m(timeStr())} ${m('WAT')}  ·  ${m('v' + ver)}  ·  ◉ ${m('OPERATIONAL')}`,
        `┗━━━━━━━━━━━━━━━━┛`,
    ].filter(Boolean).join('\n');

    // Framed category boxes — up to 6 commands per box, live counts
    const boxes = cats.map((cat, i) => {
        const glyph = GLYPHS[i % GLYPHS.length];
        const cmds = getRealCmds(cat.cmds);
        const count = cmds.length;
        const title = cat.title.split(' ')[0]; // compact heading, e.g. MAIN / AI / MOVIES
        const rows = cmds.slice(0, 6).map(c => `  › *${c}*`).join('\n');
        const more = count > 6 ? `\n  › _…${count - 6} more — *${PREFIX}menu ${cat.slug}*_` : '';
        return [
            `┏━━〔 ${glyph} ${m(title)} 〔${m(String(count))}〕〕━━┓`,
            rows + more,
            frameBottom(),
        ].join('\n');
    });

    const nav = [
        frameTop('NAVIGATION'),
        `  › *${PREFIX}menu* \`<category>\``,
        `  › *${PREFIX}menu search* \`<query>\``,
        `  › *${PREFIX}menu details* \`<command>\``,
        `  › *${PREFIX}help* \`<category>\``,
        frameBottom(),
        ``,
        `        ⌬ ${m('LUX KRYPT MD')}`,
    ].join('\n');

    const body = [head, ``, boxes.join('\n\n'), ``, nav].join('\n');
    await sendText(sock, chatId, message, body, true);
    await channelCTA(sock, chatId, message);
    // Full interactive catalogue: native single-select list over all categories
    // (replaces the 3-button teaser; unsupported clients get the text menu above).
    try {
        const { sendInitialMenu } = require('../lib/interactiveMenu');
        await sendInitialMenu(sock, chatId, message);
    } catch (err) { console.error('[menu] catalogue error:', err.message); }
}

// ─── Category detail ─────────────────────────────────────────────────────────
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
    const cat = findCategory(input);
    if (!cat) {
        return sendText(sock, chatId, message, [
            frameTop('NOT FOUND'),
            `  "${input}" is not a module.`,
            frameBottom(),
            ``,
            ...cats.map((c, i) => `${GLYPHS[i % GLYPHS.length]} *${PREFIX}menu ${c.slug}* 〔${m(String(getRealCmds(c.cmds).length))}〕`),
        ].join('\n')).then(() => channelCTA(sock, chatId, message));
    }

    const senderJid = message.key?.participant || message.key?.remoteJid || '';
    // Owner commands visible only to the PRIMARY OWNER (server-side gates
    // still enforce permissions on execution for everyone).
    const ownerSee = require('../lib/isOwner').isPrimaryOwner(senderJid, sock, message);
    const visibleCmds = ownerSee ? cat.cmds : cat.cmds.filter(c => !c.includes('(owner)'));
    const count = getRealCmds(visibleCmds).length;
    const hMap = helpMap(cat);

    const rows = [];
    for (const cmd of visibleCmds) {
        if (cmd.startsWith('──')) continue;
        if (!cmd.startsWith(PREFIX)) continue;
        const bare = cmd.slice(PREFIX.length).split(' ')[0].toLowerCase();
        const desc = hMap[bare];
        rows.push(`  › *${cmd}*${desc ? `  ⌞ _${desc}_` : ''}`);
    }

    const idx = cats.findIndex(c => c.slug === cat.slug);
    const glyph = GLYPHS[idx % GLYPHS.length];
    const body = [
        frameTop(cat.title.split(' ')[0], count),
        rows.join('\n'),
        frameBottom(),
        ``,
        `›  *${PREFIX}help ${cat.slug}* — full descriptions`,
        `›  *${PREFIX}menu* — index`,
        (cat.altSlugs?.length ? `›  aliases: ${cat.altSlugs.map(s => `*${PREFIX}menu ${s}*`).join('  ')}` : ''),
    ].join('\n');

    await sendText(sock, chatId, message, body);
    await channelCTA(sock, chatId, message);
}

// ─── Search ──────────────────────────────────────────────────────────────────
async function sendSearchMenu(sock, chatId, message, query) {
    if (!query) {
        return sendText(sock, chatId, message,
            `⌘ ${m('Usage')}: *${PREFIX}menu search* \`<name>\`\n⌘ ${m('Example')}: *${PREFIX}menu search* battle`)
            .then(() => channelCTA(sock, chatId, message));
    }
    const q = query.toLowerCase().replace(/^\$/, '');
    const results = [];
    for (const cat of CATEGORIES) {
        const matches = cat.cmds.filter(c => c.toLowerCase().replace(/^\$/, '').includes(q));
        if (matches.length) results.push({ cat, matches });
    }
    const total = results.reduce((n, r) => n + r.matches.length, 0);
    // Fallback: no registry help entry — show the command's real location and
    // its literal usage (never invented content).
    if (!results.length) {
        const q = query.toLowerCase().replace(/^\$/, '');
        let found = null;
        for (const cat of CATEGORIES) {
            const hit = cat.cmds.find(c => c.startsWith(PREFIX) && c.slice(PREFIX.length).split(' ')[0].toLowerCase() === q.replace(PREFIX, ''));
            if (hit) { found = { cat, cmd: hit }; break; }
        }
        if (found) {
            const { sendCategoryWithNav } = require('../lib/interactiveMenu');
            await sendText(sock, chatId, message, [
                frameTop('COMMAND DETAILS'),
                `  › *${found.cmd}*`,
                `  ⌞ _module: ${found.cat.title}_`,
                ``,
                `  ${m('Usage')}: *${found.cmd}* ${found.cmd.split(' ').length > 1 ? '(arguments as listed)' : ''}`,
                `  ${m('Example')}: type *${found.cmd.split(' ')[0]}*`,
                frameBottom(),
            ].join('\n')).then(() => sendCategoryWithNav(sock, chatId, message, found.cat.slug, 0));
            return;
        }
    }
    const text = results.length
        ? [
            frameTop(`SEARCH "${query}"`, total),
            results.map(({ cat, matches }) =>
                `  ⟡ *${cat.title}*\n` + matches.map(mm => `  › *${mm}*`).join('\n')
            ).join('\n'),
            frameBottom(),
            ``,
            `›  *${PREFIX}menu details ${query}* — usage`,
        ].join('\n')
        : [
            frameTop(`SEARCH "${query}"`, 0),
            `  no matching commands`,
            frameBottom(),
            ``,
            `›  *${PREFIX}menu* — index`,
        ].join('\n');
    await sendText(sock, chatId, message, text);
    await channelCTA(sock, chatId, message);
}

// ─── Command details ─────────────────────────────────────────────────────────
async function sendDetailsMenu(sock, chatId, message, query) {
    if (!query) {
        return sendText(sock, chatId, message,
            `⌘ ${m('Usage')}: *${PREFIX}menu details* \`<name>\`\n⌘ ${m('Example')}: *${PREFIX}menu details* ${PREFIX}battle`)
            .then(() => channelCTA(sock, chatId, message));
    }
    const q = query.toLowerCase().replace(/^\$/, '');
    const results = [];
    for (const cat of CATEGORIES) {
        const matches = cat.help.filter(l => l.toLowerCase().replace(/^\$/, '').includes(q));
        if (matches.length) results.push({ cat, matches });
    }
    const text = results.length
        ? [
            frameTop(`DETAILS "${query}"`),
            results.map(({ cat, matches }) =>
                `  ⟡ *${cat.title}*\n` + matches.map(l => `  ${l.replace(/^\$/, PREFIX)}`).join('\n')
            ).join('\n'),
            frameBottom(),
        ].join('\n')
        : [
            frameTop(`DETAILS "${query}"`),
            `  nothing found`,
            frameBottom(),
            ``,
            `›  *${PREFIX}menu search ${query}* — try search`,
        ].join('\n');
    await sendText(sock, chatId, message, text);
    await channelCTA(sock, chatId, message);
}

// ─── Category browser ────────────────────────────────────────────────────────
async function sendCategoryBrowser(sock, chatId, message) {
    const cats = visibleCategories();
    const grouped = [
        ['MAIN SYSTEM', ['owner', 'groups']],
        ['NEURAL ENGINE', ['ai', 'texttools', 'search', 'fonts']],
        ['MEDIA ENGINE', ['movies', 'download', 'media', 'stickers']],
        ['CREATIVE', ['ephoto', 'textpro', 'anime', 'manga']],
        ['AUTOMATION', ['fun', 'gaming', 'generators', 'crypto', 'economy']],
        ['UTILITIES', ['sports', 'tempgen', 'converters', 'language', 'country', 'animals', 'food', 'space', 'bible']],
    ];
    const lines = [];
    const used = new Set();
    for (const [group, slugs] of grouped) {
        const available = slugs.map(s => cats.find(c => c.slug === s)).filter(c => c);
        if (available.length) {
            lines.push(`${GLYPHS[Math.abs(group.length * 3) % GLYPHS.length]} *${m(group)}*`);
            available.forEach(c => { used.add(c.slug); lines.push(`  › *${PREFIX}menu ${c.slug}* 〔${m(String(getRealCmds(c.cmds).length))}〕`); });
            lines.push(``);
        }
    }
    const rest = cats.filter(c => !used.has(c.slug));
    if (rest.length) {
        lines.push(`⊹ *${m('MORE')}*`);
        rest.forEach(c => lines.push(`  › *${PREFIX}menu ${c.slug}* 〔${m(String(getRealCmds(c.cmds).length))}〕`));
        lines.push(``);
    }
    const body = [
        frameTop('MODULE BROWSER'),
        ...lines,
        `›  *${PREFIX}menu* — index`,
        frameBottom(),
        ``,
        `        ⌬ ${m('LUX KRYPT MD')}`,
    ].join('\n');
    await sendText(sock, chatId, message, body);
    await channelCTA(sock, chatId, message);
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
module.exports.frameTop = frameTop;
module.exports.frameBottom = frameBottom;
module.exports.getRealCmds = getRealCmds;
module.exports.visibleCategories = visibleCategories;
module.exports.sendCategoryMenu = sendCategoryMenu;
module.exports.helpMap = helpMap;
module.exports.menuCommand = menuCommand;
module.exports.menuFullCommand = menuCommand;
module.exports.sendOverview = sendOverview;
module.exports.sessionOwnerName = sessionOwnerName;
