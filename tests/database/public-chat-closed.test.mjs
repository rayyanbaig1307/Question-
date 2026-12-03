// The public chat (18+) is closed (supabase/migrations/20270119000000_public_chat_closed.sql; the owner, 3 Dec 2026:
// "remove and delete the public chat 18+"). The app has no public chat any more; these checks make sure the SERVER
// refuses it too, for phones that haven't got the app update – and that nothing that was posted is deleted or shown.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users.
// Nothing here talks to a live project.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { applyMigrationFile, asUser, createLocalDatabase, seedUsers } from './local-db.mjs';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects, net.sent restart identity;');
  users = await seedUsers(db, 4);
  // 0 and 1 are adults, 2 is 15, 3 has no birthday.
  await db.query("insert into age_checks(user_id, birthday, blocked) values ($1, (current_date - interval '30 years')::date, false), ($2, (current_date - interval '25 years')::date, false), ($3, (current_date - interval '15 years')::date, true)", [users[0], users[1], users[2]]);
});

const as = (i, sql, args = [], role = 'authenticated') => asUser(db, users[i], (tx) => tx.query(sql, args), role);
const outcome = (work) => work.then((result) => result, (error) => error);
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
// Something that was posted while the room was open (put in as the database owner, the way old rows are there).
async function oldPhoto(i) {
  const path = `${users[i]}/public/${randomUUID()}.jpg`;
  await db.query("insert into storage.objects(bucket_id, name) values ('media', $1)", [path]);
  await db.query('alter table public.public_photos disable trigger user');
  const { id } = (await db.query('insert into public.public_photos(sender_id, media_path) values ($1, $2) returning id', [users[i], path])).rows[0];
  await db.query('alter table public.public_photos enable trigger user');
  return { id, path };
}
async function oldMessage(i, body = 'hello room') {
  await db.query('alter table public.public_messages disable trigger user');
  const { id } = (await db.query("insert into public.public_messages(sender_id, kind, body) values ($1, 'text', $2) returning id", [users[i], body])).rows[0];
  await db.query('alter table public.public_messages enable trigger user');
  return id;
}

test('The app\'s question is answered "closed" for everyone – an adult, a 15-year-old and someone with no birthday', async () => {
  for (const i of [0, 1, 2, 3]) {
    assert.equal((await as(i, 'select public_chat_status() as s')).rows[0].s, 'closed');
    assert.equal((await one('select private.in_public_chat($1) as inside', [users[i]])).inside, false);
  }
});

test('Nobody can see what was posted: the room shows nothing to anyone, and nobody else can open a photo\'s file', async () => {
  const photo = await oldPhoto(0);
  await oldMessage(0);
  for (const i of [0, 1, 2, 3]) {
    assert.equal((await as(i, 'select count(*)::int as n from public_photos')).rows[0].n, 0, `photos, user ${i}`);
    assert.equal((await as(i, 'select count(*)::int as n from public_messages')).rows[0].n, 0, `messages, user ${i}`);
    // The photo's file can't be opened by anyone else. (The person who posted it still owns their own file, like
    // every file in their folder; the app has no screen that shows it.)
    assert.equal((await as(i, 'select private.can_read_media($1) as ok', [photo.path])).rows[0].ok, i === 0, `file, user ${i}`);
  }
});

test('Nobody can post: a photo, a message or a sticker from an adult is refused', async () => {
  const path = `${users[0]}/public/${randomUUID()}.jpg`;
  await db.query("insert into storage.objects(bucket_id, name) values ('media', $1)", [path]);
  assert.ok((await outcome(as(0, 'insert into public_photos(media_path) values ($1)', [path]))) instanceof Error);
  assert.ok((await outcome(as(0, "insert into public_messages(kind, body) values ('text', 'hi')"))) instanceof Error);
  assert.ok((await outcome(as(0, "insert into public_messages(kind, sticker) values ('sticker', 'googly-eyes')"))) instanceof Error);
  assert.equal((await one('select count(*)::int as n from public_photos')).n, 0);
  assert.equal((await one('select count(*)::int as n from public_messages')).n, 0);
});

test('Nothing in the closed room can be reported any more (there is nothing to see)', async () => {
  const photo = await oldPhoto(0);
  const message = await oldMessage(0);
  for (const [type, id] of [['public_photo', photo.id], ['public_message', message]]) {
    const result = await outcome(as(1, "insert into reports(reporter_id, content_type, content_id, reason) values ($1, $2, $3, 'spam')", [users[1], type, id]));
    assert.ok(result instanceof Error, type);
  }
  assert.equal((await one("select count(*)::int as n from reports where content_type in ('public_photo', 'public_message')")).n, 0);
});

test('Nothing is deleted: what was posted stays stored, and goes with its sender\'s account as before', async () => {
  const photo = await oldPhoto(0);
  await oldMessage(0);
  await oldMessage(1);
  assert.equal((await one('select count(*)::int as n from public_photos')).n, 1);
  assert.equal((await one('select count(*)::int as n from public_messages')).n, 2);
  assert.equal((await one("select count(*)::int as n from storage.objects where name = $1", [photo.path])).n, 1);
  await db.query('delete from auth.users where id = $1', [users[0]]);
  assert.equal((await one('select count(*)::int as n from public_photos')).n, 0);
  assert.equal((await one('select count(*)::int as n from public_messages')).n, 1);
});

test('The other 18+ rule is untouched: hit ups still go by the saved birthday', async () => {
  assert.equal((await one('select private.age_group($1) as g', [users[0]])).g, 'adult');
  assert.equal((await one('select private.age_group($1) as g', [users[2]])).g, 'teen');
  assert.equal((await as(2, 'select hit_up_status($1) as s', [users[0]])).rows[0].s, 'under_18');
  assert.equal((await as(3, 'select hit_up_status($1) as s', [users[0]])).rows[0].s, 'no_birthday');
  assert.notEqual((await as(0, 'select hit_up_status($1) as s', [users[1]])).rows[0].s, 'under_18');
});

test('Running the old public chat files again opens it, and this file closes it again', async () => {
  await applyMigrationFile(db, '20261225000000_public_chat.sql');
  assert.equal((await as(0, 'select public_chat_status() as s')).rows[0].s, 'ok');
  assert.equal((await one('select private.in_public_chat($1) as inside', [users[0]])).inside, true);
  await applyMigrationFile(db, '20270119000000_public_chat_closed.sql');
  assert.equal((await as(0, 'select public_chat_status() as s')).rows[0].s, 'closed');
  assert.equal((await one('select private.in_public_chat($1) as inside', [users[0]])).inside, false);
});
