'use strict';
/**
 * Professional quoting / reply helper.
 *
 * Every reply quotes the REAL original message (quoted: message) so the
 * sender and context WhatsApp shows are genuine — nothing is fabricated.
 * Outgoing messages optionally get a branding context card (externalAdReply)
 * built from REAL values only: the bot's configured name and, if set, the
 * owner's real channel URL. No fake senders, no invented statements.
 */
const settings = require('../settings');

function botName() {
    try {
        const cfg = require('../config');
        return cfg.botname || 'Lux Krypt Md';
    } catch { return 'Lux Krypt Md'; }
}

function brandingContextInfo() {
    let sourceUrl = '';
    try {
        const { channelInviteCode } = require('./channelReact');
        if (channelInviteCode()) sourceUrl = 'https://whatsapp.com/channel/' + channelInviteCode();
    } catch { /* not configured — omit URL, never invent one */ }
    const contextInfo = {
        externalAdReply: {
            title: botName(),
            body: 'Automated WhatsApp assistant',
            mediaType: 0, // no thumbnail media — text-only card
            showAdAttribution: false,
        },
    };
    if (sourceUrl) contextInfo.externalAdReply.sourceUrl = sourceUrl;
    return contextInfo;
}

/**
 * Send a professional, branded reply that quotes the real original message.
 * opts: { text, header?, footer?, quoted? }
 */
async function sendPro(sock, chatId, opts) {
    const { text, header = null, footer = 'Lux Krypt Md ⚡', quoted = null, mentions = null } = opts || {};
    let composed = '';
    if (header) composed += `*${header}*\n`;
    composed += text || '';
    if (footer) composed += `\n\n─────────────────\n_${footer}_`;
    try {
        return await sock.sendMessage(chatId, {
            text: composed,
            contextInfo: brandingContextInfo(),
            ...(mentions && mentions.length ? { mentions } : {}),
            ...(quoted ? { quoted } : {}),
        });
    } catch (err) {
        // Branding card rejected by the client — plain quoted reply still works.
        console.error('[proreply] contextInfo rejected, plain reply:', err.message);
        return sock.sendMessage(chatId, { text: composed, ...(quoted ? { quoted } : {}) });
    }
}

module.exports = { sendPro, brandingContextInfo, botName };
