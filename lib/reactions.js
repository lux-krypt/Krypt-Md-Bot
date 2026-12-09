const PREFIX = require('../settings').prefix || '.';
const fs = require('fs');
const path = require('path');

// Per-command emoji map — prefix matched (longest wins)
const COMMAND_EMOJIS = {
    // AI
    [PREFIX+'ai']: '🤖', [PREFIX+'ask']: '🤖', [PREFIX+'gpt4o']: '🤖', [PREFIX+'gptlarge']: '🤖', [PREFIX+'gptfast']: '🤖',
    [PREFIX+'gpt']: '🤖', [PREFIX+'gemini']: '🤖', [PREFIX+'mistral']: '🤖', [PREFIX+'qwen']: '🤖',
    [PREFIX+'imagine']: '🎨', [PREFIX+'flux']: '🎨', [PREFIX+'txt2img']: '🎨', [PREFIX+'sora']: '🎨',
    // Downloads
    [PREFIX+'play']: '🎵', [PREFIX+'song']: '🎵', [PREFIX+'ytaudio']: '🎵', [PREFIX+'ytaudiodoc']: '🎵', [PREFIX+'ytvideo']: '📹', [PREFIX+'ytmp4']: '📹', [PREFIX+'video']: '📹',
    [PREFIX+'tiktok']: '📥', [PREFIX+'tt']: '📥', [PREFIX+'instagram']: '📥', [PREFIX+'facebook']: '📥',
    [PREFIX+'spotify']: '🎵', [PREFIX+'apk']: '📦', [PREFIX+'gitclone']: '📦',
    // Movies / Streaming
    [PREFIX+'apimovie']: '🎬', [PREFIX+'moviesub']: '📜', [PREFIX+'movietrailer']: '🎬', [PREFIX+'movie']: '🎬', [PREFIX+'animeinfo']: '🎌', [PREFIX+'anime']: '🎬',
    [PREFIX+'net9ja']: '🎬', [PREFIX+'trending']: '🎬', [PREFIX+'upcoming']: '🎬', [PREFIX+'schedule']: '🎬',
    [PREFIX+'livesearch']: '📺', [PREFIX+'livestream']: '📺', [PREFIX+'live']: '📺',
    // Manga
    [PREFIX+'manga']: '📚',
    // Group management
    [PREFIX+'kick']: '🛡️', [PREFIX+'promote']: '🛡️', [PREFIX+'demote']: '🛡️',
    [PREFIX+'unmute']: '🛡️', [PREFIX+'mute']: '🛡️', [PREFIX+'unban']: '🛡️', [PREFIX+'ban']: '🛡️',
    [PREFIX+'clearwarn']: '🛡️', [PREFIX+'warnings']: '🛡️', [PREFIX+'warn']: '🛡️',
    [PREFIX+'antibadword']: '🛡️', [PREFIX+'antilink']: '🛡️', [PREFIX+'antitag']: '🛡️',
    [PREFIX+'hidetag']: '🛡️', [PREFIX+'tagall']: '🛡️', [PREFIX+'tag']: '🛡️',
    [PREFIX+'listadmins']: '🛡️', [PREFIX+'listonline']: '🛡️', [PREFIX+'membercount']: '🛡️',
    [PREFIX+'groupinfo']: '🛡️', [PREFIX+'grouplink']: '🛡️', [PREFIX+'resetlink']: '🛡️',
    [PREFIX+'topmembers']: '🛡️', [PREFIX+'welcome']: '🛡️', [PREFIX+'goodbye']: '🛡️',
    [PREFIX+'pin']: '📌', [PREFIX+'unpin']: '📌',
    // Sports
    [PREFIX+'soccerstandings']: '🏆', [PREFIX+'nbastandings']: '🏆', [PREFIX+'nflstandings']: '🏆',
    [PREFIX+'sportsteam']: '🏆', [PREFIX+'sportsplayer']: '🏆', [PREFIX+'livescores']: '🏆',
    [PREFIX+'scoreboard']: '🏆', [PREFIX+'sports']: '🏆',
    [PREFIX+'flivescore']: '⚽', [PREFIX+'fls']: '⚽', [PREFIX+'fstream']: '📡', [PREFIX+'fstreaming']: '📡',
    [PREFIX+'fplayer']: '👤', [PREFIX+'fteam']: '🏟️', [PREFIX+'fvenue']: '🏟️',
    [PREFIX+'fnews']: '📰', [PREFIX+'footballnews']: '📰', [PREFIX+'fleagues']: '🏆',
    [PREFIX+'eplstand']: '🏆', [PREFIX+'eplmatches']: '📅', [PREFIX+'eplupcoming']: '📅', [PREFIX+'eplfixtures']: '📅',
    [PREFIX+'laligastand']: '🏆', [PREFIX+'laligamatches']: '📅', [PREFIX+'laligaupcoming']: '📅', [PREFIX+'laligafixtures']: '📅',
    [PREFIX+'bundesstand']: '🏆', [PREFIX+'bundesliga']: '🏆',
    [PREFIX+'blive']: '🏀', [PREFIX+'bball']: '🏀',
    [PREFIX+'charquote']: '💬', [PREFIX+'showquote']: '💬',
    // Ephoto
    [PREFIX+'ephoto']: '🎨', [PREFIX+'ephoto2']: '🎨', [PREFIX+'ephotolist']: '🎨',
    // URL Shorteners
    [PREFIX+'tinyurl']: '🔗', [PREFIX+'cleanuri']: '🔗', [PREFIX+'vgd']: '🔗',
    [PREFIX+'rebrandly']: '🔗', [PREFIX+'vurl']: '🔗', [PREFIX+'adfoc']: '🔗', [PREFIX+'ssur']: '🔗',
    // Crypto
    [PREFIX+'cryptotrand']: '💰', [PREFIX+'cryptoconv']: '💰', [PREFIX+'cryptotop']: '💰', [PREFIX+'crypto']: '💰',
    // Tools & utilities
    [PREFIX+'get']: '🌐', [PREFIX+'fetch']: '🌐', [PREFIX+'api']: '🌐',
    [PREFIX+'weather']: '🌤️', [PREFIX+'translate']: '🌐', [PREFIX+'tts']: '🔊', [PREFIX+'ss']: '📸',
    [PREFIX+'createqr']: '📱', [PREFIX+'carbon']: '💻', [PREFIX+'imgscan']: '🔍', [PREFIX+'removebg']: '✂️',
    [PREFIX+'remini']: '✨', [PREFIX+'netinfo']: '🌐', [PREFIX+'url']: '🔗',
    [PREFIX+'tempmail']: '📧', [PREFIX+'vcf']: '📇',
    // Fun & social
    [PREFIX+'funjokes']: '😂', [PREFIX+'joke']: '😂', [PREFIX+'dare']: '🎯', [PREFIX+'truth']: '🎯',
    [PREFIX+'rizz']: '😏', [PREFIX+'meme']: '🐸', [PREFIX+'waifu']: '🌸', [PREFIX+'eightball']: '🎱',
    [PREFIX+'trivia']: '🧠', [PREFIX+'hangman']: '🎮', [PREFIX+'tictactoe']: '🎮',
    [PREFIX+'ship']: '💕', [PREFIX+'simp']: '🥺', [PREFIX+'wasted']: '💀',
    [PREFIX+'roast']: '🔥', [PREFIX+'insult']: '🔥', [PREFIX+'compliment']: '🌹',
    [PREFIX+'flirt']: '😍', [PREFIX+'advice']: '💡', [PREFIX+'quote']: '📖',
    // Stickers / image
    [PREFIX+'stickertelegram']: '🖼️', [PREFIX+'stickercrop']: '🖼️', [PREFIX+'sticker']: '🖼️',
    [PREFIX+'attp']: '✍️', [PREFIX+'emojimix']: '🎨',
    // Search / stalk
    [PREFIX+'ytsearch']: '🔍', [PREFIX+'yts']: '🔍', [PREFIX+'wallpaper']: '🖼️', [PREFIX+'pinterest']: '🖼️',
    [PREFIX+'lyrics']: '🎵', [PREFIX+'slyrics']: '🎵', [PREFIX+'news']: '📰',
    [PREFIX+'gsearch']: '🔍', [PREFIX+'gimage']: '🖼️', [PREFIX+'ttsearch']: '🎵',
    [PREFIX+'chord']: '🎸', [PREFIX+'hearthis']: '🎧', [PREFIX+'scsearch']: '☁️',
    [PREFIX+'npmpkg']: '📦', [PREFIX+'happymod']: '📱', [PREFIX+'wattpad']: '📖',
    [PREFIX+'stickersearch']: '🎭',
    [PREFIX+'ttstalk']: '👀', [PREFIX+'ghstalk']: '👀', [PREFIX+'igstalk']: '👀', [PREFIX+'twstalk']: '👀',
    [PREFIX+'steamstalk']: '👀',
    // Textpro
    [PREFIX+'textpro']: '✨',
    // Code AI
    [PREFIX+'codeai']: '💻',
    // WA ID tools
    [PREFIX+'phone']: '📱', [PREFIX+'lid']: '🔑', [PREFIX+'jid']: '📟', [PREFIX+'jidp']: '✅',
    // Tempgen
    [PREFIX+'tempphone']: '📞', [PREFIX+'smsinbox']: '📬',
    // Bible / religion
    [PREFIX+'bible']: '✝️',
    // Start / info
    [PREFIX+'autoupdate']: '🔄', [PREFIX+'update']: '🔄',
    [PREFIX+'menu']: '📋', [PREFIX+'help']: '📋',
    [PREFIX+'ping']: '🏓', [PREFIX+'alive']: '💚', [PREFIX+'uptime']: '⏱️',
    [PREFIX+'owner']: '👤', [PREFIX+'settings']: '⚙️', [PREFIX+'calc']: '🧮',
    // Session
    [PREFIX+'pair']: '🔐', [PREFIX+'unpair']: '🔌',
    // Owner tools
    [PREFIX+'autotyping']: '⌨️', [PREFIX+'autoread']: '👁️', [PREFIX+'autostatus']: '🔁',
    [PREFIX+'autoreact']: '⚡', [PREFIX+'areact']: '⚡',
    [PREFIX+'anticall']: '🚫', [PREFIX+'pmblocker']: '🚫',
    [PREFIX+'mode']: '🔧', [PREFIX+'block']: '🚫', [PREFIX+'unblock']: '✅',
    [PREFIX+'bc']: '📢', [PREFIX+'clearsession']: '🗑️', [PREFIX+'cleartmp']: '🗑️',
    [PREFIX+'savestatus']: '💾', [PREFIX+'afk']: '😴',
    [PREFIX+'antidelete']: '🔒', [PREFIX+'setpp']: '🖼️',
};

// YouTube download aliases
const USER_GROUP_DATA = path.join(__dirname, '../data/userGroupData.json');
const AUTO_REACT_EMOJI = '⚡';

function readUserGroupData() {
    try {
        if (fs.existsSync(USER_GROUP_DATA)) return JSON.parse(fs.readFileSync(USER_GROUP_DATA, 'utf8'));
    } catch (error) { console.error('Error loading user-group data:', error.message); }
    return { groups: [], chatbot: {} };
}

function writeUserGroupData(data) {
    try {
        const dir = path.dirname(USER_GROUP_DATA);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(USER_GROUP_DATA, JSON.stringify(data, null, 2));
    } catch (error) { console.error('Error saving user-group data:', error.message); }
}

function loadAutoReactionGroups() {
    const data = readUserGroupData();
    if (data.autoReactionGroups && typeof data.autoReactionGroups === 'object') return data.autoReactionGroups;
    // Do not carry the old global flag into every group. It is intentionally retired.
    return {};
}

function isAutoReactionEnabled(chatId) {
    if (!chatId || !chatId.endsWith('@g.us')) return false;
    const groups = loadAutoReactionGroups();
    return groups[chatId] === true || groups[chatId]?.enabled === true;
}

function setAutoReaction(chatId, enabled) {
    const data = readUserGroupData();
    data.autoReactionGroups = data.autoReactionGroups && typeof data.autoReactionGroups === 'object'
        ? data.autoReactionGroups : {};
    data.autoReactionGroups[chatId] = { enabled: Boolean(enabled), emoji: AUTO_REACT_EMOJI, updatedAt: Date.now() };
    writeUserGroupData(data);
}

function getEmojiForCommand(userMessage) {
    if (!userMessage) return '⏳';
    const lower = userMessage.toLowerCase().trim();
    const sorted = Object.keys(COMMAND_EMOJIS).sort((a, b) => b.length - a.length);
    for (const prefix of sorted) {
        if (lower === prefix || lower.startsWith(prefix + ' ')) return COMMAND_EMOJIS[prefix];
    }
    return '⏳';
}

async function addCommandReaction(sock, message, userMessage) {
    try {
        if (!message?.key?.id) return;
        await sock.sendMessage(message.key.remoteJid, { react: { text: getEmojiForCommand(userMessage), key: message.key } });
    } catch (error) { console.error('Error adding command reaction:', error.message); }
}

function cleanJid(value) {
    return String(value || '').split(':')[0].split('@')[0];
}

function getMentionedJids(message) {
    const context = message?.message?.extendedTextMessage?.contextInfo
        || message?.message?.imageMessage?.contextInfo
        || message?.message?.videoMessage?.contextInfo
        || {};
    return context.mentionedJid || [];
}

function isBotMentioned(sock, message) {
    const botJids = [sock?.user?.id, sock?.user?.lid]
        .map(cleanJid).filter(Boolean);
    return getMentionedJids(message).some(jid => botJids.includes(cleanJid(jid)));
}

// Auto-react only in enabled groups, and only to paired-owner/sudo messages or
// messages that explicitly mention the bot. This prevents a group-wide reaction storm.
async function handleAutoReactionMessage(sock, chatId, message, isOwnerOrSudo) {
    if (!chatId?.endsWith('@g.us') || message?.key?.fromMe) return false;
    // Effective preference: the sender's personal override (if set) wins,
    // otherwise the owner's per-group auto-react configuration applies.
    {
        const prefSender = message.key.participant || chatId;
        const mine = require('./user-settings').get(prefSender, 'autoreact');
        if (mine !== undefined ? !mine : !isAutoReactionEnabled(chatId)) return false;
    }
    const senderAllowed = Boolean(isOwnerOrSudo);
    if (!senderAllowed && !isBotMentioned(sock, message)) return false;
    try {
        const groups = loadAutoReactionGroups();
        const emoji = groups[chatId]?.emoji || AUTO_REACT_EMOJI;
        await sock.sendMessage(chatId, { react: { text: emoji, key: message.key } });
        return true;
    } catch (error) {
        console.error('Error adding group auto-reaction:', error.message);
        return false;
    }
}

async function handleAreactCommand(sock, chatId, message, isOwner) {
    try {
        if (!chatId?.endsWith('@g.us')) {
            await sock.sendMessage(chatId, { text: '❌ Auto-reactions can only be configured inside a group.', quoted: message });
            return;
        }
        if (!isOwner) {
            await sock.sendMessage(chatId, { text: '❌ This command is only available for the owner or sudo.', quoted: message });
            return;
        }
        const text = message.message?.conversation || message.message?.extendedTextMessage?.text || '';
        const action = text.trim().split(/\s+/)[1]?.toLowerCase();
        const enabled = isAutoReactionEnabled(chatId);
        if (action === 'on') {
            if (enabled) return sock.sendMessage(chatId, { text: 'ℹ️ Auto-reactions are already *enabled* in this group.', quoted: message });
            setAutoReaction(chatId, true);
            return sock.sendMessage(chatId, { text: '✅ Auto-reactions enabled for this group only.\nI will react to paired-owner/sudo messages and messages that tag the bot.', quoted: message });
        }
        if (action === 'off') {
            if (!enabled) return sock.sendMessage(chatId, { text: 'ℹ️ Auto-reactions are already *disabled* in this group.', quoted: message });
            setAutoReaction(chatId, false);
            return sock.sendMessage(chatId, { text: '✅ Auto-reactions disabled for this group.', quoted: message });
        }
        await sock.sendMessage(chatId, {
            text: `⚡ *GROUP AUTO-REACTION*\n\nStatus: *${enabled ? 'enabled' : 'disabled'}*\nScope: this group only\nTargets: paired owner/sudo messages or messages tagging the bot\n\nUse:\n${PREFIX}areact on\n${PREFIX}areact off`,
            quoted: message,
        });
    } catch (error) {
        console.error('Error handling areact command:', error.message);
        await sock.sendMessage(chatId, { text: '❌ Error controlling group auto-reactions.', quoted: message });
    }
}

module.exports = { addCommandReaction, handleAreactCommand, handleAutoReactionMessage, isAutoReactionEnabled };
