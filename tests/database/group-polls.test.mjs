// Quick polls in group chats 📊 (supabase/migrations/20270107000000_group_polls.sql): anyone in a group chat makes a
// poll with a short question and 2 to 4 options; everyone in the group taps to vote and sees the totals change live.
// A poll is a normal text message (old app versions show its readable text), the votes are anonymous, only the
// person who made it can close it (the totals then stay as they are), leaving the group keeps your vote (so nobody can
// tell what you voted from which total went down), there are limits, and the note behind the limits is tidied hourly.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users.
// Nothing here talks to a live project.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import {
  applyMigrationFile, asUser, createLocalDatabase, friend, initializeDatabase, migrationSql, remainingMigrations, seedUsers, wordFilterOn,
} from './local-db.mjs';

const MIGRATION = '20270107000000_group_polls.sql';
// Running the poll migration again is followed by the newest name file, as on the live project (a no-op here: the
// poll file already says Peekaboo).
const RENAME = '20270224000000_peekaboo_name.sql';
// Not live yet when this update goes out, so this file must work without them.
const NOT_LIVE = ['20261231000000_main_character.sql', '20270102000000_public_chat_text.sql', '20270104000000_down_now.sql',
  '20270105000000_pull_up.sql', '20270106000000_plans.sql'];
const WRONG = 'Something went wrong – please try again.';
const NOT_AVAILABLE = 'Polls aren\'t available on your account right now.';
const NOT_MEMBER_POST = 'Only people in this group can make a poll';
const QUESTION = 'Write a short question (up to 120 characters).';
const OPTION_COUNT = 'A poll needs 2 to 4 options.';
const OPTION_TEXT = 'Fill in every option (up to 40 characters each).';
const REPEAT = 'Two options are the same – change one.';
const WORD_NOT_ALLOWED = 'That word isn\'t allowed on Peekaboo.';
const POLL_SPAM = 'Slow down! You\'ve made lots of polls – try again in a few minutes. 🙏';
const VOTE_SPAM = 'Slow down – try again in a few minutes.';
const GONE = 'This poll is gone';
const CLOSED = 'This poll is closed';
const PICK = 'Pick one of the options';
const ONLY_POSTER = 'Only the person who made this poll can close it';
const LOGIN_CHANGED = 'Your login has changed - please try again';
const LOG_IN = 'Please log in again';
const FORGED = 'Polls can only be made with the poll button';
const WHERE = 'Where should we eat?';
const OLD_APP_TEXT = '📊 Poll: Where should we eat?\n• Pizza\n• Tacos\nReopen or update Peekaboo to vote';

let db;
let users;
before(async () => { db = await createLocalDatabase(); await wordFilterOn(db); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects, net.sent restart identity;');
  users = await seedUsers(db, 10);
});

const rpc = (i, sql, args = []) => asUser(db, users[i], (tx) => tx.query(sql, args));
const visitor = (sql, args = []) => asUser(db, null, (tx) => tx.query(sql, args), 'anon');
const loggedOut = (sql, args = []) => asUser(db, null, (tx) => tx.query(sql, args));
const outcome = (run) => run.then(() => 'ok', (error) => error.message);
const failure = (run) => run.then(() => null, (error) => ({ code: error.code, message: error.message }));
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const count = async (sql, args = []) => (await one(`select count(*)::int as n from ${sql}`, args)).n;

// A group with users[0] (who makes it) and the given others. Everyone is friends with users[0].
async function makeGroup(members = [1, 2, 3, 4]) {
  for (const i of members) await friend(db, users[0], users[i]);
  return (await rpc(0, "select create_peek_group('Squad',$1::uuid[],current_date) as id", [members.map((i) => users[i])])).rows[0].id;
}
const addTo = (grp, adder, people) => rpc(adder, 'select add_to_peek_group($1,$2::uuid[],current_date)', [grp, people.map((i) => users[i])]);
// A normal message, written the way the app writes it (straight into the table).
async function message(grp, i, fields) {
  const row = { group_id: grp, sender_id: users[i], ...fields };
  const keys = Object.keys(row);
  return (await rpc(i, `insert into group_messages(${keys}) values(${keys.map((_, n) => `$${n + 1}`)}) returning *`, Object.values(row))).rows[0];
}
// Person i makes a poll, as the app does. Gives back the row the server sends back.
async function poll(i, grp, { id = randomUUID(), question = WHERE, options = ['Pizza', 'Tacos'], expected = users[i] } = {}) {
  const { rows } = await rpc(i, 'select * from post_group_poll($1, $2, $3, $4::text[], $5)', [id, grp, question, options, expected]);
  assert.equal(rows.length, 1);
  return rows[0];
}
const vote = async (i, id, pick, expected = users[i]) =>
  (await rpc(i, 'select vote_group_poll($1, $2, $3) as r', [id, pick, expected])).rows[0].r;
const closePoll = async (i, id, expected = users[i]) =>
  (await rpc(i, 'select close_group_poll($1, $2) as t', [id, expected])).rows[0].t;
const stored = async (id) => (await db.query('select * from group_messages where id = $1', [id])).rows[0];
const totals = async (id) => (await stored(id))?.poll_counts;
// The real count, straight from the votes table.
async function counted(id) {
  const size = (await stored(id)).poll_options.length;
  const { rows } = await db.query('select choice, count(*)::int as n from group_poll_votes where message_id = $1 group by choice', [id]);
  return Array.from({ length: size }, (_, k) => rows.find((r) => r.choice === k)?.n ?? 0);
}
// The row's version: it changes whenever the row is saved again (and so whenever the chat gets a live update).
const version = async (id) => (await one('select xmin::text as v from group_messages where id = $1', [id])).v;
const logLines = async (i, kind) => count('private.group_poll_log where user_id = $1 and kind = $2', [users[i], kind]);
// What person i's app gets back (only what the rules let them see).
const seenPolls = async (i, grp) => (await rpc(i, 'select id, poll_question, poll_options, poll_counts, poll_closed_at from group_messages where group_id = $1 and poll_question is not null order by created_at, id', [grp])).rows;
async function pushTo(i) {
  const token = `ExponentPushToken[qa-poll-${i}]`;
  await db.query("insert into push_tokens(token,user_id,platform) values($1,$2,'ios') on conflict (token) do update set user_id = excluded.user_id", [token, users[i]]);
  return token;
}
const pushesTo = async (token) => (await db.query(`select e->>'title' as title, e->>'body' as body, e->'data' as data
  from net.sent s, jsonb_array_elements(s.body) e where e->>'to' = $1 order by s.id`, [token])).rows;
const ban = (i) => db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [users[i]]);
const leave = (i, grp) => rpc(i, 'select leave_peek_group($1) as r', [grp]);
// The local database's clock counts whole milliseconds: wait a moment so that "later" really is later.
const waitAMoment = () => new Promise((resolve) => setTimeout(resolve, 5));

// ---------------------------------------------------------------------------
// 1. The migration itself
// ---------------------------------------------------------------------------
test('Running the migration again changes nothing: the columns, check, table, rules, rights and functions once', async () => {
  const grp = await makeGroup();
  const made = await poll(0, grp);
  await vote(1, made.id, 1);
  const before = [await stored(made.id), await counted(made.id), await logLines(0, 'poll'), await logLines(1, 'vote')];
  await applyMigrationFile(db, MIGRATION);
  await applyMigrationFile(db, MIGRATION);
  await applyMigrationFile(db, RENAME);
  assert.deepEqual([await stored(made.id), await counted(made.id), await logLines(0, 'poll'), await logLines(1, 'vote')], before, 'what was made stays');
  // The four columns, all optional, with no default.
  assert.deepEqual((await db.query(`select column_name, data_type, is_nullable, column_default from information_schema.columns
    where table_schema = 'public' and table_name = 'group_messages' and column_name like 'poll%' order by column_name`)).rows, [
    { column_name: 'poll_closed_at', data_type: 'timestamp with time zone', is_nullable: 'YES', column_default: null },
    { column_name: 'poll_counts', data_type: 'ARRAY', is_nullable: 'YES', column_default: null },
    { column_name: 'poll_options', data_type: 'ARRAY', is_nullable: 'YES', column_default: null },
    { column_name: 'poll_question', data_type: 'text', is_nullable: 'YES', column_default: null },
  ]);
  assert.equal(await count("pg_constraint where conname = 'group_messages_poll_shape' and convalidated and conrelid = 'public.group_messages'::regclass"), 1);
  // The check only uses built-in functions (old apps add text messages themselves, and can't run private helpers).
  const shape = (await one("select pg_get_constraintdef(oid) as d from pg_constraint where conname = 'group_messages_poll_shape'")).d;
  assert.doesNotMatch(shape, /private\./);
  // The kind list and the message rules are unchanged: a poll is a text message.
  assert.match((await one("select pg_get_constraintdef(oid) as d from pg_constraint where conname = 'group_messages_kind_check'")).d,
    /'text'.*'photo'.*'video'.*'voice'.*'dare'.*'proof'.*'sticker'.*'snap'/);
  assert.doesNotMatch((await one("select pg_get_constraintdef(oid) as d from pg_constraint where conname = 'group_messages_kind_check'")).d, /poll/);
  for (const [schema, table] of [['public', 'group_poll_votes'], ['private', 'group_poll_log']]) {
    assert.equal(await count('pg_tables where schemaname = $1 and tablename = $2', [schema, table]), 1, table);
  }
  assert.equal((await one("select relrowsecurity as on from pg_class where oid = 'public.group_poll_votes'::regclass")).on, true);
  assert.deepEqual((await db.query("select policyname, cmd, roles::text from pg_policies where schemaname = 'public' and tablename = 'group_poll_votes'")).rows, [
    { policyname: 'You can see your own poll votes', cmd: 'SELECT', roles: '{authenticated}' },
  ]);
  // App users may only read the votes (their own, by the rule above); visitors nothing; the note is for nobody.
  const rights = async (role, table) => {
    const all = [];
    for (const right of ['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) {
      if ((await one('select has_table_privilege($1, $2, $3) as ok', [role, table, right])).ok) all.push(right);
    }
    return all;
  };
  assert.deepEqual(await rights('authenticated', 'public.group_poll_votes'), ['SELECT']);
  assert.deepEqual(await rights('anon', 'public.group_poll_votes'), []);
  for (const role of ['authenticated', 'anon', 'public']) assert.deepEqual(await rights(role, 'private.group_poll_log'), [], role);
  // The foreign keys have the names the app could use, and the votes go with the message and the account.
  for (const [name, action] of [['group_poll_votes_message_id_fkey', 'c'], ['group_poll_votes_user_id_fkey', 'c']]) {
    assert.equal((await one("select confdeltype from pg_constraint where conname = $1 and conrelid = 'public.group_poll_votes'::regclass", [name])).confdeltype, action, name);
  }
  // Each trigger once, with names that keep the lock order (polls before proofs). Nothing about polls runs when
  // someone leaves a group (leaving keeps their vote): only the proof and group triggers that were there before.
  const triggers = (await db.query(`select tgrelid::regclass::text as t, tgname from pg_trigger where not tgisinternal
    and tgname in ('group_messages_poll_guard', 'group_poll_votes_recount', 'group_poll_votes_leaver', 'group_polls_lock_before_delete',
      'group_proof_votes_leaver', 'group_proofs_lock_before_delete', 'peek_group_members_after_leave', 'group_messages_push') order by 1, 2`)).rows;
  assert.deepEqual(triggers, [
    { t: 'group_messages', tgname: 'group_messages_poll_guard' },
    { t: 'group_messages', tgname: 'group_messages_push' },
    { t: 'group_poll_votes', tgname: 'group_poll_votes_recount' },
    { t: 'peek_group_members', tgname: 'group_proof_votes_leaver' },
    { t: 'peek_group_members', tgname: 'peek_group_members_after_leave' },
    { t: 'profiles', tgname: 'group_polls_lock_before_delete' },
    { t: 'profiles', tgname: 'group_proofs_lock_before_delete' },
  ]);
  assert.ok('group_polls_lock_before_delete' < 'group_proofs_lock_before_delete');
  assert.deepEqual((await db.query(`select t.tgname from pg_trigger t join pg_proc f on f.oid = t.tgfoid
    where t.tgrelid = 'public.peek_group_members'::regclass and not t.tgisinternal and f.prosrc like '%group_poll%'`)).rows, []);
  // Every function it adds runs as the server with a fixed search path – except the guard, which must see who is
  // calling. App users can run the three actions; visitors nothing.
  const fns = (await db.query(`select p.oid::regprocedure::text as fn, p.prosecdef, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where (n.nspname = 'private' and (p.proname like '%group_poll%' or p.proname like '%poll_votes_of_leaver' or p.proname in ('lock_group_polls_of_account', 'push_group_message')))
       or (n.nspname = 'public' and p.proname in ('post_group_poll', 'vote_group_poll', 'close_group_poll'))
    order by 1`)).rows;
  assert.deepEqual(fns.map((f) => f.fn), [
    'close_group_poll(uuid,uuid)',
    'post_group_poll(uuid,uuid,text,text[],uuid)',
    'private.group_poll_text(text,text[])',
    'private.group_poll_tidy()',
    'private.guard_group_poll_columns()',
    'private.lock_group_polls_of_account()',
    'private.push_group_message()',
    'private.recount_group_poll(uuid)',
    'private.recount_group_poll_votes()',
    'vote_group_poll(uuid,integer,uuid)',
  ]);
  for (const f of fns) {
    assert.equal(f.prosecdef, !['private.guard_group_poll_columns()', 'private.group_poll_text(text,text[])'].includes(f.fn), f.fn);
    assert.deepEqual(f.proconfig, ['search_path=""'], f.fn);
  }
  const runnable = [];
  for (const f of fns) {
    const can = async (role) => (await one('select has_function_privilege($1, $2::regprocedure, \'EXECUTE\') as ok', [role, f.fn])).ok;
    assert.equal(await can('anon'), false, `anon ${f.fn}`);
    if (await can('authenticated')) runnable.push(f.fn);
  }
  assert.deepEqual(runnable, ['close_group_poll(uuid,uuid)', 'post_group_poll(uuid,uuid,text,text[],uuid)', 'vote_group_poll(uuid,integer,uuid)']);
  // One hourly tidy-up job for the private note (scheduled once, at a minute no other job uses), no new
  // notification switch, no change to the reports list.
  assert.deepEqual((await db.query("select jobname, schedule, command from cron.job where jobname like '%poll%'")).rows,
    [{ jobname: 'peekaboo-group-polls-tidy', schedule: '47 * * * *', command: 'select private.group_poll_tidy()' }]);
  const minutes = (await db.query("select split_part(schedule, ' ', 1) as m from cron.job where jobname <> 'peekaboo-group-polls-tidy'")).rows.map((r) => r.m);
  assert.ok(!minutes.includes('47'), minutes.join());
  assert.equal(await count("information_schema.columns where table_schema = 'public' and table_name in ('notification_prefs', 'push_tokens') and column_name like '%poll%'"), 0);
  const sql = await migrationSql(MIGRATION);
  assert.doesNotMatch(sql, /reports_content_type_check|storage\.|notification_prefs add/);
});

test('The emergency off switches in the header work (code 42501), and running the file again brings them back', async () => {
  const grp = await makeGroup();
  const made = await poll(0, grp);
  const sql = await migrationSql(MIGRATION);
  const switches = [
    'revoke select on public.group_poll_votes from authenticated;',
    'revoke execute on function public.post_group_poll(uuid, uuid, text, text[], uuid) from authenticated;',
    'revoke execute on function public.vote_group_poll(uuid, integer, uuid) from authenticated;',
  ];
  for (const line of switches) assert.ok(sql.includes(`--   ${line}`), line);
  try {
    await db.exec(switches[0]);
    assert.equal((await failure(rpc(1, 'select message_id from group_poll_votes')))?.code, '42501');
    // The poll itself still shows (and old apps show the text).
    assert.equal((await seenPolls(1, grp)).length, 1);
    await db.exec(switches[1]);
    assert.equal((await failure(poll(0, grp)))?.code, '42501');
    await db.exec(switches[2]);
    assert.equal((await failure(vote(1, made.id, 0)))?.code, '42501');
  } finally {
    await applyMigrationFile(db, MIGRATION);
    await applyMigrationFile(db, RENAME);
  }
  assert.deepEqual((await rpc(1, 'select message_id from group_poll_votes')).rows, []);
  assert.deepEqual((await vote(1, made.id, 0)).counts, [1, 0]);
  await poll(0, grp, { question: 'Movie tonight?' });
  assert.equal((await seenPolls(1, grp)).length, 2);
});

test('Safe on its own: it works on a database without the Main Character, public chat text, Down now, Pull up or Plans updates', async () => {
  const other = await initializeDatabase(await PGlite.create(), { includeFixes: false });
  try {
    for (const name of await remainingMigrations()) {
      if (name !== MIGRATION && !NOT_LIVE.includes(name)) await applyMigrationFile(other, name);
    }
    const missing = async (name) => (await other.query('select to_regclass($1) as t', [name])).rows[0].t === null;
    for (const table of ['public.plans', 'public.down_now', 'public.pull_ups', 'public.public_messages']) {
      assert.ok(await missing(table), `${table} is left out`);
    }
    await applyMigrationFile(other, MIGRATION);
    await applyMigrationFile(other, MIGRATION);
    await applyMigrationFile(other, RENAME);
    const people = await seedUsers(other, 5);
    for (const i of [1, 2, 3]) await friend(other, people[0], people[i]);
    const as = (i, sql, args = []) => asUser(other, people[i], (tx) => tx.query(sql, args));
    const grp = (await as(0, "select create_peek_group('Squad',$1::uuid[],current_date) as id", [[people[1], people[2], people[3]]])).rows[0].id;
    await other.query("insert into push_tokens(token, user_id, platform) values('qa-alone', $1, 'ios')", [people[1]]);
    const id = randomUUID();
    const made = (await as(0, 'select * from post_group_poll($1, $2, $3, $4::text[], $5)', [id, grp, ' Where  should we eat? ', ['Pizza', 'Tacos'], people[0]])).rows[0];
    assert.equal(made.body, OLD_APP_TEXT);
    assert.deepEqual((await as(1, 'select poll_counts from group_messages where id = $1', [id])).rows, [{ poll_counts: [0, 0] }]);
    assert.deepEqual((await as(4, 'select id from group_messages')).rows, []);
    // The push (the redefined group message push uses only live helpers).
    const sent = (await other.query("select e->>'body' as body from net.sent s, jsonb_array_elements(s.body) e where e->>'to' = 'qa-alone'")).rows;
    assert.deepEqual(sent, [{ body: `QA 0: 📊 Poll: ${WHERE}` }]);
    // Voting, the recount and closing.
    assert.deepEqual((await as(1, 'select vote_group_poll($1, 0, $2) as r', [id, people[1]])).rows[0].r, { counts: [1, 0], mine: 0, closed_at: null });
    assert.deepEqual((await as(2, 'select vote_group_poll($1, 1, $2) as r', [id, people[2]])).rows[0].r.counts, [1, 1]);
    // Leaving keeps the vote in the totals.
    await as(2, 'select leave_peek_group($1)', [grp]);
    assert.deepEqual((await other.query('select poll_counts from group_messages where id = $1', [id])).rows[0].poll_counts, [1, 1]);
    // Reporting a poll (the normal group message report).
    await as(1, "insert into reports(reporter_id, reported_user_id, content_type, content_id, reason) values($1, $1, 'group_message', $2, 'other')", [people[1], id]);
    assert.deepEqual((await other.query('select reported_user_id from reports where content_id = $1', [id])).rows, [{ reported_user_id: people[0] }]);
    const closed = (await as(0, 'select close_group_poll($1, $2) as t', [id, people[0]])).rows[0].t;
    assert.ok(closed instanceof Date);
    assert.match(await outcome(as(1, 'select vote_group_poll($1, 1, $2)', [id, people[1]])), new RegExp(CLOSED));
    // Deleting an account that voted and one that made a poll (the account trigger runs on every profile).
    const theirs = randomUUID();
    await as(3, 'select * from post_group_poll($1, $2, $3, $4::text[], $5)', [theirs, grp, 'Movie?', ['Yes', 'No'], people[3]]);
    await as(1, 'select vote_group_poll($1, 0, $2)', [theirs, people[1]]);
    await other.query('delete from auth.users where id = $1', [people[1]]);
    await other.query('delete from auth.users where id = $1', [people[3]]);
    assert.deepEqual((await other.query('select id from group_messages where id = $1', [theirs])).rows, []);
    // The closed poll's totals stay; only the vote of the person who left (people[2]) is still stored.
    assert.deepEqual((await other.query('select poll_counts from group_messages where id = $1', [id])).rows[0].poll_counts, [1, 1]);
    assert.deepEqual((await other.query('select user_id from group_poll_votes')).rows, [{ user_id: people[2] }]);
    // The hourly tidy-up is scheduled and works here too.
    assert.deepEqual((await other.query("select schedule from cron.job where jobname = 'peekaboo-group-polls-tidy'")).rows, [{ schedule: '47 * * * *' }]);
    await other.query("update private.group_poll_log set at = now() - interval '25 hours'");
    await other.query('select private.group_poll_tidy()');
    assert.equal((await other.query('select count(*)::int as n from private.group_poll_log')).rows[0].n, 0);
  } finally { await other.close(); }
});

// ---------------------------------------------------------------------------
// 2. Making a poll
// ---------------------------------------------------------------------------
test('A poll is a text message: the server writes the readable text for old apps, tidies the words and sets the time', async () => {
  const grp = await makeGroup();
  const id = randomUUID();
  const made = await poll(0, grp, { id, question: '  Where   should\n we eat? ', options: [' Pizza ', 'Tacos\t'] });
  assert.equal(made.id, id);
  assert.equal(made.kind, 'text');
  assert.equal(made.body, OLD_APP_TEXT);
  assert.equal(made.poll_question, WHERE);
  assert.deepEqual(made.poll_options, ['Pizza', 'Tacos']);
  assert.deepEqual(made.poll_counts, [0, 0]);
  assert.equal(made.poll_closed_at, null);
  assert.equal(made.sender_id, users[0]);
  assert.equal(made.group_id, grp);
  assert.equal(made.media_path, null);
  assert.ok(Math.abs(Date.now() - made.created_at.getTime()) < 10_000, 'the server\'s time');
  // What comes back is exactly what is stored (and what everyone in the chat gets live).
  assert.deepEqual(made, await stored(id));
  // Four options, in the order they were typed. The text is well inside a text message's 2000 characters.
  const four = await poll(1, grp, { question: 'q'.repeat(120), options: ['a'.repeat(40), 'B', 'c', 'D'] });
  assert.equal(four.body, `📊 Poll: ${'q'.repeat(120)}\n• ${'a'.repeat(40)}\n• B\n• c\n• D\nReopen or update Peekaboo to vote`);
  assert.deepEqual(four.poll_counts, [0, 0, 0, 0]);
  assert.ok(four.body.length < 400);
  // It still follows the normal text message rules.
  assert.equal(await count("group_messages where poll_question is not null and kind = 'text' and media_path is null and char_length(btrim(body)) between 1 and 2000"), 2);
});

test('Only people in the group see a poll – also people added later – not outsiders, blocks either way, leavers or visitors', async () => {
  const grp = await makeGroup([1, 2, 3, 4, 5]);
  await friend(db, users[0], users[6]);
  const made = await poll(1, grp);
  for (const i of [0, 1, 2, 3, 4, 5]) assert.deepEqual((await seenPolls(i, grp)).map((p) => p.id), [made.id], `member ${i}`);
  // Someone added later sees it too (they see the whole chat).
  await addTo(grp, 0, [6]);
  assert.deepEqual((await seenPolls(6, grp)).map((p) => p.id), [made.id]);
  // Someone outside the group sees nothing.
  assert.deepEqual(await seenPolls(7, grp), []);
  assert.deepEqual((await rpc(7, 'select id from group_messages where id = $1', [made.id])).rows, []);
  // A block either way hides it.
  await rpc(2, 'select block_user($1)', [users[1]]);   // the member blocked the poster
  await rpc(1, 'select block_user($1)', [users[3]]);   // the poster blocked the member
  assert.deepEqual(await seenPolls(2, grp), []);
  assert.deepEqual(await seenPolls(3, grp), []);
  // Someone who left sees nothing.
  await leave(4, grp);
  assert.deepEqual(await seenPolls(4, grp), []);
  assert.deepEqual(await visitor('select id from group_messages').then((r) => r.rows, () => []), []);
  // Everyone else still sees it.
  assert.deepEqual((await seenPolls(5, grp)).map((p) => p.id), [made.id]);
});

test('Making the same poll again (a lost answer) keeps one poll, with no second notification or count; someone else\'s id is refused', async () => {
  const grp = await makeGroup([1, 2]);
  const tokens = [await pushTo(1), await pushTo(2)];
  const id = randomUUID();
  const first = await poll(0, grp, { id });
  // The second try may even have different words: the first poll stays as it was.
  const again = await poll(0, grp, { id, question: 'Something else?', options: ['A', 'B', 'C'] });
  assert.deepEqual(again, first);
  assert.equal(await count('group_messages where id = $1', [id]), 1);
  for (const token of tokens) assert.equal((await pushesTo(token)).length, 1, token);
  assert.equal(await logLines(0, 'poll'), 1);
  // A retry after leaving the group still ends well (it was made while they were in it).
  await leave(0, grp);
  assert.deepEqual(await poll(0, grp, { id }), first);
  // Someone else's id (a poll or any other message), or one of your own messages that isn't this poll.
  assert.equal(await outcome(poll(1, grp, { id })), WRONG);
  const text = await message(grp, 1, { body: 'hello' });
  assert.equal(await outcome(poll(2, grp, { id: text.id })), WRONG);
  assert.equal(await outcome(poll(1, grp, { id: text.id })), WRONG);
  // The same id for another group.
  const other = await makeGroup([2]);
  const mine = await poll(2, grp);
  assert.equal(await outcome(poll(2, other, { id: mine.id })), WRONG);
  assert.equal((await stored(text.id)).poll_question, null);
});

test('Refusals, each with its own words: login, ids, banned accounts, members only, the question and the options', async () => {
  const grp = await makeGroup();
  const call = (i, id, g, question, options, expected) =>
    rpc(i, 'select * from post_group_poll($1, $2, $3, $4::text[], $5)', [id, g, question, options, expected]);
  assert.equal(await outcome(loggedOut('select * from post_group_poll($1, $2, $3, $4::text[], $5)', [randomUUID(), grp, WHERE, ['A', 'B'], users[0]])), LOG_IN);
  await assert.rejects(() => visitor('select * from post_group_poll($1, $2, $3, $4::text[], $5)', [randomUUID(), grp, WHERE, ['A', 'B'], users[0]]), /permission denied/);
  assert.equal(await outcome(poll(0, grp, { expected: users[1] })), LOGIN_CHANGED);
  assert.equal(await outcome(poll(0, grp, { expected: null })), LOGIN_CHANGED);
  assert.equal(await outcome(call(0, null, grp, WHERE, ['A', 'B'], users[0])), WRONG);
  assert.equal(await outcome(call(0, randomUUID(), null, WHERE, ['A', 'B'], users[0])), WRONG);
  // Not in the group (or the group doesn't exist).
  assert.equal(await outcome(poll(5, grp)), NOT_MEMBER_POST);
  assert.equal(await outcome(poll(0, randomUUID())), NOT_MEMBER_POST);
  // The question.
  for (const question of ['', '   \n\t ', null, 'q'.repeat(121), `${' '.repeat(2001)}Hi`, 'y'.repeat(2001)]) {
    assert.equal(await outcome(poll(0, grp, { question })), QUESTION, JSON.stringify(question?.slice(0, 8)));
  }
  // Very long text is refused before it is looked at (even if tidying would make it short).
  assert.equal(await outcome(poll(0, grp, { question: `${' '.repeat(1990)}Where?${' '.repeat(10)}` })), QUESTION);
  // The options.
  for (const options of [null, [], ['Pizza'], ['A', 'B', 'C', 'D', 'E']]) {
    assert.equal(await outcome(poll(0, grp, { options })), OPTION_COUNT, JSON.stringify(options));
  }
  assert.equal(await outcome(rpc(0, "select * from post_group_poll($1, $2, $3, array[['A','B'],['C','D']], $4)", [randomUUID(), grp, WHERE, users[0]])), OPTION_COUNT);
  for (const options of [['Pizza', ''], ['Pizza', '  \n '], ['Pizza', null], ['Pizza', 'o'.repeat(41)], ['Pizza', `${'o'.repeat(2001)}`]]) {
    assert.equal(await outcome(poll(0, grp, { options })), OPTION_TEXT, JSON.stringify(options).slice(0, 30));
  }
  for (const options of [['Pizza', ' pizza '], ['Pizza', 'Tacos', 'PIZZA'], ['Fish  tacos', 'fish tacos']]) {
    assert.equal(await outcome(poll(0, grp, { options })), REPEAT, JSON.stringify(options));
  }
  // A banned account (Supabase → Authentication → Users → Ban user), or one without a profile.
  await ban(1);
  assert.equal(await outcome(poll(1, grp)), NOT_AVAILABLE);
  await db.query("insert into auth.users(id, email) values ('00000000-0000-4000-8000-0000000000ff', 'ghost@example.invalid')");
  await db.query("delete from profiles where id = '00000000-0000-4000-8000-0000000000ff'");
  assert.equal(await outcome(asUser(db, '00000000-0000-4000-8000-0000000000ff', (tx) => tx.query('select * from post_group_poll($1, $2, $3, $4::text[], $5)',
    [randomUUID(), grp, WHERE, ['A', 'B'], '00000000-0000-4000-8000-0000000000ff']))), NOT_AVAILABLE);
  // Nothing was saved or counted by any refused poll. The longest allowed works.
  assert.equal(await count('group_messages where poll_question is not null'), 0);
  assert.equal(await count('private.group_poll_log'), 0);
  const longest = await poll(0, grp, { question: 'q'.repeat(120), options: ['o'.repeat(40), 'p'.repeat(40)] });
  assert.equal(longest.poll_question.length, 120);
});

test('The word filter checks the question and every option: slurs are refused (nothing saved, counted or sent), swearing is fine', async () => {
  const grp = await makeGroup([1]);
  const token = await pushTo(1);
  assert.deepEqual(await failure(poll(0, grp, { question: 'Who is the biggest kike?' })), { code: '23514', message: WORD_NOT_ALLOWED });
  assert.deepEqual(await failure(poll(0, grp, { options: ['Pizza', 'kikes'] })), { code: '23514', message: WORD_NOT_ALLOWED });
  assert.deepEqual(await failure(poll(0, grp, { options: ['Pizza', 'Tacos', 'Sushi', 'k.i.k.e'] })), { code: '23514', message: WORD_NOT_ALLOWED });
  assert.equal(await count('group_messages where poll_question is not null'), 0);
  assert.equal(await logLines(0, 'poll'), 0, 'a refused poll is not counted');
  assert.deepEqual(await pushesTo(token), []);
  const made = await poll(0, grp, { question: 'What the fuck do we eat?', options: ['Shit pizza', 'Damn tacos'] });
  assert.equal(made.poll_question, 'What the fuck do we eat?');
  // Normal group chat text is still not filtered (the owner's choice).
  assert.ok(await message(grp, 1, { body: 'kike' }));
});

test('App users can\'t write the poll parts or the votes themselves; the shape check refuses broken rows', async () => {
  const grp = await makeGroup([1, 2]);
  const made = await poll(0, grp);
  // A made-up message with poll parts, straight into the table.
  for (const fields of [
    { body: 'x', poll_question: 'Q?' },
    { body: 'x', poll_question: 'Q?', poll_options: ['A', 'B'], poll_counts: [9, 0] },
    { body: 'x', poll_options: ['A', 'B'] },
    { body: 'x', poll_counts: [1, 0] },
    { body: 'x', poll_closed_at: new Date() },
  ]) {
    assert.deepEqual(await failure(message(grp, 1, fields)), { code: '42501', message: FORGED }, Object.keys(fields).join());
  }
  // A plain text message (any app version) still works.
  const text = await message(grp, 1, { body: 'hello' });
  assert.equal(text.poll_question, null);
  // There is no rule for changing messages: the poster's change of the totals changes nothing.
  const before = await stored(made.id);
  await rpc(0, "update group_messages set poll_counts = '{50,0}', poll_closed_at = now() where id = $1", [made.id]);
  await rpc(0, "update group_messages set poll_question = 'Changed?' where id = $1", [made.id]);
  assert.deepEqual(await stored(made.id), before);
  // And even if a rule for changing messages were ever added, the guard still refuses it (a second lock).
  const guarded = await failure(db.transaction(async (tx) => {
    await tx.exec("create policy \"qa: anyone can change\" on public.group_messages for update to authenticated using (true) with check (true)");
    await tx.exec('set local role authenticated');
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [users[0]]);
    await tx.query("update group_messages set poll_counts = '{50,0}' where id = $1", [made.id]);
  }));
  assert.deepEqual(guarded, { code: '42501', message: 'Polls can only be changed by the server' });
  assert.equal(await count("pg_policies where policyname = 'qa: anyone can change'"), 0);
  assert.deepEqual(await stored(made.id), before);
  // The votes table can only be read.
  for (const sql of [
    'insert into group_poll_votes(message_id, user_id, choice) values ($1, $2, 0)',
    'update group_poll_votes set choice = 1 where message_id = $1 and user_id = $2',
    'delete from group_poll_votes where message_id = $1 and user_id = $2',
  ]) {
    assert.match(await outcome(rpc(1, sql, [made.id, users[1]])), /permission denied/, sql);
  }
  await vote(1, made.id, 0);
  assert.match(await outcome(rpc(1, 'update group_poll_votes set choice = 1 where user_id = $1', [users[1]])), /permission denied/);
  assert.deepEqual(await counted(made.id), [1, 0]);
  // The shape check refuses broken rows, even from the server.
  const raw = (fields) => {
    const row = { id: randomUUID(), group_id: grp, sender_id: users[0], kind: 'text', body: 'x', ...fields };
    const keys = Object.keys(row);
    return db.query(`insert into group_messages(${keys}) values(${keys.map((k, n) => `$${n + 1}${k === 'poll_options' ? '::text[]' : k === 'poll_counts' ? '::integer[]' : ''}`)})`, Object.values(row));
  };
  const good = { poll_question: 'Q?', poll_options: ['A', 'B'], poll_counts: [0, 0] };
  for (const [label, fields] of [
    ['counts of the wrong length', { ...good, poll_counts: [0, 0, 0] }],
    ['a dare', { ...good, kind: 'dare', body: 'Do ten jumps' }],
    ['5 options', { ...good, poll_options: ['A', 'B', 'C', 'D', 'E'], poll_counts: [0, 0, 0, 0, 0] }],
    ['1 option', { ...good, poll_options: ['A'], poll_counts: [0] }],
    ['no options', { ...good, poll_options: [], poll_counts: [] }],
    ['an empty question', { ...good, poll_question: '' }],
    ['a long question', { ...good, poll_question: 'q'.repeat(121) }],
    ['an empty option', { ...good, poll_options: ['A', null] }],
    ['an empty count', { ...good, poll_counts: [0, null] }],
    ['a count below zero', { ...good, poll_counts: [-1, 0] }],
    ['no counts', { poll_question: 'Q?', poll_options: ['A', 'B'] }],
    ['no question', { poll_options: ['A', 'B'], poll_counts: [0, 0] }],
    ['closed but no poll', { poll_closed_at: new Date() }],
  ]) {
    const error = await failure(raw(fields));
    assert.equal(error?.code, '23514', label);
    assert.match(error.message, /group_messages_poll_shape/, label);
  }
  const twoD = await failure(db.query(`insert into group_messages(group_id, sender_id, kind, body, poll_question, poll_options, poll_counts)
    values ($1, $2, 'text', 'x', 'Q?', array[['A','B'],['C','D']], '{0,0}')`, [grp, users[0]]));
  assert.equal(twoD?.code, '23514');
  assert.ok(await raw(good));
});

// ---------------------------------------------------------------------------
// 3. Limits
// ---------------------------------------------------------------------------
test('At most 5 polls in 10 minutes: the 6th is refused (hint poll_spam); deleting gives nothing back; older lines give it back', async () => {
  const grp = await makeGroup([1]);
  const made = [];
  for (let n = 0; n < 5; n++) made.push(await poll(0, grp, { question: `Question ${n}?` }));
  const refused = await rpc(0, 'select * from post_group_poll($1, $2, $3, $4::text[], $5)', [randomUUID(), grp, 'Six?', ['A', 'B'], users[0]])
    .then(() => null, (error) => ({ code: error.code, message: error.message, hint: error.hint }));
  assert.deepEqual(refused, { code: '23514', message: POLL_SPAM, hint: 'poll_spam' });
  assert.equal(await logLines(0, 'poll'), 5, 'a refused poll is not counted');
  // Deleting a poll doesn't give one back.
  await rpc(0, 'delete from group_messages where id = $1', [made[0].id]);
  assert.equal(await outcome(poll(0, grp)), POLL_SPAM);
  // A refused poll for another reason (a bad word) isn't counted either.
  assert.equal(await outcome(poll(0, grp, { question: 'kike?' })), WORD_NOT_ALLOWED);
  assert.equal(await logLines(0, 'poll'), 5);
  // Someone else has their own limit.
  assert.ok(await poll(1, grp));
  // 11 minutes later one more works (only the oldest line is moved back).
  await db.query(`update private.group_poll_log set at = now() - interval '11 minutes'
    where id = (select min(id) from private.group_poll_log where user_id = $1)`, [users[0]]);
  assert.ok(await poll(0, grp, { question: 'One more?' }));
  assert.equal(await outcome(poll(0, grp)), POLL_SPAM);
  // That person's lines older than a day are also deleted the next time they make a poll, or vote.
  await db.query("update private.group_poll_log set at = now() - interval '2 days' where user_id = $1", [users[0]]);
  await poll(0, grp, { question: 'Fresh start?' });
  assert.equal(await logLines(0, 'poll'), 1);
  await db.query("update private.group_poll_log set at = now() - interval '2 days' where user_id = $1", [users[0]]);
  await vote(0, made[1].id, 0);
  assert.deepEqual([await logLines(0, 'poll'), await logLines(0, 'vote')], [0, 1], 'a vote clears the old poll lines too');
  // Another person's old lines are left for the hourly tidy-up.
  await db.query("update private.group_poll_log set at = now() - interval '2 days' where user_id = $1", [users[1]]);
  await vote(0, made[1].id, 1);
  assert.equal(await logLines(1, 'poll'), 1);
});

test('The hourly tidy-up deletes the note\'s lines older than a day, also for people who never make a poll or vote again', async () => {
  const grp = await makeGroup([1, 2]);
  const made = await poll(0, grp);
  await vote(1, made.id, 0);
  await vote(1, made.id, 1);
  await poll(2, grp, { question: 'Movie?' });
  // Person 0 and person 1 never act again; their lines are a day and a minute old. Person 2's line is 23 hours old.
  await db.query("update private.group_poll_log set at = now() - interval '1 day 1 minute' where user_id = any($1::uuid[])", [[users[0], users[1]]]);
  await db.query("update private.group_poll_log set at = now() - interval '23 hours' where user_id = $1", [users[2]]);
  await db.query('select private.group_poll_tidy()');
  assert.deepEqual([await logLines(0, 'poll'), await logLines(1, 'vote'), await logLines(2, 'poll')], [0, 0, 1]);
  // The polls and votes themselves stay.
  assert.deepEqual(await totals(made.id), [0, 1]);
  // App users and visitors can't run it.
  assert.match(await outcome(rpc(0, 'select private.group_poll_tidy()')), /permission denied/);
  assert.match(await outcome(visitor('select private.group_poll_tidy()')), /permission denied/);
  // The scheduled job's own command does the same.
  await db.query("update private.group_poll_log set at = now() - interval '2 days' where user_id = $1", [users[2]]);
  const job = (await one("select command from cron.job where jobname = 'peekaboo-group-polls-tidy'")).command;
  await db.query(job);
  assert.equal(await logLines(2, 'poll'), 0);
  assert.match(await migrationSql(MIGRATION), /for update skip locked/, 'it never waits for someone who is making a poll or voting');
});

test('At most 30 vote changes in 10 minutes (hint poll_vote_spam); taking a vote back always works', async () => {
  const grp = await makeGroup([1, 2]);
  const made = await poll(0, grp, { options: ['A', 'B', 'C'] });
  for (let n = 0; n < 30; n++) assert.equal((await vote(1, made.id, n % 2)).mine, n % 2);
  assert.equal(await logLines(1, 'vote'), 30);
  const refused = await rpc(1, 'select vote_group_poll($1, 2, $2)', [made.id, users[1]])
    .then(() => null, (error) => ({ code: error.code, message: error.message, hint: error.hint }));
  assert.deepEqual(refused, { code: '23514', message: VOTE_SPAM, hint: 'poll_vote_spam' });
  assert.deepEqual(await counted(made.id), [0, 1, 0], 'the refused vote changed nothing');
  // Picking the option you already have is no change, so it's fine (and not counted).
  assert.deepEqual(await vote(1, made.id, 1), { counts: [0, 1, 0], mine: 1, closed_at: null });
  assert.equal(await logLines(1, 'vote'), 30);
  // Taking it back always works (it's noted, but never refused).
  assert.deepEqual(await vote(1, made.id, null), { counts: [0, 0, 0], mine: null, closed_at: null });
  assert.equal(await logLines(1, 'vote'), 31);
  assert.equal(await outcome(vote(1, made.id, 0)), VOTE_SPAM);
  // Someone else has their own limit; 11 minutes later it works again.
  assert.deepEqual((await vote(2, made.id, 2)).counts, [0, 0, 1]);
  await db.query("update private.group_poll_log set at = now() - interval '11 minutes' where user_id = $1", [users[1]]);
  assert.deepEqual((await vote(1, made.id, 0)).counts, [1, 0, 1]);
});

// ---------------------------------------------------------------------------
// 4. Voting
// ---------------------------------------------------------------------------
test('One vote each: vote, move it, pick the same again (no change at all), take it back; the poster can vote too', async () => {
  const grp = await makeGroup();
  const made = await poll(0, grp);
  const steps = [
    [1, 0, { counts: [1, 0], mine: 0, closed_at: null }],
    [1, 1, { counts: [0, 1], mine: 1, closed_at: null }],     // moved
    [2, 1, { counts: [0, 2], mine: 1, closed_at: null }],
    [0, 0, { counts: [1, 2], mine: 0, closed_at: null }],     // the poster
    [2, null, { counts: [1, 1], mine: null, closed_at: null }], // taken back
    [3, 0, { counts: [2, 1], mine: 0, closed_at: null }],
  ];
  for (const [i, pick, expected] of steps) {
    assert.deepEqual(await vote(i, made.id, pick), expected, `${i} picks ${pick}`);
    assert.deepEqual(await totals(made.id), await counted(made.id), 'the totals equal the votes');
  }
  // Picking the same again (or taking back a vote you don't have) changes nothing: no note, no save, no live update.
  const before = [await version(made.id), await logLines(1, 'vote'), await logLines(4, 'vote')];
  assert.deepEqual(await vote(1, made.id, 1), { counts: [2, 1], mine: 1, closed_at: null });
  assert.deepEqual(await vote(4, made.id, null), { counts: [2, 1], mine: null, closed_at: null });
  assert.deepEqual([await version(made.id), await logLines(1, 'vote'), await logLines(4, 'vote')], before);
  // A real change saves the row again (so everyone in the chat gets it live).
  await vote(4, made.id, 1);
  assert.notEqual(await version(made.id), before[0]);
  assert.deepEqual(await totals(made.id), [2, 2]);
  assert.equal(await count('group_poll_votes where message_id = $1', [made.id]), 4);
});

test('Votes must be for an option, by someone in the group, with no block with the poster, on a poll that exists', async () => {
  const grp = await makeGroup([1, 2, 3, 4]);
  const made = await poll(1, grp);
  for (const pick of [-1, 2, 4, 1000]) assert.equal(await outcome(vote(2, made.id, pick)), PICK, String(pick));
  const four = await poll(1, grp, { options: ['A', 'B', 'C', 'D'] });
  assert.deepEqual((await vote(2, four.id, 3)).counts, [0, 0, 0, 1]);
  assert.equal(await outcome(vote(2, four.id, 4)), PICK);
  // Not in the group: the same answer as for a message that isn't there, so nobody outside can tell it exists.
  assert.equal(await outcome(vote(5, made.id, 0)), GONE);
  // A block either way: the poll is "gone" for them (without saying there is a block).
  await rpc(2, 'select block_user($1)', [users[1]]);
  await rpc(1, 'select block_user($1)', [users[3]]);
  assert.equal(await outcome(vote(2, made.id, 0)), GONE);
  assert.equal(await outcome(vote(3, made.id, 0)), GONE);
  // Not a poll, or not there at all.
  const text = await message(grp, 0, { body: 'hello' });
  assert.equal(await outcome(vote(4, text.id, 0)), GONE);
  assert.equal(await outcome(vote(4, randomUUID(), 0)), GONE);
  // Another account's screen, logged out, visitors.
  assert.equal(await outcome(vote(4, made.id, 0, users[0])), LOGIN_CHANGED);
  assert.equal(await outcome(vote(4, made.id, 0, null)), LOGIN_CHANGED);
  assert.equal(await outcome(loggedOut('select vote_group_poll($1, 0, $2)', [made.id, users[4]])), LOG_IN);
  await assert.rejects(() => visitor('select vote_group_poll($1, 0, $2)', [made.id, users[4]]), /permission denied/);
  // A banned account can't vote, but can take its vote back.
  await vote(0, made.id, 1);
  await ban(0);
  assert.equal(await outcome(vote(0, made.id, 0)), NOT_AVAILABLE);
  assert.deepEqual((await vote(0, made.id, null)).counts, [0, 0]);
  // Nothing was saved by any refused vote.
  assert.deepEqual(await counted(made.id), [0, 0]);
  assert.deepEqual(await totals(made.id), [0, 0]);
  // Someone added after the poll was made can vote (they see the whole chat).
  await friend(db, users[4], users[6]);
  await waitAMoment();
  await addTo(grp, 4, [6]);
  assert.deepEqual((await vote(6, made.id, 1)).counts, [0, 1]);
  // Someone who left (and kept the ids) gets the same answer for a poll, a text and a deleted message, so they can't
  // check what is still there.
  await leave(4, grp);
  const deleted = await poll(1, grp, { question: 'Gone soon?' });
  await rpc(1, 'delete from group_messages where id = $1', [deleted.id]);
  for (const id of [made.id, text.id, deleted.id]) assert.equal(await outcome(vote(4, id, 0)), GONE, id);
});

test('Votes are anonymous: each person reads only their own vote, the poster reads nobody\'s', async () => {
  const grp = await makeGroup();
  const made = await poll(0, grp);
  const other = await poll(1, grp, { question: 'Movie?' });
  await vote(1, made.id, 0);
  await vote(2, made.id, 1);
  await vote(3, made.id, 1);
  await vote(2, other.id, 0);
  const mine = async (i) => (await rpc(i, 'select message_id, user_id, choice from group_poll_votes order by message_id')).rows;
  assert.deepEqual(await mine(0), []);
  assert.deepEqual(await mine(1), [{ message_id: made.id, user_id: users[1], choice: 0 }]);
  assert.deepEqual((await mine(2)).map((r) => [r.message_id, r.choice]).sort(), [[made.id, 1], [other.id, 0]].sort());
  assert.deepEqual(await mine(4), []);
  // Asking for someone else's votes gets nothing.
  assert.deepEqual((await rpc(0, 'select choice from group_poll_votes where user_id = $1', [users[2]])).rows, []);
  // The totals on the message are all anyone else sees.
  assert.deepEqual((await seenPolls(4, grp)).find((p) => p.id === made.id).poll_counts, [1, 2]);
});

// ---------------------------------------------------------------------------
// 5. Closing
// ---------------------------------------------------------------------------
test('Only the person who made a poll can close it, for good: the results stay, nobody can vote or take a vote back', async () => {
  const grp = await makeGroup();
  const made = await poll(0, grp);
  await vote(1, made.id, 0);
  await vote(2, made.id, 1);
  await vote(3, made.id, 1);
  assert.equal(await outcome(closePoll(1, made.id)), ONLY_POSTER);
  assert.equal(await outcome(closePoll(5, made.id)), GONE, 'not in the group');
  // Someone blocked with the poster (either way) can't see the poll, so it's "gone" for them too – the same answer
  // as for a deleted one, so they can't tell whether it still exists.
  await rpc(4, 'select block_user($1)', [users[0]]);
  assert.equal(await outcome(closePoll(4, made.id)), GONE, 'blocked the poster');
  await db.query('delete from blocks where blocker_id = $1 and blocked_id = $2', [users[4], users[0]]);   // unblocked again
  assert.equal(await outcome(closePoll(0, randomUUID())), GONE);
  const text = await message(grp, 0, { body: 'hello' });
  assert.equal(await outcome(closePoll(0, text.id)), GONE, 'not a poll');
  assert.equal(await outcome(closePoll(0, made.id, users[1])), LOGIN_CHANGED);
  assert.equal(await outcome(loggedOut('select close_group_poll($1, $2)', [made.id, users[0]])), LOG_IN);
  await assert.rejects(() => visitor('select close_group_poll($1, $2)', [made.id, users[0]]), /permission denied/);
  assert.equal((await stored(made.id)).poll_closed_at, null);
  const closed = await closePoll(0, made.id);
  assert.ok(closed instanceof Date);
  assert.deepEqual((await stored(made.id)).poll_closed_at, closed);
  // Everyone in the chat sees it closed, with the results.
  assert.deepEqual((await seenPolls(4, grp))[0], { id: made.id, poll_question: WHERE, poll_options: ['Pizza', 'Tacos'], poll_counts: [1, 2], poll_closed_at: closed });
  for (const [i, pick] of [[4, 0], [1, 1], [1, null], [2, null], [0, 0]]) {
    assert.equal(await outcome(vote(i, made.id, pick)), CLOSED, `${i} ${pick}`);
  }
  assert.deepEqual(await totals(made.id), [1, 2]);
  assert.deepEqual(await counted(made.id), [1, 2]);
  // Closing again gives the same time and changes nothing.
  const before = await version(made.id);
  await waitAMoment();
  assert.deepEqual(await closePoll(0, made.id), closed);
  assert.equal(await version(made.id), before);
  // A poster who left the group can't close their poll any more.
  const second = await poll(1, grp);
  await leave(1, grp);
  assert.equal(await outcome(closePoll(1, second.id)), GONE);
  // People can still vote on it.
  assert.deepEqual((await vote(2, second.id, 0)).counts, [1, 0]);
});

test('Deleting a poll ("Delete for everyone") takes its votes with it', async () => {
  const grp = await makeGroup();
  const made = await poll(0, grp);
  await vote(1, made.id, 0);
  await vote(2, made.id, 1);
  // Someone else can't delete it.
  await rpc(1, 'delete from group_messages where id = $1', [made.id]);
  assert.ok(await stored(made.id));
  await rpc(0, 'delete from group_messages where id = $1', [made.id]);
  assert.equal(await stored(made.id), undefined);
  assert.equal(await count('group_poll_votes where message_id = $1', [made.id]), 0);
  assert.equal(await outcome(vote(3, made.id, 0)), GONE);
});

// ---------------------------------------------------------------------------
// 6. Leaving the group and deleting an account
// ---------------------------------------------------------------------------
test('Leaving (or being taken out of) the group keeps your vote in the totals, so nobody can tell what you voted', async () => {
  const grp = await makeGroup();
  const made = await poll(0, grp);
  const second = await poll(1, grp, { options: ['A', 'B', 'C'] });
  const elsewhere = await makeGroup([2]);
  const outside = await poll(0, elsewhere);
  await vote(2, outside.id, 1);
  // (1 and 3 picked Tacos, 2 and 4 picked Pizza.)
  for (const i of [1, 2, 3, 4]) await vote(i, made.id, i % 2);
  await vote(2, second.id, 2);
  assert.deepEqual(await totals(made.id), [2, 2]);
  const kept = [await version(made.id), await version(second.id), await version(outside.id)];
  // With leave_peek_group: nothing changes – not even a live update that could show which total moved.
  await leave(2, grp);
  // With the old app's "Leave group" (deleting the member row straight away).
  await rpc(3, 'delete from peek_group_members where group_id = $1 and user_id = $2', [grp, users[3]]);
  // Taken out by the group's maker (who could add them back straight away to find out their vote).
  await rpc(0, 'delete from peek_group_members where group_id = $1 and user_id = $2', [grp, users[4]]);
  assert.equal(await count('peek_group_members where group_id = $1 and user_id = any($2::uuid[])', [grp, [users[2], users[3], users[4]]]), 0);
  assert.deepEqual(await totals(made.id), [2, 2]);
  assert.deepEqual(await totals(second.id), [0, 0, 1]);
  assert.deepEqual(await totals(outside.id), [0, 1], 'votes in other groups stay too');
  assert.deepEqual([await version(made.id), await version(second.id), await version(outside.id)], kept, 'no live update at all');
  for (const id of [made.id, second.id, outside.id]) assert.deepEqual(await totals(id), await counted(id));
  // While they're out they can't change it or take it back (the poll is "gone" for them).
  assert.equal(await outcome(vote(2, made.id, 1)), GONE);
  assert.equal(await outcome(vote(4, made.id, null)), GONE);
  assert.deepEqual(await totals(made.id), [2, 2]);
  // Added back: their vote is still theirs, and they can change it again.
  await addTo(grp, 0, [4]);
  assert.deepEqual(await totals(made.id), [2, 2]);
  assert.deepEqual((await rpc(4, 'select choice from group_poll_votes where message_id = $1', [made.id])).rows, [{ choice: 0 }]);
  assert.deepEqual((await vote(4, made.id, 1)).counts, [1, 3]);
  // A closed poll's totals stay too when someone leaves.
  await closePoll(1, second.id);
  await leave(1, grp);
  assert.deepEqual(await totals(second.id), [0, 0, 1]);
  // Deleting the whole group works, with its polls and votes (also the votes of people who had left).
  await rpc(0, 'select delete_peek_group($1)', [grp]);
  assert.equal(await stored(made.id), undefined);
  assert.equal(await count('group_poll_votes where message_id in ($1, $2)', [made.id, second.id]), 0);
  assert.deepEqual(await totals(outside.id), [0, 1]);
  // And the last one out deletes a group with polls too.
  const small = await makeGroup([5]);
  const last = await poll(5, small);
  await vote(0, last.id, 0);
  await leave(0, small);
  assert.deepEqual(await totals(last.id), [1, 0]);
  assert.equal(await leave(5, small).then((r) => r.rows[0].r), 'deleted');
  assert.equal(await stored(last.id), undefined);
  assert.equal(await count('group_poll_votes where message_id = $1', [last.id]), 0);
});

test('Deleting an account: its votes are deleted (open polls are counted again, closed ones stay), its polls and their votes are gone', async () => {
  const grp = await makeGroup();
  const made = await poll(0, grp);
  const theirs = await poll(3, grp, { question: 'Movie?' });
  await vote(1, made.id, 0);
  await vote(2, made.id, 1);
  await vote(3, made.id, 1);
  await vote(1, theirs.id, 0);
  await vote(3, theirs.id, 1);
  // The voter (and the poster of the other poll) – the lock trigger runs first, with no error.
  await db.query('delete from auth.users where id = $1', [users[3]]);
  assert.deepEqual(await totals(made.id), [1, 1]);
  assert.deepEqual(await totals(made.id), await counted(made.id));
  assert.equal(await stored(theirs.id), undefined);
  assert.equal(await count('group_poll_votes where message_id = $1 or user_id = $2', [theirs.id, users[3]]), 0);
  assert.equal(await count('private.group_poll_log where user_id = $1', [users[3]]), 0);
  // A closed poll keeps its results when a voter deletes their account (the vote itself is deleted).
  await vote(4, made.id, 0);
  await closePoll(0, made.id);
  assert.deepEqual(await totals(made.id), [2, 1]);
  const closedVersion = await version(made.id);
  await db.query('delete from auth.users where id = $1', [users[2]]);
  assert.deepEqual(await totals(made.id), [2, 1], 'the closed totals stay');
  assert.equal(await version(made.id), closedVersion, 'no live update');
  assert.equal(await count('group_poll_votes where user_id = $1', [users[2]]), 0, 'the vote itself is deleted');
  // The poster.
  await db.query('delete from auth.users where id = $1', [users[0]]);
  assert.equal(await stored(made.id), undefined);
  assert.equal(await count('group_poll_votes'), 0);
  // An account with no polls and no votes.
  await db.query('delete from auth.users where id = $1', [users[5]]);
  assert.equal(await count('profiles where id = $1', [users[5]]), 0);
});

// ---------------------------------------------------------------------------
// 7. Notifications, live updates, the Chat list and reports
// ---------------------------------------------------------------------------
test('A new poll sends the normal group message notification with its question; voting and closing send nothing', async () => {
  const grp = await makeGroup([1, 2, 3, 4, 5, 6]);
  const tokens = {};
  for (const i of [0, 1, 2, 3, 4, 5, 6]) tokens[i] = await pushTo(i);
  await rpc(2, 'select set_group_chat_muted($1, true)', [grp]);             // muted the chat
  await rpc(3, 'select block_user($1)', [users[0]]);                         // blocked the poster
  await rpc(0, 'select block_user($1)', [users[4]]);                         // blocked by the poster
  await db.query('insert into notification_prefs(user_id, messages) values($1, false)', [users[5]]);   // Messages off
  const made = await poll(0, grp);
  const expected = [{ title: '👯 Squad', body: `QA 0: 📊 Poll: ${WHERE}`, data: { type: 'group_chat', group: grp } }];
  for (const i of [1, 6]) assert.deepEqual(await pushesTo(tokens[i]), expected, `member ${i}`);
  for (const i of [0, 2, 3, 4, 5]) assert.deepEqual(await pushesTo(tokens[i]), [], `no push for ${i}`);
  // Voting and closing send nothing.
  const sent = await count('net.sent');
  await vote(1, made.id, 0);
  await vote(6, made.id, 1);
  await vote(6, made.id, null);
  await closePoll(0, made.id);
  assert.equal(await count('net.sent'), sent);
  // A long question is cut short in the notification.
  const long = await poll(0, grp, { question: 'q'.repeat(120) });
  assert.equal((await pushesTo(tokens[1])).at(-1).body, `QA 0: 📊 Poll: ${'q'.repeat(110)}`);
  assert.equal(long.poll_question.length, 120);
  // Other messages still read as before.
  await message(grp, 0, { body: 'hello' });
  assert.equal((await pushesTo(tokens[1])).at(-1).body, 'QA 0: hello');
  await message(grp, 0, { kind: 'dare', body: 'Do ten jumps' });
  assert.equal((await pushesTo(tokens[1])).at(-1).body, 'QA 0: 🎯 Dared the group: Do ten jumps');
  await message(grp, 0, { kind: 'sticker', sticker: 'heart-eyes', body: '😍' });
  assert.equal((await pushesTo(tokens[1])).at(-1).body, 'QA 0: ✨ Sticker');
  // A poll by someone else reaches the poster of the first one (and not the new poster).
  await poll(6, grp, { question: 'Movie?' });
  assert.equal((await pushesTo(tokens[0])).at(-1).body, 'QA 6: 📊 Poll: Movie?');
  assert.equal((await pushesTo(tokens[6])).at(-1).body, 'QA 0: ✨ Sticker', 'nothing for their own poll');
});

test('Live updates: the message table is live (the totals go with it), the votes table is not', async () => {
  const published = (await db.query("select tablename from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename in ('group_messages', 'group_poll_votes')")).rows.map((r) => r.tablename);
  assert.deepEqual(published, ['group_messages']);
  assert.match(await migrationSql(MIGRATION), /not added to supabase_realtime \(it is NOT live\), on purpose/);
});

test('The Chat list shows the poll\'s first line, on every app version', async () => {
  const grp = await makeGroup([1]);
  await poll(0, grp);
  const row = (await rpc(1, 'select last_body from my_group_chats() where group_id = $1', [grp])).rows[0];
  assert.ok(row.last_body.startsWith(`📊 Poll: ${WHERE}\n`), row.last_body);
  assert.equal(row.last_body.split('\n')[0], `📊 Poll: ${WHERE}`);
});

test('A poll is reported like any group message: by a member, about the poster; an outsider is refused', async () => {
  const grp = await makeGroup([1, 2]);
  const made = await poll(1, grp);
  await rpc(2, "insert into reports(reporter_id, reported_user_id, content_type, content_id, reason) values($1, $1, 'group_message', $2, 'bullying')", [users[2], made.id]);
  assert.deepEqual((await db.query('select reporter_id, reported_user_id, content_type from reports where content_id = $1', [made.id])).rows,
    [{ reporter_id: users[2], reported_user_id: users[1], content_type: 'group_message' }]);
  // The words are on the reported row for the owner to read.
  assert.equal((await stored(made.id)).body, OLD_APP_TEXT);
  assert.match(await outcome(rpc(5, "insert into reports(reporter_id, reported_user_id, content_type, content_id, reason) values($1, $1, 'group_message', $2, 'other')", [users[5], made.id])),
    /That message is gone/);
});
