// Comments on a journal page 💬 (20270304000000_journal_comments.sql): only people who can see the page can read
// or write them, and only the writer or the journal's owner can delete one.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite). Invented users only.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { asUser, createLocalDatabase, friend, seedUsers } from './local-db.mjs';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade;');
  users = await seedUsers(db, 6);
  await db.query("insert into age_checks(user_id, birthday, blocked) select id, current_date - interval '30 years', false from profiles");
  await db.query('update profiles set is_private = false');
  await friend(db, users[OWNER], users[FRIEND]);
});

const OWNER = 0;
const FRIEND = 1;
const STRANGER = 2;
const rpc = (i, sql, args = []) => asUser(db, users[i], (tx) => tx.query(sql, args));
const outcome = (promise) => promise.then(() => 'ok', (error) => String(error.message));
const page = async (audience) =>
  (await rpc(OWNER, 'select add_journal_entry($1, $2, null, $3, $4) as id', ['note', 'snow all day', audience, users[OWNER]])).rows[0].id;
const say = async (i, entry, words) => (await rpc(i, 'select add_journal_comment($1, $2, $3) as id', [entry, words, users[i]])).rows[0].id;
const read = async (i, entry) => (await rpc(i, 'select body from journal_comments_of($1)', [entry])).rows.map((row) => row.body);

test('a friend can comment on a friends page and both read it; a stranger can do neither', async () => {
  const entry = await page('friends');
  await say(FRIEND, entry, '  love this  ');
  assert.deepEqual(await read(OWNER, entry), ['love this']);
  assert.deepEqual(await read(FRIEND, entry), ['love this']);
  assert.deepEqual(await read(STRANGER, entry), []);
  assert.match(await outcome(say(STRANGER, entry, 'hi')), /can't see it/);
});

test('an "only me" page takes no comments from anyone else; an everyone page takes them from a stranger', async () => {
  const secret = await page('me');
  assert.match(await outcome(say(FRIEND, secret, 'hi')), /can't see it/);
  const open = await page('everyone');
  await say(STRANGER, open, 'nice');
  assert.deepEqual(await read(OWNER, open), ['nice']);
});

test('the table itself is closed: nobody reads or writes it directly', async () => {
  const entry = await page('friends');
  await say(FRIEND, entry, 'hello');
  assert.match(await outcome(rpc(FRIEND, 'select * from journal_comments')), /permission denied/);
  assert.match(await outcome(rpc(FRIEND, 'insert into journal_comments(entry_id, user_id, body) values ($1, $2, $3)', [entry, users[FRIEND], 'x'])), /permission denied/);
  assert.match(await outcome(rpc(OWNER, 'delete from journal_comments')), /permission denied/);
});

test('empty and too long comments are refused, and you can only comment as yourself', async () => {
  const entry = await page('friends');
  assert.match(await outcome(say(FRIEND, entry, '   ')), /Write something first/);
  assert.match(await outcome(say(FRIEND, entry, 'x'.repeat(301))), /too long/);
  assert.notEqual(await outcome(rpc(FRIEND, 'select add_journal_comment($1, $2, $3)', [entry, 'hi', users[OWNER]])), 'ok');
});

test('the writer and the journal owner can delete a comment; nobody else can', async () => {
  const entry = await page('everyone');
  const one = await say(FRIEND, entry, 'first');
  const two = await say(FRIEND, entry, 'second');
  await rpc(STRANGER, 'select delete_journal_comment($1, $2)', [one, users[STRANGER]]);
  assert.deepEqual(await read(OWNER, entry), ['first', 'second']);
  await rpc(FRIEND, 'select delete_journal_comment($1, $2)', [one, users[FRIEND]]);
  await rpc(OWNER, 'select delete_journal_comment($1, $2)', [two, users[OWNER]]);
  assert.deepEqual(await read(OWNER, entry), []);
});

test('comments go away with the page, and blocked people do not see each other’s comments', async () => {
  const entry = await page('everyone');
  await say(FRIEND, entry, 'from a friend');
  await say(STRANGER, entry, 'from a stranger');
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[FRIEND], users[STRANGER]]);
  assert.deepEqual(await read(FRIEND, entry), ['from a friend']);
  assert.deepEqual(await read(STRANGER, entry), ['from a stranger']);
  assert.deepEqual(await read(OWNER, entry), ['from a friend', 'from a stranger']);
  await rpc(OWNER, 'select delete_journal_entry($1, $2)', [entry, users[OWNER]]);
  assert.equal((await db.query('select count(*)::int as n from journal_comments')).rows[0].n, 0);
});

test('three different reports hide a comment; you cannot report your own', async () => {
  const entry = await page('everyone');
  const id = await say(STRANGER, entry, 'rude words');
  assert.match(await outcome(rpc(STRANGER, 'select report_journal_comment($1, $2, $3)', [id, 'spam', users[STRANGER]])), /can't be reported/);
  for (const i of [OWNER, FRIEND, 3]) await rpc(i, 'select report_journal_comment($1, $2, $3)', [id, 'spam', users[i]]);
  assert.deepEqual(await read(OWNER, entry), []);
  assert.deepEqual(await read(STRANGER, entry), ['rude words'], 'the writer still sees their own');
  assert.equal((await db.query("select count(*)::int as n from reports where details like 'Journal comment%'")).rows[0].n, 3);
});

test('hearts: one per person, only on pages you can see, and the numbers are right for each reader', async () => {
  const entry = await page('friends');
  const like = (i, on = true) => rpc(i, 'select set_journal_like($1, $2, $3)', [entry, on, users[i]]);
  const marks = async (i) => (await rpc(i, 'select * from journal_marks($1)', [users[OWNER]])).rows;
  await like(FRIEND);
  await like(FRIEND);
  await like(OWNER);
  await say(FRIEND, entry, 'hi');
  assert.match(await outcome(like(STRANGER)), /can't see it/);
  assert.deepEqual((await marks(FRIEND)).map((row) => [row.likes, row.liked, row.comments]), [[2, true, 1]]);
  assert.deepEqual(await marks(STRANGER), []);
  await like(FRIEND, false);
  assert.deepEqual((await marks(FRIEND)).map((row) => [row.likes, row.liked]), [[1, false]]);
  assert.match(await outcome(rpc(FRIEND, 'select * from journal_likes')), /permission denied/);
});
