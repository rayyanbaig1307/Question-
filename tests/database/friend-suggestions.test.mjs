// Quick Add ➕ (supabase/migrations/20270129000000_quick_add.sql, the owner 8 Dec 2026), which grew out of People you
// may know 👯 (20270117000000_friend_suggestions.sql): first the old invite-link people and friends of your friends,
// then everyone else in your own age group you're not linked with yet (newest accounts first). Never anyone you're
// already linked with, blocked or banned, and never anyone in the other age group.
// Changed on purpose on 8 Dec: before Quick Add, people with no friends in common were never suggested. These tests
// now expect them after the friends of friends, as 'new'.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users.
// Nothing here talks to a live project.
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { applyMigrationFile, asUser, createLocalDatabase, friend, seedUsers } from './local-db.mjs';

const MIGRATION = '20270129000000_quick_add.sql';
const OLD_MIGRATION = '20270117000000_friend_suggestions.sql';
// The newest Quick Add file: tests that run an older file again put this one back when they are done.
const NEWEST = '20270306000000_quick_add_rotation.sql';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects, net.sent restart identity;');
  await seed(9);
});

// Makes `count` invented accounts. Each gets its own sign-up day: the higher the number, the newer the account
// (with 9, user 8 is the newest and user 0 the oldest).
async function seed(count) {
  users = await seedUsers(db, count);
  for (let i = 0; i < users.length; i++) {
    await db.query("update profiles set created_at = timestamptz '2026-01-01 12:00:00+00' + make_interval(days => $2) where id = $1", [users[i], i]);
  }
}

const outcome = (run) => run.then(() => 'ok', (error) => error.message);
const yearsAgo = async (years) => (await db.query("select (current_date - make_interval(years => $1))::date::text as d", [years])).rows[0].d;
// Everyone gets a birthday: adults unless listed as teens.
async function birthdays(teens = []) {
  const adult = await yearsAgo(25);
  const teen = await yearsAgo(15);
  for (let i = 0; i < users.length; i++) {
    await db.query('insert into age_checks(user_id, birthday, blocked) values ($1, $2::date, $3) on conflict (user_id) do update set birthday = excluded.birthday, blocked = excluded.blocked',
      [users[i], teens.includes(i) ? teen : adult, teens.includes(i)]);
  }
}
const befriend = (a, b) => friend(db, users[a], users[b]);
const ask = (from, to) => db.query("insert into friendships(requester_id, addressee_id, status) values ($1, $2, 'pending')", [users[from], users[to]]);
const block = (blocker, blocked) => db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[blocker], users[blocked]]);
const ban = (who) => db.query("update auth.users set banned_until = now() + interval '1 day' where id = $1", [users[who]]);
const suggestions = async (i, howMany = 20, expected = users[i]) =>
  (await asUser(db, users[i], (tx) => tx.query('select friend_suggestions($1, $2) as r', [expected, howMany]))).rows[0].r;
// Since 20270306000000_quick_add_rotation.sql new people are shuffled and mixed in (every third place), so these
// two read the list in a settled order: people you may know first (in the server's order), then the new people,
// newest account first. `placed` and `placedWho` give the server's real order.
const settled = (list) => [
  ...list.filter((row) => row.reason !== 'new'),
  ...list.filter((row) => row.reason === 'new').sort((x, y) => users.indexOf(y.id) - users.indexOf(x.id)),
];
const placed = (list) => list.map((row) => `${users.indexOf(row.id)}:${row.mutual}:${row.reason}`);
const placedWho = (list) => list.map((row) => users.indexOf(row.id));
// The list as "index:mutual:reason".
const short = (list) => placed(settled(list));
// Just who is on the list (by number).
const who = (list) => placedWho(settled(list));

// ---------------------------------------------------------------------------
// The order: invite people, friends of friends, then everyone else your age (newest first)
// ---------------------------------------------------------------------------

test('Friends of your friends come first (most friends in common first), then everyone else your age, newest first', async () => {
  await birthdays();
  // 0 is friends with 1 and 2. 3 is friends with 1 and 2 (two in common). 4 is friends with 1 (one in common).
  // 5, 6, 7 and 8 have nothing to do with 0: they are new to 0, the newest account (8) first.
  await befriend(0, 1); await befriend(0, 2);
  await befriend(3, 1); await befriend(2, 3);
  await befriend(1, 4);
  assert.deepEqual(short(await suggestions(0)), ['3:2:mutual', '4:1:mutual', '8:0:new', '7:0:new', '6:0:new', '5:0:new']);
  // Never yourself, and never your own friends.
  const ids = (await suggestions(0)).map((row) => row.id);
  assert.ok(!ids.includes(users[0]) && !ids.includes(users[1]) && !ids.includes(users[2]));
  // how_many caps the list (at least 1, at most 50); the friends of friends are never pushed out by new people.
  assert.deepEqual(placed(await suggestions(0, 1)), ['3:2:mutual']);
  const three = placed(await suggestions(0, 3));
  assert.deepEqual(three.slice(0, 2), ['3:2:mutual', '4:1:mutual']);
  assert.match(three[2], /^[5-8]:0:new$/);
  assert.equal((await suggestions(0, 0)).length, 1);
  assert.equal((await suggestions(0, -5)).length, 1);
  assert.equal((await suggestions(0, 999)).length, 6);
});

test('Quick Add: with no friends at all you still see everyone your age you have not added, newest accounts first', async () => {
  await birthdays();
  assert.deepEqual(short(await suggestions(0)), ['8:0:new', '7:0:new', '6:0:new', '5:0:new', '4:0:new', '3:0:new', '2:0:new', '1:0:new']);
  assert.deepEqual(who(await suggestions(8)), [7, 6, 5, 4, 3, 2, 1, 0]);
  assert.deepEqual(who(await suggestions(4)), [8, 7, 6, 5, 3, 2, 1, 0]);
  // Nobody is listed twice.
  const ids = (await suggestions(0)).map((row) => row.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('Someone whose old invite link you used (or who used yours) comes first', async () => {
  await birthdays();
  await befriend(0, 1); await befriend(1, 2);
  await db.query('insert into private.invite_uses(inviter, invitee) values ($1, $2), ($3, $1)', [users[0], users[3], users[4]]);
  assert.deepEqual(short(await suggestions(0)), ['4:0:invite', '3:0:invite', '2:1:mutual', '8:0:new', '7:0:new', '6:0:new', '5:0:new']);
  // Once you're friends they are gone from the list.
  await befriend(0, 3);
  assert.ok(!short(await suggestions(0)).some((row) => row.startsWith('3:')));
});

test('At most 100, the newest accounts first; 20 when the app does not say how many', async () => {
  await db.exec('truncate auth.users cascade;');
  await seed(110);
  await birthdays();
  const all = await suggestions(0, 100);
  assert.equal(all.length, 100);
  assert.equal(new Set(who(all)).size, 100, 'nobody twice');
  assert.ok(all.every((row) => row.reason === 'new' && row.mutual === 0));
  assert.equal((await suggestions(0, 105)).length, 100, 'never more than 100, however many are asked for');
  assert.equal((await suggestions(0, 1000)).length, 100);
  assert.equal((await suggestions(0, 50)).length, 50);
  // The App Store app asks for 30 at most: it gets 30.
  assert.equal((await suggestions(0, 30)).length, 30);
  const asked = async (sql) => (await asUser(db, users[0], (tx) => tx.query(sql, [users[0]]))).rows[0].r;
  assert.equal((await asked('select friend_suggestions($1) as r')).length, 20, 'not saying how many gives 20, as before');
  assert.equal((await asked('select friend_suggestions($1, null) as r')).length, 20);
});

// ---------------------------------------------------------------------------
// Who is never suggested
// ---------------------------------------------------------------------------

test('Nobody you already asked, were asked by, blocked or who is banned is suggested', async () => {
  await birthdays();
  await befriend(0, 1);
  for (const other of [2, 3, 4, 5, 6]) await befriend(1, other);
  assert.deepEqual(short(await suggestions(0)), ['6:1:mutual', '5:1:mutual', '4:1:mutual', '3:1:mutual', '2:1:mutual', '8:0:new', '7:0:new']);
  // 0 asked 2; 3 asked 0; 0 blocked 4; 5 blocked 0; 6 is banned. 7 and 8 are still new to 0.
  await ask(0, 2);
  await ask(3, 0);
  await block(0, 4);
  await block(5, 0);
  await ban(6);
  assert.deepEqual(short(await suggestions(0)), ['8:0:new', '7:0:new']);
  // A banned person gets no list at all.
  await befriend(6, 7);
  assert.deepEqual(await suggestions(6), []);
});

test('Someone new is left out the same way: asked either way, blocked either way, banned, or already a friend', async () => {
  await birthdays();
  // 0 asked 1; 2 asked 0; 0 blocked 3; 4 blocked 0; 5 is banned; 6 is 0's friend. Only 7 and 8 are left.
  await ask(0, 1);
  await ask(2, 0);
  await block(0, 3);
  await block(4, 0);
  await ban(5);
  await befriend(6, 0);
  assert.deepEqual(short(await suggestions(0)), ['8:0:new', '7:0:new']);
  // And the other way round: none of them sees 0 either (the banned one sees nobody at all).
  for (const other of [1, 2, 3, 4, 6]) {
    assert.ok(!(await suggestions(other)).some((row) => row.id === users[0]), `${other} does not get 0`);
  }
  assert.deepEqual(await suggestions(5), []);
  // Nobody gets the banned person.
  for (const other of [0, 1, 2, 3, 4, 6, 7, 8]) {
    assert.ok(!(await suggestions(other)).some((row) => row.id === users[5]), `${other} does not get the banned person`);
  }
  // Never yourself.
  for (let i = 0; i < users.length; i++) {
    assert.ok(!(await suggestions(i)).some((row) => row.id === users[i]), `${i} is not suggested to themselves`);
  }
});

test('A friend you blocked does not bring their friends in (they are only new people then)', async () => {
  await birthdays();
  await befriend(0, 1); await befriend(1, 2);
  assert.deepEqual(short(await suggestions(0)).slice(0, 2), ['2:1:mutual', '8:0:new']);
  await block(1, 0);
  // 1 is gone, and 2 shows as someone new – nothing about 1 is given away.
  assert.deepEqual(short(await suggestions(0)), ['8:0:new', '7:0:new', '6:0:new', '5:0:new', '4:0:new', '3:0:new', '2:0:new']);
});

// ---------------------------------------------------------------------------
// The age wall
// ---------------------------------------------------------------------------

test('Under-18s are suggested under-18s and adults (since 10 Dec), adults only ever adults, and no birthday means no suggestions either way', async () => {
  // 0, 2 and 6 are teens; 1, 3, 5, 7 and 8 are adults; 4 has no birthday. 0 to 4 are all friends of 5.
  const teens = [0, 2, 6];
  await birthdays(teens);
  await db.query('delete from age_checks where user_id = $1', [users[4]]);
  for (const other of [0, 1, 2, 3, 4]) await befriend(5, other);
  // Since 20270205000000_quick_add_teens_see_adults.sql (10 Dec, the owner) under-18s also see adults.
  assert.deepEqual(short(await suggestions(0)), ['3:1:mutual', '2:1:mutual', '1:1:mutual', '8:0:new', '7:0:new', '6:0:new'], 'a teen sees teens and adults');
  assert.deepEqual(who(await suggestions(6)), [8, 7, 5, 3, 2, 1, 0], 'a teen with no friends sees teens and adults too');
  assert.deepEqual(short(await suggestions(1)), ['3:1:mutual', '8:0:new', '7:0:new'], 'an adult only sees the other adults');
  assert.deepEqual(short(await suggestions(8)), ['7:0:new', '5:0:new', '3:0:new', '1:0:new'], 'an adult with no friends only sees adults too');
  // An adult is never shown an under-18.
  for (let i = 0; i < users.length; i++) {
    if (i === 4 || teens.includes(i)) continue;
    const list = who(await suggestions(i, 50));
    assert.ok(list.every((other) => !teens.includes(other)), `${i} (an adult) sees no under-18s: ${list}`);
  }
  assert.deepEqual(await suggestions(4), [], 'no birthday saved: nothing');
  for (const other of [0, 1, 2, 3, 5, 6, 7, 8]) {
    assert.ok(!(await suggestions(other, 50)).some((row) => row.id === users[4]), 'and nobody is shown the person with no birthday');
  }
});

test('A birthday that changes moves you to the other list straight away', async () => {
  await birthdays([0]);
  assert.deepEqual(who(await suggestions(0)), [8, 7, 6, 5, 4, 3, 2, 1], 'the only teen sees the adults (since 10 Dec)');
  assert.ok(!(await suggestions(1)).some((row) => row.id === users[0]));
  // 0 turns out to be an adult (the birthday was typed wrong).
  await db.query('update age_checks set birthday = $2::date, blocked = false where user_id = $1', [users[0], await yearsAgo(30)]);
  assert.deepEqual(who(await suggestions(0)), [8, 7, 6, 5, 4, 3, 2, 1]);
  assert.ok((await suggestions(1)).some((row) => row.id === users[0]));
});

test('A birthday changed across 18 (either way) never gets strangers and is never shown to strangers', async () => {
  // 0 and 1 are teens, the rest adults. 0 and 2 are friends, and 2 is friends with 3, so 3 is a friend of a friend
  // for 0 – but 3 is an adult, so the age wall keeps 3 away anyway.
  await birthdays([0, 1, 4]);
  // 4 was an adult who changed their birthday to look 15 (the trick a reviewer found).
  await db.query('insert into private.birthday_changes(user_id, old_birthday, new_birthday, was_adult, is_adult) values ($1, $2::date, $3::date, true, false)',
    [users[4], await yearsAgo(30), await yearsAgo(15)]);
  // 4 gets no strangers at all…
  assert.deepEqual(who(await suggestions(4)), [], 'no list of teens for someone who changed their birthday to under 18');
  // …and is not shown to the real teens as someone new.
  assert.ok(!(await suggestions(0)).some((row) => row.id === users[4]));
  assert.ok(!(await suggestions(1)).some((row) => row.id === users[4]));
  // The real teens still see each other (and, since 10 Dec, the adults).
  assert.deepEqual(who(await suggestions(0)), [8, 7, 6, 5, 3, 2, 1]);
  // A friend of a friend still works for them (it isn't a stranger): 4 and 1 share a friend, 0.
  await befriend(0, 4);
  await befriend(0, 1);
  assert.deepEqual(short(await suggestions(4)), ['1:1:mutual'], 'only the friend of a friend');
  // The other way too: a teen who changed their birthday to look 18+ gets no adult strangers.
  await db.query('insert into private.birthday_changes(user_id, old_birthday, new_birthday, was_adult, is_adult) values ($1, $2::date, $3::date, false, true)',
    [users[1], await yearsAgo(15), await yearsAgo(25)]);
  await db.query('update age_checks set birthday = $2::date, blocked = false where user_id = $1', [users[1], await yearsAgo(25)]);
  assert.ok((await suggestions(1)).every((row) => row.reason !== 'new'));
  assert.ok(!(await suggestions(5)).some((row) => row.id === users[1]), 'and adults are not shown them as someone new');
  // A change that stayed on the same side of 18 (a typo fixed) changes nothing.
  await db.query('insert into private.birthday_changes(user_id, old_birthday, new_birthday, was_adult, is_adult) values ($1, $2::date, $3::date, true, true)',
    [users[6], await yearsAgo(30), await yearsAgo(31)]);
  assert.ok((await suggestions(5)).some((row) => row.id === users[6] && row.reason === 'new'));
  assert.ok((await suggestions(6)).some((row) => row.reason === 'new'));
});

// ---------------------------------------------------------------------------
// Logins, adding, and the off switch
// ---------------------------------------------------------------------------

test('It is only for the logged-in account the screen belongs to, and never for logged-out callers', async () => {
  await birthdays();
  await befriend(0, 1); await befriend(1, 2);
  assert.match(await outcome(suggestions(0, 20, users[1])), /Your login has changed/);
  assert.match(await outcome(suggestions(0, 20, null)), /Your login has changed/);
  assert.match(await outcome(asUser(db, null, (tx) => tx.query('select friend_suggestions($1, 20)', [users[0]]), 'anon')), /permission denied/);
  // It writes nothing and makes no friends.
  const before = (await db.query('select count(*)::int as n from friendships')).rows[0].n;
  await suggestions(0);
  assert.equal((await db.query('select count(*)::int as n from friendships')).rows[0].n, before);
});

test('Adding someone from the list still follows the normal rules (a teen gets a request, never instant friends)', async () => {
  await birthdays([0, 2, 6]);
  await befriend(0, 1); await befriend(1, 2);
  await db.query('update profiles set is_private = false where id = any($1)', [[users[2], users[6], users[8]]]);
  const add = async (from, to) => (await asUser(db, users[from], (tx) => tx.query('select send_friend_request($1) as r', [users[to]]))).rows[0].r;
  assert.equal(await add(0, 2), 'pending');
  // Someone new who is under 18: a request too, even with a public account.
  assert.equal(await add(0, 6), 'pending');
  assert.ok(!(await suggestions(0, 50)).some((row) => [users[2], users[6]].includes(row.id)), 'and they leave the list once asked');
  // An adult adding a new adult with a public account: since followers and following (20270202000000_follows.sql)
  // that is a follow plus a friend request; friends once 8 follows back or accepts.
  assert.equal(await add(7, 8), 'pending');
  assert.ok(!(await suggestions(7)).some((row) => row.id === users[8]));
});

test('The emergency off switch closes it, and running the file again brings it back', async () => {
  await birthdays();
  await befriend(0, 1); await befriend(1, 2);
  await db.exec('revoke execute on function public.friend_suggestions(uuid, integer) from authenticated;');
  assert.match(await outcome(suggestions(0)), /permission denied/);
  await applyMigrationFile(db, MIGRATION);
  assert.deepEqual(short(await suggestions(0)).slice(0, 2), ['2:1:mutual', '8:0:new']);
  // Running it twice is fine.
  await applyMigrationFile(db, MIGRATION);
  assert.equal((await suggestions(0)).length, 7);
  await applyMigrationFile(db, NEWEST);
});

test('Running the old People you may know file again brings back friends of friends only', async () => {
  await birthdays();
  await befriend(0, 1); await befriend(1, 2);
  try {
    await applyMigrationFile(db, OLD_MIGRATION);
    assert.deepEqual(short(await suggestions(0)), ['2:1:mutual']);
  } finally {
    await applyMigrationFile(db, MIGRATION);
  }
  assert.deepEqual(short(await suggestions(0)), ['2:1:mutual', '8:0:new', '7:0:new', '6:0:new', '5:0:new', '4:0:new', '3:0:new']);
  await applyMigrationFile(db, NEWEST);
});

test('The file only reads, keeps the old answer, and is closed to logged-out callers', async () => {
  const sql = readFileSync(new URL(`../../supabase/migrations/${MIGRATION}`, import.meta.url), 'utf8');
  // The same function: same name, same inputs, same kind of answer.
  assert.match(sql, /create or replace function public\.friend_suggestions\(expected_user_id uuid, how_many integer default 20\)\nreturns jsonb language plpgsql stable security definer set search_path = '' as \$\$/);
  assert.match(sql, /revoke execute on function public\.friend_suggestions\(uuid, integer\) from public, anon;/);
  assert.match(sql, /grant execute on function public\.friend_suggestions\(uuid, integer\) to authenticated;/);
  // Every exclusion of the old one is still there, and the cap is 100.
  for (const rule of [
    "if my_group is null then\n    return '[]'::jsonb;",
    'if private.is_banned(me) then',
    'and private.age_group(c.person) = my_group',
    'and not private.is_blocked(me, c.person)',
    'and not private.is_banned(c.person)',
    'and not exists (\n         select 1 from public.friendships x',
    'where c.person <> me',
    'wanted := least(greatest(coalesce(how_many, 20), 1), 100);',
    'where not me_crossed',
    'select 1 from private.birthday_changes b where b.user_id = a.user_id and b.was_adult <> b.is_adult)',
  ]) assert.ok(sql.includes(rule), rule);
  // It only reads: no new table, no alerts, and it adds nobody by itself.
  assert.doesNotMatch(sql, /create table|insert into|update public|delete from|send_push|cron\.schedule|alter table/);
  // The rules that decide who becomes friends, and who counts as 18+, aren't touched.
  assert.doesNotMatch(sql, /function (public\.send_friend_request|private\.friendship_needs_their_ok|private\.age_group|private\.is_banned|private\.is_blocked|public\.set_birthday)\(/);
  // No backslashes (so the Supabase tool can't change anything on the way).
  assert.ok(!sql.includes('\\'));
  // It says how to switch it off, and how to go back.
  assert.ok(sql.includes('revoke execute on function public.friend_suggestions(uuid, integer) from authenticated;'));
  assert.ok(sql.includes('run 20270117000000_friend_suggestions.sql again'));
});

// ---------------------------------------------------------------------------
// New people rotate (20270306000000_quick_add_rotation.sql)
// ---------------------------------------------------------------------------

test('Every third place is a new person, so people who just joined are seen even with many friends of friends', async () => {
  await db.exec('truncate auth.users cascade;');
  await seed(40);
  await birthdays();
  // 0 is friends with 1; 1 is friends with 2..25 (24 people with a friend in common). 26..39 are new to 0.
  await befriend(0, 1);
  for (let i = 2; i <= 25; i++) await befriend(1, i);
  const list = await suggestions(0, 12);
  assert.deepEqual(list.map((row) => row.reason), ['mutual', 'mutual', 'new', 'mutual', 'mutual', 'new', 'mutual', 'mutual', 'new', 'mutual', 'mutual', 'new']);
  // When the people you may know run out, the new ones carry on (and the other way round).
  const everyone = await suggestions(0, 100);
  assert.equal(everyone.length, 38);
  assert.equal(new Set(everyone.map((row) => row.id)).size, 38);
});

test('People who joined in the last 14 days come before older accounts, and the new ones are shuffled per person', async () => {
  await db.exec('truncate auth.users cascade;');
  await seed(40);
  await birthdays();
  // 30..39 joined this week; everyone else long ago.
  for (let i = 30; i < 40; i++) await db.query("update profiles set created_at = now() - make_interval(days => $2) where id = $1", [users[i], i - 30]);
  const mine = placedWho(await suggestions(0, 100));
  assert.deepEqual([...mine.slice(0, 10)].sort((x, y) => x - y), [30, 31, 32, 33, 34, 35, 36, 37, 38, 39]);
  assert.deepEqual(placedWho(await suggestions(0, 100)), mine, 'the same order when you look again straight away');
  // Different people see the just-joined in a different order (so not everybody sees the same few first).
  const orders = new Set();
  for (const i of [0, 1, 2, 3, 4, 5]) orders.add(placedWho(await suggestions(i, 100)).filter((n) => n >= 30).join(','));
  assert.ok(orders.size > 1);
});

test('Pulling down to refresh gives a new shuffle of the new people, only for you', async () => {
  await db.exec('truncate auth.users cascade;');
  await seed(40);
  await birthdays();
  const before = placedWho(await suggestions(0, 100));
  const other = placedWho(await suggestions(1, 100));
  const seen = new Set([before.join(',')]);
  for (let turn = 0; turn < 3; turn++) {
    await asUser(db, users[0], (tx) => tx.query('select shuffle_quick_add($1)', [users[0]]));
    const now = placedWho(await suggestions(0, 100));
    assert.deepEqual([...now].sort((x, y) => x - y), [...before].sort((x, y) => x - y), 'the same people, another order');
    seen.add(now.join(','));
  }
  assert.ok(seen.size >= 3, 'the order changes');
  assert.deepEqual(placedWho(await suggestions(1, 100)), other, 'someone else is not touched');
  assert.match(await outcome(asUser(db, users[0], (tx) => tx.query('select shuffle_quick_add($1)', [users[1]]))), /login has changed/);
  await assert.rejects(asUser(db, null, (tx) => tx.query('select shuffle_quick_add($1)', [users[0]]), 'anon'), /permission denied/);
});
