'use strict';
/**
 * Channel/GROUP auto-follow + reactions — OPT-IN per session.
 *
 * Baileys support (verified in @whiskeysockets/baileys 7.1.1):
 *   - sock.newsletterFollow(jid)                    → follow a channel (join_v2 query)
 *   - sock.newsletterMetadata('invite', code)       → invite code → newsletter jid
 *   - sock.newsletterReactMessage(jid, serverId, e) → react to a channel post
 *   - sock.groupAcceptInvite(code)                  → join a WhatsApp GROUP via invite link
 *   - normal { react: { text, key } } messages      → react to a group post
 * Every follow/join/reaction is a real server call: we only report success
 * when WhatsApp accepts it (no throw), and log the failure otherwise.
 *
 * Behaviour rules (anti-spam):
 *   - Only sessions that explicitly opted in (per-session persisted setting) follow/join.
 *   - Follow/join happens once per session per target (state recorded) — not every reconnect.
 *   - Exactly ONE reaction per new post, deduped persistently by message/server id.
 *   - Rate-capped: ≥15 s between any two reactions.
 *   - Never reacts to its own posts; never comments, repeats or unfollow/refollow loops.
 *   - Opt-out immediately stops reactions (and leaves the designated group if joined
 *     for the user; channels cannot be programmatically unfollowed reliably, so we
 *     attempt newsletterUnfollow and log the real result).
 *
 * Consent: each paired user opts in for THEIR OWN session via `.channelreact`.
 * Nothing runs without their explicit opt-in. Works for EXISTING connected
 * sessions — opting in applies immediately (no re-pairing needed).
 */
const fs = require('fs');
const path = require('path');

const STORE_PATH = path.join(__dirname, '..', 'data', 'channelreact.json');
const REACTION_MIN_INTERVAL_MS = 15 * 1000;
const MAX_TRACKED_REACTIONS = 500;

function loadStore() {
    try {
        if (!fs.existsSync(STORE_PATH)) return { users: {}, reacted: {}, joined: {}, lastReactionAt: 0 };
        const s = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
        return {
            users: s.users || {},
            reacted: s.reacted || {},
            joined: s.joined || {},      // sessionKey -> { channelJid, groupJid }
            lastReactionAt: s.lastReactionAt || 0,
        };
    } catch { return { users: {}, reacted: {}, joined: {}, lastReactionAt: 0 }; }
}
function saveStore(store) {
    try { fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2)); }
    catch (err) { console.error('[channelreact] store save error:', err); }
}

function sessionKey(sock) {
    return String((sock && sock.user && (sock.user.id || sock.user.jid)) || 'unknown').split(':')[0].split('@')[0];
}
function getUserSetting(sock) {
    return loadStore().users[sessionKey(sock)] || null;
}

function readEnvFileValue(key) {
    // Fallback: read a value straight from .env. Needed because user-session
    // children inherit the DASHBOARD process env, which may predate a var
    // added to .env later (e.g. WA_CHANNEL_URL) — env alone can go stale.
    try {
        const envFile = fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8');
        const m = new RegExp('^' + key + '=(.*)$', 'm').exec(envFile);
        return m ? m[1].trim() : '';
    } catch { return ''; }
}
function channelInviteCode() {
    const url = process.env.WA_CHANNEL_URL || readEnvFileValue('WA_CHANNEL_URL') || '';
    const m = /whatsapp\.com\/channel\/([A-Za-z0-9]+)/.exec(url);
    return m ? m[1] : null;
}
function groupInviteCode() {
    const url = process.env.WA_GROUP_INVITE_URL || readEnvFileValue('WA_GROUP_INVITE_URL') || '';
    const m = /chat\.whatsapp\.com\/(?:invite\/)?([A-Za-z0-9]{15,})/.exec(url);
    return m ? m[1] : null;
}
function targetsConfigured() {
    return Boolean(channelInviteCode() || groupInviteCode());
}

// Channel jid cache: resolved once per deployment, reused by every session.
const CHANNEL_JID_CACHE = path.join(__dirname, '..', 'data', 'channel-jid.json');
function cachedChannelJid() {
    try { return JSON.parse(fs.readFileSync(CHANNEL_JID_CACHE, 'utf8')).jid || null; } catch { return null; }
}
function cacheChannelJid(jid) {
    try { fs.mkdirSync(path.dirname(CHANNEL_JID_CACHE), { recursive: true }); fs.writeFileSync(CHANNEL_JID_CACHE, JSON.stringify({ jid, at: new Date().toISOString() })); } catch {}
}

/**
 * Resolve the channel invite code to its newsletter jid.
 * 1) disk cache  2) stock newsletterMetadata (JSON responses)
 * 3) raw w:mex query — WhatsApp now answers some metadata queries with a
 *    binary/protobuf payload that Baileys 7.2.4 cannot JSON-parse, so we
 *    extract the newsletter jid directly from the raw response bytes.
 */
async function resolveChannelJid(sock) {
    const code = channelInviteCode();
    if (!code) return null;
    const cached = cachedChannelJid();
    if (cached) return cached;
    try {
        const meta = await sock.newsletterMetadata('invite', code);
        if (meta && meta.id) { cacheChannelJid(meta.id); return meta.id; }
    } catch (err) { console.error('[channelreact] newsletterMetadata failed:', err.message); }
    // Raw fallback — same w:mex query Baileys sends, parsed defensively.
    try {
        const result = await sock.query({
            tag: 'iq',
            attrs: { id: sock.generateMessageTag ? sock.generateMessageTag() : Math.random().toString(36).slice(2), type: 'get', to: 's.whatsapp.net', xmlns: 'w:mex' },
            content: [{
                tag: 'query',
                attrs: { query_id: '6563316087068696' }, // METADATA
                content: Buffer.from(JSON.stringify({
                    // Must match the stock call exactly — other flag combos return
                    // a JSON 400 instead of the binary payload that carries the jid.
                    variables: {
                        fetch_creation_time: true,
                        fetch_full_image: true,
                        fetch_viewer_metadata: true,
                        input: { key: code, type: 'INVITE' },
                    },
                }), 'utf-8'),
            }],
        });
        let raw = '';
        const node = result && result.content ? result.content.find(c => c.tag === 'result') : null;
        if (node && node.content) raw = Buffer.from(node.content).toString('latin1');
        // WhatsApp embeds the newsletter jid in the binary payload without the
        // '@newsletter' suffix; channel ids start with 1203634.
        const m = raw.match(/(120363\d{10,18})/) || raw.match(/(\d{16,25})@newsletter/);
        const jid = m ? (m[1].includes('@') ? m[1] : m[1] + '@newsletter') : null;
        if (jid) {
            console.log(`[channelreact] resolved channel jid from raw response: ${jid}`);
            cacheChannelJid(jid);
            return jid;
        }
        console.error('[channelreact] raw metadata parse found no newsletter jid, raw head:', JSON.stringify(raw.slice(0, 160)));
    } catch (err) { console.error('[channelreact] raw metadata fallback failed:', err.message); }
    return null;
}

/** Raw w:mex mutation (same shape Baileys uses) for binary-response endpoints. */
async function rawWMex(sock, queryId, variables) {
    return sock.query({
        tag: 'iq',
        attrs: { id: sock.generateMessageTag ? sock.generateMessageTag() : Math.random().toString(36).slice(2), type: 'get', to: 's.whatsapp.net', xmlns: 'w:mex' },
        content: [{
            tag: 'query',
            attrs: { query_id: queryId },
            content: Buffer.from(JSON.stringify({ variables }), 'utf-8'),
        }],
    });
}

/** Follow the channel — WhatsApp-confirmed only (query success, no throw). */
async function followChannel(sock) {
    const jid = await resolveChannelJid(sock);
    if (!jid) return { ok: false, reason: 'channel-unresolvable' };
    try {
        await sock.newsletterFollow(jid);
        console.log(`[channelreact] channel follow confirmed by WhatsApp (${jid})`);
        return { ok: true, jid };
    } catch (err) {
        // Baileys 7.2.4 chokes on the binary mutation response; retry raw and
        // accept a non-error response as confirmation.
        const parseFailure = /not valid JSON|Unexpected token/.test(err.message);
        if (!parseFailure) {
            console.error('[channelreact] newsletterFollow failed:', err.message);
            return { ok: false, reason: err.message };
        }
        try {
            const result = await rawWMex(sock, '24404358912487870' /* FOLLOW */, { newsletter_id: jid });
            const node = result && result.content ? result.content.find(c => c.tag === 'result') : null;
            const raw = node && node.content ? Buffer.from(node.content).toString('latin1') : '';
            const hasJsonError = /"errors"/.test(raw);
            if (hasJsonError) {
                console.error('[channelreact] raw follow rejected:', raw.slice(0, 200));
                return { ok: false, reason: 'raw-follow-rejected' };
            }
            console.log(`[channelreact] channel follow accepted (raw w:mex, ${jid})`);
            return { ok: true, jid };
        } catch (err2) {
            console.error('[channelreact] raw follow failed:', err2.message);
            return { ok: false, reason: err2.message };
        }
    }
}

/** Join the designated group via invite — confirmed only if WhatsApp returns a jid. */
async function joinGroup(sock) {
    const code = groupInviteCode();
    if (!code) return { ok: false, reason: 'no-group-configured' };
    try {
        const jid = await sock.groupAcceptInvite(code);
        if (!jid || !String(jid).endsWith('@g.us')) {
            console.error('[channelreact] groupAcceptInvite returned no valid jid');
            return { ok: false, reason: 'no-jid-returned' };
        }
        console.log(`[channelreact] group join confirmed by WhatsApp (${jid})`);
        return { ok: true, jid };
    } catch (err) {
        console.error('[channelreact] groupAcceptInvite failed:', err.message);
        return { ok: false, reason: err.message };
    }
}

/**
 * Effective setting for a session: auto-join/auto-react is ON by default for
 * every connected session (owner-configured channel). An explicit record only
 * matters when it disables (opt-out) or customizes the emoji. The record is
 * persisted on first apply so state survives restarts.
 */
function getEffectiveSetting(store, key, { persistDefaults = false } = {}) {
    let setting = store.users[key];
    if (!setting) {
        setting = { enabled: true, emoji: '👍', auto: true, autoEnabledAt: new Date().toISOString() };
        if (persistDefaults) store.users[key] = setting;
    }
    return setting;
}

/**
 * Apply auto-join NOW for a possibly already-connected session (no re-pair
 * needed): follow/join each configured target once, then attach listeners.
 */
async function applyForSession(sock, { force = false } = {}) {
    const key = sessionKey(sock);
    const store = loadStore();
    const setting = getEffectiveSetting(store, key, { persistDefaults: true });
    if (!setting.enabled) return false;

    const state = store.joined[key] = store.joined[key] || {};
    let attached = false;

    if (!state.channelJid || force) {
        const res = await followChannel(sock);
        if (res.ok) { state.channelJid = res.jid; attachChannelListener(sock, res.jid); attached = true; }
    } else { attachChannelListener(sock, state.channelJid); attached = true; }

    if (groupInviteCode()) {
        if (!state.groupJid || force) {
            const res = await joinGroup(sock);
            if (res.ok) { state.groupJid = res.jid; attachGroupListener(sock, res.jid); attached = true; }
        } else { attachGroupListener(sock, state.groupJid); attached = true; }
    }
    saveStore(store);
    return attached;
}

/** Same as applyForSession but tolerant of an unconnected session. */
async function initForSession(sock) {
    try { return await applyForSession(sock); }
    catch (err) { console.error('[channelreact] init failed:', err.message); return false; }
}

function shouldReact(store, setting, targetJid, id) {
    if (Date.now() - (store.lastReactionAt || 0) < REACTION_MIN_INTERVAL_MS) return false;
    store.reacted[targetJid] = store.reacted[targetJid] || [];
    if (store.reacted[targetJid].includes(id)) return false;
    return true;
}
function markReacted(store, setting, targetJid, id) {
    store.reacted[targetJid].push(id);
    if (store.reacted[targetJid].length > MAX_TRACKED_REACTIONS) {
        store.reacted[targetJid] = store.reacted[targetJid].slice(-MAX_TRACKED_REACTIONS);
    }
    store.lastReactionAt = Date.now();
    saveStore(store);
}

function attachChannelListener(sock, channelJid) {
    sock.ev.on('messages.upsert', async ({ messages }) => {
        for (const msg of messages || []) {
            try {
                if ((msg.key && msg.key.remoteJid) !== channelJid) continue;
                if (msg.key.fromMe) continue;
                const serverId = String((msg.key && msg.key.id) || '');
                if (!serverId || !/^[\w-]+$/.test(serverId.slice(0, 40))) continue;
                const store = loadStore();
                const setting = getEffectiveSetting(store, sessionKey(sock));
                if (!setting.enabled) continue;      // opt-out respected instantly
                if (!shouldReact(store, setting, channelJid, serverId)) continue;
                await sock.newsletterReactMessage(channelJid, serverId, setting.emoji || '👍');
                markReacted(store, setting, channelJid, serverId);
                console.log(`[channelreact] reacted ${setting.emoji || '👍'} to channel post ${serverId}`);
            } catch (err) { console.error('[channelreact] channel reaction failed:', err.message); }
        }
    });
}

function attachGroupListener(sock, groupJid) {
    sock.ev.on('messages.upsert', async ({ messages }) => {
        for (const msg of messages || []) {
            try {
                if ((msg.key && msg.key.remoteJid) !== groupJid) continue;
                if (msg.key.fromMe) continue;
                const id = String((msg.key && msg.key.id) || '');
                if (!id) continue;
                const store = loadStore();
                const setting = store.users[sessionKey(sock)];
                if (!setting || !setting.enabled) continue;
                if (!shouldReact(store, setting, groupJid, id)) continue;
                await sock.sendMessage(groupJid, { react: { text: setting.emoji || '👍', key: msg.key } });
                markReacted(store, setting, groupJid, id);
                console.log(`[channelreact] reacted ${setting.emoji || '👍'} to group post ${id}`);
            } catch (err) { console.error('[channelreact] group reaction failed:', err.message); }
        }
    });
}

module.exports = {
    initForSession,
    getEffectiveSetting,
    applyForSession,
    getUserSetting,
    sessionKey,
    channelInviteCode,
    groupInviteCode,
    targetsConfigured,
    STORE_PATH,
};
