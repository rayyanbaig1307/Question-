// Photos and videos on Cloudflare R2 ☁️ (20270303000000_r2_media.sql): the bookkeeping only – which file names are
// on R2, who may upload, who gets a link, and what the daily cleanup deletes. Every check runs all migrations in
// a local, in-memory PostgreSQL (PGlite). Invented users only; nothing here talks to Cloudflare.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asUser, createLocalDatabase, seedUsers } from './local-db.mjs';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects restart identity; truncate private.r2_files, private.r2_delete_queue restart identity;');
  users = await seedUsers(db, 3);
});

const OWNER = 0;
const STRANGER = 1;
const rpc = (i, sql, args = []) => asUser(db, users[i], (tx) => tx.query(sql, args));
const outcome = (promise) => promise.then(() => 'ok', (error) => String(error.message));
const begin = async (i, names) => Object.fromEntries((await rpc(i, 'select * from public.r2_begin_upload($1)', [names])).rows.map((row) => [row.name, row.status]));
const name = (i, folder = 'posts', ending = 'jpg') => `${users[i]}/${folder}/${randomUUID()}.${ending}`;
const standIn = (i, path) => rpc(i, "insert into storage.objects(bucket_id, name) values('media', $1)", [path]);
const finish = (path, small = false) => db.query('select public.r2_finish_upload($1, 1000, $2) as ok', [path, small]);
const registry = async (path) => (await db.query('select * from private.r2_files where object_name = $1', [path])).rows[0];
const queued = async () => (await db.query('select object_name, has_small from private.r2_delete_queue order by id')).rows;

test('You may start an upload only into your own folders, with a plain random file name', async () => {
  const mine = name(OWNER);
  const answers = await begin(OWNER, [
    mine,
    name(OWNER, 'stories', 'mp4'),
    name(OWNER, 'voice', 'm4a'),
    `mystery/${randomUUID()}.jpg`,
    name(STRANGER),                                  // somebody else's folder
    name(OWNER, 'blurs'),                            // the tiny previews stay in Supabase
    name(OWNER, 'elsewhere'),
    `${users[OWNER]}/posts/../../${randomUUID()}.jpg`,
    `${users[OWNER]}/posts/${randomUUID()}.exe`,
    `${users[OWNER]}/posts/${randomUUID()}.jpg.small`, // the small copy's own name can never be asked for
  ]);
  assert.deepEqual(Object.values(answers), ['go', 'go', 'go', 'go', 'no', 'no', 'no', 'no', 'no', 'no']);
  assert.equal((await registry(mine)).state, 'pending');
  assert.equal((await registry(mine)).owner_id, users[OWNER]);
});

test('Nobody logged out, and nobody without a profile, can start an upload', async () => {
  const visitor = db.transaction(async (tx) => {
    await tx.exec("set local role anon; select set_config('request.jwt.claims', '{\"role\":\"anon\"}', true);");
    return tx.query('select * from public.r2_begin_upload($1)', [[name(OWNER)]]);
  });
  assert.match(await outcome(visitor), /permission denied/);
  assert.match(await outcome(rpc(OWNER, 'select * from public.r2_begin_upload($1)', [Array.from({ length: 13 }, () => name(OWNER))])), /1 to 12/);
});

test('The app can never write the list itself or mark an upload as finished', async () => {
  const mine = name(OWNER);
  await begin(OWNER, [mine]);
  assert.match(await outcome(rpc(OWNER, 'select * from private.r2_files')), /permission denied/);
  assert.match(await outcome(rpc(OWNER, 'select public.r2_finish_upload($1, 1, false)', [mine])), /permission denied/);
  assert.match(await outcome(rpc(OWNER, 'select * from public.r2_lookup($1)', [[mine]])), /permission denied/);
  assert.match(await outcome(rpc(OWNER, 'select * from public.r2_claim_deletes(10)')), /permission denied/);
  assert.match(await outcome(rpc(OWNER, 'select public.r2_register_migrated($1, $2)', [[mine], [false]])), /permission denied/);
  assert.match(await outcome(rpc(OWNER, 'select public.r2_unregister_migrated()')), /permission denied/);
});

test('A name somebody else started, or that already has a file, cannot be taken over', async () => {
  const guess = `mystery/${randomUUID()}.jpg`;
  assert.deepEqual(await begin(OWNER, [guess]), { [guess]: 'go' });
  assert.deepEqual(await begin(STRANGER, [guess]), { [guess]: 'no' });
  // Only the person who started it is told it is theirs to finish.
  assert.deepEqual((await rpc(OWNER, 'select public.r2_my_pending($1) as name', [[guess]])).rows.map((row) => row.name), [guess]);
  assert.deepEqual((await rpc(STRANGER, 'select public.r2_my_pending($1) as name', [[guess]])).rows, []);

  const taken = `mystery/${randomUUID()}.jpg`;
  await standIn(STRANGER, taken);
  assert.deepEqual(await begin(OWNER, [taken]), { [taken]: 'no' });
});

test('Asking again tells the phone where an upload stands', async () => {
  const mine = name(OWNER);
  assert.deepEqual(await begin(OWNER, [mine]), { [mine]: 'go' });
  assert.deepEqual(await begin(OWNER, [mine]), { [mine]: 'go' });        // not uploaded yet: try again
  assert.equal((await finish(mine, true)).rows[0].ok, true);
  assert.equal((await finish(mine, true)).rows[0].ok, false);              // only once
  assert.deepEqual(await begin(OWNER, [mine]), { [mine]: 'ready' });     // on R2, stand-in missing
  await standIn(OWNER, mine);
  assert.deepEqual(await begin(OWNER, [mine]), { [mine]: 'done' });
  assert.deepEqual((await rpc(OWNER, 'select public.r2_my_pending($1) as name', [[mine]])).rows, []);
});

test('Too many unfinished uploads: the next ones go the old way', async () => {
  await db.query(
    "insert into private.r2_files(object_name, owner_id) select $1 || '/posts/' || gen_random_uuid() || '.jpg', $1::uuid from generate_series(1, 200)",
    [users[OWNER]],
  );
  const mine = name(OWNER);
  assert.deepEqual(await begin(OWNER, [mine]), { [mine]: 'busy' });
  const theirs = name(STRANGER);
  assert.deepEqual(await begin(STRANGER, [theirs]), { [theirs]: 'go' });
});

test('Only finished files count when links are handed out, and only files you may see', async () => {
  const shown = name(OWNER);
  const unfinished = name(OWNER);
  await begin(OWNER, [shown, unfinished]);
  await finish(shown, true);
  await standIn(OWNER, shown);
  await standIn(OWNER, unfinished);
  assert.deepEqual((await db.query('select * from public.r2_lookup($1)', [[shown, unfinished, 'nothing.jpg']])).rows, [{ name: shown, has_small: true }]);

  // A stand-in saved by somebody else under an R2 file's name never opens that file.
  const guess = `mystery/${randomUUID()}.jpg`;
  await begin(OWNER, [guess]);
  await finish(guess);
  assert.deepEqual((await db.query('select * from public.r2_lookup($1)', [[guess]])).rows, []); // no stand-in yet
  await standIn(STRANGER, guess);
  assert.deepEqual((await db.query('select * from public.r2_lookup($1)', [[guess]])).rows, []);

  // media_visible is the storage rule itself: the owner sees their own unused file, a stranger does not.
  const seenBy = async (i) => (await rpc(i, 'select public.media_visible($1) as name', [[shown, 'nothing.jpg']])).rows.map((row) => row.name);
  assert.deepEqual(await seenBy(OWNER), [shown]);
  assert.deepEqual(await seenBy(STRANGER), []);
});

test('A post on R2 is seen by exactly the people who could see it in Supabase', async () => {
  const photo = name(OWNER);
  await begin(OWNER, [photo]);
  await finish(photo);
  await standIn(OWNER, photo);
  await rpc(OWNER, "insert into posts(user_id, media_path, audience) values($1, $2, 'everyone')", [users[OWNER], photo]);
  const direct = async (i) => (await rpc(i, "select name from storage.objects where bucket_id = 'media' and name = $1", [photo])).rows.length;
  const viaLinks = async (i) => (await rpc(i, 'select public.media_visible($1) as name', [[photo]])).rows.length;
  for (const person of [OWNER, STRANGER, 2]) assert.equal(await viaLinks(person), await direct(person));
  // Blocked people lose it in both places at once.
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[OWNER], users[STRANGER]]);
  assert.equal(await direct(STRANGER), 0);
  assert.equal(await viaLinks(STRANGER), 0);
});

test('When the stand-in is really deleted, the R2 file goes on the delete list', async () => {
  const photo = name(OWNER);
  const plain = name(OWNER); // never on R2
  await begin(OWNER, [photo]);
  await finish(photo, true);
  await standIn(OWNER, photo);
  await standIn(OWNER, plain);
  await db.query("delete from storage.objects where name = any($1)", [[photo, plain]]); // the server's own delete
  assert.deepEqual(await queued(), [{ object_name: photo, has_small: true }]);
  assert.equal(await registry(photo), undefined);

  const claimed = (await db.query('select * from public.r2_claim_deletes(10)')).rows;
  assert.deepEqual(claimed.map((row) => [row.name, row.has_small]), [[photo, true]]);
  // Not marked done: handed out again next time.
  assert.equal((await db.query('select * from public.r2_claim_deletes(10)')).rows.length, 1);
  assert.equal((await db.query('select public.r2_deletes_done($1) as n', [claimed.map((row) => row.id)])).rows[0].n, 1);
  assert.deepEqual(await queued(), []);
});

test('An app delete only hides the file until the daily cleanup – the R2 file stays exactly as long', async () => {
  const photo = name(OWNER);
  await begin(OWNER, [photo]);
  await finish(photo);
  await standIn(OWNER, photo);
  await rpc(OWNER, 'delete from storage.objects where name = $1', [photo]);
  const stillThere = (await db.query('select count(*)::int as n from storage.objects where name = $1', [photo])).rows[0].n;
  // Whatever the storage rule decided (kept for the cleanup, or gone), R2 follows it.
  assert.equal((await queued()).length, stillThere === 1 ? 0 : 1);
  assert.equal(!!(await registry(photo)), stillThere === 1);
});

test('Uploads that were never finished are let go after a day, not before', async () => {
  const fresh = name(OWNER);
  const abandoned = name(OWNER);
  const wentToSupabase = name(OWNER);
  await begin(OWNER, [fresh, abandoned, wentToSupabase]);
  await standIn(OWNER, wentToSupabase); // R2 failed, so the whole file was uploaded the old way
  await db.query("update private.r2_files set created_at = now() - interval '2 days' where object_name = any($1)", [[abandoned, wentToSupabase]]);
  const claimed = (await db.query('select * from public.r2_claim_deletes(10)')).rows;
  assert.deepEqual(claimed.map((row) => row.name), [abandoned]);
  assert.ok(await registry(fresh));
  assert.equal(await registry(abandoned), undefined);
  assert.equal(await registry(wentToSupabase), undefined);
  // The file that lives in Supabase is not on the delete list.
  assert.deepEqual((await queued()).map((row) => row.object_name), [abandoned]);
});

test('The one-time move: lists what is left, takes only real files, and can be undone without deleting anything', async () => {
  const post = name(OWNER);
  const story = name(OWNER, 'stories', 'mp4');
  const blur = name(OWNER, 'blurs');
  const uploadedToR2 = name(OWNER);
  for (const path of [post, story, blur, uploadedToR2]) await standIn(OWNER, path);
  await db.query("insert into private.r2_files(object_name, owner_id, state) values($1, $2, 'ready')", [uploadedToR2, users[OWNER]]);

  const left = async (folder = null) => (await db.query('select name from public.r2_migration_candidates($1, 100, $2)', ['', folder])).rows.map((row) => row.name);
  assert.deepEqual(await left(), [post, story].sort());
  assert.deepEqual(await left('posts'), [post]);

  const added = (await db.query('select public.r2_register_migrated($1, $2) as n', [[post, 'not/a/real/file.jpg'], [true, false]])).rows[0].n;
  assert.equal(added, 1);
  assert.deepEqual(await left(), [story]);
  assert.deepEqual((await db.query('select * from public.r2_lookup($1)', [[post]])).rows, [{ name: post, has_small: true }]);
  assert.equal((await registry(post)).owner_id, users[OWNER]);
  // Running it again changes nothing.
  assert.equal((await db.query('select public.r2_register_migrated($1, $2) as n', [[post], [true]])).rows[0].n, 0);

  // Undo: only the moved ones leave the list; nothing is queued for deletion; the files in Supabase are untouched.
  assert.equal((await db.query('select public.r2_unregister_migrated() as n')).rows[0].n, 1);
  assert.deepEqual(await queued(), []);
  assert.ok(await registry(uploadedToR2));
  assert.equal((await db.query("select count(*)::int as n from storage.objects where bucket_id = 'media'")).rows[0].n, 4);
});
