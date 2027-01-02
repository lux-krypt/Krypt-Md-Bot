
// 🧹 Fix for ENOSPC / temp overflow in hosted panels
const fs = require('fs');
const path = require('path');
const store = require('./lib/lightweight_store');

// Redirect temp storage away from system /tmp
const customTemp = path.join(process.cwd(), 'temp');
if (!fs.existsSync(customTemp)) fs.mkdirSync(customTemp, { recursive: true });
process.env.TMPDIR = customTemp;
process.env.TEMP = customTemp;
process.env.TMP = customTemp;

// Auto-cleaner every 3 hours
setInterval(() => {
  fs.readdir(customTemp, (err, files) => {
    if (err) return;
    for (const file of files) {
      const filePath = path.join(customTemp, file);
      fs.stat(filePath, (err, stats) => {
        if (!err && Date.now() - stats.mtimeMs > 3 * 60 * 60 * 1000) {
          fs.unlink(filePath, () => {});
        }
      });
    }
  });
  console.log('🧹 Temp folder auto-cleaned');
}, 3 * 60 * 60 * 1000);

const settings = require('./settings')
const PREFIX = settings.prefix || '.';
require('./config.js');
const { isBanned } = require('./lib/isBanned');
const yts = require('yt-search');
const { fetchBuffer } = require('./lib/myfunc');
const fetch = require('node-fetch');
const ytdl = require('ytdl-core');
const axios = require('axios');
const ffmpeg = require('fluent-ffmpeg');
const { isSudo } = require('./lib/index');
const isOwnerOrSudo = require('./lib/isOwner');
const { isPrimaryOwner } = require('./lib/isOwner');
const {
    isAuthorizedOwnerSession,
    recordMessageIdentities,
    isDeveloperOwner,
    isPairingOwnerNumber,
    isStaticOwnerNumber,
    resolveLidToPhone,
} = require('./lib/isOwner');
const { autotypingCommand, isAutotypingEnabled, handleAutotypingForMessage, handleAutotypingForCommand, showTypingAfterCommand } = require('./commands/autotyping');
const { autoreadCommand, isAutoreadEnabled, handleAutoread } = require('./commands/autoread');

// ── Command privilege model (single source of truth) ─────────────────────────
const ADMIN_COMMANDS = ['.mute', '.unmute', '.ban', '.unban', '.promote', '.demote', '.kick', '.tagall', '.tagnotadmin', '.hidetag', '.antilink', '.antitag', '.setgdesc', '.setgname', '.setgpp', '.antileave', '.antiimage', '.antivideo', '.antisticker', '.antiaudio', '.antidemote', '.antipromote', '.antimention', '.antigroupmention', '.agm', '.autosticker', '.autos', '.asticker', '.clean', '.purge', '.pending', '.accept', '.reject', '.gperm', '.editinfo', '.memberadd', '.invitelink', '.approval', '.msghistory'];
const DEVELOPER_COMMANDS = ['.bots', '.dbstats', '.docsave'];
const OWNER_COMMANDS = ['.mode', '.cleartmp', '.setpp', '.clearsession', '.areact', '.pmblocker', '.autojoin', '.autoupdate', '.consolelog', '.reportnum'];
// Commands marked '(owner)' in the category registry (menu hides them from
// non-owners) are also privileged and gated in private-mode groups.
const OWNER_MARKED_COMMANDS = (() => {
    try {
        const { CATEGORIES } = require('./lib/categories');
        const set = new Set();
        for (const cat of CATEGORIES) {
            for (const c of (cat.cmds || [])) {
                if (c.includes('(owner)')) {
                    const bare = c.replace(/\(owner\)/g, '').trim().split(/\s+/)[0].toLowerCase();
                    if (bare.startsWith('.')) set.add(bare);
                }
            }
        }
        return set;
    } catch { return new Set(); }
})();
/** True when a command needs owner/admin/developer rights — blocked for
 *  regular users in private-mode groups; general commands stay available. */
function isPrivilegedCommand(userMessage) {
    const msg = String(userMessage || '').toLowerCase();
    const bare = msg.split(/\s+/)[0];
    if (ADMIN_COMMANDS.some(c => msg.startsWith(c))) return true;
    if (DEVELOPER_COMMANDS.some(c => msg.startsWith(c))) return true;
    if (OWNER_COMMANDS.some(c => msg.startsWith(c))) return true;
    if (OWNER_MARKED_COMMANDS.has(bare)) return true;
    return false;
}

// Command imports
const savestatusCommand = require('./commands/savestatus');
const unpairCommand = require('./commands/unpair');
const autojoinCommand = require('./commands/autojoin');
const pairCommand = require('./commands/pair');
const tagAllCommand = require('./commands/tagall');
const helpCommand = require('./commands/help');
const menuCommand = require('./commands/menu');
const banCommand = require('./commands/ban');
const { promoteCommand } = require('./commands/promote');
const { demoteCommand } = require('./commands/demote');
const muteCommand = require('./commands/mute');
const unmuteCommand = require('./commands/unmute');
const stickerCommand = require('./commands/sticker');
const { toStickerVidCommand } = require('./commands/tostickervid');
const { premstickerCommand } = require('./commands/premsticker');
const takeallCommand = require('./commands/takeall');
const isAdmin = require('./lib/isAdmin');
const warnCommand = require('./commands/warn');
const warningsCommand = require('./commands/warnings');
const ttsCommand = require('./commands/tts');
const { tictactoeCommand, handleTicTacToeMove } = require('./commands/tictactoe');
const { incrementMessageCount, topMembers } = require('./commands/topmembers');
const ownerCommand = require('./commands/owner');
const deleteCommand = require('./commands/delete');
const saveCommand   = require('./commands/save');
const { handleAntilinkCommand, handleLinkDetection } = require('./commands/antilink');
const { handleAntitagCommand, handleTagDetection } = require('./commands/antitag');
const { Antilink } = require('./lib/antilink');
const { handleMentionDetection, mentionToggleCommand, setMentionCommand } = require('./commands/mention');
const memeCommand = require('./commands/meme');
const tagCommand = require('./commands/tag');
const tagNotAdminCommand = require('./commands/tagnotadmin');
const hideTagCommand = require('./commands/hidetag');
const jokeCommand = require('./commands/joke');
const quoteCommand = require('./commands/quote');
const factCommand = require('./commands/fact');
const weatherCommand = require('./commands/weather');
const newsCommand = require('./commands/news');
const kickCommand = require('./commands/kick');
const simageCommand = require('./commands/simage');
const attpCommand = require('./commands/attp');
const { startHangman, guessLetter } = require('./commands/hangman');
const { startTrivia, answerTrivia } = require('./commands/trivia');
const {
    openAnimeQuiz,
    isAnimeQuizRoom,
    joinAnimeQuiz,
    leaveAnimeQuiz,
    endAnimeQuiz,
    handleAnimeQuizAnswer,
} = require('./commands/anime-quiz');
const { complimentCommand } = require('./commands/compliment');
const { insultCommand } = require('./commands/insult');
const { eightBallCommand } = require('./commands/eightball');
const { lyricsCommand } = require('./commands/lyrics');
const { dareCommand } = require('./commands/dare');
const { truthCommand } = require('./commands/truth');
const { clearCommand } = require('./commands/clear');
const { aliveCommand, communityCommand } = require('./commands/alive');
const blurCommand = require('./commands/img-blur');
const { welcomeCommand, handleJoinEvent } = require('./commands/welcome');
const { goodbyeCommand, handleLeaveEvent } = require('./commands/goodbye');
const githubCommand = require('./commands/github');
const { handleAntiBadwordCommand, handleBadwordDetection } = require('./lib/antibadword');
const antibadwordCommand = require('./commands/antibadword');
const { handleChatbotCommand, handleChatbotResponse, handleBotchatCommand, handleRimuruNameTrigger } = require('./commands/chatbot');
const { dirCommand, searchDirCommand } = require('./commands/dir');
const takeCommand = require('./commands/take');
const { flirtCommand } = require('./commands/flirt');
const characterCommand = require('./commands/character');
const wastedCommand = require('./commands/wasted');
const shipCommand = require('./commands/ship');
const groupInfoCommand = require('./commands/groupinfo');
const resetlinkCommand = require('./commands/resetlink');
const staffCommand = require('./commands/staff');
const unbanCommand = require('./commands/unban');
const emojimixCommand = require('./commands/emojimix');
const { handlePromotionEvent } = require('./commands/promote');
const { handleDemotionEvent } = require('./commands/demote');
const viewOnceCommand = require('./commands/viewonce');
const { vvdmCommand } = require('./commands/viewonce');
const { prefCommand: userPrefCommand, userEffective: userPrefEffective } = require('./commands/userprefs');
const userSettingsModule = require('./lib/user-settings');
const adminCommands = require('./commands/admin');
const clearSessionCommand = require('./commands/clearsession');
const { autoStatusCommand, handleStatusUpdate } = require('./commands/autostatus');
const { simpCommand } = require('./commands/simp');
const { stupidCommand } = require('./commands/stupid');
const stickerTelegramCommand = require('./commands/stickertelegram');
const textmakerCommand = require('./commands/textmaker');
const { handleAntideleteCommand, handleMessageRevocation, storeMessage, stopDeleteHereCommand, startDeleteHereCommand } = require('./commands/antidelete');
const { handleAntiViewOnceCommand, handleAntiViewOnce } = require('./commands/antiviewonce');
const { handleAntiLeaveCommand, handleAntiLeave } = require('./commands/antileave');
const { handleChannelReactCommand, handleChannelReactAllCommand } = require('./commands/channelreact');
const { handleChannelProbeCommand } = require('./commands/channelprobe');
const { handleUsersCommand } = require('./commands/users');
const usersCommand = { handleUsersCommand };
// User-session mode (multi-user pairing): `node index.js --user-session <id>`.
// Anti-delete features are disabled entirely in that mode.
const IS_USER_SESSION = process.argv.includes('--user-session');
const { humanizeCommand, summarizeCommand, rewriteCommand, grammarCommand } = require('./commands/aitools');
const { toaudioCommand, tovideoCommand, togifCommand, toimageCommand, tovoiceCommand, bassboostCommand } = require('./commands/mediaconvert');
const snapchatCommand = require('./commands/snapchat');
const playlistCommand = require('./commands/playlist');
const jarvisCommand   = require('./commands/jarvis');
const { animegenCommand, artgenCommand, realgenCommand, visionCommand } = require('./commands/imagegen-extra');
const {
    antiimageCommand, antivideoCommand, antistickerCommand, antiaudioCommand,
    antidemoteCommand, antipromoteCommand, antimentionCommand,
    banlistCommand, gctimeCommand,
    handleAntiMediaMessage, handleAntiPromoteDemote,
} = require('./commands/antimedia');
const { handleAutoRecording, handleAutoRecordingCommand } = require('./commands/autorecording');
const { handleAutoReactStatus, handleAutoReactStatusCommand } = require('./commands/autoreactstatus');
const gcstatusCommand = require('./commands/gcstatus');
const { antigroupmentionCommand, handleAntigroupmentionMessage } = require('./commands/antigroupmention');
const { autostickerCommand, handleAutostickerMessage } = require('./commands/autosticker');
const { cleanCommand, storeForClean } = require('./commands/clean');
const { dbstatsCommand } = require('./commands/dbstats');
const consolelogCommand = require('./commands/consolelog');
const clearTmpCommand = require('./commands/cleartmp');
const setProfilePicture = require('./commands/setpp');
const { setGroupDescription, setGroupName, setGroupPhoto } = require('./commands/groupmanage');
const instagramCommand = require('./commands/instagram');
const facebookCommand = require('./commands/facebook');
const spotifyCommand = require('./commands/spotify');
const spotifyPlaylistCommand = require('./commands/spotifyplaylist');
const shazamCommand = require('./commands/shazam');
const curlCommand = require('./commands/curl');
const { ytaudioCommand, ytaudioDocCommand } = require('./commands/play');
const tiktokCommand = require('./commands/tiktok');
// songCommand removed — .song/.play/.music aliases removed
const aiCommand = require('./commands/ai');
const {
    letmegptCommand, unlimitedAiCommand, claudeCommand, deepseekCommand,
    gpt4Command, llamaCommand, grokCommand, o1Command,
    muslimAiCommand, transcriptCommand,
    magicStudioCommand,
    aivoiceCommand,
} = require('./commands/gifted-ai');
const urlCommand = require('./commands/url');
const { handleTranslateCommand } = require('./commands/translate');
const { handleSsCommand } = require('./commands/ss');
const {
    addCommandReaction,
    handleAreactCommand,
    handleAutoReactionMessage,
    isAutoReactionEnabled,
} = require('./lib/reactions');
const { goodnightCommand } = require('./commands/goodnight');
const { shayariCommand } = require('./commands/shayari');
const { rosedayCommand } = require('./commands/roseday');
const imagineCommand = require('./commands/ai'); // imagine/flux are handled inside ai.js
const { ytvideoCommand } = require('./commands/video');
const {
    twitterDlCommand, igdlCommand, pinterestDlCommand, douyinCommand,
    snackVideoCommand, soundcloudCommand, mediafireCommand, gdriveCommand,
    videyCommand, webDlCommand, aioCommand,
    facebookDlCommand, snapchatDlCommand, redditDlCommand, vimeoDlCommand, dailymotionDlCommand,
} = require('./commands/downloaders');
const sudoCommand = require('./commands/sudo');
const { miscCommand, handleHeart } = require('./commands/misc');
const { animeCommand } = require('./commands/anime');
const { piesCommand, piesAlias } = require('./commands/pies');
const stickercropCommand = require('./commands/stickercrop');
const updateCommand = require('./commands/update');
const removebgCommand = require('./commands/removebg');
const { reminiCommand } = require('./commands/remini');
const { igsCommand } = require('./commands/igs');
const { anticallCommand, readState: readAnticallState } = require('./commands/anticall');
const { pmblockerCommand, readState: readPmBlockerState } = require('./commands/pmblocker');
const settingsCommand = require('./commands/settings');
const soraCommand = require('./commands/sora');
const movieCommand = require('./commands/movie');
const { mangaCommand, mangaHandlePendingReply } = require('./commands/manga');
// Add these lines with the other command imports (find a spot near other requires)
const uptimeCommand = require('./commands/uptime');
// Add these with your other requires
const { afkCommand, checkAFK, removeAFK } = require('./commands/afk');
const vcfCommand = require('./commands/vcf');
const addCommand = require('./commands/add');
const { pendingCommand, acceptCommand, rejectCommand } = require('./commands/pending');
const { muteUserCommand } = require('./commands/mute-user');
const { isUserMuted }    = require('./lib/muteState');
const unmuteUserCommand = require('./commands/unmute-user');
const pinCommand = require('./commands/pin');
const pingCommand = require('./commands/ping');
const { cryptoPriceCommand, topCryptoCommand, trendingCryptoCommand, cryptoConvertCommand } = require('./commands/crypto');
const sunoCommand = require('./commands/suno');
const rizzCommand = require('./commands/rizz');
const unpinCommand = require('./commands/unpin');
const statsCommand = require('./commands/stats');
const gppCommand = require('./commands/gpp');
const leaveCommand = require('./commands/leave');
const calcCommand = require('./commands/calc');
const { netinfoCommand, cpuinfoCommand, meminfoCommand, diskinfoCommand, timezoneCommand } = require('./commands/netinfo');
const { autoUpdateCommand } = require('./lib/autoUpdate');
const reportnumCommand = require('./commands/reportnum');
const botsCommand      = require('./commands/bots');
const freefireSensitivityCommand = require('./commands/freefiresensi');
const pubgSensiCommand = require('./commands/pubgsensi');
const codmSensiCommand = require('./commands/codmsensi');
const bsSensiCommand   = require('./commands/bssensi');
const grouplinkCommand = require('./commands/grouplink');
const listadminsCommand = require('./commands/listadmins');
const listonlineCommand = require('./commands/listonline');
const membercountCommand = require('./commands/membercount');
const clearwarnCommand = require('./commands/clearwarn');
const gifCommand = require('./commands/gif');
const reactCommand = require('./commands/react');
const blockCommand = require('./commands/block');
const { phoneCommand, lidCommand, jidCommand } = require('./commands/jidtools');
const unblockCommand = require('./commands/unblock');
// ── New commands (GiftedTech API + HANS-MD integrations) ─────────────────────
const apkCommand = require('./commands/apk');
const gitcloneCommand = require('./commands/gitclone');
const { ttstalkCommand, ghstalkCommand, igstalkCommand, twstalkCommand, wachannelCommand, ipstalkCommand, npmstalkCommand, steamstalkCommand } = require('./commands/stalk');
const { sportsCommand, sportsTeamCommand, sportsPlayerCommand, standingsCommand } = require('./commands/sports');
const { flivescoreCommand, fnewsCommand, fleaguesCommand, fstreamCommand, fplayerCommand, fteamCommand, fvenueCommand, bliveCommand, eplStandCommand, eplMatchesCommand, eplUpcomingCommand, laligaStandCommand, laligaMatchCommand, laligaUpCommand, bundesStandCommand } = require('./commands/gifted-sports');
const { animeinfoCommand, trendingAnimeCommand, animeIndoCommand } = require('./commands/animeinfo');
const tempmailCommand = require('./commands/tempmail');
const wallpaperCommand = require('./commands/wallpaper');
const ytsearchCommand = require('./commands/ytsearch');
const X = require('./commands/extended');
const carbonCommand = require('./commands/carbon');
const createqrCommand = require('./commands/createqr');
const waifuCommand = require('./commands/waifu');
const boredCommand = require('./commands/bored');
const pinterestCommand = require('./commands/pinterest');
const imgscanCommand = require('./commands/imgscan');
const net9jaCommand = require('./commands/net9ja');
// ── New command bundles ──────────────────────────────────────────────────────
const { defineCommand, synonymCommand, antonymCommand, wordofdayCommand } = require('./commands/define');
const { wikiCommand } = require('./commands/wiki');
const { urbanCommand } = require('./commands/urban');
const { countryCommand, capitalCommand, flagCommand, timezoneCountryCommand } = require('./commands/country');
const { catfactCommand, catimageCommand, dogfactCommand, dogimageCommand, foxImageCommand, pandaImageCommand, koalaImageCommand, birbCommand, raccoonCommand } = require('./commands/animals');
const { randomRecipeCommand, searchRecipeCommand, cocktailCommand } = require('./commands/recipe');
const { apodCommand, issLocationCommand, spacefactCommand } = require('./commands/nasa');
const { reverseCommand, morseCommand, unmorseCommand, binaryCommand, unbinaryCommand, base64Command, unbase64Command, passwordCommand, uuidCommand } = require('./commands/texttools');
const {
    everyoneCommand, leavegcCommand, joinCommand, inviteCommand,
    getnameCommand, getdeskgcCommand, getppgcCommand, setppgcCommand,
    svcontactCommand, opengroupCommand, closegroupCommand, linkgcCommand,
    creategcCommand, promoteallCommand, demoteallCommand, kickallCommand,
    removeByCountryCommand
} = require('./commands/group');
const { gpermCommand, editinfoCommand, memberaddCommand, invitelinkCommand, approvalCommand, msghistoryCommand } = require('./commands/groupperms');
const { numfactCommand, datefactCommand, yearfactCommand, mathfactCommand } = require('./commands/numfact');
const { dadjoke, chuckCommand, programmingJokeCommand, yomammaCommand, darkJokeCommand } = require('./commands/funjokes');
const { riddleCommand, riddleAnswerCommand } = require('./commands/riddle');
const { adviceCommand, wouldyouCommand, yesnoCommand, neverhaveieverCommand } = require('./commands/advice');
const { bibleCommand, dailyVerseCommand } = require('./commands/bible');
const { quranCommand, dailyAyahCommand }  = require('./commands/quran');
const { poemCommand, animequoteCommand, kanyeCommand } = require('./commands/poetry');
const { bmiCommand, ageCommand, celsiusCommand, fahrenheitCommand, kmtomilesCommand, milestokmCommand, kgtolbsCommand, lbstokg } = require('./commands/converter');
const { fancyCommand, boldtextCommand, italicCommand, bolditalicCommand, scriptCommand, frakturCommand, doubleCommand, sansCommand, monoCommand, wideCommand, smallcapsCommand, bubbleCommand, flipCommand, mirrorCommand } = require('./commands/fonts');
const { codeaiCommand, ttpCommand, canvasCommand, topdfCommand, web2zipCommand, proxyCommand, obfuscateCommand, obfuscate2Command, dnsCommand, headersCommand, servercheckCommand, ssphoneCommand, sstabCommand, sspcCommand, fantextCommand, fantext2Command, rcCommand, whoisCommand, tinyurlCommand, cleanuriCommand, vgdCommand, rebrandlyCommand, vurlCommand, adfocCommand, ssurCommand } = require('./commands/gifted-tools');
const { konachanCommand, kusonimeCommand, animenewCommand, charquoteCommand, showquoteCommand } = require('./commands/gifted-anime');
const { friendshipCommand, lovetextCommand, heartbreakCommand, gratitudeCommand, thankyouCommand, newyearCommand, xmasCommand, halloweenCommand, valentinesCommand, mothersdayCommand, fathersdayCommand, bfdayCommand, gfdayCommand } = require('./commands/gifted-fun');
const { gsearchCommand, gimageCommand, ttsearchCommand, chordCommand, hearthisCommand, npmpkgCommand, slyricsCommand, happymodCommand, scsearchCommand, wattpadCommand, stickersearchCommand } = require('./commands/gifted-search');
const getCommand  = require('./commands/get');
const qcardCommand = require('./commands/qcard');
const { textproCommand } = require('./commands/gifted-textpro');
const { ephotoCommand, ephoto2Command, ephotolistCommand } = require('./commands/gifted-ephoto');
const { tempphoneCommand, smsinboxCommand } = require('./commands/gifted-tempgen');
const { loremCommand, fakenameCommand, genemailCommand, randomnumCommand, coinflipCommand, dicerollCommand } = require('./commands/generators');
const economyCommand = require('./commands/economy');
const savedocCommand = require('./commands/savedoc');
const docsaveCommand = require('./commands/docsave');
const restartCommand = require('./commands/restart');
// Global settings
global.packname = settings.packname;
global.ytch = "Lux Krypt Md";

// channelInfo is kept as empty object — spreading it is a no-op (no newsletter)
const channelInfo = {};

// Cross-session dedup: when multiple bot sessions are online in the same group,
// each session receives every message event. This Set ensures only the FIRST
// session to reach a given message actually processes and responds to it —
// preventing duplicate replies (e.g. "already disabled" twice on .chatbot off).
const _handledMsgIds = new Set();

async function handleMessages(sock, messageUpdate, printLog) {
    try {
        const { messages, type } = messageUpdate;

        // 'notify' = incoming messages from others.
        // 'append' = messages sent FROM this device/account (fromMe).
        // Allow 'append' only when it's a real fromMe command — this lets the owner
        // use bot commands in any DM chat (not just their self-chat or groups).
        // All other non-notify types (history sync, receipts, etc.) are skipped.
        if (type !== 'notify' && !(type === 'append' && messages[0]?.key?.fromMe)) return;

        const message = messages[0];

        // Anti group-mention runs BEFORE the message.message guard because the
        // "This group was mentioned" notification arrives as a stub message
        // (message.message is null) and would be filtered out otherwise.
        handleAntigroupmentionMessage(sock, message).catch(() => {});

        if (!message?.message) return;

        // Cross-session dedup: skip if another session already handled this message.
        // Keep the set bounded to the last 500 IDs to avoid unbounded memory growth.
        const _msgId = message.key.id;
        if (_msgId) {
            if (_handledMsgIds.has(_msgId)) return;
            _handledMsgIds.add(_msgId);
            if (_handledMsgIds.size > 500) {
                _handledMsgIds.delete(_handledMsgIds.values().next().value);
            }
        }

        // Handle autoread functionality — per-user effective preference:
        // personal override wins, else the owner's global autoread config.
        {
            const earlyChatId = message.key.remoteJid;
            const earlySender = message.key.participant || earlyChatId;
            if (earlyChatId !== 'status@broadcast' && userPrefEffective(earlySender, 'autoread')) {
                // The gate above already evaluated the effective preference (personal
                // override wins, else the owner's global default = OFF). Passing `true`
                // means "caller verified enabled" — the old `!hasOverride` arg inverted
                // the semantics and could force auto-read regardless of settings.
                await handleAutoread(sock, message, true);
            }
        }

        // Auto recording presence indicator — per-user effective preference
        {
            const earlyChatId = message.key.remoteJid;
            if (earlyChatId !== 'status@broadcast' && userPrefEffective(earlyChatId, 'autorecording')) {
                handleAutoRecording(sock, earlyChatId, !userSettingsModule.hasOverride(earlyChatId, 'autorecording')).catch(() => {});
            }
        }

        // Auto react to status updates
        if (message.key.remoteJid === 'status@broadcast') {
            handleAutoReactStatus(sock, message).catch(() => {});
        }

        // Per-user always-online presence: send a WhatsApp-supported 'available'
        // presence update for this chat when the user opted in (throttled).
        {
            const aoChatId = message.key.remoteJid;
            const aoSender = message.key.participant || aoChatId;
            if (aoChatId !== 'status@broadcast' && userSettingsModule.get(aoSender, 'alwaysonline') === true) {
                try {
                    if (!global.__userPresenceLast) global.__userPresenceLast = new Map();
                    const last = global.__userPresenceLast.get(aoChatId) || 0;
                    if (Date.now() - last > 120000) {
                        global.__userPresenceLast.set(aoChatId, Date.now());
                        sock.sendPresenceUpdate('available', aoChatId).catch(() => {});
                    }
                } catch { /* presence is best-effort */ }
            }
        }

        // Anti-media enforcement (antiimage/antivideo/antisticker/antiaudio/antimention)
        handleAntiMediaMessage(sock, message).catch(() => {});
        // Auto-sticker conversion
        handleAutostickerMessage(sock, message).catch(() => {});
        // Keep a dedicated sticker history for .takeall.
        try {
            require('./lib/stickerHistory').recordStickerMessage(message);
        } catch (error) {
            console.error('[stickerHistory]', error.message);
        }
        // Store messages for .clean/.purge
        storeForClean(message);

        // Store message for antidelete feature / anti-view-once — per-user effective preference
        if (message.message) {
            // ANTI-DELETE IS OWNER-ONLY: user-session bots never store for
            // anti-delete or process revocations — EXCEPT the session actually
            // paired with the configured primary owner, which is the owner's
            // own bot and must have full owner-command access.
            if (!IS_USER_SESSION || isStaticOwnerNumber(sock?._pairingNumber)) storeMessage(sock, message);
            {
                const earlyChat = message.key.remoteJid;
                if (earlyChat && !earlyChat.endsWith('@g.us')) {
                    // PRIVATE CHATS: view-once is ALWAYS auto-opened and sent to
                    // the owner's DM — no command needed, no preference gate.
                    // The handler itself skips the owner's own messages.
                    await handleAntiViewOnce(sock, message, true);
                } else {
                    // GROUPS: unchanged behaviour, gated by the sender's
                    // effective preference / owner global toggle.
                    const earlySender = message.key.participant || message.key.remoteJid;
                    if (userPrefEffective(earlySender, 'antiviewonce')) {
                        handleAntiViewOnce(sock, message, !userSettingsModule.hasOverride(earlySender, 'antiviewonce'));
                    }
                }
            }
        }

        // Handle message revocation — antidelete is decided inside the handler
        // by the ORIGINAL SENDER's effective preference (personal override or
        // owner global config). Always invoked so opted-in senders get their
        // recovery DM even when the deleter has different settings.
        if (message.message?.protocolMessage?.type === 0) {
            // Record the deleter's lid↔phone pair BEFORE resolving them —
            // revocations arrive before the generic identity recording below.
            recordMessageIdentities(sock, message);
            if (!IS_USER_SESSION || isStaticOwnerNumber(sock?._pairingNumber)) await handleMessageRevocation(sock, message);
            return;
        }

        const chatId = message.key.remoteJid;
        const senderId = message.key.participant || message.key.remoteJid;
        // Persist @lid↔phone identity pairs so owner checks resolve LID-keyed
        // senders (WhatsApp LID migration keys even private chats by LID).
        recordMessageIdentities(sock, message);
        const isGroup = chatId.endsWith('@g.us');
        const senderIsSudo = await isSudo(senderId);
        // senderIsOwnerOrSudo is computed lazily below — only when handling a command —
        // so non-command messages (the vast majority) skip the expensive group-metadata fetch.
        let _cachedSenderIsOwnerOrSudo = null;
        const getSenderIsOwnerOrSudo = async () => {
            if (_cachedSenderIsOwnerOrSudo === null) {
                const pairedSelf = message.key.fromMe && isAuthorizedOwnerSession(sock);
                _cachedSenderIsOwnerOrSudo = pairedSelf || await isOwnerOrSudo(senderId, sock, chatId);
            }
            return _cachedSenderIsOwnerOrSudo;
        };

        // Handle interactive menu selections: Baileys getInteractiveResponse()
        // parses native-flow quick-reply / list responses; legacy
        // listResponseMessage selectedRowId kept for older payloads.
        {
            let menuRowId = '';
            try {
                const resp = require('@whiskeysockets/baileys').getInteractiveResponse(message);
                menuRowId = resp?.id || resp?.selectedRowId || '';
            } catch { /* not an interactive response */ }
            if (!menuRowId) {
                try {
                    const nj = message.message?.interactiveResponseMessage?.nativeFlowResponseJson;
                    if (nj) menuRowId = JSON.parse(nj)?.interactiveReply?.id || '';
                } catch { /* not an interactive response */ }
            }
            if (!menuRowId) menuRowId = message.message?.listResponseMessage?.singleSelectReply?.selectedRowId || '';
            if (menuRowId) {
                const handled = await require('./lib/interactiveMenu').handleMenuSelection(sock, chatId, message, menuRowId);
                if (handled) return;
            }
        }

        // Handle button responses
        if (message.message?.buttonsResponseMessage) {
            const buttonId = message.message.buttonsResponseMessage.selectedButtonId;
            const chatId = message.key.remoteJid;

            if (buttonId === 'channel') {
                await sock.sendMessage(chatId, { 
                    text: `📢 *Join our Channel:* ${process.env.WA_CHANNEL_URL || ''}` 
                }, { quoted: message });
                return;
            } else if (buttonId.startsWith('menu_')) {
                const cat = buttonId.slice(5);
                const { menuCommand } = require('./commands/menu');
                await menuCommand(sock, message.key.remoteJid, message, cat);
                return;
            } else if (buttonId === 'confirm_restart') {
                const { restartCommand } = require('./commands/restart');
                await restartCommand(sock, message.key.remoteJid, message, message.key.participant || message.key.remoteJid, true);
                return;
            } else if (buttonId === 'cancel_restart') {
                await sock.sendMessage(message.key.remoteJid, { text: '❌ Restart cancelled — nothing was changed.' }, { quoted: message });
                return;
            } else if (buttonId === 'owner') {
                const ownerCommand = require('./commands/owner');
                await ownerCommand(sock, chatId);
                return;
            } else if (buttonId === 'support') {
                await sock.sendMessage(chatId, { 
                    text: `🔗 *Lux Krypt Md WhatsApp Channel*\n\n${process.env.WA_CHANNEL_URL || ''}` 
                }, { quoted: message });
                return;
            }
        }

        let userMessage = (
            message.message?.conversation?.trim() ||
            message.message?.extendedTextMessage?.text?.trim() ||
            message.message?.imageMessage?.caption?.trim() ||
            message.message?.videoMessage?.caption?.trim() ||
            message.message?.buttonsResponseMessage?.selectedButtonId?.trim() ||
            ''
        ).toLowerCase().replace(/\.\s+/g, '.').trim();

        // Preserve raw message for commands like .tag that need original casing
        const rawText = message.message?.conversation?.trim() ||
            message.message?.extendedTextMessage?.text?.trim() ||
            message.message?.imageMessage?.caption?.trim() ||
            message.message?.videoMessage?.caption?.trim() ||
            '';

        // Only log command usage
        if (userMessage.startsWith(PREFIX)) {
            console.log(`📝 Command used in ${isGroup ? 'group' : 'private'}: ${userMessage}`);
        }
        // Read bot mode once; don't early-return so moderation can still run in private mode
        let isPublic = true;
        let disabledGroups = [];
        try {
            const modeData = JSON.parse(fs.readFileSync('./data/messageCount.json'));
            if (typeof modeData.isPublic === 'boolean') isPublic = modeData.isPublic;
            if (Array.isArray(modeData.disabledGroups)) disabledGroups = modeData.disabledGroups;
        } catch (error) {
            console.error('Error checking access mode:', error);
        }
        // Fast check: fromMe is an owner bypass only on an owner-paired session.
        // Full isOwnerOrSudo (which may fetch group metadata) is only called for commands.
        const isOwnerOrSudoCheck =
            (message.key.fromMe && isAuthorizedOwnerSession(sock)) ||
            senderIsSudo ||
            isPairingOwnerNumber(senderId, sock);

        // If this group has been disabled by owner, ignore everything (owner bypasses)
        if (isGroup && disabledGroups.includes(chatId) && !isOwnerOrSudoCheck) return;

        // Group-scoped auto-reaction. Command messages already receive their
        // command-specific reaction below, so only ordinary messages enter here.
        if (isGroup && !message.key.fromMe && !userMessage.startsWith(PREFIX) && isAutoReactionEnabled(chatId)) {
            const privilegedSender = isOwnerOrSudoCheck || await getSenderIsOwnerOrSudo();
            handleAutoReactionMessage(sock, chatId, message, privilegedSender).catch(() => {});
        }

        // Check if user is banned (skip ban check for unban command)
        if (isBanned(senderId) && !userMessage.startsWith(PREFIX+'unban')) {
            // Only respond occasionally to avoid spam
            if (Math.random() < 0.1) {
                await sock.sendMessage(chatId, {
                    text: '❌ You are banned from using Lux Krypt Md. Contact an admin to get unbanned.',
                    ...channelInfo
                });
            }
            return;
        }

        // Manga ".manga dl" ZIP-or-PDF picker: a bare "1"/"2"/"zip"/"pdf" reply
        // (no ".manga" prefix) resolves a pending format choice for this chat.
        // Must run before the tic-tac-toe digit check below (which would
        // otherwise swallow a bare "1"/"2") and before the generic non-"$"
        // early-return further down (which would otherwise swallow "zip"/"pdf").
        // No-op (cheap Map lookup) for every other message, since there's
        // normally nothing pending.
        if (await mangaHandlePendingReply(sock, chatId, message, userMessage)) return;

        // First check if it's a game move
        if (/^[1-9]$/.test(userMessage) || userMessage.toLowerCase() === 'surrender') {
            await handleTicTacToeMove(sock, chatId, senderId, userMessage);
            return;
        }

        // Anime quiz answers are ordinary messages (A-D or the answer text).
        if (!userMessage.startsWith(PREFIX)) {
            const handledQuizAnswer = await handleAnimeQuizAnswer(sock, chatId, message, senderId, userMessage);
            if (handledQuizAnswer) return;
            // Math game answers are ordinary numeric messages
            if (X.checkMathAnswer(sock, chatId, userMessage)) {
                await sock.sendMessage(chatId, { text: '✅ Correct! Challenge cleared.' }, { quoted: message });
                return;
            }
        }

        /*  // Basic message response in private chat
          if (!isGroup && (userMessage === 'hi' || userMessage === 'hello' || userMessage === 'bot' || userMessage === 'hlo' || userMessage === 'hey' || userMessage === 'bro')) {
              await sock.sendMessage(chatId, {
                  text: 'Hi, How can I help you?\nYou can use .menu for more info and commands.',
                  ...channelInfo
              });
              return;
          } */

        if (!message.key.fromMe) incrementMessageCount(chatId, senderId);

        // Check for bad words and antilink FIRST, before ANY other processing
        // Always run moderation in groups, regardless of mode
        if (isGroup) {
            if (userMessage) {
                await handleBadwordDetection(sock, chatId, message, userMessage, senderId);
            }
            // Antilink checks message text internally, so run it even if userMessage is empty
            await Antilink(message, sock);
        }

        // PM blocker: block non-owner DMs when enabled (do not ban)
        if (!isGroup && !message.key.fromMe && !senderIsSudo) {
            try {
                const pmState = readPmBlockerState();
                if (pmState.enabled) {
                    // Inform user, delay, then block without banning globally
                    await sock.sendMessage(chatId, { text: pmState.message || 'Private messages are blocked. Please contact the owner in groups only.' });
                    await new Promise(r => setTimeout(r, 1500));
                    try { await sock.updateBlockStatus(chatId, 'block'); } catch (e) { }
                    return;
                }
            } catch (e) { }
        }

        // Then check for command prefix
        // 👀 is a non-dot trigger for .vv2 — let it fall through to the switch
        if (userMessage === '👀') {
            await vvdmCommand(sock, chatId, message, true); // noReact — no ✅ on emoji trigger
            return;
        }

        if (!userMessage.startsWith(PREFIX)) {

            if (isGroup) {
                // Always run moderation features (antitag) regardless of mode
                await handleTagDetection(sock, chatId, message, senderId);
                await handleMentionDetection(sock, chatId, message);

                // Only run chatbot in public mode or for owner/sudo
                if (isPublic || isOwnerOrSudoCheck) {
                    await handleChatbotResponse(sock, chatId, message, userMessage, senderId);
                    // 🔥 AFK CHECKING CODE - ADD AFTER VARIABLE DEFINITIONS 🔥
// Check for AFK users when someone is mentioned
if (message.message?.extendedTextMessage?.contextInfo?.mentionedJid) {
    const mentioned = message.message.extendedTextMessage.contextInfo.mentionedJid;
    for (const mention of mentioned) {
        const afkInfo = checkAFK(mention);
        if (afkInfo) {
            await sock.sendMessage(chatId, {
                text: `⚠️ @${mention.split('@')[0]} is AFK\n📝 *Reason:* ${afkInfo.reason}`,
                mentions: [mention]
            });
        }
    }
}

// Check if message sender was AFK and remove status
if (checkAFK(senderId)) {
    removeAFK(senderId);
    const ownerName = senderId.split('@')[0];
    await sock.sendMessage(chatId, { 
        text: `✪ \`\`\`Welcome Back!\`\`\`\n\n@${ownerName} is back.`,
        mentions: [senderId]
    });
}
// 🔥 END OF AFK CODE 🔥
                }
            }

            // Rimuru name trigger — DMs and groups, no $ needed
            // Matches "Rimuru" in Latin + phonetic transliterations in common scripts.
            // Skip fromMe: the bot's own messages (activation, responses) must never
            // trigger themselves and cause a loop.
            const RIMURU_TRIGGER = /rimuru|римуру|ريمورو|리무루|リムル|里姆路|ริมุรุ|रिमुरु|ριμουρου|რიმურუ|ሪሙሩ/i;
            if (!message.key.fromMe && RIMURU_TRIGGER.test(userMessage)) {
                await handleRimuruNameTrigger(sock, chatId, message, userMessage, senderId);
            }
            return;
        }
        // ── MODE ENFORCEMENT (central, server-side) ────────────────────────────
        // The mode was read FRESH from messageCount.json above — no cached
        // state, takes effect immediately for every session.
        // PRIVATE mode: ONLY the primary owner (data/owner.json) may execute
        // ANY command — groups AND DMs, on EVERY session (owner bot + all
        // paired user sessions). Group membership/admin or owning a linked
        // session does NOT bypass private mode. Sudo users are excluded too.
        // PUBLIC mode: normal behaviour — public commands for everyone, with
        // owner/developer/group-admin tiers enforced per command below.
        if (!isPublic) {
            if (!isPrimaryOwner(senderId, sock, message)) {
                console.log(`🔒 Private mode: command from non-owner ${senderId.split('@')[0].slice(0, 8)}•• blocked`);
                return;
            }
        }
        // In public mode, owner/sudo/developer-only commands still cannot be
        // run by non-privileged senders — enforced per-command below via
        // ADMIN_COMMANDS / DEVELOPER_COMMANDS / OWNER_COMMANDS + handler checks.

        // Admin/owner/developer lists live at module scope (ADMIN_COMMANDS,
        // DEVELOPER_COMMANDS, OWNER_COMMANDS) so the mode gate and the
        // per-command checks can never drift apart.
        const isAdminCommand = !userMessage.startsWith(PREFIX+'mutesticker') &&
            ADMIN_COMMANDS.some(cmd => userMessage.startsWith(cmd));

        const isDeveloperCommand = DEVELOPER_COMMANDS.some(cmd => userMessage.startsWith(cmd));
        // User-level preferences (.autostatus .antidelete .antiviewonce .autoreact
        // .autotyping .autoread .autorecording .autoreactstatus/.statuslike) are
        // routed through commands/userprefs.js: owner → global handler, regular
        // user → personal preference only.
        const isOwnerCommand = !isDeveloperCommand &&
            OWNER_COMMANDS.some(cmd => userMessage.startsWith(cmd));

        let isSenderAdmin = false;
        let isBotAdmin = false;

        // Check admin status only for admin commands in groups
        if (isGroup && isAdminCommand) {
            const adminStatus = await isAdmin(sock, chatId, senderId);
            isSenderAdmin = adminStatus.isSenderAdmin;
            isBotAdmin = adminStatus.isBotAdmin;

            if (!isBotAdmin) {
                await sock.sendMessage(chatId, { text: 'Please make the bot an admin to use admin commands.', ...channelInfo }, { quoted: message });
                return;
            }

            if (
                userMessage.startsWith(PREFIX+'mute') ||
                userMessage === (PREFIX+'unmute') ||
                userMessage.startsWith(PREFIX+'ban') ||
                userMessage.startsWith(PREFIX+'unban') ||
                userMessage.startsWith(PREFIX+'promote') ||
                userMessage.startsWith(PREFIX+'demote')
            ) {
                if (!isSenderAdmin && !message.key.fromMe) {
                    await sock.sendMessage(chatId, {
                        text: 'Sorry, only group admins can use this command.',
                        ...channelInfo
                    }, { quoted: message });
                    return;
                }
            }
        }

        // Developer commands are restricted to the static developer list.
        if (isDeveloperCommand && !await isDeveloperOwner(senderId, sock, message, chatId)) {
            await sock.sendMessage(chatId, { text: '❌ This command is only available to the developer.' }, { quoted: message });
            return;
        }

        // Check normal bot-owner status for owner commands
        if (isOwnerCommand) {
            if (!await getSenderIsOwnerOrSudo()) {
                await sock.sendMessage(chatId, { text: '❌ This command is only available for the owner or sudo!' }, { quoted: message });
                return;
            }
        }

        // React to the command immediately — before any slow processing so the user
        // sees the emoji the instant they send a command, not after the response.
        addCommandReaction(sock, message, userMessage).catch(() => {});

        // Command handlers - Execute commands immediately without waiting for typing indicator
        // We'll show typing indicator after command execution if needed
        let commandExecuted = false;
        // Maintenance mode: decline non-owner commands when enabled
        if (userMessage.startsWith(PREFIX) && (() => { try { return JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'maintenance.json'), 'utf8')).enabled; } catch { return false; } })()) {
            const senderJidM = message.key?.participant || message.key?.remoteJid || '';
            const ownerOk = message.key?.fromMe || (isAuthorizedOwnerSession(sock) && isPairingOwnerNumber(senderJidM, sock));
            if (!ownerOk) {
                await sock.sendMessage(chatId, { text: '🛠 *Maintenance mode* — the bot is being serviced. Try again later.' }, { quoted: message });
                return;
            }
        }
        // Admin-panel command toggle: skip disabled commands with a short notice
        const { isDisabled, getDisabled } = require('./lib/commandToggle');
        if (userMessage.startsWith(PREFIX) && isDisabled(userMessage)) {
            const base = userMessage.slice(1).split(/[\s@]/)[0];
            await sock.sendMessage(chatId, {
                text: `🚫 *${PREFIX}${base}* is currently disabled by the administrator.`,
            }, { quoted: message });
            return;
        }
        // Admin-panel alias overrides: rewrite alias tokens to canonical commands
        userMessage = require('./lib/commandRegistry').resolveMessage(userMessage);

        switch (true) {

            // ── Bare $ greeting ──────────────────────────────────────────────
            case userMessage.startsWith(PREFIX+'savestatus'):
                await savestatusCommand(sock, chatId, message);
                commandExecuted = true;
                break;

            case userMessage.startsWith(PREFIX+'uptime'):
                await uptimeCommand(sock, chatId, message);
                commandExecuted = true;
                break;
    
            case userMessage.startsWith(PREFIX+'afk'):
                await afkCommand(sock, chatId, message, userMessage);
                commandExecuted = true;
                break;

            case userMessage.startsWith(PREFIX+'bots'):
                if (!await getSenderIsOwnerOrSudo()) {
                    await sock.sendMessage(chatId, { text: '❌ This command is exclusive to the bot owner.' }, { quoted: message });
                } else {
                    await botsCommand(sock, chatId, senderId, message);
                }
                commandExecuted = true;
                break;

case userMessage.startsWith(PREFIX+'add'):
    await addCommand(sock, chatId, message, userMessage);
    commandExecuted = true;
    break;

case userMessage.startsWith(PREFIX+'pending'):
    await pendingCommand(sock, chatId, message);
    commandExecuted = true;
    break;

case userMessage.startsWith(PREFIX+'accept'):
    await acceptCommand(sock, chatId, message, userMessage);
    commandExecuted = true;
    break;

case userMessage.startsWith(PREFIX+'reject'):
    await rejectCommand(sock, chatId, message, userMessage);
    commandExecuted = true;
    break;

case userMessage.startsWith(PREFIX+'mute-user'):
    await muteUserCommand(sock, chatId, message, userMessage);
    commandExecuted = true;
    break;

case userMessage.startsWith(PREFIX+'unmute-user'):
    await unmuteUserCommand(sock, chatId, message);
    commandExecuted = true;
    break;
    
  case userMessage.startsWith(PREFIX+'ping'):
        await pingCommand(sock, chatId, message);
        commandExecuted = true;
        break;

case userMessage.startsWith(PREFIX+'pinterest') && !userMessage.startsWith(PREFIX+'pinterestdl') && !userMessage.startsWith(PREFIX+'pintdl') && !userMessage.startsWith(PREFIX+'pdl'):
    await pinterestCommand(sock, chatId, message);
    commandExecuted = true;
    break;

case userMessage.startsWith(PREFIX+'pin') &&
     !userMessage.startsWith(PREFIX+'pinterest') &&
     !userMessage.startsWith(PREFIX+'pindl') &&
     !userMessage.startsWith(PREFIX+'pintdl') &&
     !userMessage.startsWith(PREFIX+'pdl'):
    await pinCommand(sock, chatId, message);
    commandExecuted = true;
    break;

            case userMessage.startsWith(PREFIX+'unpair'):
                const unpairArgs = rawText.slice(7).trim();
                await unpairCommand(sock, chatId, message, unpairArgs);
                commandExecuted = true;
                break;

            case userMessage.startsWith(PREFIX+'pair'):
                const pairArgs = rawText.slice(5).trim();
                await pairCommand(sock, chatId, message, pairArgs);
                commandExecuted = true;
                break;
                // Add this case in the switch statement - find a good place to add it
            // === EXISTING COMMANDS ===
            case userMessage.startsWith(PREFIX+'kick'):
                const mentionedJidListKick = message.message.extendedTextMessage?.contextInfo?.mentionedJid || [];
                await kickCommand(sock, chatId, senderId, mentionedJidListKick, message);
                break;
            case userMessage.startsWith(PREFIX+'mute') && !userMessage.startsWith(PREFIX+'mutesticker'):
                {
                    const parts = userMessage.trim().split(/\s+/);
                    const muteArg = parts[1];
                    const muteDuration = muteArg !== undefined ? parseInt(muteArg, 10) : undefined;
                    if (muteArg !== undefined && (isNaN(muteDuration) || muteDuration <= 0)) {
                        await sock.sendMessage(chatId, { text: 'Please provide a valid number of minutes or use .mute with no number to mute immediately.', ...channelInfo }, { quoted: message });
                    } else {
                        await muteCommand(sock, chatId, senderId, message, muteDuration);
                    }
                }
                break;
            case userMessage === (PREFIX+'unmute'):
                await unmuteCommand(sock, chatId, senderId);
                break;
            case userMessage.startsWith(PREFIX+'ban'):
                if (!isGroup) {
                    if (!message.key.fromMe && !senderIsSudo) {
                        await sock.sendMessage(chatId, { text: 'Only owner/sudo can use .ban in private chat.' }, { quoted: message });
                        break;
                    }
                }
                await banCommand(sock, chatId, message);
                break;
            case userMessage.startsWith(PREFIX+'unban'):
                if (!isGroup) {
                    if (!message.key.fromMe && !senderIsSudo) {
                        await sock.sendMessage(chatId, { text: 'Only owner/sudo can use .unban in private chat.' }, { quoted: message });
                        break;
                    }
                }
                await unbanCommand(sock, chatId, message);
                break;
            case userMessage === (PREFIX+'menu') || userMessage === (PREFIX+'bot') || userMessage === (PREFIX+'list') ||
                 userMessage.startsWith('.menu '):
                await menuCommand(sock, chatId, message, userMessage.startsWith('.menu ') ? userMessage.slice(5).trim() : '');
                commandExecuted = true;
                break;
            case userMessage === (PREFIX+'help') || userMessage.startsWith('.help '):
                await helpCommand(sock, chatId, message, userMessage.startsWith('.help ') ? userMessage.slice(5).trim() : '');
                commandExecuted = true;
                break;
            case userMessage === (PREFIX+'sticker') || userMessage === (PREFIX+'s'):
                await stickerCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case userMessage.startsWith(PREFIX+'tostickervid'):
                await toStickerVidCommand(sock, chatId, message, userMessage);
                commandExecuted = true;
                break;
            case userMessage === (PREFIX+'premsticker') || userMessage === (PREFIX+'psticker') || userMessage === (PREFIX+'prosticker'):
                await premstickerCommand(sock, chatId, message, userMessage);
                commandExecuted = true;
                break;
            case userMessage.startsWith(PREFIX+'warnings'):
                const mentionedJidListWarnings = message.message.extendedTextMessage?.contextInfo?.mentionedJid || [];
                await warningsCommand(sock, chatId, mentionedJidListWarnings);
                break;
            case userMessage.startsWith(PREFIX+'warn'):
                const mentionedJidListWarn = message.message.extendedTextMessage?.contextInfo?.mentionedJid || [];
                await warnCommand(sock, chatId, senderId, mentionedJidListWarn, message);
                break;
            case userMessage.startsWith(PREFIX+'tts') && !userMessage.startsWith(PREFIX+'ttstalk') && !userMessage.startsWith(PREFIX+'tiktokstalk') && !userMessage.startsWith(PREFIX+'ttsearch'):
                const text = userMessage.slice(4).trim();
                await ttsCommand(sock, chatId, text, message);
                break;
            case userMessage.startsWith(PREFIX+'save'):
                await saveCommand(sock, chatId, message);
                break;
            case userMessage === (PREFIX+'settings'):
                await settingsCommand(sock, chatId, message);
                break;
            case userMessage.startsWith(PREFIX+'mode'):
                // Global mode — PRIMARY OWNER ONLY. Paired users (even owning
                // their own session) must never change global mode settings.
                if (!isPrimaryOwner(senderId, sock, message)) {
                    await sock.sendMessage(chatId, { text: 'Only bot owner can use this command!', ...channelInfo }, { quoted: message });
                    return;
                }
                // Read current data first
                let data;
                try {
                    data = JSON.parse(fs.readFileSync('./data/messageCount.json'));
                } catch (error) {
                    console.error('Error reading access mode:', error);
                    await sock.sendMessage(chatId, { text: 'Failed to read bot mode status', ...channelInfo });
                    return;
                }

                const action = userMessage.split(' ')[1]?.toLowerCase();
                // If no argument provided, show current status
                if (!action) {
                    const currentMode = data.isPublic ? 'public' : 'private';
                    const modeMeaning = data.isPublic
                        ? 'all connected users can run public commands; owner-only/developer-only commands stay protected'
                        : 'only the primary owner can run ANY command — on every session, in groups and DMs';
                    const sessionName = sock._sessionName || settings.sessionName || settings.botName || 'Lux Krypt Md';
                    const grpStatus = isGroup
                        ? ((data.disabledGroups || []).includes(chatId) ? '❌ disabled' : '✅ enabled')
                        : 'N/A (not a group)';
                    await sock.sendMessage(chatId, {
                        text: `🤖 *${sessionName} MODE*\n\n🌐 Global: *${currentMode}*\n📌 Meaning: ${modeMeaning}\n👥 This group: *${grpStatus}*\n\nUsage:\n*${PREFIX}mode public* — allow everyone\n*${PREFIX}mode private* — only the primary owner can use the bot (all sessions, groups and DMs)\n*${PREFIX}mode group off* — disable bot in this group\n*${PREFIX}mode group on* — re-enable bot in this group\n*${PREFIX}mode g off/on* — short alias`,
                        ...channelInfo
                    }, { quoted: message });
                    return;
                }

                // ── Group mode subcommand ──────────────────────────────────────
                if (action === 'group' || action === 'g') {
                    if (!isGroup) {
                        await sock.sendMessage(chatId, { text: '❌ This subcommand can only be used inside a group.', ...channelInfo }, { quoted: message });
                        return;
                    }
                    const subAction = userMessage.split(' ')[2]?.toLowerCase();
                    if (!subAction) {
                        const grpCurrent = (data.disabledGroups || []).includes(chatId) ? '❌ disabled' : '✅ enabled';
                        await sock.sendMessage(chatId, {
                            text: `👥 Bot status in this group: *${grpCurrent}*\n\n*${PREFIX}mode group off* — Disable bot in this group\n*${PREFIX}mode group on* — Re-enable bot in this group`,
                            ...channelInfo
                        }, { quoted: message });
                        return;
                    }
                    if (subAction !== 'on' && subAction !== 'off') {
                        await sock.sendMessage(chatId, {
                            text: '❌ Usage: *.mode group on/off*  or  *.mode g on/off*',
                            ...channelInfo
                        }, { quoted: message });
                        return;
                    }
                    const dGroups = Array.isArray(data.disabledGroups) ? data.disabledGroups : [];
                    try {
                        if (subAction === 'off') {
                            if (dGroups.includes(chatId)) {
                                await sock.sendMessage(chatId, {
                                    text: 'ℹ️ Bot is already *disabled* in this group. No change made.',
                                }, { quoted: message });
                                return;
                            }
                            dGroups.push(chatId);
                            data.disabledGroups = dGroups;
                            fs.writeFileSync('./data/messageCount.json', JSON.stringify(data, null, 2));
                            await sock.sendMessage(chatId, {
                                text: '🔕 Bot has been *disabled* for this group.\n\n_Only the paired owner or sudo user can re-enable it with_ *.mode group on*',
                            }, { quoted: message });
                        } else {
                            if (!dGroups.includes(chatId)) {
                                await sock.sendMessage(chatId, {
                                    text: 'ℹ️ Bot is already *enabled* in this group. No change made.',
                                }, { quoted: message });
                                return;
                            }
                            data.disabledGroups = dGroups.filter(g => g !== chatId);
                            fs.writeFileSync('./data/messageCount.json', JSON.stringify(data, null, 2));
                            await sock.sendMessage(chatId, {
                                text: '✅ Bot has been *re-enabled* for this group.',
                                ...channelInfo
                            }, { quoted: message });
                        }
                    } catch (err) {
                        console.error('Error updating group mode:', err);
                        await sock.sendMessage(chatId, { text: '❌ Failed to update group mode.', ...channelInfo }, { quoted: message });
                    }
                    return;
                }

                if (action !== 'public' && action !== 'private') {
                    await sock.sendMessage(chatId, {
                        text: '❌ Usage: *.mode public/private*\nOr for groups: *.mode group off/on*',
                        ...channelInfo
                    }, { quoted: message });
                    return;
                }

                try {
                    const requestedPublic = action === 'public';
                    if (Boolean(data.isPublic) === requestedPublic) {
                        const sessionName = sock._sessionName || settings.sessionName || settings.botName || 'Lux Krypt Md';
                        await sock.sendMessage(chatId, {
                            text: `ℹ️ *${sessionName}* is already in *${action}* mode. No change made.`,
                            ...channelInfo
                        }, { quoted: message });
                        return;
                    }
                    data.isPublic = requestedPublic;
                    fs.writeFileSync('./data/messageCount.json', JSON.stringify(data, null, 2));
                    // Keep sock.public in sync so the index.js layer never disagrees
                    sock.public = data.isPublic;
                    const sessionName = sock._sessionName || settings.sessionName || settings.botName || 'Lux Krypt Md';
                    await sock.sendMessage(chatId, { text: `✅ *${sessionName}* is now in *${action}* mode`, ...channelInfo }, { quoted: message });
                } catch (error) {
                    console.error('Error updating access mode:', error);
                    await sock.sendMessage(chatId, { text: 'Failed to update bot access mode', ...channelInfo });
                }
                break;
            case userMessage === (PREFIX+'owner'):
                await ownerCommand(sock, chatId);
                break;
             case userMessage === (PREFIX+'tagall'):
                await tagAllCommand(sock, chatId, senderId, message);
                break;
            case userMessage.startsWith(PREFIX+'hidetag'):
                {
                    const messageText = rawText.slice(8).trim();
                    const replyMessage = message.message?.extendedTextMessage?.contextInfo?.quotedMessage || null;
                    await hideTagCommand(sock, chatId, senderId, messageText, replyMessage, message);
                }
                break;
            case userMessage.startsWith(PREFIX+'antilink'):
                if (!isGroup) {
                    await sock.sendMessage(chatId, {
                        text: 'This command can only be used in groups.',
                        ...channelInfo
                    }, { quoted: message });
                    return;
                }
                if (!isBotAdmin) {
                    await sock.sendMessage(chatId, {
                        text: 'Please make the bot an admin first.',
                        ...channelInfo
                    }, { quoted: message });
                    return;
                }
                await handleAntilinkCommand(sock, chatId, userMessage, senderId, isSenderAdmin, message);
                break;
            case userMessage.startsWith(PREFIX+'antitag'):
                if (!isGroup) {
                    await sock.sendMessage(chatId, {
                        text: 'This command can only be used in groups.',
                        ...channelInfo
                    }, { quoted: message });
                    return;
                }
                if (!isBotAdmin) {
                    await sock.sendMessage(chatId, {
                        text: 'Please make the bot an admin first.',
                        ...channelInfo
                    }, { quoted: message });
                    return;
                }
                await handleAntitagCommand(sock, chatId, userMessage, senderId, isSenderAdmin, message);
                break;
            case userMessage.startsWith('.get ') || userMessage === (PREFIX+'get') || userMessage === (PREFIX+'api'):
                await getCommand(sock, chatId, message);
                break;
            case userMessage === (PREFIX+'joke'):
                await jokeCommand(sock, chatId, message);
                break;
            case userMessage === (PREFIX+'quote'):
                await quoteCommand(sock, chatId, message);
                break;
            case userMessage === (PREFIX+'fact'):
                await factCommand(sock, chatId, message, message);
                break;
            case userMessage.startsWith(PREFIX+'weather'):
                const city = userMessage.slice(9).trim();
                if (city) {
                    await weatherCommand(sock, chatId, message, city);
                } else {
                    await sock.sendMessage(chatId, { text: 'Please specify a city, e.g., .weather London', ...channelInfo }, { quoted: message });
                }
                break;
            case userMessage === (PREFIX+'news'):
                await newsCommand(sock, chatId);
                break;
            case userMessage.startsWith(PREFIX+'move') && !userMessage.startsWith(PREFIX+'movie'):
                const position = parseInt(userMessage.split(' ')[1]);
                if (isNaN(position)) {
                    await sock.sendMessage(chatId, { text: 'Please provide a valid position number for Tic-Tac-Toe move.', ...channelInfo }, { quoted: message });
                } else {
                    tictactoeMove(sock, chatId, senderId, position);
                }
                break;
            case userMessage.startsWith(PREFIX+'guess'):
                const guessedLetter = userMessage.split(' ')[1];
                if (guessedLetter) {
                    guessLetter(sock, chatId, guessedLetter);
                } else {
                    sock.sendMessage(chatId, { text: 'Please guess a letter using .guess <letter>', ...channelInfo }, { quoted: message });
                }
                break;
            case userMessage.startsWith(PREFIX+'trivia'):
                startTrivia(sock, chatId);
                break;
            case userMessage.startsWith(PREFIX+'compliment'):
                await complimentCommand(sock, chatId, message);
                break;
            case userMessage.startsWith(PREFIX+'insult'):
                await insultCommand(sock, chatId, message);
                break;
            case userMessage.startsWith(PREFIX+'lyrics'):
                const songTitle = userMessage.split(' ').slice(1).join(' ');
                await lyricsCommand(sock, chatId, songTitle, message);
                break;
            case userMessage === (PREFIX+'dare'):
                await dareCommand(sock, chatId, message);
                break;
            case userMessage === (PREFIX+'truth'):
                await truthCommand(sock, chatId, message);
                break;
            case userMessage.startsWith(PREFIX+'promote'):
                const mentionedJidListPromote = message.message.extendedTextMessage?.contextInfo?.mentionedJid || [];
                await promoteCommand(sock, chatId, mentionedJidListPromote, message);
                break;
            case userMessage.startsWith(PREFIX+'demote'):
                const mentionedJidListDemote = message.message.extendedTextMessage?.contextInfo?.mentionedJid || [];
                await demoteCommand(sock, chatId, mentionedJidListDemote, message);
                break;
            case userMessage === (PREFIX+'alive'):
                await aliveCommand(sock, chatId, message);
                break;
            case userMessage.startsWith(PREFIX+'blur'):
                const quotedMessage = message.message?.extendedTextMessage?.contextInfo?.quotedMessage;
                await blurCommand(sock, chatId, message, quotedMessage);
                break;
            case userMessage.startsWith(PREFIX+'welcome'):
                if (isGroup) {
                    // Check admin status if not already checked
                    if (!isSenderAdmin) {
                        const adminStatus = await isAdmin(sock, chatId, senderId);
                        isSenderAdmin = adminStatus.isSenderAdmin;
                    }

                    if (isSenderAdmin || message.key.fromMe) {
                        await welcomeCommand(sock, chatId, message);
                    } else {
                        await sock.sendMessage(chatId, { text: 'Sorry, only group admins can use this command.', ...channelInfo }, { quoted: message });
                    }
                } else {
                    await sock.sendMessage(chatId, { text: 'This command can only be used in groups.', ...channelInfo }, { quoted: message });
                }
                break;
            case userMessage.startsWith(PREFIX+'goodbye'):
                if (isGroup) {
                    // Check admin status if not already checked
                    if (!isSenderAdmin) {
                        const adminStatus = await isAdmin(sock, chatId, senderId);
                        isSenderAdmin = adminStatus.isSenderAdmin;
                    }

                    if (isSenderAdmin || message.key.fromMe) {
                        await goodbyeCommand(sock, chatId, message);
                    } else {
                        await sock.sendMessage(chatId, { text: 'Sorry, only group admins can use this command.', ...channelInfo }, { quoted: message });
                    }
                } else {
                    await sock.sendMessage(chatId, { text: 'This command can only be used in groups.', ...channelInfo }, { quoted: message });
                }
                break;
            case userMessage.startsWith(PREFIX+'antibadword'):
                if (!isGroup) {
                    await sock.sendMessage(chatId, { text: 'This command can only be used in groups.', ...channelInfo }, { quoted: message });
                    return;
                }

                const adminStatus = await isAdmin(sock, chatId, senderId);
                isSenderAdmin = adminStatus.isSenderAdmin;
                isBotAdmin = adminStatus.isBotAdmin;

                if (!isBotAdmin) {
                    await sock.sendMessage(chatId, { text: '*Bot must be admin to use this feature*', ...channelInfo }, { quoted: message });
                    return;
                }

                await antibadwordCommand(sock, chatId, message, senderId, isSenderAdmin);
                break;
            case userMessage.startsWith(PREFIX+'take') || userMessage.startsWith(PREFIX+'steal'):
                {
                    const isSteal = userMessage.startsWith(PREFIX+'steal');
                    const sliceLen = isSteal ? 6 : 5; // '.steal' vs '.take'
                    const takeArgs = rawText.slice(sliceLen).trim().split(' ');
                    await takeCommand(sock, chatId, message, takeArgs);
                }
                break;
            case userMessage === (PREFIX+'ship'):
                if (!isGroup) {
                    await sock.sendMessage(chatId, { text: 'This command can only be used in groups!', ...channelInfo }, { quoted: message });
                    return;
                }
                await shipCommand(sock, chatId, message);
                break;
            case userMessage === (PREFIX+'groupinfo') || userMessage === (PREFIX+'infogp') || userMessage === (PREFIX+'infogrupo'):
                if (!isGroup) {
                    await sock.sendMessage(chatId, { text: 'This command can only be used in groups!', ...channelInfo }, { quoted: message });
                    return;
                }
                await groupInfoCommand(sock, chatId, message);
                break;
            case userMessage === (PREFIX+'resetlink') || userMessage === (PREFIX+'revoke') || userMessage === (PREFIX+'anularlink'):
                if (!isGroup) {
                    await sock.sendMessage(chatId, { text: 'This command can only be used in groups!', ...channelInfo }, { quoted: message });
                    return;
                }
                await resetlinkCommand(sock, chatId, senderId, message);
                break;
            case userMessage === (PREFIX+'staff') || userMessage === (PREFIX+'admins') || userMessage === (PREFIX+'listadmin'):
                if (!isGroup) {
                    await sock.sendMessage(chatId, { text: 'This command can only be used in groups!', ...channelInfo }, { quoted: message });
                    return;
                }
                await staffCommand(sock, chatId, message);
                break;
            case userMessage.startsWith(PREFIX+'tourl') || userMessage.startsWith(PREFIX+'url'):
                await urlCommand(sock, chatId, message);
                break;
            case userMessage === (PREFIX+'vv'):
                await viewOnceCommand(sock, chatId, message);
                break;
            case userMessage === '.vv2' || userMessage === (PREFIX+'vvdm') || userMessage === '👀':
                await vvdmCommand(sock, chatId, message, true); // noReact — no ✅ on emoji trigger
                break;
            case userMessage.startsWith(PREFIX+'autostatus'):
                if (isOwnerOrSudoCheck) { const autoStatusArgs = userMessage.split(' ').slice(1); await autoStatusCommand(sock, chatId, message, autoStatusArgs); }
                else await userPrefCommand('autostatus', sock, chatId, senderId, message, userMessage, false, null);
                break;
            case userMessage.startsWith(PREFIX+'antidelete'): {
                // OWNER/ADMIN ONLY — enforced here (server-side) and inside the
                // handler. Regular users cannot enable, disable or configure
                // anti-delete. User sessions don't run anti-delete at all, EXCEPT
                // the session paired with the primary owner (the owner's own bot).
                const antideleteAllowed = !!isOwnerOrSudoCheck
                    && (!IS_USER_SESSION || isStaticOwnerNumber(sock?._pairingNumber));
                const adSender = message.key.participant || message.key.remoteJid;
                console.log('[antidelete-gate]', JSON.stringify({
                    jid: message.key.remoteJid,
                    participant: message.key.participant || null,
                    senderPn: message.key.senderPn || null,
                    sender: adSender,
                    resolvedPhone: resolveLidToPhone(adSender) || null,
                    fromMe: !!message.key.fromMe,
                    isOwnerOrSudoCheck,
                    isUserSession: IS_USER_SESSION,
                    sessionPairingNumber: sock?._pairingNumber || null,
                    allowed: antideleteAllowed,
                }));
                if (antideleteAllowed) { const antideleteMatch = userMessage.slice(11).trim(); await handleAntideleteCommand(sock, chatId, message, antideleteMatch); }
                else await sock.sendMessage(chatId, { text: '⛔ *Anti-delete is restricted to the bot owner.*' + String.fromCharCode(10) + String.fromCharCode(10) + 'Regular users cannot enable, disable, or configure anti-delete.' }, { quoted: message });
                break;
            }

            // Per-group anti-delete opt-IN — CONFIGURED OWNER ONLY, and only
            // for the group where it is run (enforced again inside the
            // handler). Groups are OFF by default; settings persist.
            case userMessage === (PREFIX+'stopdeletehere'):
                if (isOwnerOrSudoCheck) await stopDeleteHereCommand(sock, chatId, message);
                else await sock.sendMessage(chatId, { text: '⛔ *Owner only.* Only the configured bot owner can toggle group anti-delete.' }, { quoted: message });
                commandExecuted = true;
                break;
            case userMessage === (PREFIX+'startdeletehere'):
                if (isOwnerOrSudoCheck) await startDeleteHereCommand(sock, chatId, message);
                else await sock.sendMessage(chatId, { text: '⛔ *Owner only.* Only the configured bot owner can toggle group anti-delete.' }, { quoted: message });
                commandExecuted = true;
                break;
            case userMessage.startsWith(PREFIX+'channelreact'):
                await handleChannelReactCommand(sock, chatId, message, userMessage.slice(PREFIX.length + 12).trim());
                commandExecuted = true;
                break;
            // PRIMARY OWNER ONLY — apply channel follow across all opted-in sessions.
            // PRIMARY OWNER ONLY — temporary production diagnostic for channel follow.
            case userMessage === (PREFIX+'channelprobe'):
                await handleChannelProbeCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case userMessage === (PREFIX+'channelreactall'):
                await handleChannelReactAllCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case userMessage.startsWith(PREFIX+'antiviewonce'):
                if (isOwnerOrSudoCheck) await handleAntiViewOnceCommand(sock, chatId, message, userMessage.slice(13).trim());
                else await userPrefCommand('antiviewonce', sock, chatId, senderId, message, userMessage, false, null);
                break;
            case userMessage.startsWith(PREFIX+'summarize') || userMessage.startsWith(PREFIX+'summary'):
                await summarizeCommand(sock, chatId, message);
                break;
            case userMessage.startsWith(PREFIX+'grammar'):
                await grammarCommand(sock, chatId, message);
                break;
            case userMessage.startsWith(PREFIX+'toaudio'):
                await toaudioCommand(sock, chatId, message);
                break;
            case userMessage.startsWith(PREFIX+'tovideo'):
                await tovideoCommand(sock, chatId, message);
                break;
            case userMessage.startsWith(PREFIX+'togif'):
                await togifCommand(sock, chatId, message);
                break;
            case userMessage.startsWith(PREFIX+'toimage'):
                await toimageCommand(sock, chatId, message);
                break;
            case userMessage.startsWith(PREFIX+'autorecording'):
                if (isOwnerOrSudoCheck) await handleAutoRecordingCommand(sock, chatId, senderId, message);
                else await userPrefCommand('autorecording', sock, chatId, senderId, message, userMessage, false, null);
                break;
            case userMessage.startsWith(PREFIX+'autoreactstatus'):
                if (isOwnerOrSudoCheck) await handleAutoReactStatusCommand(sock, chatId, senderId, message);
                else await userPrefCommand('statuslike', sock, chatId, senderId, message, userMessage, false, null);
                break;
            case userMessage.startsWith(PREFIX+'setgdesc'):
                {
                    const text = rawText.slice(9).trim();
                    await setGroupDescription(sock, chatId, senderId, text, message);
                }
                break;
            case userMessage.startsWith(PREFIX+'instagram') || (userMessage.startsWith(PREFIX+'insta') && !userMessage.startsWith(PREFIX+'instastalk')) || (userMessage === (PREFIX+'ig') || userMessage.startsWith('.ig ')) || userMessage.startsWith(PREFIX+'igdl') || (userMessage === (PREFIX+'lg') || userMessage.startsWith('.lg ')):
                await instagramCommand(sock, chatId, message);
                break;
            case userMessage.startsWith(PREFIX+'fb') || userMessage.startsWith(PREFIX+'facebook') || userMessage.startsWith(PREFIX+'fbdl'):
                await facebookCommand(sock, chatId, message);
                break;
            case userMessage.startsWith(PREFIX+'spotify'):
                await spotifyCommand(sock, chatId, message);
                break;
            case userMessage === (PREFIX+'ytaudio') || userMessage.startsWith('.ytaudio ') || userMessage === (PREFIX+'play') || userMessage.startsWith('.play '):
                await ytaudioCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case userMessage === (PREFIX+'ytvideo') || userMessage.startsWith('.ytvideo '):
                await ytvideoCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case (userMessage.startsWith(PREFIX+'tiktok') || userMessage.startsWith(PREFIX+'tt')) &&
                 !userMessage.startsWith(PREFIX+'tts') &&
                 !userMessage.startsWith(PREFIX+'ttstalk') &&
                 !userMessage.startsWith(PREFIX+'tiktokstalk'):
                await tiktokCommand(sock, chatId, message);
                break;
            // ── GiftedTech AI text commands ──────────────────────────────────
            case userMessage === (PREFIX+'claude') || userMessage.startsWith('.claude '):
                await claudeCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case userMessage === (PREFIX+'deepseek') || userMessage.startsWith('.deepseek '):
                await deepseekCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            // ── GiftedTech AI image generation ───────────────────────────────
            // ── GiftedTech utility ────────────────────────────────────────────
            // ── GiftedTech AI (main AI commands) ──────────────────────────────
            case userMessage === (PREFIX+'ai') || userMessage.startsWith('.ai ') ||
                 userMessage === (PREFIX+'ask') || userMessage.startsWith('.ask ') ||
                 userMessage === (PREFIX+'gpt') || userMessage.startsWith('.gpt ') ||
                 userMessage === '.gpt4o' || userMessage.startsWith('.gpt4o ') ||
                 userMessage === (PREFIX+'gemini') || userMessage.startsWith('.gemini ') ||
                 userMessage === (PREFIX+'venice') || userMessage.startsWith('.venice ') ||
                 userMessage === (PREFIX+'overchat') || userMessage.startsWith('.overchat ') ||
                 userMessage === (PREFIX+'mistral') || userMessage.startsWith('.mistral ') ||
                 userMessage === (PREFIX+'qwen') || userMessage.startsWith('.qwen ') ||
                 userMessage === (PREFIX+'gptlarge') || userMessage.startsWith('.gptlarge ') ||
                 userMessage === (PREFIX+'gptfast') || userMessage.startsWith('.gptfast ') ||
                 userMessage === '.txt2img' || userMessage.startsWith('.txt2img ') ||
                 userMessage === '.text2img' || userMessage.startsWith('.text2img ') ||
                 userMessage === (PREFIX+'dalle') || userMessage.startsWith('.dalle '):
                await aiCommand(sock, chatId, message, userMessage);
                commandExecuted = true;
                break;
            case userMessage.startsWith(PREFIX+'translate') || userMessage.startsWith(PREFIX+'trt'):
                const commandLength = userMessage.startsWith(PREFIX+'translate') ? 10 : 4;
                await handleTranslateCommand(sock, chatId, message, userMessage.slice(commandLength));
                return;
            case userMessage.startsWith(PREFIX+'ssphone'):
                await ssphoneCommand(sock, chatId, message);
                break;

            case (userMessage.startsWith(PREFIX+'ss') && !userMessage.startsWith(PREFIX+'ssphone') && !userMessage.startsWith(PREFIX+'sstab') && !userMessage.startsWith(PREFIX+'sspc') && !userMessage.startsWith(PREFIX+'ssur')) || userMessage.startsWith(PREFIX+'ssweb') || userMessage.startsWith(PREFIX+'screenshot'):
                const ssCommandLength = userMessage.startsWith(PREFIX+'screenshot') ? 11 : (userMessage.startsWith(PREFIX+'ssweb') ? 6 : 3);
                await handleSsCommand(sock, chatId, message, userMessage.slice(ssCommandLength).trim());
                break;
            case userMessage.startsWith(PREFIX+'areact') || userMessage.startsWith(PREFIX+'autoreact') || userMessage.startsWith(PREFIX+'autoreaction'):
                if (userMessage.startsWith(PREFIX+'areact') || isOwnerOrSudoCheck) {
                    await handleAreactCommand(sock, chatId, message, isOwnerOrSudoCheck);
                } else {
                    await userPrefCommand('autoreact', sock, chatId, senderId, message, userMessage, false, null);
                }
                break;
            case userMessage.startsWith(PREFIX+'sudo'):
                await sudoCommand(sock, chatId, message);
                break;
            case userMessage.startsWith(PREFIX+'crypto-price') || userMessage.startsWith(PREFIX+'cryptoprice') || userMessage.startsWith(PREFIX+'cprice'):
                await cryptoPriceCommand(sock, chatId, message, userMessage.split(' ').slice(1));
                break;
            case userMessage.startsWith(PREFIX+'imagine') || userMessage.startsWith(PREFIX+'flux'): await imagineCommand(sock, chatId, message);
                break;
            case userMessage === (PREFIX+'jidp'): await groupJidCommand(sock, chatId, message);
                break;
            case userMessage.startsWith(PREFIX+'anticall'):
                await anticallCommand(sock, chatId, message, userMessage.slice((PREFIX+'anticall').length).trim());
                commandExecuted = true;
                break;
            case userMessage.startsWith(PREFIX+'autotyping'):
                if (isOwnerOrSudoCheck) await autotypingCommand(sock, chatId, message);
                else await userPrefCommand('autotyping', sock, chatId, senderId, message, userMessage, false, null);
                commandExecuted = true;
                break;
            case userMessage.startsWith(PREFIX+'autoread'):
                if (isOwnerOrSudoCheck) await autoreadCommand(sock, chatId, message);
                else await userPrefCommand('autoread', sock, chatId, senderId, message, userMessage, false, null);
                commandExecuted = true;
                break;
            case userMessage.startsWith(PREFIX+'circle'):
                {
                    const parts = userMessage.trim().split(/\s+/);
                    const args = ['circle', ...parts.slice(1)];
                    await miscCommand(sock, chatId, message, args);
                }
                break;
            // animu aliases
            case userMessage === (PREFIX+'crop'):
                await stickercropCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case userMessage.startsWith(PREFIX+'update'):
                {
                    const parts = rawText.trim().split(/\s+/);
                    const zipArg = parts[1] && parts[1].startsWith('http') ? parts[1] : '';
                    await updateCommand(sock, chatId, message, zipArg);
                }
                commandExecuted = true;
                break;
            case userMessage.startsWith(PREFIX+'removebg') || userMessage.startsWith(PREFIX+'rmbg') || userMessage.startsWith(PREFIX+'nobg'):
                await removebgCommand.exec(sock, message, userMessage.split(' ').slice(1));
                break;
            case userMessage.startsWith(PREFIX+'remini') || userMessage.startsWith(PREFIX+'enhance') || userMessage.startsWith(PREFIX+'upscale'):
                await reminiCommand(sock, chatId, message, userMessage.split(' ').slice(1));
                break;
            // ─── MOVIE / TV / ANIME / KIDS / UGANDAN / LIVE-TV / FOOTBALL ──────────
            case userMessage.startsWith(PREFIX+'movie') ||
                 userMessage.startsWith(PREFIX+'trailer') ||
                 userMessage.startsWith(PREFIX+'tv') ||
                 (userMessage.startsWith(PREFIX+'anime') &&
                  !userMessage.startsWith(PREFIX+'animeinfo') &&
                  !userMessage.startsWith(PREFIX+'animeindo') &&
                  !userMessage.startsWith(PREFIX+'animeindos') &&
                  !userMessage.startsWith(PREFIX+'animequote')) ||
                 userMessage.startsWith(PREFIX+'kids') ||
                 userMessage.startsWith(PREFIX+'ugandan') ||
                 userMessage.startsWith(PREFIX+'actor') ||
                 (userMessage.startsWith(PREFIX+'trending') && !userMessage.startsWith(PREFIX+'trendinganime')) ||
                 userMessage.startsWith(PREFIX+'popular') ||
                 userMessage.startsWith(PREFIX+'upcoming') ||
                 userMessage.startsWith(PREFIX+'topmovies') ||
                 userMessage.startsWith(PREFIX+'livetv') ||
                 userMessage.startsWith(PREFIX+'livetvstream') ||
                 userMessage.startsWith(PREFIX+'livetvsearch') ||
                 (userMessage.startsWith(PREFIX+'live') && !userMessage.startsWith(PREFIX+'livescores') && !userMessage.startsWith('.livescore ')) ||
                 userMessage.startsWith(PREFIX+'matchlive') ||
                 userMessage.startsWith(PREFIX+'matchupcoming') ||
                 userMessage.startsWith(PREFIX+'matchended') ||
                 userMessage.startsWith(PREFIX+'matchleagues') ||
                 userMessage.startsWith(PREFIX+'matchstream') ||
                 userMessage.startsWith(PREFIX+'matchdetails') ||
                 userMessage === (PREFIX+'more') || userMessage.startsWith('.more '): {

                // ─── Resolve subcommand using movie.js SUBCOMMANDS map ──────────
                // cmdWord  = the bare trigger without '$'  (e.g. "movie", "tv", "matchlive")
                // allArgs  = everything after the trigger word
                // We first try a 2-word key  ("movie details", "tv dl", "ugandan vj")
                // then fall back to a 1-word key ("movie", "anime", "matchlive" …)
                const SUBS = movieCommand.SUBCOMMANDS || {};
                const mUserMsg = userMessage;
                const cmdPrefixLen = mUserMsg.split(' ')[0].length;
                const allArgs = mUserMsg.slice(cmdPrefixLen).trim().split(/\s+/).filter(Boolean);
                const cmdWord = mUserMsg.split(' ')[0].slice(1).toLowerCase();

                let mSub, mArgs;
                const twoWordKey = allArgs[0] ? `${cmdWord} ${allArgs[0].toLowerCase()}` : null;

                if (twoWordKey && SUBS[twoWordKey]) {
                    // 2-word key matched (e.g. "movie details", "tv dl")
                    mSub  = SUBS[twoWordKey];
                    mArgs = allArgs.slice(1); // drop the sub-keyword from args
                } else if (SUBS[cmdWord]) {
                    // 1-word key matched (e.g. "matchlive", "anime", "trending")
                    mSub  = SUBS[cmdWord];
                    mArgs = allArgs;
                } else {
                    // Unrecognised → let movieCommand default to help text
                    mSub  = 'search:movie';
                    mArgs = allArgs;
                }

                await movieCommand(sock, chatId, message, mArgs, mSub);
                commandExecuted = true;
                break;
            }

            // ─── MANGA ────────────────────────────────────────────────────────
            case userMessage.startsWith(PREFIX+'manga'):
                await mangaCommand(sock, chatId, message, userMessage);
                commandExecuted = true;
                break;

            // ─── NEW COMMANDS ─────────────────────────────────────────────────
            case userMessage.startsWith(PREFIX+'calc'):
                await calcCommand(sock, chatId, message, userMessage);
                commandExecuted = true;
                break;

            // ── System administration (owner-only, server-side auth in handler) ──
            case userMessage === (PREFIX+'shutdown'):
                await adminCommands.shutdownCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case userMessage === (PREFIX+'reconnect'):
                await adminCommands.reconnectCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case userMessage === (PREFIX+'runtime'):
                await adminCommands.runtimeCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case userMessage === (PREFIX+'health'):
                await adminCommands.healthCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case userMessage.startsWith(PREFIX+'logs'):
                await adminCommands.logsCommand(sock, chatId, message, userMessage.slice((PREFIX+'logs').length));
                commandExecuted = true;
                break;
            case userMessage === (PREFIX+'speed'):
                await adminCommands.speedCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case userMessage.startsWith(PREFIX+'disable') && !userMessage.startsWith(PREFIX+'disabled'):
                await adminCommands.toggleCommand(sock, chatId, message, userMessage.slice((PREFIX+'disable').length), true);
                commandExecuted = true;
                break;
            case userMessage.startsWith(PREFIX+'enable') && !userMessage.startsWith(PREFIX+'enableall'):
                await adminCommands.toggleCommand(sock, chatId, message, userMessage.slice((PREFIX+'enable').length), false);
                commandExecuted = true;
                break;
            case userMessage === (PREFIX+'commandlist'):
                await adminCommands.commandListCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case userMessage === (PREFIX+'reload'):
                await adminCommands.reloadCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case userMessage === (PREFIX+'backup'):
                await adminCommands.backupCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case userMessage === (PREFIX+'sessions'):
                await adminCommands.sessionsCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            // OWNER ONLY (PRIMARY) — paired-user overview (handler re-checks auth).
            case userMessage === (PREFIX+'users') || userMessage.startsWith(PREFIX+'users '):
                await usersCommand.handleUsersCommand(sock, chatId, message, userMessage.slice(PREFIX.length + 5).trim(),
                    async (sid) => isPrimaryOwner(sid, sock, message));
                commandExecuted = true;
                break;
            case userMessage === (PREFIX+'cache'):
                await adminCommands.cacheCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case userMessage === (PREFIX+'database'):
                await adminCommands.databaseCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case userMessage === (PREFIX+'config'):
                await adminCommands.configCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case userMessage.startsWith(PREFIX+'maintenance'):
                await adminCommands.maintenanceCommand(sock, chatId, message, userMessage.slice((PREFIX+'maintenance').length));
                commandExecuted = true;
                break;
            case userMessage === (PREFIX+'pluginlist'):
                await adminCommands.pluginListCommand(sock, chatId, message);
                commandExecuted = true;
                break;

            case userMessage === (PREFIX+'restart') || userMessage === (PREFIX+'reboot'):
                await restartCommand(sock, chatId, message, senderId,
                    userMessage.trim() === PREFIX + 'restart confirm');
                commandExecuted = true;
                break;

            // ── Group management commands ────────────────────────────────
            case userMessage.startsWith(PREFIX+'remove') && !userMessage.startsWith(PREFIX+'removebg') && !userMessage.startsWith(PREFIX+'rmbg') && !userMessage.startsWith(PREFIX+'nobg'):
                await removeByCountryCommand(sock, chatId, senderId, userMessage, message);
                commandExecuted = true;
                break;

            case userMessage.startsWith(PREFIX+'grouplink') || userMessage.startsWith(PREFIX+'invitelink') || userMessage.startsWith(PREFIX+'groupinvite'):
                await grouplinkCommand(sock, chatId, message);
                commandExecuted = true;
                break;

            case userMessage === (PREFIX+'listadmins') || userMessage.startsWith(PREFIX+'listadmin'):
                await listadminsCommand(sock, chatId, message);
                commandExecuted = true;
                break;

            case userMessage === (PREFIX+'listonline') || userMessage === (PREFIX+'members') || userMessage === (PREFIX+'memberlist'):
                await listonlineCommand(sock, chatId, message);
                commandExecuted = true;
                break;

            case userMessage.startsWith(PREFIX+'clearwarn'):
                await clearwarnCommand(sock, chatId, message);
                commandExecuted = true;
                break;

            case userMessage.startsWith(PREFIX+'block'):
                await blockCommand(sock, chatId, message, senderId, userMessage);
                commandExecuted = true;
                break;

            case userMessage.startsWith(PREFIX+'unblock'):
                await unblockCommand(sock, chatId, message);
                commandExecuted = true;
                break;

            // ── Download commands (GiftedTech API) ─────────────────────────
            // ── Platform-specific downloaders ────────────────────────────────
            case (userMessage === (PREFIX+'twitter') || userMessage.startsWith('.twitter ') ||
                  userMessage === (PREFIX+'twdl')    || userMessage.startsWith('.twdl ')):
                await twitterDlCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case (userMessage === (PREFIX+'pinterestdl') || userMessage.startsWith('.pinterestdl ') ||
                  userMessage === (PREFIX+'pintdl')     || userMessage.startsWith('.pintdl ')     ||
                  userMessage === (PREFIX+'pdl')        || userMessage.startsWith('.pdl ')):
                await pinterestDlCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case (userMessage === (PREFIX+'douyin') || userMessage.startsWith('.douyin ')):
                await douyinCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case (userMessage === (PREFIX+'snackvideo') || userMessage.startsWith('.snackvideo ')):
                await snackVideoCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case (userMessage === (PREFIX+'soundcloud') || userMessage.startsWith('.soundcloud ')):
                await soundcloudCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case (userMessage === (PREFIX+'mediafire') || userMessage.startsWith('.mediafire ')):
                await mediafireCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case (userMessage === (PREFIX+'gdrive') || userMessage.startsWith('.gdrive ')):
                await gdriveCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case (userMessage === (PREFIX+'videy') || userMessage.startsWith('.videy ')):
                await videyCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case (userMessage === (PREFIX+'webdl') || userMessage.startsWith('.webdl ')):
                await webDlCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case (userMessage === (PREFIX+'fbdl') || userMessage.startsWith('.fbdl ') ||
                  userMessage === (PREFIX+'facebookdl') || userMessage.startsWith('.facebookdl ')):
                await facebookDlCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case (userMessage === (PREFIX+'snapdl') || userMessage.startsWith('.snapdl ')):
                await snapchatDlCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case (userMessage === (PREFIX+'redditdl') || userMessage.startsWith('.redditdl ')):
                await redditDlCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case (userMessage === (PREFIX+'vimeodl') || userMessage.startsWith('.vimeodl ')):
                await vimeoDlCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case (userMessage === (PREFIX+'dailymotion') || userMessage.startsWith('.dailymotion ') ||
                  userMessage === (PREFIX+'daildl') || userMessage.startsWith('.daildl ')):
                await dailymotionDlCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            case (userMessage === (PREFIX+'aio') || userMessage.startsWith('.aio ')):
                await aioCommand(sock, chatId, message);
                commandExecuted = true;
                break;
            // ── Stalk commands ──────────────────────────────────────────────
            case userMessage.startsWith(PREFIX+'ipstalk') || userMessage.startsWith(PREFIX+'iplookup'):
                await ipstalkCommand(sock, chatId, message);
                commandExecuted = true;
                break;

            // ── Search commands ─────────────────────────────────────────────
            case userMessage.startsWith('.yts ') || userMessage === (PREFIX+'yts') ||
                 userMessage.startsWith(PREFIX+'ytsearch'):
                await ytsearchCommand(sock, chatId, message);
                commandExecuted = true;
                break;

            // ── Tools commands ──────────────────────────────────────────────
            case userMessage.startsWith(PREFIX+'createqr') || userMessage.startsWith(PREFIX+'genqr') || userMessage.startsWith(PREFIX+'makeqr'):
                await createqrCommand(sock, chatId, message);
                commandExecuted = true;
                break;

            // ── Fun / Random ────────────────────────────────────────────────
            // ── Sports ──────────────────────────────────────────────────────
            // ── Gifted Football / Basketball ──────────────────────────────────
            // ── Anime Info (Jikan) ──────────────────────────────────────────
            // ── Temp Mail ───────────────────────────────────────────────────
            // ── Movies (extra) ──────────────────────────────────────────────
            // ── Language & Define ─────────────────────────────────────────
            case userMessage.startsWith(PREFIX+'define'):
                await defineCommand(sock, chatId, message);
                commandExecuted = true;
                break;

            // ── Wikipedia & Urban ─────────────────────────────────────────
            case userMessage.startsWith(PREFIX+'wiki') || userMessage.startsWith(PREFIX+'wikipedia'):
                await wikiCommand(sock, chatId, message);
                commandExecuted = true;
                break;

            // ── Country ───────────────────────────────────────────────────
            case userMessage.startsWith(PREFIX+'country') && !userMessage.startsWith(PREFIX+'countrytime'):
                await countryCommand(sock, chatId, message);
                commandExecuted = true;
                break;

            // ── Animals ───────────────────────────────────────────────────
            // ── Recipe & Cocktail ─────────────────────────────────────────
            // ── NASA / Space ──────────────────────────────────────────────
            // ── Text Tools ────────────────────────────────────────────────
            case userMessage.startsWith(PREFIX+'binary'):
                await binaryCommand(sock, chatId, message);
                commandExecuted = true;
                break;

            case userMessage.startsWith(PREFIX+'base64'):
                await base64Command(sock, chatId, message);
                commandExecuted = true;
                break;

            case userMessage.startsWith(PREFIX+'reverse'):
                await reverseCommand(sock, chatId, message);
                commandExecuted = true;
                break;

            case userMessage.startsWith(PREFIX+'password') || userMessage === (PREFIX+'genpass'):
                await passwordCommand(sock, chatId, message);
                commandExecuted = true;
                break;

            case userMessage === (PREFIX+'uuid'):
                await uuidCommand(sock, chatId, message);
                commandExecuted = true;
                break;

            // ── URL Shorteners ─────────────────────────────────────────────
            case userMessage.startsWith(PREFIX+'tinyurl'):
                await tinyurlCommand(sock, chatId, message);
                commandExecuted = true;
                break;

            // ── Number Facts ──────────────────────────────────────────────
            // ── Fun Jokes ─────────────────────────────────────────────────
            // ── Riddles ───────────────────────────────────────────────────
            case userMessage === (PREFIX+'riddle'):
                await riddleCommand(sock, chatId, message);
                commandExecuted = true;
                break;

            // ── Advice & WYR ──────────────────────────────────────────────
            // ── Bible ─────────────────────────────────────────────────────
            // ── Poetry & Quotes ───────────────────────────────────────────
            // ── Gifted Search ─────────────────────────────────────────────
            case userMessage.startsWith(PREFIX+'gsearch'):
                await gsearchCommand(sock, chatId, message);
                commandExecuted = true;
                break;

            case userMessage.startsWith(PREFIX+'npmpkg'):
                await npmpkgCommand(sock, chatId, message);
                commandExecuted = true;
                break;

            // ── Gifted Textpro ────────────────────────────────────────────
            // ── Gifted Ephoto ─────────────────────────────────────────────
            // ── Gifted Tempgen (Phone) ────────────────────────────────────
            // ── Converters ────────────────────────────────────────────────
            // ── Font / Text Styles ────────────────────────────────────────
            case userMessage.startsWith(PREFIX+'flip'):
                await flipCommand(sock, chatId, message);
                commandExecuted = true;
                break;

            // ── Generators ────────────────────────────────────────────────
            // ── Economy ───────────────────────────────────────────────────
            case userMessage.startsWith(PREFIX+'balance') || userMessage.startsWith(PREFIX+'bal') ||
                 userMessage === (PREFIX+'wallet') ||
                 (userMessage.startsWith(PREFIX+'daily') && !userMessage.startsWith(PREFIX+'dailyverse')) ||
                 userMessage.startsWith(PREFIX+'work') ||
                 userMessage.startsWith(PREFIX+'mine') ||
                 userMessage.startsWith(PREFIX+'fish') ||
                 userMessage.startsWith(PREFIX+'rob') ||
                 userMessage.startsWith(PREFIX+'pay') ||
                 userMessage.startsWith(PREFIX+'transfer') ||
                 userMessage.startsWith(PREFIX+'gift') ||
                 userMessage.startsWith(PREFIX+'deposit') || userMessage.startsWith(PREFIX+'dep') ||
                 userMessage.startsWith(PREFIX+'withdraw') || userMessage.startsWith(PREFIX+'with') ||
                 userMessage.startsWith(PREFIX+'gamble') || userMessage.startsWith(PREFIX+'bet') ||
                 userMessage.startsWith(PREFIX+'slots') || userMessage.startsWith(PREFIX+'slot') ||
                 (userMessage.startsWith(PREFIX+'coinflip') && userMessage !== (PREFIX+'coinflip')) || userMessage.startsWith(PREFIX+'cf') ||
                 userMessage.startsWith(PREFIX+'store') || userMessage.startsWith(PREFIX+'shop') ||
                 userMessage.startsWith(PREFIX+'buy') ||
                 userMessage.startsWith(PREFIX+'sell') || userMessage.startsWith(PREFIX+'sellitem') ||
                 userMessage.startsWith(PREFIX+'inventory') || userMessage.startsWith(PREFIX+'inv') ||
                 userMessage === (PREFIX+'items') ||
                 userMessage.startsWith(PREFIX+'equip') ||
                 userMessage.startsWith(PREFIX+'upgrade') || userMessage.startsWith('.up ') || userMessage === (PREFIX+'up') ||
                 userMessage.startsWith('.use ') ||
                 userMessage.startsWith(PREFIX+'battle') || userMessage.startsWith(PREFIX+'fight') ||
                 userMessage.startsWith(PREFIX+'duel') ||
                 userMessage.startsWith(PREFIX+'profile') || userMessage.startsWith(PREFIX+'prof') ||
                 userMessage.startsWith(PREFIX+'estats') ||
                 userMessage.startsWith(PREFIX+'level') || userMessage.startsWith(PREFIX+'rank') ||
                 userMessage === (PREFIX+'xp') ||
                 userMessage.startsWith(PREFIX+'quest') ||
                 userMessage.startsWith(PREFIX+'addcoins') ||
                 userMessage.startsWith(PREFIX+'removecoins') || userMessage.startsWith(PREFIX+'deductcoins') ||
                 userMessage.startsWith(PREFIX+'resetuser') ||
                 userMessage.startsWith(PREFIX+'leaderboard') || userMessage.startsWith(PREFIX+'richlist') ||
                 userMessage.startsWith(PREFIX+'richest') || userMessage.startsWith(PREFIX+'lb') ||
                 userMessage.startsWith(PREFIX+'boostuser') || userMessage.startsWith(PREFIX+'boost') ||
                 userMessage.startsWith(PREFIX+'register') ||
                 userMessage.startsWith(PREFIX+'jail') || userMessage.startsWith(PREFIX+'unjail') || userMessage.startsWith(PREFIX+'freejail') ||
                 userMessage.startsWith(PREFIX+'jailstatus') || userMessage.startsWith(PREFIX+'jailcheck'):
                await economyCommand(sock, chatId, message, userMessage);
                commandExecuted = true;
                break;


            /* ── Command-rebuild: new commands ────────────────────────────── */
            case userMessage.startsWith(PREFIX+'botinfo'):
                await X.botinfoCommand(sock, chatId, message); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'donate'):
                await X.donateCommand(sock, chatId, message); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'language'):
                await X.languageCommand(sock, chatId, message); commandExecuted = true; break;
            case userMessage === (PREFIX+'prefix'):
                await X.prefixCommand(sock, chatId, message); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'members'):
                await X.membersCommand(sock, chatId, message); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'poll'):
                await X.pollCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'fetch') || userMessage.startsWith(PREFIX+'api '):
                await getCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'expandurl'):
                await X.expandurlCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'repeat'):
                await X.repeatCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'schedule'):
                await X.scheduleCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'reminder'):
                await X.reminderCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'statusreact'):
                await X.statusreactCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'statusreply'):
                await X.statusreplyCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'setname'):
                await X.setnameCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'setbio'):
                await X.setbioCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'setprefix'):
                await X.setprefixCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'setmode') || userMessage === (PREFIX+'public') || userMessage === (PREFIX+'private') || userMessage.startsWith(PREFIX+'public ') || userMessage.startsWith(PREFIX+'private '):
                if (userMessage === (PREFIX+'public') || userMessage === (PREFIX+'private') || userMessage.startsWith(PREFIX+'public ') || userMessage.startsWith(PREFIX+'private ')) {
                    // User-level mode switch (validation + persistence inside).
                    await X.modeSwitchCommand(sock, chatId, message, userMessage);
                } else {
                    await X.setmodeCommand(sock, chatId, message, userMessage);
                }
                commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'autoreply'):
                await X.autoreplyCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'setwelcome'):
                await X.setwelcomeCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'setgoodbye'):
                await X.setgoodbyeCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'plugininfo'):
                await X.plugininfoCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'weekly'):
                await X.weeklyCommand(sock, chatId, message); commandExecuted = true; break;
            case userMessage === (PREFIX+'claim'):
                await X.claimCommand(sock, chatId, message); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'compress'):
                await X.compressCommand(sock, chatId, message); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'rotate'):
                await X.rotateCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'audioinfo'):
                await X.audioinfoCommand(sock, chatId, message); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'alwaysonline'):
                await X.alwaysonlineCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'report'):
                await X.reportCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'confirm'):
                await X.confirmCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'massreact'):
                await X.massreactCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'masspoll send'):
                await X.masspollSend(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'masspoll'):
                await X.masspollCommand(sock, chatId, message, userMessage); commandExecuted = true; break;

            /* ── Command-rebuild: aliases → existing handlers ─────────────── */
            case userMessage.startsWith(PREFIX+'toimg'):
                await toimageCommand(sock, chatId, message); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'tomp3') || userMessage.startsWith(PREFIX+'audio'):
                await toaudioCommand(sock, chatId, message); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'video'):
                await tovideoCommand(sock, chatId, message); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'tomp4'):
                await togifCommand(sock, chatId, message); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'ytmp3'):
                await ytaudioCommand(sock, chatId, message); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'ytmp4'):
                await ytvideoCommand(sock, chatId, message); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'yt'):
                await ytsearchCommand(sock, chatId, message); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'google'):
                await gsearchCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'song'):
                await ytaudioCommand(sock, chatId, message); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'dl'):
                await getCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'ip'):
                await ipstalkCommand(sock, chatId, message); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'crypto'):
                await cryptoPriceCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'qr'):
                await createqrCommand(sock, chatId, message); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'shorturl'):
                await tinyurlCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'quiz'):
                await startTrivia(sock, chatId); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'roast'):
                await insultCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'movieinfo'):
                await movieCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'npm'):
                await npmpkgCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'admins'):
                await listadminsCommand(sock, chatId, message); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'link'):
                await grouplinkCommand(sock, chatId, message); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'approve'):
                await acceptCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'requests'):
                await pendingCommand(sock, chatId, message); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'muteuser'):
                await muteUserCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'unmuteuser'):
                await unmuteUserCommand(sock, chatId, message); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'clearwarnings'):
                await clearwarnCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'getstatus') || userMessage.startsWith(PREFIX+'statussave'):
                await savestatusCommand(sock, chatId, message); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'statuslike'):
                if (isOwnerOrSudoCheck) await handleAutoReactStatusCommand(sock, chatId, senderId, message);
                else await userPrefCommand('statuslike', sock, chatId, senderId, message, userMessage, false, null);
                commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'setdesc'):
                { const text = rawText.slice((PREFIX+'setdesc').length).trim(); await setGroupDescription(sock, chatId, senderId, text, message); }
                commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'dalle') || userMessage.startsWith(PREFIX+'aiimg') || userMessage.startsWith(PREFIX+'avatar'):
                await aiCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'chatgpt') || userMessage.startsWith(PREFIX+'deepseek') || userMessage.startsWith(PREFIX+'kimi') || userMessage.startsWith(PREFIX+'claude'):
                await aiCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'ask'):
                await X.askCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'explain'):
                await X.explainCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'coder'):
                await X.coderCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'debug'):
                await X.debugCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'write'):
                await X.writeCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'grammar'):
                await X.grammarCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'research'):
                await X.researchCommand(sock, chatId, message, userMessage); commandExecuted = true; break;


            case userMessage === (PREFIX+'status'):
                await aliveCommand(sock, chatId, message); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'github'):
                await githubCommand(sock, chatId, message, userMessage); commandExecuted = true; break;
            case userMessage.startsWith(PREFIX+'mathgame'):
                await X.mathgameCommand(sock, chatId, message); commandExecuted = true; break;

            default:
                // Unknown dot-command — react ❌ so the user knows it's not valid
                if (userMessage.startsWith(PREFIX)) {
                    try {
                        await sock.sendMessage(chatId, { react: { text: '❌', key: message.key } });
                    } catch { /* ignore */ }
                    commandExecuted = false;
                    break;
                }
                if (isGroup) {
                    // Handle non-command group messages
                    if (userMessage) {  // Make sure there's a message
                        await handleChatbotResponse(sock, chatId, message, userMessage, senderId);
                    }
                    await handleTagDetection(sock, chatId, message, senderId);
                    await handleMentionDetection(sock, chatId, message);
                }
                commandExecuted = false;
                break;
        }

        // If a command was executed, show typing status after command execution
        if (commandExecuted !== false) {
            // Command was executed, now show typing status after command execution
            // honouring the sender's per-user autotyping preference if set.
            {
                const prefSender = senderId || chatId;
                if (userPrefEffective(prefSender, 'autotyping')) {
                    await showTypingAfterCommand(sock, chatId, !userSettingsModule.hasOverride(prefSender, 'autotyping'));
                }
            }
        }

        // Function to handle .groupjid command
        async function groupJidCommand(sock, chatId, message) {
            const groupJid = message.key.remoteJid;

            if (!groupJid.endsWith('@g.us')) {
                return await sock.sendMessage(chatId, {
                    text: "❌ This command can only be used in a group."
                });
            }

            await sock.sendMessage(chatId, {
                text: `✅ Group JID: ${groupJid}`
            }, {
                quoted: message
            });
        }

    } catch (error) {
        console.error('❌ Error in message handler:', error.message);
        // React with ❌ on the failing message — the command's own error text
        // (if any) already reached the user before the exception.
        try {
            if (message?.key?.id) {
                await sock.sendMessage(message.key.remoteJid, {
                    react: { text: '❌', key: message.key }
                });
            }
        } catch { /* ignore react failure */ }
    }
}

async function handleGroupParticipantUpdate(sock, update) {
    try {
        const { id, participants, action, author } = update;

        // Check if it's a group
        if (!id.endsWith('@g.us')) return;

        // Respect bot mode: only announce promote/demote in public mode
        let isPublic = true;
        try {
            const modeData = JSON.parse(fs.readFileSync('./data/messageCount.json'));
            if (typeof modeData.isPublic === 'boolean') isPublic = modeData.isPublic;
        } catch (e) {
            // If reading fails, default to public behavior
        }

        // Handle promotion events
        if (action === 'promote') {
            if (!isPublic) return;
            await handlePromotionEvent(sock, id, participants, author);
            return;
        }

        // Handle demotion events
        if (action === 'demote') {
            if (!isPublic) return;
            await handleDemotionEvent(sock, id, participants, author);
            return;
        }

        // Handle join events
        if (action === 'add') {
            await handleJoinEvent(sock, id, participants);
        }

        // Handle leave events
        if (action === 'remove') {
            await handleLeaveEvent(sock, id, participants);
            await handleAntiLeave(sock, id, participants);
        }

        // Anti-demote / Anti-promote
        await handleAntiPromoteDemote(sock, update);

    } catch (error) {
        console.error('Error in handleGroupParticipantUpdate:', error);
    }
}

// Reacting with the same 👀 emoji as the vv2 alias runs vv2 against the
// reacted-to view-once message. This does not forward arbitrary messages.
async function handleVv2Reaction(sock, event) {
    const reactions = Array.isArray(event) ? event : [event];
    for (const item of reactions) {
        // RC14 has emitted all of these shapes across releases:
        // { key, text }, { key, reaction: { text } }, and reactionMessage.
        const reaction = item?.reaction || item?.message?.reactionMessage || item;
        const reactionText = reaction?.text || reaction?.reaction?.text || item?.text || '';
        if (String(reactionText).trim() !== '👀') continue;
        // Baileys emits the target message key on the outer event; some versions
        // also copy it onto reaction.key. Support both shapes.
        const targetKey = reaction?.key || item?.key || item?.message?.key;
        if (!targetKey?.remoteJid || !targetKey?.id) continue;

        const original = await store.loadMessage(targetKey.remoteJid, targetKey.id);
        let originalMessage = original?.message;
        if (originalMessage?.ephemeralMessage?.message) originalMessage = originalMessage.ephemeralMessage.message;
        if (!originalMessage) continue;

        let quotedMessage = originalMessage;
        let media = quotedMessage.imageMessage || quotedMessage.videoMessage;
        const wrappers = ['viewOnceMessageV2', 'viewOnceMessageV2Extension', 'viewOnceMessage'];
        if (!media) {
            for (const wrapper of wrappers) {
                const nested = quotedMessage[wrapper]?.message;
                const nestedMedia = nested?.imageMessage || nested?.videoMessage;
                if (nestedMedia) {
                    quotedMessage = nested;
                    media = nestedMedia;
                    break;
                }
            }
        }
        if (!media) continue;
        if (!media.viewOnce) media = { ...media, viewOnce: true };
        const mediaType = /video|gif/i.test(media.mimetype || '') || media.seconds != null ? 'videoMessage' : 'imageMessage';
        quotedMessage = { [mediaType]: media };

        const triggerMessage = {
            key: {
                remoteJid: targetKey.remoteJid,
                id: `vv2-reaction-${Date.now()}`,
                participant: reaction.senderPn || reaction.senderLid || reaction.sender || targetKey.participant,
            },
            message: {
                extendedTextMessage: {
                    text: '.vv2',
                    contextInfo: {
                        stanzaId: targetKey.id,
                        participant: original.key?.participant,
                        quotedMessage,
                    },
                },
            },
        };
        await vvdmCommand(sock, targetKey.remoteJid, triggerMessage, true, original);
    }
}

// Instead, export the handlers along with handleMessages
module.exports = {
    handleMessages,
    handleGroupParticipantUpdate,
    handleVv2Reaction,
    handleStatus: async (sock, status) => {
        await handleStatusUpdate(sock, status);
        await handleAutoReactStatus(sock, status).catch(() => {});
    }
};    
