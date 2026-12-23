import { randomUUID } from 'expo-crypto';

import { prepareAudience } from './audienceList';
import { forgetMyDrop, timeZoneOffsetMinutes } from './drop';
import { serverFailure } from './errors';
import { deleteMedia, makeBlurPreview, mediaFiles, planCapturePaths, uploadCapture, uploadMedia, type Capture, type CapturePaths } from './media';
import { MAX_POST_ITEMS, moreFiles } from './postItems';
import { songFields, type Song } from './songs';
import { deleteSounds } from './sounds';
import { supabase } from './supabase';
import type { Audience, MediaFields, Post, PostWithAuthor, Story } from './types';

// What a new post row says (the photo or video is already uploaded). Used by createPost and by the outbox
// (lib/outbox.ts), which gives the post its id on the phone before the first try.
export type NewPost = {
  fields: MediaFields;
  // 📸📸 The photos and videos after the first one (lib/postItems.ts). Left out for a normal post.
  more?: MediaFields[];
  blurPath?: string | null;
  caption: string;
  audience?: Audience;
  drop?: boolean;
  rewind?: boolean;
  // 🎵 The song picked for this post (optional). Left out when there is none.
  song?: Song | null;
  // 🔊 Your own sound for this post: its file in the "sounds" store (lib/sounds.ts). Left out when there is none.
  sound?: string | null;
  // 📍 The place shown under your name (lib/geotag.ts). Left out when there is none.
  place?: string | null;
};

function postRow(userId: string, post: NewPost) {
  return {
    user_id: userId,
    ...post.fields,
    ...(post.more && post.more.length > 0 ? { more: post.more } : {}),
    caption: post.caption.trim(),
    audience: post.audience ?? 'everyone',
    ...(post.drop ? { drop_offset_minutes: timeZoneOffsetMinutes(), blur_path: post.blurPath ?? null } : {}),
    ...(post.drop && post.rewind ? { drop_rewound: true } : {}),
    ...(post.song ? songFields(post.song) : {}),
    ...(post.sound ? { sound_path: post.sound } : {}),
    ...(post.place ? { place: post.place } : {}),
  };
}

// Saves a post with the id given. For a drop, the server stamps On time / Late at this very moment.
export async function insertPost(userId: string, post: NewPost & { id: string }): Promise<Post> {
  const { data, error, status } = await supabase
    .from('posts')
    .insert({ id: post.id, ...postRow(userId, post) })
    .select('*')
    .single();
  if (error) throw serverFailure(error, status);
  return data as Post;
}

// One of your posts by id (null if it isn't there).
export async function findPost(postId: string): Promise<Post | null> {
  const { data, error, status } = await supabase.from('posts').select('*').eq('id', postId).maybeSingle();
  if (error) throw serverFailure(error, status);
  return (data as Post | null) ?? null;
}

// `drop: true` makes it your Peekaboo drop for today (the database works out if it was on time).
export async function createPost(
  userId: string,
  capture: Capture,
  caption: string,
  // `rewind`: ⏰ Peekaboo+ drop rewind – ask the server to post this late drop without the "late" label
  // (it checks Plus and the weekly allowance itself; see post.drop_rewound for the answer).
  options: { drop?: boolean; rewind?: boolean; audience?: Audience } = {},
): Promise<Post> {
  const { fields, stillUri } = await uploadCapture(userId, 'posts', capture);
  let blurPath: string | null = null;
  try {
    if (options.drop && stillUri) blurPath = await uploadMedia(userId, 'blurs', await makeBlurPreview(stillUri));
    const { data, error } = await supabase
      .from('posts')
      .insert(postRow(userId, { fields, blurPath, caption, ...options }))
      .select('*')
      .single();
    if (error) throw error;
    return data as Post;
  } catch (error) {
    // Something went wrong after the photo/video was uploaded (the blurry preview, or saving the post):
    // remove the files again. If even that fails, you still see the real reason, not the clean-up problem.
    await deleteMedia(mediaFiles({ ...fields, blur_path: blurPath })).catch((cleanupError) => console.warn('Could not remove an unfinished upload', cleanupError));
    throw error;
  }
}

// ---------------------------------------------------------------------------
// 📸📸 A post with several photos and videos (up to 10).
// ---------------------------------------------------------------------------

// Made once, when you tap Post: the post's id and every file's name. A second try (after a lost connection) uses
// the same plan, so nothing is uploaded or saved twice.
export type MultiPostPlan = { id: string; paths: CapturePaths[] };

export function planMultiPost(userId: string, captures: Capture[]): MultiPostPlan {
  return { id: randomUUID(), paths: captures.map((capture) => planCapturePaths(userId, 'posts', capture)) };
}

// Uploads them one after another (in order), then saves the post in one go: the first one in the usual place, the
// others in its `more` list.
// `onProgress(done, total)`: how many are uploaded so far.
// `people`: the friends ticked when the post is for specific people.
export async function createMultiPost(
  userId: string,
  captures: Capture[],
  caption: string,
  plan: MultiPostPlan,
  options: { audience?: Audience; people?: string[]; song?: Song | null; sound?: string | null; place?: string | null; onProgress?: (done: number, total: number) => void } = {},
): Promise<Post> {
  const items = captures.slice(0, MAX_POST_ITEMS);
  if (items.length === 0 || plan.paths.length < items.length) throw new Error('Pick a photo or video first.');
  const saved: MediaFields[] = [];
  for (let index = 0; index < items.length; index++) {
    options.onProgress?.(index, items.length);
    const { fields } = await uploadCapture(userId, 'posts', items[index], { paths: plan.paths[index] });
    saved.push(fields);
  }
  options.onProgress?.(items.length, items.length);
  const audience = options.audience ?? 'everyone';
  await prepareAudience(userId, audience, options.people);
  const [first, ...more] = saved;
  try {
    return await insertPost(userId, { id: plan.id, fields: first, more, caption, audience, song: options.song, sound: options.sound, place: options.place });
  } catch (error) {
    // "Already there": an earlier try did save it, only its answer got lost.
    if ((error as { code?: string } | null)?.code === '23505') {
      const already = await findPost(plan.id).catch(() => null);
      if (already) return already;
    }
    throw error;
  }
}

// You left the "New post" screen after a try that didn't finish: remove what was uploaded for it.
// (If the post was saved after all, the server refuses to delete its files – nothing is lost.)
export async function discardMultiPost(plan: MultiPostPlan): Promise<void> {
  const paths = plan.paths.flatMap((item) => [item.media, item.poster, item.overlay]).filter((path): path is string => !!path);
  await deleteMedia(paths).catch(() => {});
}

export async function fetchUserPosts(userId: string): Promise<Post[]> {
  const { data, error } = await supabase
    .from('posts')
    .select('*, group_hold')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as Post[];
}

export async function fetchPost(postId: string): Promise<PostWithAuthor | null> {
  const { data, error } = await supabase
    .from('posts')
    .select('*, group_hold, peek_stats, author:profiles!posts_user_id_fkey(*)')
    .eq('id', postId)
    .maybeSingle();
  if (error) throw error;
  return data as PostWithAuthor | null;
}

export async function deletePost(post: Post): Promise<void> {
  const { error } = await supabase.from('posts').delete().eq('id', post.id);
  if (error) throw error;
  // It was your drop: every screen forgets it at once (your friends' drops lock again until you post a new one).
  if (post.drop_day) forgetMyDrop(post.user_id, post.drop_day);
  // Every file: the first photo/video and, for a post with several, the others too.
  await deleteMedia([...mediaFiles(post), ...moreFiles(post)]).catch((cleanupError) => console.warn('Post removed; its files could not be cleaned up yet', cleanupError));
  // 🔊 Its sound file too (it lives in its own store).
  await deleteSounds([post.sound_path]);
}

// Change one of your own posts after it's posted: its caption, and its 📍 place (null takes the place off;
// left out = the place stays as it is, for a server that doesn't have places yet).
export type PostEdit = { caption: string; place?: string | null };
export async function updatePostCaption(postId: string, caption: string, place?: string | null): Promise<void> {
  const change: PostEdit = { caption: caption.trim() };
  if (place !== undefined) change.place = place;
  const { error } = await supabase.from('posts').update(change).eq('id', postId);
  if (error) throw error;
  editListeners.forEach((listener) => listener(postId, change));
}

// Screens that show posts (Home) hear about an edit at once, so the new caption and place show without a reload.
const editListeners = new Set<(postId: string, change: PostEdit) => void>();
export function onPostEdited(listener: (postId: string, change: PostEdit) => void): () => void {
  editListeners.add(listener);
  return () => {
    editListeners.delete(listener);
  };
}

// Put one of your stories on your profile grid for good: its photo/video is copied, so the post stays
// after the story disappears.
// `people`: the friends ticked when the post is for specific people (its audience is then `list:<id>`).
export async function postFromStory(
  userId: string,
  story: Story,
  caption: string,
  audience: Audience,
  people?: string[],
): Promise<Post> {
  const copied: string[] = [];
  const copy = async (path: string | null) => {
    if (!path) return null;
    const extension = path.match(/\.[a-z0-9]+$/i)?.[0] ?? '';
    const target = `${userId}/posts/${randomUUID()}${extension}`;
    const { error } = await supabase.storage.from('media').copy(path, target);
    if (error) throw error;
    copied.push(target);
    return target;
  };
  try {
    const fields = {
      media_path: (await copy(story.media_path)) as string,
      media_type: story.media_type,
      poster_path: await copy(story.poster_path),
      overlay_path: await copy(story.overlay_path),
    };
    await prepareAudience(userId, audience, people);
    const { data, error } = await supabase
      .from('posts')
      .insert({ user_id: userId, ...fields, caption: caption.trim(), audience })
      .select('*')
      .single();
    if (error) throw error;
    return data as Post;
  } catch (error) {
    // Undo the copies. If even that fails, you still see the real reason it couldn't be posted.
    await deleteMedia(copied).catch((cleanupError) => console.warn('Could not remove an unfinished upload', cleanupError));
    throw error;
  }
}
