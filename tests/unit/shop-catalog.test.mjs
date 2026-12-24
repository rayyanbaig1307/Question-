import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

// 🛍️ The coin shop: what the app can draw must be exactly what the database file sells.
const lib = loadLibrary('shopCatalog');
const sql = readFileSync(new URL('../../supabase/migrations/20270225000000_coin_shop.sql', import.meta.url), 'utf8');
const sold = [...sql.matchAll(/\('([a-z0-9-]+)', '(map_icon|sticker_pack|profile_effect)', '[^']+', \d+, \d+\)/g)].map((m) => ({ id: m[1], kind: m[2] }));

it('every item the database sells can be drawn by the app, and the app draws nothing the database does not sell', () => {
  expect(sold.length).toBe(17);
  for (const item of sold) expect(lib.canDrawItem(item), item.id).toBe(true);
  const ids = new Set(sold.map((item) => item.id));
  for (const id of Object.keys(lib.MAP_ICONS)) expect(ids.has(id), id).toBe(true);
  for (const id of lib.PROFILE_EFFECTS) expect(ids.has(id), id).toBe(true);
  for (const pack of lib.COIN_STICKER_PACKS) expect(ids.has(pack.item), pack.item).toBe(true);
});

it("an item of the wrong kind, a made-up one, or a hidden name every object has can't be drawn", () => {
  expect(lib.canDrawItem({ id: 'map-crown', kind: 'profile_effect' })).toBe(false);
  expect(lib.canDrawItem({ id: 'effect-hearts', kind: 'map_icon' })).toBe(false);
  expect(lib.canDrawItem({ id: 'map-unicorn', kind: 'map_icon' })).toBe(false);
  expect(lib.canDrawItem({ id: 'constructor', kind: 'map_icon' })).toBe(false);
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
