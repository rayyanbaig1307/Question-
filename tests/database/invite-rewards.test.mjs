// Bring 5 friends, get 3 months of Peekaboo+ 🎁 (20270305000000_invite_rewards.sql).
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite). Invented users only.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { asUser, createLocalDatabase, seedUsers } from './local-db.mjs';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate private.invite_logins_used;');
  users = await seedUsers(db, 12);
  // The inviter (0) joined long ago; everyone else is new.
  await db.query("update profiles set created_at = now() - interval '90 days' where id = $1", [users[0]]);
});

const rpc = (i, sql, args = []) => asUser(db, users[i], (tx) => tx.query(sql, args));
const outcome = (promise) => promise.then((result) => result.rows?.[0]?.r ?? 'ok', (error) => String(error.message));
const say = (i, name = 'qa_user_0') => outcome(rpc(i, 'select say_who_invited_me($1, $2) as r', [name, users[i]]));
const mine = async (i) => (await rpc(i, 'select my_invite_reward() as r')).rows[0].r;
const plus = async (i) => (await db.query('select expires_at, product_id from plus_members where user_id = $1', [users[i]])).rows[0];
const monthsFromNow = (date) => (new Date(date) - Date.now()) / (30.44 * 24 * 3600 * 1000);

test('five new accounts naming you = 3 months of Peekaboo+; four is not enough', async () => {
  for (const i of [1, 2, 3, 4]) assert.equal(await say(i, i === 2 ? '  @QA_User_0 ' : 'qa_user_0'), 'ok');
  assert.equal((await mine(0)).friends, 4);
  assert.equal(await plus(0), undefined);
  assert.equal(await say(5), 'ok');
  const now = await mine(0);
  assert.deepEqual([now.friends, now.need, now.months, now.rewards], [5, 5, 3, 1]);
  const row = await plus(0);
  assert.equal(row.product_id, 'friends');
  assert.ok(Math.abs(monthsFromNow(row.expires_at) - 3) < 0.2);
  assert.equal((await db.query('select private.is_plus($1) as yes', [users[0]])).rows[0].yes, true);
});

test('ten friends = six months, added on the end', async () => {
  for (let i = 1; i <= 10; i++) assert.equal(await say(i), 'ok');
  assert.equal((await mine(0)).rewards, 2);
  assert.ok(Math.abs(monthsFromNow((await plus(0)).expires_at) - 6) < 0.3);
});

test('only once per new account, never yourself, never someone who joined after you, and old accounts can’t', async () => {
  assert.equal(await say(1), 'ok');
  assert.match(await say(1), /already said/);
  assert.match(await say(2, 'qa_user_2'), /That's you/);
  await db.query("update profiles set created_at = now() - interval '2 days' where id = $1", [users[3]]);
  assert.match(await say(3, 'qa_user_4'), /joined after you/);
  assert.match(await say(0, 'qa_user_1'), /only for new accounts/);
  assert.match(await say(5, 'nobody_here'), /couldn't find/);
  assert.match(await say(5, ''), /Type your friend/);
  assert.equal((await mine(0)).friends, 1);
});

test('a blocked or banned friend looks the same as no such username', async () => {
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[0], users[1]]);
  assert.match(await say(1), /couldn't find/);
  assert.equal((await mine(0)).friends, 0);
});

test('the same login counts once, even after the account is deleted and made again', async () => {
  await db.exec(`create schema if not exists auth; create table if not exists auth.identities (user_id uuid, provider text, provider_id text);`);
  try {
    await db.query("insert into auth.identities values ($1, 'apple', 'apple-person-1'), ($2, 'apple', 'apple-person-1')", [users[1], users[2]]);
    assert.equal(await say(1), 'ok');
    assert.equal(await say(2), 'ok', 'it is thanked the same way');
    assert.equal((await mine(0)).friends, 1, 'but counted once');
  } finally { await db.exec('drop table auth.identities'); }
});

test('free months are not cut short by a payment message, and a longer paid plan is left alone', async () => {
  for (const i of [1, 2, 3, 4, 5]) await say(i);
  const gift = (await plus(0)).expires_at;
  await db.query('update plus_members set expires_at = now() where user_id = $1', [users[0]]);
  assert.equal(String((await plus(0)).expires_at), String(gift));
  await db.query("update plus_members set expires_at = now() + interval '2 years', product_id = 'peekaboo_plus_yearly' where user_id = $1", [users[0]]);
  assert.ok(monthsFromNow((await plus(0)).expires_at) > 20);
});

test('you can see your own count and whether you can still say who invited you; the tables are closed', async () => {
  assert.equal((await mine(1)).can_say, true);
  await say(1);
  assert.equal((await mine(1)).can_say, false);
  assert.equal((await mine(0)).can_say, false);
  for (const table of ['invite_credits', 'invite_rewards', 'invite_logins_used']) {
    assert.match(await outcome(rpc(1, `select * from private.${table}`)), /permission denied/);
  }
  await assert.rejects(asUser(db, null, (tx) => tx.query('select my_invite_reward()'), 'anon'), /permission denied/);
});
