'use strict';
/**
 * Lux Krypt Md — unified URL fetcher (.get / .fetch / .api).
 *
 * Detects content type from response headers, file extension and magic-byte
 * signatures; sends supported media natively, everything else as a properly
 * named document. SSRF-hardened: HTTP(S) only, localhost/private/link-local/
 * internal hosts blocked, every redirect hop re-validated, strict size and
 * timeout limits. Downloaded files are data — never executed or trusted.
 */
const dns = require('dns').promises;
const net = require('net');
const PREFIX = require('../settings').prefix || '.';
const settings = require('../settings');

const TIMEOUT_MS = 30000;
const MAX_BYTES = 20 * 1024 * 1024;          // hard download cap
const SEND_MEDIA_LIMIT = 15 * 1024 * 1024;   // WhatsApp-safe media cap
const TEXT_PREVIEW = 4000;

// ── SSRF guard ───────────────────────────────────────────────────────────────
function isPrivateIp(ip) {
    if (net.isIPv6(ip)) {
        const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip);
        if (v4) return isPrivateIp(v4[1]);
        const lower = ip.toLowerCase();
        if (lower === '::1' || lower === '::' || lower.startsWith('fe80:') || lower.startsWith('fc') || lower.startsWith('fd')) return true;
        return false;
    }
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some(p => Number.isNaN(p))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 192 && b === 0 && parts[2] === 2) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a >= 224) return true;
    return false;
}

async function assertPublicUrl(urlStr) {
    let u;
    try { u = new URL(urlStr); } catch { throw new Error('Invalid URL'); }
    if (!/^https?:$/.test(u.protocol)) throw new Error('Only http/https URLs are allowed');
    const host = u.hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')
        || host.endsWith('.internal') || host.endsWith('.home.arpa')
        || (net.isIP(host) && isPrivateIp(host))) {
        throw new Error('Private/internal addresses are not allowed');
    }
    let addrs = [];
    try { addrs = await dns.lookup(host, { all: true, verbatim: true }); }
    catch { throw new Error('Could not resolve host'); }
    if (!addrs.length || addrs.some(a => isPrivateIp(a.address))) {
        throw new Error('Host resolves to a private/internal address');
    }
    return u;
}

async function safeFetch(urlStr, { timeoutMs = TIMEOUT_MS, maxRedirects = 5 } = {}) {
    let current = urlStr;
    for (let hop = 0; hop <= maxRedirects; hop++) {
        await assertPublicUrl(current);            // every hop re-validated
        const res = await fetch(current, {
            redirect: 'manual',
            signal: AbortSignal.timeout(timeoutMs),
            headers: { 'user-agent': 'LuxKryptMd/1.0 (+https://luxkrypt.name.ng)' },
        });
        if ([301, 302, 303, 307, 308].includes(res.status)) {
            const loc = res.headers.get('location');
            await res.body?.cancel?.();
            if (!loc) throw new Error(`Redirect ${res.status} without Location header`);
            if (hop === maxRedirects) throw new Error('Too many redirects');
            current = new URL(loc, current).toString();
            continue;
        }
        return res;
    }
    throw new Error('Too many redirects');
}

// ── MIME detection: headers → extension → magic bytes ────────────────────────
function magicType(buf) {
    if (!buf || buf.length < 12) return null;
    const h = buf.subarray(0, 12);
    const s = h.toString('binary');
    if (s.startsWith('%PDF')) return 'application/pdf';
    if (s.startsWith('PK\x03\x04')) return 'application/zip';           // zip/jar/apk/docx...
    if (s.startsWith('Rar!')) return 'application/x-rar-compressed';
    if (s.startsWith('7z\xbc\xaf\x27\x1c')) return 'application/x-7z-compressed';
    if (s.startsWith('GIF8')) return 'image/gif';
    if (s.startsWith('\x89PNG')) return 'image/png';
    if (s.startsWith('\xff\xd8\xff')) return 'image/jpeg';
    if (s.startsWith('RIFF') && buf.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
    if (s.startsWith('ID3') || s.startsWith('\xff\xfb') || s.startsWith('\xff\xf3')) return 'audio/mpeg';
    if (s.startsWith('OggS')) return 'audio/ogg';
    if (s.startsWith('fLaC')) return 'audio/flac';
    if (s.startsWith('RIFF') && buf.subarray(8, 12).toString() === 'WAVE') return 'audio/wav';
    if (s.startsWith('RIFF') && buf.subarray(8, 12).toString() === 'AVI ') return 'video/x-msvideo';
    if (s.startsWith('FLV')) return 'video/x-flv';
    if (h[4] === 0x66 && h[5] === 0x74 && h[6] === 0x79 && h[7] === 0x70) return 'video/mp4'; // ftyp
    if (s.startsWith('\x1a\x45\xdf\xa3')) return 'video/webm';
    if (/^<\?xml|^\s*<html|^<!doctype/i.test(buf.toString('utf8', 0, 64))) return 'text/html';
    return null;
}

const EXT_MIME = {
    json: 'application/json', txt: 'text/plain', html: 'text/html', xml: 'text/xml', csv: 'text/csv',
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
    mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', flac: 'audio/flac', m4a: 'audio/mp4',
    mp4: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska', mov: 'video/quicktime',
    pdf: 'application/pdf', zip: 'application/zip', rar: 'application/x-rar-compressed',
    '7z': 'application/x-7z-compressed', gz: 'application/gzip', tar: 'application/x-tar',
    apk: 'application/vnd.android.package-archive', doc: 'application/msword',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

function fileNameFromUrl(urlStr, mime) {
    try {
        const p = decodeURIComponent(new URL(urlStr).pathname.split('/').pop() || '');
        if (p && /\.[a-z0-9]{1,8}$/i.test(p)) return p.slice(0, 80);
    } catch { /* ignore */ }
    for (const [ext, m] of Object.entries(EXT_MIME)) if (m === mime) return `download.${ext}`;
    return 'download.bin';
}

const EXECUTABLE_TYPES = /^(application\/x-(exec|elf|msdownload|dms|shar)|application\/x-msi|application\/x-dosexec)/;

// ── Command ──────────────────────────────────────────────────────────────────
async function urlFetchCommand(sock, chatId, message, userMessage) {
    const arg = String(userMessage || '').replace(/^\./, ' ').trim();
    const url = (arg.match(/https?:\/\/[^\s]+/i) || [])[0];
    if (!url) {
        return sock.sendMessage(chatId, { text: [
            `⌬ URL FETCHER`,
            `Usage: ${PREFIX}get <url>   (aliases: ${PREFIX}fetch · ${PREFIX}api)`,
            `Sends JSON, media, PDFs and archives natively where possible;`,
            `anything else arrives as a named document. Max ${MAX_BYTES / 1048576} MB · http/https only.`,
        ].join('\n') }, { quoted: message });
    }

    const react = e => sock.sendMessage(chatId, { react: { text: e, key: message.key } }).catch(() => {});
    await react('⏳');
    try {
        const t0 = Date.now();
        let res;
        try { res = await safeFetch(url); }
        catch (e) {
            await react('⛔');
            return sock.sendMessage(chatId, { text: `⌬ Fetch blocked or failed\n${e.message}` }, { quoted: message });
        }
        const ms = Date.now() - t0;
        const ct = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        const declaredLen = parseInt(res.headers.get('content-length') || '0', 10);
        if (declaredLen > MAX_BYTES) {
            await react('⚠');
            return sock.sendMessage(chatId, { text: `⌬ Too large: ${(declaredLen / 1048576).toFixed(1)} MB (limit ${MAX_BYTES / 1048576} MB)` }, { quoted: message });
        }

        const chunks = [];
        let size = 0;
        for await (const chunk of res.body) {
            size += chunk.length;
            if (size > MAX_BYTES) {
                await res.body.cancel?.().catch(() => {});
                await react('⚠');
                return sock.sendMessage(chatId, { text: `⌬ Too large: exceeded ${MAX_BYTES / 1048576} MB while downloading` }, { quoted: message });
            }
            chunks.push(chunk);
        }
        const buf = Buffer.concat(chunks);
        if (!buf.length) {
            await react('⚠');
            return sock.sendMessage(chatId, { text: '⌬ Empty response body.' }, { quoted: message });
        }

        // Type resolution: header → magic bytes → extension
        let type = ct && ct !== 'application/octet-stream' ? ct : null;
        const sniffed = magicType(buf);
        if (!type || type === 'text/plain' && sniffed) type = sniffed || type;
        if (!type) {
            const ext = (new URL(res.url || url).pathname.match(/\.([a-z0-9]{1,8})$/i) || [])[1]?.toLowerCase();
            if (ext && EXT_MIME[ext]) type = EXT_MIME[ext];
        }
        type = type || 'application/octet-stream';

        const finalUrl = res.url && res.url !== url ? res.url : '';
        const meta = [
            `┏━━〔 ⌬ FETCH RESULT 〕━━┓`,
            `┃  Status : ${res.status} ${res.statusText}`,
            `┃  Time   : ${ms} ms`,
            `┃  Type   : ${type}`,
            `┃  Size   : ${size > 1024 ? (size / 1024).toFixed(1) + ' KB' : size + ' B'}`,
            finalUrl ? `┃  Final  : ${finalUrl.slice(0, 60)}` : null,
            `┗━━━━━━━━━━━━━━━━━━━━━━━┛`,
        ].filter(Boolean).join('\n');

        const sendDoc = () => {
            const name = fileNameFromUrl(res.url || url, type);
            return sock.sendMessage(chatId, {
                document: buf, fileName: name, mimetype: type,
                caption: `${meta}\n⌬ ${settings.botName || 'Lux Krypt Md'}`,
            }, { quoted: message });
        };

        if (EXECUTABLE_TYPES.test(type)) {
            await react('⚠');
            return sock.sendMessage(chatId, { text: `${meta}\nExecutable files are not sent (safety policy).` }, { quoted: message });
        }
        if (/^image\//.test(type)) {
            if (size > SEND_MEDIA_LIMIT) return sendDoc();
            await sock.sendMessage(chatId, { image: buf, caption: meta }, { quoted: message });
        } else if (/^audio\//.test(type)) {
            if (size > SEND_MEDIA_LIMIT) return sendDoc();
            await sock.sendMessage(chatId, { audio: buf, mimetype: type, ptt: false, caption: meta }, { quoted: message });
        } else if (/^video\//.test(type)) {
            if (size > SEND_MEDIA_LIMIT) return sendDoc();
            await sock.sendMessage(chatId, { video: buf, mimetype: type, caption: meta }, { quoted: message });
        } else if (type === 'application/pdf' || /^(application\/(zip|x-rar-compressed|x-7z-compressed|gzip|x-tar|vnd\.android\.package-archive|vnd\.openxmlformats-officedocument[\w.-]*|vnd\.ms-[\w.-]*|msword|octet-stream|x-sh))/.test(type)) {
            await sendDoc();
        } else if (/json/.test(type) || /^\s*[[{]/.test(buf.toString('utf8', 0, 64))) {
            let pretty = null;
            try { pretty = JSON.stringify(JSON.parse(buf.toString('utf8')), null, 1); } catch { /* keep raw */ }
            const body = (pretty || buf.toString('utf8', 0, TEXT_PREVIEW));
            await sock.sendMessage(chatId, { text: `${meta}\n\n📄 JSON:\n${body.slice(0, TEXT_PREVIEW)}${body.length > TEXT_PREVIEW ? '\n…(truncated)' : ''}` }, { quoted: message });
        } else if (/^text\/|xml|html/.test(type)) {
            const raw = buf.toString('utf8');
            const readable = /html|xml/.test(type)
                ? raw.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
                    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
                    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim()
                : raw;
            await sock.sendMessage(chatId, { text: `${meta}\n\n📄 ${/html|xml/.test(type) ? 'Page' : 'Text'}:\n${readable.slice(0, TEXT_PREVIEW)}${readable.length > TEXT_PREVIEW ? '\n…(truncated)' : ''}` }, { quoted: message });
        } else {
            await sendDoc();
        }
        await react('✅');
    } catch (error) {
        console.error('[urlfetch]', error);
        await react('❌');
        await sock.sendMessage(chatId, { text: `⌬ Fetch failed\n${error.message}` }, { quoted: message });
    }
}

module.exports = { urlFetchCommand, assertPublicUrl, safeFetch, magicType, isPrivateIp };
