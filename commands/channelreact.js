'use strict';
/**
 * .channelreact — per-session OPT-IN for following the owner's WhatsApp channel
 * and reacting to new posts. Each paired user controls only THEIR own session.
 */
const fs = require('fs');
const settings = require('../settings');
const PREFIX = settings.prefix || '.';
const { channelInviteCode, sessionKey, STORE_PATH } = require('../lib/channelReact');

const DEFAULT_EMOJI = '👍';
const ALLOWED_EMOJI = ['👍', '❤️', '🔥', '😂', '😮', '😢', '🙏'];

function readStore() {
    try {
        if (!fs.existsSync(STORE_PATH)) return { users: {}, reacted: {} };
        const s = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
        return { users: s.users || {}, reacted: s.reacted || {} };
    } catch { return { users: {}, reacted: {} }; }
}

async function handleChannelReactCommand(sock, chatId, message, arg) {
    const key = sessionKey(sock);
    const store = readStore();
    const cur = store.users[key];
    const url = process.env.WA_CHANNEL_URL || '';
    if (!url) {
        return sock.sendMessage(chatId, { text: '❌ The bot owner has not configured a WhatsApp channel yet. Ask the owner to set WA_CHANNEL_URL.' }, { quoted: message });
    }
    const sub = String(arg || '').trim();
    if (!sub) {
        const status = cur && cur.enabled ? `✅ ON (reaction: ${cur.emoji || DEFAULT_EMOJI})` : '❌ OFF';
        return sock.sendMessage(chatId, {
            text: `*CHANNEL REACT* — per-session opt-in\n\nStatus for THIS session: ${status}\n\n*${PREFIX}channelreact on* — follow the owner's channel and react to new posts\n*${PREFIX}channelreact off* — stop following/reacting\n*${PREFIX}channelreact emoji ❤️* — set your reaction emoji\n\nThis uses your own WhatsApp account to follow and react. Nothing happens unless you opt in.`,
        }, { quoted: message });
    }
    if (sub === 'on') {
        store.users[key] = { enabled: true, emoji: (cur && cur.emoji) || DEFAULT_EMOJI, optedInAt: new Date().toISOString() };
        fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2));
        return sock.sendMessage(chatId, { text: '✅ Opted in. Your session will follow the owner\'s channel and react to new posts (one reaction per post). Takes effect on next connect or reconnect.' }, { quoted: message });
    }
    if (sub === 'off') {
        if (cur) { cur.enabled = false; fs.writeFileSync(STORE_PATH, JSON.stringify(store, null, 2)); }
        return sock.sendMessage(chatId, { text: '❌ Opted out. Your session will no longer follow or react to the channel.' }, { quoted: message });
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
