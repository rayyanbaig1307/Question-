// ---------------------------------------------------------------------------
// Coin shop 🛍️ – what this app knows how to DRAW, by item id. Plain lists only (no server, no React), so the chat
// sticker code and the drawing parts can use it anywhere. The server decides what is for sale and the prices
// (lib/shop.ts); keep the ids here the same as in supabase/migrations/20270225000000_coin_shop.sql.
// ---------------------------------------------------------------------------

export type ShopKind = 'map_icon' | 'sticker_pack' | 'profile_effect';

export type ShopItem = { id: string; kind: ShopKind; name: string; price: number; active: boolean };

// The map icons this app can draw: an emoji on a round coloured tile.
export const MAP_ICONS: Record<string, { emoji: string; colors: readonly [string, string] }> = {
  'map-crown': { emoji: '👑', colors: ['#FFE58A', '#F5A623'] },
  'map-flame': { emoji: '🔥', colors: ['#FFB347', '#FF4D4D'] },
  'map-ghost': { emoji: '👻', colors: ['#C9B6FF', '#7A5CFF'] },
  'map-rocket': { emoji: '🚀', colors: ['#8EC5FF', '#3B6CFF'] },
  'map-star': { emoji: '⭐', colors: ['#FFF3B0', '#FFC53D'] },
  'map-diamond': { emoji: '💎', colors: ['#B8F1FF', '#38BDF8'] },
  'map-rainbow': { emoji: '🌈', colors: ['#FFD1F0', '#A5B4FC'] },
  'map-bolt': { emoji: '⚡', colors: ['#FDE68A', '#F97316'] },
  'map-butterfly': { emoji: '🦋', colors: ['#BAE6FD', '#818CF8'] },
  'map-clover': { emoji: '🍀', colors: ['#BBF7D0', '#22C55E'] },
  'map-music': { emoji: '🎧', colors: ['#FBCFE8', '#EC4899'] },
  'map-skull': { emoji: '💀', colors: ['#E5E7EB', '#6B7280'] },
};

// The profile effects this app can draw (components/shop/ProfileEffect.tsx).
export const PROFILE_EFFECTS: readonly string[] = ['effect-sparkles', 'effect-hearts', 'effect-flames', 'effect-rainbow'];

// The moving stickers, by pack. A sticker 'coin-<pack>-<name>' belongs to the shop item 'stickers-<pack>'.
export const COIN_STICKER_PACKS: readonly { item: string; stickers: readonly { id: string; name: string }[] }[] = [
  {
    item: 'stickers-googly',
    stickers: [
      { id: 'coin-googly-laugh', name: 'Laughing' },
      { id: 'coin-googly-love', name: 'In love' },
      { id: 'coin-googly-cry', name: 'Crying' },
      { id: 'coin-googly-wow', name: 'Wow' },
      { id: 'coin-googly-sleepy', name: 'Sleepy' },
      { id: 'coin-googly-angry', name: 'Angry' },
      { id: 'coin-googly-party', name: 'Party' },
      { id: 'coin-googly-dizzy', name: 'Dizzy' },
      { id: 'coin-googly-wink', name: 'Wink' },
      { id: 'coin-googly-shy', name: 'Shy' },
      { id: 'coin-googly-cool', name: 'Cool' },
      { id: 'coin-googly-peek', name: 'Peekaboo' },
    ],
  },
];

const STICKER_NAMES = new Map(COIN_STICKER_PACKS.flatMap((pack) => pack.stickers.map((s) => [s.id, s.name] as const)));

// Is this one of the coin shop's moving stickers that this app can draw?
export const isCoinSticker = (id: string): boolean => STICKER_NAMES.has(id);
// "Laughing", "In love" … (or null when it isn't one).
export const coinStickerName = (id: string): string | null => STICKER_NAMES.get(id) ?? null;
// The shop item a coin sticker belongs to ('stickers-googly'), or null.
export function packOfCoinSticker(id: string): string | null {
  return COIN_STICKER_PACKS.find((pack) => pack.stickers.some((s) => s.id === id))?.item ?? null;
}

// Can this app draw the item?
export function canDrawItem(item: Pick<ShopItem, 'id' | 'kind'>): boolean {
  if (item.kind === 'map_icon') return Object.prototype.hasOwnProperty.call(MAP_ICONS, item.id);
  if (item.kind === 'profile_effect') return PROFILE_EFFECTS.includes(item.id);
  return COIN_STICKER_PACKS.some((pack) => pack.item === item.id);
}
