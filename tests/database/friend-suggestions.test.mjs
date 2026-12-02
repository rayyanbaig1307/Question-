// People you may know 👯 (supabase/migrations/20270117000000_friend_suggestions.sql): friends of your friends, in your
// own age group only, never anyone you're already linked with, blocked or banned.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users.
// Nothing here talks to a live project.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { applyMigrationFile, asUser, createLocalDatabase, friend, seedUsers } from './local-db.mjs';

const MIGRATION = '20270117000000_friend_suggestions.sql';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects, net.sent restart identity;');
  users = await seedUsers(db, 9);
});

const outcome = (run) => run.then(() => 'ok', (error) => error.message);
const yearsAgo = async (years) => (await db.query("select (current_date - make_interval(years => $1))::date::text as d", [years])).rows[0].d;
// Everyone gets a birthday: adults unless listed as teens.
async function birthdays(teens = []) {
  const adult = await yearsAgo(25);
  const teen = await yearsAgo(15);
  for (let i = 0; i < users.length; i++) {
    await db.query('insert into age_checks(user_id, birthday, blocked) values ($1, $2::date, $3) on conflict (user_id) do update set birthday = excluded.birthday, blocked = excluded.blocked',
      [users[i], teens.includes(i) ? teen : adult, teens.includes(i)]);
  }
}
const befriend = (a, b) => friend(db, users[a], users[b]);
const suggestions = async (i, howMany = 20, expected = users[i]) =>
  (await asUser(db, users[i], (tx) => tx.query('select friend_suggestions($1, $2) as r', [expected, howMany]))).rows[0].r;
// The list as "index:mutual:reason".
const short = (list) => list.map((row) => `${users.indexOf(row.id)}:${row.mutual}:${row.reason}`);

test('Friends of your friends are suggested, the ones with most friends in common first', async () => {
  await birthdays();
  // 0 is friends with 1 and 2. 3 is friends with 1 and 2 (two in common). 4 is friends with 1 (one in common).
  await befriend(0, 1); await befriend(0, 2);
  await befriend(3, 1); await befriend(2, 3);
  await befriend(1, 4);
  assert.deepEqual(short(await suggestions(0)), ['3:2:mutual', '4:1:mutual']);
  // Never yourself, and never your own friends.
  const ids = (await suggestions(0)).map((row) => row.id);
  assert.ok(!ids.includes(users[0]) && !ids.includes(users[1]) && !ids.includes(users[2]));
  // how_many caps the list (at least 1, at most 30).
  assert.deepEqual(short(await suggestions(0, 1)), ['3:2:mutual']);
  assert.equal((await suggestions(0, 0)).length, 1);
  assert.equal((await suggestions(0, 999)).length, 2);
});

test('Nobody you already asked, were asked by, blocked or who is banned is suggested', async () => {
  await birthdays();
  await befriend(0, 1);
  for (const other of [2, 3, 4, 5, 6]) await befriend(1, other);
  assert.deepEqual(short(await suggestions(0)).sort(), ['2:1:mutual', '3:1:mutual', '4:1:mutual', '5:1:mutual', '6:1:mutual']);
  // 0 asked 2; 3 asked 0; 0 blocked 4; 5 blocked 0; 6 is banned.
  await db.query("insert into friendships(requester_id, addressee_id, status) values ($1, $2, 'pending')", [users[0], users[2]]);
  await db.query("insert into friendships(requester_id, addressee_id, status) values ($1, $2, 'pending')", [users[3], users[0]]);
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[0], users[4]]);
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[5], users[0]]);
  await db.query("update auth.users set banned_until = now() + interval '1 day' where id = $1", [users[6]]);
  assert.deepEqual(await suggestions(0), []);
  // A banned person gets no list at all.
  await befriend(6, 7);
  assert.deepEqual(await suggestions(6), []);
});

test('A friend you blocked does not bring their friends in', async () => {
  await birthdays();
  await befriend(0, 1); await befriend(1, 2);
  assert.deepEqual(short(await suggestions(0)), ['2:1:mutual']);
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[1], users[0]]);
  assert.deepEqual(await suggestions(0), []);
});

test('Under-18s are only suggested under-18s, adults only adults, and no birthday means no suggestions either way', async () => {
  // 0 and 2 are teens, 1 and 3 are adults, 4 has no birthday. Everyone is a friend of friend 5.
  await birthdays([0, 2]);
  await db.query('delete from age_checks where user_id = $1', [users[4]]);
  for (const other of [0, 1, 2, 3, 4]) await befriend(5, other);
  assert.deepEqual(short(await suggestions(0)), ['2:1:mutual'], 'a teen only sees the other teen');
  assert.deepEqual(short(await suggestions(1)), ['3:1:mutual'], 'an adult only sees the other adult');
  assert.deepEqual(await suggestions(4), [], 'no birthday saved: nothing');
  for (const who of [0, 1, 2, 3]) {
    assert.ok(!(await suggestions(who)).some((row) => row.id === users[4]), 'and nobody is shown the person with no birthday');
  }
});

test('Someone whose old invite link you used (or who used yours) comes first', async () => {
  await birthdays();
  await befriend(0, 1); await befriend(1, 2);
  await db.query('insert into private.invite_uses(inviter, invitee) values ($1, $2), ($3, $1)', [users[0], users[3], users[4]]);
  const list = short(await suggestions(0));
  assert.deepEqual(list.slice(0, 2).sort(), ['3:0:invite', '4:0:invite']);
  assert.equal(list[2], '2:1:mutual');
  // Once you're friends they are gone from the list.
  await befriend(0, 3);
  assert.ok(!short(await suggestions(0)).some((row) => row.startsWith('3:')));
});

test('It is only for the logged-in account the screen belongs to, and never for logged-out callers', async () => {
  await birthdays();
  await befriend(0, 1); await befriend(1, 2);
  assert.match(await outcome(suggestions(0, 20, users[1])), /Your login has changed/);
  assert.match(await outcome(suggestions(0, 20, null)), /Your login has changed/);
  assert.match(await outcome(asUser(db, null, (tx) => tx.query('select friend_suggestions($1, 20)', [users[0]]), 'anon')), /permission denied/);
  // It writes nothing and makes no friends.
  const before = (await db.query('select count(*)::int as n from friendships')).rows[0].n;
  await suggestions(0);
  assert.equal((await db.query('select count(*)::int as n from friendships')).rows[0].n, before);
});

test('Adding someone from the list still follows the normal rules (a teen gets a request, never instant friends)', async () => {
  await birthdays([0, 2]);
  await befriend(0, 1); await befriend(1, 2);
  await db.query('update profiles set is_private = false where id = $1', [users[2]]);
  const answer = (await asUser(db, users[0], (tx) => tx.query('select send_friend_request($1) as r', [users[2]]))).rows[0].r;
  assert.equal(answer, 'pending');
  assert.deepEqual(await suggestions(0), [], 'and they leave the list once asked');
});

test('The emergency off switch closes it, and running the file again brings it back', async () => {
  await birthdays();
  await befriend(0, 1); await befriend(1, 2);
  await db.exec('revoke execute on function public.friend_suggestions(uuid, integer) from authenticated;');
  assert.match(await outcome(suggestions(0)), /permission denied/);
  await applyMigrationFile(db, MIGRATION);
  assert.deepEqual(short(await suggestions(0)), ['2:1:mutual']);
});
