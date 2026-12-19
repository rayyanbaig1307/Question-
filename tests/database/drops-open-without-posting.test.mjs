// You don't have to post to see drops any more (supabase/migrations/20270120000000_drops_open_without_posting.sql;
// the owner, 3 Dec 2026: "a bunch of people don't want to post, they just want to view other people's things").
// Before: a friend's drop stayed blurry until you had posted your own ("give a peek to get a peek"), and a Group
// Peek group's drops waited for the whole group. Now every drop you may see is open. WHO may see a drop is unchanged.
// Runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users. No live project.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { applyMigrationFile, asUser, createLocalDatabase, friend, seedUsers } from './local-db.mjs';

const MIGRATION = '20270120000000_drops_open_without_posting.sql';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects, net.sent restart identity;');
  users = await seedUsers(db, 6);
});

const rpc = (i, sql, args = []) => asUser(db, users[i], (tx) => tx.query(sql, args));
async function daysAgo(n) {
  return (await db.query("select ((now() at time zone 'utc')::date - $1::int)::text as d", [n])).rows[0].d;
}
// A drop post for `day`, written straight into the table (the app can only post today's drop).
async function drop(i, day, { audience = 'everyone' } = {}) {
  const media = `${users[i]}/posts/${randomUUID()}.jpg`;
  const blur = `${users[i]}/blurs/${randomUUID()}.jpg`;
  await db.exec('set session_replication_role = replica');
  try {
    const { rows } = await db.query(
      `insert into posts(user_id, media_path, blur_path, drop_day, drop_offset_minutes, drop_late_seconds, audience)
       values ($1, $2, $3, $4, 0, 0, $5) returning id`,
      [users[i], media, blur, day, audience]);
    return { id: rows[0].id, media, blur };
  } finally {
    await db.exec('set session_replication_role = origin');
  }
}
// Could this person download the file? (Asked like the storage rule does, as them.)
const canOpen = (i, file) => db.transaction(async (tx) => {
  await tx.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', 'authenticated', true)", [users[i]]);
  return (await tx.query('select private.can_read_media($1) as ok', [file])).rows[0].ok;
});
const groupHold = async (i, postId) =>
  (await rpc(i, 'select public.group_hold(p) as held from posts p where p.id = $1', [postId])).rows[0].held;

test('Someone who has never posted a drop can open a friend\'s drops – today\'s and old ones', async () => {
  // An adult's public account (an under-18 account starts private, and no birthday always counts as private – 20270216000000_teens_private_by_default.sql).
  await db.query("insert into age_checks(user_id, birthday, blocked) values ($1, current_date - interval '30 years', false)", [users[2]]);
  await friend(db, users[0], users[1]);
  const today = await drop(0, await daysAgo(0));
  const older = await drop(0, await daysAgo(5));
  for (const post of [today, older]) {
    assert.equal(await canOpen(1, post.media), true);
    assert.equal(await canOpen(1, post.blur), true);
  }
  // A public account's drop (not a friend – Home's "everyone" part) too.
  const strangers = await drop(2, await daysAgo(1));
  assert.equal(await canOpen(1, strangers.media), true);
  // Nobody logged in sees nothing, as before.
  assert.equal((await db.query('select private.drop_open_for(null, current_date) as open')).rows[0].open, false);
});

test('Who may see a drop at all is unchanged: private accounts, close friends and blocks still win', async () => {
  for (const i of [1, 2]) await friend(db, users[0], users[i]);
  // A private account's drop: friends yes, strangers no.
  await db.query('update profiles set is_private = true where id = $1', [users[0]]);
  const privateDrop = await drop(0, await daysAgo(0));
  assert.equal(await canOpen(1, privateDrop.media), true);
  assert.equal(await canOpen(3, privateDrop.media), false, 'a stranger');
  // Close friends only: only the close friend.
  await db.query('insert into close_friends(owner, friend) values ($1, $2)', [users[0], users[1]]);
  const closeDrop = await drop(0, await daysAgo(1), { audience: 'close_friends' });
  assert.equal(await canOpen(1, closeDrop.media), true);
  assert.equal(await canOpen(2, closeDrop.media), false, 'a friend who is not a close friend');
  // Blocked: nothing.
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[0], users[2]]);
  assert.equal(await canOpen(2, privateDrop.media), false, 'blocked');
});

test('Group Peek no longer waits for the whole group: one person who never posts keeps nobody waiting', async () => {
  for (const i of [1, 2]) await friend(db, users[0], users[i]);
  await rpc(0, "select create_peek_group('QA drop group', $1::uuid[], current_date)", [[users[1], users[2]]]);
  await db.query('update peek_group_members set joined_day = current_date - 30');
  const friendsToday = await drop(0, await daysAgo(0));
  // users[1] and users[2] have not posted today's drop.
  for (const viewer of [1, 2]) {
    assert.equal(await groupHold(viewer, friendsToday.id), false);
    assert.equal(await canOpen(viewer, friendsToday.media), true);
  }
});

test('Who Peeked counts a reveal from someone who has not posted (the drop was open for them)', async () => {
  await friend(db, users[0], users[1]);
  const friendsDrop = await drop(0, await daysAgo(0));
  await rpc(1, 'select mark_drop_seen($1, true)', [friendsDrop.id]);
  const { rows } = await db.query('select viewer_id, revealed from drop_views where post_id = $1', [friendsDrop.id]);
  assert.deepEqual(rows.map((r) => [r.viewer_id, r.revealed]), [[users[1], true]]);
});

test('The app can\'t call the two rules itself, and nothing was deleted or added', async () => {
  const outcome = (work) => work.then(() => 'ok', (error) => error.message);
  assert.match(await outcome(rpc(0, 'select private.drop_open_for($1, current_date)', [users[0]])), /permission denied/);
  for (const table of ['posts', 'drop_views', 'peek_groups', 'peek_group_members']) {
    assert.ok((await db.query('select to_regclass($1) as t', [`public.${table}`])).rows[0].t, table);
  }
});

test('Running the old file again brings "post to see" back, and this file opens it again', async () => {
  await friend(db, users[0], users[1]);
  const today = await drop(0, await daysAgo(0));
  await applyMigrationFile(db, '20261228000000_drop_unlock.sql');
  assert.equal(await canOpen(1, today.media), false, 'locked again for someone who has not posted');
  assert.equal(await canOpen(1, today.blur), true);
  await applyMigrationFile(db, MIGRATION);
  assert.equal(await canOpen(1, today.media), true);
});
