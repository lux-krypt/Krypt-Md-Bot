'use strict';
// Live-audit fix: api.gifted.co.ke is dead (verified 5xx/empty during audit).
// Replaced with working free sources: icanhazdadjoke / Chuck Norris / JokeAPI,
// with a small local fallback so the command never goes dead.
const axios = require('axios');

const FALLBACK_JOKES = [
    ['Why do programmers prefer dark mode?', 'Because light attracts bugs.'],
    ['Why did the developer go broke?', 'Because he used up all his cache.'],
    ['There are 10 types of people in the world.', 'Those who understand binary and those who don\'t.'],
    ['Why do Java developers wear glasses?', 'Because they don\'t C#.'],
    ['A SQL query walks into a bar, approaches two tables and asks…', '"May I join you?"'],
];

async function jokeCommand(sock, chatId, message) {
    try {
        const source = Math.floor(Math.random() * 3);
        let setup, punchline;
        if (source === 0) {
            const { data } = await axios.get('https://icanhazdadjoke.com/', { headers: { Accept: 'application/json' }, timeout: 10000 });
            setup = data.joke; punchline = '';
        } else if (source === 1) {
            const { data } = await axios.get('https://api.chucknorris.io/jokes/random', { timeout: 10000 });
            setup = data.value; punchline = '';
        } else {
            const { data } = await axios.get('https://v2.jokeapi.dev/joke/Programming,Misc?blacklistFlags=nsfw,racist,sexist', { timeout: 10000 });
            if (data.type === 'single') { setup = data.joke; punchline = ''; }
            else { setup = data.setup; punchline = data.delivery; }
        }
        const text = punchline ? `${setup}\n\n${punchline}` : setup;
        await sock.sendMessage(chatId, {
            text: `😂 *JOKE OF THE DAY*\n\n${text}\n\n_Lux Krypt Md_ ⚡`,
        }, { quoted: message });
    } catch (err) {
        console.error('[joke]', err.message);
        const [s, p] = FALLBACK_JOKES[Math.floor(Math.random() * FALLBACK_JOKES.length)];
        await sock.sendMessage(chatId, {
            text: `😂 *JOKE OF THE DAY*\n\n${s}\n\n${p}\n\n_Lux Krypt Md_ ⚡`,
        }, { quoted: message });
    }
}

module.exports = jokeCommand;
