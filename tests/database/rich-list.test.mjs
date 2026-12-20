// Gold coins 🪙, the rich list (20270221000000_rich_list.sql): the weekly board of who GAVE AWAY the most
// coins, and the crown / top-10 badges for last week's winners.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite). Invented users only.
// Gifting itself is built elsewhere, so the gifts here are put straight into the coin history.
// (The rows are written in the order the gifts happen, like the real thing: the board goes by that order.)
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { asUser, createLocalDatabase, seedUsers } from './local-db.mjs';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
// A saved birthday: 30 years old unless told otherwise. `clear` first takes the saved one away.
const birthdayById = (id, years = 30) =>
  db.query('insert into age_checks(user_id, birthday, blocked) values ($1, (current_date - make_interval(years => $2))::date, false)', [id, years]);
const birthday = async (i, years) => {
  await db.query('delete from age_checks where user_id = $1', [users[i]]);
  if (years !== null) await birthdayById(users[i], years);
};
// Everyone is an adult to start with, so they all see each other on the 'everyone' board.
const seed = async (count) => {
  await db.exec('truncate auth.users cascade; truncate private.rich_list_weeks cascade;');
  users = await seedUsers(db, count);
  for (const id of users) await birthdayById(id);
  // Everyone starts with plenty of coins (a reward from long ago), so nobody is below zero after giving.
  await db.query("insert into coin_ledger(user_id, amount, kind, created_at) select unnest($1::uuid[]), 1000000, 'reward', now() - interval '1 year'", [users]);
};
beforeEach(() => seed(8));

const as = (i, sql, args = []) => asUser(db, users[i], (tx) => tx.query(sql, args));
const refuses = (promise, pattern) => assert.rejects(promise, pattern);

// Monday 00:00 UTC of this week, and of last week.
const WEEK = 7 * 24 * 3600 * 1000;
const now = new Date();
const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - ((now.getUTCDay() + 6) % 7)));
const thisWeek = (seconds) => new Date(monday.getTime() + seconds * 1000).toISOString();
const lastWeek = (seconds) => new Date(monday.getTime() - WEEK + seconds * 1000).toISOString();
// The 5 minutes after Monday 00:00 UTC, last week isn't saved yet (by design). Checks of the saved copy skip then.
const lastWeekIsSaved = Date.now() >= monday.getTime() + 5 * 60 * 1000;

// A gift is two history rows: the sender's (minus) and the receiver's (plus).
const giftById = async (from, to, coins, at) => {
  await db.query("insert into coin_ledger(user_id, amount, kind, other_user, created_at) values ($1, $2, 'gift_sent', $3, $4)", [from, -coins, to, at]);
  await db.query("insert into coin_ledger(user_id, amount, kind, other_user, created_at) values ($1, $2, 'gift_received', $3, $4)", [to, coins, from, at]);
};
const gift = (from, to, coins, at = thisWeek(60)) => giftById(users[from], users[to], coins, at);
const board = async (i, scope = 'everyone', community = null, offset = 0) =>
  (await as(i, 'select rich_list($1, $2, $3) as r', [scope, community, offset])).rows[0].r;
const top = async (...args) => (await board(...args)).top.map((r) => [users.indexOf(r.user_id), r.rank, r.given]);
const badges = async (i, people) => (await as(i, 'select rich_badges($1::uuid[]) as r', [people])).rows[0].r;
const block = async (a, b) => {
  await db.query('alter table public.blocks disable trigger user');
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[a], users[b]]);
  await db.query('alter table public.blocks enable trigger user');
};
const ban = (i) => db.query("update auth.users set banned_until = now() + interval '1 year' where id = $1", [users[i]]);
const unban = (i) => db.query('update auth.users set banned_until = null where id = $1', [users[i]]);
const friends = (a, b) =>
  db.query("insert into friendships(requester_id, addressee_id, status, accepted_at) values ($1, $2, 'accepted', now())", [users[a], users[b]]);
const makeCommunity = async (owner, handle) =>
  (await as(owner, "select create_community($1, $2, '', 'other', $3) as id", [`Club ${handle}`, handle, users[owner]])).rows[0].id;
const join = (i, community) => as(i, 'select join_community($1, $2)', [community, users[i]]);

test('Simple ranking: whoever gave away the most is first; people who gave nothing are not on the board', async () => {
  await gift(0, 3, 500);
  await gift(1, 3, 1200);
  await gift(1, 4, 300);
  await gift(2, 3, 50);
  const b = await board(0);
  assert.deepEqual(b.top, [
    { user_id: users[1], rank: 1, given: 1500 },
    { user_id: users[0], rank: 2, given: 500 },
    { user_id: users[2], rank: 3, given: 50 },
  ]);
  assert.deepEqual(b.me, { rank: 2, given: 500 });
  assert.equal(new Date(b.week_start).getTime(), monday.getTime());
  assert.equal(new Date(b.week_end).getTime(), monday.getTime() + WEEK);
  // Someone who only received.
  assert.deepEqual((await board(3)).me, { rank: null, given: 0 });
});

test('An empty week gives an empty board', async () => {
  const b = await board(0);
  assert.deepEqual(b.top, []);
  assert.deepEqual(b.me, { rank: null, given: 0 });
});

test('Give-back rule: passing the same coins back and forth scores them once, for the one who started', async () => {
  await gift(0, 1, 1000, thisWeek(60));
  await gift(1, 0, 1000, thisWeek(120));
  // 0 really had 1,000 coins and gave them: 1,000. 1 only passed back what came in: nothing.
  assert.deepEqual(await top(0), [[0, 1, 1000]]);
  assert.deepEqual((await board(1)).me, { rank: null, given: 0 });
  // Sending the same coins out again (and again) adds nothing.
  await gift(0, 1, 1000, thisWeek(180));
  assert.deepEqual(await top(0), [[0, 1, 1000]]);
  await gift(1, 0, 1000, thisWeek(240));
  await gift(0, 1, 1000, thisWeek(300));
  assert.deepEqual(await top(0), [[0, 1, 1000]]);
});

test('Give-back rule: coins that came back to you add nothing when you send them out again', async () => {
  await gift(0, 1, 1000, thisWeek(60));
  await gift(1, 0, 400, thisWeek(120));
  assert.deepEqual(await top(0), [[0, 1, 1000]]);
  assert.deepEqual((await board(1)).me, { rank: null, given: 0 });
  // 0 sends the 400 that came back to someone else: still 1,000, not 1,400.
  await gift(0, 2, 400, thisWeek(180));
  assert.deepEqual(await top(0), [[0, 1, 1000]]);
  // 100 more of 0's own coins do count.
  await gift(0, 2, 100, thisWeek(240));
  assert.deepEqual(await top(0), [[0, 1, 1100]]);
});

test('Ping-pong: the same 100 coins sent back and forth ten times score 100, once, for the one who started', async () => {
  for (let round = 0; round < 10; round++) {
    await gift(0, 1, 100, thisWeek(60 + round * 10));
    await gift(1, 0, 100, thisWeek(61 + round * 10));
  }
  assert.deepEqual(await top(0), [[0, 1, 100]]);
  assert.deepEqual((await board(1)).me, { rank: null, given: 0 });
});

test('Coins you were sent by ANYONE before your last gift come off your score, and a score is never below zero', async () => {
  await gift(0, 1, 1000);
  await gift(2, 0, 5000);
  await gift(0, 3, 200);
  await gift(3, 0, 900);
  // 0 sent 1,200 but had been sent 5,000 by then: nothing. 3 sent 900 and had been sent 200: 700. 2 only gave.
  assert.deepEqual(await top(0), [[2, 1, 5000], [3, 2, 700]]);
  assert.deepEqual((await board(0)).me, { rank: null, given: 0 });
  assert.deepEqual((await board(1)).me, { rank: null, given: 0 });
});

test('Sending coins TO the leader does not wipe the leader\'s score', async () => {
  await gift(0, 7, 1000, thisWeek(60)); // the leader
  await gift(1, 7, 500, thisWeek(61));  // the rival
  assert.deepEqual(await top(2), [[0, 1, 1000], [1, 2, 500]]);
  // The rival sends the leader 1,000 coins. The leader gave nothing after that, so the leader's 1,000 stays.
  await gift(1, 0, 1000, thisWeek(120));
  assert.deepEqual((await board(0)).me.given, 1000);
  assert.deepEqual(await top(2), [[1, 1, 1500], [0, 2, 1000]]);
  // Any number of such gifts changes nothing for the leader.
  for (let n = 0; n < 5; n++) await gift(2, 0, 300, thisWeek(130 + n));
  assert.deepEqual((await board(0)).me.given, 1000);
  // For the owner to know (see the top of the file): when the leader gives AGAIN, the coins that came in
  // before that gift do come off (the board can't tell them from coins passed round a ring) …
  await gift(0, 7, 50, thisWeek(200));
  assert.deepEqual((await board(0)).me.given, 0);
  // … until the leader has given those coins away too. Then the old score is back, plus the 50.
  await gift(0, 7, 2500, thisWeek(260));
  assert.deepEqual((await board(0)).me.given, 1050);
});

test('A ring of three passing the same 100 coins round ten times scores 100 in all, not 3,000', async () => {
  // 0 -> 1 -> 2 -> 0, ten times, with the same 100 coins.
  for (let round = 0; round < 10; round++) {
    await gift(0, 1, 100, thisWeek(60 + round * 10));
    await gift(1, 2, 100, thisWeek(61 + round * 10));
    await gift(2, 0, 100, thisWeek(62 + round * 10));
  }
  // Only the one the coins started with has a score, and only the 100 coins that really exist.
  assert.deepEqual(await top(0), [[0, 1, 100]]);
  const scores = [];
  for (const i of [0, 1, 2]) scores.push((await board(i)).me.given);
  assert.deepEqual(scores, [100, 0, 0]);
  // A longer ring is the same: 100 for whoever started it.
  for (const [a, b] of [[3, 4], [4, 5], [5, 6], [6, 3], [3, 4], [4, 5], [5, 6], [6, 3]]) await gift(a, b, 100);
  assert.deepEqual(await top(0), [[3, 1, 100], [0, 2, 100]]);
  // Going half-way round once more: still only the 100.
  await gift(0, 1, 100, thisWeek(900));
  await gift(1, 2, 100, thisWeek(901));
  assert.deepEqual(await top(0), [[3, 1, 100], [0, 2, 100]]);
});

test('Passing coins on is not giving: only the person the coins started with scores', async () => {
  await gift(0, 1, 500);
  await gift(1, 2, 500);
  await gift(2, 3, 300);
  assert.deepEqual(await top(0), [[0, 1, 500]]);
});

test('Week boundaries: one second before Monday 00:00 UTC belongs to the old week', async () => {
  await gift(0, 2, 100, lastWeek(WEEK / 1000 - 1));
  await gift(1, 2, 70, thisWeek(0));
  await gift(3, 2, 40, lastWeek(0));
  await gift(4, 2, 999, lastWeek(-1)); // two weeks ago: on no board
  assert.deepEqual(await top(0), [[1, 1, 70]]);
  assert.deepEqual(await top(0, 'everyone', null, -1), [[0, 1, 100], [3, 2, 40]]);
});

test('Sunday and Monday: coins sent in one week and sent back in the next score only once', async () => {
  // The last minute of last week, and the first minute of this week.
  await gift(0, 1, 1000, lastWeek(WEEK / 1000 - 60));
  await gift(1, 0, 1000, thisWeek(60));
  assert.deepEqual(await top(0, 'everyone', null, -1), [[0, 1, 1000]]);
  // 1 only sent back what came in during the 7 days before this week: nothing.
  assert.deepEqual(await top(0), []);
  // And 0 sending the same coins out again this week is nothing either.
  await gift(0, 1, 1000, thisWeek(120));
  assert.deepEqual(await top(0), []);
  // Back and forth all week long: still nothing.
  for (let n = 0; n < 6; n++) await gift(n % 2 ? 0 : 1, n % 2 ? 1 : 0, 1000, thisWeek(200 + n));
  assert.deepEqual(await top(0), []);
});

test('Coins you were sent more than 7 days before the week started no longer come off your score', async () => {
  await gift(1, 0, 1000, lastWeek(-1));  // one second before last week started
  await gift(2, 3, 400, lastWeek(0));    // the first moment of last week
  await gift(0, 4, 1000, thisWeek(60));
  await gift(3, 4, 400, thisWeek(60));
  assert.deepEqual(await top(0), [[0, 1, 1000]]);
  assert.deepEqual((await board(3)).me, { rank: null, given: 0 });
});

test('week_offset: 0 is this week so far, -1 is last week; anything else is refused', async () => {
  await gift(0, 2, 100, lastWeek(3600));
  await gift(1, 2, 50, thisWeek(3600));
  const last = await board(1, 'everyone', null, -1);
  assert.deepEqual(last.top, [{ user_id: users[0], rank: 1, given: 100 }]);
  assert.deepEqual(last.me, { rank: null, given: 0 });
  assert.equal(new Date(last.week_start).getTime(), monday.getTime() - WEEK);
  assert.equal(new Date(last.week_end).getTime(), monday.getTime());
  assert.deepEqual((await board(1)).me, { rank: 1, given: 50 });
  for (const bad of [1, -2, 52, null]) {
    await refuses(board(0, 'everyone', null, bad), /Only this week and last week/);
  }
});

test('Unknown boards are refused (school is not built yet)', async () => {
  for (const bad of ['school', 'friends', '', 'EVERYONE', null]) {
    await refuses(board(0, bad), /Unknown board/);
  }
});

test('Ties: whoever reached the score first is higher, and the order is always the same', async () => {
  await gift(2, 5, 300, thisWeek(500));
  await gift(0, 5, 100, thisWeek(100));
  await gift(0, 5, 200, thisWeek(900)); // 0 reaches 300 last
  await gift(1, 5, 300, thisWeek(200)); // 1 reaches 300 first
  assert.deepEqual(await top(0), [[1, 1, 300], [2, 2, 300], [0, 3, 300]]);
  // The very same second: the gift that was written down first wins.
  await gift(4, 5, 300, thisWeek(200));
  await gift(3, 5, 300, thisWeek(200));
  const order = [[1, 1, 300], [4, 2, 300], [3, 3, 300], [2, 4, 300], [0, 5, 300]];
  assert.deepEqual(await top(0), order);
  assert.deepEqual(await top(6), order);
});

test('Ties: the time of your last gift this week decides, also when that gift added nothing', async () => {
  await gift(0, 5, 300, thisWeek(100));
  await gift(1, 5, 300, thisWeek(200));
  assert.deepEqual(await top(2), [[0, 1, 300], [1, 2, 300]]);
  // Much later 0 is sent 50 by 6 and sends them straight back: the score is still 300, but 0 finished giving later.
  await gift(6, 0, 50, thisWeek(5000));
  await gift(0, 6, 50, thisWeek(5001));
  assert.deepEqual(await top(2), [[1, 1, 300], [0, 2, 300], [6, 3, 50]]);
});

test('Community board: only its members are ranked', async () => {
  const club = await makeCommunity(0, 'givers');
  await join(1, club);
  await join(2, club);
  await gift(3, 7, 9000); // not a member
  await gift(0, 1, 100);  // a member is sent 100 …
  await gift(1, 7, 400);  // … and then gives 400 to a non-member: 300 of their own (gifts to non-members count too)
  assert.deepEqual(await top(0, 'community', club), [[1, 1, 300], [0, 2, 100]]);
  assert.deepEqual((await board(0, 'community', club)).me, { rank: 2, given: 100 });
  assert.deepEqual((await board(2, 'community', club)).me, { rank: null, given: 0 });
  // Someone who isn't a member can look (communities are open to see) but has no place on it.
  const outside = await board(3, 'community', club);
  assert.deepEqual(outside.top.map((r) => r.rank), [1, 2]);
  assert.deepEqual(outside.me, { rank: null, given: 0 });
  // On the everyone board the same people have other ranks.
  assert.deepEqual(await top(0), [[3, 1, 9000], [1, 2, 300], [0, 3, 100]]);
  // Last week's community board works the same way.
  await gift(2, 7, 30, lastWeek(60));
  await gift(4, 7, 800, lastWeek(60));
  assert.deepEqual(await top(0, 'community', club, -1), [[2, 1, 30]]);
});

test('Community board: refused without a community, for one that does not exist, and for one you were removed from', async () => {
  const club = await makeCommunity(0, 'closed');
  await join(1, club);
  await gift(0, 2, 100);
  await refuses(board(0, 'community', null), /Pick a community/);
  await refuses(board(0, 'community', '00000000-0000-4000-8000-00000000ffff'), /can't see this community/);
  await as(0, 'select remove_from_community($1, $2, $3)', [club, users[1], users[0]]);
  await refuses(board(1, 'community', club), /can't see this community/);
  assert.equal((await board(0, 'community', club)).top.length, 1);
  // For 'everyone' a community id is simply ignored.
  assert.equal((await board(1, 'everyone', club)).top.length, 1);
});

test('Blocked people are not on your board (both ways), and the places are numbered without them', async () => {
  await gift(0, 7, 500);
  await gift(1, 7, 400);
  await gift(2, 7, 300);
  await gift(3, 7, 200);
  await block(3, 1); // 3 blocked 1
  await block(0, 3); // 0 blocked 3
  assert.deepEqual(await top(3), [[2, 1, 300], [3, 2, 200]]);
  assert.deepEqual((await board(3)).me, { rank: 2, given: 200 });
  assert.deepEqual(await top(1), [[0, 1, 500], [1, 2, 400], [2, 3, 300]]);
  assert.deepEqual(await top(0), [[0, 1, 500], [1, 2, 400], [2, 3, 300]]);
  assert.deepEqual(await top(2), [[0, 1, 500], [1, 2, 400], [2, 3, 300], [3, 4, 200]]);
  // The same on a community board and on the crown.
  const club = await makeCommunity(2, 'blocks');
  for (const i of [0, 1, 3]) await join(i, club);
  assert.deepEqual(await top(3, 'community', club), [[2, 1, 300], [3, 2, 200]]);
  assert.deepEqual(await top(2, 'community', club), [[0, 1, 500], [1, 2, 400], [2, 3, 300], [3, 4, 200]]);
});

test('Banned accounts are never on a board, and never wear the crown or a badge', async () => {
  for (const [i, coins] of [[0, 900], [1, 800], [2, 700]]) {
    await gift(i, 7, coins, lastWeek(60 + i));
    await gift(i, 7, coins / 10, thisWeek(60 + i));
  }
  const club = await makeCommunity(3, 'banned');
  for (const i of [0, 1, 2]) await join(i, club);
  await ban(0);
  // This week, last week, a community board: the others move up a place.
  assert.deepEqual(await top(3), [[1, 1, 80], [2, 2, 70]]);
  assert.deepEqual(await top(3, 'everyone', null, -1), [[1, 1, 800], [2, 2, 700]]);
  assert.deepEqual(await top(3, 'community', club), [[1, 1, 80], [2, 2, 70]]);
  // The crown goes to the next person; asking about the banned account gives nothing.
  assert.deepEqual(await badges(3, users), [
    { user_id: users[1], rank: 1, given: 800 }, { user_id: users[2], rank: 2, given: 700 },
  ]);
  assert.deepEqual(await badges(3, [users[0]]), []);
  // Also for a friend of the banned account.
  await friends(0, 4);
  assert.deepEqual(await top(4), [[1, 1, 80], [2, 2, 70]]);
  assert.deepEqual(await badges(4, [users[0]]), []);
  // When the ban is over they are back where they were.
  await unban(0);
  assert.deepEqual(await top(3, 'everyone', null, -1), [[0, 1, 900], [1, 2, 800], [2, 3, 700]]);
  assert.deepEqual((await badges(3, users))[0], { user_id: users[0], rank: 1, given: 900 });
});

test('Everyone board: you only see your own age group, your friends and yourself, numbered 1, 2, 3 …', async () => {
  // 0, 1 adults · 2, 3 under 18 · 4 no birthday saved. All of them gave.
  await birthday(2, 15);
  await birthday(3, 16);
  await birthday(4, null);
  for (const [i, coins] of [[0, 500], [2, 400], [1, 300], [4, 250], [3, 200]]) await gift(i, 7, coins);
  // An adult stranger (5) sees only the adults.
  assert.deepEqual(await top(5), [[0, 1, 500], [1, 2, 300]]);
  // An under-18 sees only under-18s – and no adult strangers.
  await birthday(6, 14);
  assert.deepEqual(await top(6), [[2, 1, 400], [3, 2, 200]]);
  // You are always on your own board, at your place among the people you see.
  assert.deepEqual(await top(2), [[2, 1, 400], [3, 2, 200]]);
  assert.deepEqual((await board(3)).me, { rank: 2, given: 200 });
  assert.deepEqual((await board(1)).me, { rank: 2, given: 300 });
  // Friends are shown whatever their age: adult 1 is friends with under-18 2.
  await friends(1, 2);
  assert.deepEqual(await top(1), [[0, 1, 500], [2, 2, 400], [1, 3, 300]]);
  assert.deepEqual(await top(2), [[2, 1, 400], [1, 2, 300], [3, 3, 200]]);
  assert.deepEqual(await top(5), [[0, 1, 500], [1, 2, 300]], 'a stranger still sees no under-18');
  // No birthday saved: shown to nobody but friends, and sees nobody but friends and themselves.
  assert.deepEqual(await top(4), [[4, 1, 250]]);
  assert.deepEqual((await board(4)).me, { rank: 1, given: 250 });
  await friends(4, 3);
  assert.deepEqual(await top(4), [[4, 1, 250], [3, 2, 200]]);
  assert.deepEqual(await top(3), [[2, 1, 400], [4, 2, 250], [3, 3, 200]]);
  // Two accounts without a birthday are not "the same age group".
  await birthday(5, null);
  assert.deepEqual(await top(5), []);
  // Last week's board follows the same rule.
  await gift(0, 7, 90, lastWeek(60));
  await gift(2, 7, 80, lastWeek(61));
  assert.deepEqual(await top(6, 'everyone', null, -1), [[2, 1, 80]]);
  assert.deepEqual(await top(1, 'everyone', null, -1), [[0, 1, 90], [2, 2, 80]]);
});

test('Everyone board: a birthday changed across 18 sees no strangers and is shown to no strangers', async () => {
  // 0, 1, 5 adults · 2, 3, 6 under 18. All but 5 and 6 gave.
  for (const [i, years] of [[2, 15], [3, 16], [6, 14]]) await birthday(i, years);
  for (const [i, coins] of [[0, 500], [2, 400], [1, 300], [3, 200]]) await gift(i, 7, coins);
  assert.deepEqual(await top(1), [[0, 1, 500], [1, 2, 300]]);
  // Adult 1 changes their birthday to "16" (the real button in the app) to get onto the under-18 board.
  const sixteen = new Date(Date.UTC(now.getUTCFullYear() - 16, now.getUTCMonth(), 1)).toISOString().slice(0, 10);
  await as(1, 'select change_birthday($1::date, $2)', [sixteen, users[1]]);
  // They see no under-18 strangers (and no adult strangers either): only themselves.
  assert.deepEqual(await top(1), [[1, 1, 300]]);
  assert.deepEqual((await board(1)).me, { rank: 1, given: 300 });
  // And no stranger sees them: not the under-18s, not the adults.
  assert.deepEqual(await top(6), [[2, 1, 400], [3, 2, 200]]);
  assert.deepEqual(await top(2), [[2, 1, 400], [3, 2, 200]]);
  assert.deepEqual(await top(5), [[0, 1, 500]]);
  // Changing it back does not undo that: the change stays on record.
  const thirty = new Date(Date.UTC(now.getUTCFullYear() - 30, now.getUTCMonth(), 1)).toISOString().slice(0, 10);
  await as(1, 'select change_birthday($1::date, $2)', [thirty, users[1]]);
  assert.deepEqual(await top(1), [[1, 1, 300]]);
  assert.deepEqual(await top(5), [[0, 1, 500]]);
  assert.deepEqual(await top(6), [[2, 1, 400], [3, 2, 200]]);
  // Friends still see each other, whatever happened to the birthday.
  await friends(1, 2);
  await friends(1, 0);
  assert.deepEqual(await top(1), [[0, 1, 500], [2, 2, 400], [1, 3, 300]]);
  assert.deepEqual(await top(2), [[2, 1, 400], [1, 2, 300], [3, 3, 200]]);
  assert.deepEqual(await top(0), [[0, 1, 500], [1, 2, 300]]);
  // Last week's board follows the same rule.
  await gift(1, 7, 90, lastWeek(60));
  await gift(0, 7, 80, lastWeek(61));
  assert.deepEqual(await top(5, 'everyone', null, -1), [[0, 1, 80]]);
  assert.deepEqual(await top(0, 'everyone', null, -1), [[1, 1, 90], [0, 2, 80]]);
  // A birthday change that stays on the same side of 18 changes nothing.
  const fortyOne = new Date(Date.UTC(now.getUTCFullYear() - 41, now.getUTCMonth(), 1)).toISOString().slice(0, 10);
  await as(0, 'select change_birthday($1::date, $2)', [fortyOne, users[0]]);
  assert.deepEqual(await top(5), [[0, 1, 500]]);
  assert.deepEqual(await top(0), [[0, 1, 500], [1, 2, 300]]);
  // A community is one space for all ages: its board still shows every member.
  const club = await makeCommunity(5, 'birthdays');
  for (const i of [1, 2]) await join(i, club);
  assert.deepEqual(await top(5, 'community', club), [[2, 1, 400], [1, 2, 300]]);
});

test('A refunded account (coins below zero) is not on the board and wears no crown; the next person moves up', async () => {
  // 0 has only what they buy: 3,000 coins, bought with real money.
  await db.query('delete from coin_ledger where user_id = $1', [users[0]]);
  assert.equal((await db.query("select coin_purchase($1, 'glimpse_coins_3000', 'tx-rich') as r", [users[0]])).rows[0].r, 'added');
  // They give all of them away: 2,000 last week and 1,000 this week. 1 and 2 gave less.
  await gift(0, 7, 2000, lastWeek(60));
  await gift(1, 7, 800, lastWeek(61));
  await gift(2, 7, 700, lastWeek(62));
  await gift(0, 7, 1000, thisWeek(60));
  await gift(1, 7, 80, thisWeek(61));
  const club = await makeCommunity(3, 'refunds');
  for (const i of [0, 1]) await join(i, club);
  assert.deepEqual(await top(3), [[0, 1, 1000], [1, 2, 80]]);
  assert.deepEqual(await top(3, 'everyone', null, -1), [[0, 1, 2000], [1, 2, 800], [2, 3, 700]]);
  assert.deepEqual((await badges(3, users))[0], { user_id: users[0], rank: 1, given: 2000 });
  // Then they get their money back from Apple: their coins are 3,000 below zero.
  assert.equal((await db.query("select coin_refund('glimpse_coins_3000', 'tx-rich') as r")).rows[0].r, 'refunded');
  assert.equal(Number((await as(0, 'select my_coins() as n')).rows[0].n), -3000);
  // Off this week's board, last week's board and a community board; the others move up a place.
  assert.deepEqual(await top(3), [[1, 1, 80]]);
  assert.deepEqual(await top(3, 'everyone', null, -1), [[1, 1, 800], [2, 2, 700]]);
  assert.deepEqual(await top(3, 'community', club), [[1, 1, 80]]);
  // Not on their own board either, and not for a friend.
  assert.deepEqual((await board(0)).me, { rank: null, given: 0 });
  await friends(0, 4);
  assert.deepEqual(await top(4), [[1, 1, 80]]);
  // No crown: it goes to the next person.
  assert.deepEqual(await badges(3, users), [
    { user_id: users[1], rank: 1, given: 800 }, { user_id: users[2], rank: 2, given: 700 },
  ]);
  assert.deepEqual(await badges(0, [users[0]]), []);
  // Once they have paid the coins back (bought again) they are where they were.
  await db.query("select coin_purchase($1, 'glimpse_coins_3000', 'tx-rich-2')", [users[0]]);
  assert.deepEqual(await top(3), [[0, 1, 1000], [1, 2, 80]]);
  assert.deepEqual((await badges(3, users))[0], { user_id: users[0], rank: 1, given: 2000 });
});

test('Community board: all members are shown, whatever their age', async () => {
  const club = await makeCommunity(0, 'allages');
  for (const i of [1, 2, 3]) await join(i, club);
  await birthday(1, 15);
  await birthday(2, null);
  for (const [i, coins] of [[0, 500], [1, 400], [2, 300]]) await gift(i, 7, coins);
  const all = [[0, 1, 500], [1, 2, 400], [2, 3, 300]];
  for (const i of [0, 1, 2, 3]) assert.deepEqual(await top(i, 'community', club), all);
  // The everyone board still keeps the age groups apart.
  assert.deepEqual(await top(3), [[0, 1, 500]]);
});

test('The crown shows on any profile you can open, whatever the age – but not across a block', async () => {
  await birthday(0, 15);
  await gift(0, 7, 900, lastWeek(60));
  await gift(1, 7, 800, lastWeek(61));
  const both = [{ user_id: users[0], rank: 1, given: 900 }, { user_id: users[1], rank: 2, given: 800 }];
  assert.deepEqual(await badges(2, users), both, 'an adult sees the under-18 winner\'s crown');
  assert.deepEqual(await badges(0, users), both);
  await block(2, 0);
  await block(1, 3);
  // The blocked person is left out; the other keeps the place they really had.
  assert.deepEqual(await badges(2, users), [both[1]]);
  assert.deepEqual(await badges(0, users), both);
  assert.deepEqual(await badges(3, users), [both[0]]);
  assert.deepEqual(await badges(1, users), both);
});

test('The board stops at 50, but "me" is shown even further down', async () => {
  await seed(56);
  for (let i = 0; i < 55; i++) await gift(i, 55, 1000 - i, thisWeek(60 + i));
  const b = await board(53);
  assert.equal(b.top.length, 50);
  assert.deepEqual(b.top[0], { user_id: users[0], rank: 1, given: 1000 });
  assert.deepEqual(b.top[49], { user_id: users[49], rank: 50, given: 951 });
  assert.deepEqual(b.me, { rank: 54, given: 947 });
  assert.deepEqual((await board(55)).me, { rank: null, given: 0 });
});

test('Badges: last week\'s number 1 and numbers 2-10, nothing for 11+ and nothing for this week\'s leaders', async () => {
  await seed(14);
  for (let i = 0; i < 12; i++) await gift(i, 13, 1200 - i * 100, lastWeek(60 + i));
  await gift(12, 13, 99999, thisWeek(60)); // leads THIS week: no badge yet
  await gift(11, 13, 99999, thisWeek(61));
  const all = await badges(0, users);
  assert.equal(all.length, 10);
  assert.deepEqual(all[0], { user_id: users[0], rank: 1, given: 1200 });
  assert.deepEqual(all[9], { user_id: users[9], rank: 10, given: 300 });
  assert.deepEqual(all.map((r) => r.rank), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  // Only the people asked about; rank 11, this week's leader and a receiver get nothing.
  assert.deepEqual(await badges(5, [users[10], users[12], users[13], users[4]]), [{ user_id: users[4], rank: 5, given: 800 }]);
  assert.deepEqual(await badges(5, [users[10], users[11], users[12]]), []);
  assert.deepEqual(await badges(5, []), []);
  assert.deepEqual(await badges(5, null), []);
  // Asking twice gives the same answer, and it agrees with last week's board.
  assert.deepEqual(await badges(3, users), all);
  assert.deepEqual((await board(0, 'everyone', null, -1)).top.slice(0, 10), all);
});

test('Badges: at most 200 people per call are looked at', async () => {
  await gift(0, 1, 100, lastWeek(60));
  const filler = Array.from({ length: 200 }, (_, i) => `11111111-0000-4000-8000-${String(i).padStart(12, '0')}`);
  assert.deepEqual(await badges(1, [...filler, users[0]]), []);
  assert.deepEqual(await badges(1, [...filler.slice(1), users[0]]), [{ user_id: users[0], rank: 1, given: 100 }]);
});

test('Deleting the other account changes nothing: what came in from it still comes off', async () => {
  await gift(1, 0, 400, thisWeek(60));
  await gift(0, 1, 1000, thisWeek(120));
  await gift(2, 3, 700, thisWeek(60));
  assert.deepEqual(await top(0), [[2, 1, 700], [0, 2, 600], [1, 3, 400]]);
  await db.query('delete from auth.users where id = $1', [users[1]]);
  assert.deepEqual(await top(0), [[2, 1, 700], [0, 2, 600]]);
  // A gift to an account that is gone still counts as given (the coins really left).
  await db.query('delete from auth.users where id = $1', [users[3]]);
  await gift(0, 4, 50);
  await db.query('delete from auth.users where id = $1', [users[4]]);
  assert.deepEqual(await top(0), [[2, 1, 700], [0, 2, 650]]);
  // Passing 100 coins back and forth with a throwaway account and then deleting it: the 100 count once, not five times.
  for (let round = 0; round < 5; round++) {
    await gift(5, 6, 100, thisWeek(300 + round * 2));
    await gift(6, 5, 100, thisWeek(301 + round * 2));
  }
  await db.query('delete from auth.users where id = $1', [users[6]]);
  assert.deepEqual((await board(5)).me, { rank: 3, given: 100 });
});

test('A deleted giver drops off the board, this week and last week, and loses the crown', async () => {
  await gift(0, 5, 900, lastWeek(60));
  await gift(1, 5, 800, lastWeek(61));
  await gift(2, 5, 700, lastWeek(62));
  await gift(0, 5, 10, thisWeek(60));
  await gift(1, 5, 5, thisWeek(61));
  assert.deepEqual(await badges(5, users), [
    { user_id: users[0], rank: 1, given: 900 }, { user_id: users[1], rank: 2, given: 800 }, { user_id: users[2], rank: 3, given: 700 },
  ]);
  const gone = users[0];
  await db.query('delete from auth.users where id = $1', [gone]);
  assert.deepEqual(await badges(5, users), [
    { user_id: users[1], rank: 1, given: 800 }, { user_id: users[2], rank: 2, given: 700 },
  ]);
  assert.deepEqual(await top(5, 'everyone', null, -1), [[1, 1, 800], [2, 2, 700]]);
  assert.deepEqual(await top(5), [[1, 1, 5]]);
  assert.equal((await db.query('select count(*)::int as n from private.rich_list_scores where user_id = $1', [gone])).rows[0].n, 0);
});

test('Buying, spending, refunds, rewards and adjustments never count as giving', async () => {
  await db.query("select coin_purchase($1, 'glimpse_coins_3000', 'tx-1')", [users[0]]);
  await db.query("select private.coin_spend($1, 500, 'boost')", [users[0]]);
  await db.query("select coin_refund('glimpse_coins_3000', 'tx-1')");
  await db.query("insert into coin_ledger(user_id, amount, kind) values ($1, 50, 'reward'), ($1, -70, 'adjust'), ($1, 70, 'adjust')", [users[0]]);
  await db.query("insert into coin_ledger(user_id, amount, kind, created_at) values ($1, -300, 'spend', $2), ($1, -300, 'adjust', $2)", [users[0], lastWeek(60)]);
  assert.deepEqual(await top(0), []);
  assert.deepEqual(await top(0, 'everyone', null, -1), []);
  assert.deepEqual(await badges(0, users), []);
  await gift(0, 1, 20);
  assert.deepEqual((await board(0)).me, { rank: 1, given: 20 });
});

test('Last week is saved once and then never changes; this week is always worked out fresh', { skip: !lastWeekIsSaved }, async () => {
  await gift(0, 2, 100, lastWeek(60));
  await gift(1, 2, 60, lastWeek(61));
  assert.equal((await db.query('select count(*)::int as n from private.rich_list_weeks')).rows[0].n, 0);
  assert.deepEqual(await top(0, 'everyone', null, -1), [[0, 1, 100], [1, 2, 60]]);
  const saved = async () => (await db.query('select user_id, given::int from private.rich_list_scores order by given desc')).rows;
  assert.deepEqual(await saved(), [{ user_id: users[0], given: 100 }, { user_id: users[1], given: 60 }]);
  assert.equal((await db.query('select count(*)::int as n from private.rich_list_weeks')).rows[0].n, 1);
  // Looking again (board or badges, any number of times) saves nothing twice.
  await badges(1, users);
  await top(1, 'everyone', null, -1);
  assert.equal((await saved()).length, 2);
  // This week is not saved: a new gift shows at once.
  await gift(1, 2, 10);
  assert.deepEqual(await top(0), [[1, 1, 10]]);
  await gift(0, 2, 30);
  assert.deepEqual(await top(0), [[0, 1, 30], [1, 2, 10]]);
  assert.equal((await db.query('select count(*)::int as n from private.rich_list_weeks')).rows[0].n, 1);
});

test('Two first looks at once cannot save a week twice or wrongly', { skip: !lastWeekIsSaved }, async () => {
  await gift(0, 2, 100, lastWeek(60));
  await gift(1, 2, 60, lastWeek(61));
  const week = new Date(monday.getTime() - WEEK).toISOString();
  // Several calls started together (the second waits for the first, then sees it is done).
  const results = await Promise.all([
    badges(0, users), board(1, 'everyone', null, -1), badges(2, users),
    db.query('select private.rich_save_week($1) as ok', [week]),
    db.query('select private.rich_save_week($1) as ok', [week]),
  ]);
  assert.deepEqual(results[0], results[2]);
  assert.deepEqual(results[1].top, results[0]);
  assert.equal(results[3].rows[0].ok, true);
  assert.equal((await db.query('select count(*)::int as n from private.rich_list_weeks')).rows[0].n, 1);
  assert.equal((await db.query('select count(*)::int as n from private.rich_list_scores')).rows[0].n, 2);
  // A week with no gifts at all is saved as "empty" and not worked out again and again.
  await db.exec('truncate private.rich_list_weeks cascade; delete from coin_ledger;');
  assert.deepEqual(await badges(0, users), []);
  assert.equal((await db.query('select count(*)::int as n from private.rich_list_weeks')).rows[0].n, 1);
  // A week that is still running is never saved.
  assert.equal((await db.query('select private.rich_save_week($1) as ok', [monday.toISOString()])).rows[0].ok, false);
  assert.equal((await db.query('select count(*)::int as n from private.rich_list_weeks')).rows[0].n, 1);
});

test('Saving a new week throws the older saved weeks away', { skip: !lastWeekIsSaved }, async () => {
  const old = new Date(monday.getTime() - 2 * WEEK).toISOString();
  await db.query('insert into private.rich_list_weeks(week_start) values ($1)', [old]);
  await db.query('insert into private.rich_list_scores(week_start, user_id, given, last_at, last_id) values ($1, $2, 5, $1, 1)', [old, users[0]]);
  await gift(1, 2, 60, lastWeek(61));
  assert.deepEqual(await badges(0, users), [{ user_id: users[1], rank: 1, given: 60 }]);
  assert.deepEqual((await db.query('select user_id from private.rich_list_scores')).rows, [{ user_id: users[1] }]);
  assert.equal((await db.query('select count(*)::int as n from private.rich_list_weeks')).rows[0].n, 1);
});

test('The app cannot read or write the saved scores, nor call the server-only functions', async () => {
  await gift(0, 1, 100, lastWeek(60));
  await badges(0, users);
  const week = lastWeek(0);
  await refuses(as(0, 'select * from private.rich_list_scores'), /permission denied/);
  await refuses(as(0, 'select * from private.rich_list_weeks'), /permission denied/);
  await refuses(as(0, 'insert into private.rich_list_weeks(week_start) values ($1)', [week]), /permission denied/);
  await refuses(as(0, 'insert into private.rich_list_scores(week_start, user_id, given, last_at, last_id) values ($1, $2, 1000000, $1, 1)', [week, users[0]]), /permission denied/);
  await refuses(as(0, 'update private.rich_list_scores set given = 1000000'), /permission denied/);
  await refuses(as(0, 'delete from private.rich_list_scores'), /permission denied/);
  await refuses(as(0, 'delete from private.rich_list_weeks'), /permission denied/);
  await refuses(as(0, 'select private.rich_save_week($1)', [week]), /permission denied/);
  await refuses(as(0, 'select * from private.rich_scores_live($1, now())', [week]), /permission denied/);
  await refuses(as(0, 'select * from private.rich_scores($1, false)', [week]), /permission denied/);
  await refuses(as(0, 'select private.rich_week_start(0)'), /permission denied/);
  // Still can't write gifts into the history itself.
  await refuses(as(0, "insert into coin_ledger(user_id, amount, kind, other_user) values ($1, -5, 'gift_sent', $2)", [users[0], users[1]]), /permission denied/);
  assert.deepEqual(await badges(1, users), [{ user_id: users[0], rank: 1, given: 100 }]);
});

test('Visitors who are not logged in get nothing', async () => {
  const anon = (sql, args = []) => asUser(db, null, (tx) => tx.query(sql, args), 'anon');
  await refuses(anon("select rich_list('everyone')"), /permission denied/);
  await refuses(anon('select rich_badges($1::uuid[])', [users]), /permission denied/);
  await refuses(asUser(db, null, (tx) => tx.query("select rich_list('everyone')")), /log in again/);
  await refuses(asUser(db, null, (tx) => tx.query('select rich_badges($1::uuid[])', [users])), /log in again/);
});
