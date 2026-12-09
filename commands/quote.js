'use strict';
// Live-audit fix: dead gifted API replaced with ZenQuotes (verified working),
// with a local fallback set.
const axios = require('axios');

const FALLBACK = [
    ['The more you give, the more comes back to you.', 'Napoleon Hill'],
    ['Simplicity is the ultimate sophistication.', 'Leonardo da Vinci'],
    ['What we know is a drop, what we don\'t know is an ocean.', 'Isaac Newton'],
    ['Discipline equals freedom.', 'Jocko Willink'],
    ['It always seems impossible until it is done.', 'Nelson Mandela'],
];

module.exports = async function quoteCommand(sock, chatId, message) {
    let text, author;
    try {
        const { data } = await axios.get('https://zenquotes.io/api/random', { timeout: 10000 });
        text = data[0].q; author = data[0].a;
        if (!text) throw new Error('Empty response');
    } catch (e) {
        console.error('[quote]', e.message);
        [text, author] = FALLBACK[Math.floor(Math.random() * FALLBACK.length)];
    }
    await sock.sendMessage(chatId, {
        text: `╭━═『 *DAILY WISDOM* 』━╮\n╰━━━━━━━━━━━━━━━╯\n\n"${text}"\n\n— *${author}*\n\n_Lux Krypt Md_ ⚡`,
    }, { quoted: message });
};
