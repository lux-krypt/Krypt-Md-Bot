'use strict';
/**
 * Lux Krypt Md — shared sticker-canvas geometry helpers.
 *
 * Goal: stickers FILL the WhatsApp 512×512 canvas without distortion:
 *   1. trim fully-transparent/empty margins (alpha-aware, first pass);
 *   2. cover-scale the subject so it occupies (512 - 2*padding) px;
 *   3. center-crop the overflow (aspect preserved — never stretch);
 *   4. pad back to 512×512 with a consistent transparent border.
 *
 * The alpha trim is conservative: it is skipped when the detected content
 * already covers most of the frame (avoids excessive cropping of real
 * content like faces near the edges).
 */
const { spawn } = require('child_process');

const CANVAS = 512;
const PADDING = 8;                 // small consistent transparent border
const CONTENT = CANVAS - 2 * PADDING; // 496 px of subject
const TRIM_THRESHOLD = 0.90;       // skip trim if content covers >= 90% of frame

function runFfmpegCollect(args) {
    return new Promise((resolve, reject) => {
        const ff = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'info', ...args]);
        const logs = [];
        ff.stderr.on('data', c => logs.push(c));
        ff.on('error', err => reject(err));
        ff.on('close', code => resolve({ code, log: Buffer.concat(logs).toString() }));
        ff.stdin.on('error', () => {});
        ff.stdin.end();
    });
}

function getFrameSize(inputFile) {
    return new Promise(resolve => {
        const ff = spawn('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
            '-show_entries', 'stream=width,height', '-of', 'csv=p=0', inputFile]);
        let out = '';
        ff.stdout.on('data', c => out += c);
        ff.on('error', () => resolve(null));
        ff.on('close', () => {
            const m = out.trim().match(/^(\d+),(\d+)$/);
            resolve(m ? { w: +m[1], h: +m[2] } : null);
        });
    });
}

/**
 * Detect the bounding box of non-transparent content in the first frames of
 * `inputFile`. Returns a `crop=W:H:X:Y` filter string, or null when the frame
 * is already tight (or has no alpha channel / detection fails).
 */
async function detectAlphaCrop(inputFile, maxFrames = 12) {
    try {
        const ff = spawn('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', inputFile,
            '-frames:v', String(maxFrames),
            '-filter_complex', '[0:v]format=rgba,alphaextract,format=gray[o]',
            '-map', '[o]', '-f', 'rawvideo', '-']);
        const chunks = [];
        ff.stderr.on('data', () => {});
        ff.stdout.on('data', c => chunks.push(c));
        ff.on('error', () => {});
        await new Promise((resolve, reject) => { ff.on('close', resolve); ff.on('error', reject); setTimeout(() => reject(new Error('alpha probe timeout')), 20000); }).catch(() => {});
        const data = Buffer.concat(chunks);
        if (!data.length) return null;
        // determine frame size from ffprobe
        const size = await getFrameSize(inputFile);
        if (!size) return null;
        const fLen = size.w * size.h;
        if (data.length < fLen) return null;
        const frames = Math.floor(data.length / fLen);
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (let f = 0; f < frames; f++) {
            const base = f * fLen;
            for (let y = 0; y < size.h; y++) {
                const row = base + y * size.w;
                for (let x = 0; x < size.w; x++) {
                    if (data[row + x] > 8) { // non-transparent
                        if (x < x0) x0 = x; if (x > x1) x1 = x;
                        if (y < y0) y0 = y; if (y > y1) y1 = y;
                    }
                }
            }
        }
        if (x1 < x0) return null;
        // round outward to even numbers
        const w = Math.min(((x1 - x0 + 1 + 1) & ~1), size.w), h = Math.min(((y1 - y0 + 1 + 1) & ~1), size.h);
        return { x: Math.max(0, x0), y: Math.max(0, y0), w, h };
    } catch {
        return null;
    }
}

/**
 * Build the -vf chain that fills the 512×512 canvas.
 * Pass `frameW`/`frameH` (source dimensions) when known; the alpha-trim is
 * skipped when content already fills >= TRIM_THRESHOLD of the frame, when the
 * frame has no alpha, or when detection fails.
 */
async function buildStickerVf(inputFile, { content = CONTENT } = {}) {
    const parts = [];
    if (inputFile) {
        const size = await getFrameSize(inputFile);
        const box = await detectAlphaCrop(inputFile);
        if (box && size) {
            const coverage = (box.w * box.h) / (size.w * size.h);
            if (coverage < TRIM_THRESHOLD && box.w >= 8 && box.h >= 8) {
                parts.push(`crop=${box.w}:${box.h}:${box.x}:${box.y}`);
            }
        }
    }
    // cover-scale into the padded content square, then center-crop overflow
    parts.push(`scale=${content}:${content}:force_original_aspect_ratio=increase`);
    parts.push(`crop=${content}:${content}`);
    const pad = Math.floor((CANVAS - content) / 2);
    parts.push(`pad=${CANVAS}:${CANVAS}:${pad}:${pad}:color=#00000000`);
    parts.push('setsar=1');
    parts.push('format=rgba');
    return parts.join(',');
}

module.exports = { CANVAS, PADDING, CONTENT, detectAlphaCrop, buildStickerVf };
