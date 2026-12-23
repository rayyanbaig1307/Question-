// Pull up 📍 (supabase/migrations/20270105000000_pull_up.sql): invite a few friends to a hangout with a short note,
// a place and a time. Friends answer "I'm coming" or "Can't make it"; the sender sees every answer. Only friends
// (both ways: no blocks, the teen one-tap rule), invited friends see each other's names only if they are friends
// too (otherwise just the totals), it ends 6 hours after its time, and there are limits and notifications.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users.
// Nothing here talks to a live project.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import {
  applyMigrationFile, asUser, createLocalDatabase, friend, initializeDatabase, remainingMigrations, seedUsers, wordFilterOn,
} from './local-db.mjs';

const MIGRATION = '20270105000000_pull_up.sql';
// The Plans tab update (18 Dec) is on top of this file on the real server. It leaves send_pull_up exactly as it is
// (tested here: a place is needed, 6 hours), changes only the WORDS of the "is coming" notification, lets the table
// also hold the new app's plans for picked friends (the place may be empty; 3 hours –
// tests/database/plans-tab.test.mjs) and adds a second rule per table that can only hide rows. So whenever a test
// runs this file again, it puts the Plans tab update back on top after it.
const PLANS_TAB = '20270214000000_plans_tab.sql';
const runAgain = async () => { await applyMigrationFile(db, MIGRATION); await applyMigrationFile(db, PLANS_TAB); };
// Not live yet when this update goes out, so this update must work without them.
const NOT_LIVE = ['20261231000000_main_character.sql', '20270102000000_public_chat_text.sql', '20270104000000_down_now.sql'];
const GONE = 'This pull up has ended or was called off.';
const NOT_AVAILABLE = 'Pull ups aren\'t available on your account right now.';
const NOTE_MESSAGE = 'Add a short note (up to 100 characters).';
const PLACE_MESSAGE = 'Add a place (up to 60 characters).';
const SENDS_LIMIT = 'You\'ve sent a lot of pull ups today – try again tomorrow.';
const PEOPLE_LIMIT = 'You\'ve invited a lot of people today – try again tomorrow.';
const NOBODY = 'None of the friends you picked can get a pull up from you right now.';
const WORD_NOT_ALLOWED = 'That word isn\'t allowed on Peekaboo.';
const LOGIN_CHANGED = 'Your login has changed - please try again';

let db;
let users;
before(async () => { db = await createLocalDatabase(); await wordFilterOn(db); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects, net.sent restart identity;');
  users = await seedUsers(db, 16);
});

const rpc = (i, sql, args = []) => asUser(db, users[i], (tx) => tx.query(sql, args));
const visitor = (sql, args = []) => asUser(db, null, (tx) => tx.query(sql, args), 'anon');
const loggedOut = (sql, args = []) => asUser(db, null, (tx) => tx.query(sql, args));
const outcome = (run) => run.then(() => 'ok', (error) => error.message);
const failure = (run) => run.then(() => null, (error) => ({ code: error.code, message: error.message }));
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const count = async (sql, args = []) => (await one(`select count(*)::int as n from ${sql}`, args)).n;
const befriend = (i, j) => friend(db, users[i], users[j]);
const who = (list) => list.map((f) => (typeof f === 'number' ? users[f] : f));

// Person i sends a pull up, as the app does. `starts` is an SQL expression (the tests' own text).
async function send(i, friends, { id = randomUUID(), note = 'Movie night 🍿', place = 'My place', starts = "now() + interval '1 hour'", expected = users[i] } = {}) {
  const { rows: [r] } = await rpc(i, `select send_pull_up($1, $2::uuid[], $3, $4, ${starts}, $5) as n`,
    [id, friends === null ? null : who(friends), note, place, expected]);
  return { id, n: r.n };
}
const answer = async (i, id, coming, expected = users[i]) =>
  (await rpc(i, 'select answer_pull_up($1, $2, $3) as a', [id, coming, expected])).rows[0].a;
const cancel = (i, id, expected = users[i]) => rpc(i, 'select cancel_pull_up($1, $2)', [id, expected]);
// What person i's app gets back (only what the rules let them see).
const seen = async (i) => (await rpc(i, 'select id, sender_id, note, place, invited_count, going_count, cant_count from pull_ups order by created_at, id')).rows;
const seenIds = async (i) => (await seen(i)).map((r) => r.id);
const seenGuests = async (i, id) => (await rpc(i, 'select user_id, answer from pull_up_invitees where pull_up_id = $1 order by user_id', [id])).rows;
const seenGuestIds = async (i, id) => (await seenGuests(i, id)).map((r) => r.user_id);
// Everything stored (as the owner in the dashboard).
const stored = async (id) => (await db.query('select * from pull_ups where id = $1', [id])).rows[0];
const storedGuests = async (id) => (await db.query('select user_id, answer from pull_up_invitees where pull_up_id = $1 order by user_id', [id])).rows;
const totals = async (id) => {
  const r = await stored(id);
  return r && { invited: r.invited_count, going: r.going_count, cant: r.cant_count };
};
// What the limit counts for person i: their pull ups (and people) sent in the last 24 hours (null: none).
const sends = async (i) => {
  const { rows: [r] } = await db.query(`select count(*)::int as invites, coalesce(sum(people), 0)::int as people
    from private.pull_up_send_log where user_id = $1 and sent_at > now() - interval '24 hours'`, [users[i]]);
  return r.invites ? r : null;
};
// Pretends some of person i's sends were made earlier: moves their send lines (oldest first) back by `age`.
async function sentAgo(i, age, { first = 0, last = Infinity } = {}) {
  const lines = (await db.query('select id from private.pull_up_send_log where user_id = $1 order by id', [users[i]])).rows.map((r) => r.id);
  const ids = lines.slice(first, Number.isFinite(last) ? last + 1 : undefined);
  await db.query('update private.pull_up_send_log set sent_at = now() - $2::interval where id = any($1::bigint[])', [ids, age]);
}
// Pretends the clock moved on: moves a pull up back by some minutes (all its times, so its checks still hold).
const goBack = (id, minutes) => db.query(`update pull_ups set created_at = created_at - make_interval(mins => $2),
  starts_at = starts_at - make_interval(mins => $2), ends_at = ends_at - make_interval(mins => $2) where id = $1`, [id, minutes]);
async function pushTo(i, offset = null) {
  const token = `ExponentPushToken[qa-pull-up-${i}]`;
  await db.query(`insert into push_tokens(token, user_id, platform, utc_offset_minutes) values($1, $2, 'ios', $3)
    on conflict (token) do update set user_id = excluded.user_id, utc_offset_minutes = excluded.utc_offset_minutes`, [token, users[i], offset]);
  return token;
}
const pushesTo = async (token) => (await db.query(
  "select body->0->>'title' as title, body->0->>'body' as body, body->0->'data' as data from net.sent where body->0->>'to' = $1 order by id", [token])).rows;
const allPushes = async () => count('net.sent');
const setting = (i, on) => db.query(`insert into notification_prefs(user_id, pull_ups) values($1, $2)
  on conflict (user_id) do update set pull_ups = excluded.pull_ups`, [users[i], on]);
const mute = (i, j) => db.query(`insert into friend_settings(user_id, friend_id, mute_messages) values($1, $2, true)
  on conflict (user_id, friend_id) do update set mute_messages = true`, [users[i], users[j]]);
const ban = (i) => db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [users[i]]);
const birthday = (i, years) => rpc(i, 'select set_birthday((current_date - make_interval(years => $1))::date)', [years]);

// The time words a push uses (the same as private.pull_up_when) for a clock `offset` minutes from UTC.
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
function localWords(start, now, offset) {
  const local = new Date(start.getTime() + offset * 60_000);
  const localNow = new Date(now.getTime() + offset * 60_000);
  const dayOf = (d) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const days = Math.round((dayOf(local) - dayOf(localNow)) / 86_400_000);
  const day = days === 0 ? 'today' : days === 1 ? 'tomorrow' : DAYS[local.getUTCDay()];
  const h = local.getUTCHours();
  return `${day} at ${h % 12 || 12}:${String(local.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

// ---------------------------------------------------------------------------
// 1. The migration itself
// ---------------------------------------------------------------------------
test('Running the migration again changes nothing: the tables, rules, rights, live updates and tidy-up once', async () => {
  await befriend(0, 1);
  const { id } = await send(0, [1]);
  await answer(1, id, true);
  const before = [await stored(id), await storedGuests(id), await sends(0)];
  await applyMigrationFile(db, MIGRATION);
  await runAgain();
  assert.deepEqual([await stored(id), await storedGuests(id), await sends(0)], before, 'what was sent stays');
  for (const [schema, table] of [['public', 'pull_ups'], ['public', 'pull_up_invitees'], ['private', 'pull_up_send_log'], ['private', 'pull_up_coming_pushes']]) {
    assert.equal(await count('pg_tables where schemaname = $1 and tablename = $2', [schema, table]), 1, table);
  }
  // Row-level security is on, with exactly one rule each, for reading only.
  for (const table of ['pull_ups', 'pull_up_invitees']) {
    assert.equal((await one(`select relrowsecurity as on from pg_class where oid = 'public.${table}'::regclass`)).on, true, table);
  }
  // (This file's one rule each – and the Plans tab update's extra rule each, "Real friends only", which can only hide
  // rows and is still there after this file ran again.)
  assert.deepEqual((await db.query("select tablename, policyname, permissive, cmd, roles::text from pg_policies where schemaname = 'public' and tablename like 'pull_up%' order by 1, 2")).rows, [
    { tablename: 'pull_up_invitees', policyname: 'Real friends only', permissive: 'RESTRICTIVE', cmd: 'SELECT', roles: '{public}' },
    { tablename: 'pull_up_invitees', policyname: 'Sender and invited friends can see who is invited', permissive: 'PERMISSIVE', cmd: 'SELECT', roles: '{authenticated}' },
    { tablename: 'pull_ups', policyname: 'Real friends only', permissive: 'RESTRICTIVE', cmd: 'SELECT', roles: '{public}' },
    { tablename: 'pull_ups', policyname: 'Sender and invited friends can see a pull up', permissive: 'PERMISSIVE', cmd: 'SELECT', roles: '{authenticated}' },
  ]);
  // App users may only read; visitors get nothing; the private tables are for nobody.
  const rights = async (role, table) => {
    const all = [];
    for (const right of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) {
      if ((await one('select has_table_privilege($1, $2, $3) as ok', [role, table, right])).ok) all.push(right);
    }
    return all;
  };
  for (const table of ['public.pull_ups', 'public.pull_up_invitees']) {
    assert.deepEqual(await rights('authenticated', table), ['SELECT'], table);
    assert.deepEqual(await rights('anon', table), [], table);
  }
  for (const table of ['private.pull_up_send_log', 'private.pull_up_coming_pushes']) {
    for (const role of ['authenticated', 'anon', 'public']) assert.deepEqual(await rights(role, table), [], `${role} ${table}`);
  }
  // Live updates: the two public tables once, the private ones never.
  const published = (await db.query("select schemaname || '.' || tablename as t from pg_publication_tables where pubname = 'supabase_realtime' and tablename like 'pull_up%' order by 1")).rows.map((r) => r.t);
  assert.deepEqual(published, ['public.pull_up_invitees', 'public.pull_ups']);
  // A removed row's live update carries only the key, and the key is a random id – never who it was.
  for (const table of ['pull_ups', 'pull_up_invitees']) {
    const key = (await db.query(`select a.attname from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
      where i.indrelid = 'public.${table}'::regclass and i.indisprimary`)).rows.map((r) => r.attname);
    assert.deepEqual(key, ['id'], table);
    assert.equal((await one(`select relreplident from pg_class where oid = 'public.${table}'::regclass`)).relreplident, 'd', table);
  }
  // Each friend is invited once at most.
  assert.equal(await count("pg_constraint where conname = 'pull_up_invitees_once' and contype = 'u' and conrelid = 'public.pull_up_invitees'::regclass"), 1);
  assert.deepEqual((await db.query("select schedule, command from cron.job where jobname = 'peekaboo-pull-up-tidy'")).rows,
    [{ schedule: '41 * * * *', command: 'select private.pull_up_tidy()' }]);
  // Every function it adds runs as the server, with a fixed search path.
  const fns = (await db.query(`select p.oid::regprocedure::text as fn, p.prosecdef, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname = 'private' and (p.proname like '%pull_up%')) or (n.nspname = 'public' and p.proname in ('send_pull_up', 'answer_pull_up', 'cancel_pull_up', 'report_pull_up'))
    order by 1`)).rows;
  assert.deepEqual(fns.map((f) => f.fn), [
    'answer_pull_up(uuid,boolean,uuid)',
    'cancel_pull_up(uuid,uuid)',
    'private.can_see_pull_up(uuid,uuid)',
    'private.can_see_pull_up_invitee(uuid,uuid)',
    'private.lock_pull_ups_of_account()',
    'private.pull_up_friends(uuid,uuid)',
    'private.pull_up_invitees_recount()',
    'private.pull_up_push(uuid,uuid,text,text,uuid)',
    'private.pull_up_recount(uuid)',
    'private.pull_up_tidy()',
    'private.pull_up_unfriended()',
    'private.pull_up_when(timestamp with time zone,uuid)',
    'report_pull_up(uuid,text,uuid)',
    'send_pull_up(uuid,uuid[],text,text,timestamp with time zone,uuid)',
  ]);
  for (const f of fns) {
    assert.equal(f.prosecdef, true, f.fn);
    assert.deepEqual(f.proconfig, ['search_path=""'], f.fn);
  }
  // App users can run the four actions and the two read checks; nothing else. Visitors nothing.
  const runnable = [];
  for (const f of fns) {
    const can = async (role) => (await one('select has_function_privilege($1, $2::regprocedure, \'EXECUTE\') as ok', [role, f.fn])).ok;
    assert.equal(await can('anon'), false, `anon ${f.fn}`);
    if (await can('authenticated')) runnable.push(f.fn);
  }
  assert.deepEqual(runnable, ['answer_pull_up(uuid,boolean,uuid)', 'cancel_pull_up(uuid,uuid)', 'private.can_see_pull_up(uuid,uuid)',
    'private.can_see_pull_up_invitee(uuid,uuid)', 'report_pull_up(uuid,text,uuid)', 'send_pull_up(uuid,uuid[],text,text,timestamp with time zone,uuid)']);
  // The notification switch: on unless turned off (also for people who saved other switches before).
  assert.deepEqual(await one(`select column_default, is_nullable from information_schema.columns
    where table_schema = 'public' and table_name = 'notification_prefs' and column_name = 'pull_ups'`), { column_default: 'true', is_nullable: 'NO' });
});

test('The emergency off switches in the header work (code 42501), and running the file again brings them back', async () => {
  await befriend(0, 1);
  const { id } = await send(0, [1]);
  try {
    await db.exec('revoke select on public.pull_ups from authenticated;');
    assert.equal((await failure(rpc(1, 'select id from pull_ups')))?.code, '42501');
    assert.equal((await failure(rpc(0, 'select id from pull_ups')))?.code, '42501');
    await db.exec('revoke execute on function public.send_pull_up(uuid, uuid[], text, text, timestamptz, uuid) from authenticated;');
    assert.equal((await failure(send(0, [1])))?.code, '42501');
  } finally {
    await runAgain();
  }
  assert.deepEqual(await seenIds(1), [id]);
  assert.equal((await send(0, [1])).n, 1);
});

test('Safe on its own: it works on a database without the Down now, public chat text or Main Character updates', async () => {
  const other = await initializeDatabase(await PGlite.create(), { includeFixes: false });
  try {
    for (const name of await remainingMigrations()) {
      if (name !== MIGRATION && !NOT_LIVE.includes(name)) await applyMigrationFile(other, name);
    }
    const missing = async (name) => (await other.query('select to_regclass($1) as t', [name])).rows[0].t === null;
    assert.ok(await missing('public.down_now'), 'the Down now update is left out');
    assert.ok(await missing('public.public_messages'), 'the public chat text update is left out');
    // The mark on words a reporter sends in themselves comes with this file too (the Plans file has the same one).
    await other.exec('drop trigger if exists reports_mark_reporter_words on public.reports; drop function if exists private.mark_reporter_words();');
    await applyMigrationFile(other, MIGRATION);
    await applyMigrationFile(other, MIGRATION);
    const people = await seedUsers(other, 3);
    await friend(other, people[0], people[1]);
    const as = (i, sql, args = []) => asUser(other, people[i], (tx) => tx.query(sql, args));
    const id = randomUUID();
    const sent = await as(0, "select send_pull_up($1, $2::uuid[], 'Pizza 🍕', 'The park', null, $3) as n", [id, [people[1], people[2]], people[0]]);
    assert.equal(sent.rows[0].n, 1, 'the stranger is left out');
    assert.deepEqual((await as(1, 'select id from pull_ups')).rows.map((r) => r.id), [id]);
    assert.deepEqual((await as(2, 'select id from pull_ups')).rows, []);
    assert.equal((await as(1, 'select answer_pull_up($1, true, $2) as a', [id, people[1]])).rows[0].a, 'going');
    assert.equal((await as(0, 'select going_count from pull_ups')).rows[0].going_count, 1);
    await as(1, "select report_pull_up($1, 'other', $2)", [id, people[1]]);
    await as(1, "insert into reports(reporter_id, reported_user_id, content_type, content_id, reason, details) values($1, $2, 'user', $2, 'other', $3)",
      [people[1], people[0], `Pull up ${id}: made up`]);
    const details = (await other.query('select details from reports where reporter_id = $1 order by created_at, id', [people[1]])).rows.map((r) => r.details);
    assert.equal(details.length, 2);
    assert.match(details[0], new RegExp(`^Pull up ${id}: Pizza 🍕 · The park · starts `));
    assert.equal(details[1], `Written by the reporter: Pull up ${id}: made up`);
  } finally { await other.close(); }
});

// ---------------------------------------------------------------------------
// 2. Sending
// ---------------------------------------------------------------------------
test('Sending returns how many friends got it; it ends 6 hours after its time, set by the server', async () => {
  await befriend(0, 1);
  await befriend(0, 2);
  const { id, n } = await send(0, [1, 2]);
  assert.equal(n, 2);
  const { rows: [r] } = await db.query(`select sender_id, note, place, starts_at = created_at + interval '1 hour' as in_an_hour,
    ends_at = starts_at + interval '6 hours' as six_hours, invited_count, going_count, cant_count from pull_ups where id = $1`, [id]);
  assert.deepEqual(r, { sender_id: users[0], note: 'Movie night 🍿', place: 'My place', in_an_hour: true, six_hours: true, invited_count: 2, going_count: 0, cant_count: 0 });
  assert.deepEqual(await storedGuests(id), [{ user_id: users[1], answer: 'waiting' }, { user_id: users[2], answer: 'waiting' }]);
  // Even the owner in the dashboard can't save one that breaks the rules. (The end-time check has a new name since
  // the Plans tab update: it also lets through the new app's shape – 3 hours after its start – and nothing else.)
  const insert = (fields) => failure(db.query(`insert into pull_ups(sender_id, note, place, starts_at, ends_at)
    values($1, ${fields}) returning id`, [users[0]]));
  for (const [fields, rule] of [
    ["'Hi', 'Here', now(), now() + interval '7 hours'", 'pull_ups_end_time'],
    ["'Hi', 'Here', now(), now() + interval '5 hours'", 'pull_ups_end_time'],
    ["'Hi', 'Here', now() + interval '1 hour', now() + interval '1 hour'", 'pull_ups_end_time'],
    ["'Hi', 'Here', now() + interval '4 days', now() + interval '4 days 6 hours'", 'pull_ups_start_window'],
    ["'Hi', 'Here', now() - interval '10 minutes', now() + interval '5 hours 50 minutes'", 'pull_ups_start_window'],
    ["'', 'Here', now(), now() + interval '6 hours'", 'pull_ups_note_length'],
    [`'${'x'.repeat(101)}', 'Here', now(), now() + interval '6 hours'`, 'pull_ups_note_length'],
    [`'Hi', '${'x'.repeat(61)}', now(), now() + interval '6 hours'`, 'pull_ups_place_length'],
  ]) {
    const error = await insert(fields);
    assert.equal(error?.code, '23514', fields);
    assert.match(error.message, new RegExp(rule), fields);
  }
});

test('Start times: empty means now, a couple of minutes ago counts as now, older or more than 3 days ahead is refused', async () => {
  await befriend(0, 1);
  const startsAtCreated = async (id) => (await one('select starts_at = created_at as now, ends_at = created_at + interval \'6 hours\' as six from pull_ups where id = $1', [id]));
  assert.deepEqual(await startsAtCreated((await send(0, [1], { starts: 'null' })).id), { now: true, six: true });
  assert.deepEqual(await startsAtCreated((await send(0, [1], { starts: "now() - interval '2 minutes'" })).id), { now: true, six: true });
  assert.equal(await outcome(send(0, [1], { starts: "now() - interval '10 minutes'" })), 'That time has already passed – pick a new time.');
  assert.equal(await outcome(send(0, [1], { starts: "now() + interval '3 days 1 minute'" })), 'Pick a time in the next 3 days.');
  const later = await send(0, [1], { starts: "now() + interval '3 days'" });
  assert.equal((await one("select starts_at = created_at + interval '3 days' as ok from pull_ups where id = $1", [later.id])).ok, true);
  assert.equal(await count('pull_ups'), 3);
  assert.deepEqual(await sends(0), { invites: 3, people: 3 }, 'refused sends are not counted');
});

test('The note and place are tidied and checked; very long text is refused before it is looked at', async () => {
  await befriend(0, 1);
  const { id } = await send(0, [1], { note: '  Movie\n\n night \t 🍿  ', place: ' My   place ' });
  assert.deepEqual(await one('select note, place from pull_ups where id = $1', [id]), { note: 'Movie night 🍿', place: 'My place' });
  for (const [note, place, message] of [
    ['', 'My place', NOTE_MESSAGE],
    [' \n\t ', 'My place', NOTE_MESSAGE],
    [null, 'My place', NOTE_MESSAGE],
    ['x'.repeat(101), 'My place', NOTE_MESSAGE],
    ['Hi', '', PLACE_MESSAGE],
    ['Hi', null, PLACE_MESSAGE],
    ['Hi', 'x'.repeat(61), PLACE_MESSAGE],
    // Over 2000 characters is refused straight away, even if squeezing the spaces would make it short.
    [`${' '.repeat(3000)}Hi`, 'My place', NOTE_MESSAGE],
    ['Hi', `${' '.repeat(3000)}Park`, PLACE_MESSAGE],
  ]) {
    assert.equal(await outcome(send(0, [1], { note, place })), message, JSON.stringify([note?.slice(0, 10), place?.slice(0, 10)]));
  }
  // The longest allowed.
  assert.equal((await send(0, [1], { note: 'n'.repeat(100), place: 'p'.repeat(60) })).n, 1);
  assert.equal(await count('pull_ups'), 2);
});

test('The word filter checks the note and the place: slurs are refused (nothing is saved or counted), swearing is fine', async () => {
  await befriend(0, 1);
  const token = await pushTo(1);
  for (const fields of [{ note: 'Party with the kikes' }, { place: 'kike town' }]) {
    const error = await failure(send(0, [1], fields));
    assert.deepEqual(error, { code: '23514', message: WORD_NOT_ALLOWED }, JSON.stringify(fields));
  }
  assert.equal(await count('pull_ups'), 0);
  assert.equal(await count('pull_up_invitees'), 0);
  assert.equal(await sends(0), null, 'a refused send is not counted');
  assert.deepEqual(await pushesTo(token), []);
  assert.equal((await send(0, [1], { note: 'Fucking great party', place: 'Shit hole bar' })).n, 1);
});

test('Friends only: yourself and repeats are dropped; strangers, requests, blocks, the teen rule and banned friends are left out quietly', async () => {
  for (const i of [1, 2, 3]) await befriend(0, i);
  // 4: only a request from 0; 5: only a request to 0.
  assert.equal((await rpc(0, 'select send_friend_request($1) as s', [users[4]])).rows[0].s, 'pending');
  assert.equal((await rpc(5, 'select send_friend_request($1) as s', [users[0]])).rows[0].s, 'pending');
  await birthday(0, 30);
  // 6 and 7: friendship rows still there (made in the dashboard), but with a block either way.
  await befriend(0, 6);
  await db.query('insert into blocks(blocker_id, blocked_id) values($1, $2)', [users[0], users[6]]);
  await befriend(0, 7);
  await db.query('insert into blocks(blocker_id, blocked_id) values($1, $2)', [users[7], users[0]]);
  // 8: a 14-year-old person 0 added in one tap before 6 Nov (never said yes).
  await birthday(8, 14);
  await befriend(0, 8);
  await db.query('insert into private.live_unconfirmed_friends(teen, other) values($1, $2)', [users[8], users[0]]);
  // 9: a banned friend. 10: a stranger.
  await befriend(0, 9);
  await ban(9);
  const { id, n } = await send(0, [1, 2, 2, 3, 0, null, 4, 5, 6, 7, 8, 9, 10, 1]);
  assert.equal(n, 3);
  assert.deepEqual((await storedGuests(id)).map((r) => r.user_id), who([1, 2, 3]));
  assert.equal((await stored(id)).invited_count, 3);
  // The same rule the other way round: the teen can't send one to that adult either.
  assert.equal(await outcome(send(8, [0])), NOBODY);
  // Nobody left: refused, and not counted.
  for (const list of [[4], [5], [6], [7], [8], [9], [10]]) assert.equal(await outcome(send(0, list)), NOBODY, String(list));
  assert.equal(await outcome(send(0, [])), 'Pick at least one friend.');
  assert.equal(await outcome(send(0, null)), 'Pick at least one friend.');
  assert.equal(await outcome(send(0, [0, 0])), 'Pick at least one friend.');
  assert.deepEqual(await sends(0), { invites: 1, people: 3 });
});

test('At most 12 friends at a time (repeats count once)', async () => {
  for (let i = 1; i <= 13; i++) await befriend(0, i);
  const twelve = Array.from({ length: 12 }, (_, k) => k + 1);
  assert.equal(await outcome(send(0, [...twelve, 13])), 'You can invite up to 12 friends at a time.');
  // A made-up request with a huge list is refused before it is looked at.
  assert.equal(await outcome(send(0, Array.from({ length: 101 }, () => users[1]))), 'You can invite up to 12 friends at a time.');
  assert.equal((await send(0, [...twelve, ...twelve])).n, 12);
});

test('Logged out, another account\'s screen, a banned account, no profile and visitors are refused', async () => {
  await befriend(0, 1);
  await befriend(2, 1);
  assert.equal(await outcome(loggedOut("select send_pull_up($1, $2::uuid[], 'Hi', 'Here', null, $3)", [randomUUID(), [users[1]], users[0]])), 'Please log in again');
  assert.equal(await outcome(send(0, [1], { expected: users[1] })), LOGIN_CHANGED);
  assert.equal(await outcome(send(0, [1], { expected: null })), LOGIN_CHANGED);
  assert.equal(await outcome(send(0, [1], { id: null })), 'Something went wrong – please try again.');
  assert.match(await outcome(visitor("select send_pull_up($1, $2::uuid[], 'Hi', 'Here', null, $3)", [randomUUID(), [users[1]], users[0]])), /permission denied/);
  await ban(0);
  assert.equal(await outcome(send(0, [1])), NOT_AVAILABLE);
  // A ban that has ended doesn't stop it.
  await db.query("update auth.users set banned_until = now() - interval '1 day' where id = $1", [users[0]]);
  assert.equal(await outcome(send(0, [1])), 'ok');
  // No profile (left over from a half-made account).
  await db.query('delete from profiles where id = $1', [users[2]]);
  assert.equal(await outcome(send(2, [1])), NOT_AVAILABLE);
  assert.equal(await count('pull_ups'), 1);
});

test('Sending the same pull up again (after a lost answer) changes nothing; someone else\'s id is refused', async () => {
  await befriend(0, 1);
  await befriend(0, 2);
  await befriend(3, 1);
  const token = await pushTo(1);
  const first = await send(0, [1, 2]);
  const row = await stored(first.id);
  // The retry even comes with different friends and words: the first send stands.
  assert.equal((await send(0, [1], { id: first.id, note: 'Other plan', place: 'Elsewhere' })).n, 2);
  assert.deepEqual(await stored(first.id), row);
  assert.equal((await pushesTo(token)).length, 1, 'no second notification');
  assert.deepEqual(await sends(0), { invites: 1, people: 2 }, 'not counted twice');
  // Person 3 tries to use person 0's id.
  assert.equal(await outcome(send(3, [1], { id: first.id })), 'Something went wrong – please try again.');
  assert.deepEqual(await stored(first.id), row);
  assert.equal(await sends(3), null);
  assert.equal((await pushesTo(token)).length, 1);
});

// ---------------------------------------------------------------------------
// 3. Limits
// ---------------------------------------------------------------------------
test('At most 10 pull ups a day: the 11th is refused and not counted; calling them off doesn\'t give any back', async () => {
  await befriend(0, 1);
  for (let k = 1; k <= 10; k++) {
    const { id } = await send(0, [1]);
    if (k % 2) await cancel(0, id);
  }
  const refused = await outcome(send(0, [1]));
  assert.equal(refused, SENDS_LIMIT);
  // The app swaps any message with these words for its own one (src/lib/errors.ts), so the server avoids them.
  assert.doesNotMatch(refused, /too many|rate limit|duplicate/i);
  assert.deepEqual(await sends(0), { invites: 10, people: 10 });
  assert.equal(await count('pull_ups'), 5);
  // Someone else's limit is their own.
  await befriend(2, 1);
  assert.equal((await send(2, [1])).n, 1);
  // A day later the count starts again.
  await sentAgo(0, '24 hours 1 minute');
  assert.equal((await send(0, [1])).n, 1);
  assert.deepEqual(await sends(0), { invites: 1, people: 1 });
});

test('The 10 a day count real send times in the last 24 hours, so sends just before and after a day\'s end can\'t double it', async () => {
  await befriend(0, 1);
  const token = await pushTo(1);
  for (let k = 0; k < 10; k++) await send(0, [1]);
  // 1 sent 23 hours 58 minutes ago, 9 a minute ago: still 10 in the last 24 hours.
  await sentAgo(0, '23 hours 58 minutes', { last: 0 });
  await sentAgo(0, '1 minute', { first: 1 });
  assert.equal(await outcome(send(0, [1])), SENDS_LIMIT);
  // Three minutes later only the oldest one has dropped out of the last 24 hours: exactly one more is allowed.
  await sentAgo(0, '24 hours 1 minute', { last: 0 });
  assert.equal((await send(0, [1])).n, 1);
  assert.equal(await outcome(send(0, [1])), SENDS_LIMIT);
  assert.deepEqual(await sends(0), { invites: 10, people: 10 });
  assert.equal((await pushesTo(token)).length, 11, 'no burst of invites to the same friend');
});

test('At most 60 people a day', async () => {
  for (let i = 1; i <= 12; i++) await befriend(0, i);
  const twelve = Array.from({ length: 12 }, (_, k) => k + 1);
  for (let k = 0; k < 5; k++) await send(0, twelve);
  assert.deepEqual(await sends(0), { invites: 5, people: 60 });
  const refused = await outcome(send(0, [1]));
  assert.equal(refused, PEOPLE_LIMIT);
  assert.doesNotMatch(refused, /too many|rate limit|duplicate/i);
  assert.deepEqual(await sends(0), { invites: 5, people: 60 });
  // Friends who were left out quietly don't count: only the ones who got it.
  await sentAgo(0, '25 hours');
  assert.equal((await send(0, [1, 13, 14])).n, 1);
  assert.deepEqual(await sends(0), { invites: 1, people: 1 });
});

test('The 60 people a day also count real send times: only people invited more than 24 hours ago are given back', async () => {
  for (let i = 1; i <= 13; i++) await befriend(0, i);
  const twelve = Array.from({ length: 12 }, (_, k) => k + 1);
  for (let k = 0; k < 5; k++) await send(0, twelve);
  await sentAgo(0, '23 hours 58 minutes', { last: 0 });
  await sentAgo(0, '1 minute', { first: 1 });
  assert.equal(await outcome(send(0, [1])), PEOPLE_LIMIT);
  // The first 12 people drop out of the last 24 hours: 12 more, and not one more.
  await sentAgo(0, '24 hours 1 minute', { last: 0 });
  assert.equal((await send(0, [...twelve.slice(1), 13])).n, 12);
  assert.equal(await outcome(send(0, [1])), PEOPLE_LIMIT);
  assert.deepEqual(await sends(0), { invites: 5, people: 60 });
});

// ---------------------------------------------------------------------------
// 4. Who sees what
// ---------------------------------------------------------------------------
test('Only the sender and the invited friends see it – not other friends, strangers or visitors', async () => {
  for (const i of [1, 2, 3]) await befriend(0, i);
  const { id } = await send(0, [1, 2]);
  assert.deepEqual(await seenIds(0), [id]);
  assert.deepEqual(await seenIds(1), [id]);
  assert.deepEqual(await seenIds(2), [id]);
  assert.deepEqual(await seenIds(3), [], 'a friend who wasn\'t invited');
  assert.deepEqual(await seenIds(4), [], 'a stranger');
  assert.deepEqual(await seenGuests(3, id), []);
  assert.deepEqual(await seenGuests(4, id), []);
  assert.match(await outcome(visitor('select id from pull_ups')), /permission denied/);
  assert.match(await outcome(visitor('select id from pull_up_invitees')), /permission denied/);
  // An invited friend gets the note, place and time.
  const [r] = await seen(1);
  assert.deepEqual({ sender: r.sender_id, note: r.note, place: r.place, invited: r.invited_count }, { sender: users[0], note: 'Movie night 🍿', place: 'My place', invited: 2 });
  // The read checks can't be run by visitors, and don't answer for made-up pairs.
  assert.match(await outcome(visitor('select private.can_see_pull_up($1, $2)', [id, users[0]])), /permission denied/);
  assert.match(await outcome(visitor('select private.can_see_pull_up_invitee($1, $2)', [id, users[1]])), /permission denied/);
  assert.equal((await rpc(1, 'select private.can_see_pull_up($1, $2) as ok', [id, users[0]])).rows[0].ok, true);
  assert.equal((await rpc(1, 'select private.can_see_pull_up($1, $2) as ok', [id, users[3]])).rows[0].ok, false, 'not its sender');
  assert.equal((await rpc(3, 'select private.can_see_pull_up($1, $2) as ok', [id, users[0]])).rows[0].ok, false);
  assert.equal((await rpc(3, 'select private.can_see_pull_up($1, $2) as ok', [randomUUID(), users[3]])).rows[0].ok, false, 'a made-up id');
  assert.equal((await loggedOut('select private.can_see_pull_up($1, $2) as ok', [id, users[0]])).rows[0].ok, false);
});

test('The sender sees every answer; invited friends see each other\'s names only if they are friends too, and always the totals', async () => {
  for (const i of [1, 2, 3]) await befriend(0, i);
  await befriend(1, 2);   // 1 and 2 are friends; 3 isn't friends with either
  const { id } = await send(0, [1, 2, 3]);
  await answer(1, id, true);
  await answer(2, id, true);
  await answer(3, id, false);
  assert.deepEqual(await seenGuests(0, id), [
    { user_id: users[1], answer: 'going' }, { user_id: users[2], answer: 'going' }, { user_id: users[3], answer: 'cant' }]);
  assert.deepEqual(await seenGuestIds(1, id), who([1, 2]));
  assert.deepEqual(await seenGuestIds(2, id), who([1, 2]));
  assert.deepEqual(await seenGuests(3, id), [{ user_id: users[3], answer: 'cant' }]);
  for (const i of [0, 1, 2, 3]) {
    const [r] = await seen(i);
    assert.deepEqual([r.invited_count, r.going_count, r.cant_count], [3, 2, 1], `person ${i}`);
  }
  // The app's own query (with its embeds) gives person 3 only their own row and nobody else's id.
  const app = (await rpc(3, `select p.id, (select json_agg(i.user_id) from pull_up_invitees i where i.pull_up_id = p.id) as people
    from pull_ups p`)).rows;
  assert.deepEqual(app, [{ id, people: [users[3]] }]);
});

test('A block between two invited friends, or the teen rule between them, hides their names from each other', async () => {
  await birthday(0, 30);
  for (const i of [1, 2, 3, 4]) await befriend(0, i);
  // 1 and 2 are friends, but 2 blocked 1 (the friendship row is still there, as if made in the dashboard).
  await befriend(1, 2);
  await db.query('insert into blocks(blocker_id, blocked_id) values($1, $2)', [users[2], users[1]]);
  // 3 is a teen that 4 (an adult) added in one tap before 6 Nov.
  await birthday(3, 15);
  await birthday(4, 30);
  await befriend(3, 4);
  await db.query('insert into private.live_unconfirmed_friends(teen, other) values($1, $2)', [users[3], users[4]]);
  const { id } = await send(0, [1, 2, 3, 4]);
  assert.equal((await stored(id)).invited_count, 4);
  assert.deepEqual(await seenGuestIds(1, id), who([1]));
  assert.deepEqual(await seenGuestIds(2, id), who([2]));
  assert.deepEqual(await seenGuestIds(3, id), who([3]));
  assert.deepEqual(await seenGuestIds(4, id), who([4]));
  assert.deepEqual(await seenGuestIds(0, id), who([1, 2, 3, 4]));
  // The owner gives the teen's friendship back: now they see each other.
  await db.query('delete from private.live_unconfirmed_friends where teen = $1', [users[3]]);
  assert.deepEqual(await seenGuestIds(3, id), who([3, 4]));
  assert.deepEqual(await seenGuestIds(4, id), who([3, 4]));
});

test('Teens: an older one-tap add an under-18 never said yes to can\'t see a pull up the teen was invited to by someone else\'s list', async () => {
  // Person 0 (adult) is friends with teen 1 the proper way, and with adult 2. Adult 2 added teen 1 in one tap.
  await birthday(0, 30);
  await birthday(1, 15);
  await birthday(2, 30);
  await befriend(0, 1);
  await befriend(0, 2);
  await befriend(2, 1);
  await db.query('insert into private.live_unconfirmed_friends(teen, other) values($1, $2)', [users[1], users[2]]);
  // Adult 2's pull up can't reach the teen.
  assert.equal(await outcome(send(2, [1])), NOBODY);
  // Adult 0 invites both: they don't see each other's names.
  const { id } = await send(0, [1, 2]);
  assert.deepEqual(await seenGuestIds(1, id), who([1]));
  assert.deepEqual(await seenGuestIds(2, id), who([2]));
});

test('A block made after sending (with the friendship row kept, as in the dashboard) or the teen rule hides it both ways at once', async () => {
  await birthday(0, 30);
  for (const i of [1, 2, 3]) await befriend(0, i);
  const { id } = await send(0, [1, 2, 3]);
  const theirs = await send(1, [0]);
  // Person 1 blocked person 0 (the friendship row is still there).
  await db.query('insert into blocks(blocker_id, blocked_id) values($1, $2)', [users[1], users[0]]);
  // Person 2 is a teen the owner then lists as a one-tap add of person 0's.
  await birthday(2, 15);
  await db.query('insert into private.live_unconfirmed_friends(teen, other) values($1, $2)', [users[2], users[0]]);
  for (const i of [1, 2]) {
    assert.deepEqual((await seen(i)).filter((r) => r.sender_id === users[0]), [], `person ${i}`);
    assert.deepEqual(await seenGuests(i, id), [], `person ${i}`);
    assert.equal(await outcome(answer(i, id, true)), GONE, `person ${i}`);
  }
  assert.deepEqual(await seenGuestIds(0, id), who([3]), 'the sender no longer sees them either');
  assert.deepEqual(await seenIds(0), [id], 'nor person 1\'s pull up');
  assert.deepEqual(await seenIds(3), [id]);
  assert.ok(theirs.id);
});

test('After it ends (6 hours after its time) nobody sees it, even before the tidy-up, and nobody can answer', async () => {
  await befriend(0, 1);
  const { id } = await send(0, [1], { starts: 'null' });
  await goBack(id, 6 * 60 - 1);
  assert.deepEqual(await seenIds(1), [id], 'still on for one more minute');
  await goBack(id, 2);
  for (const i of [0, 1]) {
    assert.deepEqual(await seen(i), [], `person ${i}`);
    assert.deepEqual(await seenGuests(i, id), [], `person ${i}`);
  }
  assert.equal(await outcome(answer(1, id, true)), GONE);
  assert.ok(await stored(id), 'still stored until the tidy-up');
});

test('A banned sender\'s pull up is hidden and can\'t be answered, but they can still call it off', async () => {
  await befriend(0, 1);
  const token = await pushTo(1);
  const { id } = await send(0, [1]);
  await answer(1, id, true);
  await ban(0);
  assert.deepEqual(await seen(1), []);
  assert.deepEqual(await seenGuests(1, id), []);
  assert.deepEqual(await seen(0), []);
  assert.equal(await outcome(answer(1, id, false)), GONE);
  await cancel(0, id);
  assert.equal(await stored(id), undefined);
  // No notification about a banned account.
  assert.deepEqual((await pushesTo(token)).map((p) => p.title), ['📍 QA 0 invited you to pull up']);
});

// ---------------------------------------------------------------------------
// 5. Nobody writes the tables directly
// ---------------------------------------------------------------------------
test('The app can only read: writing either table directly is refused, so the totals and answers can\'t be forged', async () => {
  await befriend(0, 1);
  const { id } = await send(0, [1]);
  const before = [await stored(id), await storedGuests(id)];
  const row = (await db.query('select id from pull_up_invitees where pull_up_id = $1', [id])).rows[0].id;
  for (const [i, sql, args] of [
    [0, "insert into pull_ups(sender_id, note, place, starts_at, ends_at) values($1, 'Hi', 'Here', now(), now() + interval '6 hours')", [users[0]]],
    [0, 'update pull_ups set going_count = 99 where id = $1', [id]],
    [0, "update pull_ups set ends_at = ends_at + interval '1 day', starts_at = starts_at + interval '1 day' where id = $1", [id]],
    [0, 'delete from pull_ups where id = $1', [id]],
    [1, 'update pull_ups set note = $2 where id = $1', [id, 'hacked']],
    [0, 'insert into pull_up_invitees(pull_up_id, user_id) values($1, $2)', [id, users[2]]],
    [1, "update pull_up_invitees set answer = 'going' where id = $1", [row]],
    [0, "update pull_up_invitees set answer = 'cant' where id = $1", [row]],
    [0, 'delete from pull_up_invitees where id = $1', [row]],
    [1, 'delete from pull_up_invitees where id = $1', [row]],
  ]) {
    const error = await failure(rpc(i, sql, args));
    assert.equal(error?.code, '42501', sql);
  }
  assert.deepEqual([await stored(id), await storedGuests(id)], before);
  for (const table of ['private.pull_up_send_log', 'private.pull_up_coming_pushes']) {
    assert.match(await outcome(rpc(0, `select * from ${table}`)), /permission denied/, table);
  }
});

// ---------------------------------------------------------------------------
// 6. Answering
// ---------------------------------------------------------------------------
test('Answering "I\'m coming" or "Can\'t make it" keeps the totals right, and the answer can be changed', async () => {
  for (const i of [1, 2, 3]) await befriend(0, i);
  const { id } = await send(0, [1, 2, 3]);
  assert.deepEqual(await totals(id), { invited: 3, going: 0, cant: 0 });
  assert.equal(await answer(1, id, true), 'going');
  assert.equal(await answer(2, id, false), 'cant');
  assert.deepEqual(await totals(id), { invited: 3, going: 1, cant: 1 });
  assert.equal(await answer(2, id, true), 'going');
  assert.deepEqual(await totals(id), { invited: 3, going: 2, cant: 0 });
  // The same answer again changes nothing (not even the time).
  const at = (await one('select answered_at from pull_up_invitees where pull_up_id = $1 and user_id = $2', [id, users[1]])).answered_at;
  assert.equal(await answer(1, id, true), 'going');
  assert.equal((await one('select answered_at from pull_up_invitees where pull_up_id = $1 and user_id = $2', [id, users[1]])).answered_at.getTime(), at.getTime());
  assert.ok(at instanceof Date);
  assert.equal((await one('select answered_at from pull_up_invitees where pull_up_id = $1 and user_id = $2', [id, users[3]])).answered_at, null);
});

test('Answering is refused when not invited, for your own, after it ended or was called off, after unfriending, when banned, or from another account', async () => {
  for (const i of [1, 2, 3]) await befriend(0, i);
  const { id } = await send(0, [1, 2]);
  assert.equal(await outcome(answer(3, id, true)), GONE, 'a friend who wasn\'t invited');
  assert.equal(await outcome(answer(4, id, true)), GONE, 'a stranger');
  assert.equal(await outcome(answer(0, id, true)), GONE, 'the sender');
  assert.equal(await outcome(answer(1, randomUUID(), true)), GONE, 'a made-up id');
  assert.equal(await outcome(answer(1, id, true, users[2])), LOGIN_CHANGED);
  assert.equal(await outcome(answer(1, id, true, null)), LOGIN_CHANGED);
  assert.equal(await outcome(answer(1, id, null)), 'Something went wrong – please try again.');
  assert.equal(await outcome(loggedOut('select answer_pull_up($1, true, $2)', [id, users[1]])), 'Please log in again');
  assert.match(await outcome(visitor('select answer_pull_up($1, true, $2)', [id, users[1]])), /permission denied/);
  await ban(2);
  assert.equal(await outcome(answer(2, id, true)), NOT_AVAILABLE);
  assert.deepEqual(await totals(id), { invited: 2, going: 0, cant: 0 });
  // Unfriended: gone.
  await rpc(1, 'delete from friendships where $1 in (requester_id, addressee_id)', [users[0]]);
  assert.equal(await outcome(answer(1, id, true)), GONE);
  // Called off.
  await befriend(0, 1);
  const second = await send(0, [1]);
  await cancel(0, second.id);
  assert.equal(await outcome(answer(1, second.id, true)), GONE);
});

// ---------------------------------------------------------------------------
// 7. Notifications
// ---------------------------------------------------------------------------
test('Each invited friend gets one notification that opens the pull up, with the time in their own clock', async () => {
  for (const i of [1, 2, 3]) await befriend(0, i);
  const tokens = [await pushTo(1, -300), await pushTo(2), await pushTo(3, 60)];
  const mine = await pushTo(0);
  const { id } = await send(0, [1, 2, 3], { starts: "now() + interval '3 hours'" });
  const { starts_at: start, created_at: sent } = await stored(id);
  const expected = [
    `Movie night 🍿 · My place · ${localWords(start, sent, -300)}`,
    'Movie night 🍿 · My place · in about 3 hours',
    `Movie night 🍿 · My place · ${localWords(start, sent, 60)}`,
  ];
  for (const [k, token] of tokens.entries()) {
    assert.deepEqual(await pushesTo(token), [{ title: '📍 QA 0 invited you to pull up', body: expected[k], data: { type: 'pull_up', pull_up: id } }], token);
  }
  assert.deepEqual(await pushesTo(mine), [], 'the sender gets nothing');
  assert.equal(await allPushes(), 3);
});

test('The time words: "today at 9:00 PM" in the friend\'s clock, other days, "in N min", "in about N hours" and "right now"', async () => {
  await db.query("insert into push_tokens(token, user_id, platform) values('qa-when', $1, 'ios')", [users[1]]);
  // A start 1–2 hours away on the hour. With the friend's clock set so it is 9 PM for them, it's "today at 9:00 PM".
  // (In one transaction, so "now" stays the same for every step.)
  await db.transaction(async (tx) => {
    const start = "date_trunc('hour', now()) + interval '2 hours'";
    const hour = Number((await tx.query(`select extract(hour from (${start}) at time zone 'UTC') as h`)).rows[0].h);
    let offset = (21 - hour) * 60;
    if (offset > 840) offset -= 1440;
    if (offset < -720) offset += 1440;
    await tx.query("update push_tokens set utc_offset_minutes = $1 where token = 'qa-when'", [offset]);
    assert.equal((await tx.query(`select private.pull_up_when(${start}, $1) as w`, [users[1]])).rows[0].w, 'today at 9:00 PM', `offset ${offset}`);
    // 5 hours behind UTC (for example New York in winter).
    const { rows: [r] } = await tx.query(`select (${start}) as s, now() as n`);
    await tx.query("update push_tokens set utc_offset_minutes = -300 where token = 'qa-when'");
    assert.equal((await tx.query(`select private.pull_up_when(${start}, $1) as w`, [users[1]])).rows[0].w, localWords(r.s, r.n, -300));
    // Two days ahead: the day's name.
    const later = `${start} + interval '2 days'`;
    const { rows: [l] } = await tx.query(`select (${later}) as s`);
    const words = (await tx.query(`select private.pull_up_when(${later}, $1) as w`, [users[1]])).rows[0].w;
    assert.equal(words, localWords(l.s, r.n, -300));
    assert.match(words, /^(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|tomorrow) at \d{1,2}:00 (AM|PM)$/);
  });
  // The most recently used phone's clock wins; a phone without a time zone is skipped.
  await db.transaction(async (tx) => {
    await tx.query("update push_tokens set utc_offset_minutes = 0, updated_at = now() - interval '1 day' where token = 'qa-when'");
    await tx.query("insert into push_tokens(token, user_id, platform, utc_offset_minutes, updated_at) values('qa-when-2', $1, 'ios', 60, now() - interval '1 hour'), ('qa-when-3', $1, 'ios', null, now())", [users[1]]);
    const start = "date_trunc('hour', now()) + interval '2 hours'";
    const { rows: [r] } = await tx.query(`select (${start}) as s, now() as n`);
    assert.equal((await tx.query(`select private.pull_up_when(${start}, $1) as w`, [users[1]])).rows[0].w, localWords(r.s, r.n, 60));
    await tx.query("delete from push_tokens where token in ('qa-when-2', 'qa-when-3')");
  });
  // No time zone saved: how long until it starts.
  await db.query("update push_tokens set utc_offset_minutes = null where token = 'qa-when'");
  const plain = async (startSql) => (await db.query(`select private.pull_up_when(${startSql}, $1) as w`, [users[1]])).rows[0].w;
  assert.equal(await plain("now() + interval '40 minutes'"), 'in 40 min');
  assert.equal(await plain("now() + interval '70 minutes'"), 'in about 1 hour');
  assert.equal(await plain("now() + interval '2 hours'"), 'in about 2 hours');
  assert.equal(await plain("now() + interval '150 minutes'"), 'in about 3 hours');
  // Starting now (or within 2 minutes): "right now", whatever the clock.
  for (const start of ['now()', "now() + interval '2 minutes'"]) assert.equal(await plain(start), 'right now', start);
  await db.query("update push_tokens set utc_offset_minutes = 120 where token = 'qa-when'");
  assert.equal(await plain('now()'), 'right now');
  // Somebody with no phone at all.
  assert.equal((await db.query("select private.pull_up_when(now() + interval '2 hours', $1) as w", [users[5]])).rows[0].w, 'in about 2 hours');
  assert.match(await outcome(rpc(0, 'select private.pull_up_when(now(), $1)', [users[1]])), /permission denied/);
});

test('No invite notification when the switch is off, the friend muted the sender, they have no phone – but the invite is still there', async () => {
  for (const i of [1, 2, 3, 4]) await befriend(0, i);
  const tokens = { 1: await pushTo(1), 2: await pushTo(2), 4: await pushTo(4) };
  await setting(1, false);
  await mute(2, 0);
  // Someone else muted: that doesn't matter.
  await mute(4, 5);
  const { id, n } = await send(0, [1, 2, 3, 4], { starts: 'null' });
  assert.equal(n, 4);
  assert.deepEqual(await pushesTo(tokens[1]), []);
  assert.deepEqual(await pushesTo(tokens[2]), []);
  assert.deepEqual((await pushesTo(tokens[4])).map((p) => p.body), ['Movie night 🍿 · My place · right now']);
  for (const i of [1, 2, 3, 4]) assert.deepEqual(await seenIds(i), [id], `person ${i}`);
  // Other switches off don't matter, and the switch back on works again.
  await setting(1, true);
  await db.query('update notification_prefs set messages = false, likes = false where user_id = $1', [users[1]]);
  await send(0, [1]);
  assert.equal((await pushesTo(tokens[1])).length, 1);
});

test('A notification that can\'t be queued never stops the pull up', async () => {
  await befriend(0, 1);
  await pushTo(1);
  const id = randomUUID();
  await asUser(db, users[0], async (tx) => {
    await tx.query("select set_config('test.push_failure', 'on', true)");
    await tx.query("select send_pull_up($1, $2::uuid[], 'Hi', 'Here', null, $3)", [id, [users[1]], users[0]]);
  });
  assert.ok(await stored(id));
  assert.equal(await allPushes(), 0);
  assert.deepEqual(await seenIds(1), [id]);
});

test('"Is coming": the sender hears once per friend, at most once every 10 minutes per pull up; "Can\'t make it" never sends', async () => {
  for (const i of [1, 2, 3, 4]) await befriend(0, i);
  const sender = await pushTo(0);
  const { id } = await send(0, [1, 2, 3, 4]);
  const heard = async () => (await pushesTo(sender)).map((p) => [p.title, p.body, p.data.pull_up]);
  await answer(4, id, false);
  assert.deepEqual(await heard(), []);
  await answer(1, id, true);
  // (The words since the Plans tab update, 18 Dec: "Sam is in for 🍔 Food". Who hears, and how often, is unchanged.)
  assert.deepEqual(await heard(), [['🙌 Your plan', 'QA 1 is in for Movie night 🍿', id]]);
  // A second friend within 10 minutes: no new notification (the screen still updates).
  await answer(2, id, true);
  assert.equal((await heard()).length, 1);
  // 11 minutes later, a third friend: one more.
  await db.query("update private.pull_up_coming_pushes set pushed_at = pushed_at - interval '11 minutes' where pull_up_id = $1", [id]);
  await answer(3, id, true);
  assert.deepEqual((await heard()).at(-1), ['🙌 Your plan', 'QA 3 is in for Movie night 🍿', id]);
  assert.equal((await heard()).length, 2);
  // Changing back and forth never sends again – not even after 10 minutes.
  await db.query("update private.pull_up_coming_pushes set pushed_at = pushed_at - interval '1 hour' where pull_up_id = $1", [id]);
  for (const i of [1, 2]) {
    await answer(i, id, false);
    await answer(i, id, true);
  }
  assert.equal((await heard()).length, 2);
  assert.deepEqual(await totals(id), { invited: 4, going: 3, cant: 1 });
  // Nobody else got anything from the answers.
  assert.equal(await allPushes(), 2);
});

test('"Is coming" respects the sender\'s switch and mutes, and a skipped one doesn\'t start the 10 minutes', async () => {
  for (const i of [1, 2, 3]) await befriend(0, i);
  const sender = await pushTo(0);
  const { id } = await send(0, [1, 2, 3]);
  await setting(0, false);
  await answer(1, id, true);
  assert.deepEqual(await pushesTo(sender), []);
  assert.equal((await one('select pushed_at from private.pull_up_coming_pushes where user_id = $1', [users[1]])).pushed_at, null);
  await setting(0, true);
  await mute(0, 2);
  await answer(2, id, true);
  assert.deepEqual(await pushesTo(sender), []);
  await answer(3, id, true);
  assert.deepEqual((await pushesTo(sender)).map((p) => p.body), ['QA 3 is in for Movie night 🍿']);
});

test('Calling it off deletes it for everyone at once; only friends who said "I\'m coming" are told', async () => {
  for (const i of [1, 2, 3]) await befriend(0, i);
  const tokens = [await pushTo(1), await pushTo(2), await pushTo(3)];
  const { id } = await send(0, [1, 2, 3]);
  await answer(1, id, true);
  await answer(2, id, false);
  await db.query('truncate net.sent restart identity');
  // Only the sender can call it off; anyone else changes nothing, quietly.
  for (const i of [1, 4]) {
    assert.equal(await outcome(cancel(i, id)), 'ok');
    assert.ok(await stored(id));
  }
  assert.equal(await outcome(cancel(0, id, users[1])), LOGIN_CHANGED);
  assert.equal(await outcome(loggedOut('select cancel_pull_up($1, $2)', [id, users[0]])), 'Please log in again');
  assert.match(await outcome(visitor('select cancel_pull_up($1, $2)', [id, users[0]])), /permission denied/);
  await cancel(0, id);
  assert.equal(await stored(id), undefined);
  assert.equal(await count('pull_up_invitees'), 0);
  assert.equal(await count('private.pull_up_coming_pushes'), 0);
  for (const i of [0, 1, 2, 3]) assert.deepEqual(await seen(i), [], `person ${i}`);
  assert.deepEqual(await pushesTo(tokens[0]), [{ title: '❌ QA 0 called off the pull up', body: 'Movie night 🍿', data: { type: 'pull_up', pull_up: id } }]);
  assert.deepEqual(await pushesTo(tokens[1]), []);
  assert.deepEqual(await pushesTo(tokens[2]), []);
  // Again: nothing (it's gone).
  assert.equal(await outcome(cancel(0, id)), 'ok');
  assert.equal(await allPushes(), 1);
  // One that has already ended is tidied quietly.
  const { id: old } = await send(0, [1]);
  await answer(1, old, true);
  await goBack(old, 7 * 60);
  await db.query('truncate net.sent restart identity');
  await cancel(0, old);
  assert.equal(await stored(old), undefined);
  assert.equal(await allPushes(), 0);
});

test('Calling it off never tells a friend who was banned, blocked (friendship row kept) or falls under the teen rule since saying "I\'m coming"', async () => {
  for (const i of [1, 2, 3, 4]) await befriend(0, i);
  await birthday(0, 30);
  await birthday(3, 15);
  const tokens = [await pushTo(1), await pushTo(2), await pushTo(3), await pushTo(4)];
  const { id } = await send(0, [1, 2, 3, 4]);
  for (const i of [1, 2, 3, 4]) await answer(i, id, true);
  // After saying they're coming, and with their invited rows still stored:
  await ban(1);                                                                                        // 1 is banned
  await db.query('insert into blocks(blocker_id, blocked_id) values($1, $2)', [users[2], users[0]]);    // 2 blocked the sender
  await db.query('insert into private.live_unconfirmed_friends(teen, other) values($1, $2)', [users[3], users[0]]); // 3: the teen rule
  assert.equal(await count('pull_up_invitees where pull_up_id = $1', [id]), 4, 'their rows are still there');
  await db.query('truncate net.sent restart identity');
  await cancel(0, id);
  for (const k of [0, 1, 2]) assert.deepEqual(await pushesTo(tokens[k]), [], `person ${k + 1}`);
  assert.deepEqual((await pushesTo(tokens[3])).map((p) => p.title), ['❌ QA 0 called off the pull up']);
});

// ---------------------------------------------------------------------------
// 7b. Reporting
// ---------------------------------------------------------------------------
const reportPullUp = (i, id, reason = 'other', expected = users[i]) => rpc(i, 'select report_pull_up($1, $2, $3)', [id, reason, expected]);
const reportsBy = async (i) => (await db.query(`select reporter_id, reported_user_id, content_type, content_id, reason, details, status
  from reports where reporter_id = $1 order by created_at, id`, [users[i]])).rows;

test('Reporting a pull up saves the note, place and time with the report (written by the server), and it stays after it is called off', async () => {
  await befriend(0, 1);
  await birthday(0, 30);
  await birthday(1, 15);
  const { id } = await send(0, [1], { note: "Party at mine, don't tell your parents", place: '12 Elm St' });
  const starts = (await one("select to_char(starts_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') as t from pull_ups where id = $1", [id])).t;
  const details = `Pull up ${id}: Party at mine, don't tell your parents · 12 Elm St · starts ${starts} UTC`;
  await reportPullUp(1, id, 'dangerous_dare');
  // A second tap (or trying again after a lost answer) saves nothing new.
  await reportPullUp(1, id, 'other');
  const expected = [{ reporter_id: users[1], reported_user_id: users[0], content_type: 'user', content_id: users[0], reason: 'dangerous_dare', details, status: 'open' }];
  assert.deepEqual(await reportsBy(1), expected);
  // The sender calls it off a minute later: the pull up is gone, the copy in the report stays.
  await cancel(0, id);
  assert.equal(await stored(id), undefined);
  assert.deepEqual(await reportsBy(1), expected);
  // The same after the hourly tidy-up of one that ended.
  await befriend(0, 2);
  const other = await send(0, [2], { note: 'Pizza', place: 'The park' });
  await reportPullUp(2, other.id, '');
  await goBack(other.id, 7 * 60);
  await db.query('select private.pull_up_tidy()');
  assert.equal(await stored(other.id), undefined);
  const [saved] = await reportsBy(2);
  assert.match(saved.details, new RegExp(`^Pull up ${other.id}: Pizza · The park · starts \\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2} UTC$`));
  assert.equal(saved.reason, 'other', 'an empty reason is saved as "other"');
});

test('A made-up copy can\'t be passed off as the server\'s: words sent straight into a report are marked, and the real copy is still saved', async () => {
  await befriend(0, 1);
  const { id } = await send(0, [1]);
  const fake = `Pull up ${id}: something they never wrote · Nowhere · starts 2026-11-27 22:10 UTC`;
  await rpc(1, `insert into reports(reporter_id, reported_user_id, content_type, content_id, reason, details)
    values($1, $2, 'user', $2, 'other', $3)`, [users[1], users[0], fake]);
  await reportPullUp(1, id);
  await reportPullUp(1, id);
  const details = (await reportsBy(1)).map((r) => r.details);
  assert.equal(details.length, 2, 'the made-up one didn\'t count as "already reported"');
  assert.equal(details[0], `Written by the reporter: ${fake}`);
  assert.match(details[1], new RegExp(`^Pull up ${id}: Movie night 🍿 · My place · starts `));
  // The same fake copy sent with a report about a chat message from the sender (the server fills in who it's about):
  // marked too, so only the server's copy starts with "Pull up <id>:".
  const dm = (await rpc(0, "insert into messages(sender_id, recipient_id, kind, body) values($1, $2, 'text', 'hey') returning id",
    [users[0], users[1]])).rows[0].id;
  await rpc(1, `insert into reports(reporter_id, reported_user_id, content_type, content_id, reason, details)
    values($1, $2, 'message', $3, 'other', $4)`, [users[1], users[0], dm, fake]);
  const aboutMessage = await one("select reported_user_id, details from reports where content_type = 'message'");
  assert.deepEqual([aboutMessage.reported_user_id, aboutMessage.details], [users[0], `Written by the reporter: ${fake}`]);
  assert.equal(await count("reports where details like 'Pull up %'"), 1);
});

test('Only an invited friend can report a pull up this way – not the sender, other friends, strangers, after a block or the end, or from another account', async () => {
  for (const i of [1, 2, 3]) await befriend(0, i);
  const { id } = await send(0, [1, 3]);
  // The sender, a friend who wasn't invited, a stranger, a made-up id.
  for (const i of [0, 2, 4]) assert.equal(await outcome(reportPullUp(i, id)), GONE, `person ${i}`);
  assert.equal(await outcome(reportPullUp(1, randomUUID())), GONE, 'a made-up id');
  assert.equal(await outcome(reportPullUp(1, id, 'other', users[2])), LOGIN_CHANGED);
  assert.equal(await outcome(loggedOut('select report_pull_up($1, $2, $3)', [id, 'other', users[1]])), 'Please log in again');
  assert.match(await outcome(visitor('select report_pull_up($1, $2, $3)', [id, 'other', users[1]])), /permission denied/);
  // A block with the friendship row kept (as in the dashboard): their row is still stored, but they can't see it.
  await db.query('insert into blocks(blocker_id, blocked_id) values($1, $2)', [users[0], users[3]]);
  assert.equal(await count('pull_up_invitees where pull_up_id = $1 and user_id = $2', [id, users[3]]), 1);
  assert.equal(await outcome(reportPullUp(3, id)), GONE);
  // Ended (even before the tidy-up).
  await goBack(id, 7 * 60);
  assert.equal(await outcome(reportPullUp(1, id)), GONE);
  assert.equal(await count('reports'), 0);
});

// ---------------------------------------------------------------------------
// 8. Unfriending, blocking and deleting accounts
// ---------------------------------------------------------------------------
test('Unfriending or blocking after it was sent: that friend is taken off at once and the totals are counted again', async () => {
  for (const i of [1, 2, 3]) await befriend(0, i);
  const { id } = await send(0, [1, 2, 3]);
  // And one that person 1 sent to person 0.
  const theirs = await send(1, [0]);
  await answer(1, id, true);
  await answer(2, id, true);
  assert.deepEqual(await totals(id), { invited: 3, going: 2, cant: 0 });
  // Person 1 unfriends person 0.
  await rpc(1, 'delete from friendships where $1 in (requester_id, addressee_id)', [users[0]]);
  assert.deepEqual((await storedGuests(id)).map((r) => r.user_id), who([2, 3]));
  assert.deepEqual(await totals(id), { invited: 2, going: 1, cant: 0 });
  // The private "said I'm coming" line goes with the invited row.
  assert.equal(await count('private.pull_up_coming_pushes where pull_up_id = $1 and user_id = $2', [id, users[1]]), 0);
  assert.equal(await count('private.pull_up_coming_pushes where pull_up_id = $1 and user_id = $2', [id, users[2]]), 1);
  assert.deepEqual((await seen(1)).filter((r) => r.sender_id === users[0]), [], 'person 1 sees nothing of person 0\'s');
  assert.deepEqual(await seenGuests(1, id), []);
  assert.deepEqual(await storedGuests(theirs.id), [], 'and person 0 is off person 1\'s');
  assert.deepEqual(await seenIds(0), [id]);
  // Person 3 blocks person 0 (as the app does).
  await rpc(3, 'select block_user($1, $2)', [users[0], users[3]]);
  assert.deepEqual((await storedGuests(id)).map((r) => r.user_id), who([2]));
  assert.deepEqual(await totals(id), { invited: 1, going: 1, cant: 0 });
  assert.deepEqual(await seen(3), []);
  assert.deepEqual(await seenGuestIds(0, id), who([2]));
  // Person 2 is untouched.
  assert.deepEqual(await seenIds(2), [id]);
});

test('Deleting an account deletes its pull ups and its answers, and the totals are counted again', async () => {
  for (const i of [1, 2, 3]) await befriend(0, i);
  await befriend(1, 2);
  const mine = await send(0, [1, 2]);
  const theirs = await send(1, [0, 2]);
  await answer(1, mine.id, true);
  await answer(2, mine.id, true);
  await answer(0, theirs.id, true);
  // Person 1 deletes their account: their pull up goes, they're taken off person 0's.
  await db.query('delete from auth.users where id = $1', [users[1]]);
  assert.equal(await stored(theirs.id), undefined);
  assert.deepEqual((await storedGuests(mine.id)).map((r) => r.user_id), who([2]));
  assert.deepEqual(await totals(mine.id), { invited: 1, going: 1, cant: 0 });
  assert.equal(await count('private.pull_up_coming_pushes where user_id = $1 or pull_up_id = $2', [users[1], theirs.id]), 0);
  assert.equal(await sends(1), null);
  // Person 0 deletes theirs: everything of it goes.
  await db.query('delete from auth.users where id = $1', [users[0]]);
  assert.equal(await count('pull_ups'), 0);
  assert.equal(await count('pull_up_invitees'), 0);
  assert.equal(await count('private.pull_up_coming_pushes'), 0);
  assert.equal(await count('private.pull_up_send_log'), 0);
});

// ---------------------------------------------------------------------------
// 9. The tidy-up
// ---------------------------------------------------------------------------
test('The hourly tidy-up deletes ended pull ups and send lines older than a day, and keeps the rest; app users cannot run it', async () => {
  for (const i of [1, 2]) await befriend(0, i);
  await befriend(1, 2);
  const open = await send(0, [1]);
  const ended = await send(0, [2], { starts: 'null' });
  await answer(2, ended.id, true);
  await goBack(ended.id, 6 * 60 + 1);
  await send(1, [2]);
  await sentAgo(0, '24 hours 1 minute', { last: 0 });
  await db.query('select private.pull_up_tidy()');
  assert.deepEqual((await db.query('select id from pull_ups where sender_id = $1', [users[0]])).rows.map((r) => r.id), [open.id]);
  assert.equal(await count('pull_up_invitees where pull_up_id = $1', [ended.id]), 0);
  assert.equal(await count('private.pull_up_coming_pushes where pull_up_id = $1', [ended.id]), 0);
  // Person 0's older line is gone; their newer one and person 1's stay.
  assert.equal(await count('private.pull_up_send_log where user_id = $1', [users[0]]), 1);
  assert.deepEqual(await sends(0), { invites: 1, people: 1 });
  assert.deepEqual(await sends(1), { invites: 1, people: 1 });
  assert.equal(await count('pull_ups'), 2);
  assert.match(await outcome(rpc(0, 'select private.pull_up_tidy()')), /permission denied/);
  assert.match(await outcome(visitor('select private.pull_up_tidy()')), /permission denied/);
});

test('The helpers can\'t be run by app users', async () => {
  for (const sql of [
    'select private.pull_up_friends($1, $1)',
    "select private.pull_up_push($1, $1, 'Hi', 'There', gen_random_uuid())",
    'select private.pull_up_recount($1)',
    "select private.pull_up_when(now(), $1)",
  ]) {
    assert.match(await outcome(rpc(0, sql, [users[1]])), /permission denied/, sql);
  }
});
