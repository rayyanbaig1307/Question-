// 📍 Geotags on posts (supabase/migrations/20270207000000_post_places.sql, the owner 14 Dec 2026): a place under
// the poster's name. Only the words are saved; the server refuses addresses, schools, playgrounds and hospitals,
// gives under-18s (and people with no birthday) the area only, and runs the word filter.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users.
// Nothing here talks to a live project.
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { asUser, createLocalDatabase, seedUsers, wordFilterOn } from './local-db.mjs';

let db;
let users;
before(async () => { db = await createLocalDatabase(); await wordFilterOn(db); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects, net.sent restart identity;');
  users = await seedUsers(db, 3);
  // 0: an adult, 1: a teen, 2: no birthday saved.
  await db.query(
    `insert into public.age_checks(user_id, birthday, blocked) values
       ($1, (current_date - interval '25 years')::date, false),
       ($2, (current_date - interval '15 years')::date, true)`,
    [users[0], users[1]],
  );
});

const as = (i, sql, args = []) => asUser(db, users[i], (tx) => tx.query(sql, args));
const outcome = (work) => work.then(() => 'ok', (error) => error.message);
const post = async (i, place) =>
  (await as(i, 'insert into public.posts (user_id, media_path, place) values ($1, $2, $3) returning id, place',
    [users[i], `${users[i]}/posts/${randomUUID()}.jpg`, place])).rows[0];
const setPlace = (i, id, place) => as(i, 'update public.posts set place = $2 where id = $1', [id, place]);

test('an adult can show the area or a place, and change or remove it later', async () => {
  assert.equal((await post(0, 'Milton')).place, 'Milton');
  const p = await post(0, 'Kelso Beach · Milton');
  assert.equal(p.place, 'Kelso Beach · Milton');
  await setPlace(0, p.id, 'Toronto');
  await setPlace(0, p.id, null);
  assert.equal((await as(0, 'select place from public.posts where id = $1', [p.id])).rows[0].place, null);
  assert.equal((await post(0, null)).place, null, 'a post without a place, as before');
});

test('addresses, schools, playgrounds and hospitals are never shown', async () => {
  for (const place of ['12 Main St · Milton', 'Apt 4 · Milton', 'Milton Elementary School', 'Sunny Playground · Milton', 'Milton Hospital']) {
    assert.match(await outcome(post(0, place)), /can't be shown/, place);
  }
  const p = await post(0, 'Milton');
  assert.match(await outcome(setPlace(0, p.id, '45 Elm Street')), /can't be shown/);
});

test('under 18, or no birthday saved: only the area', async () => {
  for (const i of [1, 2]) {
    assert.equal((await post(i, 'Milton')).place, 'Milton');
    assert.match(await outcome(post(i, 'Kelso Beach · Milton')), /Only the area/);
    const p = await post(i, 'Milton');
    assert.match(await outcome(setPlace(i, p.id, 'Kelso Beach · Milton')), /Only the area/);
  }
});

test('one tidy line of at most 80 characters, and the word filter', async () => {
  for (const place of ['', ' Milton', 'Milton ', 'x'.repeat(81), 'Mil\nton']) {
    assert.notEqual(await outcome(post(0, place)), 'ok', JSON.stringify(place));
  }
  assert.notEqual(await outcome(post(0, 'Fuck Town')), 'ok');
});

test('someone else can never change your place', async () => {
  const p = await post(0, 'Milton');
  await setPlace(1, p.id, 'Toronto');
  assert.equal((await as(0, 'select place from public.posts where id = $1', [p.id])).rows[0].place, 'Milton');
});
