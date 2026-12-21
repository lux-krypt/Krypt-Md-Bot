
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
async function sendCatalogue(sock, chatId, message, page = 0) {
    const isOwner = sessionIsOwner(sock, message);
    const cats = visibleCategories(isOwner);
    const pages = Math.max(1, Math.ceil(cats.length / PAGE_SIZE));
    const p = Math.min(Math.max(0, page), pages - 1);
    const slice = cats.slice(p * PAGE_SIZE, (p + 1) * PAGE_SIZE);

    const buttons = slice.map(c => qr(`luxmenu:${c.id}`, `${LIST_GLYPH}  ${c.label}`));
    if (p + PAGE_SIZE < cats.length) buttons.push(qr(`luxmenu:next:${p + 1}`, 'Next Categories →'));
    if (p > 0) buttons.push(qr(`luxmenu:prev:${p - 1}`, '← Previous'));
    buttons.push(qr('luxmenu:close', '✖ Close Menu'));

    navState.set(chatId, { cataloguePage: p });
    await sock.sendMessage(chatId, { text: catalogueHeader(p, pages) }, { quoted: message }).catch(() => {});
    await sendQuickReplies(sock, chatId, {
        body: `⌬ ${menuLib().m('LUX KRYPT MD')} — ${menuLib().m('select a category')}`,
        footer: 'Lux Krypt Md',
        buttons,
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
        return sendQuickReplies(sock, chatId, {
            body: `⛨ ${cat.title} — restricted to the bot owner.`,
            footer: 'Lux Krypt Md',
            buttons: [qr('luxmenu:cat', '⌘ Main catalogue'), qr('luxmenu:close', '✖ Close Menu')],
        });
    }
    const hMap = lib.helpMap(cat);
    const cmds = cat.cmds.filter(c => c.startsWith(PREFIX))
        .filter(c => ownerSee || !c.includes('(owner)'));
    const pages = Math.max(1, Math.ceil(cmds.length / CMDS_PER_PAGE));
    const p = Math.min(Math.max(0, page), pages - 1);
    const slice = cmds.slice(p * CMDS_PER_PAGE, (p + 1) * CMDS_PER_PAGE);
    navState.set(chatId, { slug, page: p, pages });

    const buttons = slice.map(cmd => {
        const bare = cmd.slice(PREFIX.length).split(' ')[0].toLowerCase();
        return qr(`luxmenu:cmd:${bare}`, `${LIST_GLYPH}  ${bare}${hMap[bare] ? '' : ''}`);
    });
    if (p < pages - 1) buttons.push(qr(`luxmenu:cnext:${slug}:${p + 1}`, 'Next Commands →'));
    if (p > 0) buttons.push(qr(`luxmenu:cprev:${slug}:${p - 1}`, '← Previous'));
    buttons.push(qr('luxmenu:cat', '⌘ Main catalogue'));
    buttons.push(qr('luxmenu:close', '✖ Close Menu'));

    await sendQuickReplies(sock, chatId, {
        body: `⌬ ${cat.title} 〔${cmds.length}〕 — ${menuLib().m('pick a command')} (${p + 1}/${pages})`,
        footer: 'Lux Krypt Md',
        buttons,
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

module.exports = { sendCatalogue, sendCategoryWithNav, handleMenuSelection, MENU_CATEGORIES, MONO_SYMBOLS };
