'use strict';
// Live-audit fix: api.gifted.co.ke is dead. Truth/Dare prompts are served from
// a local curated list — always available, no external dependency, and the
// command honestly says prompts are locally sourced.
const TRUTHS = [
    'What is the most embarrassing thing you have ever posted online?',
    'What is a lie you told that you never got caught for?',
    'Who in this chat would you trade lives with for a day, and why?',
    'What is the pettiest reason you ever ended a friendship?',
    'What is the weirdest thing you have done when home alone?',
    'What is the biggest misconception people have about you?',
    'What is the last thing you searched on your phone that you would not want anyone to see?',
    'What is one habit you are ashamed of?',
    'What is the most childish thing you still do?',
    'What secret talent do you have that nobody knows about?',
    'What is the worst gift you ever pretended to like?',
    'What is the most awkward conversation you have ever overheard?',
    'What is a food combination you love that others find disgusting?',
    'What is the longest you have gone without showering, and why?',
    'What is the pettiest thing you have ever done to get revenge?',
    'Who was your worst crush, and what made you like them?',
    'What is the most trouble you got into at school?',
    'What is one thing you would do if you knew you would not be caught?',
    'What is the most embarrassing song on your playlist?',
    'What is a rumor you spread that got way out of hand?',
    'What is the strangest dream you remember?',
    'What is the last thing you lied about to your family?',
    'What app do you waste the most embarrassing amount of time on?',
    'What is the worst advice you have ever given someone?',
    'What is the most ridiculous thing you have cried about?',
    'What is a skill you fake having?',
    'What is the most overrated trend you secretly participated in?',
    'What is the weirdest compliment you have received?',
    'What was your worst haircut era like?',
    'What is the most dramatic thing you have done over a text message?',
];

async function truthCommand(sock, chatId, message) {
    const text = TRUTHS[Math.floor(Math.random() * TRUTHS.length)];
    await sock.sendMessage(chatId, {
        text: `🎯 *TRUTH*\n\n${text}\n\n_Locally sourced prompt — always available._\n_Lux Krypt Md_ ⚡`,
    }, { quoted: message });
}

module.exports = { truthCommand };
