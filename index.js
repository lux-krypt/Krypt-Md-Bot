// Start capturing console output into the in-memory log buffer ASAP
require('dotenv').config();
require('./lib/logger');
// Fresh-deploy bootstrap: config.js + data/owner.json (gitignored but required)
try { require('./scripts/ensure-config'); } catch (e) { console.error('ensure-config failed:', e.message); }

/**
 * Lux Krypt MdMD- A WhatsApp Bot
 * Copyright (c) 2024 Lux Krypt Md SHOP
 * 
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the MIT License.
 * 
 * Credits:
 * - Developed by Lux Krypt Md SHOP
 * - YouTube Channel: Lux Krypt Md
 * - GitHub: lux krypt md
 */
require('./settings')
const { Boom } = require('@hapi/boom')
const fs = require('fs')
const path = require('path')

// Re-apply .env values over EMPTY inherited vars. dotenv skips variables that
// already exist in the environment — even when they are empty strings — which
// previously let a stale exported `PAIRING_NUMBER=` shadow the real .env value.
try {
    for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split('\n')) {
        const m = /^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line.trim());
        if (m && process.env[m[1]] === '') process.env[m[1]] = m[2];
    }
} catch {}
const chalk = require('chalk')
const FileType = require('file-type')
const axios = require('axios')

// Initialize FFmpeg path for hosting servers & local environments
try {
    const getFfmpegPath = require('./lib/getFfmpeg');
    const ffmpegBin = getFfmpegPath();
    if (ffmpegBin && fs.existsSync(ffmpegBin)) {
        process.env.FFMPEG_PATH = ffmpegBin;
        try {
            const ff = require('fluent-ffmpeg');
            ff.setFfmpegPath(ffmpegBin);
        } catch {}
    }
} catch {}
const { handleMessages, handleGroupParticipantUpdate, handleStatus, handleVv2Reaction } = require('./main');
const PhoneNumber = require('awesome-phonenumber')
const { imageToWebp, videoToWebp, writeExifImg, writeExifVid } = require('./lib/exif')
const { smsg, isUrl, generateMessageTag, getBuffer, getSizeMedia, fetch, await, sleep, reSize } = require('./lib/myfunc')
const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    generateForwardMessageContent,
    prepareWAMessageMedia,
    generateWAMessageFromContent,
    downloadContentFromMessage,
    jidDecode,
    proto,
    jidNormalizedUser,
    makeCacheableSignalKeyStore,
    delay,
    Browsers
} = require("@whiskeysockets/baileys")
const NodeCache = require("node-cache")
// Using a lightweight persisted store instead of makeInMemoryStore (compat across versions)
const pino = require("pino")
const readline = require("readline")
const { parsePhoneNumber } = require("libphonenumber-js")
// PHONENUMBER_MCC — internal Baileys path changes between rc versions; use a safe fallback
let PHONENUMBER_MCC;
try {
    ({ PHONENUMBER_MCC } = require('@whiskeysockets/baileys/lib/Utils/generics'));
} catch {
    try {
        ({ PHONENUMBER_MCC } = require('@whiskeysockets/baileys/lib/Utils'));
    } catch {
        PHONENUMBER_MCC = {}; // graceful no-op if path changed in this rc version
    }
}
const { rmSync, existsSync } = require('fs')
const { join } = require('path')

// Import lightweight store
const store = require('./lib/lightweight_store')
const sessionRegistry = require('./lib/sessionRegistry')

// ── Self-restart duplicate guard ───────────────────────────────────────────────
// If the panel tries to restart after we self-spawned, this exits the duplicate.
const { writePid, isDuplicatePanelRestart } = require('./lib/selfRestart');
if (isDuplicatePanelRestart()) process.exit(0);
writePid(); // register our PID so future panel restarts can detect us

// Guard: only send the "connected" startup message once per process lifetime,
// not on every Baileys reconnect (connection drops and re-opens are normal).
const _startupMsgSentMap = new Map(); // sessionId → true

// Initialize store (path selection happens after USER_SESSION_ID is parsed)
const settings = require('./settings')
setInterval(() => store.writeToFile(), settings.storeWriteInterval || 10000)

// Memory optimization - Force garbage collection if available
setInterval(() => {
    if (global.gc) {
        global.gc()
        console.log('🧹 Garbage collection completed')
    }
}, 60_000) // every 1 minute

// Memory monitoring — only restart on a sustained heap spike, not a single RSS blip.
// RSS includes shared/cached pages that Node manages itself; heapUsed is the real
// application allocation. Two consecutive readings above the threshold are required
// to avoid restarting on a transient spike (e.g. during a large download).
let _highMemCount = 0;
setInterval(() => {
    const heapMB = process.memoryUsage().heapUsed / 1024 / 1024;
    if (heapMB > 380) {
        _highMemCount++;
        if (_highMemCount >= 2) {
            console.log(`⚠️ Heap sustained above 380 MB (${heapMB.toFixed(0)} MB) — restarting...`);
            process.exit(1);
        }
    } else {
        _highMemCount = 0; // reset on any normal reading
    }
}, 30_000);

// PAIRING_NUMBER = the number of whoever is pairing/running this bot instance.
// OWNER_NUMBER   = the developer's private number (never used for pairing).
// Only PAIRING_NUMBER identifies the account that owns this bot instance.
// OWNER_NUMBER is reserved for developer-only commands and is never a pairer.
let phoneNumber = (process.env.PAIRING_NUMBER || '').replace(/\D/g, '')
let owner = []
try { owner = JSON.parse(fs.readFileSync('./data/owner.json')) } catch { /* fresh deploy — no owner file yet */ }

global.botname = "Lux Krypt Md"
global.themeemoji = "•"
const pairingCode = !!phoneNumber || process.argv.includes("--pairing-code")
const useMobile = process.argv.includes("--mobile")

// Only create readline interface if we're in an interactive environment
const rl = process.stdin.isTTY ? readline.createInterface({ input: process.stdin, output: process.stdout }) : null
const question = (text) => {
    if (rl) {
        return new Promise((resolve) => rl.question(text, resolve))
    } else {
        // In non-interactive environments, never use the static owner contact
        // as the pairer. PAIRING_NUMBER/phoneNumber identifies this deployment.
        return Promise.resolve(phoneNumber)
    }
}

// ── Dashboard status publisher ────────────────────────────────────────────────
// Writes real bot state to data/bot-status.json for the web dashboard.
// Contains NO credentials — only connection state and pairing code.
//
// USER-SESSION MODE: `node index.js --user-session <id>` runs an independent
// per-user WhatsApp session (own creds dir, own pairing state, own status
// file data/user-sessions/<id>.json). User sessions NEVER touch the shared
// bot-status.json, the owner's session dir, or the owner's .env.
const USER_SESSION_ID = (() => {
    const i = process.argv.indexOf('--user-session');
    return i >= 0 ? String(process.argv[i + 1] || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) : '';
})();
const IS_USER_SESSION = !!USER_SESSION_ID;

// Initialize store — user-session children get their OWN store file so
// concurrent 10 s writes never clobber the owner's message history
// (shared-file overwrite destroyed stored view-once originals → .vv failures).
if (IS_USER_SESSION) {
    store.setStoreFile(path.join('data', 'user-sessions', USER_SESSION_ID + '-store.json'));
}
store.readFromFile()
setInterval(() => store.writeToFile(), settings.storeWriteInterval || 10000)

function writeDashboardStatus(patch) {
    try {
        const file = IS_USER_SESSION
            ? path.join(__dirname, 'data', 'user-sessions', USER_SESSION_ID + '.json')
            : path.join(__dirname, 'data', 'bot-status.json');
        fs.mkdirSync(path.dirname(file), { recursive: true });
        let cur = {};
        try { cur = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
        cur = { ...cur, ...patch, updatedAt: new Date().toISOString() };
        if ('pairingCode' in patch && patch.pairingCode) cur.pairingCodeAt = cur.updatedAt;
        if (IS_USER_SESSION) cur.sessionId = USER_SESSION_ID;
        fs.writeFileSync(file, JSON.stringify(cur, null, 2));
    } catch (e) { /* non-fatal */ }
}

// Auto-join function - MODIFIED
async function autoJoinCommunity(sock) {
    try {
        const autojoinPath = './data/autojoin.json';

        // Create config if not exists
        if (!fs.existsSync(autojoinPath)) {
            const defaultConfig = {
                enabled: true,
                channel: "120363422591784062@newsletter",
                welcomeMessage: ""
            };
            fs.writeFileSync(autojoinPath, JSON.stringify(defaultConfig, null, 2));
        }

        const config = JSON.parse(fs.readFileSync(autojoinPath, 'utf8'));
        if (!config.enabled) return;

        console.log(chalk.cyan('🤖 Auto-join feature enabled...'));

    } catch (error) {
        console.error('Auto-join error:', error);
    }
}

// ── Session helpers ──────────────────────────────────────────────────────────

/**
 * Restore a session's creds.json from a base64 env var.
 * @param {string} sessionDir  - relative path to session folder (e.g. 'session' or 'session/kaevra')
 * @param {string} envVarName  - name of the env var holding the base64 creds (default 'SESSION_ID')
 */
function restoreSessionFromEnv(sessionDir = 'session', envVarName = 'SESSION_ID') {
    const encoded = process.env[envVarName];
    if (!encoded) return;
    const dir      = path.join(process.cwd(), sessionDir);
    const credsFile = path.join(dir, 'creds.json');
    if (fs.existsSync(credsFile)) return; // already have session — don't overwrite
    try {
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        const decoded = Buffer.from(encoded, 'base64').toString('utf8');
        JSON.parse(decoded); // validate JSON before writing
        fs.writeFileSync(credsFile, decoded);
        console.log(`[session:${sessionDir}] Restored creds.json from $${envVarName}`);
    } catch (e) {
        console.error(`[session:${sessionDir}] Failed to restore from $${envVarName}:`, e.message);
    }
}

/**
 * Persist a session's creds.json back into a base64 env var in .env.
 * @param {string} sessionDir  - relative path to session folder
 * @param {string} envVarName  - env var name to write (default 'SESSION_ID')
 */
function saveSessionToEnv(sessionDir = 'session', envVarName = 'SESSION_ID') {
    try {
        const credsFile = path.join(process.cwd(), sessionDir, 'creds.json');
        if (!fs.existsSync(credsFile)) return;
        const encoded = Buffer.from(fs.readFileSync(credsFile, 'utf8')).toString('base64');
        const envPath = path.join(process.cwd(), '.env');
        let content = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
        const regex = new RegExp(`^${envVarName}=.*`, 'm');
        if (regex.test(content)) {
            content = content.replace(regex, `${envVarName}=${encoded}`);
        } else {
            content = content.trimEnd() + `\n${envVarName}=${encoded}\n`;
        }
        fs.writeFileSync(envPath, content);
    } catch (e) {
        // non-fatal — session folder is still the live source of truth
    }
}

async function startSession(config = {}) {
    // ── Per-session identity ──────────────────────────────────────────────────
    const sessionId      = config.id        || 'default';
    const sessionName    = config.name      || settings.sessionName || global.botname || 'Lux Krypt Md';
    const sessionDir     = config.sessionDir|| 'session';
    const sessionOwnerNum= (config.ownerNumber || '').replace(/\D/g, '')
        || (process.env.PAIRING_NUMBER || '').replace(/\D/g, '')  // re-read env at session start (not stale module scope)
        || phoneNumber;

    sessionRegistry.setConnecting(sessionId, sessionName);
    const sessionStartMs = Date.now();
    console.log(chalk.cyan(`[${sessionName}] Starting session (dir: ${sessionDir})…`));

    try {
        let { version, isLatest } = await require('./lib/baileysVersion').getVersion()
        // Ensure session dir exists (gitignored, so absent on fresh deploys)
        if (!fs.existsSync(sessionDir)) fs.mkdirSync(sessionDir, { recursive: true });
        // Restore creds from the configured env var (SESSION_ID for primary, BOT_N_SESSION for extras)
        const envSessionVar = config.envSessionVar || (sessionDir === 'session' ? 'SESSION_ID' : null);
        if (envSessionVar) restoreSessionFromEnv(sessionDir, envSessionVar);
        let { state, saveCreds } = await useMultiFileAuthState(sessionDir)

        // Pairing-code state machine for unregistered sessions.
        // Lifecycle: requestPairingCode → WhatsApp closes stream with 405 (EXPECTED) →
        // reconnect with the SAME creds (pending pairing stays valid server-side ~60s)
        // → user enters the code → connection opens. NEVER wipe creds.pairingCode
        // while a code is still fresh — that invalidates the pending pairing and
        // causes "Couldn't link device" on the phone.
        if (state.creds && state.creds.registered === false) {
            try {
                const credsFile = path.join(sessionDir, 'creds.json');
                const { BufferJSON } = require('@whiskeysockets/baileys');
                const raw = JSON.parse(fs.readFileSync(credsFile, 'utf8'), BufferJSON.reviver);
                const codeAge = raw._lkPairingCodeAt ? Date.now() - raw._lkPairingCodeAt : Infinity;
                // Server-side pending pairing stays claimable ~160s (WhatsApp closes the
                // stream with 408 after that), and a phone claim may arrive LATE — the
                // captured trace showed a claim at ~64s failing with "Invalid buffer"
                // because this sanitizer had already regenerated the ephemeral key that
                // the claim needed. So: keep the attempt (and the SAME ephemeral key)
                // for 180s, and never rotate the key mid-attempt.
                const pendingCodeValid = raw.pairingCode && codeAge < 180000;
                if (!pendingCodeValid && (raw.me || raw.pairingCode)) {
                    // Truly dead attempt — clear it so a fresh request can be made.
                    delete raw.me; delete raw.pairingCode; delete raw._lkPairingCodeAt;
                    fs.writeFileSync(credsFile, JSON.stringify(raw, BufferJSON.replacer));
                    console.log(chalk.yellow(`[${sessionName}] Cleared dead pairing attempt (code age ${Math.round(codeAge / 1000)}s).`));
                    const fresh = await useMultiFileAuthState(sessionDir);
                    state = fresh.state; saveCreds = fresh.saveCreds;
                }
            } catch (e) { console.error(`[${sessionName}] Creds sanitize failed:`, e.message); }
        }

        // Only write SESSION_ID to $env after a real successful connection —
        // never during initial pairing (where creds are partial/empty)
        let sessionConnected = false;
        const msgRetryCounterCache = new NodeCache()

        const sessionPairingCode = !!sessionOwnerNum || process.argv.includes("--pairing-code");

        const XeonBotInc = makeWASocket({
            version,
            logger: process.env.PAIR_TRACE
                ? pino({ level: 'trace' }, pino.destination({ dest: path.join(__dirname, 'pair-debug.log'), sync: true }))
                : pino({ level: 'silent' }),
            printQRInTerminal: !sessionPairingCode,
            // macOS/Chrome identity — WhatsApp 405s unregistered sockets using the old
            // ["Ubuntu","Chrome","20.0.04"] declaration, which breaks pairing-code flow
            // View-once compatibility (ported from a verified working
            // implementation): WhatsApp sends view-once media to web/desktop
            // sessions as metadata-only stubs. A registered session must use
            // an ANDROID identity so the linked connection receives the full
            // encrypted media payload. Keep a pairing-compatible identity
            // (macOS) while unregistered — Android identity is not
            // compatible with pairing-code setup.
            browser: (() => {
                let registered = false;
                try {
                    registered = JSON.parse(fs.readFileSync(path.join(__dirname, sessionDir, 'creds.json'), 'utf8')).registered === true;
                } catch { /* unregistered */ }
                return registered && typeof Browsers?.android === 'function'
                    ? Browsers.android('13')
                    : Browsers.macOS('Chrome');
            })(),
            auth: {
                creds: state.creds,
                keys: makeCacheableSignalKeyStore(state.keys, pino({ level: "fatal" }).child({ level: "fatal" })),
            },
            markOnlineOnConnect: true,
            generateHighQualityLinkPreview: true,
            syncFullHistory: false,
            getMessage: async (key) => {
                // Must return undefined (not "" or null) when not found.
                // Returning "" tells Baileys the message exists but is empty,
                // causing it to retry decryption with wrong keys indefinitely
                // → Bad MAC spam + command queue blocked.
                // Returning undefined tells Baileys to request a key retry
                // from the sender and move on.
                const jid = jidNormalizedUser(key.remoteJid);
                const msg = await store.loadMessage(jid, key.id);
                return msg?.message || undefined;
            },
            msgRetryCounterCache,
            defaultQueryTimeoutMs: 15000,
            connectTimeoutMs: 60000,
            keepAliveIntervalMs: 10000,
        })

        // Tag socket with session identity so main.js / isOwner / commands can read them
        XeonBotInc._sessionId      = sessionId;
        XeonBotInc._sessionName    = sessionName;
        XeonBotInc._pairingNumber  = sessionOwnerNum; // pairer's number — digits-only
        XeonBotInc._ownerNumber    = (process.env.OWNER_NUMBER || '').replace(/\D/g, ''); // developer's number

        // Save credentials when they update.
        // Only sync SESSION_ID to $env after a real successful connection —
        // never during initial pairing where creds are still empty/partial.
        XeonBotInc.ev.on('creds.update', async () => {
            await saveCreds();
            if (sessionConnected) {
                const envVar = config.envSessionVar || (sessionDir === 'session' ? 'SESSION_ID' : null);
                if (envVar) saveSessionToEnv(sessionDir, envVar);
            }
        })

    store.bind(XeonBotInc.ev)

    // Message handling
    XeonBotInc.ev.on('messages.upsert', async chatUpdate => {
        try {
            const mek = chatUpdate.messages[0]
            if (!mek.message) return


            mek.message = (Object.keys(mek.message)[0] === 'ephemeralMessage') ? mek.message.ephemeralMessage.message : mek.message
            if (mek.key && mek.key.remoteJid === 'status@broadcast') {
                await handleStatus(XeonBotInc, chatUpdate);
                return;
            }
            // Mode enforcement is handled entirely in main.js (reads messageCount.json).
            // Do NOT gate DMs here — XeonBotInc.public can fall out of sync with the
            // persisted mode, causing DM commands to silently drop. main.js is the
            // authoritative source of truth for public/private mode.
            if (mek.key.id.startsWith('BAE5') && mek.key.id.length === 16) return

            try {
                await handleMessages(XeonBotInc, chatUpdate, true)
            } catch (err) {
                console.error("Error in handleMessages:", err)
                // Only try to send error message if we have a valid chatId
                if (mek.key && mek.key.remoteJid) {
                    await XeonBotInc.sendMessage(mek.key.remoteJid, {
                        text: '❌ An error occurred while processing your message.'
                    }).catch(console.error);
                }
            }
        } catch (err) {
            console.error("Error in messages.upsert:", err)
        }
    })

    // Add these event handlers for better functionality
    XeonBotInc.decodeJid = (jid) => {
        if (!jid) return jid
        if (/:\d+@/gi.test(jid)) {
            let decode = jidDecode(jid) || {}
            return decode.user && decode.server && decode.user + '@' + decode.server || jid
        } else return jid
    }

    XeonBotInc.ev.on('contacts.update', update => {
        for (let contact of update) {
            let id = XeonBotInc.decodeJid(contact.id)
            if (store && store.contacts) store.contacts[id] = { id, name: contact.notify }
        }
    })

    XeonBotInc.getName = (jid, withoutContact = false) => {
        id = XeonBotInc.decodeJid(jid)
        withoutContact = XeonBotInc.withoutContact || withoutContact
        let v
        if (id.endsWith("@g.us")) return new Promise(async (resolve) => {
            v = store.contacts[id] || {}
            if (!(v.name || v.subject)) v = XeonBotInc.groupMetadata(id) || {}
            resolve(v.name || v.subject || PhoneNumber('+' + id.replace('@s.whatsapp.net', '')).getNumber('international'))
        })
        else v = id === '0@s.whatsapp.net' ? {
            id,
            name: 'WhatsApp'
        } : id === XeonBotInc.decodeJid(XeonBotInc.user.id) ?
            XeonBotInc.user :
            (store.contacts[id] || {})
        return (withoutContact ? '' : v.name) || v.subject || v.verifiedName || PhoneNumber('+' + jid.replace('@s.whatsapp.net', '')).getNumber('international')
    }

    XeonBotInc.public = true

    XeonBotInc.serializeM = (m) => smsg(XeonBotInc, m, store)

    // Handle pairing code — uses per-session owner number
    if (sessionPairingCode && !XeonBotInc.authState.creds.registered) {
        if (useMobile) throw new Error('Cannot use pairing code with mobile api')

        let pairingPhone = sessionOwnerNum;
        // Per-session stored number (for reconnect retries)
        const pairingKey = `phoneNumber_${sessionId}`;
        if (!pairingPhone && global[pairingKey]) {
            pairingPhone = global[pairingKey];
        } else if (!pairingPhone) {
            pairingPhone = await question(chalk.bgBlack(chalk.greenBright(`[${sessionName}] Please type your WhatsApp number 😍\nFormat: 2347030626048 (without + or spaces) : `)))
            pairingPhone = pairingPhone.replace(/[^0-9]/g, '')

            // Validate the phone number using awesome-phonenumber
            const pn = require('awesome-phonenumber');
            if (!pn('+' + pairingPhone).isValid()) {
                console.log(chalk.red(`[${sessionName}] Invalid phone number. Please enter full international number without + or spaces.`));
                process.exit(1);
            }

            // Store so reconnect retries reuse it without prompting again
            global[pairingKey] = pairingPhone;
        }

        const requestNewPairingCode = async () => {
            try {
                // If a pending code is brand-new (<30s), KEEP it — re-requesting would
                // invalidate the code the user is currently entering on their phone.
                // Codes die at ~60s, so the refresh timer must be allowed to replace
                // anything older than 30s (otherwise a dead code stays on screen).
                try {
                    const { BufferJSON } = require('@whiskeysockets/baileys');
                    const credsFile = path.join(sessionDir, 'creds.json');
                    const raw = JSON.parse(fs.readFileSync(credsFile, 'utf8'), BufferJSON.reviver);
                    const age = raw._lkPairingCodeAt ? Date.now() - raw._lkPairingCodeAt : Infinity;
                    if (raw.pairingCode && age < 30000) return;
                    // Rate-limit guard: WhatsApp answers over-requested pairing IQs with
                    // <error code='429' text='rate-overlimit'/> (verified in captured
                    // debug frames) while STILL returning a code locally — so the phone
                    // sees "Couldn't connect". Max 4 requests / 15 min. Counters live in
                    // data/pairing-requests.json because Baileys' saveCreds overwrites
                    // creds.json and would drop the field.
                    const reqFile = path.join(__dirname, 'data',
                        IS_USER_SESSION ? `pairing-requests-${USER_SESSION_ID}.json` : 'pairing-requests.json');
                    let times = [];
                    try { times = JSON.parse(fs.readFileSync(reqFile, 'utf8')).times || []; } catch {}
                    times = times.filter(t => Date.now() - t < 15 * 60 * 1000);
                    if (times.length >= 4) {
                        console.log(chalk.red(`[${sessionName}] Pairing rate-limit guard: ${times.length} requests in 15 min — WhatsApp 429s extra requests ("Couldn't connect"). Cooling down ~10 min before the next request.`));
                        writeDashboardStatus({ status: 'pairing', pairingCode: raw.pairingCode || null, pairingNumber: pairingPhone, rateLimited: true, rateLimitedUntil: new Date(Date.now() + 10 * 60 * 1000).toISOString() });
                        setTimeout(() => { pairingRequested = false; }, 10 * 60 * 1000).unref?.();
                        return;
                    }
                    times.push(Date.now());
                    fs.writeFileSync(reqFile, JSON.stringify({ times }, null, 2));
                } catch {}
                const t0 = Date.now();
                // Timeout guard: WhatsApp sometimes DROPS the pairing IQ entirely
                // while rate-limited (no reply at all — observed 2026-12-09) and
                // requestPairingCode hangs forever, leaving the homepage spinning.
                // Fail loudly after 25s instead.
                let code = await Promise.race([
                    XeonBotInc.requestPairingCode(pairingPhone),
                    new Promise((_, rej) => setTimeout(() => rej(new Error('pairing IQ timeout — server did not reply (likely rate-limited); no code was issued')), 25000)),
                ])
                console.log(`[${sessionName}] Pairing code received in ${Date.now() - t0}ms (since session start: ${((Date.now() - sessionStartMs) / 1000).toFixed(1)}s)`)
                code = code?.match(/.{1,4}/g)?.join("-") || code
                // Persist the request timestamp so restarts know the code's age
                try {
                    const { BufferJSON } = require('@whiskeysockets/baileys');
                    const credsFile = path.join(sessionDir, 'creds.json');
                    const raw = JSON.parse(fs.readFileSync(credsFile, 'utf8'), BufferJSON.reviver);
                    raw._lkPairingCodeAt = Date.now();
                    fs.writeFileSync(credsFile, JSON.stringify(raw, BufferJSON.replacer));
                } catch {}
                writeDashboardStatus({ status: 'pairing', pairingCode: code, pairingNumber: pairingPhone, pairingCodeAt: new Date().toISOString(), rateLimited: false, rateLimitedUntil: null })
                console.log(chalk.black(chalk.bgGreen(`[${sessionName}] Pairing Code : `)), chalk.black(chalk.white(code)))
                console.log(chalk.yellow(`\nEnter this code in WhatsApp:\n1. Open WhatsApp → Settings → Linked Devices\n2. Tap "Link a Device"\n3. Choose "Link with phone number instead"\n4. Enter the code above\n\n⏱️  Code expires in ~60 seconds. A new one will be shown if needed.`))
            } catch (error) {
                console.error(`[${sessionName}] Error requesting pairing code:`, error)
                console.log(chalk.red(`[${sessionName}] Failed to get pairing code. Request another one from the homepage — no automatic retries.`))
            }
        }

        // STRICTLY user-click initiated pairing: a code is requested ONLY when the
        // homepage /api/pair click wrote data/pairing-click.json (<120s old). No
        // boot-time request, no QR-triggered request, no watchdog cycling, no
        // automatic retries — every other path is intentionally removed.
        const clickFile = path.join(__dirname, 'data',
            IS_USER_SESSION ? `pairing-click-${USER_SESSION_ID}.json` : 'pairing-click.json');
        let pairingRequested = false;
        const maybeRequestPairing = () => {
            if (pairingRequested) return;
            let clickTs = 0;
            try { clickTs = JSON.parse(fs.readFileSync(clickFile, 'utf8')).ts || 0; } catch {}
            if (Date.now() - clickTs > 120000) return; // no fresh user click — stay silent
            pairingRequested = true;
            try { fs.unlinkSync(clickFile); } catch {}
            requestNewPairingCode().catch(() => {});
        };
        XeonBotInc.ev.on('connection.update', (s) => { if (s.qr) maybeRequestPairing(); });
        const pairingFallback = setTimeout(maybeRequestPairing, 8000);
        pairingFallback.unref?.();
        // Pairing-code expiry watchdog: pairing codes are only valid ~60s server-side,
        // but WhatsApp keeps the stream open ~160s before closing with 408, and
        // requestPairingCode cannot be called twice on one open socket (the second
        // call never returns). So when the code ages past 55s we restart the socket —
        // the reconnect requests a fresh code within ~1s, keeping the displayed code
        // always live (previously the dashboard showed a DEAD code for ~100s of every
        // cycle — entering it gave the phone's "Can't connect" error).
        // Expiry watchdog is LOG-ONLY: it never cycles the socket or re-requests a
        // code (one click = one request). The user can request a fresh code with
        // another homepage click when ready.
        const pairingWatchdog = setInterval(() => {
            try {
                const { BufferJSON } = require('@whiskeysockets/baileys');
                const raw = JSON.parse(fs.readFileSync(path.join(sessionDir, 'creds.json'), 'utf8'), BufferJSON.reviver);
                if (raw.registered === true) { clearInterval(pairingWatchdog); return; }
                const age = raw._lkPairingCodeAt ? Date.now() - raw._lkPairingCodeAt : Infinity;
                if (raw._lkPairingCodeAt && age > 180000) {
                    console.log(chalk.gray(`[${sessionName}] Pairing code expired (${Math.round(age / 1000)}s). Waiting for a fresh user request — no automatic retries.`));
                }
            } catch {}
        }, 10000);
        console.log(chalk.gray(`[${sessionName}] Pairing watchdog armed (10s tick).`));
        pairingWatchdog.unref?.();
    }

    // _startupMsgSent is now module-level (_startupMsgSentMap) so reconnects don't re-send
    // Connection handling
    XeonBotInc.ev.on('connection.update', async (s) => {
        const { connection, lastDisconnect, qr } = s

        if (qr) {
            console.log(chalk.yellow('📱 QR Code generated. Please scan with WhatsApp.'))
        }

        if (connection === 'connecting') {
            console.log(chalk.yellow('🔄 Connecting to WhatsApp...'))
        }

        if (connection == "open") {
            // Mark session as truly connected — now safe to write SESSION_ID to $env
            sessionConnected = true;
            writeDashboardStatus({ status: 'connected', connectedNumber: (XeonBotInc.user?.id || '').split(':')[0].split('@')[0].replace(/\D/g, ''), connectedName: String(XeonBotInc.user?.name || XeonBotInc.user?.verifiedName || '').trim() || null, connectedAt: new Date().toISOString(), pairingCode: null });
            // Derive the paired owner from the connected WhatsApp account when the
            // number was entered interactively or restored from an existing session.
            const connectedNumber = (XeonBotInc.user?.id || '').split(':')[0].split('@')[0].replace(/\D/g, '');
            if (connectedNumber) XeonBotInc._pairingNumber = connectedNumber;
            // Per-session identity: each session resolves the display name from
            // ITS OWN authenticated WhatsApp account (sock.user) — never from a
            // global owner variable. User-session menus therefore show the paired
            // user's own profile name; the primary owner's session shows theirs.
            XeonBotInc._sessionOwnerName = String(
                XeonBotInc.user?.name || XeonBotInc.user?.verifiedName || ''
            ).trim().slice(0, 24);
            // Opt-in channel follow + reactions (per-session; only if opted in)
            try { require('./lib/channelReact').initForSession(XeonBotInc); } catch (e) { console.error('[channelreact] init error:', e.message); }
            // Register in the shared session registry
            sessionRegistry.register(sessionId, { name: sessionName, sock: XeonBotInc, startTime: Date.now() });
            // Register in the GitHub-backed global bot registry (fire-and-forget)
            // Owner/deployment sessions only — user sessions stay local.
            if (!IS_USER_SESSION) try {
                const { registerBot } = require('./lib/botRegistry');
                const botNum = XeonBotInc.user?.id?.split(':')[0] || '';
                if (botNum) registerBot(sessionName, botNum).catch(() => {});
            } catch { /* non-fatal */ }
            // Clear stored phone number so it doesn't interfere with future fresh starts
            global.phoneNumber = null;

            console.log(chalk.magenta(` `))
            console.log(chalk.yellow(`🌿Connected to => ` + JSON.stringify(XeonBotInc.user, null, 2)))

            // ECONOMY OWNER SEED — ensure connector has unlimited stats
            try {
                const { seedEconomyOwner } = require('./commands/economy');
                const ownerJid = XeonBotInc.user?.id
                    ? XeonBotInc.user.id.split(':')[0] + '@s.whatsapp.net'
                    : null;
                // Baileys exposes the LID (linked-device ID) via sock.user.lid
                // e.g. "12374589370511:0@lid" — normalise it the same way we do the regular JID
                const rawLid   = XeonBotInc.user?.lid || null;
                const ownerLid = rawLid ? rawLid.replace(/:\d+(?=@)/, '') : null;
                if (ownerJid) seedEconomyOwner(ownerJid, ownerLid);
            } catch (e) {
                console.log(chalk.yellow('⚠ Economy seed failed:', e.message));
            }

            // SCHEDULED TASKS / REMINDERS runner (command rebuild)
            try {
                const X = require('./commands/extended');
                X.scheduleRunner(XeonBotInc);
            } catch (e) {
                console.log(chalk.yellow('⚠ Scheduler failed to start:', e.message));
            }

            // AUTO-UPDATE SCHEDULER — checks GitHub for updates (owner sessions only)
            if (!IS_USER_SESSION) try {
                const { start: startAutoUpdate } = require('./lib/autoUpdate');
                startAutoUpdate(XeonBotInc);
                console.log(chalk.cyan('🔄 Auto-update scheduler started'));
            } catch (e) {
                console.log(chalk.yellow('⚠ Auto-update scheduler failed to start:', e.message));
            }

            // RESTART DONE NOTIFICATION
            try {
                const restartStateFile = path.join(__dirname, 'data', 'restartState.json');
                if (fs.existsSync(restartStateFile)) {
                    const rData = JSON.parse(fs.readFileSync(restartStateFile, 'utf8'));
                    fs.unlinkSync(restartStateFile);
                    if (rData && rData.chatId) {
                        await delay(2000);
                        await XeonBotInc.sendMessage(rData.chatId, {
                            text: `╭─〔 ✅ *REBOOT COMPLETE* 〕─╮\n│\n│  ⚡ *Lux Krypt Md Bot is back online!*\n│  🚀 _All features are active & ready._\n│\n╰──────────────────────────╯\n\n_Lux Krypt Md_ ⚡`
                        });
                    }
                }
            } catch (e) {
                console.log(chalk.yellow('⚠ Restart notify failed:', e.message));
            }

            // AUTO-JOIN COMMUNITY FEATURE
            await autoJoinCommunity(XeonBotInc);

            // FOLLOW NEWSLETTER (owner sessions only)
            if (!IS_USER_SESSION) try {
                await delay(3000); // Wait 3 seconds before following
                await XeonBotInc.newsletterFollow('120363422591784062@newsletter');
                console.log(chalk.green('✅ Successfully followed newsletter'));
            } catch (error) {
                console.log(chalk.yellow('⚠ Could not follow newsletter:'), error.message);
            }

            if (!_startupMsgSentMap.get(sessionId)) {
                _startupMsgSentMap.set(sessionId, true);
                try {
                    const botNumber = XeonBotInc.user.id.split(':')[0] + '@s.whatsapp.net';
                    const now = new Date();
                    const timeStr = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false });
                    const dateStr = `${now.getDate().toString().padStart(2,'0')}/${(now.getMonth()+1).toString().padStart(2,'0')}/${now.getFullYear()}`;
                    const connSettings = require('./settings');

                    // ── Check if this restart was triggered by $update / autoupdate ──
                    const updateFlagPath = path.join(process.cwd(), 'data', 'update_done.json');
                    let updateFlag = null;
                    if (fs.existsSync(updateFlagPath)) {
                        try {
                            updateFlag = JSON.parse(fs.readFileSync(updateFlagPath, 'utf8'));
                            fs.unlinkSync(updateFlagPath); // consume the flag — never fires twice
                        } catch { /* ignore */ }
                    }

                    if (updateFlag) {
                        const updateMsg = [
                            `⚡ *UPDATE DONE* ✅`,
                            ``,
                            `╭── INFO`,
                            `│ 🤖 ${global.botname || 'Lux Krypt Md'}`,
                            `│ 📱 +${botNumber.replace('@s.whatsapp.net', '')}`,
                            `│ 📅 ${dateStr} • ${timeStr}`,
                            `│ ⚡ v${connSettings.version}`,
                            `╰─────────────────────`,
                            ``,
                            `╭── CMDS`,
                            `│ $menu → all`,
                            `│ $help → list`,
                            `│ $update → check`,
                            `│ $owner → contact`,
                            `╰─────────────────────`,
                            ``,
                            `🤖 Online & Ready`,
                        ].join('\n');

                        // Send only to the chat that triggered the update
                        const target = updateFlag.chatId || botNumber;
                        try { await XeonBotInc.sendMessage(target, { text: updateMsg }); } catch { /* ignore */ }
                    } else {
                        // Normal startup message
                        const startupMsg = [
                            `╔════════════════════════════════════╗`,
                            `║  ⚡  *L U X  K R Y P T  M D*  ⚡    ║`,
                            `║  🟢  *Connected Successfully!*      ║`,
                            `╚════════════════════════════════════╝`,
                            ``,
                            `╭──🌟 *BOT INFO*`,
                            `│ 🤖 Bot: *${global.botname || 'Lux Krypt Md'}*`,
                            `│ 📱 Number: *+${botNumber.replace('@s.whatsapp.net', '')}*`,
                            `│ 📅 Date: *${dateStr}*`,
                            `│ 🕐 Time: *${timeStr}*`,
                            `│ ⚡ Version: *v${connSettings.version}*`,
                            `╰──────────────────────────────────`,
                            ``,
                            `╭──⚡ *QUICK START*`,
                            `│ *$menu* → see all 350+ commands`,
                            `│ *$help* → commands with descriptions`,
                            `│ *$update* → check for updates`,
                            `│ *$owner* → contact bot owner`,
                            `╰──────────────────────────────────`,
                            ``,
                            `> 🤖 *Lux Krypt Md Bot* is now online and ready!`,
                        ].join('\n');
                        await XeonBotInc.sendMessage(botNumber, { text: startupMsg });
                    }
                } catch (error) {
                    console.error('Error sending connection message:', error.message)
                }
            }

            await delay(1999)
            console.log(chalk.yellow(`\n\n                  ${chalk.bold.blue(`[ ${global.botname || 'Lux Krypt Md'} ]`)}\n\n`))
            console.log(chalk.cyan(`< ================================================== >`))
            console.log(chalk.magenta(`\n${global.themeemoji || '•'} YT CHANNEL: Lux Krypt Md`))
            console.log(chalk.magenta(`${global.themeemoji || '•'} GITHUB: lux krypt md`))
            console.log(chalk.magenta(`${global.themeemoji || '•'} CREDIT: Lux Krypt Md`))
            console.log(chalk.magenta(`${global.themeemoji || '•'} Channel: ${process.env.WA_CHANNEL_URL || ''}`))
            console.log(chalk.green(`${global.themeemoji || '•'} 🤖 Bot Connected Successfully! ✅`))
            // Warn if the connected number differs from the optional developer OWNER_NUMBER
            const connectedNum = XeonBotInc.user?.id?.split(':')[0] || '';
            const ownerNum     = (process.env.OWNER_NUMBER || '').replace(/\D/g, '');
            if (ownerNum && connectedNum && connectedNum !== ownerNum) {
                console.log(chalk.yellow(
                    `⚠️  NOTE: Bot is connected as +${connectedNum} but OWNER_NUMBER in $env is set to ${ownerNum}.\n` +
                    `   OWNER_NUMBER only controls which number receives the pairing code on a fresh start.\n` +
                    `   The connected account is determined by SESSION_ID. To connect a different number:\n` +
                    `   1. Remove SESSION_ID from $env\n` +
                    `   2. Set OWNER_NUMBER to the desired number\n` +
                    `   3. Restart the bot`
                ));
            }
            console.log(chalk.blue(`Bot Version: ${settings.version}`))
            console.log(chalk.cyan(`Auto-join: Enabled`))
            console.log(chalk.cyan(`Newsletter Follow: Enabled`))
        }

        if (connection === 'close') {
            const statusCode = lastDisconnect?.error?.output?.statusCode
            // loggedOut = 401, badSession = 500
            const isLoggedOut  = statusCode === DisconnectReason.loggedOut || statusCode === 401;
            const isBadSession = statusCode === 500;
            const shouldReconnect = !isLoggedOut;

            console.log(chalk.red(`[${sessionName}] Connection closed — statusCode=${statusCode}, reconnecting=${shouldReconnect}`))
            sessionRegistry.setOffline(sessionId, sessionName);
            writeDashboardStatus({ status: 'disconnected', lastStatusCode: statusCode })

            // FIX: avoid endless 405 reconnect loop when there is no session and
            // no pairing number configured — report 'unpaired' and exit cleanly;
            // the supervisor waits for PAIRING_NUMBER before restarting.
            const hasCreds = (() => { try { return fs.readdirSync(sessionDir).some(f => f.startsWith('creds-') || f === 'creds.json'); } catch { return false; } })();
            const configuredNum = IS_USER_SESSION
                ? (process.env.USER_SESSION_NUMBER || '').replace(/\D/g, '')
                : (process.env.PAIRING_NUMBER || '').replace(/\D/g, '');
            if (!hasCreds && !configuredNum) {
                writeDashboardStatus({ status: 'unpaired', pairingCode: null })
                console.log(chalk.red(`[${sessionName}] No session and no PAIRING_NUMBER — going idle. Set your number on the dashboard to pair.`))
                process.exit(0);
            }

            if (isLoggedOut || isBadSession) {
                // WhatsApp CONFIRMED this device registration is dead (401 logged-out /
                // revoked). A preserved identity can NEVER reconnect after an unlink —
                // it just loops 401 forever and blocks the pairing flow, because
                // requestPairingCode needs a fresh (unregistered) identity. Archive the
                // revoked session dir (never delete — kept for inspection) and continue
                // with a fresh identity so the user can pair again immediately.
                // Scope: ONLY this session dir, ONLY on WhatsApp-confirmed logout.
                const archiveRevokedSession = (dir, log) =>
                    require('./lib/sessionArchive').archiveRevokedSession(dir, log);
                const _arch = archiveRevokedSession(sessionDir, (m) => console.log(chalk.yellow(`[${sessionName}] ${m}`)));
                console.log(chalk.yellow(`[${sessionName}] Session logged out (status ${statusCode}) — session files PRESERVED for inspection; no auto-wipe.`))
                // GUARD: if creds came from a stale $SESSION_ID snapshot, wiping alone
                // loops forever (restore → 401 → wipe). Neutralise the env snapshot so
                // the next start pairs fresh instead of re-restoring dead credentials.
                const envVar = config.envSessionVar || (sessionDir === 'session' ? 'SESSION_ID' : null);
                if (envVar && process.env[envVar]) {
                    try {
                        const envPath = path.join(process.cwd(), '.env');
                        let content = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
                        content = content.replace(new RegExp(`^${envVar}=.*`, 'm'), `${envVar}=`);
                        fs.writeFileSync(envPath, content);
                        console.log(chalk.yellow(`[${sessionName}] Stale $${envVar} snapshot cleared from .env (was rejected by WhatsApp with ${statusCode}).`));
                    } catch {}
                    delete process.env[envVar];
                }
                if (isBadSession) {
                    console.log(chalk.yellow(`[${sessionName}] Bad session detected — restarting for fresh pairing.`));
                    // Reset phone number so the pairing prompt fires again
                    global.phoneNumber = (process.env.PAIRING_NUMBER || '').replace(/\D/g, '');
                    await delay(2000)
                    startSession(config)
                    return;
                }
                console.log(chalk.red(`[${sessionName}] Session logged out. Please re-authenticate.`));
                // USER SESSIONS: an unregistered socket that WhatsApp closes with
                // 401 must NOT cycle restarts (tight loop, each restart gets 401
                // again). Go idle and wait for a fresh user click — the dashboard
                // /code endpoint restarts ONLY this session for a new code.
                if (IS_USER_SESSION && sessionPairingCode) {
                    const stillUnregistered = (() => { try {
                        return JSON.parse(fs.readFileSync(path.join(sessionDir, 'creds.json'), 'utf8')).registered !== true;
                    } catch { return true; } })();
                    if (stillUnregistered) {
                        writeDashboardStatus({ status: 'disconnected', pairingCode: null, note: 'Pairing expired — request a fresh code.' });
                        console.log(chalk.yellow(`[${sessionName}] Unregistered and unlinked — idling until the user requests a fresh code.`));
                        return; // keep process alive (idle socket loop stops), no restart
                    }
                }
                // With a pairing number configured, automatically restart the pairing
                // cycle instead of idling forever (fresh code on next boot).
                if (sessionPairingCode) {
                    console.log(chalk.yellow(`[${sessionName}] Restarting pairing cycle...`));
                    await delay(3000);
                    startSession(config);
                    return;
                }
            }

            if (shouldReconnect) {
                // USER SESSIONS: an unregistered session whose pairing attempt died
                // must not loop-reconnect. Idle until the user requests a fresh code.
                if (IS_USER_SESSION && sessionPairingCode) {
                    const stillUnregistered = (() => { try {
                        return JSON.parse(fs.readFileSync(path.join(sessionDir, 'creds.json'), 'utf8')).registered !== true;
                    } catch { return true; } })();
                    let clickFresh = false;
                    try { clickFresh = Date.now() - JSON.parse(fs.readFileSync(clickFile, 'utf8')).ts < 120000; } catch {}
                    if (stillUnregistered && !clickFresh) {
                        writeDashboardStatus({ status: 'disconnected', pairingCode: null, note: 'Pairing expired — request a fresh code.' });
                        console.log(chalk.yellow(`[${sessionName}] Unregistered, no fresh click — idling until the user requests a fresh code.`));
                        return;
                    }
                }
                // If a pairing code is pending and fresh, reconnect QUICKLY — the pending
                // pairing completes on the next connection when the phone accepts it.
                // Otherwise back off before requesting a fresh code — but keep the
                // backoff SHORT while still unregistered (pairing flow), longer when
                // a registered session dropped (avoid hammering WhatsApp).
                let pendingCodeValid = false;
                try {
                    const { BufferJSON } = require('@whiskeysockets/baileys');
                    const raw = JSON.parse(fs.readFileSync(path.join(sessionDir, 'creds.json'), 'utf8'), BufferJSON.reviver);
                    const age = raw._lkPairingCodeAt ? Date.now() - raw._lkPairingCodeAt : Infinity;
                    pendingCodeValid = !!raw.pairingCode && age < 55000;
                } catch {}
                const stillUnregistered = (() => { try {
                    return JSON.parse(fs.readFileSync(path.join(sessionDir, 'creds.json'), 'utf8')).registered !== true;
                } catch { return true; } })();
                const waitMs = pendingCodeValid ? 2500 : (stillUnregistered ? 4000 : 12000);
                console.log(chalk.yellow(`[${sessionName}] Reconnecting${pendingCodeValid ? ' (pending pairing code)' : ''}...`))
                await delay(waitMs)
                startSession(config)
            }

            // If connection closed before we were ever registered (pairing expired/failed),
            // the SESSION_ID in $env was never written (sessionConnected stayed false), so
            // $env is clean — nothing to worry about. The reconnect above will request a
            // fresh pairing code automatically using global.phoneNumber.
        }
    })

    // SIMPLIFIED ANTICALL HANDLER - Only rejects calls, no messages, no blocking
    XeonBotInc.ev.on('call', async (calls) => {
        try {
            const { readState: readAnticallState } = require('./commands/anticall');
            const state = readAnticallState();
            if (!state.enabled) return;

            for (const call of calls) {
                const callerJid = call.from || call.peerJid || call.chatId;
                if (!callerJid) continue;

                try {
                    // Silently reject the call without sending any messages
                    if (typeof XeonBotInc.rejectCall === 'function' && call.id) {
                        await XeonBotInc.rejectCall(call.id, callerJid);
                    } else if (typeof XeonBotInc.sendCallOfferAck === 'function' && call.id) {
                        await XeonBotInc.sendCallOfferAck(call.id, callerJid, 'reject');
                    }
                } catch (error) {
                    // Silently ignore any errors
                }
            }
        } catch (error) {
            // Silently ignore any errors
        }
    });

    XeonBotInc.ev.on('group-participants.update', async (update) => {
        await handleGroupParticipantUpdate(XeonBotInc, update);
    });

    XeonBotInc.ev.on('status.update', async (status) => {
        await handleStatus(XeonBotInc, status);
    });

    XeonBotInc.ev.on('messages.reaction', async (status) => {
        await handleStatus(XeonBotInc, status);
        await handleVv2Reaction(XeonBotInc, status).catch(err =>
            console.error('[vv2 reaction]', err.message)
        );
    });

    return XeonBotInc
    } catch (error) {
        console.error(`[${sessionName}] Error in startSession:`, error)
        sessionRegistry.setOffline(sessionId, sessionName);
        await delay(5000)
        startSession(config)
    }
}

// ── Session launcher ───────────────────────────────────────────────────────
async function startAllSessions() {
    if (IS_USER_SESSION) {
        // Independent per-user session: own creds dir, own number, own status.
        // Never touches the owner's session/, .env or SESSION_ID.
        const num = (process.env.USER_SESSION_NUMBER || '').replace(/\D/g, '');
        const dir = process.env.USER_SESSION_DIR || path.join('sessions', USER_SESSION_ID);
        if (!num || !/^[0-9]{7,15}$/.test(num)) {
            writeDashboardStatus({ status: 'error', error: 'No valid number provided for this session' });
            console.error('[user-session] Missing USER_SESSION_NUMBER — exiting.');
            process.exit(0);
        }
        const config = {
            id: 'user:' + USER_SESSION_ID,
            name: 'User ' + USER_SESSION_ID,
            sessionDir: dir,
            envSessionVar: null, // CRITICAL: user sessions never read/write the owner's .env
            enabled: true,
            ownerNumber: num,
        };
        console.log(chalk.cyan(`🤖 Starting user session ${USER_SESSION_ID} (dir: ${dir}, number ••••${num.slice(-4)})…`));
        writeDashboardStatus({ status: 'connecting', pairingCode: null, pairingNumber: num });
        startSession(config).catch(err => console.error('[user-session] Fatal:', err.message));
        return;
    }
    // Single owner session: name from NAME env, creds from SESSION_ID env.
    // Each deployment runs one bot. $bots shows all deployments via GitHub registry.
    const config = {
        id:           'default',
        name:         process.env.NAME || settings.sessionName || global.botname || 'Lux Krypt Md',
        sessionDir:   'session',
        envSessionVar: 'SESSION_ID',
        enabled:      true,
        ownerNumber:  '',
    };

    console.log(chalk.cyan(`🤖 Starting session: ${config.name}…`));
    startSession(config).catch(err => {
        console.error(`[session] Fatal:`, err.message);
    });
}

// Start the bot with error handling
startAllSessions().catch(error => {
    console.error('Fatal error:', error)
    process.exit(1)
})
process.on('uncaughtException', (err) => {
    console.error('Uncaught Exception:', err)
})

process.on('unhandledRejection', (err) => {
    console.error('Unhandled Rejection:', err)
})

// Hot-reload via fs.watchFile removed — it spawned duplicate bot instances on
// every file change (including auto-update), causing stream conflicts and QR loops.
// Auto-update handles restarts cleanly via process.exit(0).
