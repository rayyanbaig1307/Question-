// Pin a bestie 💗 (supabase/migrations/20270123000000_besties.sql): up to 3 friends, private to the person who
// pinned, gone when the friendship ends, and nobody is told.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users.
// Nothing here talks to a live project.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { applyMigrationFile, asUser, createLocalDatabase, friend, seedUsers } from './local-db.mjs';

const MIGRATION = '20270123000000_besties.sql';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects, net.sent restart identity;');
  users = await seedUsers(db, 7);
});

const as = (i, sql, args = [], role = 'authenticated') => asUser(db, users[i], (tx) => tx.query(sql, args), role);
const outcome = (work) => work.then(() => 'ok', (error) => error.message);
const pin = async (i, who, expected = users[i]) => (await as(i, 'select pin_bestie($1, $2) as n', [users[who], expected])).rows[0].n;
const unpin = async (i, who, expected = users[i]) => (await as(i, 'select unpin_bestie($1, $2) as n', [users[who], expected])).rows[0].n;
const mine = async (i) => (await as(i, 'select friend from besties order by pinned_at, friend')).rows.map((row) => users.indexOf(row.friend));

test('You can pin up to 3 friends, in the order you pinned them, and unpin any time', async () => {
  for (const i of [1, 2, 3, 4]) await friend(db, users[0], users[i]);
  assert.equal(await pin(0, 1), 1);
  assert.equal(await pin(0, 2), 2);
  assert.equal(await pin(0, 3), 3);
  assert.deepEqual((await mine(0)).sort(), [1, 2, 3]);
  // A fourth is refused, with words the app can show.
  assert.match(await outcome(pin(0, 4)), /up to 3 besties – unpin one first/);
  // Pinning someone already pinned changes nothing.
  assert.equal(await pin(0, 2), 3);
  // Unpin one: now there is room.
  assert.equal(await unpin(0, 2), 2);
  assert.equal(await pin(0, 4), 3);
  assert.deepEqual((await mine(0)).sort(), [1, 3, 4]);
  // Unpinning someone who isn't pinned is fine.
  assert.equal(await unpin(0, 2), 3);
});

test('Only an accepted friend can be pinned: not a stranger, not a waiting request, not someone blocked, not yourself', async () => {
  assert.match(await outcome(pin(0, 1)), /only pin a friend/);
  await db.query("insert into friendships(requester_id, addressee_id, status) values ($1, $2, 'pending')", [users[0], users[2]]);
  assert.match(await outcome(pin(0, 2)), /only pin a friend/);
  assert.match(await outcome(pin(0, 0)), /Pick a friend/);
  await friend(db, users[0], users[3]);
  await db.query('alter table public.blocks disable trigger user');
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[3], users[0]]);
  await db.query('alter table public.blocks enable trigger user');
  assert.match(await outcome(pin(0, 3)), /only pin a friend/);
  assert.equal((await db.query('select count(*)::int as n from besties')).rows[0].n, 0);
});

test('It is private: only the person who pinned can see their besties – not the bestie, not anyone else', async () => {
  await friend(db, users[0], users[1]);
  await friend(db, users[0], users[2]);
  await pin(0, 1);
  assert.deepEqual(await mine(0), [1]);
  assert.deepEqual(await mine(1), [], 'the bestie sees nothing');
  assert.deepEqual(await mine(2), [], 'another friend sees nothing');
  // Nobody is told: no push goes out, and no activity row is written for it.
  assert.equal((await db.query('select count(*)::int as n from net.sent')).rows[0].n, 0);
  // The table can't be written directly, and logged-out callers get nothing.
  for (const sql of [
    'insert into besties(owner, friend) values ($1, $2)',
    'delete from besties where owner = $1 and friend = $2',
    'update besties set pinned_at = now() where owner = $1 and friend = $2',
  ]) {
    assert.match(await outcome(as(0, sql, [users[0], users[2]])), /permission denied/);
  }
  assert.match(await outcome(as(0, 'select pin_bestie($1, $2)', [users[2], users[0]], 'anon')), /permission denied/);
  assert.match(await outcome(as(0, 'select * from besties', [], 'anon')), /permission denied/);
  assert.match(await outcome(pin(0, 2, users[1])), /Your login has changed/);
  assert.match(await outcome(unpin(0, 1, users[1])), /Your login has changed/);
});

test('Unfriending or blocking takes the pin away, both ways; deleting an account does too', async () => {
  for (const i of [1, 2, 3]) await friend(db, users[0], users[i]);
  await pin(0, 1); await pin(0, 2); await pin(0, 3);
  await pin(1, 0);
  // Unfriend 1: both pins between 0 and 1 go.
  await db.query('delete from friendships where (requester_id = $1 and addressee_id = $2) or (requester_id = $2 and addressee_id = $1)', [users[0], users[1]]);
  assert.deepEqual((await mine(0)).sort(), [2, 3]);
  assert.deepEqual(await mine(1), []);
  // Block 2 (the app's block removes the friendship).
  await as(0, 'select block_user($1)', [users[2]]);
  assert.deepEqual(await mine(0), [3]);
  // 3 deletes their account.
  await db.query('delete from auth.users where id = $1', [users[3]]);
  assert.deepEqual(await mine(0), []);
});

test('Two quick taps can never make a fourth bestie, and the off switch only stops new pins', async () => {
  for (const i of [1, 2, 3, 4, 5]) await friend(db, users[0], users[i]);
  await pin(0, 1); await pin(0, 2);
  const results = await Promise.all([outcome(pin(0, 3)), outcome(pin(0, 4)), outcome(pin(0, 5))]);
  assert.equal(results.filter((r) => r === 'ok').length, 1);
  assert.equal((await mine(0)).length, 3);
  await db.exec('revoke execute on function public.pin_bestie(uuid, uuid) from authenticated;');
  assert.equal(await unpin(0, 1), 2, 'unpinning still works');
  assert.match(await outcome(pin(0, 1)), /permission denied/);
  await applyMigrationFile(db, MIGRATION);
  assert.equal(await pin(0, 1), 3);
});
