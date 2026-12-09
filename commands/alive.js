const PREFIX = require('../settings').prefix || '.';
const settings = require('../settings');

async function aliveCommand(sock, chatId, message) {
    try {
        const t = process.uptime();
        const h = Math.floor(t / 3600);
        const m = Math.floor((t % 3600) / 60);
        const s = Math.floor(t % 60);
        const ver = settings.version || '1.0.0';
        const mode = settings.commandMode || 'public';

        const msg = [
            `⚡ *LUX KRYPT MD BOT* ⚡`,
            `🤖 Alive & Running!\n`,
            `▸ ✅ *Status:*  Online`,
            `▸ ⏱️ *Uptime:*  ${h}h ${m}m ${s}s`,
            `▸ 🔧 *Version:* v${ver}`,
            `▸ ⚙️ *Mode:*    ${mode}\n`,
            `🎬 Movie search  →  *${PREFIX}movie*`,
            `🤖 AI assistant  →  *${PREFIX}gpt*`,
            `📋 All commands  →  *${PREFIX}menu*`,
            `📖 Descriptions  →  *${PREFIX}help*\n`,
            `📢 *Lux Krypt Md WhatsApp Channel:*`,
            `https://whatsapp.com/channel/0029Vb8XnPnHVvTeZkCu4k40\n`,
            `_Lux Krypt Md_ ⚡`,
        ].join('\n');

        await sock.sendMessage(chatId, { text: msg }, { quoted: message });
    } catch (error) {
        console.error('Error in alive command:', error);
        await sock.sendMessage(chatId, { text: '✅ Lux Krypt Md is alive and running!' }, { quoted: message });
    }
}

async function communityCommand(sock, chatId, message) {
    await sock.sendMessage(chatId, {
        text:
            `👥 *LUX KRYPT MD COMMUNITY*\n\n` +
            `📢 *Lux Krypt Md WhatsApp Channel*\nhttps://whatsapp.com/channel/0029Vb8XnPnHVvTeZkCu4k40\n\n` +
            `_Lux Krypt Md_ ⚡`,
    }, { quoted: message });
}

module.exports = { aliveCommand, communityCommand };
