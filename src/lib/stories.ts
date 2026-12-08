import { serverFailure } from './errors';
import { deleteMedia, mediaFiles, uploadCapture, type Capture } from './media';
import { fetchHiddenStoryAuthors } from './friendSettings';
import { supabase } from './supabase';
import type { Audience, MediaFields, Profile, Story } from './types';

export type StoryWithAuthor = Story & { author: Profile | null };

// Everyone's stories you can see right now (yours + friends'), grouped by person.
export type StoryRing = {
  author: Profile;
  stories: Story[]; // oldest first
  seenIds: Set<string>;
  allSeen: boolean;
  latestAt: string;
  // Has close-friends stories (shown with a green ring).
  closeFriends: boolean;
};

export async function createStory(userId: string, capture: Capture, audience: Audience = 'everyone'): Promise<Story> {
  const { fields } = await uploadCapture(userId, 'stories', capture);
  const { data, error } = await supabase
    .from('stories')
    .insert({ user_id: userId, ...fields, audience })
    .select('*')
    .single();
  if (error) {
    // Undo the upload. If even that fails, you still see the real reason it couldn't be sent.
    await deleteMedia(mediaFiles(fields)).catch((cleanupError) => console.warn('Could not remove an unfinished upload', cleanupError));
    throw error;
  }
  return data as Story;
}

// Saves a story (already uploaded) with the id given – for the outbox (lib/outbox.ts).
export async function insertStory(
  userId: string,
  story: { id: string; fields: MediaFields; audience?: Audience },
): Promise<Story> {
  const { data, error, status } = await supabase
    .from('stories')
    .insert({ id: story.id, user_id: userId, ...story.fields, audience: story.audience ?? 'everyone' })
    .select('*')
    .single();
  if (error) throw serverFailure(error, status);
  return data as Story;
}

// One of your stories by id (null if it isn't there).
export async function findStory(storyId: string): Promise<Story | null> {
  const { data, error, status } = await supabase.from('stories').select('*').eq('id', storyId).maybeSingle();
  if (error) throw serverFailure(error, status);
  return (data as Story | null) ?? null;
}

export async function deleteStory(story: Story): Promise<void> {
  const { error } = await supabase.from('stories').delete().eq('id', story.id);
  if (error) throw error;
  await deleteMedia(mediaFiles(story)).catch((cleanupError) => console.warn('Story removed; its files could not be cleaned up yet', cleanupError));
}

// Stories that haven't expired yet. The privacy rules only return yours, your friends' and those of people you
// follow (theirs only when they are for "Everyone").
async function fetchVisibleStories(onlyUser?: string): Promise<StoryWithAuthor[]> {
  let query = supabase
    .from('stories')
    .select('*, author:profiles!stories_user_id_fkey(*)')
    .gt('expires_at', new Date().toISOString())
    .order('created_at', { ascending: true });
  if (onlyUser) query = query.eq('user_id', onlyUser);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as StoryWithAuthor[];
}

async function fetchSeenIds(me: string, storyIds: string[]): Promise<Set<string>> {
  if (storyIds.length === 0) return new Set();
  const { data, error } = await supabase
    .from('story_views')
    .select('story_id')
    .eq('viewer_id', me)
    .in('story_id', storyIds);
  if (error) throw error;
  return new Set((data ?? []).map((row) => row.story_id as string));
}

function groupIntoRings(stories: StoryWithAuthor[], seen: Set<string>): StoryRing[] {
  const byUser = new Map<string, StoryRing>();
  for (const story of stories) {
    if (!story.author) continue;
    const ring = byUser.get(story.user_id) ?? {
      author: story.author,
      stories: [],
      seenIds: seen,
      allSeen: true,
      latestAt: story.created_at,
      closeFriends: false,
    };
    ring.stories.push(story);
    if (story.audience === 'close_friends') ring.closeFriends = true;
    ring.latestAt = story.created_at;
    if (!seen.has(story.id)) ring.allSeen = false;
    byUser.set(story.user_id, ring);
  }
  return [...byUser.values()];
}

// For the Stories page: your own ring, then friends (new stories first).
export async function fetchStoryRings(me: string): Promise<{ mine: StoryRing | null; friends: StoryRing[] }> {
  const [stories, hidden] = await Promise.all([
    fetchVisibleStories(),
    fetchHiddenStoryAuthors(me).catch(() => new Set<string>()),
  ]);
  const seen = await fetchSeenIds(
    me,
    stories.filter((s) => s.user_id !== me).map((s) => s.id),
  );
  const rings = groupIntoRings(stories, seen);
  const friends = rings
    .filter((ring) => ring.author.id !== me && !hidden.has(ring.author.id))
    .sort((a, b) => Number(a.allSeen) - Number(b.allSeen) || b.latestAt.localeCompare(a.latestAt));
  return { mine: rings.find((ring) => ring.author.id === me) ?? null, friends };
}

// One person's stories, for the story viewer.
export async function fetchStoryRing(me: string, userId: string): Promise<StoryRing | null> {
  const stories = await fetchVisibleStories(userId);
  const seen = userId === me ? new Set<string>() : await fetchSeenIds(me, stories.map((s) => s.id));
  return groupIntoRings(stories, seen)[0] ?? null;
}

export async function markStorySeen(me: string, storyId: string): Promise<void> {
  await supabase
    .from('story_views')
    .upsert({ story_id: storyId, viewer_id: me }, { onConflict: 'story_id,viewer_id', ignoreDuplicates: true });
}

// Who watched one of your stories.
export async function fetchStoryViewers(storyId: string): Promise<Profile[]> {
  const { data, error } = await supabase
    .from('story_views')
    .select('viewed_at, viewer:profiles!story_views_viewer_id_fkey(*)')
    .eq('story_id', storyId)
    .order('viewed_at', { ascending: false });
  if (error) throw error;
  return (data ?? [])
    .map((row) => (row as unknown as { viewer: Profile | null }).viewer)
    .filter((viewer): viewer is Profile => viewer !== null);
}

// One of your stories, by id (for "Add to my profile").
export async function fetchStory(storyId: string): Promise<Story | null> {
  const { data, error } = await supabase.from('stories').select('*').eq('id', storyId).maybeSingle();
  if (error) throw error;
  return data as Story | null;
}
