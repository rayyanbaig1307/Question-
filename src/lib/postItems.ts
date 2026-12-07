import type { MediaFields } from './types';

// ---------------------------------------------------------------------------
// A post with several photos and videos 📸📸 (swipe sideways through them).
//
// The FIRST one is stored the way every post always was (media_path, media_type, poster_path, overlay_path) – so an
// older app simply shows the first one. The others ride along in the post's `more` list, each shaped the same way
// (supabase/migrations/20270127000000_multi_posts.sql; the server checks the list).
// ---------------------------------------------------------------------------

// The most photos and videos in one post (the first + 9 more). The server has the same limit.
export const MAX_POST_ITEMS = 10;

type WithMore = Partial<MediaFields> & { more?: unknown };

function readItem(value: unknown): MediaFields | null {
  if (!value || typeof value !== 'object') return null;
  const item = value as Record<string, unknown>;
  if (typeof item.media_path !== 'string' || !item.media_path) return null;
  if (item.media_type !== 'photo' && item.media_type !== 'video') return null;
  const text = (field: unknown) => (typeof field === 'string' && field ? field : null);
  return {
    media_path: item.media_path,
    media_type: item.media_type,
    poster_path: text(item.poster_path),
    overlay_path: text(item.overlay_path),
  };
}

// The photos and videos AFTER the first one (none for a normal post, or on a server without the list).
export function moreItems(post: WithMore | null | undefined): MediaFields[] {
  const more = post?.more;
  if (!Array.isArray(more)) return [];
  return more.map(readItem).filter((item): item is MediaFields => item !== null).slice(0, MAX_POST_ITEMS - 1);
}

// Every photo and video of a post, in order (the first one first).
export function postItems(post: (WithMore & MediaFields) | null | undefined): MediaFields[] {
  if (!post) return [];
  const first: MediaFields = {
    media_path: post.media_path,
    media_type: post.media_type,
    poster_path: post.poster_path ?? null,
    overlay_path: post.overlay_path ?? null,
  };
  return [first, ...moreItems(post)];
}

// More than one photo/video in this post?
export function isMultiPost(post: WithMore | null | undefined): boolean {
  return moreItems(post).length > 0;
}

// Is any of them a video? (The feed only plays the post that's on screen.)
export function postHasVideo(post: (WithMore & { media_type?: string }) | null | undefined): boolean {
  return post?.media_type === 'video' || moreItems(post).some((item) => item.media_type === 'video');
}

// The files of one photo or video: the picture to show (a video's still picture), and a video's own files.
export function itemFiles(item: MediaFields): { still: string | null; video: string | null; overlay: string | null } {
  const isVideo = item.media_type === 'video';
  return {
    still: isVideo ? item.poster_path : item.media_path,
    video: isVideo ? item.media_path : null,
    overlay: isVideo ? item.overlay_path : null,
  };
}

// Every file of the extra photos and videos (to delete them with the post).
export function moreFiles(post: WithMore | null | undefined): string[] {
  return moreItems(post).flatMap((item) => [item.media_path, item.poster_path, item.overlay_path]).filter((path): path is string => !!path);
}

// "2 of 5", shown in the corner while you swipe.
export function placeWords(index: number, total: number): string {
  return `${Math.min(Math.max(index, 0), Math.max(total - 1, 0)) + 1}/${total}`;
}
