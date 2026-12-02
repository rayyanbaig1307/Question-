// Friend request reminders 👀 (supabase/migrations/20270118000000_friend_request_reminders.sql): one push a day, in
// the person's late afternoon, to people with a friend request waiting for more than 24 hours.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users.
// Nothing here talks to a live project, and no push leaves this machine (they land in a local table).
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { applyMigrationFile, asUser, createLocalDatabase, seedUsers } from './local-db.mjs';

const MIGRATION = '20270118000000_friend_request_reminders.sql';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects, net.sent restart identity;');
  users = await seedUsers(db, 8);
});

const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const run = async () => (await one('select private.send_friend_request_reminders() as n')).n;
// Only the reminders (making a request sends its own "New friend request" push, which is not what is tested here).
const pushes = async () => (await db.query('select body from net.sent order by id')).rows.flatMap((r) => r.body).filter((push) => push.title === 'Friend requests');
const reminder = (i) => one('select times, newest_request_at, last_sent_at from private.friend_request_reminders where user_id = $1', [users[i]]);
// A time zone (minutes from UTC, inside what a phone may save) where it is `hour` o'clock right now.
async function offsetWhereItIs(hour) {
  const utcHour = (await one("select extract(hour from now() at time zone 'UTC')::int as h")).h;
  let diff = hour - utcHour;
  if (diff > 12) diff -= 24;
  if (diff < -11) diff += 24;
  return diff * 60;
}
// This person's phone is signed up for pushes, and it is `hour` o'clock there (18 = late afternoon).
async function phone(i, hour = 18) {
  await db.query('insert into push_tokens(token, user_id, platform, utc_offset_minutes) values ($1, $2, $3, $4) on conflict (token) do update set utc_offset_minutes = excluded.utc_offset_minutes',
    [`ExponentPushToken[qa${i}]`, users[i], 'ios', hour === null ? null : await offsetWhereItIs(hour)]);
}
// A friend request from `from` to `to`, sent this many hours ago.
async function request(from, to, hoursAgo) {
  await db.query("insert into friendships(requester_id, addressee_id, status, created_at) values ($1, $2, 'pending', now() - make_interval(hours => $3))", [users[from], users[to], hoursAgo]);
}
const backdate = (i, hours) => db.query('update private.friend_request_reminders set last_sent_at = last_sent_at - make_interval(hours => $2) where user_id = $1', [users[i], hours]);

test('A request waiting for more than a day: one push, counting every request that is waiting, opening Friends', async () => {
  await phone(0);
  await request(1, 0, 30);
  await request(2, 0, 2); // newer than a day, but it is waiting too
  assert.equal(await run(), 1);
  const [push] = await pushes();
  assert.equal(push.to, 'ExponentPushToken[qa0]');
  assert.equal(push.title, 'Friend requests');
  assert.equal(push.body, 'You have 2 friend requests waiting 👀');
  assert.deepEqual(push.data, { type: 'friends' });
  assert.equal((await reminder(0)).times, 1);
  // The words for one request.
  await phone(3);
  await request(4, 3, 25);
  assert.equal(await run(), 1);
  assert.equal((await pushes()).at(-1).body, 'You have 1 friend request waiting 👀');
});

test('Nothing for a request that is less than a day old, an accepted one, or a request you SENT', async () => {
  await phone(0); await phone(1); await phone(2);
  await request(1, 0, 23); // not a day yet
  await db.query("insert into friendships(requester_id, addressee_id, status, created_at, accepted_at) values ($1, $2, 'accepted', now() - interval '3 days', now())", [users[3], users[2]]);
  await request(1, 4, 50); // user 1 sent it: user 1 is not reminded (user 4 has no phone signed up)
  assert.equal(await run(), 0);
  assert.deepEqual(await pushes(), []);
});

test('At most one reminder a day', async () => {
  await phone(0);
  await request(1, 0, 30);
  assert.equal(await run(), 1);
  // An hour later (the job runs every hour): nothing.
  await backdate(0, 1);
  assert.equal(await run(), 0);
  await backdate(0, 18);
  assert.equal(await run(), 0);
  // The next afternoon: the second one.
  await backdate(0, 5);
  assert.equal(await run(), 1);
  assert.equal((await pushes()).length, 2);
  assert.equal((await reminder(0)).times, 2);
});

test('It stops after 3 reminders – until a new request arrives', async () => {
  await phone(0);
  await request(1, 0, 30);
  for (const expected of [1, 2, 3]) {
    assert.equal(await run(), 1);
    assert.equal((await reminder(0)).times, expected);
    await backdate(0, 24);
  }
  assert.equal(await run(), 0, 'no fourth reminder for the same request');
  // A new request: reminded again (once it is waiting too, the count starts over).
  await request(2, 0, 1);
  assert.equal(await run(), 1);
  assert.equal((await reminder(0)).times, 1);
  assert.equal((await pushes()).at(-1).body, 'You have 2 friend requests waiting 👀');
});

test('Only in the late afternoon on their own clock (a phone with no time zone: North America\'s afternoon)', async () => {
  await request(1, 0, 30);
  for (const hour of [3, 9, 15, 21]) {
    await phone(0, hour);
    assert.equal(await run(), 0, `${hour}:00`);
  }
  for (const hour of [16, 20]) {
    await phone(0, hour);
    await db.query('delete from private.friend_request_reminders');
    assert.equal(await run(), 1, `${hour}:00`);
  }
  // No time zone saved: it goes by UTC-5.
  await db.query('delete from private.friend_request_reminders');
  await phone(0, null);
  const easternHour = (await one("select extract(hour from (now() at time zone 'UTC') - interval '5 hours')::int as h")).h;
  assert.equal(await run(), easternHour >= 16 && easternHour <= 20 ? 1 : 0);
});

test('The "Friend requests" switch in Settings is respected, and nothing is counted while it is off', async () => {
  await phone(0);
  await request(1, 0, 30);
  await db.query('insert into notification_prefs(user_id, friend_requests) values ($1, false)', [users[0]]);
  assert.equal(await run(), 0);
  assert.deepEqual(await pushes(), []);
  assert.equal(await reminder(0), undefined);
  // Switched back on: the reminder comes.
  await db.query('update notification_prefs set friend_requests = true where user_id = $1', [users[0]]);
  assert.equal(await run(), 1);
});

test('No phone signed up for pushes: nothing is sent or counted, so the first reminder comes once notifications are on', async () => {
  await request(1, 0, 30);
  assert.equal(await run(), 0);
  assert.equal(await reminder(0), undefined);
  await phone(0);
  assert.equal(await run(), 1);
  assert.equal((await reminder(0)).times, 1);
});

test('Requests from someone banned or blocked are not counted, and a banned person gets no reminder', async () => {
  await phone(0);
  await request(1, 0, 30); // user 1 gets banned
  await request(2, 0, 40); // user 0 blocked user 2
  await request(3, 0, 50); // user 3 blocked user 0
  await db.query("update auth.users set banned_until = now() + interval '1 day' where id = $1", [users[1]]);
  // (A block normally removes the request; these rows stand for one that is still there.)
  await db.query('alter table public.blocks disable trigger user');
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2), ($3, $1)', [users[0], users[2], users[3]]);
  await db.query('alter table public.blocks enable trigger user');
  const left = (await one("select count(*)::int as n from friendships where addressee_id = $1 and status = 'pending'", [users[0]])).n;
  assert.equal(await run(), 0, `requests still stored: ${left}`);
  // One real request more: only that one is counted.
  await request(4, 0, 26);
  assert.equal(await run(), 1);
  assert.equal((await pushes()).at(-1).body, 'You have 1 friend request waiting 👀');
  // A banned person with a request waiting gets nothing.
  await phone(5);
  await request(6, 5, 30);
  await db.query("update auth.users set banned_until = now() + interval '1 day' where id = $1", [users[5]]);
  assert.equal(await run(), 0);
});

test('The app can\'t run it or read the record; the job runs every hour on a minute of its own', async () => {
  const outcome = (work) => work.then(() => 'ok', (error) => error.message);
  for (const role of ['authenticated', 'anon']) {
    assert.match(await outcome(asUser(db, users[0], (tx) => tx.query('select private.send_friend_request_reminders()'), role)), /permission denied/);
    assert.match(await outcome(asUser(db, users[0], (tx) => tx.query('select * from private.friend_request_reminders'), role)), /permission denied/);
  }
  assert.equal((await one("select relrowsecurity as on from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'private' and c.relname = 'friend_request_reminders'")).on, true);
  assert.deepEqual((await db.query("select schedule, command from cron.job where jobname = 'peekaboo-friend-request-reminders'")).rows,
    [{ schedule: '19 * * * *', command: 'select private.send_friend_request_reminders()' }]);
  const others = (await db.query("select split_part(schedule, ' ', 1) as m from cron.job where jobname <> 'peekaboo-friend-request-reminders'")).rows.map((r) => r.m);
  assert.ok(!others.includes('19'), 'no other job runs at minute 19');
  // Running the file again keeps one job (and brings it back after the emergency off switch).
  await db.query("select cron.unschedule('peekaboo-friend-request-reminders')");
  await applyMigrationFile(db, MIGRATION);
  assert.equal((await one("select count(*)::int as n from cron.job where jobname = 'peekaboo-friend-request-reminders'")).n, 1);
});

test('Deleting an account takes its reminder record with it', async () => {
  await phone(0);
  await request(1, 0, 30);
  assert.equal(await run(), 1);
  await db.query('delete from auth.users where id = $1', [users[0]]);
  assert.equal((await one('select count(*)::int as n from private.friend_request_reminders')).n, 0);
});
