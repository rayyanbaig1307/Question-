// Media upload ☁️: gives a phone short-lived permission to upload ONE photo, video or voice note straight to the
// private Cloudflare R2 store, and afterwards checks that the file really arrived. The app calls it from
// src/lib/r2.ts. The R2 keys never leave this function – the phone only ever gets a link that works for one
// file name, for 15 minutes, for an upload and nothing else.
//
// The database decides who may upload what (public.r2_begin_upload in
// supabase/migrations/20270303000000_r2_media.sql): only into your own folders, only brand-new file names.
// It is asked with the person's OWN login, so this function never has to trust what a request says about who
// is asking.
//
// ---------------------------------------------------------------------------------------------------------
// Owner's setup steps: docs/R2.md has them click by click. In short:
//  1. Apply the migration 20270303000000_r2_media.sql.
//  2. Supabase → Edge Functions → Secrets: R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY,
//     R2_BUCKET_NAME. Type them only on Supabase's own page – never into a chat or a file.
//  3. Deploy media-upload and media-links (leave "Verify JWT" ON) and the new cleanup-media.
//  4. The switch: the secret R2_UPLOADS = on. Anything else (or no secret) means "off": the app then sends
//     every file to Supabase Storage exactly as before. Flip it back to off at any time.
//  5. R2_KEEP_COPY: while it is anything but "off", the phone ALSO keeps sending the whole file to Supabase
//     (so nothing depends on R2 yet and older app versions see everything). Set it to off once you trust R2.
// ---------------------------------------------------------------------------------------------------------
//
// One request is {"action":"begin","files":[{"path":"…","type":"image/jpeg","size":250000,"small":true,"smallSize":20000}]}
// (the link then works for a file of EXACTLY that many bytes and no other) and then, after
// the phone has uploaded, {"action":"finish","files":[{"path":"…","small":true}]}.
import { createClient } from 'npm:@supabase/supabase-js@2';

import { KEEP_FOREVER, r2Config, signedLink, signedRequest, smallKey } from '../_shared/r2.ts';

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

const MAX_BODY = 16 * 1024; // bytes
const MAX_FILES = 12;
const LINK_SECONDS = 15 * 60; // an upload must START within 15 minutes
const MB = 1024 * 1024;
// The most a file may weigh, by its ending. Videos: the same 30 MB the Supabase store takes.
const LIMITS: Record<string, { most: number; types: string[] }> = {
  jpg: { most: 12 * MB, types: ['image/jpeg', 'image/webp'] },
  png: { most: 12 * MB, types: ['image/png'] },
  mp4: { most: 30 * MB, types: ['video/mp4'] },
  mov: { most: 30 * MB, types: ['video/quicktime'] },
  m4a: { most: 10 * MB, types: ['audio/mp4', 'audio/m4a', 'audio/x-m4a', 'audio/aac'] },
};
const SMALL_MOST = 400 * 1024;
const SMALL_TYPES = ['image/webp', 'image/jpeg'];

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const ending = (path: string) => path.slice(path.lastIndexOf('.') + 1).toLowerCase();

type Asked = { path: string; type: string; size: number; small: boolean; smallType: string; smallSize: number };

function readFiles(value: unknown): Asked[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_FILES) return null;
  const files: Asked[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object') return null;
    const { path, type, size, small, smallType, smallSize } = item as Record<string, unknown>;
    if (typeof path !== 'string' || path.length > 200) return null;
    files.push({
      path,
      type: typeof type === 'string' ? type : '',
      size: Number.isInteger(size) ? (size as number) : 0,
      small: small === true,
      smallType: typeof smallType === 'string' ? smallType : 'image/webp',
      smallSize: Number.isInteger(smallSize) ? (smallSize as number) : 0,
    });
  }
  return new Set(files.map((file) => file.path)).size === files.length ? files : null;
}

// How big the file on R2 is, or null when it isn't there.
async function sizeOnR2(config: NonNullable<ReturnType<typeof r2Config>>, key: string): Promise<number | null> {
  const answer = await signedRequest(config, 'HEAD', key);
  if (answer.status === 404) return null;
  if (!answer.ok) throw new Error(`R2 answered ${answer.status}`);
  const size = Number(answer.headers.get('content-length'));
  return Number.isFinite(size) ? size : null;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);
  const login = req.headers.get('Authorization') ?? '';
  if (!/^Bearer \S+$/.test(login)) return json({ error: 'Please log in again.' }, 401);

  const config = r2Config((name) => Deno.env.get(name));
  // Not set up, or switched off: the app sends the file to Supabase Storage the old way.
  if (!config || (Deno.env.get('R2_UPLOADS') ?? '').trim().toLowerCase() !== 'on') return json({ on: false });

  let body: Record<string, unknown>;
  try {
    const text = await req.text();
    if (text.length > MAX_BODY) return json({ error: 'That request is too large.' }, 413);
    body = JSON.parse(text);
  } catch {
    return json({ error: 'Check the request and try again.' }, 400);
  }
  const files = readFiles(body?.files);
  if (!files || (body.action !== 'begin' && body.action !== 'finish')) return json({ error: 'Check the request and try again.' }, 400);

  // The same person's own login, for the questions only they may ask the database.
  const asPerson = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY') ?? '', {
    global: { headers: { Authorization: login } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const keepCopy = (Deno.env.get('R2_KEEP_COPY') ?? '').trim().toLowerCase() !== 'off';

  try {
    if (body.action === 'begin') {
      for (const file of files) {
        const rule = LIMITS[ending(file.path)];
        if (!rule || !rule.types.includes(file.type) || (file.small && !SMALL_TYPES.includes(file.smallType))) {
          return json({ error: 'That kind of file can\'t be sent.' }, 400);
        }
        if (file.size <= 0 || file.size > rule.most || (file.small && (file.smallSize <= 0 || file.smallSize > SMALL_MOST))) {
          return json({ error: 'That file is too big to send.' }, 400);
        }
      }
      const { data, error } = await asPerson.rpc('r2_begin_upload', { names: files.map((file) => file.path) });
      if (error || !Array.isArray(data)) return json({ error: 'Please log in again.' }, 401);
      const status = new Map((data as { name: string; status: string }[]).map((row) => [row.name, row.status]));
      const answer = [];
      for (const file of files) {
        const state = status.get(file.path) ?? 'no';
        if (state !== 'go') {
          answer.push({ path: file.path, status: state });
          continue;
        }
        // The link is tied to the kind of file AND to its exact size in bytes ("content-length"): R2 refuses anything
        // else, so a link can't be used to put a bigger or different-sized file there, now or later. The phone
        // sends the two headers below itself; the size is added by the phone's own networking.
        const headers = { 'content-type': file.type, 'cache-control': KEEP_FOREVER };
        const smallHeaders = { 'content-type': file.smallType, 'cache-control': KEEP_FOREVER };
        answer.push({
          path: file.path,
          status: 'go',
          put: { url: await signedLink(config, 'PUT', file.path, LINK_SECONDS, { ...headers, 'content-length': String(file.size) }), headers },
          small: file.small
            ? { url: await signedLink(config, 'PUT', smallKey(file.path), LINK_SECONDS, { ...smallHeaders, 'content-length': String(file.smallSize) }), headers: smallHeaders }
            : null,
        });
      }
      return json({ on: true, keepCopy, files: answer });
    }

    // finish: look at R2 ourselves before anything counts as uploaded.
    const { data: mine, error: mineError } = await asPerson.rpc('r2_my_pending', { names: files.map((file) => file.path) });
    if (mineError || !Array.isArray(mine)) return json({ error: 'Please log in again.' }, 401);
    const pending = new Set(mine as string[]);
    const answer = [];
    for (const file of files) {
      if (!pending.has(file.path)) {
        // Not an unfinished upload of this person (or an earlier "finish" already went through): the app asks
        // "begin" again, which tells it where things stand.
        answer.push({ path: file.path, status: 'unknown' });
        continue;
      }
      const rule = LIMITS[ending(file.path)];
      const size = await sizeOnR2(config, file.path);
      if (size === null) {
        answer.push({ path: file.path, status: 'missing' });
        continue;
      }
      if (!rule || size <= 0 || size > rule.most) {
        // Too big (or empty): it is taken off R2 again and never counts.
        await signedRequest(config, 'DELETE', file.path);
        if (file.small) await signedRequest(config, 'DELETE', smallKey(file.path));
        answer.push({ path: file.path, status: 'too_big' });
        continue;
      }
      let hasSmall = false;
      if (file.small) {
        const smallSize = await sizeOnR2(config, smallKey(file.path));
        if (smallSize !== null && smallSize > 0 && smallSize <= SMALL_MOST) hasSmall = true;
        else if (smallSize !== null) await signedRequest(config, 'DELETE', smallKey(file.path));
      }
      const { error } = await admin.rpc('r2_finish_upload', { object_name: file.path, bytes: size, has_small: hasSmall });
      if (error) throw error;
      answer.push({ path: file.path, status: 'ready', small: hasSmall });
    }
    return json({ on: true, keepCopy, files: answer });
  } catch (error) {
    // Never the keys or a link: only that it failed.
    console.warn('media-upload could not finish', error instanceof Error ? error.message : 'unknown error');
    return json({ error: 'Uploads aren\'t working right now – try again in a bit.' }, 503);
  }
});
