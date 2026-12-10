'use strict';
/**
 * tiktok.js — .tiktok <url> — backed by the KRYPT MEDIA API (verified live).
 */
const { downloadBest, isSupportedUrl } = require('../lib/kryptMedia');

const processedMessages = new Set();

async function tiktokCommand(sock, chatId, message) {
    if (processedMessages.has(message.key.id)) return;
    processedMessages.add(message.key.id);
    setTimeout(() => processedMessages.delete(message.key.id), 5 * 60 * 1000);

    const text = message.message?.conversation || message.message?.extendedTextMessage?.text || '';
    const url  = text.split(' ').slice(1).join(' ').trim();
    if (!url) {
        return sock.sendMessage(chatId, { text: '🎵 Usage: .tiktok <TikTok URL>' }, { quoted: message });
    }
    if (!isSupportedUrl(url)) {
        return sock.sendMessage(chatId, { text: '❌ That link is not a TikTok URL.' }, { quoted: message });
    }
    try {
        await sock.sendMessage(chatId, { text: '⏳ _Downloading TikTok video… this can take up to a couple of minutes._' }, { quoted: message });
        const { buffer, info } = await downloadBest(url);
        if (!buffer || !buffer.length) throw new Error('API returned an empty file');
        if (buffer.length > 16 * 1024 * 1024) {
            return sock.sendMessage(chatId, {
                text: `⚠ Downloaded video is ${(buffer.length / 1024 / 1024).toFixed(1)} MB — too large for WhatsApp bot sending (16 MB limit).`,
            }, { quoted: message });
        }
        await sock.sendMessage(chatId, {
            video: buffer, mimetype: 'video/mp4',
            caption: `🎵 *${info.title || 'TikTok Video'}*\n\n_Lux Krypt Md_ ⚡`,
        }, { quoted: message });
    } catch (err) {
        console.error('[tiktok]', err.message);
        const why = err && err.code === 'EXTRACTION_FAILED'
            ? 'The media API could not extract this link right now — try again later.'
            : err && err.message ? err.message : 'Unknown error.';
        await sock.sendMessage(chatId,
            { text: `❌ TikTok download failed.\n${why}` },
            { quoted: message });
    }
}

module.exports = tiktokCommand;
