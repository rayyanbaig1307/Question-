import AsyncStorage from '@react-native-async-storage/async-storage';

import type { Moment } from './moments';
import { fetchNotificationPrefs } from './notificationPrefs';
import {
  askSystemForNotifications,
  notificationAccess,
  prepareNotifications,
  registerForPush,
  scheduleDropNotifications,
} from './notifications';

// ---------------------------------------------------------------------------
// Asking for notifications at a good moment (the owner, 2 Dec 2026).
//
// Before: the phone's "Allow notifications?" popup came up about 2 seconds after the very first launch, before the
// app had shown what a notification would be good for. Most people said no (only 72 of 204 accounts had a push
// address), and on an iPhone that popup can never be shown again.
//
// Now:
// * Nothing is asked on the first launch.
// * Right after a "meaningful moment" – you sent a friend request, a message, a peek or a dare (lib/moments.ts,
//   and the outbox) – OUR OWN card asks: "Want to know when they reply? 👀" (components/NotificationAsk.tsx).
//   - "Yes, tell me" → the phone's popup → allowed: this phone is signed up for pushes at once.
//   - "Not now" → the phone's popup is NOT shown, so it is still there for another day.
// * Someone who already said no to the phone's popup gets the same card with "Open Settings" instead (only the
//   phone's Settings can turn them on then).
// * It never nags: after each ask it waits 3 days, then 7, then 14, then 30 between asks.
// ---------------------------------------------------------------------------

// Days to wait before asking again: after the 1st ask, the 2nd, the 3rd, and every one after that.
export const ASK_GAPS_DAYS: readonly number[] = [3, 7, 14, 30];
const DAY_MS = 24 * 60 * 60 * 1000;

// What the card can be: 'ask' leads to the phone's popup, 'settings' to the phone's Settings.
export type AskKind = 'ask' | 'settings';
type Asked = { times: number; last: number };

const askedKey = (me: string) => `peekaboo-notify-ask:${me}`;

// May we ask now? Never asked: yes. Otherwise only after the wait for that many asks (a phone clock that jumped
// back doesn't make the wait longer than it should be).
export function mayAskAgain(asked: Asked | null, now: number): boolean {
  if (!asked || asked.times <= 0) return true;
  const gapDays = ASK_GAPS_DAYS[Math.min(asked.times, ASK_GAPS_DAYS.length) - 1];
  const since = now - asked.last;
  return since >= gapDays * DAY_MS || since < -DAY_MS;
}

async function readAsked(me: string): Promise<Asked | null> {
  try {
    const value = JSON.parse((await AsyncStorage.getItem(askedKey(me))) ?? 'null') as Partial<Asked> | null;
    if (!value || typeof value.times !== 'number' || typeof value.last !== 'number') return null;
    return { times: Math.max(0, Math.floor(value.times)), last: value.last };
  } catch {
    return null;
  }
}

// Which card to show after a moment, or null for none: notifications are already on, this app build has none, or
// we asked not long ago.
export async function whatToAsk(me: string, now = Date.now()): Promise<AskKind | null> {
  if (!me) return null;
  const access = await notificationAccess();
  if (access !== 'ask' && access !== 'blocked') return null;
  if (!mayAskAgain(await readAsked(me), now)) return null;
  return access === 'ask' ? 'ask' : 'settings';
}

// The card was shown: count it (whatever they answer), so the next one waits.
export async function noteAsked(me: string, now = Date.now()): Promise<void> {
  const before = await readAsked(me);
  await AsyncStorage.setItem(askedKey(me), JSON.stringify({ times: (before?.times ?? 0) + 1, last: now })).catch(() => {});
}

// The words on the card.
export function askWords(moment: Moment, kind: AskKind): { title: string; body: string; yes: string; no: string } {
  const title = moment === 'friend_request' ? 'Want to know when they follow you back? 👀' : 'Want to know when they reply? 👀';
  return kind === 'ask'
    ? {
        title,
        body: "Turn on notifications and we'll tell you the moment it happens. You can switch them off any time in Settings.",
        yes: 'Yes, tell me',
        no: 'Not now',
      }
    : {
        title,
        body: "Notifications are off for Peekaboo on this phone. You can turn them on in your phone's Settings.",
        yes: 'Open Settings',
        no: 'Not now',
      };
}

// Notifications are allowed: set this week's drop alerts (unless switched off) and save this phone's push address.
// Does nothing while they aren't allowed – it never asks. Runs every time the app opens, when the app comes back
// from the phone's Settings, and right after someone allows them.
export async function startNotifications(me: string): Promise<boolean> {
  await prepareNotifications();
  if (!me || (await notificationAccess()) !== 'granted') return false;
  const drops = await fetchNotificationPrefs(me)
    .then((prefs) => prefs.drops)
    .catch(() => true);
  await scheduleDropNotifications(drops).catch((error) => console.warn('Could not schedule drop alerts', error));
  await registerForPush();
  return true;
}

// They said "Yes, tell me": show the phone's popup, and if they allow it, sign this phone up straight away.
export async function allowNotifications(me: string): Promise<boolean> {
  if (!(await askSystemForNotifications())) return false;
  return startNotifications(me);
}

// They switched a notification on in Settings themselves: if the phone was never asked, ask now. Returns what the
// phone says afterwards, so Settings can say "turn them on in your phone's Settings" when they are blocked.
export async function wantNotifications(me: string): Promise<'granted' | 'blocked' | 'none'> {
  const access = await notificationAccess();
  if (access === 'none') return 'none';
  if (access === 'blocked') return 'blocked';
  if (access === 'ask' && !(await askSystemForNotifications())) return 'blocked';
  await startNotifications(me);
  return 'granted';
}
