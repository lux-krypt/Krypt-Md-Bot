'use strict';
/**
 * Archive a WhatsApp-confirmed-revoked session (401 logged-out) so the bot can
 * pair a fresh identity. NEVER deletes: the old dir is renamed to
 * <dir>.revoked-<timestamp> for inspection. Only acts when creds.json says
 * registered:true (i.e. an actual device identity exists that WhatsApp rejected).
 */
const fs = require('fs');
const path = require('path');

function archiveRevokedSession(sessionDir, log = () => {}) {
    try {
        const credsPath = path.join(sessionDir, 'creds.json');
        if (!fs.existsSync(credsPath)) return { archived: false, reason: 'no creds' };
        const { BufferJSON } = require('@whiskeysockets/baileys');
        const raw = JSON.parse(fs.readFileSync(credsPath, 'utf8'), BufferJSON.reviver);
        if (raw.registered !== true) return { archived: false, reason: 'already fresh' };
        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const archiveTo = sessionDir.replace(/\/+$/, '') + '.revoked-' + stamp;
        fs.renameSync(sessionDir, archiveTo);
        fs.mkdirSync(sessionDir, { recursive: true, mode: 0o700 });
        log(`Revoked credentials archived to ${archiveTo} (WhatsApp confirmed logout). Fresh pairing identity created.`);
        return { archived: true, archiveTo };
    } catch (e) {
        log(`Revoked-session archive failed: ${e.message}`);
        return { archived: false, reason: 'error', error: e.message };
    }
}

module.exports = { archiveRevokedSession };
