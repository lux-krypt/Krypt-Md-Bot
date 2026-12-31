const PREFIX = require('../settings').prefix || '.';
const { isStaticOwnerNumber, resolveLidToPhone } = require('../lib/isOwner');
const fs = require('fs');
const path = require('path');
const { tmpdir } = require('os');
const { downloadContentFromMessage, downloadMediaMessage } = require('@whiskeysockets/baileys');

// rc14 helper: try downloadMediaMessage first (handles re-upload of expired URLs),
// fall back to stream-based downloadContentFromMessage for fresh media.
async function dlBuffer(mediaObj, mediaType, sock) {
    // Some protocol/transition messages carry a media container without a
    // mediaKey; Baileys cannot derive keys from an empty one (thousands of
    // noisy stack traces). Skip those — the text/placeholder still stores.
    if (!mediaObj || !mediaObj.mediaKey) {
        throw new Error('no media key on this message (not recoverable media)');
    }
    try {
        const fakeMsg = { message: { [`${mediaType}Message`]: mediaObj } };
        const buf = await downloadMediaMessage(fakeMsg, 'buffer', {}, {
            reuploadRequest: sock?.updateMediaMessage,
        });
        if (buf && buf.length) return buf;
    } catch (_) {}
    // Legacy path
    const stream = await downloadContentFromMessage(mediaObj, mediaType);
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    return Buffer.concat(chunks);
}
const { writeFile } = require('fs/promises');

const messageStore = new Map();
// Persistence: survive restarts (text + media refs). Capped and TTL'd.
const STORE_PATH = path.join(__dirname, '../data/antidelete-store.json');
const STORE_MAX = 300;
const STORE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
(function loadStore() {
    try {
        const arr = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
        const now = Date.now();
        for (const [id, e] of Object.entries(arr)) {
            if (now - new Date(e.timestamp).getTime() > STORE_TTL_MS) continue;
            if (e.mediaPath && !fs.existsSync(e.mediaPath)) { e.mediaType = ''; e.mediaPath = ''; }
            messageStore.set(id, e);
        }
        console.log(`[antidelete] Restored ${messageStore.size} stored messages from disk`);
    } catch { /* first boot or empty */ }
})();
function persistStore() {
    try {
        const obj = {};
        for (const [id, e] of messageStore.entries()) obj[id] = e;
        fs.writeFileSync(STORE_PATH, JSON.stringify(obj));
    } catch (err) { console.error('[antidelete] persist failed:', err.message); }
}
// Ids of recovery notifications we sent — deleting one must not re-trigger recovery (loop guard).
const recoverySentIds = new Set();
const CONFIG_PATH = path.join(__dirname, '../data/antidelete.json');
const TEMP_MEDIA_DIR = path.join(__dirname, '../tmp');

// Ensure tmp dir exists
if (!fs.existsSync(TEMP_MEDIA_DIR)) {
    fs.mkdirSync(TEMP_MEDIA_DIR, { recursive: true });
}

// Function to get folder size in MB
const getFolderSizeInMB = (folderPath) => {
    try {
        if (!fs.existsSync(folderPath)) return 0;
        const files = fs.readdirSync(folderPath);
        let totalSize = 0;

        for (const file of files) {
            const filePath = path.join(folderPath, file);
            if (fs.statSync(filePath).isFile()) {
                totalSize += fs.statSync(filePath).size;
            }
        }

        return totalSize / (1024 * 1024); // Convert bytes to MB
    } catch (err) {
        return 0;
    }
};

// Function to clean temp folder if size exceeds 10MB
const cleanTempFolderIfLarge = () => {
    try {
        if (!fs.existsSync(TEMP_MEDIA_DIR)) {
            fs.mkdirSync(TEMP_MEDIA_DIR, { recursive: true });
            return;
        }
        const sizeMB = getFolderSizeInMB(TEMP_MEDIA_DIR);
        
        if (sizeMB > 200) {
            const files = fs.readdirSync(TEMP_MEDIA_DIR);
            for (const file of files) {
                const filePath = path.join(TEMP_MEDIA_DIR, file);
                fs.unlinkSync(filePath);
            }
        }
    } catch (err) {
        console.error('Temp cleanup error:', err);
    }
};

// Start periodic cleanup check every 1 minute
setInterval(cleanTempFolderIfLarge, 60 * 1000);

// Load config
function loadAntideleteConfig() {
    try {
        if (!fs.existsSync(CONFIG_PATH)) return { enabled: false };
        return JSON.parse(fs.readFileSync(CONFIG_PATH));
    } catch {
        return { enabled: false };
    }
}

// Save config
function saveAntideleteConfig(config) {
    try {
        fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2));
    } catch (err) {
        console.error('Config save error:', err);
    }
}

const isOwnerOrSudo = require('../lib/isOwner');
const { isAuthorizedOwnerSession } = require('../lib/isOwner');

// ── Per-group anti-delete opt-IN (.startdeletehere / .stopdeletehere) ────────
// GROUPS ARE OFF BY DEFAULT. Anti-delete recovers group messages ONLY in
// groups the OWNER explicitly enabled with .startdeletehere. The enable map
// is persisted so it survives restarts. Private chats are ALWAYS active.
// Only the configured primary owner may toggle a group (enforced here and in
// the dispatcher). Existing owner detection is untouched.
const GROUPS_PATH = path.join(__dirname, '../data/antidelete-groups.json');
function loadGroupOverrides() {
    try {
        if (!fs.existsSync(GROUPS_PATH)) return {};
        return JSON.parse(fs.readFileSync(GROUPS_PATH, 'utf8'));
    } catch { return {}; }
}
function saveGroupOverrides(map) {
    try { fs.writeFileSync(GROUPS_PATH, JSON.stringify(map, null, 2)); } catch (err) { console.error('[antidelete] group override save error:', err); }
}
function isGroupEnabled(groupJid) {
    if (!groupJid) return false;
    return loadGroupOverrides()[groupJid] === true;
}
async function setGroupAntiDelete(sock, chatId, message, enable) {
    // OWNER ONLY — resolved through the persisted owner list / lid map.
    const senderJid = (message.key && (message.key.participant || message.key.senderPn || message.key.remoteJid)) || '';
    const { isPrimaryOwner } = require('../lib/isOwner');
    if (!isPrimaryOwner(senderJid, sock, message)) {
        return sock.sendMessage(chatId, { text: '⛔ *Owner only.* Anti-delete for groups can only be toggled by the configured bot owner.' }, { quoted: message });
    }
    if (!chatId || !chatId.endsWith('@g.us')) {
        return sock.sendMessage(chatId, { text: enable
            ? '❌ *.startdeletehere* only works inside a group — it turns anti-delete ON for that specific group.'
            : '❌ *.stopdeletehere* only works inside a group — it turns anti-delete OFF for that specific group.' }, { quoted: message });
    }
    const map = loadGroupOverrides();
    if (enable) map[chatId] = true; else delete map[chatId];
    saveGroupOverrides(map);
    return sock.sendMessage(chatId, { text: enable
        ? '✅ *Anti-delete enabled for THIS group only.*\n\nDeleted messages in this group will be recovered and reposted into this group. All other groups stay disabled.'
        : '🚫 *Anti-delete disabled for this group.*\n\nDeleted messages in this group will no longer be recovered here. Private chats are unaffected.' }, { quoted: message });
}
const stopDeleteHereCommand = (sock, chatId, message) => setGroupAntiDelete(sock, chatId, message, false);
const startDeleteHereCommand = (sock, chatId, message) => setGroupAntiDelete(sock, chatId, message, true);

// Command Handler
async function handleAntideleteCommand(sock, chatId, message, match) {
    const senderId = message.key.participant || message.key.remoteJid;
    const isOwner = await isOwnerOrSudo(senderId, sock, chatId);
    
    if (!isAuthorizedOwnerSession(sock) || (!message.key.fromMe && !isOwner)) {
        return sock.sendMessage(chatId, { text: '*Only the bot owner can use this command.*' }, { quoted: message });
    }

    const config = loadAntideleteConfig();

    if (!match) {
        return sock.sendMessage(chatId, {
            text: `*ANTIDELETE POLICY*

• Private chats: ✅ ALWAYS active — deleted messages are recovered to the owner's DM.
• Groups: ❌ OFF by default. The owner enables a specific group with ${PREFIX}startdeletehere and disables it with ${PREFIX}stopdeletehere. Settings persist across restarts.
• Only the configured owner can change these settings.`
        }, {quoted: message});
    }

    if (match === 'on') {
        config.enabled = true;
    } else if (match === 'off') {
        config.enabled = false;
    } else {
        return sock.sendMessage(chatId, { text: '*Invalid command. Use .antidelete to see usage.*' }, {quoted:message});
    }

    saveAntideleteConfig(config);
    return sock.sendMessage(chatId, { text: `*Antidelete ${match === 'on' ? 'enabled' : 'disabled'}*` }, {quoted:message});
}

// View-once content detection (shared with the user-session gate in main.js)
function isViewOnceContent(message) {
    return Boolean(
        message?.message?.viewOnceMessageV2?.message ||
        message?.message?.viewOnceMessage?.message ||
        message?.message?.viewOnceMessageV2Extension?.message
    );
}

// Store incoming messages (also handles anti-view-once by forwarding immediately)
async function storeMessage(sock, message) {
    try {
        const config = loadAntideleteConfig();
        const userSettings = require('../lib/user-settings');

        if (!message.key?.id) return;

        // ANTI-DELETE IS OWNER-ONLY: ordinary user-session bots never capture
        // for anti-delete (server-side enforcement). The session paired with
        // the configured PRIMARY OWNER is the owner's own bot and captures
        // like the main session. View-once capture stays a separate feature.
        const isPrimaryOwnerSession = isStaticOwnerNumber(sock?._pairingNumber);
        if (process.argv.includes('--user-session') && !isPrimaryOwnerSession && !isViewOnceContent(message)) return;

        const messageId = message.key.id;
        const sender = message.key.participant || message.key.remoteJid;

        // CAPTURE POLICY (V2): private chats are ALWAYS captured. Groups are
        // captured only when the owner enabled anti-delete for that specific
        // group via .startdeletehere (persisted in antidelete-groups.json).
        const resolvedSender = resolveLidToPhone(sender);
        const isGroupMsg = message.key.remoteJid && message.key.remoteJid.endsWith('@g.us');
        if (isGroupMsg && !isGroupEnabled(message.key.remoteJid)) {
            console.log(`[antidelete-store] skipped (group not enabled): id=${messageId} chat=${message.key.remoteJid}`);
            return;
        }
        console.log(`[antidelete-store] stored: id=${messageId} sender=${sender} senderPn=${message.key.senderPn || '-'} resolved=${resolvedSender || '-'} chat=${message.key.remoteJid} type=${message.message?.conversation ? 'text' : Object.keys(message.message || {})[0]}`);

        let content = '';
        let mediaType = '';
        let mediaPath = '';
        let mimetype = '';
        let fileName = '';
        let isViewOnce = false;

        // Detect content (including view-once wrappers)
        const viewOnceContainer = message.message?.viewOnceMessageV2?.message || message.message?.viewOnceMessage?.message;
        if (viewOnceContainer) {
            // unwrap view-once content
            if (viewOnceContainer.imageMessage) {
                mediaType = 'image';
                content = viewOnceContainer.imageMessage.caption || '';
                const buffer = await dlBuffer(viewOnceContainer.imageMessage, 'image', sock);
                mediaPath = path.join(TEMP_MEDIA_DIR, `${messageId}.jpg`);
                await writeFile(mediaPath, buffer);
                isViewOnce = true;
            } else if (viewOnceContainer.videoMessage) {
                mediaType = 'video';
                content = viewOnceContainer.videoMessage.caption || '';
                const buffer = await dlBuffer(viewOnceContainer.videoMessage, 'video', sock);
                mediaPath = path.join(TEMP_MEDIA_DIR, `${messageId}.mp4`);
                await writeFile(mediaPath, buffer);
                isViewOnce = true;
            }
        } else if (message.message?.conversation) {
            content = message.message.conversation;
        } else if (message.message?.extendedTextMessage?.text) {
            content = message.message.extendedTextMessage.text;
        } else if (message.message?.imageMessage) {
            mediaType = 'image';
            content = message.message.imageMessage.caption || '';
            const buffer = await dlBuffer(message.message.imageMessage, 'image', sock);
            mediaPath = path.join(TEMP_MEDIA_DIR, `${messageId}.jpg`);
            await writeFile(mediaPath, buffer);
        } else if (message.message?.stickerMessage) {
            mediaType = 'sticker';
            const buffer = await dlBuffer(message.message.stickerMessage, 'sticker', sock);
            mediaPath = path.join(TEMP_MEDIA_DIR, `${messageId}.webp`);
            await writeFile(mediaPath, buffer);
        } else if (message.message?.videoMessage) {
            mediaType = 'video';
            content = message.message.videoMessage.caption || '';
            const buffer = await dlBuffer(message.message.videoMessage, 'video', sock);
            mediaPath = path.join(TEMP_MEDIA_DIR, `${messageId}.mp4`);
            await writeFile(mediaPath, buffer);
        } else if (message.message?.audioMessage) {
            mediaType = 'audio';
            const mime = message.message.audioMessage.mimetype || '';
            mimetype = mime;
            const ext = mime.includes('mpeg') ? 'mp3' : (mime.includes('ogg') ? 'ogg' : 'mp3');
            const buffer = await dlBuffer(message.message.audioMessage, 'audio', sock);
            mediaPath = path.join(TEMP_MEDIA_DIR, `${messageId}.${ext}`);
            await writeFile(mediaPath, buffer);
        } else if (message.message?.documentMessage) {
            mediaType = 'document';
            const doc = message.message.documentMessage;
            mimetype = doc.mimetype || 'application/octet-stream';
            fileName = doc.fileName || '';
            const buffer = await dlBuffer(doc, 'document', sock);
            const ext = (fileName && fileName.includes('.')) ? fileName.split('.').pop().replace(/[^\w]/g, '') : 'bin';
            mediaPath = path.join(TEMP_MEDIA_DIR, `${messageId}.${ext}`);
            await writeFile(mediaPath, buffer);
        }

        // Cap the in-memory store so long sessions can't grow unbounded.
        if (messageStore.size > 300) {
            const oldest = messageStore.keys().next().value;
            const old = messageStore.get(oldest);
            if (old?.mediaPath) { try { fs.unlinkSync(old.mediaPath); } catch {} }
            messageStore.delete(oldest);
        }

        messageStore.set(messageId, {
            content,
            mediaType,
            mediaPath,
            mimetype,
            fileName,
            sender,
            senderPn: message.key.senderPn || null,
            fromMe: !!message.key.fromMe,
            chat: message.key.remoteJid,
            group: message.key.remoteJid.endsWith('@g.us') ? message.key.remoteJid : null,
            timestamp: new Date().toISOString()
        });
        persistStore();

        // Anti-ViewOnce: forward immediately to owner if captured
        if (isViewOnce && mediaType && fs.existsSync(mediaPath) && message.key.remoteJid && message.key.remoteJid.endsWith('@g.us')) {
            try {
                const ownerNumber = sock.user.id.split(':')[0] + '@s.whatsapp.net';
                const senderName = sender.split('@')[0];
                const mediaOptions = {
                    caption: `*Anti-ViewOnce ${mediaType}*
From: @${senderName}`,
                    mentions: [sender]
                };
                if (mediaType === 'image') {
                    await sock.sendMessage(ownerNumber, { image: { url: mediaPath }, ...mediaOptions });
                } else if (mediaType === 'video') {
                    await sock.sendMessage(ownerNumber, { video: { url: mediaPath }, ...mediaOptions });
                }
                // Cleanup immediately for view-once forward
                try { fs.unlinkSync(mediaPath); } catch {}
            } catch (e) {
                // ignore
            }
        }

    } catch (err) {
        if (!/no media key/.test(err.message)) console.error('storeMessage error:', err);
        else console.log('[antidelete-store] media skip:', err.message);
    }
}

// Handle message deletion — per-user antidelete:
// the deleted message is DM'd back to the ORIGINAL SENDER (from the bot's own
// account, i.e. Lux Krypt MD), not to the owner. The original sender's
// effective preference (personal override, else the owner's global config)
// decides whether the recovery DM is sent.
function cleanJidId(jid) { return String(jid || '').split(':')[0].split('@')[0]; }

async function handleMessageRevocation(sock, revocationMessage, _legacyArg = undefined) {
    try {
        const config = loadAntideleteConfig();
        const userSettings = require('../lib/user-settings');

        const messageId = revocationMessage.message.protocolMessage.key.id;
        const deletedBy = revocationMessage.participant || revocationMessage.key.participant || revocationMessage.key.remoteJid;
        // Recovery destination is ALWAYS the configured owner's DM.
        const { resolveOwnerNumber: _resolveOwnerNumber } = require('../lib/isOwner');
        const ownerNumber = (_resolveOwnerNumber && _resolveOwnerNumber())
            ? _resolveOwnerNumber() + '@s.whatsapp.net'
            : (sock.user.id.split(':')[0] + '@s.whatsapp.net');
        // LID normalization: the deleter may be keyed by @lid; resolve to the
        // real phone for matching and display.
        const deletedByResolved = resolveLidToPhone(deletedBy) || deletedBy;
        const botJid = cleanJidId(sock.user.id);
        const botLid = cleanJidId(sock.user.lid);
        const deletedByClean = cleanJidId(deletedByResolved);
        const isSelfDeletion = deletedByClean === botJid || (botLid && deletedByClean === botLid);

        console.log(`[antidelete-revoke] id=${messageId} deletedBy=${deletedBy} resolved=${deletedByResolved} chat=${revocationMessage.key.remoteJid} fromMe=${!!revocationMessage.key.fromMe} stored=${messageStore.has(messageId)}`);

        // Skip when the BOT's own sent message was deleted (loop guard) — but
        // the OWNER deleting their OWN message is a real deletion the owner
        // wants recovered, so only skip bot-authored originals.
        if (recoverySentIds.has(messageId)) {
            console.log(`[antidelete] Skipping recovery of our own recovery notification ${messageId}`);
            return;
        }
        const originalPre = messageStore.get(messageId);
        if (isSelfDeletion && (!originalPre || originalPre.fromMe)) return;

        const original = messageStore.get(messageId);
        if (!original || !original.sender) {
            // Graceful: sender unidentified or message never captured.
            console.log(`[antidelete] No stored copy for ${messageId} — cannot identify the original sender or the message was not captured (reason: not stored or preference was off at send time).`);
            return;
        }

        const sender = original.sender;

        // Chat type from the ORIGINAL message JID — @g.us = group, else private.
        // Group deletion  → recovery DM to the ORIGINAL SENDER (bot's own
        //                   account, never the owner's personal DM), gated by
        //                   the original sender's effective preference.
        // Private deletion → existing normal behaviour: report to the OWNER
        //                   (unchanged legacy path), gated by the global config.
        const isGroupChat = Boolean(original.group);

        // RECOVERY POLICY (V2): groups recover ONLY if the owner enabled that
        // group (.startdeletehere), and the recovered message is reposted INTO
        // THAT GROUP; private chats ALWAYS recover to the owner's DM. One
        // group's activation never affects another group.
        if (isGroupChat && !isGroupEnabled(original.group)) {
            console.log(`[antidelete] Group ${original.group} not enabled (.startdeletehere) — skipping recovery for ${messageId}`);
            return;
        }

        // Route: group deletions recover INTO THE SAME GROUP (owner-enabled
        // groups only); private deletions recover to the OWNER's DM.
        const recipient = isGroupChat ? original.group : ownerNumber;

        const senderName = sender.split('@')[0];
        const groupName = original.group ? (await sock.groupMetadata(original.group)).subject : '';

        const time = new Date().toLocaleString('en-US', {
            timeZone: 'Asia/Kolkata',
            hour12: true, hour: '2-digit', minute: '2-digit', second: '2-digit',
            day: '2-digit', month: '2-digit', year: 'numeric'
        });

        let text = `*🔰 ANTIDELETE RECOVERY 🔰*\n\n` +
            `*🗑️ Deleted By:* @${deletedByResolved.split('@')[0]}\n` +
            `*👤 Original Sender:* @${senderName}\n` +
            `*📱 Number:* ${sender}\n` +
            `*🕒 Time:* ${time}\n`;

        if (groupName) text += `*👥 Group:* ${groupName}\n`;

        if (original.content) {
            text += `\n*💬 Deleted Message:*\n${original.content}`;
        }

        try {
            const { sendPro } = require('../lib/professionalReply');
            const sendPlain = () => sock.sendMessage(recipient, {
                text,
                mentions: [deletedByResolved, sender],
            });
            const sentRecovery = await sendPro(sock, recipient, {
                text,
                footer: 'Lux Krypt Md ⚡ · anti-delete recovery',
                mentions: [deletedByResolved, sender],
            }).catch(() => sendPlain());
            if (sentRecovery?.key?.id) recoverySentIds.add(sentRecovery.key.id);
        } catch (dmErr) {
            console.error(`[antidelete] Failed to deliver recovery to ${recipient}: ${dmErr.message}`);
            return;
        }

        // Media sending — DM to the original sender from the bot's own account
        if (original.mediaType && fs.existsSync(original.mediaPath)) {
            const mediaOptions = {
                caption: `*Deleted ${original.mediaType}* (recovered)\nFrom: @${senderName}`,
                mentions: [sender]
            };

            try {
                switch (original.mediaType) {
                    case 'image':
                        await sock.sendMessage(recipient, {
                            image: { url: original.mediaPath },
                            ...mediaOptions
                        });
                        break;
                    case 'sticker':
                        await sock.sendMessage(recipient, {
                            sticker: { url: original.mediaPath }
                        });
                        break;
                    case 'video':
                        await sock.sendMessage(recipient, {
                            video: { url: original.mediaPath },
                            ...mediaOptions
                        });
                        break;
                    case 'audio':
                        await sock.sendMessage(recipient, {
                            audio: { url: original.mediaPath },
                            mimetype: original.mimetype || 'audio/mpeg',
                            ptt: false,
                            ...mediaOptions
                        });
                        break;
                    case 'document':
                        await sock.sendMessage(recipient, {
                            document: { url: original.mediaPath },
                            mimetype: original.mimetype || 'application/octet-stream',
                            fileName: original.fileName || 'deleted-file',
                            ...mediaOptions
                        });
                        break;
                    default:
                        console.log(`[antidelete] Media type '${original.mediaType}' has no DM sender path — skipped.`);
                }
            } catch (err) {
                try {
                    await sock.sendMessage(recipient, {
                        text: `⚠️ Could not deliver the deleted ${original.mediaType} (media delivery failed: ${err.message}).`
                    });
                } catch (e2) {
                    console.error(`[antidelete] Media delivery failed and notice DM also failed for ${sender}: ${e2.message}`);
                }
            }

            // Cleanup
            try {
                fs.unlinkSync(original.mediaPath);
            } catch (err) {
                console.error('Media cleanup error:', err);
            }
        }

        messageStore.delete(messageId);

    } catch (err) {
        console.error('handleMessageRevocation error:', err);
    }
}

module.exports = {
    handleAntideleteCommand,
    handleMessageRevocation,
    storeMessage,
    stopDeleteHereCommand,
    startDeleteHereCommand,
    isGroupEnabled,
    setGroupAntiDelete
};
