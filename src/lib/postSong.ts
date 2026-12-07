import { useSyncExternalStore } from 'react';

import type { Song } from './songs';

// 🎵 The song for the post you're making right now. It's picked on its own screen (song.tsx), so it is kept here
// for the "Send to…" and "New post" screens to read. Only in memory: it's gone once the post is sent (or a new
// one is started).
let picked: Song | null = null;
const listeners = new Set<() => void>();

export function setPostSong(song: Song | null) {
  if (picked === song) return;
  picked = song;
  listeners.forEach((listener) => listener());
}

export function getPostSong(): Song | null {
  return picked;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// Redraws the screen when the song is picked, changed or removed.
export function usePostSong(): Song | null {
  return useSyncExternalStore(subscribe, getPostSong, getPostSong);
}
