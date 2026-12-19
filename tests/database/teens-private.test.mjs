// Under-18 accounts always count as private (supabase/migrations/20270215000000_teens_always_private.sql, the owner
// said yes on 19 Dec 2026). An account whose owner is under 18, or has no birthday saved, is private everywhere the
// server asks "is this account public?" – whatever its own switch says. Nothing saved is changed: on their 18th
// birthday their own switch counts again. Friends and accepted followers keep seeing what they saw before.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users.
// Nothing here talks to a live project.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { applyMigrationFile, asUser, createLocalDatabase, seedUsers } from './local-db.mjs';

const MIGRATION = '20270215000000_teens_always_private.sql';

// Who is who. Every account's own "Private account" switch is OFF (public) unless a test says otherwise.
const TEEN = 0;            // 16, public switch: the account this file is about
const ADULT_STRANGER = 1;  // 30, no link to anyone
const TEEN_STRANGER = 2;   // 15, no link to anyone
const NO_BDAY_STRANGER = 3; // no birthday saved, no link to anyone
const FOLLOWER = 4;        // 30, follows TEEN (TEEN said yes), TEEN doesn't follow back
const FRIEND = 5;          // 17, friends with TEEN (they follow each other)
const ADULT = 6;           // 30, public switch: must work exactly as before
const NO_BDAY = 7;         // no birthday saved, public switch: counts as private too
const STRANGERS = [ADULT_STRANGER, TEEN_STRANGER, NO_BDAY_STRANGER];

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects, net.sent restart identity;');
  users = await seedUsers(db, 8);
  for (const [i, years] of [[TEEN, 16], [ADULT_STRANGER, 30], [TEEN_STRANGER, 15], [FOLLOWER, 30], [FRIEND, 17], [ADULT, 30]]) {
    await birthday(i, years);
  }
  await db.query('update profiles set is_private = false, bio = $2 where id = any($1)', [users, 'my bio']);
  // FOLLOWER asks to follow TEEN (always a request under 18) and TEEN says yes.
  assert.equal(await follow(FOLLOWER, TEEN), 'requested');
  assert.equal(await answer(TEEN, FOLLOWER, true), 'accepted');
  // FRIEND and TEEN follow each other: friends (both under 18, both said yes).
  assert.equal(await follow(FRIEND, TEEN), 'requested');
  assert.equal(await answer(TEEN, FRIEND, true), 'accepted');
  assert.equal(await follow(TEEN, FRIEND), 'requested');
  assert.equal(await answer(FRIEND, TEEN, true), 'friends');
});

const as = (i, sql, args = [], role = 'authenticated') => asUser(db, users[i], (tx) => tx.query(sql, args), role);
const outcome = (work) => work.then(() => 'ok', (error) => error.message);
const birthday = (i, years) => db.query(
  "insert into age_checks(user_id, birthday, blocked) values ($1, (current_date - make_interval(years => $2))::date, $3) on conflict (user_id) do update set birthday = excluded.birthday, blocked = excluded.blocked",
  [users[i], years, years < 18]);
const follow = async (i, j) => (await as(i, 'select follow($1, $2) as r', [users[j], users[i]])).rows[0].r;
const answer = async (i, j, yes) => (await as(i, 'select answer_follow_request($1, $2, $3) as r', [users[j], yes, users[i]])).rows[0].r;

// A post (with its photo in the media store), a like and a comment from the friend, and a story – all for "Everyone".
async function content(i) {
  const post = randomUUID();
  const photo = `${users[i]}/posts/${randomUUID()}.jpg`;
  await as(i, "insert into storage.objects(bucket_id, name) values ('media', $1)", [photo]);
  await as(i, "insert into posts(id, user_id, media_path, audience) values ($1, $2, $3, 'everyone')", [post, users[i], photo]);
  const story = randomUUID();
  const storyPhoto = `${users[i]}/stories/${randomUUID()}.jpg`;
  await as(i, "insert into storage.objects(bucket_id, name) values ('media', $1)", [storyPhoto]);
  await as(i, "insert into stories(id, user_id, media_path, audience) values ($1, $2, $3, 'everyone')", [story, users[i], storyPhoto]);
  // Someone allowed to see it likes it and comments on it (the friend for the teen; the owner themselves otherwise).
  const fan = i === TEEN ? FRIEND : i;
  await as(fan, 'insert into likes(user_id, post_id) values ($1, $2)', [users[fan], post]);
  await as(fan, "insert into comments(user_id, post_id, body) values ($1, $2, 'nice')", [users[fan], post]);
  // A profile sound and a profile link.
  const sound = `${users[i]}/${randomUUID()}.mp3`;
  await as(i, "insert into storage.objects(bucket_id, name) values ('sounds', $1)", [sound]);
  await as(i, 'update profiles set sound_path = $1 where id = $2', [sound, users[i]]);
  await as(i, 'select save_my_link($1, $2)', ['https://example.com/me', users[i]]);
  return { post, photo, story, storyPhoto, sound };
}

// Everything viewer v can get of owner o's things, in one object (so one assert shows all of it).
async function view(v, o, things) {
  const one = async (sql, args) => (await as(v, sql, args)).rows[0];
  const about = (await one('select profile_about($1) as r', [users[o]])).r;
  const socials = (await one('select socials_of($1) as r', [users[o]])).r;
  return {
    post: (await one('select count(*)::int as n from posts where id = $1', [things.post])).n === 1,
    photo: (await one('select count(*)::int as n from storage.objects where name = $1', [things.photo])).n === 1,
    likes: (await one('select count(*)::int as n from likes where post_id = $1', [things.post])).n,
    comments: (await one('select count(*)::int as n from comments where post_id = $1', [things.post])).n,
    story: (await one('select count(*)::int as n from stories where id = $1', [things.story])).n === 1,
    storyPhoto: (await one('select count(*)::int as n from storage.objects where name = $1', [things.storyPhoto])).n === 1,
    bio: about?.bio ?? null,
    hidden: about?.hidden ?? null,
    link: socials?.link ?? null,
    sound: (await one('select count(*)::int as n from storage.objects where name = $1', [things.sound])).n === 1,
    followers: (await one('select followers_of($1) as r', [users[o]])).r !== null,
  };
}
const NOTHING = { post: false, photo: false, likes: 0, comments: 0, story: false, storyPhoto: false, bio: null, hidden: true, link: null, sound: false, followers: false };
const EVERYTHING_BUT_LISTS = { post: true, photo: true, likes: 1, comments: 1, story: false, storyPhoto: false, bio: 'my bio', hidden: false, link: 'https://example.com/me', sound: true, followers: false };

test('Strangers (an adult, an under-18 and one with no birthday) get nothing of an under-18 public account', async () => {
  const things = await content(TEEN);
  for (const v of STRANGERS) {
    assert.deepEqual(await view(v, TEEN, things), NOTHING, `stranger ${v}`);
    // They can't like or comment on it either.
    assert.match(await outcome(as(v, 'insert into likes(user_id, post_id) values ($1, $2)', [users[v], things.post])), /row-level security/);
    assert.match(await outcome(as(v, "insert into comments(user_id, post_id, body) values ($1, $2, 'hi')", [users[v], things.post])), /row-level security/);
    // Picture, name, @username and the two numbers still show, so people can ask to follow.
    const row = (await as(v, 'select username from profiles where id = $1', [users[TEEN]])).rows[0];
    assert.equal(row.username, 'qa_user_0');
    assert.deepEqual((await as(v, 'select follow_counts($1) as r', [users[TEEN]])).rows[0].r, { followers: 2, following: 1 });
  }
  // The saved switch is not changed.
  assert.equal((await db.query('select is_private from profiles where id = $1', [users[TEEN]])).rows[0].is_private, false);
});

test('An account with no birthday saved also counts as private', async () => {
  const things = await content(NO_BDAY);
  for (const v of STRANGERS) {
    const seen = await view(v, NO_BDAY, things);
    assert.deepEqual({ ...seen, likes: 0, comments: 0 }, NOTHING, `stranger ${v}`);
    assert.equal(seen.likes + seen.comments, 0, `stranger ${v}`);
  }
});

test('An accepted follower and a friend still see what they saw before; the teen sees all of their own', async () => {
  const things = await content(TEEN);
  // The follower: "Everyone" posts, the story, bio, link and sound; the lists stay friends only (as before).
  assert.deepEqual(await view(FOLLOWER, TEEN, things), { ...EVERYTHING_BUT_LISTS, story: true, storyPhoto: true });
  // The friend: all of it, lists too.
  assert.deepEqual(await view(FRIEND, TEEN, things), { ...EVERYTHING_BUT_LISTS, story: true, storyPhoto: true, followers: true });
  // The teen themselves.
  assert.deepEqual(await view(TEEN, TEEN, things), { ...EVERYTHING_BUT_LISTS, story: true, storyPhoto: true, followers: true });
  // The follower can still like and comment.
  assert.equal(await outcome(as(FOLLOWER, 'insert into likes(user_id, post_id) values ($1, $2)', [users[FOLLOWER], things.post])), 'ok');
  // A "Close friends" post stays hidden from the follower (who isn't a friend), as before.
  const close = randomUUID();
  await as(TEEN, "insert into posts(id, user_id, media_path, audience) values ($1, $2, $3, 'close_friends')", [close, users[TEEN], `${users[TEEN]}/posts/${randomUUID()}.jpg`]);
  assert.equal((await as(FOLLOWER, 'select count(*)::int as n from posts where id = $1', [close])).rows[0].n, 0);
});

test('A follow request the teen has not answered yet shows nothing; a "no" shows nothing', async () => {
  const things = await content(TEEN);
  assert.equal(await follow(ADULT_STRANGER, TEEN), 'requested');
  assert.deepEqual(await view(ADULT_STRANGER, TEEN, things), NOTHING);
  assert.equal(await answer(TEEN, ADULT_STRANGER, false), 'declined');
  assert.deepEqual(await view(ADULT_STRANGER, TEEN, things), NOTHING);
});

test('An adult\'s public account is unchanged: strangers of every age see its "Everyone" posts, bio, link and sound', async () => {
  const things = await content(ADULT);
  for (const v of STRANGERS) {
    // Stories were never for strangers, and lists are friends only – as before.
    assert.deepEqual(await view(v, ADULT, things), EVERYTHING_BUT_LISTS, `stranger ${v}`);
  }
  // A follow of an adult's public account still counts at once.
  assert.equal(await follow(ADULT_STRANGER, ADULT), 'following');
  // An adult who turns the switch on: private, as before.
  await db.query('update profiles set is_private = true where id = $1', [users[ADULT]]);
  assert.deepEqual(await view(TEEN_STRANGER, ADULT, things), NOTHING);
});

test('On their 18th birthday a teen\'s own switch counts again (public if they left it off); the day before, still private', async () => {
  const things = await content(TEEN);
  // One day short of 18.
  await db.query("update age_checks set birthday = (current_date - interval '18 years' + interval '1 day')::date, blocked = true where user_id = $1", [users[TEEN]]);
  assert.deepEqual(await view(ADULT_STRANGER, TEEN, things), NOTHING);
  // 18 today.
  await db.query("update age_checks set birthday = (current_date - interval '18 years')::date, blocked = false where user_id = $1", [users[TEEN]]);
  assert.deepEqual(await view(ADULT_STRANGER, TEEN, things), EVERYTHING_BUT_LISTS);
  assert.equal(await follow(TEEN_STRANGER, TEEN), 'following', 'a follow counts at once now');
  // A teen who had turned the switch on stays private after 18.
  await db.query('update profiles set is_private = true where id = $1', [users[TEEN]]);
  assert.deepEqual(await view(ADULT_STRANGER, TEEN, things), NOTHING);
});

test('Adding a birthday of 18+ to a no-birthday account makes its own switch count; one under 18 keeps it private', async () => {
  const things = await content(NO_BDAY);
  await db.query("insert into age_checks(user_id, birthday, blocked) values ($1, current_date - interval '14 years', true)", [users[NO_BDAY]]);
  assert.equal((await view(ADULT_STRANGER, NO_BDAY, things)).post, false);
  await db.query("update age_checks set birthday = current_date - interval '25 years', blocked = false where user_id = $1", [users[NO_BDAY]]);
  assert.equal((await view(ADULT_STRANGER, NO_BDAY, things)).post, true);
});

test('Running the file again is safe; the helper is not for app users; signatures and rights are kept', async () => {
  const things = await content(TEEN);
  const adultThings = await content(ADULT);
  const rights = async () => (await db.query(`
    select p.oid::regprocedure::text as fn,
           has_function_privilege('authenticated', p.oid, 'execute') and has_schema_privilege('authenticated', n.oid, 'usage') as authed,
           has_function_privilege('anon', p.oid, 'execute') and has_schema_privilege('anon', n.oid, 'usage') as anon,
           p.prosecdef as definer
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where (n.nspname, p.proname) in (('private','acts_private'), ('private','can_see_posts'), ('private','follow_needs_request'),
            ('private','can_see_follow_lists'), ('public','profile_about'), ('public','socials_of'), ('private','can_read_sound'))
     order by 1`)).rows;
  const first = await rights();
  assert.deepEqual(first.map((r) => r.fn), [
    'private.acts_private(uuid)', 'private.can_read_sound(text)', 'private.can_see_follow_lists(uuid)',
    'private.can_see_posts(uuid)', 'private.follow_needs_request(uuid)', 'profile_about(uuid)', 'socials_of(uuid)',
  ]);
  assert.ok(first.every((r) => r.definer), 'all run with the server\'s own rights');
  assert.ok(first.every((r) => !r.anon), 'nothing for people who are not logged in');
  assert.equal(first.find((r) => r.fn === 'private.acts_private(uuid)').authed, false, 'the helper is only for the server');
  await applyMigrationFile(db, MIGRATION);
  await applyMigrationFile(db, MIGRATION);
  assert.deepEqual(await rights(), first);
  assert.deepEqual(await view(ADULT_STRANGER, TEEN, things), NOTHING);
  assert.deepEqual(await view(FRIEND, TEEN, things), { ...EVERYTHING_BUT_LISTS, story: true, storyPhoto: true, followers: true });
  assert.deepEqual(await view(ADULT_STRANGER, ADULT, adultThings), EVERYTHING_BUT_LISTS);
  // Nothing saved changed.
  assert.deepEqual((await db.query('select count(*)::int as n from profiles where is_private')).rows[0].n, 0);
});

test('Every server function that asks "is this account public?" goes through private.acts_private', async () => {
  // The newest version of every function in the database: none reads profiles.is_private any more, except the
  // helper itself and the App Store app's two "friends at once" paths, which also need an adult (checked below).
  const { rows } = await db.query(`
    select n.nspname || '.' || p.proname as fn, pg_get_functiondef(p.oid) as body
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'private') and p.prokind = 'f' and pg_get_functiondef(p.oid) ~ 'is_private'`);
  const readers = rows.map((r) => r.fn).sort();
  assert.deepEqual(readers, ['private.acts_private', 'public.accept_invite', 'public.friends_of', 'public.send_friend_request']);
  for (const r of rows.filter((x) => ['public.accept_invite', 'public.send_friend_request'].includes(x.fn))) {
    assert.match(r.body, /age_group\([a-z_]+\) = 'adult'/, `${r.fn} must only treat an adult's account as public`);
  }
  // friends_of only uses it to check the account exists.
  assert.match(rows.find((r) => r.fn === 'public.friends_of').body, /they_are_private is null/);
});
