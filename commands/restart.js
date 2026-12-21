const fs = require('fs');
const path = require('path');
const isOwnerOrSudo = require('../lib/isOwner');
const { isAuthorizedOwnerSession } = require('../lib/isOwner');

async function restartCommand(sock, chatId, message, senderId, confirmed = false) {
    const isOwner = isAuthorizedOwnerSession(sock) &&
        (message.key?.fromMe || await isOwnerOrSudo(senderId, sock, chatId));
    if (!isOwner) {
        return sock.sendMessage(chatId, { text: '❌ This command is restricted to the paired bot Owner.' }, { quoted: message });
    }

    // Interactive confirmation (buttons where supported; .restart confirm works everywhere)
    if (!confirmed && String(message.message?.conversation || message.message?.extendedTextMessage?.text || '').trim() !== PREFIX + 'restart confirm') {
        try {
            const { sendButtons } = require('../lib/buttons');
            await sendButtons(sock, chatId, {
                text: '⚠️ *Confirm restart*\n\nThe bot process will reboot — sessions and credentials are preserved.',
                footer: 'Lux Krypt Md',
                buttons: [
                    { id: 'confirm_restart', label: '✅ Yes, restart now' },
                    { id: 'cancel_restart', label: '❌ Cancel' },
                ],
                quoted: message,
            });
            return;
        } catch { /* fall through to text confirm */ }
        return sock.sendMessage(chatId, { text: '⚠️ Confirm with *' + PREFIX + 'restart confirm* to reboot the bot.' }, { quoted: message });
    }

    // Save restart state so index.js sends a "Restart Complete" message upon connection
    try {
        const dataDir = path.join(__dirname, '../data');
        if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
        fs.writeFileSync(path.join(dataDir, 'restartState.json'), JSON.stringify({ chatId, timestamp: Date.now() }));
    } catch { /* ignore */ }

    try {
        await sock.sendMessage(chatId, { react: { text: '🔄', key: message.key } });
    } catch { /* ignore */ }

    await sock.sendMessage(chatId, {
        text: `╭─〔 🔄 *RESTARTING* 〕─╮\n│\n│  ⚡ *Lux Krypt Md Bot is rebooting…*\n│  ⏳ _Please wait a few seconds._\n│\n╰─────────────────────────╯\n\n_Lux Krypt Md_ ⚡`
    }, { quoted: message });

    setTimeout(() => {
        process.exit(0);
    }, 1200);
}

module.exports = restartCommand;
