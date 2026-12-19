import { checkClean, WORD_FILTER_ON } from './cleanWords';
import { dareProblem, linkOrNumber, type DareProblem } from './dareSafety';
import { serverFailure } from './errors';
import { PHOTO_WIDTH, resizePhoto, uploadAvatar } from './media';
import { supabase } from './supabase';
import { fetchLocationSettings } from './worldMap';

// ---------------------------------------------------------------------------
// Communities 👥 (the owner, 12 Dec 2026): groups about one topic (Dark Souls, making ads, crypto…). Anyone can
// make one, find them, join them and post in them – one space for all ages.
// The server does the work and keeps the rules (supabase/migrations/20270206000000_communities.sql): who may post,
// owners and mods, blocks, reports, word filters and speed limits. The app checks words first only so people see
// why at once.
// ---------------------------------------------------------------------------

// 👥 Communities on or off. Hidden on 18 Dec 2026 (the owner, with the Plans tab: "hide the Communities top tab"),
// SHOWN AGAIN on 19 Dec 2026 (the owner: "a pull-up tab right beside friends and communities … scroll between those
// three"). While this is false nothing in the app opens a community (Home's switch is then Pull up | Friends). Only
// the app's screens are hidden: the tables, the server functions and this file all stay as they are.
export const COMMUNITIES_SHOWN: boolean = true;

// The topics, in the order they are shown. The server has the same list (private.community_topics) – change both.
export const COMMUNITY_TOPICS = [
  { key: 'gaming', label: 'Gaming' },
  { key: 'creators', label: 'Creators' },
  { key: 'crypto', label: 'Crypto' },
  { key: 'tech', label: 'Tech' },
  { key: 'music', label: 'Music' },
  { key: 'sports', label: 'Sports' },
  { key: 'art', label: 'Art' },
  { key: 'fashion', label: 'Fashion' },
  { key: 'food', label: 'Food' },
  { key: 'fitness', label: 'Fitness' },
  { key: 'study', label: 'Study' },
  { key: 'anime', label: 'Anime' },
  { key: 'movies', label: 'Movies' },
  { key: 'memes', label: 'Memes' },
  { key: 'other', label: 'Other' },
] as const;
export type CommunityTopic = (typeof COMMUNITY_TOPICS)[number]['key'];

export function topicLabel(topic: string): string {
  return COMMUNITY_TOPICS.find((t) => t.key === topic)?.label ?? 'Other';
}

export const POST_MAX = 280;
export const NAME_MAX = 50;
export const ABOUT_MAX = 300;
export const HANDLE_RULE = /^[a-z0-9_]{3,30}$/;

export type CommunityRole = 'owner' | 'mod' | 'member';

export type Community = {
  id: string;
  handle: string;
  name: string;
  description: string;
  topic: string;
  creator_id: string | null;
  member_count: number;
  post_count: number;
  created_at: string;
  // The community's own picture (in the public "avatars" storage), or none.
  photo_path?: string | null;
};

export type CommunityPerson = {
  id: string;
  username: string;
  display_name: string;
  avatar_path: string | null;
};

export type CommunityPost = {
  id: string;
  community_id: string;
  user_id: string;
  reply_to: string | null;
  body: string;
  like_count: number;
  reply_count: number;
  hidden: boolean;
  created_at: string;
  // 📷 A photo on the post (in the public "avatars" storage), or none.
  photo_path?: string | null;
  author: CommunityPerson | null;
};

export type CommunityMember = {
  user_id: string;
  role: CommunityRole;
  joined_at: string;
  person: CommunityPerson | null;
};

// The same sentences the server sends (private.community_problem_message).
export const COMMUNITY_NOT_ALLOWED: Record<DareProblem, string> = {
  harm: "That isn't allowed – no hurting anyone (or yourself), no violence and no abuse.",
  sexual: "That isn't allowed – nothing sexual and no nudity.",
  hate: "That isn't allowed – no hate, bullying or slurs.",
  spam: 'That looks like spam – no links, phone numbers or the same thing over and over.',
};

// Text other people will read in a community: what's wrong with it, or null when it's fine.
// Since 14 Dec 2026 every word is allowed (the word filter is off – lib/cleanWords.ts). Only links and phone
// numbers are refused: a community is open to strangers and under-18s. The server checks the same.
export function checkCommunityText(text: string): string | null {
  const words = text.trim();
  if (!words) return null;
  const word = checkClean(words, 'content');
  if (word) return word;
  if (WORD_FILTER_ON) {
    const problem = dareProblem(words);
    if (problem) return COMMUNITY_NOT_ALLOWED[problem];
  }
  return linkOrNumber(words) ? COMMUNITY_NOT_ALLOWED.spam : null;
}

// "  @Dark_Souls " → "dark_souls".
export function tidyHandle(text: string): string {
  return text.trim().replace(/^@+/, '').toLowerCase();
}

// A server that doesn't have communities yet (the database change isn't there).
const NOT_HERE = new Set(['PGRST202', 'PGRST205', '42883', '42P01']);
export function noCommunitiesHere(error: { code?: string } | null | undefined): boolean {
  return !!error && NOT_HERE.has(error.code ?? '');
}

const PERSON = 'id, username, display_name, avatar_path';
const COMMUNITY_FIELDS = 'id, handle, name, description, topic, creator_id, member_count, post_count, created_at, photo_path';
const POST_FIELDS = `id, community_id, user_id, reply_to, body, like_count, reply_count, hidden, created_at, photo_path, author:profiles!community_posts_user_id_fkey(${PERSON})`;

// Words people type for a search, made safe for the server's "contains" search: only letters, numbers and _ are
// kept (commas, brackets and quotes would change the search itself); spaces match anything in between.
export function searchPattern(text: string): string | null {
  const words = text.replace(/^[\s@]+/, '').replace(/[^\p{L}\p{N}_]+/gu, ' ').trim();
  return words ? `*${words.split(' ').join('*')}*` : null;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

// Communities to find: the biggest first, optionally one topic, optionally a search on the name or @handle.
// null = this server has no communities yet.
export async function fetchCommunities(options: { topic?: string | null; search?: string } = {}): Promise<Community[] | null> {
  let query = supabase.from('communities').select(COMMUNITY_FIELDS);
  if (options.topic) query = query.eq('topic', options.topic);
  const pattern = searchPattern(options.search ?? '');
  if (pattern) query = query.or(`name.ilike.${pattern},handle.ilike.${pattern}`);
  const { data, error, status } = await query.order('member_count', { ascending: false }).order('created_at', { ascending: false }).limit(50);
  if (error) {
    if (noCommunitiesHere(error)) return null;
    throw serverFailure(error, status);
  }
  return (data ?? []) as Community[];
}

// The communities you are in, newest joined first, with your role in each. null = no communities on this server.
export async function fetchMyCommunities(me: string): Promise<{ community: Community; role: CommunityRole }[] | null> {
  const { data, error, status } = await supabase
    .from('community_members')
    .select(`role, joined_at, community:communities!inner(${COMMUNITY_FIELDS})`)
    .eq('user_id', me)
    .order('joined_at', { ascending: false })
    .limit(100);
  if (error) {
    if (noCommunitiesHere(error)) return null;
    throw serverFailure(error, status);
  }
  type Row = { role: CommunityRole; community: Community | Community[] | null };
  return ((data ?? []) as unknown as Row[])
    .map((row) => ({ role: row.role, community: Array.isArray(row.community) ? row.community[0] : row.community }))
    .filter((row): row is { role: CommunityRole; community: Community } => !!row.community);
}

// One community and your role in it (null = you aren't in it). `community` is null when it's gone.
export async function fetchCommunity(id: string, me: string): Promise<{ community: Community | null; role: CommunityRole | null }> {
  const [found, mine] = await Promise.all([
    supabase.from('communities').select(COMMUNITY_FIELDS).eq('id', id).maybeSingle(),
    supabase.from('community_members').select('role').eq('community_id', id).eq('user_id', me).maybeSingle(),
  ]);
  if (found.error) throw serverFailure(found.error, found.status);
  if (mine.error) throw serverFailure(mine.error, mine.status);
  return { community: (found.data as Community | null) ?? null, role: (mine.data?.role as CommunityRole | undefined) ?? null };
}

function asPost(row: unknown): CommunityPost {
  const post = row as CommunityPost & { author: CommunityPerson | CommunityPerson[] | null };
  return { ...post, author: Array.isArray(post.author) ? (post.author[0] ?? null) : post.author };
}

// The posts of a community (not replies). 'new': newest first. 'top': most liked first.
// `before`: for "load more" on 'new' – the created_at of the last post shown.
export async function fetchCommunityPosts(community: string, sort: 'new' | 'top', before?: string): Promise<CommunityPost[]> {
  let query = supabase.from('community_posts').select(POST_FIELDS).eq('community_id', community).is('reply_to', null);
  if (sort === 'top') {
    query = query.order('like_count', { ascending: false }).order('created_at', { ascending: false });
  } else {
    if (before) query = query.lt('created_at', before);
    query = query.order('created_at', { ascending: false });
  }
  const { data, error, status } = await query.limit(30);
  if (error) throw serverFailure(error, status);
  return (data ?? []).map(asPost);
}

// One post (null when it's gone or hidden from you) and its replies, oldest first.
export async function fetchCommunityThread(post: string): Promise<{ post: CommunityPost | null; replies: CommunityPost[] }> {
  const [found, replies] = await Promise.all([
    supabase.from('community_posts').select(POST_FIELDS).eq('id', post).maybeSingle(),
    supabase.from('community_posts').select(POST_FIELDS).eq('reply_to', post).order('created_at', { ascending: true }).limit(200),
  ]);
  if (found.error) throw serverFailure(found.error, found.status);
  if (replies.error) throw serverFailure(replies.error, replies.status);
  return { post: found.data ? asPost(found.data) : null, replies: (replies.data ?? []).map(asPost) };
}

// Which of these posts you liked.
export async function fetchMyCommunityLikes(me: string, posts: string[]): Promise<Set<string>> {
  if (posts.length === 0) return new Set();
  const { data, error, status } = await supabase.from('community_likes').select('post_id').eq('user_id', me).in('post_id', posts);
  if (error) throw serverFailure(error, status);
  return new Set((data ?? []).map((row) => row.post_id as string));
}

// The people in a community: the owner, then mods, then everyone else by when they joined.
export async function fetchCommunityMembers(community: string): Promise<CommunityMember[]> {
  const { data, error, status } = await supabase
    .from('community_members')
    .select(`user_id, role, joined_at, person:profiles!community_members_user_id_fkey(${PERSON})`)
    .eq('community_id', community)
    .order('joined_at', { ascending: true })
    .limit(500);
  if (error) throw serverFailure(error, status);
  const order: Record<CommunityRole, number> = { owner: 0, mod: 1, member: 2 };
  type Row = Omit<CommunityMember, 'person'> & { person: CommunityPerson | CommunityPerson[] | null };
  return ((data ?? []) as unknown as Row[])
    .map((row) => ({ ...row, person: Array.isArray(row.person) ? (row.person[0] ?? null) : row.person }))
    .sort((a, b) => order[a.role] - order[b.role]);
}

// ---------------------------------------------------------------------------
// Doing things (each checks who you are on the server too)
// ---------------------------------------------------------------------------

async function call<T>(name: string, args: Record<string, unknown>): Promise<T> {
  const { data, error, status } = await supabase.rpc(name, args);
  if (error) throw serverFailure(error, status);
  return data as T;
}

export function createCommunity(me: string, fields: { name: string; handle: string; description: string; topic: string }): Promise<string> {
  return call<string>('create_community', {
    name: fields.name.trim(),
    handle: tidyHandle(fields.handle),
    description: fields.description.trim(),
    topic: fields.topic,
    expected_user_id: me,
  });
}

export function updateCommunity(me: string, community: string, fields: { name: string; description: string; topic: string }): Promise<void> {
  return call<void>('update_community', {
    community,
    name: fields.name.trim(),
    description: fields.description.trim(),
    topic: fields.topic,
    expected_user_id: me,
  });
}

export const deleteCommunity = (me: string, community: string) => call<void>('delete_community', { community, expected_user_id: me });
export const joinCommunity = (me: string, community: string) => call<void>('join_community', { community, expected_user_id: me });
export const leaveCommunity = (me: string, community: string) => call<void>('leave_community', { community, expected_user_id: me });

export const setCommunityRole = (me: string, community: string, person: string, role: CommunityRole) =>
  call<void>('set_community_role', { community, person, role, expected_user_id: me });

export const removeFromCommunity = (me: string, community: string, person: string) =>
  call<void>('remove_from_community', { community, person, expected_user_id: me });

// Words and/or a photo (`localPhoto`: a picture on this phone – it's made smaller and uploaded first). A reply can
// answer a post or another reply.
export async function postInCommunity(
  me: string,
  community: string,
  body: string,
  replyTo: string | null = null,
  localPhoto: string | null = null,
): Promise<string> {
  if (!localPhoto) {
    return call<string>('post_in_community', { community, body: body.trim(), reply_to: replyTo, expected_user_id: me });
  }
  const photo = await uploadAvatar(me, await resizePhoto(localPhoto, PHOTO_WIDTH));
  return call<string>('post_in_community', { community, body: body.trim(), reply_to: replyTo, photo, expected_user_id: me });
}

// 📷 Photos in communities are for 18 and over (a community is open to everyone, strangers included). The server
// checks this too.
export async function canPostCommunityPhotos(): Promise<boolean> {
  return (await fetchLocationSettings().catch(() => null))?.canChoose === true;
}

// The community's picture (owner and mods): a picture on this phone, or null to take it away.
export async function setCommunityPhoto(me: string, community: string, localPhoto: string | null): Promise<void> {
  const photo = localPhoto ? await uploadAvatar(me, await resizePhoto(localPhoto, 800)) : null;
  await call<void>('set_community_photo', { community, photo, expected_user_id: me });
}

// Add one of your friends (owner and mods).
export const addToCommunity = (me: string, community: string, person: string) =>
  call<void>('add_to_community', { community, person, expected_user_id: me });

export const deleteCommunityPost = (me: string, post: string) => call<void>('delete_community_post', { post, expected_user_id: me });

export const likeCommunityPost = (me: string, post: string, liked: boolean) =>
  call<number>('like_community_post', { post, liked, expected_user_id: me });

export const reportCommunityPost = (me: string, post: string, reason: string) =>
  call<void>('report_community_post', { post, reason, details: null, expected_user_id: me });
