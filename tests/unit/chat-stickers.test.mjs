import { expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

// Stickers in chat: which ones the app knows, their text version, and who can send the Peekaboo+ ones.
const lib = loadLibrary('chatStickers', {
  mocks: {
    '@/components/editor/PlusStickers': {
      PLUS_PACKS: [{ id: 'p', name: 'Pack', stickers: [{ id: 'plus-slay' }, { id: 'plus-main-character' }] }],
      RETIRED_PACKS: [{ id: 'old', name: 'Old pack', stickers: [{ id: 'plus-dare-done' }] }],
      isPlusSticker: (id) => id.startsWith('plus-'),
      plusStickerLabel: (id) => ({ 'plus-slay': 'SLAY', 'plus-main-character': 'MAIN CHARACTER' })[id] ?? id,
    },
    '@/components/editor/SpecialSticker': { SPECIAL_STICKERS: ['googly-eyes', 'caught'] },
    '@/components/editor/stickers': { WORD_STICKERS: ['LOL', 'NO WAY'] },
  },
});

it('word stickers get plain names, and back again', () => {
  expect(lib.wordStickerId('NO WAY')).toBe('word-no-way');
  expect(lib.wordOfSticker('word-no-way')).toBe('NO WAY');
  expect(lib.wordOfSticker('word-nope')).toBe(null);
  // Every name fits the server's rule (^[a-z0-9-]{1,40}$).
  for (const id of lib.FREE_CHAT_STICKERS) expect(id).toMatch(/^[a-z0-9-]{1,40}$/);
});

it('the text version says which sticker it is', () => {
  expect(lib.stickerText('plus-main-character')).toBe('Sticker: MAIN CHARACTER');
  expect(lib.stickerText('word-lol')).toBe('Sticker: LOL');
  expect(lib.stickerText('googly-eyes')).toBe('Sticker: Googly eyes 👀');
});

it('free stickers for everyone, Peekaboo+ ones only with Peekaboo+, unknown ones never', () => {
  expect(lib.canSendSticker('caught', false)).toBe(true);
  expect(lib.canSendSticker('word-lol', false)).toBe(true);
  expect(lib.canSendSticker('plus-slay', false)).toBe(false);
  expect(lib.canSendSticker('plus-slay', true)).toBe(true);
  expect(lib.canSendSticker('plus-made-up', true)).toBe(false);
  expect(lib.isKnownSticker('something-new')).toBe(false);
});

it('names every object has ("constructor", "toString"…) are not stickers, so a forged one is left out', () => {
  for (const id of ['constructor', 'toString', 'hasOwnProperty', 'valueOf', '__proto__']) {
    expect(lib.isKnownSticker(id), id).toBe(false);
    expect(lib.stickerName(id), id).toBe('Sticker');
    expect(lib.canSendSticker(id, true), id).toBe(false);
  }
  expect(lib.isKnownSticker('googly-eyes')).toBe(true);
  // A sticker from a pack you can't pick any more (Dare Mode) still shows in old chats.
  expect(lib.isKnownSticker('plus-dare-done')).toBe(true);
  expect(lib.stickerName('caught')).toBe('Caught');
});

// 🛍️ The coin shop's moving stickers.
it('coin shop stickers are known, named, and never count as Peekaboo+ stickers', () => {
  expect(lib.isKnownSticker('coin-googly-laugh')).toBe(true);
  expect(lib.isCoinSticker('coin-googly-laugh')).toBe(true);
  expect(lib.stickerText('coin-googly-love')).toBe('Sticker: In love googly eyes');
  // A made-up one is not known (the chat shows its text version instead).
  expect(lib.isKnownSticker('coin-googly-nope')).toBe(false);
  expect(lib.isKnownSticker('coin-other-laugh')).toBe(false);
  // The picker and the server decide who owns the pack; having Peekaboo+ or not changes nothing.
  expect(lib.canSendSticker('coin-googly-laugh', false)).toBe(true);
});

it('meme stickers: the free ones and the ragebait ones are known, with their meme words as the text version', () => {
  expect(lib.isKnownSticker('meme-sus')).toBe(true);
  expect(lib.isMemeSticker('meme-sus')).toBe(true);
  expect(lib.isRageSticker('meme-sus')).toBe(false);
  expect(lib.stickerText('meme-sus')).toBe('Sticker: SUS');
  expect(lib.isKnownSticker('rage-ur-trash')).toBe(true);
  expect(lib.isRageSticker('rage-ur-trash')).toBe(true);
  expect(lib.stickerText('rage-ur-trash')).toBe('Sticker: UR TRASH');
  expect(lib.isKnownSticker('meme-nope')).toBe(false);
  expect(lib.isKnownSticker('rage-nope')).toBe(false);
  // Free for everyone, Peekaboo+ or not (the server checks who owns a ragebait one).
  expect(lib.canSendSticker('meme-sus', false)).toBe(true);
  // A googly sticker already sent in a chat is still drawn, though the pack is gone from the shop.
  expect(lib.isKnownSticker('coin-googly-laugh')).toBe(true);
});
