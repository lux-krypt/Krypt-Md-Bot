// CONTROLLED PAIRING TEST — mirrors index.js socket config exactly, debug logging on.
// ONE code request only. Never prints code/number/keys.
const fs = require('fs');
const path = require('path');
const { default: makeWASocket, useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion,
        Browsers, makeCacheableSignalKeyStore } = require('@whiskeysockets/baileys');
const pino = require('pino');
const { Boom } = require('@hapi/boom');
const APP = '/home/agentuser/lux-krypt-md';
process.chdir(APP);
for (const line of fs.readFileSync(path.join(APP, '.env'), 'utf8').split('\n')) {
  const m = /^([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line.trim());
  if (m && (process.env[m[1]] === undefined || process.env[m[1]] === '')) process.env[m[1]] = m[2];
}
const num = (process.env.PAIRING_NUMBER || '').replace(/\D/g, '');
const debug = pino({ level: 'debug' }, pino.destination({ dest: APP + '/pair-debug.log', sync: true }));
const terse = (msg) => console.log(msg);

(async () => {
  const { version } = await fetchLatestBaileysVersion();
  terse(`[t] baileys=${require('@whiskeysockets/baileys/package.json').version} waVersion=${version} browser=${JSON.stringify(Browsers.macOS('Chrome'))}`);
  const { state, saveCreds } = await useMultiFileAuthState('session');
  terse(`[t] pre-state: registered=${state.creds.registered} me=${!!state.creds.me} pairingCode=${!!state.creds.pairingCode}`);

  const sock = makeWASocket({
    version, logger: debug, printQRInTerminal: false,
    browser: Browsers.macOS('Chrome'),
    auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, pino({ level: 'fatal' })) },
    markOnlineOnConnect: true, syncFullHistory: false, getMessage: async () => undefined,
  });
  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (u) => {
    const { connection, lastDisconnect, receivedPendingNotifications } = u;
    if (connection) terse(`[EVENT] ${connection} statusCode=${lastDisconnect?.error?.output?.statusCode ?? '-'} reason=${lastDisconnect?.error?.message ? String(lastDisconnect.error.message).slice(0, 120) : '-'}`);
    if (receivedPendingNotifications) terse('[EVENT] receivedPendingNotifications=true');
    if (connection === 'connecting' && !global.req) {
      global.req = true;
      setTimeout(async () => {
        try {
          const c = await sock.requestPairingCode(num);
          terse(`[PAIR] code requested OK (len=${String(c).length}) at ${new Date().toISOString()} — ENTER IT ON YOUR PHONE NOW`);
        } catch (e) {
          terse(`[PAIR] request FAILED: ${e.message}`);
        }
      }, 3000);
    }
    if (connection === 'open') {
      terse(`[PAIR] *** CONNECTION OPEN — DEVICE LINKED SUCCESSFULLY *** number-verified=${!!sock.user?.id}`);
      setTimeout(() => { terse('[t] test complete, keeping session. Exiting.'); process.exit(0); }, 3000);
    }
  });

  sock.ev.on('creds.update', () => {
    terse(`[CREDS] registered=${sock.authState.creds.registered} pairingCode=${!!sock.authState.creds.pairingCode} account=${!!sock.authState.creds.account}`);
  });
})();
setInterval(() => terse(`[t] alive at ${new Date().toISOString().slice(11,19)}`), 30000);
setTimeout(() => { terse('[t] TEST TIMEOUT after 5 min — no link. Exiting (session preserved).'); process.exit(0); }, 300000);
