// Choose who sees a post: "Specific people" (supabase/migrations/20270124000000_post_audience_people.sql).
// A post (or story) shared with a few ticked friends can only be loaded by them – the row, the files, the blurry
// preview, likes, comments, "Who peeked" and the profile's post count – and the two older choices work as before.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users.
// Nothing here talks to a live project.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { applyMigrationFile, asUser, createLocalDatabase, friend, migrationSql, seedUsers } from './local-db.mjs';

const MIGRATION = '20270124000000_post_audience_people.sql';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects, net.sent restart identity;');
  users = await seedUsers(db, 8);
  // Private accounts, so "All friends" really means friends only here.
  await db.query('update profiles set is_private = true');
});

const as = (i, sql, args = [], role = 'authenticated') => asUser(db, users[i], (tx) => tx.query(sql, args), role);
const outcome = (work) => work.then(() => 'ok', (error) => error.message);
const makeList = async (i, people, { list = randomUUID(), expected = users[i] } = {}) => {
  const { rows } = await as(i, 'select save_audience_list($1, $2, $3) as n', [list, people.map((p) => users[p]), expected]);
  return { list, size: rows[0].n };
};
// A post made the way the app makes it: as the poster, through the table's own rules.
// A drop is written straight into the table for yesterday (the app can only post today's drop, at drop time).
async function post(i, audience, { drop = false, story = false } = {}) {
  const id = randomUUID();
  const media = `${users[i]}/${story ? 'stories' : 'posts'}/${randomUUID()}.jpg`;
  const blur = drop ? `${users[i]}/blurs/${randomUUID()}.jpg` : null;
  if (story) {
    await as(i, 'insert into stories(id, user_id, media_path, audience) values ($1, $2, $3, $4)', [id, users[i], media, audience]);
  } else if (drop) {
    await db.exec('set session_replication_role = replica');
    try {
      await db.query(
        `insert into posts(id, user_id, media_path, blur_path, drop_day, drop_offset_minutes, drop_late_seconds, audience)
         values ($1, $2, $3, $4, (now() at time zone 'utc')::date - 1, 0, 0, $5)`,
        [id, users[i], media, blur, audience]);
    } finally {
      await db.exec('set session_replication_role = origin');
    }
  } else {
    await as(i, 'insert into posts(id, user_id, media_path, audience) values ($1, $2, $3, $4)', [id, users[i], media, audience]);
  }
  return { id, media, blur };
}
const sees = async (i, id, table = 'posts') => (await as(i, `select 1 from ${table} where id = $1`, [id])).rows.length === 1;
const canOpen = async (i, file) => (await as(i, 'select private.can_read_media($1) as ok', [file])).rows[0].ok;
const whoSees = async (id, table = 'posts') => {
  const seen = [];
  for (let i = 0; i < users.length; i += 1) if (await sees(i, id, table)) seen.push(i);
  return seen.join(',');
};

test('A post for specific people can only be loaded by them (and the poster): the row, the files, likes and comments', async () => {
  for (const i of [1, 2, 3]) await friend(db, users[0], users[i]);
  const { list, size } = await makeList(0, [1, 2]);
  assert.equal(size, 2);
  const p = await post(0, `list:${list}`);
  assert.equal(await whoSees(p.id), '0,1,2', 'friend 3 and the strangers get nothing');
  for (const i of [0, 1, 2]) assert.equal(await canOpen(i, p.media), true);
  for (const i of [3, 4]) assert.equal(await canOpen(i, p.media), false);

  // Likes and comments: only by, and only shown to, the people it was shared with.
  await as(1, 'insert into likes(user_id, post_id) values ($1, $2)', [users[1], p.id]);
  await as(2, "insert into comments(user_id, post_id, body) values ($1, $2, 'so good')", [users[2], p.id]);
  assert.match(await outcome(as(3, 'insert into likes(user_id, post_id) values ($1, $2)', [users[3], p.id])), /row-level security/);
  assert.match(await outcome(as(3, "insert into comments(user_id, post_id, body) values ($1, $2, 'hi')", [users[3], p.id])), /row-level security/);
  assert.equal((await as(1, 'select 1 from comments where post_id = $1', [p.id])).rows.length, 1);
  assert.equal((await as(3, 'select 1 from comments where post_id = $1', [p.id])).rows.length, 0);
  assert.equal((await as(3, 'select 1 from likes where post_id = $1', [p.id])).rows.length, 0);
  // It never shows in their activity either.
  assert.equal((await as(3, 'select * from my_activity()')).rows.filter((row) => JSON.stringify(row).includes(p.id)).length, 0);
});

test('A public account can limit a post too: someone who is not on the list never gets it', async () => {
  // An adult's public account (an under-18 account starts private, and no birthday always counts as private – 20270216000000_teens_private_by_default.sql).
  await db.query("insert into age_checks(user_id, birthday, blocked) values ($1, current_date - interval '30 years', false)", [users[0]]);
  await db.query('update profiles set is_private = false where id = $1', [users[0]]);
  for (const i of [1, 2]) await friend(db, users[0], users[i]);
  const open = await post(0, 'everyone');
  assert.equal(await whoSees(open.id), '0,1,2,3,4,5,6,7');
  const { list } = await makeList(0, [1]);
  const p = await post(0, `list:${list}`);
  assert.equal(await whoSees(p.id), '0,1');
  assert.equal(await canOpen(2, p.media), false);
  assert.equal(await canOpen(5, p.media), false);
});

test('A drop for specific people: the photo, the blurry preview and "Who peeked" are for those people only', async () => {
  for (const i of [1, 2]) await friend(db, users[0], users[i]);
  const { list } = await makeList(0, [1]);
  const p = await post(0, `list:${list}`, { drop: true });
  assert.equal(await canOpen(1, p.media), true);
  assert.equal(await canOpen(1, p.blur), true);
  assert.equal(await canOpen(2, p.media), false);
  assert.equal(await canOpen(2, p.blur), false, 'not even the blurry preview');
  // Friend 2 can't be written down as having peeked – even knowing the post's id.
  await as(2, 'select mark_drop_seen($1, true)', [p.id]);
  await as(4, 'select mark_drop_seen($1, true)', [p.id]);
  await as(1, 'select mark_drop_seen($1, true)', [p.id]);
  const peeked = (await as(0, 'select viewer_id from drop_views where post_id = $1', [p.id])).rows.map((row) => users.indexOf(row.viewer_id));
  assert.deepEqual(peeked, [1]);
  // Close friends: the same rule now.
  await friend(db, users[5], users[6]);
  const close = await post(5, 'close_friends', { drop: true });
  await as(6, 'select mark_drop_seen($1, true)', [close.id]);
  assert.equal((await db.query('select count(*)::int as n from drop_views where post_id = $1', [close.id])).rows[0].n, 0);
  // An ordinary drop still counts everyone who may see it.
  const open = await post(3, 'everyone', { drop: true });
  await friend(db, users[3], users[4]);
  await as(4, 'select mark_drop_seen($1, true)', [open.id]);
  assert.equal((await db.query('select count(*)::int as n from drop_views where post_id = $1', [open.id])).rows[0].n, 1);
});

test('Posting to one person or to close friends still counts as posting: the drop and the dare are done', async () => {
  await friend(db, users[0], users[1]);
  const { list } = await makeList(0, [1]);
  const p = await post(0, `list:${list}`, { drop: true });
  const day = (await db.query('select drop_day::text as d from posts where id = $1', [p.id])).rows[0].d;
  // The old "have you posted that day's drop?" rule (20261228000000_drop_unlock.sql) never looks at the audience.
  await applyMigrationFile(db, '20261228000000_drop_unlock.sql');
  try {
    assert.equal((await db.query('select private.drop_open_for($1, $2::date) as ok', [users[0], day])).rows[0].ok, true);
    assert.equal((await db.query('select private.drop_open_for($1, $2::date) as ok', [users[1], day])).rows[0].ok, false);
  } finally {
    await applyMigrationFile(db, '20270120000000_drops_open_without_posting.sql');
    await applyMigrationFile(db, MIGRATION);
  }
  // A dare answered for one person is that day's dare, done.
  await as(0, 'insert into posts(user_id, media_path, dare_day, audience) values ($1, $2, private.current_dare_day(), $3)',
    [users[0], `${users[0]}/posts/${randomUUID()}.jpg`, `list:${list}`]);
  const done = (await db.query('select count(*)::int as n from posts where user_id = $1 and dare_day = private.current_dare_day()', [users[0]])).rows[0].n;
  assert.equal(done, 1);
  // …so "dare your friends" (which needs today's dare done) works.
  await friend(db, users[0], users[2]);
  assert.equal((await as(0, 'select dare_friends($1) as n', [[users[2]]])).rows[0].n, 1);
});

test('The older choices are unchanged: All friends and Close friends', async () => {
  for (const i of [1, 2]) await friend(db, users[0], users[i]);
  await as(0, 'insert into close_friends(owner, friend) values ($1, $2)', [users[0], users[1]]);
  const all = await post(0, 'everyone');
  const close = await post(0, 'close_friends');
  assert.equal(await whoSees(all.id), '0,1,2');
  assert.equal(await whoSees(close.id), '0,1');
  // A made-up audience is refused by the table.
  assert.match(await outcome(post(0, 'nobody')), /posts_audience_check/);
  assert.match(await outcome(post(0, 'list:not-an-id')), /posts_audience_check/);
  assert.match(await outcome(post(0, 'nobody', { story: true })), /stories_audience_check/);
  // A list that isn't the poster's own shows the post to nobody but the poster.
  await friend(db, users[3], users[1]);
  const { list: theirs } = await makeList(3, [1]);
  const sneaky = await post(0, `list:${theirs}`);
  assert.equal(await whoSees(sneaky.id), '0');
});

test('Stories follow the same list', async () => {
  for (const i of [1, 2]) await friend(db, users[0], users[i]);
  const { list } = await makeList(0, [2]);
  const s = await post(0, `list:${list}`, { story: true });
  assert.equal(await whoSees(s.id, 'stories'), '0,2');
  assert.equal(await canOpen(2, s.media), true);
  assert.equal(await canOpen(1, s.media), false);
});

test('Only friends can be put on a list; it is made once and never changed; the rules for making one', async () => {
  for (const i of [1, 2]) await friend(db, users[0], users[i]);
  await db.query("insert into friendships(requester_id, addressee_id, status) values ($1, $2, 'pending')", [users[0], users[3]]);
  // Strangers, waiting requests, yourself and doubles are left out.
  const { list, size } = await makeList(0, [1, 1, 2, 3, 4, 0]);
  assert.equal(size, 2);
  const rows = (await as(0, 'select member from audience_people where list_id = $1', [list])).rows.map((r) => users.indexOf(r.member)).sort();
  assert.deepEqual(rows, [1, 2]);
  // The same send tried again: the same list, untouched (even if asked with other people).
  assert.equal((await makeList(0, [1], { list })).size, 2);
  // Nobody allowed left → refused.
  assert.match(await outcome(makeList(0, [4, 5])), /Pick at least one friend/);
  assert.match(await outcome(makeList(0, [])), /Pick at least one friend/);
  // Someone else's list id can't be taken over or added to.
  await friend(db, users[1], users[2]);
  assert.match(await outcome(makeList(1, [2], { list })), /Pick who sees it/);
  // The wrong account on the screen, logged out, or writing the table directly: refused.
  assert.match(await outcome(makeList(0, [1], { expected: users[1] })), /Your login has changed/);
  assert.match(await outcome(as(0, 'select save_audience_list($1, $2, $3)', [randomUUID(), [users[1]], users[0]], 'anon')), /permission denied/);
  for (const sql of [
    'insert into audience_people(list_id, owner, member) values ($1, $2, $3)',
    'delete from audience_people where list_id = $1 and owner = $2 and member = $3',
    'update audience_people set created_at = now() where list_id = $1 and owner = $2 and member = $3',
  ]) {
    assert.match(await outcome(as(0, sql, [list, users[0], users[2]])), /permission denied/);
  }
  // Someone blocked (either way) can't be put on a list.
  await db.query('alter table public.blocks disable trigger user');
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[2], users[0]]);
  await db.query('alter table public.blocks enable trigger user');
  assert.equal((await makeList(0, [1, 2])).size, 1);
});

test('Who is on a list is private: the poster sees the people, someone on it only learns how many, others nothing', async () => {
  for (const i of [1, 2, 3]) await friend(db, users[0], users[i]);
  const { list } = await makeList(0, [1, 2]);
  const { list: solo } = await makeList(0, [3]);
  const info = async (i, ids) => (await as(i, 'select audience_info($1) as info', [ids])).rows[0].info;
  const mine = await info(0, [list, solo]);
  const both = mine.find((one) => one.list === list);
  assert.equal(both.mine, true);
  assert.equal(both.size, 2);
  assert.deepEqual(both.people.map((id) => users.indexOf(id)).sort(), [1, 2]);
  // On the list: how many, never who.
  assert.deepEqual(await info(1, [list, solo]), [{ list, size: 2, mine: false }]);
  assert.deepEqual(await info(3, [solo]), [{ list: solo, size: 1, mine: false }]);
  // Not on it: nothing at all – and the table itself shows them no rows.
  assert.deepEqual(await info(4, [list, solo]), []);
  assert.equal((await as(1, 'select 1 from audience_people')).rows.length, 0);
  assert.equal((await as(4, 'select 1 from audience_people')).rows.length, 0);
  assert.match(await outcome(as(1, 'select audience_info($1)', [[list]], 'anon')), /permission denied/);
  // Nobody is told about being put on a list.
  assert.equal((await db.query('select count(*)::int as n from net.sent')).rows[0].n, 0);
});

test('Unfriending takes someone off the lists and the post goes away for them; deleting an account clears its lists', async () => {
  for (const i of [1, 2]) await friend(db, users[0], users[i]);
  const { list } = await makeList(0, [1, 2]);
  const p = await post(0, `list:${list}`);
  assert.equal(await whoSees(p.id), '0,1,2');
  await db.query('delete from friendships where (requester_id = $1 and addressee_id = $2) or (requester_id = $2 and addressee_id = $1)', [users[0], users[1]]);
  assert.equal(await whoSees(p.id), '0,2');
  assert.equal(await canOpen(1, p.media), false);
  assert.equal((await db.query('select count(*)::int as n from audience_people where member = $1', [users[1]])).rows[0].n, 0);
  // Friends again later: still not on the old list.
  await friend(db, users[0], users[1]);
  assert.equal(await whoSees(p.id), '0,2');
  await db.query('delete from auth.users where id = $1', [users[0]]);
  assert.equal((await db.query('select count(*)::int as n from audience_people')).rows[0].n, 0);
});

test('The post count on a profile only counts what you may see; old lists nobody uses are tidied away', async () => {
  for (const i of [1, 2]) await friend(db, users[0], users[i]);
  const { list } = await makeList(0, [1]);
  await post(0, 'everyone');
  await post(0, `list:${list}`);
  await as(0, 'insert into close_friends(owner, friend) values ($1, $2)', [users[0], users[2]]);
  await post(0, 'close_friends');
  const count = async (i) => Number((await as(i, 'select posts from get_profile_stats($1)', [users[0]])).rows[0].posts);
  assert.equal(await count(0), 3);
  assert.equal(await count(1), 2);
  assert.equal(await count(2), 2);
  assert.equal(await count(4), 1);

  // A list from two days ago that no post uses goes when the next one is made; one in use stays.
  const { list: unused } = await makeList(0, [2]);
  await db.query("update audience_people set created_at = now() - interval '2 days'");
  await makeList(0, [1, 2]);
  const left = (await db.query('select distinct list_id from audience_people')).rows.map((r) => r.list_id);
  assert.equal(left.includes(unused), false);
  assert.equal(left.includes(list), true);
});

test('The file is safe to run again, has no backslashes, and the emergency switch only stops NEW lists', async () => {
  const sql = await migrationSql(MIGRATION);
  assert.equal(sql.includes('\\'), false, 'no backslash: it can go live the normal way');
  await friend(db, users[0], users[1]);
  const { list } = await makeList(0, [1]);
  const p = await post(0, `list:${list}`);
  await applyMigrationFile(db, MIGRATION);
  assert.equal(await whoSees(p.id), '0,1', 'running it again keeps lists and posts');
  await db.exec('revoke execute on function public.save_audience_list(uuid, uuid[], uuid) from authenticated');
  assert.match(await outcome(makeList(0, [1])), /permission denied/);
  assert.equal(await whoSees(p.id), '0,1', 'posts already shared stay limited to their people');
  await applyMigrationFile(db, MIGRATION);
  assert.equal((await makeList(0, [1])).size, 1);
});
