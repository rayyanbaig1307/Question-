import { useSyncExternalStore } from 'react';

import { deleteSounds } from './sounds';

// 🔊 The sound for the post you're making right now (lib/sounds.ts). It is uploaded as soon as you pick it, and
// kept here for the "Send to…" and "New post" screens to read. Only in memory.
//
// Two ways it goes away:
// * the post was sent  → `sentPostSound()`: the post now owns the file, so it is only forgotten here;
// * you took it off, picked another, or started a new post without sending → `setPostSound(…)` / `dropPostSound()`:
//   the file nobody uses is deleted.
export type PostSound = { path: string; name: string };

let picked: PostSound | null = null;
const listeners = new Set<() => void>();

function change(next: PostSound | null) {
  picked = next;
  listeners.forEach((listener) => listener());
}

// Picks a sound for the post (or takes it off with null). The one before it is deleted from the store.
export function setPostSound(sound: PostSound | null) {
  if (picked?.path === sound?.path) return;
  const old = picked;
  change(sound);
  if (old) void deleteSounds([old.path]);
}

// A new post is starting: a sound left over from a post that was never sent is deleted.
export function dropPostSound() {
  setPostSound(null);
}

// The post was sent with this sound: forget it here, keep the file.
export function sentPostSound() {
  if (picked) change(null);
}

export function getPostSound(): PostSound | null {
  return picked;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// Redraws the screen when the sound is picked, changed or removed.
export function usePostSound(): PostSound | null {
  return useSyncExternalStore(subscribe, getPostSound, getPostSound);
}
