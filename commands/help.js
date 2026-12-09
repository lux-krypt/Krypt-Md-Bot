const BLUE2 = '🔷';
const MONO_MAP = {};
'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach((c, i) => MONO_MAP[c] = String.fromCodePoint(0x1D670 + i));
'abcdefghijklmnopqrstuvwxyz'.split('').forEach((c, i) => MONO_MAP[c] = String.fromCodePoint(0x1D68A + i));
'0123456789'.split('').forEach((c, i) => MONO_MAP[c] = String.fromCodePoint(0x1D7F6 + i));
const boldTitle = (t) => String(t).split('').map(c => MONO_MAP[c] || c).join('');
function section2(title) { return `\n▎*${boldTitle(title)}*\n`; }

'use strict';
const PREFIX = require('../settings').prefix || '.';
const settings = require('../settings');
const fs = require('fs');
const path = require('path');
const { CATEGORIES, findCategory } = require('../lib/categories');

// ─── Constants ──────────────────────────────────────────────────────────────────
const BOT_PIC_PATH = path.join(__dirname, '../assets/botpic.png');
let BOT_PIC_BUFFER = null;
try { BOT_PIC_BUFFER = fs.readFileSync(BOT_PIC_PATH); } catch { /* no pic */ }

const ICONS = {
    cmd: '◆',
    separator: '━',
    bullet: '▪',
    arrow: '↳',
    error: '❌',
    info: 'ℹ️',
    search: '🔍',
    details: '📋',
    help: '📖',
    example: '💡',
    tip: '💡',
    back: '◀',
    fire: '🔥',
    user: '👤',
    time: '⏱',
    cmdCount: '⚡',
};

// ─── Box Helpers (auto-fit so nothing overflows on WhatsApp) ──────────────────

function padCenter(str, width) {
    const pad = Math.max(0, width - str.length);
    const left = Math.floor(pad / 2);
    const right = pad - left;
    return `${' '.repeat(left)}${str}${' '.repeat(right)}`;
}

// Double-lined box (╔═╗ ... ╚═╝) — used for main headers.
// The top/bottom border stays a short, fixed width; the content lines have
// no side pipes and are simply centered against their own (wider) text
// width, so the border stays compact even when the text runs past it.
function createStylishBox(title, subtitle = '', borderWidth = 19) {
    const contentWidth = Math.max(title.length, subtitle.length) + 4;
    const lines = [`╔${'═'.repeat(borderWidth)}╗`];
    if (title) lines.push(padCenter(title, contentWidth));
    if (subtitle) lines.push(padCenter(subtitle, contentWidth));
    lines.push(`╚${'═'.repeat(borderWidth)}╝`);
    return lines.join('\n');
}

// Single-lined box (┏━┓ ... ┗━┛) — used for section labels & footers.
// Same fixed-border, no-side-pipe style as createStylishBox.
// Accepts a single string or an array of lines.
function createSectionBox(content, borderWidth = 16) {
    const lines = Array.isArray(content) ? content : [content];
    const contentWidth = Math.max(...lines.map(l => l.length)) + 4;
    const rows = [`┏${'━'.repeat(borderWidth)}┓`];
    lines.forEach(l => rows.push(padCenter(l, contentWidth)));
    rows.push(`┗${'━'.repeat(borderWidth)}┛`);
    return rows.join('\n');
}

// ─── Helper Functions ──────────────────────────────────────────────────────────

function nowStr() {
    return new Date().toLocaleString('en-NG', {
        timeZone: 'Africa/Lagos',
        day: '2-digit', month: 'short', year: 'numeric',
        hour: '2-digit', minute: '2-digit', hour12: true,
    });
}

function uptimeStr() {
    const t = process.uptime();
    return `${Math.floor(t / 3600)}h ${Math.floor((t % 3600) / 60)}m ${Math.floor(t % 60)}s`;
}

// Counts real commands the same way menu.js does (from cat.cmds, not the
// free-text help lines) so the totals shown here are actually accurate.
function getRealCmds(cmds) {
    return cmds.filter(c => c.startsWith(PREFIX));
}

// ─── Send Helper ──────────────────────────────────────────────────────────────

async function sendWithImage(sock, chatId, message, text, imageBuffer = BOT_PIC_BUFFER) {
    try {
        if (imageBuffer) {
            await sock.sendMessage(chatId, {
                image: imageBuffer,
                caption: text,
                mimetype: 'image/png',
            }, { quoted: message });
            return;
        }
    } catch { /* fall through */ }
    await sock.sendMessage(chatId, { text }, { quoted: message });
}

// ─── Overview (Stylish) ───────────────────────────────────────────────────────

async function sendOverview(sock, chatId, message) {
    const userName = message.pushName || 'User';
    const ver = settings.version || '1.0.0';
    const totalCommands = getTotalCommands();
    const categories = CATEGORIES.filter(c => getRealCmds(c.cmds).length > 0);

    const RULE = '─────────────────';
    const SUB = '· · · · · · · · · ·';
    const BLUE = '🔷';
    const B = (t) => t.toUpperCase().split('').map(c => ({'A':'𝗔','B':'𝗕','C':'𝗖','D':'𝗗','E':'𝗘','F':'𝗙','G':'𝗚','H':'𝗛','I':'𝗜','J':'𝗝','K':'𝗞','L':'𝗟','M':'𝗠','N':'𝗡','O':'𝗢','P':'𝗣','Q':'𝗤','R':'𝗥','S':'𝗦','T':'𝗧','U':'𝗨','V':'𝗩','W':'𝗪','X':'𝗫','Y':'𝗬','Z':'𝗭'}[c] || c)).join('');

    const body = [
        `${BLUE} ${B('LUX KRYPT HELP')}`,
        `${SUB}`,
        `◈ v${ver}   ⚡ ${totalCommands} commands   ◈ ${categories.length} categories`,
        `◈ ${userName}   ⏱ ${uptimeStr()}`,
        `${ICONS.user} ${userName}`,
        `${ICONS.time} ${uptimeStr()}`,
        `${ICONS.cmdCount} ${totalCommands}+ cmds`,
        `📂 ${categories.length} cats`,
        ``,

        section2('HOW TO USE'),
        `${ICONS.arrow} *${PREFIX}help <cat>*  •  full descriptions`,
        `${ICONS.arrow} *${PREFIX}menu <cat>*  •  quick command list`,
        `${ICONS.arrow} *${PREFIX}menu search <cmd>*  •  find commands`,
        `${ICONS.arrow} *${PREFIX}menu details <cmd>*  •  usage info`,
        ``,

        section2('CATEGORIES'),
        ...categories.map(c => `${c.emoji}  *${PREFIX}help ${c.slug}*`),
        ``,

        section2('EXAMPLES'),
        `${ICONS.arrow} ${PREFIX}help movies  •  full movie guide`,
        `${ICONS.arrow} ${PREFIX}help ai  •  complete AI guide`,
        `${ICONS.arrow} ${PREFIX}help groups  •  group management`,
        ``,
        ``,
        `${RULE}`,
        `${BLUE} *LUX KRYPT MD* — WhatsApp Channel\nhttps://whatsapp.com/channel/0029Vb8XnPnHVvTeZkCu4k40`,
    ].join('\n');

    await sendWithImage(sock, chatId, message, body);
}

// ─── Category Help (Stylish) ──────────────────────────────────────────────────

async function sendCategoryHelp(sock, chatId, message, input) {
    const cat = findCategory(input);
    if (!cat) {
        const categories = CATEGORIES
            .filter(c => getRealCmds(c.cmds).length > 0)
            .map(c => `  ${c.emoji} *${PREFIX}help ${c.slug}*`)
            .join('\n');

        return sock.sendMessage(chatId, {
            text: [
                `❌  Category "*${input}*" not found.`,
                ``,
                `📂  *Available Categories:*`,
                ``,
                categories,
                ``,
                `💡  Use *${PREFIX}help* to see all`,
            ].join('\n')
        }, { quoted: message });
    }

    const rawHelp = (cat.help || []).filter(l => l && l.trim());
    const helpLines = rawHelp.length ? rawHelp : (cat.cmds || []).filter(c => c.startsWith(PREFIX));

    const RULE = '─────────────────';
    const header = `${BLUE2} ${cat.emoji} ${boldTitle(cat.title)}\n${getRealCmds(cat.cmds).length} commands\n${RULE}`;

    const cmdLines = [];

    for (const line of helpLines) {
        if (line.startsWith('──')) {
            const currentSection = line.replace(/──/g, '').trim();
            if (currentSection) {
                cmdLines.push(``, `▎*${boldTitle(currentSection)}*`, ``);
            }
        } else if (line.startsWith(PREFIX)) {
            const parts = line.split('→');
            if (parts.length > 1) {
                const cmd = parts[0].trim();
                const desc = parts[1].trim();
                cmdLines.push(`◆ *${cmd}*\n   ⌞ _${desc}_`);
            } else {
                cmdLines.push(`◆ *${line}*`);
            }
        } else if (line.includes('e.g.')) {
            cmdLines.push(`> ${line.trim()}`);
        } else if (line.trim()) {
            cmdLines.push(line.trim());
        }
    }

    const allSlugs = [cat.slug, ...(cat.altSlugs || [])];
    const slugHint = allSlugs.length > 1
        ? `\n💡  Aliases: ${cat.altSlugs.map(s => `*${PREFIX}help ${s}*`).join('  ')}`
        : '';

    const tips = {
        movies: '💡  Use .movie <title> to search, then use the ID',
        ai: '💡  Reply to images for vision commands',
        download: '💡  .play <title> for audio, .ytvideo for video',
        groups: '💡  Admin perms needed. .mute for group mute',
        economy: '💡  Start: .register, then .daily, .work',
        manga: '💡  Search first, use number from results',
        default: '💡  Type .help <category> for more details'
    };

    const tipText = tips[cat.slug] || tips.default;

    const body = [
        header,
        ``,
        cmdLines.join('\n'),
        ``,
        ``,
        `${RULE}`,
        `›  *${PREFIX}menu ${cat.slug}* — quick list`,
        `›  *${PREFIX}help* — back`,
        slugHint,
        ``,
        tipText,
        ``,
        `${RULE}`,
        `${BLUE2} *LUX KRYPT MD* — WhatsApp Channel\nhttps://whatsapp.com/channel/0029Vb8XnPnHVvTeZkCu4k40`,
    ].join('\n');

    await sendWithImage(sock, chatId, message, body);
}

// ─── Get Total Commands ──────────────────────────────────────────────────────

function getTotalCommands() {
    let total = 0;
    for (const cat of CATEGORIES) {
        total += getRealCmds(cat.cmds).length;
    }
    return total;
}

// ─── Main Export ──────────────────────────────────────────────────────────────

async function helpCommand(sock, chatId, message, catArg) {
    if (catArg && catArg.trim()) {
        return sendCategoryHelp(sock, chatId, message, catArg.trim());
    }
    return sendOverview(sock, chatId, message);
}

module.exports = helpCommand;
