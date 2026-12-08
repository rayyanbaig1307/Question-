import { Linking } from 'react-native';

import { checkClean } from './cleanWords';
import { safeLink } from './profileLink';
import { supabase } from './supabase';

// ---------------------------------------------------------------------------
// Social links on your profile: Snapchat, Instagram, TikTok (the owner, 6 Dec 2026).
//
// You type your username for each app in Edit profile (all three are optional). Your FRIENDS see them as little
// buttons under your bio; a tap opens that app on your profile (or its website if the app isn't on the phone).
//
// Who may see them is decided on the SERVER (supabase/migrations/20270122000000_profile_socials.sql): only accepted
// friends, only while "Show my socials to friends" is on, and for someone under 18 only friends they accepted
// themselves. Everyone else is sent nothing at all – so this file never has a username it shouldn't show.
// Until the server has it (an app update that arrives before the database change), there are simply no social links.
// ---------------------------------------------------------------------------

export type SocialKey = 'snapchat' | 'instagram' | 'tiktok';
export type Socials = Record<SocialKey, string | null>;
// `shown`: for your own – is "Show my socials to friends" on? (Always true on someone else's that you can see.)
// `link`: the one web link on the profile (lib/profileLink.ts), or null. Not there at all (undefined) when this
// server doesn't have profile links yet – then Edit profile doesn't show the Link box.
export type ProfileSocials = Socials & { shown: boolean; link?: string | null };

export const NO_SOCIALS: Socials = { snapchat: null, instagram: null, tiktok: null };

// The three apps, in the order they show. `link`: the address that opens the person's profile – the phone opens
// the app itself for these addresses when it is installed, and the website when it isn't.
export const SOCIAL_APPS: { key: SocialKey; label: string; icon: 'logo-snapchat' | 'logo-instagram' | 'logo-tiktok'; link: (username: string) => string }[] = [
  { key: 'snapchat', label: 'Snapchat', icon: 'logo-snapchat', link: (username) => `https://www.snapchat.com/add/${encodeURIComponent(username)}` },
  { key: 'instagram', label: 'Instagram', icon: 'logo-instagram', link: (username) => `https://instagram.com/${encodeURIComponent(username)}` },
  { key: 'tiktok', label: 'TikTok', icon: 'logo-tiktok', link: (username) => `https://www.tiktok.com/@${encodeURIComponent(username)}` },
];

export const SOCIAL_MAX = 30;
export const SOCIAL_RULES = 'Letters, numbers, dots, underscores and dashes';
const SOCIAL_FORMAT = /^[A-Za-z0-9._-]{1,30}$/;

// Makes whatever someone typed or pasted into just the username:
//   "@ray.snap" → "ray.snap"          "  ray_b " → "ray_b"
//   "https://www.instagram.com/ray_b/?hl=en" → "ray_b"
//   "snapchat.com/add/ray.snap" → "ray.snap"     "https://www.tiktok.com/@ray_tok?lang=en" → "ray_tok"
// Anything else is left as typed (minus spaces and a leading "@"), so the check below can say what's wrong.
export function cleanSocial(text: string): string {
  let value = text.trim();
  // A pasted link: keep the part that names the person.
  const link = value.match(/^(?:https?:\/\/)?(?:[a-z0-9-]+\.)*(?:snapchat|instagram|tiktok)\.com\/(.*)$/i);
  if (link) {
    const parts = link[1].split(/[?#]/)[0].split('/').filter(Boolean);
    // snapchat.com/add/<name>, instagram.com/<name>, tiktok.com/@<name>
    value = (parts[0]?.toLowerCase() === 'add' ? parts[1] : parts[0]) ?? '';
    try {
      value = decodeURIComponent(value);
    } catch {
      // Left as it is.
    }
  }
  return value.replace(/\s+/g, '').replace(/^@+/, '');
}

// A friendly sentence when a username can't be right, or null when it is fine (an empty one is fine: it's optional).
export function checkSocial(value: string): string | null {
  if (value === '') return null;
  if (value.length > SOCIAL_MAX) return `That's too long – a username is ${SOCIAL_MAX} characters at the most.`;
  if (!SOCIAL_FORMAT.test(value)) return 'Just the username: letters, numbers, dots, underscores and dashes.';
  return checkClean(value, 'name');
}

// The answers that mean "this server has no social links yet": the function isn't there (PGRST202 or 42883,
// HTTP 404), or the owner switched it off by taking away access (42501 – the emergency off switch).
const NOT_THERE = new Set(['PGRST202', '42883', '42501']);
const missing = (error: { code?: string } | null, status?: number) => status === 404 || NOT_THERE.has(error?.code ?? '');

function fromServer(data: unknown): ProfileSocials | null {
  if (!data || typeof data !== 'object') return null;
  const row = data as Record<string, unknown>;
  const one = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null);
  const socials: ProfileSocials = { snapchat: one(row.snapchat), instagram: one(row.instagram), tiktok: one(row.tiktok), shown: row.shown !== false };
  // 🔗 Only a link the app may open (https and a real web address) is kept.
  if ('link' in row) socials.link = safeLink(row.link);
  return socials;
}

// Someone's social links, if you may see them – your own always. null = none for you to see (they have none, you
// aren't their friend, they switched them off…), or this server doesn't have social links yet.
export async function fetchSocials(person: string): Promise<ProfileSocials | null> {
  const { data, error, status } = await supabase.rpc('socials_of', { person });
  if (error) {
    if (missing(error, status)) return null;
    throw error;
  }
  return fromServer(data);
}

// Does this server have social links at all? (Then Edit profile and Settings show them.)
export async function socialsAvailable(me: string): Promise<ProfileSocials | null> {
  const { data, error, status } = await supabase.rpc('socials_of', { person: me });
  if (error) {
    if (missing(error, status)) return null;
    throw error;
  }
  return fromServer(data) ?? { ...NO_SOCIALS, shown: true };
}

// Saves your usernames (an empty one takes that app off your profile). `me`: the account the screen belongs to.
export async function saveMySocials(me: string, socials: Socials): Promise<ProfileSocials> {
  const { data, error } = await supabase.rpc('save_my_socials', {
    snapchat: socials.snapchat ?? '',
    instagram: socials.instagram ?? '',
    tiktok: socials.tiktok ?? '',
    expected_user_id: me,
  });
  if (error) throw error;
  return fromServer(data) ?? { ...NO_SOCIALS, shown: true };
}

// The switch "Show my socials to friends".
export async function setSocialsShown(me: string, shown: boolean): Promise<void> {
  const { error } = await supabase.rpc('set_socials_shown', { shown, expected_user_id: me });
  if (error) throw error;
}

// The apps this person has filled in, in order, each with its username and the address to open.
export function socialPills(socials: Socials | null | undefined) {
  return SOCIAL_APPS.flatMap((app) => {
    const username = socials?.[app.key];
    return username ? [{ ...app, username, url: app.link(username) }] : [];
  });
}

// Opens that app on the person's profile (the phone opens the website instead when the app isn't installed).
export async function openSocial(url: string): Promise<void> {
  await Linking.openURL(url);
}
