'use strict';
/**
 * Lux Krypt Md — interactive command catalogue.
 *
 * Native WhatsApp controls (interactiveMessage / native flow single-select
 * list) with graceful fallback: buttons → formatted text. Reuses the existing
 * menu v5 rendering (mathematical monospace, boxed frames) — no duplicate
 * handlers; category/command rows route into commands/menu.js exports.
 *
 * Note: WhatsApp button/list labels are plain text — SVG icons are NOT
 * embedded there. Monochrome SVG icon set lives at public/icons/menu-icons.svg
 * for the web dashboard and other SVG-capable surfaces.
 */
const { CATEGORIES, findCategory } = require('./categories');
const { isPrimaryOwner } = require('./isOwner');
const PREFIX = require('../settings').prefix || '.';

// ── Catalogue definition (titles per spec, ids map to real category slugs) ──
// Titles exactly as in the owner's reference screenshots (native WhatsApp
// list rows render full-width white rows with green labels + separators).
const MENU_BUTTONS = [
    { id: 'menu_main',       title: 'Main Protocol',      slug: 'main',      icon: 'command' },
    { id: 'menu_ai',         title: 'Neural Intelligence',slug: 'ai',        icon: 'brain' },
    { id: 'menu_image',      title: 'Image Generation',   slug: 'aiimg',     icon: 'image' },
    { id: 'menu_download',   title: 'Media Extraction',   slug: 'download',  icon: 'download' },
    { id: 'menu_media',      title: 'Media Tools',        slug: 'media',     icon: 'play' },
    { id: 'menu_groups',     title: 'Group Management',   slug: 'groups',    icon: 'users' },
    { id: 'menu_mod',        title: 'Moderation',         slug: 'mod',       icon: 'shield' },
    { id: 'menu_automation', title: 'Automation',         slug: 'automation',icon: 'workflow' },
    { id: 'menu_status',     title: 'Status',             slug: 'status',    icon: 'status' },
    { id: 'menu_search',     title: 'Search',             slug: 'search',    icon: 'search' },
    { id: 'menu_utils',      title: 'Utility Modules',    slug: 'utils',     icon: 'toolbox' },
    { id: 'menu_fun',        title: 'Entertainment',      slug: 'fun',       icon: 'gamepad' },
    { id: 'menu_economy',    title: 'Economy',            slug: 'economy',   icon: 'wallet' },
    { id: 'menu_owner',      title: 'Owner Controls',     slug: 'owner',     icon: 'crown' },
    { id: 'menu_config',     title: 'Bot Settings',       slug: 'config',    icon: 'gear' },
    { id: 'menu_multi',      title: 'Multi-Account',      slug: 'multi',     icon: 'users' },
];
// Categories visible only to the primary owner / session owner.
const OWNER_ONLY_SLUGS = ['owner', 'config', 'multi'];

const MONO_SYMBOLS = { main: '⌘', ai: '⟡', aiimg: '◈', download: '◇', media: '▷', groups: '⬡',
    mod: '⛨', automation: '⊹', status: '◉', search: '⌕', utils: '⚒', fun: '✦',
    economy: '⚖', owner: '♛', config: '⚙', multi: '⊶' };

// Per-chat navigation state for PREVIOUS / NEXT inside a category.
const navState = new Map(); // chatId -> { slug, page, pages }
const CMDS_PER_PAGE = 6;

// ── Visual identity (mirrors menu v5; helpers re-exported from menu.js) ──────
function menuLib() { return require('../commands/menu'); }

function catalogueGridText(page = 0, cols = 2, isOwner = false) {
    const lib = menuLib();
    const m = lib.m;
    const cats = MENU_BUTTONS
        .map(b => ({ ...b, count: lib.getRealCmds((CATEGORIES.find(c => c.slug === b.slug) || { cmds: [] }).cmds).length }))
        .filter(b => (isOwner || !OWNER_ONLY_SLUGS.includes(b.slug)))
        .filter(b => b.count > 0 || ['menu_catalogue'].includes(b.id));
    const perPage = 16; // all 16 categories on one catalogue page
    const pages = Math.max(1, Math.ceil(cats.length / perPage));
    const p = Math.min(Math.max(0, page), pages - 1);
    const slice = cats.slice(p * perPage, (p + 1) * perPage);
    const lines = [];
    for (let i = 0; i < slice.length; i += cols) {
        const cells = slice.slice(i, i + cols).map(b => `[ ${MONO_SYMBOLS[b.slug] || '›'} ${m(b.title)} 〔${m(String(b.count))}〕 ]`);
        lines.push(cells.join('   '));
    }
    const nav = [`[ ◀ ${m('PREVIOUS')} ]   [ ${m('NEXT')} ▶ ]`, `[ ${m('CLOSE MENU')} ]`];
    return {
        pages, page: p,
        text: [
            `┏━━〔 ⌬ ${m('LUX KRYPT MD')} 〕━━┓`,
            `┃  ${m('INTERACTIVE COMMANDS')}`,
            `┃  ${m('Select a category below')}`,
            `┗━━━━━━━━━━━━━━━━━━━━━━━┛`,
            ``,
            lines.join('\n'),
            ``,
            ...(p > 0 || p < pages - 1 ? [nav[0]] : []),
            nav[1],
        ].join('\n'),
        slice,
    };
}

// ── Native interactive senders (with fallbacks) ──────────────────────────────
async function sendListSelection(sock, chatId, { title, body, footer, rows, quoted = null }) {
    // rows: [{ id, title, description }]
    if (rows.length) {
        // Preferred: native listMessage — renders as full-width white rows with
        // green labels and thin separators, plus the radio-row "Select" sheet
        // (exactly the owner's reference screenshots).
        try {
            return await sock.sendMessage(chatId, {
                text: body || title,
                footer: footer || '',
                title,
                buttonText: 'SELECT MENU',
                sections: [{
                    title: 'LUX KRYPT MD',
                    rows: rows.map(r => ({ title: r.title, rowId: r.id, description: r.description || '' })),
                }],
            }, ...(quoted ? [{ quoted }] : []));
        } catch (err) {
            console.error('[menu-int] native listMessage rejected, trying interactive flow:', err.message);
        }
        try {
            return await sock.sendMessage(chatId, {
                interactiveMessage: {
                    body: { text: body || title },
                    footer: { text: footer || '' },
                    nativeFlowMessage: {
                        buttons: [{
                            name: 'single_select',
                            paramsJson: JSON.stringify({
                                selection_id: 'luxkrypt_menu',
                                title,
                                sections: [{ title, rows }],
                            }),
                        }],
                    },
                },
                ...(quoted ? { quoted } : {}),
            });
        } catch (err) {
            console.error('[menu-int] interactive flow rejected, falling back:', err.message);
        }
    }
    // Fallback 1: quick-reply buttons (max 3 — only for tiny row sets)
    if (rows.length <= 3) {
        try {
            const { sendButtons } = require('./buttons');
            return await sendButtons(sock, chatId, {
                text: `${body || title}`,
                footer,
                buttons: rows.map(r => ({ id: r.id, label: r.title })),
                quoted,
            });
        } catch { /* fall through */ }
    }
    // Fallback 2: readable text list
    const text = [
        body || title,
        '',
        ...rows.map((r, i) => `  ${i + 1}. *${r.title}*${r.description ? ` — _${r.description}_` : ''}`),
        '',
        footer || '',
    ].filter(Boolean).join('\n');
    return sock.sendMessage(chatId, { text, ...(quoted ? { quoted } : {}) });
}

// ── Handlers ─────────────────────────────────────────────────────────────────
async function sendCategoryWithNav(sock, chatId, message, slug, page = 0) {
    const lib = menuLib();
    const cat = findCategory(slug);
    if (!cat) return sendCatalogue(sock, chatId, message, 0);
    // Render the existing category page (already enforces owner visibility).
    await lib.sendCategoryMenu(sock, chatId, message, slug);

    // Owner-only categories: regular users get a protected notice instead of
    // any command rows (server-side gates enforce execution separately).
    const senderJid = message.key?.participant || message.key?.remoteJid || '';
    const ownerSee = isPrimaryOwner(senderJid, sock, message);
    if (!ownerSee && OWNER_ONLY_SLUGS.includes(slug)) {
        return sendListSelection(sock, chatId, {
            title: 'LUX KRYPT MD',
            body: `⛨ ${cat.title} — restricted to the bot owner.`,
            footer: 'Lux Krypt Md',
            rows: [
                { id: 'menu_catalogue', title: '⌘ Main catalogue', description: 'all available categories' },
                { id: 'menu_close', title: '✖ Close menu', description: 'end this session' },
            ],
            quoted: null,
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
        return {
            id: 'menucmd_' + bare,
            title: bare,
            description: hMap[bare] ? `Run ${PREFIX}${bare}` : `Run ${cmd}`,
        };
    });
    // Navigation rows (always last)
    const idx = CATEGORIES.findIndex(c => c.slug === slug);
    if (p < pages - 1) rows.push({ id: 'menu_next', title: `▶ Next commands (${p + 2}/${pages})`, description: 'more commands in this category' });
    if (p > 0) rows.push({ id: 'menu_prev', title: `◀ Previous commands (${p}/${pages})`, description: 'previous page' });
    rows.push({ id: 'menu_catalogue', title: '⌘ Main catalogue', description: 'all categories' });
    rows.push({ id: 'menu_close', title: '✖ Close menu', description: 'end this session' });

    await sendListSelection(sock, chatId, {
        title: 'LUX KRYPT MD — commands',
        body: `⌬ ${cat.title} 〔${cmds.length}〕 — pick a command for details`,
        footer: `page ${p + 1}/${pages} · Lux Krypt Md`,
        rows,
        quoted: null,
    });
}

function sessionIsOwner(sock, message) {
    // Only the PRIMARY OWNER (data/owner.json) sees owner-only categories —
    // ordinary paired users get the catalogue without them.
    const sender = message.key?.participant || message.key?.remoteJid || '';
    return isPrimaryOwner(sender, sock, message);
}

async function sendCatalogue(sock, chatId, message, page = 0) {
    const isOwner = sessionIsOwner(sock, message);
    const grid = catalogueGridText(page, 2, isOwner);
    // 16 categories → paginate the LIST itself in groups of 10 rows.
    const rows = grid.slice.map(b => ({
        id: b.id,
        title: `${MONO_SYMBOLS[b.slug] || '›'} ${b.title}`,
        description: `${b.count} command${b.count === 1 ? '' : 's'} — tap to open`,
    }));
    if (grid.page > 0) rows.unshift({ id: 'menu_catalogue_prev', title: '◀ Previous categories', description: 'page ' + grid.page });
    if (grid.page < grid.pages - 1) rows.push({ id: 'menu_catalogue_next', title: 'Next categories ▶', description: 'page ' + (grid.page + 2) });
    rows.push({ id: 'menu_close', title: '✖ Close menu', description: 'end this session' });

    await sock.sendMessage(chatId, { text: grid.text }, { quoted: message }).catch(() => {});
    await sendListSelection(sock, chatId, {
        title: 'LUX KRYPT MD — catalogue',
        body: '⌬ Select a category',
        footer: 'Lux Krypt Md',
        rows,
        quoted: null,
    });
    navState.set(chatId, { cataloguePage: page });
}

async function handleMenuSelection(sock, chatId, message, rowId) {
    if (!rowId) return false;
    const id = String(rowId).trim();
    if (id === 'menu_close') {
        navState.delete(chatId);
        await sock.sendMessage(chatId, { text: `┏━━〔 ⌬ ${menuLib().m('MENU CLOSED')} 〕━━┓\n┃  ${menuLib().m('Type')} *${PREFIX}menu* ${menuLib().m('to reopen')}\n┗━━━━━━━━━━━━━━━━━━━━━━━┛` }, { quoted: message });
        return true;
    }
    if (id === 'menu_catalogue_next') { await sendCatalogue(sock, chatId, message, (navState.get(chatId)?.cataloguePage || 0) + 1); return true; }
    if (id === 'menu_catalogue_prev') { await sendCatalogue(sock, chatId, message, Math.max(0, (navState.get(chatId)?.cataloguePage || 1) - 1)); return true; }
    if (id === 'menu_catalogue') { await sendCatalogue(sock, chatId, message, 0); return true; }
    if (id === 'menu_main') { await sendCategoryWithNav(sock, chatId, message, 'main', 0); return true; }
    if (id === 'menu_next' || id === 'menu_prev') {
        const st = navState.get(chatId);
        if (!st) { await sendCatalogue(sock, chatId, message, 0); return true; }
        const next = id === 'menu_next' ? st.page + 1 : st.page - 1;
        await sendCategoryWithNav(sock, chatId, message, st.slug, next);
        return true;
    }
    if (id.startsWith('menucmd_')) {
        const cmd = id.slice('menucmd_'.length);
        await menuLib().menuCommand(sock, chatId, message, 'details ' + PREFIX + cmd);
        // Small back-navigation list
        const st = navState.get(chatId);
        const rows = [
            ...(st ? [{ id: 'menu_back', title: `↩ Back to ${st.slug}`, description: 'command list' }] : []),
            { id: 'menu_catalogue', title: '⌘ Main catalogue', description: 'all categories' },
            { id: 'menu_close', title: '✖ Close menu', description: 'end this session' },
        ];
        await sendListSelection(sock, chatId, {
            title: 'LUX KRYPT MD',
            body: '⌬ What next?',
            footer: 'Lux Krypt Md',
            rows,
            quoted: null,
        });
        return true;
    }
    if (id === 'menu_back') {
        const st = navState.get(chatId);
        await sendCategoryWithNav(sock, chatId, message, st ? st.slug : 'main', 0);
        return true;
    }
    if (id.startsWith('menu_')) {
        const slug = id.slice('menu_'.length);
        if (findCategory(slug)) { await sendCategoryWithNav(sock, chatId, message, slug, 0); return true; }
    }
    return false;
}

module.exports = { sendCatalogue, sendCategoryWithNav, handleMenuSelection, MENU_BUTTONS, MONO_SYMBOLS };
