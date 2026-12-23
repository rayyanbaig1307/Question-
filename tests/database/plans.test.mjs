// Plans board 📋 (supabase/migrations/20270106000000_plans.sql): post a quick plan ("gym at 6", "anyone down for
// food?") with an optional time. Friends tap "I'm in"; the poster sees who joined. Only friends (both ways: no blocks,
// the teen one-tap rule) see it, other people's names only if they're friends too (otherwise just the count), it
// disappears at its time or after 24 hours, and there are limits and notifications.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users.
// Nothing here talks to a live project.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import {
  applyMigrationFile, asUser, createLocalDatabase, friend, initializeDatabase, remainingMigrations, seedUsers, wordFilterOn,
} from './local-db.mjs';

const MIGRATION = '20270106000000_plans.sql';
// The Plans tab update (18 Dec) is on top of this file on the real server. It leaves post_plan exactly as it is
// (tested here), changes only the WORDS of the "is in" notification, lets the table also hold the new app's plans
// (a place; gone 3 hours after the start – tests/database/plans-tab.test.mjs) and adds a second rule per table that
// can only hide rows. So whenever a test runs this file again, it puts the Plans tab update back on top after it.
const PLANS_TAB = '20270214000000_plans_tab.sql';
const runAgain = async () => { await applyMigrationFile(db, MIGRATION); await applyMigrationFile(db, PLANS_TAB); };
// Not live yet when this update goes out, so this file must work without them.
const NOT_LIVE = ['20261231000000_main_character.sql', '20270102000000_public_chat_text.sql', '20270104000000_down_now.sql',
  '20270105000000_pull_up.sql'];
const GONE = 'This plan is over or was deleted.';
const NOT_AVAILABLE = 'Plans aren\'t available on your account right now.';
const NOTE_MESSAGE = 'Write a short plan (up to 100 characters).';
const TOO_SOON = 'That time is too soon or has passed – pick a later one.';
const TOO_FAR = 'Pick a time in the next 24 hours.';
const FULL = 'You have 3 plans up already – delete one first.';
const DAY_LIMIT = 'You\'ve posted a lot of plans today – try again tomorrow.';
const OWN_PLAN = 'You can\'t join your own plan.';
const WRONG = 'Something went wrong – please try again.';
const WORD_NOT_ALLOWED = 'That word isn\'t allowed on Peekaboo.';
const LOGIN_CHANGED = 'Your login has changed - please try again';
const SLOW_DOWN = 'Slow down – try again in a few minutes.';
const MARKED = 'Written by the reporter: ';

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
const unfriend = (i, j) => rpc(i, 'delete from friendships where $1 in (requester_id, addressee_id)', [users[j]]);
const blockRow = (i, j) => db.query('insert into blocks(blocker_id, blocked_id) values($1, $2)', [users[i], users[j]]);
const who = (list) => list.map((f) => (typeof f === 'number' ? users[f] : f));

// Person i posts a plan, as the app does. `starts` is an SQL expression (the tests' own text); 'null' = no time.
async function post(i, { id = randomUUID(), note = 'Gym at 6', starts = 'null', expected = users[i] } = {}) {
  const { rows: [r] } = await rpc(i, `select post_plan($1, $2, ${starts}, $3) as e`, [id, note, expected]);
  return { id, expires: r.e };
}
const join = async (i, id, joining = true, expected = users[i]) =>
  (await rpc(i, 'select join_plan($1, $2, $3) as j', [id, joining, expected])).rows[0].j;
const remove = (i, id, expected = users[i]) => rpc(i, 'select delete_plan($1, $2)', [id, expected]);
const report = (i, id, reason = 'other', expected = users[i]) => rpc(i, 'select report_plan($1, $2, $3)', [id, reason, expected]);
// What person i's app gets back (only what the rules let them see).
const seen = async (i) => (await rpc(i, 'select id, user_id, note, joined_count from plans order by created_at, id')).rows;
const seenIds = async (i) => (await seen(i)).map((r) => r.id);
const seenJoins = async (i, id) => (await rpc(i, 'select user_id from plan_joins where plan_id = $1 order by user_id', [id])).rows.map((r) => r.user_id);
// Everything stored (as the owner in the dashboard).
const stored = async (id) => (await db.query('select * from plans where id = $1', [id])).rows[0];
const storedJoins = async (id) => (await db.query('select user_id from plan_joins where plan_id = $1 order by user_id', [id])).rows.map((r) => r.user_id);
const joined = async (id) => (await stored(id))?.joined_count;
// What the limits count for person i: their plans posted in the last 24 hours, and how many of them sent a
// notification (null: none).
const posts = async (i) => {
  const { rows: [r] } = await db.query(`select count(*)::int as posted, (count(*) filter (where pushed))::int as pushed
    from private.plan_post_log where user_id = $1 and posted_at > now() - interval '24 hours'`, [users[i]]);
  return r.posted ? r : null;
};
// Pretends some of person i's plans were posted earlier: moves their post lines (oldest first) back by `age`.
async function postedAgo(i, age, { first = 0, last = Infinity } = {}) {
  const lines = (await db.query('select id from private.plan_post_log where user_id = $1 order by id', [users[i]])).rows.map((r) => r.id);
  const ids = lines.slice(first, Number.isFinite(last) ? last + 1 : undefined);
  await db.query('update private.plan_post_log set posted_at = now() - $2::interval where id = any($1::bigint[])', [ids, age]);
}
// Pretends the clock moved on: moves a plan back by some minutes (all its times, so its checks still hold).
const goBack = (id, minutes) => db.query(`update plans set created_at = created_at - make_interval(mins => $2),
  starts_at = starts_at - make_interval(mins => $2), expires_at = expires_at - make_interval(mins => $2) where id = $1`, [id, minutes]);
async function pushTo(i, offset = null, canPlans = true, name = `qa-plan-${i}`) {
  const token = `ExponentPushToken[${name}]`;
  await db.query(`insert into push_tokens(token, user_id, platform, utc_offset_minutes, can_plans) values($1, $2, 'ios', $3, $4)
    on conflict (token) do update set user_id = excluded.user_id, utc_offset_minutes = excluded.utc_offset_minutes,
      can_plans = excluded.can_plans`, [token, users[i], offset, canPlans]);
  return token;
}
// Every Plans message to one phone, in every batch (other notifications, like friend requests, are left out).
const pushesTo = async (token) => (await db.query(`select e->>'title' as title, e->>'body' as body, e->'data' as data
  from net.sent s, jsonb_array_elements(s.body) e where e->>'to' = $1 and e->'data'->>'type' = 'plan' order by s.id`, [token])).rows;
const allPushes = async () => count("net.sent s, jsonb_array_elements(s.body) e where e->'data'->>'type' = 'plan'");
const setting = (i, on) => db.query(`insert into notification_prefs(user_id, plans) values($1, $2)
  on conflict (user_id) do update set plans = excluded.plans`, [users[i], on]);
const mute = (i, j) => db.query(`insert into friend_settings(user_id, friend_id, mute_messages) values($1, $2, true)
  on conflict (user_id, friend_id) do update set mute_messages = true`, [users[i], users[j]]);
const ban = (i) => db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [users[i]]);
const birthday = (i, years) => rpc(i, 'select set_birthday((current_date - make_interval(years => $1))::date)', [years]);
// Person `teen` was added in one tap by `other` before 6 Nov (never said yes).
const oneTap = (teen, other) => db.query('insert into private.live_unconfirmed_friends(teen, other) values($1, $2)', [users[teen], users[other]]);

// The time words a push uses (the same as private.plan_when) for a clock `offset` minutes from UTC.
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
  const { id } = await post(0);
  await join(1, id);
  const before = [await stored(id), await storedJoins(id), await posts(0), await count('private.plan_join_pushes')];
  await applyMigrationFile(db, MIGRATION);
  await runAgain();
  assert.deepEqual([await stored(id), await storedJoins(id), await posts(0), await count('private.plan_join_pushes')], before, 'what was posted stays');
  for (const [schema, table] of [['public', 'plans'], ['public', 'plan_joins'], ['private', 'plan_post_log'], ['private', 'plan_join_pushes']]) {
    assert.equal(await count('pg_tables where schemaname = $1 and tablename = $2', [schema, table]), 1, table);
  }
  // Row-level security is on, with this file's one rule each, for reading only – and the Plans tab update's extra
  // rule each ("Real friends only"), which can only hide rows and is still there after this file ran again.
  for (const table of ['plans', 'plan_joins']) {
    assert.equal((await one(`select relrowsecurity as on from pg_class where oid = 'public.${table}'::regclass`)).on, true, table);
  }
  assert.deepEqual((await db.query("select tablename, policyname, permissive, cmd, roles::text from pg_policies where schemaname = 'public' and tablename in ('plans', 'plan_joins') order by 1, 2")).rows, [
    { tablename: 'plan_joins', policyname: 'Friends can see who is in', permissive: 'PERMISSIVE', cmd: 'SELECT', roles: '{authenticated}' },
    { tablename: 'plan_joins', policyname: 'Real friends only', permissive: 'RESTRICTIVE', cmd: 'SELECT', roles: '{public}' },
    { tablename: 'plans', policyname: 'Friends can see plans', permissive: 'PERMISSIVE', cmd: 'SELECT', roles: '{authenticated}' },
    { tablename: 'plans', policyname: 'Real friends only', permissive: 'RESTRICTIVE', cmd: 'SELECT', roles: '{public}' },
  ]);
  // App users may only read; visitors get nothing; the private tables are for nobody.
  const rights = async (role, table) => {
    const all = [];
    for (const right of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) {
      if ((await one('select has_table_privilege($1, $2, $3) as ok', [role, table, right])).ok) all.push(right);
    }
    return all;
  };
  for (const table of ['public.plans', 'public.plan_joins']) {
    assert.deepEqual(await rights('authenticated', table), ['SELECT'], table);
    assert.deepEqual(await rights('anon', table), [], table);
  }
  for (const table of ['private.plan_post_log', 'private.plan_join_pushes']) {
    for (const role of ['authenticated', 'anon', 'public']) assert.deepEqual(await rights(role, table), [], `${role} ${table}`);
  }
  // Live updates: the two public tables once, the private ones never.
  const published = (await db.query("select schemaname || '.' || tablename as t from pg_publication_tables where pubname = 'supabase_realtime' and tablename like 'plan%' order by 1")).rows.map((r) => r.t);
  assert.deepEqual(published, ['public.plan_joins', 'public.plans']);
  // A removed row's live update carries only the key, and the key is a random id – never who it was.
  for (const table of ['plans', 'plan_joins']) {
    const key = (await db.query(`select a.attname from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
      where i.indrelid = 'public.${table}'::regclass and i.indisprimary`)).rows.map((r) => r.attname);
    assert.deepEqual(key, ['id'], table);
    assert.equal((await one(`select relreplident from pg_class where oid = 'public.${table}'::regclass`)).relreplident, 'd', table);
  }
  // Each person is in once at most. The foreign keys have the names the app's select uses.
  assert.equal(await count("pg_constraint where conname = 'plan_joins_once' and contype = 'u' and conrelid = 'public.plan_joins'::regclass"), 1);
  for (const [name, table] of [['plans_user_id_fkey', 'plans'], ['plan_joins_plan_id_fkey', 'plan_joins'], ['plan_joins_user_id_fkey', 'plan_joins']]) {
    assert.equal(await count(`pg_constraint where conname = $1 and contype = 'f' and conrelid = 'public.${table}'::regclass`, [name]), 1, name);
  }
  assert.deepEqual((await db.query("select schedule, command from cron.job where jobname = 'peekaboo-plans-tidy'")).rows,
    [{ schedule: '53 * * * *', command: 'select private.plan_tidy()' }]);
  // Every function it adds runs as the server, with a fixed search path.
  const fns = (await db.query(`select p.oid::regprocedure::text as fn, p.prosecdef, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname = 'private' and p.proname like '%plan%') or (n.nspname = 'public' and p.proname in ('post_plan', 'make_plan', 'join_plan', 'delete_plan', 'report_plan', 'set_plans_push_ok'))
    order by 1`)).rows;
  assert.deepEqual(fns.map((f) => f.fn), [
    'delete_plan(uuid,uuid)',
    'join_plan(uuid,boolean,uuid)',
    'make_plan(uuid,text,text,timestamp with time zone,uuid)',          // the Plans tab update
    'post_plan(uuid,text,timestamp with time zone,uuid)',
    'private.can_see_plan(uuid)',
    'private.can_see_plan_join(uuid,uuid)',
    'private.lock_plans_of_account()',
    'private.meet_up_plan_ok(uuid)',                                    // the Plans tab update
    'private.plan_count_change(uuid,uuid)',
    'private.plan_friends(uuid,uuid)',
    'private.plan_joins_recount()',
    'private.plan_push(uuid,uuid,text,text,uuid)',
    'private.plan_recount(uuid)',
    'private.plan_tidy()',
    'private.plan_unfriended()',
    'private.plan_when(timestamp with time zone,uuid)',
    'private.push_new_plan(uuid)',
    'private.push_plan_invite(uuid)',                                   // the Plans tab update
    'report_plan(uuid,text,uuid)',
    'set_plans_push_ok(text,boolean)',
  ]);
  for (const f of fns) {
    assert.equal(f.prosecdef, true, f.fn);
    assert.deepEqual(f.proconfig, ['search_path=""'], f.fn);
  }
  // The one that marks words a reporter sent in themselves must NOT run as the server: it tells an app user's own
  // report (current_user 'authenticated') from one the server saves (report_plan). Nobody can run it directly.
  assert.deepEqual(await one(`select p.prosecdef, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'private' and p.proname = 'mark_reporter_words'`), { prosecdef: false, proconfig: ['search_path=""'] });
  assert.equal(await count(`pg_trigger where tgname = 'reports_mark_reporter_words' and tgrelid = 'public.reports'::regclass
    and not tgisinternal`), 1);
  for (const role of ['authenticated', 'anon']) {
    assert.equal((await one("select has_function_privilege($1, 'private.mark_reporter_words()', 'EXECUTE') as ok", [role])).ok, false, role);
  }
  // App users can run the four actions (and the new app's make_plan), the phone's switch and the read checks;
  // nothing else. Visitors nothing.
  const runnable = [];
  for (const f of fns) {
    const can = async (role) => (await one('select has_function_privilege($1, $2::regprocedure, \'EXECUTE\') as ok', [role, f.fn])).ok;
    assert.equal(await can('anon'), false, `anon ${f.fn}`);
    if (await can('authenticated')) runnable.push(f.fn);
  }
  assert.deepEqual(runnable, ['delete_plan(uuid,uuid)', 'join_plan(uuid,boolean,uuid)', 'make_plan(uuid,text,text,timestamp with time zone,uuid)',
    'post_plan(uuid,text,timestamp with time zone,uuid)', 'private.can_see_plan(uuid)', 'private.can_see_plan_join(uuid,uuid)',
    'private.meet_up_plan_ok(uuid)', 'report_plan(uuid,text,uuid)', 'set_plans_push_ok(text,boolean)']);
  // The notification switch: on unless turned off (also for people who saved other switches before). Phones can't
  // open a plan until the app says so.
  assert.deepEqual(await one(`select column_default, is_nullable from information_schema.columns
    where table_schema = 'public' and table_name = 'notification_prefs' and column_name = 'plans'`), { column_default: 'true', is_nullable: 'NO' });
  assert.deepEqual(await one(`select column_default, is_nullable from information_schema.columns
    where table_schema = 'public' and table_name = 'push_tokens' and column_name = 'can_plans'`), { column_default: 'false', is_nullable: 'NO' });
});

test('The emergency off switches in the header work (code 42501), and running the file again brings them back', async () => {
  await befriend(0, 1);
  const token = await pushTo(1);
  const { id } = await post(0);
  assert.equal((await pushesTo(token)).length, 1);
  try {
    await db.exec('revoke select on public.plans from authenticated;');
    assert.equal((await failure(rpc(1, 'select id from plans')))?.code, '42501');
    assert.equal((await failure(rpc(0, 'select id from plans')))?.code, '42501');
    await db.exec('revoke execute on function public.post_plan(uuid, text, timestamptz, uuid) from authenticated;');
    assert.equal((await failure(post(0)))?.code, '42501');
  } finally {
    await runAgain();
  }
  assert.deepEqual(await seenIds(1), [id]);
  // Only the "posted a plan" notifications.
  try {
    await db.exec('revoke execute on function public.set_plans_push_ok(text, boolean) from authenticated; update public.push_tokens set can_plans = false;');
    assert.equal((await failure(rpc(1, 'select set_plans_push_ok($1, true)', [token])))?.code, '42501');
    const quiet = await post(0);
    assert.deepEqual(await seenIds(1), [id, quiet.id], 'posting still works');
    assert.equal((await pushesTo(token)).length, 1, 'nothing new was sent');
  } finally {
    await runAgain();
  }
  // The phone says so again the next time the app opens.
  await rpc(1, 'select set_plans_push_ok($1, true)', [token]);
  await remove(0, id);
  await post(0);
  assert.equal((await pushesTo(token)).length, 2);
});

test('Safe on its own: it works on a database without the Down now, Pull up, public chat text or Main Character updates', async () => {
  const other = await initializeDatabase(await PGlite.create(), { includeFixes: false });
  try {
    for (const name of await remainingMigrations()) {
      if (name !== MIGRATION && !NOT_LIVE.includes(name)) await applyMigrationFile(other, name);
    }
    const missing = async (name) => (await other.query('select to_regclass($1) as t', [name])).rows[0].t === null;
    assert.ok(await missing('public.down_now'), 'the Down now update is left out');
    assert.ok(await missing('public.pull_ups'), 'the Pull up update is left out');
    assert.ok(await missing('public.public_messages'), 'the public chat text update is left out');
    await applyMigrationFile(other, MIGRATION);
    await applyMigrationFile(other, MIGRATION);
    const people = await seedUsers(other, 6);
    for (const i of [1, 3, 4, 5]) await friend(other, people[0], people[i]);
    const as = (i, sql, args = []) => asUser(other, people[i], (tx) => tx.query(sql, args));
    await other.query("insert into push_tokens(token, user_id, platform, utc_offset_minutes) values('qa-alone', $1, 'ios', 60)", [people[1]]);
    await as(1, "select set_plans_push_ok('qa-alone', true)");
    const id = randomUUID();
    const posted = await as(0, "select post_plan($1, '  Anyone   down for food? 🍕 ', now() + interval '1 hour', $2) as e", [id, people[0]]);
    assert.ok(posted.rows[0].e instanceof Date);
    assert.deepEqual((await as(1, 'select id, note from plans')).rows, [{ id, note: 'Anyone down for food? 🍕' }]);
    assert.deepEqual((await as(2, 'select id from plans')).rows, []);
    assert.equal((await as(1, 'select join_plan($1, true, $2) as j', [id, people[1]])).rows[0].j, true);
    assert.equal((await as(0, 'select joined_count from plans')).rows[0].joined_count, 1);
    const sent = (await other.query("select e->>'title' as title from net.sent s, jsonb_array_elements(s.body) e where e->>'to' = 'qa-alone'")).rows;
    assert.deepEqual(sent, [{ title: '📋 QA 0 posted a plan' }]);
    // Postgres only checks what a function uses when it runs, so every other part runs here too, without Pull up.
    const left = async (sql, args = []) => (await other.query(sql, args)).rows;
    // Reporting (and a made-up copy sent straight from the app is marked).
    await as(1, "select report_plan($1, 'other', $2)", [id, people[1]]);
    await as(1, "insert into reports(reporter_id, reported_user_id, content_type, content_id, reason, details) values($1, $2, 'user', $2, 'other', $3)",
      [people[1], people[0], `Plan ${id}: made up · no time`]);
    const details = (await left('select details from reports where reporter_id = $1 order by created_at, id', [people[1]])).map((r) => r.details);
    assert.equal(details.length, 2);
    assert.match(details.find((d) => !d.startsWith(MARKED)), new RegExp(`^Plan ${id}: Anyone down for food\\? 🍕 · at `));
    assert.ok(details.some((d) => d === `${MARKED}Plan ${id}: made up · no time`));
    // Unfriending and blocking after joining take the "I'm in" off (the unfriend trigger runs on every friendship).
    await as(3, 'select join_plan($1, true, $2)', [id, people[3]]);
    await as(4, 'select join_plan($1, true, $2)', [id, people[4]]);
    await as(3, 'delete from friendships where $1 in (requester_id, addressee_id)', [people[0]]);
    await as(4, 'select block_user($1, $2)', [people[0], people[4]]);
    assert.deepEqual(await left('select user_id from plan_joins where plan_id = $1', [id]), [{ user_id: people[1] }]);
    assert.equal((await left('select joined_count from plans where id = $1', [id]))[0].joined_count, 1);
    // Deleting a plan.
    const second = randomUUID();
    await as(0, "select post_plan($1, 'Gym', null, $2)", [second, people[0]]);
    await as(0, 'select delete_plan($1, $2)', [second, people[0]]);
    assert.deepEqual(await left('select id from plans where id = $1', [second]), []);
    // Deleting an account with a plan and an "I'm in" (the account trigger runs on every profile).
    const theirs = randomUUID();
    await as(5, "select post_plan($1, 'Movie', null, $2)", [theirs, people[5]]);
    await as(5, 'select join_plan($1, true, $2)', [id, people[5]]);
    await other.query('delete from auth.users where id = $1', [people[5]]);
    assert.deepEqual(await left('select id from plans where id = $1', [theirs]), []);
    // And an account with no plans and no "I'm in" (the trigger's quick way out).
    await other.query('delete from auth.users where id = $1', [people[2]]);
    assert.deepEqual(await left('select id from profiles where id = $1', [people[2]]), []);
    assert.deepEqual(await left('select user_id from plan_joins where plan_id = $1', [id]), [{ user_id: people[1] }]);
    // The hourly tidy-up.
    const old = randomUUID();
    await as(0, "select post_plan($1, 'Lunch', null, $2)", [old, people[0]]);
    await other.query(`update plans set created_at = created_at - interval '25 hours', expires_at = expires_at - interval '25 hours'
      where id = $1`, [old]);
    await other.query('select private.plan_tidy()');
    assert.deepEqual((await left('select id from plans order by id')).map((r) => r.id), [id]);
  } finally { await other.close(); }
});

// ---------------------------------------------------------------------------
// 2. Posting
// ---------------------------------------------------------------------------
test('Posting returns when it disappears: 24 hours after posting with no time, or at its time; the server sets the times', async () => {
  await befriend(0, 1);
  const free = await post(0);
  const check = await one(`select starts_at, expires_at = created_at + interval '24 hours' as day, expires_at as e, user_id, note, joined_count
    from plans where id = $1`, [free.id]);
  assert.deepEqual({ ...check, e: check.e.getTime() }, { starts_at: null, day: true, e: free.expires.getTime(), user_id: users[0], note: 'Gym at 6', joined_count: 0 });
  const timed = await post(0, { starts: "now() + interval '90 minutes'" });
  const t = await one("select expires_at = starts_at as at_its_time, starts_at = created_at + interval '90 minutes' as ninety, expires_at as e from plans where id = $1", [timed.id]);
  assert.deepEqual({ ...t, e: t.e.getTime() }, { at_its_time: true, ninety: true, e: timed.expires.getTime() });
  // Even the owner in the dashboard can't save one that breaks the rules. (The checks have new names since the
  // Plans tab update: they also let through the new app's shape – gone 3 hours after its time – and nothing else.)
  const insert = (fields) => failure(db.query(`insert into plans(user_id, note, starts_at, expires_at) values($1, ${fields}) returning id`, [users[0]]));
  for (const [fields, rule] of [
    ["'Hi', null, now() + interval '25 hours'", 'plans_end_time'],
    ["'Hi', null, now() + interval '23 hours'", 'plans_end_time'],
    ["'Hi', now() + interval '1 hour', now() + interval '2 hours'", 'plans_end_time'],
    ["'Hi', now() + interval '25 hours', now() + interval '24 hours'", 'plans_end_time'],
    ["'Hi', now() + interval '25 hours', now() + interval '25 hours'", 'plans_start_window'],
    ["'Hi', now() - interval '1 minute', now() - interval '1 minute'", 'plans_start_window'],
    ["'', null, now() + interval '24 hours'", 'plans_note_length'],
    [`'${'x'.repeat(101)}', null, now() + interval '24 hours'`, 'plans_note_length'],
  ]) {
    const error = await insert(fields);
    assert.equal(error?.code, '23514', fields);
    assert.match(error.message, new RegExp(rule), fields);
  }
  // A made-up longer life (moving the end, or the time and the end) is refused too.
  for (const [change, rule] of [
    ["expires_at = expires_at + interval '1 hour'", 'plans_end_time'],
    ["starts_at = starts_at + interval '23 hours', expires_at = expires_at + interval '23 hours'", 'plans_start_window'],
    ["starts_at = created_at + interval '30 hours', expires_at = created_at + interval '24 hours'", 'plans_end_time'],
    ["starts_at = created_at + interval '30 hours', expires_at = created_at + interval '30 hours'", 'plans_start_window'],
  ]) {
    const error = await failure(db.query(`update plans set ${change} where id = $1`, [timed.id]));
    assert.equal(error?.code, '23514', change);
    assert.match(error.message, new RegExp(rule), change);
  }
  assert.equal((await stored(timed.id)).expires_at.getTime(), timed.expires.getTime());
});

test('Times: no time is fine; from 5 minutes to 24 hours from now is fine; sooner, past or later is refused with the app\'s words', async () => {
  await befriend(0, 1);
  for (const [starts, message] of [
    ["now() + interval '4 minutes'", TOO_SOON],
    ["now() + interval '4 minutes 59 seconds'", TOO_SOON],
    ['now()', TOO_SOON],
    ["now() - interval '1 minute'", TOO_SOON],
    ["now() + interval '24 hours 1 minute'", TOO_FAR],
    ["now() + interval '3 days'", TOO_FAR],
  ]) {
    assert.equal(await outcome(post(0, { starts })), message, starts);
  }
  const free = await post(0, { starts: 'null' });
  const soon = await post(0, { starts: "now() + interval '5 minutes'" });
  const late = await post(0, { starts: "now() + interval '24 hours'" });
  assert.equal((await one("select starts_at = created_at + interval '5 minutes' as ok from plans where id = $1", [soon.id])).ok, true);
  assert.equal((await one("select starts_at = created_at + interval '24 hours' and expires_at = starts_at as ok from plans where id = $1", [late.id])).ok, true);
  assert.equal((await stored(free.id)).starts_at, null);
  assert.equal(await count('plans'), 3);
  assert.deepEqual(await posts(0), { posted: 3, pushed: 3 }, 'refused posts are not counted');
});

test('The note is tidied and checked; very long text is refused before it is looked at', async () => {
  await befriend(0, 1);
  const { id } = await post(0, { note: '  Anyone\n\n down \t for food? 🍕  ' });
  assert.equal((await stored(id)).note, 'Anyone down for food? 🍕');
  for (const note of ['', ' \n\t ', null, 'x'.repeat(101), `${' '.repeat(3000)}Hi`, `kike${' '.repeat(2001)}`, 'y'.repeat(2001)]) {
    assert.equal(await outcome(post(0, { note })), NOTE_MESSAGE, JSON.stringify(note?.slice(0, 10)));
  }
  // The longest allowed.
  const longest = await post(0, { note: 'n'.repeat(100) });
  assert.equal((await stored(longest.id)).note.length, 100);
  assert.equal(await count('plans'), 2);
  assert.deepEqual(await posts(0), { posted: 2, pushed: 2 });
});

test('The word filter checks the note: slurs are refused (nothing is saved, counted or sent), swearing is fine', async () => {
  await befriend(0, 1);
  const token = await pushTo(1);
  const error = await failure(post(0, { note: 'Gym with the kikes' }));
  assert.deepEqual(error, { code: '23514', message: WORD_NOT_ALLOWED });
  assert.equal(await count('plans'), 0);
  assert.equal(await posts(0), null, 'a refused post is not counted');
  assert.deepEqual(await pushesTo(token), []);
  const { id } = await post(0, { note: 'Fucking great gym session' });
  assert.ok(await stored(id));
  assert.deepEqual(await posts(0), { posted: 1, pushed: 1 });
});

test('Logged out, another account\'s screen, a banned account, no profile and visitors are refused', async () => {
  await befriend(0, 1);
  await befriend(2, 1);
  const token = await pushTo(1);
  const { id } = await post(0);
  // Posting.
  assert.equal(await outcome(loggedOut("select post_plan($1, 'Hi', null, $2)", [randomUUID(), users[0]])), 'Please log in again');
  assert.equal(await outcome(post(0, { expected: users[1] })), LOGIN_CHANGED);
  assert.equal(await outcome(post(0, { expected: null })), LOGIN_CHANGED);
  assert.equal(await outcome(post(0, { id: null })), WRONG);
  assert.match(await outcome(visitor("select post_plan($1, 'Hi', null, $2)", [randomUUID(), users[0]])), /permission denied/);
  // Joining.
  assert.equal(await outcome(loggedOut('select join_plan($1, true, $2)', [id, users[1]])), 'Please log in again');
  assert.equal(await outcome(join(1, id, true, users[0])), LOGIN_CHANGED);
  assert.equal(await outcome(join(1, id, true, null)), LOGIN_CHANGED);
  assert.equal(await outcome(join(1, id, null)), WRONG);
  assert.match(await outcome(visitor('select join_plan($1, true, $2)', [id, users[1]])), /permission denied/);
  // Deleting.
  assert.equal(await outcome(loggedOut('select delete_plan($1, $2)', [id, users[0]])), 'Please log in again');
  assert.equal(await outcome(remove(0, id, users[1])), LOGIN_CHANGED);
  assert.match(await outcome(visitor('select delete_plan($1, $2)', [id, users[0]])), /permission denied/);
  // Reporting.
  assert.equal(await outcome(loggedOut('select report_plan($1, $2, $3)', [id, 'spam', users[1]])), 'Please log in again');
  assert.equal(await outcome(report(1, id, 'spam', users[0])), LOGIN_CHANGED);
  assert.match(await outcome(visitor('select report_plan($1, $2, $3)', [id, 'spam', users[1]])), /permission denied/);
  // The phone's switch.
  assert.match(await outcome(visitor('select set_plans_push_ok($1, true)', [token])), /permission denied/);
  await db.query('update push_tokens set can_plans = false where token = $1', [token]);
  await loggedOut('select set_plans_push_ok($1, true)', [token]);
  assert.equal((await one('select can_plans from push_tokens where token = $1', [token])).can_plans, false, 'logged out changes nothing');
  assert.ok(await stored(id), 'nothing was deleted');
  assert.deepEqual(await storedJoins(id), []);
  assert.equal(await count('reports'), 0);
  // A banned account can't post. A ban that has ended doesn't stop it.
  await ban(0);
  assert.equal(await outcome(post(0)), NOT_AVAILABLE);
  await db.query("update auth.users set banned_until = now() - interval '1 day' where id = $1", [users[0]]);
  assert.equal(await outcome(post(0)), 'ok');
  // No profile (left over from a half-made account).
  await db.query('delete from profiles where id = $1', [users[2]]);
  assert.equal(await outcome(post(2)), NOT_AVAILABLE);
  assert.equal(await count('plans'), 2);
  assert.deepEqual(await posts(0), { posted: 2, pushed: 2 });
});

test('Posting the same plan again (after a lost answer) changes nothing; someone else\'s id is refused', async () => {
  await befriend(0, 1);
  await befriend(3, 1);
  const token = await pushTo(1);
  const first = await post(0, { starts: "now() + interval '1 hour'" });
  const row = await stored(first.id);
  // The retry even comes with different words and no time: the first post stands.
  const again = await post(0, { id: first.id, note: 'Other plan' });
  assert.equal(again.expires.getTime(), first.expires.getTime());
  assert.deepEqual(await stored(first.id), row);
  assert.equal((await pushesTo(token)).length, 1, 'no second notification');
  assert.deepEqual(await posts(0), { posted: 1, pushed: 1 }, 'not counted twice');
  // Person 3 tries to use person 0's id.
  assert.equal(await outcome(post(3, { id: first.id })), WRONG);
  assert.deepEqual(await stored(first.id), row);
  assert.equal(await posts(3), null);
  assert.equal((await pushesTo(token)).length, 1);
});

// ---------------------------------------------------------------------------
// 3. Limits
// ---------------------------------------------------------------------------
test('At most 3 plans up at once: the 4th is refused and not counted; after a delete or when one is over, it works', async () => {
  await befriend(0, 1);
  const a = await post(0);
  await post(0, { starts: "now() + interval '1 hour'" });
  await post(0);
  const refused = await outcome(post(0));
  assert.equal(refused, FULL);
  assert.doesNotMatch(refused, /too many|rate limit|duplicate/i);
  assert.deepEqual(await posts(0), { posted: 3, pushed: 3 });
  // Someone else's plans don't count.
  await befriend(2, 1);
  for (let k = 0; k < 3; k++) await post(2);
  // Deleting one makes room.
  await remove(0, a.id);
  const b = await post(0);
  assert.equal(await outcome(post(0)), FULL);
  // One that is over (but not tidied yet) makes room too.
  await goBack(b.id, 24 * 60 + 1);
  assert.ok(await stored(b.id));
  assert.equal(await outcome(post(0)), 'ok');
  assert.equal(await outcome(post(0)), FULL);
  assert.equal(await count('plans where user_id = $1 and expires_at > now()', [users[0]]), 3);
  assert.deepEqual(await posts(0), { posted: 5, pushed: 3 });
});

test('At most 10 plans in any 24 hours: the 11th is refused and not counted; deleting gives nothing back; older lines give it back', async () => {
  await befriend(0, 1);
  for (let k = 1; k <= 10; k++) {
    const { id } = await post(0);
    await remove(0, id);
  }
  const refused = await outcome(post(0));
  assert.equal(refused, DAY_LIMIT);
  // The app swaps any message with these words for its own one (src/lib/errors.ts), so the server avoids them.
  assert.doesNotMatch(refused, /too many|rate limit|duplicate/i);
  assert.deepEqual(await posts(0), { posted: 10, pushed: 3 });
  assert.equal(await count('plans'), 0);
  // Someone else's limit is their own.
  await befriend(2, 1);
  assert.equal(await outcome(post(2)), 'ok');
  // The oldest line is just inside the 24 hours: still refused. Just outside: exactly one more.
  await postedAgo(0, '23 hours 58 minutes', { last: 0 });
  assert.equal(await outcome(post(0)), DAY_LIMIT);
  await postedAgo(0, '24 hours 1 minute', { last: 0 });
  assert.equal(await outcome(post(0)), 'ok');
  assert.equal(await outcome(post(0)), DAY_LIMIT);
  assert.deepEqual(await posts(0), { posted: 10, pushed: 3 });
});

// ---------------------------------------------------------------------------
// 4. Who sees what
// ---------------------------------------------------------------------------
test('Only the poster and their friends see a plan – not strangers, requests, blocks either way, the teen rule or visitors', async () => {
  await befriend(0, 1);
  // 3: only a request from 0; 4: only a request to 0.
  assert.equal((await rpc(0, 'select send_friend_request($1) as s', [users[3]])).rows[0].s, 'pending');
  assert.equal((await rpc(4, 'select send_friend_request($1) as s', [users[0]])).rows[0].s, 'pending');
  await birthday(0, 30);
  // 5 and 6: friendship rows still there (made in the dashboard), but with a block either way.
  await befriend(0, 5);
  await blockRow(0, 5);
  await befriend(0, 6);
  await blockRow(6, 0);
  // 7 blocked 0 in the app (that deletes the friendship).
  await befriend(0, 7);
  await rpc(7, 'select block_user($1, $2)', [users[0], users[7]]);
  // 8: a 14-year-old person 0 added in one tap before 6 Nov (never said yes).
  await birthday(8, 14);
  await befriend(0, 8);
  await oneTap(8, 0);
  const { id } = await post(0);
  const teens = await post(8);
  assert.deepEqual(await seenIds(0), [id], 'the poster (and not the teen\'s plan)');
  assert.deepEqual(await seenIds(1), [id], 'a friend');
  for (const i of [2, 3, 4, 5, 6, 7, 8]) assert.deepEqual(await seenIds(i), i === 8 ? [teens.id] : [], `person ${i}`);
  // A friend gets the note and the count.
  assert.deepEqual(await seen(1), [{ id, user_id: users[0], note: 'Gym at 6', joined_count: 0 }]);
  assert.match(await outcome(visitor('select id from plans')), /permission denied/);
  assert.match(await outcome(visitor('select id from plan_joins')), /permission denied/);
  // The read check can't be run by visitors, and says no for anyone who can't see it.
  assert.match(await outcome(visitor('select private.can_see_plan($1)', [users[0]])), /permission denied/);
  assert.equal((await rpc(1, 'select private.can_see_plan($1) as ok', [users[0]])).rows[0].ok, true);
  assert.equal((await rpc(0, 'select private.can_see_plan($1) as ok', [users[0]])).rows[0].ok, true);
  for (const i of [2, 3, 5, 6, 7, 8]) assert.equal((await rpc(i, 'select private.can_see_plan($1) as ok', [users[0]])).rows[0].ok, false, `person ${i}`);
  assert.equal((await loggedOut('select private.can_see_plan($1) as ok', [users[0]])).rows[0].ok, false);
  // The owner gives the teen's friendship back: now they see each other's plans.
  await db.query('delete from private.live_unconfirmed_friends where teen = $1', [users[8]]);
  assert.deepEqual(await seenIds(8), [id, teens.id]);
  assert.deepEqual(await seenIds(0), [id, teens.id]);
});

test('Becoming friends after posting shows it; unfriending hides it at once, both ways', async () => {
  const { id } = await post(0);
  assert.deepEqual(await seenIds(1), []);
  await befriend(0, 1);
  assert.deepEqual(await seenIds(1), [id]);
  const theirs = await post(1);
  assert.deepEqual(await seenIds(0), [id, theirs.id]);
  await unfriend(1, 0);
  assert.deepEqual(await seenIds(1), [theirs.id]);
  assert.deepEqual(await seenIds(0), [id]);
});

test('Over is over: a timed plan after its time and an untimed one after 24 hours are hidden from everyone, before the tidy-up', async () => {
  await befriend(0, 1);
  await befriend(0, 2);
  const timed = await post(0, { starts: "now() + interval '30 minutes'" });
  const free = await post(0);
  await join(1, timed.id);
  await join(1, free.id);
  await goBack(timed.id, 29);
  await goBack(free.id, 24 * 60 - 1);
  assert.deepEqual((await seenIds(1)).sort(), [free.id, timed.id].sort(), 'both still up for one more minute');
  assert.deepEqual(await seenJoins(0, timed.id), who([1]));
  await goBack(timed.id, 2);
  await goBack(free.id, 2);
  for (const i of [0, 1, 2]) {
    assert.deepEqual(await seen(i), [], `person ${i}`);
    for (const id of [timed.id, free.id]) assert.deepEqual(await seenJoins(i, id), [], `person ${i}`);
  }
  for (const id of [timed.id, free.id]) {
    assert.equal(await outcome(join(2, id)), GONE);
    assert.equal(await outcome(join(1, id, false)), GONE);
    assert.equal(await outcome(report(2, id)), GONE);
    assert.ok(await stored(id), 'still stored until the tidy-up');
  }
  assert.equal(await count('reports'), 0);
});

test('A banned poster\'s plans are hidden, also from themselves, and can\'t be joined – but they can still delete them', async () => {
  await befriend(0, 1);
  await befriend(0, 2);
  const token = await pushTo(0);
  const { id } = await post(0);
  await join(1, id);
  await ban(0);
  for (const i of [0, 1, 2]) {
    assert.deepEqual(await seen(i), [], `person ${i}`);
    assert.deepEqual(await seenJoins(i, id), [], `person ${i}`);
  }
  assert.equal(await outcome(join(2, id)), GONE);
  assert.equal(await outcome(join(1, id, false)), GONE);
  // A friend can still report it (with the server's copy of what it said), like any other report about a banned account.
  assert.equal(await outcome(report(2, id)), 'ok');
  assert.match((await one('select details from reports where reporter_id = $1', [users[2]])).details, new RegExp(`^Plan ${id}: Gym at 6 · no time · `));
  await remove(0, id);
  assert.equal(await stored(id), undefined);
  assert.equal(await count('plan_joins'), 0);
  assert.deepEqual((await pushesTo(token)).map((p) => p.body), ['QA 1 is in for Gym at 6'], 'nothing about a banned account');
});

// ---------------------------------------------------------------------------
// 5. Nobody writes the tables directly
// ---------------------------------------------------------------------------
test('The app can only read: writing either table directly is refused, so the count and who is in can\'t be forged', async () => {
  await befriend(0, 1);
  await befriend(0, 2);
  const { id } = await post(0);
  await join(1, id);
  const before = [await stored(id), await storedJoins(id)];
  const row = (await one('select id from plan_joins where plan_id = $1', [id])).id;
  for (const [i, sql, args] of [
    [0, "insert into plans(user_id, note, expires_at) values($1, 'Hi', now() + interval '24 hours')", [users[0]]],
    [0, 'update plans set joined_count = 99 where id = $1', [id]],
    [0, "update plans set expires_at = expires_at + interval '1 day', created_at = created_at + interval '1 day' where id = $1", [id]],
    [0, 'update plans set note = $2 where id = $1', [id, 'changed']],
    [0, 'delete from plans where id = $1', [id]],
    [1, 'delete from plans where id = $1', [id]],
    [2, 'insert into plan_joins(plan_id, user_id) values($1, $2)', [id, users[2]]],
    [1, 'update plan_joins set created_at = now() - interval \'1 day\' where id = $1', [row]],
    [0, 'delete from plan_joins where id = $1', [row]],
    [1, 'delete from plan_joins where id = $1', [row]],
  ]) {
    const error = await failure(rpc(i, sql, args));
    assert.equal(error?.code, '42501', sql);
  }
  assert.deepEqual([await stored(id), await storedJoins(id)], before);
  for (const table of ['private.plan_post_log', 'private.plan_join_pushes']) {
    assert.match(await outcome(rpc(0, `select * from ${table}`)), /permission denied/, table);
  }
});

// ---------------------------------------------------------------------------
// 6. Joining
// ---------------------------------------------------------------------------
test('"I\'m in" and taking it back keep the count right; joining twice or taking back twice changes nothing', async () => {
  for (const i of [1, 2, 3]) await befriend(0, i);
  const { id } = await post(0);
  assert.equal(await join(1, id), true);
  assert.equal(await joined(id), 1);
  const at = (await one('select created_at from plan_joins where plan_id = $1 and user_id = $2', [id, users[1]])).created_at;
  assert.equal(await join(1, id), true, 'in again');
  assert.equal(await joined(id), 1);
  assert.equal((await one('select created_at from plan_joins where plan_id = $1 and user_id = $2', [id, users[1]])).created_at.getTime(), at.getTime());
  assert.equal(await join(2, id), true);
  assert.equal(await join(3, id), true);
  assert.equal(await joined(id), 3);
  assert.equal(await join(2, id, false), false);
  assert.equal(await joined(id), 2);
  assert.equal(await join(2, id, false), false, 'taking it back twice is fine');
  assert.deepEqual(await storedJoins(id), who([1, 3]));
  assert.equal(await join(2, id), true, 'and in again');
  assert.equal(await joined(id), 3);
});

test('Joining is refused for your own plan, strangers, a plan that is over, deleted or unfriended, a banned joiner (who can still take it back)', async () => {
  for (const i of [1, 2]) await befriend(0, i);
  const { id } = await post(0);
  assert.equal(await outcome(join(0, id)), OWN_PLAN);
  assert.equal(await outcome(join(0, id, false)), OWN_PLAN);
  assert.equal(await outcome(join(4, id)), GONE, 'a stranger');
  assert.equal(await outcome(join(4, id, false)), GONE, 'a stranger taking back');
  assert.equal(await outcome(join(1, randomUUID())), GONE, 'a made-up id');
  // A banned joiner can't join, but can take it back.
  await join(2, id);
  await ban(2);
  assert.equal(await outcome(join(2, id, false)), 'ok');
  assert.equal(await outcome(join(2, id)), NOT_AVAILABLE);
  assert.deepEqual(await storedJoins(id), []);
  // Unfriended: gone.
  await unfriend(1, 0);
  assert.equal(await outcome(join(1, id)), GONE);
  // Deleted.
  await befriend(0, 1);
  const second = await post(0);
  await remove(0, second.id);
  assert.equal(await outcome(join(1, second.id)), GONE);
  // Over.
  const third = await post(0);
  await goBack(third.id, 24 * 60 + 1);
  assert.equal(await outcome(join(1, third.id)), GONE);
  assert.equal(await count('plan_joins'), 0);
});

test('At most 10 "I\'m in" changes in 10 minutes per person and plan: the 11th says to slow down and changes nothing; taking it back always works', async () => {
  for (const i of [1, 2]) await befriend(0, i);
  const poster = await pushTo(0);
  const { id } = await post(0);
  const other = await post(0);
  const line = async (i, plan = id) => one('select changes, changes_since > now() - interval \'1 minute\' as fresh from private.plan_join_pushes where plan_id = $1 and user_id = $2', [plan, users[i]]);
  const state = async () => [await stored(id), await storedJoins(id)];
  // In, out, in, out … 10 changes in all (ending out).
  for (let k = 0; k < 5; k++) {
    assert.equal(await join(1, id), true);
    assert.equal(await join(1, id, false), false);
  }
  assert.deepEqual(await line(1), { changes: 10, fresh: true });
  // Taps that change nothing aren't counted.
  assert.equal(await join(1, id, false), false);
  assert.equal((await line(1)).changes, 10);
  // The 11th: refused with the app's words, and nothing is saved (so nobody's screen loads again).
  const before = await state();
  assert.equal(await outcome(join(1, id)), SLOW_DOWN);
  assert.deepEqual(await state(), before);
  assert.equal((await line(1)).changes, 10);
  // Someone else, and the same person on another plan, are not held up.
  assert.equal(await join(2, id), true);
  assert.equal(await join(1, other.id), true);
  // Taking it back always works, even past the limit.
  await db.query('update private.plan_join_pushes set changes = 10 where plan_id = $1 and user_id = $2', [other.id, users[1]]);
  assert.equal(await join(1, other.id, false), false);
  assert.equal((await line(1, other.id)).changes, 11);
  assert.equal(await outcome(join(1, other.id)), SLOW_DOWN);
  // 10 minutes after the first change, the count starts again.
  await db.query("update private.plan_join_pushes set changes_since = changes_since - interval '10 minutes 1 second' where plan_id = $1 and user_id = $2", [id, users[1]]);
  assert.equal(await join(1, id), true);
  assert.deepEqual(await line(1), { changes: 1, fresh: true });
  assert.equal(await joined(id), 2);
  // All the toggling sent the poster only the first "is in" for each plan (person 2's came within 10 minutes).
  assert.deepEqual((await pushesTo(poster)).map((p) => [p.title, p.body, p.data.plan]),
    [['🙌 Your plan', 'QA 1 is in for Gym at 6', id], ['🙌 Your plan', 'QA 1 is in for Gym at 6', other.id]]);
});

test('Who\'s in: the poster sees everyone; a friend sees themselves and joiners who are their friends too, otherwise only the count', async () => {
  await birthday(0, 30);
  for (const i of [1, 2, 3, 4, 5, 6]) await befriend(0, i);
  await befriend(1, 2);   // 1 and 2 are friends; 3 isn't friends with anyone but 0
  // 4 and 1 are friends, but 4 blocked 1 (the friendship row is still there, as if made in the dashboard).
  await befriend(1, 4);
  await blockRow(4, 1);
  // 5 is a teen that 2 (an adult) added in one tap before 6 Nov.
  await birthday(2, 30);
  await birthday(5, 15);
  await befriend(2, 5);
  await oneTap(5, 2);
  // 6 is friends with 0 and 1 but isn't in.
  await befriend(1, 6);
  const { id } = await post(0);
  for (const i of [1, 2, 3, 4, 5]) await join(i, id);
  assert.deepEqual(await seenJoins(0, id), who([1, 2, 3, 4, 5]));
  assert.deepEqual(await seenJoins(1, id), who([1, 2]), 'not 4 (a block between them)');
  assert.deepEqual(await seenJoins(2, id), who([1, 2]), 'not 5 (the teen rule between them)');
  assert.deepEqual(await seenJoins(3, id), who([3]));
  assert.deepEqual(await seenJoins(4, id), who([4]));
  assert.deepEqual(await seenJoins(5, id), who([5]));
  assert.deepEqual(await seenJoins(6, id), who([1]), 'a friend who isn\'t in sees the joiners they are friends with');
  for (const i of [0, 1, 2, 3, 4, 5, 6]) assert.equal((await seen(i))[0].joined_count, 5, `person ${i}`);
  // The read check only answers for someone who really is in, so it can't be used to check who is friends with whom.
  assert.equal((await rpc(1, 'select private.can_see_plan_join($1, $2) as ok', [id, users[6]])).rows[0].ok, false);
  assert.equal((await rpc(0, 'select private.can_see_plan_join($1, $2) as ok', [id, users[6]])).rows[0].ok, false);
  await join(6, id);
  assert.equal((await rpc(1, 'select private.can_see_plan_join($1, $2) as ok', [id, users[6]])).rows[0].ok, true);
  assert.deepEqual(await seenJoins(6, id), who([1, 6]));
  assert.match(await outcome(visitor('select private.can_see_plan_join($1, $2)', [id, users[1]])), /permission denied/);
  // The app's own query (with its embed) gives person 3 only their own row and nobody else's id.
  const app = (await rpc(3, `select p.id, (select json_agg(j.user_id) from plan_joins j where j.plan_id = p.id) as people
    from plans p`)).rows;
  assert.deepEqual(app, [{ id, people: [users[3]] }]);
  // The poster blocks 2 (the friendship row kept): 2 is hidden from the poster and from 1 too, and can't see the plan.
  await blockRow(0, 2);
  assert.deepEqual(await seenJoins(0, id), who([1, 3, 4, 5, 6]));
  assert.deepEqual(await seenJoins(1, id), who([1, 6]));
  assert.deepEqual(await seen(2), []);
  // The owner gives the teen's friendship back: 2 and 5 would see each other again (here 2 is blocked, so check 5).
  await db.query('delete from private.live_unconfirmed_friends where teen = $1', [users[5]]);
  assert.deepEqual(await seenJoins(5, id), who([5]), '5 and 2 are friends again, but the poster blocked 2');
});

// ---------------------------------------------------------------------------
// 7. Notifications
// ---------------------------------------------------------------------------
test('A new plan sends one notification to each friend who can see it, with the time in their own clock, and opens the plan', async () => {
  await birthday(0, 30);
  for (const i of [1, 2, 3]) await befriend(0, i);
  const tokens = [await pushTo(1, -300), await pushTo(2), await pushTo(3, 60)];
  const mine = await pushTo(0);
  // Left out: a stranger (4), a request (5), blocks either way with the friendship row kept (6, 7), the teen rule (8),
  // a banned friend (9) and a friend who blocked them in the app (10).
  const others = [];
  for (const i of [4, 5, 6, 7, 8, 9, 10]) others.push(await pushTo(i));
  await rpc(0, 'select send_friend_request($1)', [users[5]]);
  await befriend(0, 6);
  await blockRow(0, 6);
  await befriend(0, 7);
  await blockRow(7, 0);
  await birthday(8, 14);
  await befriend(0, 8);
  await oneTap(8, 0);
  await befriend(0, 9);
  await ban(9);
  await befriend(0, 10);
  await rpc(10, 'select block_user($1, $2)', [users[0], users[10]]);
  const { id } = await post(0, { note: '🏋️ Gym at 6', starts: "now() + interval '3 hours'" });
  const { starts_at: start, created_at: posted } = await stored(id);
  const expected = [
    `🏋️ Gym at 6 · ${localWords(start, posted, -300)}`,
    '🏋️ Gym at 6 · in about 3 hours',
    `🏋️ Gym at 6 · ${localWords(start, posted, 60)}`,
  ];
  for (const [k, token] of tokens.entries()) {
    assert.deepEqual(await pushesTo(token), [{ title: '📋 QA 0 posted a plan', body: expected[k], data: { type: 'plan', plan: id } }], token);
  }
  assert.deepEqual(await pushesTo(mine), [], 'the poster gets nothing');
  for (const token of others) assert.deepEqual(await pushesTo(token), [], token);
  assert.equal(await allPushes(), 3);
  assert.equal(await count("net.sent where body->0->'data'->>'type' = 'plan'"), 1, 'one request for all of them');
  // No time: just the note.
  const free = await post(0, { note: '🍕 Anyone down for food?' });
  assert.deepEqual((await pushesTo(tokens[1])).at(-1), { title: '📋 QA 0 posted a plan', body: '🍕 Anyone down for food?', data: { type: 'plan', plan: free.id } });
});

test('The time words: null with no time, "today at 6:00 PM" in the friend\'s clock, "in N min" and "in about N hours" without one', async () => {
  await db.query("insert into push_tokens(token, user_id, platform) values('qa-when', $1, 'ios')", [users[1]]);
  const words = (sql, tx = db) => tx.query(`select private.plan_when(${sql}, $1) as w`, [users[1]]).then((r) => r.rows[0].w);
  assert.equal(await words('null'), null);
  await db.transaction(async (tx) => {
    const start = "date_trunc('hour', now()) + interval '2 hours'";
    const hour = Number((await tx.query(`select extract(hour from (${start}) at time zone 'UTC') as h`)).rows[0].h);
    let offset = (18 - hour) * 60;
    if (offset > 840) offset -= 1440;
    if (offset < -720) offset += 1440;
    await tx.query("update push_tokens set utc_offset_minutes = $1 where token = 'qa-when'", [offset]);
    const { rows: [r] } = await tx.query(`select (${start}) as s, now() as n`);
    assert.equal(await words(start, tx), localWords(r.s, r.n, offset));
    assert.match(await words(start, tx), /^(today|tomorrow) at 6:00 PM$/);
  });
  await db.query("update push_tokens set utc_offset_minutes = null where token = 'qa-when'");
  assert.equal(await words("now() + interval '40 minutes'"), 'in 40 min');
  assert.equal(await words("now() + interval '2 hours'"), 'in about 2 hours');
  assert.equal(await words("now() + interval '70 minutes'"), 'in about 1 hour');
  assert.equal(await words('now()'), 'right now');
  assert.match(await outcome(rpc(0, 'select private.plan_when(now(), $1)', [users[1]])), /permission denied/);
});

test('No new-plan notification when the switch is off, the friend muted the poster, or the phone can\'t open plans – the plan is still there', async () => {
  for (const i of [1, 2, 3, 4, 5]) await befriend(0, i);
  const tokens = { 1: await pushTo(1), 2: await pushTo(2), 3: await pushTo(3, null, false), 5: await pushTo(5) };
  await setting(1, false);
  await mute(2, 0);
  // Someone else muted: that doesn't matter.
  await mute(5, 4);
  const { id } = await post(0);
  for (const i of [1, 2, 3]) assert.deepEqual(await pushesTo(tokens[i]), [], `person ${i}`);
  assert.deepEqual((await pushesTo(tokens[5])).map((p) => p.body), ['Gym at 6']);
  for (const i of [1, 2, 3, 4, 5]) assert.deepEqual(await seenIds(i), [id], `person ${i}`);
  // Other switches off don't matter, and the switch back on works again.
  await setting(1, true);
  await db.query('update notification_prefs set messages = false, likes = false, pull_ups = false where user_id = $1', [users[1]]);
  await post(0);
  assert.equal((await pushesTo(tokens[1])).length, 1);
  // A phone with the update says it can open plans: then it gets them too.
  await rpc(3, 'select set_plans_push_ok($1, true)', [tokens[3]]);
  await post(0);
  assert.equal((await pushesTo(tokens[3])).length, 1);
});

test('Only the first 3 plans in any 24 hours send a notification; deleting and posting again gives nothing back', async () => {
  await befriend(0, 1);
  const token = await pushTo(1);
  for (let k = 0; k < 3; k++) await remove(0, (await post(0)).id);
  assert.equal((await pushesTo(token)).length, 3);
  // The 4th to the 10th are posted quietly (friends still see them on the board).
  const quiet = await post(0);
  assert.deepEqual(await seenIds(1), [quiet.id]);
  await remove(0, quiet.id);
  for (let k = 5; k <= 10; k++) await remove(0, (await post(0)).id);
  assert.equal((await pushesTo(token)).length, 3);
  assert.deepEqual(await posts(0), { posted: 10, pushed: 3 });
  // A day after the first one, one more is allowed – and it sends a notification again.
  await postedAgo(0, '24 hours 1 minute', { last: 0 });
  await post(0);
  assert.equal((await pushesTo(token)).length, 4);
  assert.deepEqual(await posts(0), { posted: 10, pushed: 3 });
});

test('Many phones: 100 messages per request', async () => {
  await befriend(0, 1);
  for (let k = 0; k < 150; k++) await pushTo(1, null, true, `qa-plan-many-${String(k).padStart(3, '0')}`);
  await pushTo(0, null, true, 'qa-plan-poster');
  await post(0);
  assert.deepEqual((await db.query('select jsonb_array_length(body) as n from net.sent order by id')).rows.map((r) => r.n), [100, 50]);
  assert.equal(await count("net.sent s, jsonb_array_elements(s.body) e where e->>'to' like '%qa-plan-many-%'"), 150);
  assert.equal(await count("net.sent s, jsonb_array_elements(s.body) e where e->>'to' like '%qa-plan-poster%'"), 0);
});

test('A notification that can\'t be queued never stops a plan or an "I\'m in"', async () => {
  await befriend(0, 1);
  await pushTo(0);
  await pushTo(1);
  const id = randomUUID();
  await asUser(db, users[0], async (tx) => {
    await tx.query("select set_config('test.push_failure', 'on', true)");
    await tx.query("select post_plan($1, 'Hi', null, $2)", [id, users[0]]);
  });
  assert.ok(await stored(id));
  await asUser(db, users[1], async (tx) => {
    await tx.query("select set_config('test.push_failure', 'on', true)");
    await tx.query('select join_plan($1, true, $2)', [id, users[1]]);
  });
  assert.deepEqual(await storedJoins(id), who([1]));
  assert.equal(await joined(id), 1);
  assert.equal(await allPushes(), 0);
  assert.deepEqual(await seenIds(1), [id]);
});

test('"Is in": the poster hears once per friend, at most once every 10 minutes per plan; taking it back and joining again never sends again', async () => {
  for (const i of [1, 2, 3, 4, 5]) await befriend(0, i);
  // The poster's phone without the update still gets these (they go to every phone, like other notifications).
  const poster = await pushTo(0, null, false);
  const { id } = await post(0);
  const heard = async () => (await pushesTo(poster)).map((p) => [p.title, p.body, p.data]);
  assert.deepEqual(await heard(), []);
  await join(1, id);
  // (The words since the Plans tab update, 18 Dec: "Sam is in for 🍔 Food". Who hears, and how often, is unchanged.)
  assert.deepEqual(await heard(), [['🙌 Your plan', 'QA 1 is in for Gym at 6', { type: 'plan', plan: id }]]);
  // A second friend within 10 minutes: no new notification (the screen still updates).
  await join(2, id);
  assert.equal((await heard()).length, 1);
  // 9 minutes later, a third friend: still none (exactly 10 minutes, not less).
  const later = (minutes) => db.query("update private.plan_join_pushes set pushed_at = pushed_at - make_interval(mins => $2) where plan_id = $1", [id, minutes]);
  await later(9);
  await join(3, id);
  assert.equal((await heard()).length, 1, 'after 9 minutes');
  // 11 minutes after the first one, a fourth friend: one more.
  await later(2);
  await join(4, id);
  assert.deepEqual((await heard()).at(-1), ['🙌 Your plan', 'QA 4 is in for Gym at 6', { type: 'plan', plan: id }]);
  assert.equal((await heard()).length, 2);
  // And straight after that one, a fifth: none again (the 10 minutes start from the last one sent).
  await join(5, id);
  assert.equal((await heard()).length, 2, 'the 10 minutes start again');
  // Taking it back and joining again never sends again – not even after 10 minutes.
  await db.query("update private.plan_join_pushes set pushed_at = pushed_at - interval '1 hour' where plan_id = $1", [id]);
  for (const i of [1, 2]) {
    await join(i, id, false);
    await join(i, id);
  }
  assert.equal((await heard()).length, 2);
  // Nor after unfriending and becoming friends again.
  await unfriend(1, 0);
  await befriend(0, 1);
  await join(1, id);
  assert.equal((await heard()).length, 2);
  assert.equal(await joined(id), 5);
  // Nobody else got anything from the joins.
  assert.equal(await allPushes(), 2);
});

test('"Is in" respects the poster\'s switch and mutes, a skipped one doesn\'t start the 10 minutes, and nothing goes to or about banned or blocked people', async () => {
  for (const i of [1, 2, 3, 4, 5]) await befriend(0, i);
  const poster = await pushTo(0);
  const { id } = await post(0);
  await setting(0, false);
  await join(1, id);
  assert.deepEqual(await pushesTo(poster), []);
  assert.equal((await one('select pushed_at from private.plan_join_pushes where user_id = $1', [users[1]])).pushed_at, null);
  await setting(0, true);
  await mute(0, 2);
  await join(2, id);
  assert.deepEqual(await pushesTo(poster), []);
  await join(3, id);
  assert.deepEqual((await pushesTo(poster)).map((p) => p.body), ['QA 3 is in for Gym at 6']);
  // A banned friend can't join; a friend the poster blocked (friendship row kept) can't either.
  await db.query("update private.plan_join_pushes set pushed_at = pushed_at - interval '11 minutes' where plan_id = $1", [id]);
  await ban(4);
  assert.equal(await outcome(join(4, id)), NOT_AVAILABLE);
  await blockRow(0, 5);
  assert.equal(await outcome(join(5, id)), GONE);
  // A banned poster: nobody can join, so nothing is sent.
  await db.query("update auth.users set banned_until = null where id = $1", [users[4]]);
  await ban(0);
  assert.equal(await outcome(join(4, id)), GONE);
  assert.equal((await pushesTo(poster)).length, 1);
});

// ---------------------------------------------------------------------------
// 8. Deleting and reporting
// ---------------------------------------------------------------------------
test('Deleting a plan removes it for everyone at once (with who is in); someone else\'s or an unknown one changes nothing; no notifications', async () => {
  for (const i of [1, 2]) await befriend(0, i);
  const tokens = [await pushTo(0), await pushTo(1), await pushTo(2)];
  const { id } = await post(0);
  await join(1, id);
  await join(2, id);
  await db.query('truncate net.sent restart identity');
  for (const i of [1, 3]) {
    assert.equal(await outcome(remove(i, id)), 'ok');
    assert.ok(await stored(id), `person ${i}`);
  }
  assert.equal(await outcome(remove(0, randomUUID())), 'ok');
  await remove(0, id);
  assert.equal(await stored(id), undefined);
  assert.equal(await count('plan_joins'), 0);
  assert.equal(await count('private.plan_join_pushes'), 0);
  for (const i of [0, 1, 2]) assert.deepEqual(await seen(i), [], `person ${i}`);
  for (const token of tokens) assert.deepEqual(await pushesTo(token), [], token);
  assert.equal(await outcome(remove(0, id)), 'ok', 'again: nothing');
  assert.equal(await allPushes(), 0);
  // It doesn't give back a post for the day's limit.
  assert.deepEqual(await posts(0), { posted: 1, pushed: 1 });
});

test('Reporting a plan saves its note and time with the report (written by the server), once, and it stays after the plan is deleted', async () => {
  await birthday(0, 30);
  await birthday(1, 15);
  await befriend(0, 1);
  const { id } = await post(0, { note: 'Drinks at mine, bring your own 🍺', starts: "now() + interval '2 hours'" });
  const times = await one(`select to_char(starts_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') as at,
    to_char(created_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') as posted from plans where id = $1`, [id]);
  const details = `Plan ${id}: Drinks at mine, bring your own 🍺 · at ${times.at} UTC · posted ${times.posted} UTC`;
  await report(1, id, 'dangerous_dare');
  // A second tap (or trying again after a lost answer) saves nothing new.
  await report(1, id, 'other');
  const expected = [{ reporter_id: users[1], reported_user_id: users[0], content_type: 'user', content_id: users[0], reason: 'dangerous_dare', details, status: 'open' }];
  const reportsBy = async (i) => (await db.query(`select reporter_id, reported_user_id, content_type, content_id, reason, details, status
    from reports where reporter_id = $1 order by created_at, id`, [users[i]])).rows;
  assert.deepEqual(await reportsBy(1), expected);
  await remove(0, id);
  assert.equal(await stored(id), undefined);
  assert.deepEqual(await reportsBy(1), expected);
  // A plan with no time, and an empty reason; it stays after the hourly tidy-up too.
  await befriend(0, 2);
  const free = await post(0, { note: 'Pizza' });
  await report(2, free.id, '  ');
  await goBack(free.id, 24 * 60 + 1);
  await db.query('select private.plan_tidy()');
  assert.equal(await stored(free.id), undefined);
  const [saved] = await reportsBy(2);
  assert.match(saved.details, new RegExp(`^Plan ${free.id}: Pizza · no time · posted \\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2} UTC$`));
  assert.equal(saved.reason, 'other', 'an empty reason is saved as "other"');
  // Reporting another plan by the same person is saved separately.
  const next = await post(0);
  await report(2, next.id, 'spam');
  assert.equal((await reportsBy(2)).length, 2);
});

test('Only a friend who can see the plan can report it this way – not the poster, strangers, after a block or the end, or from another account', async () => {
  for (const i of [1, 2]) await befriend(0, i);
  const { id } = await post(0);
  for (const i of [0, 3]) assert.equal(await outcome(report(i, id)), GONE, `person ${i}`);
  assert.equal(await outcome(report(1, randomUUID())), GONE, 'a made-up id');
  assert.equal(await outcome(report(1, id, 'other', users[2])), LOGIN_CHANGED);
  // A block with the friendship row kept (as in the dashboard), and a block in the app.
  await blockRow(0, 2);
  assert.equal(await outcome(report(2, id)), GONE);
  await befriend(0, 4);
  await rpc(4, 'select block_user($1, $2)', [users[0], users[4]]);
  assert.equal(await outcome(report(4, id)), GONE);
  // Over (even before the tidy-up).
  await goBack(id, 24 * 60 + 1);
  assert.equal(await outcome(report(1, id)), GONE);
  assert.equal(await count('reports'), 0);
});

test('A made-up copy can\'t be passed off as the server\'s: words sent straight into a report are marked, and the real copy is still saved', async () => {
  await befriend(0, 1);
  const { id } = await post(0);
  const fake = `Plan ${id}: something they never wrote · no time · posted 2026-11-27 22:10 UTC`;
  // Person 1 (a friend who knows the plan's id) sends a report straight from a made-up request, then reports in the app.
  const direct = (i, about, details) => rpc(i, `insert into reports(reporter_id, reported_user_id, content_type, content_id, reason, details)
    values($1, $2, 'user', $2, 'other', $3)`, [users[i], users[about], details]);
  await direct(1, 0, fake);
  await report(1, id);
  const details = (await db.query('select details from reports where reporter_id = $1 order by created_at, id', [users[1]])).rows.map((r) => r.details);
  assert.equal(details.length, 2, 'the made-up one didn\'t count as "already reported"');
  assert.equal(details[0], MARKED + fake);
  assert.match(details[1], new RegExp(`^Plan ${id}: Gym at 6 · no time · posted `));
  // Reporting again still saves it once.
  await report(1, id);
  assert.equal(await count('reports where reporter_id = $1', [users[1]]), 2);
  // A stranger with a made-up id, extra spaces or other letters, and words that already say who wrote them: all marked
  // once. A plain report from the app (no words) stays as it is.
  await direct(3, 0, `  Plan ${randomUUID()}: a threat · no time`);
  await direct(3, 0, 'plan x: lower case');
  await direct(3, 0, `${MARKED}already marked`);
  await rpc(3, "insert into reports(reporter_id, reported_user_id, content_type, content_id, reason) values($1, $2, 'user', $2, 'spam')", [users[3], users[0]]);
  const strangers = (await db.query('select details from reports where reporter_id = $1 order by created_at, id', [users[3]])).rows.map((r) => r.details);
  assert.equal(strangers.length, 4);
  assert.ok(strangers.slice(0, 3).every((d) => d.startsWith(MARKED) && !d.slice(MARKED.length).startsWith(MARKED)), strangers.join(' | '));
  assert.equal(strangers[3], null);
  // At most 1000 characters, like every report.
  await direct(3, 0, 'x'.repeat(1000));
  assert.equal((await one('select char_length(details) as n from reports where reporter_id = $1 and details like $2', [users[3], `${MARKED}xxx%`])).n, 1000);
  // The owner (in the dashboard) and the server's own reports are not marked.
  await db.query("insert into reports(reporter_id, reported_user_id, content_type, content_id, reason, details) values($1, $2, 'user', $2, 'other', 'Owner note')", [users[1], users[0]]);
  assert.equal(await count("reports where details = 'Owner note'"), 1);
  assert.equal(await count('reports where content_type <> \'user\''), 0);
});

// A report about something else (a chat message, a post…) also gets "who it's about" filled in by the server, so a
// made-up one with a fake copy in its words must be marked too – otherwise it would look like the server's copy of the
// plan, about a real person.
test('A made-up copy can\'t ride on a report about a message or a post either: its words are marked too', async () => {
  await befriend(0, 1);
  const { id } = await post(0);
  // Person 0 sends person 1 a normal chat message and posts a photo; person 1 can see both.
  const dm = (await rpc(0, "insert into messages(sender_id, recipient_id, kind, body) values($1, $2, 'text', 'see you at the gym') returning id",
    [users[0], users[1]])).rows[0].id;
  const photo = (await rpc(0, 'insert into posts(user_id, media_path) values($1, $2) returning id', [users[0], `${users[0]}/posts/qa-gym.jpg`])).rows[0].id;
  const fake = `Plan ${id}: I will hurt you at the gym · no time · posted 2026-11-28 07:00 UTC`;
  for (const [kind, thing] of [['message', dm], ['post', photo]]) {
    await rpc(1, `insert into reports(reporter_id, reported_user_id, content_type, content_id, reason, details)
      values($1, $2, $3, $4, 'other', $5)`, [users[1], users[0], kind, thing, fake]);
  }
  const saved = (await db.query('select content_type, reported_user_id, details from reports where reporter_id = $1 order by content_type',
    [users[1]])).rows.map((r) => [r.content_type, r.reported_user_id, r.details]);
  assert.deepEqual(saved, [['message', users[0], MARKED + fake], ['post', users[0], MARKED + fake]]);
  // So the only report that starts with "Plan <id>:" is the one the server writes.
  await report(1, id);
  const copies = (await db.query("select content_type from reports where details like 'Plan %'")).rows.map((r) => r.content_type);
  assert.deepEqual(copies, ['user']);
  // Reports without words (the app's own) are left as they are.
  await rpc(1, "insert into reports(reporter_id, content_type, content_id, reason) values($1, 'message', $2, 'spam')", [users[1], dm]);
  assert.equal(await count("reports where content_type = 'message' and details is null"), 1);
});

// ---------------------------------------------------------------------------
// 9. Unfriending, blocking and deleting accounts
// ---------------------------------------------------------------------------
test('Unfriending or blocking after joining: the "I\'m in" is taken off at once and the count is done again, both ways', async () => {
  for (const i of [1, 2, 3]) await befriend(0, i);
  const { id } = await post(0);
  const theirs = await post(1);
  await join(1, id);
  await join(2, id);
  await join(3, id);
  await join(0, theirs.id);
  assert.equal(await joined(id), 3);
  assert.equal(await joined(theirs.id), 1);
  // Person 1 unfriends person 0.
  await unfriend(1, 0);
  assert.deepEqual(await storedJoins(id), who([2, 3]));
  assert.equal(await joined(id), 2);
  assert.deepEqual(await storedJoins(theirs.id), [], 'and person 0 is off person 1\'s');
  assert.equal(await joined(theirs.id), 0);
  assert.deepEqual(await seenIds(1), [theirs.id]);
  // Person 3 blocks person 0 (as the app does).
  await rpc(3, 'select block_user($1, $2)', [users[0], users[3]]);
  assert.deepEqual(await storedJoins(id), who([2]));
  assert.equal(await joined(id), 1);
  assert.deepEqual(await seen(3), []);
  assert.deepEqual(await seenJoins(0, id), who([2]));
  // Person 2 is untouched.
  assert.deepEqual(await seenIds(2), [id]);
});

test('Deleting an account deletes its plans, its "I\'m in"s (the counts are done again), its private "is in" lines and its post lines', async () => {
  for (const i of [1, 2, 3]) await befriend(0, i);
  await befriend(1, 2);
  const mine = await post(0);
  const theirs = await post(1);
  await join(1, mine.id);
  await join(2, mine.id);
  await join(0, theirs.id);
  await join(2, theirs.id);
  // Person 3 joined and took it back: only the private "is in" line is left.
  await join(3, mine.id);
  await join(3, mine.id, false);
  assert.equal(await count('private.plan_join_pushes where user_id = $1', [users[3]]), 1);
  await db.query('delete from auth.users where id = $1', [users[3]]);
  assert.equal(await count('private.plan_join_pushes where user_id = $1', [users[3]]), 0);
  // Person 1 deletes their account: their plan goes, they're taken off person 0's.
  await db.query('delete from auth.users where id = $1', [users[1]]);
  assert.equal(await stored(theirs.id), undefined);
  assert.deepEqual(await storedJoins(mine.id), who([2]));
  assert.equal(await joined(mine.id), 1);
  assert.equal(await count('private.plan_join_pushes where user_id = $1 or plan_id = $2', [users[1], theirs.id]), 0);
  assert.equal(await posts(1), null);
  assert.equal(await count('plan_joins where user_id = $1', [users[2]]), 1);
  // Person 0 deletes theirs: everything of it goes.
  await db.query('delete from auth.users where id = $1', [users[0]]);
  assert.equal(await count('plans'), 0);
  assert.equal(await count('plan_joins'), 0);
  assert.equal(await count('private.plan_join_pushes'), 0);
  assert.equal(await count('private.plan_post_log'), 0);
});

// ---------------------------------------------------------------------------
// 10. The tidy-up, the helpers and the phone's switch
// ---------------------------------------------------------------------------
test('The hourly tidy-up deletes plans that are over and post lines older than a day, and keeps the rest; app users cannot run it', async () => {
  for (const i of [1, 2]) await befriend(0, i);
  await befriend(1, 2);
  const open = await post(0);
  const timed = await post(0, { starts: "now() + interval '1 hour'" });
  const over = await post(0);
  await join(1, over.id);
  await join(2, timed.id);
  await goBack(over.id, 24 * 60 + 1);
  await goBack(timed.id, 61);
  const theirs = await post(1);
  await postedAgo(0, '24 hours 1 minute', { last: 0 });
  await db.query('select private.plan_tidy()');
  assert.deepEqual((await db.query('select id from plans where user_id = $1', [users[0]])).rows.map((r) => r.id), [open.id]);
  for (const id of [over.id, timed.id]) {
    assert.equal(await count('plan_joins where plan_id = $1', [id]), 0);
    assert.equal(await count('private.plan_join_pushes where plan_id = $1', [id]), 0);
  }
  // Person 0's oldest line is gone; their newer ones and person 1's stay.
  assert.equal(await count('private.plan_post_log where user_id = $1', [users[0]]), 2);
  assert.deepEqual(await posts(1), { posted: 1, pushed: 1 });
  assert.deepEqual((await db.query('select id from plans order by id')).rows.map((r) => r.id), [open.id, theirs.id].sort());
  assert.match(await outcome(rpc(0, 'select private.plan_tidy()')), /permission denied/);
  assert.match(await outcome(visitor('select private.plan_tidy()')), /permission denied/);
});

test('The helpers can\'t be run by app users', async () => {
  for (const sql of [
    'select private.plan_friends($1, $1)',
    "select private.plan_push($1, $1, 'Hi', 'There', gen_random_uuid())",
    'select private.plan_recount(gen_random_uuid())',
    'select private.plan_when(now(), $1)',
    'select private.push_new_plan(gen_random_uuid())',
    'select private.plan_count_change(gen_random_uuid(), $1)',
    'select private.mark_reporter_words()',
  ]) {
    const args = sql.includes('$1') ? [users[1]] : [];
    assert.match(await outcome(rpc(0, sql, args)), /permission denied/, sql);
    assert.match(await outcome(visitor(sql, args)), /permission denied/, sql);
  }
});

test('The notification helper itself sends nothing to or about banned people, non-friends, a switched-off or muted person', async () => {
  for (const i of [1, 2, 3, 4]) await befriend(0, i);
  const token = await pushTo(0);
  const push = async (about) => (await one("select private.plan_push($1, $2, 'Hi', 'There', gen_random_uuid()) as sent", [users[0], users[about]])).sent;
  assert.equal(await push(1), true);
  await ban(1);
  assert.equal(await push(1), false, 'about a banned person');
  assert.equal(await push(5), false, 'about a stranger');
  await blockRow(2, 0);
  assert.equal(await push(2), false, 'about someone who blocked them');
  await mute(0, 3);
  assert.equal(await push(3), false, 'muted');
  assert.equal(await push(4), true);
  await setting(0, false);
  assert.equal(await push(4), false, 'switched off');
  await setting(0, true);
  await ban(0);
  assert.equal(await push(4), false, 'to a banned person');
  assert.equal((await pushesTo(token)).length, 2);
});

test('set_plans_push_ok changes only your own phone', async () => {
  const mine = await pushTo(1, null, false);
  const theirs = await pushTo(2, null, false);
  await rpc(1, 'select set_plans_push_ok($1, true)', [mine]);
  await rpc(1, 'select set_plans_push_ok($1, true)', [theirs]);
  const can = async (token) => (await one('select can_plans from push_tokens where token = $1', [token])).can_plans;
  assert.equal(await can(mine), true);
  assert.equal(await can(theirs), false, 'someone else\'s phone is unchanged');
  await rpc(1, 'select set_plans_push_ok($1, null)', [mine]);
  assert.equal(await can(mine), false, 'empty means no');
  await rpc(1, 'select set_plans_push_ok($1, true)', [mine]);
  await rpc(1, 'select set_plans_push_ok($1, false)', [mine]);
  assert.equal(await can(mine), false);
});
