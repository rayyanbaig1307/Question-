import { randomUUID } from 'expo-crypto';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { isClearRefusal } from './errors';
import { onNotificationArrived } from './notifications';
import { clockTime, startsAtFor, startsIn, timeLine, timePassed, whenLabel, type TimePick } from './pullUp';
import { reportContent } from './safety';
import { supabase } from './supabase';
import type { Plan, PlanJoin, Profile } from './types';

// The time helpers this file shares with Pull up (only the phone's own clock – nothing from the Pull up server part),
// so the Plans screens can take everything from this one file.
export { clockTime, defaultPick, stepPick, whenLabel, startsIn, startOfLocalDay, pickDaysAhead, timeLine, placeLine, PICK_STEP_MINUTES } from './pullUp';
export type { TimePick } from './pullUp';

// ---------------------------------------------------------------------------
// Plans board 📋: post a quick plan, like "gym at 6" or "anyone down for food?" – a short note and, if you want, a
// time. Your friends see it on their Plans board and tap "I'm in" (and can take it back), and you see who's in.
//
// The server (supabase/migrations/20270106000000_plans.sql) does all the real work: only friends see a plan (nobody
// blocked either way, and the same under-18 rule as Down now and Pull up), it sets the times, a plan disappears when
// its time has passed or 24 hours after it was posted (and is never sent once it's over), the names of other people
// who are in are only sent to people who are friends with them too, and it sends the notifications. This file keeps
// one shared copy for every screen, loads it again now and then, and hides the whole feature quietly when the server
// doesn't have it yet (an app update that arrives before the database change).
//
// The Plans tab (18 Dec 2026, supabase/migrations/20270214000000_plans_tab.sql) makes plans a new way – `makePlan`:
// a note, a place if you want, and a start time that may be "now". Such a plan stays up until 3 hours after it
// starts. The older way (`postPlan`: gone at its start, or after 24 hours with no time) is still here for the old
// screens and for phones that haven't updated. On a server without the new part, plans are read without the place
// and the tab hides "Make a plan" (`canMake` in usePlans) – it never quietly posts the old kind instead.
// ---------------------------------------------------------------------------

// The server's limits (it checks them too).
export const PLAN_NOTE_MAX = 100;
export const PLANS_OPEN_MAX = 3;
export const PLANS_PER_DAY = 10;
// Only the first 3 plans in any 24 hours send friends a notification.
export const PLAN_PUSHES_PER_DAY = 3;
// A plan disappears at its time, or this many hours after it was posted.
export const PLAN_HOURS = 24;
// A plan's time must be at least this many minutes away.
export const PLAN_MIN_LEAD_MINUTES = 5;
// A plan made on the Plans tab: the place is up to this long (it may be empty), the plan stays this many hours after
// it starts, and a start time up to this many minutes either side of now counts as "now".
export const PLAN_PLACE_MAX = 60;
export const PLAN_STAYS_HOURS = 3;
export const PLAN_NOW_SLACK_MINUTES = 5;
// How far ahead a plan made on the Plans tab may start – the same for all friends and for picked friends.
export const PLAN_AHEAD_HOURS = 24;
// At most this many "I'm in"s and take-backs on one plan in 10 minutes (taking it back always works).
export const PLAN_CHANGES_MAX = 10;

// The server's own words (the app shows them, and tests check they match the migration).
export const PLAN_GONE = 'This plan is over or was deleted.';
export const PLANS_FULL = 'You have 3 plans up already – delete one first.';
export const PLAN_SLOW_DOWN = 'Slow down – try again in a few minutes.';
export const PLAN_TIME_WORDS = {
  soon: 'That time is too soon or has passed – pick a later one.',
  far: 'Pick a time in the next 24 hours.',
} as const;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
// A screen that opens loads it again only if the copy is older than this (unless it says "force").
const REFRESH_EVERY_MS = 30_000;
// While the board or a plan is open, it's loaded again this often anyway (in case a live update got lost).
const LISTEN_REFRESH_MS = 60_000;
// Live updates that arrive close together make one load, this long after the first one.
const CHANGE_WAIT_MS = 800;
// How often "in 25m" counts down, and plans that are over drop off.
const TICK_MS = 30_000;
// At most this many of your friends' plans are loaded: the newest first, so a plan someone just posted is never the one
// left out. Your own plans are loaded on their own (the server allows 3 up at once; a few more here just in case), so
// a long list of friends' plans can never push yours out.
const MOST_PLANS = 200;
const MY_PLANS_MAX = 10;

// Exactly what the app reads. The "who's in" table links plans and profiles, so every link is named (otherwise the
// server can't tell which one is meant).
const PLAN_LINKS =
  'poster:profiles!plans_user_id_fkey(*),' +
  'joins:plan_joins!plan_joins_plan_id_fkey(id,user_id,created_at,person:profiles!plan_joins_user_id_fkey(*))';
export const PLAN_COLUMNS = 'id,user_id,note,place,starts_at,expires_at,created_at,joined_count,' + PLAN_LINKS;
// The same without the place, for a server from before the Plans tab (it has no `place` column yet).
export const PLAN_COLUMNS_NO_PLACE = 'id,user_id,note,starts_at,expires_at,created_at,joined_count,' + PLAN_LINKS;

// Your own "I'm in" while the server hasn't answered yet (the real row has a random id the app doesn't know yet).
const PENDING_JOIN_ID = 'mine-pending';

// ---------------------------------------------------------------------------
// The shared copy
// ---------------------------------------------------------------------------

type PlansState = {
  owner: string | null; // the account this copy belongs to
  available: boolean | null; // does the server have Plans? (null: not known yet)
  list: Plan[]; // what the screens show: the server's list, with your own taps on top
  ids: Set<string>; // the plan ids and "I'm in" row ids we know about (a live "deleted" update only carries one)
  leaving: Plan[]; // your plans you're deleting right now (already taken out of `list`)
  seenAt: number; // the newest friend's plan (its post time, by the server's clock) you saw on the board
};

const EMPTY_IDS: Set<string> = new Set();
let state: PlansState = { owner: null, available: null, list: [], ids: EMPTY_IDS, leaving: [], seenAt: 0 };
// The server's list as last loaded (without your taps that are still on their way).
let base: Plan[] = [];
// "I'm in" taps that are still on their way (plan id → in or out, when, and your profile), and your plans you are
// deleting right now. They're shown straight away, on top of the server's list.
const tapping = new Map<string, { joining: boolean; at: string; person: Profile | null }>();
const deleting = new Set<string>();
// The Home 📋 dot: friends' plans posted after this one count as new. Only kept while the app is open.
let seenAt = 0;
// Plans opened on their own screen that weren't in the list (with more than 200 friends' plans up): every load asks
// for them by id too, until they're over.
const opened = new Set<string>();
// ---------------------------------------------------------------------------
// Does this server have the Plans tab's database change? (supabase/migrations/20270214000000_plans_tab.sql)
//
// An app update can reach phones before that file has been run. Such a server has no `place` on a plan and none of
// the three new calls (`set_down`, `make_plan`, `invite_to_plan`), so the tab must hide "I'm down", "Make a plan"
// and "Pick friends" – up front, not after a tap that fails.
//
// How the app finds out: the first load of the plans list asks for the `place` column. The server either sends it
// (the change is there) or says the column is missing (it isn't). Until that first answer the three buttons stay
// hidden. This note lives here because this file is the one that learns it; Down now (downNow.ts) and "Today's
// plans" (todaysPlans.ts, for "Pick friends") read it from here. The server is the same for every account, so the
// note stays when the account changes.
//
// When the app comes back to the front, a "not here" is forgotten and asked again (recheckPlansTab), so a phone gets
// the buttons back by itself once the server has been updated. Nothing is forgotten on a server that has everything,
// so nothing flickers there.
// ---------------------------------------------------------------------------
// 'unknown': the plans list hasn't answered yet · 'here': the change is on this server · 'missing': it isn't.
let plansTab: 'unknown' | 'here' | 'missing' = 'unknown';
// The server said it has no `make_plan` (found out by a tap, on a server where the column check said "here").
let noMakePlan = false;
// Goes up with every change of the note, so screens know to draw again.
let plansTabChanges = 0;
const plansTabListeners = new Set<() => void>();

function plansTabChanged() {
  plansTabChanges += 1;
  plansTabListeners.forEach((listener) => listener());
}

// The plans list answered. `here`: did the server know the `place` column?
function plansTabChecked(here: boolean) {
  const next = here ? 'here' : 'missing';
  if (plansTab === next) return;
  plansTab = next;
  plansTabChanged();
}

// Is the Plans tab's database change known to be on this server? False until the plans list has answered once, and
// when that answer showed the `place` column is missing. "I'm down" and "Pick friends" are shown only when this
// says yes ("Make a plan" too – that is `canMake` in usePlans).
export function plansTabHere(): boolean {
  return plansTab === 'here';
}

// Not known yet (nothing has answered, or it was just forgotten): the next load of the plans list really asks.
export function plansTabUnknown(): boolean {
  return plansTab === 'unknown';
}

// The app came back to the front: forget every "not here", so the next load asks the server again. Says whether
// there was anything to forget. On a server that has everything this does nothing at all. (usePlans and useDown
// call it; any screen may.)
export function recheckPlansTab(): boolean {
  if (plansTab !== 'missing' && !noMakePlan) return false;
  plansTab = 'unknown';
  noMakePlan = false;
  plansTabChanged();
  return true;
}

// For screens (useSyncExternalStore): draw again when the note changes.
export function subscribePlansTab(listener: () => void): () => void {
  plansTabListeners.add(listener);
  return () => {
    plansTabListeners.delete(listener);
  };
}
export function plansTabVersion(): number {
  return plansTabChanges;
}

let loadedAt = 0;
let loading: Promise<boolean> | null = null;
// Was the load that is on its way asked WITH the place column? (Only such a load can say whether the server has the
// Plans tab's database change.)
let loadingAsksPlace = false;
// Live updates waiting to make their one load.
let changeTimer: ReturnType<typeof setTimeout> | null = null;
// Every load gets the next number; an answer older than the one on screen is dropped, so a slow old answer never
// brings back something a newer one (or a change you just made) took away.
let requests = 0;
let shownTicket = 0;
// Each listener gets its own channel name – two listeners on the same name break the realtime library.
let planListener = 0;
const listeners = new Set<() => void>();
// The phone's clock (read fresh each time a screen draws – see usePlans).
const phoneNow = () => Date.now();

// Your "I'm in" (or taking it back) on someone's plan, with the count changed to match.
function withJoin(plan: Plan, me: string, joining: boolean, at: string, person: Profile | null): Plan {
  const mine = plan.joins.find((join) => join.user_id === me);
  if (joining === !!mine) return plan;
  if (joining) {
    return {
      ...plan,
      joined_count: plan.joined_count + 1,
      joins: [...plan.joins, { id: PENDING_JOIN_ID, user_id: me, created_at: at, person }],
    };
  }
  return { ...plan, joined_count: Math.max(0, plan.joined_count - 1), joins: plan.joins.filter((join) => join !== mine) };
}

function publish(available: boolean | null = state.available) {
  const me = state.owner;
  const list = me
    ? base
        .filter((plan) => !deleting.has(plan.id))
        .map((plan) => {
          const tapped = tapping.get(plan.id);
          return tapped ? withJoin(plan, me, tapped.joining, tapped.at, tapped.person) : plan;
        })
    : [];
  const ids = new Set<string>();
  for (const plan of base) {
    ids.add(plan.id);
    for (const join of plan.joins) ids.add(join.id);
  }
  const leaving = me ? base.filter((plan) => deleting.has(plan.id)) : [];
  state = { owner: me, available, list, ids, leaving, seenAt };
  listeners.forEach((listener) => listener());
}

// A different account: forget the old one's copy straight away.
function startOver(me: string) {
  base = [];
  tapping.clear();
  deleting.clear();
  opened.clear();
  seenAt = 0;
  loadedAt = 0;
  loading = null;
  shownTicket = ++requests;
  state = { owner: me, available: null, list: [], ids: EMPTY_IDS, leaving: [], seenAt: 0 };
  publish(null);
}

// The answers that mean "this server has no Plans": the tables or the functions aren't there yet (PGRST205 or 42P01
// for a table, PGRST202 or 42883 for a function, HTTP 404), or the owner switched it off by taking away access (42501
// – the emergency off switch at the top of the migration). Anything else (no signal, a time-out, a server hiccup) is
// a real error, and the app keeps what it shows.
const NO_PLANS = new Set(['PGRST205', '42P01', '42501', 'PGRST202', '42883']);
export function serverHasNoPlans(error: { code?: string } | null | undefined, status?: number): boolean {
  return status === 404 || NO_PLANS.has(error?.code ?? '');
}

// "This table has no such column": the database's own code, and PostgREST's.
const NO_COLUMN = new Set(['42703', 'PGRST204']);
// Only "the function isn't there" (not the off switch, which hides the whole feature).
const NO_FUNCTION = new Set(['PGRST202', '42883']);

// Every plan you may see right now (yours, and your friends'), the soonest to disappear first – or null when this
// server has no Plans. Three asks at once: your friends' plans (the newest 200), your own (always all of them), and
// `extra` (plans asked for by id, see findPlan). The server never sends one that is over. Someone you can't see any
// more (for example they blocked you) comes back without a profile, and is left out.
// On a server from before the Plans tab (no `place` column) it asks once more without the place, remembers that
// (this is how the whole tab learns the database change is missing – see the note at the top), and every plan gets
// an empty place. An answer WITH the place says the change is there.
export async function fetchPlans(me: string, extra: string[] = []): Promise<Plan[] | null> {
  const ask = (columns: string) => {
    const asks = [
      supabase.from('plans').select(columns).neq('user_id', me).order('created_at', { ascending: false }).limit(MOST_PLANS),
      supabase.from('plans').select(columns).eq('user_id', me).order('expires_at', { ascending: true }).limit(MY_PLANS_MAX),
    ];
    if (extra.length > 0) asks.push(supabase.from('plans').select(columns).in('id', extra).limit(extra.length));
    return Promise.all(asks);
  };
  let withPlace = plansTab !== 'missing';
  let answers = await ask(withPlace ? PLAN_COLUMNS : PLAN_COLUMNS_NO_PLACE);
  if (withPlace && answers.some(({ error }) => NO_COLUMN.has(error?.code ?? ''))) {
    plansTabChecked(false);
    withPlace = false;
    answers = await ask(PLAN_COLUMNS_NO_PLACE);
  }
  for (const { error, status } of answers) {
    if (!error) continue;
    if (serverHasNoPlans(error, status)) {
      // No Plans at all here. Switched off by the owner (42501): that says nothing about the rest of the tab, so a
      // tap finds out. No table at all: the Plans tab's database change can't be there either.
      plansTabChecked(error.code === '42501');
      return null;
    }
    throw error;
  }
  // Every answer came back with the place column: the Plans tab's database change is on this server.
  if (withPlace) plansTabChecked(true);
  // Each plan once (one of yours, or one asked for by id, can be in two of the answers).
  const byId = new Map<string, Plan>();
  for (const { data } of answers) {
    for (const plan of (data ?? []) as unknown as Plan[]) {
      if (plan && plan.id && plan.poster && !byId.has(plan.id)) byId.set(plan.id, plan);
    }
  }
  return [...byId.values()]
    .sort((a, b) => Date.parse(a.expires_at) - Date.parse(b.expires_at))
    .map((plan) => ({
      ...plan,
      place: typeof plan.place === 'string' ? plan.place.trim() : '',
      joins: (plan.joins ?? []).filter((join) => join && join.person),
    }));
}

// Load it again (only if the copy is older than 30 seconds, unless `force`). Never throws: when the server doesn't
// have Plans, it's quietly hidden; on any other failure the screens keep what they show. Gives back whether the
// server answered (false: no signal, or another failure).
export function refreshPlans(me: string, force = false): Promise<boolean> {
  if (!me) return Promise.resolve(false);
  if (state.owner !== me) startOver(me);
  // While it isn't known whether the server has the Plans tab's database change (nothing has answered yet, or a
  // "not here" was just forgotten because the app came back to the front), this load must really ask.
  // (A load already on its way is shared as usual, unless it was asked without the place and so can't tell.)
  const mustAsk = plansTabUnknown();
  if (!force && !mustAsk && Date.now() - loadedAt < REFRESH_EVERY_MS) return Promise.resolve(true);
  if (loading && !force && !(mustAsk && !loadingAsksPlace)) return loading;
  loadingAsksPlace = plansTab !== 'missing';
  const ticket = ++requests;
  const extra = [...opened];
  const request: Promise<boolean> = fetchPlans(me, extra)
    .then((rows) => {
      // Dropped if the account changed meanwhile.
      if (state.owner !== me) return false;
      loadedAt = Date.now();
      // A plan asked for by id that didn't come back is over (or not yours to see any more): no need to ask again.
      for (const id of extra) {
        if (!rows?.some((plan) => plan.id === id)) opened.delete(id);
      }
      // An older answer than what's on screen (or than a change you just made): left out.
      if (ticket < shownTicket) return true;
      shownTicket = ticket;
      base = rows ?? [];
      publish(rows !== null);
      return true;
    })
    .catch((error) => {
      console.warn('Could not load plans', error);
      return false;
    })
    .finally(() => {
      if (loading === request) loading = null;
    });
  loading = request;
  return request;
}

// A plan's own screen, for a plan that isn't in the list (just opened from a notification, or more than 200 friends'
// plans are up): loads again, this time asking for that plan by id too (and with every load after this, until it's
// over). Gives back whether the server answered – then, if it still isn't in the list, it's over.
export function findPlan(me: string, id: string): Promise<boolean> {
  if (!me || !id) return Promise.resolve(false);
  if (state.owner !== me) startOver(me);
  opened.add(id);
  return refreshPlans(me, true);
}

// A live update about a plan (posted, someone in or out, deleted). A removed row only carries its random id, so one
// we never knew about (not yours, not a friend's) is ignored. Updates that come close together make one load. Also
// used when a Plans notification arrives while the app is open (payload null).
export function plansChanged(me: string, payload: { eventType?: string; old?: { id?: unknown } | null } | null): void {
  if (!me || state.owner !== me) return;
  if (payload?.eventType === 'DELETE') {
    const id = payload.old?.id;
    if (typeof id !== 'string' || !state.ids.has(id)) return;
  }
  if (changeTimer) return;
  changeTimer = setTimeout(() => {
    changeTimer = null;
    if (state.owner === me) void refreshPlans(me, true);
  }, CHANGE_WAIT_MS);
}

// While the board or a plan is open: load now, listen for live changes (on a channel of its own – if the server
// doesn't have the tables, a shared channel would stop the screen's other live updates too), and load again every
// minute anyway. Gives back the way to stop.
export function listenForPlans(me: string): () => void {
  if (!me) return () => {};
  let stopped = false;
  let channel: ReturnType<typeof supabase.channel> | null = null;
  const openChannel = () => {
    // Only once the server is known to have Plans (no channel at all before the database change).
    if (stopped || channel || state.owner !== me || state.available !== true) return;
    channel = supabase
      .channel(`plans-${me}-${++planListener}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'plans' }, (payload) => plansChanged(me, payload))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'plan_joins' }, (payload) => plansChanged(me, payload))
      .subscribe();
  };
  // A load that's already on its way for this account (a screen that just opened) is shared, not asked twice.
  const first = loading && state.owner === me ? loading : refreshPlans(me, true);
  void first.then(openChannel);
  const timer = setInterval(() => {
    void refreshPlans(me, true).then(openChannel);
  }, LISTEN_REFRESH_MS);
  return () => {
    stopped = true;
    clearInterval(timer);
    if (channel) supabase.removeChannel(channel);
    channel = null;
  };
}

// The board was opened (or closed): friends' plans you can see now are no longer "new", so the dot on Home's 📋
// goes away. It goes by the plans' own post times (the server's clock), so a phone clock that is off doesn't matter.
// Only kept while the app is open.
export function markPlansSeen(me: string): void {
  if (!me || state.owner !== me) return;
  let newest = seenAt;
  for (const plan of state.list) {
    if (plan.user_id !== me) newest = Math.max(newest, Date.parse(plan.created_at) || 0);
  }
  if (newest === seenAt) return;
  seenAt = newest;
  publish();
}

// ---------------------------------------------------------------------------
// Posting, "I'm in", deleting and reporting
// ---------------------------------------------------------------------------

// A new plan's id, made on the phone. The post screen keeps the same one for every try, so trying again after a lost
// answer can never post it twice.
export function newPlanId(): string {
  return randomUUID();
}

function notHere(code?: string) {
  return Object.assign(new Error("Plans aren't available right now."), { code });
}

// A post whose answer got lost (no signal, or it took too long) and the server couldn't be asked either: it may have
// been saved. The post screen then keeps everything as it is, so trying again posts exactly the same plan.
export function maybePosted(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { maybePosted?: unknown }).maybePosted === true;
}

// Saves a plan with one of the two server functions. Gives back when it disappears (the server's time). On a clear
// "no" the server's own words are thrown. When the answer got lost (no signal, or it took too long), the server may
// have saved it anyway, so it asks the server: if the plan is there, it was posted.
async function savePlan(me: string, id: string, fn: 'post_plan' | 'make_plan', args: Record<string, unknown>): Promise<string> {
  if (state.owner !== me) startOver(me);
  const lost = async (original: unknown): Promise<string> => {
    await refreshPlans(me, true);
    const posted = state.owner === me ? state.list.find((item) => item.id === id && item.user_id === me) : undefined;
    if (posted) return posted.expires_at;
    throw Object.assign(typeof original === 'object' && original !== null ? original : new Error(String(original)), { maybePosted: true });
  };
  let answer;
  try {
    answer = await supabase.rpc(fn, args);
  } catch (thrown) {
    // No answer at all.
    return lost(thrown);
  }
  const { data, error, status } = answer;
  if (error) {
    // The Plans tab's way isn't on this server yet (its database change hasn't been run): say so, and the tab hides
    // "Make a plan". It never posts the old kind of plan instead (that one disappears when it starts).
    if (fn === 'make_plan' && (NO_FUNCTION.has(error.code ?? '') || (status === 404 && !error.code))) {
      if (!noMakePlan) {
        noMakePlan = true;
        plansTabChanged();
      }
      if (state.owner === me) publish();
      throw Object.assign(notHere(error.code), { notAvailable: true });
    }
    if (serverHasNoPlans(error, status)) {
      // Not on this server (or switched off): the table itself says whether to hide Plans everywhere.
      void refreshPlans(me, true);
      throw Object.assign(notHere(error.code), { notAvailable: true });
    }
    const failure = Object.assign(new Error(error.message), { code: error.code });
    if (isClearRefusal(error, status)) throw failure;
    return lost(failure);
  }
  void refreshPlans(me, true);
  return typeof data === 'string' ? data : String(data ?? '');
}

// The older way (the old post screen): posts a plan that disappears at its time. `startsAt` null means no set time
// (it then stays 24 hours).
export function postPlan(me: string, plan: { id: string; note: string; startsAt: Date | null }): Promise<string> {
  return savePlan(me, plan.id, 'post_plan', {
    plan: plan.id,
    note_text: plan.note,
    starts: plan.startsAt ? plan.startsAt.toISOString() : null,
    expected_user_id: me,
  });
}

// The Plans tab's way: a plan for all your friends, with a place if you want (empty text = none). `startsAt` null
// means now (the server's own clock). It stays up until 3 hours after it starts. Gives back when it disappears.
// Keep the same `id` for every try (newPlanId), so trying again after a lost answer can never make it twice.
export function makePlan(me: string, plan: { id: string; note: string; place: string; startsAt: Date | null }): Promise<string> {
  return savePlan(me, plan.id, 'make_plan', {
    plan: plan.id,
    note_text: plan.note.trim(),
    place_text: plan.place.trim(),
    starts: plan.startsAt ? plan.startsAt.toISOString() : null,
    expected_user_id: me,
  });
}

// Is this error "making plans isn't on this server yet"? (Thrown by makePlan; `canMake` in usePlans says the same.)
export function plansNotAvailable(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { notAvailable?: unknown }).notAvailable === true;
}

// Tap "I'm in" on a friend's plan (joining = true), or take it back. Shows straight away, the count too. On a "no",
// or when the answer got lost, it goes back to how it was and asks the server what's true (the plan may be over, or
// the tap may have been saved after all). A second tap while one is still on its way does nothing. `myProfile` is
// shown as "You" in the list of who's in straight away. Gives back whether you're in.
export async function joinPlan(me: string, id: string, joining: boolean, myProfile: Profile | null = null): Promise<boolean> {
  if (state.owner !== me) startOver(me);
  const busy = tapping.get(id);
  if (busy) return busy.joining;
  const at = new Date().toISOString();
  tapping.set(id, { joining, at, person: myProfile });
  publish();
  const putBack = () => {
    if (state.owner !== me) return;
    tapping.delete(id);
    publish();
    void refreshPlans(me, true);
  };
  let result;
  try {
    result = await supabase.rpc('join_plan', { plan: id, joining, expected_user_id: me });
  } catch (thrown) {
    putBack();
    throw thrown;
  }
  const { data, error, status } = result;
  if (error) {
    putBack();
    if (serverHasNoPlans(error, status)) throw notHere(error.code);
    throw Object.assign(new Error(error.message), { code: error.code });
  }
  const saved = typeof data === 'boolean' ? data : joining;
  if (state.owner === me) {
    base = base.map((plan) => (plan.id === id ? withJoin(plan, me, saved, at, myProfile) : plan));
    tapping.delete(id);
    // A load that was asked before this may not have it: left out.
    shownTicket = ++requests;
    publish();
  }
  return saved;
}

// Delete your own plan: it's gone for everyone (nobody gets a notification). It goes away on screen straight away;
// on a "no", or when the answer got lost, it comes back and the server is asked what's true.
export async function deletePlan(me: string, id: string): Promise<void> {
  if (state.owner !== me) startOver(me);
  if (deleting.has(id)) return;
  deleting.add(id);
  publish();
  const putBack = () => {
    if (state.owner !== me) return;
    deleting.delete(id);
    publish();
    void refreshPlans(me, true);
  };
  let result;
  try {
    result = await supabase.rpc('delete_plan', { plan: id, expected_user_id: me });
  } catch (thrown) {
    putBack();
    throw thrown;
  }
  const { error, status } = result;
  if (error) {
    putBack();
    if (serverHasNoPlans(error, status)) throw notHere(error.code);
    throw Object.assign(new Error(error.message), { code: error.code });
  }
  if (state.owner === me) {
    base = base.filter((plan) => plan.id !== id);
    deleting.delete(id);
    shownTicket = ++requests;
    publish();
  }
}

// Report a friend's plan (the ⋯ menu → Report). The server saves the report about the person who posted it, with its
// own copy of the note and time, so the owner can still read what it said after it's gone. When the server doesn't
// have this yet, or the plan is already over or deleted, the report still goes in as a plain report about that
// person (the same as reporting their profile).
export async function reportPlan(me: string, plan: { id: string; user_id: string }, reason: string): Promise<void> {
  const { error, status } = await supabase.rpc('report_plan', { plan: plan.id, reason, expected_user_id: me });
  if (!error) return;
  if (serverHasNoPlans(error, status) || error.message === PLAN_GONE) {
    await reportContent({ reporterUserId: me, reportedUserId: plan.user_id, contentType: 'user', contentId: plan.user_id, reason });
    return;
  }
  throw Object.assign(new Error(error.message), { code: error.code });
}

// ---------------------------------------------------------------------------
// For screens
// ---------------------------------------------------------------------------

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const read = () => state;

export type PlansView = {
  available: boolean; // the server has Plans (false while that isn't known yet)
  checked: boolean; // the server has answered for this account (yes or no)
  list: Plan[]; // every plan that isn't over yet
  mine: Plan[]; // yours: ones with a time first (soonest first), then the others (newest first)
  friends: Plan[]; // your friends', in the same order
  fresh: number; // friends' plans posted since you last looked at the board that you're not in (the Home dot)
  deleting: Plan[]; // your plans you're deleting right now (no longer in `list`; the plan's own screen keeps
  // showing it until it goes back, instead of flashing "This plan is over")
  // The server has the Plans tab's way to make a plan (makePlan, with a place). False: hide "Make a plan". Known
  // from the first load (the `place` column), not from a failed tap; asked again when you come back to the app.
  canMake: boolean;
};
const NOTHING: PlansView = { available: false, checked: false, list: [], mine: [], friends: [], fresh: 0, deleting: [], canMake: false };
const NOT_HERE: PlansView = { available: false, checked: true, list: [], mine: [], friends: [], fresh: 0, deleting: [], canMake: false };

// Does the server have Plans, and which plans you may see (only ones that aren't over). With `load`, it loads when
// the screen opens, when you come back to the app (at most every 30 seconds) and when a Plans notification arrives
// while the app is open. Plans that are over drop off by the clock (checked every 30 seconds).
export function usePlans(me: string, load = true): PlansView {
  // The answer depends on the clock and a shared copy that changes behind the scenes, so the React Compiler must not
  // keep an old one.
  'use no memo';
  const current = useSyncExternalStore(subscribe, read, read);
  // Draw again when the app learns whether the server has the Plans tab's database change.
  useSyncExternalStore(subscribePlansTab, plansTabVersion, plansTabVersion);
  // Only there to draw again every 30 seconds (the time itself is read fresh below).
  const [, setTick] = useState(0);
  const anything = current.owner === me && current.list.length > 0;

  useEffect(() => {
    if (!me || !load) return;
    void refreshPlans(me);
    const app = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      // Back in the app: a "not here" from before is asked again (the server may have been updated meanwhile).
      recheckPlansTab();
      void refreshPlans(me);
    });
    const stopArrived = onNotificationArrived('plan', () => plansChanged(me, null));
    return () => {
      app.remove();
      stopArrived();
    };
  }, [me, load]);

  useEffect(() => {
    if (!anything) return;
    const timer = setInterval(() => setTick((tick) => tick + 1), TICK_MS);
    return () => clearInterval(timer);
  }, [anything]);

  if (!me || current.owner !== me || current.available === null) return NOTHING;
  if (current.available !== true) return NOT_HERE;
  const now = phoneNow();
  const list = current.list.filter((plan) => Date.parse(plan.expires_at) > now);
  const mine = sortPlans(list.filter((plan) => plan.user_id === me));
  const friends = sortPlans(list.filter((plan) => plan.user_id !== me));
  const fresh = friends.filter((plan) => Date.parse(plan.created_at) > current.seenAt && !isIn(plan, me)).length;
  return { available: true, checked: true, list, mine, friends, fresh, deleting: current.leaving, canMake: plansTabHere() && !noMakePlan };
}

// Are you in on this plan?
export function isIn(plan: Plan, me: string): boolean {
  return plan.joins.some((join) => join.user_id === me);
}

// Who's in: the people you can see by name (you first), and how many more there are that you can't see (people
// who aren't your friends; the count includes everyone).
export function planPeople(plan: Plan, me: string): { named: (PlanJoin & { person: Profile })[]; hidden: number } {
  const named = plan.joins
    .filter((join): join is PlanJoin & { person: Profile } => !!join.person)
    .sort((a, b) => Number(b.user_id === me) - Number(a.user_id === me));
  return { named, hidden: Math.max(0, plan.joined_count - named.length) };
}

const personName = (person: Profile) => person.display_name || person.username || 'A friend';

// The line about who's in: "Nobody's in yet" (yours) or "Be the first one in!" (a friend's), "3 people are in" (no
// names you can see), "You're in", "Sam is in", "You and Sam are in", "Sam and 2 more are in" or "You, Sam and 1
// more are in".
export function joinedLine(plan: Plan, me: string): string {
  const { named, hidden } = planPeople(plan, me);
  const names = named.map((join) => (join.user_id === me ? 'You' : personName(join.person)));
  const total = names.length + hidden;
  if (total === 0) return plan.user_id === me ? "Nobody's in yet" : 'Be the first one in!';
  if (names.length === 0) return total === 1 ? '1 person is in' : `${total} people are in`;
  if (hidden === 0 && names.length === 1) return names[0] === 'You' ? "You're in" : `${names[0]} is in`;
  if (hidden === 0 && names.length === 2) return `${names[0]} and ${names[1]} are in`;
  if (names[0] === 'You' && names.length >= 2) return `You, ${names[1]} and ${total - 2} more are in`;
  return `${names[0]} and ${total - 1} more are in`;
}

// Plans with a time first (the soonest first), then plans without one (the newest first). The same order every time.
export function sortPlans(list: Plan[]): Plan[] {
  return [...list].sort((a, b) => {
    if (a.starts_at && b.starts_at) {
      const soonest = Date.parse(a.starts_at) - Date.parse(b.starts_at);
      if (soonest !== 0) return soonest;
    } else if (a.starts_at || b.starts_at) {
      return a.starts_at ? -1 : 1;
    } else {
      const newest = Date.parse(b.created_at) - Date.parse(a.created_at);
      if (newest !== 0) return newest;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

// ---------------------------------------------------------------------------
// Times (always the phone's own clock)
// ---------------------------------------------------------------------------

// The time choices on the post screen. "No time" first; "Tonight 9 PM" only until 8:30 PM.
export type PlanTimeChoice = 'none' | '30m' | '1h' | 'tonight' | 'pick';

export function planTimeChoices(now: Date = new Date()): { key: PlanTimeChoice; label: string }[] {
  const choices: { key: PlanTimeChoice; label: string }[] = [
    { key: 'none', label: 'No time' },
    { key: '30m', label: 'In 30 min' },
    { key: '1h', label: 'In 1 hour' },
  ];
  if (now.getHours() * 60 + now.getMinutes() < 20 * 60 + 30) choices.push({ key: 'tonight', label: 'Tonight 9 PM' });
  choices.push({ key: 'pick', label: 'Pick a time' });
  return choices;
}

// When a choice is (null: no set time). "Tonight" and "Pick a time" are counted from `day`, the day they were picked on
// (see startsAtFor in src/lib/pullUp.ts).
export function planStartsAt(choice: PlanTimeChoice, pick: TimePick, now: Date = new Date(), day: Date = now): Date | null {
  return choice === 'none' ? null : startsAtFor(choice, pick, now, day);
}

// Why a time can't be posted: 'soon' (less than about 6 minutes away, or it has passed – the server needs 5), 'far'
// (more than 24 hours away), or null when it's fine (also for no set time).
export function planTimeProblem(at: Date | null, now: number = Date.now()): 'soon' | 'far' | null {
  if (!at) return null;
  if (at.getTime() < now + (PLAN_MIN_LEAD_MINUTES + 1) * MINUTE_MS) return 'soon';
  if (at.getTime() > now + PLAN_HOURS * HOUR_MS - MINUTE_MS) return 'far';
  return null;
}

// More than this far ahead, the time line only says the day and time ("Tomorrow at 8:00 AM", not "· in 14h").
const FAR_AHEAD_MS = 12 * HOUR_MS;

// "posted 5m ago", "posted 3h ago" or "posted just now".
function postedAgo(createdAt: string, now: number): string {
  const minutes = Math.floor(Math.max(0, now - Date.parse(createdAt)) / MINUTE_MS);
  if (minutes < 1) return 'posted just now';
  return minutes < 60 ? `posted ${minutes}m ago` : `posted ${Math.floor(minutes / 60)}h ago`;
}

// The time line on a plan: "⏰ Today at 6:00 PM · in 2h", "⏰ Tomorrow at 8:00 AM" (more than 12 hours away),
// "⏰ Starting now", "⏰ Started at 7:00 PM · happening now" (a plan from the Plans tab stays 3 hours after it
// starts), or for a plan with no set time "🙌 Any time · posted 5m ago".
export function planTimeLine(plan: Plan, now: Date = new Date()): string {
  if (!plan.starts_at) return `🙌 Any time · ${postedAgo(plan.created_at, now.getTime())}`;
  const diff = Date.parse(plan.starts_at) - now.getTime();
  if (diff > FAR_AHEAD_MS) return `⏰ ${whenLabel(plan.starts_at, now)}`;
  if (diff > MINUTE_MS) return `⏰ ${whenLabel(plan.starts_at, now)} · ${startsIn(plan.starts_at, now.getTime())}`;
  if (diff > -MINUTE_MS) return '⏰ Starting now';
  return `⏰ Started at ${clockTime(plan.starts_at)} · happening now`;
}

// When it disappears: "⌛ Stays up until 10:00 PM" (a plan from the Plans tab: 3 hours after it starts),
// "⌛ Disappears when it starts" (a plan from the older app goes at its time, and the line above already says the
// time), or "⌛ Disappears in 22h" / "in 40m" (no set time).
export function planGoneLine(plan: Plan, now: Date = new Date()): string {
  if (plan.starts_at) {
    const staysOn = Date.parse(plan.expires_at) - Date.parse(plan.starts_at) > MINUTE_MS;
    return staysOn ? `⌛ Stays up until ${clockTime(plan.expires_at)}` : '⌛ Disappears when it starts';
  }
  const minutes = Math.max(1, Math.ceil((Date.parse(plan.expires_at) - now.getTime()) / MINUTE_MS));
  return minutes < 60 ? `⌛ Disappears in ${minutes}m` : `⌛ Disappears in ${Math.floor(minutes / 60)}h`;
}

// ---------------------------------------------------------------------------
// The "Make a plan" sheet on the Plans tab: what, when, where
// ---------------------------------------------------------------------------

// The quick picks under "What?". Tapping one writes its note ("🍔 Food") into the box; the card shows the note.
export const PLAN_QUICK_PICKS = [
  { key: 'food', emoji: '🍔', label: 'Food' },
  { key: 'gym', emoji: '🏋️', label: 'Gym' },
  { key: 'chill', emoji: '🎮', label: 'Chill' },
  { key: 'study', emoji: '📚', label: 'Study' },
  { key: 'party', emoji: '🎉', label: 'Party' },
  { key: 'drive', emoji: '🚗', label: 'Drive' },
] as const;
export type PlanQuickPick = (typeof PLAN_QUICK_PICKS)[number];

// "🍔 Food" – what a quick pick writes as the plan's note.
export function quickPickNote(pick: { emoji: string; label: string }): string {
  return `${pick.emoji} ${pick.label}`;
}

// The "When?" choices on the sheet: Now · In 1 hour · Tonight (9 PM, only offered until 8:30 PM) · Pick a time.
export type PlanWhenChoice = 'now' | '1h' | 'tonight' | 'pick';

export function planWhenChoices(now: Date = new Date()): { key: PlanWhenChoice; label: string }[] {
  const choices: { key: PlanWhenChoice; label: string }[] = [
    { key: 'now', label: 'Now' },
    { key: '1h', label: 'In 1 hour' },
  ];
  if (now.getHours() * 60 + now.getMinutes() < 20 * 60 + 30) choices.push({ key: 'tonight', label: 'Tonight' });
  choices.push({ key: 'pick', label: 'Pick a time' });
  return choices;
}

// When a choice starts (null: now – the server's own clock). "Tonight" and "Pick a time" are counted from `day`, the
// day they were picked on (see startsAtFor in src/lib/pullUp.ts). Both makePlan and inviteToPlan take the answer.
export function planWhenStartsAt(choice: PlanWhenChoice, pick: TimePick, now: Date = new Date(), day: Date = now): Date | null {
  return startsAtFor(choice, pick, now, day);
}

// The words under the choices, so people see the real time: "Now", "Today at 9:00 PM", "Tomorrow at 8:00 AM".
export function planWhenWords(startsAt: Date | null, now: Date = new Date()): string {
  return startsAt ? whenLabel(startsAt, now) : 'Now';
}

// The app's own words for a time that can't be used on the sheet.
export const PLAN_WHEN_WORDS = {
  soon: 'That time has passed – pick a later one.',
  far: 'Pick a time in the next 24 hours.',
} as const;

// Why a time can't be used on the sheet: 'soon' (it has clearly passed), 'far' (more than 24 hours ahead), or null
// when it's fine ("now" always is). The 24 hours are for BOTH kinds of plan: the server refuses more for a plan for
// all friends (make_plan) and for a plan for picked friends (invite_to_plan) alike. The app stops a minute early, so
// a slow send can't tip over the server's limit.
// (A third value, "is it for all friends?", is still taken so older callers keep working. It changes nothing now.)
export function planWhenProblem(at: Date | null, now: number = Date.now(), _allFriends?: boolean): 'soon' | 'far' | null {
  if (!at) return null;
  if (timePassed(at, now)) return 'soon';
  if (at.getTime() > now + PLAN_AHEAD_HOURS * HOUR_MS - MINUTE_MS) return 'far';
  return null;
}

// The time line on a card in "Today's plans", the same words for both kinds of plan: "Today at 9:00 PM · in 2h",
// "Tomorrow at 8:00 AM", "Starting now", "Started at 7:00 PM · happening now" – or "Any time" for a plan from the
// older app that has no set time.
export function planWhenLine(startsAt: string | null, now: Date = new Date()): string {
  return startsAt ? timeLine(startsAt, now) : 'Any time';
}
