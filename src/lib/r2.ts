// ---------------------------------------------------------------------------
// Photos and videos on Cloudflare R2 ☁️ (docs/R2.md).
//
// Why: every time someone looks at a photo, the place that stores it sends the file out, and Supabase charges for
// that ("egress"). Cloudflare R2 doesn't. So the real file goes to a PRIVATE R2 store, and the phone gets
// short-lived links to it from our own server functions – never the R2 keys.
//
// What stays the same: the file names, the rows in the database, and WHO may see a file. The Supabase "media"
// store still gets a file under the same name (a small stand-in, or the whole file while the owner keeps
// "keep a copy" on), and every privacy rule still looks at that one.
//
// This file is the phone's side of it, and it is careful to never be in the way:
// - If the server says R2 is off (or the functions aren't there yet, or anything goes wrong), it steps aside for
//   10 minutes and lib/media.ts does everything through Supabase exactly as before.
// - Nothing here ever throws to the caller: "no" simply means "use Supabase".
// ---------------------------------------------------------------------------
import { supabase } from './supabase';

// One switch for the whole app, like DROPS_NEED_A_POST. Off = this file always answers "use Supabase".
// OFF for now (the owner, 1 Jan 2027: "leave that alone for now"): the server side isn't set up, so the app
// doesn't even ask. Turn it on only together with the steps in docs/R2.md. Tests load it switched on.
export const R2_IN_APP: boolean = false;

// After a "no" from the server (or a problem), don't ask again for this long.
export const R2_PAUSE_MS = 10 * 60 * 1000;
// A links request that takes longer than this is given up (the photos then load through Supabase).
export const LINKS_LIMIT_MS = 8_000;
// An upload to R2: the same patience as a Supabase upload (lib/timedFetch.ts) – 30 seconds plus 1 second for
// every 16 KB, at most 10 minutes.
const UPLOAD_BASE_MS = 30_000;
const UPLOAD_BYTES_PER_SECOND = 16 * 1024;
const UPLOAD_MAX_MS = 10 * 60_000;

let pausedUntil = 0;

// Is R2 worth asking right now? (lib/media.ts only makes a photo's small copy when it is.)
export function r2Ready(): boolean {
  return ready();
}

function ready(): boolean {
  if (!R2_IN_APP || Date.now() < pausedUntil) return false;
  // Older test doubles (and a misconfigured app) have no server functions: then there is nothing to ask.
  return typeof (supabase as { functions?: { invoke?: unknown } }).functions?.invoke === 'function';
}

function pause(): void {
  pausedUntil = Date.now() + R2_PAUSE_MS;
}

// For tests, and for a new login (the next person starts with a fresh question to the server).
export function forgetR2Pause(): void {
  pausedUntil = 0;
}

async function ask<T>(name: 'media-upload' | 'media-links', body: unknown, limitMs?: number): Promise<T | null> {
  try {
    const call = supabase.functions.invoke<T>(name, { body: body as Record<string, unknown> });
    const answer = limitMs
      ? await Promise.race([call, new Promise<null>((resolve) => setTimeout(() => resolve(null), limitMs))])
      : await call;
    if (!answer || answer.error || !answer.data) return null;
    return answer.data;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------
export type MediaLinks = { urls: Record<string, string>; small: Record<string, string> };

// Links for these files (and, for photos on R2, links to their small copies). `null` = ask Supabase instead.
// A file that is missing from the answer is one this login may not see.
export async function r2Links(paths: string[]): Promise<MediaLinks | null> {
  if (!ready() || paths.length === 0) return null;
  const all: MediaLinks = { urls: {}, small: {} };
  // The server takes 200 names at a time.
  for (let i = 0; i < paths.length; i += 200) {
    const answer = await ask<{ on?: boolean; urls?: Record<string, string>; small?: Record<string, string> }>(
      'media-links',
      { paths: paths.slice(i, i + 200) },
      LINKS_LIMIT_MS,
    );
    if (!answer || answer.on === false || !answer.urls) {
      pause();
      return null;
    }
    Object.assign(all.urls, answer.urls);
    Object.assign(all.small, answer.small ?? {});
  }
  return all;
}

// ---------------------------------------------------------------------------
// Uploads
// ---------------------------------------------------------------------------
export type SmallCopy = { bytes: ArrayBuffer; contentType: string };

export type R2Sent =
  // The file is on R2. Next, the Supabase "media" store gets a file under the same name: the whole file again
  // while `keepCopy` is on (the owner's "keep a copy" switch), otherwise only a small stand-in.
  | { state: 'sent'; keepCopy: boolean }
  // An earlier try already finished everything (R2 and Supabase). Nothing left to do.
  | { state: 'done' };

type UploadLink = { url: string; headers: Record<string, string> };
type BeginAnswer = {
  on?: boolean;
  keepCopy?: boolean;
  files?: { path: string; status: string; put?: UploadLink | null; small?: UploadLink | null }[];
};
type FinishAnswer = { on?: boolean; keepCopy?: boolean; files?: { path: string; status: string; small?: boolean }[] };

async function put(link: UploadLink, bytes: ArrayBuffer): Promise<number> {
  const limit = Math.min(UPLOAD_MAX_MS, UPLOAD_BASE_MS + Math.ceil(bytes.byteLength / UPLOAD_BYTES_PER_SECOND) * 1000);
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), limit);
  try {
    // The headers are part of the permission: R2 refuses the upload if one is missing or different.
    const answer = await fetch(link.url, { method: 'PUT', headers: link.headers, body: bytes, signal: stop.signal });
    return answer.status;
  } catch {
    return 0;
  } finally {
    clearTimeout(timer);
  }
}

// Sends one file (and a photo's small copy) to R2. `null` = it isn't on R2: send it to Supabase the old way.
// It never throws and never leaves anything half-visible: a file only counts once the server has looked at R2
// itself, and nobody can get a link to it until its stand-in is saved in Supabase (the caller's next step).
export async function r2Send(path: string, bytes: ArrayBuffer, contentType: string, small: SmallCopy | null): Promise<R2Sent | null> {
  if (!ready()) return null;
  const begin = await ask<BeginAnswer>('media-upload', {
    action: 'begin',
    files: [{
      path,
      type: contentType,
      // The link will only take a file of exactly this many bytes.
      size: bytes.byteLength,
      small: !!small,
      ...(small ? { smallType: small.contentType, smallSize: small.bytes.byteLength } : {}),
    }],
  });
  if (!begin || begin.on !== true) {
    pause();
    return null;
  }
  const file = begin.files?.find((item) => item.path === path);
  const keepCopy = begin.keepCopy !== false;
  if (!file) return null;
  if (file.status === 'done') return { state: 'done' };
  // Already on R2 from an earlier try: only the stand-in is still missing.
  if (file.status === 'ready') return { state: 'sent', keepCopy };
  if (file.status !== 'go' || !file.put) return null;

  const [main, smallStatus] = await Promise.all([
    put(file.put, bytes),
    small && file.small ? put(file.small, small.bytes) : Promise.resolve(0),
  ]);
  if (main < 200 || main >= 300) {
    // R2 clearly said no (a 4xx): something about this phone's upload doesn't fit, so don't keep trying R2 for
    // every file. No answer at all (0) or a server hiccup (5xx): just this file goes the old way.
    if (main >= 400 && main < 500) pause();
    return null;
  }
  const smallSent = smallStatus >= 200 && smallStatus < 300;
  const finish = await ask<FinishAnswer>('media-upload', { action: 'finish', files: [{ path, small: smallSent }] });
  const checked = finish?.files?.find((item) => item.path === path);
  if (!checked || checked.status !== 'ready') return null;
  return { state: 'sent', keepCopy };
}

// The few bytes saved in Supabase in place of a video, voice note or see-through layer that lives on R2.
export function standInNote(): ArrayBuffer {
  const text = 'This file is kept on Cloudflare R2.';
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  return bytes.buffer;
}
