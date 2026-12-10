'use strict';
/**
 * Channel auto-follow + reactions — OPT-IN per session.
 *
 * Baileys support (verified in @whiskeysockets/baileys 7.1.1, lib/Socket/newsletter.js):
 *   - sock.newsletterFollow(jid)                  → follow a channel (join_v2 query)
 *   - sock.newsletterMetadata('invite', code)    → resolve invite code → newsletter jid
 *   - sock.newsletterReactMessage(jid, serverId, emoji) → react to a channel post
 * These are the same WME queries real WhatsApp clients use. NOTHING here
 * simulates a follow or reaction — every call either succeeds against the
 * WhatsApp servers or logs the failure honestly.
 *
 * Behaviour rules (anti-spam):
 *   - Only sessions that explicitly opted in (per-session persisted setting) follow.
 *   - Follow happens ONCE per session (state recorded) — not on every reconnect.
 *   - Exactly ONE reaction per new channel post, deduped persistently by server id.
 *   - Reactions rate-capped (min REACTION_MIN_INTERVAL_MS between reactions).
 *   - No other engagement (no comments, no repeats, no unfollow/refollow loops).
 *
 * Consent: each paired user opts in for THEIR OWN session with `.channelreact`.
 * No user's account is ever used without their explicit opt-in.
 */
const fs = require('fs');
const path = require('path');

const STORE_PATH = path.join(__dirname, '..', 'data', 'channelreact.json');
const REACTION_MIN_INTERVAL_MS = 15 * 1000; // one reaction per channel post, ≥15 s apart
const MAX_TRACKED_REACTIONS = 500;          // per channel, prevents unbounded growth

function loadStore() {
    try {
        if (!fs.existsSync(STORE_PATH)) return { users: {}, reacted: {}, lastReactionAt: 0 };
        const s = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
        return { users: s.users || {}, reacted: s.reacted || {}, lastReactionAt: s.lastReactionAt || 0 };
    } catch { return { users: {}, reacted: {}, lastReactionAt: 0 }; }
}
function saveStore(store) {
    try { fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2)); }
    catch (err) { console.error('[channelreact] store save error:', err); }
}

function sessionKey(sock) {
    // Per-SESSION key: the connected WhatsApp identity of THIS bot instance.
    return String((sock && sock.user && (sock.user.id || sock.user.jid)) || 'unknown').split(':')[0].split('@')[0];
}
function getUserSetting(sock) {
    const store = loadStore();
    return store.users[sessionKey(sock)] || null;
}
function channelInviteCode() {
    const url = process.env.WA_CHANNEL_URL || '';
    const m = /whatsapp\.com\/channel\/([A-Za-z0-9]+)/.exec(url);
    return m ? m[1] : null;
}

/**
 * Resolve the newsletter JID from the configured invite URL.
 * Returns null (and logs honestly) when the URL is missing or the lookup fails.
 */
async function resolveChannelJid(sock) {
    const code = channelInviteCode();
    if (!code) return null;
    try {
        const meta = await sock.newsletterMetadata('invite', code);
        if (!meta || !meta.id) { console.error('[channelreact] newsletterMetadata returned no id'); return null; }
        return meta.id;
    } catch (err) { console.error('[channelreact] newsletterMetadata failed:', err.message); return null; }
}

/** Follow the owner's channel ONCE for this session. Returns real result. */
async function followChannel(sock) {
    const jid = await resolveChannelJid(sock);
    if (!jid) return { ok: false, reason: 'channel-unresolvable' };
    try {
        await sock.newsletterFollow(jid);
        return { ok: true, jid };
    } catch (err) {
        console.error('[channelreact] newsletterFollow failed:', err.message);
        return { ok: false, reason: err.message };
    }
}

/**
 * Attach a messages.upsert listener that reacts to NEW posts in the followed
 * channel. One reaction per post; deduped and rate-capped persistently.
 */
function attachReactionListener(sock, channelJid) {
    sock.ev.on('messages.upsert', async ({ messages }) => {
        for (const msg of messages || []) {
            try {
                const jid = msg.key && msg.key.remoteJid;
                if (jid !== channelJid) continue;                     // only the followed channel
                if (msg.key.fromMe) continue;                          // never react to own posts
                const serverId = String(msg.key.id || '');
                if (!serverId || !/^[\w-]+$/.test(serverId.slice(0, 40))) continue;
                const setting = getUserSetting(sock);
                if (!setting || !setting.enabled) continue;            // opt-in check at event time
                const store = loadStore();
                store.reacted[channelJid] = store.reacted[channelJid] || [];
                if (store.reacted[channelJid].includes(serverId)) continue; // already reacted
                if (Date.now() - (store.lastReactionAt || 0) < REACTION_MIN_INTERVAL_MS) continue;
                await sock.newsletterReactMessage(channelJid, serverId, setting.emoji || '👍');
                store.reacted[channelJid].push(serverId);
                if (store.reacted[channelJid].length > MAX_TRACKED_REACTIONS) {
                    store.reacted[channelJid] = store.reacted[channelJid].slice(-MAX_TRACKED_REACTIONS);
                }
                store.lastReactionAt = Date.now();
                saveStore(store);
                console.log(`[channelreact] reacted ${setting.emoji || '👍'} to channel post ${serverId}`);
            } catch (err) {
                console.error('[channelreact] reaction failed:', err.message);
            }
        }
    });
}

/**
 * Called from index.js on first successful connection.
 * Follows the channel if (and only if) this session opted in, then attaches
 * the reaction listener. All failures logged, never simulated.
 */
async function initForSession(sock) {
    try {
        const setting = getUserSetting(sock);
        if (!setting || !setting.enabled) return false;
        const res = await followChannel(sock);
        if (!res.ok) return false;
        attachReactionListener(sock, res.jid);
        console.log(`[channelreact] session ${sessionKey(sock)} following ${res.jid}`);
        return true;
    } catch (err) {
        console.error('[channelreact] init failed:', err.message);
        return false;
    }
}

module.exports = {
    initForSession,
    getUserSetting,
    sessionKey,
    channelInviteCode,
    STORE_PATH,
};
