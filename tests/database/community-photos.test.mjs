// 👥📷 Communities, part 2 (supabase/migrations/20270208000000_community_photos.sql, the owner 14 Dec 2026): photos on
// posts (18 and over), replies to replies, the community's own picture, and adding friends. Local PGlite only.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { asUser, createLocalDatabase, seedUsers } from './local-db.mjs';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects, net.sent restart identity;');
  users = await seedUsers(db, 5);
  // 0, 1, 3, 4: adults. 2: under 18.
  await db.query(
    `insert into public.age_checks(user_id, birthday, blocked) values
       ($1, (current_date - interval '30 years')::date, false), ($2, (current_date - interval '25 years')::date, false),
       ($3, (current_date - interval '15 years')::date, true), ($4, (current_date - interval '40 years')::date, false),
       ($5, (current_date - interval '22 years')::date, false)`,
    users,
  );
});

const as = (i, sql, args = []) => asUser(db, users[i], (tx) => tx.query(sql, args));
const outcome = (work) => work.then(() => 'ok', (error) => error.message);
const pic = (i, name = 'a.jpg') => `${users[i]}/${name}`;
const create = async (i, handle = 'gymrats') =>
  (await as(i, 'select create_community($1, $2, $3, $4, $5) as id', ['Gym rats', handle, 'Lifting together', 'fitness', users[i]])).rows[0].id;
const join = (i, c) => as(i, 'select join_community($1, $2)', [c, users[i]]);
const post = async (i, c, body, photo = null, replyTo = null) =>
  (await as(i, 'select post_in_community($1, $2, $3, $4, $5) as id', [c, body, replyTo, photo, users[i]])).rows[0].id;
const befriend = (a, b) =>
  db.query("insert into friendships(requester_id, addressee_id, status) values ($1, $2, 'accepted')", [users[a], users[b]]);
const add = (i, c, person) => as(i, 'select add_to_community($1, $2, $3)', [c, users[person], users[i]]);
const setPhoto = (i, c, photo) => as(i, 'select set_community_photo($1, $2, $3)', [c, photo, users[i]]);
const members = async (c) => (await db.query('select user_id from community_members where community_id = $1', [c])).rows.map((r) => users.indexOf(r.user_id)).sort();
const queued = async () => (await db.query('select object_name from private.avatar_deferred_deletions order by 1')).rows.map((r) => r.object_name);

test('A post can have a photo (with or without words); only your own picture, and only 18 and over', async () => {
  const c = await create(0);
  await join(2, c);
  const p = await post(0, c, '', pic(0));
  assert.deepEqual((await db.query('select body, photo_path from community_posts where id = $1', [p])).rows[0], { body: '', photo_path: pic(0) });
  await post(0, c, 'Leg day', pic(0, 'b.jpg'));
  assert.match(await outcome(post(0, c, '   ')), /Write something first/);
  assert.match(await outcome(post(0, c, 'hi', pic(1))), /isn't yours/);
  assert.match(await outcome(post(0, c, 'hi', '../../etc/passwd')), /isn't yours/);
  assert.match(await outcome(post(2, c, 'me too', pic(2))), /18 and over/);
  assert.equal(await outcome(post(2, c, 'words are fine')), 'ok');
  // The first version (words only) still works.
  assert.equal(await outcome(as(0, 'select post_in_community($1, $2, $3, $4)', [c, 'old app', null, users[0]])), 'ok');
  // Nobody writes the table directly.
  assert.notEqual(await outcome(as(0, 'update community_posts set photo_path = $1 where id = $2', [pic(0, 'c.jpg'), p])), 'ok');
});

test('Replies to replies, in the same community only', async () => {
  const c = await create(0);
  const other = await create(1, 'runners');
  await join(1, c);
  const p = await post(0, c, 'PR today');
  const r = await post(1, c, 'Nice!', null, p);
  const rr = await post(0, c, 'Thanks 💪', null, r);
  const counts = Object.fromEntries((await db.query('select id, reply_count from community_posts')).rows.map((x) => [x.id, x.reply_count]));
  assert.equal(counts[p], 1);
  assert.equal(counts[r], 1);
  assert.equal(counts[rr], 0);
  assert.match(await outcome(post(1, other, 'wrong place', null, r)), /That post is gone/);
  // Deleting a post takes its replies and their replies with it.
  await as(0, 'select delete_community_post($1, $2)', [p, users[0]]);
  assert.equal((await db.query('select count(*)::int as n from community_posts where community_id = $1', [c])).rows[0].n, 0);
});

test('The community picture: owner and mods only, their own upload; the old one goes to the cleanup', async () => {
  const c = await create(0);
  await join(1, c);
  await join(3, c);
  await as(0, 'select set_community_role($1, $2, $3, $4)', [c, users[1], 'mod', users[0]]);
  await setPhoto(0, c, pic(0));
  assert.equal((await db.query('select photo_path from communities where id = $1', [c])).rows[0].photo_path, pic(0));
  assert.match(await outcome(setPhoto(3, c, pic(3))), /Only the owner and mods/);
  assert.match(await outcome(setPhoto(1, c, pic(0, 'x.jpg'))), /isn't yours/);
  await setPhoto(1, c, pic(1));
  assert.deepEqual(await queued(), [pic(0)]);
  await setPhoto(1, c, null);
  assert.deepEqual(await queued(), [pic(0), pic(1)]);
  // A deleted post's photo goes too – but never a picture still in use somewhere else.
  const p = await post(3, c, '', pic(3));
  await db.query('update profiles set avatar_path = $1 where id = $2', [pic(3), users[3]]);
  await as(3, 'select delete_community_post($1, $2)', [p, users[3]]);
  assert.deepEqual(await queued(), [pic(0), pic(1)]);
});

test('Adding people: owner and mods add their own friends; removed people can be added back', async () => {
  const c = await create(0);
  await befriend(0, 1);
  await befriend(0, 2);
  await add(0, c, 1);
  await add(0, c, 2);
  assert.deepEqual(await members(c), [0, 1, 2]);
  assert.match(await outcome(add(0, c, 3)), /only add your friends/);
  assert.match(await outcome(add(1, c, 0)), /Only the owner and mods/);
  // A mod adds their friends.
  await as(0, 'select set_community_role($1, $2, $3, $4)', [c, users[1], 'mod', users[0]]);
  await befriend(4, 1);
  await add(1, c, 4);
  assert.deepEqual(await members(c), [0, 1, 2, 4]);
  // Removed (so they can't join by themselves) – adding them back lets them in.
  await as(0, 'select remove_from_community($1, $2, $3)', [c, users[4], users[0]]);
  assert.match(await outcome(join(4, c)), /can't join/);
  await add(1, c, 4);
  assert.deepEqual(await members(c), [0, 1, 2, 4]);
  // They can always leave.
  assert.equal(await outcome(as(2, 'select leave_community($1, $2)', [c, users[2]])), 'ok');
});
