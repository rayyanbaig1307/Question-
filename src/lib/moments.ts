// ---------------------------------------------------------------------------
// "Meaningful moments": you just did something you'll want an answer to – sent a friend request, a message, a
// peek or a dare. The app waits for one of these before it asks to turn on notifications
// (lib/notificationAsk.ts), instead of asking on the very first launch.
//
// This file has NO imports on purpose: lib/friends.ts and lib/chat.ts call noteMoment(), and must not pull the
// notification code in with them.
// ---------------------------------------------------------------------------

export type Moment = 'friend_request' | 'message' | 'dare';

const listeners = new Set<(moment: Moment) => void>();

// Tell whoever is listening that a moment just happened. Never throws.
export function noteMoment(moment: Moment): void {
  for (const listener of [...listeners]) {
    try {
      listener(moment);
    } catch {
      // A listener's problem must never get in the way of the send that caused it.
    }
  }
}

export function onMoment(listener: (moment: Moment) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
