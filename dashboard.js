'use strict';
/**
 * Lux Krypt Md — Web Dashboard backend.
 * Token-authenticated management API + static frontend + live log WebSocket.
 * Reads real bot state from data/bot-status.json and bot.log (written by index.js).
 * Contains NO secrets in responses; PAIRING_NUMBER is written only server-side.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFile } = require('child_process');
require('dotenv').config();

const WebSocket = require('ws');

const APP_DIR = __dirname;
const PUBLIC_DIR = path.join(APP_DIR, 'public');
const STATUS_FILE = path.join(APP_DIR, 'data', 'bot-status.json');
const LOG_FILE = path.join(APP_DIR, 'bot.log');
const ENV_FILE = path.join(APP_DIR, '.env');
const PORT = parseInt(process.env.DASHBOARD_PORT || '8600', 10);
const bcrypt = require('bcryptjs');

const ADMIN_HASH = process.env.DASHBOARD_ADMIN_HASH || '';

if (!ADMIN_HASH) {
    console.error('[dashboard] DASHBOARD_ADMIN_HASH missing — refusing to start.');
    process.exit(1);
}

// ── Sessions (cookie token → expiry) ─────────────────────────────────────────
// Sessions are persisted to disk so a dashboard restart does NOT invalidate
// the owner's login cookie (previously every restart caused 401s until re-login).
const SESSIONS_FILE = path.join(APP_DIR, 'data', 'dashboard-sessions.json');
const sessions = new Map(); // token -> expiry
try {
    const saved = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8'));
    const now = Date.now();
    for (const [t, e] of Object.entries(saved)) if (typeof e === 'number' && e > now) sessions.set(t, e);
} catch {}
function persistSessions() {
    try {
        fs.writeFileSync(SESSIONS_FILE, JSON.stringify(Object.fromEntries(sessions), null, 2), { mode: 0o600 });
    } catch {}
}
const SESSION_TTL = 12 * 60 * 60 * 1000;
const loginAttempts = new Map(); // ip -> {count, first}
const pairAttempts = new Map(); // ip -> {count, first} — public pairing endpoint rate limit
function rateLimited(ip) {
    const now = Date.now();
    const rec = loginAttempts.get(ip);
    if (!rec || now - rec.first > 10 * 60 * 1000) { loginAttempts.set(ip, { count: 1, first: now }); return false; }
    rec.count++;
    return rec.count > 10;
}
function newSession() {
    const token = crypto.randomBytes(32).toString('hex');
    sessions.set(token, Date.now() + SESSION_TTL);
    persistSessions();
    return token;
}
function checkAuth(req) {
    // Cookie is preferred, but cross-origin admin UIs (e.g. the Vercel static
    // frontend calling this API on another domain) can be blocked from sending
    // third-party cookies by modern browsers. Fall back to the session id in
    // the Authorization: Bearer header (stored in the admin UI's localStorage).
    let token = null;
    const cookies = Object.fromEntries((req.headers.cookie || '').split(';').map(s => {
        const i = s.indexOf('='); return i < 0 ? ['', ''] : [s.slice(0, i).trim(), decodeURIComponent(s.slice(i + 1))];
    }).filter(p => p[0]));
    token = cookies.lk_session;
    if (!token) {
        const auth = req.headers.authorization || '';
        if (auth.startsWith('Bearer ')) token = auth.slice(7).trim();
    }
    if (!token) return false;
    const exp = sessions.get(token);
    if (!exp || exp < Date.now()) { sessions.delete(token); return false; }
    return true;
}

// ── Helpers ──────────────────────────────────────────────────────────────────
function readStatus() {
    try { return JSON.parse(fs.readFileSync(STATUS_FILE, 'utf8')); } catch { return {}; }
}
function botProcessAlive() {
    try {
        const out = fs.readFileSync('/proc/self/stat', 'utf8'); // placeholder, use pgrep instead
    } catch {}
    return new Promise(resolve => {
        execFile('pgrep', ['-f', 'node index.js'], (err, stdout) => {
            resolve(err ? [] : stdout.trim().split('\n').filter(Boolean));
        });
    });
}
function supervisorAlive() {
    return new Promise(resolve => {
        execFile('pgrep', ['-f', 'deploy.sh'], (err, stdout) => resolve(!err && stdout.trim().length > 0));
    });
}
function tailFile(file, lines) {
    try {
        const buf = fs.readFileSync(file);
        const text = buf.toString('utf8');
        const arr = text.split('\n');
        return arr.slice(Math.max(0, arr.length - lines)).join('\n');
    } catch { return ''; }
}
function send(res, code, body, type = 'application/json') {
    res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    res.end(Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body));
}
function setEnvVar(key, value) {
    let lines = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, 'utf8').split('\n') : [];
    const re = new RegExp('^' + key + '=');
    let found = false;
    lines = lines.map(l => { if (re.test(l)) { found = true; return key + '=' + value; } return l; });
    if (!found) lines.push(key + '=' + value);
    fs.writeFileSync(ENV_FILE, lines.filter(l => l !== undefined).join('\n'));
}

const userSessions = require('./lib/userSessionManager');

// ── API handlers ─────────────────────────────────────────────────────────────
function runDeploy(args) {
    return new Promise(resolve => {
        const child = require('child_process').spawn(path.join(APP_DIR, 'deploy.sh'), args, {
            cwd: APP_DIR, stdio: 'ignore', detached: true,
            env: { ...process.env, PAIR_TRACE: '1' }, // keep IQ tracing armed across click-restarts
        });
        child.on('exit', code => resolve(code));
        child.unref();
        // Resolve quickly anyway — supervisor manages itself
        setTimeout(() => resolve(null), 8000);
    });
}
// CORS: browser clients on allowed origins (e.g. the Vercel static frontend)
// call this API cross-origin with credentials. Everything else stays same-origin.
const ALLOWED_ORIGINS = new Set((process.env.ALLOWED_ORIGINS || '')
    .split(',').map(s => s.trim()).filter(Boolean));
function applyCors(req, res) {
    const origin = req.headers.origin || '';
    const ok = ALLOWED_ORIGINS.has(origin) ||
        (origin.startsWith('https://') && origin.endsWith('.vercel.app'));
    if (ok) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
    }
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return true; }
    return false;
}
/**
 * Best-effort real client IP. Behind the Cloudflare tunnel EVERY visitor
 * shares the loopback address, so socket.remoteAddress would put all users
 * into ONE rate-limit bucket and lock out the 3rd+ legitimate user.
 * Trust CF-Connecting-IP (set by Cloudflare, cannot be spoofed past the edge).
 */
function clientIp(req) {
    return String(req.headers['cf-connecting-ip'] ||
        (req.headers['x-forwarded-for'] || '').split(',')[0].trim() ||
        req.socket.remoteAddress || 'unknown');
}

async function handleApi(req, res, pathname, body) {
    const parsedUrl = new URL(req.url, 'http://localhost');
    if (applyCors(req, res)) return;
    // Public: login only
    if (pathname === '/api/login') {
        const ip = req.socket.remoteAddress || 'unknown';
        if (rateLimited(ip)) return send(res, 429, { error: 'Too many attempts. Try later.' });
        if (!body || typeof body.token !== 'string' || !ADMIN_HASH ||
            !bcrypt.compareSync(body.token, ADMIN_HASH)) return send(res, 401, { error: 'Invalid password' });
        const sid = newSession();
        const httpsFwd = req.headers['x-forwarded-proto'] === 'https';
        res.setHeader('Set-Cookie', `lk_session=${sid}; HttpOnly; Path=/; ${httpsFwd ? 'SameSite=None; Secure; ' : 'SameSite=Lax; '}Max-Age=${SESSION_TTL / 1000}`);
        // Also return the session id so the admin UI can use it as a Bearer
        // token when the browser blocks third-party cookies cross-origin.
        return send(res, 200, { ok: true, session: sid });
    }
    if (pathname === '/api/health') return send(res, 200, { ok: true });

    if (pathname === '/api/commands' && req.method === 'GET') {
        // Public command browser — command names are already public in the bot menu.
        // Only non-sensitive fields: name, category, enabled state, alias, description.
        let commands = [];
        try {
            delete require.cache[require.resolve(path.join(APP_DIR, 'lib', 'categories.js'))];
            const { CATEGORIES } = require(path.join(APP_DIR, 'lib', 'categories.js'));
            const { readOverrides } = require(path.join(APP_DIR, 'lib', 'commandRegistry'));
            const ov = readOverrides();
            const seen = new Set();
            for (const cat of CATEGORIES) for (const c of (cat.cmds || [])) {
                const name = String(c).replace(/^[^a-z0-9]/i, '').trim();
                if (!name || name.includes(' ') || seen.has(name)) continue;
                seen.add(name);
                commands.push({ name, category: cat.title || '—', alias: (ov[name] && ov[name].alias) || null, description: (ov[name] && ov[name].description) || null, disabled: false });
            }
            commands.sort((a, b) => a.name.localeCompare(b.name));
            const disabled = new Set(require(path.join(APP_DIR, 'lib', 'commandToggle')).getDisabled());
            for (const c of commands) if (disabled.has(c.name)) c.disabled = true;
        } catch (e) { return send(res, 500, { error: e.message }); }
        return send(res, 200, { commands });
    }

    if (pathname === '/api/stats' && req.method === 'GET') {
        // Real, backend-derived statistics only — no fabricated numbers.
        const readJ = f => { try { return JSON.parse(fs.readFileSync(path.join(APP_DIR, 'data', f), 'utf8')); } catch { return null; } };
        const mc = readJ('messageCount.json') || {};
        let messages = 0, chats = 0;
        for (const [jid, v] of Object.entries(mc)) {
            chats++;
            if (typeof v === 'number') messages += v;
            else if (v && typeof v === 'object') messages += Object.values(v).reduce((a, b) => a + (typeof b === 'number' ? b : 0), 0);
        }
        const users = readJ('user-settings.json') || {};
        const us = readJ('user-settings.json') || {};
        const userCount = Object.keys(us).length;
        const activeUsers = Object.values(us).filter(v => v && typeof v === 'object' && Object.keys(v).length).length;
        const sessionsJ = readJ('sessions.json');
        // Real connected-user totals from the per-user session registry
        const sessIds = userSessions.listSessionIds();
        const sessStates = sessIds.map(id => { try { return userSessions.adminSessionState(id); } catch { return null; } }).filter(Boolean);
        const connectedUsers = sessStates.filter(s => s.status === 'connected' && s.processAlive).length;
        const warnings = readJ('warnings.json') || {};
        const banned = readJ('banned.json');
        const st = readStatus();
        const pids = await botProcessAlive();
        // Runtime uptime from the oldest bot pid (real process start time)
        let botUptimeSec = 0;
        if (pids.length) {
            try {
                const stat = fs.readFileSync(`/proc/${pids[0]}/stat`, 'utf8').split(' ');
                const starttimeTicks = parseInt(stat[21], 10);
                const btime = parseFloat(fs.readFileSync('/proc/stat', 'utf8').match(/^btime (\d+)/m)[1]);
                botUptimeSec = Math.max(0, Math.floor(Date.now() / 1000 - (btime + starttimeTicks / 100)));
            } catch {}
        }
        // Error count in the last 500 log lines (real log scan)
        const tail = tailFile(LOG_FILE, 500);
        const errorCount = (tail.match(/error|Error|ERROR|MODULE_NOT_FOUND/g) || []).length;
        const featureFiles = ['autoread', 'autotyping', 'antidelete', 'anticall', 'autoreactstatus', 'alwaysonline', 'antimedia'];
        const features = {};
        for (const f of featureFiles) {
            const v = readJ(f + '.json');
            features[f] = !!(v && (v.enabled || v === true));
        }
        const { readOverrides } = require(path.join(APP_DIR, 'lib', 'commandRegistry'));
        let commandTotal = 0;
        try {
            delete require.cache[require.resolve(path.join(APP_DIR, 'lib', 'categories.js'))];
            const { CATEGORIES } = require(path.join(APP_DIR, 'lib', 'categories.js'));
            const s = new Set();
            for (const cat of CATEGORIES) for (const c of (cat.cmds || [])) s.add(String(c).replace(/^\.?/, '').trim());
            commandTotal = s.size;
        } catch {}
        const disabled = require(path.join(APP_DIR, 'lib', 'commandToggle')).getDisabled();
        return send(res, 200, {
            status: st.status || 'stopped',
            connected: st.status === 'connected',
            botUptimeSec,
            messages,
            chats,
            users: userCount,
            activeUsers,
            connectedUsers,
            totalSessions: sessStates.length,
            savedSessions: sessionsJ && typeof sessionsJ === 'object' ? Object.keys(sessionsJ).length : (Array.isArray(sessionsJ) ? sessionsJ.length : 0),
            warnings: typeof warnings === 'object' ? Object.keys(warnings).length : 0,
            bannedUsers: Array.isArray(banned) ? banned.length : (banned && typeof banned === 'object' ? Object.keys(banned).length : 0),
            commandTotal,
            disabledCommands: disabled.length,
            overrides: Object.keys(readOverrides()).length,
            recentErrors: errorCount,
            memory: { freeGB: +(os.freemem() / 1e9).toFixed(1), totalGB: +(os.totalmem() / 1e9).toFixed(1) },
            node: process.version,
            serverTime: new Date().toISOString(),
        });
    }

    if (pathname === '/api/features' && req.method === 'GET') {
        const readJ = f => { try { return JSON.parse(fs.readFileSync(path.join(APP_DIR, 'data', f), 'utf8')); } catch { return {}; } };
        const featureFiles = ['autoread', 'autotyping', 'antidelete', 'anticall', 'autoreactstatus', 'alwaysonline', 'antimedia', 'autojoin', 'autoupdate', 'autoStatus'];
        const features = {};
        for (const f of featureFiles) {
            const v = readJ(f + '.json');
            features[f] = !!(v && (v.enabled || v === true));
        }
        return send(res, 200, { features });
    }

    if (pathname === '/api/status' && req.method === 'GET') {
        const st = readStatus();
        const pids = await botProcessAlive();
        const sup = await supervisorAlive();
        // Determine effective status
        let status = st.status || 'stopped';
        if (st.status === 'unpaired') status = 'unpaired';
        else if (st.status === 'connected') status = 'connected';
        else if (pids.length) status = st.status || 'running';
        else status = 'stopped';
        let mem = null;
        try { mem = os.freemem() < 0 ? null : { freeGB: +(os.freemem() / 1e9).toFixed(1), totalGB: +(os.totalmem() / 1e9).toFixed(1) }; } catch {}
        return send(res, 200, {
            status,
            processAlive: pids.length > 0,
            botPids: pids,
            supervisorRunning: sup,
            pairingCode: st.pairingCode || null,
            pairingNumber: st.pairingNumber ? '\u2022\u2022\u2022\u2022' + String(st.pairingNumber).slice(-4) : null, // masked for public status
            pairingCodeAt: st.pairingCodeAt || null,
            codeExpiresInSeconds: st.pairingCodeAt ? Math.max(0, 60 - Math.floor((Date.now() - new Date(st.pairingCodeAt).getTime()) / 1000)) : null,
            rateLimited: !!st.rateLimited,
            rateLimitedUntil: st.rateLimitedUntil || null,
            connectedNumber: st.connectedNumber ? '\u2022\u2022\u2022\u2022' + String(st.connectedNumber).split('@')[0].replace(/\D/g,'').slice(-4) : null, // masked
            connectedAt: st.connectedAt || null,
            lastStatusCode: st.lastStatusCode ?? null,
            updatedAt: st.updatedAt || null,
            botName: 'Lux Krypt Md',
            version: '1.0.0',
            prefix: (() => { try { const m = /^BOT_PREFIX=(.*)$/m.exec(fs.readFileSync(ENV_FILE, 'utf8')); return (m && m[1].trim()) || '.'; } catch { return '.'; } })(),
            node: process.version,
            platform: os.type() + ' ' + os.arch(),
            memory: mem,
            uptimeSec: pids.length ? Math.floor(process.uptime()) : 0,
            serverTime: new Date().toISOString(),
        });
    }

    if (pathname === '/api/pair' && req.method === 'POST') {
        // PUBLIC multi-user pairing entry — creates an INDEPENDENT WhatsApp
        // session for the requesting number. Never touches the owner's bot,
        // session dir, .env or global status. Rate-limited per IP.
        const ip = clientIp(req);
        const now = Date.now();
        const rec = pairAttempts.get(ip) || { count: 0, first: now };
        if (now - rec.first > 60 * 60 * 1000) { rec.count = 0; rec.first = now; }
        rec.count++;
        pairAttempts.set(ip, rec);
        if (rec.count > 8) return send(res, 429, { error: 'Too many pairing requests from this address. Try again later.' });
        const number = String((body && body.number) || '').replace(/\D/g, '');
        if (number.length < 7 || number.length > 15) return send(res, 400, { error: 'Enter a valid WhatsApp number in international format, digits only (e.g. 2348012345678).' });

        // OWNER RE-PAIR: if the submitted number is the primary owner number and the
        // owner bot is not connected, drive the OWNER session's pairing cycle —
        // a fresh pairing-click restarts the owner socket, which (after the 401
        // auto-archive fix) requests a code that appears in bot-status.json.
        const ownerNumber = (process.env.PAIRING_NUMBER || '').replace(/\D/g, '');
        if (ownerNumber && number === ownerNumber) {
            let st2 = {};
            try { st2 = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'data', 'bot-status.json'), 'utf8')) || {}; } catch { /* fresh deploy — no status yet */ }
            if (st2.status === 'connected') return send(res, 200, { ok: true, status: 'connected', message: 'The owner bot is already connected.' });
            // If a LIVE code already exists (<50s old), return it instantly —
            // restarting the child would kill the pending pairing for nothing.
            if (st2.status === 'pairing' && st2.pairingCode && st2.pairingCodeAt && (Date.now() - new Date(st2.pairingCodeAt).getTime()) < 50000) {
                return send(res, 200, { ok: true, status: 'awaiting_pairing', pairingCode: st2.pairingCode, codeExpiresInSeconds: Math.max(0, 60 - Math.floor((Date.now() - new Date(st2.pairingCodeAt).getTime()) / 1000)), message: 'A fresh code is already active — enter it now (it is shown on the homepage).' });
            }
            // WhatsApp rate-limit guard: don't restart the child if 4+ code requests
            // happened in 15 min — WhatsApp 429s them and no code can be generated.
            let recent = [];
            try { recent = (JSON.parse(fs.readFileSync(path.join(APP_DIR, 'data', 'pairing-requests.json'), 'utf8')).times || []).filter(t => Date.now() - t < 15 * 60 * 1000); } catch {}
            if (recent.length >= 4) return send(res, 429, { error: 'WhatsApp is rate-limiting pairing codes (too many requests). Try again in ~10 minutes.', rateLimited: true, rateLimitedUntil: new Date(recent[recent.length - 4] + 15 * 60 * 1000).toISOString() });
            try { fs.writeFileSync(path.join(APP_DIR, 'data', 'pairing-click.json'), JSON.stringify({ ts: Date.now() })); } catch {}
            // Restart ONLY the owner bot child (supervisor respawns it instantly).
            // Primary: botPids from bot-status.json. Fallback: match the child
            // process (node index.js without --user-session) via pgrep.
            const { execSync } = require('child_process');
            try {
                let pids = [];
                try {
                    const st3 = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'data', 'bot-status.json'), 'utf8')) || {};
                    pids = (st3.botPids || []).map(p => parseInt(p, 10)).filter(Number.isFinite);
                } catch {}
                if (!pids.length) {
                    try {
                        pids = execSync("pgrep -f 'node index.js' | head -5", { timeout: 5000 })
                            .toString().trim().split('\n').map(Number).filter(Number.isFinite)
                            .filter(pid => { try { return !fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('--user-session'); } catch { return false; } });
                    } catch {}
                }
                for (const p of pids) { try { process.kill(p, 'SIGTERM'); } catch {} }
                // Baileys cleanup can take ~2s on SIGTERM — escalate to SIGKILL
                // after 300ms so the fresh code meets the 5s display target
                // (creds are saved on every code issuance, nothing is lost).
                setTimeout(() => { for (const p of pids) { try { process.kill(p, 'SIGKILL'); } catch {} } }, 300);
                // Clear any stale code immediately so the UI can never show an
                // expired code while the fresh one is being generated.
                try { st2.pairingCode = null; st2.pairingCodeAt = null; st2.status = 'connecting'; fs.writeFileSync(path.join(APP_DIR, 'data', 'bot-status.json'), JSON.stringify(st2)); } catch {}
            } catch {}
            return send(res, 200, { ok: true, status: 'connecting', message: 'Owner bot re-pairing started. A fresh pairing code will appear on the homepage within ~5 seconds — enter it in WhatsApp → Linked Devices → Link with phone number.' });
        }
        const id = userSessions.sessionIdForNumber(number);
        // Per-session access token: returned ONCE to the requesting user, stored
        // only as a hash. Required for /code, /logout and for reading the code.
        const token = crypto.randomBytes(32).toString('hex');
        const st = userSessions.readSessionStatus(id);
        // Same number already authenticated → return its live session directly.
        // NO token is (re)issued here: issuing tokens to anyone who types a
        // connected number would let them hijack the real owner's session.
        if (st && st.status === 'connected' && userSessions.isAlive(id)) {
            return send(res, 200, { ok: true, sessionId: id, status: 'connected', tokenIssued: false, message: 'This number is already connected.' });
        }
        try {
            // One click = one pairing request: this session's own click flag.
            fs.writeFileSync(path.join(APP_DIR, 'data', `pairing-click-${id}.json`), JSON.stringify({ ts: Date.now() }));
        } catch {}
        // Creation time — used by stale-session cleanup so an abandoned session
        // frees its slot even while its process touches updatedAt.
        try {
            const stRec = userSessions.readSessionStatus(id) || {};
            if (!stRec.startedAt) userSessions.writeSessionStatus(id, { startedAt: new Date().toISOString() });
        } catch {}
        // Fresh request window for this session's own rate-limit counter.
        try {
            fs.writeFileSync(path.join(APP_DIR, 'data', `pairing-requests-${id}.json`), JSON.stringify({ times: [] }, null, 2));
        } catch {}
        const started = userSessions.startSession(id, number, token);
        if (!started) return send(res, 503, { error: 'Server session limit reached — try again later.' });
        return send(res, 200, {
            ok: true,
            sessionId: id,
            token,
            status: 'connecting',
            message: 'Your dedicated session is starting. A pairing code will appear here within ~5 seconds.',
        });
    }

    // ── Per-user session status (public, keyed by the REQUESTER's session id) ──
    if (pathname.startsWith('/api/session/') && req.method === 'GET') {
        const id = decodeURIComponent(pathname.split('/')[3] || '');
        if (!/^u[0-9a-f]{10}$/.test(id)) return send(res, 400, { error: 'Invalid session id' });
        const token = parsedUrl.searchParams.get('token') || '';
        return send(res, 200, userSessions.publicSessionState(id, token));
    }

    // Request a fresh pairing code for an existing session (new click).
    // Token-gated: only the caller bound to this session at pair time may
    // restart its process or read a live code.
    if (pathname.startsWith('/api/session/') && pathname.endsWith('/code') && req.method === 'POST') {
        const id = decodeURIComponent(pathname.split('/')[3] || '');
        if (!/^u[0-9a-f]{10}$/.test(id)) return send(res, 400, { error: 'Invalid session id' });
        if (!userSessions.verifyToken(id, (body && body.token) || parsedUrl.searchParams.get('token') || '')) {
            return send(res, 403, { error: 'Not authorized for this session.' });
        }
        const st = userSessions.readSessionStatus(id);
        const number = (st && st.pairingNumber) || '';
        if (!number) return send(res, 404, { error: 'Unknown session — request a new pairing code from the start.' });
        // If a LIVE code already exists (<50s old), return it — restarting would
        // kill the pending pairing the user may be about to enter on their phone.
        // NOTE: check the RAW status here (publicSessionState nulls the code for
        // unauthenticated internal calls, which made this branch unreachable and
        // caused every re-click to kill a pending pairing).
        let cur = {};
        try { cur = userSessions.readSessionStatus(id) || {}; } catch {}
        const curCodeAge = cur.pairingCodeAt ? Date.now() - new Date(cur.pairingCodeAt).getTime() : Infinity;
        if (cur.pairingCode && curCodeAge < 50000) {
            return send(res, 200, { ok: true, status: 'awaiting_pairing', pairingCode: cur.pairingCode, codeExpiresInSeconds: Math.max(0, 60 - Math.floor(curCodeAge / 1000)) });
        }
        // Stale code — clear it NOW so the UI shows "generating" instead of a dead code.
        try {
            userSessions.writeSessionStatus(id, { pairingCode: null, pairingCodeAt: null, status: 'connecting' });
        } catch {}
        try { fs.writeFileSync(path.join(APP_DIR, 'data', `pairing-click-${id}.json`), JSON.stringify({ ts: Date.now() })); } catch {}
        try { fs.writeFileSync(path.join(APP_DIR, 'data', `pairing-requests-${id}.json`), JSON.stringify({ times: [] }, null, 2)); } catch {}
        // A fresh code needs a fresh socket — restart ONLY this session's process.
        // 300ms (not 1500ms): the fresh code must meet the 5s display target and
        // the old child's socket release does not block the new one.
        userSessions.stopSession(id);
        setTimeout(() => userSessions.startSession(id, number), 300);
        return send(res, 200, { ok: true, status: 'connecting' });
    }

    // Logout ONE user session — scoped strictly to its own id; other users,
    // and the bot owner's session, are never touched. Token-gated: knowing
    // a phone number is NOT enough to destroy someone else's session.
    if (pathname.startsWith('/api/session/') && pathname.endsWith('/logout') && req.method === 'POST') {
        const id = decodeURIComponent(pathname.split('/')[3] || '');
        if (!/^u[0-9a-f]{10}$/.test(id)) return send(res, 400, { error: 'Invalid session id' });
        if (!userSessions.verifyToken(id, (body && body.token) || parsedUrl.searchParams.get('token') || '')) {
            return send(res, 403, { error: 'Not authorized for this session.' });
        }
        userSessions.stopSession(id, { wipe: true });
        return send(res, 200, { ok: true, status: 'not_connected' });
    }

    if (!checkAuth(req)) return send(res, 401, { error: 'Unauthorized' });

    if (pathname === '/api/logout') {
        const m = /lk_session=([^;]+)/.exec(req.headers.cookie || '');
        if (m) { sessions.delete(m[1]); persistSessions(); }
        res.setHeader('Set-Cookie', 'lk_session=; HttpOnly; Path=/; Max-Age=0');
        return send(res, 200, { ok: true });
    }

    if (pathname === '/api/logs' && req.method === 'GET') {
        const n = Math.min(parseInt(new URL(req.url, 'http://x').searchParams.get('n') || '300', 10) || 300, 2000);
        const logs = tailFile(LOG_FILE, n);
        // Scrub anything that looks like credentials/base64 session blobs
        const scrubbed = logs.replace(/SESSION_ID\s*=\s*\S+/g, 'SESSION_ID=[redacted]');
        return send(res, 200, { logs: scrubbed });
    }

    if (pathname === '/api/power' && req.method === 'POST') {
        const action = body && body.action;
        const map = { start: 'start', stop: 'stop', restart: 'restart', reconnect: 'restart' };
        if (!map[action]) return send(res, 400, { error: 'action must be start|stop|restart|reconnect' });
        if (action === 'start' && (await botProcessAlive()).length) return send(res, 200, { ok: true, note: 'Bot already running' });
        if (action === 'stop' && !(await botProcessAlive()).length && !(await supervisorAlive())) return send(res, 200, { ok: true, note: 'Already stopped' });
        await runDeploy([map[action]]);
        return send(res, 200, { ok: true, action });
    }

    // (public /api/pair handled above the auth gate)

    if (pathname === '/api/unpair' && req.method === 'POST') {
        // Admin action: disconnect ALL user sessions (owner bot session untouched).
        userSessions.stopAll();
        return send(res, 200, { ok: true, note: 'All user sessions stopped. The bot owner session is unaffected.' });
    }

    if (pathname === '/api/sessions' && req.method === 'GET') {
        // AUTHENTICATED ADMIN ONLY — full numbers, real profile names.
        // The public /api/session/:id endpoint returns masked data only.
        const list = userSessions.listSessionIds().map(id => userSessions.adminSessionState(id));
        return send(res, 200, { sessions: list, max: userSessions.MAX_USER_SESSIONS });
    }

    if (pathname === '/api/settings' && req.method === 'GET') {
        // Never return secrets
        let owners = [];
        try { owners = JSON.parse(fs.readFileSync(path.join(APP_DIR, 'data', 'owner.json'), 'utf8')); } catch {}
        return send(res, 200, {
            botName: 'Lux Krypt Md',
            version: '1.0.0',
            ownerNumbers: Array.isArray(owners) ? owners : [],
            autoUpdate: (() => { try { return JSON.parse(fs.readFileSync(path.join(APP_DIR, 'data', 'autoupdate.json'), 'utf8')); } catch { return { enabled: false }; } })(),
            hasGithubToken: !!(process.env.GITHUB_TOKEN),
            pairingConfigured: /^(0|[1-9]\d{5,14})$/.test((process.env.PAIRING_NUMBER || '').replace(/\D/g, '')),
        });
    }

    if (pathname === '/api/settings' && req.method === 'POST') {
        if (!body) return send(res, 400, { error: 'Missing body' });
        if (Array.isArray(body.ownerNumbers)) {
            const cleaned = [...new Set(body.ownerNumbers.map(n => String(n).replace(/\D/g, '')).filter(n => n.length >= 7))];
            fs.writeFileSync(path.join(APP_DIR, 'data', 'owner.json'), JSON.stringify(cleaned, null, 2));
        }
        if (body.autoUpdate && typeof body.autoUpdate.enabled === 'boolean') {
            fs.writeFileSync(path.join(APP_DIR, 'data', 'autoupdate.json'), JSON.stringify({ enabled: body.autoUpdate.enabled, intervalSec: 3600 }, null, 2));
        }
        // Restart so the bot picks up new owner config
        await runDeploy(['restart']);
        return send(res, 200, { ok: true });
    }

    if (pathname === '/api/admin/commands' && req.method === 'GET') {
        // Full command browser: registry + disabled state + admin overrides
        let commands = [];
        try {
            delete require.cache[require.resolve(path.join(APP_DIR, 'lib', 'categories.js'))];
            const { CATEGORIES } = require(path.join(APP_DIR, 'lib', 'categories.js'));
            const { readOverrides } = require(path.join(APP_DIR, 'lib', 'commandRegistry'));
            const ov = readOverrides();
            const set = new Set();
            for (const cat of CATEGORIES) {
                for (const c of (cat.cmds || [])) {
                    const name = String(c).replace(/^[^a-z0-9]/i, '').trim();
                    if (name && !name.includes(' ')) set.add(name);
                }
            }
            commands = [...set].sort().map(name => ({
                name,
                category: (CATEGORIES.find(cat => (cat.cmds || []).some(c => String(c).replace(/^\.?/, '').trim() === name)) || {}).title || '—',
                disabled: false,
                alias: (ov[name] && ov[name].alias) || null,
                description: (ov[name] && ov[name].description) || null,
            }));
        } catch (e) { return send(res, 500, { error: e.message }); }
        const disabled = new Set(require(path.join(APP_DIR, 'lib', 'commandToggle')).getDisabled());
        for (const c of commands) if (disabled.has(c.name)) c.disabled = true;
        return send(res, 200, { commands, disabled: [...disabled] });
    }

    if (pathname === '/api/admin/commands' && req.method === 'POST') {
        const { disabled } = body || {};
        if (!Array.isArray(disabled)) return send(res, 400, { error: 'disabled must be an array' });
        const saved = require(path.join(APP_DIR, 'lib', 'commandToggle')).setDisabled(disabled);
        return send(res, 200, { ok: true, disabled: saved });
    }

    if (pathname === '/api/admin/settings' && req.method === 'POST') {
        if (!body) return send(res, 400, { error: 'Missing body' });
        if (body.prefix !== undefined) {
            const p = String(body.prefix).trim();
            if (!/^[.,!#~$*?;:+=-]{1,3}$/.test(p)) return send(res, 400, { error: 'Prefix must be 1-3 safe characters like . ! # ~' });
            setEnvVar('BOT_PREFIX', p);
        }
        if (body.botOwner !== undefined) {
            const o = String(body.botOwner).trim().slice(0, 40);
            if (!o) return send(res, 400, { error: 'Owner name cannot be empty' });
            setEnvVar('BOT_OWNER', o);
        }
        if (body.botPackname !== undefined) {
            const o = String(body.botPackname).trim().slice(0, 40);
            if (!o) return send(res, 400, { error: 'Packname cannot be empty' });
            setEnvVar('BOT_PACKNAME', o);
        }
        // Restart the bot so the new settings load
        await runDeploy(['restart']);
        return send(res, 200, { ok: true, note: 'Saved — bot restarting with new settings' });
    }

    if (pathname === '/api/admin/settings' && req.method === 'GET') {
        const cfg = {};
        for (const line of fs.readFileSync(ENV_FILE, 'utf8').split('\n')) {
            const m = /^([A-Z_]+)=(.*)$/.exec(line.trim());
            if (m) cfg[m[1]] = m[2];
        }
        return send(res, 200, {
            prefix: cfg.BOT_PREFIX || '.',
            botOwner: cfg.BOT_OWNER || 'Lux Krypt Md',
            botPackname: cfg.BOT_PACKNAME || 'Frannzi Lux DA Techmind',
            connectedNumber: readStatus().connectedNumber || null,
            status: readStatus().status || null,
        });
    }

    if (pathname === '/api/admin/commands/override' && req.method === 'POST') {
        if (!body || !body.name) return send(res, 400, { error: 'name required' });
        try {
            const { setOverride, readOverrides } = require(path.join(APP_DIR, 'lib', 'commandRegistry'));
            setOverride(body.name, { alias: body.alias, description: body.description });
            return send(res, 200, { ok: true, overrides: readOverrides() });
        } catch (e) { return send(res, 400, { error: e.message }); }
    }

    if (pathname === '/api/users' && req.method === 'GET') {
        const readJ = f => { try { return JSON.parse(fs.readFileSync(path.join(APP_DIR, 'data', f), 'utf8')); } catch { return {}; } };
        const us = readJ('user-settings.json');
        const premium = readJ('premium.json');
        const banned = readJ('banned.json');
        const isBanned = jid => Array.isArray(banned) ? banned.includes(jid) : !!(banned && banned[jid]);
        const users = Object.entries(us).map(([jid, prefs]) => ({
            jid,
            prefs: prefs && typeof prefs === 'object' ? prefs : {},
            premium: !!(premium && (premium[jid] || (Array.isArray(premium) && premium.includes(jid)))),
            banned: isBanned(jid),
        })).sort((a, b) => a.jid.localeCompare(b.jid));
        return send(res, 200, { users });
    }

    if (pathname === '/api/admin/users' && req.method === 'POST') {
        if (!body || !body.jid) return send(res, 400, { error: 'jid required' });
        const { dropOverride, set } = require(path.join(APP_DIR, 'lib', 'user-settings'));
        const jid = String(body.jid);
        if (body.action === 'reset') {
            // reset all prefs for the user
            try {
                const file = path.join(APP_DIR, 'data', 'user-settings.json');
                const cur = JSON.parse(fs.readFileSync(file, 'utf8'));
                if (cur[jid]) { delete cur[jid]; fs.writeFileSync(file, JSON.stringify(cur, null, 2)); }
            } catch {}
            return send(res, 200, { ok: true });
        }
        if (body.key && typeof body.value === 'boolean') {
            set(jid, String(body.key), body.value);
            return send(res, 200, { ok: true });
        }
        return send(res, 400, { error: 'send action:"reset" or key + boolean value' });
    }

    if (pathname === '/api/errors' && req.method === 'GET') {
        const tail = tailFile(LOG_FILE, 2000);
        const lines = tail.split('\n').filter(l => /error|Error|ERROR|MODULE_NOT_FOUND|Uncaught|exception/i.test(l)).slice(-100);
        return send(res, 200, { errors: lines.join('\n') });
    }

    if (pathname === '/api/admin/features' && req.method === 'POST') {
        if (!body || !/^[a-zA-Z]+$/.test(body.key || '') || typeof body.value !== 'boolean') return send(res, 400, { error: 'key (letters only) and boolean value required' });
        const file = path.join(APP_DIR, 'data', body.key + '.json');
        if (!fs.existsSync(file)) return send(res, 400, { error: 'unknown feature: ' + body.key });
        fs.writeFileSync(file, JSON.stringify({ enabled: body.value }, null, 2));
        return send(res, 200, { ok: true });
    }

    return send(res, 404, { error: 'Not found' });
}

// ── Static files ─────────────────────────────────────────────────────────────
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };
function serveStatic(req, res, pathname) {
    if (pathname === '/logo.png' || pathname === '/favicon.ico') {
        return fs.readFile(path.join(APP_DIR, 'assets', 'logo.png'), (err, data) =>
            err ? send(res, 404, 'Not found', 'text/plain') : send(res, 200, data, 'image/png'));
    }
    let file = pathname === '/luxadmin' ? '/admin.html' : (pathname === '/' ? '/index.html' : pathname);
    file = path.normalize(file).replace(/^(\.\.[\/\\])+/, '');
    const full = path.join(PUBLIC_DIR, file);
    if (!full.startsWith(PUBLIC_DIR)) return send(res, 403, 'Forbidden', 'text/plain');
    fs.readFile(full, (err, data) => {
        if (err) {
            // SPA: unknown non-API GET → index.html
            if (!path.extname(file)) {
                return fs.readFile(path.join(PUBLIC_DIR, 'index.html'), (e2, d2) =>
                    e2 ? send(res, 404, 'Not found', 'text/plain') : send(res, 200, d2, 'text/html'));
            }
            return send(res, 404, 'Not found', 'text/plain');
        }
        send(res, 200, data, MIME[path.extname(full)] || 'application/octet-stream');
    });
}

// ── Server ───────────────────────────────────────────────────────────────────
const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 1e6) req.destroy(); });
    req.on('end', async () => {
        const url = new URL(req.url, 'http://x');
        let body = null;
        if (raw && (req.headers['content-type'] || '').includes('json')) {
            try { body = JSON.parse(raw); } catch {}
        }
        try {
            if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url.pathname, body);
            return serveStatic(req, res, url.pathname);
        } catch (e) {
            console.error('[dashboard]', e);
            send(res, 500, { error: 'Internal error' });
        }
    });
});

// ── Live log WebSocket ───────────────────────────────────────────────────────
const wss = new WebSocket.Server({ noServer: true });
server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname !== '/ws' || !checkAuth(req)) { socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n'); socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, ws => {
        ws.isAlive = true;
        // Send last 100 lines then stream appends
        ws.send(JSON.stringify({ type: 'logs', logs: tailFile(LOG_FILE, 100) }));
        ws.on('pong', () => { ws.isAlive = true; });
    });
});
// Log tailer: poll for file growth, broadcast deltas
let lastSize = fs.existsSync(LOG_FILE) ? fs.statSync(LOG_FILE).size : 0;
setInterval(() => {
    let size = 0;
    try { size = fs.statSync(LOG_FILE).size; } catch {}
    let delta = '';
    if (size > lastSize) {
        const fd = fs.openSync(LOG_FILE, 'r');
        const buf = Buffer.alloc(size - lastSize);
        fs.readSync(fd, buf, 0, buf.length, lastSize);
        fs.closeSync(fd);
        delta = buf.toString('utf8').replace(/SESSION_ID\s*=\s*\S+/g, 'SESSION_ID=[redacted]');
    } else if (size < lastSize) {
        delta = tailFile(LOG_FILE, 100); // rotated/truncated
    }
    lastSize = size;
    if (delta || true) {
        const msg = JSON.stringify({ type: 'logs', logs: delta });
        for (const ws of wss.clients) {
            if (ws.readyState === WebSocket.OPEN) ws.send(msg);
        }
    }
}, 1000);
// Ping/pong keepalive
setInterval(() => {
    for (const ws of wss.clients) {
        if (!ws.isAlive) { ws.terminate(); continue; }
        ws.isAlive = false;
        ws.ping();
    }
}, 30000);

server.listen(PORT, () => {
    console.log(`[dashboard] Lux Krypt Md dashboard on http://0.0.0.0:${PORT}`);
    // Restore already-authenticated user sessions after a dashboard restart.
    userSessions.restorePersistedSessions();
});
// Stale-session cleanup: every 30 min, drop unregistered sessions idle > 6 h.
setInterval(() => userSessions.cleanupStaleSessions(), 30 * 60 * 1000).unref?.();
