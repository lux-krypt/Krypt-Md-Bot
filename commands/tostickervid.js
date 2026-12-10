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
const { buildStickerVf } = require('../lib/stickerCanvas');

const execFileAsync = promisify(execFile);
const MAX_DURATION = 25;
// Video-derived sound stickers: video AND its audio are trimmed to the SAME
// duration so they stay synchronized end to end. Never truncate one stream
// independently of the other.
const VIDEO_STICKER_DURATION = 6;
const MAX_STICKER_BYTES = 900 * 1024;
const MAX_AUDIO_URL_BYTES = 30 * 1024 * 1024;

/** Duration of a media file in seconds (ffprobe), or null when unknown. */
async function getMediaDuration(file) {
    try {
        const { stdout } = await execFileAsync('ffprobe', [
            '-v', 'error', '-show_entries', 'format=duration',
            '-of', 'default=noprint_wrappers=1:nokey=1', file,
        ]);
        const d = parseFloat(String(stdout).trim());
        return Number.isFinite(d) && d > 0 ? d : null;
    } catch { return null; }
}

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
        // All profiles cap at VIDEO_STICKER_DURATION — the video sticker is
        // never longer than 6 s, so its audio must never be longer either.
        const profiles = [
            ['15', '50', String(VIDEO_STICKER_DURATION)],
            ['10', '35', String(VIDEO_STICKER_DURATION)],
            ['8', '25', String(VIDEO_STICKER_DURATION)],
        ];
        let result;
        for (const [fps, quality, duration] of profiles) {
            await runFfmpeg([
                '-y', '-i', input, '-t', duration,
                '-vf', `${await buildStickerVf(input)},fps=${fps}`,
                '-an', '-c:v', 'libwebp', '-q:v', quality, '-compression_level', '6',
                '-loop', '0', output,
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
            '-vf', await buildStickerVf(input),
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
            '-vf', `${await buildStickerVf(input, { content: 384 })},fps=10`,
            '-c:v', 'libwebp', '-loop', '0', '-t', '3', '-q:v', '40', '-an', output,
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

async function convertAudioToOpus(buffer, maxDuration = MAX_DURATION) {
    const input = tempPath('.audio');
    const output = tempPath('.ogg');
    try {
        await fsp.writeFile(input, buffer);
        await runFfmpeg([
            '-y', '-i', input, '-vn', '-map', '0:a:0', '-t', String(maxDuration),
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

/** Duration of an (animated) WebP sticker, seconds — ffprobe reports no
 *  container duration for WebP, so count frames / frame-rate instead. */
async function probeWebpDuration(webpBuffer) {
    const file = tempPath('.webp', 'luxkrypt-dur');
    try {
        await fsp.writeFile(file, webpBuffer);
        const { stdout } = await execFileAsync('ffprobe', [
            '-v', 'error', '-count_frames', '-select_streams', 'v:0',
            '-show_entries', 'stream=nb_read_frames,r_frame_rate',
            '-of', 'json', file,
        ]);
        const s = (JSON.parse(stdout).streams || [])[0] || {};
        const frames = parseInt(s.nb_read_frames, 10);
        const [num, den] = String(s.r_frame_rate || '').split('/').map(Number);
        const fps = num && den ? num / den : null;
        return frames && fps ? frames / fps : null;
    } catch { return null; } finally { await fsp.unlink(file).catch(() => {}); }
}

/**
 * Extract audio from a video as OGG/Opus, trimmed to `duration` seconds —
 * the SAME duration as the video sticker so playback stays in sync.
 * Pass null/undefined for external-URL audio (capped at MAX_DURATION instead).
 */
async function convertVideoToAudio(buffer, duration = VIDEO_STICKER_DURATION) {
    return convertAudioToOpus(buffer, duration ?? MAX_DURATION);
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
    // Report the FINAL sticker duration so the audio can be trimmed to match —
    // compression may shorten the animation and audio must follow it.
    const duration = animated ? await probeWebpDuration(sticker) : null;
    return { buffer: await addStickerExif(sticker), animated, duration };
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
            text: '🔊 *SOUND STICKER MAKER*\n\nReply to a video, GIF, image, or sticker.\n\n• With a video: use *.tostickervid* to attach its own audio — video and audio are trimmed to the same 6-second clip and stay in sync.\n• With any media: use *.tostickervid <audio URL>* to attach MP3/audio from a URL (up to 25 seconds).',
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

        const [{ buffer: sticker, animated, duration }, externalAudio] = await Promise.all([
            buildStickerBuffer(rawMedia, target.type),
            audioUrl ? downloadUrlAudio(audioUrl) : Promise.resolve(null),
        ]);
        // Video path: trim audio to the FINAL sticker duration → A/V stay in
        // sync and neither stream is truncated independently. Image/sticker +
        // external URL keeps the 25 s audio cap (no video to sync with).
        const audio = externalAudio
            ? await convertAudioToOpus(externalAudio)
            : await convertVideoToAudio(rawMedia, duration || VIDEO_STICKER_DURATION);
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
