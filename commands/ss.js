'use strict';
const PREFIX = require('../settings').prefix || '.';
const axios = require('axios');

// Full regression fix: .ss previously hung 30s+ on the dead Gifted API host.
// Now uses the free Microlink screenshot API (verified 200 during retest).
async function handleSsCommand(sock, chatId, message, match) {
    if (!match || !match.trim()) {
        return sock.sendMessage(chatId, {
            text: `📸 *SCREENSHOT TOOL*\n\n*${PREFIX}ss <url>*\n*${PREFIX}ssweb <url>*\n*${PREFIX}screenshot <url>*\n\nExample:\n.ss https://google.com`,
        }, { quoted: message });
    }
    const url = match.trim();
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
        return sock.sendMessage(chatId, {
            text: '❌ Provide a valid URL starting with http:// or https://',
        }, { quoted: message });
    }
    try {
        await sock.sendMessage(message.key.remoteJid, {
            react: { text: '⏳', key: message.key },
        });
        await sock.sendMessage(chatId, { text: '📸 Taking screenshot……' }, { quoted: message });

        const { data } = await axios.get('https://api.microlink.io', {
            params: { url, screenshot: true, meta: false },
            timeout: 25000,
        });
        const shotUrl = data?.data?.screenshot?.url;
        if (!shotUrl) throw new Error(data?.message || 'No screenshot returned');

        await sock.sendMessage(chatId, {
            image: { url: shotUrl },
            caption: `📸 *SCREENSHOT (HD)*\n🔗 ${url}\n\n_Lux Krypt Md_ ⚡`,
        }, { quoted: message });
        await sock.sendMessage(message.key.remoteJid, {
            react: { text: '✅', key: message.key },
        });
    } catch (e) {
        console.error('[ss]', e.message);
        await sock.sendMessage(message.key.remoteJid, {
            react: { text: '❌', key: message.key },
        });
        await sock.sendMessage(chatId, {
            text: '❌ Failed to screenshot. URL may be invalid or the site is blocking access.',
        }, { quoted: message });
    }
}

module.exports = { handleSsCommand };
