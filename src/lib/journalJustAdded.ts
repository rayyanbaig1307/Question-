// The thing you just added to your journal 📓 (its id), kept for a moment in memory: the "what's new?" card sets
// it and goes back, and the journal you came from reads it to open the book at that page.
// It is good for a short while only (so the book doesn't jump there again much later), and reading it doesn't
// use it up – the journal can be drawn afresh when you come back to it.
const GOOD_FOR_MS = 15000;
let justAdded: { id: string; at: number } | null = null;

export function setJustAdded(id: string, now: number = Date.now()): void {
  justAdded = { id, at: now };
}
export function takeJustAdded(now: number = Date.now()): string | null {
  if (justAdded && now - justAdded.at > GOOD_FOR_MS) justAdded = null;
  return justAdded?.id ?? null;
}
