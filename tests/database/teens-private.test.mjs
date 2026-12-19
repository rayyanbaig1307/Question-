// Under-18 accounts START private, and a teen may switch to public (supabase/migrations/
// 20270216000000_teens_private_by_default.sql, the owner, 19 Dec 2026: "under 18 accounts are created private by
// default, and under 18 users can switch to public if they want"). It replaces the "always private" rule of
// 20270215000000_teens_always_private.sql.
// What it means:
//   * An account counts as private when its own "Private account" switch is on, or when no birthday is saved yet.
//   * Saving a birthday that makes someone under 18 turns their switch ON (a new account, or a birthday changed from
//     18+ to under 18). A teen who then turns it off really is public: strangers see their "Everyone" posts and bio.
//   * Following someone under 18 is STILL always a request they must accept, even with a public account.
//   * Once, when the file first runs, every under-18 account whose switch is off gets it turned on (they were
//     already treated as private, so nobody sees anything new). Running the file again never does it again.
//   * Adults: exactly as before. Friends and accepted followers keep seeing what they saw before.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users.
// Nothing here talks to a live project.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { applyMigrationFile, asUser, createLocalDatabase, migrationSql, seedUsers } from './local-db.mjs';

const MIGRATION = '20270216000000_teens_private_by_default.sql';
const OLD_MIGRATION = '20270215000000_teens_always_private.sql';
const ONCE_STEP = 'teens_switch_on_20270216';

// Who is who. Every account's own "Private account" switch is OFF (public) unless a test says otherwise – except
// TEEN, whose switch is ON (like every new under-18 account).
const TEEN = 0;            // 16, switch ON: the account this file is about
const ADULT_STRANGER = 1;  // 30, no link to anyone
const TEEN_STRANGER = 2;   // 15, no link to anyone
const NO_BDAY_STRANGER = 3; // no birthday saved, no link to anyone
const FOLLOWER = 4;        // 30, follows TEEN (TEEN said yes), TEEN doesn't follow back
const FRIEND = 5;          // 17, friends with TEEN (they follow each other)
const ADULT = 6;           // 30, public switch: must work exactly as before
const NO_BDAY = 7;         // no birthday saved, public switch: counts as private
const NEW_A = 8;           // no birthday yet: answers the birthday question in a test
const NEW_B = 9;           // no birthday yet: answers the birthday question in a test
const STRANGERS = [ADULT_STRANGER, TEEN_STRANGER, NO_BDAY_STRANGER];

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects, net.sent restart identity;');
  users = await seedUsers(db, 10);
  for (const [i, years] of [[TEEN, 16], [ADULT_STRANGER, 30], [TEEN_STRANGER, 15], [FOLLOWER, 30], [FRIEND, 17], [ADULT, 30]]) {
    await birthday(i, years);
  }
  await db.query('update profiles set is_private = false, bio = $2 where id = any($1)', [users, 'my bio']);
  await setSwitch(TEEN, true);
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
// A birthday saved straight into the table (by the server, or the owner in the SQL Editor).
const birthday = (i, years) => db.query(
  "insert into age_checks(user_id, birthday, blocked) values ($1, (current_date - make_interval(years => $2))::date, $3) on conflict (user_id) do update set birthday = excluded.birthday, blocked = excluded.blocked",
  [users[i], years, years < 18]);
// A date of birth that makes someone `years` old today (as text, for the app's own birthday calls).
const bornYearsAgo = async (years) => (await db.query("select (current_date - make_interval(years => $1))::date::text as d", [years])).rows[0].d;
const setBirthday = async (i, years) => (await as(i, 'select set_birthday($1::date) as r', [await bornYearsAgo(years)])).rows[0].r;
const changeBirthday = async (i, years) => (await as(i, 'select change_birthday($1::date, $2) as r', [await bornYearsAgo(years), users[i]])).rows[0].r;
// The user turns their own "Private account" switch on or off (the app saves it on their own profile row).
const setSwitch = (i, on) => as(i, 'update profiles set is_private = $1 where id = $2', [on, users[i]]);
const switchOf = async (i) => (await db.query('select is_private from profiles where id = $1', [users[i]])).rows[0].is_private;
const follow = async (i, j) => (await as(i, 'select follow($1, $2) as r', [users[j], users[i]])).rows[0].r;
const answer = async (i, j, yes) => (await as(i, 'select answer_follow_request($1, $2, $3) as r', [users[j], yes, users[i]])).rows[0].r;
const seesPost = async (v, id) => (await as(v, 'select count(*)::int as n from posts where id = $1', [id])).rows[0].n === 1;
const doneOnce = async () => (await db.query('select step from private.done_once order by step')).rows.map((r) => r.step);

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
const ALL_OF_IT = { ...EVERYTHING_BUT_LISTS, story: true, storyPhoto: true, followers: true };

// ---------------------------------------------------------------------------------------------------------------------
// An under-18 account with its switch ON (how every under-18 account starts)
// ---------------------------------------------------------------------------------------------------------------------

test('Switch on: strangers (an adult, an under-18 and one with no birthday) get nothing of an under-18 account', async () => {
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
  assert.equal(await switchOf(TEEN), true);
});

test('Switch on: an accepted follower and a friend still see what they saw before; the teen sees all of their own', async () => {
  const things = await content(TEEN);
  // The follower: "Everyone" posts, the story, bio, link and sound; the lists stay friends only (as before).
  assert.deepEqual(await view(FOLLOWER, TEEN, things), { ...EVERYTHING_BUT_LISTS, story: true, storyPhoto: true });
  // The friend: all of it, lists too.
  assert.deepEqual(await view(FRIEND, TEEN, things), ALL_OF_IT);
  // The teen themselves.
  assert.deepEqual(await view(TEEN, TEEN, things), ALL_OF_IT);
  // The follower can still like and comment.
  assert.equal(await outcome(as(FOLLOWER, 'insert into likes(user_id, post_id) values ($1, $2)', [users[FOLLOWER], things.post])), 'ok');
  // A "Close friends" post stays hidden from the follower (who isn't a friend), as before.
  const close = randomUUID();
  await as(TEEN, "insert into posts(id, user_id, media_path, audience) values ($1, $2, $3, 'close_friends')", [close, users[TEEN], `${users[TEEN]}/posts/${randomUUID()}.jpg`]);
  assert.equal(await seesPost(FOLLOWER, close), false);
});

test('Switch on: a follow request the teen has not answered yet shows nothing; a "no" shows nothing', async () => {
  const things = await content(TEEN);
  assert.equal(await follow(ADULT_STRANGER, TEEN), 'requested');
  assert.deepEqual(await view(ADULT_STRANGER, TEEN, things), NOTHING);
  assert.equal(await answer(TEEN, ADULT_STRANGER, false), 'declined');
  assert.deepEqual(await view(ADULT_STRANGER, TEEN, things), NOTHING);
});

// ---------------------------------------------------------------------------------------------------------------------
// An under-18 account that turned its switch OFF (went public)
// ---------------------------------------------------------------------------------------------------------------------

test('Switch off: strangers of every age see the teen\'s "Everyone" posts, bio, link and sound, like any public account', async () => {
  const things = await content(TEEN);
  await setSwitch(TEEN, false);
  assert.equal(await switchOf(TEEN), false, 'a teen may turn the switch off');
  for (const v of STRANGERS) {
    // Stories were never for strangers, and the follower lists are friends only – as for an adult's public account.
    assert.deepEqual(await view(v, TEEN, things), EVERYTHING_BUT_LISTS, `stranger ${v}`);
  }
  // Friends and the accepted follower see what they saw before.
  assert.deepEqual(await view(FRIEND, TEEN, things), ALL_OF_IT);
  assert.deepEqual(await view(FOLLOWER, TEEN, things), { ...EVERYTHING_BUT_LISTS, story: true, storyPhoto: true });
  // Turned back on: private again at once.
  await setSwitch(TEEN, true);
  for (const v of STRANGERS) assert.deepEqual(await view(v, TEEN, things), NOTHING, `stranger ${v}, switch back on`);
});

test('Switch off: following a teen is STILL a request they must accept, and a request alone gives nothing extra', async () => {
  const things = await content(TEEN);
  await setSwitch(TEEN, false);
  assert.equal(await follow(ADULT_STRANGER, TEEN), 'requested', 'an adult');
  assert.equal(await follow(TEEN_STRANGER, TEEN), 'requested', 'an under-18');
  const waiting = (await db.query("select count(*)::int as n from follows where followee_id = $1 and status = 'pending'", [users[TEEN]])).rows[0].n;
  assert.equal(waiting, 2, 'nobody became a follower without the teen saying yes');
  assert.deepEqual((await as(ADULT_STRANGER, 'select follow_counts($1) as r', [users[TEEN]])).rows[0].r, { followers: 2, following: 1 });
  // While waiting they see what any stranger sees of a public account: no story, no lists.
  assert.deepEqual(await view(ADULT_STRANGER, TEEN, things), EVERYTHING_BUT_LISTS);
  // The teen says yes: now a follower (the story too, like any follower).
  assert.equal(await answer(TEEN, ADULT_STRANGER, true), 'accepted');
  assert.deepEqual(await view(ADULT_STRANGER, TEEN, things), { ...EVERYTHING_BUT_LISTS, story: true, storyPhoto: true });
  // The App Store app's Add never makes anyone friends with a teen at once, public or not.
  assert.equal((await as(ADULT, 'select send_friend_request($1) as r', [users[TEEN]])).rows[0].r, 'pending');
  // The teen with the switch on again: the same, still a request.
  await setSwitch(TEEN, true);
  assert.equal(await follow(ADULT, TEEN), 'requested');
});

test('Switch off: "Close friends" and "Specific people" posts stay hidden from strangers and from a follower', async () => {
  await setSwitch(TEEN, false);
  const close = randomUUID();
  await as(TEEN, "insert into posts(id, user_id, media_path, audience) values ($1, $2, $3, 'close_friends')", [close, users[TEEN], `${users[TEEN]}/posts/${randomUUID()}.jpg`]);
  // A list with only the friend on it.
  const list = randomUUID();
  await as(TEEN, 'select save_audience_list($1, $2, $3)', [list, [users[FRIEND]], users[TEEN]]);
  const listed = randomUUID();
  await as(TEEN, 'insert into posts(id, user_id, media_path, audience) values ($1, $2, $3, $4)', [listed, users[TEEN], `${users[TEEN]}/posts/${randomUUID()}.jpg`, `list:${list}`]);
  for (const v of [...STRANGERS, FOLLOWER]) {
    assert.equal(await seesPost(v, close), false, `close friends post, viewer ${v}`);
    assert.equal(await seesPost(v, listed), false, `list post, viewer ${v}`);
  }
  // The friend on the list sees the list post; the teen sees both.
  assert.equal(await seesPost(FRIEND, listed), true);
  assert.equal(await seesPost(TEEN, close), true);
  assert.equal(await seesPost(TEEN, listed), true);
});

// ---------------------------------------------------------------------------------------------------------------------
// No birthday saved, and adults
// ---------------------------------------------------------------------------------------------------------------------

test('An account with no birthday saved still counts as private, even with its switch off; following it is a request', async () => {
  const things = await content(NO_BDAY);
  assert.equal(await switchOf(NO_BDAY), false);
  for (const v of STRANGERS) {
    const seen = await view(v, NO_BDAY, things);
    assert.deepEqual({ ...seen, likes: 0, comments: 0 }, NOTHING, `stranger ${v}`);
    assert.equal(seen.likes + seen.comments, 0, `stranger ${v}`);
  }
  assert.equal(await follow(ADULT_STRANGER, NO_BDAY), 'requested');
});

test('An adult\'s public account is unchanged: strangers of every age see its "Everyone" posts, bio, link and sound', async () => {
  const things = await content(ADULT);
  for (const v of STRANGERS) {
    // Stories were never for strangers, and lists are friends only – as before.
    assert.deepEqual(await view(v, ADULT, things), EVERYTHING_BUT_LISTS, `stranger ${v}`);
  }
  // A follow of an adult's public account still counts at once.
  assert.equal(await follow(ADULT_STRANGER, ADULT), 'following');
  // An adult who turns the switch on: private, as before, and a follow is a request.
  await setSwitch(ADULT, true);
  assert.deepEqual(await view(TEEN_STRANGER, ADULT, things), NOTHING);
  assert.equal(await follow(TEEN_STRANGER, ADULT), 'requested');
});

test('On their 18th birthday nothing about the switch changes: on stays on, off stays off; only the follow rule relaxes', async () => {
  const things = await content(TEEN);
  // One day short of 18, switch on (as it started): private.
  await db.query("update age_checks set birthday = (current_date - interval '18 years' + interval '1 day')::date, blocked = true where user_id = $1", [users[TEEN]]);
  assert.deepEqual(await view(ADULT_STRANGER, TEEN, things), NOTHING);
  // 18 today: the switch is still on (turning 18 never turns it off), so still private.
  await db.query("update age_checks set birthday = (current_date - interval '18 years')::date, blocked = false where user_id = $1", [users[TEEN]]);
  assert.equal(await switchOf(TEEN), true);
  assert.deepEqual(await view(ADULT_STRANGER, TEEN, things), NOTHING);
  assert.equal(await follow(TEEN_STRANGER, TEEN), 'requested');
  // They turn it off: public, and now a follow counts at once (an adult's public account).
  await setSwitch(TEEN, false);
  assert.deepEqual(await view(ADULT_STRANGER, TEEN, things), EVERYTHING_BUT_LISTS);
  assert.equal(await follow(ADULT_STRANGER, TEEN), 'following', 'a follow counts at once now');
});

test('A teen who went public and then turns 18 stays public; the day before, strangers already saw it but follows were requests', async () => {
  const things = await content(TEEN);
  await setSwitch(TEEN, false);
  await db.query("update age_checks set birthday = (current_date - interval '18 years' + interval '1 day')::date, blocked = true where user_id = $1", [users[TEEN]]);
  assert.deepEqual(await view(ADULT_STRANGER, TEEN, things), EVERYTHING_BUT_LISTS);
  assert.equal(await follow(ADULT_STRANGER, TEEN), 'requested');
  await db.query("update age_checks set birthday = (current_date - interval '18 years')::date, blocked = false where user_id = $1", [users[TEEN]]);
  assert.equal(await switchOf(TEEN), false, 'still their own choice');
  assert.deepEqual(await view(TEEN_STRANGER, TEEN, things), EVERYTHING_BUT_LISTS);
  assert.equal(await follow(TEEN_STRANGER, TEEN), 'following');
});

// ---------------------------------------------------------------------------------------------------------------------
// The switch is turned ON when a birthday says under 18
// ---------------------------------------------------------------------------------------------------------------------

test('Answering the birthday question with an under-18 birthday turns the switch on; an 18+ one leaves it alone', async () => {
  assert.equal(await switchOf(NEW_A), false);
  assert.equal(await switchOf(NEW_B), false);
  assert.equal(await setBirthday(NEW_A, 14), 'ok');
  assert.equal(await switchOf(NEW_A), true, 'under 18: starts private');
  assert.equal(await setBirthday(NEW_B, 25), 'ok');
  assert.equal(await switchOf(NEW_B), false, '18+: the switch is left as it was');
  // The new teen may then go public, and strangers see their posts.
  const things = await content(NEW_A);
  assert.deepEqual(await view(ADULT_STRANGER, NEW_A, things), NOTHING);
  await setSwitch(NEW_A, false);
  assert.equal((await view(ADULT_STRANGER, NEW_A, things)).post, true);
});

test('A birthday saved straight into the table (by the server or the owner) also turns an under-18 switch on', async () => {
  const things = await content(NO_BDAY);
  // No birthday, switch off: private because of the missing birthday.
  assert.equal((await view(ADULT_STRANGER, NO_BDAY, things)).post, false);
  await db.query("insert into age_checks(user_id, birthday, blocked) values ($1, current_date - interval '14 years', true)", [users[NO_BDAY]]);
  assert.equal(await switchOf(NO_BDAY), true);
  assert.equal((await view(ADULT_STRANGER, NO_BDAY, things)).post, false);
  // An 18+ birthday added to another no-birthday account leaves its switch off: public now.
  const strangerThings = await content(NO_BDAY_STRANGER);
  assert.equal((await view(ADULT_STRANGER, NO_BDAY_STRANGER, strangerThings)).post, false);
  await db.query("insert into age_checks(user_id, birthday, blocked) values ($1, current_date - interval '25 years', false)", [users[NO_BDAY_STRANGER]]);
  assert.equal(await switchOf(NO_BDAY_STRANGER), false);
  assert.equal((await view(ADULT_STRANGER, NO_BDAY_STRANGER, strangerThings)).post, true);
});

test('A birthday changed from 18+ to under 18 turns the switch on (change_birthday, or the owner)', async () => {
  const things = await content(ADULT);
  // The adult changes their own birthday in the app.
  assert.equal((await changeBirthday(ADULT, 16)).adult, false);
  assert.equal(await switchOf(ADULT), true);
  assert.deepEqual(await view(ADULT_STRANGER, ADULT, things), NOTHING);
  // The owner changes another adult's birthday in the SQL Editor.
  assert.equal(await switchOf(ADULT_STRANGER), false);
  await db.query("update age_checks set birthday = current_date - interval '15 years', blocked = true where user_id = $1", [users[ADULT_STRANGER]]);
  assert.equal(await switchOf(ADULT_STRANGER), true);
  // Just under 18 counts too.
  assert.equal(await switchOf(FOLLOWER), false);
  await db.query("update age_checks set birthday = (current_date - interval '18 years' + interval '1 day')::date where user_id = $1", [users[FOLLOWER]]);
  assert.equal(await switchOf(FOLLOWER), true);
});

test('A teen who turned the switch off keeps their choice when their birthday is saved again or the row is edited', async () => {
  const things = await content(TEEN);
  await setSwitch(TEEN, false);
  // The same birthday again in the app (nothing changes).
  const saved = (await db.query('select birthday::text as d from age_checks where user_id = $1', [users[TEEN]])).rows[0].d;
  await as(TEEN, 'select change_birthday($1::date, $2)', [saved, users[TEEN]]);
  assert.equal(await switchOf(TEEN), false, 'same birthday through the app');
  // A different birthday that is still under 18.
  assert.equal((await changeBirthday(TEEN, 15)).adult, false);
  assert.equal(await switchOf(TEEN), false, 'still under 18 through the app');
  // The owner writes the same birthday again, or a different under-18 one, or only changes another column.
  await db.query('update age_checks set birthday = birthday where user_id = $1', [users[TEEN]]);
  assert.equal(await switchOf(TEEN), false, 'same birthday by the owner');
  await db.query("update age_checks set birthday = current_date - interval '17 years' where user_id = $1", [users[TEEN]]);
  assert.equal(await switchOf(TEEN), false, 'still under 18 by the owner');
  await db.query('update age_checks set blocked = not blocked where user_id = $1', [users[TEEN]]);
  await db.query('update age_checks set blocked = true where user_id = $1', [users[TEEN]]);
  assert.equal(await switchOf(TEEN), false, 'another column');
  // The teen's friend's row being saved again doesn't touch the teen either.
  await birthday(FRIEND, 17);
  assert.equal(await switchOf(TEEN), false);
  // So strangers still see the teen's public posts.
  assert.deepEqual(await view(ADULT_STRANGER, TEEN, things), EVERYTHING_BUT_LISTS);
});

test('An adult birthday never touches the switch: not on an adult\'s change, not when a teen turns 18', async () => {
  // An adult with the switch off changes to another adult birthday: still off.
  await changeBirthday(ADULT, 40);
  assert.equal(await switchOf(ADULT), false);
  // An adult with the switch on changes to another adult birthday: still on (never turned off).
  await setSwitch(ADULT, true);
  await changeBirthday(ADULT, 22);
  assert.equal(await switchOf(ADULT), true);
  // A teen (switch on) changes to an adult birthday: still on.
  assert.equal((await changeBirthday(TEEN, 19)).adult, true);
  assert.equal(await switchOf(TEEN), true);
  // A teen with the switch off changes to an adult birthday: still off.
  await setSwitch(FRIEND, false);
  await changeBirthday(FRIEND, 20);
  assert.equal(await switchOf(FRIEND), false);
});

// ---------------------------------------------------------------------------------------------------------------------
// The one-time step, and running the file again
// ---------------------------------------------------------------------------------------------------------------------

test('The one-time step is remembered, and running the file again never turns a teen\'s switch back on', async () => {
  assert.deepEqual(await doneOnce(), [ONCE_STEP]);
  const things = await content(TEEN);
  // The teen went public; two other teens' switches are off too (set up that way).
  await setSwitch(TEEN, false);
  const before = (await db.query('select id, is_private from profiles order by id')).rows;
  assert.equal(before.find((r) => r.id === users[TEEN_STRANGER]).is_private, false);
  assert.equal(before.find((r) => r.id === users[FRIEND]).is_private, false);
  await applyMigrationFile(db, MIGRATION);
  await applyMigrationFile(db, MIGRATION);
  assert.deepEqual((await db.query('select id, is_private from profiles order by id')).rows, before, 'no switch changed');
  assert.deepEqual(await doneOnce(), [ONCE_STEP]);
  assert.deepEqual(await view(ADULT_STRANGER, TEEN, things), EVERYTHING_BUT_LISTS);
});

test('On a server that had the "always private" rule: the file turns on every teen switch that was off, and nobody sees anything new', async () => {
  // Make the server look like it did before this file ran: the old rule, no trigger, no memory of the step.
  await applyMigrationFile(db, OLD_MIGRATION);
  await db.exec('drop trigger age_checks_teens_start_private on public.age_checks; drop table private.done_once;');
  // Under the old rule, every teen's switch could be off (they were private anyway).
  await setSwitch(TEEN, false);
  await birthday(NEW_A, 13);
  await db.query('update profiles set is_private = false where id = $1', [users[NEW_A]]);
  await setSwitch(ADULT_STRANGER, true);
  const teens = [TEEN, TEEN_STRANGER, FRIEND, NEW_A];
  for (const i of teens) assert.equal(await switchOf(i), false, `teen ${i} before`);
  const things = await content(TEEN);
  const seenBefore = {};
  for (const v of [...STRANGERS, FOLLOWER, FRIEND]) seenBefore[v] = await view(v, TEEN, things);
  assert.deepEqual(seenBefore[ADULT_STRANGER], NOTHING, 'the old rule: private');

  await applyMigrationFile(db, MIGRATION);
  for (const i of teens) assert.equal(await switchOf(i), true, `teen ${i} after`);
  // Adults and no-birthday accounts are left as they were.
  for (const [i, on] of [[ADULT_STRANGER, true], [FOLLOWER, false], [ADULT, false], [NO_BDAY, false], [NO_BDAY_STRANGER, false], [NEW_B, false]]) {
    assert.equal(await switchOf(i), on, `account ${i}`);
  }
  // Nobody sees anything new (or loses anything).
  for (const v of [...STRANGERS, FOLLOWER, FRIEND]) assert.deepEqual(await view(v, TEEN, things), seenBefore[v], `viewer ${v}`);
  assert.deepEqual(await doneOnce(), [ONCE_STEP]);

  // From now on the teen can go public, and running the file again keeps that choice.
  await setSwitch(TEEN, false);
  await applyMigrationFile(db, MIGRATION);
  assert.equal(await switchOf(TEEN), false);
  assert.deepEqual(await view(ADULT_STRANGER, TEEN, things), EVERYTHING_BUT_LISTS);
});

test('Running the file again is safe; the helpers are not for app users; signatures and rights are kept', async () => {
  const things = await content(TEEN);
  const adultThings = await content(ADULT);
  const rights = async () => (await db.query(`
    select p.oid::regprocedure::text as fn,
           has_function_privilege('authenticated', p.oid, 'execute') and has_schema_privilege('authenticated', n.oid, 'usage') as authed,
           has_function_privilege('anon', p.oid, 'execute') and has_schema_privilege('anon', n.oid, 'usage') as anon,
           p.prosecdef as definer
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where (n.nspname, p.proname) in (('private','acts_private'), ('private','can_see_posts'), ('private','follow_needs_request'),
            ('private','can_see_follow_lists'), ('public','profile_about'), ('public','socials_of'), ('private','can_read_sound'),
            ('private','teens_start_private'))
     order by 1`)).rows;
  const first = await rights();
  assert.deepEqual(first.map((r) => r.fn), [
    'private.acts_private(uuid)', 'private.can_read_sound(text)', 'private.can_see_follow_lists(uuid)',
    'private.can_see_posts(uuid)', 'private.follow_needs_request(uuid)', 'private.teens_start_private()',
    'profile_about(uuid)', 'socials_of(uuid)',
  ]);
  assert.ok(first.every((r) => r.definer), 'all run with the server\'s own rights');
  assert.ok(first.every((r) => !r.anon), 'nothing for people who are not logged in');
  for (const fn of ['private.acts_private(uuid)', 'private.follow_needs_request(uuid)', 'private.teens_start_private()']) {
    assert.equal(first.find((r) => r.fn === fn).authed, false, `${fn} is only for the server`);
  }
  // The memory of the one-time step: nobody from the app can read or change it.
  const table = (await db.query(`select has_table_privilege('authenticated', 'private.done_once', 'select, insert, update, delete') as authed,
    has_table_privilege('anon', 'private.done_once', 'select, insert, update, delete') as anon`)).rows[0];
  assert.deepEqual(table, { authed: false, anon: false });
  // Exactly one trigger, after a new birthday or a changed one.
  const triggers = (await db.query(`select tgname from pg_trigger where tgrelid = 'public.age_checks'::regclass and tgname = 'age_checks_teens_start_private'`)).rows;
  assert.equal(triggers.length, 1);
  const switches = async () => (await db.query('select id, is_private from profiles order by id')).rows;
  const savedBefore = await switches();
  await applyMigrationFile(db, MIGRATION);
  await applyMigrationFile(db, MIGRATION);
  assert.deepEqual(await rights(), first);
  assert.equal((await db.query(`select count(*)::int as n from pg_trigger where tgrelid = 'public.age_checks'::regclass and tgname = 'age_checks_teens_start_private'`)).rows[0].n, 1);
  assert.deepEqual(await view(ADULT_STRANGER, TEEN, things), NOTHING);
  assert.deepEqual(await view(FRIEND, TEEN, things), ALL_OF_IT);
  assert.deepEqual(await view(ADULT_STRANGER, ADULT, adultThings), EVERYTHING_BUT_LISTS);
  // Nothing saved changed.
  assert.deepEqual(await switches(), savedBefore);
});

test('The file refuses to run on a server without the "always private" helper (20270215 must come first), and changes nothing', async () => {
  assert.match(await migrationSql(MIGRATION), /to_regprocedure\('private\.acts_private\(uuid\)'\) is null/);
  await db.exec('alter function private.acts_private(uuid) rename to acts_private_moved_away');
  await setSwitch(TEEN, false);
  await db.query('delete from private.done_once');
  try {
    assert.match(await outcome(applyMigrationFile(db, MIGRATION)), /Run 20270215000000_teens_always_private\.sql first/);
    assert.equal(await switchOf(TEEN), false, 'nothing of the file was saved');
    assert.deepEqual(await doneOnce(), []);
  } finally {
    await db.exec('alter function private.acts_private_moved_away(uuid) rename to acts_private');
    await db.query('insert into private.done_once (step) values ($1) on conflict do nothing', [ONCE_STEP]);
  }
});

test('Every server function that asks "is this account public?" goes through private.acts_private', async () => {
  // The newest version of every function in the database: none reads profiles.is_private any more, except the
  // helper itself, the trigger that turns a teen's switch on, and the App Store app's two "friends at once" paths,
  // which also need an adult (checked below).
  const { rows } = await db.query(`
    select n.nspname || '.' || p.proname as fn, pg_get_functiondef(p.oid) as body
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname in ('public', 'private') and p.prokind = 'f' and pg_get_functiondef(p.oid) ~ 'is_private'`);
  const readers = rows.map((r) => r.fn).sort();
  assert.deepEqual(readers, ['private.acts_private', 'private.teens_start_private', 'public.accept_invite', 'public.friends_of', 'public.send_friend_request']);
  for (const r of rows.filter((x) => ['public.accept_invite', 'public.send_friend_request'].includes(x.fn))) {
    assert.match(r.body, /age_group\([a-z_]+\) = 'adult'/, `${r.fn} must only treat an adult's account as public`);
  }
  // friends_of only uses it to check the account exists.
  assert.match(rows.find((r) => r.fn === 'public.friends_of').body, /they_are_private is null/);
  // The trigger only ever turns the switch ON, never off.
  const trigger = rows.find((r) => r.fn === 'private.teens_start_private').body;
  assert.match(trigger, /set is_private = true/);
  assert.doesNotMatch(trigger, /is_private = false/);
  // The helper: your switch, or no birthday. Being under 18 alone no longer counts.
  const helper = rows.find((r) => r.fn === 'private.acts_private').body;
  assert.match(helper, /age_group\(person\) is null/);
  assert.doesNotMatch(helper, /'adult'/);
  // Every rule that asks "is this account public?" asks the helper.
  const body = async (fn) => (await db.query('select pg_get_functiondef($1::regprocedure) as b', [fn])).rows[0].b;
  for (const fn of ['private.can_see_posts(uuid)', 'private.can_see_follow_lists(uuid)', 'public.profile_about(uuid)',
    'public.socials_of(uuid)', 'private.can_read_sound(text)', 'private.follow_needs_request(uuid)']) {
    assert.match(await body(fn), /private\.acts_private\(/, fn);
  }
  // Following: still a request for anyone who isn't an adult, whatever their switch says.
  assert.match(await body('private.follow_needs_request(uuid)'), /age_group\(person\) is distinct from 'adult'/);
  assert.match(await body('public.follow(uuid, uuid)'), /private\.follow_needs_request\(/);
});
