// See who's online 🟢 (supabase/migrations/20270108000000_online.sql): while the app is open it tells the server
// "I'm here" (i_am_here, saved at most every 30 seconds), and friends_online hands out when your friends last had
// the app open – the last 47 hours since 20270110000000_online_two_days.sql (the last 60 minutes before it). Friends
// only: no strangers, no requests, nobody in a block (either way), no banned accounts, and the lives rule for older
// one-tap adds of under-18s. The "Show when I'm online" switch is on unless you turn it off; off hides you AND hides
// everyone from you, and deletes your saved time.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users.
// Nothing here talks to a live project.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import {
  applyMigrationFile, asUser, createLocalDatabase, friend, initializeDatabase, remainingMigrations, seedUsers,
} from './local-db.mjs';

const MIGRATION = '20270108000000_online.sql';
// "How long ago" for up to 2 days: re-makes friends_online() with a 47-hour window (nothing else changes).
const TWO_DAYS = '20270110000000_online_two_days.sql';
// Not live yet when this update goes out, so this update must work without it.
const NOT_LIVE = ['20261231000000_main_character.sql'];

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
// Person i's app says "I'm here" (gives back whether friends can see them).
const here = async (i) => (await rpc(i, 'select i_am_here() as shown')).rows[0].shown;
// What person i's app gets back: the friends who had the app open in the last 47 hours.
const online = async (i) => (await rpc(i, 'select friend_id, seen_at from friends_online() order by friend_id')).rows;
const onlineWho = async (i) => (await online(i)).map((r) => r.friend_id);
// Person i's switch.
const setShow = async (i, show, expected = users[i]) =>
  (await rpc(i, 'select set_show_online($1, $2) as show', [show, expected])).rows[0].show;
const myShow = async (i) => (await rpc(i, 'select my_show_online() as show')).rows[0].show;
// What's saved (as the owner in the dashboard).
const seenRow = async (i) => (await db.query('select seen_at from private.last_seen where user_id = $1', [users[i]])).rows[0]?.seen_at ?? null;
// Pretends the clock moved on: moves person i's saved time back by some seconds.
const goBack = (i, seconds) => db.query(
  'update private.last_seen set seen_at = seen_at - make_interval(secs => $2) where user_id = $1', [users[i], seconds]);
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const count = async (sql, args = []) => (await one(`select count(*)::int as n from ${sql}`, args)).n;

// ---------------------------------------------------------------------------
// 1. The migration itself
// ---------------------------------------------------------------------------
test('Running the migration again changes nothing: two private tables, four functions and the hourly tidy-up once', async () => {
  await friend(db, users[0], users[1]);
  await here(0);
  await setShow(2, false);
  const before = (await db.query('select * from private.last_seen order by user_id')).rows;
  const settingsBefore = (await db.query('select user_id, show_online from private.online_settings order by user_id')).rows;
  await applyMigrationFile(db, MIGRATION);
  await applyMigrationFile(db, MIGRATION);
  // Running 20270108000000 again brings back its 1-hour friends_online(), so the 2-day file is run after it again.
  await applyMigrationFile(db, TWO_DAYS);
  assert.deepEqual((await db.query('select * from private.last_seen order by user_id')).rows, before);
  assert.deepEqual((await db.query('select user_id, show_online from private.online_settings order by user_id')).rows, settingsBefore);
  assert.equal(await count("pg_tables where schemaname = 'private' and tablename in ('last_seen', 'online_settings')"), 2);
  assert.equal(await count("pg_tables where schemaname = 'public' and tablename in ('last_seen', 'online_settings')"), 0);
  // Neither is sent out as live updates.
  assert.equal(await count("pg_publication_tables where pubname = 'supabase_realtime' and tablename in ('last_seen', 'online_settings')"), 0);
  assert.deepEqual((await db.query("select schedule, command from cron.job where jobname = 'peekaboo-online-tidy'")).rows,
    [{ schedule: '37 * * * *', command: 'select private.online_tidy()' }]);
  // Its own minute: no other job runs at :37.
  assert.equal(await count("cron.job where jobname <> 'peekaboo-online-tidy' and split_part(schedule, ' ', 1) = '37'"), 0);
  // Every function it adds runs as the server, with a fixed search path.
  const fns = (await db.query(`select p.oid::regprocedure::text as fn, p.prosecdef, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname, p.proname) in (('public', 'i_am_here'), ('public', 'friends_online'), ('public', 'my_show_online'),
      ('public', 'set_show_online'), ('private', 'shows_online'), ('private', 'online_tidy')) order by 1`)).rows;
  assert.deepEqual(fns.map((f) => f.fn), ['friends_online()', 'i_am_here()', 'my_show_online()', 'private.online_tidy()',
    'private.shows_online(uuid)', 'set_show_online(boolean,uuid)']);
  for (const f of fns) {
    assert.equal(f.prosecdef, true, f.fn);
    assert.deepEqual(f.proconfig, ['search_path=""'], f.fn);
  }
});

test('Only logged-in app users can run the four functions; nobody can read or write the tables directly', async () => {
  await friend(db, users[0], users[1]);
  await here(0);
  for (const sql of ['select i_am_here()', 'select * from friends_online()', 'select my_show_online()']) {
    assert.match(await outcome(visitor(sql)), /permission denied/, sql);
    assert.equal(await outcome(loggedOut(sql)), 'Please log in again', sql);
  }
  assert.match(await outcome(visitor('select set_show_online(true, $1)', [users[0]])), /permission denied/);
  assert.equal(await outcome(loggedOut('select set_show_online(true, $1)', [users[0]])), 'Please log in again');
  for (const [i, sql, args] of [
    [1, 'select * from private.last_seen', []],
    [0, 'select * from private.online_settings', []],
    [0, 'insert into private.last_seen(user_id, seen_at) values($1, now())', [users[1]]],
    [0, "update private.last_seen set seen_at = now() + interval '1 day'", []],
    [0, 'delete from private.last_seen', []],
    [0, 'insert into private.online_settings(user_id, show_online) values($1, false)', [users[1]]],
    [1, 'select private.shows_online($1)', [users[0]]],
    [1, 'select private.online_tidy()', []],
  ]) {
    assert.match(await outcome(rpc(i, sql, args)), /permission denied/, sql);
  }
  for (const sql of ['select * from private.last_seen', 'select private.online_tidy()']) {
    assert.match(await outcome(visitor(sql)), /permission denied/, sql);
  }
  assert.equal((await one('select count(*)::int as n from private.last_seen')).n, 1);
});

test('The emergency off switch hides it from the app (code 42501), and running the file again brings it back', async () => {
  await friend(db, users[0], users[1]);
  await here(0);
  try {
    await db.exec('revoke execute on function public.friends_online() from authenticated;');
    const error = await rpc(1, 'select * from friends_online()').then(() => null, (e) => e);
    assert.equal(error?.code, '42501');
  } finally {
    await applyMigrationFile(db, MIGRATION);
    await applyMigrationFile(db, TWO_DAYS);
  }
  assert.deepEqual(await onlineWho(1), [users[0]]);
  // The 2-day file on its own also gives friends_online back (it has the same grant).
  try {
    await db.exec('revoke execute on function public.friends_online() from authenticated;');
    await applyMigrationFile(db, TWO_DAYS);
    assert.deepEqual(await onlineWho(1), [users[0]]);
  } finally {
    await applyMigrationFile(db, TWO_DAYS);
  }
});

test('Safe on its own: it works on a database without the Main Character update', async () => {
  const other = await initializeDatabase(await PGlite.create(), { includeFixes: false });
  try {
    for (const name of await remainingMigrations()) {
      if (name !== MIGRATION && name !== TWO_DAYS && !NOT_LIVE.includes(name)) await applyMigrationFile(other, name);
    }
    await applyMigrationFile(other, MIGRATION);
    await applyMigrationFile(other, MIGRATION);
    await applyMigrationFile(other, TWO_DAYS);
    const people = await seedUsers(other, 3);
    await friend(other, people[0], people[1]);
    const as = (i, sql) => asUser(other, people[i], (tx) => tx.query(sql));
    assert.equal((await as(0, 'select i_am_here() as shown')).rows[0].shown, true);
    assert.deepEqual((await as(1, 'select friend_id from friends_online()')).rows.map((r) => r.friend_id), [people[0]]);
    assert.deepEqual((await as(2, 'select friend_id from friends_online()')).rows, []);
  } finally { await other.close(); }
});

// ---------------------------------------------------------------------------
// 2. Saying "I'm here"
// ---------------------------------------------------------------------------
test('"I\'m here" saves the server\'s time, and at most once every 30 seconds', async () => {
  const { rows: [first] } = await rpc(0, 'select i_am_here() as shown, now() as at');
  assert.equal(first.shown, true);
  assert.equal((await seenRow(0)).getTime(), first.at.getTime());
  // Many more calls straight away change nothing.
  await goBack(0, 10);
  const kept = await seenRow(0);
  for (let n = 0; n < 20; n++) assert.equal(await here(0), true);
  assert.equal((await seenRow(0)).getTime(), kept.getTime(), 'not saved again within 30 seconds');
  // 25 seconds after the saved time: still not saved again.
  await goBack(0, 15);
  const at25 = await seenRow(0);
  await here(0);
  assert.equal((await seenRow(0)).getTime(), at25.getTime());
  // 30 seconds or more: saved again, with the server's time now.
  await goBack(0, 5);
  const { rows: [again] } = await rpc(0, 'select i_am_here() as shown, now() as at');
  assert.equal(again.shown, true);
  assert.equal((await seenRow(0)).getTime(), again.at.getTime());
  assert.equal(await count('private.last_seen'), 1, 'one row per person');
});

test('A banned account, or one without a profile, saves nothing', async () => {
  await friend(db, users[0], users[1]);
  await db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [users[0]]);
  assert.equal(await here(0), false);
  assert.equal(await seenRow(0), null);
  // A ban that has ended doesn't stop it.
  await db.query("update auth.users set banned_until = now() - interval '1 day' where id = $1", [users[0]]);
  assert.equal(await here(0), true);
  assert.deepEqual(await onlineWho(1), [users[0]]);
  // Banned while a time is saved: friends don't get it any more.
  await db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [users[0]]);
  assert.deepEqual(await onlineWho(1), []);
  // A banned account sees nobody either (until the ban ends).
  await db.query("update auth.users set banned_until = null where id = $1", [users[0]]);
  await here(1);
  assert.deepEqual(await onlineWho(0), [users[1]]);
  await db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [users[0]]);
  assert.deepEqual(await online(0), []);
  // No profile (left over from a half-made account).
  await db.query('delete from profiles where id = $1', [users[2]]);
  assert.equal(await here(2), false);
  assert.equal(await seenRow(2), null);
});

// ---------------------------------------------------------------------------
// 3. Who sees it
// ---------------------------------------------------------------------------
test('Friends see each other; strangers, requests either way and anyone in a block (either way) do not', async () => {
  await friend(db, users[0], users[1]);
  // A request person 0 sent, and one sent to person 0: not friends yet.
  assert.equal((await rpc(0, 'select send_friend_request($1) as s', [users[3]])).rows[0].s, 'pending');
  assert.equal((await rpc(4, 'select send_friend_request($1) as s', [users[0]])).rows[0].s, 'pending');
  // Friendship rows that are still there (made in the dashboard), but with a block either way.
  await friend(db, users[0], users[5]);
  await db.query('insert into blocks(blocker_id, blocked_id) values($1, $2)', [users[0], users[5]]);
  await friend(db, users[0], users[6]);
  await db.query('insert into blocks(blocker_id, blocked_id) values($1, $2)', [users[6], users[0]]);
  for (const i of [0, 1, 2, 3, 4, 5, 6]) await here(i);
  assert.deepEqual(await onlineWho(0), [users[1]], 'only the real friend – and never yourself');
  assert.deepEqual(await onlineWho(1), [users[0]]);
  for (const i of [2, 3, 4, 5, 6]) assert.deepEqual(await online(i), [], `person ${i}`);
  // A friend only gets the three things the app asks for, and the time is the one the server saved.
  const [row] = (await rpc(1, 'select * from friends_online()')).rows;
  assert.deepEqual(Object.keys(row).sort(), ['friend_id', 'seconds_ago', 'seen_at']);
  assert.equal(row.seen_at.getTime(), (await seenRow(0)).getTime());
});

test('Blocking or unfriending hides it at once, both ways', async () => {
  await friend(db, users[0], users[1]);
  await friend(db, users[0], users[2]);
  for (const i of [0, 1, 2]) await here(i);
  assert.deepEqual(await onlineWho(0), [users[1], users[2]]);
  await rpc(1, 'select block_user($1, $2)', [users[0], users[1]]);
  assert.deepEqual(await onlineWho(0), [users[2]]);
  assert.deepEqual(await onlineWho(1), []);
  await rpc(2, 'delete from friendships where $1 in (requester_id, addressee_id)', [users[0]]);
  assert.deepEqual(await onlineWho(0), []);
  assert.deepEqual(await onlineWho(2), []);
});

test('Teens: an older one-tap add an under-18 never said yes to doesn\'t see when the teen is online (the lives rule)', async () => {
  const birthday = (i, years) => rpc(i, 'select set_birthday((current_date - make_interval(years => $1))::date)', [years]);
  await birthday(0, 30);
  await birthday(1, 14);
  await birthday(2, 30);
  await friend(db, users[0], users[1]);
  await friend(db, users[2], users[1]);
  await db.query('insert into private.live_unconfirmed_friends(teen, other) values($1, $2)', [users[1], users[0]]);
  for (const i of [0, 1, 2]) await here(i);
  assert.deepEqual(await onlineWho(0), [], 'the one-tap adult sees nothing of the teen');
  assert.deepEqual(await onlineWho(2), [users[1]], 'a friend the teen said yes to sees it');
  // The teen still sees the adult (the rule only keeps adults away from teens).
  assert.deepEqual(await onlineWho(1), [users[0], users[2]]);
  // The owner gives that friendship back (deletes its row): now the adult sees it.
  await db.query('delete from private.live_unconfirmed_friends where teen = $1 and other = $2', [users[1], users[0]]);
  assert.deepEqual(await onlineWho(0), [users[1]]);
});

test('"How long ago" comes from the server\'s clock (so a phone with a wrong clock still shows it right)', async () => {
  await friend(db, users[0], users[1]);
  await here(0);
  const ago = async () => (await rpc(1, 'select seconds_ago from friends_online()')).rows[0].seconds_ago;
  assert.ok((await ago()) <= 1, 'just now');
  await goBack(0, 95);
  assert.ok([95, 96].includes(await ago()), 'a minute and a half ago');
  await goBack(0, 41 * 60);
  const later = await ago();
  assert.ok(later >= 41 * 60 + 95 && later <= 41 * 60 + 96, String(later));
  // Hours and days ago too (up to 47 hours): "Active 3h ago", "Active 1d ago".
  await goBack(0, 3 * 3600 - 41 * 60 - 95);
  assert.ok([3 * 3600, 3 * 3600 + 1].includes(await ago()), 'three hours ago');
  await goBack(0, 43 * 3600);
  assert.ok([46 * 3600, 46 * 3600 + 1].includes(await ago()), '46 hours ago');
  // Whole seconds, never less than 0 (a time saved in this same moment).
  const { rows: [type] } = await db.query(`select format_type(t, null) as t from pg_proc p, unnest(p.proallargtypes) t
    where p.proname = 'friends_online' offset 2 limit 1`);
  assert.equal(type.t, 'integer');
});

test('Only the last 47 hours are handed out (everything the server still keeps), with the right "how long ago"', async () => {
  await friend(db, users[0], users[1]);
  await here(0);
  const ago = async () => (await rpc(1, 'select seconds_ago from friends_online()')).rows.map((r) => r.seconds_ago);
  await goBack(0, 61 * 60);
  assert.deepEqual(await onlineWho(1), [users[0]], 'an hour ago: still there now ("Active 1h ago")');
  await goBack(0, 46 * 3600 - 61 * 60);
  assert.deepEqual(await onlineWho(1), [users[0]], '46 hours ago: still there ("Active 1d ago")');
  const [at46] = await ago();
  assert.ok(at46 >= 46 * 3600 && at46 <= 46 * 3600 + 1, String(at46));
  // A second under 47 hours: still there. 47 hours: gone.
  await goBack(0, 3600 - 2);
  assert.deepEqual(await onlineWho(1), [users[0]], 'just under 47 hours ago');
  await goBack(0, 3);
  assert.deepEqual(await onlineWho(1), [], 'just over 47 hours ago: gone');
  assert.ok(await seenRow(0), 'still stored until the hourly tidy-up');
  // Opening the app again brings it back.
  await here(0);
  assert.deepEqual(await onlineWho(1), [users[0]]);
});

test('Two days: the same friends_online() as before (same answer, rules and grants), only the window is 47 hours', async () => {
  const fn = async (database = db) => (await database.query(`select p.prosrc, p.prosecdef, p.proconfig, p.provolatile,
      l.lanname, pg_get_function_result(p.oid) as result, pg_get_function_identity_arguments(p.oid) as args,
      md5(p.prosrc) as md5, has_function_privilege('anon', p.oid, 'execute') as anon,
      has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
      has_function_privilege('public', p.oid, 'execute') as everyone
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace join pg_language l on l.oid = p.prolang
    where n.nspname = 'public' and p.proname = 'friends_online'`)).rows;
  const now = await fn();
  assert.equal(now.length, 1, 'one friends_online(), no second copy');
  const [two] = now;
  // A database with only the first file: the 1-hour version, with everything else the same.
  const other = await initializeDatabase(await PGlite.create(), { includeFixes: false });
  try {
    for (const name of await remainingMigrations()) {
      if (name !== TWO_DAYS && !NOT_LIVE.includes(name)) await applyMigrationFile(other, name);
    }
    const [one] = await fn(other);
    assert.equal(two.prosrc, one.prosrc.replace("interval '60 minutes'", "interval '47 hours'"), 'only the window changed');
    assert.notEqual(two.prosrc, one.prosrc);
    for (const key of ['prosecdef', 'proconfig', 'provolatile', 'lanname', 'result', 'args', 'anon', 'authenticated', 'everyone']) {
      assert.deepEqual(two[key], one[key], key);
    }
    // Before the 2-day file a 2-hour-old time isn't handed out; after it, it is. Running it twice changes nothing.
    const people = await seedUsers(other, 2);
    await friend(other, people[0], people[1]);
    await asUser(other, people[0], (tx) => tx.query('select i_am_here()'));
    await other.query("update private.last_seen set seen_at = seen_at - interval '2 hours'");
    const seen = async () => (await asUser(other, people[1], (tx) => tx.query('select friend_id, seconds_ago from friends_online()'))).rows;
    assert.deepEqual(await seen(), []);
    await applyMigrationFile(other, TWO_DAYS);
    assert.deepEqual((await seen()).map((r) => r.friend_id), [people[0]]);
    const once = await fn(other);
    await applyMigrationFile(other, TWO_DAYS);
    assert.deepEqual(await fn(other), once, 'running it again changes nothing');
    assert.deepEqual(once, now, 'the same as on the full database');
  } finally { await other.close(); }
  assert.equal(two.anon, false, 'visitors can never run it');
  assert.equal(two.everyone, false);
  assert.equal(two.authenticated, true);
  assert.equal(two.result, 'TABLE(friend_id uuid, seen_at timestamp with time zone, seconds_ago integer)');
  assert.equal(two.args, '');
  assert.equal(two.prosecdef, true);
  assert.deepEqual(two.proconfig, ['search_path=""']);
  assert.equal(two.provolatile, 's');
  // The tidy-up is untouched: still every hour, still 47 hours.
  assert.deepEqual((await db.query("select schedule, command from cron.job where jobname = 'peekaboo-online-tidy'")).rows,
    [{ schedule: '37 * * * *', command: 'select private.online_tidy()' }]);
});

test('Two days: on a database without See who\'s online, the 2-day file stops with a clear message and changes nothing', async () => {
  const other = await initializeDatabase(await PGlite.create(), { includeFixes: false });
  try {
    for (const name of await remainingMigrations()) {
      if (name !== MIGRATION && name !== TWO_DAYS && !NOT_LIVE.includes(name)) await applyMigrationFile(other, name);
    }
    await assert.rejects(() => applyMigrationFile(other, TWO_DAYS), /Run 20270108000000_online\.sql first/);
    assert.equal((await other.query("select to_regprocedure('public.friends_online()') as f")).rows[0].f, null);
  } finally { await other.close(); }
});

test('Two days: every rule still holds for older times – strangers, requests, blocks, banned, the switch and the teen rule', async () => {
  const birthday = (i, years) => rpc(i, 'select set_birthday((current_date - make_interval(years => $1))::date)', [years]);
  await friend(db, users[0], users[1]);
  await friend(db, users[0], users[2]);
  await friend(db, users[0], users[3]);
  await friend(db, users[0], users[4]);
  await friend(db, users[5], users[0]);
  assert.equal((await rpc(6, 'select send_friend_request($1) as s', [users[0]])).rows[0].s, 'pending');
  // 2: blocked by person 0. 3: banned. 4: switch off. 5: a teen who never said yes to person 0's one-tap add.
  await birthday(0, 30);
  await birthday(5, 14);
  await db.query('insert into private.live_unconfirmed_friends(teen, other) values($1, $2)', [users[5], users[0]]);
  for (const i of [0, 1, 2, 3, 4, 5, 6, 7]) await here(i);
  await db.query('insert into blocks(blocker_id, blocked_id) values($1, $2)', [users[0], users[2]]);
  await db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [users[3]]);
  await db.query('insert into private.online_settings(user_id, show_online) values($1, false)', [users[4]]);
  // Everyone was last on 30 hours ago ("Active 1d ago").
  await db.query("update private.last_seen set seen_at = now() - interval '30 hours'");
  assert.deepEqual(await onlineWho(0), [users[1]], 'only the real friend, never the blocked, banned, hidden or a request');
  const [row] = (await rpc(0, 'select seconds_ago from friends_online()')).rows;
  assert.equal(row.seconds_ago, 30 * 3600);
  for (const i of [2, 6, 7]) assert.deepEqual(await online(i), [], `person ${i}`);
  // The teen still sees the adult; the adult doesn't see the teen.
  assert.deepEqual(await onlineWho(5), [users[0]]);
  // A banned account sees nobody either.
  assert.deepEqual(await online(3), []);
  // Your own switch off: you see nobody (fair both ways), and your time is gone at once.
  await setShow(1, false);
  assert.deepEqual(await online(1), []);
  assert.deepEqual(await onlineWho(0), []);
});

// ---------------------------------------------------------------------------
// 4. The "Show when I'm online" switch
// ---------------------------------------------------------------------------
test('The switch is on unless you turn it off, and only you can change yours', async () => {
  assert.equal(await myShow(0), true);
  assert.equal(await setShow(0, false), false);
  assert.equal(await myShow(0), false);
  assert.equal(await myShow(1), true, 'someone else keeps theirs');
  assert.equal(await setShow(0, true), true);
  assert.equal(await myShow(0), true);
  assert.equal(await count('private.online_settings'), 1, 'one row per person at most');
  // A screen from another account, no answer, or no account to change.
  assert.equal(await outcome(setShow(0, false, users[1])), 'Your login has changed - please try again');
  assert.equal(await outcome(setShow(0, false, null)), 'Your login has changed - please try again');
  assert.equal(await outcome(setShow(1, false, users[0])), 'Your login has changed - please try again');
  assert.equal(await outcome(setShow(0, null)), 'Pick on or off');
  assert.equal(await myShow(0), true);
  assert.equal(await myShow(1), true);
  await db.query('delete from profiles where id = $1', [users[2]]);
  assert.equal(await outcome(setShow(2, false)), 'Please log in again');
});

test('Off hides you from your friends AND your friends from you, clears your time, and saves nothing while off', async () => {
  await friend(db, users[0], users[1]);
  await friend(db, users[0], users[2]);
  for (const i of [0, 1, 2]) await here(i);
  assert.deepEqual(await onlineWho(0), [users[1], users[2]]);
  await setShow(0, false);
  assert.equal(await seenRow(0), null, 'your saved time is deleted straight away');
  assert.deepEqual(await onlineWho(1), [], 'friends no longer see you');
  assert.deepEqual(await onlineWho(0), [], 'and you no longer see them');
  // While it's off, "I'm here" saves nothing.
  assert.equal(await here(0), false);
  assert.equal(await seenRow(0), null);
  // Your friends still see each other.
  await friend(db, users[1], users[2]);
  assert.deepEqual(await onlineWho(1), [users[2]]);
  // Back on: friends see you again once the app says "I'm here", and you see them.
  await setShow(0, true);
  assert.deepEqual(await onlineWho(0), [users[1], users[2]]);
  assert.deepEqual(await onlineWho(1), [users[2]], 'not before the app says it is here');
  await here(0);
  assert.deepEqual(await onlineWho(1), [users[0], users[2]]);
});

test('A friend whose switch is off is never handed out, even with a time left over', async () => {
  await friend(db, users[0], users[1]);
  await here(0);
  await db.query('insert into private.online_settings(user_id, show_online) values($1, false)', [users[0]]);
  assert.ok(await seenRow(0), 'a time left over (put there by hand)');
  assert.deepEqual(await onlineWho(1), []);
  // The tidy-up deletes it.
  await db.query('select private.online_tidy()');
  assert.equal(await seenRow(0), null);
});

// ---------------------------------------------------------------------------
// 5. Deleting accounts and the tidy-up
// ---------------------------------------------------------------------------
test('Deleting an account deletes its saved time and its switch', async () => {
  await friend(db, users[0], users[1]);
  await here(0);
  await here(1);
  await setShow(0, true);
  await db.query('delete from auth.users where id = $1', [users[0]]);
  assert.equal(await count('private.last_seen where user_id = $1', [users[0]]), 0);
  assert.equal(await count('private.online_settings where user_id = $1', [users[0]]), 0);
  assert.ok(await seenRow(1));
  assert.deepEqual(await onlineWho(1), []);
});

test('The hourly tidy-up deletes times older than 47 hours (so none is kept longer than 2 days) and keeps the rest', async () => {
  for (const i of [0, 1, 2, 3]) await here(i);
  await goBack(1, 2 * 24 * 3600 + 60);
  await goBack(2, 2 * 24 * 3600 - 2 * 3600);
  // 47 hours and a minute: the next hourly run would only come after it was 2 days old, so it goes now.
  await goBack(3, 47 * 3600 + 60);
  await db.query('select private.online_tidy()');
  const kept = (await db.query('select user_id from private.last_seen order by user_id')).rows.map((r) => r.user_id);
  assert.deepEqual(kept, [users[0], users[2]]);
});

test('A big friends list is answered with index lookups, not by reading every saved time', async () => {
  const many = await seedUsersFrom(8, 200);
  for (const id of many) await friend(db, users[0], id);
  await db.query('insert into private.last_seen(user_id, seen_at) select unnest($1::uuid[]), now()', [many]);
  await db.query('analyze');
  assert.equal((await online(0)).length, 200);
  await db.transaction(async (tx) => {
    await tx.exec('set local enable_seqscan = off');
    const plan = (await tx.query(`explain select l.user_id from public.friendships f join private.last_seen l
      on l.user_id = case when f.requester_id = '${users[0]}' then f.addressee_id else f.requester_id end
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
