import {
  fetchFriendIds,
  fetchFriendsOf,
  fetchMyFriendLinks,
  fetchRelation,
  friendsChanged,
  noFollowsHere,
  removeFriendLink,
  respondToRequest,
  sendFriendRequest,
  type FriendLink,
} from './friends';
import { noteMoment } from './moments';
import { supabase } from './supabase';
import type { Profile } from './types';

// ---------------------------------------------------------------------------
// Followers and Following (the owner, 8 Dec 2026: "Make it followers and following").
// The server does all the work (supabase/migrations/20270201000000_follows.sql):
// • You follow someone. An adult (18+) with a public account: it counts at once. A private account, or anyone under
//   18 (or with no birthday saved): it is a request they must accept.
// • Two people who follow each other are FRIENDS – the same friends as before (chat, map, peeks, close friends…).
// • Someone who follows you but isn't your friend only sees your posts and stories that are for "Everyone".
// This file is the only place the app talks to the follow functions. Screens never work out who may see what.
//
// An app update can arrive before the database change. Then the follow functions and the follows table aren't
// there yet (HTTP 404, PGRST202 / PGRST205 / 42883 / 42P01), or the owner switched them off (42501). Every call
// here then does the old friend thing instead (Add, Accept, Remove friend), so nothing breaks.
// ---------------------------------------------------------------------------

export { noFollowsHere };

// How you and another person are connected:
//   none        – nothing yet → "Follow"
//   requested   – you asked to follow them and they haven't answered → "Requested"
//   following   – you follow them, they don't follow you → "Following"
//   follows_you – they follow you, you don't follow them → "Follow back"
//                 (`wantsFriends`: they also sent you a friend request from the older app; `linkId` is that request)
//   friends     – you follow each other → "Friends"
//   asked_you   – they asked to follow you → "Accept" / "Decline"
//                 (`youFollow`: whether you already follow them, or asked to)
// `linkId` is the old friend row: there when the server has no follows yet (for the old way of doing things), and
// on `follows_you` when they sent you an old friend request (so you can say no to it).
export type FollowRelation =
  | { kind: 'none' }
  | { kind: 'requested'; linkId?: string }
  | { kind: 'following' }
  | { kind: 'follows_you'; wantsFriends?: boolean; linkId?: string; youAsked?: boolean }
  | { kind: 'friends'; linkId?: string }
  | { kind: 'asked_you'; youFollow: 'following' | 'requested' | null; linkId?: string };

export type FollowRow = {
  follower_id: string;
  followee_id: string;
  status: 'pending' | 'accepted';
  created_at: string;
};

// Someone who asked to follow you.
export type FollowRequest = { person: Profile; at: string };

// Everything about you and the people you're linked with, loaded in one go.
export type FollowState = {
  // false = this server has no follows yet (the old friends only).
  follows: boolean;
  // Your friendships (friends both ways) and old friend requests, with profiles – as before.
  links: FriendLink[];
  // Your follows both ways (you follow them, or they follow you). Empty without follows.
  rows: FollowRow[];
  // People asking to follow you (newest first), with their profiles.
  requests: FollowRequest[];
  // People you asked to follow who haven't answered yet (newest first), with their profiles.
  waiting: FollowRequest[];
};

// What your relation with `other` is, from your follows (or, without follows, your old friend rows).
export function followRelationFrom(
  rows: readonly FollowRow[],
  links: readonly Pick<FriendLink, 'id' | 'status' | 'requester_id' | 'addressee_id'>[],
  follows: boolean,
  me: string,
  other: string,
): FollowRelation {
  const link = links.find(
    (row) => (row.requester_id === me && row.addressee_id === other) || (row.requester_id === other && row.addressee_id === me),
  );
  if (!follows) {
    if (!link) return { kind: 'none' };
    if (link.status === 'accepted') return { kind: 'friends', linkId: link.id };
    return link.requester_id === me
      ? { kind: 'requested', linkId: link.id }
      : { kind: 'asked_you', youFollow: null, linkId: link.id };
  }
  const mine = rows.find((row) => row.follower_id === me && row.followee_id === other);
  const theirs = rows.find((row) => row.follower_id === other && row.followee_id === me);
  const youFollow = mine ? (mine.status === 'accepted' ? 'following' : 'requested') : null;
  if (theirs?.status === 'pending') return { kind: 'asked_you', youFollow };
  if (link?.status === 'accepted' || (youFollow === 'following' && theirs?.status === 'accepted')) return { kind: 'friends' };
  // They follow you and also sent you a friend request from the older app (you said yes to their follow request,
  // which is only a yes to the follow). Following back makes you friends. Also when you asked to follow them and
  // they haven't answered: their app can't show your request, but Follow back says yes to their friend request.
  if (theirs?.status === 'accepted' && link?.status === 'pending' && link.requester_id === other) {
    return { kind: 'follows_you', wantsFriends: true, linkId: link.id, youAsked: youFollow === 'requested' };
  }
  if (youFollow === 'requested') return { kind: 'requested' };
  if (youFollow === 'following') return { kind: 'following' };
  if (theirs?.status === 'accepted') return { kind: 'follows_you' };
  return { kind: 'none' };
}

// Your relation with `other`, from a loaded state (nothing loaded yet = none).
export function relationIn(state: FollowState | null, me: string, other: string): FollowRelation {
  if (!state) return { kind: 'none' };
  return followRelationFrom(state.rows, state.links, state.follows, me, other);
}

// Do you follow them (accepted)? Then a private account of theirs is open to you (posts, stories, bio, song).
export function youFollowThem(relation: FollowRelation): boolean {
  return (
    relation.kind === 'friends' ||
    relation.kind === 'following' ||
    (relation.kind === 'asked_you' && relation.youFollow === 'following')
  );
}

// Have you asked to follow them, and they haven't answered yet?
export function youAskedThem(relation: FollowRelation): boolean {
  return relation.kind === 'requested' || (relation.kind === 'asked_you' && relation.youFollow === 'requested');
}

// Does the Follow button show two buttons for this relation (Accept + Decline, or Follow back + Decline)? A list row
// then puts them on their own line under the name, so they fit on a small phone and with big text.
export function twoFollowButtons(relation: FollowRelation): boolean {
  return relation.kind === 'asked_you' || (relation.kind === 'follows_you' && relation.wantsFriends === true && !!relation.linkId);
}

// What a Follow button shows right after you answered a request, before the screen loads again (so Accept and
// Decline can't be tapped twice). The server keeps your own follow as it was.
export type ShownKind = Exclude<FollowRelation['kind'], 'asked_you'>;
export function kindAfterAnswer(relation: FollowRelation, result: 'accepted' | 'friends' | 'declined'): ShownKind {
  const youFollow = relation.kind === 'asked_you' ? relation.youFollow : null;
  if (result === 'friends') return 'friends';
  if (result === 'accepted') return youFollow === 'following' ? 'friends' : youFollow === 'requested' ? 'requested' : 'follows_you';
  return youFollow ?? 'none';
}

// The same after Unfollow (or canceling your request): a friend still follows you. On a server without follows
// (`linkId` on the old friend row) the whole friendship goes.
export function kindAfterUnfollow(relation: FollowRelation): ShownKind {
  return relation.kind === 'friends' && !relation.linkId ? 'follows_you' : 'none';
}

// People who follow you and also sent you a friend request from the older app ("Follow back" makes you friends;
// ✕ says no to the friend request, and they stop following you too). Shown with the follow requests. The number on
// the bell counts the same people (countIncomingRequests in lib/friends.ts).
export function friendAsksIn(state: FollowState | null, me: string): FollowRequest[] {
  if (!state?.follows) return [];
  return state.links
    .filter((link) => link.status === 'pending' && link.addressee_id === me && link.requester)
    .filter((link) => relationIn(state, me, link.requester_id).kind === 'follows_you')
    .map((link) => ({ person: link.requester as Profile, at: link.created_at }));
}

// A row's relation on a Followers / Following list. The list itself says whether you follow them (and, on your own
// followers list, that they follow you): that is always right, also when your own follows were too many to load.
export function relationInList(
  state: FollowState,
  me: string,
  row: { person: { id: string }; since: string; youFollow: 'following' | 'requested' | null },
  followsYou: boolean,
): FollowRelation {
  const other = row.person.id;
  if (!state.follows) return relationIn(state, me, other);
  const has = (from: string, to: string) => state.rows.some((one) => one.follower_id === from && one.followee_id === to);
  const extra: FollowRow[] = [];
  if (row.youFollow && !has(me, other)) {
    extra.push({ follower_id: me, followee_id: other, status: row.youFollow === 'following' ? 'accepted' : 'pending', created_at: row.since });
  }
  if (followsYou && !has(other, me)) {
    extra.push({ follower_id: other, followee_id: me, status: 'accepted', created_at: row.since });
  }
  return followRelationFrom([...state.rows, ...extra], state.links, true, me, other);
}

// How many people you follow or asked to follow ("2 of 3 followed" on Add your friends). Without follows on the
// server: your friends and the friend requests you sent.
export function followedCount(state: FollowState | null, me: string): number {
  if (!state) return 0;
  if (!state.follows) {
    return state.links.filter((link) => link.status === 'accepted' || link.requester_id === me).length;
  }
  return state.rows.filter((row) => row.follower_id === me).length;
}

// Your friends (you follow each other), sorted by name.
export function friendsIn(state: FollowState | null, me: string): Profile[] {
  return (state?.links ?? [])
    .filter((link) => link.status === 'accepted')
    .map((link) => (link.requester_id === me ? link.addressee : link.requester))
    .filter((person): person is Profile => person !== null && person !== undefined)
    .sort((a, b) => (a.display_name || a.username).localeCompare(b.display_name || b.username));
}

type RowWithPerson = FollowRow & { person: Profile | null };

// At most this many of your follows each way are loaded (newest first). Someone with more gets the newest ones;
// for anyone older than that, a screen may show "Follow" or miss "Follow back" until they open that profile
// (which asks about just that person) – the server still does the right thing when tapped. Friends are always
// right (they come from the friendships), and so are the newest 100 people asking you.
export const FOLLOW_STATE_MOST = 1000;

// Loads your follows, your friendships and the requests both ways. Without follows on the server: your old friend
// rows, with friend requests as the requests.
export async function fetchFollowState(me: string): Promise<FollowState> {
  const linksNow = fetchMyFriendLinks(me);
  const [mine, theirs, asking] = await Promise.all([
    // People you follow (or asked to), with their profiles.
    supabase
      .from('follows')
      .select('follower_id, followee_id, status, created_at, person:profiles!follows_followee_id_fkey(*)')
      .eq('follower_id', me)
      .order('created_at', { ascending: false })
      .limit(FOLLOW_STATE_MOST),
    // People who follow you (no profiles: there can be many).
    supabase
      .from('follows')
      .select('follower_id, followee_id, status, created_at')
      .eq('followee_id', me)
      .order('created_at', { ascending: false })
      .limit(FOLLOW_STATE_MOST),
    // People asking to follow you, with their profiles.
    supabase
      .from('follows')
      .select('follower_id, followee_id, status, created_at, person:profiles!follows_follower_id_fkey(*)')
      .eq('followee_id', me)
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(100),
  ]);
  const links = await linksNow;
  const problem = mine.error ?? theirs.error ?? asking.error;
  if (problem) {
    const status = mine.error ? mine.status : theirs.error ? theirs.status : asking.status;
    if (!noFollowsHere(problem, status)) throw problem;
    // The old way: friend requests are the requests.
    return {
      follows: false,
      links,
      rows: [],
      requests: links
        .filter((link) => link.status === 'pending' && link.addressee_id === me && link.requester)
        .map((link) => ({ person: link.requester as Profile, at: link.created_at })),
      waiting: links
        .filter((link) => link.status === 'pending' && link.requester_id === me && link.addressee)
        .map((link) => ({ person: link.addressee as Profile, at: link.created_at })),
    };
  }
  const myRows = (mine.data ?? []) as unknown as RowWithPerson[];
  const plain = (row: FollowRow): FollowRow => ({
    follower_id: row.follower_id,
    followee_id: row.followee_id,
    status: row.status,
    created_at: row.created_at,
  });
  const theirRows = ((theirs.data ?? []) as FollowRow[]).map(plain);
  const askingRows = (asking.data ?? []) as unknown as RowWithPerson[];
  // The people asking you are always in (also when your followers were too many to load them all).
  const known = new Set(theirRows.map((row) => row.follower_id));
  return {
    follows: true,
    links,
    rows: [...myRows.map(plain), ...theirRows, ...askingRows.filter((row) => !known.has(row.follower_id)).map(plain)],
    requests: askingRows
      .filter((row) => row.person)
      .map((row) => ({ person: row.person as Profile, at: row.created_at })),
    waiting: myRows
      .filter((row) => row.status === 'pending' && row.person)
      .map((row) => ({ person: row.person as Profile, at: row.created_at })),
  };
}

// Your relation with one person (a profile screen).
export async function fetchFollowRelation(me: string, other: string): Promise<FollowRelation> {
  const [follows, friend] = await Promise.all([
    supabase
      .from('follows')
      .select('follower_id, followee_id, status, created_at')
      .or(`and(follower_id.eq.${me},followee_id.eq.${other}),and(follower_id.eq.${other},followee_id.eq.${me})`),
    fetchRelation(me, other),
  ]);
  // The friendship row (or old friend request), as fetchRelation found it.
  const links =
    friend.kind === 'none'
      ? []
      : [
          {
            id: friend.linkId,
            status: friend.kind === 'friends' ? ('accepted' as const) : ('pending' as const),
            requester_id: friend.kind === 'received' ? other : me,
            addressee_id: friend.kind === 'received' ? me : other,
          },
        ];
  if (follows.error) {
    if (!noFollowsHere(follows.error, follows.status)) throw follows.error;
    return followRelationFrom([], links, false, me, other);
  }
  return followRelationFrom((follows.data ?? []) as FollowRow[], links, true, me, other);
}

// Home's "Friends" feed puts at most this many people in its circle: their ids go into the address of each feed
// request, and a much longer address is refused by the server (the whole feed would fail). About 6 KB.
export const CIRCLE_MOST = 150;

// The ids of the people you follow (accepted), newest first, at most `most`, for Home's feed. Empty without follows.
export async function fetchFollowingIds(me: string, most = CIRCLE_MOST): Promise<string[]> {
  if (most <= 0) return [];
  const { data, error, status } = await supabase
    .from('follows')
    .select('followee_id')
    .eq('follower_id', me)
    .eq('status', 'accepted')
    .order('created_at', { ascending: false })
    .limit(most);
  if (error) {
    if (noFollowsHere(error, status)) return [];
    throw error;
  }
  return ((data ?? []) as { followee_id: string }[]).map((row) => row.followee_id);
}

// Home's "Friends" feed: you, your friends and the people you follow (each once). The server still decides which
// of their posts you may see. You and your friends always come first (as before); then the people you follow
// most recently, up to CIRCLE_MOST in all. Posts of people you follow past that still show, further down with
// everyone else's.
export async function fetchCircleIds(me: string): Promise<{ circle: string[]; friends: string[] }> {
  const [friends, following] = await Promise.all([
    fetchFriendIds(me),
    // (Up to CIRCLE_MOST of them: some may be your friends already.)
    fetchFollowingIds(me, CIRCLE_MOST).catch((error) => {
      console.warn('Could not load who you follow', error);
      return [] as string[];
    }),
  ]);
  const circle = [...new Set([me, ...friends])];
  const inCircle = new Set(circle);
  for (const person of following) {
    if (circle.length >= CIRCLE_MOST) break;
    if (inCircle.has(person)) continue;
    inCircle.add(person);
    circle.push(person);
  }
  return { circle, friends };
}

// ---------------------------------------------------------------------------
// Doing things. Each one runs while your friends' loads are "changed" (lib/friends.ts), so a list loaded after it
// has the change.
// ---------------------------------------------------------------------------
async function change<T>(work: () => Promise<T>): Promise<T> {
  friendsChanged();
  try {
    return await work();
  } finally {
    friendsChanged();
  }
}

// Tapping "Follow" (or "Follow back"). The server answers:
// - 'following': it counts now (an adult's public account);
// - 'requested': they must accept (a private account, or someone under 18). Never say why: that would tell their age;
// - 'friends': you follow each other now.
// Anything else counts as 'requested', so the app never shows "Following" or "Friends" by mistake.
export async function followPerson(me: string, target: string): Promise<'following' | 'requested' | 'friends'> {
  return change(async () => {
    const { data, error, status } = await supabase.rpc('follow', { target, expected_user_id: me });
    if (error) {
      if (!noFollowsHere(error, status)) throw error;
      // No follows on this server yet: the old "Add".
      const old = await sendFriendRequest(target);
      return old === 'accepted' ? 'friends' : 'requested';
    }
    // 🔔 You'll want to know when they answer (lib/notificationAsk.ts).
    noteMoment('friend_request');
    return data === 'following' || data === 'friends' ? data : 'requested';
  });
}

// Deletes your old friend row with `other` (requests and friendships) – the old way, before follows.
async function removeOldLink(me: string, other: string, linkId?: string): Promise<void> {
  if (linkId) return removeFriendLink(linkId);
  const { error } = await supabase
    .from('friendships')
    .delete()
    .or(`and(requester_id.eq.${me},addressee_id.eq.${other}),and(requester_id.eq.${other},addressee_id.eq.${me})`);
  if (error) throw error;
}

// Stop following someone, or take back your request. If you were friends, that ends (they may still follow you).
export async function unfollowPerson(me: string, target: string, relation?: FollowRelation): Promise<void> {
  return change(async () => {
    const { error, status } = await supabase.rpc('unfollow', { target, expected_user_id: me });
    if (!error) return;
    if (!noFollowsHere(error, status)) throw error;
    await removeOldLink(me, target, relation && 'linkId' in relation ? relation.linkId : undefined);
  });
}

// Yes or no to someone's request to follow you. The server answers 'accepted' (they follow you now), 'friends'
// (you already followed them, so you follow each other now) or 'declined'. A yes never says yes to an old friend
// request from the same person: that waits for "Follow back" (see friendAsksIn).
export async function answerFollowRequest(
  me: string,
  follower: string,
  accept: boolean,
  relation?: FollowRelation,
): Promise<'accepted' | 'friends' | 'declined'> {
  return change(async () => {
    const { data, error, status } = await supabase.rpc('answer_follow_request', { follower, accept, expected_user_id: me });
    if (error) {
      if (!noFollowsHere(error, status)) throw error;
      // The old friend request.
      const linkId = relation && 'linkId' in relation ? relation.linkId : undefined;
      if (!linkId) throw new Error('That request is gone');
      await respondToRequest(linkId, accept);
      return accept ? 'friends' : 'declined';
    }
    if (!accept) return 'declined';
    return data === 'friends' ? 'friends' : 'accepted';
  });
}

// "✕" on someone who follows you and sent you an old friend request (an older app's Add): says no to being
// friends. In the older app "no" means "stop everything", so the server also stops their follow of you (their app
// can't show or undo it), and they can't ask again for 7 days.
export async function declineFriendAsk(relation: FollowRelation): Promise<void> {
  const linkId = relation.kind === 'follows_you' ? relation.linkId : undefined;
  if (!linkId) throw new Error('That request is gone');
  return change(() => respondToRequest(linkId, false));
}

// Take someone off your followers (or turn down their request). If you were friends, that ends too.
export async function removeFollower(me: string, follower: string, relation?: FollowRelation): Promise<void> {
  return change(async () => {
    const { error, status } = await supabase.rpc('remove_follower', { follower, expected_user_id: me });
    if (!error) return;
    if (!noFollowsHere(error, status)) throw error;
    await removeOldLink(me, follower, relation && 'linkId' in relation ? relation.linkId : undefined);
  });
}

// ---------------------------------------------------------------------------
// Profiles
// ---------------------------------------------------------------------------
export type FollowCounts = { followers: number; following: number };

// The two numbers on a profile. null = this server has no follows yet, or it won't say (blocked).
export async function fetchFollowCounts(person: string): Promise<FollowCounts | null> {
  const { data, error, status } = await supabase.rpc('follow_counts', { person });
  if (error) {
    if (noFollowsHere(error, status)) return null;
    throw error;
  }
  const found = data as { followers?: unknown; following?: unknown } | null;
  if (!found) return null;
  return { followers: Number(found.followers ?? 0) || 0, following: Number(found.following ?? 0) || 0 };
}

// The bio and song of a profile, for the new app (a private account's only once you may see them).
// undefined = this server can't say yet: use the profile itself. null = not allowed (blocked…).
export type ProfileAbout = { bio: string; song: Pick<Profile, 'song_title' | 'song_artist' | 'song_artwork_url' | 'song_preview_url' | 'song_link_url'> | null; hidden: boolean };

export async function fetchProfileAbout(person: string): Promise<ProfileAbout | null | undefined> {
  const { data, error, status } = await supabase.rpc('profile_about', { person });
  if (error) {
    if (noFollowsHere(error, status)) return undefined;
    throw error;
  }
  if (!data) return null;
  const found = data as { bio?: unknown; song?: Record<string, unknown> | null; hidden?: unknown };
  const text = (value: unknown) => (typeof value === 'string' && value ? value : null);
  const song = found.song && text(found.song.title)
    ? {
        song_title: text(found.song.title),
        song_artist: text(found.song.artist),
        song_artwork_url: text(found.song.artwork_url),
        song_preview_url: text(found.song.preview_url),
        song_link_url: text(found.song.link_url),
      }
    : null;
  return { bio: typeof found.bio === 'string' ? found.bio : '', song, hidden: found.hidden === true };
}

// One person in a followers / following list.
export type FollowListPerson = { person: Profile; since: string; youFollow: 'following' | 'requested' | null };
// Where the next page starts (pass back exactly what the last row had).
export type FollowListCursor = { beforeAt: string; beforeId: string };
export type FollowListPage = { people: FollowListPerson[]; next: FollowListCursor | null };

export const FOLLOW_LIST_PAGE = 50;

// One page of someone's followers (`which` = 'followers') or the people they follow ('following').
// null = you may not see this list. Without follows on the server: their friends, in both lists.
export async function fetchFollowList(
  person: string,
  which: 'followers' | 'following',
  after?: FollowListCursor | null,
): Promise<FollowListPage | null> {
  const { data, error, status } = await supabase.rpc(which === 'followers' ? 'followers_of' : 'following_of', {
    person,
    how_many: FOLLOW_LIST_PAGE,
    before_at: after?.beforeAt ?? null,
    before_id: after?.beforeId ?? null,
  });
  if (error) {
    if (!noFollowsHere(error, status)) throw error;
    if (after) return { people: [], next: null };
    const friends = await fetchFriendsOf(person);
    return { people: friends.map((friend) => ({ person: friend, since: '', youFollow: null })), next: null };
  }
  if (!Array.isArray(data)) return null;
  const rows = (data as { id?: unknown; since?: unknown; you_follow?: unknown }[]).filter(
    (row): row is { id: string; since: string; you_follow?: unknown } => typeof row?.id === 'string' && typeof row.since === 'string',
  );
  if (rows.length === 0) return { people: [], next: null };
  const { data: profiles, error: profilesError } = await supabase.from('profiles').select('*').in('id', rows.map((row) => row.id));
  if (profilesError) throw profilesError;
  const byId = new Map(((profiles ?? []) as Profile[]).map((profile) => [profile.id, profile]));
  const people = rows.flatMap((row) => {
    const found = byId.get(row.id);
    if (!found) return [];
    const youFollow: FollowListPerson['youFollow'] =
      row.you_follow === 'following' || row.you_follow === 'requested' ? row.you_follow : null;
    return [{ person: found, since: row.since, youFollow }];
  });
  const last = rows[rows.length - 1];
  return { people, next: rows.length >= FOLLOW_LIST_PAGE ? { beforeAt: last.since, beforeId: last.id } : null };
}

// The little message after tapping "Follow" (or "Follow back"). "Requested" never says why: that would tell their age.
export function followToast(result: 'following' | 'requested' | 'friends', username: string): string {
  if (result === 'friends') return `You and @${username} are friends now! 🎉`;
  if (result === 'following') return `You're following @${username}`;
  return 'Follow request sent 💌';
}

// Said before you unfollow a friend (you follow each other).
export const UNFOLLOW_FRIEND_WORDS =
  "You follow each other. If you unfollow, you stop being friends: no more chats or peeks, and you won't see their friends-only posts. They can still follow you.";

// "1 Follower" / "2 Followers" – and "Following" stays the same.
export function followersWord(count: number): string {
  return count === 1 ? 'Follower' : 'Followers';
}
