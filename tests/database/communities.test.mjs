// 👥 Communities (supabase/migrations/20270206000000_communities.sql, the owner 12 Dec 2026): anyone logged in can make
// one about a topic, find it, join it and post in it – one space for all ages. Blocks hide people from each other,
// the owner and mods look after it, 3 reports hide a post, and nobody writes the tables directly.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users.
// Nothing here talks to a live project.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { asUser, createLocalDatabase, seedUsers, wordFilterOn } from './local-db.mjs';

let db;
let users;
before(async () => { db = await createLocalDatabase(); await wordFilterOn(db); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects, net.sent restart identity;');
  users = await seedUsers(db, 6);
});

const as = (i, sql, args = [], role = 'authenticated') => asUser(db, users[i], (tx) => tx.query(sql, args), role);
const outcome = (work) => work.then(() => 'ok', (error) => error.message);
const create = async (i, handle = 'darksouls', fields = {}) => {
  const { name = 'Dark Souls fans', description = 'Praise the sun', topic = 'gaming' } = fields;
  return (await as(i, 'select create_community($1, $2, $3, $4, $5) as id', [name, handle, description, topic, users[i]])).rows[0].id;
};
const join = (i, c) => as(i, 'select join_community($1, $2)', [c, users[i]]);
const leave = (i, c) => as(i, 'select leave_community($1, $2)', [c, users[i]]);
const post = async (i, c, body = 'Hello everyone', replyTo = null) =>
  (await as(i, 'select post_in_community($1, $2, $3, $4) as id', [c, body, replyTo, users[i]])).rows[0].id;
const like = async (i, p, liked = true) => (await as(i, 'select like_community_post($1, $2, $3) as n', [p, liked, users[i]])).rows[0].n;
const report = (i, p) => as(i, 'select report_community_post($1, $2, $3, $4)', [p, 'Spam', 'please look', users[i]]);
const setRole = (i, c, person, role) => as(i, 'select set_community_role($1, $2, $3, $4)', [c, users[person], role, users[i]]);
const remove = (i, c, person) => as(i, 'select remove_from_community($1, $2, $3)', [c, users[person], users[i]]);
const community = async (c) => (await db.query('select * from communities where id = $1', [c])).rows[0];
const roles = async (c) => Object.fromEntries((await db.query('select user_id, role from community_members where community_id = $1', [c])).rows
  .map((r) => [users.indexOf(r.user_id), r.role]));
const seenPosts = async (i, c) => (await as(i, 'select body from community_posts where community_id = $1 order by created_at', [c])).rows.map((r) => r.body);
const block = async (a, b) => {
  await db.query('alter table public.blocks disable trigger user');
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[a], users[b]]);
  await db.query('alter table public.blocks enable trigger user');
};

test('Anyone can make a community: they own it, the @handle is tidied, and a taken one is refused', async () => {
  const c = await create(0, ' @DarkSouls ');
  const row = await community(c);
  assert.equal(row.handle, 'darksouls');
  assert.equal(row.member_count, 1);
  assert.equal(row.creator_id, users[0]);
  assert.deepEqual(await roles(c), { 0: 'owner' });
  assert.match(await outcome(create(1, 'darksouls')), /That @handle is taken/);
  // Any age: someone under 18 can make one too.
  await db.query("insert into age_checks(user_id, birthday, blocked) values ($1, (current_date - interval '15 years')::date, true)", [users[2]]);
  assert.equal(await outcome(create(2, 'making_ads', { name: 'Making ads', topic: 'creators' })), 'ok');
});

test('Bad names, handles, topics and words are refused with a plain sentence', async () => {
  assert.match(await outcome(create(0, 'ab')), /3 to 30 letters/);
  assert.match(await outcome(create(0, 'has space')), /3 to 30 letters/);
  assert.match(await outcome(create(0, 'okhandle', { name: 'ab' })), /3 to 50 characters/);
  assert.match(await outcome(create(0, 'okhandle', { topic: 'cars' })), /Pick a topic/);
  assert.match(await outcome(create(0, 'okhandle', { description: 'x'.repeat(301) })), /300 characters/);
  assert.match(await outcome(create(0, 'okhandle', { name: 'Fuck this' })), /keep it clean/);
  assert.match(await outcome(create(0, 'shit_posts')), /keep it clean/);
  assert.match(await outcome(create(0, 'okhandle', { description: 'come here to send nudes' })), /nothing sexual/);
  assert.match(await outcome(create(0, 'okhandle', { description: 'join at www.scam.com' })), /looks like spam/);
  assert.equal((await db.query('select count(*)::int as n from communities')).rows[0].n, 0);
});

test('3 new communities a day per person', async () => {
  for (const handle of ['one_1', 'two_2', 'three_3']) await create(0, handle);
  assert.match(await outcome(create(0, 'four_4')), /3 communities a day/);
  assert.equal(await outcome(create(1, 'four_4')), 'ok', 'someone else is not limited');
});

test('Join to post; posts, replies and likes are counted; leaving works', async () => {
  const c = await create(0);
  assert.match(await outcome(post(1, c)), /Join this community to post in it/);
  await join(1, c);
  await join(1, c); // twice is fine
  assert.equal((await community(c)).member_count, 2);
  const p = await post(1, c, '  Praise the sun!  ');
  const r = await post(0, c, 'Welcome', p);
  assert.equal((await community(c)).post_count, 1, 'replies are not posts in the feed count');
  assert.equal((await db.query('select reply_count, body from community_posts where id = $1', [p])).rows[0].reply_count, 1);
  assert.equal((await db.query('select body from community_posts where id = $1', [p])).rows[0].body, 'Praise the sun!');
  // A reply can be answered too (since 14 Dec – supabase/migrations/20270208000000_community_photos.sql).
  await post(1, c, 'deeper', r);
  assert.equal((await db.query('select reply_count from community_posts where id = $1', [r])).rows[0].reply_count, 1);
  assert.equal(await like(0, p), 1);
  assert.equal(await like(0, p), 1, 'liking twice is one like');
  assert.equal(await like(2, p), 2, 'anyone who can see it can like it');
  assert.equal(await like(0, p, false), 1);
  // Anyone logged in can read, members or not.
  assert.deepEqual(await seenPosts(3, c), ['Praise the sun!', 'Welcome', 'deeper']);
  await leave(1, c);
  assert.equal((await community(c)).member_count, 1);
  assert.match(await outcome(post(1, c)), /Join this community/);
});

test('Post words: 280 characters at most, no slurs, nothing harmful, no spam links', async () => {
  const c = await create(0);
  assert.match(await outcome(post(0, c, '   ')), /Write something first/);
  assert.match(await outcome(post(0, c, 'x'.repeat(281))), /280 characters/);
  assert.equal(await outcome(post(0, c, 'Praise the sun and keep going. '.repeat(10).slice(0, 280))), 'ok');
  assert.match(await outcome(post(0, c, 'go kill yourself')), /no hurting anyone|no violence/);
  assert.match(await outcome(post(0, c, 'free coins at https://scam.example')), /looks like spam/);
  assert.equal(await outcome(post(0, c, 'This boss is so hard, I keep dying lol')), 'ok');
  assert.equal(await outcome(post(0, c, 'we are gonna kill it this season')), 'ok');
});

test('Blocks: neither sees the other\'s posts or membership, and they can\'t reply to or like each other', async () => {
  const c = await create(0);
  await join(1, c);
  const p = await post(0, c, 'From the owner');
  await post(1, c, 'From one');
  await block(0, 1);
  assert.deepEqual(await seenPosts(1, c), ['From one'], 'one no longer sees the owner\'s post');
  assert.deepEqual(await seenPosts(0, c), ['From the owner']);
  assert.deepEqual(await seenPosts(2, c), ['From the owner', 'From one'], 'everyone else sees both');
  const members = (await as(1, 'select user_id from community_members where community_id = $1', [c])).rows.map((r) => r.user_id);
  assert.deepEqual(members, [users[1]]);
  assert.match(await outcome(post(1, c, 'reply', p)), /That post is gone/);
  assert.match(await outcome(like(1, p)), /That post is gone/);
  assert.match(await outcome(report(1, p)), /can't be reported/);
});

test('Owner and mods: roles, removing people (who can\'t come back), deleting posts, handing over, deleting', async () => {
  const c = await create(0);
  for (const i of [1, 2, 3]) await join(i, c);
  assert.match(await outcome(setRole(1, c, 2, 'mod')), /Only the owner/);
  await setRole(0, c, 1, 'mod');
  assert.deepEqual(await roles(c), { 0: 'owner', 1: 'mod', 2: 'member', 3: 'member' });
  // A mod removes a member; the member can't join again.
  await remove(1, c, 3);
  assert.match(await outcome(join(3, c)), /can't join this community/);
  // A mod can't remove the owner or another mod; a member can't remove anyone.
  await setRole(0, c, 2, 'mod');
  assert.match(await outcome(remove(1, c, 2)), /can't remove them/);
  assert.match(await outcome(remove(1, c, 0)), /can't remove them/);
  await setRole(0, c, 2, 'member');
  assert.match(await outcome(remove(2, c, 1)), /Only the owner and mods/);
  // Deleting posts: your own, or anyone's as owner/mod – not someone else's as a member.
  const p = await post(2, c, 'Member post');
  const q = await post(1, c, 'Mod post');
  assert.match(await outcome(as(2, 'select delete_community_post($1, $2)', [q, users[2]])), /only delete your own/);
  await as(1, 'select delete_community_post($1, $2)', [p, users[1]]);
  await as(1, 'select delete_community_post($1, $2)', [q, users[1]]);
  assert.equal((await community(c)).post_count, 0);
  // Editing: owner and mods, not members.
  assert.match(await outcome(as(2, 'select update_community($1, $2, $3, $4, $5)', [c, 'New name', '', 'gaming', users[2]])), /Only the owner and mods/);
  await as(1, 'select update_community($1, $2, $3, $4, $5)', [c, 'Souls players', 'Git gud', 'gaming', users[1]]);
  assert.equal((await community(c)).name, 'Souls players');
  // The owner can't just leave; they hand it over first.
  assert.match(await outcome(leave(0, c)), /give it to someone else first/);
  await setRole(0, c, 2, 'owner');
  assert.deepEqual(await roles(c), { 0: 'mod', 1: 'mod', 2: 'owner' });
  assert.equal(await outcome(leave(0, c)), 'ok');
  // Only the owner deletes it.
  assert.match(await outcome(as(1, 'select delete_community($1, $2)', [c, users[1]])), /Only the owner/);
  await as(2, 'select delete_community($1, $2)', [c, users[2]]);
  assert.equal(await community(c), undefined);
});

test('3 different people report a post: it is hidden (its writer still sees it), and each report reaches the owner of Peekaboo', async () => {
  const c = await create(0);
  const p = await post(0, c, 'Buy my mixtape');
  assert.match(await outcome(report(0, p)), /can't be reported/, 'not your own');
  await report(1, p);
  await report(1, p); // twice counts once
  await report(2, p);
  assert.deepEqual(await seenPosts(4, c), ['Buy my mixtape']);
  await report(3, p);
  assert.deepEqual(await seenPosts(4, c), [], 'hidden from everyone else');
  assert.deepEqual(await seenPosts(0, c), ['Buy my mixtape'], 'the writer still sees it');
  const filed = (await db.query("select reporter_id, reported_user_id, content_type, details from reports where reported_user_id = $1 order by created_at", [users[0]])).rows;
  assert.equal(filed.length, 3);
  assert.ok(filed.every((r) => r.content_type === 'user' && /Community post .* in @darksouls: "Buy my mixtape"/.test(r.details)));
  assert.match(await outcome(like(4, p)), /That post is gone/);
});

test('Nobody writes the tables directly; visitors see nothing', async () => {
  const c = await create(0);
  for (const sql of [
    "insert into communities(handle, name, topic) values ('sneaky', 'Sneaky', 'other')",
    `update communities set member_count = 999 where id = '${c}'`,
    `insert into community_members(community_id, user_id, role) values ('${c}', '${users[1]}', 'owner')`,
    `insert into community_posts(community_id, user_id, body) values ('${c}', '${users[0]}', 'hi')`,
    `delete from community_members where community_id = '${c}'`,
  ]) {
    assert.match(await outcome(as(1, sql)), /permission denied/, sql);
  }
  assert.match(await outcome(as(1, 'select * from private.community_bans')), /permission denied/);
  assert.match(await outcome(as(1, 'select * from communities', [], 'anon')), /permission denied/);
  assert.match(await outcome(as(0, 'select create_community($1, $2, $3, $4, $5)', ['Another', 'another', '', 'other', users[1]])), /login has changed/);
});

test('A banned account can\'t make, join or post', async () => {
  const c = await create(0);
  await join(1, c);
  await db.query("update auth.users set banned_until = now() + interval '1 day' where id = $1", [users[1]]);
  assert.match(await outcome(post(1, c)), /can't do this right now/);
  assert.match(await outcome(create(1, 'banned_one')), /can't do this right now/);
  assert.match(await outcome(join(1, c)), /can't do this right now/);
});

test('Posting fast: 20 posts in 10 minutes, then "slow down"', async () => {
  const c = await create(0);
  for (let n = 0; n < 20; n++) await post(0, c, `Post number ${n}`);
  assert.match(await outcome(post(0, c, 'one more')), /Slow down/);
});

test('An owner whose account is deleted: the oldest mod takes over (else the oldest member); nobody left, the community goes', async () => {
  const c = await create(0);
  await join(1, c);
  await join(2, c);
  await setRole(0, c, 2, 'mod');
  await db.query('delete from auth.users where id = $1', [users[0]]);
  assert.deepEqual(await roles(c), { 1: 'member', 2: 'owner' });
  assert.equal((await community(c)).member_count, 2);
  await db.query('delete from auth.users where id = $1', [users[2]]);
  assert.deepEqual(await roles(c), { 1: 'owner' });
  await db.query('delete from auth.users where id = $1', [users[1]]);
  assert.equal(await community(c), undefined);
});
