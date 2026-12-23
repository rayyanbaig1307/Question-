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

// Is this birthday under 18 today? `birthday` is 'YYYY-MM-DD' (anything else: no). `today` is for tests.
// Used only for the "Make your account public?" ask below – the server decides everything else by itself.
export function isUnder18(birthday: string | null | undefined, today: Date = new Date()): boolean {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthday ?? '');
  if (!parts) return false;
  const [year, month, day] = [Number(parts[1]), Number(parts[2]), Number(parts[3])];
  const nowYear = today.getFullYear();
  const nowMonth = today.getMonth() + 1;
  const nowDay = today.getDate();
  const hadBirthdayThisYear = nowMonth > month || (nowMonth === month && nowDay >= day);
  return nowYear - year - (hadBirthdayThisYear ? 0 : 1) < 18;
}

// Should turning "Private account" off ask first? Under 18 – and also while the birthday is still unknown (loading,
// or it could not be loaded), so a teen on a weak signal is never made public without the ask.
export function asksBeforePublic(birthday: string | null | undefined, today: Date = new Date()): boolean {
  return birthday === undefined || isUnder18(birthday, today);
}

// 🔓 The ask when someone under 18 turns "Private account" off (the owner, 19 Dec 2026: teens start private and may
// go public). Only a "Make public" tap turns it off; "Keep private" or closing the box changes nothing.
export const TEEN_GO_PUBLIC = {
  title: 'Make your account public?',
  message:
    'Anyone on Peekaboo will be able to see the posts you share with everyone, your bio, your link and your profile sound. People still need your OK to follow you. You can switch back to private any time.',
  keep: 'Keep private',
  confirm: 'Make public',
} as const;
