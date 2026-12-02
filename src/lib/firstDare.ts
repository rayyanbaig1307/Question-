import AsyncStorage from '@react-native-async-storage/async-storage';

import { fetchMyFriendLinks, otherPerson, type FriendLink } from './friends';
import { supabase } from './supabase';
import type { Profile } from './types';

// ---------------------------------------------------------------------------
// Your first dare 😈 (the owner, 2 Dec 2026: "dare on day one").
//
// Dares are what makes Peekaboo different, but hardly anyone sent one. So once you have at least 1 friend and have
// never sent a dare, Home shows a card with a fun dare already filled in: one tap sends it to that friend
// (components/home/FirstDareCard.tsx). "Another idea" swaps the dare; "Not now" hides the card for a week.
//
// It uses the dare that already works any time: a dare sent in your chat with a friend (lib/chat.ts sendDareTo –
// the same one as Dare a friend). It does NOT use "dare your friends with today's dare" (dare_nominations): that
// only works after you have done today's dare yourself, so a new person can't start with it.
// ---------------------------------------------------------------------------

// Easy, friendly dares that take a few seconds and a camera – fine for a 13-year-old and for someone you just added.
// Every one must pass the same safety checks as a dare someone types (tests/unit/first-dare.test.mjs checks that).
export const FIRST_DARE_IDEAS: readonly string[] = [
  'Send me your funniest face right now 🤪',
  'Show me exactly what you are doing right now – no posing 👀',
  'Do your best dance move for 5 seconds 💃',
  'Sing one line of your favourite song 🎤',
  'Show me the weirdest thing within reach 🧐',
  'Do your best impression of a teacher 👩‍🏫',
  'Balance something on your head and send proof 🎩',
  'Show me your shoes right now 👟',
];

// "Not now" hides the card for a week.
export const HIDDEN_MS = 7 * 24 * 60 * 60 * 1000;

// The idea at this place in the list (it goes round and round, so "Another idea" never runs out).
export function firstDareIdea(index: number): string {
  const count = FIRST_DARE_IDEAS.length;
  return FIRST_DARE_IDEAS[((Math.floor(index) % count) + count) % count];
}

// Where the list starts for you: different people start with different dares, and the same person always with
// the same one.
export function startIndexFor(me: string): number {
  let sum = 0;
  for (let i = 0; i < me.length; i++) sum = (sum + me.charCodeAt(i)) % 9973;
  return sum % FIRST_DARE_IDEAS.length;
}

// The friend the card suggests: the one you became friends with last (your newest friend is the one you are most
// likely thinking about right now). null with no friends.
export function friendToDare(links: FriendLink[], me: string): Profile | null {
  const friends = links.filter((link) => link.status === 'accepted');
  if (friends.length === 0) return null;
  const newest = [...friends].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
  return otherPerson(newest, me);
}

const doneKey = (me: string) => `peekaboo-first-dare-done:${me}`;
const hiddenKey = (me: string) => `peekaboo-first-dare-hidden:${me}`;

// You sent a dare (from the card, or the phone learned you had sent one before): the card never comes back here.
export function markFirstDareDone(me: string): void {
  AsyncStorage.setItem(doneKey(me), 'yes').catch(() => {});
}

// "Not now": the card stays away for a week.
export function hideFirstDare(me: string, now = Date.now()): void {
  AsyncStorage.setItem(hiddenKey(me), String(now)).catch(() => {});
}

// Have you ever sent a dare to a friend? (Only your own messages are counted – the usual privacy rules apply.)
async function hasSentADare(me: string): Promise<boolean> {
  const { count, error } = await supabase
    .from('messages')
    .select('id', { count: 'exact', head: true })
    .eq('sender_id', me)
    .eq('kind', 'dare');
  if (error) throw error;
  return (count ?? 0) > 0;
}

// Should the card show, and for which friend? null = no card: no friends yet, you already sent a dare, you tapped
// "Not now" in the last week, or something couldn't be loaded (it never gets in the way).
export async function firstDareFriend(me: string, now = Date.now()): Promise<Profile | null> {
  if (!me) return null;
  try {
    if ((await AsyncStorage.getItem(doneKey(me))) === 'yes') return null;
    const hidden = Number(await AsyncStorage.getItem(hiddenKey(me)));
    if (Number.isFinite(hidden) && hidden > 0 && now - hidden < HIDDEN_MS && now - hidden > -HIDDEN_MS) return null;
    const friend = friendToDare(await fetchMyFriendLinks(me), me);
    if (!friend) return null;
    if (await hasSentADare(me)) {
      markFirstDareDone(me);
      return null;
    }
    return friend;
  } catch {
    return null;
  }
}
