// Social links on your profile (supabase/migrations/20270122000000_profile_socials.sql): Snapchat, Instagram and
// TikTok usernames that only your accepted friends may see – decided on the server, so a username is never sent to
// someone who shouldn't have it. For an under-18 owner, an adult only sees them if the teen accepted them.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users.
// Nothing here talks to a live project.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { applyMigrationFile, asUser, createLocalDatabase, friend, seedUsers, wordFilterOn } from './local-db.mjs';

const MIGRATION = '20270122000000_profile_socials.sql';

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
const save = async (i, snap, insta, tik, expected = users[i]) =>
  (await as(i, 'select save_my_socials($1, $2, $3, $4) as r', [snap, insta, tik, expected])).rows[0].r;
// Since 8 Dec 2026 the answer also has "link" (the profile link – tests/database/profile-link.test.mjs checks it).
// Nobody here has a link, so it is always null: left out to keep these checks about the usernames.
const seenBy = async (viewer, owner) => {
  const answer = (await as(viewer, 'select socials_of($1) as r', [users[owner]])).rows[0].r;
  if (answer === null) return null;
  assert.ok(answer.link == null); // null, or not there at all (the older function)
  const { link, ...rest } = answer;
  return rest;
};
const birthday = (i, years) => db.query("insert into age_checks(user_id, birthday, blocked) values ($1, (current_date - make_interval(years => $2))::date, $3) on conflict (user_id) do update set birthday = excluded.birthday, blocked = excluded.blocked", [users[i], years, years < 18]);

test('Saving tidies the usernames, and you always see your own', async () => {
  assert.deepEqual(await save(0, '  @ray.snap ', 'ray_b', ''), { snapchat: 'ray.snap', instagram: 'ray_b', tiktok: null, shown: true });
  assert.deepEqual(await seenBy(0, 0), { snapchat: 'ray.snap', instagram: 'ray_b', tiktok: null, shown: true });
  // Saving again replaces them; an empty one takes that app off.
  assert.deepEqual(await save(0, null, 'ray_b', 'ray-tok'), { snapchat: null, instagram: 'ray_b', tiktok: 'ray-tok', shown: true });
  // Nothing saved yet: your own answer is empty, not an error.
  assert.deepEqual(await seenBy(1, 1), { snapchat: null, instagram: null, tiktok: null, shown: true });
});

test('A username that is not a username is refused: a link, spaces, too long, odd letters, a swear word', async () => {
  for (const bad of ['https://instagram.com/ray', 'ray b', 'r'.repeat(31), 'ray!', 'rày', 'a/b']) {
    assert.match(await outcome(save(0, null, bad, null)), /letters, numbers, dots, underscores and dashes/, bad);
  }
  assert.notEqual(await outcome(save(0, 'fuck.this', null, null)), 'ok');
  assert.equal((await db.query('select count(*)::int as n from profile_socials')).rows[0].n, 0);
  // 30 characters is fine.
  assert.equal(await outcome(save(0, 'a'.repeat(30), null, null)), 'ok');
});

test('Only accepted friends see them: not strangers, not a request still waiting, not someone blocked or banned', async () => {
  await save(0, 'ray.snap', 'ray_b', 'ray_tok');
  await friend(db, users[0], users[1]);
  assert.deepEqual(await seenBy(1, 0), { snapchat: 'ray.snap', instagram: 'ray_b', tiktok: 'ray_tok', shown: true });
  // A stranger.
  assert.equal(await seenBy(2, 0), null);
  // A friend request that is still waiting – either way round.
  await db.query("insert into friendships(requester_id, addressee_id, status) values ($1, $2, 'pending'), ($3, $1, 'pending')", [users[0], users[3], users[4]]);
  assert.equal(await seenBy(3, 0), null);
  assert.equal(await seenBy(4, 0), null);
  // A friend who gets blocked (either way) stops seeing them.
  await friend(db, users[0], users[5]);
  assert.notEqual(await seenBy(5, 0), null);
  await db.query('alter table public.blocks disable trigger user');
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[5], users[0]]);
  await db.query('alter table public.blocks enable trigger user');
  assert.equal(await seenBy(5, 0), null);
  // A banned friend sees nothing, and a banned owner shows nothing.
  await db.query("update auth.users set banned_until = now() + interval '1 day' where id = $1", [users[1]]);
  assert.equal(await seenBy(1, 0), null);
  await db.query('update auth.users set banned_until = null where id = $1', [users[1]]);
  await db.query("update auth.users set banned_until = now() + interval '1 day' where id = $1", [users[0]]);
  assert.equal(await seenBy(1, 0), null);
});

test('"Show my socials to friends" off hides them from everyone but you', async () => {
  await save(0, 'ray.snap', null, null);
  await friend(db, users[0], users[1]);
  assert.equal((await as(0, 'select set_socials_shown(false, $1) as on', [users[0]])).rows[0].on, false);
  assert.equal(await seenBy(1, 0), null);
  assert.deepEqual(await seenBy(0, 0), { snapchat: 'ray.snap', instagram: null, tiktok: null, shown: false });
  // Saving new usernames keeps the switch as it was.
  assert.equal((await save(0, 'ray.snap2', null, null)).shown, false);
  assert.equal(await seenBy(1, 0), null);
  await as(0, 'select set_socials_shown(true, $1)', [users[0]]);
  assert.deepEqual(await seenBy(1, 0), { snapchat: 'ray.snap2', instagram: null, tiktok: null, shown: true });
  // The switch can be set before any username is saved (it starts on).
  await as(2, 'select set_socials_shown(false, $1)', [users[2]]);
  assert.equal((await seenBy(2, 2)).shown, false);
});

test('An under-18 owner: an adult who added them in one tap, and whom the teen never accepted, sees nothing', async () => {
  await birthday(0, 15); // the owner, a teen
  await birthday(1, 30); // an adult the teen accepted
  await birthday(2, 30); // an adult from an old one-tap add the teen never said yes to
  await birthday(3, 16); // a teen friend
  await save(0, 'teen.snap', null, null);
  for (const i of [1, 2, 3]) await friend(db, users[0], users[i]);
  await db.query('insert into private.live_unconfirmed_friends(teen, other) values ($1, $2)', [users[0], users[2]]);
  assert.notEqual(await seenBy(1, 0), null, 'an adult the teen accepted');
  assert.notEqual(await seenBy(3, 0), null, 'a teen friend');
  assert.equal(await seenBy(2, 0), null, 'the adult the teen never accepted');
  // An adult stranger never sees a teen's links, of course.
  await birthday(4, 40);
  assert.equal(await seenBy(4, 0), null);
});

test('Nobody can read or write the table directly, and it is only for the account the screen belongs to', async () => {
  await save(0, 'ray.snap', null, null);
  await friend(db, users[0], users[1]);
  // Even a friend gets no rows from the table itself; you only get your own.
  assert.equal((await as(1, 'select count(*)::int as n from profile_socials')).rows[0].n, 0);
  assert.equal((await as(0, 'select count(*)::int as n from profile_socials')).rows[0].n, 1);
  for (const sql of [
    "insert into profile_socials(user_id, snapchat) values ($1, 'x')",
    "update profile_socials set snapchat = 'x' where user_id = $1",
    'delete from profile_socials where user_id = $1',
  ]) {
    assert.match(await outcome(as(0, sql, [users[0]])), /permission denied/);
  }
  assert.match(await outcome(save(0, 'a', null, null, users[1])), /Your login has changed/);
  assert.match(await outcome(as(0, 'select set_socials_shown(false, $1)', [users[1]])), /Your login has changed/);
  for (const sql of ['select socials_of($1)', "select save_my_socials('a', null, null, $1)", 'select set_socials_shown(true, $1)']) {
    assert.match(await outcome(as(0, sql, [users[0]], 'anon')), /permission denied/);
  }
  assert.equal((await db.query("select relrowsecurity as on from pg_class where oid = 'public.profile_socials'::regclass")).rows[0].on, true);
});

test('Deleting an account deletes its social links; the emergency off switch closes it and the file brings it back', async () => {
  await save(0, 'ray.snap', null, null);
  await friend(db, users[0], users[1]);
  await db.exec('revoke execute on function public.socials_of(uuid) from authenticated;');
  assert.match(await outcome(seenBy(1, 0)), /permission denied/);
  await applyMigrationFile(db, MIGRATION);
  assert.notEqual(await seenBy(1, 0), null);
  await db.query('delete from auth.users where id = $1', [users[0]]);
  assert.equal((await db.query('select count(*)::int as n from profile_socials')).rows[0].n, 0);
});
