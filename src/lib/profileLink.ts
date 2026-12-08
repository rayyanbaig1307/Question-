import { Linking } from 'react-native';

import { checkClean } from './cleanWords';
import { supabase } from './supabase';

// ---------------------------------------------------------------------------
// 🔗 One link on your profile (the owner, 8 Dec 2026: "so maybe somebody wants to promote something in their bio").
//
// You type it in Edit profile, under your Snapchat / Instagram / TikTok. It shows on your profile as one button
// next to them. Unlike them it is PUBLIC, like your bio (the owner: "the link is not friends only, it's a public link
// if it's put in the bio"): anyone who can open your profile sees it, except people blocked (either way); "Show my
// socials to friends" doesn't hide it. The server decides that (supabase/migrations/20270131000000_profile_link.sql) and sends the link with the social links
// (lib/socials.ts).
//
// What counts as a good link – the server checks the very same rules (private.tidy_link and private.link_problem
// in that migration), so change both together:
// * it starts with https:// – "mysite.com" or "http://mysite.com" becomes "https://mysite.com";
// * 200 characters at the most, plain keyboard characters only (no spaces, no hidden characters);
// * a real web address with a dot in it: no number addresses (like 1.2.3.4), no "localhost", no
//   "name:password@", no port numbers;
// * no slurs or swear words (the same filter as the social usernames).
// ---------------------------------------------------------------------------

export const LINK_MAX = 200;
// How many letters of the link fit on its button before it is cut with "…".
export const LINK_CHIP_MAX = 32;

export const LINK_WRONG = "That link doesn't look right. Try something like yoursite.com";
export const LINK_TOO_LONG = 'That link is too long – 200 characters at the most.';

// Spaces, tabs, new lines, the no-break space, the zero-width space and the byte order mark – taken off both ends.
const AROUND = /^[ \t\n\v\f\r ​﻿]+|[ \t\n\v\f\r ​﻿]+$/g;
// Only A–Z become a–z (the same on every phone and on the server).
const asciiLower = (text: string) => text.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
// The web address part: everything before the first / ? or #.
const hostOf = (rest: string) => /^[^/?#]*/.exec(rest)?.[0] ?? '';
const HOST = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]([a-z0-9-]{0,61}[a-z0-9])$/;
const NOT_ON_THE_WEB = /(^|[.])(localhost|local)$/;

// Tidies what someone typed or pasted: spaces around it go; "http://" or nothing in front becomes "https://"; the
// web address part is made lowercase. "  MySite.com/Shop " → "https://mysite.com/Shop". Nothing left = ''.
// Something with another kind of start ("ftp:…", "javascript:…") is left as it is, so the check says no.
export function cleanLink(text: string): string {
  let value = text.replace(AROUND, '');
  if (value === '') return '';
  if (asciiLower(value.slice(0, 8)) === 'https://') value = 'https://' + value.slice(8);
  else if (asciiLower(value.slice(0, 7)) === 'http://') value = 'https://' + value.slice(7);
  else if (!/^[A-Za-z][A-Za-z0-9+.-]*:/.test(value)) value = 'https://' + value;
  else return value;
  const rest = value.slice(8);
  const host = hostOf(rest);
  return 'https://' + asciiLower(host) + rest.slice(host.length);
}

// Why a tidied link can't be used (without the word check), or null when it is fine.
function formatProblem(value: string): string | null {
  // Plain keyboard characters only (! to ~): no spaces, no hidden characters, no backslash.
  if (!/^[!-~]+$/.test(value) || value.includes('\\')) return LINK_WRONG;
  if (value.length > LINK_MAX) return LINK_TOO_LONG;
  if (value.slice(0, 8) !== 'https://') return LINK_WRONG;
  const host = hostOf(value.slice(8));
  if (!HOST.test(host) || NOT_ON_THE_WEB.test(host)) return LINK_WRONG;
  return null;
}

// A friendly sentence when a tidied link can't be right, or null when it is fine (empty is fine: it's optional).
export function checkLink(value: string): string | null {
  if (value === '') return null;
  return formatProblem(value) ?? checkClean(value, 'name');
}

// The link the server sent, if it is one the app may open (always https and a real web address); else null.
export function safeLink(value: unknown): string | null {
  return typeof value === 'string' && value !== '' && formatProblem(value) === null ? value : null;
}

// "https://www.example.com/shop" → "www.example.com" (said in words before the link is opened).
export function linkHost(url: string): string {
  return hostOf(url.replace(/^https:\/\//, ''));
}

// The short form on the button: no "https://", no "www.", no "/" at the end, and cut with "…" when it is long.
// "https://www.example.com/shop/" → "example.com/shop". `max`: null = never cut (for screen readers).
export function shortLink(url: string, max: number | null = LINK_CHIP_MAX): string {
  const short = url.replace(/^https:\/\//, '').replace(/^www[.]/, '').replace(/\/$/, '');
  return max !== null && short.length > max ? `${short.slice(0, max - 1)}…` : short;
}

// Saves your link (an empty one takes it off your profile). `me`: the account the screen belongs to.
// Gives back what the server saved (tidied), or null when there is no link now.
export async function saveMyLink(me: string, link: string | null): Promise<string | null> {
  const { data, error } = await supabase.rpc('save_my_link', { link: link ?? '', expected_user_id: me });
  if (error) throw error;
  const saved = data && typeof data === 'object' ? (data as Record<string, unknown>).link : null;
  return safeLink(saved);
}

// Opens the link in the phone's browser (or the app it belongs to).
export async function openProfileLink(url: string): Promise<void> {
  await Linking.openURL(url);
}
