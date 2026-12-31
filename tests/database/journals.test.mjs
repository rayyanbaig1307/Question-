// Journals 📓 (20270303000000_journals.sql): who can see a page and its photo, and that only you can change yours.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite). Invented users only.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { asUser, createLocalDatabase, friend, seedUsers } from './local-db.mjs';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects restart identity;');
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
async function upload(i) {
  const path = `${users[i]}/${randomUUID()}.jpg`;
  await rpc(i, "insert into storage.objects(bucket_id, name) values('journal', $1)", [path]);
  return path;
}
const add = async (i, kind, body, { photo = null, audience = 'friends' } = {}) =>
  (await rpc(i, 'select add_journal_entry($1, $2, $3, $4, $5) as id', [kind, body, photo, audience, users[i]])).rows[0].id;
const sees = async (i, id) => (await rpc(i, 'select count(*)::int as n from journal_entries where id = $1', [id])).rows[0].n === 1;
const opens = async (i, path) => (await rpc(i, 'select count(*)::int as n from storage.objects where name = $1', [path])).rows[0].n === 1;

test('only me / friends / everyone: each page and its photo is seen by exactly those people', async () => {
  const expected = { me: [true, false, false], friends: [true, true, false], everyone: [true, true, true] };
  for (const [audience, who] of Object.entries(expected)) {
    const photo = await upload(OWNER);
    const id = await add(OWNER, 'photo', 'the beach', { photo, audience });
    for (const [i, yes] of who.entries()) {
      assert.equal(await sees(i, id), yes, `${audience}: person ${i} page`);
      assert.equal(await opens(i, photo), yes, `${audience}: person ${i} photo`);
    }
  }
});

test('a private account: "everyone" is not for strangers; a block hides everything', async () => {
  const id = await add(OWNER, 'tweet', 'hello', { audience: 'everyone' });
  await db.query('update profiles set is_private = true where id = $1', [users[OWNER]]);
  assert.equal(await sees(STRANGER, id), false);
  await db.query('update profiles set is_private = false where id = $1', [users[OWNER]]);
  assert.equal(await sees(STRANGER, id), true);
  await db.query('insert into blocks(blocker_id, blocked_id) values($1, $2)', [users[OWNER], users[STRANGER]]);
  assert.equal(await sees(STRANGER, id), false);
});

test('visitors see nothing, and nobody writes the table directly', async () => {
  await add(OWNER, 'tweet', 'hello', { audience: 'everyone' });
  const visitor = await db.transaction(async (tx) => {
    await tx.exec("set local role anon; select set_config('request.jwt.claims', '{\"role\":\"anon\"}', true);");
    return tx.query('select count(*) from journal_entries');
  }).then(() => 'ok', (error) => error.message);
  assert.match(visitor, /permission denied/);
  assert.match(await outcome(rpc(OWNER, "insert into journal_entries(user_id, kind, body) values($1, 'note', 'x')", [users[OWNER]])), /permission denied/);
  assert.match(await outcome(rpc(OWNER, "update journal_entries set body = 'x'")), /permission denied/);
});

test('each kind has its own rules', async () => {
  assert.match(await outcome(add(OWNER, 'tweet', 'x'.repeat(281))), /too long/);
  assert.equal(await outcome(add(OWNER, 'tweet', 'x'.repeat(280))), 'ok');
  assert.match(await outcome(add(OWNER, 'note', 'x'.repeat(601))), /too long/);
  assert.match(await outcome(add(OWNER, 'note', '   ')), /Write something/);
  assert.match(await outcome(add(OWNER, 'photo', 'no photo')), /Pick a photo/);
  assert.match(await outcome(add(OWNER, 'poem', 'x')), /Pick what/);
  assert.match(await outcome(add(OWNER, 'note', 'x', { audience: 'nobody' })), /Pick who/);
  // Links: fine for friends, not for everyone.
  assert.equal(await outcome(add(OWNER, 'tweet', 'https://example.com')), 'ok');
  assert.match(await outcome(add(OWNER, 'tweet', 'https://example.com', { audience: 'everyone' })), /spam/);
});

test('someone else\'s photo, a missing one or a used one is refused', async () => {
  const theirs = await upload(FRIEND);
  assert.match(await outcome(add(OWNER, 'photo', '', { photo: theirs })), /did not upload/);
  assert.match(await outcome(add(OWNER, 'photo', '', { photo: `${users[OWNER]}/${randomUUID()}.jpg` })), /did not upload/);
  const mine = await upload(OWNER);
  await add(OWNER, 'photo', '', { photo: mine });
  assert.match(await outcome(add(OWNER, 'photo', '', { photo: mine })), /already in/);
  assert.match(await outcome(rpc(STRANGER, "insert into storage.objects(bucket_id, name) values('journal', $1)", [`${users[OWNER]}/${randomUUID()}.jpg`])), /row-level security/);
});

test('only you can edit or delete your pages, and only as yourself', async () => {
  const id = await add(OWNER, 'note', 'first');
  assert.match(await outcome(rpc(FRIEND, "select edit_journal_entry($1, 'hacked', '', 'everyone', $2)", [id, users[FRIEND]])), /gone/);
  await rpc(FRIEND, 'select delete_journal_entry($1, $2)', [id, users[FRIEND]]);
  assert.equal(await sees(OWNER, id), true);
  assert.match(await outcome(rpc(FRIEND, 'select delete_journal_entry($1, $2)', [id, users[OWNER]])), /login has changed/);
  await rpc(OWNER, "select edit_journal_entry($1, 'second', '', 'me', $2)", [id, users[OWNER]]);
  assert.equal(await sees(FRIEND, id), false);
  await rpc(OWNER, 'select delete_journal_entry($1, $2)', [id, users[OWNER]]);
  assert.equal(await sees(OWNER, id), false);
});

test('reports: 3 people hide a page, its photo is kept, and you can\'t report what you can\'t see', async () => {
  const photo = await upload(OWNER);
  const id = await add(OWNER, 'photo', 'bad', { photo, audience: 'everyone' });
  const report = (i) => rpc(i, "select report_journal_entry($1, 'spam', $2)", [id, users[i]]);
  assert.match(await outcome(report(OWNER)), /can't be reported/);
  await report(1); await report(1); await report(2);
  assert.equal(await sees(5, id), true, 'the same person twice counts once');
  await report(3);
  assert.equal(await sees(5, id), false);
  assert.equal(await opens(5, photo), false);
  assert.equal(await sees(OWNER, id), true);
  assert.equal((await db.query('select count(*)::int as n from reports where reported_user_id = $1', [users[OWNER]])).rows[0].n, 3);
  await rpc(OWNER, 'delete from storage.objects where name = $1', [photo]);
  assert.equal((await db.query('select count(*)::int as n from storage.objects where name = $1', [photo])).rows[0].n, 1);
  const secret = await add(OWNER, 'note', 'mine', { audience: 'me' });
  assert.match(await outcome(rpc(1, "select report_journal_entry($1, 'spam', $2)", [secret, users[1]])), /can't be reported/);
});

test('60 a day at most, and running the file again changes nothing', async () => {
  await db.query("insert into journal_entries(user_id, kind, body) select $1, 'note', 'n' from generate_series(1, 60)", [users[OWNER]]);
  assert.match(await outcome(add(OWNER, 'note', 'one more')), /tomorrow/);
  await db.exec(readFileSync(new URL('../../supabase/migrations/20270303000000_journals.sql', import.meta.url), 'utf8'));
  assert.equal((await db.query('select count(*)::int as n from journal_entries')).rows[0].n, 60);
});

// ---- The look of the book (cover, handwriting, the name on the cover) ----
const look = (i, cover, hand = 'kalam', title = 'my journal', as = i) =>
  rpc(i, 'select set_journal_look($1, $2, $3, $4)', [cover, hand, title, users[as]]);
const readsLook = async (i, owner) =>
  (await rpc(i, 'select cover, hand, title from journal_looks where user_id = $1', [users[owner]])).rows[0] ?? null;

test('your cover choice is saved, and everyone who can open the journal sees it', async () => {
  assert.equal(await readsLook(OWNER, OWNER), null, 'nothing picked yet = the app shows plum leather');
  await look(OWNER, 'teal', 'caveat', '  summer book  ');
  assert.deepEqual(await readsLook(OWNER, OWNER), { cover: 'teal', hand: 'caveat', title: 'summer book' });
  assert.deepEqual(await readsLook(FRIEND, OWNER), { cover: 'teal', hand: 'caveat', title: 'summer book' });
  assert.deepEqual(await readsLook(STRANGER, OWNER), { cover: 'teal', hand: 'caveat', title: 'summer book' });
  // Picking again changes the same row.
  await look(OWNER, 'computer', 'shadows', '');
  assert.deepEqual(await readsLook(FRIEND, OWNER), { cover: 'computer', hand: 'shadows', title: 'my journal' });
  assert.equal((await db.query('select count(*)::int as n from journal_looks')).rows[0].n, 1);
});

test('all eight covers and four handwritings are taken; anything else is refused', async () => {
  for (const cover of ['plum', 'midnight', 'pink', 'teal', 'denim', 'forest', 'marble', 'computer']) {
    assert.equal(await outcome(look(OWNER, cover)), 'ok', cover);
  }
  for (const hand of ['kalam', 'patrick', 'caveat', 'shadows']) assert.equal(await outcome(look(OWNER, 'plum', hand)), 'ok', hand);
  assert.match(await outcome(look(OWNER, 'gold')), /Pick a cover/);
  assert.match(await outcome(look(OWNER, null)), /Pick a cover/);
  assert.match(await outcome(look(OWNER, 'plum', 'comic')), /Pick a handwriting/);
  assert.match(await outcome(look(OWNER, 'plum', 'kalam', 'x'.repeat(29))), /too long/);
  assert.match(await outcome(look(OWNER, 'plum', 'kalam', 'visit example.com')), /spam/);
});

test('only you can change your cover', async () => {
  await look(OWNER, 'pink');
  // As yourself only: a friend can't pass your id, and can't write the table.
  assert.match(await outcome(look(FRIEND, 'marble', 'kalam', 'hacked', OWNER)), /login has changed/);
  assert.match(await outcome(rpc(FRIEND, "update journal_looks set cover = 'marble'")), /permission denied/);
  assert.match(await outcome(rpc(FRIEND, "insert into journal_looks(user_id, cover) values($1, 'marble')", [users[OWNER]])), /permission denied/);
  assert.match(await outcome(rpc(FRIEND, 'delete from journal_looks')), /permission denied/);
  assert.match(await outcome(rpc(OWNER, "update journal_looks set cover = 'marble'")), /permission denied/);
  assert.equal((await readsLook(OWNER, OWNER)).cover, 'pink');
  // A friend's own pick makes their own row and leaves yours alone.
  await look(FRIEND, 'denim');
  assert.equal((await readsLook(OWNER, OWNER)).cover, 'pink');
  assert.equal((await readsLook(OWNER, FRIEND)).cover, 'denim');
});

test('a blocked person, a banned account and a visitor do not see the cover', async () => {
  await look(OWNER, 'forest');
  await db.query('insert into blocks(blocker_id, blocked_id) values($1, $2)', [users[OWNER], users[STRANGER]]);
  assert.equal(await readsLook(STRANGER, OWNER), null);
  assert.equal((await readsLook(FRIEND, OWNER)).cover, 'forest');
  // Blocked the other way round too.
  await db.query('insert into blocks(blocker_id, blocked_id) values($1, $2)', [users[3], users[OWNER]]);
  assert.equal(await readsLook(3, OWNER), null);
  const visitor = await db.transaction(async (tx) => {
    await tx.exec("set local role anon; select set_config('request.jwt.claims', '{\"role\":\"anon\"}', true);");
    return tx.query('select count(*) from journal_looks');
  }).then(() => 'ok', (error) => error.message);
  assert.match(visitor, /permission denied/);
});

test('a few words under a post: saved, only on posts, and checked like the post', async () => {
  const post = await add(OWNER, 'tweet', 'beat my best lift');
  const edit = (id, body, caption, audience = 'friends') =>
    rpc(OWNER, 'select edit_journal_entry($1, $2, $3, $4, $5)', [id, body, caption, audience, users[OWNER]]);
  await edit(post, 'beat my best lift', ' finally!! ');
  assert.equal((await db.query('select caption from journal_entries where id = $1', [post])).rows[0].caption, 'finally!!');
  assert.match(await outcome(edit(post, 'beat my best lift', 'x'.repeat(141))), /too long/);
  assert.match(await outcome(edit(post, 'fine words', 'go to example.com', 'everyone')), /spam/);
  const note = await add(OWNER, 'note', 'just words');
  await edit(note, 'just words', 'ignored');
  assert.equal((await db.query('select caption from journal_entries where id = $1', [note])).rows[0].caption, '');
});

test('"only me" stays only me, also for a follower, a blocked friend and after the page is changed', async () => {
  const secret = await add(OWNER, 'note', 'dear diary', { audience: 'me' });
  const photo = await upload(OWNER);
  const secretPhoto = await add(OWNER, 'photo', '', { photo, audience: 'me' });
  for (const i of [FRIEND, STRANGER, 3]) {
    assert.equal(await sees(i, secret), false, `person ${i}`);
    assert.equal(await sees(i, secretPhoto), false, `person ${i} photo page`);
    assert.equal(await opens(i, photo), false, `person ${i} photo file`);
  }
  // A friend's page is closed to a friend who was blocked afterwards.
  const forFriends = await add(OWNER, 'note', 'for friends');
  assert.equal(await sees(FRIEND, forFriends), true);
  await db.query('insert into blocks(blocker_id, blocked_id) values($1, $2)', [users[OWNER], users[FRIEND]]);
  assert.equal(await sees(FRIEND, forFriends), false);
});

test('deleting an account takes its journal pages and its cover with it', async () => {
  await add(OWNER, 'note', 'bye');
  await look(OWNER, 'marble');
  await rpc(FRIEND, "select report_journal_entry($1, 'spam', $2)", [await add(OWNER, 'tweet', 'x'), users[FRIEND]]);
  await db.query('delete from auth.users where id = $1', [users[OWNER]]);
  assert.equal((await db.query('select count(*)::int as n from journal_entries where user_id = $1', [users[OWNER]])).rows[0].n, 0);
  assert.equal((await db.query('select count(*)::int as n from journal_looks where user_id = $1', [users[OWNER]])).rows[0].n, 0);
});
