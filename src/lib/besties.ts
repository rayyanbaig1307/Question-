import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useSyncExternalStore } from 'react';

import { supabase } from './supabase';

// ---------------------------------------------------------------------------
// Pin a bestie 💗 (the owner, 6 Dec 2026).
//
// You can pin up to 3 friends as besties (their profile → ••• → Pin as bestie, or Settings → Besties). Their newest
// post shows first on Home with a small "💗 Bestie" label. It is private: only you can see who your besties are, and
// the bestie is never told.
//
// The server keeps the list (supabase/migrations/20270123000000_besties.sql) and only ever shows a person their own
// pins. This phone also keeps a copy (peekaboo-besties:<you>), so Home can put them first the moment it opens – and so
// a home screen widget can use the list later.
// Until the server has it (an app update that arrives before the database change), there is no bestie option at all.
// ---------------------------------------------------------------------------

export const BESTIE_MAX = 3;
// A bestie's newest post is put first on Home when it is from the last 7 days (an older one stays where it is).
export const BESTIE_POST_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
// A screen that opens asks the server again only if what it has is older than this.
const FRESH_FOR_MS = 60_000;

// The server's words when you already have 3.
export const TOO_MANY_BESTIES = 'You can pin up to 3 besties – unpin one first';

// The answers that mean "this server has no besties yet": the table or function isn't there, or access was taken away.
const NOT_THERE = new Set(['PGRST202', 'PGRST205', '42883', '42P01', '42501']);
const missing = (error: { code?: string } | null | undefined, status?: number) => status === 404 || NOT_THERE.has(error?.code ?? '');

// Your besties' ids in the order you pinned them, or null when this server doesn't have besties yet.
export async function fetchBesties(me: string): Promise<string[] | null> {
  const { data, error, status } = await supabase.from('besties').select('friend, pinned_at').eq('owner', me).order('pinned_at', { ascending: true });
  if (error) {
    if (missing(error, status)) return null;
    throw error;
  }
  return ((data ?? []) as { friend?: unknown }[]).map((row) => row.friend).filter((id): id is string => typeof id === 'string');
}

// ---------------------------------------------------------------------------
// One shared copy for every screen (Home, profiles and Settings show the same pins)
// ---------------------------------------------------------------------------

type State = { owner: string | null; available: boolean | null; ids: readonly string[] };
const NONE: readonly string[] = [];
let state: State = { owner: null, available: null, ids: NONE };
let loadedAt = 0;
let loading: { owner: string; request: Promise<void> } | null = null;
// Every change gets the next number; an answer older than what is on screen is dropped.
let asked = 0;
let shown = 0;
const listeners = new Set<() => void>();
const savedKey = (me: string) => `peekaboo-besties:${me}`;

function publish(next: State, ticket: number): boolean {
  if (ticket < shown) return false;
  shown = ticket;
  state = next;
  listeners.forEach((listener) => listener());
  if (next.owner && next.available) AsyncStorage.setItem(savedKey(next.owner), JSON.stringify(next.ids)).catch(() => {});
  return true;
}

// Ask again (only if the copy is older than a minute, unless `force`). A new account forgets the old copy straight
// away and starts from what this phone saved. Never throws: on a failure the screens keep what they show.
export function refreshBesties(me: string, force = false): Promise<void> {
  if (!me) return Promise.resolve();
  if (state.owner !== me) {
    const ticket = ++asked;
    publish({ owner: me, available: null, ids: NONE }, ticket);
    loadedAt = 0;
    // What this phone remembered, until the server has answered.
    AsyncStorage.getItem(savedKey(me))
      .then((saved) => {
        const ids = saved ? (JSON.parse(saved) as unknown) : null;
        if (state.owner === me && state.available === null && Array.isArray(ids)) {
          publish({ owner: me, available: null, ids: ids.filter((id): id is string => typeof id === 'string').slice(0, BESTIE_MAX) }, ticket);
        }
      })
      .catch(() => {});
  }
  if (!force && Date.now() - loadedAt < FRESH_FOR_MS) return Promise.resolve();
  if (loading && loading.owner === me) return loading.request;
  const ticket = ++asked;
  const request = fetchBesties(me)
    .then((ids) => {
      if (state.owner !== me) return;
      if (publish({ owner: me, available: ids !== null, ids: ids ?? NONE }, ticket)) loadedAt = Date.now();
    })
    .catch((error) => console.warn('Could not load your besties', error))
    .finally(() => {
      if (loading?.request === request) loading = null;
    });
  loading = { owner: me, request };
  return request;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const read = () => state;

// For screens: your besties (in the order you pinned them) and whether this server has besties at all.
// `watch`: this screen is on screen now, so ask the server (unless the copy is fresh).
export function useBesties(me: string, watch = true): { ids: readonly string[]; available: boolean } {
  // A shared copy that changes behind the scenes, so the React Compiler must not keep an old one.
  'use no memo';
  const current = useSyncExternalStore(subscribe, read, read);
  useEffect(() => {
    if (watch && me) void refreshBesties(me);
  }, [me, watch]);
  if (!me || current.owner !== me) return { ids: NONE, available: false };
  return { ids: current.ids, available: current.available === true };
}

// Pins a friend (at most 3 – the server says no to a fourth with TOO_MANY_BESTIES). Every screen knows at once.
export async function pinBestie(me: string, friend: string): Promise<void> {
  const { error } = await supabase.rpc('pin_bestie', { friend, expected_user_id: me });
  if (error) throw error;
  if (state.owner === me && !state.ids.includes(friend)) {
    publish({ owner: me, available: true, ids: [...state.ids, friend] }, ++asked);
  }
}

// Takes the pin away. Every screen knows at once.
export async function unpinBestie(me: string, friend: string): Promise<void> {
  const { error } = await supabase.rpc('unpin_bestie', { friend, expected_user_id: me });
  if (error) throw error;
  if (state.owner === me) publish({ owner: me, available: true, ids: state.ids.filter((id) => id !== friend) }, ++asked);
}

// ---------------------------------------------------------------------------
// Besties first on Home
// ---------------------------------------------------------------------------

type FeedItem = { id: string; user_id: string; created_at: string };

// Puts each bestie's newest post (from the last 7 days) at the top, in the order you pinned them; everything else
// keeps its place. `top`: the ids of the posts that were moved up (they get the "💗 Bestie" label).
export function bestiesFirst<T extends FeedItem>(posts: T[], besties: readonly string[], now = Date.now()): { list: T[]; top: Set<string> } {
  const top = new Set<string>();
  if (besties.length === 0 || posts.length === 0) return { list: posts, top };
  const first: T[] = [];
  for (const bestie of besties) {
    let newest: T | null = null;
    for (const post of posts) {
      if (post.user_id !== bestie) continue;
      if (!newest || Date.parse(post.created_at) > Date.parse(newest.created_at)) newest = post;
    }
    if (newest && now - Date.parse(newest.created_at) <= BESTIE_POST_DAYS * DAY_MS) {
      first.push(newest);
      top.add(newest.id);
    }
  }
  if (first.length === 0) return { list: posts, top };
  return { list: [...first, ...posts.filter((post) => !top.has(post.id))], top };
}

// The moment from which a bestie's post counts as new enough to be put first (for asking the server).
export function bestiePostsSince(now = Date.now()): string {
  return new Date(now - BESTIE_POST_DAYS * DAY_MS).toISOString();
}

// For tests: forget everything.
export function forgetBesties(): void {
  state = { owner: null, available: null, ids: NONE };
  loadedAt = 0;
  loading = null;
  asked = 0;
  shown = 0;
}
