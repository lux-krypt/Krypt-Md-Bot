'use strict';
/** Second-pass audit: run arg-taking commands with realistic arguments. */
const fs = require('fs');
const { handleMessages } = require('./main');

const ARGS = {
    ai: 'what is the capital of France?', chatgpt: 'name three colours', gemini: 'hello there',
    deepseek: 'what is 2+2?', kimi: 'hi', claude: 'hi', ask: 'why is the sky blue?',
    research: 'black holes', explain: 'photosynthesis', coder: 'python function to reverse a string',
    debug: 'def f(x) return x*2', write: 'a two-line poem about the sea', grammar: 'i has went to store yesterday',
    summarize: 'WhatsApp is a messaging app owned by Meta. It uses end-to-end encryption for chats. It supports voice notes, video calls, and status updates. Over 2 billion people use it worldwide.',
    imagine: 'a blue crystal palace in the clouds', aiimg: 'a robot drinking coffee', flux: 'neon city at night',
    dalle: 'a cat astronaut', avatar: 'a wise old wizard', anime: 'naruto',
    play: 'shape of you', song: 'shape of you', yt: 'lofi beats', ytmp3: 'https://youtu.be/dQw4w9WgXcQ',
    ytmp4: 'https://youtu.be/dQw4w9WgXcQ', tiktok: 'https://www.tiktok.com/@scout2015/video/6718335390845095173',
    igdl: 'https://www.instagram.com/p/CfVQRt_nXUg/', twitter: 'https://twitter.com/SpaceX/status/1732824684683784516',
    dl: 'https://api.github.com/zen', get: 'https://api.github.com/zen',
    google: 'lux krypt md bot', wiki: 'Mount Everest', news: 'technology', weather: 'London',
    define: 'serendipity', lyrics: 'shape of you', npm: 'axios', github: 'whiskeysockets/baileys',
    country: 'japan', crypto: 'bitcoin', calc: '12 * (3 + 4)', qr: 'hello world', shorturl: 'https://github.com',
    expandurl: 'https://bit.ly/3yk0ZTK', fetch: 'https://api.github.com/zen', ss: 'https://example.com',
    ip: '8.8.8.8', uuid: '', password: '', base64: 'encode hello', binary: 'encode hi', reverse: 'luxkrypt',
    repeat: '3 lux', tts: 'hello there', quiz: '', riddle: '', guess: '', mathgame: '', truth: '', dare: '',
    joke: '', fact: '', quote: '', compliment: '', roast: '', ship: '', balance: '', daily: '', weekly: '',
    claim: '', work: '', leaderboard: '', level: '', rank: '', inventory: '', shop: '', translate: 'french hello world',
    botinfo: '', donate: '', language: '', prefix: '', ping: '', alive: '', runtime: '', owner: '', profile: '',
    menu: '', help: 'groups', settings: '', poll: 'Best bot? | Lux Krypt | Other', members: '',
    setname: 'Lux Krypt Md', setbio: 'Lux Krypt Md — premium WhatsApp system', setprefix: '?',
    setmode: 'public', public: '', autoreply: 'status', alwaysonline: 'status', report: '2348012345678 audit-test message',
    massreact: '123@g.us AAAA-BBBB 💙', masspoll: 'Audit question? | yes | no', confirm: 'ZZZZZZ',
    schedule: '1h audit test task', reminder: '2m audit test reminder', repeat2: '',
    fetch2: '', health: '', speed: '', logs: '5', runtime2: '', cache: '', database: '', config: '',
    sessions: '', commandlist: '', pluginlist: '', plugininfo: 'calc', maintenance: 'status',
    backup: '', broadcast: 'audit broadcast test', enable: 'poll', disable: 'poll', reload: '',
    volume: '', flip: 'luxkrypt', boldtext: 'lux', antilink: 'status', autoread: 'status',
    autoreact: 'status', autotyping: 'status', autorecording: 'status', autostatus: 'status',
    statuslike: 'status', status: '', getstatus: '', statussave: '', vv: '', vv2: '',
    sticker: '', s: '', toimg: '', tomp3: '', tomp4: '', audio: '', video: '', compress: '', rotate: '90',
    audiosticker: '', audioinfo: '', take: 'Lux Krypt', steal: '', tourl: '', groupinfo: '', admins: '',
    link: '', revoke: '', welcome: 'status', goodbye: 'status', requests: '', approve: '', warn: '',
    warnings: '', clearwarnings: '', ban: '', unban: '', muteuser: '', unmuteuser: '', mute: '', unmute: '',
    tagall: '', hidetag: 'audit check', circle: '', remini: '', upscale: '', removebg: '',
};

const sent = [];
const unknownCalls = [];

function makeSock() {
    const base = {
        user: { id: '2348000000000:52@s.whatsapp.net', name: 'Lux Krypt', lid: '9999999:0@lid' },
        public: true,
        sendMessage: async (jid, content) => {
            sent.push({ jid, keys: Object.keys(content), text: String(content.text || content.caption || '') });
            return { key: { id: 'A' + Math.random().toString(36).slice(2), fromMe: true, remoteJid: jid } };
        },
        relayMessage: async () => {},
        react: async () => {},
        readMessages: async () => {},
        sendPresenceUpdate: async () => {},
        profilePictureUrl: async () => { throw new Error('no pic'); },
        groupMetadata: async (jid) => ({
            id: jid, subject: 'Audit Group', size: 3,
            participants: [
                { id: '2348000000000@s.whatsapp.net', admin: 'admin' },
                { id: '234800000001@s.whatsapp.net', admin: null },
            ],
        }),
        groupInviteCode: async () => 'AUDITCODE123',
        groupRevokeInvite: async () => 'NEWCODE456',
        groupSettingUpdate: async () => {},
        groupParticipantsUpdate: async () => [],
        groupUpdateDescription: async () => {},
        groupUpdateSubject: async () => {},
        decodeJid: (jid) => (jid && jid.includes(':') ? jid.split(':')[0] + '@' + jid.split('@')[1] : jid),
        getName: async () => 'Audit User',
        rejectCall: async () => {}, updateProfileName: async () => {}, updateProfileStatus: async () => {},
        authState: { creds: { registered: true } },
        requestPairingCode: async () => 'AAAA-BBBB',
        ev: { on: () => {}, emit: () => {} },
        serializeM: (m) => m,
    };
    return new Proxy(base, {
        get(t, p) {
            if (p in t) return t[p];
            return (...a) => { unknownCalls.push(String(p)); return Promise.resolve(); };
        },
    });
}
const sock = makeSock();

function makeMessage(text) {
    return {
        messages: [{
            key: { remoteJid: '234800000001@s.whatsapp.net', fromMe: true, id: 'A' + Math.random().toString(36).slice(2), participant: '2348000000000:52@s.whatsapp.net' },
            message: { conversation: text }, pushName: 'Audit Runner',
        }],
        type: 'append',
    };
}

(async () => {
    const results = [];
    const names = Object.keys(ARGS);
    for (const n of names) {
        sent.length = 0; unknownCalls.length = 0;
        const t0 = Date.now();
        let err = null;
        try {
            await Promise.race([
                handleMessages(sock, makeMessage('.' + n + (ARGS[n] ? ' ' + ARGS[n] : '')), false),
                new Promise((_, rej) => setTimeout(() => rej(new Error('AUDIT-TIMEOUT-30s')), 30000)),
            ]);
        } catch (e) { err = e.message; }
        const firstText = sent.find(s => s.text)?.text || '';
        let status = err ? 'EXCEPTION' : (!sent.length ? 'NO-OP' : (/usage|reply to|mention|provide|invalid|owner only|unavailable|failed|could not|cannot|not supported|error|please|❌|⚠/i.test(firstText) ? 'GUARDED' : 'OK'));
        if (err === 'AUDIT-TIMEOUT-30s') status = 'TIMEOUT';
        const r = { name: n, arg: ARGS[n], status, ms: Date.now() - t0, err, preview: String(firstText).split('\n')[0].slice(0, 100), unknownSock: [...unknownCalls] };
        results.push(r);
        fs.writeFileSync('audit-args-results.json', JSON.stringify(results, null, 1));
        console.log(`${r.status.padEnd(10)} ${n.padEnd(15)} ${r.preview}`);
        await new Promise(res => setTimeout(res, 120));
    }
    const summary = {};
    for (const r of results) summary[r.status] = (summary[r.status] || 0) + 1;
    console.log('SUMMARY', JSON.stringify(summary));
    process.exit(0);
})();
