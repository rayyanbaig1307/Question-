// ---------------------------------------------------------------------------
// Coin shop 🛍️ – what this app knows how to DRAW, by item id. Plain lists only (no server, no React), so the chat
// sticker code and the drawing parts can use it anywhere. The server decides what is for sale and the prices
// (lib/shop.ts); keep the ids here the same as in supabase/migrations/20270225000000_coin_shop.sql and
// 20270226000000_shop_memes.sql (27 Dec 2026: meme map icons, ragebait stickers bought one at a time, avatars).
// ---------------------------------------------------------------------------

import type { MemeMove } from './memeStickers';

// 'sticker' = one moving sticker bought on its own (the ragebait ones); 'avatar' = a character worn as your profile picture.
export type ShopKind = 'map_icon' | 'sticker_pack' | 'profile_effect' | 'sticker' | 'avatar' | 'background';

export type ShopItem = { id: string; kind: ShopKind; name: string; price: number; active: boolean };

// The map icons this app can draw: an emoji on a round coloured tile. The meme ones also move in the shop (`move`).
export const MAP_ICONS: Record<string, { emoji: string; colors: readonly [string, string]; move?: MemeMove }> = {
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
  // The meme ones (27 Dec 2026).
  'map-stone-face': { emoji: '🗿', colors: ['#D6D3D1', '#78716C'], move: 'zoom' },
  'map-clown': { emoji: '🤡', colors: ['#FECACA', '#EF4444'], move: 'wobble' },
  'map-sheesh': { emoji: '🥶', colors: ['#BAE6FD', '#0EA5E9'], move: 'shake' },
  'map-sus': { emoji: '🤨', colors: ['#FDE68A', '#F59E0B'], move: 'zoom' },
  'map-crying': { emoji: '😭', colors: ['#BFDBFE', '#3B82F6'], move: 'shake' },
  'map-cap': { emoji: '🧢', colors: ['#C7D2FE', '#6366F1'], move: 'bounce' },
  'map-goat': { emoji: '🐐', colors: ['#FFF3B0', '#EAB308'], move: 'bounce' },
  'map-melting': { emoji: '🫠', colors: ['#FEF08A', '#FB923C'], move: 'float' },
  'map-salute': { emoji: '🫡', colors: ['#BBF7D0', '#16A34A'], move: 'pulse' },
  'map-nerd': { emoji: '🤓', colors: ['#FBCFE8', '#DB2777'], move: 'wobble' },
  'map-alien': { emoji: '👽', colors: ['#A7F3D0', '#7C3AED'], move: 'float' },
  'map-ninja': { emoji: '🥷', colors: ['#525252', '#0A0A0A'], move: 'slide' },
};

// The avatars this app can draw (components/shop/ShopAvatar.tsx): a face on a coloured tile, some with a hat or a badge.
export const AVATARS: Record<string, { name: string; face: string; hat?: string; badge?: string; colors: readonly [string, string] }> = {
  'avatar-king-frog': { name: 'King frog', face: '🐸', hat: '👑', colors: ['#86EFAC', '#15803D'] },
  'avatar-cool-cat': { name: 'Cool cat', face: '😼', badge: '🎧', colors: ['#FDA4AF', '#F97316'] },
  'avatar-alien': { name: 'Alien', face: '👽', badge: '🛸', colors: ['#312E81', '#7C3AED'] },
  'avatar-robot': { name: 'Robot', face: '🤖', badge: '⚡', colors: ['#67E8F9', '#2563EB'] },
  'avatar-ghost': { name: 'Ghost', face: '👻', badge: '✨', colors: ['#C4B5FD', '#6D28D9'] },
  'avatar-ninja': { name: 'Ninja', face: '🥷', badge: '💨', colors: ['#7F1D1D', '#111111'] },
  'avatar-astronaut': { name: 'Astronaut', face: '🧑‍🚀', badge: '🪐', colors: ['#0F172A', '#1D4ED8'] },
  'avatar-little-devil': { name: 'Little devil', face: '😈', badge: '🔥', colors: ['#FB923C', '#B91C1C'] },
  'avatar-skull-king': { name: 'Skull king', face: '💀', hat: '👑', colors: ['#4B5563', '#111827'] },
  'avatar-dj-monkey': { name: 'DJ monkey', face: '🐵', badge: '🎧', colors: ['#FDE047', '#F59E0B'] },
  'avatar-party-bear': { name: 'Party bear', face: '🐻', hat: '🎉', colors: ['#5EEAD4', '#0F766E'] },
  'avatar-unicorn': { name: 'Unicorn', face: '🦄', badge: '🌈', colors: ['#F9A8D4', '#A5B4FC'] },
};

// The stickers sold one at a time (the ragebait ones): the shop item has the same id as the sticker. How each is
// drawn is in lib/memeStickers.ts (RAGE_STICKERS) – a unit test checks the two lists are the same. (This file
// stays free of imports, so it is written out here.)
export const RAGE_STICKER_IDS: readonly string[] = [
  'rage-ur-trash', 'rage-trash-take', 'rage-take-yourself-out', 'rage-didnt-ask', 'rage-who-asked', 'rage-skill-issue', 'rage-cope', 'rage-cry-about-it',
  'rage-stay-mad', 'rage-mid', 'rage-k', 'rage-erm-actually', 'rage-typing', 'rage-ok-and', 'rage-l-take', 'rage-ratio', 'rage-fell-off', 'rage-didnt-read',
  'rage-boring', 'rage-wrong', 'rage-sure-buddy', 'rage-seen', 'rage-loud-wrong', 'rage-nobody-cares',
];

// The profile effects this app can draw (components/shop/ProfileEffect.tsx).
export const PROFILE_EFFECTS: readonly string[] = ['effect-sparkles', 'effect-hearts', 'effect-flames', 'effect-rainbow'];

// The moving stickers sold as a pack. A sticker 'coin-<pack>-<name>' belongs to the shop item 'stickers-<pack>'.
// `retired` (27 Dec 2026, the owner: "remove the googly eyes stickers"): the pack is gone from the shop and the
// sticker picker, for owners too. It stays in this list only so that googly stickers already sent in a chat are
// still drawn there.
export const COIN_STICKER_PACKS: readonly { item: string; retired?: boolean; stickers: readonly { id: string; name: string }[] }[] = [
  {
    item: 'stickers-googly',
    retired: true,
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

// The profile backgrounds this app has a picture for: a picture (graffiti walls, wolves, space) behind your whole profile. The pictures
// themselves are in components/shop/ProfileBackground.tsx (this file stays free of imports).
export const BACKGROUNDS: Record<string, { name: string }> = {
  'bg-red-wall': { name: 'Red wall' },
  'bg-neon': { name: 'Neon wildstyle' },
  'bg-subway': { name: 'Subway chrome' },
  'bg-posters': { name: 'Torn posters' },
  'bg-gold': { name: 'Black and gold' },
  'bg-shutter': { name: 'Blue shutter' },
  'bg-wolf-forest': { name: 'Direwolf' },
  'bg-wolf-moon': { name: 'Moon howl' },
  'bg-black-hole': { name: 'Black hole' },
  'bg-wormhole': { name: 'Wormhole' },
};

// Can this app draw the item?
export function canDrawItem(item: Pick<ShopItem, 'id' | 'kind'>): boolean {
  if (item.kind === 'map_icon') return Object.prototype.hasOwnProperty.call(MAP_ICONS, item.id);
  if (item.kind === 'profile_effect') return PROFILE_EFFECTS.includes(item.id);
  if (item.kind === 'avatar') return Object.prototype.hasOwnProperty.call(AVATARS, item.id);
  if (item.kind === 'background') return Object.prototype.hasOwnProperty.call(BACKGROUNDS, item.id);
  // One sticker bought on its own: the shop item has the same id as the sticker.
  if (item.kind === 'sticker') return RAGE_STICKER_IDS.includes(item.id);
  return COIN_STICKER_PACKS.some((pack) => pack.item === item.id && !pack.retired);
}
