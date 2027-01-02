'use strict';

const { downloadMediaMessage } = require('@whiskeysockets/baileys');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const webp = require('node-webpmux');
const settings = require('../settings');
const { buildStickerVf } = require('../lib/stickerCanvas');
const { isPrimaryOwner } = require('../lib/isOwner');
const { prepareWAMessageMedia, generateWAMessageFromContent } = require('@whiskeysockets/baileys');

const MAX_STICKER_BYTES = 900 * 1024;

function textOf(message) {
    return message?.conversation ||
        message?.extendedTextMessage?.text ||
        message?.imageMessage?.caption ||
        message?.videoMessage?.caption ||
        message?.documentMessage?.caption || '';
}

function getQuotedMessage(message) {
    return message?.message?.extendedTextMessage?.contextInfo?.quotedMessage || null;
}

function extractUrl(text) {
    const match = String(text || '').match(/https?:\/\/[^\s<>]+/i);
    return match ? match[0].replace(/[),.!?]+$/, '') : null;
}


// Send a sticker buffer. When the requester is the configured owner the
// sticker is relayed with StickerMessage.premium = 1 (proto field 24):
// recipients on regular WhatsApp cannot save it and are shown the
// upgrade-to-Premium prompt. The owner's own original stays savable locally.
function requestIsOwner(sock, message) {
    const jid = (message.key && (message.key.participant || message.key.senderPn || message.key.remoteJid)) || '';
    return isPrimaryOwner(jid, sock, message);
}

async function sendStickerBuffer(sock, chatId, message, buffer, premium) {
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
        console.error('[sticker] premium relay failed, falling back to normal:', e.message);
        return sock.sendMessage(chatId, { sticker: buffer }, { quoted: message });
    }
}

async function downloadUrl(url) {
    const response = await fetch(url, {
        redirect: 'follow',
        headers: { 'User-Agent': 'Mozilla/5.0', Accept: '*/*' }
    });
    if (!response.ok) throw new Error(`URL returned HTTP ${response.status}`);
    return {
        buffer: Buffer.from(await response.arrayBuffer()),
        contentType: response.headers.get('content-type') || ''
    };
}

function tempPath(ext, prefix = 'luxkrypt-sticker') {
    const dir = path.join(process.cwd(), 'tmp');
    fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, `${prefix}-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`);
}

function runFfmpegArgs(args) {
    return new Promise((resolve, reject) => {
        const ff = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args]);
        const output = [];
        const errors = [];
        ff.stdout.on('data', chunk => output.push(chunk));
        ff.stderr.on('data', chunk => errors.push(chunk));
        ff.on('error', err => reject(new Error(`ffmpeg not available: ${err.message}`)));
        ff.on('close', code => {
            if (code === 0 && output.length) return resolve(Buffer.concat(output));
            reject(new Error(Buffer.concat(errors).toString() || `ffmpeg exited with code ${code}`));
        });
        ff.stdin.on('error', () => {});
        ff.stdin.end();
    });
}

function isAnimatedWebp(buffer) {
    if (!buffer || buffer.length < 30 || buffer.subarray(0, 4).toString() !== 'RIFF' ||
        buffer.subarray(8, 12).toString() !== 'WEBP') return false;
    return (buffer.subarray(12, 16).toString() === 'VP8X' && (buffer[20] & 0x02) !== 0) ||
        buffer.includes(Buffer.from('ANIM'));
}

/**
 * Convert media into a WebP sticker.
 * - Images: single-frame, transparent background.
 * - Video/GIF: animated WebP with progressive quality profiles; falls back to a
 *   single frame if the animated encode fails or stays oversized.
 */
async function convertToWebp(inputFile, animated) {
    // Fill the 512×512 canvas: alpha-aware trim + cover-scale + center-crop + pad
    const vf = await buildStickerVf(inputFile);
    if (animated) {
        // Progressive profiles: try higher quality first, shrink until it fits.
        const profiles = [
            { duration: '6', fps: '15', quality: '60' },
            { duration: '5', fps: '12', quality: '45' },
            { duration: '4', fps: '10', quality: '35' },
            { duration: '3', fps: '8', quality: '25' },
        ];
        for (const { duration, fps, quality } of profiles) {
            try {
                const out = await runFfmpegArgs([
                    '-i', inputFile, '-vf', vf, '-t', duration, '-an', '-c:v', 'libwebp', '-r', fps,
                    '-q:v', quality, '-compression_level', '6',
                    '-loop', '0', '-f', 'webp', 'pipe:1'
                ]);
                if (out.length && out.length <= MAX_STICKER_BYTES) return out;
                if (out.length) {
                    // keep the best oversized candidate for external compression
                    var lastGood = out;
                }
            } catch (err) {
                console.error('[sticker] animated profile failed:', err.message);
            }
        }
        if (lastGood) {
            try {
                const out = await runFfmpegArgs([
                    '-i', inputFile,
                    '-vf', await buildStickerVf(inputFile, { content: 384 }),
                    '-t', '3', '-an', '-c:v', 'libwebp', '-q:v', '25', '-compression_level', '6',
                    '-loop', '0', '-f', 'webp', 'pipe:1'
                ]);
                if (out.length && out.length <= MAX_STICKER_BYTES) return out;
            } catch (err) {
                console.error('[sticker] animated downscale failed:', err.message);
            }
        }
        console.error('[sticker] animated encode did not fit; trying minimum quality');
        try {
            const out = await runFfmpegArgs([
                '-i', inputFile,
                '-vf', await buildStickerVf(inputFile, { content: 256 }),
                '-t', '2', '-an', '-c:v', 'libwebp', '-r', '6', '-q:v', '15', '-compression_level', '6',
                '-loop', '0', '-f', 'webp', 'pipe:1'
            ]);
            if (out.length && out.length <= MAX_STICKER_BYTES) return out;
        } catch (err) {
            console.error('[sticker] minimum-quality animated encode failed:', err.message);
        }
        console.error('[sticker] falling back to single frame');
    }
    return runFfmpegArgs([
        '-i', inputFile, '-vf', vf, '-frames:v', '1', '-c:v', 'libwebp', '-lossless', '0',
        '-q:v', '75', '-compression_level', '6', '-f', 'webp', 'pipe:1'
    ]);
}

async function addMetadata(buffer) {
    const image = new webp.Image();
    await image.load(buffer);
    const json = {
        'sticker-pack-id': crypto.randomBytes(16).toString('hex'),
        'sticker-pack-name': settings.packname || 'Lux Krypt Md',
        'sticker-pack-publisher': settings.botOwner || settings.author || 'Lux Krypt Md',
        emojis: ['🤖']
    };
    const exifHeader = Buffer.from([
        0x49, 0x49, 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00,
        0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x16, 0x00, 0x00, 0x00
    ]);
    const jsonBuffer = Buffer.from(JSON.stringify(json));
    const exif = Buffer.concat([exifHeader, jsonBuffer]);
    exif.writeUInt32LE(jsonBuffer.length, 14);
    image.exif = exif;
    return image.save(null);
}

async function stickerCommand(sock, chatId, message) {
    const quotedMessage = getQuotedMessage(message);
    const targetMessage = quotedMessage ? {
        key: {
            remoteJid: chatId,
            id: message.message?.extendedTextMessage?.contextInfo?.stanzaId,
            participant: message.message?.extendedTextMessage?.contextInfo?.participant
        },
        message: quotedMessage
    } : message;

    const mediaMessage = targetMessage.message?.imageMessage ||
        targetMessage.message?.videoMessage ||
        targetMessage.message?.stickerMessage ||
        targetMessage.message?.documentMessage;
    const commandText = textOf(message.message);
    const quotedText = quotedMessage ? textOf(quotedMessage) : '';
    const url = extractUrl(quotedText) || extractUrl(commandText.replace(/^\.s(ticker)?\s*/i, ''));

    if (!mediaMessage && !url) {
        return sock.sendMessage(chatId, {
            text: 'Reply to an image/video or an image URL with .sticker.'
        }, { quoted: message });
    }

    let tempInput;
    try {
        let mediaBuffer;
        let contentType = '';
        if (mediaMessage) {
            mediaBuffer = await downloadMediaMessage(targetMessage, 'buffer', {}, {
                logger: undefined,
                reuploadRequest: sock.updateMediaMessage
            });
            contentType = mediaMessage.mimetype || '';
        } else {
            const downloaded = await downloadUrl(url);
            mediaBuffer = downloaded.buffer;
            contentType = downloaded.contentType;
        }
        if (!mediaBuffer?.length) throw new Error('Downloaded media is empty');

        const animated = /video|gif|webm/i.test(contentType) ||
            Boolean(mediaMessage?.seconds) || /\.(gif|mp4|webm|mov)(?:\?|$)/i.test(url || '') ||
            isAnimatedWebp(mediaBuffer);
        // Already-WebP input: skip conversion entirely (ffmpeg's webp demuxer
        // cannot decode some animated WebP files) — just attach metadata.
        if (mediaBuffer.subarray(0, 4).toString() === 'RIFF' &&
            mediaBuffer.subarray(8, 12).toString() === 'WEBP' &&
            mediaBuffer.length <= MAX_STICKER_BYTES) {
            const finalBuffer = await addMetadata(mediaBuffer);
            await sendStickerBuffer(sock, chatId, message, finalBuffer, requestIsOwner(sock, message));
            return;
        }
        tempInput = tempPath(path.extname(url || '') || '.bin');
        fs.writeFileSync(tempInput, mediaBuffer);

        let webpBuffer = await convertToWebp(tempInput, animated);
        if (webpBuffer.length > MAX_STICKER_BYTES) {
            throw new Error(`Sticker is too large (${(webpBuffer.length / 1024).toFixed(0)} KB) even after compression`);
        }

        const finalBuffer = await addMetadata(webpBuffer);
        await sendStickerBuffer(sock, chatId, message, finalBuffer, requestIsOwner(sock, message));
    } catch (error) {
        console.error('[sticker] failed:', error.message);
        await sock.sendMessage(chatId, {
            text: `Failed to create sticker.\n_${error.message}_\n\nReply to a valid image/video or a working image URL and try again.`
        }, { quoted: message });
    } finally {
        if (tempInput) {
            try { fs.unlinkSync(tempInput); } catch {}
        }
    }
}

module.exports = stickerCommand;
module.exports.convertToWebp = convertToWebp;
