// LIVE PAIRING SESSION — one socket, code refreshes every 45s, status -> dashboard.
const fs = require('fs'), path = require('path');
const { default: makeWASocket, useMultiFileAuthState, fetchLatestBaileysVersion,
        Browsers, makeCacheableSignalKeyStore } = require('@whiskeysockets/baileys');
const pino = require('pino');
const APP = '/home/agentuser/lux-krypt-md';
process.chdir(APP);
for (const line of fs.readFileSync('.env', 'utf8').split('\n')) {
  const m = /^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line.trim());
  if (m && (process.env[m[1]] === undefined || process.env[m[1]] === '')) process.env[m[1]] = m[2];
}
const num = (process.env.PAIRING_NUMBER || '').replace(/\D/g, '');
const log = (m) => { console.log(`[${new Date().toISOString().slice(11,19)}] ${m}`); };
function writeStatus(patch) {
  try {
    const f = path.join(APP, 'data', 'bot-status.json');
    let cur = {}; try { cur = JSON.parse(fs.readFileSync(f, 'utf8')); } catch {}
    cur = { ...cur, ...patch, updatedAt: new Date().toISOString() };
    fs.writeFileSync(f, JSON.stringify(cur, null, 2));
  } catch {}
}
(async () => {
  const { version } = await require('./lib/baileysVersion').getVersion();
  const start = async () => {
  // Clear a STALE pairing attempt (>55s) from unregistered creds before connecting;
  // a fresh pending code is kept so the phone attempt stays valid.
  try {
    const { BufferJSON } = require('@whiskeysockets/baileys');
    const { Curve } = require('@whiskeysockets/baileys/lib/Utils/index.js');
    const raw = JSON.parse(fs.readFileSync('session/creds.json', 'utf8'), BufferJSON.reviver);
    const age = raw._lkPairingCodeAt ? Date.now() - raw._lkPairingCodeAt : Infinity;
    if (raw.registered === false && !raw.pairingCode) {
      // bare fresh creds — nothing to do
    } else if (raw.registered === false && !(raw.pairingCode && age < 55000)) {
      delete raw.me; delete raw.pairingCode; delete raw._lkPairingCodeAt;
      raw.pairingEphemeralKeyPair = Curve.generateKeyPair();
      fs.writeFileSync('session/creds.json', JSON.stringify(raw, BufferJSON.replacer));
      log(`cleared stale pairing attempt (age ${Math.round(age / 1000)}s)`);
    }
  } catch (e) { if (!String(e.message).includes('ENOENT')) log('creds pre-check: ' + e.message); }
  const { state, saveCreds } = await useMultiFileAuthState('session');
  const sock = makeWASocket({
    version, logger: pino({ level: 'debug' }, pino.destination({ dest: APP + '/pair-debug.log', sync: false })),
    printQRInTerminal: false, browser: Browsers.macOS('Chrome'),
    auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, pino({ level: 'fatal' })) },
    markOnlineOnConnect: true, syncFullHistory: false, getMessage: async () => undefined,
  });
  sock.ev.on('creds.update', saveCreds);
  const request = async () => {
    try {
      const c = await sock.requestPairingCode(num);
      const code = String(c).match(/.{1,4}/g)?.join('-') || String(c);
      try {
        const { BufferJSON } = require('@whiskeysockets/baileys');
        const raw = JSON.parse(fs.readFileSync('session/creds.json', 'utf8'), BufferJSON.reviver);
        raw._lkPairingCodeAt = Date.now();
        fs.writeFileSync('session/creds.json', JSON.stringify(raw, BufferJSON.replacer));
      } catch {}
      writeStatus({ status: 'pairing', pairingCode: code, pairingNumber: num, pairingCodeAt: new Date().toISOString() });
      log('NEW CODE WRITTEN TO DASHBOARD (len 8). Enter it on your phone now.');
    } catch (e) { log('code request failed: ' + e.message); }
  };
  sock.ev.on('connection.update', async (u) => {
    const { connection, lastDisconnect } = u;
    if (connection) log(`connection: ${connection} (code=${lastDisconnect?.error?.output?.statusCode ?? '-'})`);
    if (connection === 'connecting' && !global.req) { global.req = true; setTimeout(request, 300); }
    if (connection === 'open') {
      writeStatus({ status: 'connected', connectedNumber: (sock.user?.id||'').split(':')[0].split('@')[0].replace(/\D/g,''), connectedAt: new Date().toISOString(), pairingCode: null });
      log('*** DEVICE LINKED — CONNECTION OPEN. SESSION REGISTERED. ***');
      setTimeout(() => process.exit(0), 2000);
    }
    if (connection === 'close' && !sock.user) {
      const st = lastDisconnect?.error?.output?.statusCode;
      log(`stream closed pre-registration (code ${st}) — retrying in 8s`);
      global.req = false;
      setTimeout(() => start().catch(e => log('restart err: ' + e.message)), 8000);
    }
  });
  setInterval(() => { if (sock.user) return; request(); }, 45000);
  log('live pairing session started (Baileys 7.1.0, socket kept open)');
  }; // end start()
  await start().catch(e => log('start err: ' + e.message));
})();
