import AsyncStorage from '@react-native-async-storage/async-storage';
import { randomUUID } from 'expo-crypto';
import { useEffect, useSyncExternalStore } from 'react';

import { AUDIENCE_PEOPLE_MAX, audienceList } from './audienceList';
import { supabase } from './supabase';
import type { Audience } from './types';

// ---------------------------------------------------------------------------
// Choose who sees a post 👀 (the owner, 6 Dec 2026).
//
// "Who sees this?" has three answers when you post:
//   * Friends and followers – everyone who can normally see your posts (a public account: "Everyone");
//   * Close friends   – your list in Settings → Close friends;
//   * Specific people – only the friends you tick, for this one post.
//
// The server decides who can load a post (supabase/migrations/20270124000000_post_audience_people.sql): a post for
// specific people says `list:<id>` and the server keeps who is on that list. Only the poster can read who is on it;
// someone on it only learns how many, so the app can say "Just you".
// Until the server has it (an app update that arrives before the database change), "Specific people" isn't offered
// and the other two work as they always did.
// ---------------------------------------------------------------------------

export type AudienceChoice =
  | { kind: 'everyone' }
  | { kind: 'close_friends' }
  | { kind: 'people'; people: string[] };

export { AUDIENCE_PEOPLE_MAX, audienceList, prepareAudience, saveAudienceList } from './audienceList';

export const ALL_FRIENDS: AudienceChoice = { kind: 'everyone' };

// What goes on the post for a choice. "Specific people" gets a brand-new list id, made here on the phone, so a send
// that is tried again uses the same list.
export function planAudience(choice: AudienceChoice): { audience: Audience; people?: string[] } {
  if (choice.kind === 'close_friends') return { audience: 'close_friends' };
  if (choice.kind === 'people' && choice.people.length > 0) {
    return { audience: `list:${randomUUID()}`, people: choice.people.slice(0, AUDIENCE_PEOPLE_MAX) };
  }
  return { audience: 'everyone' };
}

// ---------------------------------------------------------------------------
// The server
// ---------------------------------------------------------------------------

// The answers that mean "this server has no lists yet": the function isn't there, or access was taken away.
const NOT_THERE = new Set(['PGRST202', 'PGRST205', '42883', '42P01', '42501']);
const missing = (error: { code?: string } | null | undefined, status?: number) => status === 404 || NOT_THERE.has(error?.code ?? '');

let available: Promise<boolean> | null = null;

// Can this server share a post with specific people? Asked once; a lost connection is asked again next time.
export function audiencePeopleAvailable(): Promise<boolean> {
  available ??= (async () => {
    const { error, status } = await supabase.rpc('audience_info', { lists: [] });
    if (!error) return true;
    if (missing(error, status)) return false;
    available = null;
    return false;
  })().catch(() => {
    available = null;
    return false;
  });
  return available;
}

// ---------------------------------------------------------------------------
// Remembering your last choice (on this phone, for this account)
// ---------------------------------------------------------------------------

const lastKey = (me: string) => `peekaboo-audience:${me}`;

function readChoice(value: unknown): AudienceChoice {
  if (!value || typeof value !== 'object') return ALL_FRIENDS;
  const { kind, people } = value as { kind?: unknown; people?: unknown };
  if (kind === 'close_friends') return { kind: 'close_friends' };
  if (kind === 'people' && Array.isArray(people)) {
    const ids = [...new Set(people.filter((id): id is string => typeof id === 'string'))];
    if (ids.length > 0) return { kind: 'people', people: ids.slice(0, AUDIENCE_PEOPLE_MAX) };
  }
  return ALL_FRIENDS;
}

// What you picked last time (Friends and followers when there is nothing saved, or it can't be read).
export async function loadLastAudience(me: string): Promise<AudienceChoice> {
  try {
    const saved = await AsyncStorage.getItem(lastKey(me));
    return saved ? readChoice(JSON.parse(saved)) : ALL_FRIENDS;
  } catch {
    return ALL_FRIENDS;
  }
}

export function rememberAudience(me: string, choice: AudienceChoice): void {
  AsyncStorage.setItem(lastKey(me), JSON.stringify(choice)).catch(() => {});
}

// A remembered choice, made safe to use now: ticked people who aren't your friends any more are dropped, and
// "Specific people" falls back to Friends and followers when nobody is left or this server can't do it.
export function usableChoice(choice: AudienceChoice, friendIds: readonly string[] | null, peopleAvailable: boolean): AudienceChoice {
  if (choice.kind !== 'people') return choice;
  if (!peopleAvailable) return ALL_FRIENDS;
  if (!friendIds) return choice;
  const friends = new Set(friendIds);
  const people = choice.people.filter((id) => friends.has(id));
  return people.length > 0 ? { kind: 'people', people } : ALL_FRIENDS;
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

// The picker's row, e.g. "Friends and followers", "⭐ Close friends", "🔒 Sam and Alex", "🔒 3 people".
// `names`: id → name for your friends. `publicAccount`: your account is public, so "everyone" really is everyone.
// (Since followers, 8 Dec 2026: a post for "everyone" also reaches the people who follow you – not only friends.)
export function choiceLabel(choice: AudienceChoice, names: (id: string) => string | null, publicAccount = false): string {
  if (choice.kind === 'close_friends') return '⭐ Close friends';
  if (choice.kind === 'people') return `🔒 ${peopleWords(choice.people, names)}`;
  return publicAccount ? 'Everyone' : EVERYONE_PRIVATE;
}

// The first answer on a private account: your friends and the people you let follow you.
export const EVERYONE_PRIVATE = 'Friends and followers';

// "Sam", "Sam and Alex", "3 people".
export function peopleWords(people: readonly string[], names: (id: string) => string | null): string {
  const known = people.map(names);
  if (people.length === 1) return known[0] ?? '1 person';
  if (people.length === 2 && known[0] && known[1]) return `${known[0]} and ${known[1]}`;
  return `${people.length} people`;
}

export type AudienceInfo = { size: number; mine: boolean; people?: string[] };

// The small label on a post or story so everyone looking knows it is limited – or null when it is for all friends.
//   close friends            → "⭐ Close friends"
//   specific people, to you  → "🔒 Just you" (you are the only one) or "🔒 Only some friends"
//   specific people, by you  → "🔒 Only Sam", "🔒 Only Sam and Alex", "🔒 Only 3 people"
// `info` is what the server said about the list (null while it isn't known yet).
export function audienceTag(
  audience: string | null | undefined,
  mine: boolean,
  info: AudienceInfo | null | undefined,
  names: (id: string) => string | null = () => null,
): string | null {
  if (audience === 'close_friends') return '⭐ Close friends';
  if (!audienceList(audience)) return null;
  if (mine) {
    if (info?.people && info.people.length > 0) return `🔒 Only ${peopleWords(info.people, names)}`;
    return '🔒 Only some friends';
  }
  return info?.size === 1 ? '🔒 Just you' : '🔒 Only some friends';
}

// ---------------------------------------------------------------------------
// What the server says about lists (how many people; for your own: who). One shared copy, asked for in one go.
// ---------------------------------------------------------------------------

let known: ReadonlyMap<string, AudienceInfo> = new Map();
const wanted = new Set<string>();
const asked = new Set<string>();
let flush: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// Reads the server's answer: [{ list, size, mine, people? }].
export function readAudienceInfo(value: unknown): Map<string, AudienceInfo> {
  const found = new Map<string, AudienceInfo>();
  if (!Array.isArray(value)) return found;
  for (const row of value as { list?: unknown; size?: unknown; mine?: unknown; people?: unknown }[]) {
    if (!row || typeof row.list !== 'string') continue;
    const size = Number(row.size);
    if (!Number.isFinite(size) || size < 1) continue;
    const people = Array.isArray(row.people) ? row.people.filter((id): id is string => typeof id === 'string') : undefined;
    found.set(row.list, { size, mine: row.mine === true, ...(people ? { people } : {}) });
  }
  return found;
}

async function fetchWanted() {
  flush = null;
  const lists = [...wanted];
  wanted.clear();
  if (lists.length === 0) return;
  lists.forEach((list) => asked.add(list));
  const { data, error } = await supabase.rpc('audience_info', { lists });
  if (error) {
    // Not known this time (no connection, or this server has no lists): the plain label stays. Ask again later.
    lists.forEach((list) => asked.delete(list));
    return;
  }
  const next = new Map(known);
  for (const [list, info] of readAudienceInfo(data)) next.set(list, info);
  known = next;
  listeners.forEach((listener) => listener());
}

// What is known about the list a post or story was shared with (null: not a list, or not known yet). The first
// time a list is seen it is asked about – all the lists on screen go to the server in ONE question.
export function useAudienceInfo(audience: string | null | undefined): AudienceInfo | null {
  const list = audienceList(audience);
  const all = useSyncExternalStore(subscribe, () => known, () => known);
  useEffect(() => {
    if (!list || known.has(list) || asked.has(list)) return;
    wanted.add(list);
    flush ??= setTimeout(() => void fetchWanted().catch(() => {}), 0);
  }, [list]);
  return list ? (all.get(list) ?? null) : null;
}

// A post you just made: its list is known straight away (no question to the server).
export function noteMyAudience(audience: Audience, people: string[] | undefined): void {
  const list = audienceList(audience);
  if (!list || !people || people.length === 0) return;
  const next = new Map(known);
  next.set(list, { size: people.length, mine: true, people });
  known = next;
  listeners.forEach((listener) => listener());
}
