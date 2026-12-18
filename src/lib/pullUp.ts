import { randomUUID } from 'expo-crypto';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { localDay } from './drop';
import { isClearRefusal } from './errors';
import { onNotificationArrived } from './notifications';
import { reportContent } from './safety';
import { supabase } from './supabase';
import type { Profile, PullUp, PullUpAnswer, PullUpInvitee } from './types';

// ---------------------------------------------------------------------------
// Pull up 📍: invite a friend (or a few friends) to a hangout – a short note, a place and a time. They get a
// notification and tap "I'm coming" or "Can't make it", and you see who's coming.
//
// The server (supabase/migrations/20270105000000_pull_up.sql) does all the real work: only friends can be invited
// (nobody blocked either way, and the same under-18 rule as Down now), it sets the times, a pull up ends 6 hours
// after its start time and is never sent once it has ended, the names of other invited people are only sent to
// people who are friends with them too, and it sends the notifications. This file keeps one shared copy for every
// screen, loads it again now and then, and hides the whole feature quietly when the server doesn't have it yet (an
// app update that arrives before the database change).
//
// The Plans tab (18 Dec 2026, supabase/migrations/20270214000000_plans_tab.sql) calls this "a plan for picked
// friends" and sends it a new way – `inviteToPlan`: the place may be left empty, and it ends 3 hours after its start.
// It is saved in the same tables, so it shows here and in "Today's plans" alike. The older way (`sendPullUp`: a place
// is needed, 6 hours) is still here for the old screens and for phones that haven't updated. On a server without
// the new part the tab hides picking friends (`canInvite` in usePullUps) – it never quietly sends the old kind.
// ---------------------------------------------------------------------------

// The server's limits (it checks them too).
export const PULL_UP_MAX_FRIENDS = 12;
export const PULL_UP_NOTE_MAX = 100;
export const PULL_UP_PLACE_MAX = 60;
export const PULL_UPS_PER_DAY = 10;
export const PULL_UP_PEOPLE_PER_DAY = 60;
// A pull up ends this many hours after its start time.
export const PULL_UP_HOURS = 6;
// A plan for picked friends (inviteToPlan) ends this many hours after its start time.
export const INVITE_HOURS = 3;

const MINUTE_MS = 60_000;
// A screen that opens loads it again only if the copy is older than this (unless it says "force").
const REFRESH_EVERY_MS = 30_000;
// While the Inbox or a pull up is open, it's loaded again this often anyway (in case a live update got lost).
const LISTEN_REFRESH_MS = 60_000;
// Live updates that arrive close together make one load, this long after the first one.
const CHANGE_WAIT_MS = 800;
// How often "in 25m" counts down, and ended ones drop off.
const TICK_MS = 30_000;

// Exactly what the app reads. The invited people table links pull ups and profiles, so every link is named
// (otherwise the server can't tell which one is meant).
export const PULL_UP_COLUMNS =
  'id,sender_id,note,place,starts_at,ends_at,created_at,invited_count,going_count,cant_count,' +
  'sender:profiles!pull_ups_sender_id_fkey(*),' +
  'invitees:pull_up_invitees!pull_up_invitees_pull_up_id_fkey(id,user_id,answer,answered_at,person:profiles!pull_up_invitees_user_id_fkey(*))';

// ---------------------------------------------------------------------------
// The shared copy
// ---------------------------------------------------------------------------

type PullUpState = {
  owner: string | null; // the account this copy belongs to
  available: boolean | null; // does the server have Pull up? (null: not known yet)
  list: PullUp[]; // what the screens show: the server's list, with your own taps on top
  ids: Set<string>; // the pull up ids and invited-row ids we know about (a live "deleted" update only carries one)
  leaving: PullUp[]; // your pull ups you're calling off right now (already taken out of `list`)
};

const EMPTY_IDS: Set<string> = new Set();
let state: PullUpState = { owner: null, available: null, list: [], ids: EMPTY_IDS, leaving: [] };
// The server's list as last loaded (without your taps that are still on their way).
let base: PullUp[] = [];
// Answers you just tapped that are still on their way (pull up id → the answer and when), and pull ups you are
// calling off right now. They're shown straight away, on top of the server's list.
const answering = new Map<string, { answer: PullUpAnswer; at: string }>();
const cancelling = new Set<string>();
// The server answered that it has no `invite_to_plan` (the database change for the Plans tab isn't there yet). The
// server is the same for every account, so this stays when the account changes. It is forgotten when the app comes
// back to the front (see usePullUps), so a phone recovers by itself once the server has been updated.
// (Whether the server has the change at all is known up front from the plans list – see plans.ts, plansTabHere.)
let noInviteToPlan = false;
let loadedAt = 0;
let loading: Promise<boolean> | null = null;
// Live updates waiting to make their one load.
let changeTimer: ReturnType<typeof setTimeout> | null = null;
// Every load gets the next number; an answer older than the one on screen is dropped, so a slow old answer never
// brings back something a newer one (or a change you just made) took away.
let requests = 0;
let shownTicket = 0;
// Each listener gets its own channel name – two listeners on the same name break the realtime library.
let pullListener = 0;
const listeners = new Set<() => void>();
// The phone's clock (read fresh each time a screen draws – see usePullUps).
const phoneNow = () => Date.now();

// Your answer on someone's pull up, with its totals changed to match.
function withAnswer(pullUp: PullUp, me: string, answer: PullUpAnswer, at: string): PullUp {
  const mine = pullUp.invitees.find((invitee) => invitee.user_id === me);
  if (!mine || mine.answer === answer) return pullUp;
  const change = (kind: PullUpAnswer) => (answer === kind ? 1 : 0) - (mine.answer === kind ? 1 : 0);
  return {
    ...pullUp,
    going_count: Math.max(0, pullUp.going_count + change('going')),
    cant_count: Math.max(0, pullUp.cant_count + change('cant')),
    invitees: pullUp.invitees.map((invitee) => (invitee === mine ? { ...invitee, answer, answered_at: at } : invitee)),
  };
}

function publish(available: boolean | null = state.available) {
  const me = state.owner;
  const list = me
    ? base
        .filter((pullUp) => !cancelling.has(pullUp.id))
        .map((pullUp) => {
          const tapped = answering.get(pullUp.id);
          return tapped ? withAnswer(pullUp, me, tapped.answer, tapped.at) : pullUp;
        })
    : [];
  const ids = new Set<string>();
  for (const pullUp of base) {
    ids.add(pullUp.id);
    for (const invitee of pullUp.invitees) ids.add(invitee.id);
  }
  const leaving = me ? base.filter((pullUp) => cancelling.has(pullUp.id)) : [];
  state = { owner: me, available, list, ids, leaving };
  listeners.forEach((listener) => listener());
}

// A different account: forget the old one's copy straight away.
function startOver(me: string) {
  base = [];
  answering.clear();
  cancelling.clear();
  loadedAt = 0;
  loading = null;
  shownTicket = ++requests;
  state = { owner: me, available: null, list: [], ids: EMPTY_IDS, leaving: [] };
  publish(null);
}

// The answers that mean "this server has no Pull up": the tables or the functions aren't there yet (PGRST205 or
// 42P01 for a table, PGRST202 or 42883 for a function, HTTP 404), or the owner switched it off by taking away
// access (42501 – the emergency off switch at the top of the migration). Anything else (no signal, a time-out, a
// server hiccup) is a real error, and the app keeps what it shows.
const NO_PULL_UP = new Set(['PGRST205', '42P01', '42501', 'PGRST202', '42883']);
export function serverHasNoPullUps(error: { code?: string } | null | undefined, status?: number): boolean {
  return status === 404 || NO_PULL_UP.has(error?.code ?? '');
}

// Every pull up you may see right now (yours, and the ones friends invited you to), soonest first – or null when
// this server has no Pull up. The server never sends one that has ended. Someone you can't see any more (for
// example they blocked you) comes back without a profile, and is left out.
export async function fetchPullUps(): Promise<PullUp[] | null> {
  const { data, error, status } = await supabase.from('pull_ups').select(PULL_UP_COLUMNS).order('starts_at', { ascending: true });
  if (error) {
    if (serverHasNoPullUps(error, status)) return null;
    throw error;
  }
  // The place is always text: a plan for picked friends may have none (empty text).
  return ((data ?? []) as unknown as PullUp[])
    .filter((pullUp) => pullUp && pullUp.id && pullUp.sender)
    .map((pullUp) => ({ ...pullUp, place: typeof pullUp.place === 'string' ? pullUp.place.trim() : '', invitees: (pullUp.invitees ?? []).filter((invitee) => invitee && invitee.person) }));
}

// Load it again (only if the copy is older than 30 seconds, unless `force`). Never throws: when the server doesn't
// have Pull up, it's quietly hidden; on any other failure the screens keep what they show. Gives back whether the
// server answered (false: no signal, or another failure).
export function refreshPullUps(me: string, force = false): Promise<boolean> {
  if (!me) return Promise.resolve(false);
  if (state.owner !== me) startOver(me);
  if (!force && Date.now() - loadedAt < REFRESH_EVERY_MS) return Promise.resolve(true);
  if (loading && !force) return loading;
  const ticket = ++requests;
  const request: Promise<boolean> = fetchPullUps()
    .then((rows) => {
      // Dropped if the account changed meanwhile.
      if (state.owner !== me) return false;
      loadedAt = Date.now();
      // An older answer than what's on screen (or than a change you just made): left out.
      if (ticket < shownTicket) return true;
      shownTicket = ticket;
      base = rows ?? [];
      publish(rows !== null);
      return true;
    })
    .catch((error) => {
      console.warn('Could not load pull ups', error);
      return false;
    })
    .finally(() => {
      if (loading === request) loading = null;
    });
  loading = request;
  return request;
}

// A live update about a pull up (sent, answered, called off, someone removed). A removed row only carries its
// random id, so one we never knew about (not yours, not one you're invited to) is ignored. Updates that come close
// together make one load. Also used when a Pull up notification arrives while the app is open (payload null).
export function pullUpsChanged(me: string, payload: { eventType?: string; old?: { id?: unknown } | null } | null): void {
  if (!me || state.owner !== me) return;
  if (payload?.eventType === 'DELETE') {
    const id = payload.old?.id;
    if (typeof id !== 'string' || !state.ids.has(id)) return;
  }
  if (changeTimer) return;
  changeTimer = setTimeout(() => {
    changeTimer = null;
    if (state.owner === me) void refreshPullUps(me, true);
  }, CHANGE_WAIT_MS);
}

// While the Inbox or a pull up is open: load now, listen for live changes (on a channel of its own – if the server
// doesn't have the tables, a shared channel would stop the screen's other live updates too), and load again every
// minute anyway. Gives back the way to stop.
export function listenForPullUps(me: string): () => void {
  if (!me) return () => {};
  let stopped = false;
  let channel: ReturnType<typeof supabase.channel> | null = null;
  const openChannel = () => {
    // Only once the server is known to have Pull up (no channel at all before the database change).
    if (stopped || channel || state.owner !== me || state.available !== true) return;
    channel = supabase
      .channel(`pull-ups-${me}-${++pullListener}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pull_ups' }, (payload) => pullUpsChanged(me, payload))
      .on('postgres_changes', { event: '*', schema: 'public', table: 'pull_up_invitees' }, (payload) => pullUpsChanged(me, payload))
      .subscribe();
  };
  // A load that's already on its way for this account (a screen that just opened) is shared, not asked twice.
  const first = loading && state.owner === me ? loading : refreshPullUps(me, true);
  void first.then(openChannel);
  const timer = setInterval(() => {
    void refreshPullUps(me, true).then(openChannel);
  }, LISTEN_REFRESH_MS);
  return () => {
    stopped = true;
    clearInterval(timer);
    if (channel) supabase.removeChannel(channel);
    channel = null;
  };
}

// ---------------------------------------------------------------------------
// Sending, answering and calling off
// ---------------------------------------------------------------------------

// A new pull up's id, made on the phone. The invite screen keeps the same one for every try, so trying again
// after a lost answer can never send it twice.
export function newPullUpId(): string {
  return randomUUID();
}

function notHere(code?: string) {
  return Object.assign(new Error("Pull up isn't available right now."), { code });
}

// A send whose answer got lost (no signal, or it took too long) and the server couldn't be asked either: it may have
// been saved. The invite screen then keeps everything as it is, so trying again sends exactly the same pull up.
export function maybeSent(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { maybeSent?: unknown }).maybeSent === true;
}

// Sends an invite with one of the two server functions. Gives back how many got it (the server quietly leaves out
// anyone who can't get one from you right now). On a clear "no" the server's own words are thrown. When the answer
// got lost (no signal, or it took too long), the server may have saved it anyway, so it asks the server: if the
// invite is there, it was sent.
type Invite = { id: string; friends: string[]; note: string; place: string; startsAt: Date | null };
async function sendInvite(me: string, invite: Invite, fn: 'send_pull_up' | 'invite_to_plan'): Promise<number> {
  if (state.owner !== me) startOver(me);
  const lost = async (original: unknown): Promise<number> => {
    await refreshPullUps(me, true);
    const sent = state.owner === me ? state.list.find((pullUp) => pullUp.id === invite.id && pullUp.sender_id === me) : undefined;
    if (sent) return sent.invited_count;
    throw Object.assign(typeof original === 'object' && original !== null ? original : new Error(String(original)), { maybeSent: true });
  };
  let answer;
  try {
    answer = await supabase.rpc(fn, {
      invite_id: invite.id,
      friend_ids: invite.friends,
      note_text: invite.note,
      place_text: invite.place,
      starts: invite.startsAt ? invite.startsAt.toISOString() : null,
      expected_user_id: me,
    });
  } catch (thrown) {
    // No answer at all.
    return lost(thrown);
  }
  const { data, error, status } = answer;
  if (error) {
    // The Plans tab's way isn't on this server yet (its database change hasn't been run): say so, and the tab hides
    // picking friends. It never sends the old kind instead (that one needs a place and lasts 6 hours).
    if (fn === 'invite_to_plan' && (NO_FUNCTION.has(error.code ?? '') || (status === 404 && !error.code))) {
      noInviteToPlan = true;
      if (state.owner === me) publish();
      throw Object.assign(new Error("Plans aren't available right now."), { code: error.code, notAvailable: true });
    }
    if (serverHasNoPullUps(error, status)) {
      // Not on this server (or switched off): the table itself says whether to hide Pull up everywhere.
      void refreshPullUps(me, true);
      throw Object.assign(fn === 'invite_to_plan' ? new Error("Plans aren't available right now.") : notHere(error.code), {
        code: error.code,
        notAvailable: true,
      });
    }
    const failure = Object.assign(new Error(error.message), { code: error.code });
    if (isClearRefusal(error, status)) throw failure;
    return lost(failure);
  }
  void refreshPullUps(me, true);
  const count = typeof data === 'number' ? data : Number(data);
  return Number.isFinite(count) ? count : invite.friends.length;
}

// Only "the function isn't there" (not the off switch, which hides the whole feature).
const NO_FUNCTION = new Set(['PGRST202', '42883']);

// The older way (the old invite screen): sends a pull up to some friends. A place is needed; it ends 6 hours after
// its start. `startsAt` null means "now" (the server's own clock).
export function sendPullUp(me: string, invite: Invite): Promise<number> {
  return sendInvite(me, invite, 'send_pull_up');
}

// The Plans tab's way: a plan for the friends you picked (1 to 12). The place may be empty text; it ends 3 hours
// after its start. `startsAt` null means now. Gives back how many friends got it. Keep the same `id` for every try
// (newPullUpId), so trying again after a lost answer can never send it twice.
// Errors never say "pull up" here (see planWords): the Plans tab only talks about plans.
export function inviteToPlan(me: string, invite: Invite): Promise<number> {
  return sendInvite(me, { ...invite, note: invite.note.trim(), place: invite.place.trim() }, 'invite_to_plan').catch((error) => {
    throw planError(error);
  });
}

// A plan for picked friends is saved as a pull up, so the server (and this file) can answer with a sentence about
// "pull ups". On anything opened from the Plans tab people only ever read about plans, so the sentences we know are
// swapped for the same thing in plan words. A sentence we don't know has just the two words swapped. Anything
// else is left exactly as it is.
const PLAN_WORDS: Record<string, string> = {
  'This pull up has ended or was called off.': 'This plan is over or was called off.',
  "Pull ups aren't available on your account right now.": "Plans aren't available on your account right now.",
  "Pull up isn't available right now.": "Plans aren't available right now.",
  'None of the friends you picked can get a pull up from you right now.': 'None of the friends you picked can get a plan from you right now.',
  "You've sent a lot of pull ups today – try again tomorrow.": "You've invited friends to a lot of plans today – try again tomorrow.",
};
export function planWords(message: string): string {
  if (typeof message !== 'string') return message;
  const known = PLAN_WORDS[message.trim()];
  if (known) return known;
  return message
    .replace(/\bPull ups\b/g, 'Plans')
    .replace(/\bpull ups\b/gi, 'plans')
    .replace(/\bPull up\b/g, 'Plan')
    .replace(/\bpull up\b/gi, 'plan');
}

// The same error (its code and its "maybe sent" / "not available" marks stay), with its words about plans.
export function planError<T>(error: T): T {
  if (typeof error === 'object' && error !== null && typeof (error as { message?: unknown }).message === 'string') {
    const words = planWords((error as unknown as { message: string }).message);
    try {
      (error as unknown as { message: string }).message = words;
    } catch {
      // An error whose words can't be changed keeps them.
    }
  }
  return error;
}

// Is this error "inviting picked friends isn't on this server yet"? (Thrown by inviteToPlan; `canInvite` in
// usePullUps says the same.)
export function inviteNotAvailable(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { notAvailable?: unknown }).notAvailable === true;
}

// Answer a pull up you're invited to: "I'm coming" (coming = true) or "Can't make it". Shows straight away, totals
// too. On a "no", or when the answer got lost, it goes back to how it was and asks the server what's true (the pull
// up may have ended, or the answer may have been saved after all). A second tap while one is still on its way
// does nothing.
export async function answerPullUp(me: string, id: string, coming: boolean): Promise<PullUpAnswer> {
  if (state.owner !== me) startOver(me);
  const busy = answering.get(id);
  if (busy) return busy.answer;
  const answer: PullUpAnswer = coming ? 'going' : 'cant';
  const at = new Date().toISOString();
  answering.set(id, { answer, at });
  publish();
  const putBack = () => {
    if (state.owner !== me) return;
    answering.delete(id);
    publish();
    void refreshPullUps(me, true);
  };
  let result;
  try {
    result = await supabase.rpc('answer_pull_up', { invite_id: id, coming, expected_user_id: me });
  } catch (thrown) {
    putBack();
    throw thrown;
  }
  const { data, error, status } = result;
  if (error) {
    putBack();
    if (serverHasNoPullUps(error, status)) throw notHere(error.code);
    throw Object.assign(new Error(error.message), { code: error.code });
  }
  const saved: PullUpAnswer = data === 'going' || data === 'cant' ? data : answer;
  if (state.owner === me) {
    base = base.map((pullUp) => (pullUp.id === id ? withAnswer(pullUp, me, saved, at) : pullUp));
    answering.delete(id);
    // A load that was asked before this may not have it: left out.
    shownTicket = ++requests;
    publish();
  }
  return saved;
}

// Call off your own pull up: it's gone for everyone (friends who said they're coming get a notification). It goes
// away on screen straight away; on a "no", or when the answer got lost, it comes back and the server is asked
// what's true.
export async function cancelPullUp(me: string, id: string): Promise<void> {
  if (state.owner !== me) startOver(me);
  if (cancelling.has(id)) return;
  cancelling.add(id);
  publish();
  const putBack = () => {
    if (state.owner !== me) return;
    cancelling.delete(id);
    publish();
    void refreshPullUps(me, true);
  };
  let result;
  try {
    result = await supabase.rpc('cancel_pull_up', { invite_id: id, expected_user_id: me });
  } catch (thrown) {
    putBack();
    throw thrown;
  }
  const { error, status } = result;
  if (error) {
    putBack();
    if (serverHasNoPullUps(error, status)) throw notHere(error.code);
    throw Object.assign(new Error(error.message), { code: error.code });
  }
  if (state.owner === me) {
    base = base.filter((pullUp) => pullUp.id !== id);
    cancelling.delete(id);
    shownTicket = ++requests;
    publish();
  }
}

// Report a pull up you're invited to (the ⋯ menu → Report). The server saves the report about the person who sent it,
// with its own copy of the note, place and time, so the owner can still read what was sent after it's called off.
// When the server doesn't have this yet, or the pull up has just ended or been called off, the report still goes in
// as a plain report about that person (the same as reporting their profile).
export const PULL_UP_GONE = 'This pull up has ended or was called off.';
export async function reportPullUp(me: string, pullUp: { id: string; sender_id: string }, reason: string): Promise<void> {
  const { error, status } = await supabase.rpc('report_pull_up', { invite_id: pullUp.id, reason, expected_user_id: me });
  if (!error) return;
  if (serverHasNoPullUps(error, status) || error.message === PULL_UP_GONE) {
    await reportContent({ reporterUserId: me, reportedUserId: pullUp.sender_id, contentType: 'user', contentId: pullUp.sender_id, reason });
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

export type PullUpsView = {
  available: boolean; // the server has Pull up (false while that isn't known yet)
  checked: boolean; // the server has answered for this account (yes or no)
  list: PullUp[]; // the ones still on, soonest first
  waiting: number; // pull ups friends invited you to that you haven't answered yet
  callingOff: PullUp[]; // your pull ups you're calling off right now (no longer in `list`; the pull up's own screen
  // keeps showing it until it goes back, instead of flashing "This pull up is over")
  // False after the server said it has no `invite_to_plan` (forgotten again when you come back to the app). This
  // alone only knows about a send that failed. For the "Pick friends" button use `canMakeForPicked` from
  // useTodaysPlans (todaysPlans.ts): it also hides the button UP FRONT on a server without the Plans tab's database
  // change (known from the plans list, before anyone taps).
  canInvite: boolean;
};
const NOTHING: PullUpsView = { available: false, checked: false, list: [], waiting: 0, callingOff: [], canInvite: false };
const NOT_HERE: PullUpsView = { available: false, checked: true, list: [], waiting: 0, callingOff: [], canInvite: false };

// Does the server have Pull up, and which pull ups you may see (only ones that haven't ended). With `load`, it
// loads when the screen opens, when you come back to the app (at most every 30 seconds) and when a Pull up
// notification arrives while the app is open. Ended ones drop off by the clock (checked every 30 seconds).
export function usePullUps(me: string, load = true): PullUpsView {
  // The answer depends on the clock and a shared copy that changes behind the scenes, so the React Compiler must
  // not keep an old one.
  'use no memo';
  const current = useSyncExternalStore(subscribe, read, read);
  // Only there to draw again every 30 seconds (the time itself is read fresh below).
  const [, setTick] = useState(0);
  const anything = current.owner === me && current.list.length > 0;

  useEffect(() => {
    if (!me || !load) return;
    void refreshPullUps(me);
    const app = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      // Back in the app: a "not here" from a failed send is forgotten (the server may have been updated meanwhile).
      if (noInviteToPlan) {
        noInviteToPlan = false;
        if (state.owner === me) publish();
      }
      void refreshPullUps(me);
    });
    const stopArrived = onNotificationArrived('pull_up', () => pullUpsChanged(me, null));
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
  const list = current.list.filter((pullUp) => Date.parse(pullUp.ends_at) > now);
  const waiting = list.filter((pullUp) => pullUp.sender_id !== me && myAnswer(pullUp, me) === 'waiting').length;
  return { available: true, checked: true, list, waiting, callingOff: current.leaving, canInvite: !noInviteToPlan };
}

// Your answer on a pull up you're invited to (null: it's yours, or you're not on it).
export function myAnswer(pullUp: PullUp, me: string): PullUpAnswer | null {
  return pullUp.invitees.find((invitee) => invitee.user_id === me)?.answer ?? null;
}

// Who's coming, who can't make it and who hasn't answered – the people you can see by name (you first), and how
// many more there are that you can't see (people who aren't your friends; the totals count everyone).
export type PullUpPeople = {
  going: (PullUpInvitee & { person: Profile })[];
  cant: (PullUpInvitee & { person: Profile })[];
  waiting: (PullUpInvitee & { person: Profile })[];
  hiddenGoing: number;
  hiddenCant: number;
  hiddenWaiting: number;
};

export function pullUpPeople(pullUp: PullUp, me: string): PullUpPeople {
  const seen = pullUp.invitees
    .filter((invitee): invitee is PullUpInvitee & { person: Profile } => !!invitee.person)
    .sort((a, b) => Number(b.user_id === me) - Number(a.user_id === me));
  const going = seen.filter((invitee) => invitee.answer === 'going');
  const cant = seen.filter((invitee) => invitee.answer === 'cant');
  const waiting = seen.filter((invitee) => invitee.answer === 'waiting');
  const waitingTotal = pullUp.invited_count - pullUp.going_count - pullUp.cant_count;
  return {
    going,
    cant,
    waiting,
    hiddenGoing: Math.max(0, pullUp.going_count - going.length),
    hiddenCant: Math.max(0, pullUp.cant_count - cant.length),
    hiddenWaiting: Math.max(0, waitingTotal - waiting.length),
  };
}

// The place line on a card or screen: "📍 Tim Hortons", or null when there is no place (a plan for picked friends
// may have none). Draw nothing for null – never a lone 📍.
export function placeLine(place: string | null | undefined): string | null {
  const text = (place ?? '').trim();
  return text ? `📍 ${text}` : null;
}

// ---------------------------------------------------------------------------
// Who the invite screen lists
// ---------------------------------------------------------------------------

// Up to this many friends are suggested under the ones you picked: friends who are down now, then friends who share
// their spot on the map.
export const PULL_UP_SUGGESTED = 5;
// With this many friends or fewer, the invite screen just lists them all (no "See all" button and no search box).
export const PULL_UP_LIST_ALL_UPTO = 6;
// "See all" has to show at least this many more friends to be worth a button. When it would only show 1 or 2 more,
// everyone is simply listed.
export const PULL_UP_SEE_ALL_LEAST = 3;

export type InviteList = {
  // 6 friends or fewer (or "See all" would only add 1 or 2 more): everyone is listed, with no "See all" button and
  // no search box.
  short: boolean;
  // The friends that go first (the ones picked on the map, on a profile or in the Chat menu – or picked when "Show
  // fewer" was tapped), even if you untick one: nobody jumps around while you tap.
  first: Profile[];
  // The friends under them: the suggestions (and anyone else you ticked), or, after "See all", everyone else who
  // fits the search. Picked friends are always in it, whatever the search.
  others: Profile[];
  // The search fits none of your friends (the picked ones still show).
  noMatch: boolean;
};

// A few friends' names, short enough for one line: "Sam", "Sam and Alex", "Sam and 2 more".
export function pickedNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names[0]} and ${names.length - 1} more`;
}

// Does this friend fit the search? By name or @username, big or small letters (an "@" in front is fine).
export function fitsSearch(friend: Profile, search: string): boolean {
  const needle = search.trim().replace(/^@/, '').toLowerCase();
  if (!needle) return true;
  return friend.username.toLowerCase().includes(needle) || (friend.display_name ?? '').toLowerCase().includes(needle);
}

// Which friends the invite screen shows, in which order. Only data the app already has: your friends list, who is
// down now (src/lib/downNow.ts) and who shares their spot (the friend map's list, most recent first).
// - Never someone twice: a friend in `first` is never suggested again, and a friend who is down and on the map is
//   suggested once.
// - The order doesn't change when you tick someone, so the row you tap stays where it is.
export function inviteList(
  friends: Profile[],
  options: {
    first: readonly string[];
    picked: ReadonlySet<string>;
    down: { has(id: string): boolean };
    onMap: readonly string[];
    all: boolean;
    search: string;
  },
): InviteList {
  const byId = new Map(friends.map((friend) => [friend.id, friend]));
  const listed = new Set<string>();
  const first: Profile[] = [];
  for (const id of options.first) {
    const friend = byId.get(id);
    if (friend && !listed.has(id)) {
      first.push(friend);
      listed.add(id);
    }
  }
  // Friends who are down now (in the list's order), then friends on the map (the most recent spot first).
  const suggested: Profile[] = [];
  for (const friend of friends) {
    if (options.down.has(friend.id) && !listed.has(friend.id)) {
      suggested.push(friend);
      listed.add(friend.id);
    }
  }
  for (const id of options.onMap) {
    const friend = byId.get(id);
    if (friend && !listed.has(id)) {
      suggested.push(friend);
      listed.add(id);
    }
  }
  const everyoneElse = [...suggested, ...friends.filter((friend) => !listed.has(friend.id))];

  // The shorter list: the suggestions (and anyone ticked).
  const top = new Set(suggested.slice(0, PULL_UP_SUGGESTED).map((friend) => friend.id));
  // How many more friends "See all" shows. (Ticking someone never changes it, so the button never vanishes under
  // your finger.)
  const more = friends.length - first.length - top.size;
  if (friends.length <= PULL_UP_LIST_ALL_UPTO || more < PULL_UP_SEE_ALL_LEAST) {
    return { short: true, first, others: everyoneElse, noMatch: false };
  }
  if (!options.all) {
    const fewer = everyoneElse.filter((friend) => top.has(friend.id) || options.picked.has(friend.id));
    return { short: false, first, others: fewer, noMatch: false };
  }
  // "No friends match": only for words that fit nobody at all (not the friends listed first either).
  const searching = options.search.trim().replace(/^@/, '') !== '';
  return {
    short: false,
    first,
    others: everyoneElse.filter((friend) => options.picked.has(friend.id) || fitsSearch(friend, options.search)),
    noMatch: searching && !friends.some((friend) => fitsSearch(friend, options.search)),
  };
}

// ---------------------------------------------------------------------------
// Times (always the phone's own clock)
// ---------------------------------------------------------------------------

// "9:00 PM"
export function clockTime(at: string | Date): string {
  return new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

// "Now", "Today at 9:00 PM", "Tomorrow at 9:00 PM" or "Sat at 9:00 PM".
export function whenLabel(startsAt: string | Date, now: Date = new Date()): string {
  const start = new Date(startsAt);
  if (start.getTime() - now.getTime() <= MINUTE_MS) return 'Now';
  const clock = clockTime(start);
  const day = localDay(start);
  if (day === localDay(now)) return `Today at ${clock}`;
  if (day === localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 12))) return `Tomorrow at ${clock}`;
  return `${start.toLocaleDateString([], { weekday: 'short' })} at ${clock}`;
}

// "in 25m" or "in 2h" before it starts; "started 10m ago" after.
export function startsIn(startsAt: string, now: number = Date.now()): string {
  const diff = Date.parse(startsAt) - now;
  if (diff > MINUTE_MS) {
    const minutes = Math.ceil(diff / MINUTE_MS);
    return minutes < 60 ? `in ${minutes}m` : `in ${Math.floor(minutes / 60)}h`;
  }
  const ago = Math.floor(-diff / MINUTE_MS);
  if (ago < 1) return 'starting now';
  return ago < 60 ? `started ${ago}m ago` : `started ${Math.floor(ago / 60)}h ago`;
}

// More than this far ahead, the time line only says the day and time ("Tomorrow at 8:00 PM", not "· in 34h").
const FAR_AHEAD_MS = 12 * 60 * MINUTE_MS;

// The time line on a pull up: "Today at 9:00 PM · in 2h", "Tomorrow at 8:00 PM" (more than 12 hours away), "Starting
// now", or "Started at 9:00 PM · happening now".
export function timeLine(startsAt: string, now: Date = new Date()): string {
  const diff = Date.parse(startsAt) - now.getTime();
  if (diff > FAR_AHEAD_MS) return whenLabel(startsAt, now);
  if (diff > MINUTE_MS) return `${whenLabel(startsAt, now)} · ${startsIn(startsAt, now.getTime())}`;
  if (diff > -MINUTE_MS) return 'Starting now';
  return `Started at ${clockTime(startsAt)} · happening now`;
}

// The time choices on the invite screen. "Tonight" only until 8:30 PM.
export type TimeChoice = 'now' | '30m' | '1h' | 'tonight' | 'pick';
// "Pick a time": today or tomorrow, and the minutes after midnight (15-minute steps).
export type TimePick = { tomorrow: boolean; minutes: number };
export const PICK_STEP_MINUTES = 15;
const DAY_MINUTES = 24 * 60;

export function timeChoices(now: Date = new Date()): { key: TimeChoice; label: string }[] {
  const choices: { key: TimeChoice; label: string }[] = [
    { key: 'now', label: 'Now' },
    { key: '30m', label: 'In 30 min' },
    { key: '1h', label: 'In 1 hour' },
  ];
  if (now.getHours() * 60 + now.getMinutes() < 20 * 60 + 30) choices.push({ key: 'tonight', label: 'Tonight 9 PM' });
  choices.push({ key: 'pick', label: 'Pick a time' });
  return choices;
}

// Midnight at the start of that day, by the phone's clock.
export function startOfLocalDay(at: Date = new Date()): Date {
  return new Date(at.getFullYear(), at.getMonth(), at.getDate());
}

// When a choice starts (null: now – the server's own clock). "Tonight" and "Pick a time" are counted from `day`: the
// day they were picked on. The screens keep that day, so a screen left open past midnight still sends the time that
// was picked (yesterday's "Tomorrow 1:00 AM" is 1:00 AM today, not tomorrow night).
export function startsAtFor(choice: TimeChoice, pick: TimePick, now: Date = new Date(), day: Date = now): Date | null {
  switch (choice) {
    case '30m':
      return new Date(now.getTime() + 30 * MINUTE_MS);
    case '1h':
      return new Date(now.getTime() + 60 * MINUTE_MS);
    case 'tonight':
      return new Date(day.getFullYear(), day.getMonth(), day.getDate(), 21, 0, 0, 0);
    case 'pick':
      return new Date(
        day.getFullYear(),
        day.getMonth(),
        day.getDate() + (pick.tomorrow ? 1 : 0),
        Math.floor(pick.minutes / 60),
        pick.minutes % 60,
        0,
        0,
      );
    default:
      return null;
  }
}

// How many days from today a "Pick a time" picked on `day` is: 0 is today, 1 is tomorrow, and less than 0 is a day
// that has gone (a "Today" pick from before midnight – it shows as passed). The screens use it to tick the Today or
// Tomorrow chip for the real day.
export function pickDaysAhead(pick: TimePick, day: Date, now: Date = new Date()): number {
  const days = Math.round((startOfLocalDay(day).getTime() - startOfLocalDay(now).getTime()) / (DAY_MINUTES * MINUTE_MS));
  return days + (pick.tomorrow ? 1 : 0);
}

// Where "Pick a time" starts: the next whole hour, plus one (6:20 PM → 8:00 PM). Late at night that's tomorrow.
export function defaultPick(now: Date = new Date()): TimePick {
  const minutes = (now.getHours() + 2) * 60;
  return minutes >= DAY_MINUTES ? { tomorrow: true, minutes: minutes - DAY_MINUTES } : { tomorrow: false, minutes };
}

// The − and + buttons: 15 minutes a step. Going past midnight moves between Today and Tomorrow (11:45 PM today
// + 15 min → 12:00 AM tomorrow, and back again); only the two ends go round (11:45 PM tomorrow + 15 min → 12:00 AM
// today).
export function stepPick(pick: TimePick, steps: number): TimePick {
  const twoDays = 2 * DAY_MINUTES;
  const from = (pick.tomorrow ? DAY_MINUTES : 0) + pick.minutes + steps * PICK_STEP_MINUTES;
  const at = ((from % twoDays) + twoDays) % twoDays;
  return { tomorrow: at >= DAY_MINUTES, minutes: at % DAY_MINUTES };
}

// A time that is clearly in the past (more than a minute ago) can't be sent.
export function timePassed(startsAt: Date | null, now: number = Date.now()): boolean {
  return startsAt !== null && startsAt.getTime() < now - MINUTE_MS;
}
