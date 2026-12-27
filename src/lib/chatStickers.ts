import { PLUS_PACKS, RETIRED_PACKS, isPlusSticker, plusStickerLabel } from '@/components/editor/PlusStickers';
import { SPECIAL_STICKERS } from '@/components/editor/SpecialSticker';
import { WORD_STICKERS } from '@/components/editor/stickers';
import { isMemeSticker, isRageSticker, memeSticker } from './memeStickers';
import { coinStickerName, isCoinSticker } from './shopCatalog';

// ---------------------------------------------------------------------------
// Stickers in chat 🏷️. A sticker message saves the sticker's name (like 'googly-eyes', 'word-slay' or
// 'plus-slay') and a short text version of it ("Sticker: SLAY") for the chat list, notifications and older
// app versions. Peekaboo+ stickers ('plus-…') can only be sent with Peekaboo+: the picker locks them, and the
// server refuses them too (supabase/migrations/20261221000000_chat_stickers.sql).
// Coin shop stickers ('coin-…', the moving ones) can only be sent by people who bought the pack: the picker
// sends everyone else to the shop, and the server refuses them too (20270225000000_coin_shop.sql).
// Meme stickers ('meme-…', moving, lib/memeStickers.ts) are free for everyone. The ragebait ones ('rage-…') are
// bought one at a time in the coin shop: only the owner can send one (20270226000000_shop_memes.sql).
// ---------------------------------------------------------------------------

// The word stickers ("LOL", "NO WAY") as sticker names: 'word-lol', 'word-no-way'.
export const wordStickerId = (word: string) => `word-${word.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`;
const WORDS = new Map(WORD_STICKERS.map((word) => [wordStickerId(word), word]));

// The word on a word sticker, or null when it isn't one.
export function wordOfSticker(id: string): string | null {
  return WORDS.get(id) ?? null;
}

const ORIGINAL_NAMES: Record<string, string> = {
  'googly-eyes': 'Googly eyes 👀',
  'googly-eye': 'Googly eye',
  peekaboo: 'PEEKABOO 👀',
  'peek-bubble': 'Peek bubble',
  'i-see-you': 'I see you',
  caught: 'Caught',
};

// Only the six names above, not the hidden ones every object has ("constructor", "toString"…), which a changed
// app could send as a sticker name.
const isOriginal = (id: string) => Object.prototype.hasOwnProperty.call(ORIGINAL_NAMES, id);

// Is this a sticker this version of the app knows how to draw?
export function isKnownSticker(id: string): boolean {
  return (
    isOriginal(id) ||
    WORDS.has(id) ||
    isCoinSticker(id) ||
    isMemeSticker(id) ||
    [...PLUS_PACKS, ...RETIRED_PACKS].some((pack) => pack.stickers.some((s) => s.id === id))
  );
}

// "SLAY", "Googly eyes 👀" … for the text version and screen readers.
export function stickerName(id: string): string {
  if (isPlusSticker(id)) return plusStickerLabel(id);
  if (isCoinSticker(id)) return `${coinStickerName(id)} googly eyes`;
  const meme = memeSticker(id);
  if (meme) return meme.cap;
  return wordOfSticker(id) ?? (isOriginal(id) ? ORIGINAL_NAMES[id] : 'Sticker');
}

// The text saved with a sticker message.
export function stickerText(id: string): string {
  return `Sticker: ${stickerName(id)}`.slice(0, 80);
}

// Can you send this sticker? Free ones always; Peekaboo+ ones only while you have Peekaboo+.
export function canSendSticker(id: string, plus: boolean): boolean {
  return isKnownSticker(id) && (plus || !isPlusSticker(id));
}

// Everything in the chat sticker picker, in order. The free ones come first.
export const FREE_CHAT_STICKERS: string[] = [...SPECIAL_STICKERS, ...WORD_STICKERS.map(wordStickerId)];

export { isCoinSticker, isMemeSticker, isPlusSticker, isRageSticker };
