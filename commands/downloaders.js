'use strict';
/**
 * downloaders.js — Platform-specific media downloaders.
 * Backed by the KRYPT MEDIA API (lib/kryptMedia.js) — contract verified live
 * against https://krypt-media-api.onrender.com (no key needed).
 * All media is buffered before sending because download URLs are single-use.
 *
 * Supported platforms (server-validated): YouTube, TikTok, Facebook,
 * Instagram, X/Twitter, Snapchat, Reddit, Pinterest, Vimeo, Dailymotion.
 */
const { downloadBest, isSupportedUrl, API_BASE } = require('../lib/kryptMedia');

// ─── Helpers ──────────────────────────────────────────────────────────────────

function extractArg(message) {
    return (
        message.message?.conversation ||
        message.message?.extendedTextMessage?.text || ''
    ).trim().split(/\s+/).slice(1).join(' ').trim();
}

function isUrl(s) { return /^https?:\/\//i.test(s); }

/** Single shared pipeline: validate → download via API → send as video. */
async function downloadAndSend(sock, chatId, message, url, platformLabel, { preferAudio = false } = {}) {
    if (!url || !isUrl(url)) {
        return sock.sendMessage(chatId, {
            text: `⚠ Usage: reply with a ${platformLabel} link.\nExample: .${(platformLabel.split(' ')[0] || 'dl').toLowerCase()} <url>`,
        }, { quoted: message });
    }
    if (!isSupportedUrl(url)) {
        return sock.sendMessage(chatId, {
            text: `❌ That link is not a supported ${platformLabel} URL.\nSupported: YouTube, TikTok, Facebook, Instagram, X/Twitter, Snapchat, Reddit, Pinterest, Vimeo, Dailymotion.`,
        }, { quoted: message });
    }
    try {
        await sock.sendMessage(chatId, { text: `⏳ _Downloading ${platformLabel} media… this can take up to a couple of minutes._` }, { quoted: message });
        const { buffer, info } = await downloadBest(url, { preferAudio });
        if (!buffer || !buffer.length) throw new Error('API returned an empty file');
        // 16 MB is the safe WhatsApp bot media limit; larger files fail to send.
        if (buffer.length > 16 * 1024 * 1024) {
            return sock.sendMessage(chatId, {
                text: `⚠ Downloaded media is ${(buffer.length / 1024 / 1024).toFixed(1)} MB — too large for WhatsApp bot sending (16 MB limit). Try a lower quality link.`,
            }, { quoted: message });
        }
        const caption = `${platformLabel === 'Twitter/X' ? '🐦' : '⬇️'} *${info.platformLabel || platformLabel}*\n${info.title || ''}\n\n_Lux Krypt Md_ ⚡`;
        if (preferAudio || (buffer.length && info.formatId && /mp3|audio/i.test(info.formatId))) {
            await sock.sendMessage(chatId, {
                audio: buffer, mimetype: 'audio/mpeg', ptt: false,
            }, { quoted: message });
        } else {
            await sock.sendMessage(chatId, {
                video: buffer, mimetype: 'video/mp4', caption,
            }, { quoted: message });
        }
    } catch (err) {
        const why = err && err.code === 'EXTRACTION_FAILED'
            ? 'The media API could not extract this link (both upstream providers failed). Try again later.'
            : err && err.code === 'UNSUPPORTED_PLATFORM'
                ? 'This platform is not supported by the media API.'
                : err && err.message ? err.message : 'Unknown error.';
        await sock.sendMessage(chatId, {
            text: `❌ Could not download from *${platformLabel}*.\n${why}`,
        }, { quoted: message });
    }
}

// ─── .twitter / .twdl ────────────────────────────────────────────────────────
async function twitterDlCommand(sock, chatId, message) {
    return downloadAndSend(sock, chatId, message, extractArg(message), 'Twitter/X');
}

// ─── .igdl — Instagram ───────────────────────────────────────────────────────
async function igdlCommand(sock, chatId, message) {
    return downloadAndSend(sock, chatId, message, extractArg(message), 'Instagram');
}

// ─── .pinterestdl / .pintdl / .pdl ───────────────────────────────────────────
async function pinterestDlCommand(sock, chatId, message) {
    return downloadAndSend(sock, chatId, message, extractArg(message), 'Pinterest');
}

// ─── .fbdl — Facebook ────────────────────────────────────────────────────────
async function facebookDlCommand(sock, chatId, message) {
    return downloadAndSend(sock, chatId, message, extractArg(message), 'Facebook');
}

// ─── .snapdl — Snapchat ──────────────────────────────────────────────────────
async function snapchatDlCommand(sock, chatId, message) {
    return downloadAndSend(sock, chatId, message, extractArg(message), 'Snapchat');
}

// ─── .redditdl — Reddit ──────────────────────────────────────────────────────
async function redditDlCommand(sock, chatId, message) {
    return downloadAndSend(sock, chatId, message, extractArg(message), 'Reddit');
}

// ─── .vimeodl — Vimeo ────────────────────────────────────────────────────────
async function vimeoDlCommand(sock, chatId, message) {
    return downloadAndSend(sock, chatId, message, extractArg(message), 'Vimeo');
}

// ─── .dailymotion — Dailymotion ──────────────────────────────────────────────
async function dailymotionDlCommand(sock, chatId, message) {
    return downloadAndSend(sock, chatId, message, extractArg(message), 'Dailymotion');
}

// ─── .aio — All-in-one downloader (any supported platform) ───────────────────
async function aioCommand(sock, chatId, message) {
    const url = extractArg(message);
    if (!url || !isUrl(url)) return sock.sendMessage(chatId, {
        text: '⬇️ Usage: .aio <media URL>\nSupported: YouTube, TikTok, Facebook, Instagram, X/Twitter, Snapchat, Reddit, Pinterest, Vimeo, Dailymotion.',
    }, { quoted: message });
    return downloadAndSend(sock, chatId, message, url, 'Media');
}

// ─── Legacy single-platform commands NOT covered by the media API ────────────
// (douyin, snackvideo, soundcloud, mediafire, gdrive, videy, webdl) keep their
// own providers unchanged — the media API does not support these platforms.

const axios = require('axios');
const { get } = require('../lib/gifted');

function pickUrl(result) {
    if (!result) return null;
    if (typeof result === 'string' && result.startsWith('http')) return result;
    const fields = ['download_url', 'url', 'media', 'video', 'audio', 'hd', 'sd', 'link', 'mp4', 'mp3'];
    for (const f of fields) {
        if (typeof result[f] === 'string' && result[f].startsWith('http')) return result[f];
    }
    if (Array.isArray(result)) {
        for (const item of result) { const u = pickUrl(item); if (u) return u; }
    }
    if (Array.isArray(result.urls)) {
        const u = result.urls.find(u => typeof u === 'string' && u.startsWith('http'));
        if (u) return u;
    }
    return null;
}

async function toBuffer(url, timeout = 90000) {
    const res = await axios.get(url, {
        responseType: 'arraybuffer', timeout,
        maxContentLength: Infinity, maxBodyLength: Infinity,
        headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    return Buffer.from(res.data);
}

async function sendErr(sock, chatId, message, platform) {
    await sock.sendMessage(chatId, {
        text: `❌ Could not download from *${platform}*.\nMake sure you sent a valid ${platform} link and try again.`,
    }, { quoted: message });
}

async function douyinCommand(sock, chatId, message) {
    const url = extractArg(message);
    if (!url || !isUrl(url)) return sock.sendMessage(chatId, { text: '🎵 Usage: .douyin <Douyin URL>' }, { quoted: message });
    try {
        await sock.sendMessage(chatId, { text: '🎵 _Downloading Douyin video…_' }, { quoted: message });
        const data = await get('/download/tiktokdlv2', { url });
        const dl   = pickUrl(data?.result) || data?.result?.nowatermark || data?.result?.video_url_nwm;
        if (!dl) throw new Error('no url');
        const buf = await toBuffer(dl);
        await sock.sendMessage(chatId, { video: buf, mimetype: 'video/mp4', caption: `🎵 *Douyin*\n${data?.result?.title || ''}\n\n_Lux Krypt Md_ ⚡` }, { quoted: message });
    } catch { await sendErr(sock, chatId, message, 'Douyin'); }
}

async function snackVideoCommand(sock, chatId, message) {
    const url = extractArg(message);
    if (!url || !isUrl(url)) return sock.sendMessage(chatId, { text: '🍿 Usage: .snackvideo <SnackVideo URL>' }, { quoted: message });
    try {
        await sock.sendMessage(chatId, { text: '🍿 _Downloading SnackVideo…_' }, { quoted: message });
        let dl = null, title = '';
        try {
            const { data } = await axios.get('https://api.nexray.eu.cc/downloader/snackvideo', {
                params: { url }, timeout: 30000, headers: { 'User-Agent': 'Mozilla/5.0' },
            });
            if (data?.status && data?.result?.download_url) { dl = data.result.download_url; title = data.result.title || ''; }
        } catch { /* fallthrough */ }
        if (!dl) {
            const data = await get('/download/snackdl', { url });
            const media = data?.result?.media;
            dl = (media && media !== '' ? media : null) || pickUrl(data?.result);
            title = data?.result?.title || title;
        }
        if (!dl) throw new Error('no url');
        const buf = await toBuffer(dl);
        await sock.sendMessage(chatId, { video: buf, mimetype: 'video/mp4', caption: `🍿 *SnackVideo*${title ? `\n${title}` : ''}\n\n_Lux Krypt Md_ ⚡` }, { quoted: message });
    } catch { await sendErr(sock, chatId, message, 'SnackVideo'); }
}

async function soundcloudCommand(sock, chatId, message) {
    const url = extractArg(message);
    if (!url || !isUrl(url)) return sock.sendMessage(chatId, { text: '🎧 Usage: .soundcloud <SoundCloud track URL>' }, { quoted: message });
    try {
        await sock.sendMessage(chatId, { text: '🎧 _Downloading SoundCloud track…_' }, { quoted: message });
        const data  = await get('/download/soundclouddl', { url });
        const dl    = pickUrl(data?.result);
        if (!dl) throw new Error('no url');
        const title = data?.result?.title || 'SoundCloud Track';
        const buf   = await toBuffer(dl);
        await sock.sendMessage(chatId, { audio: buf, mimetype: 'audio/mpeg', fileName: `${title}.mp3`, ptt: false }, { quoted: message });
    } catch { await sendErr(sock, chatId, message, 'SoundCloud'); }
}

async function mediafireCommand(sock, chatId, message) {
    const url = extractArg(message);
    if (!url || !isUrl(url)) return sock.sendMessage(chatId, { text: '🔥 Usage: .mediafire <MediaFire file URL>' }, { quoted: message });
    try {
        await sock.sendMessage(chatId, { text: '🔥 _Fetching MediaFire link…_' }, { quoted: message });
        const data     = await get('/download/mediafire', { url });
        const res      = data?.result;
        const dl       = res?.downloadUrl || res?.download_url || res?.direct_link || res?.link || pickUrl(res);
        if (!dl) throw new Error('no url');
        const fileName = res?.filename || res?.name || url.split('/').filter(Boolean).pop() || 'mediafire_file';
        const buf      = await toBuffer(dl);
        await sock.sendMessage(chatId, { document: buf, fileName, mimetype: 'application/octet-stream' }, { quoted: message });
    } catch { await sendErr(sock, chatId, message, 'MediaFire'); }
}

async function gdriveCommand(sock, chatId, message) {
    const url = extractArg(message);
    if (!url || !isUrl(url)) return sock.sendMessage(chatId, { text: '💾 Usage: .gdrive <Google Drive file URL>\n_File must be publicly shared._' }, { quoted: message });
    try {
        await sock.sendMessage(chatId, { text: '💾 _Fetching Google Drive file…_' }, { quoted: message });
        const idMatch = url.match(/\/d\/([\w-]+)/) || url.match(/[?&]id=([\w-]+)/);
        if (!idMatch) throw new Error('Could not extract file ID from URL');
        const fileId = idMatch[1];
        const dl     = `https://drive.usercontent.google.com/download?id=${fileId}&export=download&confirm=t`;
        const buf    = await toBuffer(dl);
        await sock.sendMessage(chatId, { document: buf, fileName: `gdrive_${fileId}`, mimetype: 'application/octet-stream' }, { quoted: message });
    } catch (err) {
        await sock.sendMessage(chatId, { text: `❌ Google Drive download failed.\n${err.message}\n\n_Make sure the file is set to "Anyone with the link can view"._` }, { quoted: message });
    }
}

async function videyCommand(sock, chatId, message) {
    const url = extractArg(message);
    if (!url || !isUrl(url)) return sock.sendMessage(chatId, { text: '📹 Usage: .videy <Videy URL>\nExample: .videy https://videy.co/video?id=abc123' }, { quoted: message });
    try {
        await sock.sendMessage(chatId, { text: '📹 _Downloading Videy video…_' }, { quoted: message });
        const idMatch = url.match(/[?&]id=([\w-]+)/) || url.match(/videy\.co\/([^/?&]+)/);
        if (!idMatch) throw new Error('Could not extract Videy video ID');
        const dl  = `https://cdn.videy.co/${idMatch[1]}.mp4`;
        const buf = await toBuffer(dl);
        await sock.sendMessage(chatId, { video: buf, mimetype: 'video/mp4', caption: '📹 *Videy*\n\n_Lux Krypt Md_ ⚡' }, { quoted: message });
    } catch (err) {
        await sock.sendMessage(chatId, { text: `❌ Videy download failed.\n${err.message}` }, { quoted: message });
    }
}

async function webDlCommand(sock, chatId, message) {
    const url = extractArg(message);
    if (!url || !isUrl(url)) return sock.sendMessage(chatId, { text: '🌐 Usage: .webdl <direct media URL>' }, { quoted: message });
    try {
        await sock.sendMessage(chatId, { text: '🌐 _Downloading from URL…_' }, { quoted: message });
        const buf   = await toBuffer(url);
        const lower = url.toLowerCase().split('?')[0];
        if (/\.(jpe?g|png|webp|gif)$/.test(lower)) {
            await sock.sendMessage(chatId, { image: buf, caption: '🌐 *WebDL*\n\n_Lux Krypt Md_ ⚡' }, { quoted: message });
        } else if (/\.(mp4|webm|mov|avi|mkv)$/.test(lower)) {
            await sock.sendMessage(chatId, { video: buf, mimetype: 'video/mp4', caption: '🌐 *WebDL*\n\n_Lux Krypt Md_ ⚡' }, { quoted: message });
        } else if (/\.(mp3|ogg|flac|wav|m4a|aac)$/.test(lower)) {
            await sock.sendMessage(chatId, { audio: buf, mimetype: 'audio/mpeg', ptt: false }, { quoted: message });
        } else {
            const fileName = url.split('/').pop().split('?')[0] || 'download';
            await sock.sendMessage(chatId, { document: buf, fileName, mimetype: 'application/octet-stream' }, { quoted: message });
        }
    } catch { await sendErr(sock, chatId, message, 'WebDL'); }
}

module.exports = {
    twitterDlCommand,
    igdlCommand,
    pinterestDlCommand,
    facebookDlCommand,
    snapchatDlCommand,
    redditDlCommand,
    vimeoDlCommand,
    dailymotionDlCommand,
    douyinCommand,
    snackVideoCommand,
    soundcloudCommand,
    mediafireCommand,
    gdriveCommand,
    videyCommand,
    webDlCommand,
    aioCommand,
};
