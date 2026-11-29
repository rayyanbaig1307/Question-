import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { supabase } from './supabase';

// ---------------------------------------------------------------------------
// See who's online 🟢 (friends only).
//
// While the app is open it tells the server "I'm here" when it comes to the front and every minute after that (one
// timer for the whole app, started from the (app) layout). Screens that show it – the Chat list, My friends and a
// one-on-one chat – ask the server which friends had the app open in the last hour, when they open and every minute
// while they're on screen. A friend is "Online now" when their app was open in the last 3 minutes, and "Active 5m
// ago" after that, up to 1 hour. "How long ago" comes from the server's clock, so a phone whose clock is a few
// minutes off still shows it right.
//
// The server (supabase/migrations/20270108000000_online.sql) does the real work: friends only, nobody in a block,
// and the "Show when I'm online" switch – off means nobody sees you and you see nobody. Until the server has it (an
// app update that arrives before the database change), everything here quietly shows nothing: no errors, and it
// only asks again every 10 minutes.
// ---------------------------------------------------------------------------

// While the app is open, it says "I'm here" this often.
export const PING_EVERY_MS = 60_000;
// The server saves a new time at most this often (20270108000000_online.sql), so a quick "I'm here" (the app came
// back to the front a few seconds after the last one) may not count.
export const SERVER_SAVES_EVERY_MS = 30_000;
// While a screen that shows it is open, it asks the server again this often.
export const ASK_EVERY_MS = 60_000;
// "Online now": the app was open in the last 3 minutes. It has to be longer than the oldest a time can look while
// the friend's app is open the whole time: up to PING_EVERY_MS + SERVER_SAVES_EVERY_MS between two saved times
// (Control Center or a Face ID prompt can make one "I'm here" not count), plus up to ASK_EVERY_MS before this phone
// asks again – 2½ minutes. With 2 minutes, a friend with the app open could blink to "Active 2m ago" for a moment.
export const ONLINE_FOR_MS = 3 * 60_000;
// "Active 5m ago": up to 1 hour. After that, nothing is shown.
export const ACTIVE_FOR_MS = 60 * 60_000;
// A screen that opens asks again only if the copy is older than this.
const FRESH_FOR_MS = 30_000;
// How often "Active 5m ago" counts up on screen.
const TICK_MS = 30_000;
// The server doesn't have it yet (or the owner switched it off): ask again at most this often.
export const WAIT_WHEN_MISSING_MS = 10 * 60_000;

// What a friend's picture and the chat header show.
export type Presence = {
  online: boolean; // the green dot ("Online now")
  label: string; // "Online now" or "Active 5m ago"
};

// "Online now" (seen in the last 3 minutes), "Active 5m ago" (up to 1 hour), or nothing (null).
export function presenceFor(seenAt: string | number | null | undefined, now: number = Date.now()): Presence | null {
  const at = typeof seenAt === 'number' ? seenAt : Date.parse(seenAt ?? '');
  if (!Number.isFinite(at)) return null;
  // A time a little ahead of the phone's clock is "just now".
  const age = Math.max(0, now - at);
  if (age < ONLINE_FOR_MS) return { online: true, label: 'Online now' };
  if (age >= ACTIVE_FOR_MS) return null;
  return { online: false, label: `Active ${Math.floor(age / 60_000)}m ago` };
}

// The answers that mean "this server has no See who's online": the function isn't there yet (PGRST202 or 42883,
// HTTP 404), or the owner switched it off by taking away access (42501 – the emergency off switch at the top of the
// migration). Anything else (no signal, a time-out, a server hiccup) is a real error, and the app keeps what it shows.
const NOT_THERE = new Set(['PGRST202', '42883', '42501']);
export function serverHasNoOnline(error: { code?: string } | null | undefined, status?: number): boolean {
  return status === 404 || NOT_THERE.has(error?.code ?? '');
}

// The phone's clock. Only used to count how long ago, from the moment an answer arrived (never compared with the
// server's own times).
const phoneNow = () => Date.now();

const appIsOpen = () => AppState.currentState !== 'background' && AppState.currentState !== 'inactive';

// ---------------------------------------------------------------------------
// "I'm here"
// ---------------------------------------------------------------------------

// Until when to skip "I'm here" because the server doesn't have it yet.
let pingsMissingUntil = 0;

// Tells the server you have the app open. Never throws; a lost answer just waits for the next minute.
export async function sayIAmHere(): Promise<void> {
  if (Date.now() < pingsMissingUntil) return;
  try {
    const { error, status } = await supabase.rpc('i_am_here');
    if (error && serverHasNoOnline(error, status)) pingsMissingUntil = Date.now() + WAIT_WHEN_MISSING_MS;
  } catch {
    // No signal: the next minute tries again.
  }
}

// Says "I'm here" now, and every minute while the app is open. Stops while the app is in the background and starts
// again (straight away) when it comes back. Gives back the way to stop (logging out).
export function startOnlinePings(): () => void {
  // A new start (a new login on this phone) never waits because of an answer the last account got.
  pingsMissingUntil = 0;
  let timer: ReturnType<typeof setInterval> | null = null;
  let stopped = false;
  const resume = () => {
    if (stopped || timer) return;
    void sayIAmHere();
    timer = setInterval(() => void sayIAmHere(), PING_EVERY_MS);
  };
  const pause = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };
  if (appIsOpen()) resume();
  const watch = AppState.addEventListener('change', (next) => (next === 'active' ? resume() : pause()));
  return () => {
    stopped = true;
    pause();
    watch.remove();
  };
}

// For the (app) layout only (one timer for the whole app): "I'm here" while you're logged in (`me`) and the app is
// open. Passing null (logged out) stops it.
export function useOnlinePings(me: string | null): void {
  useEffect(() => (me ? startOnlinePings() : undefined), [me]);
}

// ---------------------------------------------------------------------------
// Which friends are online (one shared copy for every screen)
// ---------------------------------------------------------------------------

type OnlineState = {
  owner: string | null; // the account this copy belongs to
  available: boolean | null; // does the server have it? (null: not known yet)
  seen: Map<string, number>; // friend's id → when they last had the app open (on this phone's clock)
};

const NOBODY_SEEN: Map<string, number> = new Map();
let state: OnlineState = { owner: null, available: null, seen: NOBODY_SEEN };
let loadedAt = 0;
let loading: Promise<void> | null = null;
// Until when not to ask, because the server doesn't have it yet.
let missingUntil = 0;
// Every change gets the next number; an answer older than the one on screen is dropped.
let requests = 0;
let shown = 0;
const listeners = new Set<() => void>();

// Shows `next`, unless something newer is already on screen. Says whether it was shown.
function publish(next: OnlineState, ticket: number): boolean {
  if (ticket < shown) return false;
  shown = ticket;
  state = next;
  listeners.forEach((listener) => listener());
  return true;
}

// A different account: forget the old one's copy straight away.
function startOver(me: string) {
  publish({ owner: me, available: null, seen: NOBODY_SEEN }, ++requests);
  loadedAt = 0;
  loading = null;
}

// Your friends who had the app open in the last hour (friend's id → when, on this phone's clock), or null when this
// server doesn't have it. The server says how many seconds ago by its own clock (seconds_ago), so "when" is worked
// out from the moment the answer arrived – a phone whose clock is wrong still gets "Online now" right. (seen_at is
// only used if seconds_ago is missing.)
export async function fetchFriendsOnline(): Promise<Map<string, number> | null> {
  const { data, error, status } = await supabase.rpc('friends_online');
  const arrived = phoneNow();
  if (error) {
    if (serverHasNoOnline(error, status)) return null;
    throw error;
  }
  const seen = new Map<string, number>();
  for (const row of (Array.isArray(data) ? data : []) as { friend_id?: unknown; seen_at?: unknown; seconds_ago?: unknown }[]) {
    if (!row || typeof row.friend_id !== 'string') continue;
    const ago = row.seconds_ago;
    const at =
      typeof ago === 'number' && Number.isFinite(ago) && ago >= 0
        ? arrived - ago * 1000
        : typeof row.seen_at === 'string'
          ? Date.parse(row.seen_at)
          : NaN;
    if (Number.isFinite(at)) seen.set(row.friend_id, at);
  }
  return seen;
}

// Ask again (only if the copy is older than 30 seconds, unless `force`). Never throws: when the server doesn't have
// it, nothing is shown and it waits 10 minutes before asking again; on any other failure the screens keep what they
// show.
export function refreshFriendsOnline(me: string, force = false): Promise<void> {
  if (!me) return Promise.resolve();
  if (state.owner !== me) startOver(me);
  if (state.available === false && Date.now() < missingUntil) return Promise.resolve();
  if (!force && Date.now() - loadedAt < FRESH_FOR_MS) return Promise.resolve();
  if (loading) return loading;
  const ticket = ++requests;
  const request = fetchFriendsOnline()
    .then((seen) => {
      // Dropped if the account changed meanwhile.
      if (state.owner !== me) return;
      if (seen === null) {
        missingUntil = Date.now() + WAIT_WHEN_MISSING_MS;
        if (publish({ owner: me, available: false, seen: NOBODY_SEEN }, ticket)) loadedAt = Date.now();
        return;
      }
      // An older answer (from before you turned the switch off, say) is dropped and doesn't count as fresh.
      if (publish({ owner: me, available: true, seen }, ticket)) loadedAt = Date.now();
    })
    .catch((error) => console.warn('Could not check who is online', error))
    .finally(() => {
      if (loading === request) loading = null;
    });
  loading = request;
  return request;
}

// The screens that show it right now. One timer asks again every minute while at least one is on screen and the app
// is open (never one timer per screen).
const watchers = new Set<{ me: string }>();
let askTimer: ReturnType<typeof setInterval> | null = null;
let appWatch: { remove: () => void } | null = null;

function newestWatcher(): { me: string } | undefined {
  let newest: { me: string } | undefined;
  for (const watcher of watchers) newest = watcher;
  return newest;
}

function startAsking() {
  if (askTimer || watchers.size === 0) return;
  askTimer = setInterval(() => {
    const watcher = newestWatcher();
    if (watcher) void refreshFriendsOnline(watcher.me, true);
  }, ASK_EVERY_MS);
}

function stopAsking() {
  if (askTimer) clearInterval(askTimer);
  askTimer = null;
}

// A screen that shows it came on screen: ask now (unless the copy is fresh), and every minute while it stays.
// Gives back the way to stop (the screen went away).
export function watchFriendsOnline(me: string): () => void {
  if (!me) return () => {};
  const watcher = { me };
  watchers.add(watcher);
  if (!appWatch) {
    appWatch = AppState.addEventListener('change', (next) => {
      if (next !== 'active') {
        stopAsking();
        return;
      }
      const newest = newestWatcher();
      if (newest) void refreshFriendsOnline(newest.me);
      startAsking();
    });
  }
  void refreshFriendsOnline(me);
  if (appIsOpen()) startAsking();
  return () => {
    watchers.delete(watcher);
    if (watchers.size > 0) return;
    stopAsking();
    appWatch?.remove();
    appWatch = null;
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const read = () => state;

const NOBODY: ReadonlyMap<string, Presence> = new Map();

// For screens: which friends are online or were active in the last hour (friend's id → "Online now" / "Active 5m
// ago"). `watch`: this screen is on screen now, so ask the server (now and every minute). A screen can also call
// watchFriendsOnline itself (from its useFocusEffect) and use this only to read. The words count up every 30 seconds.
export function useFriendsOnline(me: string, watch = false): ReadonlyMap<string, Presence> {
  // The answer depends on the clock and a shared copy that changes behind the scenes, so the React Compiler must
  // not keep an old one.
  'use no memo';
  const current = useSyncExternalStore(subscribe, read, read);
  // Only there to draw again every 30 seconds (the time itself is read fresh below).
  const [, setTick] = useState(0);
  const anyone = !!me && current.owner === me && current.seen.size > 0;

  useEffect(() => (watch && me ? watchFriendsOnline(me) : undefined), [me, watch]);

  useEffect(() => {
    if (!anyone) return;
    const timer = setInterval(() => setTick((tick) => tick + 1), TICK_MS);
    return () => clearInterval(timer);
  }, [anyone]);

  if (!me || current.owner !== me || current.available !== true || current.seen.size === 0) return NOBODY;
  const now = phoneNow();
  const presence = new Map<string, Presence>();
  for (const [id, at] of current.seen) {
    const shownNow = presenceFor(at, now);
    if (shownNow) presence.set(id, shownNow);
  }
  return presence;
}

// ---------------------------------------------------------------------------
// The "Show when I'm online" switch (Settings → Privacy & safety)
// ---------------------------------------------------------------------------

// Your switch: true (on, the default) or false. null = can't tell right now, or the server doesn't have it yet
// (Settings then hides the switch).
export async function fetchShowOnline(): Promise<boolean | null> {
  try {
    const { data, error } = await supabase.rpc('my_show_online');
    if (error) return null;
    return data !== false;
  } catch {
    return null;
  }
}

// Turn your switch on or off. Off: nobody sees you, and you don't see anyone (your friends' dots go at once).
// Throws if it couldn't be saved (Settings explains why). Gives back the setting the server saved.
export async function setShowOnline(me: string, show: boolean): Promise<boolean> {
  const { data, error } = await supabase.rpc('set_show_online', { show, expected_user_id: me });
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  if (state.owner === me) {
    if (!show) publish({ owner: me, available: true, seen: NOBODY_SEEN }, ++requests);
    // The next screen that shows it asks the server again.
    loadedAt = 0;
  }
  // Back on: say "I'm here" straight away (turning it off deleted your saved time), so friends see you now and not
  // only after the next minute.
  if (show && data !== false) void sayIAmHere();
  return data !== false;
}
