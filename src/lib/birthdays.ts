import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { supabase } from './supabase';

// ---------------------------------------------------------------------------
// Friends' birthdays 🎂 – only if they said yes.
//
// "Let friends know when it's my birthday" (Settings → Privacy & safety, or the one-time card at the top of the Chat
// page) is OFF unless you turn it on. When a friend has it on, then on their birthday you see 🎂 next to their name
// (Chat list, My friends, your chat with them) and a "🎂 Birthdays today" row at the top of the Chat page.
//
// The server (supabase/migrations/20270109000000_birthdays.sql) only ever says "it's their birthday today" – never
// the year, the age or the date on another day. "Today" is this phone's date (sent as 'YYYY-MM-DD'); the server only
// takes a date within 1 day of its own. The birthday saved for the 18+ rules (lib/birthday.ts) doesn't change.
// Until the server has it (an app update that arrives before the database change), everything here quietly shows
// nothing: no card, no switch, no 🎂, no errors, and it only asks again every 10 minutes.
// ---------------------------------------------------------------------------

// What "🎉 Say hi" (Birthdays today) types in the chat box for you (it is never sent by itself).
export const HAPPY_BIRTHDAY_TEXT = 'Happy birthday! 🎂';
// The chat screen's `say` route value that types it in.
export const SAY_HAPPY_BIRTHDAY = 'birthday';
// A screen that opens asks the server again only if what it has is older than this (a friend may have just turned
// theirs on). Pulling down the Chat list always asks.
export const FRESH_FOR_MS = 15 * 60_000;
// The server doesn't have it yet (or the owner switched it off): ask again at most this often.
export const WAIT_WHEN_MISSING_MS = 10 * 60_000;

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

// Today's date on this phone (its own time zone), as 'YYYY-MM-DD'.
export function localDay(now: Date = new Date()): string {
  return `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

// How long until the next day starts on this phone (one second after midnight, so the date has surely changed).
export function msUntilTomorrow(now: Date = new Date()): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
  return Math.max(1000, next.getTime() - now.getTime());
}

// The answers that mean "this server has no birthdays yet": the function isn't there yet (PGRST202 or 42883, HTTP
// 404), or the owner switched it off by taking away access (42501 – the emergency off switch at the top of the
// migration). Anything else (no signal, a time-out, a server hiccup) is a real error, and the app keeps what it shows.
const NOT_THERE = new Set(['PGRST202', '42883', '42501']);
export function serverHasNoBirthdays(error: { code?: string } | null | undefined, status?: number): boolean {
  return status === 404 || NOT_THERE.has(error?.code ?? '');
}
// The server didn't take the phone's date (it's more than a day away from the server's – the phone's clock is wrong).
const WRONG_DAY = '22023';

// ---------------------------------------------------------------------------
// The date on screen (it changes at midnight)
// ---------------------------------------------------------------------------

// Today's date on this phone ('YYYY-MM-DD'). The screen is drawn again just after midnight, and when the app comes
// back to the front (a phone asleep at midnight may not run the timer on time).
export function useLocalDay(): string {
  // The answer comes from the clock, so the React Compiler must not keep an old one.
  'use no memo';
  // Only there to draw again (the date itself is read fresh below).
  const [, setTick] = useState(0);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const plan = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        setTick((tick) => tick + 1);
        plan();
      }, msUntilTomorrow());
    };
    plan();
    const watch = AppState.addEventListener('change', (next) => {
      if (next !== 'active') return;
      setTick((tick) => tick + 1);
      plan();
    });
    return () => {
      if (timer) clearTimeout(timer);
      watch.remove();
    };
  }, []);
  return localDay();
}

// ---------------------------------------------------------------------------
// Which friends have their birthday today (one shared copy for every screen)
// ---------------------------------------------------------------------------

type TodayState = {
  owner: string | null; // the account this copy belongs to
  day: string | null; // the phone's date it is for
  available: boolean | null; // does the server have it? (null: not known yet)
  ids: ReadonlySet<string>; // friends whose birthday it is
};

const NOBODY: ReadonlySet<string> = new Set();
let today: TodayState = { owner: null, day: null, available: null, ids: NOBODY };
let loadedAt = 0;
let loading: { key: string; request: Promise<void> } | null = null;
// Until when not to ask, because the server doesn't have it yet.
let missingUntil = 0;
// Every change gets the next number; an answer older than the one on screen is dropped.
let requests = 0;
let shown = 0;
const listeners = new Set<() => void>();

function publish(next: TodayState, ticket: number): boolean {
  if (ticket < shown) return false;
  shown = ticket;
  today = next;
  listeners.forEach((listener) => listener());
  return true;
}

// Your friends whose birthday it is on `day` (this phone's date), or null when this server doesn't have it yet.
export async function fetchFriendsBirthdaysToday(day: string): Promise<Set<string> | null> {
  const { data, error, status } = await supabase.rpc('friends_birthdays_today', { local_day: day });
  if (error) {
    if (serverHasNoBirthdays(error, status)) return null;
    // The phone's date is far off: nothing to show (asking again later is enough).
    if (error.code === WRONG_DAY) return new Set();
    throw error;
  }
  const ids = new Set<string>();
  for (const row of (Array.isArray(data) ? data : []) as { friend_id?: unknown }[]) {
    if (row && typeof row.friend_id === 'string') ids.add(row.friend_id);
  }
  return ids;
}

// Ask again (only if the copy is older than 15 minutes, unless `force`). A new account or a new day forgets the old
// copy straight away (so yesterday's 🎂 go at midnight). Never throws: on a failure the screens keep what they show.
export function refreshFriendsBirthdays(me: string, day: string = localDay(), force = false): Promise<void> {
  if (!me) return Promise.resolve();
  if (today.owner !== me || today.day !== day) {
    publish({ owner: me, day, available: null, ids: NOBODY }, ++requests);
    loadedAt = 0;
  }
  if (Date.now() < missingUntil) return Promise.resolve();
  if (!force && Date.now() - loadedAt < FRESH_FOR_MS) return Promise.resolve();
  const key = `${me}|${day}`;
  if (loading && loading.key === key) return loading.request;
  const ticket = ++requests;
  const request = fetchFriendsBirthdaysToday(day)
    .then((ids) => {
      // Dropped if the account or the day changed meanwhile.
      if (today.owner !== me || today.day !== day) return;
      if (ids === null) {
        missingUntil = Date.now() + WAIT_WHEN_MISSING_MS;
        publish({ owner: me, day, available: false, ids: NOBODY }, ticket);
        return;
      }
      if (publish({ owner: me, day, available: true, ids }, ticket)) loadedAt = Date.now();
    })
    .catch((error) => console.warn("Could not check friends' birthdays", error))
    .finally(() => {
      if (loading?.request === request) loading = null;
    });
  loading = { key, request };
  return request;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const read = () => today;

// For screens: the ids of your friends whose birthday it is today (on this phone's date). `watch`: this screen is on
// screen now, so ask the server (unless the copy is fresh). Nothing at all until the server has it.
export function useFriendsBirthdays(me: string, watch = true): ReadonlySet<string> {
  // The answer depends on the date (it changes at midnight) and a shared copy that changes behind the scenes, so the
  // React Compiler must not keep an old one.
  'use no memo';
  const current = useSyncExternalStore(subscribe, read, read);
  const day = useLocalDay();
  useEffect(() => {
    if (watch && me) void refreshFriendsBirthdays(me, day);
  }, [me, day, watch]);
  if (!me || current.owner !== me || current.day !== day || current.available !== true) return NOBODY;
  return current.ids;
}

// ---------------------------------------------------------------------------
// Your own switch: "Let friends know when it's my birthday"
// ---------------------------------------------------------------------------

export type BirthdaySharing = {
  sharing: boolean; // your switch is on
  asked: boolean; // you already answered (the card never asks again, on any phone)
  hasBirthday: boolean; // you saved a birthday (the card only asks people who did)
};

type SharingState = { owner: string | null; status: BirthdaySharing | null };
let sharingState: SharingState = { owner: null, status: null };
let sharingRequests = 0;
let sharingShown = 0;
let sharingLoadedAt = 0;
let sharingMissingUntil = 0;
// The card asks again at most this often while you haven't answered (the Chat page comes on screen often).
const SHARING_FRESH_MS = 60_000;
const sharingListeners = new Set<() => void>();

function publishSharing(next: SharingState, ticket: number) {
  if (ticket < sharingShown) return;
  // Once you've answered, it can't go back to "not asked": an older check that was still on its way (read before your
  // answer was saved) never brings the one-time card back.
  const now = sharingState.owner === next.owner ? sharingState.status : null;
  if (now?.asked && next.status && !next.status.asked) {
    next = { owner: next.owner, status: { ...next.status, asked: true, sharing: now.sharing } };
  }
  sharingShown = ticket;
  sharingState = next;
  sharingListeners.forEach((listener) => listener());
}

// Your switch and whether you already answered, or null when it can't be told right now or the server doesn't have
// it yet (then the switch and the card stay hidden). Never throws.
export async function fetchBirthdaySharing(): Promise<BirthdaySharing | null> {
  try {
    const { data, error, status } = await supabase.rpc('birthday_sharing_status');
    if (error) {
      if (serverHasNoBirthdays(error, status)) sharingMissingUntil = Date.now() + WAIT_WHEN_MISSING_MS;
      return null;
    }
    if (!data || typeof data !== 'object') return null;
    const row = data as { sharing?: unknown; asked?: unknown; has_birthday?: unknown };
    return { sharing: row.sharing === true, asked: row.asked === true, hasBirthday: row.has_birthday === true };
  } catch {
    return null;
  }
}

// Ask the server for your switch again (for the card): at most once a minute, never while the server doesn't have
// it, and not once you've answered (the answer can't go back to "not asked"). Never throws.
export async function refreshBirthdaySharing(me: string): Promise<void> {
  if (!me) return;
  if (sharingState.owner !== me) {
    publishSharing({ owner: me, status: null }, ++sharingRequests);
    sharingLoadedAt = 0;
  }
  if (Date.now() < sharingMissingUntil) return;
  if (sharingState.status?.asked) return;
  if (Date.now() - sharingLoadedAt < SHARING_FRESH_MS) return;
  sharingLoadedAt = Date.now();
  const ticket = ++sharingRequests;
  const status = await fetchBirthdaySharing();
  if (sharingState.owner !== me) return;
  // Can't tell right now: ask again next time.
  if (status === null) {
    sharingLoadedAt = 0;
    return;
  }
  publishSharing({ owner: me, status }, ticket);
}

function subscribeSharing(listener: () => void) {
  sharingListeners.add(listener);
  return () => {
    sharingListeners.delete(listener);
  };
}
const readSharing = () => sharingState;

// For the Chat page's one-time card: your switch and whether you already answered (null: not known, or the server
// doesn't have it yet). `watch`: the page is on screen, so ask the server (until you've answered).
export function useBirthdaySharing(me: string, watch = true): BirthdaySharing | null {
  // A shared copy that changes behind the scenes (you answered in Settings), so the React Compiler must not keep an
  // old one.
  'use no memo';
  const current = useSyncExternalStore(subscribeSharing, readSharing, readSharing);
  useEffect(() => {
    if (watch && me) void refreshBirthdaySharing(me);
  }, [me, watch]);
  return me && current.owner === me ? current.status : null;
}

// Turn your switch on or off ("Yes, show it" / "No thanks" on the card do the same). Either answer is remembered on
// the server, so the card never asks again. Throws if it couldn't be saved (the screen explains why). Gives back the
// setting the server saved.
export async function setBirthdaySharing(me: string, on: boolean): Promise<boolean> {
  const { data, error } = await supabase.rpc('set_birthday_sharing', { turn_on: on, expected_user_id: me });
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  // The number is taken once it's saved, so a check that started while it was being saved (and may have read it from
  // before) counts as older and can't replace it.
  const ticket = ++sharingRequests;
  const saved = data === true;
  if (sharingState.owner === me || sharingState.owner === null) {
    const hasBirthday = sharingState.owner === me ? (sharingState.status?.hasBirthday ?? false) : false;
    publishSharing({ owner: me, status: { sharing: saved, asked: true, hasBirthday } }, ticket);
  }
  return saved;
}
