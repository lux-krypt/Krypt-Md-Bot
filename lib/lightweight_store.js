const fs = require('fs')
const STORE_FILE = './baileys_store.json'

// Config: retention per chat. Raised from 20 — quoted view-once recovery
// depends on the original message still being present when the user replies.
let MAX_MESSAGES = 200

// Try to read config from settings
try {
    const settings = require('../settings.js')
    if (settings.maxStoreMessages && typeof settings.maxStoreMessages === 'number') {
        MAX_MESSAGES = settings.maxStoreMessages
    }
} catch (e) {
    // Use default if settings not available
}

const store = {
    messages: {},
    contacts: {},
    chats: {},
    storeFile: STORE_FILE,

    // Per-process store path — user-session children must NOT share the
    // owner's baileys_store.json (concurrent writers clobber each other).
    setStoreFile(filePath) {
        if (filePath) this.storeFile = filePath;
    },

    readFromFile(filePath = this.storeFile) {
        try {
            if (fs.existsSync(filePath)) {
                const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'))
                this.contacts = data.contacts || {}
                this.chats = data.chats || {}
                this.messages = data.messages || {}

                // Rebuild the media index from persisted messages so quoted
                // view-once recovery works right after a restart.
                this.mediaIndex = {}
                for (const [jid, msgs] of Object.entries(this.messages)) {
                    if (!Array.isArray(msgs)) continue
                    for (const msg of msgs) {
                        if (this._hasMedia(msg) && msg.key?.id) {
                            this.mediaIndex[msg.key.id] = { jid, t: msg.messageTimestamp }
                        }
                    }
                }
                
                // Clean up any existing data to match new format
                this.cleanupData()
            }
        } catch (e) {
            console.warn('Failed to read store file:', e.message)
        }
    },

    writeToFile(filePath = this.storeFile) {
        try {
            const data = JSON.stringify({
                contacts: this.contacts,
                chats: this.chats,
                messages: this.messages
            })
            fs.writeFileSync(filePath, data)
        } catch (e) {
            console.warn('Failed to write store file:', e.message)
        }
    },

    cleanupData() {
        // Convert old format messages to new format if needed
        if (this.messages) {
            Object.keys(this.messages).forEach(jid => {
                if (typeof this.messages[jid] === 'object' && !Array.isArray(this.messages[jid])) {
                    // Old format - convert to new format
                    const messages = Object.values(this.messages[jid])
                    this.messages[jid] = messages.slice(-MAX_MESSAGES)
                }
            })
        }
    },

    bind(ev) {
        ev.on('messages.upsert', ({ messages }) => {
            messages.forEach(msg => {
                if (!msg.key?.remoteJid) return
                const jid = msg.key.remoteJid
                this.messages[jid] = this.messages[jid] || []

                // push new message
                this.messages[jid].push(msg)

                // trim old ones
                if (this.messages[jid].length > MAX_MESSAGES) {
                    this.messages[jid] = this.messages[jid].slice(-MAX_MESSAGES)
                }

                // Media index: any message carrying media (including view-once
                // wrappers) is indexed by message id for O(1) quoted recovery,
                // surviving per-chat trimming.
                if (this._hasMedia(msg) && msg.key.id) {
                    this.mediaIndex = this.mediaIndex || {}
                    this.mediaIndex[msg.key.id] = { jid, t: msg.messageTimestamp }
                }
            })
        })

        ev.on('contacts.update', (contacts) => {
            contacts.forEach(contact => {
                if (!contact.id) return;
                const existing = this.contacts[contact.id] || {};
                this.contacts[contact.id] = {
                    ...existing,
                    id:   contact.id,
                    name: contact.notify || contact.name || existing.name || '',
                };
                // Capture LID when Baileys provides it
                if (contact.lid) {
                    this.contacts[contact.id].lid = contact.lid;
                    // Also index the reverse entry so LID→JID lookups work
                    this.contacts[contact.lid] = {
                        ...(this.contacts[contact.lid] || {}),
                        id:  contact.lid,
                        jid: contact.id,
                    };
                }
            })
        })

        ev.on('contacts.upsert', (contacts) => {
            contacts.forEach(contact => {
                if (!contact.id) return;
                const existing = this.contacts[contact.id] || {};
                this.contacts[contact.id] = {
                    ...existing,
                    id:   contact.id,
                    name: contact.notify || contact.name || existing.name || '',
                };
                if (contact.lid) {
                    this.contacts[contact.id].lid = contact.lid;
                    this.contacts[contact.lid] = {
                        ...(this.contacts[contact.lid] || {}),
                        id:  contact.lid,
                        jid: contact.id,
                    };
                }
            })
        })

        ev.on('chats.set', (chats) => {
            this.chats = {}
            chats.forEach(chat => {
                this.chats[chat.id] = { id: chat.id, subject: chat.subject || '' }
            })
        })
    },

    _hasMedia(msg) {
        const m = msg?.message
        if (!m) return false
        if (m.imageMessage || m.videoMessage || m.audioMessage || m.documentMessage || m.stickerMessage) return true
        for (const key of ['viewOnceMessage', 'viewOnceMessageV2', 'viewOnceMessageV2Extension',
            'ephemeralMessage', 'documentWithCaptionMessage', 'editedMessage']) {
            if (m[key]?.message) return true
        }
        return false
    },

    async loadMessage(jid, id) {
        return this.messages[jid]?.find(m => m.key.id === id) || null
    },

    // Resolve a quoted message id across chats (media index → full scan).
    async findMessageById(id) {
        if (!id) return null
        if (this.mediaIndex?.[id]) {
            const jid = this.mediaIndex[id].jid
            const hit = this.messages[jid]?.find(m => m.key.id === id)
            if (hit) return hit
        }
        for (const msgs of Object.values(this.messages)) {
            if (!Array.isArray(msgs)) continue
            const hit = msgs.find(m => m.key.id === id)
            if (hit) return hit
        }
        return null
    },

    // Get store statistics
    getStats() {
        let totalMessages = 0
        let totalContacts = Object.keys(this.contacts).length
        let totalChats = Object.keys(this.chats).length
        
        Object.values(this.messages).forEach(chatMessages => {
            if (Array.isArray(chatMessages)) {
                totalMessages += chatMessages.length
            }
        })
        
        return {
            messages: totalMessages,
            contacts: totalContacts,
            chats: totalChats,
            maxMessagesPerChat: MAX_MESSAGES
        }
    }
}

module.exports = store
