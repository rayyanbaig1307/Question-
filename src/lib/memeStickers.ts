// ---------------------------------------------------------------------------
// Meme stickers 😂 (27 Dec 2026, the owner: "make at least 50 gifs and memes", "make the gifs free for everyone",
// "more ragebait gifs … individual buys 25 coins per gif"). Moving stickers for chats, made for Peekaboo from meme
// sayings and emoji – no picture files, nothing copied from anywhere.
//   'meme-…'  60 free ones in five packs, for everyone.
//   'rage-…'  the ragebait ones, bought one at a time in the coin shop: the shop item has the SAME id as the
//             sticker, and the server lets only its owner send it (supabase/migrations/20270226000000_shop_memes.sql).
// Plain lists only (no server, no React). components/shop/MemeSticker.tsx draws them.
// ---------------------------------------------------------------------------

// How a part of a sticker moves (components/shop/moves.ts).
export type MemeMove = 'shake' | 'bounce' | 'zoom' | 'spin' | 'wobble' | 'pulse' | 'drop' | 'step' | 'slide' | 'float' | 'glow' | 'tip' | 'roll' | 'flash';

export type MemeSticker = {
  id: string;
  // The name people see in the shop and screen readers say.
  name: string;
  // The big meme words at the bottom.
  cap: string;
  // The big thing in the middle: an emoji, or a word in a colour.
  emoji?: string;
  word?: string;
  color?: string;
  // A longer word is drawn smaller.
  small?: boolean;
  move: MemeMove;
  capMove?: 'slam' | 'flash';
  // Up to three things that float up and fade.
  floats?: readonly string[];
  // A second emoji on top (a crown, a pointing finger…): how big and how far from the top, in hundredths of the sticker.
  over?: { text: string; size: number; top: number; move: MemeMove; opacity?: number };
  // Rubbish falling out of a bin: [what, how far sideways (hundredths of the sticker), how much it turns (degrees)].
  falls?: { kind: 'spill' | 'out'; items: readonly (readonly [string, number, number])[] };
  // A turning "loading" ring behind it.
  spinner?: boolean;
};

export const MEME_PACKS: readonly { id: string; name: string; stickers: readonly MemeSticker[] }[] = [
  {
    id: 'brainrot',
    name: 'Brainrot',
    stickers: [
      { id: 'meme-big-w', name: 'W', word: 'W', color: '#FFD23F', move: 'glow', cap: 'BIG W', floats: ['✨', '✨', '✨'] },
      { id: 'meme-l-ratio', name: 'L + ratio', word: 'L', color: '#FF4D4D', move: 'drop', cap: '+ RATIO', capMove: 'flash' },
      { id: 'meme-no-cap', name: 'No cap', emoji: '🧢', move: 'shake', over: { text: '🚫', size: 62, top: 2, move: 'pulse', opacity: 0.75 }, cap: 'NO CAP' },
      { id: 'meme-sus', name: 'Sus', emoji: '🤨', move: 'zoom', cap: 'SUS' },
      { id: 'meme-rizz', name: 'Rizz', emoji: '😏', move: 'wobble', cap: 'RIZZ', floats: ['+100', '+100', '+100'] },
      { id: 'meme-aura', name: 'Aura', word: '+1000', color: '#B388FF', small: true, move: 'glow', cap: 'AURA' },
      { id: 'meme-cooked', name: 'Cooked', emoji: '🍳', move: 'shake', cap: 'COOKED', floats: ['🔥', '🔥', '🔥'] },
      { id: 'meme-delulu', name: 'Delulu', emoji: '🦄', move: 'float', cap: 'DELULU', floats: ['☁️', '💭', '☁️'] },
      { id: 'meme-npc', name: 'NPC', emoji: '🧍', move: 'step', cap: 'NPC' },
      { id: 'meme-sheesh', name: 'Sheesh', emoji: '🥶', move: 'shake', cap: 'SHEESH', floats: ['❄️', '❄️', '❄️'] },
      { id: 'meme-goat', name: 'GOAT', emoji: '🐐', move: 'bounce', over: { text: '👑', size: 26, top: 0, move: 'bounce' }, cap: 'GOAT' },
      { id: 'meme-touch-grass', name: 'Touch grass', emoji: '🌿', move: 'wobble', over: { text: '👇', size: 24, top: -2, move: 'bounce' }, cap: 'TOUCH GRASS' },
    ],
  },
  {
    id: 'reactions',
    name: 'Big reactions',
    stickers: [
      { id: 'meme-bruh', name: 'Bruh', emoji: '😐', move: 'zoom', cap: 'BRUH', capMove: 'slam' },
      { id: 'meme-im-dead', name: "I'm dead", emoji: '💀', move: 'bounce', cap: "I'M DEAD" },
      { id: 'meme-side-eye', name: 'Side eye', emoji: '👀', move: 'slide', cap: 'SIDE EYE' },
      { id: 'meme-help', name: 'Help', emoji: '😭', move: 'shake', cap: 'HELP', capMove: 'slam', floats: ['💧', '💧', '💧'] },
      { id: 'meme-clown-moment', name: 'Clown moment', emoji: '🤡', move: 'spin', cap: 'CLOWN MOMENT' },
      { id: 'meme-slay', name: 'Slay', emoji: '💅', move: 'wobble', cap: 'SLAY', floats: ['✨', '✨', '✨'] },
      { id: 'meme-the-ick', name: 'The ick', emoji: '🤢', move: 'pulse', cap: 'THE ICK' },
      { id: 'meme-mic-drop', name: 'Mic drop', emoji: '🎤', move: 'drop', cap: 'MIC DROP', capMove: 'slam' },
      { id: 'meme-main-character', name: 'Main character', emoji: '😎', move: 'pulse', cap: 'MAIN CHARACTER', floats: ['⭐', '⭐', '⭐'] },
      { id: 'meme-loading', name: 'Loading', emoji: '🧠', move: 'pulse', spinner: true, cap: 'LOADING…', capMove: 'flash' },
      { id: 'meme-nah', name: 'Nah', emoji: '🙅', move: 'shake', cap: 'NAH', capMove: 'slam' },
      { id: 'meme-yap-yap', name: 'Yap yap', emoji: '🗣️', move: 'pulse', cap: 'YAP YAP', floats: ['blah', 'blah', 'blah'] },
    ],
  },
  {
    id: 'vibes',
    name: 'Vibes',
    stickers: [
      { id: 'meme-its-giving', name: "It's giving", emoji: '💁', move: 'wobble', cap: "IT'S GIVING", floats: ['✨', '✨', '✨'] },
      { id: 'meme-ate', name: 'Ate', emoji: '🍽️', move: 'pulse', cap: 'ATE', capMove: 'slam', floats: ['🔥', '🔥', '🔥'] },
      { id: 'meme-periodt', name: 'Periodt', emoji: '👏', move: 'pulse', cap: 'PERIODT', capMove: 'slam' },
      { id: 'meme-bet', name: 'Bet', emoji: '🤝', move: 'shake', cap: 'BET' },
      { id: 'meme-vibe-check', name: 'Vibe check', emoji: '✅', move: 'zoom', cap: 'VIBE CHECK' },
      { id: 'meme-mood', name: 'Mood', emoji: '😌', move: 'float', cap: 'MOOD' },
      { id: 'meme-lowkey', name: 'Lowkey', emoji: '🤫', move: 'pulse', cap: 'LOWKEY' },
      { id: 'meme-highkey', name: 'Highkey', emoji: '📢', move: 'shake', cap: 'HIGHKEY', floats: ['!', '!', '!'] },
      { id: 'meme-iconic', name: 'Iconic', emoji: '🏆', move: 'bounce', cap: 'ICONIC', floats: ['✨', '✨', '✨'] },
      { id: 'meme-unbothered', name: 'Unbothered', emoji: '💆', move: 'float', cap: 'UNBOTHERED' },
      { id: 'meme-bestie', name: 'Bestie', emoji: '👯', move: 'bounce', cap: 'BESTIE', floats: ['💖', '💖', '💖'] },
      { id: 'meme-send-it', name: 'Send it', emoji: '🚀', move: 'float', cap: 'SEND IT', floats: ['💨', '💨', '💨'] },
    ],
  },
  {
    id: 'chaos',
    name: 'Chaos',
    stickers: [
      { id: 'meme-caught-in-4k', name: 'Caught in 4K', emoji: '📸', move: 'pulse', cap: 'CAUGHT IN 4K', capMove: 'flash' },
      { id: 'meme-not-me', name: 'Not me', emoji: '🙈', move: 'wobble', cap: 'NOT ME' },
      { id: 'meme-plot-twist', name: 'Plot twist', emoji: '🌀', move: 'spin', cap: 'PLOT TWIST' },
      { id: 'meme-brain-not-found', name: 'Brain not found', word: '404', color: '#FF4D4D', small: true, move: 'flash', cap: 'BRAIN NOT FOUND' },
      { id: 'meme-panic', name: 'Panic', emoji: '😱', move: 'shake', cap: 'PANIC', floats: ['❗', '❗', '❗'] },
      { id: 'meme-screaming', name: 'Screaming', emoji: '🫨', move: 'shake', cap: 'AAAAAA' },
      { id: 'meme-left-on-read', name: 'Left on read', emoji: '📱', move: 'pulse', cap: 'LEFT ON READ', floats: ['💔', '💔', '💔'] },
      { id: 'meme-ghosted', name: 'Ghosted', emoji: '👻', move: 'float', cap: 'GHOSTED' },
      { id: 'meme-awkward', name: 'Awkward', emoji: '😬', move: 'slide', cap: 'AWKWARD' },
      { id: 'meme-oop', name: 'Oop', emoji: '🫢', move: 'zoom', cap: 'OOP', capMove: 'slam' },
      { id: 'meme-mind-blown', name: 'Mind blown', emoji: '🤯', move: 'pulse', cap: 'MIND BLOWN', floats: ['💥', '💥', '💥'] },
      { id: 'meme-rage', name: 'Rage', emoji: '😤', move: 'shake', cap: 'RAGE', floats: ['💢', '💢', '💢'] },
    ],
  },
  {
    id: 'everyday',
    name: 'Everyday',
    stickers: [
      { id: 'meme-monday', name: 'Monday', emoji: '😩', move: 'float', cap: 'MONDAY', capMove: 'slam' },
      { id: 'meme-feed-me', name: 'Feed me', emoji: '🍕', move: 'wobble', cap: 'FEED ME' },
      { id: 'meme-5-more-min', name: '5 more minutes', emoji: '😴', move: 'float', cap: '5 MORE MIN', floats: ['z', 'Z', 'z'] },
      { id: 'meme-broke', name: 'Broke', emoji: '🫥', move: 'float', cap: 'BROKE', floats: ['💸', '💸', '💸'] },
      { id: 'meme-gains', name: 'Gains', emoji: '💪', move: 'pulse', cap: 'GAINS' },
      { id: 'meme-locked-in', name: 'Locked in', emoji: '📚', move: 'shake', cap: 'LOCKED IN', floats: ['🔒', '🔒', '🔒'] },
      { id: 'meme-gg', name: 'GG', emoji: '🎮', move: 'shake', cap: 'GG', capMove: 'slam' },
      { id: 'meme-need-coffee', name: 'Need coffee', emoji: '☕', move: 'pulse', cap: 'NEED COFFEE' },
      { id: 'meme-its-friday', name: "It's Friday", emoji: '🕺', move: 'wobble', cap: "IT'S FRIDAY", floats: ['🎶', '🎵', '🎶'] },
      { id: 'meme-due-today', name: 'Due today', emoji: '📝', move: 'drop', cap: 'DUE TODAY', capMove: 'flash' },
      { id: 'meme-no-wifi', name: 'No wifi', emoji: '📶', move: 'flash', cap: 'NO WIFI' },
      { id: 'meme-hbd', name: 'Happy birthday', emoji: '🎂', move: 'bounce', cap: 'HBD', floats: ['🎉', '🎈', '🎉'] },
    ],
  },
];

// The ragebait ones 😈 – for winding your friends up. They tease; none is about how someone looks or who they are.
// Each is its own coin shop item with the same id (25 coins).
export const RAGE_STICKERS: readonly MemeSticker[] = [
  // The bin tips over and the rubbish spills out.
  {
    id: 'rage-ur-trash', name: 'Ur trash', emoji: '🗑️', move: 'tip', cap: 'UR TRASH', capMove: 'slam',
    falls: { kind: 'spill', items: [['🍌', 30, 140], ['🥫', 44, -200], ['🐟', 20, 260], ['🧻', 52, 90], ['🍕', 36, -120]] },
  },
  // The bin shakes and rubbish flies out both sides.
  {
    id: 'rage-trash-take', name: 'Trash take', emoji: '🗑️', move: 'shake', cap: 'TRASH TAKE',
    falls: { kind: 'out', items: [['🍌', -34, -220], ['🥫', 34, 240], ['📰', -20, 160], ['🦴', 22, -180], ['🍎', -40, 300], ['🧦', 40, -140]] },
  },
  // The bin rolls from side to side, dropping rubbish as it goes.
  {
    id: 'rage-take-yourself-out', name: 'Take yourself out', emoji: '🗑️', move: 'roll', cap: 'TAKE YOURSELF OUT',
    falls: { kind: 'out', items: [['🍌', -26, 200], ['🥤', 26, -200], ['🐟', 0, 320], ['🧻', -38, -160]] },
  },
  { id: 'rage-didnt-ask', name: "Didn't ask", emoji: '🤷', move: 'wobble', cap: "DIDN'T ASK", capMove: 'slam' },
  { id: 'rage-who-asked', name: 'Who asked?', emoji: '🔍', move: 'slide', cap: 'WHO ASKED?' },
  { id: 'rage-skill-issue', name: 'Skill issue', emoji: '📉', move: 'pulse', cap: 'SKILL ISSUE', capMove: 'slam' },
  { id: 'rage-cope', name: 'Cope', emoji: '😌', move: 'float', cap: 'COPE' },
  { id: 'rage-cry-about-it', name: 'Cry about it', emoji: '🎻', move: 'wobble', cap: 'CRY ABOUT IT', floats: ['💧', '💧', '💧'] },
  { id: 'rage-stay-mad', name: 'Stay mad', emoji: '😘', move: 'pulse', cap: 'STAY MAD', floats: ['💋', '💋', '💋'] },
  { id: 'rage-mid', name: 'Mid', word: 'MID', color: '#9CA3AF', small: true, move: 'float', cap: "IT'S MID" },
  { id: 'rage-k', name: 'K.', word: 'K.', color: '#FFFFFF', move: 'pulse', cap: 'OK', capMove: 'slam' },
  { id: 'rage-erm-actually', name: 'Erm, actually', emoji: '🤓', move: 'wobble', over: { text: '☝️', size: 24, top: -2, move: 'bounce' }, cap: 'ERM, ACTUALLY' },
  { id: 'rage-typing', name: 'Typing forever', emoji: '💬', move: 'pulse', cap: 'TYPING…', capMove: 'flash' },
  { id: 'rage-ok-and', name: 'Ok and?', emoji: '🧍', move: 'float', cap: 'OK AND?', capMove: 'slam' },
  { id: 'rage-l-take', name: 'L take', emoji: '👎', move: 'drop', cap: 'L TAKE' },
  { id: 'rage-ratio', name: 'Ratio', word: 'RATIO', color: '#38BDF8', small: true, move: 'glow', cap: 'GET RATIOED' },
  { id: 'rage-fell-off', name: 'Fell off', emoji: '🪂', move: 'drop', cap: 'FELL OFF' },
  { id: 'rage-didnt-read', name: "Didn't read", emoji: '😴', move: 'float', cap: "DIDN'T READ", floats: ['z', 'Z', 'z'] },
  { id: 'rage-boring', name: 'Boring', emoji: '🥱', move: 'zoom', cap: 'BORING' },
  { id: 'rage-wrong', name: 'Wrong', emoji: '❌', move: 'pulse', cap: 'WRONG', capMove: 'slam' },
  { id: 'rage-sure-buddy', name: 'Sure, buddy', emoji: '👍', move: 'wobble', cap: 'SURE, BUDDY' },
  { id: 'rage-seen', name: 'Seen', emoji: '👁️', move: 'pulse', cap: 'SEEN ✓✓', capMove: 'flash' },
  { id: 'rage-loud-wrong', name: 'Loud and wrong', emoji: '📣', move: 'shake', cap: 'LOUD + WRONG' },
  { id: 'rage-nobody-cares', name: 'Nobody cares', emoji: '🦗', move: 'bounce', cap: 'NOBODY CARES' },
];

const ALL = new Map<string, MemeSticker>([...MEME_PACKS.flatMap((pack) => pack.stickers), ...RAGE_STICKERS].map((sticker) => [sticker.id, sticker]));

// The sticker with this name, or null when this app doesn't know it.
export const memeSticker = (id: string): MemeSticker | null => ALL.get(id) ?? null;
// Is this one of the meme stickers (free or ragebait) this app can draw?
export const isMemeSticker = (id: string): boolean => ALL.has(id);
// Is this a ragebait sticker – one you have to buy in the coin shop before you can send it?
export const isRageSticker = (id: string): boolean => id.startsWith('rage-') && ALL.has(id);
