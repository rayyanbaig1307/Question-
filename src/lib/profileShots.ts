import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { onNotificationArrived } from './notifications';
import { useProfileOnTop, useScreenshotDetector } from './screenshots';
import { supabase } from './supabase';

// ---------------------------------------------------------------------------
// 📸 Screenshots of a profile: the two parts that make sure the owner really hears about one
// (the owner, 16 Dec 2026: "make sure users get notifications when someone does it").
//
// 1. On the phone that TOOK the screenshot: if telling the server didn't work (no signal, plane mode), the
//    screenshot is kept on the phone and sent the next time the app is opened – for one day at most.
// 2. On the OWNER's phone: the app remembers how many people's screenshots you have already looked at, so a new
//    person shows in your Inbox 🔔 and on Profile views even when you missed the notification (opening the app
//    clears notifications off the lock screen, and a banner that comes while the app is open isn't kept).
//
// The server sends one notification per person (20270213000000_profile_screenshots_once.sql); it never says who.
// ---------------------------------------------------------------------------

// --- 1. Telling the server, and trying again later -------------------------------------------------------

type Waiting = { from: string; person: string; at: number };

const WAITING_KEY = 'peekaboo-profile-shots-waiting';
// At most this many wait, and none longer than a day.
export const WAITING_MOST = 20;
export const WAITING_FOR_MS = 24 * 60 * 60 * 1000;

// true = the server has it (or will never take it); false = worth trying again later.
async function tell(person: string): Promise<boolean> {
  try {
    const { error } = await supabase.rpc('record_profile_screenshot', { person });
    if (!error) return true;
    // A server from before profile screenshots: trying again won't help.
    const code = String((error as { code?: unknown }).code ?? '');
    return code === 'PGRST202' || code === '42883';
  } catch {
    return false;
  }
}

// What may still wait: this list without the old, the broken and the doubles, newest last, the newest 20.
export function keepWaiting(list: unknown, now: number): Waiting[] {
  if (!Array.isArray(list)) return [];
  const kept = new Map<string, Waiting>();
  for (const item of list as Partial<Waiting>[]) {
    if (!item || typeof item.from !== 'string' || typeof item.person !== 'string' || typeof item.at !== 'number') continue;
    if (!item.from || !item.person || item.from === item.person) continue;
    // Older than a day, or from a phone clock that was set forward by more than a day.
    if (now - item.at >= WAITING_FOR_MS || item.at - now > WAITING_FOR_MS) continue;
    // One per person is enough: the server sends one notification per person anyway.
    kept.set(`${item.from}:${item.person}`, { from: item.from, person: item.person, at: item.at });
  }
  return [...kept.values()].sort((a, b) => a.at - b.at).slice(-WAITING_MOST);
}

async function readWaiting(now: number): Promise<Waiting[]> {
  try {
    return keepWaiting(JSON.parse((await AsyncStorage.getItem(WAITING_KEY)) ?? '[]'), now);
  } catch {
    return [];
  }
}

// One change to the list at a time, so a screenshot that fails while the list is being sent isn't lost.
let listWork: Promise<unknown> = Promise.resolve();
function withList<T>(work: () => Promise<T>): Promise<T> {
  const next = listWork.then(work, work);
  listWork = next.catch(() => {});
  return next;
}

// You (`me`) took a screenshot while `person`'s profile was open. Never throws.
export async function recordProfileScreenshot(me: string, person: string): Promise<void> {
  if (!me || !person || me === person) return;
  if (await tell(person)) return;
  const now = Date.now();
  await withList(async () => {
    const list = keepWaiting([...(await readWaiting(now)), { from: me, person, at: now }], now);
    await AsyncStorage.setItem(WAITING_KEY, JSON.stringify(list)).catch(() => {});
  });
}

// Sends the screenshots that are still waiting on this phone (only the ones taken with this account).
// Called when the app opens and when it comes back to the front. Never throws.
// One pass at a time, and a pass stops at the first one that doesn't get through (still no signal: the rest
// would only wait for nothing). The list is saved after each one that was told, so closing the app in the
// middle never sends the same one twice.
let sending = false;
export async function sendWaitingProfileScreenshots(me: string): Promise<void> {
  if (!me || sending) return;
  sending = true;
  try {
    await withList(async () => {
      let list = await readWaiting(Date.now());
      for (const item of list.filter((waiting) => waiting.from === me)) {
        if (!(await tell(item.person))) break;
        list = list.filter((waiting) => waiting !== item);
        if (list.length === 0) await AsyncStorage.removeItem(WAITING_KEY).catch(() => {});
        else await AsyncStorage.setItem(WAITING_KEY, JSON.stringify(list)).catch(() => {});
      }
    });
  } catch {
    // Nothing to do: they stay on the phone for the next time.
  } finally {
    sending = false;
  }
}

// On someone else's profile (`onTop` = it is the screen you are looking at): a screenshot is recorded once the
// profile has loaded (`person`). Skipped where the phone can't detect screenshots – see screenshots.ts.
export function useProfileScreenshots(me: string, person: string | null | undefined, onTop: boolean) {
  const onScreenshot = useCallback(() => {
    if (person) void recordProfileScreenshot(me, person);
  }, [me, person]);
  useProfileOnTop(onTop);
  useScreenshotDetector(onTop && !!person, onScreenshot);
}

// --- 2. New screenshots of YOUR profile since you last looked ---------------------------------------------

// `total`: screenshots of your profile in all, for the "📸 N profile screenshots" line. `people`: how many
// different people took them. `seen`: how many people you had already looked at (null = not read from the phone
// yet). All null until the server has answered once.
//
// "New" counts PEOPLE, like the notification (one per person): someone who screenshots your profile again makes
// the number of screenshots go up, but is not "new" again.
type Shots = { owner: string; total: number | null; people: number | null; seen: number | null };

const NOTHING: Shots = { owner: '', total: null, people: null, seen: null };
let shots: Shots = NOTHING;
const watchers = new Set<() => void>();
const seenKey = (me: string) => `peekaboo-profile-shots-seen:${me}`;

function setShots(next: Shots) {
  shots = next;
  watchers.forEach((watcher) => watcher());
}
function watch(watcher: () => void) {
  watchers.add(watcher);
  return () => {
    watchers.delete(watcher);
  };
}

// How many people are new. Nothing counts as new until both numbers are known.
export function newProfileScreenshots(people: number | null, seen: number | null): number {
  if (people === null || seen === null) return 0;
  return Math.max(0, people - seen);
}

async function readSeen(me: string): Promise<number> {
  try {
    const value = Number(await AsyncStorage.getItem(seenKey(me)));
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  } catch {
    return 0;
  }
}

// A whole number of 0 or more from the server's answer, or null when it isn't one.
function count(value: unknown): number | null {
  const number = Number(value);
  return value !== null && value !== undefined && Number.isFinite(number) ? Math.max(0, Math.floor(number)) : null;
}

let asked = 0;
// Asks the server how many screenshots of your profile there are. Quietly keeps the old numbers when it can't.
export async function refreshProfileScreenshots(me: string): Promise<void> {
  if (!me) return;
  const ticket = ++asked;
  if (shots.owner !== me) setShots({ ...NOTHING, owner: me });
  let total: number | null = null;
  let people: number | null = null;
  try {
    const { data, error } = await supabase.rpc('profile_screenshots');
    if (!error && data) {
      total = count((data as { screenshots?: unknown }).screenshots);
      people = count((data as { people?: unknown }).people);
    }
  } catch {
    total = null;
  }
  const stored = shots.owner === me && shots.seen !== null ? shots.seen : await readSeen(me);
  // A newer ask (or another account) came in meanwhile: leave it to that one.
  if (ticket !== asked || shots.owner !== me) return;
  if (total === null || people === null) {
    if (shots.seen === null) setShots({ ...shots, seen: stored });
    return;
  }
  // Fewer people than you had seen (someone deleted their account, or you blocked them): count from the new
  // number, so the next person is new again.
  const seen = Math.min(stored, people);
  if (seen !== stored) AsyncStorage.setItem(seenKey(me), String(seen)).catch(() => {});
  setShots({ owner: me, total, people, seen });
}

// You have looked: nobody is new any more (until the next person).
export function markProfileScreenshotsSeen(me: string) {
  if (!me || shots.owner !== me || shots.people === null) return;
  if (shots.seen === shots.people) return;
  AsyncStorage.setItem(seenKey(me), String(shots.people)).catch(() => {});
  setShots({ ...shots, seen: shots.people });
}

// Screenshots of your profile: how many in all (`total`), and how many people are new since you last looked
// (`fresh`). Fresh whenever `active` turns on, the app comes back to the front, or the notification about one
// arrives. Every screen that uses this shows the same numbers.
export function useNewProfileScreenshots(me: string, active: boolean): { total: number; fresh: number } {
  const now = useSyncExternalStore(watch, () => shots, () => shots);
  useEffect(() => {
    if (!me || !active) return;
    void refreshProfileScreenshots(me);
    const state = AppState.addEventListener('change', (next) => {
      if (next === 'active') void refreshProfileScreenshots(me);
    });
    const stop = onNotificationArrived('profile_screenshots', () => void refreshProfileScreenshots(me));
    return () => {
      state.remove();
      stop();
    };
  }, [me, active]);
  if (now.owner !== me) return { total: 0, fresh: 0 };
  return { total: now.total ?? 0, fresh: newProfileScreenshots(now.people, now.seen) };
}

// For tests: start again with nothing known.
export function forgetProfileScreenshots() {
  asked++;
  shots = NOTHING;
  listWork = Promise.resolve();
  sending = false;
}
