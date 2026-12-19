// ---------------------------------------------------------------------------
// 🔒 Who is private (the owner, 19 Dec 2026: under 18 starts private, and can switch to public).
// The server counts an account as private when its "Private account" switch is on, OR no birthday is saved yet
// (private.acts_private in supabase/migrations/20270216000000_teens_private_by_default.sql). Under 18 is NOT
// private by itself any more: the server turns the switch ON when an under-18 birthday is saved, and the teen can
// turn it off. (Following someone under 18 is still always a request they must accept – the server does that.)
// Only while no birthday is saved is the switch locked on.
// This file only helps the app SAY the same thing. It has no imports on purpose (the tests load it as it is).
// ---------------------------------------------------------------------------

// Is your account always private because no birthday is saved yet?
//   birthday: your saved birthday ('YYYY-MM-DD'), null when none is saved, undefined while it is still loading.
// Gives back true (no birthday saved), false (a birthday is saved: your own switch decides, at any age) or null
// (not known yet).
export function alwaysPrivate(birthday: string | null | undefined): boolean | null {
  if (birthday === undefined) return null;
  return !birthday || !/^\d{4}-\d{2}-\d{2}$/.test(birthday);
}

// The short sentence under the locked "Private account" switch (only shown while no birthday is saved).
export function alwaysPrivateWhy(_birthday?: string | null): string {
  return 'Always on until you add your birthday: only your friends and followers you said yes to see your posts.';
}

// Does your account count as public right now? Only when your switch is off AND a birthday is saved.
// While your birthday is still loading the answer is "no", so the app never promises less privacy than the server.
export function countsAsPublic(isPrivate: boolean | null | undefined, birthday: string | null | undefined): boolean {
  return isPrivate === false && alwaysPrivate(birthday) === false;
}
