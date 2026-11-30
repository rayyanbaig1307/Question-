import AsyncStorage from '@react-native-async-storage/async-storage';

import { fetchShowOnline, WAIT_WHEN_MISSING_MS } from './online';

// ---------------------------------------------------------------------------
// The one-time card "🟢 New: friends can see when you're on Peekaboo" (top of the Chat page).
//
// "Show when I'm online" starts ON for everyone, so the app says so once, the first time the Chat page shows after the
// server has the feature (the Privacy Policy promises to tell you in the app when the app changes how it shares).
// "Got it" or "Turn it off" are remembered on this phone, per account, so it never shows again here. Someone who has
// already turned the switch off never sees it.
//
// 30 Nov: friends now also see how long ago you were on (up to 2 days), so the card says that too, and shows once
// more to people who tapped "Got it" on the first card (with a title about what's new).
// ---------------------------------------------------------------------------

// "Got it" (or the switch changed) on the card that says how long ago (30 Nov).
const seenKey = (me: string) => `peekaboo-online-notice-2:${me}`;
// "Got it" on the first card (29 Nov, only the green dot).
const firstCardKey = (me: string) => `peekaboo-online-notice:${me}`;

// Which card: "first" (never saw one) or "again" (saw the first card, before "how long ago").
export type OnlineNotice = 'first' | 'again';

// The last answer, so the Chat page coming into view doesn't ask the server every time (only every 10 minutes while
// the server doesn't have it yet, or there's no signal).
let checked: { me: string; at: number; show: boolean } | null = null;

// Remember that this account has seen the card (or changed the switch itself) on this phone.
export function markOnlineNoticeSeen(me: string): void {
  if (!me) return;
  if (checked?.me === me) checked = { ...checked, show: false };
  AsyncStorage.setItem(seenKey(me), 'yes').catch(() => {});
}

// Should the Chat page show the card to this account, and which one? Only when it hasn't been seen on this phone,
// the server has See who's online, and the switch is on (null: no card). Never throws.
export async function needsOnlineNotice(me: string): Promise<OnlineNotice | null> {
  if (!me) return null;
  const said = async (key: string) => (await AsyncStorage.getItem(key).catch(() => null)) === 'yes';
  if (await said(seenKey(me))) return null;
  const kind: OnlineNotice = (await said(firstCardKey(me))) ? 'again' : 'first';
  if (checked?.me === me && (checked.show || Date.now() - checked.at < WAIT_WHEN_MISSING_MS)) return checked.show ? kind : null;
  const on = await fetchShowOnline();
  checked = { me, at: Date.now(), show: on === true };
  // Already off: nothing to tell.
  if (on === false) markOnlineNoticeSeen(me);
  return on === true ? kind : null;
}
