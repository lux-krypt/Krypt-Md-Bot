'use strict';
// Live-audit fix: api.gifted.co.ke is dead. Dares served from a local curated
// list — always available, honestly labelled.
const DARES = [
    'Send the 5th photo in your gallery to the person above you.',
    'Say the alphabet backwards in your next voice note.',
    'Change your status to "I have been replaced by a bot" for one hour.',
    'Text the last person you called "the chickens have escaped" and screenshot their reply.',
    'Sing the chorus of your favourite song out loud wherever you are, right now.',
    'Do 10 jumping jacks and film the last one.',
    'Say the alphabet backwards. No tricks.',
    'Speak in an accent for the next three messages you send.',
    'Let the person who sent the last message rename you in their contacts for a day.',
    'Post the oldest selfie on your phone as your status for 10 minutes.',
    'Text a family member "do you know about the bot uprising?" with no context.',
    'Eat a spoonful of whatever condiment is nearest to you.',
    'Do your best impression of the person who sent the last message.',
    'Send a voice note reading the last thing you copied in as dramatic a voice as possible.',
    'Balance an object on your head for one minute while saying the alphabet.',
    'Type your last message with your eyes closed and send it as-is.',
    'Give a sincere compliment to the person above you — no jokes allowed.',
    'Show the last meme you saved to the chat.',
    'Do 15 squats while singing the Lux Krypt name.',
    'Say "I am a premium WhatsApp bot" five times in a robot voice.',
    'Narrate what you are doing right now like a nature documentary.',
    'Send the most recent emoji you used, ten times, with no context.',
    'Let the chat decide your status text for the next hour.',
    'Attempt to say a tongue twister three times fast in a voice note.',
    'Reply to the next three messages using only song lyrics.',
    'Do a dramatic reading of your last text message.',
    'Show the chat the last thing you bought online.',
    'Write a short poem about the person above you and post it.',
    'Hold a plank until the next person sends a message.',
    'Send "911 but for snacks, what do you recommend?" to a contact of your choice.',
];

async function dareCommand(sock, chatId, message) {
    const text = DARES[Math.floor(Math.random() * DARES.length)];
    await sock.sendMessage(chatId, {
        text: `🔥 *DARE*\n\n${text}\n\n_Locally sourced prompt — always available._\n_Lux Krypt Md_ ⚡`,
    }, { quoted: message });
}

module.exports = { dareCommand };
