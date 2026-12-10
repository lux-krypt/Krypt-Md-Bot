'use strict';
/**
 * .users — OWNER/ADMIN ONLY. Live view of the paired multi-user sessions:
 * totals, connected/disconnected counts and a paginated per-user list sourced
 * directly from the session manager (never cached, never public).
 */
const userSessions = require('../lib/userSessionManager');
const settings = require('../settings');
const PREFIX = settings.prefix || '.';
const PAGE_SIZE = 5;

const masked = (num) => (num ? `••••${String(num).slice(-4)}` : '—');

async function handleUsersCommand(sock, chatId, message, arg, isOwnerOrSudo) {
    // Server-side authorization: re-check here, not just in the dispatcher.
    const senderId = message.key.participant || message.key.remoteJid;
    const ownerOk = typeof isOwnerOrSudo === 'function' ? await isOwnerOrSudo(senderId, sock, chatId) : isOwnerOrSudo;
    if (!ownerOk) {
        return sock.sendMessage(chatId, { text: '⛔ *This command is restricted to the bot owner.*' }, { quoted: message });
    }

    const ids = userSessions.listSessionIds();
    const rows = ids.map(id => {
        const s = userSessions.adminSessionState(id) || {};
        const status = s.status || 'unknown';
        const name = s.profileName || null;
        const num = s.connectedNumberFull || s.pairingNumberFull || null;
        const last = s.connectedAt || s.updatedAt || null;
        return { id, name, num, status, last };
    });

    const connected = rows.filter(r => r.status === 'connected').length;
    const disconnected = rows.filter(r => r.status !== 'connected').length;

    const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
    let page = parseInt(String(arg || '').trim(), 10);
    if (!Number.isFinite(page) || page < 1) page = 1;
    if (page > totalPages) page = totalPages;
    const slice = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

    const lines = [
        `┏━━〔 ⌬ 𝚄𝚂𝙴𝚁𝚂 〕━━┓`,
        `┃ Total sessions: ${rows.length}`,
        `┃ Connected: ${connected}`,
        `┃ Disconnected: ${disconnected}`,
        `┃ Page ${page}/${totalPages}`,
        `┗━━━━━━━━━━━━━━━━┛`,
        '',
    ];
    if (!rows.length) {
        lines.push('_No paired user sessions yet._');
    } else {
        for (const r of slice) {
            const mark = r.status === 'connected' ? '🟢' : '⚪';
            lines.push(`${mark} *${r.name || 'Unnamed'}* — ${masked(r.num)}`);
            lines.push(`   id: ${r.id} • status: ${r.status}`);
            lines.push(`   last: ${r.last || '—'}`);
        }
        if (totalPages > 1) lines.push('', `_Use ${PREFIX}users <page> for more._`);
    }
    return sock.sendMessage(chatId, { text: lines.join('\n') }, { quoted: message });
}

module.exports = { handleUsersCommand };
