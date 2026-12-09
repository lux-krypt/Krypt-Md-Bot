'use strict';
/**
 * Lux Krypt Md — View Once recovery (.vv / .vv2 / 👀)
 *
 * Root cause fixed here: WhatsApp strips quoted view-once media down to
 * `{ imageMessage: { viewOnce: true } }` inside contextInfo — no url,
 * no mediaKey, no directPath. Downloading from the quoted stub can never
 * work. The full original message (with valid encrypted-media metadata)
 * must be resolved from the persisted message store by stanza id, and the
 * download must run through Baileys' decrypt pipeline (mediaKey), never
 * a public URL fetch.
 */
const {
    downloadContentFromMessage,
    downloadMediaMessage,
} = require('@whiskeysockets/baileys');
const store = require('../lib/lightweight_store');

// ─── Message unwrapping ──────────────────────────────────────────────────────
const WRAPPERS = [
    'ephemeralMessage',
    'viewOnceMessage',
    'viewOnceMessageV2',
    'viewOnceMessageV2Extension',
    'documentWithCaptionMessage',
    'editedMessage',
];

function unwrap(message) {
    let msg = message;
    for (let i = 0; i < 8 && msg; i++) {
        let unwrapped = false;
        for (const key of Object.keys(msg)) {
            if (WRAPPERS.includes(key) && msg[key]?.message) {
                msg = msg[key].message;
                unwrapped = true;
                break;
            }
        }
        if (!unwrapped) break;
    }
    return msg;
}

// Extract the media payload from an unwrapped message body.
function extractMedia(msg) {
    if (!msg) return null;
    const kinds = [
        ['image', msg.imageMessage, 'image'],
        ['video', msg.videoMessage, 'video'],
        ['audio', msg.audioMessage, 'audio'],
        ['document', msg.documentMessage, 'document'],
    ];
    for (const [label, media, type] of kinds) {
        if (!media) continue;
        const isVO = media.viewOnce === true || media.viewOnce === 'true' ||
            !!msg.viewOnceMessageV2 || !!msg.viewOnceMessage || !!msg.viewOnceMessageV2Extension ||
            !!msg.ephemeralMessage;
        if (isVO || media.mediaKey) return { label, media, type };
    }
    return null;
}

// ─── Full-message resolution ────────────────────────────────────────────────
/**
 * Build the Baileys key of the quoted message from a command message's
 * contextInfo, then load the FULL original from the store. Falls back to
 * the (stripped) quoted stub only if the store has nothing — in which
 * case the caller must have mediaKey present or the download will fail
 * with a clear error.
 */
async function resolveTarget(chatId, message) {
    const ctx = message.message?.extendedTextMessage?.contextInfo ||
        message.message?.imageMessage?.contextInfo ||
        message.message?.videoMessage?.contextInfo || {};

    const stanzaId = ctx.stanzaId;
    if (stanzaId) {
        // Try the quoted chat first, then any chat (media index / full scan).
        const jid = ctx.remoteJid || chatId;
        const full = await store.loadMessage(jid, stanzaId) || await store.findMessageById(stanzaId);
        if (full?.message) {
            const inner = unwrap(full.message);
            const found = extractMedia(inner);
            if (found) return { ...found, sourceMessage: full, fromStore: true };
        }
    }

    // Fallback: quoted stub (may carry full metadata in some clients)
    const quoted = ctx.quotedMessage;
    if (quoted) {
        const inner = unwrap(quoted);
        const found = extractMedia(inner);
        if (found) {
            // Reconstruct a minimal WAMessage-shaped source for downloadMediaMessage
            const source = {
                key: { remoteJid: ctx.remoteJid || chatId, id: stanzaId || `stub-${Date.now()}`, fromMe: false, participant: ctx.participant },
                message: quoted,
            };
            return { ...found, sourceMessage: source, fromStore: false };
        }
    }

    return null;
}

// ─── Download (decrypt) ──────────────────────────────────────────────────────
async function downloadDecrypted(target, sock) {
    // 1) Preferred: Baileys decrypt of the full original message
    try {
        const buf = await downloadMediaMessage(target.sourceMessage, 'buffer', {}, {
            reuploadRequest: sock?.updateMediaMessage,
        });
        if (buf && buf.length > 0) return buf;
    } catch (_) { /* fall through */ }

    // 2) Fallback: direct decrypt from the media object (uses mediaKey internally)
    try {
        const stream = await downloadContentFromMessage(target.media, target.type);
        const chunks = [];
        for await (const chunk of stream) chunks.push(chunk);
        const buf = Buffer.concat(chunks);
        if (buf.length > 0) return buf;
    } catch (_) { /* fall through */ }

    // 3) Last resort: re-request the media from WhatsApp servers
    try {
        if (sock?.updateMediaMessage) {
            await sock.updateMediaMessage(target.sourceMessage);
            const buf = await downloadMediaMessage(target.sourceMessage, 'buffer', {}, {
                reuploadRequest: sock.updateMediaMessage,
            });
            if (buf && buf.length > 0) return buf;
        }
    } catch (_) { /* fall through */ }

    return null;
}

// ─── Shared send logic ───────────────────────────────────────────────────────
async function recoverMedia(sock, chatId, message) {
    const ctx = message.message?.extendedTextMessage?.contextInfo || {};
    const target = await resolveTarget(chatId, message);
    if (!target) {
        const why = ctx.stanzaId
            ? 'The original media message is no longer stored (too old or cleared). Quote a more recent view-once message.'
            : 'No view-once media found. Reply to a view-once photo, video, or voice note.';
        return { error: why };
    }
    if (!target.media.mediaKey && !target.fromStore) {
        return { error: 'Media key unavailable (message too old or already expired).' };
    }
    const buffer = await downloadDecrypted(target, sock);
    if (!buffer) {
        return { error: 'Could not decrypt the media. It may have expired on WhatsApp servers.' };
    }
    return { buffer, target };
}

function mediaMessageFor(label, media, buffer, caption) {
    switch (label) {
        case 'image': return { image: buffer, caption: caption || media.caption || '' };
        case 'video': return { video: buffer, caption: caption || media.caption || '', mimetype: media.mimetype || undefined };
        case 'audio': return { audio: buffer, mimetype: media.mimetype || 'audio/ogg; codecs=opus', ptt: !!media.ptt };
        case 'document': return { document: buffer, fileName: media.fileName || 'media', mimetype: media.mimetype || 'application/octet-stream', caption };
        default: return { document: buffer, fileName: 'media' };
    }
}

function errorMessage(chatId, message, text) {
    return `❌ *View Once*\n\n${text}`;
}

// ─── .vv — resend recovered media into the current chat ─────────────────────
async function viewOnceCommand(sock, chatId, message) {
    try {
        const { buffer, target, error } = await recoverMedia(sock, chatId, message);
        if (error) {
            return sock.sendMessage(chatId, { text: errorMessage(chatId, message, error) }, { quoted: message });
        }
        await sock.sendMessage(chatId,
            mediaMessageFor(target.label, target.media, buffer, '_Recovered view-once media_'),
            { quoted: message });
    } catch (err) {
        console.error('[vv]', err.message);
        return sock.sendMessage(chatId, { text: errorMessage(chatId, message, `Failed: ${err.message}`) }, { quoted: message });
    }
}

// ─── .vv2 / 👀 — send recovered media to the linked account's DM ────────────
async function vvdmCommand(sock, chatId, message, noReact = false, sourceMessage = null) {
    try {
        let recovered;
        if (sourceMessage) {
            // 👀-reaction path: the reacted-to message itself IS the view-once
            const inner = unwrap(sourceMessage.message);
            const found = extractMedia(inner);
            recovered = found
                ? { buffer: await downloadDecrypted({ ...found, sourceMessage, fromStore: true }, sock), target: { ...found, sourceMessage, fromStore: true } }
                : { error: 'The reacted-to message contains no recoverable view-once media.' };
        } else {
            recovered = await recoverMedia(sock, chatId, message);
        }
        const { buffer, target, error } = recovered;
        if (error || !buffer || !target) {
            return sock.sendMessage(chatId, { text: errorMessage(chatId, message, error || 'Recovery failed.') }, { quoted: message });
        }

        // Recipient: ONLY the linked account — never a fallback contact list
        const ownerRaw = String(sock?.user?.id || '')
            .split(':')[0].split('@')[0].replace(/[^0-9]/g, '');
        if (!ownerRaw) {
            return sock.sendMessage(chatId, { text: errorMessage(chatId, message, 'Linked account number unavailable.') }, { quoted: message });
        }
        const ownerJid = `${ownerRaw}@s.whatsapp.net`;

        // Sender of the ORIGINAL view-once (contextInfo), for the caption
        const ctx = message.message?.extendedTextMessage?.contextInfo || {};
        const senderJid = (ctx.participant || message.key.participant || message.key.remoteJid || '')
            .replace(/:\d+@/, '@');
        let senderDisplay = senderJid.split('@')[0];
        try {
            const name = await sock.getName(senderJid);
            if (name && !name.includes('@')) senderDisplay = name;
        } catch { /* keep number */ }

        let chatLabel = 'Private';
        if (chatId.endsWith('@g.us')) {
            try { chatLabel = (await sock.groupMetadata(chatId)).subject || 'Group'; } catch { /* keep */ }
        }

        const kind = { image: 'Image', video: 'Video', audio: 'Voice note', document: 'Document' }[target.label];
        const caption =
            `*LUX KRYPT MD — VIEW ONCE RECOVERY*\n` +
            `──────────────────────\n` +
            `Type: ${kind}\n` +
            `From: ${senderDisplay}\n` +
            `Chat: ${chatLabel}`;

        await sock.sendMessage(ownerJid, mediaMessageFor(target.label, target.media, buffer, caption));

        if (!noReact) {
            await sock.sendMessage(chatId, { react: { text: '✅', key: message.key } });
        }
    } catch (err) {
        console.error('[vvdm]', err.message);
        return sock.sendMessage(chatId, { text: errorMessage(chatId, message, `Failed: ${err.message}`) }, { quoted: message });
    }
}

module.exports = viewOnceCommand;
module.exports.vvdmCommand = vvdmCommand;
