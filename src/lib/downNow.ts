import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { isClearRefusal } from './errors';
import { plansTabHere, plansTabVersion, recheckPlansTab, subscribePlansTab } from './plans';
import { supabase } from './supabase';
import type { DownNow } from './types';

// ---------------------------------------------------------------------------
// Down now 🟢: one tap tells your friends you're free to hang out right now.
//
// The server (supabase/migrations/20270104000000_down_now.sql, and 20270214000000_plans_tab.sql for the Plans tab)
// does all the real work: it sets the times, it turns it off by itself (after 3 hours from the Plans tab, 1 hour
// from the old button), and it only ever sends you your own status and your friends' (never anyone who blocked you
// or who you blocked, and never one that has ended). This file keeps one shared copy for every screen
// (your own status, and which friends are down until when), loads it again now and then, and hides the whole
// feature quietly when the server doesn't have it yet (an app update that arrives before the database change).
// ---------------------------------------------------------------------------

// 🙋 SWITCHED OFF since 8 Dec 2026 (the owner: "remove the I'm free now button everywhere since it's a useless
// feature"). While this is false the app never asks the server about Down now and acts exactly as if the server
// didn't have it: no 🙋 button on Home, no row on the friend map, no green "down" rings or "45m left" words, and
// friends who are down are not moved to the top of any list. Nothing on the server was changed or deleted. To bring
// it back: set this to true (one line, an app update is enough).
export const DOWN_NOW_SHOWN: boolean = false;

// 🙋 "I'm down" on the Plans tab (18 Dec 2026, the owner asked for the Plans tab): one big button, a row of friends
// who are down, and the thin bar on Home ("3 friends are down"). This switch is only for those. The old places above
// stay off: they use the old names in this file (useDownNow, setDownNow, listenForDownNow, refreshDownNow), which
// do nothing while DOWN_NOW_SHOWN is false. The Plans tab uses the new names (useDown, setDown, listenForDown,
// refreshDown). It needs no location and sends nobody a notification.
export const DOWN_ON_PLANS_TAB: boolean = true;

// How long it stays on before it turns off by itself. The Plans tab turns it on with the server's `set_down`
// (3 hours, supabase/migrations/20270214000000_plans_tab.sql); the old button used `set_down_now` (1 hour).
export const DOWN_HOURS = 3;
export const DOWN_NOW_HOURS = 1;

// You can turn it on at most this many times an hour (the server checks it).
export const DOWN_NOW_LIMIT = 10;

const HOUR_MS = 60 * 60 * 1000;
// The two ways to turn it on, each with its own length. The app never mixes them up: the time it shows straight
// away, and the check of the phone's clock, always use the length of the one that was really asked.
type DownWay = { fn: 'set_down' | 'set_down_now'; lengthMs: number };
const PLANS_TAB_WAY: DownWay = { fn: 'set_down', lengthMs: DOWN_HOURS * HOUR_MS };
const OLD_WAY: DownWay = { fn: 'set_down_now', lengthMs: DOWN_NOW_HOURS * HOUR_MS };
// A screen that opens loads it again only if the copy is older than this (unless it says "force").
const REFRESH_EVERY_MS = 30_000;
// While the friend map or the friends list is open, it's loaded again this often anyway (in case a live update
// got lost).
const LISTEN_REFRESH_MS = 60_000;
// Live updates that arrive close together make one load, this long after the first one.
const CHANGE_WAIT_MS = 800;
// How often the "45m left" words count down, and ended ones drop off.
const TICK_MS = 30_000;
// A phone clock this far off (or less) is just the time the answer took to arrive – not a wrong clock.
const CLOCK_SLACK_MS = 60_000;

type DownState = {
  owner: string | null; // the account this copy belongs to
  available: boolean | null; // does the server have Down now? (null: not known yet)
  mine: string | null; // when your own turns off by itself (null: off)
  friends: Map<string, string>; // friend's id → when theirs turns off by itself
  ids: Set<string>; // the row ids we know about (a live "deleted" update only carries the row's id)
};

const EMPTY_FRIENDS: Map<string, string> = new Map();
const EMPTY_IDS: Set<string> = new Set();

let state: DownState = { owner: null, available: null, mine: null, friends: EMPTY_FRIENDS, ids: EMPTY_IDS };
let loadedAt = 0;
let loading: Promise<void> | null = null;
// Turning it on or off right now (a second tap waits for the first one).
let changing = false;
// The server answered that it has no `set_down` (the database change for the Plans tab isn't there yet). The Plans
// tab then hides its "I'm down" button. The app never turns it on for 1 hour instead without saying so. Usually no
// tap is needed to find out: the plans list shows up front whether the server has the change (plans.ts,
// plansTabHere). Both are forgotten when the app comes back to the front, so a phone recovers by itself once the
// server has been updated.
let noSetDown = false;
// Live updates waiting to make their one load.
let changeTimer: ReturnType<typeof setTimeout> | null = null;
// Every change gets the next number; an answer older than the one on screen is dropped, so a slow old answer
// never brings back something a newer one took away.
let requests = 0;
let shown = 0;
// How far the phone's clock is from the server's. 0 for almost everyone: it's only set when the phone's clock is
// clearly wrong (set by hand, say), learned from the server's answer when you turn Down now on (see learnClock).
let clockFix = 0;
// Each listener gets its own channel name – two listeners on the same name break the realtime library.
let downListener = 0;
const listeners = new Set<() => void>();

function publish(next: DownState, ticket: number) {
  if (ticket < shown) return;
  shown = ticket;
  state = next;
  listeners.forEach((listener) => listener());
}

// A different account: forget the old one's copy straight away.
function startOver(me: string) {
  publish({ owner: me, available: null, mine: null, friends: EMPTY_FRIENDS, ids: EMPTY_IDS }, ++requests);
  loadedAt = 0;
  loading = null;
}

// The answers that mean "this server has no Down now": the table or the function isn't there yet (PGRST205 or
// 42P01 for the table, PGRST202 or 42883 for the function, HTTP 404), or the owner switched it off by taking away
// access (42501 – the emergency off switch at the top of the migration). Anything else (no signal, a time-out, a
// server hiccup) is a real error, and the app keeps what it shows.
const NO_DOWN_NOW = new Set(['PGRST205', '42P01', '42501', 'PGRST202', '42883']);
export function serverHasNoDownNow(error: { code?: string } | null | undefined, status?: number): boolean {
  return status === 404 || NO_DOWN_NOW.has(error?.code ?? '');
}

// The time by the server's clock (the phone's own clock, unless that is clearly wrong).
export function serverNow(): number {
  return Date.now() + clockFix;
}

// The server just turned yours on until `until`: `lengthMs` from its own "now" (3 hours from the Plans tab, 1 hour
// from the old button – or a little less, if it was already on). If the phone's clock can't be right – it says that
// time has already passed, or that more than that length is left – go by the server's clock from now on. Otherwise
// the phone's clock is fine. Without this, a phone whose clock is far ahead would show it as off straight away, and
// every tap would turn it on again – it could never be turned off. The length must be the real one: checking a
// 3-hour answer against 1 hour would "learn" a clock that is 2 hours wrong.
// (A clock that is ahead by less than the length can't be told from "it was already on, with less time left", so
// it is left alone: the status then only looks shorter on that one phone.)
function learnClock(until: string, sent: number, got: number, lengthMs: number) {
  const ends = Date.parse(until);
  if (!Number.isFinite(ends)) return;
  clockFix = ends <= got - CLOCK_SLACK_MS || ends > sent + lengthMs + CLOCK_SLACK_MS ? ends - lengthMs - sent : 0;
}

// Is this status still on? (`until` is when it turns off by itself.)
export function isDownActive(until: string | null | undefined, now: number = serverNow()): boolean {
  if (!until) return false;
  return Date.parse(until) > now;
}

// "45m left" (by the server's clock). The last minute says "1m left", never "0m left".
export function downTimeLeft(until: string): string {
  const minutes = Math.max(1, Math.floor((Date.parse(until) - serverNow()) / 60000));
  if (minutes < 60) return `${minutes}m left`;
  return `${Math.floor(minutes / 60)}h left`;
}

// For the big button on the Plans tab, where 3 hours is a long time: "2h 15m left", "2h left" or "45m left" (by the
// server's clock). The last minute says "1m left".
export function downTimeLeftLong(until: string): string {
  const minutes = Math.max(1, Math.floor((Date.parse(until) - serverNow()) / 60000));
  if (minutes < 60) return `${minutes}m left`;
  const rest = minutes % 60;
  return rest === 0 ? `${Math.floor(minutes / 60)}h left` : `${Math.floor(minutes / 60)}h ${rest}m left`;
}

// "🟢 Down now · 45m left" (or the short "🟢 Down · 45m left" for the map's little name tags).
export function downLabel(until: string, short = false): string {
  return `${short ? '🟢 Down' : '🟢 Down now'} · ${downTimeLeft(until)}`;
}

// Everyone you may see who is down right now (you and your friends), or null when this server has no Down now.
// The server never sends one that has ended.
export async function fetchDownNow(): Promise<DownNow[] | null> {
  const { data, error, status } = await supabase.from('down_now').select('id, user_id, until');
  if (error) {
    if (serverHasNoDownNow(error, status)) return null;
    throw error;
  }
  return (data ?? []) as DownNow[];
}

function fromRows(me: string, rows: DownNow[]): DownState {
  let mine: string | null = null;
  const friends = new Map<string, string>();
  const ids = new Set<string>();
  for (const row of rows) {
    if (!row || !row.user_id || !row.until) continue;
    if (row.id) ids.add(row.id);
    if (row.user_id === me) mine = row.until;
    else friends.set(row.user_id, row.until);
  }
  return { owner: me, available: true, mine, friends, ids };
}

// Load it again (only if the copy is older than 30 seconds, unless `force`). Never throws: when the server doesn't
// have Down now, it's quietly hidden; on any other failure the screens keep what they show.
function loadDown(me: string, force: boolean): Promise<void> {
  if (!me) return Promise.resolve();
  if (state.owner !== me) startOver(me);
  // Switched off everywhere: the same as a server without Down now (every screen hides it), and nothing is asked.
  if (!DOWN_NOW_SHOWN && !DOWN_ON_PLANS_TAB) {
    if (state.available !== false) {
      publish({ owner: me, available: false, mine: null, friends: EMPTY_FRIENDS, ids: EMPTY_IDS }, ++requests);
    }
    return Promise.resolve();
  }
  if (!force && Date.now() - loadedAt < REFRESH_EVERY_MS) return Promise.resolve();
  if (loading && !force) return loading;
  const ticket = ++requests;
  const request = fetchDownNow()
    .then((rows) => {
      // Dropped if the account changed meanwhile.
      if (state.owner !== me) return;
      loadedAt = Date.now();
      if (rows === null) {
        publish({ owner: me, available: false, mine: null, friends: EMPTY_FRIENDS, ids: EMPTY_IDS }, ticket);
        return;
      }
      const next = fromRows(me, rows);
      // While you're turning it on or off, your own status stays the way you just tapped it.
      if (changing) next.mine = state.mine;
      publish(next, ticket);
    })
    .catch((error) => console.warn('Could not check who is down now', error))
    .finally(() => {
      if (loading === request) loading = null;
    });
  loading = request;
  return request;
}

// The old places (Home's button, the friend map, the friends list): they load only while DOWN_NOW_SHOWN is on.
// While it is off this asks nothing and leaves the Plans tab's copy alone.
export function refreshDownNow(me: string, force = false): Promise<void> {
  if (!DOWN_NOW_SHOWN && DOWN_ON_PLANS_TAB) return Promise.resolve();
  return loadDown(me, force);
}

// The Plans tab and Home's thin bar: the same load, on their own switch.
export function refreshDown(me: string, force = false): Promise<void> {
  if (!DOWN_ON_PLANS_TAB) return Promise.resolve();
  return loadDown(me, force);
}

// Is this error "I'm down isn't on this server yet"? (Thrown by setDown; the Plans tab then hides the button –
// `canTurnOn` in useDown says the same.)
export function downNotAvailable(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { notAvailable?: unknown }).notAvailable === true;
}

// Only "the function isn't there" (not the off switch, which hides the whole feature).
const NO_FUNCTION = new Set(['PGRST202', '42883']);

// Turn your own status on or off, one of the two ways. Shows the change straight away, then what the server says.
// Gives back when it turns off by itself (null when it's off). On a "no", the screen goes back to how it was and
// the error is thrown (with the server's own words and code). When the answer got lost (no signal, or it took too
// long), the server may have made the change anyway, so it goes back to how it was and then asks the server what's
// true.
async function change(me: string, on: boolean, way: DownWay): Promise<string | null> {
  if (changing) return state.owner === me ? state.mine : null;
  if (state.owner !== me) startOver(me);
  changing = true;
  const before = state.mine;
  publish({ ...state, mine: on ? new Date(serverNow() + way.lengthMs).toISOString() : null }, ++requests);
  const putBack = (lost: boolean) => {
    if (state.owner !== me) return;
    publish({ ...state, mine: before }, ++requests);
    changing = false;
    if (lost) void loadDown(me, true);
  };
  try {
    const sent = Date.now();
    let answer;
    try {
      answer = await supabase.rpc(way.fn, { turn_on: on, expected_user_id: me });
    } catch (thrown) {
      // No answer at all.
      putBack(true);
      throw thrown;
    }
    const { data, error, status } = answer;
    if (error) {
      // The Plans tab's way isn't on this server yet (its database change hasn't been run). Go back to how it was
      // and say so – never turn it on the old 1-hour way instead. Friends who are down still show.
      if (way.fn === 'set_down' && (NO_FUNCTION.has(error.code ?? '') || (status === 404 && !error.code))) {
        noSetDown = true;
        putBack(false);
        throw Object.assign(new Error("I'm down isn't available right now."), { code: error.code, notAvailable: true });
      }
      if (serverHasNoDownNow(error, status)) {
        if (state.owner === me) {
          publish({ owner: me, available: false, mine: null, friends: EMPTY_FRIENDS, ids: EMPTY_IDS }, ++requests);
        }
        throw Object.assign(new Error(way.fn === 'set_down' ? "I'm down isn't available right now." : "Down now isn't available right now."), {
          code: error.code,
          notAvailable: true,
        });
      }
      // A clear "no" from the server (it has a code, or a 4xx answer), or an answer that got lost on the way.
      putBack(!isClearRefusal(error, status));
      throw Object.assign(new Error(error.message), { code: error.code });
    }
    const until = on && typeof data === 'string' ? data : null;
    if (until) learnClock(until, sent, Date.now(), way.lengthMs);
    changing = false;
    if (state.owner === me) {
      publish({ ...state, available: true, mine: until }, ++requests);
      // Turned on: load once more, so the app knows the new row (a live "deleted" update only carries its id).
      if (on) void loadDown(me, true);
    }
    return until;
  } finally {
    changing = false;
  }
}

// The old button (Home's 🙋, the friend map's row): on for 1 hour, or off.
export function setDownNow(me: string, on: boolean): Promise<string | null> {
  // Switched off: there is no button for it, so this never changes anything.
  if (!DOWN_NOW_SHOWN) return Promise.resolve(null);
  return change(me, on, OLD_WAY);
}

// "I'm down" on the Plans tab: on for 3 hours (it turns off by itself), or off. On a server that doesn't have it
// yet, the error says so (see downNotAvailable) and useDown's `canTurnOn` goes false, so the tab hides the button.
export function setDown(me: string, on: boolean): Promise<string | null> {
  if (!DOWN_ON_PLANS_TAB) return Promise.resolve(null);
  return change(me, on, PLANS_TAB_WAY);
}

// A live update about Down now (someone turned theirs on or off). A removed row only carries its random id, so one
// we never knew about (someone else's, not yours or a friend's) is ignored. Updates that come close together make
// one load.
export function downNowChanged(me: string, payload: { eventType?: string; old?: { id?: unknown } | null } | null): void {
  if (!me || state.owner !== me) return;
  if (payload?.eventType === 'DELETE') {
    const id = payload.old?.id;
    if (typeof id !== 'string' || !state.ids.has(id)) return;
  }
  if (changeTimer) return;
  changeTimer = setTimeout(() => {
    changeTimer = null;
    void loadDown(me, true);
  }, CHANGE_WAIT_MS);
}

// While the friend map or the friends list is open: load now, listen for live changes (on a channel of its own –
// if the server doesn't have the table, a shared channel would stop the screen's other live updates too), and load
// again every minute anyway. Gives back the way to stop.
export function listenForDownNow(me: string): () => void {
  // Switched off: nothing to listen to (no channel, no loads every minute).
  if (!DOWN_NOW_SHOWN) {
    if (me) void refreshDownNow(me);
    return () => {};
  }
  return listen(me);
}

// The same, for the Plans tab while it is the page on screen.
export function listenForDown(me: string): () => void {
  if (!DOWN_ON_PLANS_TAB) return () => {};
  return listen(me);
}

function listen(me: string): () => void {
  if (!me) return () => {};
  let stopped = false;
  let channel: ReturnType<typeof supabase.channel> | null = null;
  const openChannel = () => {
    // Only once the server is known to have Down now (no channel at all before the database change).
    if (stopped || channel || state.owner !== me || state.available !== true) return;
    channel = supabase
      .channel(`down-now-${me}-${++downListener}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'down_now' }, (payload) => downNowChanged(me, payload))
      .subscribe();
  };
  // A load that's already on its way for this account (a screen that just opened) is shared, not asked twice.
  const first = loading && state.owner === me ? loading : loadDown(me, true);
  void first.then(openChannel);
  const timer = setInterval(() => {
    void loadDown(me, true).then(openChannel);
  }, LISTEN_REFRESH_MS);
  return () => {
    stopped = true;
    clearInterval(timer);
    if (channel) supabase.removeChannel(channel);
    channel = null;
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const read = () => state;

type DownNowView = {
  available: boolean; // the server has Down now (false while that isn't known yet)
  checked: boolean; // the server has answered for this account (yes or no)
  mine: string | null; // when yours turns off by itself (null: off)
  friends: Map<string, string>; // friend's id → when theirs turns off by itself
};
const NOTHING: DownNowView = { available: false, checked: false, mine: null, friends: EMPTY_FRIENDS };
const NOT_HERE: DownNowView = { available: false, checked: true, mine: null, friends: EMPTY_FRIENDS };

// What a screen gets from the shared copy right now: only statuses that are still on, by the server's clock.
function viewOf(current: DownState, me: string): DownNowView {
  if (!me || current.owner !== me || current.available === null) return NOTHING;
  if (current.available !== true) return NOT_HERE;
  const now = serverNow();
  const friends = new Map<string, string>();
  for (const [id, until] of current.friends) if (isDownActive(until, now)) friends.set(id, until);
  return { available: true, checked: true, mine: isDownActive(current.mine, now) ? current.mine : null, friends };
}

// For the OLD places (Home's button, the friend map, the friends list, the invite screen): does the server have
// Down now, when does yours turn off (null: off), and which friends are down until when. Only ones still on. Loads
// when the screen opens (if `load` – Home's button loads by itself), and counts down every 30 seconds while anyone
// is down. While DOWN_NOW_SHOWN is off it always says "not here" and asks nothing – also when the Plans tab has
// its own copy loaded.
export function useDownNow(me: string, load = true): DownNowView {
  // The answer depends on the clock and a shared copy that changes behind the scenes, so the React Compiler must
  // not keep an old one.
  'use no memo';
  const current = useSyncExternalStore(subscribe, read, read);
  // Only there to draw again every 30 seconds (the time itself is read fresh below, by the server's clock).
  const [, setTick] = useState(0);
  const anything = DOWN_NOW_SHOWN && current.owner === me && (current.mine !== null || current.friends.size > 0);

  useEffect(() => {
    if (me && load) void refreshDownNow(me);
  }, [me, load]);

  useEffect(() => {
    if (!anything) return;
    const timer = setInterval(() => setTick((tick) => tick + 1), TICK_MS);
    return () => clearInterval(timer);
  }, [anything]);

  if (!DOWN_NOW_SHOWN && DOWN_ON_PLANS_TAB) return me ? NOT_HERE : NOTHING;
  return viewOf(current, me);
}

export type DownView = DownNowView & {
  // May the "I'm down" button be shown? False when the server has no Down now at all, and while the server isn't
  // known to have the Plans tab's database change: before the plans list has answered for the first time, when
  // that answer showed the change is missing, and after the server said it has no 3-hour `set_down`. (The row of
  // friends who are down can still show.) It is asked again when you come back to the app.
  canTurnOn: boolean;
};
const DOWN_NOTHING: DownView = { ...NOTHING, canTurnOn: false };
const DOWN_NOT_HERE: DownView = { ...NOT_HERE, canTurnOn: false };

// For the Plans tab and Home's thin bar (works while DOWN_NOW_SHOWN is off): your own "I'm down" (when it turns
// off by itself, null: off) and which friends are down until when. With `load` (pass "this page is on screen"), it
// loads when the page opens and when you come back to the app (at most every 30 seconds). It counts down every 30
// seconds while anyone is down – so call it only inside a small component of its own (the button, the row of
// faces, Home's thin bar), never in a whole page, or the whole page draws again every 30 seconds.
// `canTurnOn` needs the plans list to have answered once (the Plans tab and Home's bar both load it – see the note
// at the top of plans.ts).
export function useDown(me: string, load = true): DownView {
  'use no memo';
  const current = useSyncExternalStore(subscribe, read, read);
  // Draw again when the app learns whether the server has the Plans tab's database change.
  useSyncExternalStore(subscribePlansTab, plansTabVersion, plansTabVersion);
  const [, setTick] = useState(0);
  const anything = DOWN_ON_PLANS_TAB && current.owner === me && (current.mine !== null || current.friends.size > 0);

  useEffect(() => {
    if (!me || !load || !DOWN_ON_PLANS_TAB) return;
    void refreshDown(me);
    const app = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      // Back in the app: a "not here" from before is forgotten and asked again (the server may have been updated
      // meanwhile).
      recheckPlansTab();
      if (noSetDown) {
        noSetDown = false;
        // A new copy, so the page draws again.
        if (state.owner === me) publish({ ...state }, ++requests);
      }
      void refreshDown(me);
    });
    return () => app.remove();
  }, [me, load]);

  useEffect(() => {
    if (!anything) return;
    const timer = setInterval(() => setTick((tick) => tick + 1), TICK_MS);
    return () => clearInterval(timer);
  }, [anything]);

  if (!DOWN_ON_PLANS_TAB) return me ? DOWN_NOT_HERE : DOWN_NOTHING;
  const view = viewOf(current, me);
  if (view === NOTHING) return DOWN_NOTHING;
  if (view === NOT_HERE) return DOWN_NOT_HERE;
  return { ...view, canTurnOn: plansTabHere() && !noSetDown };
}

// The friends who are down, for the "Who's down" row: the one with the most time left first (so the row doesn't
// jump about as people run out), then by id.
export function downFriendList(friends: ReadonlyMap<string, string>): { id: string; until: string }[] {
  return [...friends]
    .map(([id, until]) => ({ id, until }))
    .sort((a, b) => Date.parse(b.until) - Date.parse(a.until) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
