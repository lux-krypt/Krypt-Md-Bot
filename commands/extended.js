'use strict';
/**
 * Lux Krypt Md — extended command set (command-system rebuild).
 * New commands + honest implementations. All responses in English.
 * Destructive / multi-account actions require explicit confirmation via .confirm.
 */
const PREFIX = require('../settings').prefix || '.';
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const { isAuthorizedOwnerSession, isPairingOwnerNumber } = require('../lib/isOwner');

const DATA = (f) => path.join(__dirname, '..', 'data', f);
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(DATA(f), 'utf8')); } catch { return d; } };
const writeJson = (f, v) => { try { fs.writeFileSync(DATA(f), JSON.stringify(v, null, 2)); } catch {} };

function isOwner(sock, message) {
    if (message.key?.fromMe) return true;
    try {
        const sender = (message.key?.participant || message.key?.remoteJid || '').split(':')[0];
        return isAuthorizedOwnerSession(sock) && isPairingOwnerNumber(sender + '@s.whatsapp.net', sock);
    } catch { return false; }
}
const say = (sock, chatId, message, text) =>
    sock.sendMessage(chatId, { text }, { quoted: message });

// ── Confirmation workflow ─────────────────────────────────────────────────────
// pending-actions.json: { "<id>": { userId, kind, payload, createdAt } }
const PENDING = 'pending-actions.json';
const RATE = 'rate-limits.json'; // { userId: [timestamps] }
const MAX_ACTIONS_PER_HOUR = 5;

function rateLimited(userId) {
    const db = readJson(RATE, {});
    const now = Date.now();
    db[userId] = (db[userId] || []).filter(t => now - t < 3600e3);
    if (db[userId].length >= MAX_ACTIONS_PER_HOUR) return true;
    db[userId].push(now);
    writeJson(RATE, db);
    return false;
}

function stageAction(userId, kind, payload, summary) {
    const db = readJson(PENDING, {});
    const id = Math.random().toString(36).slice(2, 8).toUpperCase();
    // housekeeping
    for (const k of Object.keys(db)) if (Date.now() - db[k].createdAt > 120e3) delete db[k];
    db[id] = { userId, kind, payload, createdAt: Date.now() };
    writeJson(PENDING, db);
    return id;
}

function popAction(userId, id) {
    const db = readJson(PENDING, {});
    const a = db[id];
    if (!a || a.userId !== userId) return null;
    if (Date.now() - a.createdAt > 120e3) { delete db[id]; writeJson(PENDING, db); return null; }
    delete db[id]; writeJson(PENDING, db);
    return a;
}

const LOG = 'multi-account-log.json';
function logAction(entry) {
    const db = readJson(LOG, []);
    db.push({ at: new Date().toISOString(), ...entry });
    writeJson(LOG, db.slice(-500));
}

// ── MAIN SYSTEM ───────────────────────────────────────────────────────────────
async function botinfoCommand(sock, chatId, message) {
    const os = require('os');
    const up = process.uptime();
    const cats = require('../lib/categories').CATEGORIES;
    const total = cats.reduce((n, c) => n + c.cmds.filter(x => x.startsWith(PREFIX)).length, 0);
    await say(sock, chatId, message, [
        `┏━━〔 ⌬ 𝙱𝙾𝚃 𝙸𝙽𝙵𝙾 〕━━┓`,
        `┃ 🤖 ${m('Bot')}: Lux Krypt Md`,
        `┃ 📦 ${m('Version')}: 1.0.0`,
        `┃ 🧩 ${m('Modules')}: ${cats.length}`,
        `┃ ⌬ ${m('Commands')}: ${total}`,
        `┃ ⏳ ${m('Uptime')}: ${fmtUp(up)}`,
        `┃ 💻 ${m('Platform')}: ${os.platform()} ${os.arch()}`,
        `┃ 🧠 ${m('Memory')}: ${Math.round(process.memoryUsage().rss / 1048576)} MB RSS`,
        `┗━━━━━━━━━━━━━━━━━━━━━┛`,
    ].join('\n'));
}

async function donateCommand(sock, chatId, message) {
    await say(sock, chatId, message, [
        `◆ *SUPPORT LUX KRYPT MD*`,
        ``,
        `Lux Krypt Md is free to use.`,
        `No paid APIs are bundled — every feature runs on free endpoints or local processing.`,
        ``,
        `If you want to support development, join and share the channel:`,
        
    ].join('\n'));
}

function languageCommand(sock, chatId, message) {
    return say(sock, chatId, message,
        `⌬ *LANGUAGE*\nEnglish is the only supported language for this bot. Your own messages are never altered.`);
}

// Simple math challenge: bot asks, user replies with the answer as a normal message
const MG = 'mathgame.json';
async function mathgameCommand(sock, chatId, message) {
    const game = readJson(MG, {});
    if (game[chatId] && Date.now() - game[chatId].at < 120e3) {
        return say(sock, chatId, message, `⏳ A challenge is already live: *${game[chatId].q}* — reply with the answer.`);
    }
    const a = 2 + Math.floor(Math.random() * 40), b = 2 + Math.floor(Math.random() * 30);
    const ops = [['+', a + b], ['×', a * b], ['-', a + b > b ? a : b, 'x']]; // simple set
    const op = ['+', '-', '×'][Math.floor(Math.random() * 3)];
    let ans, q;
    if (op === '+') { ans = a + b; q = `${a} + ${b}`; }
    else if (op === '×') { const c = 2 + Math.floor(Math.random() * 12); ans = a * c; q = `${a} × ${c}`; }
    else { const hi = Math.max(a, b), lo = Math.min(a, b); ans = hi - lo; q = `${hi} − ${lo}`; }
    game[chatId] = { q, ans, at: Date.now() };
    writeJson(MG, game);
    await say(sock, chatId, message, `🧮 *MATH CHALLENGE*\n\n${q} = ?\n\nReply with the answer within 2 minutes. Type *${PREFIX}mathgame* again after it expires.`);
}

function checkMathAnswer(sock, chatId, userMessage) {
    const game = readJson(MG, {});
    const g = game[chatId];
    if (!g || Date.now() - g.at >= 120e3) return false;
    const guess = userMessage.trim();
    if (!/^-?\d+$/.test(guess) || +guess !== g.ans) return false;
    delete game[chatId]; writeJson(MG, game);
    return true;
}


function prefixCommand(sock, chatId, message) {
    return say(sock, chatId, message,
        `⌬ *PREFIX*\nCurrent prefix: *${PREFIX}*\nOwner can change it with *${PREFIX}setprefix <prefix>*.`);
}

// ── AI ASSISTANT (routes through the existing AI engine) ──────────────────────
const aiCommand = (() => { try { const m = require('./ai.js'); return m.aiCommand || m.default || m; } catch { return null; } })();
const AI_ROUTED = [
    ['askCommand', 'ask', 'Answer this question helpfully and concisely:\n\n'],
    ['explainCommand', 'explain', 'Explain the following topic clearly, step by step:\n\n'],
    ['coderCommand', 'coder', 'You are a senior engineer. Write clean, working code for this request and explain briefly:\n\n'],
    ['debugCommand', 'debug', 'You are a debugging expert. Find and explain the bugs in this code, then give the corrected version:\n\n'],
    ['writeCommand', 'write', 'You are a professional writer. Write the following, in English:\n\n'],
    ['grammarCommand', 'grammar', 'Correct the grammar of this text and list the changes:\n\n'],
    ['researchCommand', 'research', 'Act as a research assistant. Give a structured, factual summary with key points about:\n\n'],
];
for (const [fnName, cmd, tmpl] of AI_ROUTED) {
    module.exports[fnName] = aiCommand
        ? async (sock, chatId, message, userMessage) => {
            const text = userMessage.slice((PREFIX + cmd).length).trim();
            if (!text) return say(sock, chatId, message, `⌘ Usage: *${PREFIX}${cmd} <${cmd === 'translate' ? 'language ' : ''}text>*`);
            return aiCommand(sock, chatId, message, `${PREFIX}ai ${tmpl}${text}`);
        }
        : async (sock, chatId, message) =>
            say(sock, chatId, message, `⚠ AI engine unavailable right now. Please try again later.`);
}

// ── GROUP ─────────────────────────────────────────────────────────────────────
async function membersCommand(sock, chatId, message) {
    try {
        const meta = await sock.groupMetadata(chatId);
        const rows = meta.participants.slice(0, 50).map((p, i) =>
            `  ${String(i + 1).padStart(2, '0')}. @${p.id.split('@')[0]}`).join('\n');
        await sock.sendMessage(chatId, {
            text: `👥 *${meta.subject}* — ${meta.participants.length} members\n\n${rows}` +
                (meta.participants.length > 50 ? `\n…and ${meta.participants.length - 50} more` : ''),
            mentions: meta.participants.map(p => p.id),
        }, { quoted: message });
    } catch (e) { say(sock, chatId, message, `⚠ This command works in groups only (${e.message}).`); }
}

async function pollCommand(sock, chatId, message, userMessage) {
    const body = userMessage.slice((PREFIX + 'poll').length).trim();
    if (!body) return say(sock, chatId, message,
        `⌘ Usage: *${PREFIX}poll <question> | <option1> | <option2> …*\nExample: *${PREFIX}poll Lunch? | Pizza | Burgers*`);
    const [question, ...opts] = body.split('|').map(s => s.trim()).filter(Boolean);
    if (!question || opts.length < 2) return say(sock, chatId, message, `⚠ Provide a question and at least 2 options separated by *|*.`);
    try {
        await sock.sendMessage(chatId, { poll: { name: question, values: opts.slice(0, 12), selectableCount: 1 } }, { quoted: message });
    } catch (e) { say(sock, chatId, message, `⚠ Could not create poll: ${e.message}`); }
}

// ── UTILITIES ─────────────────────────────────────────────────────────────────
// Safe fetch: public http(s) GET only, private networks blocked, timeouts.
function isPrivateUrl(u) {
    try {
        const h = new URL(u).hostname;
        if (/^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h)) return true;
        if (/^172\.(1[6-9]|2\d|3[01])\./.test(h)) return true;
        if (/\.local$/i.test(h) || h.endsWith('.internal')) return true;
        return false;
    } catch { return true; }
}

// ── SSRF guard: block localhost, private ranges, link-local/metadata, and
// hosts that RESOLVE to private addresses (DNS-rebinding + redirect safe).
const dns = require('dns').promises;
const net = require('net');

function isPrivateIp(ip) {
    if (net.isIPv6(ip)) {
        const v6 = ip.toLowerCase();
        if (v6 === '::1' || v6 === '::' || v6.startsWith('fc') || v6.startsWith('fd')) return true; // loopback/IPv4-mapped? handled below/ULA
        if (v6.startsWith('fe80')) return true; // link-local
        const v4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v6);
        if (v4) return isPrivateIp(v4[1]);
        return false;
    }
    const parts = ip.split('.').map(Number);
    if (parts.length !== 4 || parts.some(p => Number.isNaN(p))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;                    // this-host, private, loopback
    if (a === 169 && b === 254) return true;                              // link-local (incl. 169.254.169.254 metadata)
    if (a === 172 && b >= 16 && b <= 31) return true;                     // private
    if (a === 192 && b === 168) return true;                              // private
    if (a === 100 && b >= 64 && b <= 127) return true;                    // CGNAT
    if (a === 192 && b === 0 && parts[2] === 2) return true;              // TEST-NET
    if (a === 198 && (b === 18 || b === 19)) return true;                 // benchmark
    if (a >= 224) return true;                                            // multicast/reserved
    return false;
}

async function assertPublicUrl(urlStr) {
    let u;
    try { u = new URL(urlStr); } catch { throw new Error('Invalid URL'); }
    if (!/^https?:$/.test(u.protocol)) throw new Error('Only http/https URLs are allowed');
    const host = u.hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')
        || host.endsWith('.internal') || host.endsWith('.home.arpa') || net.isIP(host) && isPrivateIp(host)) {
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

/**
 * Fetch with manual redirect following — EVERY hop is re-validated against
 * the SSRF guard (a public URL must not redirect into localhost/metadata).
 */
async function safeFetch(urlStr, { timeoutMs = 25000, maxRedirects = 5 } = {}) {
    let current = urlStr;
    for (let hop = 0; hop <= maxRedirects; hop++) {
        await assertPublicUrl(current);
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

const FETCH_TEXT_LIMIT = 12 * 1024;   // body preview cap
const FETCH_MEDIA_LIMIT = 15 * 1024 * 1024; // sendable media cap (WhatsApp-safe)

function htmlToReadable(html) {
    return html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
        .replace(/\s+/g, ' ').trim();
}

function fetchCommand2(sock, chatId, message, userMessage) {
    const url = userMessage.slice((PREFIX + 'fetch').length).trim();
    if (!url) return say(sock, chatId, message,
        `⌘ Usage: *${PREFIX}fetch <url>*\nDetects the type: website → readable text, API → formatted JSON, image/audio/video → sent as media. Private/internal addresses are blocked.`);
    if (!/^https?:\/\//i.test(url)) return say(sock, chatId, message, `⚠ URL must start with http:// or https://`);

    (async () => {
        const t0 = Date.now();
        let res;
        try { res = await safeFetch(url); }
        catch (e) {
            return say(sock, chatId, message, `⛔ Fetch blocked or failed.\n${e.message}`);
        }
        const ms = Date.now() - t0;
        const ct = (res.headers.get('content-type') || 'unknown').toLowerCase();
        const declaredLen = parseInt(res.headers.get('content-length') || '0', 10);
        if (declaredLen > FETCH_MEDIA_LIMIT && /^(image|audio|video)\//.test(ct)) {
            await res.body?.cancel?.();
            return say(sock, chatId, message, `⚠ Media is ${(declaredLen / 1024 / 1024).toFixed(1)} MB — above the ${(FETCH_MEDIA_LIMIT / 1024 / 1024).toFixed(0)} MB WhatsApp send limit.`);
        }
        const buf = Buffer.from(await res.arrayBuffer()); // hard cap via arrayBuffer on our own read below
        if (buf.length > FETCH_MEDIA_LIMIT + 1024 * 1024) {
            return say(sock, chatId, message, `⚠ Response is ${(buf.length / 1024 / 1024).toFixed(1)} MB — too large to fetch.`);
        }
        const size = buf.length;
        const meta = `⌬ *FETCH RESULT*\n┃ Status   : ${res.status} ${res.statusText}\n┃ Time     : ${ms} ms\n┃ Type     : ${ct}\n┃ Size     : ${size > 1024 ? (size / 1024).toFixed(1) + ' KB' : size + ' B'}\n┃ Final URL: ${res.url && res.url !== url ? res.url : '(no redirect)'}`;

        // IMAGE → send the actual image
        if (/^image\//.test(ct)) {
            if (size > FETCH_MEDIA_LIMIT) return say(sock, chatId, message, `${meta}\n⚠ Image too large to send.`);
            await sock.sendMessage(chatId, { image: buf, caption: meta }, { quoted: message });
            return;
        }
        // AUDIO / VIDEO → send the actual media
        if (/^(audio|video)\//.test(ct)) {
            if (size > 16 * 1024 * 1024) return say(sock, chatId, message, `${meta}\n⚠ Media exceeds the 16 MB WhatsApp send limit.`);
            const isAudio = ct.startsWith('audio/');
            const payload = isAudio
                ? { audio: buf, mimetype: ct, ptt: false }
                : { video: buf, mimetype: ct };
            await sock.sendMessage(chatId, { ...payload, caption: meta }, { quoted: message });
            return;
        }
        // DOCUMENT (pdf, apk, zip, …) → send as document when within limits
        if (/^(application\/(pdf|zip|x-android|octet-stream))/.test(ct) && size <= FETCH_MEDIA_LIMIT && res.status === 200) {
            const name = decodeURIComponent(new URL(res.url || url).pathname.split('/').pop() || 'file');
            await sock.sendMessage(chatId, { document: buf, fileName: name || 'file', mimetype: ct }, { quoted: message });
            return;
        }
        // JSON → formatted response (API endpoints included)
        if (/json/i.test(ct) || /^\s*[[{]/.test(buf.toString('utf8', 0, 64))) {
            let pretty = null;
            try { pretty = JSON.stringify(JSON.parse(buf.toString('utf8')), null, 1); } catch {}
            return say(sock, chatId, message, `${meta}\n\n📄 *JSON response:*\n\`\`\`${(pretty || '(body is not valid JSON)').slice(0, 3000)}\`\`\``);
        }
        // TEXT/HTML → readable content
        if (/text|html|xml/i.test(ct)) {
            const raw = buf.toString('utf8');
            const readable = /html/i.test(ct) ? htmlToReadable(raw) : raw.replace(/```/g, '`​`​`');
            const preview = readable.slice(0, FETCH_TEXT_LIMIT);
            return say(sock, chatId, message, `${meta}\n\n📄 *${/html/i.test(ct) ? 'Page content' : 'Body'}:*\n${preview}${readable.length > FETCH_TEXT_LIMIT ? '\n…(truncated)' : ''}`);
        }
        return say(sock, chatId, message, `${meta}\n(binary body — not displayed)`);
    })().catch(e => say(sock, chatId, message, `⚠ Fetch failed.\nError: ${e.message}`));
}

async function fetchCommand(sock, chatId, message, userMessage) {
    return fetchCommand2(sock, chatId, message, userMessage);
}

async function expandurlCommand(sock, chatId, message, userMessage) {
    const url = userMessage.slice((PREFIX + 'expandurl').length).trim();
    if (!/^https?:\/\//i.test(url)) return say(sock, chatId, message, `⌘ Usage: *${PREFIX}expandurl <short-url>*`);
    if (isPrivateUrl(url)) return say(sock, chatId, message, `⛔ Private/internal addresses are not allowed.`);
    try {
        const res = await fetch(url, { redirect: 'follow', method: 'GET', signal: AbortSignal.timeout(15000) });
        await res.body?.cancel?.();
        await say(sock, chatId, message, `⌬ *EXPANDED URL*\nFrom: ${url}\nTo: ${res.url}\nStatus: ${res.status}`);
    } catch (e) { say(sock, chatId, message, `⚠ Could not expand: ${e.message}`); }
}

function repeatCommand(sock, chatId, message, userMessage) {
    const body = userMessage.slice((PREFIX + 'repeat').length).trim();
    const mm = body.match(/^(\d+)\s+([\s\S]+)$/);
    if (!mm || +mm[1] < 1 || +mm[1] > 10) return say(sock, chatId, message,
        `⌘ Usage: *${PREFIX}repeat <1-10> <text>*\nExample: *${PREFIX}repeat 3 hello*`);
    const n = +mm[1];
    return say(sock, chatId, message, Array(n).fill(mm[2]).join('\n'));
}

function uuidCommandExists() { return true; } // uuid already provided by generators module

// ── AUTOMATION: schedule / reminder ───────────────────────────────────────────
const SCHED = 'scheduled.json';
function parseWhen(s) {
    const mm = s.trim().match(/^(\d+)(s|m|h|d)$/i);
    if (!mm) return null;
    const mult = { s: 1e3, m: 60e3, h: 3600e3, d: 86400e3 }[mm[2].toLowerCase()];
    return +mm[1] * mult;
}
function scheduleRunner(sock) {
    const tick = () => {
        const db = readJson(SCHED, []);
        const now = Date.now();
        let changed = false;
        for (const item of db) {
            if (item.at <= now) {
                changed = true;
                sock.sendMessage(item.chatId, { text: item.text }).catch(() => {});
                item.done = true;
            }
        }
        if (changed) writeJson(SCHED, db.filter(i => !i.done));
    };
    setInterval(tick, 15000);
}

async function scheduleCommand(sock, chatId, message, userMessage) {
    const body = userMessage.slice((PREFIX + 'schedule').length).trim();
    const mm = body.match(/^(\S+)\s+([\s\S]+)$/);
    const ms = mm && parseWhen(mm[1]);
    if (!ms || ms > 7 * 86400e3) return say(sock, chatId, message,
        `⌘ Usage: *${PREFIX}schedule <30s|10m|2h|1d> <text>*\nMax 7 days. Note: scheduled tasks are lost if the bot restarts.`);
    const db = readJson(SCHED, []);
    db.push({ at: Date.now() + ms, chatId, text: `⏰ *Scheduled task:*\n${mm[2]}`, task: mm[2] });
    writeJson(SCHED, db);
    return say(sock, chatId, message, `✅ Scheduled in *${mm[1]}*.\n⚠ Tasks do not survive a bot restart.`);
}

async function reminderCommand(sock, chatId, message, userMessage) {
    const body = userMessage.slice((PREFIX + 'reminder').length).trim();
    const mm = body.match(/^(\S+)\s+([\s\S]+)$/);
    const ms = mm && parseWhen(mm[1]);
    if (!ms || ms > 7 * 86400e3) return say(sock, chatId, message,
        `⌘ Usage: *${PREFIX}reminder <15m|1h|1d> <what>*\nMax 7 days. Reminders do not survive a bot restart.`);
    const db = readJson(SCHED, []);
    db.push({ at: Date.now() + ms, chatId, text: `⏰ *Reminder:*\n${mm[2]}`, task: mm[2] });
    writeJson(SCHED, db);
    return say(sock, chatId, message, `✅ Reminder set for *${mm[1]}* from now.`);
}

// ── STATUS TOOLS ──────────────────────────────────────────────────────────────
async function statusreactCommand(sock, chatId, message, userMessage) {
    const ctx = message.message?.extendedTextMessage?.contextInfo;
    const emoji = userMessage.slice((PREFIX + 'statusreact').length).trim() || '💚';
    if (!ctx?.remoteJid?.endsWith('status@broadcast')) {
        return say(sock, chatId, message, `⚠ Reply to a *status* message with *${PREFIX}statusreact <emoji>* to react.`);
    }
    try {
        await sock.sendMessage(ctx.remoteJid, { react: { text: emoji, key: ctx.stanzaId ? { remoteJid: ctx.remoteJid, id: ctx.stanzaId, fromMe: false, participant: ctx.participant } : message.key } }, { quoted: message });
        await say(sock, chatId, message, `✅ Reacted ${emoji} to the status.`);
    } catch (e) { say(sock, chatId, message, `⚠ Reaction failed: ${e.message}`); }
}

async function statusreplyCommand(sock, chatId, message, userMessage) {
    const ctx = message.message?.extendedTextMessage?.contextInfo;
    const text = userMessage.slice((PREFIX + 'statusreply').length).trim();
    if (!ctx?.remoteJid?.endsWith('status@broadcast') || !text) {
        return say(sock, chatId, message, `⚠ Reply to a *status* with *${PREFIX}statusreply <text>*.`);
    }
    const participant = ctx.participant;
    try {
        // Status replies go as a direct message to the poster with the quoted status
        await sock.sendMessage(participant, { text, }, { quoted: message });
        await say(sock, chatId, message, `✅ Reply sent to the status poster.`);
    } catch (e) { say(sock, chatId, message, `⚠ Reply failed: ${e.message}`); }
}

// ── BOT CONFIGURATION ─────────────────────────────────────────────────────────
async function setnameCommand(sock, chatId, message, userMessage) {
    if (!isOwner(sock, message)) return say(sock, chatId, message, `⛔ Owner only.`);
    const name = userMessage.slice((PREFIX + 'setname').length).trim();
    if (!name || name.length > 60) return say(sock, chatId, message, `⌘ Usage: *${PREFIX}setname <name>* (max 60 chars)`);
    try { await sock.updateProfileName(name); await say(sock, chatId, message, `✅ Bot profile name updated to *${name}*.`); }
    catch (e) { say(sock, chatId, message, `⚠ Failed: ${e.message}`); }
}

async function setbioCommand(sock, chatId, message, userMessage) {
    if (!isOwner(sock, message)) return say(sock, chatId, message, `⛔ Owner only.`);
    const bio = userMessage.slice((PREFIX + 'setbio').length).trim();
    if (!bio || bio.length > 139) return say(sock, chatId, message, `⌘ Usage: *${PREFIX}setbio <text>* (max 139 chars)`);
    try { await sock.updateProfileStatus(bio); await say(sock, chatId, message, `✅ Bot bio updated.`); }
    catch (e) { say(sock, chatId, message, `⚠ Failed: ${e.message}`); }
}

async function setprefixCommand(sock, chatId, message, userMessage) {
    if (!isOwner(sock, message)) return say(sock, chatId, message, `⛔ Owner only.`);
    const np = userMessage.slice((PREFIX + 'setprefix').length).trim();
    if (!/^.{1,3}$/.test(np)) return say(sock, chatId, message, `⌘ Usage: *${PREFIX}setprefix <1-3 char prefix>*`);
    try {
        const envPath = path.join(__dirname, '..', '.env');
        let c = fs.readFileSync(envPath, 'utf8');
        c = /^BOT_PREFIX=.*$/m.test(c) ? c.replace(/^BOT_PREFIX=.*$/m, `BOT_PREFIX=${np}`) : c.trimEnd() + `\nBOT_PREFIX=${np}\n`;
        fs.writeFileSync(envPath, c);
        await say(sock, chatId, message, `✅ Prefix set to *${np}* in .env.\n♻ It takes effect after *${PREFIX}restart*.`);
    } catch (e) { say(sock, chatId, message, `⚠ Failed: ${e.message}`); }
}

function setmodeCommand(sock, chatId, message, userMessage) {
    // .setmode stays owner-only (explicit global control).
    if (!isOwner(sock, message)) return say(sock, chatId, message, `⛔ Owner only.`);
    const mode = userMessage.slice((PREFIX + 'setmode').length).trim().toLowerCase();
    return applyBotMode(sock, chatId, message, mode);
}

// .public / .private — available to regular users (per the permission update).
// Validation: exact command token, no arguments, group-only? No — mode is a
// bot-wide switch persisted in data/messageCount.json. Every change is logged.
function modeSwitchCommand(sock, chatId, message, userMessage) {
    // Owner-level only: .public/.private flips the bot-wide mode persisted in
    // data/messageCount.json — leaving it open let ANY user lock the owner out
    // (private mode + a non-owner.json sender = every command blocked).
    if (!isOwner(sock, message)
        && !require('../lib/isOwner').isPrimaryOwner(
            message.key.participant || message.key.remoteJid, sock, message)) {
        return say(sock, chatId, message, `⛔ Owner only. Use *${PREFIX}report* to request access.`);
    }
    const cmd = userMessage.trim().split(/\s+/)[0].slice(PREFIX.length).toLowerCase();
    const mode = cmd === 'public' ? 'public' : 'private';
    // Validation: no extra arguments allowed on the user-level switch.
    const extra = userMessage.trim().split(/\s+/).slice(1).join(' ');
    if (extra) return say(sock, chatId, message, `⌘ Usage: *${PREFIX}${mode}* (no arguments). Owners can use *${PREFIX}setmode public|private*.`);
    const senderId = message.key.participant || message.key.remoteJid;
    console.log(`[mode-switch] ${senderId} set bot mode to ${mode}`);
    return applyBotMode(sock, chatId, message, mode);
}

function applyBotMode(sock, chatId, message, mode) {
    if (!['public', 'private'].includes(mode)) return say(sock, chatId, message, `⌘ Usage: *${PREFIX}setmode public|private*`);
    // Keep in sync with the existing mode gate (data/messageCount.json.isPublic)
    try {
        const mc = readJson('messageCount.json', {});
        mc.isPublic = mode === 'public';
        writeJson('messageCount.json', mc);
    } catch {}
    return say(sock, chatId, message, `✅ Bot mode: *${mode}*. (Persisted — survives restarts.)`);
}

function autoreplyCommand(sock, chatId, message, userMessage) {
    const arg = userMessage.slice((PREFIX + 'autoreply').length).trim().toLowerCase();
    const cur = readJson('autoreply.json', { enabled: true });
    if (!['on', 'off'].includes(arg)) return say(sock, chatId, message, `⌘ Usage: *${PREFIX}autoreply on|off* (currently *${cur.enabled ? 'on' : 'off'}*)`);
    cur.enabled = arg === 'on'; writeJson('autoreply.json', cur);
    return say(sock, chatId, message, `✅ Auto-reply is now *${arg}*.`);
}

function setwelcomeCommand(sock, chatId, message, userMessage) {
    const text = userMessage.slice((PREFIX + 'setwelcome').length).trim();
    if (!text) return say(sock, chatId, message, `⌘ Usage: *${PREFIX}setwelcome <text>* — run inside the target group. Placeholders: {user}, {group}, {count}`);
    if (!chatId.endsWith('@g.us')) return say(sock, chatId, message, `⚠ Run this inside the group whose welcome message you want to set.`);
    const db = readJson('userGroupData.json', {});
    db.welcome = db.welcome || {};
    db.welcome[chatId] = { ...(db.welcome[chatId] || {}), enabled: true, message: text };
    writeJson('userGroupData.json', db);
    return say(sock, chatId, message, `✅ Custom welcome message saved for this group.`);
}

function setgoodbyeCommand(sock, chatId, message, userMessage) {
    const text = userMessage.slice((PREFIX + 'setgoodbye').length).trim();
    if (!text) return say(sock, chatId, message, `⌘ Usage: *${PREFIX}setgoodbye <text>* — run inside the target group.`);
    if (!chatId.endsWith('@g.us')) return say(sock, chatId, message, `⚠ Run this inside the target group.`);
    const db = readJson('userGroupData.json', {});
    db.goodbye = db.goodbye || {};
    db.goodbye[chatId] = { ...(db.goodbye[chatId] || {}), enabled: true, message: text };
    writeJson('userGroupData.json', db);
    return say(sock, chatId, message, `✅ Custom goodbye message saved for this group.`);
}

function plugininfoCommand(sock, chatId, message, userMessage) {
    const name = userMessage.slice((PREFIX + 'plugininfo').length).trim().toLowerCase();
    const cats = require('../lib/categories').CATEGORIES;
    for (const c of cats) {
        const hit = c.cmds.find(x => x.startsWith(PREFIX) && x.slice(PREFIX.length).split(' ')[0] === name)
            || (c.help || []).find(l => l.startsWith(PREFIX) && l.split(' ')[0] === name);
        if (hit) return say(sock, chatId, message, `⌬ *PLUGIN INFO*\n┃ Command: ${name}\n┃ Module : ${c.title}\n┃ Slug   : ${c.slug}\n┃ Total in module: ${c.cmds.filter(x => x.startsWith(PREFIX)).length}`);
    }
    return say(sock, chatId, message, `⚠ No registered command named *${name}*. Try *${PREFIX}commandlist*.`);
}

// ── ECONOMY: weekly / claim ───────────────────────────────────────────────────
const ECO = () => { try { return JSON.parse(fs.readFileSync(DATA('economy.json'), 'utf8')); } catch { return { users: {} }; } };
function ecoSave(db) { writeJson('economy.json', db); }
function ecoUser(db, message) {
    const jid = (message.key?.participant || message.key?.remoteJid || '').split(':')[0].split('@')[0];
    const key = `${jid}@s.whatsapp.net`;
    db.users[key] = db.users[key] || { wallet: 0, bank: 0, xp: 0 };
    return [db.users[key], key];
}
function weekKey() { const d = new Date(); const on = new Date(d.getFullYear(), 0, 1); return `${d.getFullYear()}-W${Math.ceil(((d - on) / 86400e3 + on.getDay() + 1) / 7)}`; }

async function weeklyCommand(sock, chatId, message) {
    const db = ECO(); const [u, key] = ecoUser(db, message);
    u.weekly = u.weekly || {};
    if (u.weekly[weekKey()]) return say(sock, chatId, message, `⏳ Weekly reward already claimed this week. Come back next week.`);
    const reward = 1000;
    u.wallet = (u.wallet || 0) + reward; u.xp = (u.xp || 0) + 200;
    u.weekly[weekKey()] = reward; ecoSave(db);
    return say(sock, chatId, message, `🎁 *WEEKLY REWARD!*\n\n+*🪙 ${reward}* coins\n⚡ +200 XP\n👛 Wallet: *🪙 ${u.wallet}*`);
}

async function claimCommand(sock, chatId, message) {
    // claim = the daily reward claim, routed through the economy engine
    return require('./economy.js')(sock, chatId, message, PREFIX + 'daily');
}

// ── MEDIA TOOLS (sharp) ───────────────────────────────────────────────────────
function quotedMedia(message) {
    const ctx = message.message?.extendedTextMessage?.contextInfo;
    const q = ctx?.quotedMessage;
    if (!q) return null;
    const types = ['imageMessage', 'videoMessage', 'stickerMessage', 'documentMessage'];
    for (const t of types) if (q[t]) return { type: t, msg: q[t] };
    return null;
}
async function downloadQuoted(sock, message) {
    const qm = quotedMedia(message);
    if (!qm) return null;
    const stream = await require('@whiskeysockets/baileys').downloadContentFromMessage(qm.msg, qm.type.replace('Message', '').replace('sticker', 'image').replace('document', 'document'));
    const chunks = [];
    for await (const c of stream) chunks.push(c);
    return Buffer.concat(chunks);
}

async function compressCommand(sock, chatId, message) {
    if (message.key.fromMe === false && !quotedMedia(message)) {
        return say(sock, chatId, message, `⚠ Reply to an *image* with *${PREFIX}compress*.`);
    }
    const buf = await downloadQuoted(sock, message);
    if (!buf) return say(sock, chatId, message, `⚠ Reply to an *image* with *${PREFIX}compress*.`);
    try {
        const out = await sharp(buf).jpeg({ quality: 55, mozjpeg: true }).toBuffer();
        await sock.sendMessage(chatId, { document: out, mimetype: 'image/jpeg', fileName: 'compressed.jpg' }, { quoted: message });
    } catch (e) { say(sock, chatId, message, `⚠ Compression failed: ${e.message}`); }
}

async function rotateCommand(sock, chatId, message, userMessage) {
    const deg = parseInt(userMessage.slice((PREFIX + 'rotate').length).trim(), 10) || 90;
    const buf = await downloadQuoted(sock, message);
    if (!buf) return say(sock, chatId, message, `⚠ Reply to an *image* with *${PREFIX}rotate <90|180|270>*.`);
    try {
        const out = await sharp(buf).rotate(deg).png().toBuffer();
        await sock.sendMessage(chatId, { image: out }, { quoted: message });
    } catch (e) { say(sock, chatId, message, `⚠ Rotation failed: ${e.message}`); }
}

// ── AUDIO STICKERS — honest implementation ────────────────────────────────────
// WhatsApp/Baileys has NO audio-bearing sticker message type. Sticker messages are
// visual-only (image/webp/video). We therefore implement an honest compatible
// alternative: an image "audio sticker card" branded *Lux Krypt* paired with the
// audio itself as a voice note. We do NOT claim a native audio sticker.
async function sendAudioSticker(sock, chatId, message, audioBuf, title) {
    const card = Buffer.from(`<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">
  <rect width="512" height="512" rx="48" fill="#0a0f1e"/>
  <circle cx="256" cy="210" r="86" fill="none" stroke="#3b82f6" stroke-width="10"/>
  <circle cx="256" cy="210" r="34" fill="#3b82f6"/>
  <text x="256" y="352" text-anchor="middle" font-family="monospace" font-size="30" fill="#ffffff">⌬ LUX KRYPT</text>
  <text x="256" y="400" text-anchor="middle" font-family="monospace" font-size="22" fill="#93b4f8">${(title || 'audio sticker').slice(0, 24)}</text>
  <text x="256" y="448" text-anchor="middle" font-family="monospace" font-size="16" fill="#64748b">audio message attached</text>
</svg>`);
    await sock.sendMessage(chatId, { sticker: await sharp(card).resize(512, 512).webp().toBuffer(), packname: 'Frannzi Lux DA Techmind', author: 'Frannzi Lux DA Techmind' }, { quoted: message });
    await sock.sendMessage(chatId, { audio: audioBuf, mimetype: 'audio/mpeg', ptt: true }, { quoted: message });
}

async function audiostickerCommand(sock, chatId, message, userMessage) {
    const buf = await downloadQuoted(sock, message);
    if (!buf || !quotedMedia(message)) return say(sock, chatId, message, `⚠ Reply to an *audio/voice note* with *${PREFIX}audiosticker [title]*.`);
    const title = userMessage.slice((PREFIX + 'audiosticker').length).trim() || 'Lux Krypt audio';
    await say(sock, chatId, message, `ℹ WhatsApp has no native audio sticker type. Sending a *Lux Krypt* audio sticker card + the audio as a voice note instead.`);
    await sendAudioSticker(sock, chatId, message, buf, title);
}

const stickeraudioCommand = audiostickerCommand;
const createaudioCommand = audiostickerCommand;

async function audioinfoCommand(sock, chatId, message) {
    const qm = quotedMedia(message);
    if (!qm) return say(sock, chatId, message, `⚠ Reply to an audio message with *${PREFIX}audioinfo*.`);
    const buf = await downloadQuoted(sock, message);
    const a = qm.msg;
    const secs = a.seconds || 0;
    await say(sock, chatId, message, [
        `⌬ *AUDIO INFO*`,
        `┃ Type     : ${qm.type}`,
        `┃ Size     : ${(buf?.length || a.fileLength || 0) > 1024 ? ((buf?.length || a.fileLength) / 1024).toFixed(1) + ' KB' : (buf?.length || a.fileLength || 0) + ' B'}`,
        `┃ Duration : ${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`,
        `┃ MIME     : ${a.mimetype || '—'}`,
        `┃ PTT      : ${a.ptt ? 'voice note' : 'audio file'}`,
    ].join('\n'));
}

// ── ALWAYS ONLINE ─────────────────────────────────────────────────────────────
// markOnlineOnConnect is already true, so the session reports available when
// connected. This toggle just makes that explicit; Baileys has no stronger
// presence API for linked devices — we do not fake typing/presence for others.
function alwaysonlineCommand(sock, chatId, message, userMessage) {
    // Owner keeps the session-wide toggle; regular users control their own
    // per-user presence preference (see commands/userprefs.js + main.js hook).
    if (isOwner(sock, message)) {
        const arg = userMessage.slice((PREFIX + 'alwaysonline').length).trim().toLowerCase();
        const cur = readJson('alwaysonline.json', { enabled: true });
        if (arg === 'status') return say(sock, chatId, message,
            `⌬ *ALWAYS ONLINE* (session-wide)\nStatus: *${cur.enabled ? 'on' : 'off'}*\n\nNote: the session already reports "online" while connected (markOnlineOnConnect). WhatsApp does not offer any other presence control for linked devices.`);
        if (!['on', 'off'].includes(arg)) return say(sock, chatId, message, `⌘ Usage: *${PREFIX}alwaysonline on|off|status*`);
        cur.enabled = arg === 'on'; writeJson('alwaysonline.json', cur);
        try { sock.sendPresenceUpdate(arg === 'on' ? 'available' : 'unavailable'); } catch {}
        return say(sock, chatId, message, `✅ Session-wide always-online: *${arg}*.`);
    }
    // Regular user → personal preference (applies to their chats only).
    const userSettings = require('../lib/user-settings');
    const senderId = message.key.participant || message.key.remoteJid;
    const arg = userMessage.slice((PREFIX + 'alwaysonline').length).trim().toLowerCase();
    const mine = userSettings.get(senderId, 'alwaysonline');
    if (arg === 'status' || !arg) {
        return say(sock, chatId, message,
            `⌬ *ALWAYS ONLINE — YOUR PREFERENCE*\n┃ Your setting : *${mine !== undefined ? (mine ? 'ON' : 'OFF') : 'not set (bot default applies)'}*\n\nℹ Uses WhatsApp-supported presence updates only (available/unavailable per chat). This cannot keep the bot online without an internet connection or outside WhatsApp's normal connection requirements — no bot can. Settings persist across restarts.\n\n› ${PREFIX}alwaysonline on | off | status`);
    }
    if (!['on', 'off'].includes(arg)) return say(sock, chatId, message, `⌘ Usage: *${PREFIX}alwaysonline on|off|status*`);
    userSettings.set(senderId, 'alwaysonline', arg === 'on');
    if (arg === 'on') { try { sock.sendPresenceUpdate('available', chatId); } catch {} }
    return say(sock, chatId, message, `✅ Always-online presence is now *${arg}* for your chats (saved; persists across restarts). Uses WhatsApp-supported presence updates only — it cannot bypass WhatsApp's connection requirements.`);
}

// ── 17. MULTI-ACCOUNT REPORTING ───────────────────────────────────────────────
// Uses only this bot's own authorized session (the operator's account). Nothing
// is sent from any other account; no third-party accounts are involved.
async function reportCommand(sock, chatId, message, userMessage) {
    if (!isOwner(sock, message)) return say(sock, chatId, message, `⛔ Owner only.`);
    const body = userMessage.slice((PREFIX + 'report').length).trim();
    const mm = body.match(/^(\+?\d[\d\s-]{6,})\s+([\s\S]+)$/);
    if (!mm) return say(sock, chatId, message,
        `⌘ Usage: *${PREFIX}report <number> <message>*\n\nSends your message to the given number *from this bot's own authorized session only*.\nConfirmation is required. Rate limit: ${MAX_ACTIONS_PER_HOUR}/hour.`);
    const to = mm[1].replace(/\D/g, '');
    if (to.length < 7) return say(sock, chatId, message, `⚠ Invalid number.`);
    if (rateLimited(message.key.participant || message.key.remoteJid || 'owner')) {
        return say(sock, chatId, message, `⛔ Rate limit reached (${MAX_ACTIONS_PER_HOUR} actions/hour). Try later.`);
    }
    const dedupe = readJson('report-dedupe.json', {});
    const hash = require('crypto').createHash('sha256').update(to + mm[2]).digest('hex').slice(0, 16);
    if (dedupe[hash]) return say(sock, chatId, message, `⚠ This exact report was already sent. Duplicates are blocked.`);
    const id = stageAction(message.key.participant || 'owner', 'report', { to, text: mm[2], hash });
    await say(sock, chatId, message, [
        `⌬ *REPORT — CONFIRMATION REQUIRED*`,
        `┃ Recipient : +${to}`,
        `┃ Message   : ${mm[2].slice(0, 120)}`,
        `┃ Account   : this bot's own session only`,
        ``,
        `Reply *${PREFIX}confirm ${id}* within 2 minutes to send.`,
        `Anything else cancels it.`,
    ].join('\n'));
}

async function confirmCommand(sock, chatId, message, userMessage) {
    const id = userMessage.slice((PREFIX + 'confirm').length).trim().toUpperCase();
    if (!id) return say(sock, chatId, message, `⌘ Usage: *${PREFIX}confirm <id>*`);
    const userId = message.key.participant || message.key.remoteJid || 'owner';
    const action = popAction(userId, id);
    if (!action) return say(sock, chatId, message, `⚠ No pending action *${id}* (expired or already used).`);
    if (action.kind === 'report') {
        const { to, text, hash } = action.payload;
        try {
            await sock.sendMessage(`${to}@s.whatsapp.net`, { text });
            const dedupe = readJson('report-dedupe.json', {});
            dedupe[hash] = Date.now(); writeJson('report-dedupe.json', dedupe);
            logAction({ kind: 'report', to, by: userId, result: 'sent' });
            return say(sock, chatId, message, `✅ Report delivered to +${to} from this session.`);
        } catch (e) {
            logAction({ kind: 'report', to, by: userId, result: 'failed', error: e.message });
            return say(sock, chatId, message, `⚠ Send failed: ${e.message}`);
        }
    }
    if (action.kind === 'massreact') return massreactExecute(sock, chatId, message, action.payload, userId);
    if (action.kind === 'masspoll') return masspollExecute(sock, chatId, message, action.payload, userId);
    return say(sock, chatId, message, `⚠ Unknown action kind.`);
}

// ── 18. CHANNEL REACTIONS ─────────────────────────────────────────────────────
async function massreactCommand(sock, chatId, message, userMessage) {
    if (!isOwner(sock, message)) return say(sock, chatId, message, `⛔ Owner only.`);
    const body = userMessage.slice((PREFIX + 'massreact').length).trim();
    const parts = body.split(/\s+/);
    if (parts.length < 3) return say(sock, chatId, message,
        `⌘ Usage: *${PREFIX}massreact <channel-jid> <message-id> <emoji>*\n\nReacts with this bot's own authorized account only. Confirmation required. WhatsApp may reject reactions to newsletter messages — failures are reported honestly.`);
    const [jid, msgId, emoji] = parts;
    if (rateLimited(message.key.participant || 'owner')) return say(sock, chatId, message, `⛔ Rate limit reached. Try later.`);
    const id = stageAction(message.key.participant || 'owner', 'massreact', { jid, msgId, emoji: emoji[0] });
    await say(sock, chatId, message,
        `⌬ *MASS REACT — CONFIRM*\n┃ Target : ${jid}\n┃ Msg ID : ${msgId}\n┃ Emoji  : ${emoji[0]}\n┃ Account: this session only\n\nReply *${PREFIX}confirm ${id}* to execute.`);
}

async function massreactExecute(sock, chatId, message, payload, userId) {
    const { jid, msgId, emoji } = payload;
    try {
        await sock.sendMessage(jid, { react: { text: emoji, key: { remoteJid: jid, id: msgId, fromMe: false, participant: jid } } });
        logAction({ kind: 'massreact', jid, msgId, emoji, result: 'sent', by: userId });
        return say(sock, chatId, message, `✅ Reaction ${emoji} sent to ${msgId}.`);
    } catch (e) {
        logAction({ kind: 'massreact', jid, msgId, emoji, result: 'failed', error: e.message, by: userId });
        return say(sock, chatId, message,
            `⚠ Reaction failed: ${e.message}\n\nℹ WhatsApp does not support arbitrary reactions from linked devices on newsletter/channel messages in many cases. The attempt was logged; nothing was simulated.`);
    }
}

// ── 19. MULTI-ACCOUNT POLLS ───────────────────────────────────────────────────
function parseMassPoll(body) {
    // ".masspoll <question> | opt1 | opt2 ..." — subcommand forms below
    const [question, ...opts] = body.split('|').map(s => s.trim()).filter(Boolean);
    if (!question || opts.length < 2) return null;
    return { question, options: opts.slice(0, 12) };
}
const POLLS = 'polls.json';

async function masspollCommand(sock, chatId, message, userMessage) {
    if (!isOwner(sock, message)) return say(sock, chatId, message, `⛔ Owner only.`);
    const body = userMessage.slice((PREFIX + 'masspoll').length).trim();
    const sub = body.split(/\s+/)[0]?.toLowerCase();
    const db = readJson(POLLS, {});
    if (sub === 'status') {
        const ids = Object.keys(db);
        return say(sock, chatId, message, ids.length
            ? `⌬ *POLLS*\n` + ids.map(i => `┃ ${i}: "${db[i].question.slice(0, 40)}" → ${db[i].sent ? 'sent' : 'draft'}`).join('\n')
            : `No polls. Create one: *${PREFIX}masspoll <question> | opt1 | opt2*`);
    }
    if (sub === 'cancel') {
        const id = body.split(/\s+/)[1]?.toUpperCase();
        if (db[id]) { delete db[id]; writeJson(POLLS, db); return say(sock, chatId, message, `✅ Poll *${id}* cancelled.`); }
        return say(sock, chatId, message, `⚠ No poll *${id}*.`);
    }
    const parsed = parseMassPoll(body.replace(/^create\s+|^preview\s+|^send\s+/i, ''));
    if (!parsed) return say(sock, chatId, message,
        `⌘ Usage:\n*${PREFIX}masspoll <question> | opt1 | opt2 …* — create draft\n*${PREFIX}masspoll preview <id>* — preview\n*${PREFIX}masspoll send <id> <chat-jid>* — send (confirmed)\n*${PREFIX}masspoll status* / *cancel <id>*`);
    const id = Math.random().toString(36).slice(2, 6).toUpperCase();
    db[id] = { ...parsed, sent: false, createdAt: Date.now() };
    writeJson(POLLS, db);
    if (/^preview/i.test(body)) {
        return say(sock, chatId, message, `⌬ *POLL PREVIEW ${id}*\n❓ ${parsed.question}\n` + parsed.options.map((o, i) => `  ${String.fromCharCode(65 + i)}. ${o}`).join('\n'));
    }
    return say(sock, chatId, message, `✅ Poll draft *${id}* created.\nPreview: *${PREFIX}masspoll preview ${id}*\nSend: *${PREFIX}masspoll send ${id} <chat-jid>* (confirmation required).`);
}

async function masspollExecute(sock, chatId, message, payload, userId) {
    const { id, jid } = payload;
    const db = readJson(POLLS, {});
    const p = db[id];
    if (!p) return say(sock, chatId, message, `⚠ Poll *${id}* no longer exists.`);
    try {
        await sock.sendMessage(jid, { poll: { name: p.question, values: p.options, selectableCount: 1 } });
        p.sent = true; p.sentTo = jid; writeJson(POLLS, db);
        logAction({ kind: 'masspoll', id, jid, result: 'sent', by: userId });
        return say(sock, chatId, message, `✅ Poll *${id}* sent to ${jid}.`);
    } catch (e) {
        logAction({ kind: 'masspoll', id, jid, result: 'failed', error: e.message, by: userId });
        return say(sock, chatId, message, `⚠ Poll send failed: ${e.message}`);
    }
}

async function masspollSend(sock, chatId, message, userMessage) {
    if (!isOwner(sock, message)) return say(sock, chatId, message, `⛔ Owner only.`);
    const [, idRaw, jid] = userMessage.trim().split(/\s+/);
    const id = (idRaw || '').toUpperCase();
    const db = readJson(POLLS, {});
    if (!db[id] || !jid) return say(sock, chatId, message, `⌘ Usage: *${PREFIX}masspoll send <id> <chat-jid>* — e.g. ${PREFIX}masspoll send AB12 12345-678@g.us`);
    if (rateLimited(message.key.participant || 'owner')) return say(sock, chatId, message, `⛔ Rate limit reached.`);
    const cid = stageAction(message.key.participant || 'owner', 'masspoll', { id, jid });
    return say(sock, chatId, message, `⌬ *SEND POLL — CONFIRM*\n┃ Poll  : ${id} "${db[id].question.slice(0, 40)}"\n┃ Target: ${jid}\n\nReply *${PREFIX}confirm ${cid}* to send.`);
}

// ── helpers ───────────────────────────────────────────────────────────────────
const MONO_MAP = {};
'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach((c, i) => MONO_MAP[c] = String.fromCodePoint(0x1D670 + i));
'abcdefghijklmnopqrstuvwxyz'.split('').forEach((c, i) => MONO_MAP[c] = String.fromCodePoint(0x1D68A + i));
'0123456789'.split('').forEach((c, i) => MONO_MAP[c] = String.fromCodePoint(0x1D7F6 + i));
const m = (s) => String(s).split('').map(c => MONO_MAP[c] || c).join('');
function fmtUp(t) {
    const d = Math.floor(t / 86400), h = Math.floor((t % 86400) / 3600), mn = Math.floor((t % 3600) / 60);
    return [d && `${d}d`, h && `${h}h`, mn && `${mn}m`].filter(Boolean).join(' ') || '<1m';
}

// AI-routed commands were assigned to the temporary exports object above —
// capture them so the final object literal doesn't drop them.
const AI_EXPORTS = Object.fromEntries(AI_ROUTED.map(([fnName]) => [fnName, module.exports[fnName]]));

module.exports = {
    ...AI_EXPORTS,
    botinfoCommand, donateCommand, languageCommand, prefixCommand, mathgameCommand, checkMathAnswer,
    membersCommand, pollCommand,
    fetchCommand, expandurlCommand, repeatCommand,
    scheduleCommand, reminderCommand, scheduleRunner,
    statusreactCommand, statusreplyCommand,
    setnameCommand, setbioCommand, setprefixCommand, setmodeCommand, modeSwitchCommand,
    autoreplyCommand, setwelcomeCommand, setgoodbyeCommand, plugininfoCommand,
    weeklyCommand, claimCommand,
    compressCommand, rotateCommand,
    audiostickerCommand, stickeraudioCommand, createaudioCommand, audioinfoCommand,
    alwaysonlineCommand,
    reportCommand, confirmCommand, massreactCommand, masspollCommand, masspollSend,
};
module.exports.AI_ROUTED = AI_ROUTED;
module.exports.sendAudioSticker = sendAudioSticker;
