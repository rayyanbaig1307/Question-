// Safety fixes of 10 Dec 2026 (supabase/migrations/20270203000000_safety_fixes.sql), from the 9 Dec QA report:
// blocks stop comment contact, strangers can't push words onto a teen's lock screen through comments, friend
// request pushes can't be looped, and comments have a speed limit. (Quick Add for teens: friend-suggestions.test.mjs.)
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users.
// Nothing here talks to a live project.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { asUser, createLocalDatabase, friend, seedUsers } from './local-db.mjs';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects, net.sent restart identity;');
  users = await seedUsers(db, 6);
  for (let i = 0; i < users.length; i++) {
    await db.query("insert into push_tokens(token, user_id, platform) values ($1, $2, 'ios')", [`ExponentPushToken[safety-${i}]`, users[i]]);
  }
});

// 0 = post owner (adult, public), 1 = teen, 2 = adult stranger, 3 = another teen, 4 = another adult, 5 = no birthday.
const OWNER = 0, TEEN = 1, STRANGER = 2, TEEN2 = 3, ADULT = 4, NOBDAY = 5;
const outcome = (run) => run.then(() => 'ok', (error) => error.message);
const as = (i, sql, params = []) => asUser(db, users[i], (tx) => tx.query(sql, params));
const yearsAgo = async (years) => (await db.query("select (current_date - make_interval(years => $1))::date::text as d", [years])).rows[0].d;
async function birthdays() {
  for (const [i, years] of [[OWNER, 30], [TEEN, 15], [STRANGER, 40], [TEEN2, 16], [ADULT, 25]]) {
    await db.query('insert into age_checks(user_id, birthday, blocked) values ($1, $2::date, $3) on conflict (user_id) do update set birthday = excluded.birthday',
      [users[i], await yearsAgo(years), years < 18]);
  }
}
async function post(owner = OWNER) {
  await db.exec('set session_replication_role = replica');
  const row = (await db.query("insert into posts(user_id, media_path, audience) values ($1, $2, 'everyone') returning id",
    [users[owner], `${users[owner]}/posts/p-${Math.random()}.jpg`])).rows[0];
  await db.exec('set session_replication_role = origin');
  return row.id;
}
const comment = async (i, postId, body, parent = null) =>
  (await as(i, 'insert into comments(user_id, post_id, body, parent_id) values ($1, $2, $3, $4) returning id', [users[i], postId, body, parent])).rows[0].id;
const block = (a, b) => db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[a], users[b]]);
// Every push sent so far, as "who:body".
async function pushes() {
  const rows = (await db.query('select body from net.sent order by id')).rows.flatMap((r) => r.body);
  return rows.map((p) => `${users.findIndex((_, i) => p.to === `ExponentPushToken[safety-${i}]`)}:${p.body}`);
}
const clearPushes = () => db.exec('truncate net.sent restart identity');

// ---------------------------------------------------------------------------
// 2. Strangers and teens
// ---------------------------------------------------------------------------

test('An adult stranger replying to a teen\'s comment sends the teen no push (the reply itself still shows)', async () => {
  await birthdays();
  const p = await post();
  await friend(db, users[OWNER], users[TEEN]);
  const teenSaid = await comment(TEEN, p, 'so cool');
  await clearPushes();
  const reply = await comment(STRANGER, p, 'hey cutie dm me', teenSaid);
  assert.ok(reply, 'the reply is saved');
  const sent = await pushes();
  assert.ok(!sent.some((s) => s.startsWith(`${TEEN}:`)), `no push to the teen: ${sent}`);
  // The adult owner and the adult stranger are the same age group: the owner still hears about it.
  assert.deepEqual(sent, [`${OWNER}:Commented: hey cutie dm me`]);
  // Liking the teen's comment doesn't push the teen either.
  await clearPushes();
  await as(STRANGER, 'insert into comment_likes(comment_id, user_id) values ($1, $2)', [teenSaid, users[STRANGER]]);
  assert.deepEqual(await pushes(), []);
});

test('Friends, follows and the same age group still get comment pushes', async () => {
  await birthdays();
  const p = await post();
  const teenSaid = await comment(TEEN, p, 'first');
  const adultSaid = await comment(ADULT, p, 'second');
  await clearPushes();
  // Another teen replies to the teen: same age group → push.
  await comment(TEEN2, p, 'hi', teenSaid);
  assert.ok((await pushes()).includes(`${TEEN}:Replied: hi`));
  // An adult replies to an adult: push.
  await clearPushes();
  await comment(STRANGER, p, 'yo', adultSaid);
  assert.ok((await pushes()).includes(`${ADULT}:Replied: yo`));
  // The stranger becomes the teen's friend: the push goes again.
  await friend(db, users[STRANGER], users[TEEN]);
  await clearPushes();
  await comment(STRANGER, p, 'hello friend', teenSaid);
  assert.ok((await pushes()).includes(`${TEEN}:Replied: hello friend`));
});

test('No birthday saved: only friends get a comment push from you', async () => {
  await birthdays();
  const p = await post();
  await clearPushes();
  await comment(NOBDAY, p, 'who am i');
  assert.deepEqual(await pushes(), [], 'the owner is not told about a stranger with no birthday');
  await friend(db, users[NOBDAY], users[OWNER]);
  await comment(NOBDAY, p, 'friends now');
  assert.deepEqual((await pushes()).filter((x) => x.includes('Commented')), [`${OWNER}:Commented: friends now`]);
});

// ---------------------------------------------------------------------------
// 1. Blocks
// ---------------------------------------------------------------------------

test('Blocked (either way): no replies, no likes on comments and no pushes – also on a third person\'s post', async () => {
  await birthdays();
  const p = await post();
  const adultSaid = await comment(ADULT, p, 'mine');
  await block(ADULT, STRANGER);
  assert.match(await outcome(comment(STRANGER, p, 'ha', adultSaid)), /can't reply/);
  assert.match(await outcome(as(STRANGER, 'insert into comment_likes(comment_id, user_id) values ($1, $2)', [adultSaid, users[STRANGER]])), /can't like/);
  // The other way round too.
  const strangerSaid = await comment(STRANGER, p, 'me');
  assert.match(await outcome(comment(ADULT, p, 'no', strangerSaid)), /can't reply/);
  assert.match(await outcome(as(ADULT, 'insert into comment_likes(comment_id, user_id) values ($1, $2)', [strangerSaid, users[ADULT]])), /can't like/);
  // Replying to their reply inside someone else's thread: also refused. The thread itself is open.
  const other = await comment(OWNER, p, 'top');
  const nested = await comment(ADULT, p, 'inside', other);
  assert.match(await outcome(comment(STRANGER, p, 'reply to the reply', nested)), /can't reply/);
  assert.equal(await outcome(comment(STRANGER, p, 'reply to the top', other)), 'ok');
  // The person blocked on their own post: no "Commented" push.
  const adultPost = await post(ADULT);
  await db.exec('truncate blocks');
  await block(STRANGER, ADULT);
  await clearPushes();
  await db.query('update profiles set is_private = false where id = $1', [users[ADULT]]);
  const r = await outcome(comment(STRANGER, adultPost, 'sneaky'));
  if (r === 'ok') assert.deepEqual(await pushes(), []);
});

test('Blocked people can\'t nudge each other or give forfeits', async () => {
  await birthdays();
  // Nudges: both in a group, then a block.
  const g = (await db.query("insert into peek_groups(name, created_by) values ('Crew', $1) returning id", [users[ADULT]])).rows[0].id;
  for (const i of [ADULT, STRANGER]) {
    await db.query('insert into peek_group_members(group_id, user_id, joined_day) values ($1, $2, current_date)', [g, users[i]]);
  }
  const today = (await db.query('select current_date::text as d')).rows[0].d;
  assert.equal(await outcome(as(ADULT, 'select nudge_group_member($1, $2, $3::date)', [g, users[STRANGER], today])), 'ok', 'works before the block');
  await db.query('truncate nudges');
  await block(STRANGER, ADULT);
  assert.match(await outcome(as(ADULT, 'select nudge_group_member($1, $2, $3::date)', [g, users[STRANGER], today])), /can't nudge/);
  // Forfeits: a dare nomination that ran out, then a block.
  await db.exec('set session_replication_role = replica');
  const n = (await db.query(`insert into dare_nominations(dare_day, from_user, to_user, expires_at)
    values (current_date - 1, $1, $2, now() - interval '1 hour') returning id`, [users[ADULT], users[STRANGER]])).rows[0].id;
  await db.exec('set session_replication_role = origin');
  const key = (await db.query('select key from forfeit_options limit 1')).rows[0].key;
  assert.match(await outcome(as(ADULT, 'select give_forfeit($1, $2)', [n, key])), /can't give them a forfeit/);
  await db.exec('truncate blocks');
  assert.equal(await outcome(as(ADULT, 'select give_forfeit($1, $2)', [n, key])), 'ok', 'works without the block');
});

// ---------------------------------------------------------------------------
// 3. Friend request pushes can't be looped
// ---------------------------------------------------------------------------

test('Add → take back → Add again many times: one "New friend request" push a day, and every try counts', async () => {
  await birthdays();
  await db.query('update profiles set is_private = true where id = $1', [users[ADULT]]);
  for (let i = 0; i < 5; i++) {
    assert.equal(await outcome(as(STRANGER, 'select send_friend_request($1)', [users[ADULT]])), 'ok');
    await as(STRANGER, 'delete from friendships where requester_id = $1 and addressee_id = $2', [users[STRANGER], users[ADULT]]);
  }
  const sent = (await pushes()).filter((s) => s.includes('wants to be friends'));
  assert.equal(sent.length, 1, `one push only: ${sent}`);
  const tries = (await db.query('select count(*)::int as n from private.friend_request_tries where requester_id = $1', [users[STRANGER]])).rows[0].n;
  assert.equal(tries, 5, 'all 5 tries count toward the speed limit');
  // A day later it may ring once more.
  await db.query("update private.friend_request_pushes set pushed_at = now() - interval '25 hours'");
  await as(STRANGER, 'select send_friend_request($1)', [users[ADULT]]);
  assert.equal((await pushes()).filter((s) => s.includes('wants to be friends')).length, 2);
});

test('The speed limit holds even when every request is taken back', async () => {
  await birthdays();
  await db.query('update profiles set is_private = true where id = $1', [users[ADULT]]);
  await db.query(`insert into private.friend_request_tries (requester_id, addressee_id, tried_at)
    select $1, $2, now() - make_interval(secs => g) from generate_series(1, 100) g`, [users[STRANGER], users[ADULT]]);
  assert.match(await outcome(as(STRANGER, 'select send_friend_request($1)', [users[ADULT]])), /Slow down/);
  assert.equal(await outcome(as(TEEN, 'select send_friend_request($1)', [users[TEEN2]])), 'ok', 'someone else is not affected');
});

// ---------------------------------------------------------------------------
// 8. Comment speed limit
// ---------------------------------------------------------------------------

test('Comments: 10 a minute per person; one request with 500 comments is refused; the time is the server\'s', async () => {
  await birthdays();
  const p = await post();
  for (let i = 0; i < 10; i++) await comment(ADULT, p, `c${i}`);
  assert.match(await outcome(comment(ADULT, p, 'eleven')), /Slow down/);
  assert.equal(await outcome(comment(STRANGER, p, 'me too')), 'ok', 'someone else is not affected');
  // A bulk insert in one go.
  const bulk = await outcome(as(STRANGER, `insert into comments(user_id, post_id, body)
    select $1, $2, 'spam ' || g from generate_series(1, 500) g`, [users[STRANGER], p]));
  assert.match(bulk, /Slow down/);
  assert.equal((await db.query("select count(*)::int as n from comments where body like 'spam %'")).rows[0].n, 0, 'nothing of it is saved');
  // A minute later it opens again.
  await db.query("update private.comment_speed set minute_start = minute_start - interval '2 minutes'");
  assert.equal(await outcome(comment(ADULT, p, 'later')), 'ok');
  // A made-up time is replaced with the server's.
  const at = (await as(TEEN, "insert into comments(user_id, post_id, body, created_at) values ($1, $2, 'old', '2000-01-01') returning created_at", [users[TEEN], p])).rows[0].created_at;
  assert.ok(new Date(at).getFullYear() > 2020);
  // The day limit: 300.
  await db.query("update private.comment_speed set day_count = 300, minute_count = 0 where user_id = $1", [users[ADULT]]);
  assert.match(await outcome(comment(ADULT, p, 'too many today')), /Slow down/);
});
