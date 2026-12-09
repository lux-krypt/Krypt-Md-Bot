'use strict';
const settings = require('../settings');

/**
 * .owner — share the owner's contact (Telegram). Phone numbers are never exposed.
 */
async function ownerCommand(sock, chatId, message) {
    const botOwner = settings.botOwner || 'Lux Krypt Md';
    const telegram = 'https://t.me/lux_krypt';
    const channel = 'https://whatsapp.com/channel/0029Vb8XnPnHVvTeZkCu4k40';
    await sock.sendMessage(chatId, {
        text:
            `👑 *${botOwner}* — Owner Contact\n\n` +
            `✈️ Telegram: ${telegram}\n` +
            `📢 WhatsApp Channel: ${channel}\n\n` +
            `_Reach out on Telegram for support._`,
    }, { quoted: message });
}

module.exports = ownerCommand;
