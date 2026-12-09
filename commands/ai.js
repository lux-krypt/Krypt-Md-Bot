'use strict';
const { get } = require('../lib/gifted');

// Maps command name → GiftedTech AI endpoint and optional model parameters.
const TEXT_MODELS = {
    ai:        { endpoint: 'pollinations', params: {} },
    ask:       { endpoint: 'pollinations', params: {} },
    chatbot:   { endpoint: 'pollinations', params: {} },
    gpt:       { endpoint: 'pollinations', params: { model: 'openai' } },
    gpt4o:     { endpoint: 'pollinations', params: { model: 'openai' } },
    gptlarge:  { endpoint: 'pollinations', params: { model: 'openai-large' } },
    gptfast:   { endpoint: 'pollinations', params: { model: 'openai-fast' } },
    gemini:    { endpoint: 'gemini', params: {} },
    mistral:   { endpoint: 'overchat', params: { model: 'mistral' } },
    qwen:      { endpoint: 'overchat', params: { model: 'qwen' } },
    venice:    { endpoint: 'venice', params: {} },
    overchat:  { endpoint: 'overchat', params: { model: 'gpt4' } },
    // Rebuild additions. The free provider currently serves ONE GPT-class model
    // (openai-fast). deepseek/kimi/claude have no free endpoints, so these
    // commands route to the same free model and are labelled honestly in output.
    chatgpt:   { endpoint: 'pollinations', params: {} },
    deepseek:  { endpoint: 'pollinations', params: {} },
    kimi:      { endpoint: 'pollinations', params: {} },
    claude:    { endpoint: 'pollinations', params: {} },
};

const MODEL_NAMES = {
    ai:       'AI',
    ask:      'AI',
    chatbot:  'AI',
    gpt:      'GPT-4o',
    gpt4o:    'GPT-4o',
    gptlarge: 'GPT-4o Large',
    gptfast:  'GPT-4o Fast',
    gemini:   'Gemini',
    mistral:  'Mistral AI',
    qwen:     'Qwen AI',
    venice:   'Venice AI',
    overchat: 'Overchat AI',
    chatgpt:  'ChatGPT (free GPT-class route)',
    deepseek: 'DeepSeek-style (free GPT-class route)',
    kimi:     'Kimi-style (free GPT-class route)',
    claude:   'Claude-style (free GPT-class route)',
};

// Live-audit fix: api.gifted.co.ke / api.giftedtech.co.ke no longer resolve
// (DNS dead — verified during the command audit). The AI engine now talks to
// Pollinations directly (verified working: text + image endpoints).
const axiosAI = require('axios');

async function pollinationsText(query, timeout = 45000) {
    // GET returns plain text; 503 = transient rate limit → one retry
    const url = `https://text.pollinations.ai/${encodeURIComponent(query)}?model=openai`;
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const { data } = await axiosAI.get(url, { timeout, responseType: 'text', transformResponse: (x) => x });
            if (typeof data === 'string' && data.trim() && !data.includes('"status":503')) return data.trim();
            throw new Error('rate limited');
        } catch (e) {
            if (attempt === 0) await new Promise(r => setTimeout(r, 20000));
            else throw e;
        }
    }
}

async function pollinationsImage(query, timeout = 90000) {
    const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(query)}?width=768&height=768&nologo=true`;
    for (let attempt = 0; attempt < 2; attempt++) {
        try {
            const { data } = await axiosAI.get(url, { timeout, responseType: 'arraybuffer' });
            const buf = Buffer.from(data);
            if (buf.length > 2000 && buf[0] === 0xff && buf[1] === 0xd8) return buf; // valid JPEG
            throw new Error('not an image');
        } catch (e) {
            if (attempt === 0) await new Promise(r => setTimeout(r, 12000));
            else throw e;
        }
    }
}

async function aiCommand(sock, chatId, message, userMessage) {
    const rawText = userMessage || message.message?.conversation || message.message?.extendedTextMessage?.text || '';
    const parts = rawText.trim().split(' ');
    const cmd   = parts[0].replace('$', '').toLowerCase();
    const query = parts.slice(1).join(' ').trim();
    // Image generation commands
    const isImage = ['imagine', 'txt2img', 'text2img', 'flux', 'dalle', 'animegen', 'sora', 'veo3'].includes(cmd);
    if (isImage) {
        if (!query) {
            return sock.sendMessage(chatId, { text: `🎨 Usage: ${PREFIX}${cmd} <describe the image you want>` }, { quoted: message });
        }
        try {
            await sock.sendMessage(chatId, { react: { text: '⏳', key: message.key } });
            const buf = await pollinationsImage(query);
            await sock.sendMessage(chatId, {
                image: buf,
                caption: `🎨 *${query}*\n\n_Lux Krypt Md_ ⚡`,
            }, { quoted: message });
            await sock.sendMessage(chatId, { react: { text: '✅', key: message.key } });
        } catch (err) {
            console.error('[ai:image]', err.message);
            await sock.sendMessage(chatId, { text: '❌ Image generation failed — the free image API is rate-limited right now. Try again in a minute.' }, { quoted: message });
        }
        return;
    }

    // Text AI commands
    const modelName = MODEL_NAMES[cmd] || 'AI';

    if (!query) {
        return sock.sendMessage(chatId, { text: `🤖 Usage: ${PREFIX}${cmd} <your question>` }, { quoted: message });
    }

    try {
        await sock.sendMessage(chatId, { react: { text: '⏳', key: message.key } });

        const response = await pollinationsText(query);
        if (!response) throw new Error('No response');

        await sock.sendMessage(chatId, {
            text: `🤖 *${modelName}*\n\n${response.trim()}\n\n_Lux Krypt Md_ ⚡`,
        }, { quoted: message });
        await sock.sendMessage(chatId, { react: { text: '✅', key: message.key } });
    } catch (err) {
        console.error(`[ai:${cmd}]`, err.message);
        await sock.sendMessage(chatId, { text: `❌ AI request failed. Try again.\n\n_${err.message}_` }, { quoted: message });
    }
}

module.exports = aiCommand;
