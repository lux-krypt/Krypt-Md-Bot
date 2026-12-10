'use strict';
/**
 * .channelreact — per-session OPT-IN for following/joining the owner's
 * designated WhatsApp channel and/or group and reacting to new posts.
 * Each paired user controls only THEIR own session. Opt-in applies
 * IMMEDIATELY to already-connected sessions (no re-pairing).
 */
const fs = require('fs');
const settings = require('../settings');
const PREFIX = settings.prefix || '.';
const { sessionKey, STORE_PATH, targetsConfigured, applyForSession, getUserSetting, channelInviteCode, groupInviteCode } = require('../lib/channelReact');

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
            text: `*CHANNEL/GROUP REACT* — per-session opt-in\n\nStatus for THIS session: ${status}\nTarget: ${targets}\n\n*${PREFIX}channelreact on* — follow/join and react to new posts (applies immediately)\n*${PREFIX}channelreact off* — stop reacting and leave the group\n*${PREFIX}channelreact emoji ❤️* — set your reaction emoji\n\nThis uses your own WhatsApp account to follow/join and react. Nothing happens unless you opt in.`,
        }, { quoted: message });
    }
    if (sub === 'on') {
        store.users[key] = { enabled: true, emoji: (cur && cur.emoji) || DEFAULT_EMOJI, optedInAt: new Date().toISOString() };
        fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2));
        // Apply NOW — existing connected sessions don't need to re-pair.
        const applied = await applyForSession(sock);
        const note = applied
            ? 'Follow/join confirmed by WhatsApp where supported.'
            : 'Saved. It will apply on your next connect; nothing was confirmed yet.';
        return sock.sendMessage(chatId, { text: `✅ Opted in. Your session will follow/join the owner's ${[channelInviteCode() ? 'channel' : null, groupInviteCode() ? 'group' : null].filter(Boolean).join(' and ')} and react to new posts (one reaction per post).\n\n${applied ? note : note}` }, { quoted: message });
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

module.exports = { handleChannelReactCommand };
