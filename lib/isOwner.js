'use strict';
const { isSudo } = require('./index');

const fs = require('fs');
const path = require('path');

// Fallback developer list. Real owner numbers live in runtime data/owner.json
// (untracked) or the OWNER_NUMBERS env var — never hardcoded in the repo.
const DEV_NUMBERS = Object.freeze([]);

function getOwnerNumbers() {
    try {
        const ownerFile = path.join(__dirname, '../data/owner.json');
        if (fs.existsSync(ownerFile)) {
            const data = JSON.parse(fs.readFileSync(ownerFile, 'utf8'));
            if (Array.isArray(data)) {
                const list = [...new Set(data.map(num => String(num).replace(/\D/g, '')).filter(Boolean))];
                if (list.length) return list;
            }
        }
    } catch {}
    const env = process.env.OWNER_NUMBERS || '';
    const envList = env.split(',').map(s => s.replace(/\D/g, '')).filter(Boolean);
    if (envList.length) return [...new Set(envList)];
    return [...DEV_NUMBERS];
}

function cleanJid(value) {
    return String(value || '').split(':')[0].split('@')[0].replace(/\D/g, '');
}

function isStaticOwnerNumber(value) {
    const clean = cleanJid(value);
    return !!clean && getOwnerNumbers().includes(clean);
}

/**
 * Return the primary developer contact from the static developer list.
 */
function resolveOwnerNumber() {
    return getOwnerNumbers()[0] || '';
}

/**
 * True when this bot has a connected pairing account. This is the owner
 * session for normal bot controls; it is not a developer authorization check.
 */
function isAuthorizedOwnerSession(sock) {
    return !!cleanJid(sock?._pairingNumber);
}

function isPairingOwnerNumber(value, sock = null) {
    const cleanValue = cleanJid(value);
    if (!cleanValue || !sock) return false;
    // The bot's own account may be keyed by LID (WhatsApp LID migration) —
    // compare the LID identity too, and resolve sender LIDs via the
    // persisted lid→phone map before comparing.
    const candidates = [
        sock._pairingNumber,
        sock.user?.id,
        sock.user?.lid,
    ].map(cleanJid).filter(Boolean);
    const resolved = resolveLidToPhone(value);
    const resolvedClean = resolved ? cleanJid(resolved) : null;
    return candidates.includes(cleanValue)
        || (resolvedClean && candidates.includes(resolvedClean));
}

// ── LID ↔ phone identity map ────────────────────────────────────────────────
// WhatsApp increasingly keys messages (even private chats) with @lid JIDs
// while the real phone number is only present as key.senderPn. Persist every
// observed (lid, phone) pair so owner checks can resolve LID senders.
const LID_MAP_FILE = path.join(__dirname, '..', 'data', 'lid-map.json');
let _lidMapCache = null;
function loadLidMap() {
    if (_lidMapCache) return _lidMapCache;
    try { _lidMapCache = JSON.parse(fs.readFileSync(LID_MAP_FILE, 'utf8')); }
    catch { _lidMapCache = {}; }
    return _lidMapCache;
}
function recordLidPair(lid, phone) {
    try {
        if (!lid || !phone) return false;
        const l = cleanJid(lid);
        const p = cleanJid(phone);
        if (!l || !p || !String(l).endsWith('@lid') || String(p).endsWith('@lid')) return false;
        const map = loadLidMap();
        if (map[l] === p) return false;
        map[l] = p;
        fs.mkdirSync(path.dirname(LID_MAP_FILE), { recursive: true });
        fs.writeFileSync(LID_MAP_FILE, JSON.stringify(map, null, 2));
        _lidMapCache = map;
        return true;
    } catch { return false; }
}
function resolveLidToPhone(senderId) {
    if (!senderId || !String(senderId).endsWith('@lid')) return null;
    const num = cleanJid(senderId);
    if (!num) return null;
    const mapped = loadLidMap()[num];
    return mapped ? mapped + '@s.whatsapp.net' : null;
}
/**
 * Record identity pairs carried by an incoming message. Call this for every
 * message in the main handler so owner checks always resolve @lid senders.
 */
function recordMessageIdentities(sock, message) {
    try {
        const key = message?.key || {};
        const phone = key.senderPn || (String(key.remoteJid || '').endsWith('@s.whatsapp.net') ? key.remoteJid : null);
        const lid = [key.participant, key.remoteJid].find(j => j && String(j).endsWith('@lid'));
        if (lid && phone) recordLidPair(lid, phone);
        // Self identity: the bot account's own lid ↔ its phone JID.
        if (sock?.user?.lid && sock?.user?.id) recordLidPair(sock.user.lid, sock.user.id);
        // Group member pairs when the message carries them implicitly are seeded
        // lazily by resolveOwnerNumber below via groupMetadata — skip here to
        // keep the hot path cheap.
    } catch {}
}

/**
 * A developer session is a bot paired with one of the static developer
 * numbers. This is separate from the normal owner session.
 */
function isDeveloperSession(sock) {
    return isStaticOwnerNumber(sock?._pairingNumber);
}

/**
 * PRIMARY owner only: the number in data/owner.json (the bot's principal),
 * or a session actually paired with that number. Paired users who own their
 * own bot session are NOT primary owners — they must never reach commands
 * that touch global config or cross-session data.
 */
function isPrimaryOwner(senderId, sock = null, message = null) {
    if (isStaticOwnerNumber(senderId)) return true;
    // WhatsApp increasingly sends @lid JIDs; the real phone number may only be
    // present as key.senderPn (or the private-chat remoteJid). Check every
    // identity the message carries so the primary owner is NEVER locked out
    // of their own bot in private mode.
    for (const candidate of [
        message?.key?.senderPn,
        message?.key?.remoteJid,
        message?.key?.participant,
        senderId,
    ]) {
        if (candidate && isStaticOwnerNumber(candidate)) return true;
    }
    if (message?.key?.fromMe && isStaticOwnerNumber(sock?._pairingNumber)) return true;
    // @lid sender resolved through the persisted lid→phone map.
    const resolved = resolveLidToPhone(senderId)
        || resolveLidToPhone(message?.key?.senderPn);
    if (resolved && isStaticOwnerNumber(cleanJid(resolved))) return true;
    // Sender LID == the session account's own LID → the account owner.
    const botLidSelf = cleanJid(sock?.user?.lid);
    if (senderId && String(senderId).endsWith('@lid') && botLidSelf
        && cleanJid(senderId) === botLidSelf
        && isStaticOwnerNumber(cleanJid(sock._pairingNumber))) return true;
    if (isAuthorizedOwnerSession(sock) && isPairingOwnerNumber(senderId, sock)
        && isStaticOwnerNumber(sock._pairingNumber)) return true;
    return false;
}

function isDevOwner(senderId, sock = null) {
    if (!senderId) return false;

    return isStaticOwnerNumber(senderId) ||
        (isDeveloperSession(sock) && isPairingOwnerNumber(senderId, sock));
}

async function isDeveloperOwner(senderId, sock = null, message = null, chatId = null) {
    const resolvedSender = resolveLidToPhone(senderId);
    if (isStaticOwnerNumber(senderId) ||
        (resolvedSender && isStaticOwnerNumber(cleanJid(resolvedSender))) ||
        (senderId && String(senderId).endsWith('@lid')
            && cleanJid(senderId) === cleanJid(sock?.user?.lid)
            && isStaticOwnerNumber(cleanJid(sock?._pairingNumber))) ||
        (message?.key?.fromMe && isDeveloperSession(sock))) {
        return true;
    }

    if (!sock || !chatId?.endsWith('@g.us')) return false;

    try {
        const senderLid = cleanJid(senderId);
        const metadata = await sock.groupMetadata(chatId);
        const participant = (metadata.participants || []).find(p => {
            const participantLid = cleanJid(p.lid);
            const participantId = cleanJid(p.id);
            return p.lid === senderId ||
                p.id === senderId ||
                (senderLid && (participantLid === senderLid || participantId === senderLid));
        });

        return !!participant && (
            isStaticOwnerNumber(participant.phoneNumber) ||
            isStaticOwnerNumber(participant.id)
        );
    } catch {
        return false;
    }
}

async function isOwnerOrSudo(senderId, sock = null, chatId = null) {
    const senderIdClean = cleanJid(senderId);

    // The configured primary owner (data/owner.json / OWNER_NUMBERS) passes
    // owner commands on EVERY session, in BOTH public and private mode —
    // enforced server-side here, not just displayed in menus.
    if (senderIdClean && isStaticOwnerNumber(senderIdClean)) return true;
    // @lid sender: resolve via the lid→phone map, then re-check static owner.
    const resolvedSender = resolveLidToPhone(senderId);
    if (resolvedSender && isStaticOwnerNumber(cleanJid(resolvedSender))) return true;
    // The bot account itself may be keyed by LID (WhatsApp LID migration) — a
    // sender whose LID matches the session's own LID IS the pairing owner.
    const botLid = cleanJid(sock?.user?.lid);
    if (senderIdClean && botLid && String(senderId).endsWith('@lid')
        && senderIdClean === botLid && isPairingOwnerNumber(sock.user?.id, sock)) return true;

    // The account used to pair this bot is the owner for normal bot controls.
    if (isPairingOwnerNumber(senderId, sock)) return true;

    // Extract sender's numeric parts
    const senderLidNumeric = senderId.includes('@lid')
        ? senderId.split('@')[0].split(':')[0]
        : '';

    // In groups: LID-based match (owner's linked device)
    if (sock && chatId && chatId.endsWith('@g.us') && senderId.includes('@lid')) {
        try {
            const botLid        = sock.user?.lid || '';
            const botLidNumeric = botLid.includes(':')
                ? botLid.split(':')[0]
                : (botLid.includes('@') ? botLid.split('@')[0] : botLid);

            if (senderLidNumeric && botLidNumeric && senderLidNumeric === botLidNumeric) {
                return true;
            }

            const metadata     = await sock.groupMetadata(chatId);
            const participants = metadata.participants || [];

            const participant = participants.find(p => {
                const pLid        = p.lid || '';
                const pLidNumeric = pLid.includes(':')
                    ? pLid.split(':')[0]
                    : (pLid.includes('@') ? pLid.split('@')[0] : pLid);
                const pIdClean = (p.id || '').split(':')[0].split('@')[0];

                return (
                    p.lid === senderId ||
                    p.id  === senderId ||
                    pLidNumeric === senderLidNumeric ||
                    pIdClean    === senderIdClean
                );
            });

            if (participant) {
                const pIdClean  = (participant.id  || '').split(':')[0].split('@')[0];
                const pLid      = participant.lid || '';
                const pLidNum   = pLid.includes(':')
                    ? pLid.split(':')[0]
                    : (pLid.includes('@') ? pLid.split('@')[0] : pLid);

                if (botLidNumeric && pLidNum === botLidNumeric) {
                    return true;
                }
            }
        } catch (e) {
            console.error('❌ [isOwner] LID check error:', e.message);
        }
    }

    // A paired owner may arrive as a phone JID or a linked-device LID.
    // Resolve the group participant's phone identity before checking pairing.
    if (sock && chatId?.endsWith('@g.us')) {
        try {
            const metadata = await sock.groupMetadata(chatId);
            const senderClean = cleanJid(senderId);
            const participant = (metadata.participants || []).find(p =>
                cleanJid(p.id) === senderClean || cleanJid(p.lid) === senderClean
            );
            if (participant && (
                isPairingOwnerNumber(participant.id, sock) ||
                isPairingOwnerNumber(participant.phoneNumber, sock)
            )) return true;
        } catch (e) {
            console.error('❌ [isOwner] paired-owner group check error:', e.message);
        }
    }

    // Sudo check, including phone/LID variants from group metadata.
    try {
        if (await isSudo(senderId)) return true;
        if (sock && chatId?.endsWith('@g.us')) {
            const metadata = await sock.groupMetadata(chatId);
            const senderClean = cleanJid(senderId);
            const participant = (metadata.participants || []).find(p =>
                cleanJid(p.id) === senderClean || cleanJid(p.lid) === senderClean
            );
            if (participant) {
                for (const candidate of [participant.id, participant.lid, participant.phoneNumber]) {
                    if (candidate && await isSudo(candidate)) return true;
                }
            }
        }
        return false;
    } catch (e) {
        console.error('❌ [isOwner] sudo check error:', e.message);
        return false;
    }
}

module.exports = isOwnerOrSudo;
module.exports.resolveOwnerNumber = resolveOwnerNumber;
module.exports.isPrimaryOwner = isPrimaryOwner;
module.exports.isDevOwner = isDevOwner;
module.exports.isDeveloperOwner = isDeveloperOwner;
module.exports.isDeveloperSession = isDeveloperSession;
module.exports.isPairingOwnerNumber = isPairingOwnerNumber;
module.exports.getOwnerNumbers = getOwnerNumbers;
module.exports.isStaticOwnerNumber = isStaticOwnerNumber;
module.exports.isAuthorizedOwnerSession = isAuthorizedOwnerSession;
module.exports.recordLidPair = recordLidPair;
module.exports.resolveLidToPhone = resolveLidToPhone;
module.exports.recordMessageIdentities = recordMessageIdentities;
