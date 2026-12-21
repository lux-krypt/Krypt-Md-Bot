'use strict';
/**
 * Lux Krypt Md — multi-user WhatsApp session manager (dashboard-side).
 *
 * Every pairing user gets an INDEPENDENT session:
 *   • own Baileys process      — `node index.js --user-session <id>`
 *   • own credentials folder   — sessions/<id>/ (never the owner's session/)
 *   • own status file          — data/user-sessions/<id>.json
 *   • own pairing rate-limit   — data/pairing-requests-<id>.json
 *   • own click flag           — data/pairing-click-<id>.json
 *
 * "Connected" for a user means THAT user's process reported
 * connection=open AND creds.registered===true — never the owner bot's state.
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const APP_DIR = path.join(__dirname, '..');
const USER_STATUS_DIR = path.join(APP_DIR, 'data', 'user-sessions');
const SESSIONS_ROOT = path.join(APP_DIR, 'sessions');
const MAX_USER_SESSIONS = parseInt(process.env.MAX_USER_SESSIONS || '8', 10);
const LOG_DIR = path.join(APP_DIR, 'data', 'user-sessions', 'logs');

fs.mkdirSync(USER_STATUS_DIR, { recursive: true });
fs.mkdirSync(LOG_DIR, { recursive: true });

/** children: sessionId -> child process */
const children = new Map();
const restartCounts = new Map(); // sessionId -> count in current hour

/** sha256 of a session access token (we never store the raw token). */
function hashToken(token) {
    return crypto.createHash('sha256').update(String(token)).digest('hex');
}

/** Verify a caller-supplied session token against the stored hash. */
function verifyToken(id, token) {
    if (!token) return false;
    const st = readSessionStatus(id);
    if (!st || !st.authTokenHash) return false;
    const a = Buffer.from(hashToken(token));
    const b = Buffer.from(st.authTokenHash);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function sessionIdForNumber(number) {
    return 'u' + crypto.createHash('sha256').update(String(number)).digest('hex').slice(0, 10);
}

function statusPath(id) {
    return path.join(USER_STATUS_DIR, id.replace(/[^a-zA-Z0-9_-]/g, '') + '.json');
}

function readSessionStatus(id) {
    try { return JSON.parse(fs.readFileSync(statusPath(id), 'utf8')); } catch { return null; }
}

function writeSessionStatus(id, patch) {
    try {
        const p = statusPath(id);
        let cur = {};
        try { cur = JSON.parse(fs.readFileSync(p, 'utf8')); } catch {}
        cur = { ...cur, ...patch, sessionId: id, updatedAt: new Date().toISOString() };
        fs.writeFileSync(p, JSON.stringify(cur, null, 2), { mode: 0o600 });
    } catch {}
}

function listSessionIds() {
    try {
        return fs.readdirSync(USER_STATUS_DIR)
            .filter(f => f.endsWith('.json'))
            // ONLY real session records (u + 10 hex). Excludes per-session
            // message stores (<id>-store.json) so cleanup never treats them
            // as sessions or wipes a user's view-once history.
            .filter(f => /^u[0-9a-f]{10}\.json$/.test(f))
            .map(f => f.replace(/\.json$/, ''));
    } catch { return []; }
}

const PID_DIR = path.join(APP_DIR, 'tmp');
function pidFileFor(id) { return path.join(PID_DIR, `bot-user-${id.replace(/[^a-zA-Z0-9_-]/g, '')}.pid`); }
function writePidFile(id, pid) { try { fs.writeFileSync(pidFileFor(id), String(pid)); } catch {} }
function clearPidFile(id) { try { fs.unlinkSync(pidFileFor(id)); } catch {} }
function pidAlive(id) {
    try {
        const pid = parseInt(fs.readFileSync(pidFileFor(id), 'utf8').trim(), 10);
        if (!Number.isFinite(pid) || pid <= 0) return false;
        process.kill(pid, 0); // throws if the process is gone
        return true;
    } catch { return false; }
}

function isAlive(id) {
    const child = children.get(id);
    if (child && child.exitCode === null && !child.killed) return true;
    // Survives dashboard restarts: the child process is still running even
    // when this manager has no in-memory handle for it (restored sessions).
    return pidAlive(id);
}

function logFileFor(id) {
    return path.join(LOG_DIR, id + '.log');
}

/**
 * Start (or restart) the per-user bot process. Env carries ONLY this
 * session's identity; the child never touches the owner's .env/SESSION_ID.
 */
function startSession(id, number, token) {
    if (isAlive(id)) {
        if (token) writeSessionStatus(id, { authTokenHash: hashToken(token) });
        return true;
    }
    if (children.size >= MAX_USER_SESSIONS && !children.has(id)) {
        // reap dead entries first
        for (const [k, c] of children) if (c.exitCode !== null) children.delete(k);
        if (children.size >= MAX_USER_SESSIONS) {
            console.error(`[user-sessions] Cap reached (${MAX_USER_SESSIONS}) — refusing session ${id}`);
            writeSessionStatus(id, { status: 'error', error: 'Server session limit reached. Try again later.' });
            return false;
        }
    }
    const cleanId = id.replace(/[^a-zA-Z0-9_-]/g, '');
    // Session folder is credential material — owner-only access.
    try {
        const dir = path.join(SESSIONS_ROOT, cleanId);
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        fs.chmodSync(dir, 0o700);
    } catch {}
    // Strip secrets the user-session child has no business carrying.
    const childEnv = { ...process.env };
    for (const k of ['DASHBOARD_ADMIN_HASH', 'GITHUB_TOKEN', 'GIPHY_API_KEY', 'SESSION_ID']) delete childEnv[k];
    const child = spawn(process.execPath, [path.join(APP_DIR, 'index.js'), '--user-session', cleanId], {
        cwd: APP_DIR,
        env: {
            ...childEnv,
            USER_SESSION_ID: cleanId,
            USER_SESSION_NUMBER: String(number).replace(/\D/g, ''),
            USER_SESSION_DIR: path.join('sessions', cleanId),
        },
        stdio: ['ignore', fs.openSync(logFileFor(cleanId), 'a'), fs.openSync(logFileFor(cleanId), 'a')],
    });
    children.set(id, child);
    writePidFile(id, child.pid);
    // Bind the session access token (hashed) — required for /code and /logout.
    if (token) writeSessionStatus(id, { authTokenHash: hashToken(token) });
    // Never let a DEAD code from a previous cycle be displayed while the fresh
    // child is booting: if the recorded code is older than 50s, clear it and
    // show "connecting" until the new code lands (~2-3s).
    try {
        const pre = readSessionStatus(id) || {};
        const age = pre.pairingCodeAt ? Date.now() - new Date(pre.pairingCodeAt).getTime() : Infinity;
        if (pre.pairingCode && age > 50000) {
            writeSessionStatus(id, { pairingCode: null, pairingCodeAt: null, status: 'connecting' });
        } else if (pre.status !== 'connected') {
            writeSessionStatus(id, { status: 'connecting' });
        }
    } catch {}
    child.on('exit', (code) => {
        console.log(`[user-sessions] session ${id} exited (code ${code})`);
        clearPidFile(id);
        // Auto-respawn registered sessions so connected users keep their bot
        // (bounded: max 5 respawns/hour/session to avoid crash loops).
        const st = readSessionStatus(id);
        const now = Date.now();
        const rc = restartCounts.get(id) || { n: 0, first: now };
        if (now - rc.first > 60 * 60 * 1000) { rc.n = 0; rc.first = now; }
        if (st && st.status === 'connected' && rc.n < 5 && children.get(id) === child) {
            rc.n++; restartCounts.set(id, rc);
            writeSessionStatus(id, { status: 'disconnected', lastExitCode: code });
            setTimeout(() => startSession(id, st.pairingNumber || number || ''), 5000);
        } else if (children.get(id) === child) {
            if (st && st.status === 'connected') writeSessionStatus(id, { status: 'disconnected' });
        }
    });
    return true;
}

function stopSession(id, { wipe = false } = {}) {
    const child = children.get(id);
    if (child && child.exitCode === null) {
        try { child.kill('SIGTERM'); } catch {}
        // force-kill after 5s if it lingers
        setTimeout(() => { try { if (child.exitCode === null) child.kill('SIGKILL'); } catch {} }, 5000);
    }
    // A restored session (dashboard restarted) has no child handle — kill it
    // by the pid we recorded at spawn so stop/withdraw actually stops it.
    else if (pidAlive(id)) {
        try { process.kill(parseInt(fs.readFileSync(pidFileFor(id), 'utf8').trim(), 10), 'SIGTERM'); } catch {}
    }
    children.delete(id);
    clearPidFile(id);
    restartCounts.delete(id);
    if (wipe) {
        const cleanId = id.replace(/[^a-zA-Z0-9_-]/g, '');
        for (const f of [statusPath(id),
            path.join(APP_DIR, 'data', `pairing-click-${cleanId}.json`),
            path.join(APP_DIR, 'data', `pairing-requests-${cleanId}.json`)]) {
            try { fs.rmSync(f, { force: true }); } catch {}
        }
        try { fs.rmSync(path.join(SESSIONS_ROOT, cleanId), { recursive: true, force: true }); } catch {}
    }
}

function stopAll() {
    for (const id of [...children.keys()]) stopSession(id);
}

/**
 * Restore sessions that were already authenticated before a dashboard restart.
 * Unregistered sessions are NOT auto-started (no code request without a click).
 */
function restorePersistedSessions() {
    let restored = 0;
    for (const id of listSessionIds()) {
        const st = readSessionStatus(id);
        const num = (st && st.pairingNumber) || '';
        if (st && st.status === 'connected' && num && !isAlive(id) && restored < MAX_USER_SESSIONS) {
            startSession(id, num);
            restored++;
        }
    }
    if (restored) console.log(`[user-sessions] restored ${restored} connected user session(s)`);
}

/**
 * Derive the PUBLIC status for one session id. Every field comes from that
 * session's own status file + its own creds — never from the global bot.
 * The pairing code is returned ONLY to the caller holding the session token
 * (issued once at pair time) — knowing the phone number alone is not enough.
 */
function publicSessionState(id, token) {
    const st = readSessionStatus(id);
    const cleanId = id.replace(/[^a-zA-Z0-9_-]/g, '');
    const authed = verifyToken(id, token);
    const credsRegistered = (() => {
        try {
            return JSON.parse(fs.readFileSync(path.join(SESSIONS_ROOT, cleanId, 'creds.json'), 'utf8')).registered === true;
        } catch { return false; }
    })();
    const alive = isAlive(id);
    if (!st && !credsRegistered) return { status: 'not_connected', sessionId: id, processAlive: false, connectedNumber: null, pairingCode: null };

    let status = 'not_connected';
    if (st) status = st.status || 'not_connected';
    // Trust chain: "connected" ONLY if this session's own process says open
    // AND its own creds are registered. Otherwise fall back to accurate states.
    if (status === 'connected' && (!alive || !credsRegistered)) status = 'disconnected';
    if (status === 'connecting' && !alive) status = 'not_connected';
    if (status === 'pairing') status = 'awaiting_pairing';

    const codeAgeSec = st && st.pairingCodeAt ? Math.floor((Date.now() - new Date(st.pairingCodeAt).getTime()) / 1000) : null;
    const codeLive = status === 'awaiting_pairing' && st.pairingCode && codeAgeSec !== null && codeAgeSec < 60;
    return {
        sessionId: id,
        status: codeLive ? 'awaiting_pairing' : (status === 'awaiting_pairing' && !codeLive ? 'connecting' : status),
        authed,
        processAlive: alive,
        credsRegistered,
        pairingCode: codeLive && authed ? st.pairingCode : null,
        codeExpiresInSeconds: codeLive && authed ? Math.max(0, 60 - codeAgeSec) : null,
        pairingNumber: st && st.pairingNumber ? '••••' + String(st.pairingNumber).slice(-4) : null,
        connectedNumber: status === 'connected' && st.connectedNumber
            ? '••••' + String(st.connectedNumber).split('@')[0].replace(/\D/g, '').slice(-4) : null,
        connectedAt: status === 'connected' ? (st.connectedAt || null) : null,
        error: st && st.status === 'error' ? (st.error || 'Session error') : null,
        updatedAt: st ? st.updatedAt : null,
        serverTime: new Date().toISOString(),
    };
}

/**
 * Delete unregistered sessions that never completed pairing, 2 hours after
 * they were CREATED. Staleness is measured from the session's start time —
 * NOT updatedAt — because an expired-pairing session keeps touching its
 * status file every few seconds and would otherwise hold its slot forever.
 */
function cleanupStaleSessions() {
    const STALE_MS = 2 * 60 * 60 * 1000;
    for (const id of listSessionIds()) {
        const st = readSessionStatus(id);
        if (!st) continue;
        if (st.status === 'connected') continue;
        const started = st.startedAt ? new Date(st.startedAt).getTime()
            : (st.updatedAt ? new Date(st.updatedAt).getTime() : 0);
        const ts = started ? Date.now() - started : Infinity;
        const cleanId = id.replace(/[^a-zA-Z0-9_-]/g, '');
        const hasCreds = (() => { try { return fs.existsSync(path.join(SESSIONS_ROOT, cleanId, 'creds.json')); } catch { return false; } })();
        const registered = (() => { try { return JSON.parse(fs.readFileSync(path.join(SESSIONS_ROOT, cleanId, 'creds.json'), 'utf8')).registered === true; } catch { return false; } })();
        if (ts > STALE_MS && !registered) {
            console.log(`[user-sessions] cleaning stale unregistered session ${id}`);
            stopSession(id, { wipe: true });
        } else if (!hasCreds && ts > STALE_MS && !isAlive(id)) {
            stopSession(id, { wipe: true });
        }
    }
}

/**
 * Full detail for ONE session, for authenticated admin eyes only: real
 * WhatsApp profile name and FULL phone number. Never sent by public endpoints.
 */
function adminSessionState(id) {
    const pub = publicSessionState(id);
    const st = readSessionStatus(id) || {};
    return {
        ...pub,
        pairingNumberFull: st.pairingNumber || null,
        connectedNumberFull: st.connectedNumber ? String(st.connectedNumber).split('@')[0].replace(/\D/g, '') : null,
        profileName: st.connectedName || null,
        startedAt: st.startedAt || null,
        connectedAt: st.connectedAt || null,
    };
}

module.exports = {
    sessionIdForNumber,
    hashToken,
    verifyToken,
    startSession,
    stopSession,
    stopAll,
    restorePersistedSessions,
    cleanupStaleSessions,
    adminSessionState,
    publicSessionState,
    readSessionStatus,
    writeSessionStatus,
    listSessionIds,
    isAlive,
    MAX_USER_SESSIONS,
};
