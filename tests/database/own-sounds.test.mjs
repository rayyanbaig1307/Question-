// Your own sound 🔊 (20270211000000_own_sounds.sql): a sound file on a profile or a post, kept in its own private
// "sounds" store. Every check runs all migrations in a local, in-memory PostgreSQL (PGlite). Invented users only.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { asUser, createLocalDatabase, friend, seedUsers } from './local-db.mjs';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects restart identity;');
  users = await seedUsers(db, 4);
});

const OWNER = 0;
const FRIEND = 1;
const STRANGER = 2;
const rpc = (i, sql, args = []) => asUser(db, users[i], (tx) => tx.query(sql, args));
const outcome = (promise) => promise.then(() => 'ok', (error) => String(error.message));

// Uploads a sound into person i's own folder, the way the app does.
async function uploadSound(i, ending = 'mp3') {
  const path = `${users[i]}/${randomUUID()}.${ending}`;
  await rpc(i, "insert into storage.objects(bucket_id, name) values('sounds', $1)", [path]);
  return path;
}
async function post(i, extra = {}) {
  const photo = `${users[i]}/posts/${randomUUID()}.jpg`;
  await rpc(i, "insert into storage.objects(bucket_id,name) values('media',$1)", [photo]);
  const fields = { user_id: users[i], media_path: photo, ...extra };
  const keys = Object.keys(fields);
  return (await rpc(i, `insert into posts(${keys}) values(${keys.map((_, n) => `$${n + 1}`)}) returning *`, Object.values(fields))).rows[0];
}
// Can person i get this file? (Storage only hands out files the person can "see" in storage.objects.)
const canHear = async (i, path) => (await rpc(i, 'select count(*)::int as n from storage.objects where name = $1', [path])).rows[0].n === 1;

test('The sounds store is private, takes small sound files only, and nobody logged out sees anything', async () => {
  const bucket = (await db.query("select public, file_size_limit, allowed_mime_types from storage.buckets where id = 'sounds'")).rows[0];
  assert.equal(bucket.public, false);
  assert.equal(bucket.file_size_limit, 5242880);
  assert.ok(bucket.allowed_mime_types.every((type) => type.startsWith('audio/')));
  await uploadSound(OWNER);
  const visitor = await db.transaction(async (tx) => {
    await tx.exec("set local role anon; select set_config('request.jwt.claims', '{\"role\":\"anon\"}', true);");
    return (await tx.query("select count(*)::int as n from storage.objects where bucket_id = 'sounds'")).rows[0].n;
  });
  assert.equal(visitor, 0);
});

test('You upload only into your own folder, and delete only your own sounds', async () => {
  const mine = await uploadSound(OWNER);
  assert.match(
    await outcome(rpc(STRANGER, "insert into storage.objects(bucket_id, name) values('sounds', $1)", [`${users[OWNER]}/${randomUUID()}.mp3`])),
    /row-level security/,
  );
  await rpc(STRANGER, 'delete from storage.objects where name = $1', [mine]);
  assert.equal((await db.query('select count(*)::int as n from storage.objects where name = $1', [mine])).rows[0].n, 1);
  await rpc(OWNER, 'delete from storage.objects where name = $1', [mine]);
  assert.equal((await db.query('select count(*)::int as n from storage.objects where name = $1', [mine])).rows[0].n, 0);
});

test('100 sounds at most in one folder', async () => {
  await db.query(
    "insert into storage.objects(bucket_id, name) select 'sounds', $1 || '/' || gen_random_uuid() || '.mp3' from generate_series(1, 100)",
    [users[OWNER]],
  );
  assert.match(await outcome(uploadSound(OWNER)), /row-level security/);
  // Someone else's folder still has room.
  await uploadSound(FRIEND);
});

test('A sound nobody put on a profile or a post is only for its owner', async () => {
  const path = await uploadSound(OWNER);
  await friend(db, users[OWNER], users[FRIEND]);
  assert.equal(await canHear(OWNER, path), true);
  assert.equal(await canHear(FRIEND, path), false);
  assert.equal(await canHear(STRANGER, path), false);
});

test('A profile sound: a public account – anyone logged in; a private one – friends only; never a blocked person', async () => {
  // An adult's public account (an under-18 account starts private, and no birthday always counts as private – 20270216000000_teens_private_by_default.sql).
  await db.query("insert into age_checks(user_id, birthday, blocked) values ($1, current_date - interval '30 years', false)", [users[OWNER]]);
  const path = await uploadSound(OWNER);
  await rpc(OWNER, 'update profiles set sound_path = $1 where id = $2', [path, users[OWNER]]);
  await db.query('update profiles set is_private = false where id = $1', [users[OWNER]]);
  assert.equal(await canHear(STRANGER, path), true);

  await db.query('update profiles set is_private = true where id = $1', [users[OWNER]]);
  await friend(db, users[OWNER], users[FRIEND]);
  assert.equal(await canHear(FRIEND, path), true);
  assert.equal(await canHear(STRANGER, path), false);

  await db.query('update profiles set is_private = false where id = $1', [users[OWNER]]);
  await db.query('insert into blocks(blocker_id, blocked_id) values($1, $2)', [users[OWNER], users[STRANGER]]);
  assert.equal(await canHear(STRANGER, path), false);
});

test('A post sound: whoever may see the post may hear it, nobody else', async () => {
  await db.query('update profiles set is_private = true where id = $1', [users[OWNER]]);
  await friend(db, users[OWNER], users[FRIEND]);
  const path = await uploadSound(OWNER, 'm4a');
  const saved = await post(OWNER, { sound_path: path });
  assert.equal(saved.sound_path, path);
  assert.equal(await canHear(FRIEND, path), true);
  assert.equal(await canHear(STRANGER, path), false);

  // Only for close friends: a friend who isn't one can't hear it.
  const closePath = await uploadSound(OWNER);
  await post(OWNER, { sound_path: closePath, audience: 'close_friends' });
  assert.equal(await canHear(FRIEND, closePath), false);
});

test('The sound must be a file in your own folder, with a sound ending', async () => {
  const theirs = await uploadSound(FRIEND);
  assert.match(await outcome(post(OWNER, { sound_path: theirs })), /posts_sound_check/);
  assert.match(await outcome(rpc(OWNER, 'update profiles set sound_path = $1 where id = $2', [theirs, users[OWNER]])), /profiles_sound_check/);
  assert.match(await outcome(post(OWNER, { sound_path: `${users[OWNER]}/${randomUUID()}.exe` })), /posts_sound_check/);
  assert.match(await outcome(post(OWNER, { sound_path: 'https://example.com/a.mp3' })), /posts_sound_check/);
  for (const ending of ['mp3', 'm4a', 'aac', 'wav']) {
    assert.equal((await post(OWNER, { sound_path: await uploadSound(OWNER, ending) })).sound_path.endsWith(ending), true);
  }
});

test('Nobody can put a sound on someone else\'s profile', async () => {
  const path = await uploadSound(STRANGER);
  await rpc(STRANGER, 'update profiles set sound_path = $1 where id = $2', [path, users[OWNER]]);
  assert.equal((await db.query('select sound_path from profiles where id = $1', [users[OWNER]])).rows[0].sound_path, null);
});

test('Running the migration again changes nothing', async () => {
  const path = await uploadSound(OWNER);
  await rpc(OWNER, 'update profiles set sound_path = $1 where id = $2', [path, users[OWNER]]);
  await db.exec(readFileSync(new URL('../../supabase/migrations/20270211000000_own_sounds.sql', import.meta.url), 'utf8'));
  assert.equal((await db.query('select sound_path from profiles where id = $1', [users[OWNER]])).rows[0].sound_path, path);
  assert.equal(await canHear(OWNER, path), true);
});
