'use strict';
/**
 * User-level preference commands.
 *
 * Regular users can toggle their OWN preferences. The bot's behaviour then
 * honours the user's choice for interactions involving that user only.
 * The owner's global configuration files are never modified by regular users;
 * when a user has no personal override, the owner's global setting applies.
 *
 * Owner (paired session) running these commands keeps the existing GLOBAL
 * behaviour — the original handler is invoked unchanged.
 */
const userSettings = require('../lib/user-settings');
const PREFIX = require('../settings').prefix || '.';
const fs = require('fs');
const path = require('path');

function readDataJson(name, fallback) {
    try { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', name), 'utf8')); }
    catch { return fallback; }
}

// Global (owner-configured) defaults per preference key.
const GLOBAL = {
    autostatus:   () => readDataJson('autoStatus.json', { enabled: false }).enabled === true,
    antidelete:   () => readDataJson('antidelete.json', { enabled: false }).enabled === true,
    antiviewonce: () => readDataJson('antiviewonce.json', { enabled: false }).enabled === true,
    autoreact:    () => readDataJson('autoreact.json', { enabled: false }).enabled === true,
    autotyping:   () => readDataJson('autotyping.json', { enabled: false }).enabled === true,
    autoread:     () => readDataJson('autoread.json', { enabled: false }).enabled === true,
    autorecording:() => readDataJson('autorecording.json', { enabled: false }).enabled === true,
    statuslike:   () => readDataJson('autoreactstatus.json', { enabled: false }).enabled === true,
    alwaysonline: () => readDataJson('alwaysonline.json', { enabled: true }).enabled === true,
};

const LABELS = {
    autostatus: 'Auto status view',
    antidelete: 'Anti-delete',
    antiviewonce: 'Anti view-once',
    autoreact: 'Auto react',
    autotyping: 'Auto typing',
    autoread: 'Auto read',
    autorecording: 'Auto recording',
    statuslike: 'Status auto-like',
    alwaysonline: 'Always online (presence)',
};

function globalDefault(key) {
    const fn = GLOBAL[key];
    try { return fn ? fn() : false; } catch { return false; }
}

/** Effective preference for a user: personal override, else owner global. */
function userEffective(userId, key) {
    const mine = userSettings.get(userId, key);
    return mine !== undefined ? mine : globalDefault(key);
}

/**
 * Dispatcher wrapper for a preference command.
 * Owner → run the original global handler unchanged.
 * Regular user → read/toggle their personal preference.
 */
async function prefCommand(key, sock, chatId, senderId, message, userMessage, isOwner, globalHandler) {
    const label = LABELS[key] || key;
    const arg = (userMessage || '').trim().split(/\s+/).slice(1).join(' ').toLowerCase();

    if (isOwner) {
        // Owner keeps full global control through the original handler.
        if (globalHandler) await globalHandler();
        return;
    }

    const mine = userSettings.get(senderId, key);
    const glob = globalDefault(key);

    if (!arg || arg === 'status') {
        const state = mine !== undefined ? (mine ? 'ON' : 'OFF') : 'not set';
        return sock.sendMessage(chatId, {
            text: `⌬ *${label.toUpperCase()} — YOUR PREFERENCE*\n\n` +
                `┃ Your setting : *${state}*\n` +
                `┃ Bot default  : *${glob ? 'ON' : 'OFF'}* (owner)\n\n` +
                (key === 'alwaysonline'
                    ? 'ℹ Presence uses WhatsApp-supported updates only — the bot cannot stay online without an internet connection or outside WhatsApp\'s normal connection requirements.\n\n'
                    : 'ℹ Applies to *your* chats with the bot only. Other users and the owner\'s global configuration are not affected. Settings persist across restarts.\n\n') +
                `› ${PREFIX}${key} on | off | status`,
        }, { quoted: message });
    }

    if (!['on', 'off'].includes(arg)) {
        return sock.sendMessage(chatId, { text: `⌘ Usage: ${PREFIX}${key} on | off | status` }, { quoted: message });
    }

    const val = arg === 'on';
    userSettings.set(senderId, key, val);
    return sock.sendMessage(chatId, {
        text: `✅ ${label} is now *${val ? 'ON' : 'OFF'}* for you (saved to your personal preferences; persists across restarts).\n_${label} automation is applied to your chats with the bot only — the owner's global setting and other users' preferences are unaffected._`,
    }, { quoted: message });
}

module.exports = { prefCommand, userEffective, globalDefault, LABELS };
