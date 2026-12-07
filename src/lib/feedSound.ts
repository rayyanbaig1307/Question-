import { useSyncExternalStore } from 'react';

// 🔊 Songs on Home posts: is their sound on? One switch for all of Home – tap the speaker on any post and it stays
// that way for the next posts too. Only in memory: every time the app is opened it starts with the sound on.
let on = true;
// You turned it on with a tap yourself: then it also plays when the phone is on silent.
let loud = false;
const listeners = new Set<() => void>();

export function setFeedSound(next: boolean) {
  if (next) loud = true;
  if (on === next) return;
  on = next;
  listeners.forEach((listener) => listener());
}

export function getFeedSound(): boolean {
  return on;
}

export function feedSoundIsLoud(): boolean {
  return loud;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// Redraws when the speaker is tapped (on any post).
export function useFeedSound(): boolean {
  return useSyncExternalStore(subscribe, getFeedSound, getFeedSound);
}
