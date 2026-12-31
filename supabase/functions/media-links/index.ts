// Media links ☁️: gives a phone short-lived links to photos, videos and voice notes it is allowed to see.
// The app calls it from src/lib/r2.ts (in place of asking Supabase Storage for "signed URLs" itself).
//
// What one request does:
//  1. The body is {"paths":["<file name>", …]} – at most 200 names.
//  2. public.media_visible asks the database, WITH THE PERSON'S OWN LOGIN, which of those files they may see.
//     That is the very same rule Supabase Storage uses today (private.can_read_media, blocks, reports,
//     "looks deleted" – all of it). A file they may not see gets no link, exactly as before.
//  3. Files that are on Cloudflare R2 get a link to R2 (and, for photos, a link to the small copy for grids).
//     Every other file gets the usual Supabase link, made with the person's own login.
//  4. The links work for one hour and only for reading that one file.
//
// The R2 keys never leave this function. Until R2 is set up (docs/R2.md) it only answers {"on": false} and the
// app asks Supabase Storage itself, as before. Deploy it with "Verify JWT" ON.
import { createClient } from 'npm:@supabase/supabase-js@2';

import { r2Config, signedLink, smallKey } from '../_shared/r2.ts';

// The server key: the older "service_role" key, or the newer secret key list if that is all there is.
function serviceKey(): string {
  const old = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (old) return old;
  try {
    const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
    return typeof keys?.default === 'string' ? keys.default : '';
  } catch {
    return '';
  }
}

const admin = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey(), {
  auth: { persistSession: false, autoRefreshToken: false },
});

const MAX_BODY = 64 * 1024; // bytes
const MAX_PATHS = 200;
const LINK_SECONDS = 60 * 60;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);
  const login = req.headers.get('Authorization') ?? '';
  if (!/^Bearer \S+$/.test(login)) return json({ error: 'Please log in again.' }, 401);

  let paths: string[];
  try {
    const text = await req.text();
    if (text.length > MAX_BODY) return json({ error: 'That request is too large.' }, 413);
    const given = JSON.parse(text)?.paths;
    if (!Array.isArray(given) || given.length > MAX_PATHS || given.some((path) => typeof path !== 'string' || path.length > 200)) {
      return json({ error: 'Check the request and try again.' }, 400);
    }
    paths = [...new Set(given as string[])];
  } catch {
    return json({ error: 'Check the request and try again.' }, 400);
  }
  const config = r2Config((name) => Deno.env.get(name));
  // R2 isn't set up: the app asks Supabase Storage itself, exactly as before (one hop less).
  if (!config) return json({ on: false });
  if (paths.length === 0) return json({ on: true, urls: {}, small: {}, seconds: LINK_SECONDS });

  const asPerson = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY') ?? '', {
    global: { headers: { Authorization: login } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  try {
    const urls: Record<string, string> = {};
    const small: Record<string, string> = {};
    const { data: seen, error: seenError } = await asPerson.rpc('media_visible', { paths });
    if (seenError || !Array.isArray(seen)) return json({ error: 'Please log in again.' }, 401);
    const visible = seen as string[];
    const { data: found, error: foundError } = visible.length
      ? await admin.rpc('r2_lookup', { names: visible })
      : { data: [], error: null };
    if (foundError) throw foundError;
    const onR2 = new Map(((found ?? []) as { name: string; has_small: boolean }[]).map((row) => [row.name, row.has_small]));
    for (const path of visible) {
      if (!onR2.has(path)) continue;
      urls[path] = await signedLink(config, 'GET', path, LINK_SECONDS);
      if (onR2.get(path)) small[path] = await signedLink(config, 'GET', smallKey(path), LINK_SECONDS);
    }
    const onSupabase = visible.filter((path) => !onR2.has(path));

    if (onSupabase.length > 0) {
      // Storage checks each file against the person's own rights once more.
      const { data, error } = await asPerson.storage.from('media').createSignedUrls(onSupabase, LINK_SECONDS);
      if (error) throw error;
      for (const item of data ?? []) {
        if (item.path && item.signedUrl) urls[item.path] = item.signedUrl;
      }
    }
    return json({ on: true, urls, small, seconds: LINK_SECONDS });
  } catch (error) {
    console.warn('media-links could not finish', error instanceof Error ? error.message : 'unknown error');
    return json({ error: 'Photos aren\'t loading right now – try again in a bit.' }, 503);
  }
});
