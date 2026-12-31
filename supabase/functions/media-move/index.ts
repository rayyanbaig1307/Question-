// Media move ☁️: the ONE-TIME copy of the photos, videos and voice notes that are already in the Supabase
// "media" store over to Cloudflare R2 (docs/R2.md, "Moving the old files").
//
// What it does, and what it never does:
//  * It COPIES. It never deletes or changes a file in Supabase – after the move every old file is in both places.
//  * {"action":"plan"} (the default) is a dry run: it only counts what would be copied. Nothing is written.
//  * {"action":"copy"} copies the next few files (10 unless "max" says otherwise, never more than 25 per call),
//    checks each copy on R2 (same size), and only then notes "this file is on R2". From that moment the app
//    gets its link for that file from R2. Calling it again carries on where it stopped; a file that failed is
//    simply tried again. "folder" limits it to one kind – start with {"folder":"posts"}.
//  * {"action":"undo"} takes the moved files off the "is on R2" list: the app goes straight back to the
//    Supabase copies. It deletes nothing anywhere.
//
// Who may call it: only someone with the cleanup secret from the Vault (the same "x-cleanup-key" the daily
// cleanup uses) – never the app. Deploy it with "Verify JWT" OFF, like cleanup-media.
// Every call writes one line per file to the function's log (Supabase → Edge Functions → media-move → Logs).
import { createClient } from 'npm:@supabase/supabase-js@2';

import { KEEP_FOREVER, r2Config, signedRequest } from '../_shared/r2.ts';

const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const FOLDERS = ['posts', 'stories', 'snaps', 'voice', 'keeps', 'group', 'public', 'mystery'];
const MOST_PER_CALL = 25;
// A file bigger than this is left where it is (nothing in the store is: the store takes 30 MB at most).
const BIGGEST = 60 * 1024 * 1024;

// The kind of file, from its ending, when Supabase didn't note one.
const KINDS: Record<string, string> = {
  jpg: 'image/jpeg', png: 'image/png', mp4: 'video/mp4', mov: 'video/quicktime', m4a: 'audio/mp4', webp: 'image/webp',
};

type Candidate = { name: string; bytes: number | null; mime: string | null };

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'Use POST' }, 405);
  try {
    const { data: keyOk, error: keyError } = await admin.rpc('media_cleanup_key_ok', { given: req.headers.get('x-cleanup-key') ?? '' });
    if (keyError) return json({ error: 'Could not check the key. Please retry.' }, 503);
    if (keyOk !== true) return json({ error: 'Not allowed' }, 401);

    let body: Record<string, unknown> = {};
    try {
      body = JSON.parse((await req.text()) || '{}') ?? {};
    } catch {
      return json({ error: 'Check the request and try again.' }, 400);
    }
    const action = body.action === undefined ? 'plan' : body.action;
    const folder = body.folder === undefined || body.folder === null ? null : body.folder;
    if (!['plan', 'copy', 'undo'].includes(action as string) || (folder !== null && !FOLDERS.includes(folder as string))) {
      return json({ error: 'Check the request and try again.' }, 400);
    }

    if (action === 'undo') {
      const { data, error } = await admin.rpc('r2_unregister_migrated');
      if (error) throw error;
      console.log(`Media move: undone for ${data} files (nothing was deleted)`);
      return json({ undone: data, deleted: 0 });
    }

    if (action === 'plan') {
      // Count everything that is left, page by page. Nothing is written.
      let files = 0;
      let bytes = 0;
      let after = '';
      for (;;) {
        const { data, error } = await admin.rpc('r2_migration_candidates', { after_name: after, max_files: 1000, folder });
        if (error) throw error;
        const page = (data ?? []) as Candidate[];
        files += page.length;
        for (const file of page) bytes += file.bytes ?? 0;
        if (page.length < 1000) break;
        after = page[page.length - 1].name;
      }
      return json({ dryRun: true, folder, filesLeft: files, megabytesLeft: Math.round(bytes / 1024 / 1024), r2Ready: !!r2Config((name) => Deno.env.get(name)) });
    }

    const config = r2Config((name) => Deno.env.get(name));
    if (!config) return json({ error: 'R2 is not set up yet (the four R2 secrets are missing).' }, 409);
    const max = Math.max(1, Math.min(MOST_PER_CALL, Math.floor(Number(body.max ?? 10)) || 10));
    // "after": skip past a file that keeps failing (the answer names the last file looked at).
    const after = typeof body.after === 'string' ? body.after : '';
    const { data, error } = await admin.rpc('r2_migration_candidates', { after_name: after, max_files: max, folder });
    if (error) throw error;
    const candidates = (data ?? []) as Candidate[];

    const copied: string[] = [];
    const failed: { name: string; why: string }[] = [];
    for (const file of candidates) {
      try {
        if ((file.bytes ?? 0) > BIGGEST) throw new Error('too big');
        const { data: blob, error: readError } = await admin.storage.from('media').download(file.name);
        if (readError || !blob) throw new Error('could not read it from Supabase');
        const bytes = await blob.arrayBuffer();
        if (bytes.byteLength === 0) throw new Error('empty file');
        if (file.bytes !== null && file.bytes !== bytes.byteLength) throw new Error('the download was cut short');
        const kind = file.mime && file.mime !== 'application/octet-stream' ? file.mime : (KINDS[file.name.slice(file.name.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream');
        const put = await signedRequest(config, 'PUT', file.name, fetch, new Date(), {
          body: bytes,
          headers: { 'content-type': kind, 'cache-control': KEEP_FOREVER },
        });
        if (!put.ok) throw new Error(`R2 answered ${put.status}`);
        // Look at the copy before it counts.
        const check = await signedRequest(config, 'HEAD', file.name);
        if (!check.ok || Number(check.headers.get('content-length')) !== bytes.byteLength) throw new Error('the copy on R2 is not the same size');
        copied.push(file.name);
        console.log(`Media move: copied ${file.name} (${bytes.byteLength} bytes)`);
      } catch (problem) {
        const why = problem instanceof Error ? problem.message : 'unknown problem';
        failed.push({ name: file.name, why });
        console.warn(`Media move: could NOT copy ${file.name}: ${why}`);
      }
    }
    let noted = 0;
    if (copied.length > 0) {
      // The moved files have no small copy (it is only made on the phone, for new photos).
      const { data: added, error: noteError } = await admin.rpc('r2_register_migrated', { names: copied, smalls: copied.map(() => false) });
      if (noteError) throw noteError;
      noted = added ?? 0;
    }
    return json({
      copied: copied.length,
      noted,
      failed,
      last: candidates.length ? candidates[candidates.length - 1].name : null,
      // Fewer than asked for = that was the last page.
      more: candidates.length === max,
      deletedFromSupabase: 0,
    });
  } catch (error) {
    console.warn('media-move could not finish', error instanceof Error ? error.message : 'unknown error');
    return json({ error: 'Could not finish. Nothing was deleted; call it again to carry on.' }, 503);
  }
});
