'use strict';
/**
 * Interactive buttons helper — uses WhatsApp native buttons where the
 * protocol/client supports them, and degrades gracefully to a numbered
 * plain-text list when the client doesn't render buttons.
 *
 * Buttons are limited to 3 (WhatsApp protocol limit for buttonsMessage).
 */
const MAX_BUTTONS = 3;

async function sendButtons(sock, chatId, { text, footer, buttons = [], quoted = null }) {
    const list = buttons.slice(0, MAX_BUTTONS);
    if (list.length) {
        try {
            return await sock.sendMessage(chatId, {
                text,
                footer: footer || '',
                buttons: list.map(b => ({
                    buttonId: b.id,
                    buttonText: { displayText: b.label },
                    type: 1,
                })),
                headerType: 1,
                ...(quoted ? { quoted } : {}),
            });
        } catch (err) {
            console.error('[buttons] native buttons rejected, falling back to text:', err.message);
        }
    }
    // Clean fallback for clients that don't support buttons.
    let fallback = text;
    if (list.length) {
        fallback += '\n\n' + list.map((b, i) => `▸ ${b.label}${b.hint ? ` — _${b.hint}_` : ''}`).join('\n');
        if (footer) fallback += `\n\n_${footer}_`;
    }
    return sock.sendMessage(chatId, { text: fallback, ...(quoted ? { quoted } : {}) });
}

module.exports = { sendButtons, MAX_BUTTONS };
