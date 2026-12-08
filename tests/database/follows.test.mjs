// Followers and Following (supabase/migrations/20270202000000_follows.sql, the owner 8 Dec 2026).
// Follow back = friends. Someone who follows you but isn't followed back sees only your "Everyone" posts and
// stories. Private accounts and under-18s (or no birthday) always get a follow REQUEST they must accept. Adults with
// a public account: a follow counts at once. The App Store app keeps using public.friendships, and the follows
// follow along.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users.
// Nothing here talks to a live project.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { applyMigrationFile, asUser, createLocalDatabase, friend, migrationSql, seedUsers } from './local-db.mjs';

const MIGRATION = '20270202000000_follows.sql';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects, net.sent restart identity;');
  users = await seedUsers(db, 10);
  // Everyone is an adult with a public account and a phone for pushes, unless a test says otherwise.
  for (let i = 0; i < users.length; i += 1) {
    await birthday(i, 30);
    // Every phone has the new app (it can open follow notifications), unless a test says otherwise.
    await db.query('insert into push_tokens(token, user_id, platform, can_follows) values ($1, $2, $3, true)', [`ExponentPushToken[qa-follow-${i}]`, users[i], 'ios']);
  }
});

const as = (i, sql, args = [], role = 'authenticated') => asUser(db, users[i], (tx) => tx.query(sql, args), role);
const outcome = (work) => work.then(() => 'ok', (error) => error.message);
const birthday = (i, years) => db.query("insert into age_checks(user_id, birthday, blocked) values ($1, (current_date - make_interval(years => $2))::date, $3) on conflict (user_id) do update set birthday = excluded.birthday, blocked = excluded.blocked", [users[i], years, years < 18]);
const noBirthday = (i) => db.query('delete from age_checks where user_id = $1', [users[i]]);
const makePrivate = (i) => db.query('update profiles set is_private = true where id = $1', [users[i]]);
const follow = async (i, j, expected = users[i]) => (await as(i, 'select follow($1, $2) as r', [users[j], expected])).rows[0].r;
const answer = async (i, j, yes) => (await as(i, 'select answer_follow_request($1, $2, $3) as r', [users[j], yes, users[i]])).rows[0].r;
const unfollow = (i, j) => as(i, 'select unfollow($1, $2)', [users[j], users[i]]);
const removeFollower = (i, j) => as(i, 'select remove_follower($1, $2)', [users[j], users[i]]);
const state = async (i, j) => (await db.query('select status from follows where follower_id = $1 and followee_id = $2', [users[i], users[j]])).rows[0]?.status ?? null;
const friendship = async (i, j) => (await db.query(
  'select requester_id, addressee_id, status from friendships where least(requester_id, addressee_id) = least($1::uuid, $2::uuid) and greatest(requester_id, addressee_id) = greatest($1::uuid, $2::uuid)',
  [users[i], users[j]])).rows[0] ?? null;
const areFriends = async (i, j) => (await db.query('select private.are_friends($1, $2) as r', [users[i], users[j]])).rows[0].r;
const pushes = async () => (await db.query('select body from net.sent order by id')).rows.flatMap((r) => r.body)
  .map((p) => ({ to: users[Number(p.to.match(/qa-follow-(\d+)/)[1])], title: p.title, body: p.body, data: p.data }));
const clearPushes = () => db.query('truncate net.sent restart identity');
const counts = async (viewer, person) => (await as(viewer, 'select follow_counts($1) as r', [users[person]])).rows[0].r;
const list = async (viewer, person, which = 'followers', howMany = 50, beforeAt = null, beforeId = null) =>
  (await as(viewer, `select ${which}_of($1, $2, $3, $4) as r`, [users[person], howMany, beforeAt, beforeId])).rows[0].r;
const ids = (rows) => rows.map((r) => users.indexOf(r.id)).sort((a, b) => a - b);

// A post or story made the way the app makes it: as the poster, through the table's own rules.
async function share(i, audience, { story = false } = {}) {
  const id = randomUUID();
  const media = `${users[i]}/${story ? 'stories' : 'posts'}/${randomUUID()}.jpg`;
  await as(i, `insert into ${story ? 'stories' : 'posts'}(id, user_id, media_path, audience) values ($1, $2, $3, $4)`, [id, users[i], media, audience]);
  return { id, media };
}
const sees = async (i, id, table = 'posts') => (await as(i, `select 1 from ${table} where id = $1`, [id])).rows.length === 1;
const canOpen = async (i, file) => (await as(i, 'select private.can_read_media($1) as ok', [file])).rows[0].ok;

// ---------------------------------------------------------------------------
// 1. Following
// ---------------------------------------------------------------------------

test('An adult with a public account: the follow counts at once, with one "started following you" push', async () => {
  assert.equal(await follow(0, 1), 'following');
  assert.equal(await state(0, 1), 'accepted');
  assert.equal(await state(1, 0), null);
  assert.equal(await friendship(0, 1), null, 'one way is not friends');
  assert.equal(await areFriends(0, 1), false);
  const sent = await pushes();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, users[1]);
  assert.equal(sent[0].title, 'New follower 👋');
  assert.equal(sent[0].body, 'QA 0 started following you');
  assert.deepEqual(sent[0].data, { type: 'follows', from: users[0] });
  // Again: the same answer, nothing changes, no second push.
  assert.equal(await follow(0, 1), 'following');
  assert.equal((await db.query('select count(*)::int as n from follows')).rows[0].n, 1);
  assert.equal((await pushes()).length, 1);
});

test('Follow back = friends: a real friendship row, are_friends is true, and ONE push', async () => {
  await follow(0, 1);
  await clearPushes();
  assert.equal(await follow(1, 0), 'friends');
  assert.equal(await state(1, 0), 'accepted');
  const row = await friendship(0, 1);
  assert.equal(row.status, 'accepted');
  assert.equal(row.addressee_id, users[1], 'the person acting accepts it');
  assert.equal(await areFriends(0, 1), true);
  assert.equal((await db.query('select private.live_friends($1, $2) as r', [users[0], users[1]])).rows[0].r, true);
  const sent = await pushes();
  assert.deepEqual(sent.map((p) => [p.to, p.title, p.body]), [[users[0], 'You have a new friend 🎉', 'QA 1 followed you back - you\'re friends now']]);
  assert.deepEqual(sent[0].data, { type: 'friends' });
  // Friends can now chat, like before.
  assert.equal(await outcome(as(1, "insert into messages(sender_id, recipient_id, kind, body) values ($1, $2, 'text', 'hi')", [users[1], users[0]])), 'ok');
  assert.equal(await follow(0, 1), 'friends');
});

test('A private adult account gets a request; accepting it sends "accepted your follow request"', async () => {
  await makePrivate(2);
  assert.equal(await follow(0, 2), 'requested');
  assert.equal(await state(0, 2), 'pending');
  assert.deepEqual((await pushes()).map((p) => [p.to, p.title, p.body]), [[users[2], 'New follow request 👋', 'QA 0 wants to follow you']]);
  assert.equal(await follow(0, 2), 'requested', 'asking again changes nothing');
  await clearPushes();
  assert.equal(await answer(2, 0, true), 'accepted');
  assert.equal(await state(0, 2), 'accepted');
  assert.equal(await areFriends(0, 2), false);
  assert.deepEqual((await pushes()).map((p) => [p.to, p.title, p.body]), [[users[0], 'Follow request accepted 🎉', 'QA 2 accepted your follow request']]);
  assert.equal(await answer(2, 0, true), 'accepted', 'saying yes again is fine');
  // Following them back makes you friends (their account being private doesn't matter: they act themselves).
  assert.equal(await follow(2, 0), 'friends');
  assert.equal(await areFriends(0, 2), true);
});

test('Declining a request deletes it; following back a request does NOT accept it', async () => {
  await makePrivate(2);
  await follow(0, 2);
  // 2 follows 0 back (0 is a public adult): 2 follows 0 now, but 0's request still waits for 2's answer.
  assert.equal(await follow(2, 0), 'following');
  assert.equal(await state(0, 2), 'pending');
  assert.equal(await areFriends(0, 2), false);
  assert.equal(await answer(2, 0, false), 'declined');
  assert.equal(await state(0, 2), null);
  assert.equal(await state(2, 0), 'accepted', 'their own follow stays');
  assert.equal(await answer(2, 0, false), 'declined', 'declining again is fine');
  assert.match(await outcome(answer(2, 0, true)), /That request is gone/);
  // After a no, 0 can't ask again for 7 days: 'requested', but nothing is saved and 2 gets nothing.
  await clearPushes();
  assert.equal(await follow(0, 2), 'requested');
  assert.equal(await state(0, 2), null);
  assert.equal((await pushes()).length, 0);
  assert.match(await outcome(answer(2, 0, true)), /That request is gone/);
  // 8 days later: a new request, and accepting it makes them friends at once.
  await db.query("update private.follow_marks set said_no_at = now() - interval '8 days', last_try_at = now() - interval '8 days'");
  await follow(0, 2);
  assert.equal(await state(0, 2), 'pending');
  assert.equal(await answer(2, 0, true), 'friends');
  assert.equal(await areFriends(0, 2), true);
  const titles = (await pushes()).map((p) => p.title);
  assert.ok(titles.includes('You have a new friend 🎉'));
  assert.ok(!titles.some((t) => t === 'New friend request 👋'), 'no friend request push');
});

test('Under 18 or no birthday: always a request, even with a public account', async () => {
  await birthday(3, 15);
  await noBirthday(4);
  assert.equal(await follow(0, 3), 'requested');
  assert.equal(await follow(0, 4), 'requested');
  assert.equal(await state(0, 3), 'pending');
  assert.equal(await state(0, 4), 'pending');
  // A teen following an adult with a public account: counts at once.
  assert.equal(await follow(3, 1), 'following');
  // A teen following a teen: a request.
  await birthday(5, 14);
  assert.equal(await follow(3, 5), 'requested');
  // The teen says yes.
  assert.equal(await answer(3, 0, true), 'accepted');
  assert.equal(await state(0, 3), 'accepted');
});

test('An adult can never skip a teen\'s yes – no path makes the follow or the friendship accepted', async () => {
  await birthday(3, 15);
  assert.equal(await follow(0, 3), 'requested');
  // The teen follows the adult back: still no friends, and the adult's request still waits.
  assert.equal(await follow(3, 0), 'following');
  assert.equal(await state(0, 3), 'pending');
  assert.equal(await areFriends(0, 3), false);
  // The adult asking again, or using the old Add button, changes nothing.
  assert.equal(await follow(0, 3), 'requested');
  assert.equal((await as(0, 'select send_friend_request($1) as r', [users[3]])).rows[0].r, 'pending');
  assert.equal(await state(0, 3), 'pending');
  assert.equal((await friendship(0, 3)).status, 'pending');
  // The adult can't answer for the teen.
  assert.match(await outcome(as(0, 'select answer_follow_request($1, true, $2)', [users[3], users[3]])), /Your login has changed/);
  assert.equal(await answer(0, 3, true), 'accepted', 'answering only touches requests sent to you (the teen follows the adult)');
  assert.equal(await state(0, 3), 'pending');
  // The app's login can't write the table at all.
  assert.match(await outcome(as(0, "update follows set status = 'accepted' where follower_id = $1", [users[0]])), /permission denied/);
  assert.match(await outcome(as(0, "insert into follows(follower_id, followee_id, status) values ($1, $2, 'accepted')", [users[0], users[5]])), /permission denied/);
  assert.match(await outcome(as(0, 'delete from follows where follower_id = $1', [users[3]])), /permission denied/);
  // The helpers are not for the app.
  assert.match(await outcome(as(0, 'select private.follow_make_friends($1, $2)', [users[0], users[3]])), /permission denied/);
  assert.match(await outcome(as(0, 'select private.follows($1, $2)', [users[0], users[3]])), /permission denied/);
  // Second lock: even a server function running for the adult can't accept it, insert it or make friends.
  const asServerFor = (i, sql, args = []) => db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [users[i]]);
    return tx.query(sql, args);
  });
  assert.match(await outcome(asServerFor(0, "update follows set status = 'accepted' where follower_id = $1 and followee_id = $2", [users[0], users[3]])), /accept your follow request/);
  await db.query('delete from follows where follower_id = $1 and followee_id = $2', [users[0], users[3]]);
  assert.match(await outcome(asServerFor(0, "insert into follows(follower_id, followee_id, status) values ($1, $2, 'accepted')", [users[0], users[3]])), /accept your follow request/);
  assert.match(await outcome(asServerFor(0, "insert into follows(follower_id, followee_id, status) values ($1, $2, 'pending')", [users[6], users[3]])), /for someone else/);
  assert.match(await outcome(asServerFor(0, 'select private.follow_make_friends($1, $2)', [users[0], users[3]])), /^ok$/);
  assert.equal(await areFriends(0, 3), false, 'making friends needs both follows accepted');
  assert.match(await outcome(asServerFor(0, "update friendships set status = 'accepted' where requester_id = $1", [users[0]])), /accept your friend request/);
  assert.equal(await areFriends(0, 3), false);
  // A private adult account: the same second lock.
  await makePrivate(6);
  assert.match(await outcome(asServerFor(0, "insert into follows(follower_id, followee_id, status) values ($1, $2, 'accepted')", [users[0], users[6]])), /accept your follow request/);
  // Only the teen's yes does it: then (they already follow the adult) they are friends.
  await follow(0, 3);
  assert.equal(await answer(3, 0, true), 'friends');
  assert.equal(await areFriends(0, 3), true);
  assert.equal((await friendship(0, 3)).addressee_id, users[3], 'saved with the teen as the one saying yes');
});

test('Two teens: following each other (both accepted) makes them friends, past the under-18 check', async () => {
  await birthday(3, 15);
  await birthday(4, 16);
  assert.equal(await follow(3, 4), 'requested');
  assert.equal(await answer(4, 3, true), 'accepted');
  assert.equal(await follow(4, 3), 'requested');
  assert.equal(await answer(3, 4, true), 'friends');
  assert.equal(await areFriends(3, 4), true);
});

test('Two teens with an old friend request from the App Store app: the follow-up paths still make friends correctly', async () => {
  await birthday(3, 15);
  await birthday(4, 16);
  // 4 asks to follow 3; then 3 asks 4 to be friends in the old app. 4 accepts 3's follow request, then 3 accepts
  // 4's: friends, saved with 3 (the one acting) as the one accepting, although 3 sent the old request.
  assert.equal(await follow(4, 3), 'requested');
  assert.equal((await as(3, 'select send_friend_request($1) as r', [users[4]])).rows[0].r, 'pending');
  assert.equal(await state(3, 4), 'pending');
  // 3 says yes to 4's follow request: 4 didn't ask to be friends, so it is only a follow.
  assert.equal(await answer(3, 4, true), 'accepted');
  assert.equal((await friendship(3, 4)).status, 'pending', 'accepting a follow is not accepting the friendship');
  assert.equal((await friendship(3, 4)).requester_id, users[3]);
  // 4 says yes to 3's follow request: 3 also asked to be friends in the old app, so that is a yes to it too.
  await clearPushes();
  assert.equal(await answer(4, 3, true), 'friends');
  const row = await friendship(3, 4);
  assert.equal(row.status, 'accepted');
  assert.equal(row.addressee_id, users[4], 'the teen who said yes is the one accepting');
  assert.equal(await state(4, 3), 'accepted');
  assert.deepEqual((await pushes()).map((p) => [p.to, p.title]), [[users[3], 'You have a new friend 🎉']], 'only the friendship push');
  // Following back an old friend request says yes to it (like Add did): 5 asked 6 in the old app.
  await birthday(5, 15);
  await birthday(6, 15);
  await as(5, 'select send_friend_request($1)', [users[6]]);
  await clearPushes();
  assert.equal(await follow(6, 5), 'friends');
  assert.equal(await state(5, 6), 'accepted');
  assert.equal(await state(6, 5), 'accepted');
  assert.deepEqual((await pushes()).map((p) => [p.to, p.title]), [[users[5], 'You have a new friend 🎉']], 'only the friendship push');
});

test('Unfollow: the friendship ends but THEIR follow stays; it also takes back a request', async () => {
  await follow(0, 1);
  await follow(1, 0);
  await as(0, 'insert into close_friends(owner, friend) values ($1, $2)', [users[0], users[1]]);
  await unfollow(0, 1);
  assert.equal(await state(0, 1), null);
  assert.equal(await state(1, 0), 'accepted');
  assert.equal(await friendship(0, 1), null);
  assert.equal(await areFriends(0, 1), false);
  // 1 still follows 0, so 1 sees 0's "Everyone" story, not the close friends one (0's old list still has 1).
  const everyone = await share(0, 'everyone', { story: true });
  const close = await share(0, 'close_friends', { story: true });
  assert.equal(await sees(1, everyone.id, 'stories'), true);
  assert.equal(await sees(1, close.id, 'stories'), false);
  // Taking back a request.
  await makePrivate(2);
  await follow(0, 2);
  await unfollow(0, 2);
  assert.equal(await state(0, 2), null);
  // Unfollowing someone you don't follow is fine.
  assert.equal(await outcome(unfollow(0, 5)), 'ok');
  // An old friend request you sent in the App Store app is taken back too; one sent TO you stays.
  await makePrivate(7);
  await as(0, 'select send_friend_request($1)', [users[7]]);
  await unfollow(0, 7);
  assert.equal(await friendship(0, 7), null);
  await makePrivate(0);
  await as(8, 'select send_friend_request($1)', [users[0]]);
  await unfollow(0, 8);
  assert.equal((await friendship(0, 8)).status, 'pending');
  assert.equal(await state(8, 0), 'pending');
});

test('Remove follower: their follow goes and the friendship ends; YOUR follow stays', async () => {
  await follow(0, 1);
  await follow(1, 0);
  await removeFollower(0, 1);
  assert.equal(await state(1, 0), null);
  assert.equal(await state(0, 1), 'accepted');
  assert.equal(await friendship(0, 1), null);
  // A waiting request can be removed the same way, and their old friend request goes with it.
  await makePrivate(0);
  await as(2, 'select send_friend_request($1)', [users[0]]);
  assert.equal(await state(2, 0), 'pending');
  await removeFollower(0, 2);
  assert.equal(await state(2, 0), null);
  assert.equal(await friendship(0, 2), null);
});

test('A block removes the follows both ways (also requests), however it is made', async () => {
  await follow(0, 1);
  await follow(1, 0);
  await makePrivate(0);
  await follow(2, 0);
  assert.equal(await state(2, 0), 'pending');
  await as(0, 'select block_user($1, $2)', [users[1], users[0]]);
  await as(0, 'select block_user($1, $2)', [users[2], users[0]]);
  for (const [a, b] of [[0, 1], [1, 0], [2, 0]]) assert.equal(await state(a, b), null, `${a} -> ${b}`);
  assert.equal(await friendship(0, 1), null);
  // A block row written another way (the owner) does the same.
  await follow(3, 4);
  await follow(4, 3);
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[4], users[3]]);
  assert.equal(await state(3, 4), null);
  assert.equal(await state(4, 3), null);
  // Blocked either way: can't follow.
  assert.match(await outcome(follow(1, 0)), /You cannot follow this user/);
  assert.match(await outcome(follow(0, 1)), /You cannot follow this user/);
  assert.match(await outcome(follow(3, 4)), /You cannot follow this user/);
});

test('Who can follow: not yourself, not a banned or missing account, not banned yourself, right login only, logged in only', async () => {
  assert.match(await outcome(follow(0, 0)), /You cannot follow yourself/);
  assert.match(await outcome(as(0, 'select follow(null, $1)', [users[0]])), /You cannot follow yourself/);
  assert.match(await outcome(as(0, 'select follow($1, $2)', [randomUUID(), users[0]])), /You cannot follow this user/);
  assert.match(await outcome(follow(0, 1, users[1])), /Your login has changed/);
  assert.match(await outcome(follow(0, 1, null)), /Your login has changed/);
  await db.query("update auth.users set banned_until = now() + interval '1 day' where id = $1", [users[1]]);
  assert.match(await outcome(follow(0, 1)), /You cannot follow this user/);
  await db.query("update auth.users set banned_until = now() + interval '1 day' where id = $1", [users[0]]);
  assert.match(await outcome(follow(0, 2)), /Please log in again/);
  for (const sql of ['select follow($1, $1)', 'select unfollow($1, $1)', 'select remove_follower($1, $1)', 'select answer_follow_request($1, true, $1)', 'select follow_counts($1)', 'select followers_of($1)', 'select following_of($1)']) {
    assert.match(await outcome(as(2, sql, [users[2]], 'anon')), /permission denied/, sql);
  }
  assert.equal((await db.query('select count(*)::int as n from follows')).rows[0].n, 0);
});

test('A speed limit on following: 100 an hour, like adding people', async () => {
  const many = await (async () => {
    const out = [];
    for (let i = 10; i < 111; i += 1) {
      const id = `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`;
      await db.query('insert into auth.users(id, email, raw_user_meta_data) values ($1, $2, $3)', [id, `qa${i}@example.invalid`, { username: `qa_user_${i}` }]);
      await db.query("insert into age_checks(user_id, birthday, blocked) values ($1, current_date - interval '30 years', false)", [id]);
      out.push(id);
    }
    return out;
  })();
  for (const id of many.slice(0, 100)) await as(0, 'select follow($1, $2)', [id, users[0]]);
  assert.match(await outcome(as(0, 'select follow($1, $2)', [many[100], users[0]])), /Slow down/);
});

// ---------------------------------------------------------------------------
// 2. Who sees what
// ---------------------------------------------------------------------------

test('A follower of a PRIVATE account sees its "Everyone" posts and stories – not close friends or specific people ones', async () => {
  const OWNER = 0; const FRIEND = 1; const FOLLOWER = 5; const ASKED = 6; const STRANGER = 7;
  await makePrivate(OWNER);
  await follow(OWNER, FRIEND);
  await follow(FRIEND, OWNER);
  await answer(OWNER, FRIEND, true);
  assert.equal(await areFriends(OWNER, FRIEND), true);
  await follow(FOLLOWER, OWNER);
  await answer(OWNER, FOLLOWER, true);
  await follow(ASKED, OWNER);
  // The friend and (an old leftover) the follower are on the owner's close friends list; the friend is on a list.
  await as(OWNER, 'insert into close_friends(owner, friend) values ($1, $2)', [users[OWNER], users[FRIEND]]);
  await db.query('insert into close_friends(owner, friend) values ($1, $2)', [users[OWNER], users[FOLLOWER]]);
  const listId = randomUUID();
  await as(OWNER, 'select save_audience_list($1, $2, $3)', [listId, [users[FRIEND]], users[OWNER]]);
  // An old leftover on the list too (lists are only for friends, so this can't happen through the app).
  await db.query('insert into audience_people(list_id, owner, member) values ($1, $2, $3)', [listId, users[OWNER], users[FOLLOWER]]);

  for (const story of [false, true]) {
    const table = story ? 'stories' : 'posts';
    const everyone = await share(OWNER, 'everyone', { story });
    const close = await share(OWNER, 'close_friends', { story });
    const listed = await share(OWNER, `list:${listId}`, { story });
    assert.equal(await sees(FRIEND, everyone.id, table), true, `${table}: friend, everyone`);
    assert.equal(await sees(FRIEND, close.id, table), true, `${table}: friend, close friends`);
    assert.equal(await sees(FRIEND, listed.id, table), true, `${table}: friend, list`);
    assert.equal(await sees(FOLLOWER, everyone.id, table), true, `${table}: follower, everyone`);
    assert.equal(await sees(FOLLOWER, close.id, table), false, `${table}: follower, close friends`);
    assert.equal(await sees(FOLLOWER, listed.id, table), false, `${table}: follower, list`);
    assert.equal(await canOpen(FOLLOWER, everyone.media), true, `${table}: follower opens the everyone file`);
    assert.equal(await canOpen(FOLLOWER, close.media), false, `${table}: follower can't open the close friends file`);
    assert.equal(await canOpen(FOLLOWER, listed.media), false, `${table}: follower can't open the list file`);
    for (const who of [ASKED, STRANGER]) {
      assert.equal(await sees(who, everyone.id, table), false, `${table}: ${who}, everyone`);
      assert.equal(await canOpen(who, everyone.media), false, `${table}: ${who}, everyone file`);
    }
  }
  // Likes, comments and story views follow the post / story: only on what you can see.
  const post = await share(OWNER, 'everyone');
  const close = await share(OWNER, 'close_friends');
  const story = await share(OWNER, 'everyone', { story: true });
  assert.equal(await outcome(as(FOLLOWER, 'insert into likes(post_id, user_id) values ($1, $2)', [post.id, users[FOLLOWER]])), 'ok');
  assert.equal(await outcome(as(FOLLOWER, "insert into comments(post_id, user_id, body) values ($1, $2, 'nice')", [post.id, users[FOLLOWER]])), 'ok');
  assert.match(await outcome(as(FOLLOWER, 'insert into likes(post_id, user_id) values ($1, $2)', [close.id, users[FOLLOWER]])), /row-level security/);
  assert.match(await outcome(as(STRANGER, 'insert into likes(post_id, user_id) values ($1, $2)', [post.id, users[STRANGER]])), /row-level security/);
  assert.equal(await outcome(as(FOLLOWER, 'insert into story_views(story_id, viewer_id) values ($1, $2)', [story.id, users[FOLLOWER]])), 'ok');
  assert.match(await outcome(as(STRANGER, 'insert into story_views(story_id, viewer_id) values ($1, $2)', [story.id, users[STRANGER]])), /row-level security/);
  // Nothing else that is for friends only: no chat, no map.
  assert.match(await outcome(as(FOLLOWER, "insert into messages(sender_id, recipient_id, kind, body) values ($1, $2, 'text', 'hi')", [users[FOLLOWER], users[OWNER]])), /row-level security/);
  assert.equal((await db.query('select private.live_friends($1, $2) as r', [users[OWNER], users[FOLLOWER]])).rows[0].r, false);
  // Removing the follower takes it all away again.
  await removeFollower(OWNER, FOLLOWER);
  assert.equal(await sees(FOLLOWER, post.id), false);
  assert.equal(await sees(FOLLOWER, story.id, 'stories'), false);
});

test('A public account: strangers see "Everyone" posts (as before) but stories only once they follow', async () => {
  const post = await share(0, 'everyone');
  const story = await share(0, 'everyone', { story: true });
  const close = await share(0, 'close_friends', { story: true });
  assert.equal(await sees(5, post.id), true);
  assert.equal(await sees(5, story.id, 'stories'), false);
  await follow(5, 0);
  assert.equal(await sees(5, story.id, 'stories'), true);
  assert.equal(await sees(5, close.id, 'stories'), false);
  assert.equal(await canOpen(5, story.media), true);
  // A request still waiting (a teen's account) shows nothing new.
  await birthday(3, 15);
  const teenStory = await share(3, 'everyone', { story: true });
  await follow(5, 3);
  assert.equal(await sees(5, teenStory.id, 'stories'), false);
  await answer(3, 5, true);
  assert.equal(await sees(5, teenStory.id, 'stories'), true);
});

test('Close friends needs a friendship now: an ex-friend still on the old list sees no close friends post', async () => {
  await friend(db, users[0], users[1]);
  await as(0, 'insert into close_friends(owner, friend) values ($1, $2)', [users[0], users[1]]);
  const close = await share(0, 'close_friends');
  assert.equal(await sees(1, close.id), true);
  await as(0, 'delete from friendships where requester_id = $1', [users[0]]);
  assert.equal(await sees(1, close.id), false);
});

test('The numbers: accepted only, banned not counted; null when blocked or not logged in', async () => {
  await makePrivate(0);
  await follow(1, 0);
  await follow(2, 0);
  await answer(0, 1, true);
  await follow(0, 3);
  await follow(0, 4);
  assert.deepEqual(await counts(5, 0), { followers: 1, following: 2 }, 'a stranger sees the numbers of a private account');
  assert.deepEqual(await counts(0, 0), { followers: 1, following: 2 });
  await db.query("update auth.users set banned_until = now() + interval '1 day' where id = $1", [users[4]]);
  assert.deepEqual(await counts(5, 0), { followers: 1, following: 1 });
  await as(0, 'select block_user($1, $2)', [users[5], users[0]]);
  assert.equal(await counts(5, 0), null);
  assert.equal(await counts(0, 5), null);
  assert.equal((await db.query('select follow_counts($1) as r', [users[0]])).rows[0].r, null, 'no login');
  assert.equal(await counts(5, 9).then((r) => r.followers), 0);
  assert.equal((await as(5, 'select follow_counts($1) as r', [randomUUID()])).rows[0].r, null);
});

test('The lists: yourself, or friends (like the friends list); a private account only for its followers; never blocked or banned people', async () => {
  // 0 (public) is followed by 1 (friend), 2 and 3; 0 follows 1 and 4.
  await follow(1, 0);
  await follow(0, 1);
  await follow(2, 0);
  await follow(3, 0);
  await follow(0, 4);
  assert.deepEqual(ids(await list(0, 0)), [1, 2, 3]);
  assert.deepEqual(ids(await list(0, 0, 'following')), [1, 4]);
  assert.deepEqual(ids(await list(1, 0)), [1, 2, 3], 'a friend');
  assert.deepEqual(ids(await list(1, 0, 'following')), [1, 4]);
  assert.equal(await list(2, 0), null, 'a follower who is not a friend');
  assert.equal(await list(5, 0, 'following'), null, 'a stranger');
  assert.equal((await db.query('select followers_of($1) as r', [users[0]])).rows[0].r, null, 'no login');
  // "you_follow" says how the person asking follows each one.
  await makePrivate(3);
  await follow(1, 3);
  const mine = Object.fromEntries((await list(1, 0)).map((r) => [users.indexOf(r.id), r.you_follow]));
  assert.deepEqual(mine, { 1: null, 2: null, 3: 'requested' });
  await follow(1, 2);
  assert.equal((await list(1, 0)).find((r) => r.id === users[2]).you_follow, 'following');
  // Newest first, one page at a time.
  const all = await list(0, 0);
  assert.deepEqual(all.map((r) => r.since), [...all.map((r) => r.since)].sort().reverse());
  const seen = [];
  let page = await list(0, 0, 'followers', 1);
  while (page.length) {
    seen.push(page[0].id);
    page = await list(0, 0, 'followers', 1, page[0].since, page[0].id);
  }
  assert.deepEqual(seen, all.map((r) => r.id));
  // Blocked people and banned accounts are left out.
  await as(1, 'select block_user($1, $2)', [users[2], users[1]]);
  assert.deepEqual(ids(await list(1, 0)), [1, 3]);
  await db.query("update auth.users set banned_until = now() + interval '1 day' where id = $1", [users[3]]);
  assert.deepEqual(ids(await list(0, 0)), [1, 2], 'the banned account is left out');
  // Blocked with the person: nothing.
  await as(0, 'select block_user($1, $2)', [users[6], users[0]]);
  assert.equal(await list(6, 0), null);
  // A private account: a friend is always an accepted follower, so its friends see the lists; nobody else.
  await makePrivate(0);
  assert.deepEqual(ids(await list(1, 0)), [1]);
  assert.equal(await list(4, 0), null);
});

test('A private account\'s link: only itself, friends and accepted followers. Public accounts: as before', async () => {
  const LINK = 'https://example.com/shop';
  await as(0, 'select save_my_link($1, $2)', [LINK, users[0]]);
  const seen = async (i) => (await as(i, 'select socials_of($1) as r', [users[0]])).rows[0].r?.link ?? null;
  assert.equal(await seen(5), LINK, 'public: a stranger sees it');
  await makePrivate(0);
  assert.equal(await seen(5), null, 'private: a stranger does not');
  await follow(5, 0);
  assert.equal(await seen(5), null, 'a request still waiting');
  await answer(0, 5, true);
  assert.equal(await seen(5), LINK, 'an accepted follower');
  await friend(db, users[0], users[1]);
  assert.equal(await seen(1), LINK, 'a friend');
  assert.equal(await seen(0), LINK, 'yourself');
  // The usernames stay friends only.
  await as(0, 'select save_my_socials(snapchat => $1, instagram => null, tiktok => null, expected_user_id => $2)', ['ray.snap', users[0]]);
  assert.equal((await as(5, 'select socials_of($1) as r', [users[0]])).rows[0].r.snapchat, null);
  assert.equal((await as(1, 'select socials_of($1) as r', [users[0]])).rows[0].r.snapchat, 'ray.snap');
});

test('Quick Add leaves out people you follow or asked to follow (and nothing else changes)', async () => {
  const suggested = async () => (await as(0, 'select friend_suggestions($1, 50) as r', [users[0]])).rows[0].r.map((s) => users.indexOf(s.id)).sort((a, b) => a - b);
  assert.deepEqual(await suggested(), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  await follow(0, 1);
  await makePrivate(2);
  await follow(0, 2);
  // Someone who follows YOU is still suggested (you don't follow them yet).
  await follow(3, 0);
  assert.deepEqual(await suggested(), [3, 4, 5, 6, 7, 8, 9]);
});

// ---------------------------------------------------------------------------
// 3. The App Store app (friendships) keeps the follows in step
// ---------------------------------------------------------------------------

test('Old app: Add on a public adult is a friend request; Accept, Remove friend, Decline and taking back keep them in step', async () => {
  // Add on a public adult who doesn't follow you: only a friend request (with its follow request). Nobody is made to
  // follow back (follow back = friends), and nothing counts before they say yes.
  assert.equal((await as(0, 'select send_friend_request($1) as r', [users[1]])).rows[0].r, 'pending');
  assert.equal(await state(0, 1), 'pending');
  assert.equal(await state(1, 0), null);
  assert.equal((await friendship(0, 1)).status, 'pending');
  assert.equal(await areFriends(0, 1), false);
  assert.equal((await as(0, 'select send_friend_request($1) as r', [users[1]])).rows[0].r, 'pending', 'again: nothing new');
  // They follow back: that says yes to the friend request.
  assert.equal(await follow(1, 0), 'friends');
  assert.equal(await state(1, 0), 'accepted');
  assert.equal(await areFriends(0, 1), true);
  // Add on a public adult who already follows you: a follow back, friends at once.
  await follow(8, 9);
  assert.equal((await as(9, 'select send_friend_request($1) as r', [users[8]])).rows[0].r, 'accepted');
  assert.equal(await state(9, 8), 'accepted');
  assert.equal(await areFriends(8, 9), true);
  // A request to a private account: a follow request from the one asking; Accept makes both accepted.
  await makePrivate(2);
  await as(0, 'select send_friend_request($1)', [users[2]]);
  assert.equal(await state(0, 2), 'pending');
  assert.equal(await state(2, 0), null);
  const request = (await friendship(0, 2));
  const id = (await db.query('select id from friendships where requester_id = $1 and addressee_id = $2', [request.requester_id, request.addressee_id])).rows[0].id;
  await as(2, 'select respond_to_friend_request($1, true)', [id]);
  assert.equal(await state(0, 2), 'accepted');
  assert.equal(await state(2, 0), 'accepted');
  // Remove friend (the old app deletes the row): both follows go.
  await as(0, 'delete from friendships where id = $1', [id]);
  assert.equal(await state(0, 2), null);
  assert.equal(await state(2, 0), null);
  // Decline: the follow request goes.
  await makePrivate(3);
  await as(0, 'select send_friend_request($1)', [users[3]]);
  const declined = (await db.query('select id from friendships where requester_id = $1 and addressee_id = $2', [users[0], users[3]])).rows[0].id;
  await as(3, 'select respond_to_friend_request($1, false)', [declined]);
  assert.equal(await state(0, 3), null);
  // Taking back a request (the asker deletes it): the follow request goes.
  await as(0, 'select send_friend_request($1)', [users[3]]);
  await as(0, 'delete from friendships where requester_id = $1 and addressee_id = $2', [users[0], users[3]]);
  assert.equal(await state(0, 3), null);
  // Hit ups and invite links make friendships the same way, so they follow along (any accepted friendship).
  await friend(db, users[6], users[7]);
  assert.equal(await state(6, 7), 'accepted');
  assert.equal(await state(7, 6), 'accepted');
});

test('Old app: a friend request never turns an accepted follow back into a request; declining it stops that follow too', async () => {
  await makePrivate(2);
  await follow(0, 2);
  await answer(2, 0, true);
  assert.equal(await state(0, 2), 'accepted');
  await as(0, 'select send_friend_request($1)', [users[2]]);
  assert.equal((await friendship(0, 2)).status, 'pending');
  assert.equal(await state(0, 2), 'accepted');
  const id = (await db.query('select id from friendships where requester_id = $1', [users[0]])).rows[0].id;
  // A Decline in the App Store app means "stop everything": the follow it came with goes too.
  await as(2, 'select respond_to_friend_request($1, false)', [id]);
  assert.equal(await state(0, 2), null);
  // A teen accepting in the old app: both follows accepted (the teen said yes).
  await birthday(3, 15);
  assert.equal((await as(0, 'select send_friend_request($1) as r', [users[3]])).rows[0].r, 'pending');
  assert.equal(await state(0, 3), 'pending');
  const teenRequest = (await db.query('select id from friendships where requester_id = $1 and addressee_id = $2', [users[0], users[3]])).rows[0].id;
  await as(3, 'select respond_to_friend_request($1, true)', [teenRequest]);
  assert.equal(await state(0, 3), 'accepted');
  assert.equal(await state(3, 0), 'accepted');
  // A teen adding an adult's public account in the old app: a friend request (and a follow request).
  // The adult saying yes (Accept in the old app) makes both follows accepted.
  await birthday(4, 15);
  assert.equal((await as(4, 'select send_friend_request($1) as r', [users[5]])).rows[0].r, 'pending');
  assert.equal(await state(4, 5), 'pending');
  assert.equal(await state(5, 4), null);
  const teenAsks = (await db.query('select id from friendships where requester_id = $1 and addressee_id = $2', [users[4], users[5]])).rows[0].id;
  await as(5, 'select respond_to_friend_request($1, true)', [teenAsks]);
  assert.equal(await state(5, 4), 'accepted');
  assert.equal(await areFriends(4, 5), true);
});

test('An under-18 unfollowing an older one-tap friend they never said yes to also removes that person\'s follow', async () => {
  await birthday(3, 15);
  await friend(db, users[0], users[3]);
  await db.query('insert into private.live_unconfirmed_friends(teen, other) values ($1, $2)', [users[3], users[0]]);
  await unfollow(3, 0);
  assert.equal(await state(3, 0), null);
  assert.equal(await state(0, 3), null);
  // An ordinary friend keeps their follow, but as a request again: the teen said yes to a friendship, not to a
  // one-way follow.
  await friend(db, users[1], users[3]);
  await unfollow(3, 1);
  assert.equal(await state(1, 3), 'pending');
  assert.equal(await answer(3, 1, true), 'accepted', 'the teen can say yes to it');
});

test('Follow pushes respect the "Friend requests" notification setting', async () => {
  await db.query('insert into notification_prefs(user_id, friend_requests) values ($1, false)', [users[1]]);
  await follow(0, 1);
  await follow(2, 1);
  assert.equal((await pushes()).length, 0);
});

// ---------------------------------------------------------------------------
// 4. The migration itself
// ---------------------------------------------------------------------------

test('Backfill: accepted friendships become two accepted follows, requests one follow request; nothing else changes', async () => {
  await db.query("insert into friendships(requester_id, addressee_id, status, created_at, accepted_at) values ($1, $2, 'accepted', now() - interval '10 days', now() - interval '9 days')", [users[0], users[1]]);
  await db.query("insert into friendships(requester_id, addressee_id, status, created_at) values ($1, $2, 'pending', now() - interval '3 days')", [users[2], users[3]]);
  await db.query("insert into friendships(requester_id, addressee_id, status, created_at, accepted_at) values ($1, $2, 'accepted', now() - interval '5 days', null)", [users[4], users[5]]);
  // As if the follows table had just been made: empty.
  await db.query('truncate follows');
  const friendshipsBefore = (await db.query('select * from friendships order by id')).rows;
  await applyMigrationFile(db, MIGRATION);
  const rows = (await db.query(`select follower_id, followee_id, status, created_at, accepted_at from follows order by 1, 2`)).rows;
  const view = rows.map((r) => [users.indexOf(r.follower_id), users.indexOf(r.followee_id), r.status]);
  assert.deepEqual(view.sort(), [[0, 1, 'accepted'], [1, 0, 'accepted'], [2, 3, 'pending'], [4, 5, 'accepted'], [5, 4, 'accepted']].sort());
  const f01 = (await db.query('select accepted_at from friendships where requester_id = $1', [users[0]])).rows[0].accepted_at;
  const f45 = (await db.query('select created_at from friendships where requester_id = $1', [users[4]])).rows[0].created_at;
  for (const r of rows) {
    if (r.status === 'pending') assert.equal(r.accepted_at, null);
    else if ([users[0], users[1]].includes(r.follower_id)) assert.equal(r.accepted_at.getTime(), f01.getTime());
    else assert.equal(r.accepted_at.getTime(), f45.getTime(), 'no accepted_at: the day the friendship was made');
  }
  assert.deepEqual((await db.query('select * from friendships order by id')).rows, friendshipsBefore, 'friendships unchanged');
  // Safe to run again: nothing new, nothing changed (also a follow that was changed later stays as it is).
  await db.query("update follows set created_at = now() - interval '100 days' where follower_id = $1", [users[0]]);
  const before2 = (await db.query('select * from follows order by 1, 2')).rows;
  await applyMigrationFile(db, MIGRATION);
  assert.deepEqual((await db.query('select * from follows order by 1, 2')).rows, before2);
  // And everything still works after a second run.
  assert.equal(await follow(6, 7), 'following');
});

test('The file: one transaction with a lock timeout, no backslash; RLS on; the app reads only its own rows and writes nothing', async () => {
  const sql = await migrationSql(MIGRATION);
  assert.equal(sql.includes(String.fromCharCode(92)), false, 'no backslash anywhere');
  assert.match(sql, /^begin;$/m);
  assert.match(sql, /^set local lock_timeout = '15s';$/m);
  assert.match(sql, /^commit;\s*$/m);
  const { rows } = await db.query(`select
      (select relrowsecurity from pg_class where oid = 'public.follows'::regclass) as rls,
      has_table_privilege('authenticated', 'public.follows', 'select') as can_read,
      has_table_privilege('authenticated', 'public.follows', 'insert') as can_insert,
      has_table_privilege('authenticated', 'public.follows', 'update') as can_update,
      has_table_privilege('authenticated', 'public.follows', 'delete') as can_delete,
      has_table_privilege('anon', 'public.follows', 'select') as anon_read`);
  assert.deepEqual(rows[0], { rls: true, can_read: true, can_insert: false, can_update: false, can_delete: false, anon_read: false });
  await follow(0, 1);
  await makePrivate(3);
  await follow(2, 3);
  const visible = async (i) => (await as(i, 'select follower_id, followee_id from follows')).rows.length;
  assert.equal(await visible(0), 1);
  assert.equal(await visible(1), 1);
  assert.equal(await visible(3), 1);
  assert.equal(await visible(5), 0);
  // The new functions: logged-in people only, and they run as the server (they check everything themselves).
  for (const fn of ['public.follow(uuid, uuid)', 'public.answer_follow_request(uuid, boolean, uuid)', 'public.unfollow(uuid, uuid)',
    'public.remove_follower(uuid, uuid)', 'public.follow_counts(uuid)', 'public.followers_of(uuid, integer, timestamptz, uuid)',
    'public.following_of(uuid, integer, timestamptz, uuid)', 'public.profile_about(uuid)', 'public.set_follows_push_ok(text, boolean)']) {
    const { rows: r } = await db.query(`select has_function_privilege('anon', $1, 'execute') as anon,
      has_function_privilege('authenticated', $1, 'execute') as authed,
      (select prosecdef from pg_proc where oid = $1::regprocedure) as definer`, [fn]);
    assert.deepEqual(r[0], { anon: false, authed: true, definer: true }, fn);
  }
  // Live updates for the app.
  assert.equal((await db.query("select count(*)::int as n from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'follows'")).rows[0].n, 1);
});

// ---------------------------------------------------------------------------
// 5. Review fixes (8 Dec 2026)
// ---------------------------------------------------------------------------

test('Live updates: a removed follow only carries a random id, never the two people', async () => {
  const { rows } = await db.query(`select a.attname from pg_index i
      join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
     where i.indrelid = 'public.follows'::regclass and i.indisprimary`);
  assert.deepEqual(rows.map((r) => r.attname), ['id']);
  assert.equal((await db.query("select relreplident from pg_class where oid = 'public.follows'::regclass")).rows[0].relreplident, 'd');
  // No other table sent as live updates may have a person in its key either (a removed row sends its key to
  // everyone listening). These older tables already do; they are listed so a NEW one can't slip in.
  const older = ['comment_likes', 'group_message_reactions', 'likes', 'locations', 'message_reactions'];
  const { rows: keyed } = await db.query(`select distinct c.relname
      from pg_publication_tables t
      join pg_class c on c.relname = t.tablename and c.relnamespace = 'public'::regnamespace
      join pg_index i on i.indrelid = c.oid and i.indisprimary
      join pg_constraint k on k.conrelid = c.oid and k.contype = 'f' and k.conkey <@ i.indkey::int2[]
     where t.pubname = 'supabase_realtime' and k.confrelid in ('public.profiles'::regclass, 'auth.users'::regclass)
     order by 1`);
  assert.deepEqual(keyed.map((r) => r.relname).filter((n) => !older.includes(n)), []);
  // The two people are still one row at most.
  await follow(0, 1);
  assert.match(await outcome(db.query("insert into follows(follower_id, followee_id, status) values ($1, $2, 'pending')", [users[0], users[1]])), /duplicate key|follows_pair/);
});

test('Follow, unfollow, follow again in a loop: one push a day, and the speed limit counts people tried, also taken back', async () => {
  await birthday(3, 15);
  for (let n = 0; n < 50; n += 1) {
    assert.equal(await follow(0, 1), 'following');
    await unfollow(0, 1);
    assert.equal(await follow(0, 3), 'requested');
    await unfollow(0, 3);
  }
  const sent = await pushes();
  assert.deepEqual(sent.map((p) => [p.to, p.title]), [[users[1], 'New follower 👋'], [users[3], 'New follow request 👋']]);
  // The next day the push comes again.
  await db.query("update private.follow_marks set last_try_at = now() - interval '25 hours'");
  await clearPushes();
  assert.equal(await follow(0, 1), 'following');
  assert.equal((await pushes()).length, 1);
  // Following and unfollowing 100 people (none is still followed) reaches the limit.
  const many = [];
  for (let i = 10; i < 111; i += 1) {
    const id = `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`;
    await db.query('insert into auth.users(id, email, raw_user_meta_data) values ($1, $2, $3)', [id, `qa${i}@example.invalid`, { username: `qa_user_${i}` }]);
    await db.query("insert into age_checks(user_id, birthday, blocked) values ($1, current_date - interval '30 years', false)", [id]);
    many.push(id);
  }
  await db.query("update private.follow_marks set last_try_at = now() - interval '25 hours'");
  for (const id of many.slice(0, 100)) {
    await as(0, 'select follow($1, $2)', [id, users[0]]);
    await as(0, 'select unfollow($1, $2)', [id, users[0]]);
  }
  assert.equal((await db.query('select count(*)::int as n from follows where follower_id = $1 and followee_id = any($2::uuid[])', [users[0], many])).rows[0].n, 0);
  assert.match(await outcome(as(0, 'select follow($1, $2)', [many[100], users[0]])), /Slow down/);
  // Old lines are cleared (only the last 2 days are kept).
  await db.query("update private.follow_marks set last_try_at = now() - interval '3 days'");
  await follow(0, 2);
  assert.equal((await db.query('select count(*)::int as n from private.follow_marks')).rows[0].n, 1);
});

test('After a no (declined, or removed as a follower) they can\'t ask again for 7 days; it ends early if you follow them', async () => {
  await birthday(3, 15);
  await follow(0, 3);
  await clearPushes();
  for (let n = 0; n < 5; n += 1) {
    assert.equal(await answer(3, 0, false), 'declined');
    assert.equal(await follow(0, 3), 'requested');
    assert.equal(await state(0, 3), null, 'nothing saved');
  }
  assert.equal((await pushes()).length, 0, 'no pushes');
  // Removing a waiting request with remove_follower is a no too.
  await makePrivate(4);
  await follow(1, 4);
  await removeFollower(4, 1);
  assert.equal(await follow(1, 4), 'requested');
  assert.equal(await state(1, 4), null);
  // The teen follows the adult: the adult may ask again at once.
  await follow(3, 0);
  assert.equal(await follow(0, 3), 'requested');
  assert.equal(await state(0, 3), 'pending');
  // A public adult who removed a follower: a follow there counts at once (anyone may follow a public adult).
  await follow(5, 6);
  await removeFollower(6, 5);
  assert.equal(await follow(5, 6), 'following');
  // The App Store app can't get round it: its Add saves nothing either, and its Decline is a no too.
  assert.equal((await as(1, 'select send_friend_request($1) as r', [users[4]])).rows[0].r, 'pending');
  assert.equal(await friendship(1, 4), null);
  await birthday(9, 15);
  await as(2, 'select send_friend_request($1)', [users[9]]);
  const asked = (await db.query('select id from friendships where requester_id = $1 and addressee_id = $2', [users[2], users[9]])).rows[0].id;
  await as(9, 'select respond_to_friend_request($1, false)', [asked]);
  await clearPushes();
  assert.equal(await follow(2, 9), 'requested');
  assert.equal(await state(2, 9), null);
  assert.equal((await as(2, 'select send_friend_request($1) as r', [users[9]])).rows[0].r, 'pending');
  assert.equal(await friendship(2, 9), null);
  assert.equal((await pushes()).length, 0);
  // Removing someone who doesn't follow you changes nothing for them.
  await makePrivate(8);
  await removeFollower(8, 7);
  assert.equal(await follow(7, 8), 'requested');
  assert.equal(await state(7, 8), 'pending');
});

test('Accepting many friend requests doesn\'t use up your follow limit; a follow back doesn\'t use up their Add limit', async () => {
  await makePrivate(0);
  for (let i = 1; i < 10; i += 1) await as(i, 'select send_friend_request($1)', [users[0]]);
  const requests = (await db.query('select id from friendships where addressee_id = $1', [users[0]])).rows;
  for (const r of requests) await as(0, 'select respond_to_friend_request($1, true)', [r.id]);
  assert.equal((await db.query('select count(*)::int as n from private.follow_marks where follower_id = $1', [users[0]])).rows[0].n, 0);
  assert.equal(await follow(0, 9), 'friends', 'and the next follow works');
  // 8 followed 9 three days ago; 9 follows back now: the friendship is dated when 8 asked.
  await db.query('delete from friendships where $1 in (requester_id, addressee_id)', [users[9]]);
  await follow(8, 9);
  await db.query("update follows set created_at = now() - interval '3 days' where follower_id = $1 and followee_id = $2", [users[8], users[9]]);
  assert.equal(await follow(9, 8), 'friends');
  const made = (await db.query('select created_at < now() - interval \'2 days\' as old from friendships where requester_id = $1 and addressee_id = $2', [users[8], users[9]])).rows[0];
  assert.equal(made.old, true);
});

test('Ending a friendship with a teen or a private account: the follow that stays becomes a request again', async () => {
  // An adult removes a teen friend as a follower: the adult's own follow of the teen needs the teen's yes again.
  await birthday(3, 15);
  await follow(0, 3);
  await answer(3, 0, true);
  await follow(3, 0);
  assert.equal(await areFriends(0, 3), true);
  const story = await share(3, 'everyone', { story: true });
  await removeFollower(0, 3);
  assert.equal(await friendship(0, 3), null);
  assert.equal(await state(0, 3), 'pending');
  assert.equal(await sees(0, story.id, 'stories'), false);
  // The same with a private adult, through the private account's own unfollow.
  await makePrivate(4);
  await friend(db, users[1], users[4]);
  const post = await share(4, 'everyone');
  await unfollow(4, 1);
  assert.equal(await state(1, 4), 'pending');
  assert.equal(await sees(1, post.id), false);
  // And through the friend removing them.
  await friend(db, users[2], users[4]);
  await removeFollower(2, 4);
  assert.equal(await state(2, 4), 'pending');
  // A public adult: the follow stays as it is.
  await friend(db, users[5], users[6]);
  await removeFollower(5, 6);
  assert.equal(await state(5, 6), 'accepted');
  // Not friends before (a one-way follow the teen accepted themselves): nothing changes.
  await follow(7, 3);
  await answer(3, 7, true);
  await unfollow(3, 7);
  assert.equal(await state(7, 3), 'accepted');
});

test('An older one-tap friend who removes the under-18 as a follower stops following them too', async () => {
  await birthday(3, 15);
  await friend(db, users[0], users[3]);
  await db.query('insert into private.live_unconfirmed_friends(teen, other) values ($1, $2)', [users[3], users[0]]);
  const story = await share(3, 'everyone', { story: true });
  await removeFollower(0, 3);
  assert.equal(await state(3, 0), null);
  assert.equal(await state(0, 3), null);
  assert.equal(await sees(0, story.id, 'stories'), false);
});

test('A birthday changed to under 18: followers who aren\'t friends become requests; friends stay', async () => {
  await follow(0, 4);
  await friend(db, users[1], users[4]);
  const story = await share(4, 'everyone', { story: true });
  assert.equal(await sees(0, story.id, 'stories'), true);
  const teenDay = (await db.query("select (current_date - interval '15 years')::date as d")).rows[0].d;
  await as(4, 'select change_birthday($1, $2)', [teenDay, users[4]]);
  assert.equal(await state(0, 4), 'pending');
  assert.equal(await sees(0, story.id, 'stories'), false);
  assert.equal(await state(1, 4), 'accepted');
  assert.equal(await areFriends(1, 4), true);
  assert.equal(await follow(2, 4), 'requested');
  // Under 18 to 18+ (or a change that stays under 18) changes nothing.
  await answer(4, 0, true);
  await as(4, 'select change_birthday($1, $2)', [(await db.query("select (current_date - interval '16 years')::date as d")).rows[0].d, users[4]]);
  assert.equal(await state(0, 4), 'accepted');
});

test('Old app: taking back or declining an Add on a public adult leaves no follow behind, and nothing is seen before a yes', async () => {
  const story = await share(1, 'everyone', { story: true });
  // Add: a request only. The asker doesn't see the "Everyone" story (stories are for friends and followers).
  assert.equal((await as(0, 'select send_friend_request($1) as r', [users[1]])).rows[0].r, 'pending');
  assert.equal(await state(0, 1), 'pending');
  assert.equal((await as(0, 'select id from stories')).rows.length, 0, 'the old app lists no story of theirs');
  // The old app's "Requested" (cancel) deletes the friend request: nothing is left.
  await as(0, 'delete from friendships where requester_id = $1 and addressee_id = $2', [users[0], users[1]]);
  assert.equal(await state(0, 1), null);
  assert.deepEqual(await counts(1, 1), { followers: 0, following: 0 });
  assert.equal(await sees(0, story.id, 'stories'), false);
  // An under-18 doing the same: nothing is left either (no hidden follow they can't undo).
  await birthday(2, 14);
  assert.equal((await as(2, 'select send_friend_request($1) as r', [users[3]])).rows[0].r, 'pending');
  await as(2, 'delete from friendships where requester_id = $1 and addressee_id = $2', [users[2], users[3]]);
  assert.equal(await state(2, 3), null);
  assert.deepEqual(await counts(3, 3), { followers: 0, following: 0 });
  // The old app's Decline: nothing is left; going private afterwards keeps everything from the asker.
  await as(4, 'select send_friend_request($1)', [users[5]]);
  const asked = (await db.query('select id from friendships where requester_id = $1 and addressee_id = $2', [users[4], users[5]])).rows[0].id;
  await as(5, 'select respond_to_friend_request($1, false)', [asked]);
  assert.equal(await state(4, 5), null);
  await makePrivate(5);
  const post = await share(5, 'everyone');
  const privateStory = await share(5, 'everyone', { story: true });
  assert.equal(await sees(4, post.id), false);
  assert.equal(await sees(4, privateStory.id, 'stories'), false);
  // A no holds for 7 days on a public account too: Add again saves nothing and sends nothing.
  await db.query('update profiles set is_private = false where id = $1', [users[5]]);
  await clearPushes();
  for (let n = 0; n < 3; n += 1) {
    assert.equal((await as(4, 'select send_friend_request($1) as r', [users[5]])).rows[0].r, 'pending');
  }
  assert.equal(await friendship(4, 5), null);
  assert.equal(await state(4, 5), null);
  assert.equal((await pushes()).length, 0);
  // A private account (new app) said yes to the follow only; the asker (App Store app, no Unfollow there) then takes
  // back their Add: their follow goes too, so "Add" in their app means what it shows.
  await makePrivate(8);
  await as(9, 'select send_friend_request($1)', [users[8]]);
  assert.equal(await answer(8, 9, true), 'accepted');
  assert.equal(await state(9, 8), 'accepted');
  await as(9, 'delete from friendships where requester_id = $1 and addressee_id = $2', [users[9], users[8]]);
  assert.equal(await state(9, 8), null);
  // Accept in the old app: friends, both follows accepted (as before).
  await as(6, 'select send_friend_request($1)', [users[7]]);
  const yes = (await db.query('select id from friendships where requester_id = $1 and addressee_id = $2', [users[6], users[7]])).rows[0].id;
  await as(7, 'select respond_to_friend_request($1, true)', [yes]);
  assert.equal(await state(6, 7), 'accepted');
  assert.equal(await state(7, 6), 'accepted');
  assert.equal(await areFriends(6, 7), true);
});

test('A teen saying yes to a follow request that came with an old friend request is NOT made friends (no chat, no map)', async () => {
  await birthday(1, 15);
  // An adult's Add in the App Store app (or an old request copied by the backfill): a friend request + follow request.
  assert.equal((await as(0, 'select send_friend_request($1) as r', [users[1]])).rows[0].r, 'pending');
  // The teen taps Accept on "Wants to follow you".
  assert.equal(await answer(1, 0, true), 'accepted');
  assert.equal(await state(0, 1), 'accepted');
  assert.equal(await state(1, 0), null, 'the teen does not follow back by accepting');
  assert.equal(await areFriends(0, 1), false);
  assert.equal((await db.query('select private.live_friends($1, $2) as r', [users[1], users[0]])).rows[0].r, false, 'no friend map');
  assert.match(await outcome(as(0, "insert into messages(sender_id, recipient_id, kind, body) values ($1, $2, 'text', 'hi')", [users[0], users[1]])), /row-level security/);
  assert.equal((await friendship(0, 1)).status, 'pending', 'their friend request waits for a follow back or a Decline');
  // The teen decides to follow back: now they are friends, saved with the teen as the one saying yes.
  assert.equal(await follow(1, 0), 'friends');
  assert.equal(await areFriends(0, 1), true);
  assert.equal((await friendship(0, 1)).addressee_id, users[1]);
});

test('Saying yes to a follow request from someone who also sent an old friend request: only the follow; Follow back makes friends', async () => {
  await makePrivate(0);
  assert.equal((await as(1, 'select send_friend_request($1) as r', [users[0]])).rows[0].r, 'pending');
  await clearPushes();
  // The app shows it as "wants to follow you": a yes lets them follow, it doesn't make friends.
  assert.equal(await answer(0, 1, true), 'accepted');
  assert.equal(await state(1, 0), 'accepted');
  assert.equal(await state(0, 1), null);
  assert.equal(await areFriends(0, 1), false);
  assert.equal((await friendship(0, 1)).status, 'pending', 'their friend request still waits');
  assert.deepEqual((await pushes()).map((p) => [p.to, p.title, p.data.type]), [[users[1], 'Follow request accepted 🎉', 'follows']]);
  // Follow back ("Follows you · wants to be friends"): friends, nothing left waiting.
  await clearPushes();
  assert.equal(await follow(0, 1), 'friends');
  assert.equal((await friendship(0, 1)).status, 'accepted');
  assert.equal(await state(0, 1), 'accepted');
  assert.equal((await db.query("select count(*)::int as n from friendships where status = 'pending'")).rows[0].n, 0);
  assert.deepEqual((await pushes()).map((p) => [p.to, p.title]), [[users[1], 'You have a new friend 🎉']]);
  // Declining instead takes the old friend request away too.
  await as(2, 'select send_friend_request($1)', [users[0]]);
  assert.equal(await answer(0, 2, false), 'declined');
  assert.equal(await friendship(0, 2), null);
});

test('The old app\'s Add can\'t make someone follow back: after an unfollow it is only a friend request', async () => {
  await follow(0, 1);
  await follow(1, 0);
  await unfollow(0, 1);
  assert.equal((await as(1, 'select send_friend_request($1) as r', [users[0]])).rows[0].r, 'pending');
  assert.equal(await state(0, 1), null);
  assert.equal(await state(1, 0), 'accepted');
  assert.equal(await areFriends(0, 1), false);
  // 0 decides: following back makes them friends.
  assert.equal(await follow(0, 1), 'friends');
});

test('Follow pushes only go to phones that can open them; "friends now" goes to every phone', async () => {
  await db.query('update push_tokens set can_follows = false');
  await follow(0, 1);
  await makePrivate(2);
  await follow(0, 2);
  assert.equal((await pushes()).length, 0);
  await follow(1, 0);
  assert.deepEqual((await pushes()).map((p) => [p.to, p.data.type]), [[users[0], 'friends']]);
  // The new app turns it on for its own phone only.
  await as(3, 'select set_follows_push_ok($1, true)', ['ExponentPushToken[qa-follow-4]']);
  await as(4, 'select set_follows_push_ok($1, true)', ['ExponentPushToken[qa-follow-4]']);
  assert.deepEqual((await db.query('select user_id from push_tokens where can_follows')).rows.map((r) => users.indexOf(r.user_id)), [4]);
  await clearPushes();
  await follow(5, 4);
  assert.deepEqual((await pushes()).map((p) => [p.to, p.title]), [[users[4], 'New follower 👋']]);
});

test('Paging works when the app turns "since" into a JavaScript date and back', async () => {
  for (const i of [1, 2, 3, 4, 5]) await follow(i, 0);
  // All five at the same millisecond, with different microseconds.
  await db.query("update follows set accepted_at = timestamptz '2026-12-01 10:00:00.123000+00' + (random() * interval '900 microseconds') where followee_id = $1", [users[0]]);
  const seen = [];
  let page = await list(0, 0, 'followers', 2);
  while (page.length) {
    seen.push(...page.map((r) => r.id));
    const last = page[page.length - 1];
    page = await list(0, 0, 'followers', 2, new Date(last.since).toISOString(), last.id);
  }
  assert.deepEqual(ids(seen.map((id) => ({ id }))), [1, 2, 3, 4, 5]);
  assert.equal(new Set(seen).size, 5);
});

test('The bio and song through profile_about: a private account\'s only for itself, friends and accepted followers', async () => {
  await db.query("update profiles set bio = 'hello', song_title = 'Song', song_artist = 'Band', song_artwork_url = 'https://is1-ssl.mzstatic.com/a.jpg', song_preview_url = 'https://audio-ssl.itunes.apple.com/p.m4a', song_link_url = 'https://music.apple.com/x' where id = $1", [users[0]]);
  const about = async (i) => (await as(i, 'select profile_about($1) as r', [users[0]])).rows[0].r;
  assert.equal((await about(5)).bio, 'hello', 'public: anyone');
  assert.equal((await about(5)).song.title, 'Song');
  await makePrivate(0);
  assert.deepEqual(await about(5), { bio: null, song: null, hidden: true });
  await follow(5, 0);
  assert.equal((await about(5)).hidden, true, 'a request still waiting');
  await answer(0, 5, true);
  assert.equal((await about(5)).bio, 'hello', 'an accepted follower');
  await friend(db, users[0], users[1]);
  assert.equal((await about(1)).song.artist, 'Band', 'a friend');
  assert.equal((await about(0)).bio, 'hello', 'yourself');
  await as(0, 'select block_user($1, $2)', [users[6], users[0]]);
  assert.equal(await about(6), null);
  assert.equal((await db.query('select profile_about($1) as r', [users[0]])).rows[0].r, null, 'no login');
  assert.match(await outcome(as(2, 'select profile_about($1)', [users[0]], 'anon')), /permission denied/);
});

// ---------------------------------------------------------------------------
// Third review
// ---------------------------------------------------------------------------

test('You asked to follow them, then they Added you in the App Store app: your yes to their follow makes you friends', async () => {
  // 0 has a private account and the App Store app. 1 (new app) asks to follow 0; then 0 taps Add on 1.
  await makePrivate(0);
  assert.equal(await follow(1, 0), 'requested');
  assert.equal((await as(0, 'select send_friend_request($1) as r', [users[1]])).rows[0].r, 'pending');
  assert.equal(await state(0, 1), 'pending');
  // 1 says yes to 0's follow request: 0's Add and 1's yes are both people's yes. Nothing is left waiting for 0,
  // whose app can't show a follow request.
  await clearPushes();
  assert.equal(await answer(1, 0, true), 'friends');
  const row = await friendship(0, 1);
  assert.equal(row.status, 'accepted');
  assert.deepEqual([row.requester_id, row.addressee_id], [users[0], users[1]], 'accepted by the one it was sent to');
  assert.equal(await state(0, 1), 'accepted');
  assert.equal(await state(1, 0), 'accepted');
  assert.equal(await areFriends(0, 1), true);
  assert.equal((await db.query("select count(*)::int as n from follows where status = 'pending'")).rows[0].n, 0);
  assert.deepEqual((await pushes()).map((p) => [p.to, p.title, p.data.type]), [[users[0], 'You have a new friend 🎉', 'friends']], 'only the friendship push');
  // Under 18 it is the teen's own yes either way: a teen saying yes, and a teen who Added.
  await makePrivate(2);
  await birthday(3, 15);
  assert.equal(await follow(3, 2), 'requested');
  assert.equal((await as(2, 'select send_friend_request($1) as r', [users[3]])).rows[0].r, 'pending');
  assert.equal(await answer(3, 2, true), 'friends');
  assert.equal((await friendship(2, 3)).addressee_id, users[3]);
  assert.equal((await db.query('select private.live_friends($1, $2) as r', [users[3], users[2]])).rows[0].r, true);
  await birthday(4, 16);
  assert.equal(await follow(5, 4), 'requested');
  assert.equal((await as(4, 'select send_friend_request($1) as r', [users[5]])).rows[0].r, 'pending');
  assert.equal(await answer(5, 4, true), 'friends');
  assert.equal((await friendship(4, 5)).requester_id, users[4], 'the teen asked');
  // Without a request of your own, a yes is still only a yes to the follow.
  await as(6, 'select send_friend_request($1)', [users[7]]);
  assert.equal(await answer(7, 6, true), 'accepted');
  assert.equal(await areFriends(6, 7), false);
});

test('Declining an old friend request (App Store Decline, or the new app\'s ✕) also stops the asker\'s follow you said yes to', async () => {
  // 0 (App Store app) taps Add on 1; 1 (new app) says yes to the follow, then ✕ on the friend request.
  assert.equal((await as(0, 'select send_friend_request($1) as r', [users[1]])).rows[0].r, 'pending');
  assert.equal(await answer(1, 0, true), 'accepted');
  assert.equal(await state(0, 1), 'accepted');
  const id = (await db.query('select id from friendships where requester_id = $1 and addressee_id = $2', [users[0], users[1]])).rows[0].id;
  await as(1, 'select respond_to_friend_request($1, false)', [id]);
  // Nothing is left behind that 0's app can't show or undo.
  assert.equal(await friendship(0, 1), null);
  assert.equal(await state(0, 1), null);
  assert.deepEqual(await counts(1, 1), { followers: 0, following: 0 });
  // It is a no: Add again saves nothing for 7 days, and 1 gets nothing.
  await clearPushes();
  assert.equal((await as(0, 'select send_friend_request($1) as r', [users[1]])).rows[0].r, 'pending');
  assert.equal(await friendship(0, 1), null);
  assert.equal((await pushes()).length, 0);
  // 1's own follow of 0 (if any) is not touched by 1's no.
  await as(2, 'select send_friend_request($1)', [users[3]]);
  await answer(3, 2, true);
  await follow(3, 2);
  assert.equal(await areFriends(2, 3), true, 'following back made them friends');
  await as(4, 'select send_friend_request($1)', [users[5]]);
  await answer(5, 4, true);
  assert.equal(await follow(6, 5), 'following');
  const other = (await db.query('select id from friendships where requester_id = $1 and addressee_id = $2', [users[4], users[5]])).rows[0].id;
  await as(5, 'select respond_to_friend_request($1, false)', [other]);
  assert.equal(await state(4, 5), null);
  assert.equal(await state(6, 5), 'accepted', 'other followers stay');
});

test('"Get a new link" takes away waiting requests from your old link, but never a follower you said yes to', async () => {
  // Notes of earlier links (kept by other tests here for the same test users) would stop the invite link working.
  await db.query('truncate private.past_links, private.invite_accepts');
  await db.query('update profiles set is_private = true where id = $1', [users[0]]);
  const code = (await as(0, 'select my_invite_code() as code')).rows[0].code;
  // 1 and 2 use 0's link (0 is private: requests). 0 says yes to 1's follow, not to 2's.
  await as(1, 'select accept_invite($1, $2)', [code, users[1]]);
  await as(2, 'select accept_invite($1, $2)', [code, users[2]]);
  assert.equal(await answer(0, 1, true), 'accepted');
  assert.equal(await state(1, 0), 'accepted');
  assert.equal(await state(2, 0), 'pending');
  await as(0, 'select reset_invite_code()');
  assert.equal(await state(1, 0), 'accepted', 'the follower 0 said yes to stays');
  assert.equal(await state(2, 0), null, 'the waiting request from the old link goes');
  // It is not a no to anyone: no 7-day wait.
  const marks = (await db.query('select count(*)::int as n from private.follow_marks where followee_id = $1 and said_no_at is not null', [users[0]])).rows[0].n;
  assert.equal(marks, 0);
  // The flag is only for that one change: a real decline later in the same session still stops the follow.
  assert.equal((await db.query("select coalesce(current_setting('peekaboo.invite_reset', true), '') as v")).rows[0].v === 'on', false);
});

test('A "no" stops holding back once the one who said it reaches out, or the two become friends', async () => {
  // Old app: 1 declines 0's Add. 0's Add again saves nothing (the 7-day no).
  await as(0, 'select send_friend_request($1)', [users[1]]);
  const asked = (await db.query('select id from friendships where requester_id = $1 and addressee_id = $2', [users[0], users[1]])).rows[0].id;
  await as(1, 'select respond_to_friend_request($1, false)', [asked]);
  assert.equal((await as(0, 'select send_friend_request($1) as r', [users[1]])).rows[0].r, 'pending');
  assert.equal(await friendship(0, 1), null);
  // Then 1 changes their mind and Adds 0 (old app), and takes it back: 0's Add is a real request again.
  await as(1, 'select send_friend_request($1)', [users[0]]);
  await as(1, 'delete from friendships where requester_id = $1 and addressee_id = $2', [users[1], users[0]]);
  assert.equal((await as(0, 'select send_friend_request($1) as r', [users[1]])).rows[0].r, 'pending');
  assert.deepEqual(await friendship(0, 1), { requester_id: users[0], addressee_id: users[1], status: 'pending' });

  // 3 (private) says no to 2's follow request; later they become friends another way (an invite link, a hit up).
  await makePrivate(3);
  assert.equal(await follow(2, 3), 'requested');
  assert.equal(await answer(3, 2, false), 'declined');
  await db.query("insert into friendships(requester_id, addressee_id, status, accepted_at) values ($1, $2, 'accepted', now())", [users[3], users[2]]);
  assert.equal(await areFriends(2, 3), true);
  // They stop being friends the old way: 2 may ask to follow again at once (the old no is gone).
  await db.query('delete from friendships where requester_id = $1 and addressee_id = $2', [users[3], users[2]]);
  assert.equal(await follow(2, 3), 'requested');
  assert.equal(await state(2, 3), 'pending', 'saved this time');
});
