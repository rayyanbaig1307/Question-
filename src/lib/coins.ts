import { useEffect, useSyncExternalStore } from 'react';

import { runAfterSignOut, useMe } from './auth';
import { buyCoinPack, CAN_BUY_COINS, getCoinPackPrices, type BuyCoinsResult } from './plus';
import { supabase } from './supabase';

// ---------------------------------------------------------------------------
// Gold coins 🪙 – your balance, the coin packs, and everything coins can do.
//
// The server owns the coins. Every buy, spend, gift and refund is one row in the coin history
// (public.coin_ledger) and your balance is those rows added up. This file only ASKS the server to do things
// (send coins, unlock, boost, buy a badge) and shows what the server answers – the app can never change a
// balance itself. Coins are only for use inside Peekaboo and can never be turned back into money.
//
// If the database isn't updated yet, COINS simply stay hidden (`coinsHere` is false) instead of crashing.
// ---------------------------------------------------------------------------

// The gold look (the same in every theme): a dark page, gold for coin things, white words.
export const gold = {
  bg: '#0B0B0C',
  card: '#16171A',
  cardGold: '#1F1A0E',
  border: '#26272B',
  gold: '#F5C542',
  goldLight: '#FFE58A',
  goldDeep: '#B8860B',
  onGold: '#141005',
  text: '#FFFFFF',
  textMuted: '#A7A7AD',
} as const;

// Shown wherever coins are sold or spent (Apple asks for it, and so do the Terms).
export const COINS_SMALL_PRINT = 'Coins are only for use inside Peekaboo. They have no cash value and can’t be cashed out.';

// 1250 → "1,250"; 12400 → "12,400". (Balances can be below zero after a refund.)
export function coinText(coins: number): string {
  const whole = Math.trunc(coins);
  const digits = String(Math.abs(whole)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return whole < 0 ? `-${digits}` : digits;
}

// "1 coin", "50 coins".
export function coinsWord(coins: number): string {
  return `${coinText(coins)} ${Math.abs(coins) === 1 ? 'coin' : 'coins'}`;
}

// ---------------------------------------------------------------------------
// The server's short error words, in plain words.
// ---------------------------------------------------------------------------

const PLAIN: Record<string, string> = {
  not_enough_coins: "You don't have enough coins for that.",
  bad_amount: 'Pick how many coins to send (at least 1).',
  not_yourself: "You can't send coins to yourself.",
  no_such_person: "That person isn't on Peekaboo any more.",
  not_friends: 'You can only send coins to people you follow who follow you back.',
  blocked: "You can't send coins to this person.",
  not_allowed: "Coins aren't available on your account right now.",
  test_coins_stay: "Coins from test purchases can't be sent.",
  coins_on_hold: "Coins you just bought can't be sent yet. Please try again later.",
  gift_id_used: "That didn't go through. Please try again.",
  bad_gift: "That didn't go through. Please try again.",
  sharing_off: 'Turn on "Show me in Profile views" in Settings first.',
  sold_out: 'Sold out. They are all gone, forever.',
  already_owned: 'You already have this badge.',
  not_for_sale: "This isn't for sale right now.",
  no_such_drop: "This isn't for sale right now.",
};

const messageOf = (error: unknown): string =>
  typeof error === 'object' && error !== null && 'message' in error ? String((error as { message: unknown }).message) : String(error ?? '');

// The server's short word inside an error ('not_enough_coins', 'sold_out', …), or null.
export function coinErrorWord(error: unknown): string | null {
  const message = messageOf(error);
  for (const word of Object.keys(PLAIN)) if (message.includes(word)) return word;
  return null;
}

// Not enough coins? (Screens then offer "Get coins" instead of just saying no.)
export const needsMoreCoins = (error: unknown): boolean => coinErrorWord(error) === 'not_enough_coins';

// Plain words for a coin problem.
export function coinErrorText(error: unknown): string {
  const word = coinErrorWord(error);
  if (word) return PLAIN[word];
  const message = messageOf(error);
  if (/login has changed|log in again/i.test(message)) return 'Please log in again.';
  if (/network|fetch|timed? ?out/i.test(message)) return 'No internet. Try again.';
  return "That didn't work. Please try again.";
}

// "This server has no coins yet" (the database file hasn't been run): the function or table is unknown.
function noCoinsHere(error: { code?: string; message?: string } | null, status?: number): boolean {
  if (!error) return false;
  return status === 404 || error.code === 'PGRST202' || error.code === 'PGRST205' || error.code === '42883' || error.code === '42P01';
}

// A fresh id for one send / boost. Keep the SAME id for every try of the same tap, so trying again after a lost
// answer can never charge twice (the server does each id once).
export function newCoinId(): string {
  const bytes = new Uint8Array(16);
  (globalThis.crypto as { getRandomValues?: (array: Uint8Array) => void } | undefined)?.getRandomValues?.(bytes);
  if (bytes.every((byte) => byte === 0)) for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

// ---------------------------------------------------------------------------
// Your balance (kept in one place, so the chip and every screen update together).
// ---------------------------------------------------------------------------

type MyCoins = {
  userId: string | null;
  // null = not loaded yet.
  balance: number | null;
  // false once the server has said it has no coins at all (then nothing about coins is shown).
  here: boolean;
};
const NOBODY: MyCoins = { userId: null, balance: null, here: true };
let mine: MyCoins = NOBODY;
const watchers = new Set<() => void>();
const watch = (callback: () => void) => {
  watchers.add(callback);
  return () => {
    watchers.delete(callback);
  };
};
function setMine(next: MyCoins) {
  mine = next;
  watchers.forEach((callback) => callback());
}

let reading: { userId: string; done: Promise<void> } | null = null;

// Asks the server for your balance. Several screens asking at once share one question. Never throws.
export function refreshCoins(userId: string | null | undefined = mine.userId): Promise<void> {
  if (!userId) return Promise.resolve();
  if (mine.userId !== userId) setMine({ ...NOBODY, userId });
  // The server already said it has no coins: don't ask again (that would only fail again, on every tab switch).
  // It is asked again after logging out and in, or when the app starts again.
  if (!mine.here) return Promise.resolve();
  if (reading?.userId === userId) return reading.done;
  const done = (async () => {
    try {
      const { data, error, status } = await supabase.rpc('my_coins');
      if (mine.userId !== userId) return;
      if (error) {
        if (noCoinsHere(error, status)) setMine({ ...mine, here: false });
        return;
      }
      setMine({ userId, balance: Number(data ?? 0), here: true });
    } catch {
      // No internet: keep what we had.
    }
  })().finally(() => {
    if (reading?.done === done) reading = null;
  });
  reading = { userId, done };
  return done;
}

// The server just told us the new balance (after a send, a spend…): show it everywhere right away.
function showBalance(userId: string, balance: unknown) {
  const number = Number(balance);
  if (mine.userId === userId && Number.isFinite(number)) setMine({ userId, balance: number, here: true });
}

// After buying, the coins are added by the server a moment later (when the App Store's message arrives). Ask a
// few times, a little further apart each time, and stop as soon as the balance has changed.
let checks: ReturnType<typeof setTimeout>[] = [];
function checkBalanceSoon(userId: string) {
  checks.forEach((check) => clearTimeout(check));
  const before = mine.balance;
  checks = [1500, 4000, 8000, 15000, 30000, 60000].map((wait) =>
    setTimeout(() => {
      if (mine.userId !== userId || (mine.balance !== null && mine.balance !== before)) return;
      void refreshCoins(userId);
    }, wait),
  );
}

runAfterSignOut(() => {
  checks.forEach((check) => clearTimeout(check));
  checks = [];
  setMine(NOBODY);
});

// Your balance: a number, or null while it's loading. Loads it the first time it's needed.
export function useCoins(): number | null {
  'use no memo';
  const { userId } = useMe();
  const now = useSyncExternalStore(watch, () => mine);
  useEffect(() => {
    if (userId && (now.userId !== userId || now.balance === null)) void refreshCoins(userId);
  }, [userId, now.userId, now.balance]);
  return now.userId === userId ? now.balance : null;
}

// False when this server has no coins yet: hide the chip and every coin button.
export function useCoinsHere(): boolean {
  const now = useSyncExternalStore(watch, () => mine);
  return now.here;
}

// ---------------------------------------------------------------------------
// Coin packs (the store).
// ---------------------------------------------------------------------------

export type CoinPack = {
  productId: string;
  // How many coins you get in all (the bonus is inside this number).
  coins: number;
  bonus: number;
  // The App Store's price in your own money ("$4.99"). null = the App Store doesn't sell it here (yet).
  price: string | null;
  // The price in US dollars from our table – only a stand-in to show while the real price loads.
  priceUsd: number;
};

// True when coin packs can be bought on this phone.
export { CAN_BUY_COINS, type BuyCoinsResult };

// The packs for sale, smallest first, with the App Store's prices.
export async function fetchCoinPacks(): Promise<CoinPack[]> {
  const { data, error } = await supabase
    .from('coin_packs')
    .select('product_id, coins, bonus_coins, price_usd')
    .eq('active', true)
    .order('sort_order', { ascending: true });
  if (error) throw error;
  const rows = (data ?? []) as { product_id: string; coins: number; bonus_coins: number; price_usd: number | string }[];
  const prices = await getCoinPackPrices(rows.map((row) => row.product_id));
  return rows.map((row) => ({
    productId: row.product_id,
    coins: row.coins,
    bonus: row.bonus_coins,
    price: prices.get(row.product_id) ?? null,
    priceUsd: Number(row.price_usd),
  }));
}

// Opens Apple's sheet for one pack. 'bought' = paid: the coins show up a moment later by themselves.
// Problems throw an error with a plain message (show `error.message`).
export async function buyCoins(me: string, productId: string): Promise<BuyCoinsResult> {
  const result = await buyCoinPack(productId);
  if (result === 'bought') {
    void refreshCoins(me);
    checkBalanceSoon(me);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Sending coins to a friend.
// ---------------------------------------------------------------------------

// Sends whose answer never came (no internet, say): they may have gone through after all. Kept here, outside
// the screen, so that leaving the Send coins screen and opening it again still uses the SAME id for the same
// person and amount – then the server sends it at most once. Forgotten as soon as the send is known to be done,
// or the server has clearly said no (then nothing was sent). Only in memory, and per account.
const unsureSends = new Map<string, string>();
const sendKey = (me: string, to: string, coins: number) => `${me}|${to}|${coins}`;
runAfterSignOut(() => unsureSends.clear());

// The id of an earlier send of `coins` to `to` whose answer never came, or null.
export function unsureSendId(me: string, to: string, coins: number): string | null {
  return unsureSends.get(sendKey(me, to, coins)) ?? null;
}

// Sends coins to someone you follow who follows you back. `giftId` comes from newCoinId() (or unsureSendId) –
// keep it for every try of the same send. Gives back true when coins moved, false when this same send had
// already gone through.
export async function sendCoins(me: string, to: string, coins: number, giftId: string): Promise<boolean> {
  const key = sendKey(me, to, coins);
  unsureSends.set(key, giftId);
  let data: unknown;
  try {
    const answer = await supabase.rpc('send_coins', { receiver: to, coins, gift_id: giftId, expected_user_id: me });
    if (answer.error) throw answer.error;
    data = answer.data;
  } catch (error) {
    // The server said a clear no (one of its short words): nothing was sent, so this id is done with.
    if (coinErrorWord(error) && unsureSends.get(key) === giftId) unsureSends.delete(key);
    throw error;
  }
  if (unsureSends.get(key) === giftId) unsureSends.delete(key);
  const answer = (data ?? {}) as { balance?: number; sent?: boolean };
  showBalance(me, answer.balance);
  return answer.sent !== false;
}

export type CoinHistoryRow = {
  id: number;
  // Plus = coins in, minus = coins out.
  amount: number;
  // 'gift_undone': someone bought coins, they were given away, and then Apple gave the buyer their money back –
  // so the gift was taken back (minus for whoever got it, plus for whoever sent it).
  kind: 'purchase' | 'refund' | 'gift_sent' | 'gift_received' | 'gift_undone' | 'spend' | 'reward' | 'adjust';
  reason: string | null;
  createdAt: string;
  // For a gift: the other person (null if that account is gone).
  otherUser: string | null;
};

// Your coin history, newest first. For the next page pass the last row's id.
export async function fetchCoinHistory(beforeId?: number): Promise<CoinHistoryRow[]> {
  const { data, error } = await supabase.rpc('coin_history', { before_id: beforeId ?? null, page: 30 });
  if (error) throw error;
  return ((data ?? []) as { id: number; amount: number; kind: CoinHistoryRow['kind']; reason: string | null; created_at: string; other_user: string | null }[]).map(
    (row) => ({ id: Number(row.id), amount: row.amount, kind: row.kind, reason: row.reason, createdAt: row.created_at, otherUser: row.other_user }),
  );
}

// One history row in plain words ("Bought 550 coins", "Boosted a post"). Gifts are worded by the screen, which
// knows the other person's name.
export function coinHistoryText(row: Pick<CoinHistoryRow, 'kind' | 'reason' | 'amount'>): string {
  switch (row.kind) {
    case 'purchase':
      return `Bought ${coinsWord(row.amount)}`;
    case 'refund':
      return 'Refund from the App Store';
    case 'gift_sent':
      return 'Sent coins';
    case 'gift_received':
      return 'Got coins';
    case 'gift_undone':
      return 'A gift was undone because the purchase was refunded';
    case 'reward':
      if (row.reason === 'peekaboo_plus') return 'Coins with Peekaboo+';
      return 'Free coins';
    case 'spend':
      if (row.reason === 'who_viewed') return 'Saw who viewed you';
      if (row.reason === 'boost') return 'Boosted a post';
      if (row.reason === 'badge') return 'Bought a badge';
      if (row.reason === 'shop') return 'Bought in the shop';
      return 'Spent coins';
    default:
      return 'Coins';
  }
}

// ---------------------------------------------------------------------------
// "Who viewed you": pay coins to see the names for a few days.
// ---------------------------------------------------------------------------

// Unlocks the names on Profile views. Gives back until when, and whether coins were taken (false when the names
// were already unlocked, or you have Peekaboo+).
export async function unlockProfileViews(me: string): Promise<{ until: string | null; charged: boolean }> {
  const { data, error } = await supabase.rpc('unlock_profile_views', { expected_user_id: me });
  if (error) throw error;
  const answer = (data ?? {}) as { unlocked_until?: string | null; balance?: number; charged?: boolean };
  showBalance(me, answer.balance);
  return { until: answer.unlocked_until ?? null, charged: answer.charged === true };
}

// ---------------------------------------------------------------------------
// Limited badges ("Gold Eye #7 of 100").
// ---------------------------------------------------------------------------

export const GOLD_EYE = 'gold_eye';

export type BadgeDrop = {
  id: string;
  name: string;
  total: number;
  sold: number;
  left: number;
  price: number;
  // For sale right now (switched on and started).
  active: boolean;
  // Your own number, or null if you don't have one.
  mine: number | null;
};

// How a drop is doing, or null if it can't be loaded (or isn't on this server).
export async function fetchBadgeDrop(dropId: string = GOLD_EYE): Promise<BadgeDrop | null> {
  try {
    const { data, error } = await supabase.rpc('badge_drop_status', { drop_id: dropId });
    if (error || !data) return null;
    const raw = data as { id: string; name: string; total: number; sold: number; left: number; price_coins: number; active: boolean; mine: number | null };
    return { id: raw.id, name: raw.name, total: raw.total, sold: raw.sold, left: raw.left, price: raw.price_coins, active: raw.active, mine: raw.mine ?? null };
  } catch {
    return null;
  }
}

// Buys the next number of a drop. You see the number you'd get before (sold + 1) – nothing is random.
export async function buyBadge(me: string, dropId: string = GOLD_EYE): Promise<{ number: number; total: number; name: string }> {
  const { data, error } = await supabase.rpc('buy_badge', { drop_id: dropId, expected_user_id: me });
  if (error) throw error;
  const answer = data as { number: number; total: number; name: string; balance?: number };
  showBalance(me, answer.balance);
  return { number: answer.number, total: answer.total, name: answer.name };
}

export type OwnedBadge = { userId: string; dropId: string; name: string; number: number; total: number };

// "Gold Eye #7 of 100"
export const badgeText = (badge: Pick<OwnedBadge, 'name' | 'number' | 'total'>): string => `${badge.name} #${badge.number} of ${badge.total}`;

// The badges of some people (for profiles and lists). Never throws: no badges is the answer when it can't load.
export async function fetchBadgesOf(people: readonly string[]): Promise<OwnedBadge[]> {
  if (people.length === 0) return [];
  try {
    const { data, error } = await supabase.rpc('badges_of', { people: [...people].slice(0, 200) });
    if (error) return [];
    return ((data ?? []) as { user_id: string; drop_id: string; name: string; number: number; total: number }[]).map((row) => ({
      userId: row.user_id,
      dropId: row.drop_id,
      name: row.name,
      number: row.number,
      total: row.total,
    }));
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// The rich list 👑: who gave away the most coins this week. It starts over every Monday (00:00 UTC).
// Your score = all the coins you sent this week, minus the coins other people sent YOU before your last gift
// of this week (counting from 7 days before the week started). Never below zero. So coins that were handed to
// you and that you passed on don't count: nobody can climb by passing the same coins back and forth or round a
// ring of friends. Coins sent to you after your last gift change nothing, so a rival can't knock the leader off
// by sending them coins. (The full rule, and what it doesn't stop: supabase/migrations/20270221000000_rich_list.sql.)
// The server decides who you see: on 'everyone' only your own age group, your friends and yourself – never
// banned or blocked people, or anyone whose coins are below zero – and the places are numbered among the
// people you see.
// ---------------------------------------------------------------------------

export type RichScope = 'everyone' | 'community';
export type RichRow = { userId: string; rank: number; given: number };
export type RichList = {
  weekStart: string;
  // When this board starts over.
  weekEnd: string;
  // Up to 50, best first.
  top: RichRow[];
  // You: rank is null when you gave nothing this week.
  me: { rank: number | null; given: number };
};

// A week's board. `lastWeek` = the finished board of the week before (its top 10 wear the crown and badges now).
export async function fetchRichList(scope: RichScope, community?: string | null, lastWeek = false): Promise<RichList> {
  const { data, error } = await supabase.rpc('rich_list', {
    scope,
    community: scope === 'community' ? (community ?? null) : null,
    week_offset: lastWeek ? -1 : 0,
  });
  if (error) throw error;
  const raw = (data ?? {}) as {
    week_start: string;
    week_end: string;
    top?: { user_id: string; rank: number; given: number }[];
    me?: { rank: number | null; given: number };
  };
  return {
    weekStart: raw.week_start,
    weekEnd: raw.week_end,
    top: (raw.top ?? []).map((row) => ({ userId: row.user_id, rank: row.rank, given: Number(row.given) })),
    me: { rank: raw.me?.rank ?? null, given: Number(raw.me?.given ?? 0) },
  };
}

// "resets in 3d 4h" / "resets in 5h 12m" / "resets in 4m"
export function resetsInText(weekEnd: string, now: number = Date.now()): string {
  const minutes = Math.max(0, Math.floor((new Date(weekEnd).getTime() - now) / 60000));
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return `resets in ${days}d ${hours}h`;
  if (hours > 0) return `resets in ${hours}h ${minutes % 60}m`;
  return `resets in ${minutes}m`;
}

// Last week's winners among these people: rank 1 wears the gold crown this week, ranks 2–10 a top-10 badge.
// Never throws: nobody is a winner when it can't load.
export async function fetchRichBadges(people: readonly string[]): Promise<Map<string, { rank: number; given: number }>> {
  const winners = new Map<string, { rank: number; given: number }>();
  if (people.length === 0) return winners;
  try {
    const { data, error } = await supabase.rpc('rich_badges', { people: [...people].slice(0, 200) });
    if (error) return winners;
    for (const row of (data ?? []) as { user_id: string; rank: number; given: number }[]) {
      winners.set(row.user_id, { rank: row.rank, given: Number(row.given) });
    }
  } catch {
    // no winners shown
  }
  return winners;
}

// ---------------------------------------------------------------------------
// Boosts 🚀: pay coins so more PEOPLE see one of your posts. Priced by people, not by time: each person counts
// once, and the boost stops by itself when the number you paid for is reached. A boosted post shows up in
// other people's Home with a small "Sponsored" tag.
// ---------------------------------------------------------------------------

// The server's short words for a boost that can't be made, in plain words.
Object.assign(PLAIN, {
  bad_people: 'Pick how many people to reach.',
  too_few_people: 'Pick more people to reach.',
  too_many_people: "That's more people than one boost can reach.",
  not_your_post: 'You can only boost your own posts.',
  post_not_public: 'Only posts for Everyone on a public account can be boosted.',
  already_boosted: 'This post is already being boosted.',
  boost_id_taken: "That didn't go through. Please try again.",
  boost_id_needed: "That didn't go through. Please try again.",
  price_changed: 'The price just changed. Please check the new price.',
});

export type BoostPrices = { per100: number; min: number; max: number };

// What a boost costs right now (from the settings table, so the owner can change it without a new app).
export async function fetchBoostPrices(): Promise<BoostPrices> {
  const { data, error } = await supabase
    .from('coin_settings')
    .select('key, value')
    .in('key', ['boost_price_per_100', 'boost_min_people', 'boost_max_people']);
  if (error) throw error;
  const found = new Map(((data ?? []) as { key: string; value: number }[]).map((row) => [row.key, row.value]));
  return {
    per100: found.get('boost_price_per_100') ?? 10,
    min: found.get('boost_min_people') ?? 100,
    max: found.get('boost_max_people') ?? 100000,
  };
}

// The price of reaching this many people. (The server works out the real price itself; this is for showing.)
export const boostPrice = (people: number, prices: Pick<BoostPrices, 'per100'>): number => Math.ceil(people / 100) * prices.per100;

export type Boost = {
  id: string;
  postId: string | null;
  // How many people were paid for, and how many have seen it so far.
  peoplePaid: number;
  peopleShown: number;
  coins: number;
  createdAt: string;
  // null while it is still running.
  endedAt: string | null;
};

type BoostRow = { id: string; post_id: string | null; people_paid: number; people_shown: number; coins: number; created_at: string; ended_at: string | null };
const readBoost = (row: BoostRow): Boost => ({
  id: row.id,
  postId: row.post_id,
  peoplePaid: row.people_paid,
  peopleShown: row.people_shown,
  coins: row.coins,
  createdAt: row.created_at,
  endedAt: row.ended_at,
});

// Boosts one of your own posts to `people` people (a multiple of 100). `boostId` comes from newCoinId() – keep
// it for every try of the same tap, so it can never be paid for twice. `coins` = the price the "Are you sure?"
// step showed: if the price has changed since, the server takes nothing and says 'price_changed'.
export async function boostPost(me: string, postId: string, people: number, boostId: string, coins: number): Promise<Boost> {
  const { data, error } = await supabase.rpc('boost_post', { post: postId, people, boost_id: boostId, expected_user_id: me, expected_coins: coins });
  if (error) throw error;
  const answer = data as BoostRow & { balance?: number };
  showBalance(me, answer.balance);
  return readBoost(answer);
}

// Your boosts, newest first (for the progress list).
export async function fetchMyBoosts(): Promise<Boost[]> {
  const { data, error } = await supabase.rpc('my_boosts');
  if (error) throw error;
  return ((data ?? []) as BoostRow[]).map(readBoost);
}

// The next sponsored post for YOUR Home, or null when there is none for you right now. Asking counts as one
// person having seen it, so only ask when the post is really going to be shown. `onScreen` = post ids already
// in the list (never given twice). Never throws.
export async function fetchNextSponsored(onScreen: readonly string[]): Promise<{ boostId: string; postId: string } | null> {
  try {
    const { data, error } = await supabase.rpc('next_sponsored', { skip: [...onScreen] });
    if (error || !data) return null;
    const answer = data as { boost_id?: string; post_id?: string };
    return answer.boost_id && answer.post_id ? { boostId: answer.boost_id, postId: answer.post_id } : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// The balance chip and the coin history screen.
// ---------------------------------------------------------------------------

// The balance in as few letters as possible, for the small chip at the top of a page: "1,250" stays as it is,
// above 9,999 it gets short – 12,400 → "12.4k", 3,000,000 → "3M". Always cut down, never rounded up, so the
// chip can't show more coins than you have. `tight` (a very narrow phone): short already above 999 – "1.2k".
export function coinChipText(coins: number, tight = false): string {
  const whole = Math.trunc(coins);
  const size = Math.abs(whole);
  if (size <= (tight ? 999 : 9999)) return coinText(whole);
  const [unit, letter] = size >= 1_000_000 ? [1_000_000, 'M'] : [1000, 'k'];
  const tenths = Math.floor((size * 10) / unit);
  const short = tenths % 10 === 0 ? String(tenths / 10) : (tenths / 10).toFixed(1);
  return `${whole < 0 ? '-' : ''}${short}${letter}`;
}

// The @usernames of these people, by id (for "Sent to maya" in the coin history). Accounts that are gone are
// simply missing. Never throws: without a name the screen says "someone".
// (The asking is done by fetchCoinPeople, further down – the one place that looks people up for coin screens.)
export async function fetchCoinNames(people: readonly string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  try {
    for (const [id, person] of await fetchCoinPeople(people)) if (person.username) names.set(id, person.username);
  } catch {
    // No internet, or the server said no: no names this time.
  }
  return names;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// The day of a history row on this phone's clock: "Today", "Yesterday", "3 Dec", or "3 Dec 2025" for another year.
export function coinDayText(iso: string, now: Date = new Date()): string {
  const when = new Date(iso);
  if (Number.isNaN(when.getTime())) return '';
  const dayNumber = (date: Date) => Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000);
  const ago = dayNumber(now) - dayNumber(when);
  if (ago === 0) return 'Today';
  if (ago === 1) return 'Yesterday';
  const day = `${when.getDate()} ${MONTHS[when.getMonth()]}`;
  return when.getFullYear() === now.getFullYear() ? day : `${day} ${when.getFullYear()}`;
}

// A history row's amount with its sign: 550 → "+550", -50 → "-50".
export function coinSignedText(amount: number): string {
  return amount > 0 ? `+${coinText(amount)}` : coinText(amount);
}

// ---------------------------------------------------------------------------
// "Who viewed you": how many days the names stay unlocked after paying.
// ---------------------------------------------------------------------------

// From the settings table (so the owner can change it without a new app). 7 when it can't be read.
export async function fetchWhoViewedDays(): Promise<number> {
  try {
    const { data, error } = await supabase.from('coin_settings').select('key, value').in('key', ['who_viewed_days']);
    if (error) return 7;
    const days = Number(((data ?? []) as { key: string; value: number }[]).find((row) => row.key === 'who_viewed_days')?.value);
    return Number.isFinite(days) && days >= 1 ? Math.floor(days) : 7;
  } catch {
    return 7;
  }
}

// ---------------------------------------------------------------------------
// The people behind a list of ids (names and photos for the rich list, names for the coin history).
// Ids that can't be read (a deleted account, someone you can't see) are simply not in the answer.
// Throws when the server can't be asked (fetchCoinNames, above, turns that into "no names").
// ---------------------------------------------------------------------------
export type CoinPerson = { id: string; username: string; display_name: string; avatar_path: string | null };

export async function fetchCoinPeople(ids: readonly string[]): Promise<Map<string, CoinPerson>> {
  const found = new Map<string, CoinPerson>();
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return found;
  const { data, error } = await supabase.from('profiles').select('id, username, display_name, avatar_path').in('id', wanted);
  if (error) throw error;
  for (const person of (data ?? []) as CoinPerson[]) found.set(person.id, person);
  return found;
}
