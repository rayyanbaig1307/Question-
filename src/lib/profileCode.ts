// ---------------------------------------------------------------------------
// Your Peekaboo code – the words inside the QR code on your invite card.
//
// The code holds the App Store link with your username after "#@":
//   https://apps.apple.com/app/id6829561855#@alice
// A phone's own camera opens the App Store page for Peekaboo (the part after # is ignored there).
// Peekaboo's scanner (src/app/(app)/scan.tsx) reads the username after "#@" and opens that profile.
//
// This file has NO imports on purpose, so it can be checked on its own. The link below must stay the
// same as APP_STORE_LINK in src/lib/invite.ts (tests/unit/profile-code.test.mjs compares the two).
// ---------------------------------------------------------------------------

export const PROFILE_CODE_LINK = 'https://apps.apple.com/app/id6829561855';

// The start of every Peekaboo code.
const START = `${PROFILE_CODE_LINK}#@`;
// A username in a code: plain letters, numbers, "_" and ".", 1 to 30 of them. Capitals are fine here (they are
// made small afterwards); any other kind of letter is not, even one that looks the same.
const USERNAME = /^[A-Za-z0-9_.]{1,30}$/;

// A username ready for a code: no spaces around it, no "@" in front, small letters. null if it can't be one.
function cleanUsername(username: unknown): string | null {
  if (typeof username !== 'string') return null;
  const name = username.trim().replace(/^@+/, '');
  return USERNAME.test(name) ? name.toLowerCase() : null;
}

// The words for your code. null when there is no username to put in it (the card then shows no code).
export function profileCodeText(username: string | null | undefined): string | null {
  const name = cleanUsername(username);
  return name ? `${START}${name}` : null;
}

// The username inside a scanned code, or null if this is not a Peekaboo code.
// What a camera reads can be anything at all, so this is strict on purpose: the WHOLE text must be the
// App Store link, then "#@", then a username – nothing before, nothing after, nothing else. The app never
// opens a scanned link; it only looks this username up.
export function usernameFromCode(text: unknown): string | null {
  if (typeof text !== 'string') return null;
  const scanned = text.trim();
  if (!scanned.startsWith(START)) return null;
  const name = scanned.slice(START.length);
  return USERNAME.test(name) ? name.toLowerCase() : null;
}
