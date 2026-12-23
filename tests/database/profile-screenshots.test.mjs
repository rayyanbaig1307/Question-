// Screenshots of a profile 📸 (20270212000000_profile_screenshots.sql, 20270213000000_profile_screenshots_once.sql):
// the owner gets one push per person, without a name; how
// many is for everyone, who is for Peekaboo+. Every check runs all migrations in a local, in-memory PostgreSQL
// (PGlite). Invented users only.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { asUser, createLocalDatabase, seedUsers } from './local-db.mjs';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects, net.sent restart identity;');
  users = await seedUsers(db, 5);
  await db.query("insert into push_tokens(token, user_id, platform) values ('ExponentPushToken[qa]', $1, 'ios')", [users[0]]);
});

const as = (i, sql, args = []) => asUser(db, users[i], (tx) => tx.query(sql, args));
const one = async (i, sql, args = []) => (await as(i, sql, args)).rows[0];
const shot = (i, j) => one(i, 'select record_profile_screenshot($1)', [users[j]]);
const mine = async (i) => (await one(i, 'select profile_screenshots() as v')).v;
const givePlus = (i) => db.query("insert into plus_members(user_id, expires_at) values ($1, now() + interval '30 days')", [users[i]]);
const pushes = async () => (await db.query('select body from net.sent')).rows.flatMap((r) => r.body);

test('A screenshot of your profile sends you one push, without a name, that opens the list', async () => {
  await shot(1, 0);
  const sent = await pushes();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].title, '📸 Someone screenshotted your profile');
  assert.equal(sent[0].body, 'See who with Peekaboo+ ⭐');
  assert.deepEqual(sent[0].data, { type: 'profile_screenshots' });
  assert.doesNotMatch(JSON.stringify(sent[0]), /QA 1|qa_user_1/, 'the push never says who');
});

test('With Peekaboo+ the push says "Tap to see who"', async () => {
  await givePlus(0);
  await shot(1, 0);
  assert.equal((await pushes())[0].body, 'Tap to see who 👀');
});

// One notification per person (20270213000000_profile_screenshots_once.sql; the owner, 16 Dec 2026).
test('The same person again, even weeks later: counted, but never a second push; another person: a new push', async () => {
  await shot(1, 0);
  await shot(1, 0);
  assert.equal((await pushes()).length, 1);
  await shot(2, 0);
  assert.equal((await pushes()).length, 2);
  await db.query("update private.profile_screenshots set pushed_at = pushed_at - interval '40 days', last_at = last_at - interval '40 days'");
  await shot(1, 0);
  await shot(2, 0);
  assert.equal((await pushes()).length, 2, 'one push per person, ever');
  const seen = await mine(0);
  assert.equal(seen.people, 2);
  assert.equal(seen.screenshots, 5, 'every screenshot is still counted');
});

test('No phone signed up yet: nothing is sent and the one push is kept for when there is a phone', async () => {
  await shot(0, 1);
  assert.equal((await pushes()).length, 0, 'person 1 has no phone signed up');
  assert.equal((await db.query('select pushed_at from private.profile_screenshots')).rows[0].pushed_at, null);
  await db.query("insert into push_tokens(token, user_id, platform) values ('ExponentPushToken[later]', $1, 'ios')", [users[1]]);
  await shot(0, 1);
  await shot(0, 1);
  const sent = await pushes();
  assert.equal(sent.length, 1, 'the next screenshot sends it, once');
  assert.equal(sent[0].to, 'ExponentPushToken[later]');
  assert.equal((await mine(1)).screenshots, 3);
});

test('Notifications for other things switched off do not stop this one; two phones both get it', async () => {
  await db.query('insert into notification_prefs(user_id, messages, friend_requests, likes, comments, drops) values ($1, false, false, false, false, false) on conflict (user_id) do update set messages = false, friend_requests = false, likes = false, comments = false, drops = false', [users[0]]);
  await db.query("insert into push_tokens(token, user_id, platform) values ('ExponentPushToken[second]', $1, 'android')", [users[0]]);
  await shot(1, 0);
  assert.deepEqual((await pushes()).map((push) => push.to).sort(), ['ExponentPushToken[qa]', 'ExponentPushToken[second]']);
});

test('Free: how many only. Peekaboo+: who, newest first', async () => {
  await shot(1, 0);
  await shot(2, 0);
  await shot(2, 0);
  const free = await mine(0);
  assert.equal(free.plus, false);
  assert.equal(free.people, 2);
  assert.equal(free.screenshots, 3);
  assert.deepEqual(free.takers, [], 'no names without Peekaboo+');

  await givePlus(0);
  const paid = await mine(0);
  assert.equal(paid.plus, true);
  assert.deepEqual(paid.takers.map((t) => [t.taker_id, t.times]).sort(), [[users[1], 1], [users[2], 2]].sort());
});

test('Nothing for your own profile, a blocked person (either way), a banned person, or nobody', async () => {
  await shot(0, 0);
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[0], users[1]]);
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[2], users[0]]);
  await shot(1, 0);
  await shot(2, 0);
  await one(3, 'select record_profile_screenshot($1)', ['00000000-0000-4000-8000-000000000000']);
  await one(3, 'select record_profile_screenshot(null)');
  assert.equal((await pushes()).length, 0);
  assert.equal((await db.query('select count(*)::int as n from private.profile_screenshots')).rows[0].n, 0);
});

test('You only ever see screenshots of YOUR profile; someone you block later drops out of the list', async () => {
  await givePlus(0);
  await givePlus(3);
  await shot(1, 0);
  await shot(2, 0);
  assert.equal((await mine(3)).people, 0);
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[0], users[1]]);
  const seen = await mine(0);
  assert.equal(seen.people, 1);
  assert.deepEqual(seen.takers.map((t) => t.taker_id), [users[2]]);
});

test('Nobody can read the table itself, and a visitor can run neither function', async () => {
  await shot(1, 0);
  await assert.rejects(as(0, 'select * from private.profile_screenshots'), /permission denied/);
  const visitor = (sql) => db.transaction(async (tx) => {
    await tx.exec("set local role anon; select set_config('request.jwt.claims', '{\"role\":\"anon\"}', true);");
    return tx.query(sql);
  });
  await assert.rejects(visitor('select public.profile_screenshots()'), /permission denied/);
  await assert.rejects(visitor(`select public.record_profile_screenshot('${users[0]}')`), /permission denied/);
});

test('Deleting an account removes its screenshots; running the migration again keeps the rest', async () => {
  await shot(1, 0);
  await shot(2, 0);
  await db.query('delete from auth.users where id = $1', [users[1]]);
  for (const file of ['20270212000000_profile_screenshots.sql', '20270213000000_profile_screenshots_once.sql']) {
    await db.exec(readFileSync(new URL(`../../supabase/migrations/${file}`, import.meta.url), 'utf8'));
  }
  assert.equal((await mine(0)).people, 1);
  // Still one push per person after running them again.
  await shot(2, 0);
  assert.equal((await pushes()).length, 2);
});
