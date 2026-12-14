// ---------------------------------------------------------------------------
// Hands an answer from one screen back to the screen that opened it (e.g. the place you typed on "Add location"
// goes back to the post you're making). One answer per name, kept in memory only, and taken once.
// ---------------------------------------------------------------------------

export type HandBackName = 'place:post' | 'place:sticker' | 'song:sticker';

const waiting = new Map<HandBackName, unknown>();

export function handBack(name: HandBackName, value: unknown): void {
  waiting.set(name, value);
}

// The answer, if there is one (and forgets it).
export function takeHandBack<T>(name: HandBackName): T | undefined {
  if (!waiting.has(name)) return undefined;
  const value = waiting.get(name) as T;
  waiting.delete(name);
  return value;
}
