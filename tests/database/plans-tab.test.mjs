// Plans tab 📋 (supabase/migrations/20270214000000_plans_tab.sql): "I'm down" for 3 hours (set_down), a plan for
// all friends with an optional place that stays 3 hours after its start (make_plan), a plan for picked friends
// saved as a pull up (invite_to_plan), new notification words, and five extra "Real friends only" rules that can
// only hide rows. The older calls (set_down_now, post_plan, send_pull_up) must behave exactly as before.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users.
// Nothing here talks to a live project.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import {
  applyMigrationFile, asUser, createLocalDatabase, friend, initializeDatabase, remainingMigrations, seedUsers,
} from './local-db.mjs';

const MIGRATION = '20270214000000_plans_tab.sql';
const DOWN_NOW = '20270104000000_down_now.sql';
const PULL_UP = '20270105000000_pull_up.sql';
const PLANS = '20270106000000_plans.sql';
const TABLES = ['down_now', 'plans', 'plan_joins', 'pull_ups', 'pull_up_invitees'];

const LOGIN_CHANGED = 'Your login has changed - please try again';
const LOG_IN = 'Please log in again';
const DOWN_NOT_AVAILABLE = 'Down now isn\'t available on your account right now.';
const DOWN_LIMIT = 'You\'ve turned on Down now a lot this hour – try again a bit later.';
const PLANS_NOT_AVAILABLE = 'Plans aren\'t available on your account right now.';
const NOTE_MESSAGE = 'Write a short plan (up to 100 characters).';
const PLACE_LONG = 'Write a shorter place (up to 60 characters).';
const PLACE_ADDRESS = 'Name a spot, not an address.';
const TIME_PASSED = 'That time has already passed – pick a new time.';
const TIME_FAR = 'Pick a time in the next 24 hours.';
const THREE_UP = 'You have 3 plans up already – delete one first.';
const PLANS_LIMIT = 'You\'ve posted a lot of plans today – try again tomorrow.';
const PICK_ONE = 'Pick at least one friend.';
const TWELVE = 'You can invite up to 12 friends at a time.';
const NOBODY = 'None of the friends you picked can get a plan from you right now.';
const INVITES_LIMIT = 'You\'ve invited friends to a lot of plans today – try again tomorrow.';
const PEOPLE_LIMIT = 'You\'ve invited a lot of people today – try again tomorrow.';
const TRY_AGAIN = 'Something went wrong – please try again.';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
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
const blockRow = (i, j) => db.query('insert into blocks(blocker_id, blocked_id) values($1, $2)', [users[i], users[j]]);
const ban = (i) => db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [users[i]]);
const unban = (i) => db.query('update auth.users set banned_until = null where id = $1', [users[i]]);
const birthday = (i, years) => rpc(i, 'select set_birthday((current_date - make_interval(years => $1))::date)', [years]);
const who = (list) => list.map((f) => (typeof f === 'number' ? users[f] : f));

// The new app's three calls, as the app makes them. `starts` is an SQL expression (the tests' own text).
const down = async (i, on, expected = users[i]) =>
  (await rpc(i, 'select set_down($1, $2) as until', [on, expected])).rows[0].until;
async function make(i, { id = randomUUID(), note = '🍔 Food', place = '', starts = 'null', expected = users[i] } = {}) {
  const { rows: [r] } = await rpc(i, `select make_plan($1, $2, $3, ${starts}, $4) as e`, [id, note, place, expected]);
  return { id, expires: r.e };
}
async function invite(i, friends, { id = randomUUID(), note = '🍔 Food', place = '', starts = 'null', expected = users[i] } = {}) {
  const { rows: [r] } = await rpc(i, `select invite_to_plan($1, $2::uuid[], $3, $4, ${starts}, $5) as n`,
    [id, friends === null ? null : who(friends), note, place, expected]);
  return { id, n: r.n };
}
// The calls phones on the older app make.
const oldDown = async (i, on) => (await rpc(i, 'select set_down_now($1, $2) as until', [on, users[i]])).rows[0].until;
async function oldPost(i, { id = randomUUID(), note = 'Gym at 6', starts = 'null' } = {}) {
  const { rows: [r] } = await rpc(i, `select post_plan($1, $2, ${starts}, $3) as e`, [id, note, users[i]]);
  return { id, expires: r.e };
}
async function oldSend(i, friends, { id = randomUUID(), note = 'Movie night 🍿', place = 'My place', starts = "now() + interval '1 hour'" } = {}) {
  const { rows: [r] } = await rpc(i, `select send_pull_up($1, $2::uuid[], $3, $4, ${starts}, $5) as n`, [id, who(friends), note, place, users[i]]);
  return { id, n: r.n };
}
const join = async (i, id, joining = true) => (await rpc(i, 'select join_plan($1, $2, $3) as j', [id, joining, users[i]])).rows[0].j;
const answer = async (i, id, coming) => (await rpc(i, 'select answer_pull_up($1, $2, $3) as a', [id, coming, users[i]])).rows[0].a;

// Everything person i's app can read from the five tables (only what the rules let them see).
async function sees(i) {
  const ids = async (sql) => (await rpc(i, sql)).rows.map((r) => r.v);
  return {
    down: await ids('select user_id as v from down_now order by 1'),
    plans: await ids('select id as v from plans order by 1'),
    places: await ids("select place as v from plans where place <> '' union all select place from pull_ups where place <> '' order by 1"),
    joins: await ids('select user_id as v from plan_joins order by 1'),
    invites: await ids('select id as v from pull_ups order by 1'),
    invited: await ids('select user_id as v from pull_up_invitees order by 1'),
  };
}
const NOTHING = { down: [], plans: [], places: [], joins: [], invites: [], invited: [] };
// Pretends the clock moved on: moves a row back by some minutes (all its times, so its checks still hold).
const downBack = (i, minutes) => db.query(
  'update down_now set started_at = started_at - make_interval(mins => $2), until = until - make_interval(mins => $2) where user_id = $1', [users[i], minutes]);
const planBack = (id, minutes) => db.query(`update plans set created_at = created_at - make_interval(mins => $2),
  starts_at = starts_at - make_interval(mins => $2), expires_at = expires_at - make_interval(mins => $2) where id = $1`, [id, minutes]);
const inviteBack = (id, minutes) => db.query(`update pull_ups set created_at = created_at - make_interval(mins => $2),
  starts_at = starts_at - make_interval(mins => $2), ends_at = ends_at - make_interval(mins => $2) where id = $1`, [id, minutes]);

// A phone for person i (one that can open plans), with its clock `offset` minutes from UTC (null: not saved).
async function phone(i, offset = null, canPlans = true) {
  const token = `ExponentPushToken[qa-plans-tab-${i}]`;
  await db.query(`insert into push_tokens(token, user_id, platform, utc_offset_minutes, can_plans) values($1, $2, 'ios', $3, $4)
    on conflict (token) do update set user_id = excluded.user_id, utc_offset_minutes = excluded.utc_offset_minutes,
      can_plans = excluded.can_plans`, [token, users[i], offset, canPlans]);
  return token;
}
// Every notification that was queued, in order (whatever kind it is).
const pushes = async () => (await db.query(`select e->>'to' as to, e->>'title' as title, e->>'body' as body, e->'data' as data
  from net.sent s, jsonb_array_elements(s.body) e order by s.id, e->>'to'`)).rows;
const pushesTo = async (token) => (await pushes()).filter((p) => p.to === token).map(({ title, body, data }) => ({ title, body, data }));
const quiet = () => db.exec('truncate net.sent restart identity;');
const setting = (i, column, on) => db.query(`insert into notification_prefs(user_id, ${column}) values($1, $2)
  on conflict (user_id) do update set ${column} = excluded.${column}`, [users[i], on]);
const mute = (i, j) => db.query(`insert into friend_settings(user_id, friend_id, mute_messages) values($1, $2, true)
  on conflict (user_id, friend_id) do update set mute_messages = true`, [users[i], users[j]]);

// The cast for the "who sees what" checks. Person 0 makes everything.
//   1 friend (invited, says "I'm in" to both) · 2 stranger · 3 friend that 0 blocked · 4 friend who blocked 0
//   5 friend who gets banned · 6 friend who is NOT invited to the picked-friends plan
// Returns the ids of the all-friends plan and the picked-friends plan.
async function world() {
  for (const i of [1, 3, 4, 5, 6]) await befriend(0, i);
  await down(0, true);
  const plan = await make(0, { place: 'canary_plan_place' });
  const picked = await invite(0, [1, 3, 4, 5], { place: 'canary_invite_place' });
  assert.equal(picked.n, 4);
  await join(1, plan.id);
  await join(5, plan.id);
  await answer(1, picked.id, true);
  await answer(5, picked.id, true);
  await blockRow(0, 3);
  await blockRow(4, 0);
  await ban(5);
  return { plan: plan.id, picked: picked.id };
}
async function checkWorld({ plan, picked }, label) {
  // The friend sees everything they should: the plan with its place, their own "I'm in", the invite, themselves on
  // the guest list. (The other guests are not their friends, so those names stay hidden; the banned one's too.)
  assert.deepEqual(await sees(1), {
    down: [users[0]], plans: [plan], places: ['canary_invite_place', 'canary_plan_place'], joins: [users[1]], invites: [picked], invited: [users[1]],
  }, `${label}: the friend`);
  // The maker sees their own, and the people in it who are still real friends (not the blocked or banned ones).
  assert.deepEqual(await sees(0), {
    down: [users[0]], plans: [plan], places: ['canary_invite_place', 'canary_plan_place'], joins: [users[1]], invites: [picked], invited: [users[1]],
  }, `${label}: the maker`);
  for (const [i, name] of [[2, 'a stranger'], [3, 'a friend the maker blocked'], [4, 'a friend who blocked the maker'], [5, 'a banned friend']]) {
    assert.deepEqual(await sees(i), NOTHING, `${label}: ${name} sees nothing`);
  }
  // The friend who was not invited sees the all-friends plan and "down", and NOTHING of the picked-friends plan.
  assert.deepEqual(await sees(6), {
    down: [users[0]], plans: [plan], places: ['canary_plan_place'], joins: [], invites: [], invited: [],
  }, `${label}: the friend who was not invited`);
  // Visitors (not logged in) can't even ask.
  for (const table of TABLES) {
    assert.equal((await failure(visitor(`select * from ${table}`)))?.code, '42501', `${label}: visitor ${table}`);
  }
}

// ---------------------------------------------------------------------------
// 1. Who sees what
// ---------------------------------------------------------------------------
test('A friend sees the plan, the place, who is in, "down" and the invite – a stranger, a blocked person (both ways) and a banned friend see nothing; a friend who was not invited sees nothing of the picked-friends plan', async () => {
  await checkWorld(await world(), 'first');
});

test('A banned maker: friends see nothing of theirs any more (plan, place, who is in, "down", invite, guest list)', async () => {
  for (const i of [1, 6]) await befriend(0, i);
  await befriend(1, 6);
  await down(0, true);
  const plan = await make(0, { place: 'canary_plan_place' });
  const picked = await invite(0, [1, 6], { place: 'canary_invite_place' });
  await join(1, plan.id);
  await join(6, plan.id);
  await answer(6, picked.id, true);
  // Before the ban, friend 1 sees it all (and friend 6, who is their friend too).
  assert.deepEqual(await sees(1), {
    down: [users[0]], plans: [plan.id], places: ['canary_invite_place', 'canary_plan_place'], joins: [users[1], users[6]].sort(),
    invites: [picked.id], invited: [users[1], users[6]].sort(),
  });
  await ban(0);
  assert.deepEqual(await sees(1), NOTHING);
  assert.deepEqual(await sees(6), NOTHING);
  // Nobody can join or answer it either (the same words as "gone").
  assert.equal(await outcome(join(1, plan.id, true)), 'This plan is over or was deleted.');
  assert.equal(await outcome(answer(1, picked.id, true)), 'This pull up has ended or was called off.');
});

test('A banned viewer is stopped by the new rules, not by luck: without them the old rules still show the rows', async () => {
  await befriend(0, 5);
  await down(0, true);
  const plan = await make(0, { place: 'canary_plan_place' });
  const picked = await invite(0, [5]);
  await join(5, plan.id);
  await ban(5);
  assert.deepEqual(await sees(5), NOTHING);
  // Take the five new rules away for a moment: the banned friend sees everything again.
  for (const table of TABLES) await db.exec(`drop policy "Real friends only" on public.${table};`);
  try {
    assert.deepEqual(await sees(5), {
      down: [users[0]], plans: [plan.id], places: ['canary_plan_place'], joins: [users[5]], invites: [picked.id], invited: [users[5]],
    });
  } finally {
    await applyMigrationFile(db, MIGRATION);
  }
  assert.deepEqual(await sees(5), NOTHING);
  // A banned person can't make, invite, turn on, join or say yes either – but can always leave and turn off.
  assert.equal(await outcome(make(5)), PLANS_NOT_AVAILABLE);
  assert.equal(await outcome(invite(5, [0])), PLANS_NOT_AVAILABLE);
  assert.equal(await outcome(down(5, true)), DOWN_NOT_AVAILABLE);
  assert.equal(await down(5, false), null);
  assert.equal(await join(5, plan.id, false), false);
  assert.equal(await outcome(join(5, plan.id, true)), PLANS_NOT_AVAILABLE);
  assert.equal(await outcome(answer(5, picked.id, true)), 'Pull ups aren\'t available on your account right now.');
  // Unbanned: back to normal.
  await unban(5);
  assert.deepEqual((await sees(5)).plans, [plan.id]);
});

test('Both ways: an older one-tap add an under-18 never said yes to hides "down" and plans in BOTH directions', async () => {
  await birthday(0, 30);
  await birthday(1, 14);
  await befriend(0, 1);
  await db.query('insert into private.live_unconfirmed_friends(teen, other) values($1, $2)', [users[1], users[0]]);
  await down(0, true);
  await down(1, true);
  const adults = await make(0);
  const teens = await make(1);
  assert.deepEqual(await sees(0), { ...NOTHING, down: [users[0]], plans: [adults.id] }, 'the adult sees only their own');
  assert.deepEqual(await sees(1), { ...NOTHING, down: [users[1]], plans: [teens.id] }, 'the teen sees only their own');
  assert.equal(await outcome(invite(0, [1])), NOBODY);
  assert.equal(await outcome(invite(1, [0])), NOBODY);
  // Once the teen says yes (the row is taken off the list), both see each other.
  await db.query('delete from private.live_unconfirmed_friends');
  assert.deepEqual((await sees(0)).down, [users[0], users[1]].sort());
  assert.deepEqual((await sees(1)).plans, [adults.id, teens.id].sort());
});

test('Friends of any age see each other (no age rule), and blocking or unfriending hides everything at once', async () => {
  await birthday(0, 15);
  await birthday(1, 40);
  await befriend(0, 1);
  await down(0, true);
  const plan = await make(0, { place: 'The mall' });
  const picked = await invite(0, [1]);
  assert.deepEqual(await sees(1), { down: [users[0]], plans: [plan.id], places: ['The mall'], joins: [], invites: [picked.id], invited: [users[1]] });
  // A real block (the app's own call) removes the friendship too.
  await rpc(1, 'select block_user($1)', [users[0]]);
  assert.deepEqual(await sees(1), NOTHING);
  assert.deepEqual(await sees(0), { down: [users[0]], plans: [plan.id], places: ['The mall'], joins: [], invites: [picked.id], invited: [] });
});

test('The five new rules survive running the three first files again', async () => {
  const ids = await world();
  for (const name of [DOWN_NOW, PULL_UP, PLANS]) await applyMigrationFile(db, name);
  const policies = (await db.query(`select tablename, policyname, permissive, cmd from pg_policies
    where schemaname = 'public' and tablename = any($1) order by 1, 2`, [TABLES])).rows;
  assert.deepEqual(policies, [
    { tablename: 'down_now', policyname: 'Friends can see who is down now', permissive: 'PERMISSIVE', cmd: 'SELECT' },
    { tablename: 'down_now', policyname: 'Real friends only', permissive: 'RESTRICTIVE', cmd: 'SELECT' },
    { tablename: 'plan_joins', policyname: 'Friends can see who is in', permissive: 'PERMISSIVE', cmd: 'SELECT' },
    { tablename: 'plan_joins', policyname: 'Real friends only', permissive: 'RESTRICTIVE', cmd: 'SELECT' },
    { tablename: 'plans', policyname: 'Friends can see plans', permissive: 'PERMISSIVE', cmd: 'SELECT' },
    { tablename: 'plans', policyname: 'Real friends only', permissive: 'RESTRICTIVE', cmd: 'SELECT' },
    { tablename: 'pull_up_invitees', policyname: 'Real friends only', permissive: 'RESTRICTIVE', cmd: 'SELECT' },
    { tablename: 'pull_up_invitees', policyname: 'Sender and invited friends can see who is invited', permissive: 'PERMISSIVE', cmd: 'SELECT' },
    { tablename: 'pull_ups', policyname: 'Real friends only', permissive: 'RESTRICTIVE', cmd: 'SELECT' },
    { tablename: 'pull_ups', policyname: 'Sender and invited friends can see a pull up', permissive: 'PERMISSIVE', cmd: 'SELECT' },
  ]);
  // The same people see the same things as before the three files were run again.
  await checkWorld(ids, 'after the three first files');
  // And everything still works with the old files' functions on top: old calls, new calls, both shapes.
  await befriend(7, 8);
  assert.ok((await oldDown(7, true)) instanceof Date);
  assert.ok((await down(8, true)) instanceof Date);
  await oldPost(7, { starts: "now() + interval '1 hour'" });
  await make(7, { place: 'The mall' });
  assert.equal((await oldSend(7, [8])).n, 1);
  assert.equal((await invite(7, [8])).n, 1);
  // Put this file back on top, as a real deploy would leave it.
  await applyMigrationFile(db, MIGRATION);
  await checkWorld(ids, 'after this file again');
});

// What the three first files' headers promise (their note of 18 Dec 2026). Running them again is safe: the rules,
// the checks, the 3 hours and the place all stay. Only two small things go back to the older text until this
// file is run again: the words of the "is in" notification (Pull up and Plans files), and the place in the
// server's copy of a reported plan (Plans file). The Down now file takes nothing back.
test('Running the three first files again takes back only the "is in" words and the place in a plan report – until this file is run again', async () => {
  for (const i of [1, 2]) await befriend(0, i);
  const makers = await phone(0);
  const isIn = async () => {
    await db.exec('truncate private.plan_join_pushes, private.pull_up_coming_pushes;');
    const plan = await make(0, { note: '🍔 Food', place: 'The mall' });
    const picked = await invite(0, [1, 2], { note: 'Study 📚' });
    await quiet();
    await join(1, plan.id);
    await answer(1, picked.id, true);
    const words = (await pushesTo(makers)).map(({ title, body }) => `${title} / ${body}`);
    await rpc(2, 'select report_plan($1, $2, $3)', [plan.id, 'other', users[2]]);
    const { details } = await one('select details from reports where details like $1', [`Plan ${plan.id}: %`]);
    await db.exec('delete from plans; delete from pull_ups; delete from private.plan_post_log; delete from private.pull_up_send_log;');
    return { words, details };
  };
  const NEW_WORDS = ['🙌 Your plan / QA 1 is in for 🍔 Food', '🙌 Your plan / QA 1 is in for Study 📚'];
  const before = await isIn();
  assert.deepEqual(before.words, NEW_WORDS);
  assert.match(before.details, / · place: The mall · /);

  // The Down now file alone: nothing at all goes back.
  await applyMigrationFile(db, DOWN_NOW);
  const { rows: [d] } = await rpc(0, "select set_down(true, $1) as until, now() + interval '3 hours' as expected", [users[0]]);
  assert.equal(d.until.getTime(), d.expected.getTime(), '"I\'m down" is still 3 hours');
  await down(0, false);
  assert.deepEqual((await isIn()).words, NEW_WORDS);

  // The Pull up file: only its "is in" words go back.
  await applyMigrationFile(db, PULL_UP);
  let now = await isIn();
  assert.equal(now.words.length, 2);
  assert.equal(now.words[0], NEW_WORDS[0], 'the Plans words are untouched by the Pull up file');
  assert.notEqual(now.words[1], NEW_WORDS[1], 'the Pull up file has its older words');
  assert.match(now.details, / · place: The mall · /);

  // The Plans file: its "is in" words and the place in a report go back.
  await applyMigrationFile(db, PLANS);
  now = await isIn();
  assert.equal(now.words.length, 2);
  assert.notEqual(now.words[0], NEW_WORDS[0], 'the Plans file has its older words');
  assert.doesNotMatch(now.details, /place:/, 'the older report text has no place');
  assert.match(now.details, /^Plan [0-9a-f-]+: 🍔 Food · /);

  // Everything else stayed: the checks take the new shapes, the address check runs, the 3 hours hold, and the
  // five "Real friends only" rules are there.
  assert.equal(await outcome(make(0, { place: '12 Oak Street' })), PLACE_ADDRESS);
  assert.equal(await outcome(invite(0, [1], { place: 'Apt. 4' })), PLACE_ADDRESS);
  const kept = await make(0, { place: 'The mall' });
  const row = await one("select place, expires_at = starts_at + interval '3 hours' as three from plans where id = $1", [kept.id]);
  assert.deepEqual(row, { place: 'The mall', three: true });
  const picked = await invite(0, [1], { place: '' });
  assert.equal((await one("select ends_at = starts_at + interval '3 hours' as three from pull_ups where id = $1", [picked.id])).three, true);
  assert.equal(await count("pg_policies where schemaname = 'public' and policyname = 'Real friends only' and permissive = 'RESTRICTIVE'"), 5);
  await db.exec('delete from plans; delete from pull_ups; delete from private.plan_post_log; delete from private.pull_up_send_log;');

  // This file again: the words and the place are back.
  await applyMigrationFile(db, MIGRATION);
  const after = await isIn();
  assert.deepEqual(after.words, NEW_WORDS);
  assert.match(after.details, / · place: The mall · /);
});

// ---------------------------------------------------------------------------
// 2. The 3-hour rules (the new app's calls)
// ---------------------------------------------------------------------------
test('"I\'m down" lasts exactly 3 hours, needs no location, keeps the same end when tapped again, and is gone for friends after 3 hours', async () => {
  await befriend(0, 1);
  // The switch never reads a location: the word isn't in it at all, and this person has no spot saved.
  assert.equal((await one("select prosrc ~* 'location|latitude|longitude' as reads from pg_proc where oid = 'public.set_down(boolean,uuid)'::regprocedure")).reads, false);
  assert.equal(await count('locations where user_id = $1', [users[0]]), 0);
  const { rows: [r] } = await rpc(0, "select set_down(true, $1) as until, now() + interval '3 hours' as expected", [users[0]]);
  assert.equal(r.until.getTime(), r.expected.getTime());
  assert.deepEqual((await db.query("select user_id, until - started_at = interval '3 hours' as three_hours from down_now")).rows,
    [{ user_id: users[0], three_hours: true }]);
  // Tapping it again: the same end time, the same row.
  await downBack(0, 30);
  const row = await one('select id, until from down_now');
  assert.equal((await down(0, true)).getTime(), row.until.getTime());
  assert.equal((await one('select id from down_now')).id, row.id);
  // 2 hours 59 minutes in: the friend still sees it. Just after 3 hours: gone, even before the tidy-up.
  await downBack(0, 149);
  assert.deepEqual((await sees(1)).down, [users[0]]);
  await downBack(0, 2);
  assert.deepEqual((await sees(1)).down, []);
  assert.deepEqual((await sees(0)).down, []);
  assert.equal(await count('down_now'), 1, 'the row is still stored until the tidy-up');
  // Turning it on again starts a fresh 3 hours. Off deletes it and returns nothing.
  const again = await rpc(0, "select set_down(true, $1) as until, now() + interval '3 hours' as expected", [users[0]]);
  assert.equal(again.rows[0].until.getTime(), again.rows[0].expected.getTime());
  assert.equal(await down(0, false), null);
  assert.equal(await count('down_now'), 0);
  // Even the owner in the dashboard can't save one that lasts longer than 3 hours.
  assert.match(await outcome(db.query("insert into down_now(user_id, until) values($1, now() + interval '181 minutes')", [users[0]])), /down_now_three_hours/);
  assert.match(await outcome(db.query('insert into down_now(user_id, until) values($1, now())', [users[0]])), /down_now_three_hours/);
});

test('"I\'m down": the wrong account, logged out and visitors are refused; 10 turn-ons an hour, counted together with the older call', async () => {
  assert.equal(await outcome(down(0, true, users[1])), LOGIN_CHANGED);
  assert.equal(await outcome(down(0, false, users[1])), LOGIN_CHANGED);
  assert.equal(await outcome(down(0, true, null)), LOGIN_CHANGED);
  assert.equal(await outcome(loggedOut('select set_down(true, $1)', [users[0]])), LOG_IN);
  assert.equal((await failure(visitor('select set_down(true, $1)', [users[0]])))?.code, '42501');
  assert.equal(await count('down_now'), 0);
  // 5 with the older call and 5 with the new one make 10; the 11th is refused either way.
  for (let n = 0; n < 5; n += 1) { await oldDown(0, true); await oldDown(0, false); }
  for (let n = 0; n < 5; n += 1) { await down(0, true); await down(0, false); }
  assert.equal(await outcome(down(0, true)), DOWN_LIMIT);
  assert.equal(await outcome(oldDown(0, true)), DOWN_LIMIT);
  assert.equal(await down(0, false), null, 'off always works');
  // An hour later it works again.
  await db.query("update private.down_now_turn_ons set since = since - interval '61 minutes'");
  assert.ok((await down(0, true)) instanceof Date);
});

test('A plan for all friends: starts now when no time is given, stays until 3 hours after its start, and the server sets the times', async () => {
  await befriend(0, 1);
  const id = randomUUID();
  const { rows: [r] } = await rpc(0, "select make_plan($1, '  🍔   Food ', '  The   mall ', null, $2) as e, now() + interval '3 hours' as expected", [id, users[0]]);
  assert.equal(r.e.getTime(), r.expected.getTime());
  const row = await one(`select user_id, note, place, starts_at = created_at as starts_now, expires_at = starts_at + interval '3 hours' as three_hours,
    joined_count from plans where id = $1`, [id]);
  assert.deepEqual(row, { user_id: users[0], note: '🍔 Food', place: 'The mall', starts_now: true, three_hours: true, joined_count: 0 });
  // A time later today: it disappears 3 hours after THAT time.
  const later = randomUUID();
  const { rows: [l] } = await rpc(0, "select make_plan($1, 'Gym', '', now() + interval '2 hours', $2) as e, now() + interval '5 hours' as expected", [later, users[0]]);
  assert.equal(l.e.getTime(), l.expected.getTime());
  assert.deepEqual(await one("select place, starts_at = created_at + interval '2 hours' as in_two, expires_at = starts_at + interval '3 hours' as three_hours from plans where id = $1", [later]),
    { place: '', in_two: true, three_hours: true });
  // The friend sees it before it starts, while it is on, and until 3 hours after the start – then it is gone.
  assert.deepEqual((await sees(1)).plans, [id, later].sort());
  await planBack(later, 120 + 179);
  assert.ok((await sees(1)).plans.includes(later), '2 h 59 min after the start it is still there');
  assert.equal(await join(1, later), true, 'and can still be joined');
  await planBack(later, 2);
  assert.ok(!(await sees(1)).plans.includes(later), 'just after 3 hours it is gone for the friend');
  assert.ok(!(await sees(0)).plans.includes(later), 'and for the maker');
  assert.equal(await outcome(join(1, later, true)), 'This plan is over or was deleted.');
  assert.equal(await count('plans where id = $1', [later]), 1, 'the row is still stored until the tidy-up');
});

test('A plan for all friends: "now" is anything from 5 minutes ago to 5 minutes ahead; older or more than 24 hours ahead is refused', async () => {
  const startsNow = async (starts) => {
    const { id } = await make(0, { starts });
    const r = await one('select starts_at = created_at as now from plans where id = $1', [id]);
    await db.query('delete from plans where id = $1', [id]);
    return r.now;
  };
  assert.equal(await startsNow('null'), true);
  assert.equal(await startsNow('now()'), true);
  assert.equal(await startsNow("now() - interval '4 minutes'"), true);
  assert.equal(await startsNow("now() + interval '4 minutes'"), true);
  assert.equal(await startsNow("now() + interval '6 minutes'"), false);
  assert.equal(await startsNow("now() + interval '24 hours'"), false);
  assert.equal(await outcome(make(0, { starts: "now() - interval '6 minutes'" })), TIME_PASSED);
  assert.equal(await outcome(make(0, { starts: "now() + interval '24 hours 1 minute'" })), TIME_FAR);
  assert.equal(await count('plans'), 0);
});

test('A plan for all friends: the note is needed, the same plan sent again changes nothing, and the wrong account, logged out and visitors are refused', async () => {
  for (const note of ['', '   ', 'x'.repeat(101), 'x'.repeat(2001)]) {
    assert.equal(await outcome(make(0, { note })), NOTE_MESSAGE, JSON.stringify(note.slice(0, 5)));
  }
  assert.equal(await outcome(make(0, { place: 'x'.repeat(61) })), PLACE_LONG);
  assert.equal(await outcome(make(0, { place: 'x'.repeat(2001) })), PLACE_LONG);
  assert.equal(await outcome(make(0, { expected: users[1] })), LOGIN_CHANGED);
  assert.equal(await outcome(loggedOut("select make_plan($1, 'Hi', '', null, $2)", [randomUUID(), users[0]])), LOG_IN);
  assert.equal((await failure(visitor("select make_plan($1, 'Hi', '', null, $2)", [randomUUID(), users[0]])))?.code, '42501');
  assert.equal(await outcome(rpc(0, "select make_plan(null, 'Hi', '', null, $1)", [users[0]])), TRY_AGAIN);
  assert.equal(await count('plans'), 0);
  assert.equal(await count('private.plan_post_log'), 0, 'a refused plan is never counted');
  // The place may be left out altogether (null): it is saved as empty text.
  const { rows: [r] } = await rpc(0, "select make_plan($1, 'Hi', null, null, $2) as e", [randomUUID(), users[0]]);
  assert.ok(r.e instanceof Date);
  assert.deepEqual((await db.query('select place from plans')).rows, [{ place: '' }]);
  // Sent again after a lost answer: the same end time, nothing new saved or counted.
  const first = await make(0, { place: 'The mall' });
  await planBack(first.id, 10);
  const stored = await one('select expires_at from plans where id = $1', [first.id]);
  assert.equal((await make(0, { id: first.id, note: 'Something else' })).expires.getTime(), stored.expires_at.getTime());
  assert.equal(await count('plans'), 2);
  assert.equal(await count('private.plan_post_log'), 2);
  // Someone else's id is refused.
  assert.equal(await outcome(make(1, { id: first.id })), TRY_AGAIN);
});

test('A plan for all friends: the limits are the older call\'s, counted together – 3 up at once, 10 a day', async () => {
  await oldPost(0);
  await make(0);
  await make(0, { starts: "now() + interval '1 hour'" });
  assert.equal(await outcome(make(0)), THREE_UP);
  assert.equal(await outcome(oldPost(0)), 'You have 3 plans up already – delete one first.');
  assert.equal(await count('private.plan_post_log'), 3, 'the refused ones are not counted');
  // 10 in any 24 hours, whichever call made them (deleting doesn't give one back).
  for (let n = 3; n < 10; n += 1) {
    await db.query('delete from plans where user_id = $1', [users[0]]);
    if (n % 2) await make(0); else await oldPost(0);
  }
  await db.query('delete from plans where user_id = $1', [users[0]]);
  assert.equal(await outcome(make(0)), PLANS_LIMIT);
  assert.equal(await outcome(oldPost(0)), PLANS_LIMIT);
  await db.query("update private.plan_post_log set posted_at = posted_at - interval '25 hours'");
  assert.ok((await make(0)).expires instanceof Date);
});

test('A plan for picked friends: saved as a pull up that ends 3 hours after its start, the place may be empty, and only the picked friends get it', async () => {
  for (const i of [1, 2, 3]) await befriend(0, i);
  const id = randomUUID();
  const { rows: [r] } = await rpc(0, "select invite_to_plan($1, $2::uuid[], ' 🍔  Food ', '', null, $3) as n", [id, who([1, 2, 2, 0, 9]), users[0]]);
  assert.equal(r.n, 2, 'each friend once, never yourself, a stranger is left out quietly');
  assert.deepEqual(await one(`select sender_id, note, place, starts_at = created_at as starts_now, ends_at = starts_at + interval '3 hours' as three_hours,
    invited_count, going_count, cant_count from pull_ups where id = $1`, [id]),
  { sender_id: users[0], note: '🍔 Food', place: '', starts_now: true, three_hours: true, invited_count: 2, going_count: 0, cant_count: 0 });
  assert.deepEqual((await db.query('select user_id, answer from pull_up_invitees where pull_up_id = $1 order by 1', [id])).rows,
    [{ user_id: users[1], answer: 'waiting' }, { user_id: users[2], answer: 'waiting' }]);
  // It is NOT a plan for all friends: nothing is in the plans table, and friend 3 (not picked) sees nothing.
  assert.equal(await count('plans'), 0);
  assert.deepEqual(await sees(3), NOTHING);
  assert.deepEqual((await sees(1)).invites, [id]);
  // "I'm in" and "Can't" are saved for the maker to see.
  assert.equal(await answer(1, id, true), 'going');
  assert.equal(await answer(2, id, false), 'cant');
  assert.deepEqual(await one('select invited_count, going_count, cant_count from pull_ups where id = $1', [id]), { invited_count: 2, going_count: 1, cant_count: 1 });
  // A time later today, with a place.
  const later = await invite(0, [1], { place: 'The mall', starts: "now() + interval '2 hours'" });
  assert.deepEqual(await one("select place, starts_at = created_at + interval '2 hours' as in_two, ends_at = starts_at + interval '3 hours' as three_hours from pull_ups where id = $1", [later.id]),
    { place: 'The mall', in_two: true, three_hours: true });
  // Until 3 hours after the start it is there and can be answered; after that it is gone for everyone.
  await inviteBack(later.id, 120 + 179);
  assert.ok((await sees(1)).invites.includes(later.id));
  assert.equal(await answer(1, later.id, true), 'going');
  await inviteBack(later.id, 2);
  assert.ok(!(await sees(1)).invites.includes(later.id));
  assert.ok(!(await sees(0)).invites.includes(later.id));
  assert.equal(await outcome(answer(1, later.id, false)), 'This pull up has ended or was called off.');
  // Sent again after a lost answer: the same number, nothing new saved or counted.
  assert.equal((await invite(0, [1, 2, 3], { id })).n, 2);
  assert.equal(await count('pull_ups'), 2);
  assert.equal(await count('private.pull_up_send_log'), 2);
  assert.equal(await outcome(invite(1, [0], { id })), TRY_AGAIN);
});

test('A plan for picked friends never turns into a plan for all friends: with nobody who can get it, it is refused and nothing is saved', async () => {
  await befriend(0, 1);
  await befriend(0, 2);
  await blockRow(1, 0);
  await ban(2);
  // 3 is a stranger, 1 blocked the maker, 2 is banned.
  assert.equal(await outcome(invite(0, [1, 2, 3])), NOBODY);
  assert.equal(await outcome(invite(0, [])), PICK_ONE);
  assert.equal(await outcome(invite(0, null)), PICK_ONE);
  assert.equal(await outcome(invite(0, [0])), PICK_ONE);
  for (const i of [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]) await befriend(0, i);
  assert.equal(await outcome(invite(0, [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])), TWELVE);
  assert.equal(await outcome(invite(0, [3], { note: ' ' })), NOTE_MESSAGE);
  assert.equal(await outcome(invite(0, [3], { place: 'x'.repeat(61) })), PLACE_LONG);
  assert.equal(await outcome(invite(0, [3], { starts: "now() - interval '6 minutes'" })), TIME_PASSED);
  assert.equal(await outcome(invite(0, [3], { starts: "now() + interval '25 hours'" })), TIME_FAR);
  assert.equal(await outcome(invite(0, [3], { expected: users[1] })), LOGIN_CHANGED);
  assert.equal(await outcome(loggedOut("select invite_to_plan($1, $2::uuid[], 'Hi', '', null, $3)", [randomUUID(), [users[3]], users[0]])), LOG_IN);
  assert.equal((await failure(visitor("select invite_to_plan($1, $2::uuid[], 'Hi', '', null, $3)", [randomUUID(), [users[3]], users[0]])))?.code, '42501');
  for (const table of ['plans', 'plan_joins', 'pull_ups', 'pull_up_invitees', 'private.pull_up_send_log', 'private.plan_post_log']) {
    assert.equal(await count(table), 0, table);
  }
  // 12 friends is fine.
  assert.equal((await invite(0, [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14])).n, 12);
  assert.equal(await count('plans'), 0);
});

test('A plan for picked friends: the limits are the older call\'s, counted together – 10 a day and 60 people a day', async () => {
  for (const i of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) await befriend(0, i);
  for (let n = 0; n < 5; n += 1) { await oldSend(0, [1]); await invite(0, [1]); }
  assert.equal(await outcome(invite(0, [1])), INVITES_LIMIT);
  assert.equal(await outcome(oldSend(0, [1])), 'You\'ve sent a lot of pull ups today – try again tomorrow.');
  await db.query("update private.pull_up_send_log set sent_at = sent_at - interval '25 hours'");
  const twelve = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  for (let n = 0; n < 5; n += 1) await invite(0, twelve);
  assert.equal(await outcome(invite(0, [1])), PEOPLE_LIMIT);
  assert.equal(await count('private.pull_up_send_log where sent_at > now() - interval \'24 hours\''), 5, 'the refused one is not counted');
});

// ---------------------------------------------------------------------------
// 3. Places that look like an address
// ---------------------------------------------------------------------------
test('A place that looks like a street address or a flat number is refused for both kinds of plan; a spot or a shop is fine', async () => {
  await befriend(0, 1);
  const bad = ['12 Main St', '455 Oak Avenue', '1200 west pine road', 'My house, 7 Elm Street', '12 rue Principale', '8, chemin des Pins',
    'apt 4', 'Apartment #12', 'my place unit 3', 'Suite 200', 'flat 3b', '99 Kings Rd.',
    // Reviewed on 18 Dec: a letter or a comma after the number, up to three words before the street word, and
    // the usual ways to write a flat number.
    '12 Oak Street', '12a Oak Street', '12A Oak Street', '12, Oak Street', '14b, Maple Dr', '12 North Oak Hill Street',
    'Meet at 12 Oak Street', '#12 Oak Street', '12a rue Principale', 'Apt 4', 'Apt. 4', 'apt.4', 'Flat 2b', 'Unit 7', 'my flat, Flat 2b'];
  const fine = ['The mall', '7-Eleven', '24 Hour Fitness', 'school gym', 'Court 2', 'Tim Hortons on Main', 'Main St', 'the park ⛲', 'Room 101', "Sam's", '5 Guys',
    // Reviewed on 18 Dec: a time or a count is not a house number, and ordinary spots with a number stay fine.
    '5 pm Oak Street', '5 PM on Main St', 'Main St at 5 pm', '5pm Main St', '7:30 Oak Street', '10 a.m. Park Place', '2 min from Oak Road',
    '10 minutes from Main Street', '4 people at Park Place', '3 friends Oak Court', 'at 7 on Main St', '2 blocks from Main St',
    '7-Eleven on Main St', 'Room 12', 'Court 3', 'Pier 39', '5 Guys on Main St', 'Studio 54', 'Gate 4', 'Unit gym', 'the flat rock'];
  // Each list has every place once (a doubled one would hide a missing check).
  assert.equal(new Set([...bad, ...fine]).size, bad.length + fine.length);
  for (const place of bad) {
    assert.equal(await outcome(make(0, { place })), PLACE_ADDRESS, `all friends: ${place}`);
    assert.equal(await outcome(invite(0, [1], { place })), PLACE_ADDRESS, `picked friends: ${place}`);
  }
  assert.equal(await count('plans'), 0);
  assert.equal(await count('pull_ups'), 0);
  assert.equal(await count('private.plan_post_log'), 0);
  assert.equal(await count('private.pull_up_send_log'), 0);
  for (const place of fine) {
    const { id } = await make(0, { place });
    assert.equal((await one('select place from plans where id = $1', [id])).place, place);
    await db.query('delete from plans where id = $1', [id]);
    await db.query('delete from private.plan_post_log');
    const picked = await invite(0, [1], { place });
    assert.equal((await one('select place from pull_ups where id = $1', [picked.id])).place, place);
    await db.query('delete from private.pull_up_send_log');
  }
  // The older pull up call was never checked this way and still isn't (it is unchanged).
  assert.equal((await oldSend(0, [1], { place: '12 Main St' })).n, 1);
});

// ---------------------------------------------------------------------------
// 4. The older calls are unchanged
// ---------------------------------------------------------------------------
test('The older calls behave exactly as before: Down now 1 hour, a plan gone at its time (or after 24 hours), a pull up 6 hours with a place', async () => {
  await befriend(0, 1);
  const phone1 = await phone(1, 0);
  await quiet();
  // Down now: 1 hour.
  const { rows: [d] } = await rpc(0, "select set_down_now(true, $1) as until, now() + interval '1 hour' as expected", [users[0]]);
  assert.equal(d.until.getTime(), d.expected.getTime());
  await downBack(0, 61);
  assert.deepEqual((await sees(1)).down, [], 'gone for the friend after 1 hour');
  // A plan with no time: 24 hours. No place.
  const { rows: [untimed] } = await rpc(0, "select post_plan($1, 'Anyone down?', null, $2) as e, now() + interval '24 hours' as expected", [randomUUID(), users[0]]);
  assert.equal(untimed.e.getTime(), untimed.expected.getTime());
  // A plan with a time: gone AT that time (not 3 hours later).
  const timedId = randomUUID();
  const { rows: [timed] } = await rpc(0, "select post_plan($1, 'Gym at 6', now() + interval '1 hour', $2) as e, now() + interval '1 hour' as expected", [timedId, users[0]]);
  assert.equal(timed.e.getTime(), timed.expected.getTime());
  assert.deepEqual(await one('select place, expires_at = starts_at as gone_at_start from plans where id = $1', [timedId]), { place: '', gone_at_start: true });
  await planBack(timedId, 59);
  assert.ok((await sees(1)).plans.includes(timedId));
  await planBack(timedId, 2);
  assert.ok(!(await sees(1)).plans.includes(timedId), 'gone at its start');
  // The older call still wants a time at least 5 minutes ahead, with its own words.
  assert.equal(await outcome(oldPost(0, { starts: "now() + interval '4 minutes'" })), 'That time is too soon or has passed – pick a later one.');
  // Its notification still reads as before.
  assert.deepEqual((await pushesTo(phone1)).map((p) => p.title), ['📋 QA 0 posted a plan', '📋 QA 0 posted a plan']);
  assert.equal((await pushesTo(phone1))[0].body, 'Anyone down?');
  await quiet();
  // A pull up: 6 hours after its start, and a place is needed.
  const sent = await oldSend(0, [1], { starts: 'null' });
  assert.deepEqual(await one("select place, ends_at = starts_at + interval '6 hours' as six_hours from pull_ups where id = $1", [sent.id]), { place: 'My place', six_hours: true });
  assert.equal(await outcome(oldSend(0, [1], { place: '' })), 'Add a place (up to 60 characters).');
  assert.deepEqual(await pushesTo(phone1), [{ title: '📍 QA 0 invited you to pull up', body: 'Movie night 🍿 · My place · right now', data: { type: 'pull_up', pull_up: sent.id } }]);
  await inviteBack(sent.id, 359);
  assert.ok((await sees(1)).invites.includes(sent.id), 'still there 5 h 59 min after its start');
  await inviteBack(sent.id, 2);
  assert.ok(!(await sees(1)).invites.includes(sent.id));
});

test('The tables take both shapes and nothing else, even from the dashboard', async () => {
  const insertPlan = (values) => outcome(db.query(`insert into plans(user_id, note, starts_at, expires_at) values($1, ${values})`, [users[0]]));
  for (const [values, expected] of [
    ["'Hi', null, now() + interval '24 hours'", 'ok'],
    ["'Hi', now() + interval '1 hour', now() + interval '1 hour'", 'ok'],
    ["'Hi', now() + interval '1 hour', now() + interval '4 hours'", 'ok'],
    ["'Hi', now(), now() + interval '3 hours'", 'ok'],
    ["'Hi', null, now() + interval '3 hours'", /plans_end_time/],
    ["'Hi', null, now() + interval '25 hours'", /plans_end_time/],
    ["'Hi', now() + interval '1 hour', now() + interval '2 hours'", /plans_end_time/],
    ["'Hi', now() + interval '1 hour', now() + interval '7 hours'", /plans_end_time/],
    ["'Hi', now() + interval '25 hours', now() + interval '28 hours'", /plans_start_window/],
    ["'Hi', now() - interval '1 minute', now() - interval '1 minute'", /plans_start_window/],
  ]) {
    const got = await insertPlan(values);
    if (expected === 'ok') assert.equal(got, 'ok', values); else assert.match(got, expected, values);
  }
  assert.match(await outcome(db.query(`insert into plans(user_id, note, place, expires_at) values($1, 'Hi', $2, now() + interval '24 hours')`, [users[0], 'x'.repeat(61)])), /plans_place_length/);
  assert.match(await outcome(db.query("insert into plans(user_id, note, place, expires_at) values($1, 'Hi', null, now() + interval '24 hours')", [users[0]])), /null value/);
  const insertInvite = (values) => outcome(db.query(`insert into pull_ups(sender_id, note, place, starts_at, ends_at) values($1, ${values})`, [users[0]]));
  for (const [values, expected] of [
    ["'Hi', 'Here', now(), now() + interval '6 hours'", 'ok'],
    ["'Hi', '', now(), now() + interval '3 hours'", 'ok'],
    ["'Hi', 'Here', now(), now() + interval '7 hours'", /pull_ups_end_time/],
    ["'Hi', 'Here', now(), now() + interval '4 hours'", /pull_ups_end_time/],
    ["'Hi', 'Here', now() + interval '1 hour', now() + interval '1 hour'", /pull_ups_end_time/],
    [`'Hi', '${'x'.repeat(61)}', now(), now() + interval '3 hours'`, /pull_ups_place_length/],
    ["'Hi', null, now(), now() + interval '3 hours'", /null value/],
    ["'Hi', 'Here', now() + interval '4 days', now() + interval '4 days 3 hours'", /pull_ups_start_window/],
  ]) {
    const got = await insertInvite(values);
    if (expected === 'ok') assert.equal(got, 'ok', values); else assert.match(got, expected, values);
  }
  // App users still can't write any of the five tables themselves.
  for (const [sql, args] of [
    ["insert into down_now(user_id, until) values($1, now() + interval '3 hours')", [users[0]]],
    ["insert into plans(user_id, note, place, expires_at) values($1, 'Hi', 'The mall', now() + interval '24 hours')", [users[0]]],
    ["update plans set place = 'Somewhere'", []],
    ['delete from plans', []],
    ["insert into pull_ups(sender_id, note, place, starts_at, ends_at) values($1, 'Hi', '', now(), now() + interval '3 hours')", [users[0]]],
    ['delete from pull_ups', []],
  ]) {
    assert.equal((await failure(rpc(0, sql, args)))?.code, '42501', sql);
  }
});

// ---------------------------------------------------------------------------
// 5. Notifications
// ---------------------------------------------------------------------------
test('A plan for all friends tells each real friend once, with the exact words, and opens the plan – nobody else', async () => {
  // 1 friend · 2 stranger · 3 blocked by the maker · 4 blocked the maker · 5 banned · 6 switched "New plans" off
  // 7 muted the maker · 8 a phone that can't open plans · 9 friend with two phones
  for (const i of [1, 3, 4, 5, 6, 7, 8, 9]) await befriend(0, i);
  const tokens = {};
  for (const i of [0, 1, 2, 3, 4, 5, 6, 7, 9]) tokens[i] = await phone(i);
  tokens[8] = await phone(8, null, false);
  await db.query("insert into push_tokens(token, user_id, platform, can_plans) values('ExponentPushToken[qa-second]', $1, 'android', true)", [users[9]]);
  await blockRow(0, 3);
  await blockRow(4, 0);
  await ban(5);
  await setting(6, 'plans', false);
  await mute(7, 0);
  await quiet();
  const { id } = await make(0, { note: '🍔 Food', place: 'canary_place' });
  const expected = { title: '📋 New plan', body: 'QA 0 invited you: 🍔 Food now', data: { type: 'plan', plan: id } };
  assert.deepEqual(await pushes(), [
    { to: tokens[1], ...expected },
    { to: tokens[9], ...expected },
    { to: 'ExponentPushToken[qa-second]', ...expected },
  ].sort((a, b) => (a.to < b.to ? -1 : 1)));
  // The place is never in a notification.
  assert.ok(!(JSON.stringify(await pushes())).includes('canary_place'));
  // Only the first 3 plans in any 24 hours tell friends (the older call's rule, counted together).
  await quiet();
  await oldPost(0);
  await make(0);
  assert.equal((await pushesTo(tokens[1])).length, 2);
  await db.query('delete from plans');
  await quiet();
  await make(0);
  assert.deepEqual(await pushes(), [], 'the 4th plan of the day is posted quietly');
});

test('The time in an invite is in the clock of the person who gets it: "at 7 PM", "at 7:30 PM", "tomorrow at 9 AM", "now" – or "in about 2 hours" without a saved clock', async () => {
  for (const i of [1, 2]) await befriend(0, i);
  // Pick person 1's clock so that it is 12:00 for them right now (to the minute).
  const { base } = await one("select date_trunc('minute', now()) as base");
  const offset = 720 - (base.getUTCHours() * 60 + base.getUTCMinutes());
  const mine = await phone(1, offset);
  const noClock = await phone(2, null);
  const at = (minutes) => `'${new Date(base.getTime() + minutes * 60_000).toISOString()}'::timestamptz`;
  const bodies = async (token) => (await pushesTo(token)).map((p) => p.body);
  await quiet();
  // A plan for all friends.
  await make(0, { starts: at(7 * 60) });
  assert.deepEqual(await bodies(mine), ['QA 0 invited you: 🍔 Food at 7 PM']);
  assert.deepEqual(await bodies(noClock), ['QA 0 invited you: 🍔 Food in about 7 hours']);
  await quiet();
  await make(0, { starts: at(7 * 60 + 30) });
  assert.deepEqual(await bodies(mine), ['QA 0 invited you: 🍔 Food at 7:30 PM']);
  await quiet();
  await make(0, { starts: at(21 * 60) });
  assert.deepEqual(await bodies(mine), ['QA 0 invited you: 🍔 Food tomorrow at 9 AM']);
  // A plan for picked friends: the same words.
  await quiet();
  const picked = await invite(0, [1, 2], { note: 'Study 📚', starts: at(7 * 60) });
  assert.deepEqual(await pushesTo(mine), [{ title: '📋 New plan', body: 'QA 0 invited you: Study 📚 at 7 PM', data: { type: 'pull_up', pull_up: picked.id } }]);
  assert.deepEqual(await bodies(noClock), ['QA 0 invited you: Study 📚 in about 7 hours']);
  await quiet();
  await invite(0, [1, 2], { note: 'Study 📚', starts: at(21 * 60) });
  assert.deepEqual(await bodies(mine), ['QA 0 invited you: Study 📚 tomorrow at 9 AM']);
  await quiet();
  await invite(0, [1, 2], { note: 'Study 📚', starts: "now() + interval '40 minutes'" });
  assert.match((await bodies(noClock))[0], /^QA 0 invited you: Study 📚 in (39|40) min$/);
  await quiet();
  await invite(0, [1, 2], { note: 'Study 📚' });
  assert.deepEqual(await bodies(mine), ['QA 0 invited you: Study 📚 now']);
  assert.deepEqual(await bodies(noClock), ['QA 0 invited you: Study 📚 now']);
  // The clock is the receiver's own: someone 3 hours ahead of person 1 reads 10 PM for the same plan.
  await db.query('delete from plans');
  await db.query('delete from private.plan_post_log');
  await phone(2, offset + 180 > 840 ? offset - 180 : offset + 180);
  await quiet();
  await make(0, { starts: at(7 * 60) });
  assert.deepEqual(await bodies(mine), ['QA 0 invited you: 🍔 Food at 7 PM']);
  assert.deepEqual(await bodies(noClock), [`QA 0 invited you: 🍔 Food at ${offset + 180 > 840 ? '4 PM' : '10 PM'}`]);
});

test('A plan for picked friends tells only the picked friends who can get it, respects their switch and mutes, and opens the invite', async () => {
  // 1 picked · 2 picked, switched "Pull up invites" off · 3 picked, muted the maker · 4 a friend who is NOT picked
  for (const i of [1, 2, 3, 4]) await befriend(0, i);
  const tokens = {};
  for (const i of [0, 1, 2, 3, 4]) tokens[i] = await phone(i);
  await setting(2, 'pull_ups', false);
  await mute(3, 0);
  await quiet();
  const picked = await invite(0, [1, 2, 3], { note: '🍔 Food', place: 'canary_place' });
  assert.equal(picked.n, 3, 'all three are invited, also the two who get no notification');
  assert.deepEqual(await pushes(), [{ to: tokens[1], title: '📋 New plan', body: 'QA 0 invited you: 🍔 Food now', data: { type: 'pull_up', pull_up: picked.id } }]);
  assert.ok(!(JSON.stringify(await pushes())).includes('canary_place'));
});

test('"Is in": the maker reads "QA 1 is in for 🍔 Food" for both kinds of plan – once per friend, nothing for "Can\'t" or for taking it back', async () => {
  for (const i of [1, 2]) await befriend(0, i);
  const makers = await phone(0);
  await phone(1);
  await phone(2);
  const plan = await make(0, { note: '🍔 Food' });
  const picked = await invite(0, [1, 2], { note: 'Study 📚' });
  await quiet();
  assert.equal(await join(1, plan.id), true);
  assert.deepEqual(await pushes(), [{ to: makers, title: '🙌 Your plan', body: 'QA 1 is in for 🍔 Food', data: { type: 'plan', plan: plan.id } }]);
  // Taking it back and joining again never sends again; another friend within 10 minutes doesn't either.
  await join(1, plan.id, false);
  await join(1, plan.id, true);
  await join(2, plan.id, true);
  assert.equal((await pushes()).length, 1);
  await quiet();
  assert.equal(await answer(2, picked.id, false), 'cant');
  assert.deepEqual(await pushes(), [], '"Can\'t" sends nothing');
  assert.equal(await answer(1, picked.id, true), 'going');
  assert.deepEqual(await pushes(), [{ to: makers, title: '🙌 Your plan', body: 'QA 1 is in for Study 📚', data: { type: 'pull_up', pull_up: picked.id } }]);
  await answer(1, picked.id, false);
  await answer(1, picked.id, true);
  await answer(2, picked.id, true);
  assert.equal((await pushes()).length, 1);
  // The same words for a plan and a pull up made with the older calls.
  const oldPlan = await oldPost(0, { note: 'Gym at 6' });
  const oldInvite = await oldSend(0, [1]);
  await quiet();
  await join(1, oldPlan.id);
  await answer(1, oldInvite.id, true);
  assert.deepEqual((await pushes()).map(({ title, body }) => ({ title, body })), [
    { title: '🙌 Your plan', body: 'QA 1 is in for Gym at 6' },
    { title: '🙌 Your plan', body: 'QA 1 is in for Movie night 🍿' },
  ]);
});

test('"I\'m down" never sends a notification – on, on again, or off', async () => {
  for (const i of [1, 2, 3]) await befriend(0, i);
  for (const i of [0, 1, 2, 3]) await phone(i, 0);
  await quiet();
  await down(0, true);
  await down(0, true);
  await down(1, true);
  await down(0, false);
  await down(0, true);
  assert.equal(await count('net.sent'), 0);
  assert.deepEqual(await pushes(), []);
});

test('A report keeps the place: the server\'s copy of a reported plan says where it was', async () => {
  await befriend(0, 1);
  const withPlace = await make(0, { note: '🍔 Food', place: 'The mall' });
  const noPlace = await make(0, { note: 'Gym' });
  await rpc(1, 'select report_plan($1, $2, $3)', [withPlace.id, 'other', users[1]]);
  await rpc(1, 'select report_plan($1, $2, $3)', [noPlace.id, 'other', users[1]]);
  const details = (await db.query('select details from reports order by created_at, id')).rows.map((r) => r.details);
  assert.equal(details.length, 2);
  const [a] = details.filter((d) => d.startsWith(`Plan ${withPlace.id}: `));
  const [b] = details.filter((d) => d.startsWith(`Plan ${noPlace.id}: `));
  assert.match(a, /^Plan [0-9a-f-]+: 🍔 Food · place: The mall · at \d{4}-\d\d-\d\d \d\d:\d\d UTC · posted \d{4}-\d\d-\d\d \d\d:\d\d UTC$/);
  assert.match(b, /^Plan [0-9a-f-]+: Gym · at \d{4}-\d\d-\d\d \d\d:\d\d UTC · posted \d{4}-\d\d-\d\d \d\d:\d\d UTC$/);
});

// ---------------------------------------------------------------------------
// 6. The migration itself
// ---------------------------------------------------------------------------
test('Running the migration twice changes nothing: the rows, the rules, the checks, the functions and who may run them', async () => {
  const ids = await world();
  const snapshot = async () => ({
    down: (await db.query('select * from down_now order by id')).rows,
    plans: (await db.query('select * from plans order by id')).rows,
    joins: (await db.query('select * from plan_joins order by id')).rows,
    invites: (await db.query('select * from pull_ups order by id')).rows,
    invited: (await db.query('select * from pull_up_invitees order by id')).rows,
    policies: (await db.query(`select tablename, policyname, permissive, cmd, roles::text, qual from pg_policies
      where schemaname = 'public' and tablename = any($1) order by 1, 2`, [TABLES])).rows,
    checks: (await db.query(`select conrelid::regclass::text as t, conname, pg_get_constraintdef(oid) as def from pg_constraint
      where contype = 'c' and conrelid = any($1::regclass[]) order by 1, 2`, [TABLES.map((t) => `public.${t}`)])).rows,
    triggers: (await db.query(`select tgrelid::regclass::text as t, tgname from pg_trigger
      where not tgisinternal and tgrelid = any($1::regclass[]) order by 1, 2`, [TABLES.map((t) => `public.${t}`)])).rows,
    functions: (await db.query(`select p.oid::regprocedure::text as fn, md5(p.prosrc) as body, p.prosecdef, p.proconfig, p.proacl::text
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private') order by 1`)).rows,
  });
  const before = await snapshot();
  await applyMigrationFile(db, MIGRATION);
  await applyMigrationFile(db, MIGRATION);
  assert.deepEqual(await snapshot(), before);
  await checkWorld(ids, 'after running it twice more');

  // What it leaves behind, by name.
  assert.deepEqual(before.policies.filter((p) => p.policyname === 'Real friends only').map(({ tablename, permissive, cmd, qual }) => ({ tablename, permissive, cmd, qual })), [
    { tablename: 'down_now', permissive: 'RESTRICTIVE', cmd: 'SELECT', qual: 'private.meet_up_ok(user_id)' },
    { tablename: 'plan_joins', permissive: 'RESTRICTIVE', cmd: 'SELECT', qual: '(private.meet_up_ok(user_id) AND private.meet_up_plan_ok(plan_id))' },
    { tablename: 'plans', permissive: 'RESTRICTIVE', cmd: 'SELECT', qual: 'private.meet_up_ok(user_id)' },
    { tablename: 'pull_up_invitees', permissive: 'RESTRICTIVE', cmd: 'SELECT', qual: '(private.meet_up_ok(user_id) AND private.meet_up_invite_ok(pull_up_id))' },
    { tablename: 'pull_ups', permissive: 'RESTRICTIVE', cmd: 'SELECT', qual: 'private.meet_up_ok(sender_id)' },
  ]);
  // The five rules that were there before are untouched (same names, same text as the three first files).
  assert.deepEqual(before.policies.filter((p) => p.policyname !== 'Real friends only').map(({ tablename, policyname, permissive, roles, qual }) => ({ tablename, policyname, permissive, roles, qual })), [
    { tablename: 'down_now', policyname: 'Friends can see who is down now', permissive: 'PERMISSIVE', roles: '{authenticated}', qual: '((until > now()) AND private.can_see_down_now(user_id))' },
    { tablename: 'plan_joins', policyname: 'Friends can see who is in', permissive: 'PERMISSIVE', roles: '{authenticated}', qual: 'private.can_see_plan_join(plan_id, user_id)' },
    { tablename: 'plans', policyname: 'Friends can see plans', permissive: 'PERMISSIVE', roles: '{authenticated}', qual: '((expires_at > now()) AND private.can_see_plan(user_id))' },
    { tablename: 'pull_up_invitees', policyname: 'Sender and invited friends can see who is invited', permissive: 'PERMISSIVE', roles: '{authenticated}', qual: 'private.can_see_pull_up_invitee(pull_up_id, user_id)' },
    { tablename: 'pull_ups', policyname: 'Sender and invited friends can see a pull up', permissive: 'PERMISSIVE', roles: '{authenticated}', qual: '((ends_at > now()) AND private.can_see_pull_up(id, sender_id))' },
  ]);
  const checkNames = before.checks.map((c) => `${c.t}.${c.conname}`);
  for (const name of ['down_now.down_now_three_hours', 'plans.plans_end_time', 'plans.plans_start_window', 'plans.plans_place_length',
    'pull_ups.pull_ups_end_time', 'pull_ups.pull_ups_place_length', 'pull_ups.pull_ups_start_window']) {
    assert.ok(checkNames.includes(name), name);
  }
  for (const name of ['down_now.down_now_one_hour', 'plans.plans_gone_by', 'plans.plans_time_window', 'pull_ups.pull_ups_six_hours']) {
    assert.ok(!checkNames.includes(name), `${name} made way for the new check`);
  }
  assert.deepEqual(before.triggers.filter((t) => t.t === 'plans').map((t) => t.tgname), ['plan_place_word_filter', 'word_filter']);
  // The column older phones never ask for.
  assert.deepEqual(await one(`select data_type, is_nullable, column_default from information_schema.columns
    where table_schema = 'public' and table_name = 'plans' and column_name = 'place'`), { data_type: 'text', is_nullable: 'NO', column_default: "''::text" });

  // Every function this file adds or changes, and who may run it.
  const mine = [
    ['public.set_down(boolean,uuid)', 'app'],
    ['public.make_plan(uuid,text,text,timestamp with time zone,uuid)', 'app'],
    ['public.invite_to_plan(uuid,uuid[],text,text,timestamp with time zone,uuid)', 'app'],
    ['public.join_plan(uuid,boolean,uuid)', 'app'],
    ['public.report_plan(uuid,text,uuid)', 'app'],
    ['public.answer_pull_up(uuid,boolean,uuid)', 'app'],
    ['private.meet_up_ok(uuid)', 'rule'],
    ['private.meet_up_plan_ok(uuid)', 'rule'],
    ['private.meet_up_invite_ok(uuid)', 'rule'],
    ['private.meet_up_friends(uuid,uuid)', 'server'],
    ['private.meet_up_place_problem(text)', 'server'],
    ['private.invite_time_words(timestamp with time zone,uuid)', 'server'],
    ['private.push_plan_invite(uuid)', 'server'],
  ];
  for (const [fn, kind] of mine) {
    const f = await one('select p.prosecdef, p.proconfig from pg_proc p where p.oid = $1::regprocedure', [fn]);
    assert.ok(f, `${fn} is there`);
    assert.deepEqual(f.proconfig, ['search_path=""'], fn);
    if (fn !== 'private.meet_up_place_problem(text)') assert.equal(f.prosecdef, true, fn);
    const may = async (role) => (await one('select has_function_privilege($1, $2::regprocedure, $3) as ok', [role, fn, 'EXECUTE'])).ok;
    assert.equal(await may('anon'), false, `visitors can't run ${fn}`);
    assert.equal(await may('public'), false, `nobody gets ${fn} by default`);
    assert.equal(await may('authenticated'), kind !== 'server', `app users and ${fn}`);
  }
  // The functions older phones call have exactly the body the three first files gave them.
  const untouched = async (file, fn) => {
    const body = (await one('select p.prosrc from pg_proc p where p.oid = $1::regprocedure', [fn])).prosrc;
    const { readFile } = await import('node:fs/promises');
    const sql = await readFile(new URL(`../../supabase/migrations/${file}`, import.meta.url), 'utf8');
    assert.ok(sql.includes(body), `${fn} still has the body from ${file}`);
  };
  await untouched(DOWN_NOW, 'public.set_down_now(boolean,uuid)');
  await untouched(DOWN_NOW, 'private.can_see_down_now(uuid)');
  await untouched(PLANS, 'public.post_plan(uuid,text,timestamp with time zone,uuid)');
  await untouched(PLANS, 'private.push_new_plan(uuid)');
  await untouched(PLANS, 'private.can_see_plan(uuid)');
  await untouched(PLANS, 'private.can_see_plan_join(uuid,uuid)');
  await untouched(PULL_UP, 'public.send_pull_up(uuid,uuid[],text,text,timestamp with time zone,uuid)');
  await untouched(PULL_UP, 'public.cancel_pull_up(uuid,uuid)');
  await untouched(PULL_UP, 'private.can_see_pull_up(uuid,uuid)');
  await untouched(PULL_UP, 'private.can_see_pull_up_invitee(uuid,uuid)');
});

test('The emergency off switches in the header work (code 42501), and running the file again brings them back', async () => {
  await befriend(0, 1);
  try {
    await db.exec(`
      revoke execute on function public.set_down(boolean, uuid) from authenticated;
      revoke execute on function public.make_plan(uuid, text, text, timestamptz, uuid) from authenticated;
      revoke execute on function public.invite_to_plan(uuid, uuid[], text, text, timestamptz, uuid) from authenticated;
    `);
    assert.equal((await failure(down(0, true)))?.code, '42501');
    assert.equal((await failure(make(0)))?.code, '42501');
    assert.equal((await failure(invite(0, [1])))?.code, '42501');
    // The older calls are not switched off by these.
    assert.ok((await oldDown(0, true)) instanceof Date);
    assert.ok((await oldPost(0)).expires instanceof Date);
  } finally {
    await applyMigrationFile(db, MIGRATION);
  }
  assert.ok((await down(1, true)) instanceof Date);
  assert.ok((await make(0)).expires instanceof Date);
  assert.equal((await invite(0, [1])).n, 1);
});

test('Safe on its own: it does nothing on a database without the three features, and each part works as soon as its own tables are there', async () => {
  const other = await initializeDatabase(await PGlite.create(), { includeFixes: false });
  try {
    const firstThree = [DOWN_NOW, PULL_UP, PLANS];
    for (const name of await remainingMigrations()) {
      if (name !== MIGRATION && !firstThree.includes(name)) await applyMigrationFile(other, name);
    }
    const there = async (fn) => (await other.query('select to_regprocedure($1) is not null as ok', [fn])).rows[0].ok;
    const NEW = ['public.set_down(boolean,uuid)', 'public.make_plan(uuid,text,text,timestamptz,uuid)',
      'public.invite_to_plan(uuid,uuid[],text,text,timestamptz,uuid)', 'private.meet_up_ok(uuid)'];
    const which = async () => { const out = []; for (const fn of NEW) if (await there(fn)) out.push(fn.split('(')[0]); return out; };
    // None of the three features: the file runs (twice) and adds nothing.
    for (const table of TABLES) assert.equal((await other.query('select to_regclass($1) as t', [`public.${table}`])).rows[0].t, null, table);
    await applyMigrationFile(other, MIGRATION);
    await applyMigrationFile(other, MIGRATION);
    assert.deepEqual(await which(), []);

    const people = await seedUsers(other, 4);
    await friend(other, people[0], people[1]);
    const as = (i, sql, args = []) => asUser(other, people[i], (tx) => tx.query(sql, args));
    const rows = async (i, sql) => (await as(i, sql)).rows.map((r) => r.v);

    // Only Down now.
    await applyMigrationFile(other, DOWN_NOW);
    await applyMigrationFile(other, MIGRATION);
    await applyMigrationFile(other, MIGRATION);
    assert.deepEqual(await which(), ['public.set_down', 'private.meet_up_ok']);
    assert.ok((await as(0, 'select set_down(true, $1) as u', [people[0]])).rows[0].u instanceof Date);
    assert.deepEqual(await rows(1, 'select user_id as v from down_now'), [people[0]]);
    assert.deepEqual(await rows(2, 'select user_id as v from down_now'), []);

    // Plans too.
    await applyMigrationFile(other, PLANS);
    await applyMigrationFile(other, MIGRATION);
    await applyMigrationFile(other, MIGRATION);
    assert.deepEqual(await which(), ['public.set_down', 'public.make_plan', 'private.meet_up_ok']);
    const plan = randomUUID();
    assert.ok((await as(0, "select make_plan($1, '🍔 Food', 'The mall', null, $2) as e", [plan, people[0]])).rows[0].e instanceof Date);
    assert.equal((await as(1, 'select join_plan($1, true, $2) as j', [plan, people[1]])).rows[0].j, true);
    assert.deepEqual(await rows(1, 'select place as v from plans'), ['The mall']);
    assert.deepEqual(await rows(2, 'select place as v from plans'), []);

    // And Pull up.
    await applyMigrationFile(other, PULL_UP);
    await applyMigrationFile(other, MIGRATION);
    await applyMigrationFile(other, MIGRATION);
    assert.deepEqual(await which(), ['public.set_down', 'public.make_plan', 'public.invite_to_plan', 'private.meet_up_ok']);
    const picked = randomUUID();
    assert.equal((await as(0, "select invite_to_plan($1, $2::uuid[], '🍔 Food', '', null, $3) as n", [picked, [people[1]], people[0]])).rows[0].n, 1);
    assert.equal((await as(1, 'select answer_pull_up($1, true, $2) as a', [picked, people[1]])).rows[0].a, 'going');
    assert.deepEqual(await rows(1, 'select id as v from pull_ups'), [picked]);
    assert.deepEqual(await rows(2, 'select id as v from pull_ups'), []);
    // The older calls work there too.
    assert.ok((await as(1, 'select set_down_now(true, $1) as u', [people[1]])).rows[0].u instanceof Date);
    assert.ok((await as(1, "select post_plan($1, 'Gym at 6', now() + interval '1 hour', $2) as e", [randomUUID(), people[1]])).rows[0].e instanceof Date);
    assert.equal((await as(1, "select send_pull_up($1, $2::uuid[], 'Movie', 'My place', null, $3) as n", [randomUUID(), [people[0]], people[1]])).rows[0].n, 1);
  } finally { await other.close(); }
});
