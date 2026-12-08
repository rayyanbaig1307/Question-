// 📦 Save a post to your Keeps (supabase/migrations/20270201000000_kept_posts.sql, the owner 8 Dec 2026). A bookmark,
// not a copy: only you see what you saved, you can only save a post you can see, and the post leaves your Keeps
// when you can't see it any more or it is deleted. Also: who liked a post (no new rule – the likes' own rule).
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users.
// Nothing here talks to a live project.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asUser, createLocalDatabase, friend, seedUsers } from './local-db.mjs';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects restart identity;');
  users = await seedUsers(db, 4);
});

const POSTER = 0;
const FRIEND = 1;
const STRANGER = 2;
const OTHER_FRIEND = 3;
const as = (i, sql, args = []) => asUser(db, users[i], (tx) => tx.query(sql, args));
const outcome = (work) => work.then(() => 'ok', (error) => error.message);

async function post(i) {
  const path = `${users[i]}/posts/${randomUUID()}.jpg`;
  await as(i, "insert into storage.objects(bucket_id,name) values('media',$1)", [path]);
  return (await as(i, 'insert into posts(user_id, media_path) values($1, $2) returning id', [users[i], path])).rows[0].id;
}
const keep = (i, postId) => as(i, 'insert into kept_posts(post_id) values ($1)', [postId]);
// What the Keeps screen asks for: your saved rows, with the post when you may still see it.
const savedBy = async (i) =>
  (await as(i, 'select k.post_id, p.id as visible from kept_posts k left join posts p on p.id = k.post_id order by k.created_at')).rows;
const rowsOf = async (postId) => (await db.query('select user_id from kept_posts where post_id = $1', [postId])).rows.length;

async function privatePoster() {
  await db.query('update profiles set is_private = true where id = $1', [users[POSTER]]);
  await friend(db, users[POSTER], users[FRIEND]);
  await friend(db, users[POSTER], users[OTHER_FRIEND]);
}

test('A friend saves a post they can see; only they see that they saved it', async () => {
  await privatePoster();
  const id = await post(POSTER);
  assert.equal(await outcome(keep(FRIEND, id)), 'ok');
  assert.deepEqual(await savedBy(FRIEND), [{ post_id: id, visible: id }]);
  // Nobody else sees the save – not the poster, not another friend, not a stranger, not a visitor.
  for (const i of [POSTER, OTHER_FRIEND, STRANGER]) {
    assert.deepEqual((await as(i, 'select * from kept_posts')).rows, [], `user ${i}`);
  }
  assert.match(await outcome(asUser(db, null, (tx) => tx.query('select * from kept_posts'), 'anon')), /permission denied/);
  // You can save your own post too.
  assert.equal(await outcome(keep(POSTER, id)), 'ok');
});

test('You can only save a post you can see, and only for yourself', async () => {
  await privatePoster();
  const id = await post(POSTER);
  assert.match(await outcome(keep(STRANGER, id)), /row-level security/);
  assert.match(await outcome(as(FRIEND, 'insert into kept_posts(user_id, post_id) values ($1, $2)', [users[OTHER_FRIEND], id])), /row-level security/);
  assert.match(await outcome(keep(FRIEND, randomUUID())), /row-level security|foreign key/);
  assert.equal(await rowsOf(id), 0);
  // Saving twice is refused by the table (the app asks to ignore a second save).
  await keep(FRIEND, id);
  assert.match(await outcome(keep(FRIEND, id)), /duplicate key/);
  assert.equal(await outcome(as(FRIEND, 'insert into kept_posts(post_id) values ($1) on conflict do nothing', [id])), 'ok');
});

test('A save can be taken out by its owner only, and never changed', async () => {
  await privatePoster();
  const id = await post(POSTER);
  await keep(FRIEND, id);
  await keep(OTHER_FRIEND, id);
  // Someone else's delete touches nothing.
  await as(POSTER, 'delete from kept_posts where post_id = $1', [id]);
  assert.equal(await rowsOf(id), 2);
  assert.match(await outcome(as(FRIEND, 'update kept_posts set created_at = now() where post_id = $1', [id])), /permission denied/);
  await as(FRIEND, 'delete from kept_posts where post_id = $1', [id]);
  assert.deepEqual(await savedBy(FRIEND), []);
  assert.equal(await rowsOf(id), 1, "the other friend's save stays");
});

test('Not a copy: once you cannot see the post (unfriended or blocked), it is gone from your Keeps; deleting the post deletes the saves', async () => {
  await privatePoster();
  const id = await post(POSTER);
  await keep(FRIEND, id);
  await keep(OTHER_FRIEND, id);
  // Unfriended: the save is still there, but the post isn't sent any more.
  await db.query('delete from friendships where (requester_id = $1 and addressee_id = $2) or (requester_id = $2 and addressee_id = $1)', [users[POSTER], users[FRIEND]]);
  assert.deepEqual(await savedBy(FRIEND), [{ post_id: id, visible: null }]);
  // Blocked by the poster: the same.
  await db.query('alter table public.blocks disable trigger user');
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[POSTER], users[OTHER_FRIEND]]);
  await db.query('alter table public.blocks enable trigger user');
  assert.deepEqual(await savedBy(OTHER_FRIEND), [{ post_id: id, visible: null }]);
  // The poster deletes the post: every save of it goes with it.
  await as(POSTER, 'delete from posts where id = $1', [id]);
  assert.equal(await rowsOf(id), 0);
});

test('Deleting an account deletes its saves', async () => {
  await privatePoster();
  const id = await post(POSTER);
  await keep(FRIEND, id);
  await db.query('delete from auth.users where id = $1', [users[FRIEND]]);
  assert.equal(await rowsOf(id), 0);
});

test('❤️ Who liked: anyone who can see the post sees who liked it; a stranger sees nothing', async () => {
  await privatePoster();
  const id = await post(POSTER);
  await as(FRIEND, 'insert into likes(post_id) values ($1)', [id]);
  await as(OTHER_FRIEND, 'insert into likes(post_id) values ($1)', [id]);
  const likers = async (i) => (await as(i, 'select user_id from likes where post_id = $1 order by user_id', [id])).rows.map((r) => r.user_id);
  const both = [users[FRIEND], users[OTHER_FRIEND]].sort();
  assert.deepEqual(await likers(POSTER), both);
  assert.deepEqual(await likers(FRIEND), both);
  assert.deepEqual(await likers(STRANGER), []);
});
