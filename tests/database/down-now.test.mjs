// Down now 🟢 (supabase/migrations/20270104000000_down_now.sql): one tap tells your friends you're free.
// It turns off by itself after 1 hour (the server never returns an ended one), or when you tap it off. Only
// you and your friends see it (no blocks either way; older one-tap adds an under-18 never said yes to don't see
// theirs – the lives rule), ghost mode keeps you off the map but not out of the friends list, and it can be turned
// on at most 10 times an hour.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users.
// Nothing here talks to a live project.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import {
  applyMigrationFile, asUser, createLocalDatabase, friend, initializeDatabase, remainingMigrations, seedUsers,
} from './local-db.mjs';

const MIGRATION = '20270104000000_down_now.sql';
// The Plans tab update (18 Dec) goes on top of it on the real server: it lets a Down now last up to 3 hours (the
// new app's set_down – tests/database/plans-tab.test.mjs) and adds a second rule that can only hide rows. The older
// call tested here (set_down_now) is unchanged: 1 hour.
const PLANS_TAB = '20270214000000_plans_tab.sql';
// Not live yet when this update goes out, so this update must work without them.
const NOT_LIVE = ['20261231000000_main_character.sql', '20270102000000_public_chat_text.sql'];
const LIMIT_MESSAGE = 'You\'ve turned on Down now a lot this hour – try again a bit later.';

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
// Turn Down now on or off for person i, as the app does (with the account the screen belongs to).
const turn = async (i, on, expected = users[i]) =>
  (await rpc(i, 'select set_down_now($1, $2) as until', [on, expected])).rows[0].until;
// What person i's app gets back from the table (only what the rule lets them see).
const seen = async (i) => (await rpc(i, 'select id, user_id, until from down_now order by user_id')).rows;
const seenWho = async (i) => (await seen(i)).map((r) => r.user_id);
// Everything in the table (as the owner in the dashboard).
const stored = async () => (await db.query('select * from down_now order by user_id')).rows;
const turnOns = async (i) => (await db.query('select times from private.down_now_turn_ons where user_id = $1', [users[i]])).rows[0]?.times ?? 0;
// Pretends the clock moved on: moves person i's Down now back by some minutes (both times, so the 1-hour check holds).
const goBack = (i, minutes) => db.query(
  'update down_now set started_at = started_at - make_interval(mins => $2), until = until - make_interval(mins => $2) where user_id = $1',
  [users[i], minutes]);
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const count = async (sql, args = []) => (await one(`select count(*)::int as n from ${sql}`, args)).n;

// ---------------------------------------------------------------------------
// 1. The migration itself
// ---------------------------------------------------------------------------
test('Running the migration again changes nothing: one table, its rules, live updates and the tidy-up once', async () => {
  await friend(db, users[0], users[1]);
  await turn(0, true);
  const before = await stored();
  await applyMigrationFile(db, MIGRATION);
  await applyMigrationFile(db, MIGRATION);
  // What was on stays on.
  assert.deepEqual(await stored(), before);
  assert.equal(await count("pg_tables where schemaname = 'public' and tablename = 'down_now'"), 1);
  assert.equal(await count("pg_tables where schemaname = 'private' and tablename = 'down_now_turn_ons'"), 1);
  assert.equal((await one("select relrowsecurity as on from pg_class where oid = 'public.down_now'::regclass")).on, true);
  // Its own rule, for reading only – and the Plans tab update's extra rule ("Real friends only"), which can only
  // hide rows and is still there after this file ran again. Nothing lets the app write.
  assert.deepEqual((await db.query("select policyname, permissive, cmd, roles::text from pg_policies where schemaname = 'public' and tablename = 'down_now' order by 1")).rows, [
    { policyname: 'Friends can see who is down now', permissive: 'PERMISSIVE', cmd: 'SELECT', roles: '{authenticated}' },
    { policyname: 'Real friends only', permissive: 'RESTRICTIVE', cmd: 'SELECT', roles: '{public}' },
  ]);
  assert.equal(await count("pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'down_now'"), 1);
  assert.equal(await count("pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'down_now_turn_ons'"), 0);
  assert.deepEqual((await db.query("select schedule, command from cron.job where jobname = 'peekaboo-down-now-tidy'")).rows,
    [{ schedule: '23 * * * *', command: 'select private.down_now_tidy()' }]);
  // A removed row's live update carries only the key, and the key is the random id – never who it was.
  const key = (await db.query(`select a.attname from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
    where i.indrelid = 'public.down_now'::regclass and i.indisprimary`)).rows.map((r) => r.attname);
  assert.deepEqual(key, ['id']);
  assert.equal((await one("select relreplident from pg_class where oid = 'public.down_now'::regclass")).relreplident, 'd');
  // One row per person at most.
  assert.equal(await count(`pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
    where i.indrelid = 'public.down_now'::regclass and i.indisunique and not i.indisprimary and i.indnatts = 1 and a.attname = 'user_id'`), 1);
  // Every function it adds runs as the server, with a fixed search path.
  const fns = (await db.query(`select p.oid::regprocedure::text as fn, p.prosecdef, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname, p.proname) in (('public', 'set_down_now'), ('private', 'down_now_tidy'), ('private', 'can_see_down_now')) order by 1`)).rows;
  assert.deepEqual(fns.map((f) => f.fn), ['private.can_see_down_now(uuid)', 'private.down_now_tidy()', 'set_down_now(boolean,uuid)']);
  for (const f of fns) {
    assert.equal(f.prosecdef, true, f.fn);
    assert.deepEqual(f.proconfig, ['search_path=""'], f.fn);
  }
});

test('The emergency off switch in the header hides it from the app (code 42501), and running the file again brings it back', async () => {
  await friend(db, users[0], users[1]);
  await turn(0, true);
  try {
    await db.exec('revoke select on public.down_now from authenticated;');
    const error = await rpc(1, 'select id from down_now').then(() => null, (e) => e);
    assert.equal(error?.code, '42501');
  } finally {
    await applyMigrationFile(db, MIGRATION);
  }
  assert.deepEqual(await seenWho(1), [users[0]]);
});

test('Safe on its own: it works on a database without the public chat text or Main Character updates', async () => {
  const other = await initializeDatabase(await PGlite.create(), { includeFixes: false });
  try {
    for (const name of await remainingMigrations()) {
      if (name !== MIGRATION && !NOT_LIVE.includes(name)) await applyMigrationFile(other, name);
    }
    assert.equal((await other.query("select to_regclass('public.public_messages') as t")).rows[0].t, null, 'the public chat text update is left out');
    await applyMigrationFile(other, MIGRATION);
    await applyMigrationFile(other, MIGRATION);
    const people = await seedUsers(other, 3);
    await friend(other, people[0], people[1]);
    const until = (await asUser(other, people[0], (tx) => tx.query('select set_down_now(true, $1) as until', [people[0]]))).rows[0].until;
    assert.ok(until instanceof Date);
    const sees = async (i) => (await asUser(other, people[i], (tx) => tx.query('select user_id from down_now'))).rows.map((r) => r.user_id);
    assert.deepEqual(await sees(1), [people[0]]);
    assert.deepEqual(await sees(2), []);
  } finally { await other.close(); }
});

// ---------------------------------------------------------------------------
// 2. Turning it on and off
// ---------------------------------------------------------------------------
test('Turning it on lasts exactly 1 hour from now, set by the server', async () => {
  const { rows: [r] } = await rpc(0, "select set_down_now(true, $1) as until, now() + interval '1 hour' as expected", [users[0]]);
  assert.equal(r.until.getTime(), r.expected.getTime());
  assert.deepEqual((await db.query("select user_id, until - started_at = interval '1 hour' as one_hour from down_now")).rows,
    [{ user_id: users[0], one_hour: true }]);
  // Even the owner in the dashboard can't save one that lasts longer than 3 hours (the table's limit since the
  // Plans tab update: the new app's "I'm down" lasts 3 hours, this older call still 1 hour).
  await db.query('delete from down_now');
  assert.match(await outcome(db.query("insert into down_now(user_id, until) values($1, now() + interval '181 minutes')", [users[0]])), /down_now_three_hours/);
  assert.match(await outcome(db.query('insert into down_now(user_id, until) values($1, now())', [users[0]])), /down_now_three_hours/);
});

test('The app can only read: writing the table directly is refused, and visitors get nothing', async () => {
  await friend(db, users[0], users[1]);
  await turn(0, true);
  const before = await stored();
  for (const [i, sql, args] of [
    [1, "insert into down_now(user_id, until) values($1, now() + interval '1 hour')", [users[1]]],
    [0, "insert into down_now(user_id, started_at, until) values($1, now() + interval '5 hours', now() + interval '6 hours')", [users[0]]],
    [0, "update down_now set started_at = started_at + interval '5 hours', until = until + interval '5 hours'", []],
    [1, "update down_now set until = now() + interval '1 minute'", []],
    [0, 'delete from down_now', []],
    [1, 'delete from down_now', []],
  ]) {
    assert.match(await outcome(rpc(i, sql, args)), /permission denied/, sql);
  }
  assert.deepEqual(await stored(), before);
  assert.match(await outcome(visitor('select * from down_now')), /permission denied/);
  assert.match(await outcome(visitor('select set_down_now(true, $1)', [users[0]])), /permission denied/);
  // The turn-on count is private.
  assert.match(await outcome(rpc(0, 'select * from private.down_now_turn_ons')), /permission denied/);
});

test('Already on: turning it on again keeps the same hour and the same row, and does not count', async () => {
  const first = await turn(0, true);
  const [row] = await stored();
  // 10 minutes later it is tapped again (on another phone, say).
  await goBack(0, 10);
  const moved = (await stored())[0].until;
  for (let n = 0; n < 15; n++) assert.equal((await turn(0, true)).getTime(), moved.getTime());
  assert.equal(moved.getTime(), first.getTime() - 10 * 60 * 1000, 'not stretched to a new hour');
  const rows = await stored();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].id, row.id);
  assert.equal(await turnOns(0), 1);
});

test('Turning it off deletes it at once; off while off is fine; each new turn-on gets a new random id', async () => {
  await friend(db, users[0], users[1]);
  await turn(0, true);
  const firstId = (await stored())[0].id;
  assert.equal(await turn(0, false), null);
  assert.deepEqual(await stored(), []);
  assert.deepEqual(await seen(1), []);
  assert.equal(await turn(0, false), null);
  // No answer (null) means off too.
  await turn(0, true);
  const secondId = (await stored())[0].id;
  assert.notEqual(secondId, firstId);
  assert.equal(await turn(0, null), null);
  assert.deepEqual(await stored(), []);
});

test('Logged out, or a screen from another account, is refused (on and off)', async () => {
  await turn(0, true);
  const before = await stored();
  assert.equal(await outcome(loggedOut('select set_down_now(true, $1)', [users[0]])), 'Please log in again');
  assert.equal(await outcome(loggedOut('select set_down_now(false, $1)', [users[0]])), 'Please log in again');
  for (const on of [true, false]) {
    assert.equal(await outcome(turn(0, on, users[1])), 'Your login has changed - please try again');
    assert.equal(await outcome(turn(0, on, null)), 'Your login has changed - please try again');
    // Person 1's phone can't change person 0's Down now either.
    assert.equal(await outcome(turn(1, on, users[0])), 'Your login has changed - please try again');
  }
  assert.deepEqual(await stored(), before);
});

test('A banned account (or one without a profile) cannot turn it on, but can always turn it off', async () => {
  await turn(0, true);
  await db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [users[0]]);
  assert.equal(await outcome(turn(0, false)), 'ok');
  assert.deepEqual(await stored(), []);
  assert.equal(await outcome(turn(0, true)), "Down now isn't available on your account right now.");
  assert.deepEqual(await stored(), []);
  assert.equal(await turnOns(0), 1, 'a refused try is not counted');
  // A ban that has ended doesn't stop it.
  await db.query("update auth.users set banned_until = now() - interval '1 day' where id = $1", [users[0]]);
  assert.equal(await outcome(turn(0, true)), 'ok');
  // No profile (left over from a half-made account).
  await db.query('delete from profiles where id = $1', [users[2]]);
  assert.equal(await outcome(turn(2, true)), "Down now isn't available on your account right now.");
  assert.equal(await outcome(turn(2, false)), 'ok');
});

test('At most 10 turn-ons an hour; the 11th is refused with a clear message, and an hour later it works again', async () => {
  for (let n = 1; n <= 10; n++) {
    assert.ok(await turn(0, true), `turn-on ${n}`);
    assert.equal(await turn(0, false), null);
  }
  const refused = await outcome(turn(0, true));
  assert.equal(refused, LIMIT_MESSAGE);
  // The app swaps any message with these words for its own one (src/lib/errors.ts), so the server avoids them.
  assert.doesNotMatch(refused, /too many|rate limit/i);
  assert.deepEqual(await stored(), []);
  assert.equal(await turnOns(0), 10, 'a refused try does not add to the count');
  assert.equal(await outcome(turn(0, true)), LIMIT_MESSAGE);
  // Off is always fine, and someone else's limit is their own.
  assert.equal(await outcome(turn(0, false)), 'ok');
  assert.equal(await outcome(turn(1, true)), 'ok');
  // An hour later the count starts again.
  await db.query("update private.down_now_turn_ons set since = since - interval '61 minutes' where user_id = $1", [users[0]]);
  assert.equal(await outcome(turn(0, true)), 'ok');
  assert.equal(await turnOns(0), 1);
});

// ---------------------------------------------------------------------------
// 3. Who sees it
// ---------------------------------------------------------------------------
test('Only you and your friends see it – never strangers, people with only a request, or anyone in a block', async () => {
  await friend(db, users[0], users[1]);
  // A request person 0 sent, and one sent to person 0: not friends yet.
  assert.equal((await rpc(0, 'select send_friend_request($1) as s', [users[3]])).rows[0].s, 'pending');
  assert.equal((await rpc(4, 'select send_friend_request($1) as s', [users[0]])).rows[0].s, 'pending');
  // Friendship rows that are still there (made in the dashboard), but with a block either way.
  await friend(db, users[0], users[5]);
  await db.query('insert into blocks(blocker_id, blocked_id) values($1, $2)', [users[0], users[5]]);
  await friend(db, users[0], users[6]);
  await db.query('insert into blocks(blocker_id, blocked_id) values($1, $2)', [users[6], users[0]]);
  await turn(0, true);
  assert.deepEqual(await seenWho(0), [users[0]], 'you see your own');
  assert.deepEqual(await seenWho(1), [users[0]], 'a friend sees it');
  for (const i of [2, 3, 4, 5, 6]) assert.deepEqual(await seen(i), [], `person ${i}`);
  // A friend only gets the three things the app asks for.
  assert.deepEqual(Object.keys((await seen(1))[0]).sort(), ['id', 'until', 'user_id']);
});

test('Blocking or unfriending hides it at once, both ways', async () => {
  await friend(db, users[0], users[1]);
  await friend(db, users[0], users[2]);
  for (const i of [0, 1, 2]) await turn(i, true);
  assert.deepEqual(await seenWho(0), [users[0], users[1], users[2]]);
  // Person 1 blocks person 0 (as the app does).
  await rpc(1, 'select block_user($1, $2)', [users[0], users[1]]);
  assert.deepEqual(await seenWho(0), [users[0], users[2]]);
  assert.deepEqual(await seenWho(1), [users[1]]);
  // Person 2 unfriends person 0.
  await rpc(2, 'delete from friendships where $1 in (requester_id, addressee_id)', [users[0]]);
  assert.deepEqual(await seenWho(0), [users[0]]);
  assert.deepEqual(await seenWho(2), [users[2]]);
});

test('Teens: an adult only sees a teen\'s Down now after the teen said yes to the friend request', async () => {
  const birthday = (i, years) => rpc(i, 'select set_birthday((current_date - make_interval(years => $1))::date)', [years]);
  await birthday(0, 30);
  await birthday(1, 15);
  // The teen's account is public, but adding them still only sends a request.
  assert.equal((await rpc(0, 'select send_friend_request($1) as s', [users[1]])).rows[0].s, 'pending');
  await turn(1, true);
  await turn(0, true);
  assert.deepEqual(await seenWho(0), [users[0]]);
  assert.deepEqual(await seenWho(1), [users[1]]);
  const request = (await one('select id from friendships where requester_id = $1 and addressee_id = $2', [users[0], users[1]])).id;
  await rpc(1, 'select respond_to_friend_request($1, true)', [request]);
  assert.deepEqual(await seenWho(0), [users[0], users[1]]);
  assert.deepEqual(await seenWho(1), [users[0], users[1]]);
});

test('Teens: an older one-tap add an under-18 never said yes to never sees their Down now (the lives rule), even in ghost mode', async () => {
  const birthday = (i, years) => rpc(i, 'select set_birthday((current_date - make_interval(years => $1))::date)', [years]);
  await birthday(0, 30);
  await birthday(1, 14);
  await birthday(2, 30);
  // Person 0 added the 14-year-old in one tap before 6 Nov (a friendship that was accepted straight away), so it is
  // on the list the lives update made. Person 2 is a friend the teen said yes to.
  await friend(db, users[0], users[1]);
  await friend(db, users[2], users[1]);
  await db.query('insert into private.live_unconfirmed_friends(teen, other) values($1, $2)', [users[1], users[0]]);
  await turn(1, true);
  await turn(0, true);
  assert.deepEqual(await seenWho(0), [users[0]], 'the one-tap adult sees nothing of the teen');
  assert.deepEqual(await seenWho(2), [users[1]], 'a friend the teen said yes to sees it');
  // Since the Plans tab update (18 Dec) it is checked both ways: the teen doesn't see that adult's either. (This
  // file's own rule alone would still show it – the extra "Real friends only" rule hides it.)
  assert.deepEqual(await seenWho(1), [users[1]]);
  assert.equal((await rpc(1, 'select private.can_see_down_now($1) as ok', [users[0]])).rows[0].ok, true);
  // Ghost mode changes nothing about that.
  await rpc(1, 'update profiles set location_sharing = false where id = $1', [users[1]]);
  assert.deepEqual(await seenWho(0), [users[0]]);
  // The same for an account with no saved birthday (it counts as under 18).
  await friend(db, users[0], users[3]);
  await db.query('insert into private.live_unconfirmed_friends(teen, other) values($1, $2)', [users[3], users[0]]);
  await turn(3, true);
  assert.deepEqual(await seenWho(0), [users[0]]);
  // The owner gives that friendship back (deletes its row): now the adult sees it.
  await db.query('delete from private.live_unconfirmed_friends where teen = $1 and other = $2', [users[1], users[0]]);
  assert.deepEqual(await seenWho(0), [users[0], users[1]]);
  // The check can't be run by visitors, and app users only learn what the rule already shows them.
  assert.match(await outcome(visitor('select private.can_see_down_now($1)', [users[1]])), /permission denied/);
  assert.equal((await rpc(0, 'select private.can_see_down_now($1) as ok', [users[3]])).rows[0].ok, false);
  assert.equal((await rpc(0, 'select private.can_see_down_now($1) as ok', [users[0]])).rows[0].ok, true);
  assert.equal((await loggedOut('select private.can_see_down_now($1) as ok', [users[0]])).rows[0].ok, false);
});

test('After 1 hour it is gone for everyone, even before the tidy-up; turning it on again starts a new one', async () => {
  await friend(db, users[0], users[1]);
  await turn(0, true);
  const firstId = (await stored())[0].id;
  await goBack(0, 61);
  assert.deepEqual(await seen(0), []);
  assert.deepEqual(await seen(1), []);
  assert.equal((await stored()).length, 1, 'still stored until the tidy-up');
  // Turning it on again: a new hour with a new random id.
  const { rows: [r] } = await rpc(0, "select set_down_now(true, $1) as until, now() + interval '1 hour' as expected", [users[0]]);
  assert.equal(r.until.getTime(), r.expected.getTime());
  const rows = await stored();
  assert.equal(rows.length, 1);
  assert.notEqual(rows[0].id, firstId);
  assert.deepEqual(await seenWho(1), [users[0]]);
});

test('Ghost mode: no spot on the friend map, but friends still see Down now (for their friends list)', async () => {
  await friend(db, users[0], users[1]);
  await friend(db, users[1], users[2]);
  const spots = async (i) => (await rpc(i, 'select user_id from locations order by user_id')).rows.map((r) => r.user_id);
  // Person 0 shares their location and has a spot.
  await rpc(0, 'update profiles set location_sharing = true where id = $1', [users[0]]);
  await rpc(0, 'insert into locations(user_id, latitude, longitude) values($1, 43.6, -79.4)', [users[0]]);
  await turn(0, true);
  assert.deepEqual(await spots(1), [users[0]]);
  assert.deepEqual(await seenWho(1), [users[0]]);
  // Ghost mode on: the spot is gone (so no bubble on the map), Down now stays for the friends list.
  await rpc(0, 'update profiles set location_sharing = false where id = $1', [users[0]]);
  assert.deepEqual(await spots(1), []);
  assert.deepEqual(await spots(0), [], 'ghost mode deletes the spot itself');
  assert.deepEqual(await seenWho(1), [users[0]]);
  assert.equal((await stored()).length, 1, 'ghost mode does not delete Down now');
  // Ghost mode stops a new spot being saved, so Down now can't bring a bubble back.
  assert.match(await outcome(rpc(0, 'insert into locations(user_id, latitude, longitude) values($1, 43.6, -79.4)', [users[0]])), /row-level security/);
  // Someone who never shared their location: Down now shows, a spot never does.
  await turn(2, true);
  assert.deepEqual(await spots(1), []);
  assert.deepEqual(await seenWho(1), [users[0], users[2]]);
});

// ---------------------------------------------------------------------------
// 4. Deleting accounts and the tidy-up
// ---------------------------------------------------------------------------
test('Deleting an account deletes its Down now and its turn-on count', async () => {
  await turn(0, true);
  await turn(1, true);
  await db.query('delete from auth.users where id = $1', [users[0]]);
  assert.deepEqual((await stored()).map((r) => r.user_id), [users[1]]);
  assert.equal(await count('private.down_now_turn_ons where user_id = $1', [users[0]]), 0);
  assert.equal(await turnOns(1), 1);
});

test('The tidy-up deletes ended ones and old counts and keeps the rest; app users cannot run it', async () => {
  await turn(0, true);              // still on
  await turn(1, true);              // ended (below)
  await goBack(1, 61);
  await turn(2, true);
  await turn(2, false);             // off, count from now
  await turn(3, true);
  await turn(3, false);
  await db.query("update private.down_now_turn_ons set since = since - interval '61 minutes' where user_id in ($1, $2)", [users[1], users[3]]);
  await db.query('select private.down_now_tidy()');
  assert.deepEqual((await stored()).map((r) => r.user_id), [users[0]]);
  const counts = (await db.query('select user_id from private.down_now_turn_ons order by user_id')).rows.map((r) => r.user_id);
  assert.deepEqual(counts, [users[0], users[2]]);
  assert.match(await outcome(rpc(0, 'select private.down_now_tidy()')), /permission denied/);
  assert.match(await outcome(visitor('select private.down_now_tidy()')), /permission denied/);
});
