// Friends' birthdays 🎂 (supabase/migrations/20270109000000_birthdays.sql): only if you turn on "Let friends know when
// it's my birthday" (off unless you do), your friends see 🎂 next to your name ON the day – never the year, never your
// age, never the date on other days. "Today" is the viewer's phone date, and the server only takes a date within 1 day
// of its own (UTC) date. 29 February birthdays show on 28 February in years without one. Friends only: no strangers,
// no requests, nobody in a block (either way), no banned accounts, and the lives rule for older one-tap adds of
// under-18s. The 18+ rules (public chat, hit ups) still use the birthday exactly as before.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users.
// Nothing here talks to a live project.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import {
  applyMigrationFile, asUser, createLocalDatabase, friend, initializeDatabase, remainingMigrations, seedUsers,
} from './local-db.mjs';

const MIGRATION = '20270109000000_birthdays.sql';
// Not live yet when this update goes out, so this migration must work without them. (20270110000000 is the 2-day
// change to See who's online: it needs 20270108000000, so it is left out with it.)
const NOT_LIVE = ['20261231000000_main_character.sql', '20270108000000_online.sql', '20270110000000_online_two_days.sql'];

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects, net.sent restart identity;');
  users = await seedUsers(db, 8);
});

const rpc = (i, sql, args = []) => asUser(db, users[i], (tx) => tx.query(sql, args));
const visitor = (sql, args = []) => asUser(db, null, (tx) => tx.query(sql, args), 'anon');
const loggedOut = (sql, args = []) => asUser(db, null, (tx) => tx.query(sql, args));
const outcome = (run) => run.then(() => 'ok', (error) => error.message);
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const count = async (sql, args = []) => (await one(`select count(*)::int as n from ${sql}`, args)).n;

// The server's own date (UTC) as 'YYYY-MM-DD', and a day some days from it.
const serverDay = async () => (await one("select (now() at time zone 'utc')::date::text as d")).d;
const dayFrom = async (days) => (await one("select ((now() at time zone 'utc')::date + $1::int)::text as d", [days])).d;
// Saves person i's birthday on the same day and month as `day`, in `year` (as the owner would see it in the table).
// 2000 and 2012 both have a 29 February, so this works on any day.
const bornOn = (i, day, year = 2000) => db.query(
  `insert into public.age_checks(user_id, birthday, blocked)
   values ($1, make_date($2, extract(month from $3::date)::int, extract(day from $3::date)::int),
           make_date($2, extract(month from $3::date)::int, extract(day from $3::date)::int) > (current_date - interval '18 years')::date)`,
  [users[i], year, day]);
// Person i's switch (also what "Yes, show it" / "No thanks" on the card do).
const setSharing = async (i, on, expected = users[i]) =>
  (await rpc(i, 'select set_birthday_sharing($1, $2) as shared', [on, expected])).rows[0].shared;
const status = async (i) => (await rpc(i, 'select birthday_sharing_status() as s')).rows[0].s;
// What person i's app gets back for its phone date `day`: the friends whose birthday it is.
const birthdays = async (i, day) => (await rpc(i, 'select * from friends_birthdays_today($1)', [day])).rows;
const birthdayIds = async (i, day) => (await birthdays(i, day ?? await serverDay())).map((r) => r.friend_id);
// The same, for any day (no date check) – only the owner can run it.
const onDay = async (i, day) =>
  (await db.query('select friend_id from private.friends_birthdays_on($1, $2::date)', [users[i], day])).rows.map((r) => r.friend_id);

// ---------------------------------------------------------------------------
// 1. The migration itself
// ---------------------------------------------------------------------------
test('Running the migration again changes nothing: one private table and five functions, all run as the server', async () => {
  const today = await serverDay();
  await friend(db, users[0], users[1]);
  await bornOn(0, today);
  await setSharing(0, true);
  await setSharing(2, false);
  const before = (await db.query('select user_id, share_birthday, birthday_asked_at from private.birthday_sharing order by user_id')).rows;
  await applyMigrationFile(db, MIGRATION);
  await applyMigrationFile(db, MIGRATION);
  assert.deepEqual((await db.query('select user_id, share_birthday, birthday_asked_at from private.birthday_sharing order by user_id')).rows, before);
  assert.equal(await count("pg_tables where schemaname = 'private' and tablename = 'birthday_sharing'"), 1);
  assert.equal(await count("pg_tables where schemaname = 'public' and tablename = 'birthday_sharing'"), 0);
  // Not sent out as live updates, no new job, and age_checks keeps its columns.
  assert.equal(await count("pg_publication_tables where pubname = 'supabase_realtime' and tablename in ('birthday_sharing', 'age_checks')"), 0);
  assert.equal(await count("cron.job where jobname like '%birthday%'"), 0);
  assert.deepEqual((await db.query(`select column_name from information_schema.columns where table_schema = 'public'
    and table_name = 'age_checks' order by ordinal_position`)).rows.map((r) => r.column_name), ['user_id', 'birthday', 'blocked', 'created_at']);
  const fns = (await db.query(`select p.oid::regprocedure::text as fn, p.prosecdef, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname, p.proname) in (('public', 'friends_birthdays_today'), ('public', 'birthday_sharing_status'),
      ('public', 'set_birthday_sharing'), ('private', 'shares_birthday'), ('private', 'birthday_on'),
      ('private', 'friends_birthdays_on')) order by 1`)).rows;
  assert.deepEqual(fns.map((f) => f.fn), ['birthday_sharing_status()', 'friends_birthdays_today(date)',
    'private.birthday_on(date,date)', 'private.friends_birthdays_on(uuid,date)', 'private.shares_birthday(uuid)',
    'set_birthday_sharing(boolean,uuid)']);
  for (const f of fns) {
    assert.equal(f.prosecdef, true, f.fn);
    assert.deepEqual(f.proconfig, ['search_path=""'], f.fn);
  }
  assert.deepEqual(await birthdayIds(1, today), [users[0]]);
});

test('Only logged-in app users can run the three app functions; nobody can read or write the table directly', async () => {
  const today = await serverDay();
  await friend(db, users[0], users[1]);
  await bornOn(0, today);
  await setSharing(0, true);
  for (const [sql, args] of [
    ['select * from friends_birthdays_today($1)', [today]],
    ['select birthday_sharing_status()', []],
    ['select set_birthday_sharing(true, $1)', [users[0]]],
  ]) {
    assert.match(await outcome(visitor(sql, args)), /permission denied/, sql);
    assert.equal(await outcome(loggedOut(sql, args)), 'Please log in again', sql);
  }
  for (const [i, sql, args] of [
    [1, 'select * from private.birthday_sharing', []],
    [0, 'insert into private.birthday_sharing(user_id, share_birthday) values($1, true)', [users[1]]],
    [0, 'update private.birthday_sharing set share_birthday = true', []],
    [0, 'delete from private.birthday_sharing', []],
    [1, 'select private.shares_birthday($1)', [users[0]]],
    [1, "select private.birthday_on('2000-01-01', '2026-01-01')", []],
    // The one without the date check (it could look up any day) is only for the server.
    [1, "select * from private.friends_birthdays_on($1, '2026-01-01')", [users[1]]],
  ]) {
    assert.match(await outcome(rpc(i, sql, args)), /permission denied/, sql);
  }
  for (const sql of ['select * from private.birthday_sharing', "select * from private.friends_birthdays_on(null, '2026-01-01')"]) {
    assert.match(await outcome(visitor(sql)), /permission denied/, sql);
  }
  // A friend still can't read your birthday itself (the age_checks rule is unchanged: only your own row).
  assert.deepEqual((await rpc(1, 'select * from age_checks')).rows, []);
  assert.equal((await rpc(0, 'select count(*)::int as n from age_checks')).rows[0].n, 1);
});

test('The emergency off switch hides it from the app (code 42501), and running the file again brings it back', async () => {
  const today = await serverDay();
  await friend(db, users[0], users[1]);
  await bornOn(0, today);
  await setSharing(0, true);
  try {
    await db.exec('revoke execute on function public.friends_birthdays_today(date) from authenticated;');
    await db.exec('revoke execute on function public.birthday_sharing_status() from authenticated;');
    for (const sql of ['select * from friends_birthdays_today(current_date)', 'select birthday_sharing_status()']) {
      const error = await rpc(1, sql).then(() => null, (e) => e);
      assert.equal(error?.code, '42501', sql);
    }
  } finally {
    await applyMigrationFile(db, MIGRATION);
  }
  assert.deepEqual(await birthdayIds(1, today), [users[0]]);
});

test('Safe on its own: it works on a database without See who\'s online or the Main Character update', async () => {
  const other = await initializeDatabase(await PGlite.create(), { includeFixes: false });
  try {
    for (const name of await remainingMigrations()) {
      if (name !== MIGRATION && !NOT_LIVE.includes(name)) await applyMigrationFile(other, name);
    }
    await applyMigrationFile(other, MIGRATION);
    await applyMigrationFile(other, MIGRATION);
    assert.equal((await other.query("select to_regprocedure('public.friends_online()') as f")).rows[0].f, null);
    const people = await seedUsers(other, 3);
    await friend(other, people[0], people[1]);
    await other.query("insert into public.age_checks(user_id, birthday) values ($1, make_date(2000, extract(month from (now() at time zone 'utc'))::int, extract(day from (now() at time zone 'utc'))::int))", [people[0]]);
    const as = (i, sql, args = []) => asUser(other, people[i], (tx) => tx.query(sql, args));
    assert.equal((await as(0, 'select set_birthday_sharing(true, $1) as shared', [people[0]])).rows[0].shared, true);
    const today = "(now() at time zone 'utc')::date";
    assert.deepEqual((await as(1, `select friend_id from friends_birthdays_today(${today})`)).rows.map((r) => r.friend_id), [people[0]]);
    assert.deepEqual((await as(2, `select friend_id from friends_birthdays_today(${today})`)).rows, []);
  } finally { await other.close(); }
});

// ---------------------------------------------------------------------------
// 2. Only if you say yes
// ---------------------------------------------------------------------------
test('Off unless you turn it on: a friend\'s birthday shows only while they have the switch on', async () => {
  const today = await serverDay();
  await friend(db, users[0], users[1]);
  await friend(db, users[0], users[2]);
  await friend(db, users[0], users[3]);
  await bornOn(1, today);
  await bornOn(2, today);
  await bornOn(3, today);
  // 1 never answered, 2 said "No thanks", 3 said "Yes, show it".
  await setSharing(2, false);
  await setSharing(3, true);
  assert.deepEqual(await birthdayIds(0, today), [users[3]]);
  // Turning it off hides it straight away, turning it on shows it again.
  await setSharing(3, false);
  assert.deepEqual(await birthdayIds(0, today), []);
  await setSharing(3, true);
  await setSharing(1, true);
  assert.deepEqual(await birthdayIds(0, today), [users[1], users[3]]);
  // Switched on but no birthday saved: nothing to show (and nothing breaks).
  await friend(db, users[0], users[4]);
  await setSharing(4, true);
  assert.deepEqual(await birthdayIds(0, today), [users[1], users[3]]);
  // The day before or after (the phone's date in another time zone) isn't their birthday.
  assert.deepEqual(await birthdayIds(0, await dayFrom(1)), []);
  assert.deepEqual(await birthdayIds(0, await dayFrom(-1)), []);
});

test('Your status: has_birthday, asked once (either answer, remembered for every phone) and the switch', async () => {
  assert.deepEqual(await status(0), { sharing: false, asked: false, has_birthday: false });
  await bornOn(0, await serverDay());
  assert.deepEqual(await status(0), { sharing: false, asked: false, has_birthday: true });
  // "No thanks": asked, still off.
  assert.equal(await setSharing(0, false), false);
  assert.deepEqual(await status(0), { sharing: false, asked: true, has_birthday: true });
  const firstAsked = (await one('select birthday_asked_at from private.birthday_sharing where user_id = $1', [users[0]])).birthday_asked_at;
  // Later the switch in Settings: on, then off – still asked, and the first answer's time is kept.
  assert.equal(await setSharing(0, true), true);
  assert.deepEqual(await status(0), { sharing: true, asked: true, has_birthday: true });
  assert.equal(await setSharing(0, false), false);
  assert.deepEqual(await status(0), { sharing: false, asked: true, has_birthday: true });
  assert.equal((await one('select birthday_asked_at from private.birthday_sharing where user_id = $1', [users[0]])).birthday_asked_at.getTime(), firstAsked.getTime());
  assert.equal(await count('private.birthday_sharing'), 1, 'one row per person');
  // Only you: someone else's status is never mixed in.
  assert.deepEqual(await status(1), { sharing: false, asked: false, has_birthday: false });
});

test('Only you can change your switch: another account\'s screen, an empty answer or no profile are refused', async () => {
  assert.equal(await outcome(setSharing(1, true, users[0])), 'Your login has changed - please try again');
  assert.equal(await outcome(rpc(1, 'select set_birthday_sharing(true, null)')), 'Your login has changed - please try again');
  assert.equal(await outcome(rpc(1, 'select set_birthday_sharing(null, $1)', [users[1]])), 'Pick on or off');
  assert.equal(await count('private.birthday_sharing'), 0);
  // No profile (left over from a half-made account).
  await db.query('delete from profiles where id = $1', [users[2]]);
  assert.equal(await outcome(setSharing(2, true)), 'Please log in again');
  assert.equal(await count('private.birthday_sharing'), 0);
});

// ---------------------------------------------------------------------------
// 3. Who sees it
// ---------------------------------------------------------------------------
test('Friends only: strangers, requests either way and anyone in a block (either way) never see it', async () => {
  const today = await serverDay();
  await friend(db, users[0], users[1]);
  // A request person 0 sent, and one sent to person 0: not friends yet. (Sent before person 0 saves a birthday – an
  // adult's public account is added straight away, with no request.)
  assert.equal((await rpc(0, 'select send_friend_request($1) as s', [users[3]])).rows[0].s, 'pending');
  assert.equal((await rpc(4, 'select send_friend_request($1) as s', [users[0]])).rows[0].s, 'pending');
  await bornOn(0, today);
  await setSharing(0, true);
  // Friendship rows that are still there (made in the dashboard), but with a block either way.
  await friend(db, users[0], users[5]);
  await db.query('insert into blocks(blocker_id, blocked_id) values($1, $2)', [users[0], users[5]]);
  await friend(db, users[0], users[6]);
  await db.query('insert into blocks(blocker_id, blocked_id) values($1, $2)', [users[6], users[0]]);
  assert.deepEqual(await birthdayIds(1, today), [users[0]]);
  for (const i of [2, 3, 4, 5, 6]) assert.deepEqual(await birthdays(i, today), [], `person ${i}`);
  // Never yourself.
  assert.deepEqual(await birthdays(0, today), []);
  // Blocking or unfriending hides it at once.
  await friend(db, users[0], users[7]);
  assert.deepEqual(await birthdayIds(7, today), [users[0]]);
  await rpc(1, 'select block_user($1, $2)', [users[0], users[1]]);
  assert.deepEqual(await birthdayIds(1, today), []);
  await rpc(7, 'delete from friendships where $1 in (requester_id, addressee_id)', [users[0]]);
  assert.deepEqual(await birthdayIds(7, today), []);
});

test('Teens: only accepted friends see a teen\'s birthday – not strangers, not requests, not an older one-tap add', async () => {
  const today = await serverDay();
  await bornOn(1, today, 2012);
  assert.equal((await one('select blocked from age_checks where user_id = $1', [users[1]])).blocked, true, 'a teen');
  await setSharing(1, true);
  await bornOn(0, '2026-01-15', 1995);
  await bornOn(2, '2026-01-15', 1995);
  await friend(db, users[0], users[1]);
  await friend(db, users[2], users[1]);
  await db.query('insert into private.live_unconfirmed_friends(teen, other) values($1, $2)', [users[1], users[0]]);
  // A request to the teen that wasn't accepted, and a stranger.
  assert.equal((await rpc(3, 'select send_friend_request($1) as s', [users[1]])).rows[0].s, 'pending');
  assert.deepEqual(await birthdays(0, today), [], 'the one-tap adult sees nothing');
  assert.deepEqual(await birthdayIds(2, today), [users[1]], 'a friend the teen said yes to sees it');
  assert.deepEqual(await birthdays(3, today), [], 'a request the teen did not accept');
  assert.deepEqual(await birthdays(4, today), [], 'a stranger');
  // The owner gives that friendship back (deletes its row): now the adult sees it.
  await db.query('delete from private.live_unconfirmed_friends where teen = $1 and other = $2', [users[1], users[0]]);
  assert.deepEqual(await birthdayIds(0, today), [users[1]]);
});

test('A banned account\'s birthday is never shown', async () => {
  const today = await serverDay();
  await friend(db, users[0], users[1]);
  await bornOn(0, today);
  await setSharing(0, true);
  await db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [users[0]]);
  assert.deepEqual(await birthdays(1, today), []);
  await db.query("update auth.users set banned_until = now() - interval '1 day' where id = $1", [users[0]]);
  assert.deepEqual(await birthdayIds(1, today), [users[0]]);
});

test('A banned account sees nobody\'s 🎂 either (until the ban ends)', async () => {
  const today = await serverDay();
  await friend(db, users[0], users[1]);
  await bornOn(0, today);
  await setSharing(0, true);
  await db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [users[1]]);
  assert.deepEqual(await birthdays(1, today), []);
  await db.query("update auth.users set banned_until = now() - interval '1 day' where id = $1", [users[1]]);
  assert.deepEqual(await birthdayIds(1, today), [users[0]]);
});

// ---------------------------------------------------------------------------
// 4. Only today, and only "it's their birthday"
// ---------------------------------------------------------------------------
test('The phone\'s date is only taken within 1 day of the server\'s date, so nobody can look up other days', async () => {
  await friend(db, users[0], users[1]);
  await friend(db, users[0], users[2]);
  await friend(db, users[0], users[3]);
  await bornOn(1, await dayFrom(-1));
  await bornOn(2, await dayFrom(1));
  await bornOn(3, await dayFrom(2));
  for (const i of [1, 2, 3]) await setSharing(i, true);
  // A phone 1 day behind (e.g. Hawaii) or ahead (e.g. Kiribati) is fine.
  assert.deepEqual(await birthdayIds(0, await dayFrom(-1)), [users[1]]);
  assert.deepEqual(await birthdayIds(0, await dayFrom(1)), [users[2]]);
  assert.deepEqual(await birthdayIds(0, await serverDay()), []);
  // Anything further away is refused – also a whole year away (the same day and month).
  for (const days of [2, -2, 3, 30, 365, -365]) {
    const error = await rpc(0, 'select * from friends_birthdays_today($1)', [await dayFrom(days)]).then(() => null, (e) => e);
    assert.equal(error?.code, '22023', `${days} days`);
    assert.equal(error?.message, 'That isn\'t today\'s date – check the date on your phone');
  }
  const empty = await rpc(0, 'select * from friends_birthdays_today(null)').then(() => null, (e) => e);
  assert.equal(empty?.code, '22023');
});

test('29 February birthdays show on 28 February in years without a 29 February (and on 29 February in leap years)', async () => {
  await friend(db, users[0], users[1]);
  await friend(db, users[0], users[2]);
  await friend(db, users[0], users[3]);
  await db.query("insert into public.age_checks(user_id, birthday) values ($1, '2004-02-29'), ($2, '2001-02-28'), ($3, '2001-03-01')",
    [users[1], users[2], users[3]]);
  for (const i of [1, 2, 3]) await setSharing(i, true);
  // 2027 has no 29 February: the 29 Feb friend shares 28 Feb with the 28 Feb friend.
  assert.deepEqual(await onDay(0, '2027-02-28'), [users[1], users[2]]);
  assert.deepEqual(await onDay(0, '2027-03-01'), [users[3]]);
  // 2028 has one: each on their own day.
  assert.deepEqual(await onDay(0, '2028-02-28'), [users[2]]);
  assert.deepEqual(await onDay(0, '2028-02-29'), [users[1]]);
  assert.deepEqual(await onDay(0, '2028-03-01'), [users[3]]);
  // 2100 is not a leap year (2000 was).
  assert.deepEqual(await onDay(0, '2100-02-28'), [users[1], users[2]]);
  assert.deepEqual(await onDay(0, '2000-02-28'), [users[2]]);
  // The rule itself.
  const on = async (born, day) => (await one('select private.birthday_on($1::date, $2::date) as yes', [born, day])).yes;
  assert.equal(await on('2004-02-29', '2026-02-28'), true);
  assert.equal(await on('2004-02-29', '2024-02-28'), false);
  assert.equal(await on('2004-02-29', '2024-02-29'), true);
  assert.equal(await on('2004-02-29', '2026-03-01'), false);
  assert.equal(await on('2010-12-31', '2026-12-31'), true);
  assert.equal(await on('2010-12-31', '2027-01-01'), false);
  assert.equal(await on(null, '2026-01-01'), false);
});

test('Nothing gives away the year or the age: only friend ids come back, and the status is only about you', async () => {
  const today = await serverDay();
  await friend(db, users[0], users[1]);
  await bornOn(0, today, 2012);
  await setSharing(0, true);
  // The function's own return type: one column, an id.
  const shape = await one(`select pg_get_function_result(p.oid) as result from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'friends_birthdays_today'`);
  assert.equal(shape.result, 'TABLE(friend_id uuid)');
  const rows = await birthdays(1, today);
  assert.deepEqual(rows, [{ friend_id: users[0] }]);
  assert.deepEqual(Object.keys(rows[0]), ['friend_id']);
  const statusShape = await one(`select pg_get_function_result(p.oid) as result from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'birthday_sharing_status'`);
  assert.equal(statusShape.result, 'jsonb');
  const mine = await status(0);
  assert.deepEqual(Object.keys(mine).sort(), ['asked', 'has_birthday', 'sharing']);
  for (const value of Object.values(mine)) assert.equal(typeof value, 'boolean');
  // The function text itself never hands out the birthday column.
  const source = (await one("select prosrc from pg_proc where proname = 'friends_birthdays_on'")).prosrc;
  assert.match(source, /^\s*select a\.user_id\s/);
});

// ---------------------------------------------------------------------------
// 5. Everything else stays the same
// ---------------------------------------------------------------------------
test('The 18+ rules (public chat, hit ups) use the birthday exactly as before, whatever the switch says', async () => {
  const birthday = (i, years) => rpc(i, "select set_birthday((current_date - make_interval(years => $1))::date)", [years]);
  await birthday(0, 30);
  await birthday(1, 15);
  const before = (await db.query('select * from age_checks order by user_id')).rows;
  const check = async () => {
    assert.equal((await rpc(0, 'select public_chat_status() as s')).rows[0].s, 'ok');
    assert.equal((await rpc(1, 'select public_chat_status() as s')).rows[0].s, 'under_18');
    assert.equal((await rpc(2, 'select public_chat_status() as s')).rows[0].s, 'no_birthday');
    assert.equal((await rpc(0, 'select hit_up_status($1) as s', [users[1]])).rows[0].s, 'unavailable');
    assert.equal((await rpc(1, 'select hit_up_status($1) as s', [users[0]])).rows[0].s, 'under_18');
    assert.equal((await rpc(2, 'select hit_up_status($1) as s', [users[0]])).rows[0].s, 'no_birthday');
  };
  await check();
  for (const i of [0, 1, 2]) await setSharing(i, true);
  await check();
  for (const i of [0, 1, 2]) await setSharing(i, false);
  await check();
  // The switch never touches the saved birthday, and the birthday still can't be changed.
  assert.deepEqual((await db.query('select * from age_checks order by user_id')).rows, before);
  assert.equal(await outcome(birthday(0, 40)), 'Your birthday is already saved');
});

test('Deleting an account deletes its switch, and its birthday is gone from friends at once', async () => {
  const today = await serverDay();
  await friend(db, users[0], users[1]);
  await bornOn(0, today);
  await bornOn(1, today);
  await setSharing(0, true);
  await setSharing(1, true);
  assert.deepEqual(await birthdayIds(1, today), [users[0]]);
  await db.query('delete from auth.users where id = $1', [users[0]]);
  assert.equal(await count('private.birthday_sharing where user_id = $1', [users[0]]), 0);
  assert.equal(await count('age_checks where user_id = $1', [users[0]]), 0);
  assert.equal(await count('private.birthday_sharing where user_id = $1', [users[1]]), 1);
  assert.deepEqual(await birthdays(1, today), []);
});

test('A big friends list is answered with index lookups, not by reading every birthday', async () => {
  const today = await serverDay();
  const many = await seedUsersFrom(8, 200);
  for (const id of many) await friend(db, users[0], id);
  await db.query(`insert into public.age_checks(user_id, birthday)
    select id, make_date(2000, extract(month from $2::date)::int, extract(day from $2::date)::int) from unnest($1::uuid[]) as id`, [many, today]);
  await db.query('insert into private.birthday_sharing(user_id, share_birthday) select unnest($1::uuid[]), true', [many]);
  await db.query('analyze');
  assert.equal((await birthdays(0, today)).length, 200);
  await db.transaction(async (tx) => {
    await tx.exec('set local enable_seqscan = off');
    const plan = (await tx.query(`explain select a.user_id from public.friendships f join public.age_checks a
      on a.user_id = case when f.requester_id = '${users[0]}' then f.addressee_id else f.requester_id end
      join private.birthday_sharing s on s.user_id = a.user_id
      where f.status = 'accepted' and (f.requester_id = '${users[0]}' or f.addressee_id = '${users[0]}')`)).rows.map((r) => r['QUERY PLAN']).join('\n');
    assert.doesNotMatch(plan, /Seq Scan/, plan);
  });
});

// More invented users, numbered after the first ones.
async function seedUsersFrom(start, howMany) {
  const ids = [];
  for (let i = start; i < start + howMany; i++) {
    const id = `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`;
    await db.query('insert into auth.users(id,email,raw_user_meta_data) values ($1,$2,$3)', [
      id, `qa${i}@example.invalid`, { username: `qa_user_${i}`, display_name: `QA ${i}` },
    ]);
    ids.push(id);
  }
  return ids;
}
