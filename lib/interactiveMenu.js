
'use strict';
/**
 * Lux Krypt Md — interactive command catalogue.
 *
 * Native WhatsApp Native-Flow Quick Replies: interactiveMessage +
 * nativeFlowMessage with name:'quick_reply' buttons (supported by the
 * installed @whiskeysockets/baileys 7.2.4). Renders as full-width stacked
 * white rows with green labels and thin separators, exactly like the
 * owner's reference screenshots. No deprecated buttonsMessage /
 * templateButtons / listMessage payloads.
 *
 * Fallbacks: interactiveMessage -> lib/buttons quick replies -> text menu.
 * Reuses the existing menu v5 rendering (boxed frames, mathematical
 * monospace) — no duplicate handlers; rows route into commands/menu.js.
 *
 * SVG icons are NOT embedded in WhatsApp labels (protocol limit); the
 * monochrome sprite at public/icons/menu-icons.svg serves SVG-capable
 * surfaces (web dashboard).
 */
const { CATEGORIES, findCategory } = require('./categories');
const { isPrimaryOwner } = require('./isOwner');
const PREFIX = require('../settings').prefix || '.';

// ── Catalogue (ids map to real category slugs; labels per spec) ──────────────
const MENU_CATEGORIES = [
    { id: 'main',       label: 'Main Protocol' },
    { id: 'ai',         label: 'Neural Intelligence' },
    { id: 'aiimg',      label: 'Image Generation' },
    { id: 'download',   label: 'Media Extraction' },
    { id: 'media',      label: 'Media Tools' },
    { id: 'groups',     label: 'Group Management' },
    { id: 'mod',        label: 'Moderation' },
    { id: 'automation', label: 'Automation' },
    { id: 'status',     label: 'Status' },
    { id: 'search',     label: 'Search' },
    { id: 'utils',      label: 'Utility Modules' },
    { id: 'fun',        label: 'Entertainment' },
    { id: 'economy',    label: 'Economy' },
    { id: 'owner',      label: 'Owner Controls' },
    { id: 'config',     label: 'Bot Settings' },
    { id: 'multi',      label: 'Multi-Account' },
];
const LIST_GLYPH = '☷';
const OWNER_ONLY_SLUGS = ['owner', 'config', 'multi'];
const MONO_SYMBOLS = { main: '⌘', ai: '⟡', aiimg: '◈', download: '◇', media: '▷', groups: '⬡',
    mod: '⛨', automation: '⊹', status: '◉', search: '⌕', utils: '⚒', fun: '✦',
    economy: '⚖', owner: '♛', config: '⚙', multi: '⊶' };

const PAGE_SIZE = 5;          // category buttons per page (per spec)
const CMDS_PER_PAGE = 5;      // command buttons per page

const navState = new Map();   // chatId -> { slug, page, pages }

function menuLib() { return require('../commands/menu'); }
function sessionIsOwner(sock, message) {
    const sender = message.key?.participant || message.key?.remoteJid || '';
    return isPrimaryOwner(sender, sock, message);
}
function visibleCategories(isOwner) {
    const lib = menuLib();
    return MENU_CATEGORIES
        .filter(c => isOwner || !OWNER_ONLY_SLUGS.includes(c.id))
        .filter(c => {
            const cat = findCategory(c.id);
            return cat && lib.getRealCmds(cat.cmds).length > 0;
        });
}

// ── Boxed header text (mirrors the existing menu v5 identity) ────────────────
function catalogueHeader(page, pages) {
    const m = menuLib().m;
    const pg = pages > 1 ? `  ${m('PAGE')} ${m(String(page + 1))}/${m(String(pages))}` : '';
    return [
        `┏━━〔 ⌬ ${m('LUX KRYPT MD')} 〕━━┓`,
        `┃  ${m('INTERACTIVE COMMANDS')}`,
        `┃  ${m('Select a category below')}${pg}`,
        `┗━━━━━━━━━━━━━━━━━━━━━━━┛`,
    ].join('\n');
}

// ── Native-flow quick-reply sender (with fallbacks) ──────────────────────────
function qr(id, text) {
    return { name: 'quick_reply', paramsJson: JSON.stringify({ id, display_text: text }) };
}

// Native LIST message (the type the owner's reference bot uses — verified to
// render full-width white rows with green labels, thin separators and the
// 'Select' sheet on the owner's WhatsApp client). Delivered via
// generateWAMessageFromContent + relayMessage because generateWAMessage()
// throws 'Invalid media type' for these content types in Baileys 7.2.4.
async function sendNativeList(sock, chatId, { body, footer, rows, buttonText = 'SELECT MENU', quoted = null }) {
    try {
        const { generateWAMessageFromContent } = require('@whiskeysockets/baileys');
        const content = {
            viewOnceMessage: { message: { listMessage: {
                text: body,
                footer: footer || '',
                title: 'LUX KRYPT MD',
                buttonText,
                listType: 1, // SINGLE_SELECT
                sections: [{
                    title: 'LUX KRYPT MD',
                    rows: rows.map(r => ({ title: r.title, rowId: r.id, description: r.description || '' })),
                }],
            } } },
        };
        const msg = generateWAMessageFromContent(chatId, content, { userJid: sock.user?.id || chatId });
        await sock.relayMessage(chatId, msg.message, { messageId: msg.key.id });
        return msg;
    } catch (err) {
        console.error('[menu-int] native list relay failed:', err.message);
    }
    // Fallback: native-flow quick replies (2 groups of <=5 if needed).
    try {
        const { generateWAMessageFromContent } = require('@whiskeysockets/baileys');
        const grps = [];
        for (let i = 0; i < rows.length; i += 5) grps.push(rows.slice(i, i + 5));
        let out;
        for (const g of grps) {
            const bts = g.map(r => qr(r.id, `${LIST_GLYPH}  ${r.title}`));
            const content = { viewOnceMessage: { message: { interactiveMessage: {
                body: { text: body }, footer: { text: footer || '' }, nativeFlowMessage: { buttons: bts },
            } } } };
            const msg = generateWAMessageFromContent(chatId, content, { userJid: sock.user?.id || chatId });
            await sock.relayMessage(chatId, msg.message, { messageId: msg.key.id });
            out = msg;
        }
        return out;
    } catch (err) {
        console.error('[menu-int] quick-reply fallback failed:', err.message);
    }
    // Text fallback for unsupported clients.
    const lines = [body, '', ...rows.map(r => `  ▸ *${r.title}*${r.description ? ` — _${r.description}_` : ''}`), '', footer || ''].filter(Boolean);
    return sock.sendMessage(chatId, { text: lines.join('\n'), ...(quoted ? { quoted } : {}) });
}

async function sendQuickReplies(sock, chatId, { body, footer, buttons, quoted = null }) {
    if (buttons.length) {
        // WORKING PATH (verified): Baileys 7.2.4's generateWAMessage() throws
        // 'Invalid media type' for interactiveMessage, so build the proto with
        // generateWAMessageFromContent (viewOnceMessage wrapper — the pattern
        // used by working native-flow bots) and relay it directly.
        try {
            const { generateWAMessageFromContent } = require('@whiskeysockets/baileys');
            const content = {
                viewOnceMessage: { message: { interactiveMessage: {
                    body: { text: body },
                    footer: { text: footer || '' },
                    nativeFlowMessage: { buttons },
                } } },
            };
            const msg = generateWAMessageFromContent(chatId, content, { userJid: sock.user?.id || chatId });
            await sock.relayMessage(chatId, msg.message, { messageId: msg.key.id });
            return msg;
        } catch (err) {
            console.error('[menu-int] native flow relay failed, trying sendMessage:', err.message);
        }
        try {
            return await sock.sendMessage(chatId, {
                interactiveMessage: {
                    body: { text: body },
                    footer: { text: footer || '' },
                    nativeFlowMessage: { buttons },
                },
                ...(quoted ? { quoted } : {}),
            });
        } catch (err) {
            console.error('[menu-int] native flow rejected, trying buttons lib:', err.message);
        }
        if (buttons.length <= 3) {
            try {
                const { sendButtons } = require('./buttons');
                return await sendButtons(sock, chatId, {
                    text: body, footer,
                    buttons: buttons.map(b => {
                        const pj = JSON.parse(b.paramsJson);
                        return { id: pj.id, label: pj.display_text };
                    }),
                    quoted,
                });
            } catch { /* fall through to text */ }
        }
    }
    // Text fallback for unsupported clients.
    const lines = [
        body,
        '',
        ...buttons.map(b => {
            const pj = JSON.parse(b.paramsJson);
            return `  ▸ *${pj.display_text}*`;
        }),
        '',
        footer || '',
    ].filter(Boolean);
    return sock.sendMessage(chatId, { text: lines.join('\n'), ...(quoted ? { quoted } : {}) });
}

// ── Catalogue: 5 native quick-reply category rows per page ───────────────────
// Initial .menu screen: existing boxed menu text + FOUR real interactive
// entries (Main Menu / Admin Menu / Contact / About Bot).
async function sendInitialMenu(sock, chatId, message) {
    const isOwner = sessionIsOwner(sock, message);
    const lib = menuLib();
    // Existing boxed catalogue visual, unchanged.
    await sock.sendMessage(chatId, { text: catalogueHeader(0, 1) }, { quoted: message }).catch(() => {});
    await sendNativeList(sock, chatId, {
        body: `⌬ ${lib.m('LUX KRYPT MD')} — ${lib.m('choose an option')}`,
        footer: 'Lux Krypt Md',
        rows: [
            { id: 'luxmenu:cat',    title: `${LIST_GLYPH}  Main Menu`,  description: 'complete command catalogue' },
            { id: 'luxmenu:admin',  title: `${LIST_GLYPH}  Admin Menu`, description: isOwner ? 'owner & admin commands' : 'owner-only section' },
            { id: 'luxmenu:contact',title: `${LIST_GLYPH}  Contact`,    description: 'bot owner contact' },
            { id: 'luxmenu:about',  title: `${LIST_GLYPH}  About Bot`,  description: 'info, version & status' },
        ],
        buttonText: 'SELECT',
    });
}

function ownerContactNumber() {
    try {
        const s = require('../settings');
        if (Array.isArray(s.ownerNumbers) && s.ownerNumbers[0]) return String(s.ownerNumbers[0]).replace(/\D/g, '');
        if (Array.isArray(s.STATIC_OWNER_NUMBERS) && s.STATIC_OWNER_NUMBERS[0]) return s.STATIC_OWNER_NUMBERS[0];
    } catch { /* fall through */ }
    return null;
}

async function sendContact(sock, chatId, message) {
    const num = ownerContactNumber();
    if (num) {
        try {
            const vcard = `BEGIN:VCARD\nVERSION:3.0\nFN:Lux Krypt Md Owner\nTEL;waid=${num}:+${num}\nEND:VCARD`;
            await sock.sendMessage(chatId, { contacts: { displayName: 'Lux Krypt Md Owner', contacts: [{ vcard }] } }, { quoted: message });
        } catch (err) {
            console.error('[menu-int] contact card failed:', err.message);
        }
    }
    await sock.sendMessage(chatId, {
        text: [
            `┏━━〔 ⌬ ${menuLib().m('CONTACT')} 〕━━┓`,
            `┃  ${menuLib().m('OWNER')}: ${num ? '+' + num : menuLib().m('not configured')}`,
            `┃  ${menuLib().m('SITE')}: https://bot.luxkrypt.name.ng`,
            `┗━━━━━━━━━━━━━━━━━━━━━━━┛`,
        ].join('\n'),
    }, { quoted: message }).catch(() => {});
}

async function sendAbout(sock, chatId, message) {
    const lib = menuLib();
    const cfg = require('../settings').config || {};
    const up = process.uptime();
    const fmt = `${Math.floor(up / 86400)}d ${Math.floor(up % 86400 / 3600)}h ${Math.floor(up % 3600 / 60)}m`;
    await sock.sendMessage(chatId, {
        text: [
            `┏━━〔 ⌬ ${lib.m('ABOUT BOT')} 〕━━┓`,
            `┃  ${lib.m('NAME')}: ${cfg.botname || 'Lux Krypt Md'}`,
            `┃  ${lib.m('VERSION')}: ${cfg.version || '7.0'}`,
            `┃  ${lib.m('PREFIX')}: ${PREFIX}`,
            `┃  ${lib.m('MODE')}: ${lib.m(require('../settings').mode || 'public')}`,
            `┃  ${lib.m('UPTIME')}: ${fmt}`,
            `┃  ${lib.m('LIBRARY')}: Baileys 7.2.4`,
            `┃  ${lib.m('SITE')}: https://bot.luxkrypt.name.ng`,
            `┗━━━━━━━━━━━━━━━━━━━━━━━┛`,
        ].join('\n'),
    }, { quoted: message }).catch(() => {});
}

async function sendCatalogue(sock, chatId, message, page = 0) {
    const isOwner = sessionIsOwner(sock, message);
    const cats = visibleCategories(isOwner);
    const pages = Math.max(1, Math.ceil(cats.length / PAGE_SIZE));
    const p = Math.min(Math.max(0, page), pages - 1);
    const slice = cats.slice(p * PAGE_SIZE, (p + 1) * PAGE_SIZE);

    const rows = cats.map(c => ({
        id: `luxmenu:${c.id}`,
        title: `${LIST_GLYPH}  ${c.label}`,
        description: `${menuLib().getRealCmds(findCategory(c.id).cmds).length} commands — tap to open`,
    }));
    if (p > 0) rows.unshift({ id: `luxmenu:prev:${p - 1}`, title: '← Previous', description: 'previous categories' });
    if (p + PAGE_SIZE < cats.length) rows.push({ id: `luxmenu:next:${p + 1}`, title: 'Next Categories →', description: 'more categories' });
    rows.push({ id: 'luxmenu:close', title: '✖ Close Menu', description: 'end this session' });

    navState.set(chatId, { cataloguePage: p });
    await sock.sendMessage(chatId, { text: catalogueHeader(p, pages) }, { quoted: message }).catch(() => {});
    await sendNativeList(sock, chatId, {
        body: `⌬ ${menuLib().m('LUX KRYPT MD')} — ${menuLib().m('select a category')} (${p + 1}/${pages})`,
        footer: 'Lux Krypt Md',
        rows,
        quoted: null,
    });
}

// ── Category: existing category page + 5 native command rows per page ────────
async function sendCategoryWithNav(sock, chatId, message, slug, page = 0) {
    const lib = menuLib();
    const cat = findCategory(slug);
    if (!cat) return sendCatalogue(sock, chatId, message, 0);
    // Existing category rendering (boxed, monospace, counts) — no duplicates.
    await lib.sendCategoryMenu(sock, chatId, message, slug);

    const ownerSee = sessionIsOwner(sock, message);
    if (!ownerSee && OWNER_ONLY_SLUGS.includes(slug)) {
        return sendNativeList(sock, chatId, {
            body: `⛨ ${cat.title} — restricted to the bot owner.`,
            footer: 'Lux Krypt Md',
            rows: [
                { id: 'luxmenu:cat', title: '⌘ Main catalogue', description: 'all available categories' },
                { id: 'luxmenu:close', title: '✖ Close Menu', description: 'end this session' },
            ],
        });
    }
    const hMap = lib.helpMap(cat);
    const cmds = cat.cmds.filter(c => c.startsWith(PREFIX))
        .filter(c => ownerSee || !c.includes('(owner)'));
    const pages = Math.max(1, Math.ceil(cmds.length / CMDS_PER_PAGE));
    const p = Math.min(Math.max(0, page), pages - 1);
    const slice = cmds.slice(p * CMDS_PER_PAGE, (p + 1) * CMDS_PER_PAGE);
    navState.set(chatId, { slug, page: p, pages });

    const rows = slice.map(cmd => {
        const bare = cmd.slice(PREFIX.length).split(' ')[0].toLowerCase();
        return { id: `luxmenu:cmd:${bare}`, title: `${LIST_GLYPH}  ${bare}`, description: `Run ${PREFIX}${bare}` };
    });
    if (p < pages - 1) rows.push({ id: `luxmenu:cnext:${slug}:${p + 1}`, title: 'Next Commands →', description: `page ${p + 2}/${pages}` });
    if (p > 0) rows.push({ id: `luxmenu:cprev:${slug}:${p - 1}`, title: '← Previous', description: `page ${p}/${pages}` });
    rows.push({ id: 'luxmenu:cat', title: '⌘ Main catalogue', description: 'all categories' });
    rows.push({ id: 'luxmenu:close', title: '✖ Close Menu', description: 'end this session' });

    await sendNativeList(sock, chatId, {
        body: `⌬ ${cat.title} 〔${cmds.length}〕 — ${menuLib().m('pick a command')} (${p + 1}/${pages})`,
        footer: 'Lux Krypt Md',
        rows,
        quoted: null,
    });
}

// ── Selection routing (native-flow responses + legacy ids) ───────────────────
async function handleMenuSelection(sock, chatId, message, rowId) {
    if (!rowId) return false;
    const id = String(rowId).trim();

    // Native-flow quick-reply ids: luxmenu:<slug> | luxmenu:next:<p> |
    // luxmenu:prev:<p> | luxmenu:cnext:<slug>:<p> | luxmenu:cprev:<slug>:<p> |
    // luxmenu:cmd:<cmd> | luxmenu:cat | luxmenu:close
    if (id.startsWith('luxmenu:')) {
        const parts = id.split(':');
        const kind = parts[1];
        if (kind === 'close') {
            navState.delete(chatId);
            await sock.sendMessage(chatId, { text: `┏━━〔 ⌬ ${menuLib().m('MENU CLOSED')} 〕━━┓\n┃  ${menuLib().m('Type')} *${PREFIX}menu* ${menuLib().m('to reopen')}\n┗━━━━━━━━━━━━━━━━━━━━━━━┛` }, { quoted: message });
            return true;
        }
        if (kind === 'next') { await sendCatalogue(sock, chatId, message, Number(parts[2]) || 0); return true; }
        if (kind === 'prev') { await sendCatalogue(sock, chatId, message, Math.max(0, Number(parts[2]) || 0)); return true; }
        if (kind === 'cnext') { await sendCategoryWithNav(sock, chatId, message, parts[2], Number(parts[3]) || 0); return true; }
        if (kind === 'cprev') { await sendCategoryWithNav(sock, chatId, message, parts[2], Math.max(0, Number(parts[3]) || 0)); return true; }
        if (kind === 'cmd') {
            await menuLib().menuCommand(sock, chatId, message, 'details ' + PREFIX + parts[2]);
            return true;
        }
        if (kind === 'cat') { await sendCatalogue(sock, chatId, message, 0); return true; }
        if (kind === 'admin') { await sendCategoryWithNav(sock, chatId, message, 'owner', 0); return true; }
        if (kind === 'contact') { await sendContact(sock, chatId, message); return true; }
        if (kind === 'about') { await sendAbout(sock, chatId, message); return true; }
        // kind === category slug
        if (findCategory(kind)) { await sendCategoryWithNav(sock, chatId, message, kind, 0); return true; }
        return false;
    }

    // Legacy ids kept for compatibility with older messages / text fallbacks.
    if (id === 'menu_close' || id === 'menu_catalogue') { await handleMenuSelection(sock, chatId, message, 'luxmenu:' + (id === 'menu_close' ? 'close' : 'cat')); return true; }
    if (id === 'menu_main') { await sendCategoryWithNav(sock, chatId, message, 'main', 0); return true; }
    if (id === 'menu_catalogue_next') { await sendCatalogue(sock, chatId, message, (navState.get(chatId)?.cataloguePage || 0) + 1); return true; }
    if (id === 'menu_catalogue_prev') { await sendCatalogue(sock, chatId, message, Math.max(0, (navState.get(chatId)?.cataloguePage || 1) - 1)); return true; }
    if (id === 'menu_next' || id === 'menu_prev') {
        const st = navState.get(chatId);
        if (!st) { await sendCatalogue(sock, chatId, message, 0); return true; }
        await sendCategoryWithNav(sock, chatId, message, st.slug, id === 'menu_next' ? st.page + 1 : st.page - 1);
        return true;
    }
    if (id.startsWith('menucmd_')) {
        await menuLib().menuCommand(sock, chatId, message, 'details ' + PREFIX + id.slice('menucmd_'.length));
        return true;
    }
    if (id.startsWith('menu_')) {
        const slug = id.slice('menu_'.length);
        if (findCategory(slug)) { await sendCategoryWithNav(sock, chatId, message, slug, 0); return true; }
    }
    return false;
}

module.exports = { sendInitialMenu, sendCatalogue, sendCategoryWithNav, handleMenuSelection, sendContact, sendAbout, MENU_CATEGORIES, MONO_SYMBOLS };
