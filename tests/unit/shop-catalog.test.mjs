import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

// 🛍️ The coin shop: what the app can draw must be exactly what the database file sells.
const lib = loadLibrary('shopCatalog');
const memes = loadLibrary('memeStickers');
const read = (file) => readFileSync(new URL(`../../supabase/migrations/${file}`, import.meta.url), 'utf8');
// The first shop file and the meme update (27 Dec 2026), which also took the Googly moods pack off sale.
const sql = read('20270225000000_coin_shop.sql') + read('20270226000000_shop_memes.sql') + read('20270227000000_shop_more.sql') + read('20270228000000_shop_backgrounds.sql') + read('20270301000000_shop_backgrounds_more.sql');
const listed = [...sql.matchAll(/\('([a-z0-9-]+)', '(map_icon|sticker_pack|profile_effect|sticker|avatar|background)', '((?:[^']|'')+)', (\d+), \d+\)/g)].map((m) => ({ id: m[1], kind: m[2], name: m[3].replaceAll("''", "'"), price: Number(m[4]) }));
const sold = listed.filter((item) => item.id !== 'stickers-googly');

it('every item the database sells can be drawn by the app, and the app draws nothing the database does not sell', () => {
  expect(listed.length).toBe(17 + 12 + 23 + 12 + 1 + 6 + 2);
  expect(sql).toContain("update public.shop_items set active = false where id = 'stickers-googly';");
  expect(lib.canDrawItem({ id: 'stickers-googly', kind: 'sticker_pack' })).toBe(false);
  for (const item of sold) expect(lib.canDrawItem(item), item.id).toBe(true);
  const ids = new Set(sold.map((item) => item.id));
  for (const id of Object.keys(lib.MAP_ICONS)) expect(ids.has(id), id).toBe(true);
  for (const id of lib.PROFILE_EFFECTS) expect(ids.has(id), id).toBe(true);
  for (const id of Object.keys(lib.AVATARS)) expect(ids.has(id), id).toBe(true);
  for (const id of lib.RAGE_STICKER_IDS) expect(ids.has(id), id).toBe(true);
});

it('the ragebait stickers: 24, each its own shop item with the same id for 25 coins, and each one can be drawn', () => {
  const rage = sold.filter((item) => item.kind === 'sticker');
  expect(rage.length).toBe(24);
  expect(rage.map((item) => item.id).sort()).toEqual([...lib.RAGE_STICKER_IDS].sort());
  expect(memes.RAGE_STICKERS.map((sticker) => sticker.id).sort()).toEqual([...lib.RAGE_STICKER_IDS].sort());
  for (const item of rage) {
    expect(item.price, item.id).toBe(25);
    expect(item.id).toMatch(/^rage-[a-z0-9-]{1,35}$/);
    expect(memes.memeSticker(item.id).name, item.id).toBe(item.name);
    expect(memes.isRageSticker(item.id)).toBe(true);
  }
});

it('the free meme stickers: 60 in five packs of 12, none with a name the server would charge for, no name twice', () => {
  const free = memes.MEME_PACKS.flatMap((pack) => pack.stickers);
  expect(memes.MEME_PACKS.map((pack) => pack.stickers.length)).toEqual([12, 12, 12, 12, 12]);
  const everyone = [...free, ...memes.RAGE_STICKERS];
  expect(new Set(everyone.map((sticker) => sticker.id)).size).toBe(84);
  for (const sticker of free) {
    // The chat tables allow only short plain names; 'plus-', 'coin-' and 'rage-' are the names with a price.
    expect(sticker.id).toMatch(/^meme-[a-z0-9-]{1,35}$/);
    expect(memes.isRageSticker(sticker.id)).toBe(false);
    expect(memes.isMemeSticker(sticker.id)).toBe(true);
  }
  for (const sticker of everyone) {
    expect(!!sticker.emoji !== !!sticker.word, sticker.id).toBe(true);
    expect(`Sticker: ${sticker.cap}`.length).toBeLessThanOrEqual(80);
    expect((sticker.floats ?? []).length).toBeLessThanOrEqual(3);
  }
  expect(memes.isMemeSticker('meme-nope')).toBe(false);
  expect(memes.isMemeSticker('constructor')).toBe(false);
});

it('the profile backgrounds: eight at 500 coins, each with a picture in the app under the same name', () => {
  const backgrounds = sold.filter((item) => item.kind === 'background');
  expect(backgrounds.length).toBe(8);
  const pictures = readFileSync(new URL('../../src/components/shop/ProfileBackground.tsx', import.meta.url), 'utf8');
  for (const item of backgrounds) {
    expect(item.price).toBe(500);
    expect(lib.BACKGROUNDS[item.id].name).toBe(item.name);
    expect(pictures).toContain(`'${item.id}': require(`);
    expect(lib.canDrawItem(item)).toBe(true);
  }
  expect(Object.keys(lib.BACKGROUNDS).length).toBe(8);
  expect(lib.canDrawItem({ id: 'constructor', kind: 'background' })).toBe(false);
});

it('the avatars and the meme map icons: 12 each, at 250 and 50 coins', () => {
  const avatars = sold.filter((item) => item.kind === 'avatar');
  expect(avatars.length).toBe(12);
  for (const item of avatars) {
    expect(item.price).toBe(250);
    expect(lib.AVATARS[item.id].name).toBe(item.name);
  }
  expect(Object.values(lib.MAP_ICONS).filter((icon) => icon.move).length).toBe(12);
  expect(sold.filter((item) => item.kind === 'map_icon').every((item) => item.price === 50)).toBe(true);
});

it("an item of the wrong kind, a made-up one, or a hidden name every object has can't be drawn", () => {
  expect(lib.canDrawItem({ id: 'map-crown', kind: 'profile_effect' })).toBe(false);
  expect(lib.canDrawItem({ id: 'effect-hearts', kind: 'map_icon' })).toBe(false);
  expect(lib.canDrawItem({ id: 'map-unicorn', kind: 'map_icon' })).toBe(false);
  expect(lib.canDrawItem({ id: 'constructor', kind: 'map_icon' })).toBe(false);
  expect(lib.canDrawItem({ id: 'constructor', kind: 'avatar' })).toBe(false);
  expect(lib.canDrawItem({ id: 'avatar-king-frog', kind: 'map_icon' })).toBe(false);
  // A free meme sticker is not something the shop sells.
  expect(lib.canDrawItem({ id: 'meme-sus', kind: 'sticker' })).toBe(false);
});

it("a coin sticker's name says which pack it belongs to, the way the server works it out", () => {
  for (const pack of lib.COIN_STICKER_PACKS) {
    expect(pack.stickers.length).toBe(12);
    for (const sticker of pack.stickers) {
      // The server: 'stickers-' || split_part(sticker, '-', 2)
      expect('stickers-' + sticker.id.split('-')[1]).toBe(pack.item);
      expect(sticker.id).toMatch(/^[a-z0-9-]{1,40}$/);
      expect(lib.packOfCoinSticker(sticker.id)).toBe(pack.item);
      expect(lib.coinStickerName(sticker.id)).toBe(sticker.name);
    }
  }
  expect(lib.isCoinSticker('coin-googly-nope')).toBe(false);
  expect(lib.packOfCoinSticker('googly-eyes')).toBe(null);
});
