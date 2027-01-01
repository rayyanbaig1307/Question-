import AsyncStorage from '@react-native-async-storage/async-storage';

import { fetchMyFriendLinks, type FriendLink } from './friends';
import { supabase } from './supabase';
import type { Profile } from './types';

// ---------------------------------------------------------------------------
// Add your friends 👯 (the owner, 2 Dec 2026).
//
// Real numbers showed people sign up and don't stay: the middle user had 2 friends and 35 people had none. So:
// * A NEW account is asked to add friends once, right after the birthday step ("Add 3 to get started") – the
//   Add your friends screen (src/app/(app)/add-friends.tsx). It can be skipped.
// * Anyone with fewer than 3 friends sees a "Find your friends" card at the top of Home
//   (components/home/FriendSuggestionsCard.tsx).
//
// "Quick Add" ➕ (the owner, 8 Dec 2026) comes from the SERVER (supabase/migrations/20270129000000_quick_add.sql):
// first friends of your friends, then everyone else in your own age group you haven't added yet, newest first.
// Only your own age group (under-18s only see under-18s, adults only see adults), never anyone blocked or banned.
// A server without Quick Add yet gives friends of your friends only (20270117000000_friend_suggestions.sql). Until
// the server has either (an app update that arrives before the database change), there are simply no suggestions:
// searching by username and inviting still work.
// ---------------------------------------------------------------------------

// "Add 3 to get started."
export const ADD_FRIENDS_GOAL = 3;
// The Add your friends step is for accounts made in the last 7 days.
export const NEW_ACCOUNT_MS = 7 * 24 * 60 * 60 * 1000;
// "Not now" on the Home card hides it for 3 days.
export const CARD_HIDDEN_MS = 3 * 24 * 60 * 60 * 1000;

// Why someone is suggested: friends in common, an old invite link, or 'new' – someone your age on Peekaboo you
// haven't added yet (Quick Add).
export type SuggestionReason = 'mutual' | 'invite' | 'new';
export type Suggestion = { person: Profile; mutual: number; reason: SuggestionReason };

// The line under a suggested person's name.
export function suggestionWhy(suggestion: Pick<Suggestion, 'mutual' | 'reason'>): string {
  if (suggestion.mutual > 0) return `${suggestion.mutual} ${suggestion.mutual === 1 ? 'friend' : 'friends'} in common`;
  if (suggestion.reason === 'invite') return 'From an invite link';
  if (suggestion.reason === 'new') return 'On Peekaboo';
  return 'You may know them';
}

// The reasons the server gives. Anything else counts as 'mutual', so the line under the name still says something
// true (the friends in common, or "You may know them").
function reasonFrom(value: unknown): SuggestionReason {
  return value === 'invite' || value === 'new' ? value : 'mutual';
}

// The answers that mean "this server has no suggestions yet": the function isn't there (PGRST202 or 42883,
// HTTP 404), or the owner switched it off by taking away access (42501 – the emergency off switch).
const NOT_THERE = new Set(['PGRST202', '42883', '42501']);

// Pull down to refresh on Quick Add: asks the server for a new shuffle, so the next list brings other new people
// to the top (20270306000000_quick_add_rotation.sql). A server without it, or any hiccup: nothing happens and the
// list simply loads as before.
export async function shuffleSuggestions(me: string): Promise<void> {
  try {
    await supabase.rpc('shuffle_quick_add', { expected_user_id: me });
  } catch {
    // The refresh still loads the list.
  }
}

// People to add (Quick Add), best first. null = this server doesn't have suggestions (yet).
export async function fetchFriendSuggestions(me: string, howMany = 20): Promise<Suggestion[] | null> {
  const { data, error, status } = await supabase.rpc('friend_suggestions', { expected_user_id: me, how_many: howMany });
  if (error) {
    if (status === 404 || NOT_THERE.has(error.code ?? '')) return null;
    throw error;
  }
  const rows = (Array.isArray(data) ? data : []) as { id?: unknown; mutual?: unknown; reason?: unknown }[];
  const wanted = rows.filter((row): row is { id: string; mutual?: unknown; reason?: unknown } => !!row && typeof row.id === 'string');
  if (wanted.length === 0) return [];
  // The profiles come the normal way, so the usual privacy rules decide what this phone sees.
  const { data: people, error: peopleError } = await supabase
    .from('profiles')
    .select('*')
    .in('id', wanted.map((row) => row.id));
  if (peopleError) throw peopleError;
  const byId = new Map(((people ?? []) as Profile[]).map((person) => [person.id, person]));
  const list: Suggestion[] = [];
  for (const row of wanted) {
    const person = byId.get(row.id);
    if (!person || person.id === me) continue;
    list.push({
      person,
      mutual: typeof row.mutual === 'number' && row.mutual > 0 ? Math.floor(row.mutual) : 0,
      reason: reasonFrom(row.reason),
    });
  }
  return list;
}

// How many people you've added so far: your friends plus the requests you sent that are still waiting. (A request
// counts: private accounts and under-18s always get a request first, and you've done your part.)
export function addedCount(links: Pick<FriendLink, 'status' | 'requester_id'>[], me: string): number {
  return links.filter((link) => link.status === 'accepted' || link.requester_id === me).length;
}

// Just your friends (accepted).
export function friendCount(links: Pick<FriendLink, 'status'>[]): number {
  return links.filter((link) => link.status === 'accepted').length;
}

// "2 of 3 followed" – and once you're there, "3 followed 🎉".
export function progressWords(added: number): string {
  return added >= ADD_FRIENDS_GOAL ? `${added} followed 🎉` : `${added} of ${ADD_FRIENDS_GOAL} followed`;
}

// True when the account was made in the last 7 days (an unknown date counts as not new: nobody is held up).
export function accountIsNew(createdAt: string | null | undefined, now = Date.now()): boolean {
  if (typeof createdAt !== 'string') return false;
  const made = Date.parse(createdAt);
  return Number.isFinite(made) && now - made <= NEW_ACCOUNT_MS && now - made > -NEW_ACCOUNT_MS;
}

// ---------------------------------------------------------------------------
// The one-time "Add your friends" step for new accounts
// ---------------------------------------------------------------------------

const stepKey = (me: string) => `peekaboo-add-friends-step:${me}`;

// Should the Add your friends step open now? Only for a new account that hasn't seen it on this phone and has added
// fewer than 3 people. Any problem (no signal…) means "no": it never gets in the way.
export async function needsAddFriendsStep(me: string, createdAt: string | null | undefined, now = Date.now()): Promise<boolean> {
  if (!me || !accountIsNew(createdAt, now)) return false;
  try {
    if ((await AsyncStorage.getItem(stepKey(me))) === 'yes') return false;
    return addedCount(await fetchMyFriendLinks(me), me) < ADD_FRIENDS_GOAL;
  } catch {
    return false;
  }
}

// The step was shown (finished or skipped): it doesn't open by itself again on this phone.
export function markAddFriendsStepShown(me: string): void {
  AsyncStorage.setItem(stepKey(me), 'yes').catch(() => {});
}

// ---------------------------------------------------------------------------
// The "Find your friends" card at the top of Home (fewer than 3 friends)
// ---------------------------------------------------------------------------

const cardKey = (me: string) => `peekaboo-friends-card-hidden:${me}`;

// "Not now": the card stays away for 3 days.
export function hideFriendsCard(me: string, now = Date.now()): void {
  AsyncStorage.setItem(cardKey(me), String(now)).catch(() => {});
}

// Is the card hidden right now? (A phone clock that jumped back doesn't hide it for longer than 3 days.)
export async function friendsCardHidden(me: string, now = Date.now()): Promise<boolean> {
  const saved = Number(await AsyncStorage.getItem(cardKey(me)).catch(() => null));
  return Number.isFinite(saved) && saved > 0 && now - saved < CARD_HIDDEN_MS && now - saved > -CARD_HIDDEN_MS;
}
