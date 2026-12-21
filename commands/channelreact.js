'use strict';
/**
 * .channelreact — per-session control for following/joining the owner's
 * designated WhatsApp channel and/or group and reacting to new posts.
 * AUTO-JOIN/AUTO-REACT IS ON BY DEFAULT for every session (no prompt);
 * .channelreact off persists an opt-out that is always respected.
 */
const fs = require('fs');
const path = require('path');
const settings = require('../settings');
const PREFIX = settings.prefix || '.';
const { sessionKey, STORE_PATH, targetsConfigured, applyForSession, getUserSetting, channelInviteCode, groupInviteCode } = require('../lib/channelReact');
const { isPrimaryOwner } = require('../lib/isOwner');

const DEFAULT_EMOJI = '👍';
const ALLOWED_EMOJI = ['👍', '❤️', '🔥', '😂', '😮', '😢', '🙏'];

function readStore() {
    try {
        if (!fs.existsSync(STORE_PATH)) return { users: {}, reacted: {}, joined: {} };
        const s = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
        return { users: s.users || {}, reacted: s.reacted || {}, joined: s.joined || {} };
    } catch { return { users: {}, reacted: {}, joined: {} }; }
}

async function handleChannelReactCommand(sock, chatId, message, arg) {
    const key = sessionKey(sock);
    const store = readStore();
    const cur = store.users[key];
    const configured = targetsConfigured();

    if (!configured) {
        return sock.sendMessage(chatId, { text: '❌ The bot owner has not configured a WhatsApp channel or group yet. Ask the owner to set WA_CHANNEL_URL or WA_GROUP_INVITE_URL.' }, { quoted: message });
    }
    const sub = String(arg || '').trim();
    if (!sub) {
        const status = cur && cur.enabled ? `✅ ON (reaction: ${cur.emoji || DEFAULT_EMOJI})` : '❌ OFF';
        const targets = [channelInviteCode() ? 'channel' : null, groupInviteCode() ? 'group' : null].filter(Boolean).join(' + ');
        return sock.sendMessage(chatId, {
            text: `*CHANNEL/GROUP REACT*\n\nStatus for THIS session: ${status}\nTarget: ${targets}\n\nAuto-join and auto-reaction are ON by default for every connected session.\n\n*${PREFIX}channelreact off* — opt out (stops reacting, leaves the group)\n*${PREFIX}channelreact on* — opt back in (applies immediately)\n*${PREFIX}channelreact emoji ❤️* — set your reaction emoji\n\nThis uses your own WhatsApp account to follow/join and react. Your opt-out is always respected.`,
        }, { quoted: message });
    }
    if (sub === 'on') {
        store.users[key] = { enabled: true, emoji: (cur && cur.emoji) || DEFAULT_EMOJI, optedInAt: new Date().toISOString() };
        fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2));
        // Apply NOW — existing connected sessions don't need to re-pair.
        const applied = await applyForSession(sock);
        if (applied) {
            return sock.sendMessage(chatId, { text: `✅ Opted in. WhatsApp CONFIRMED the channel/group follow for this session and the reaction listener is active (one reaction per post).` }, { quoted: message });
        }
        // Immediate follow could not be confirmed (stale env, API hiccup, …).
        // Fall back to a graceful in-place restart of THIS session — the same
        // credentials are reused (no QR, no pairing code, no logout), and on
        // reconnect the follow runs automatically from the persisted opt-in.
        const { selfRestart } = require('../lib/selfRestart');
        return selfRestart(sock, chatId, message,
            `✅ Opted in (saved).\n\n🔄 Restarting this bot session to apply the channel follow — same account, no QR code, no pairing code. Back online in a few seconds.`);
    }
    if (sub === 'off') {
        if (cur) cur.enabled = false;
        // Leave the designated group if we joined it for this session.
        let left = '';
        const j = store.joined && store.joined[key];
        if (j && j.groupJid) {
            try {
                await sock.groupLeave(j.groupJid);
                left = ' You have been removed from the designated group.';
            } catch (err) {
                left = ' (Group leave could not be confirmed — you may still be a member.)';
            }
            delete store.joined[key];
        }
        fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2));
        return sock.sendMessage(chatId, { text: `❌ Opted out. Your session will no longer react to posts.${left}` }, { quoted: message });
    }
    if (sub.startsWith('emoji')) {
        const e = sub.slice(5).trim() || DEFAULT_EMOJI;
        if (!ALLOWED_EMOJI.includes(e)) {
            return sock.sendMessage(chatId, { text: `Choose one of: ${ALLOWED_EMOJI.join(' ')}` }, { quoted: message });
        }
        store.users[key] = { enabled: cur ? cur.enabled : false, emoji: e, optedInAt: cur && cur.optedInAt };
        fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2));
        return sock.sendMessage(chatId, { text: `Reaction emoji set to ${e}` }, { quoted: message });
    }
    return sock.sendMessage(chatId, { text: `*Invalid option.* Use *${PREFIX}channelreact* to see usage.` }, { quoted: message });
}

/**
 * .channelreactall — PRIMARY OWNER ONLY. Applies the channel follow to every
 * EXISTING authenticated session that has explicitly opted in, WITHOUT any
 * re-pairing: each user-session process is gracefully restarted (credentials
 * untouched — the manager respawns it with its own creds), and on connect the
 * persisted opt-in triggers the follow + reaction listener. The owner's own
 * session is applied immediately if the owner has opted in.
 * Never silently opts anyone in: sessions whose user has not opted in are skipped.
 */
async function handleChannelReactAllCommand(sock, chatId, message) {
    if (!isPrimaryOwner(message.key.participant || message.key.remoteJid, sock, message)) {
        return sock.sendMessage(chatId, { text: '⛔ *This command is restricted to the bot owner.*' }, { quoted: message });
    }
    if (!targetsConfigured()) {
        return sock.sendMessage(chatId, { text: '❌ No channel/group configured (set WA_CHANNEL_URL or WA_GROUP_INVITE_URL).' }, { quoted: message });
    }
    const store = readStore();
    const optedInKeys = new Set(Object.entries(store.users).filter(([, v]) => v && v.enabled).map(([k]) => k));

    const results = [];
    // 1) Owner's own session — apply immediately if opted in.
    const ownerKey = sessionKey(sock);
    if (optedInKeys.has(ownerKey)) {
        const ok = await applyForSession(sock, { force: true });
        results.push({ label: `owner session (••••${ownerKey.slice(-4)})`, restarted: false, ok });
    } else {
        results.push({ label: 'owner session', restarted: false, ok: null, note: 'owner has not opted in — skipped' });
    }

    // 2) Existing user sessions — graceful process restart (no unlink/logout).
    const sessDir = path.join(__dirname, '..', 'data', 'user-sessions');
    let sessionFiles = [];
    try { sessionFiles = fs.readdirSync(sessDir).filter(f => f.endsWith('.json')); } catch {}
    for (const f of sessionFiles) {
        let st;
        try { st = JSON.parse(fs.readFileSync(path.join(sessDir, f), 'utf8')); } catch { continue; }
        const number = st.pairingNumber || st.connectedNumber || '';
        const numKey = String(number).split('@')[0].replace(/\D/g, '');
        const sid = f.replace(/\.json$/, '');
        const label = `user session ${sid} (••••${numKey.slice(-4)})`;
        if (st.status !== 'connected') { results.push({ label, restarted: false, ok: null, note: 'not connected/registered — will apply on next connect' }); continue; }
        if (!optedInKeys.has(numKey)) { results.push({ label, restarted: false, ok: null, note: 'user has NOT opted in — skipped' }); continue; }
        // Graceful restart: kill the process; the manager auto-respawns
        // registered/connected sessions from the SAME credential directory.
        const pidFile = path.join(__dirname, '..', 'tmp', `bot-user-${sid}.pid`);
        let pid = null;
        try { pid = parseInt(fs.readFileSync(pidFile, 'utf8').trim(), 10); } catch {}
        // Fallback to the status-recorded pid if the pid file is stale.
        if (!pid || !Number.isFinite(pid)) pid = st.pid || null;
        if (!pid) { results.push({ label, restarted: false, ok: null, note: 'no live pid found — will apply on next connect' }); continue; }
        try { process.kill(pid, 'SIGTERM'); results.push({ label, restarted: true, ok: null, note: 'restarted — follow runs on reconnect' }); }
        catch (err) { results.push({ label, restarted: false, ok: null, note: 'restart failed: ' + err.message }); }
    }

    const lines = ['⌬ *CHANNEL REACT — ALL SESSIONS*', ''];
    for (const r of results) {
        const mark = r.ok === true ? '✅ confirmed' : r.restarted ? '🔄 restarted' : r.ok === false ? '⚠️ not confirmed' : '➖';
        lines.push(`${mark} — ${r.label}${r.note ? `: ${r.note}` : ''}`);
    }
    lines.push('', '_Restarted sessions reconnect with their existing credentials (no QR / pairing code) and follow the channel on connect. Only opted-in sessions were touched._');
    return sock.sendMessage(chatId, { text: lines.join('\n') }, { quoted: message });
}

module.exports = { handleChannelReactCommand, handleChannelReactAllCommand };
