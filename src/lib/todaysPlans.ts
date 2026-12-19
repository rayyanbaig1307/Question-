import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useSyncExternalStore } from 'react';

import { refreshDown, useDown } from './downNow';
import { isIn, joinPlan, plansTabHere, refreshPlans, usePlans } from './plans';
import { answerPullUp, myAnswer, planError, refreshPullUps, usePullUps } from './pullUp';
import type { Plan, Profile, PullUp } from './types';

// ---------------------------------------------------------------------------
// "Today's plans" on the Plans tab 📅 (18 Dec 2026, the owner).
//
// There are two kinds of plan, and each is saved where it always was:
//   - a plan for ALL your friends   → `plans` (src/lib/plans.ts), friends tap "I'm in"
//   - a plan for friends you PICKED → `pull_ups` (src/lib/pullUp.ts), they answer "I'm in" or "Can't"
// This file puts both into ONE list with one shape, so the tab draws one kind of card. Yours come first, then the
// others by start time. It loads nothing itself and has no timers of its own: it only reads the two shared copies
// (and Down now's, for the thin bar on Home).
//
// "Can't" on a plan for all friends is kept on THIS phone only: nothing is sent to the server and the friend who
// made the plan is never told. (On a plan for picked friends, "Can't" is saved on the server and the maker sees it.)
// ---------------------------------------------------------------------------

// Your answer on someone else's plan: 'in', 'cant', or 'waiting' (not answered yet).
export type PlanAnswer = 'in' | 'cant' | 'waiting';

// One card in "Today's plans".
export type PlanItem = {
  key: string; // 'plan:<id>' or 'invite:<id>' – different for every card (use it as the list key)
  id: string; // the plan's id (kind 'plan') or the pull up's id (kind 'invite')
  kind: 'plan' | 'invite'; // 'plan': for all friends · 'invite': for picked friends
  note: string; // what, as written: "🍔 Food"
  place: string; // where; empty text = no place (draw nothing then – see placeLine)
  startsAt: string | null; // null only for a plan from the older app with no set time
  endsAt: string; // when it goes away by itself
  createdAt: string;
  makerId: string;
  maker: Profile | null; // who made it (you, for your own)
  going: number; // how many said "I'm in" (the maker is not counted)
  myAnswer: PlanAnswer | null; // null when it is yours
  isMine: boolean;
};

const START_OF = (item: PlanItem) => Date.parse(item.startsAt ?? item.createdAt) || 0;

// A plan for all friends, as a card. `cant`: the plans you said "Can't" to on this phone.
export function planItem(plan: Plan, me: string, cant: ReadonlySet<string> = NO_IDS): PlanItem {
  const isMine = plan.user_id === me;
  return {
    key: `plan:${plan.id}`,
    id: plan.id,
    kind: 'plan',
    note: plan.note,
    place: (plan.place ?? '').trim(),
    startsAt: plan.starts_at,
    endsAt: plan.expires_at,
    createdAt: plan.created_at,
    makerId: plan.user_id,
    maker: plan.poster,
    going: plan.joined_count,
    // "I'm in" on the server wins over an old "Can't" on the phone.
    myAnswer: isMine ? null : isIn(plan, me) ? 'in' : cant.has(plan.id) ? 'cant' : 'waiting',
    isMine,
  };
}

// A plan for picked friends, as a card.
export function inviteItem(pullUp: PullUp, me: string): PlanItem {
  const isMine = pullUp.sender_id === me;
  const answer = myAnswer(pullUp, me);
  return {
    key: `invite:${pullUp.id}`,
    id: pullUp.id,
    kind: 'invite',
    note: pullUp.note,
    place: (pullUp.place ?? '').trim(),
    startsAt: pullUp.starts_at,
    endsAt: pullUp.ends_at,
    createdAt: pullUp.created_at,
    makerId: pullUp.sender_id,
    maker: pullUp.sender,
    going: pullUp.going_count,
    myAnswer: isMine ? null : answer === 'going' ? 'in' : answer === 'cant' ? 'cant' : 'waiting',
    isMine,
  };
}

// The one list for the tab: both kinds together, without the ones that are over. Yours first, then everyone else's;
// inside each group the soonest start first (a plan with no set time counts from when it was posted). The same order
// every time.
export function todaysPlans(
  plans: readonly Plan[],
  pullUps: readonly PullUp[],
  me: string,
  cant: ReadonlySet<string> = NO_IDS,
  now: number = Date.now(),
): PlanItem[] {
  const items = [...plans.map((plan) => planItem(plan, me, cant)), ...pullUps.map((pullUp) => inviteItem(pullUp, me))];
  return items
    .filter((item) => Date.parse(item.endsAt) > now)
    .sort((a, b) => {
      if (a.isMine !== b.isMine) return a.isMine ? -1 : 1;
      const soonest = START_OF(a) - START_OF(b);
      if (soonest !== 0) return soonest;
      return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
    });
}

// Is this plan for today? Yes when it has started (or has no set time), or starts before midnight tonight by the
// phone's clock. A plan for tomorrow morning says no – it still shows in the list, just not in Home's "plans today".
export function startsToday(item: PlanItem, now: Date = new Date()): boolean {
  if (!item.startsAt) return true;
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime();
  return Date.parse(item.startsAt) < midnight;
}

// "Nobody's in yet", "1 going" or "4 going".
export function goingWords(item: PlanItem): string {
  if (item.going <= 0) return item.isMine ? "Nobody's in yet" : 'Be the first one in';
  return `${item.going} going`;
}

// A card shows an emoji and a title. The note is one piece of text ("🍔 Food"), so this splits it: an emoji at the
// very start is the emoji, the rest is the title. A note with no emoji in front gets 📋.
const LEADING_EMOJI = /^((?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:\uFE0F|\u200D\p{Extended_Pictographic}|[\u{1F3FB}-\u{1F3FF}]|\p{Regional_Indicator})*)\s*([\s\S]*)$/u;
export function noteParts(note: string): { emoji: string; title: string } {
  const text = (note ?? '').trim();
  const match = LEADING_EMOJI.exec(text);
  if (!match) return { emoji: '📋', title: text };
  // Only an emoji and nothing else: it is the title too.
  return { emoji: match[1], title: match[2].trim() || text };
}

// ---------------------------------------------------------------------------
// The thin bar on Home: "3 friends are down · 2 plans today"
// ---------------------------------------------------------------------------

// The two numbers. Friends who are down (never you). Plans today: other people's plans, for today, that you haven't
// said "Can't" to (your own plans are not news to you).
export function plansBarNumbers(items: readonly PlanItem[], friendsDown: number, now: Date = new Date()): { friendsDown: number; plansToday: number } {
  return {
    friendsDown: Math.max(0, friendsDown),
    plansToday: items.filter((item) => !item.isMine && item.myAnswer !== 'cant' && startsToday(item, now)).length,
  };
}

// The words on the bar, or null when there is nothing to say (then the bar is not drawn at all).
export function plansBarText(numbers: { friendsDown: number; plansToday: number }): string | null {
  const parts: string[] = [];
  if (numbers.friendsDown > 0) parts.push(numbers.friendsDown === 1 ? '1 friend is down' : `${numbers.friendsDown} friends are down`);
  if (numbers.plansToday > 0) parts.push(numbers.plansToday === 1 ? '1 plan today' : `${numbers.plansToday} plans today`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

// The faces in "Who's down": friends who are down right now whose profile the phone has, the one with the most
// time left first. `friends` is useDown's map (friend's id → when it turns off); `profiles` your friends list.
export function downPeople(friends: ReadonlyMap<string, string>, profiles: readonly Profile[] | null | undefined): { person: Profile; until: string }[] {
  const byId = new Map((profiles ?? []).map((person) => [person.id, person]));
  const people: { person: Profile; until: string }[] = [];
  for (const [id, until] of friends) {
    const person = byId.get(id);
    if (person) people.push({ person, until });
  }
  return people.sort((a, b) => Date.parse(b.until) - Date.parse(a.until) || (a.person.id < b.person.id ? -1 : a.person.id > b.person.id ? 1 : 0));
}

// ---------------------------------------------------------------------------
// "Can't" on a plan for all friends – kept on this phone only
// ---------------------------------------------------------------------------

// The list is kept per account (peekaboo-plans-cant:<you>), so a second account on the same phone has its own. It is
// a plain list of plan ids, the newest last, and only the newest 200 are kept (plans are gone after a day anyway).
// Any problem with the phone's memory is ignored: the worst that happens is that the card shows its buttons again.
export const PLANS_CANT_MAX = 200;

const NO_IDS: ReadonlySet<string> = new Set();
const cantKey = (me: string) => `peekaboo-plans-cant:${me}`;

// The copy the screens read: whose it is and the ids. A new Set every time it changes, so screens draw again.
let cantState: { owner: string | null; ids: ReadonlySet<string> } = { owner: null, ids: NO_IDS };
// Which account's list has been read from the phone's memory (or is being read).
let cantRead: { me: string; done: Promise<void> } | null = null;
const cantListeners = new Set<() => void>();

function publishCant(owner: string, ids: ReadonlySet<string>) {
  cantState = { owner, ids };
  cantListeners.forEach((listener) => listener());
}

// The saved list, oldest first. Anything that isn't a list of ids counts as empty.
async function readCant(me: string): Promise<string[]> {
  try {
    const saved = await AsyncStorage.getItem(cantKey(me));
    const list = saved ? (JSON.parse(saved) as unknown) : null;
    if (!Array.isArray(list)) return [];
    return list.filter((id): id is string => typeof id === 'string' && id !== '');
  } catch {
    return [];
  }
}

// Reads this account's list from the phone once (taps made meanwhile are kept on top).
export function loadCantPlans(me: string): Promise<void> {
  if (!me) return Promise.resolve();
  if (cantRead?.me === me) return cantRead.done;
  if (cantState.owner !== me) publishCant(me, NO_IDS);
  const done = readCant(me).then((list) => {
    if (cantState.owner !== me) return;
    publishCant(me, new Set([...list, ...cantState.ids]));
  });
  cantRead = { me, done };
  return done;
}

// The plans you said "Can't" to on this phone.
export async function cantPlanIds(me: string): Promise<ReadonlySet<string>> {
  if (!me) return NO_IDS;
  await loadCantPlans(me);
  return cantState.owner === me ? cantState.ids : NO_IDS;
}

// Saves happen one after the other, so two quick taps can't overwrite each other.
let savingCant: Promise<void> = Promise.resolve();

function saveCant(me: string, change: (list: string[]) => string[]): Promise<void> {
  savingCant = savingCant.then(async () => {
    try {
      await AsyncStorage.setItem(cantKey(me), JSON.stringify(change(await readCant(me)).slice(-PLANS_CANT_MAX)));
    } catch {
      // Not saved: the card simply shows its buttons again next time.
    }
  });
  return savingCant;
}

// "Can't" on a plan for all friends: remembered on this phone, shown straight away. Nobody is told.
export function sayCant(me: string, planId: string): Promise<void> {
  if (!me || !planId) return Promise.resolve();
  const before = cantState.owner === me ? cantState.ids : NO_IDS;
  publishCant(me, new Set([...before, planId]));
  // The saved list is read first, so the first tap after the app opens can't wipe older ones from the screen.
  void loadCantPlans(me);
  return saveCant(me, (list) => [...list.filter((id) => id !== planId), planId]);
}

// Take "Can't" back ("Change" on the card, or tapping "I'm in" after all).
export function takeBackCant(me: string, planId: string): Promise<void> {
  if (!me || !planId) return Promise.resolve();
  const loaded = loadCantPlans(me).then(() => {
    if (cantState.owner !== me || !cantState.ids.has(planId)) return;
    publishCant(me, new Set([...cantState.ids].filter((id) => id !== planId)));
  });
  return loaded.then(() => saveCant(me, (list) => list.filter((id) => id !== planId)));
}

// ---------------------------------------------------------------------------
// The buttons on a card
// ---------------------------------------------------------------------------

// Your answer on someone else's plan – one function for both kinds, so the card doesn't need to know which it is.
//   'in'      → "I'm in"
//   'cant'    → "Can't" (a plan for all friends: this phone only; picked friends: saved, the maker sees it)
//   'waiting' → take your answer back ("Change").
//
// It gives back whether anything was SAVED (on the server or on this phone):
//   true  – saved. The list changes by itself (`myAnswer` on the card follows).
//   false – nothing was saved and nothing will change: the plan is your own, or it is "Change" ('waiting') on a plan
//           for picked friends. The server can't put such an answer back to "not answered", so the old answer
//           stays saved and `myAnswer` stays 'in' or 'cant'. The card must then keep its own little "show both
//           buttons again" state (and forget it when the person taps one of them, which saves the new answer).
//
// Errors from the server are thrown with words about plans, never "pull up" (the card shows them); the list goes
// back by itself.
export async function answerPlanItem(
  me: string,
  item: Pick<PlanItem, 'id' | 'kind' | 'isMine' | 'myAnswer'>,
  answer: PlanAnswer,
  myProfile: Profile | null = null,
): Promise<boolean> {
  if (!me || item.isMine) return false;
  try {
    if (item.kind === 'invite') {
      if (answer === 'waiting') return false;
      await answerPullUp(me, item.id, answer === 'in');
      return true;
    }
    if (answer === 'in') {
      await joinPlan(me, item.id, true, myProfile);
      await takeBackCant(me, item.id);
      return true;
    }
    // "Can't", or taking the answer back: you are no longer in.
    if (item.myAnswer === 'in') await joinPlan(me, item.id, false, myProfile);
    if (answer === 'cant') await sayCant(me, item.id);
    else await takeBackCant(me, item.id);
    return true;
  } catch (error) {
    throw planError(error);
  }
}

// ---------------------------------------------------------------------------
// For screens
// ---------------------------------------------------------------------------

function subscribeCant(listener: () => void) {
  cantListeners.add(listener);
  return () => {
    cantListeners.delete(listener);
  };
}
const readCantState = () => cantState;

// The plans you said "Can't" to on this phone, for a screen (empty until the phone's memory has been read).
export function useCantPlans(me: string): ReadonlySet<string> {
  const current = useSyncExternalStore(subscribeCant, readCantState, readCantState);
  useEffect(() => {
    if (me) void loadCantPlans(me);
  }, [me]);
  return me && current.owner === me ? current.ids : NO_IDS;
}

export type TodaysPlansView = {
  available: boolean; // the server has at least one of the two kinds of plan
  checked: boolean; // the server has answered about both (yes or no)
  items: PlanItem[]; // the one list, in order
  waiting: number; // plans for picked friends you haven't answered yet (the number on the tab)
  // What "Make a plan" may offer. Both are false until the plans list has answered once, and on a server without
  // the Plans tab's database change – known up front, nobody has to tap and fail. Hide "Make a plan" when both are
  // false. They are asked again when you come back to the app.
  canMakeForAll: boolean; // "All friends"
  canMakeForPicked: boolean; // "Pick friends"
};

// Everything "Today's plans" needs. With `load` (pass "this page is on screen") the two shared copies load when the
// page opens, when you come back to the app and when a plan notification arrives – that is all done by usePlans and
// usePullUps; nothing new is timed here.
export function useTodaysPlans(me: string, load = true): TodaysPlansView {
  // The answer depends on the clock and shared copies that change behind the scenes, so the React Compiler must not
  // keep an old one.
  'use no memo';
  const plans = usePlans(me, load);
  const pullUps = usePullUps(me, load);
  const cant = useCantPlans(me);
  return {
    available: plans.available || pullUps.available,
    checked: plans.checked && pullUps.checked,
    items: todaysPlans(plans.list, pullUps.list, me, cant),
    waiting: pullUps.waiting,
    canMakeForAll: plans.available && plans.canMake,
    // "Pick friends" needs the Plans tab's database change on the server. That is known up front from the plans list
    // (plansTabHere), not only after a send that failed (canInvite).
    canMakeForPicked: pullUps.available && pullUps.canInvite && plansTabHere(),
  };
}

export type PlansBarView = { friendsDown: number; plansToday: number; text: string | null };

// The thin bar on Home. `text` is null when there is nothing to show (0 friends down and 0 plans today) – draw
// nothing then. With `load` (pass "Home is on screen, and the app has finished opening") the shared copies load the
// usual way: when `load` turns true, and when you come back to the app. It adds no timers of its own.
//
// ⚠️ Call this ONLY inside the small PlansBar component, never in Home's page itself. The copies it reads count the
// clock down every 30 seconds while a friend is down or a plan is up, and the part of the screen that calls this is
// drawn again each time. Inside PlansBar that is one line of text; inside the page it would be the whole feed
// ("Home never ticks itself").
export function usePlansBar(me: string, load = true): PlansBarView {
  'use no memo';
  const down = useDown(me, load);
  const { items } = useTodaysPlans(me, load);
  const numbers = plansBarNumbers(items, down.friends.size);
  return { ...numbers, text: plansBarText(numbers) };
}

// Home came on screen (its tab was tapped, or a screen on top of it closed): ask for the bar's numbers again – who
// is down, and both kinds of plan. Each of the three loads at most once every 30 seconds, so calling this often is
// fine. Never throws. (Turning usePlansBar's `load` from false to true does the same; this is for a page that
// stays loaded while it is hidden.)
export function refreshPlansBar(me: string): Promise<void> {
  if (!me) return Promise.resolve();
  return Promise.all([refreshDown(me), refreshPlans(me), refreshPullUps(me)]).then(
    () => undefined,
    () => undefined,
  );
}
