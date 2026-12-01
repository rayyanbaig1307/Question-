// Change your date of birth (supabase/migrations/20270116000000_change_birthday.sql). A birthday used to be saved
// once for good; people who typed it wrong were stuck. Now it can be changed (the owner: "change any time"), with the
// same rules as the first time, everything that goes by age following at once, and every change written down.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users.
// Nothing here talks to a live project.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { applyMigrationFile, asUser, createLocalDatabase, seedUsers } from './local-db.mjs';

const MIGRATION = '20270116000000_change_birthday.sql';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects, net.sent restart identity;');
  users = await seedUsers(db, 4);
});

const rpc = (i, sql, args = []) => asUser(db, users[i], (tx) => tx.query(sql, args));
const outcome = (run) => run.then(() => 'ok', (error) => error.message);
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
// A date this many years (and days) ago, as 'YYYY-MM-DD'.
const yearsAgo = async (years, days = 0) => (await one("select (current_date - make_interval(years => $1, days => $2))::date::text as d", [years, days])).d;
const firstBirthday = (i, day) => rpc(i, 'select set_birthday($1::date)', [day]);
const change = async (i, day, expected = users[i]) => (await rpc(i, 'select change_birthday($1::date, $2) as r', [day, expected])).rows[0].r;
const saved = async (i) => one('select birthday::text as birthday, blocked from age_checks where user_id = $1', [users[i]]);
const ageGroup = async (i) => (await one('select private.age_group($1) as g', [users[i]])).g;
const log = async () => (await db.query('select user_id, old_birthday::text as old, new_birthday::text as new, was_adult, is_adult from private.birthday_changes order by id')).rows;

test('A wrong date can be corrected: an adult who typed a teen\'s year becomes an adult, and it is written down', async () => {
  const wrong = await yearsAgo(15);
  const right = await yearsAgo(25);
  await firstBirthday(0, wrong);
  assert.equal(await ageGroup(0), 'teen');
  assert.deepEqual(await change(0, right), { birthday: right, adult: true });
  assert.deepEqual(await saved(0), { birthday: right, blocked: false });
  assert.equal(await ageGroup(0), 'adult');
  // The 18+ choice on the friend map follows at once.
  assert.equal((await rpc(0, 'select my_location_settings() as s')).rows[0].s.can_choose, true);
  assert.deepEqual(await log(), [{ user_id: users[0], old: wrong, new: right, was_adult: false, is_adult: true }]);
});

test('The other way round: now under 18 – the under-18 rules apply at once, and a saved map spot is made rough', async () => {
  await firstBirthday(0, await yearsAgo(30));
  await rpc(0, 'update profiles set location_sharing = true where id = $1', [users[0]]);
  await rpc(0, 'insert into locations(user_id, latitude, longitude) values($1, 43.518312, -79.877421)', [users[0]]);
  const before = await one('select latitude, longitude, rough, updated_at from locations where user_id = $1', [users[0]]);
  assert.equal(before.rough, false);
  const teen = await yearsAgo(16);
  assert.deepEqual(await change(0, teen), { birthday: teen, adult: false });
  assert.equal(await ageGroup(0), 'teen');
  assert.deepEqual(await saved(0), { birthday: teen, blocked: true });
  const after = await one('select latitude, longitude, rough, updated_at from locations where user_id = $1', [users[0]]);
  assert.equal(after.rough, true);
  assert.notEqual(Number(after.latitude), 43.518312, 'the exact spot is gone');
  assert.deepEqual(after.updated_at, before.updated_at, 'its time is kept');
  assert.deepEqual(await rpc(0, 'select my_location_settings() as s').then((r) => r.rows[0].s), { rough_area: true, can_choose: false });
});

test('It can be changed any time (no limit); the same date again changes nothing and writes nothing', async () => {
  const days = [await yearsAgo(20), await yearsAgo(21), await yearsAgo(22), await yearsAgo(19)];
  await firstBirthday(0, days[0]);
  for (const day of days.slice(1)) await change(0, day);
  assert.equal((await saved(0)).birthday, days[3]);
  assert.equal((await log()).length, 3);
  await change(0, days[3]);
  assert.equal((await log()).length, 3);
});

test('The same rules as the first time: a real date, not in the future, not over 100 years ago, 13 or older', async () => {
  const fine = await yearsAgo(20);
  await firstBirthday(0, fine);
  assert.match(await outcome(change(0, (await one("select (current_date + 1)::text as d")).d)), /in the future/);
  assert.match(await outcome(change(0, await yearsAgo(101))), /more than 100 years ago/);
  assert.match(await outcome(change(0, await yearsAgo(12, 300))), /13 or older/);
  assert.match(await outcome(change(0, null)), /in the future|check the year/);
  // Exactly 13 today is fine.
  assert.equal((await change(0, await yearsAgo(13))).adult, false);
  // Nothing was changed by the refused ones.
  assert.equal((await log()).length, 1);
});

test('Only your own, only when logged in, only with a birthday saved first; the first-time rule is as it was', async () => {
  const day = await yearsAgo(20);
  // No birthday yet: add it first (set_birthday), not change.
  assert.match(await outcome(change(0, day)), /Add your birthday first/);
  await firstBirthday(0, day);
  // The first-time function still refuses a second time.
  assert.match(await outcome(firstBirthday(0, await yearsAgo(21))), /already saved/);
  // The screen belongs to another account (the phone just switched): nothing changes.
  assert.match(await outcome(change(0, await yearsAgo(21), users[1])), /login has changed/);
  assert.match(await outcome(change(0, await yearsAgo(21), null)), /login has changed/);
  assert.equal((await saved(0)).birthday, day);
  // Logged out / no account.
  assert.match(await outcome(asUser(db, null, (tx) => tx.query('select change_birthday(current_date - 9000, $1)', [users[0]]))), /log in again/);
  assert.match(await outcome(asUser(db, null, (tx) => tx.query('select change_birthday(current_date - 9000, $1)', [users[0]]), 'anon')), /permission denied/);
  // Nobody else's birthday moved.
  await firstBirthday(1, day);
  await change(0, await yearsAgo(22));
  assert.equal((await saved(1)).birthday, day);
});

test('The record of changes is for the team only, and goes with the account', async () => {
  await firstBirthday(0, await yearsAgo(20));
  await change(0, await yearsAgo(21));
  assert.match(await outcome(rpc(0, 'select * from private.birthday_changes')), /permission denied/);
  assert.match(await outcome(rpc(0, 'delete from private.birthday_changes')), /permission denied/);
  assert.equal((await log()).length, 1);
  await db.query('delete from auth.users where id = $1', [users[0]]);
  assert.deepEqual(await log(), []);
});

test('Running the migration again changes nothing', async () => {
  const day = await yearsAgo(20);
  await firstBirthday(0, day);
  await change(0, await yearsAgo(21));
  const before = [await saved(0), await log()];
  await applyMigrationFile(db, MIGRATION);
  await applyMigrationFile(db, MIGRATION);
  assert.deepEqual([await saved(0), await log()], before);
  const fn = await one("select p.prosecdef, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'change_birthday'");
  assert.equal(fn.prosecdef, true);
  assert.deepEqual(fn.proconfig, ['search_path=""']);
});
