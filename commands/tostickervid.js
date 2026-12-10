/* ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄
 * tostickervid.js — .tostickervid
 * Lux Krypt Md sound stickers: a sticker with its own audio, from a video,
 * image or sticker. Adapted for this repository's architecture.
 * ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄
 */

'use strict';

const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const axios = require('axios');
const { execFile } = require('child_process');
const { promisify } = require('util');
const {
    downloadMediaMessage,
    prepareWAMessageMedia,
    generateWAMessageFromContent,
    extractImageThumb,
    proto,
} = require('@whiskeysockets/baileys');
const webp = require('node-webpmux');

const settings = require('../settings');

const execFileAsync = promisify(execFile);
const MAX_DURATION = 25;
const MAX_STICKER_BYTES = 900 * 1024;
const MAX_AUDIO_URL_BYTES = 30 * 1024 * 1024;

function unwrapMessage(raw) {
    let current = raw?.message || raw || {};
    for (let i = 0; i < 8; i += 1) {
        const next = current.ephemeralMessage?.message ||
            current.viewOnceMessage?.message ||
            current.viewOnceMessageV2?.message ||
            current.viewOnceMessageV2Extension?.message ||
            current.documentWithCaptionMessage?.message;
        if (!next) break;
        current = next;
    }
    return current;
}

function getMediaTarget(message, chatId) {
    const context = message.message?.extendedTextMessage?.contextInfo;
    if (context?.quotedMessage) {
        const quoted = unwrapMessage(context.quotedMessage);
        for (const type of ['video', 'image', 'sticker']) {
            const media = quoted[`${type}Message`];
            if (media) {
                return {
                    message: { message: { [`${type}Message`]: media }, key: { ...message.key, remoteJid: chatId, id: context.stanzaId, participant: context.participant } },
                    media,
                    type,
                    quoted: true,
                };
            }
        }
    }
    const direct = unwrapMessage(message);
    for (const type of ['video', 'image', 'sticker']) {
        const media = direct[`${type}Message`];
        if (media) return { message, media, type, quoted: false };
    }
    return null;
}

function getAudioUrl(text) {
    const match = String(text || '').match(/https?:\/\/[^\s]+/i);
    return match ? match[0].replace(/[)>.,]+$/, '') : null;
}

function tempPath(extension, prefix = 'luxkrypt-soundsticker') {
    const dir = path.join(process.cwd(), 'tmp');
    return path.join(dir, `${prefix}-${process.pid}-${Date.now()}-${crypto.randomBytes(5).toString('hex')}${extension}`);
}

function isAnimatedWebp(buffer) {
    if (!buffer || buffer.length < 30 || buffer.subarray(0, 4).toString() !== 'RIFF' || buffer.subarray(8, 12).toString() !== 'WEBP') return false;
    return (buffer.subarray(12, 16).toString() === 'VP8X' && (buffer[20] & 0x02) !== 0) || buffer.includes(Buffer.from('ANIM'));
}

async function runFfmpeg(args) {
    await execFileAsync('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args]);
}

async function convertVideoToSticker(buffer) {
    const input = tempPath('.mp4');
    const output = tempPath('.webp');
    try {
        await fsp.writeFile(input, buffer);
        const profiles = [
            ['15', '50', '5'],
            ['10', '35', '5'],
            ['8', '25', '4'],
        ];
        let result;
        for (const [fps, quality, duration] of profiles) {
            await runFfmpeg([
                '-y', '-i', input, '-t', duration,
                '-vf', `scale=512:512:force_original_aspect_ratio=decrease,fps=${fps},pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000,setsar=1`,
                '-an', '-c:v', 'libwebp', '-q:v', quality, '-compression_level', '6',
                '-loop', '0', '-vsync', '0', output,
            ]);
            result = await fsp.readFile(output);
            if (result.length <= MAX_STICKER_BYTES) break;
        }
        if (!result?.length) throw new Error('FFmpeg produced an empty animated sticker');
        return result;
    } finally {
        await fsp.unlink(input).catch(() => {});
        await fsp.unlink(output).catch(() => {});
    }
}

async function convertImageToSticker(buffer) {
    const input = tempPath('.image');
    const output = tempPath('.webp');
    try {
        await fsp.writeFile(input, buffer);
        await runFfmpeg([
            '-y', '-i', input,
            '-vf', 'scale=512:512:force_original_aspect_ratio=decrease,format=rgba,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=#00000000,setsar=1',
            '-an', '-c:v', 'libwebp', '-q:v', '82', output,
        ]);
        return await fsp.readFile(output);
    } finally {
        await fsp.unlink(input).catch(() => {});
        await fsp.unlink(output).catch(() => {});
    }
}

async function compressAnimatedWebp(buffer) {
    if (!buffer || buffer.length <= MAX_STICKER_BYTES) return buffer;
    const input = tempPath('.webp', 'luxkrypt-compress-in');
    const output = tempPath('.webp', 'luxkrypt-compress-out');
    try {
        await fsp.writeFile(input, buffer);
        await runFfmpeg([
            '-y', '-i', input,
            '-vf', 'scale=384:384:force_original_aspect_ratio=decrease,fps=10,pad=384:384:-1:-1:color=#00000000',
            '-c:v', 'libwebp', '-loop', '0', '-t', '3', '-q:v', '40', '-an', '-vsync', '0', output,
        ]);
        const result = await fsp.readFile(output);
        return result.length ? result : buffer;
    } catch (error) {
        console.warn('[tostickervid] animated sticker compression failed:', error.message);
        return buffer;
    } finally {
        await fsp.unlink(input).catch(() => {});
        await fsp.unlink(output).catch(() => {});
    }
}

async function convertAudioToOpus(buffer) {
    const input = tempPath('.audio');
    const output = tempPath('.ogg');
    try {
        await fsp.writeFile(input, buffer);
        await runFfmpeg([
            '-y', '-i', input, '-vn', '-map', '0:a:0', '-t', String(MAX_DURATION),
            '-af', 'aresample=48000:async=1:first_pts=0',
            '-c:a', 'libopus', '-b:a', '64k', '-vbr', 'on', '-compression_level', '10',
            '-ar', '48000', '-ac', '1', '-application', 'audio', '-avoid_negative_ts', 'make_zero',
            '-f', 'ogg', output,
        ]);
        const result = await fsp.readFile(output);
        if (result.length < 200) throw new Error('The converted audio is empty or too short');
        return result;
    } finally {
        await fsp.unlink(input).catch(() => {});
        await fsp.unlink(output).catch(() => {});
    }
}

async function convertVideoToAudio(buffer) {
    return convertAudioToOpus(buffer);
}

function generateWaveform(seedBuffer, length = 64) {
    const waveform = Buffer.alloc(length);
    for (let index = 0; index < length; index += 1) {
        const value = seedBuffer?.length ? seedBuffer[(index * 19 + 7) % seedBuffer.length] : index * 11;
        waveform[index] = 18 + (value % 76);
    }
    return waveform;
}

async function addStickerExif(webpBuffer) {
    const image = new webp.Image();
    await image.load(webpBuffer);
    const json = Buffer.from(JSON.stringify({
        'sticker-pack-id': 'com.luxkrypt.soundsticker',
        'sticker-pack-name': settings.packname || 'Lux Krypt Md',
        'sticker-pack-publisher': settings.botOwner || 'Lux Krypt Md',
        emojis: ['🎬'],
    }), 'utf8');
    const exifAttr = Buffer.from([
        0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00,
        0x01, 0x00, 0x41, 0x57, 0x07, 0x00, 0x00, 0x00,
        0x00, 0x00, 0x16, 0x00, 0x00, 0x00,
    ]);
    const exif = Buffer.concat([exifAttr, json]);
    exif.writeUIntLE(json.length, 14, 4);
    image.exif = exif;
    return image.save(null);
}

function patchStickerAudioProto() {
    const M = proto?.Message;
    if (!M?.StickerMessage || M.StickerMessage.__luxkryptStickerAudioPatched) return;
    const encode = M.StickerMessage.encode;
    M.StickerMessage.encode = function encodeSticker(message, writer) {
        const audio = message?.audioMessage;
        if (audio && Object.prototype.hasOwnProperty.call(message, 'audioMessage')) delete message.audioMessage;
        const result = encode.call(this, message, writer);
        if (audio && M.AudioMessage) {
            message.audioMessage = audio;
            M.AudioMessage.encode(audio, result.uint32(210).fork()).ldelim();
        }
        return result;
    };
    const fromObject = M.StickerMessage.fromObject;
    if (typeof fromObject === 'function') {
        M.StickerMessage.fromObject = function fromStickerObject(object) {
            const result = fromObject.call(this, object);
            if (object?.audioMessage) result.audioMessage = M.AudioMessage?.fromObject
                ? M.AudioMessage.fromObject(object.audioMessage)
                : object.audioMessage;
            return result;
        };
    }
    M.StickerMessage.__luxkryptStickerAudioPatched = true;
}

async function downloadTargetMedia(sock, target) {
    return downloadMediaMessage(target.message, 'buffer', {}, {
        reuploadRequest: typeof sock.updateMediaMessage === 'function'
            ? sock.updateMediaMessage.bind(sock)
            : undefined,
    });
}

async function downloadUrlAudio(url) {
    const response = await axios.get(url, {
        responseType: 'arraybuffer',
        timeout: 25000,
        maxContentLength: MAX_AUDIO_URL_BYTES,
        maxBodyLength: MAX_AUDIO_URL_BYTES,
        headers: { 'User-Agent': 'Mozilla/5.0' },
    });
    const buffer = Buffer.from(response.data);
    if (!buffer.length) throw new Error('The audio URL returned an empty file');
    return buffer;
}

async function buildStickerBuffer(rawBuffer, type) {
    let sticker;
    let animated = type === 'video';
    if (type === 'video') {
        sticker = await convertVideoToSticker(rawBuffer);
    } else if (type === 'image') {
        // ffmpeg's webp demuxer cannot decode some animated WebP files — if the
        // "image" is already WebP, pass it through like a sticker instead.
        if (rawBuffer.subarray(0, 4).toString() === 'RIFF' && rawBuffer.subarray(8, 12).toString() === 'WEBP') {
            sticker = rawBuffer;
            animated = isAnimatedWebp(rawBuffer);
        } else {
            sticker = await convertImageToSticker(rawBuffer);
        }
    } else {
        sticker = rawBuffer;
        animated = isAnimatedWebp(rawBuffer);
    }
    if (!Buffer.isBuffer(sticker) || !sticker.length) throw new Error('Could not create the WebP sticker');
    if (animated && sticker.length > MAX_STICKER_BYTES) sticker = await compressAnimatedWebp(sticker);
    return { buffer: await addStickerExif(sticker), animated };
}

async function sendReferenceAudioSticker(sock, chatId, message, stickerBuffer, audioBuffer, animated) {
    patchStickerAudioProto();
    const [stickerMedia, audioMedia] = await Promise.all([
        prepareWAMessageMedia({ sticker: stickerBuffer }, { upload: sock.waUploadToServer }),
        prepareWAMessageMedia({ audio: audioBuffer, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { upload: sock.waUploadToServer }),
    ]);
    const stickerMessage = stickerMedia.stickerMessage;
    const audioMessage = audioMedia.audioMessage;
    if (!stickerMessage || !audioMessage) throw new Error('WhatsApp media preparation failed');
    stickerMessage.isAnimated = Boolean(animated);
    if (animated) {
        try {
            const thumbnail = await extractImageThumb(stickerBuffer, 64);
            if (thumbnail?.buffer) stickerMessage.pngThumbnail = thumbnail.buffer;
        } catch {}
    }
    stickerMessage.stickerSentTs = Date.now();
    audioMessage.mimetype = 'audio/ogg; codecs=opus';
    audioMessage.ptt = true;
    audioMessage.waveform = audioMessage.waveform?.length ? audioMessage.waveform : generateWaveform(audioBuffer);
    stickerMessage.audioMessage = audioMessage;

    const generated = generateWAMessageFromContent(
        chatId,
        { stickerMessage },
        { quoted: message, userJid: sock.user?.id },
    );
    await sock.relayMessage(chatId, generated.message, { messageId: generated.key.id });
    return generated;
}

async function toStickerVidCommand(sock, chatId, message, commandText = '') {
    const target = getMediaTarget(message, chatId);
    const audioUrl = getAudioUrl(commandText);
    if (!target) {
        return sock.sendMessage(chatId, {
            text: '🔊 *SOUND STICKER MAKER*\n\nReply to a video, GIF, image, or sticker.\n\n• With a video: use *.tostickervid* to attach its own audio.\n• With any media: use *.tostickervid <audio URL>* to attach MP3/audio from a URL.\n\nMaximum audio duration: 25 seconds.',
        }, { quoted: message });
    }
    if (target.type !== 'video' && !audioUrl) {
        return sock.sendMessage(chatId, {
            text: '❌ For an image or sticker, include an audio URL.\n\nExample: reply to the media with:\n*.tostickervid https://example.com/audio.mp3*',
        }, { quoted: message });
    }

    const react = emoji => sock.sendMessage(chatId, { react: { text: emoji, key: message.key } }).catch(() => {});
    try {
        await react('⏳');
        const rawMedia = await downloadTargetMedia(sock, target);
        if (!rawMedia?.length) throw new Error('Could not download the replied media');

        const [{ buffer: sticker, animated }, externalAudio] = await Promise.all([
            buildStickerBuffer(rawMedia, target.type),
            audioUrl ? downloadUrlAudio(audioUrl) : Promise.resolve(null),
        ]);
        const audio = externalAudio ? await convertAudioToOpus(externalAudio) : await convertVideoToAudio(rawMedia);
        await sendReferenceAudioSticker(sock, chatId, message, sticker, audio, animated);
        await react('✅');
    } catch (error) {
        console.error('[tostickervid]', error);
        await react('❌');
        await sock.sendMessage(chatId, {
            text: `❌ Could not create the sound sticker.\n_${error.message}_`,
        }, { quoted: message });
    }
}

module.exports = {
    toStickerVidCommand,
    getMediaTarget,
    getVideoTarget: getMediaTarget,
    buildStickerBuffer,
    convertVideoToSticker,
    convertImageToSticker,
    convertVideoToAudio,
    convertAudioToOpus,
    addStickerExif,
    patchStickerAudioProto,
    sendReferenceAudioSticker,
};
