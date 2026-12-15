import type { Capture } from './media';
import { MAX_POST_ITEMS } from './postItems';

// ---------------------------------------------------------------------------
// The photos and videos you picked for a new post, on their way to the "New post" screen (post-new.tsx).
// The camera puts them here (several picked from Photos at once), the screen takes them.
// Kept in memory only: nothing is uploaded until you tap Post.
// ---------------------------------------------------------------------------

let draft: Capture[] = [];

export function startNewPost(captures: Capture[]): void {
  draft = captures.slice(0, MAX_POST_ITEMS);
}

// What was picked (and forgets it, so an old pick never shows up in a later post).
export function takeNewPost(): Capture[] {
  const taken = draft;
  draft = [];
  return taken;
}

// Adds what was just picked to the ones already there: no file twice, never more than the limit.
// `leftOut`: how many didn't fit.
export function addToPost(current: Capture[], picked: Capture[]): { items: Capture[]; leftOut: number } {
  const have = new Set(current.map((capture) => capture.uri));
  const fresh = picked.filter((capture) => {
    if (have.has(capture.uri)) return false;
    have.add(capture.uri);
    return true;
  });
  const room = Math.max(0, MAX_POST_ITEMS - current.length);
  return { items: [...current, ...fresh.slice(0, room)], leftOut: Math.max(0, fresh.length - room) };
}

// Moves one photo/video one place earlier (-1) or later (+1). The first one is the cover.
export function movePostItem<T>(items: T[], index: number, by: -1 | 1): T[] {
  const target = index + by;
  if (index < 0 || index >= items.length || target < 0 || target >= items.length) return items;
  const moved = items.slice();
  [moved[index], moved[target]] = [moved[target], moved[index]];
  return moved;
}

// ---------------------------------------------------------------------------
// ✏️ "Add stickers & text" on one photo of a new post: the editor puts the finished photo here, and the
// "New post" screen swaps it in for the one that was opened (found by its file, so moving tiles meanwhile is fine).
// ---------------------------------------------------------------------------

type EditedItem = { from: string; to: Capture };
let edited: EditedItem | null = null;

export function giveEditedPostItem(from: string, to: Capture): void {
  edited = { from, to };
}

// The finished photo, if there is one (and forgets it).
export function takeEditedPostItem(): EditedItem | null {
  const taken = edited;
  edited = null;
  return taken;
}

// Puts the finished photo where the old one was. Nothing changes if the old one was removed meanwhile.
export function swapPostItem(items: Capture[], change: EditedItem): Capture[] {
  return items.map((item) => (item.uri === change.from ? change.to : item));
}
