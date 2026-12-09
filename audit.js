'use strict';
/**
 * Comprehensive live command audit for Lux Krypt MD.
 * Drives the REAL dispatcher (main.handleMessages) with a full mock socket.
 * Results -> audit-results.json
 */
const fs = require('fs');
const path = require('path');
const { handleMessages } = require('./main');

const registry = JSON.parse(fs.readFileSync('/tmp/registry.json', 'utf8'));
const names = Object.keys(registry);

const CALLS = [];
const sent = [];
const errors = [];

function makeSock() {
    const sock = {
        user: { id: '2348000000000:52@s.whatsapp.net', name: 'Lux Krypt', lid: '9999999:0@lid' },
        public: true,
        sendMessage: async (jid, content) => {
            sent.push({ jid, keys: Object.keys(content), text: String(content.text || content.caption || '') });
            return { key: { id: 'AUDIT' + Math.random().toString(36).slice(2), fromMe: true, remoteJid: jid } };
        },
        relayMessage: async () => { CALLS.push('relayMessage'); },
        react: async () => {},
        readMessages: async () => {},
        sendPresenceUpdate: async () => {},
        profilePictureUrl: async () => { throw new Error('no profile pic'); },
        groupMetadata: async (jid) => ({
            id: jid, subject: 'Audit Group', size: 3, participants: [
                { id: '2348000000000@s.whatsapp.net', admin: 'admin' },
                { id: '234800000001@s.whatsapp.net', admin: null },
                { id: '234800000002@s.whatsapp.net', admin: null },
            ],
        }),
        groupInviteCode: async () => 'AUDITCODE123',
        groupRevokeInvite: async () => 'NEWCODE456',
        groupSettingUpdate: async () => {},
        groupParticipantsUpdate: async () => [{ id: 'x', status: '200' }],
        groupUpdateDescription: async () => {},
        groupUpdateSubject: async () => {},
        groupToggleInvite: async () => {},
        decodeJid: (jid) => {
            if (!jid) return jid;
            if (jid.includes(':')) return jid.split(':')[0] + (jid.includes('@') ? '@' + jid.split('@')[1] : '');
            return jid;
        },
        getName: async (jid) => 'Audit User',
        rejectCall: async () => {},
        updateProfileName: async () => {},
        updateProfileStatus: async () => {},
        NewsletterJid: 'newsletter@newsletter',
        authState: { creds: { registered: true } },
        requestPairingCode: async () => 'AAAA-BBBB',
        ev: { on: () => {}, emit: () => {} },
    };
    sock.serializeM = (m) => m;
    return sock;
}

const sockRaw = makeSock();
// Proxy fallback: unknown methods become logged no-ops (mock-gap detection)
const unknownCalls = [];
const sock = new Proxy(sockRaw, {
    get(t, prop) {
        if (prop in t) return t[prop];
        return (...a) => { unknownCalls.push(String(prop)); return Promise.resolve(); };
    },
});

function makeMessage(text, extra = {}) {
    return {
        messages: [{
            key: { remoteJid: '234800000001@s.whatsapp.net', fromMe: true, id: 'AUDIT' + Math.random().toString(36).slice(2), participant: '2348000000000:52@s.whatsapp.net' },
            message: { conversation: text, ...(extra.message || {}) },
            pushName: 'Audit Runner',
        }],
        type: 'append',
    };
}

async function runOne(name) {
    sent.length = 0; CALLS.length = 0;
    const t0 = Date.now();
    let err = null;
    try {
        await Promise.race([
            handleMessages(sock, makeMessage('.' + name), false),
            new Promise((_, rej) => setTimeout(() => rej(new Error('AUDIT-TIMEOUT-20s')), 20000)),
        ]);
    } catch (e) {
        err = e.message;
    }
    // classify from captured sends
    const replies = sent.map(s => ({ keys: s.keys, text: s.text || s.caption || '' }));
    const media = sent.some(s => s.keys.some(k => ['image', 'video', 'audio', 'sticker', 'document', 'ptt'].includes(k)));
    const firstText = (sent.find(s => (s.text || s.caption))?.text || sent.find(s => s.caption)?.caption || '');
    let status;
    if (err) status = 'EXCEPTION';
    else if (!sent.length && !CALLS.length) status = 'NO-OP';
    else if (/usage|example|reply to|provide|invalid|only works in groups|owner only|unavailable|failed|could not|cannot|not supported|error/i.test(firstText)) status = 'GUARDED';
    else status = 'OK';
    return { name, status, ms: Date.now() - t0, err, preview: String(firstText).split('\n')[0].slice(0, 90), replyCount: sent.length, media };
}

(async () => {
    const results = [];
    for (const n of names) {
        const r = await runOne(n);
        results.push(r);
        r.unknownSock = [...unknownCalls]; unknownCalls.length = 0;
        fs.writeFileSync(path.join(__dirname, 'audit-results.json'), JSON.stringify(results, null, 1));
        process.stdout.write(`${r.status.padEnd(10)} ${n.padEnd(18)} ${r.preview}\n`);
        await new Promise(res => setTimeout(res, 150)); // be gentle with live APIs
    }
    fs.writeFileSync(path.join(__dirname, 'audit-results.json'), JSON.stringify(results, null, 1));
    const summary = {};
    for (const r of results) summary[r.status] = (summary[r.status] || 0) + 1;
    console.log('\nSUMMARY', JSON.stringify(summary));
    console.log('EXCEPTIONS:', results.filter(r => r.status === 'EXCEPTION').map(r => r.name + ' → ' + r.err).join('\n'));
})();
