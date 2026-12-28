import { useEffect, useSyncExternalStore } from 'react';

import { runAfterSignOut, useMe } from './auth';
import { refreshCoins } from './coins';
import { canDrawItem, type ShopItem, type ShopKind } from './shopCatalog';
import { supabase } from './supabase';

// ---------------------------------------------------------------------------
// Coin shop 🛍️ – things to buy with gold coins (24 Dec 2026, the owner):
//   map icons        a small icon on your bubble on the friend map
//   stickers         moving stickers for chats, bought one at a time (the ragebait ones, 27 Dec 2026)
//   avatars          a character worn as your profile picture in place of your photo (27 Dec 2026)
//   backgrounds      a graffiti wall behind your whole profile (28 Dec 2026)
//   profile effects  a moving effect round your profile picture
//
// The server owns everything (supabase/migrations/20270225000000_coin_shop.sql): what is for sale and for how
// much, who owns what, and what each person is wearing. This file only asks. The app knows how to DRAW each
// item by its id (components/shop/*); an item the server lists that this app can't draw is simply not shown.
//
// If the database isn't updated yet, the shop stays hidden (fetchShop gives null) instead of crashing.
// ---------------------------------------------------------------------------

export * from './shopCatalog';

// ---------------------------------------------------------------------------
// The server's short error words, in plain words.
// ---------------------------------------------------------------------------

const PLAIN: Record<string, string> = {
  not_enough_coins: "You don't have enough coins for that.",
  already_owned: 'You already have this.',
  price_changed: 'The price has changed. Have a look at the new price.',
  not_for_sale: "This isn't for sale right now.",
  no_such_item: "This isn't for sale right now.",
  not_owned: "You don't have this yet.",
  not_allowed: "The shop isn't available on your account right now.",
};

const messageOf = (error: unknown): string =>
  typeof error === 'object' && error !== null && 'message' in error ? String((error as { message: unknown }).message) : String(error ?? '');

// The server's short word inside an error, or null.
export function shopErrorWord(error: unknown): string | null {
  const message = messageOf(error);
  for (const word of Object.keys(PLAIN)) if (message.includes(word)) return word;
  return null;
}

// Plain words for a shop problem.
export function shopErrorText(error: unknown): string {
  const word = shopErrorWord(error);
  if (word) return PLAIN[word];
  const message = messageOf(error);
  if (/login has changed|log in again/i.test(message)) return 'Please log in again.';
  if (/network|fetch|timed? ?out/i.test(message)) return 'No internet. Try again.';
  return "That didn't work. Please try again.";
}

// "This server has no shop yet" (the database file hasn't been run): the function or table is unknown.
function noShopHere(error: { code?: string; message?: string } | null, status?: number): boolean {
  if (!error) return false;
  return status === 404 || error.code === 'PGRST202' || error.code === 'PGRST205' || error.code === '42883' || error.code === '42P01';
}

// ---------------------------------------------------------------------------
// What you own and wear. Remembered while the app is open, so the sticker picker, the map and your profile
// don't each ask the server.
// ---------------------------------------------------------------------------

export type MyShop = { owned: ReadonlySet<string>; mapIcon: string | null; profileEffect: string | null; avatar: string | null; background: string | null };

const NOTHING: MyShop = { owned: new Set(), mapIcon: null, profileEffect: null, avatar: null, background: null };

const mine: { userId: string | null; shop: MyShop; asked: boolean; listeners: Set<() => void> } = {
  userId: null,
  shop: NOTHING,
  asked: false,
  listeners: new Set(),
};

function setMine(userId: string | null, shop: MyShop) {
  mine.userId = userId;
  mine.shop = shop;
  for (const listener of mine.listeners) listener();
}

runAfterSignOut(() => {
  mine.asked = false;
  worn.clear();
  setMine(null, NOTHING);
});

// Asks the server what you own and wear. Never throws: on a problem, what was known before stays.
export async function refreshMyShop(me: string | null | undefined): Promise<MyShop> {
  if (!me) return NOTHING;
  try {
    const { data, error } = await supabase.rpc('my_shop');
    if (error || !data) return mine.userId === me ? mine.shop : NOTHING;
    const raw = data as { owned?: string[]; map_icon?: string | null; profile_effect?: string | null; avatar?: string | null; background?: string | null };
    const shop: MyShop = { owned: new Set(raw.owned ?? []), mapIcon: raw.map_icon ?? null, profileEffect: raw.profile_effect ?? null, avatar: raw.avatar ?? null, background: raw.background ?? null };
    setMine(me, shop);
    return shop;
  } catch {
    return mine.userId === me ? mine.shop : NOTHING;
  }
}

const subscribe = (listener: () => void) => {
  mine.listeners.add(listener);
  return () => {
    mine.listeners.delete(listener);
  };
};

// What you own and wear (asked once per login, then kept up to date by buying and wearing).
export function useMyShop(): MyShop {
  const { userId: me } = useMe();
  const shop = useSyncExternalStore(subscribe, () => mine.shop, () => NOTHING);
  useEffect(() => {
    if (!me || (mine.asked && mine.userId === me)) return;
    mine.asked = true;
    void refreshMyShop(me);
  }, [me]);
  return me && mine.userId === me ? shop : NOTHING;
}

// ---------------------------------------------------------------------------
// The shop itself.
// ---------------------------------------------------------------------------

// Everything for sale that this app can draw (plus things you own that were taken off sale), in the shop's
// order – or null when this server has no shop, or it can't be loaded.
export async function fetchShop(me: string): Promise<{ items: ShopItem[]; mine: MyShop } | null> {
  try {
    const { data, error, status } = await supabase.from('shop_items').select('id, kind, name, price_coins, active, sort').order('sort').order('id');
    if (error) {
      if (noShopHere(error, status)) return null;
      throw error;
    }
    const shop = await refreshMyShop(me);
    const items = ((data ?? []) as { id: string; kind: ShopKind; name: string; price_coins: number; active: boolean }[])
      .map((row) => ({ id: row.id, kind: row.kind, name: row.name, price: row.price_coins, active: row.active }))
      .filter((item) => canDrawItem(item) && (item.active || shop.owned.has(item.id)));
    return { items, mine: shop };
  } catch {
    return null;
  }
}

// Buys one item for the price the screen showed. Throws with the server's short word on a problem
// (shopErrorText turns it into plain words). Your coins and what you own are fresh afterwards.
export async function buyShopItem(me: string, item: Pick<ShopItem, 'id' | 'price'>): Promise<void> {
  const { error } = await supabase.rpc('buy_shop_item', { item_id: item.id, expected_user_id: me, expected_price: item.price });
  // Also after a problem: the coins may have left even though the answer got lost.
  void refreshCoins(me);
  if (error) {
    void refreshMyShop(me);
    throw error;
  }
  await refreshMyShop(me);
}

// The kinds of thing you wear (one of each at a time). Stickers are sent, not worn.
export type WornKind = 'map_icon' | 'profile_effect' | 'avatar' | 'background';

// Puts an item on (or, with null, takes that kind off).
export async function wearShopItem(me: string, kind: WornKind, itemId: string | null): Promise<void> {
  const { error } = await supabase.rpc('wear_shop_item', { kind, item_id: itemId });
  if (error) throw error;
  worn.delete(me);
  await refreshMyShop(me);
}

// ---------------------------------------------------------------------------
// What other people are wearing (the map and profiles).
// ---------------------------------------------------------------------------

export type Worn = { mapIcon: string | null; profileEffect: string | null; avatar: string | null; background: string | null };

const NOT_WEARING: Worn = { mapIcon: null, profileEffect: null, avatar: null, background: null };
// Remembered for a few minutes, so opening the same profile or map again doesn't ask again.
const WORN_FOR_MS = 3 * 60 * 1000;
const worn = new Map<string, { at: number; value: Worn }>();

// What these people are wearing. Never throws: "nothing" is the answer when it can't load (or there's no shop).
// Only things this app can draw are given.
export async function fetchWornOf(people: readonly string[], now: number = Date.now()): Promise<Map<string, Worn>> {
  const answer = new Map<string, Worn>();
  const ask: string[] = [];
  for (const person of new Set(people)) {
    const known = worn.get(person);
    if (known && now - known.at < WORN_FOR_MS) answer.set(person, known.value);
    else ask.push(person);
  }
  if (ask.length === 0) return answer;
  try {
    const { data, error } = await supabase.rpc('shop_worn_of', { people: ask.slice(0, 200) });
    if (error) return answer;
    const rows = new Map(((data ?? []) as { user_id: string; map_icon: string | null; profile_effect: string | null; avatar?: string | null; background?: string | null }[]).map((row) => [row.user_id, row]));
    for (const person of ask.slice(0, 200)) {
      const row = rows.get(person);
      const value: Worn = row
        ? {
            mapIcon: row.map_icon && canDrawItem({ id: row.map_icon, kind: 'map_icon' }) ? row.map_icon : null,
            profileEffect: row.profile_effect && canDrawItem({ id: row.profile_effect, kind: 'profile_effect' }) ? row.profile_effect : null,
            avatar: row.avatar && canDrawItem({ id: row.avatar, kind: 'avatar' }) ? row.avatar : null,
            background: row.background && canDrawItem({ id: row.background, kind: 'background' }) ? row.background : null,
          }
        : NOT_WEARING;
      worn.set(person, { at: now, value });
      answer.set(person, value);
    }
  } catch {
    // Nothing shown is fine.
  }
  return answer;
}

// What one person is wearing right now, for a screen about them. You yourself: straight from what you own
// and wear (so a change shows at once).
export function wornNow(person: string, me: string | null, shop: MyShop): Worn | null {
  if (me && person === me) return { mapIcon: shop.mapIcon, profileEffect: shop.profileEffect, avatar: shop.avatar, background: shop.background };
  const known = worn.get(person);
  return known ? known.value : null;
}
