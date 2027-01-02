/**
 * lib/premiumSticker.js
 *
 * Owner sticker premium mode:
 * - `isEnabled()` / `setEnabled()` — persisted toggle (data/premstickers.json, default ON).
 *   When ON, every sticker the owner sends (created, taken or converted) is relayed
 *   with StickerMessage.premium = 1 (proto field 24): recipients on regular WhatsApp
 *   cannot save it and see the upgrade-to-Premium prompt. The owner's own copies
 *   stay unaffected — the lock is enforced on the recipient's device only.
 * - `sendSticker(sock, chatId, message, buffer, premium)` — relay helper with
 *   graceful fallback to a normal savable send if upload/relay fails.
 */
const fs = require('fs');
const path = require('path');
const { prepareWAMessageMedia, generateWAMessageFromContent } = require('@whiskeysockets/baileys');

const STORE = path.join(__dirname, '..', 'data', 'premstickers.json');

function loadState() {
    try {
        const raw = JSON.parse(fs.readFileSync(STORE, 'utf8'));
        return typeof raw.enabled === 'boolean' ? raw.enabled : true;
    } catch {
        return true; // default: automatic premium ON for owner stickers
    }
}

function isEnabled() {
    return loadState();
}

function setEnabled(v) {
    try {
        fs.mkdirSync(path.dirname(STORE), { recursive: true });
        fs.writeFileSync(STORE, JSON.stringify({ enabled: !!v, updatedAt: new Date().toISOString() }, null, 2));
        return true;
    } catch (e) {
        console.error('[premstickers] save failed:', e.message);
        return false;
    }
}

async function sendSticker(sock, chatId, message, buffer, premium) {
    if (!premium) {
        return sock.sendMessage(chatId, { sticker: buffer }, { quoted: message });
    }
    try {
        const prepared = await prepareWAMessageMedia({ sticker: buffer }, { upload: sock.waUploadToServer });
        const sticker = prepared.stickerMessage;
        if (!sticker) throw new Error('sticker upload failed');
        sticker.premium = 1;
        const msg = generateWAMessageFromContent(chatId, { stickerMessage: sticker },
            { userJid: sock.user?.id || undefined });
        await sock.relayMessage(chatId, msg.message, { messageId: msg.key.id });
    } catch (e) {
        console.error('[premstickers] relay failed, falling back to normal send:', e.message);
        return sock.sendMessage(chatId, { sticker: buffer }, { quoted: message });
    }
}

module.exports = { isEnabled, setEnabled, sendSticker };
