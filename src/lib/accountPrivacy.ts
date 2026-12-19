// ---------------------------------------------------------------------------
// 🔒 Under 18 = always private (the owner, 19 Dec 2026).
// The server counts an account as private when its "Private account" switch is on, OR its owner is under 18, OR no
// birthday is saved (private.acts_private in supabase/migrations/20270215000000_teens_always_private.sql). Then
// only friends and followers they said yes to see their posts, bio, link and sound. Nothing saved changes: on their
// 18th birthday their own switch counts again.
// This file only helps the app SAY the same thing. It has no imports on purpose (the tests load it as it is).
// ---------------------------------------------------------------------------

// Are you 18 or over on this birthday ('YYYY-MM-DD')? Worked out like the server's private.age_group (UTC date).
function isAdultOn(birthday: string, now: Date): boolean {
  const pad = (value: number) => String(value).padStart(2, '0');
  const limit = `${now.getUTCFullYear() - 18}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())}`;
  return birthday <= limit;
}

// Is your account always private because of your birthday?
//   birthday: your saved birthday ('YYYY-MM-DD'), null when none is saved, undefined while it is still loading.
// Gives back true (under 18, or no birthday), false (18 or over: your own switch decides) or null (not known yet).
export function alwaysPrivate(birthday: string | null | undefined, now: Date = new Date()): boolean | null {
  if (birthday === undefined) return null;
  if (!birthday || !/^\d{4}-\d{2}-\d{2}$/.test(birthday)) return true;
  return !isAdultOn(birthday, now);
}

// The short sentence under the locked "Private account" switch.
export function alwaysPrivateWhy(birthday: string | null | undefined): string {
  return birthday
    ? "Always on for everyone under 18: only your friends and followers you said yes to see your posts. You can choose when you're 18."
    : "Always on until you add your birthday: only your friends and followers you said yes to see your posts.";
}

// Does your account count as public right now? Only when your switch is off AND you are known to be 18 or over.
// While your birthday is still loading the answer is "no", so the app never promises less privacy than the server.
export function countsAsPublic(isPrivate: boolean | null | undefined, birthday: string | null | undefined, now: Date = new Date()): boolean {
  return isPrivate === false && alwaysPrivate(birthday, now) === false;
}
