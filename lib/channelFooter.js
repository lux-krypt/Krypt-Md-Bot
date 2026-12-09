'use strict';
/**
 * Lux Krypt Md — WhatsApp Channel footer.
 * Sends the channel link as a native cta_url button when Baileys supports
 * interactive messages; falls back to a link-preview URL message otherwise.
 * Both paths open the exact channel URL.
 */
const CHANNEL_URL = process.env.WA_CHANNEL_URL || '';
const CHANNEL_LABEL = '⌬ LUX KRYPT CHANNEL';

async function sendChannelFooter(sock, chatId, message, introText = '') {
    if (!CHANNEL_URL) return; // no channel configured — skip footer entirely
    try {
        const { generateWAMessageFromContent, proto } = require('@whiskeysockets/baileys');

        // Native cta_url button (renders as a tappable button on Android WhatsApp)
        const interactive = proto.Message.InteractiveMessage.create({
            body: proto.Message.InteractiveMessage.Body.create({
                text: introText || CHANNEL_LABEL,
            }),
            nativeFlowMessage: proto.Message.InteractiveMessage.NativeFlowMessage.create({
                buttons: [{
                    name: 'cta_url',
                    buttonParamsJson: JSON.stringify({
                        display_text: CHANNEL_LABEL,
                        url: CHANNEL_URL,
                        merchant_url: CHANNEL_URL,
                    }),
                }],
            }),
        });

        const msg = generateWAMessageFromContent(chatId, {
            viewOnceMessage: {
                message: {
                    messageContextInfo: {
                        deviceListMetadataVersion: 2,
                        deviceListMetadata: {},
                    },
                    interactiveMessage: interactive,
                },
            },
        }, { userJid: chatId, quoted: message });

        await sock.relayMessage(chatId, msg.message, { messageId: msg.key.id });
        return true;
    } catch (err) {
        console.error('[channel-footer] button failed, falling back:', err.message);
    }

    // Fallback: plain message — WhatsApp auto-linkifies the URL on Android.
    try {
        await sock.sendMessage(chatId, {
            text: `${introText ? introText + '\n\n' : ''}${CHANNEL_LABEL}\n${CHANNEL_URL}`,
        }, { quoted: message });
        return true;
    } catch (err) {
        console.error('[channel-footer] fallback failed:', err.message);
        return false;
    }
}

module.exports = { sendChannelFooter, CHANNEL_URL, CHANNEL_LABEL };
