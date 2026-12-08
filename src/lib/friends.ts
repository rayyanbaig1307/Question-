import { useEffect, useState } from 'react';

import { noteMoment } from './moments';
import { supabase } from './supabase';
import type { Profile } from './types';

export type FriendLink = {
  id: string;
  requester_id: string;
  addressee_id: string;
  status: 'pending' | 'accepted';
  created_at: string;
  requester: Profile | null;
  addressee: Profile | null;
};

// How you and another person are connected.
export type Relation =
  | { kind: 'none' }
  | { kind: 'friends'; linkId: string }
  | { kind: 'sent'; linkId: string } // you asked them
  | { kind: 'received'; linkId: string }; // they asked you

export function relationFrom(link: Pick<FriendLink, 'id' | 'status' | 'requester_id'> | null, me: string): Relation {
  if (!link) return { kind: 'none' };
  if (link.status === 'accepted') return { kind: 'friends', linkId: link.id };
  return link.requester_id === me ? { kind: 'sent', linkId: link.id } : { kind: 'received', linkId: link.id };
}

// The other person in a friendship row.
export function otherPerson(link: FriendLink, me: string): Profile | null {
  return link.requester_id === me ? link.addressee : link.requester;
}

// Requests for your friends that are on their way right now (per person). When the app opens, Home, Chat and the
// badges all ask at the same moment: they now share the request that's already going instead of each sending their
// own (the logs showed the friends list fetched up to 6 times on one app open, each one waiting its turn on a weak
// signal). As soon as an answer is in, the next ask is a fresh request again.
const linksOnTheWay = new Map<string, Promise<FriendLink[]>>();
const idsOnTheWay = new Map<string, Promise<string[]>>();

// Your friends just changed: you added, answered or removed someone here, or a live update says someone else did
// (they sent you a request, or accepted yours). A request that started before that may not have the change, so
// it's not shared any more: the next load asks the server again.
export function friendsChanged(): void {
  linksOnTheWay.clear();
  idsOnTheWay.clear();
}

// Runs your change. Loads that start while it's on its way may not have it either, so they're not shared after it.
async function changeFriends<T>(change: () => PromiseLike<T>): Promise<T> {
  friendsChanged();
  try {
    return await change();
  } finally {
    friendsChanged();
  }
}

// Shares `load` with anyone else asking for the same person while it's on its way.
function shared<T>(onTheWay: Map<string, Promise<T>>, me: string, load: () => Promise<T>): Promise<T> {
  const already = onTheWay.get(me);
  if (already) return already;
  const request = load().finally(() => {
    if (onTheWay.get(me) === request) onTheWay.delete(me);
  });
  onTheWay.set(me, request);
  return request;
}

// Every friend, request you sent, and request you received. (Don't change the list you get back: other screens may
// have been given the very same one.)
export function fetchMyFriendLinks(me: string): Promise<FriendLink[]> {
  return shared(linksOnTheWay, me, async () => {
    const { data, error } = await supabase
      .from('friendships')
      .select(
        '*, requester:profiles!friendships_requester_id_fkey(*), addressee:profiles!friendships_addressee_id_fkey(*)',
      )
      .or(`requester_id.eq.${me},addressee_id.eq.${me}`)
      .order('created_at', { ascending: false });
    if (error) throw error;
    return (data ?? []) as FriendLink[];
  });
}

// Just the ids of your friends – a small request with no profiles in it (Home's feed only needs to know whose posts
// are your friends'). Shared like the one above.
export function fetchFriendIds(me: string): Promise<string[]> {
  return shared(idsOnTheWay, me, async () => {
    const { data, error } = await supabase
      .from('friendships')
      .select('requester_id, addressee_id')
      .eq('status', 'accepted')
      .or(`requester_id.eq.${me},addressee_id.eq.${me}`);
    if (error) throw error;
    return ((data ?? []) as { requester_id: string; addressee_id: string }[]).map((row) =>
      row.requester_id === me ? row.addressee_id : row.requester_id,
    );
  });
}

export async function fetchRelation(me: string, other: string): Promise<Relation> {
  const { data, error } = await supabase
    .from('friendships')
    .select('id, status, requester_id')
    .or(`and(requester_id.eq.${me},addressee_id.eq.${other}),and(requester_id.eq.${other},addressee_id.eq.${me})`)
    .maybeSingle();
  if (error) throw error;
  return relationFrom(data, me);
}

// In a search pattern "_" means "any one letter" and "%" means "anything", so typing "a_b" would also find
// "axb". Putting a "\" in front of them makes the search look for the real letters only.
export function likePrefix(text: string): string {
  return text.replace(/[\\%_]/g, (letter) => `\\${letter}`);
}

// Finds people whose username starts with what you typed (only letters, numbers, "_" and "." are kept;
// "*" is dropped too, because the server would read it as "anything").
export async function searchUsers(query: string, me: string): Promise<Profile[]> {
  const clean = query.toLowerCase().replace(/[^a-z0-9_.]/g, '');
  if (clean.length === 0) return [];
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .ilike('username', `${likePrefix(clean)}%`)
    .neq('id', me)
    .order('username')
    .limit(20);
  if (error) throw error;
  return (data ?? []) as Profile[];
}

// For a search box over people you already have on screen (your friends on "Send to…"): the ones whose name or
// username has what you typed in it. Capitals, accents (é = e) and a leading "@" don't matter. Nothing typed = all.
export function filterPeople<T extends Pick<Profile, 'username' | 'display_name'>>(people: T[], typed: string): T[] {
  const plain = (text: string | null | undefined) =>
    (text ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
  const wanted = plain(typed).trim().replace(/^@+/, '');
  if (!wanted) return people;
  return people.filter((person) => plain(person.display_name).includes(wanted) || plain(person.username).includes(wanted));
}

// Tapping "Add". The server decides (supabase/migrations/20261220000000_launch_safety.sql):
// - 'accepted': you're friends now. That happens when they had already asked you, or when they're 18 or over
//   and their account is public.
// - 'pending': a friend request they must accept (the button shows "Requested"). That happens for private
//   accounts and for anyone under 18 or without a birthday saved, even if their account is public.
// Anything else the server might answer counts as 'pending', so the app never shows "Friends" by mistake.
export async function sendFriendRequest(target: string): Promise<'pending' | 'accepted'> {
  const { data, error } = await changeFriends(() => supabase.rpc('send_friend_request', { target }));
  if (error) throw error;
  // 🔔 You'll want to know when they add you back (lib/notificationAsk.ts).
  noteMoment('friend_request');
  return data === 'accepted' ? 'accepted' : 'pending';
}

export async function respondToRequest(linkId: string, accept: boolean): Promise<void> {
  const { error } = await changeFriends(() => supabase.rpc('respond_to_friend_request', { request_id: linkId, accept }));
  if (error) throw error;
}

// Cancels a request you sent, or unfriends.
export async function removeFriendLink(linkId: string): Promise<void> {
  const { error } = await changeFriends(() => supabase.from('friendships').delete().eq('id', linkId));
  if (error) throw error;
}

// An app update can arrive before the database change for followers (supabase/migrations/20270202000000_follows.sql):
// then the follow functions and the follows table aren't there yet (HTTP 404, PGRST202 / PGRST205 / 42883 / 42P01),
// or the owner switched them off (42501). lib/follows.ts then does the old friend thing instead.
const NO_FOLLOWS_YET = new Set(['PGRST202', 'PGRST205', '42883', '42P01', '42501']);

export function noFollowsHere(error: { code?: string } | null | undefined, status?: number): boolean {
  if (!error) return false;
  return status === 404 || NO_FOLLOWS_YET.has(error.code ?? '');
}

// The people asking to follow you, and people who follow you and sent an old friend request (an older app's Add –
// "Follow back" makes you friends): each person once, up to 100. The same people the Inbox and the Friends tab show
// (the follow requests, and friendAsksIn in lib/follows.ts). A server without follows yet: the friend requests
// waiting for you.
export async function countIncomingRequests(me: string): Promise<number> {
  return (await loadIncomingRequests(me)).count;
}

// The same number, and the ids of the follows it looked at (so a live "removed" can be matched to them).
async function loadIncomingRequests(me: string): Promise<{ count: number; followIds: string[] }> {
  const [follows, asks] = await Promise.all([
    supabase.from('follows').select('id, follower_id').eq('followee_id', me).eq('status', 'pending').limit(100),
    supabase.from('friendships').select('requester_id').eq('addressee_id', me).eq('status', 'pending').limit(100),
  ]);
  if (!follows.error) {
    if (asks.error) throw asks.error;
    const rows = (follows.data ?? []) as { id?: string; follower_id: string }[];
    const asking = new Set(rows.map((row) => row.follower_id));
    const followIds = rows.map((row) => row.id);
    // An old friend request from someone who isn't asking to follow you counts only when the Inbox shows it: they
    // follow you and you don't follow them (yet). (Not when you follow each other: then you're friends.)
    const others = [
      ...new Set(((asks.data ?? []) as { requester_id: string }[]).map((row) => row.requester_id)),
    ].filter((id) => !asking.has(id));
    let wanting = 0;
    if (others.length > 0) {
      const [theirs, mine] = await Promise.all([
        supabase.from('follows').select('id, follower_id').eq('followee_id', me).eq('status', 'accepted').in('follower_id', others),
        supabase.from('follows').select('id, followee_id').eq('follower_id', me).eq('status', 'accepted').in('followee_id', others),
      ]);
      if (theirs.error) throw theirs.error;
      if (mine.error) throw mine.error;
      const theyFollow = (theirs.data ?? []) as { id?: string; follower_id: string }[];
      const youFollow = (mine.data ?? []) as { id?: string; followee_id: string }[];
      const followed = new Set(youFollow.map((row) => row.followee_id));
      wanting = new Set(theyFollow.filter((row) => !followed.has(row.follower_id)).map((row) => row.follower_id)).size;
      followIds.push(...theyFollow.map((row) => row.id), ...youFollow.map((row) => row.id));
    }
    return {
      count: Math.min(asking.size + wanting, 100),
      followIds: followIds.filter((id): id is string => typeof id === 'string'),
    };
  }
  if (!noFollowsHere(follows.error, follows.status)) throw follows.error;
  const { count, error } = await supabase
    .from('friendships')
    .select('id', { count: 'exact', head: true })
    .eq('addressee_id', me)
    .eq('status', 'pending');
  if (error) throw error;
  return { count: count ?? 0, followIds: [] };
}

// Does a live change to the follows matter for you? A new or changed follow only reaches you when you are in it (the
// server checks). A REMOVED follow reaches every phone listening, with only its random id (the server can't check
// who may see a row that is gone), so it matters only when it is one of the follows you loaded (`known`). (One removed
// while a load is on its way is checked against that load's answer: see useIncomingRequestCount.)
export function followsChangeConcernsYou(
  payload: { eventType?: string; old?: { id?: unknown } | null } | null | undefined,
  known: ReadonlySet<string>,
): boolean {
  if (payload?.eventType !== 'DELETE') return true;
  const id = payload.old?.id;
  return typeof id !== 'string' || known.has(id);
}

// Each place that listens gets its own channel name. Two listeners on the same name share one channel, and
// adding a listener to a channel that's already subscribed makes the realtime library throw (that crashed the
// app on launch once, when the Camera and the Chat tab both listened as `friend-requests-<me>`).
let listenerNumber = 0;

// Live number of follow requests waiting for you (updates instantly when someone asks to follow you).
// Two channels: one for friendships and one for follows, so a server without the follows table yet can't stop the
// friend updates.
export function useIncomingRequestCount(me: string, active: boolean): number {
  const [count, setCount] = useState(0);
  const [channelName] = useState(() => `friend-requests-${me}-${++listenerNumber}`);

  useEffect(() => {
    if (!active) return;
    // The follow requests counted last time: a removed follow anywhere else in the app is not a reason to ask again
    // (Home is open on every phone, so that would be every phone asking at once).
    let known: ReadonlySet<string> = new Set();
    // Each load gets a number. Answers can come back out of order: one older than the answer shown is left out.
    let started = 0;
    let shown = 0;
    let onTheWay = 0;
    let stopped = false;
    // Removed follows we didn't know about, seen while a load was on its way. The load may have read one of them
    // just before it was removed: if its answer still holds one, ask again. (Other people's removed follows reach
    // every phone too, so they must never start a load on their own.)
    let goneMeanwhile = new Set<string>();
    const refresh = () => {
      const ticket = ++started;
      onTheWay += 1;
      loadIncomingRequests(me)
        .then((found) => {
          if (stopped || ticket < shown) return;
          shown = ticket;
          known = new Set(found.followIds);
          setCount(found.count);
          if (found.followIds.some((id) => goneMeanwhile.has(id))) {
            goneMeanwhile = new Set();
            refresh();
          }
        })
        .catch(() => {})
        .finally(() => {
          onTheWay -= 1;
          if (onTheWay === 0) goneMeanwhile = new Set();
        });
    };
    refresh();
    const channel = supabase
      .channel(channelName)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships' }, refresh)
      .subscribe();
    const followsChannel = supabase
      .channel(`${channelName}-follows`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'follows' }, (payload: { eventType?: string; old?: { id?: unknown } | null }) => {
        if (followsChangeConcernsYou(payload, known)) {
          refresh();
          return;
        }
        const id = payload?.old?.id;
        if (onTheWay > 0 && typeof id === 'string') goneMeanwhile.add(id);
      })
      .subscribe();
    return () => {
      stopped = true;
      supabase.removeChannel(channel);
      supabase.removeChannel(followsChannel);
    };
  }, [me, active, channelName]);

  return count;
}

// Someone's friends (their own, a public account's, or a friend's). Empty for a private stranger.
export async function fetchFriendsOf(person: string): Promise<Profile[]> {
  const { data, error } = await supabase.rpc('friends_of', { person });
  if (error) throw error;
  return (data ?? []) as Profile[];
}

// Friend requests waiting for you, newest first.
export async function fetchIncomingRequests(me: string): Promise<FriendLink[]> {
  const links = await fetchMyFriendLinks(me);
  return links.filter((link) => link.status === 'pending' && link.addressee_id === me && link.requester);
}

// Just your friends (not pending requests), sorted by name. The last list is remembered while the app is open, so
// "Send to…" can show your friends at once while it checks for changes. Only the last person's list is kept: after a
// different login, the one before is gone.
let lastFriends: { me: string; list: Profile[] } | null = null;

export async function fetchFriends(me: string): Promise<Profile[]> {
  const links = await fetchMyFriendLinks(me);
  const list = links
    .filter((link) => link.status === 'accepted')
    .map((link) => otherPerson(link, me))
    .filter((person): person is Profile => person !== null)
    .sort((a, b) => (a.display_name || a.username).localeCompare(b.display_name || b.username));
  lastFriends = { me, list };
  return list;
}

// Your friends as last loaded (null if they weren't loaded yet while the app was open, or for someone else).
export function cachedFriends(me: string): Profile[] | null {
  return lastFriends?.me === me ? lastFriends.list : null;
}

// Loads your friends in the background if this phone doesn't have the list yet, so "Send to…" can show them the
// moment it opens. (Called a moment after the app opens – see src/app/(app)/_layout.tsx.)
export function warmFriends(me: string): void {
  if (cachedFriends(me)) return;
  fetchFriends(me).catch(() => {
    // No problem: "Send to…" loads them itself.
  });
}
