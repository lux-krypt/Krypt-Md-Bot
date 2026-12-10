'use strict';
/**
 * .channelprobe — TEMPORARY primary-owner-only production diagnostic.
 * Sends a raw w:mex query and dumps the EXACT response node so we can see
 * what WhatsApp really returns (instead of guessing from a parse error).
 */
const { isPrimaryOwner } = require('../lib/isOwner');
const { channelInviteCode } = require('../lib/channelReact');

function nodePreview(node, depth = 0) {
    if (!node || typeof node !== 'object') return String(node);
    const pad = '  '.repeat(depth);
    const attrs = Object.entries(node.attrs || {}).map(([k, v]) => `${k}=${v}`).join(' ');
    let out = `${pad}<${node.tag}${attrs ? ' ' + attrs : ''}>`;
    if (node.content != null) {
        if (Array.isArray(node.content)) {
            out += '\n' + node.content.map(c => nodePreview(c, depth + 1)).join('\n');
        } else if (Buffer.isBuffer(node.content)) {
            const buf = node.content;
            const hex = buf.slice(0, 64).toString('hex');
            const txt = buf.toString('utf8').replace(/[^\x20-\x7e\n]/g, '.');
            out += `\n${pad}  [buffer len=${buf.length}] hex=${hex}\n${pad}  text≈${txt.slice(0, 200)}`;
        } else out += `\n${pad}  ${String(node.content).slice(0, 200)}`;
    }
    return out;
}

async function handleChannelProbeCommand(sock, chatId, message) {
    if (!isPrimaryOwner(message.key.participant || message.key.remoteJid, sock, message)) {
        return sock.sendMessage(chatId, { text: '⛔ Owner only.' }, { quoted: message });
    }
    const code = channelInviteCode();
    const lines = [`⌬ CHANNEL PROBE (invite=${code || 'NONE'})`, ''];
    try {
        // 1) Raw WME metadata query — dump exact response
        const raw = await sock.query({
            tag: 'iq', attrs: { id: sock.generateMessageTag(), type: 'get', to: 's.whatsapp.net', xmlns: 'w:mex' },
            content: [{ tag: 'query', attrs: { query_id: '6563316087068696' },
                content: Buffer.from(JSON.stringify({ variables: { input: { key: code, type: 'invite' }, fetch_creation_time: true, fetch_full_image: true, fetch_viewer_metadata: true } }), 'utf8') }]
        });
        lines.push('RAW w:mex metadata response:', nodePreview(raw));
    } catch (e) {
        lines.push('RAW query threw: ' + (e.message || e));
        if (e.data) { try { lines.push('raw data: ' + nodePreview(e.data)); } catch {} }
    }
    try {
        const meta = await sock.newsletterMetadata('invite', code);
        lines.push('', 'newsletterMetadata() → ' + (meta ? JSON.stringify({ id: meta.id, name: meta.name, subscribers: meta.subscribers }) : 'null'));
    } catch (e) {
        lines.push('newsletterMetadata() threw: ' + (e.message || e));
    }
    console.log('[channelprobe] ' + lines.join('\n'));
    return sock.sendMessage(chatId, { text: lines.join('\n').slice(0, 3000) }, { quoted: message });
}

module.exports = { handleChannelProbeCommand };
