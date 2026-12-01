import { useEffect, useSyncExternalStore } from 'react';

import { supabase } from './supabase';

// ---------------------------------------------------------------------------
// Peek streak ⚡ (the owner, 1 Dec 2026).
//
// You and a friend each send the other a peek (taken with the camera) on the same day: that day counts. The days
// in a row are your peek streak with that friend. It shows next to their name straight away – the moment the second
// of you has sent a peek it says "⚡ 1" – in the Chat list and at the top of your chat with them:
//   ⚡ 12  – a streak of 12 days
//   😴 12  – you both missed yesterday: today is the last chance (the eyes are falling asleep)
// One missed day is free. Two in a row and it has ended. There is nothing to buy to get it back, and no alerts are
// sent about it (no "you're about to lose it" pressure – on purpose).
//
// THE SERVER counts (supabase/migrations/20270114000000_peek_streaks.sql), so a streak can't be faked. A photo from
// the camera roll, a text or anything in a group chat doesn't count. Until the server has it (an app update that
// arrives before the database change), everything here quietly shows nothing, and only asks again every 10 minutes.
// ---------------------------------------------------------------------------

export type PeekStreak = {
  friendId: string;
  days: number;
  // Yesterday was missed: today is the last chance.
  sleepy: boolean;
  // Today so far: you sent them a peek / they sent you one.
  sentToday: boolean;
  gotToday: boolean;
};

export const STREAK_ON = '⚡';
export const STREAK_SLEEPY = '😴';
// A streak shows from this many days: from the very first one (as soon as you've both sent a peek).
export const STREAK_SHOWS_FROM = 1;
// A little "well done" when a streak reaches one of these.
export const STREAK_MILESTONES: readonly number[] = [7, 30, 100, 365];
// A screen that opens asks the server again only if what it has is older than this.
export const FRESH_FOR_MS = 60_000;
// The server doesn't have it yet (or the owner switched it off): ask again at most this often.
export const WAIT_WHEN_MISSING_MS = 10 * 60_000;

// What stands next to the name: "⚡ 12", or "😴 12" when today is the last chance.
export function streakLabel(streak: Pick<PeekStreak, 'days' | 'sleepy'>): string {
  return `${streak.sleepy ? STREAK_SLEEPY : STREAK_ON} ${streak.days}`;
}

// What a screen reader says for it.
export function streakSpoken(streak: Pick<PeekStreak, 'days' | 'sleepy' | 'sentToday'>): string {
  const base = `Peek streak, ${streak.days} ${streak.days === 1 ? 'day' : 'days'}`;
  if (!streak.sleepy) return base;
  return `${base}. It ends today unless ${streak.sentToday ? 'they send you a peek' : 'you both send a peek'}`;
}

// Did the streak just reach a milestone? (Only when it went UP to it from a number we had seen before – never when the
// app has only just opened and sees the number for the first time.)
export function reachedMilestone(before: number | undefined, now: number): number | null {
  return before !== undefined && now > before && STREAK_MILESTONES.includes(now) ? now : null;
}

// "⚡ 7 days! You and Sam are on a peek streak"
export function milestoneWords(days: number, name: string): string {
  return `${STREAK_ON} ${days} days! You and ${name} are on a peek streak`;
}

// The answers that mean "this server has no peek streaks yet": the function isn't there yet (PGRST202 or 42883,
// HTTP 404), or the owner switched it off by taking away access (42501 – the emergency off switch at the top of the
// migration). Anything else (no signal, a time-out) is a real error, and the app keeps what it shows.
const NOT_THERE = new Set(['PGRST202', '42883', '42501']);
export function serverHasNoStreaks(error: { code?: string } | null | undefined, status?: number): boolean {
  return status === 404 || NOT_THERE.has(error?.code ?? '');
}

// Your streaks by friend, or null when this server doesn't have them yet.
export async function fetchPeekStreaks(): Promise<Map<string, PeekStreak> | null> {
  const { data, error, status } = await supabase.rpc('peek_streaks');
  if (error) {
    if (serverHasNoStreaks(error, status)) return null;
    throw error;
  }
  const byFriend = new Map<string, PeekStreak>();
  for (const row of (Array.isArray(data) ? data : []) as Record<string, unknown>[]) {
    if (!row || typeof row.friend_id !== 'string' || typeof row.days !== 'number' || row.days < STREAK_SHOWS_FROM) continue;
    byFriend.set(row.friend_id, {
      friendId: row.friend_id,
      days: Math.floor(row.days),
      sleepy: row.sleepy === true,
      sentToday: row.sent_today === true,
      gotToday: row.got_today === true,
    });
  }
  return byFriend;
}

// ---------------------------------------------------------------------------
// One shared copy for every screen (the Chat list and the open chat show the same number)
// ---------------------------------------------------------------------------

type State = { owner: string | null; available: boolean | null; byFriend: ReadonlyMap<string, PeekStreak> };
const NONE: ReadonlyMap<string, PeekStreak> = new Map();
let state: State = { owner: null, available: null, byFriend: NONE };
let loadedAt = 0;
let loading: { owner: string; request: Promise<void> } | null = null;
let missingUntil = 0;
// Every change gets the next number; an answer older than the one on screen is dropped.
let requests = 0;
let shown = 0;
const listeners = new Set<() => void>();
const milestoneListeners = new Set<(friendId: string, days: number) => void>();

function publish(next: State, ticket: number): boolean {
  if (ticket < shown) return false;
  shown = ticket;
  // A streak that just went up to 7, 30, 100… (same account, and we had a number for it before).
  const reached: [string, number][] = [];
  if (state.owner === next.owner && state.available === true && next.available === true) {
    for (const [friendId, streak] of next.byFriend) {
      const days = reachedMilestone(state.byFriend.get(friendId)?.days, streak.days);
      if (days !== null) reached.push([friendId, days]);
    }
  }
  state = next;
  listeners.forEach((listener) => listener());
  for (const [friendId, days] of reached) milestoneListeners.forEach((listener) => listener(friendId, days));
  return true;
}

// Ask again (only if the copy is older than a minute, unless `force` – a peek was just sent or arrived). A new
// account forgets the old copy straight away. Never throws: on a failure the screens keep what they show.
export function refreshPeekStreaks(me: string, force = false): Promise<void> {
  if (!me) return Promise.resolve();
  if (state.owner !== me) {
    publish({ owner: me, available: null, byFriend: NONE }, ++requests);
    loadedAt = 0;
    missingUntil = 0;
  }
  if (Date.now() < missingUntil) return Promise.resolve();
  if (!force && Date.now() - loadedAt < FRESH_FOR_MS) return Promise.resolve();
  if (loading && loading.owner === me) return loading.request;
  const ticket = ++requests;
  const request = fetchPeekStreaks()
    .then((byFriend) => {
      // Dropped if the account changed meanwhile.
      if (state.owner !== me) return;
      if (byFriend === null) {
        missingUntil = Date.now() + WAIT_WHEN_MISSING_MS;
        publish({ owner: me, available: false, byFriend: NONE }, ticket);
        return;
      }
      if (publish({ owner: me, available: true, byFriend }, ticket)) loadedAt = Date.now();
    })
    .catch((error) => console.warn('Could not check peek streaks', error))
    .finally(() => {
      if (loading?.request === request) loading = null;
    });
  loading = { owner: me, request };
  return request;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const read = () => state;

// For screens: your peek streaks by friend. `watch`: this screen is on screen now, so ask the server (unless the
// copy is fresh). Nothing at all until the server has it.
export function usePeekStreaks(me: string, watch = true): ReadonlyMap<string, PeekStreak> {
  // A shared copy that changes behind the scenes, so the React Compiler must not keep an old one.
  'use no memo';
  const current = useSyncExternalStore(subscribe, read, read);
  useEffect(() => {
    if (watch && me) void refreshPeekStreaks(me);
  }, [me, watch]);
  if (!me || current.owner !== me || current.available !== true) return NONE;
  return current.byFriend;
}

// Tells a screen when a streak has just reached 7, 30, 100… days (for a little "well done").
export function onPeekMilestone(listener: (friendId: string, days: number) => void): () => void {
  milestoneListeners.add(listener);
  return () => {
    milestoneListeners.delete(listener);
  };
}

// For tests: forget everything.
export function forgetPeekStreaks(): void {
  state = { owner: null, available: null, byFriend: NONE };
  loadedAt = 0;
  loading = null;
  missingUntil = 0;
  requests = 0;
  shown = 0;
}
