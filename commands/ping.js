'use strict';
/**
 * Lux Krypt Md — .ping / status response.
 */
const os = require('os');
const settings = require('../settings.js');

const BOLD_MAP = { 'A':'𝗔','B':'𝗕','C':'𝗖','D':'𝗗','E':'𝗘','F':'𝗙','G':'𝗚','H':'𝗛','I':'𝗜','J':'𝗝','K':'𝗞','L':'𝗟','M':'𝗠','N':'𝗡','O':'𝗢','P':'𝗣','Q':'𝗤','R':'𝗥','S':'𝗦','T':'𝗧','U':'𝗨','V':'𝗩','W':'𝗪','X':'𝗫','Y':'𝗬','Z':'𝗭','0':'𝟬','1':'𝟭','2':'𝟮','3':'𝟯','4':'𝟰','5':'𝟱','6':'𝟲','7':'𝟳','8':'𝟴','9':'𝟵' };
const bold = (s) => String(s).toUpperCase().split('').map(c => BOLD_MAP[c] || c).join('');
const BLUE = '🔷';
const RULE = '─────────────────';

function formatUptime(sec) {
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    return [d && `${d}d`, h && `${h}h`, m && `${m}m`].filter(Boolean).join(' ') || '<1m';
}

function speedBadge(ms) {
    if (ms < 200)  return '● excellent';
    if (ms < 600)  return '● good';
    if (ms < 1200) return '● fair';
    return '● slow';
}

async function pingCommand(sock, chatId, message) {
    try {
        const start = Date.now();
        const sentMsg = await sock.sendMessage(chatId, { text: '…' }, { quoted: message });
        if (message?.key) await sock.readMessages([message.key]);
        const ms = Date.now() - start;

        const usedMem = (os.totalmem() - os.freemem()) / 1048576;
        const totalMem = os.totalmem() / 1048576;
        const uptime = formatUptime(Math.floor(process.uptime()));
        const ver = settings.version || '1.0.0';

        const row = (k, v) => `▎${bold(k)}  ${v}`;
        const text = [
            `${BLUE} ${bold('PONG')}`,
            `${speedBadge(ms)}  ${bold(String(ms) + ' MS')}`,
            RULE,
            row('status', 'Online · linked'),
            row('uptime', uptime),
            row('speed', `${ms} ms round-trip`),
            row('platform', `WhatsApp · Node ${process.version.replace('v', '')}`),
            row('host', `${os.type().toLowerCase()} ${os.arch()} · ${usedMB(usedMem)} / ${Math.round(totalMem)}MB`),
            row('version', `v${ver} · Lux Krypt Md`),
            RULE,
            `${BLUE} *LUX KRYPT MD* — WhatsApp Channel\nhttps://whatsapp.com/channel/0029Vb8XnPnHVvTeZkCu4k40`,
        ].join('\n');

        await sock.sendMessage(chatId, { text, edit: sentMsg.key });
    } catch (error) {
        console.error('Error in ping command:', error);
        await sock.sendMessage(chatId, { text: '❌ Failed to get bot status.' });
    }
}

function usedMB(mb) { return mb >= 1024 ? `${(mb / 1024).toFixed(1)}GB` : `${Math.round(mb)}MB`; }

module.exports = pingCommand;
