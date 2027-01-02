/**
 * .premsticker — convert a replied sticker into a "premium" sticker.
 *
 * Sets the real WhatsApp StickerMessage.premium flag (proto field 24).
 * Recipients on regular WhatsApp cannot save it normally and are shown the
 * "upgrade to WhatsApp Premium" prompt. Reply to any sticker to use.
 */
const {
    downloadMediaMessage,
    prepareWAMessageMedia,
    generateWAMessageFromContent,
} = require('@whiskeysockets/baileys');
const { isPrimaryOwner } = require('../lib/isOwner');
const { isEnabled: premiumModeOn, setEnabled: setPremiumMode } = require('../lib/premiumSticker');

const jidNormalized = (j) => (j ? j.split(':')[0].split('@')[0] : '');

async function premstickerCommand(sock, chatId, message, args) {
    // .psticker on / .psticker off / .psticker status — owner-only toggle for
    // automatic premium on ALL stickers the owner sends.
    const sub = String(args || '').trim().replace(new RegExp('^[.]?(premsticker|psticker|prosticker)\\s*', 'i'), '').trim().toLowerCase();
    if (sub === 'on' || sub === 'off' || sub === 'status') {
        const jid = (message.key && (message.key.participant || message.key.senderPn || message.key.remoteJid)) || '';
        if (!isPrimaryOwner(jid, sock, message)) {
            return await sock.sendMessage(chatId, { text: '⛔ *Owner only.*' }, { quoted: message });
        }
        if (sub === 'status') {
            return await sock.sendMessage(chatId,
                { text: `⊞ *Premium stickers* — automatic mode: *${premiumModeOn() ? 'ON' : 'OFF'}*\n${premiumModeOn() ? 'Your stickers are sent locked (others cannot save).' : 'Your stickers are sent normally (others can save).'}` },
                { quoted: message });
        }
        const want = sub === 'on';
        setPremiumMode(want);
        return await sock.sendMessage(chatId,
            { text: want
                ? '🔥 *Premium mode ON* — every sticker you send is now locked (others cannot save, see the Premium prompt).'
                : '✅ *Premium mode OFF* — your stickers are sent normally (others can save and use).' },
            { quoted: message });
    }

    try {
        // find the quoted sticker
        const ctx = message.message?.extendedTextMessage?.contextInfo;
        const quoted = ctx?.quotedMessage;
        const stickerMsg =
            quoted?.stickerMessage ||
            quoted?.viewOnceMessageV2?.message?.stickerMessage ||
            quoted?.ephemeralMessage?.message?.stickerMessage;
        if (!stickerMsg) {
            return await sock.sendMessage(chatId,
                { text: `⚠️ *Reply to a sticker* with \`${(global.PREFIX || '.')}premsticker\` to convert it.` },
                { quoted: message });
        }

        // download the sticker bytes (keeps pack EXIF)
        const buffer = await downloadMediaMessage(
            { key: message.key, message: quoted },
            'buffer', {}, { logger: { info: () => {}, error: () => {}, warn: () => {}, debug: () => {} } },
            undefined
        );
        if (!buffer || !buffer.length) throw new Error('empty sticker download');

        // re-upload as sticker media
        const prepared = await prepareWAMessageMedia({ sticker: buffer },
            { upload: sock.waUploadToServer });
        const sticker = prepared.stickerMessage;
        if (!sticker) throw new Error('sticker upload failed');

        // the premium flag: recipients without WhatsApp Premium cannot save
        // the sticker and are prompted to upgrade
        sticker.premium = 1;
        if (stickerMsg.isAnimated != null) sticker.isAnimated = stickerMsg.isAnimated;
        if (stickerMsg.emojis) sticker.emojis = stickerMsg.emojis;
        if (stickerMsg.accessibilityLabel) sticker.accessibilityLabel = stickerMsg.accessibilityLabel;
        sticker.premium = 1;

        const msg = generateWAMessageFromContent(chatId, { stickerMessage: sticker },
            { userJid: sock.user?.id || `${(global.OWNER_NUMBERS && global.OWNER_NUMBERS[0]) || ''}@s.whatsapp.net`, quotedMessage: undefined });
        await sock.relayMessage(chatId, msg.message, { messageId: msg.key.id });
    } catch (e) {
        console.error('[premsticker]', e.message);
        try {
            await sock.sendMessage(chatId, { text: '❌ Could not convert that sticker.' }, { quoted: message });
        } catch {}
    }
}

module.exports = { premstickerCommand };
