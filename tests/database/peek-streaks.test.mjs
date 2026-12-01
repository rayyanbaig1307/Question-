// Peek streak ⚡ (supabase/migrations/20270114000000_peek_streaks.sql, and 20270115000000 for "from day one"). You
// and a friend each send the other a peek on the same day: that day counts, and the streak shows straight away. Days that count in a row are your streak, with ONE free missed day. THE SERVER
// counts (a trigger notes each peek's day), so it can't be faked, and only the two of you can see it.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users.
// Nothing here talks to a live project.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { applyMigrationFile, asUser, createLocalDatabase, friend, seedUsers } from './local-db.mjs';

const MIGRATION = '20270114000000_peek_streaks.sql';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects, net.sent restart identity;');
  users = await seedUsers(db, 6);
  await friend(db, users[0], users[1]);
  await friend(db, users[0], users[2]);
});

const rpc = (i, sql, args = []) => asUser(db, users[i], (tx) => tx.query(sql, args));
const outcome = (run) => run.then(() => 'ok', (error) => error.message);
// Sends a peek the way the app does (a snap that is not saved).
const peek = (from, to) => rpc(from, "insert into messages(sender_id, recipient_id, kind, media_path, media_type) values($1, $2, 'snap', $3, 'photo')",
  [users[from], users[to], `${users[from]}/snaps/${Math.random().toString(36).slice(2)}.jpg`]);
// A photo from the camera roll: the app asks for it to arrive saved.
const rollPhoto = (from, to) => rpc(from, "insert into messages(sender_id, recipient_id, kind, media_path, media_type, saved_at) values($1, $2, 'snap', $3, 'photo', now())",
  [users[from], users[to], `${users[from]}/snaps/${Math.random().toString(36).slice(2)}.jpg`]);
const text = (from, to) => rpc(from, "insert into messages(sender_id, recipient_id, kind, body) values($1, $2, 'text', 'hi')", [users[from], users[to]]);
// A day that counted (or half counted) some days ago, written straight into the table (time can't be turned back).
const day = (a, b, daysAgo, { both = true, onlyFrom = null } = {}) => {
  const low = users[a] < users[b] ? a : b;
  const lowSent = both || onlyFrom === low;
  const highSent = both || (onlyFrom !== null && onlyFrom !== low);
  return db.query(
    `insert into private.peek_streak_days(low, high, day, low_sent, high_sent)
     values(least($1::uuid, $2::uuid), greatest($1::uuid, $2::uuid), private.peek_streak_day(now()) - $3::int, $4, $5)
     on conflict (low, high, day) do update set low_sent = excluded.low_sent, high_sent = excluded.high_sent`,
    [users[a], users[b], daysAgo, lowSent, highSent]);
};
const streaks = async (i) => (await rpc(i, 'select peek_streaks() as s')).rows[0].s;
const streakWith = async (i, friendIndex) => (await streaks(i)).find((s) => s.friend_id === users[friendIndex]) ?? null;
const rows = async () => (await db.query('select * from private.peek_streak_days order by day')).rows;

test('The streak day starts at 10:00 UTC: a peek after midnight still belongs to the evening before', async () => {
  const dayOf = async (at) => (await db.query('select private.peek_streak_day($1::timestamptz)::text as d', [at])).rows[0].d;
  assert.equal(await dayOf('2026-12-01T09:59:59Z'), '2026-11-30');
  assert.equal(await dayOf('2026-12-01T10:00:00Z'), '2026-12-01');
  assert.equal(await dayOf('2026-12-02T03:00:00Z'), '2026-12-01');
});

test('A peek from each of you on the same day makes the day count; one of you alone does not', async () => {
  await peek(0, 1);
  let [row] = await rows();
  assert.equal(row.low_sent !== row.high_sent, true, 'only one of the two so far');
  await peek(0, 1);
  assert.equal((await rows()).length, 1, 'a second peek the same day is the same day');
  await peek(1, 0);
  [row] = await rows();
  assert.deepEqual([row.low_sent, row.high_sent], [true, true]);
  // It shows straight away: the moment the second of you has sent a peek, the streak is 1.
  assert.deepEqual(await streakWith(0, 1), { friend_id: users[1], days: 1, sleepy: false, sent_today: true, got_today: true });
  assert.deepEqual(await streakWith(1, 0), { friend_id: users[0], days: 1, sleepy: false, sent_today: true, got_today: true });
  await day(0, 1, 1);
  assert.deepEqual(await streakWith(0, 1), { friend_id: users[1], days: 2, sleepy: false, sent_today: true, got_today: true });
  // The friend sees the same streak, with their own side of today.
  assert.deepEqual(await streakWith(1, 0), { friend_id: users[0], days: 2, sleepy: false, sent_today: true, got_today: true });
});

test('A photo from the camera roll, a text, and a peek to someone else do not count', async () => {
  await day(0, 1, 1);
  await rollPhoto(0, 1);
  await rollPhoto(1, 0);
  await text(0, 1);
  await text(1, 0);
  await peek(0, 2);
  assert.equal((await streakWith(0, 1)).days, 1, 'only yesterday counts: none of today\'s photos and texts added a day');
  assert.equal(await streakWith(0, 2), null, 'one peek to someone else is not a day that counts');
  // Only A sent B a real peek today: today does not count yet, and it says who still has to.
  await day(0, 1, 2);
  await peek(0, 1);
  assert.deepEqual(await streakWith(0, 1), { friend_id: users[1], days: 2, sleepy: false, sent_today: true, got_today: false });
  assert.deepEqual(await streakWith(1, 0), { friend_id: users[0], days: 2, sleepy: false, sent_today: false, got_today: true });
});

test('One missed day is free; on the day after it the eyes are sleepy; two missed days in a row end it', async () => {
  // Counted yesterday, 3 days ago and 4 days ago (2 days ago was missed): still one streak of 3.
  await day(0, 1, 1);
  await day(0, 1, 3);
  await day(0, 1, 4);
  assert.deepEqual([(await streakWith(0, 1)).days, (await streakWith(0, 1)).sleepy], [3, false]);
  // The newest day that counts is the day before yesterday: yesterday was missed, today is the last chance.
  await db.query('delete from private.peek_streak_days');
  await day(0, 1, 2);
  await day(0, 1, 3);
  await day(0, 1, 4);
  assert.deepEqual([(await streakWith(0, 1)).days, (await streakWith(0, 1)).sleepy], [3, true]);
  // Both peek today: saved, and it goes up.
  await peek(0, 1);
  await peek(1, 0);
  assert.deepEqual([(await streakWith(0, 1)).days, (await streakWith(0, 1)).sleepy], [4, false]);
  // Nothing for three days: it has ended (nothing is shown, and nothing can bring it back).
  await db.query('delete from private.peek_streak_days');
  await day(0, 1, 3);
  await day(0, 1, 4);
  await day(0, 1, 5);
  assert.equal(await streakWith(0, 1), null);
  // Two missed days in the middle: only the days after the gap count.
  await db.query('delete from private.peek_streak_days');
  await day(0, 1, 0);
  await day(0, 1, 1);
  await day(0, 1, 4);
  await day(0, 1, 5);
  await day(0, 1, 6);
  assert.equal((await streakWith(0, 1)).days, 2);
  // A day only one of you peeked is a missed day.
  await db.query('delete from private.peek_streak_days');
  await day(0, 1, 0);
  await day(0, 1, 1, { both: false, onlyFrom: 0 });
  await day(0, 1, 2, { both: false, onlyFrom: 1 });
  await day(0, 1, 3);
  assert.equal((await streakWith(0, 1)).days, 1, 'two half days in a row are two missed days: only today is left');
});

test('Only the two of you see it; not friends any more, blocked or banned: nothing is shown', async () => {
  await day(0, 1, 0);
  await day(0, 1, 1);
  await day(0, 2, 0);
  await day(0, 2, 1);
  assert.deepEqual((await streaks(0)).map((s) => s.friend_id).sort(), [users[1], users[2]].sort());
  // A stranger, and a friend of only one of them, see nothing about the pair.
  assert.deepEqual(await streaks(3), []);
  assert.equal(await streakWith(2, 1), null);
  assert.equal((await streaks(1)).length, 1);
  // The app can't read or write the days itself.
  assert.match(await outcome(rpc(0, 'select * from private.peek_streak_days')), /permission denied/);
  assert.match(await outcome(rpc(0, "insert into private.peek_streak_days(low, high, day, low_sent, high_sent) values($1, $2, current_date, true, true)", [users[0], users[1]].sort())), /permission denied/);
  assert.match(await outcome(rpc(0, 'select private.peek_streak($1, $2)', [users[1], users[2]])), /permission denied/);
  // Logged out, or with no account at all: no.
  assert.match(await outcome(asUser(db, null, (tx) => tx.query('select peek_streaks()'))), /log in again/);
  assert.match(await outcome(asUser(db, null, (tx) => tx.query('select peek_streaks()'), 'anon')), /permission denied/);
  // Blocked (either way): gone for both.
  await db.query('insert into blocks(blocker_id, blocked_id) values($1, $2)', [users[1], users[0]]);
  assert.equal(await streakWith(0, 1), null);
  assert.equal(await streakWith(1, 0), null);
  await db.query('delete from blocks');
  assert.ok(await streakWith(0, 1));
  // Not friends any more: gone.
  await db.query('delete from friendships where (requester_id = $1 and addressee_id = $2) or (requester_id = $2 and addressee_id = $1)', [users[0], users[2]]);
  assert.equal(await streakWith(0, 2), null);
  // A banned account: its friends see no streak with it, and it sees none.
  await db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [users[1]]);
  assert.equal(await streakWith(0, 1), null);
  assert.deepEqual(await streaks(1), []);
});

test('A streak problem never stops a message from being sent', async () => {
  await db.query('alter table private.peek_streak_days rename to peek_streak_days_gone');
  try {
    assert.equal(await outcome(peek(0, 1)), 'ok');
    assert.equal((await db.query("select count(*)::int as n from messages where kind = 'snap'")).rows[0].n, 1);
  } finally {
    await db.query('alter table private.peek_streak_days_gone rename to peek_streak_days');
  }
});

test('The tidy-up deletes the old days of pairs with no streak left, and keeps a running one whole', async () => {
  // A and B: running (10 days in a row up to yesterday). A and C: ended a week ago.
  for (let ago = 1; ago <= 10; ago++) await day(0, 1, ago);
  for (let ago = 7; ago <= 12; ago++) await day(0, 2, ago);
  await db.query('select private.peek_streaks_tidy()');
  const left = await rows();
  assert.equal(left.length, 10);
  assert.equal((await streakWith(0, 1)).days, 10);
  assert.ok(left.every((row) => [row.low, row.high].includes(users[1])));
});

test('Deleting an account takes its streak days with it', async () => {
  await day(0, 1, 0);
  await day(0, 1, 1);
  await db.query('delete from auth.users where id = $1', [users[1]]);
  assert.deepEqual(await rows(), []);
  assert.deepEqual(await streaks(0), []);
});

test('Running the migration again changes nothing, and peeks already in the chats count from the start (not camera-roll photos)', async () => {
  await day(0, 1, 1);
  await peek(0, 1);
  await peek(1, 0);
  const before = await rows();
  await applyMigrationFile(db, MIGRATION);
  await applyMigrationFile(db, MIGRATION);
  assert.deepEqual(await rows(), before);
  assert.equal((await db.query("select count(*)::int as n from pg_trigger where tgname = 'messages_note_peek_streak'")).rows[0].n, 1);
  assert.equal((await streakWith(0, 1)).days, 2);
  // Older messages (as they sit in the table from before the update): two days ago both peeked; three days ago one
  // sent a camera-roll photo (saved by its sender at the moment it was sent) and the other a peek.
  await db.query('delete from private.peek_streak_days');
  const old = (from, to, ago, saved) => db.query(
    `insert into messages(sender_id, recipient_id, kind, media_path, media_type, created_at, saved_at, saved_by)
     values($1, $2, 'snap', $3, 'photo', now() - make_interval(days => $4), case when $5 then now() - make_interval(days => $4) end, case when $5 then $1::uuid end)`,
    [users[from], users[to], `${users[from]}/snaps/old-${ago}-${from}.jpg`, ago, saved]);
  await db.query('alter table messages disable trigger user');
  try {
    await old(0, 2, 2, false);
    await old(2, 0, 2, false);
    await old(0, 2, 3, true);
    await old(2, 0, 3, false);
  } finally {
    await db.query('alter table messages enable trigger user');
  }
  await applyMigrationFile(db, MIGRATION);
  const mine = (await rows()).filter((row) => [row.low, row.high].includes(users[2]));
  assert.equal(mine.filter((row) => row.low_sent && row.high_sent).length, 1, 'only the day both sent a real peek counts');
  assert.equal(mine.length, 2);
});

test('The "from day one" file by itself turns the 2-day rule into "straight away", and can be run again', async () => {
  // The first version, as it went live: a streak only showed from 2 days.
  const firstVersion = (await db.query("select pg_get_functiondef('public.peek_streaks()'::regprocedure) as def")).rows[0].def.replace('k.days >= 1', 'k.days >= 2');
  await db.exec(firstVersion);
  await peek(0, 1);
  await peek(1, 0);
  assert.deepEqual(await streaks(0), [], 'the first version: nothing on day 1');
  await applyMigrationFile(db, '20270115000000_peek_streak_from_day_one.sql');
  await applyMigrationFile(db, '20270115000000_peek_streak_from_day_one.sql');
  assert.equal((await streakWith(0, 1)).days, 1);
  // Still only for logged-in app users.
  assert.match(await outcome(asUser(db, null, (tx) => tx.query('select peek_streaks()'), 'anon')), /permission denied/);
});
