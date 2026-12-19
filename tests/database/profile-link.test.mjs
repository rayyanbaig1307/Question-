// 🔗 One link on your profile (supabase/migrations/20270131000000_profile_link.sql, the owner 8 Dec 2026). It is
// kept with the social links, but it is PUBLIC, like the bio (the owner: "the link is not friends only, it's a
// public link if it's put in the bio"): anyone logged in sees it, friends or not, except people blocked (either
// way) or banned. "Show my socials to friends" doesn't hide it. The usernames keep their friends-only rules. The server tidies and checks every link the same way the app does
// (tests/unit/profile-link-cases.mjs is the one list both tests use).
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users.
// Nothing here talks to a live project.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { applyMigrationFile, asUser, createLocalDatabase, friend, seedUsers, wordFilterOn } from './local-db.mjs';
import { LINK_CASES, TOO_LONG, WRONG } from '../unit/profile-link-cases.mjs';

const MIGRATION = '20270131000000_profile_link.sql';
const SOCIALS_MIGRATION = '20270122000000_profile_socials.sql';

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
const saveLink = async (i, link, expected = users[i]) =>
  (await as(i, 'select save_my_link($1, $2) as r', [link, expected])).rows[0].r;
const saveSocials = async (i, snap, insta, tik) =>
  (await as(i, 'select save_my_socials(snapchat => $1, instagram => $2, tiktok => $3, expected_user_id => $4) as r', [snap, insta, tik, users[i]])).rows[0].r;
const seenBy = async (viewer, owner) => (await as(viewer, 'select socials_of($1) as r', [users[owner]])).rows[0].r;
const storedLink = async (i) => (await db.query('select link from profile_socials where user_id = $1', [users[i]])).rows[0]?.link ?? null;
const birthday = (i, years) => db.query("insert into age_checks(user_id, birthday, blocked) values ($1, (current_date - make_interval(years => $2))::date, $3) on conflict (user_id) do update set birthday = excluded.birthday, blocked = excluded.blocked", [users[i], years, years < 18]);
const SHOP = 'https://example.com/shop';

test('The server tidies and checks every link exactly like the app (the same list of cases)', async () => {
  for (const [typed, tidied, problem] of LINK_CASES) {
    const { rows } = await db.query('select coalesce(private.tidy_link($1), \'\') as tidy, private.link_problem(private.tidy_link($1)) as problem', [typed]);
    assert.equal(rows[0].tidy, tidied, `tidy ${JSON.stringify(typed)}`);
    if (problem === null) assert.equal(rows[0].problem, null, `fine ${JSON.stringify(typed)}`);
    else assert.equal(rows[0].problem, problem, `problem ${JSON.stringify(typed)}`);
  }
});

test('Saving tidies the link; you always see your own; empty takes it off', async () => {
  assert.deepEqual(await saveLink(0, '  Example.COM/shop '), { link: SHOP, shown: true });
  assert.equal(await storedLink(0), SHOP);
  assert.deepEqual(await seenBy(0, 0), { snapchat: null, instagram: null, tiktok: null, link: SHOP, shown: true });
  assert.deepEqual(await saveLink(0, 'http://mysite.com'), { link: 'https://mysite.com', shown: true });
  for (const empty of ['', '   ', null]) {
    await saveLink(0, 'mysite.com');
    assert.deepEqual(await saveLink(0, empty), { link: null, shown: true }, JSON.stringify(empty));
    assert.equal(await storedLink(0), null);
  }
  // Nothing saved yet: your own answer has an empty link, not an error.
  assert.deepEqual(await seenBy(1, 1), { snapchat: null, instagram: null, tiktok: null, link: null, shown: true });
});

test('A bad link is refused with a plain message, and nothing is saved', async () => {
  await saveLink(0, SHOP);
  for (const bad of ['http://localhost:3000', 'https://1.2.3.4/x', '192.168.0.1', 'https://user:pass@example.com', 'javascript:alert(1)', 'https://example', 'https://exa mple.com']) {
    assert.equal(await outcome(saveLink(0, bad)), WRONG, bad);
  }
  assert.equal(await outcome(saveLink(0, `https://example.com/${'a'.repeat(181)}`)), TOO_LONG);
  assert.match(await outcome(saveLink(0, 'https://example.com/fuck')), /keep it clean/);
  assert.match(await outcome(saveLink(0, 'example.com/shit')), /keep it clean/);
  assert.equal(await storedLink(0), SHOP, 'the old link is still there');
  // 200 characters is fine.
  assert.equal(await outcome(saveLink(0, `https://example.com/${'a'.repeat(180)}`)), 'ok');
  // And the table itself refuses a link that isn't https or is too long, even from the database owner.
  assert.match(await outcome(db.query("update profile_socials set link = 'http://example.com' where user_id = $1", [users[0]])), /profile_socials_link_format/);
  assert.match(await outcome(db.query('update profile_socials set link = $2 where user_id = $1', [users[0], `https://example.com/${'a'.repeat(181)}`])), /profile_socials_link_format/);
});

test('Public, like the bio: friends and strangers see it – not someone blocked (either way) or banned, not logged out', async () => {
  // An adult's public account (an under-18 account starts private, and no birthday always counts as private – 20270216000000_teens_private_by_default.sql).
  await birthday(0, 30);
  await saveLink(0, SHOP);
  await friend(db, users[0], users[1]);
  const linkOnly = { snapchat: null, instagram: null, tiktok: null, link: SHOP, shown: true };
  assert.deepEqual(await seenBy(1, 0), linkOnly, 'a friend');
  assert.deepEqual(await seenBy(2, 0), linkOnly, 'a stranger');
  await db.query("insert into friendships(requester_id, addressee_id, status) values ($1, $2, 'pending')", [users[0], users[3]]);
  assert.deepEqual(await seenBy(3, 0), linkOnly, 'a request still waiting');
  // Blocked, either way: nothing.
  await db.query('alter table public.blocks disable trigger user');
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2), ($3, $1)', [users[0], users[4], users[5]]);
  await db.query('alter table public.blocks enable trigger user');
  assert.equal(await seenBy(4, 0), null, 'someone they blocked');
  assert.equal(await seenBy(5, 0), null, 'someone who blocked them');
  await db.query("update auth.users set banned_until = now() + interval '1 day' where id = $1", [users[2]]);
  assert.equal(await seenBy(2, 0), null, 'a banned viewer');
  await db.query('update auth.users set banned_until = null where id = $1', [users[2]]);
  await db.query("update auth.users set banned_until = now() + interval '1 day' where id = $1", [users[0]]);
  assert.equal(await seenBy(2, 0), null, 'a banned owner');
  // Logged out: nothing at all.
  assert.match(await outcome(as(1, 'select socials_of($1)', [users[0]], 'anon')), /permission denied/);
  assert.equal((await db.query('select socials_of($1) as r', [users[0]])).rows[0].r, null);
});

test('The usernames stay friends only: a stranger gets the link with empty usernames; no link and no friend = nothing', async () => {
  // An adult's public account (an under-18 account starts private, and no birthday always counts as private – 20270216000000_teens_private_by_default.sql).
  await birthday(0, 30);
  await saveSocials(0, 'ray.snap', 'ray_b', null);
  await saveLink(0, SHOP);
  await friend(db, users[0], users[1]);
  assert.deepEqual(await seenBy(1, 0), { snapchat: 'ray.snap', instagram: 'ray_b', tiktok: null, link: SHOP, shown: true });
  assert.deepEqual(await seenBy(2, 0), { snapchat: null, instagram: null, tiktok: null, link: SHOP, shown: true });
  await saveLink(0, '');
  assert.equal(await seenBy(2, 0), null);
  assert.equal((await seenBy(1, 0)).snapchat, 'ray.snap');
});

test('"Show my socials to friends" off hides the usernames, not the link', async () => {
  // An adult's public account (an under-18 account starts private, and no birthday always counts as private – 20270216000000_teens_private_by_default.sql).
  await birthday(0, 30);
  await saveSocials(0, 'ray.snap', null, null);
  await saveLink(0, SHOP);
  await friend(db, users[0], users[1]);
  await as(0, 'select set_socials_shown(false, $1)', [users[0]]);
  assert.deepEqual(await seenBy(1, 0), { snapchat: null, instagram: null, tiktok: null, link: SHOP, shown: true });
  assert.deepEqual(await seenBy(0, 0), { snapchat: 'ray.snap', instagram: null, tiktok: null, link: SHOP, shown: false });
  // Saving a new link keeps the switch as it was.
  assert.equal((await saveLink(0, 'example.com/new')).shown, false);
  assert.equal((await seenBy(2, 0)).link, 'https://example.com/new');
});

test('An under-18 owner: the link only goes to friends and followers while the account is private (it starts private); their usernames keep the under-18 rule', async () => {
  await birthday(0, 15);
  await birthday(2, 30);
  await birthday(3, 30);
  await saveSocials(0, 'teen.snap', null, null);
  await saveLink(0, SHOP);
  await friend(db, users[0], users[2]);
  await db.query('insert into private.live_unconfirmed_friends(teen, other) values ($1, $2)', [users[0], users[2]]);
  assert.deepEqual(await seenBy(2, 0), { snapchat: null, instagram: null, tiktok: null, link: SHOP, shown: true });
  // A stranger: nothing – saving an under-18 birthday turned the account's switch on
  // (20270216000000_teens_private_by_default.sql).
  assert.equal(await seenBy(3, 0), null, 'an adult stranger');
  // The teen turns the switch off (public): the link goes to everyone, like an adult's; the usernames stay hidden.
  await as(0, 'update profiles set is_private = false where id = $1', [users[0]]);
  assert.deepEqual(await seenBy(3, 0), { snapchat: null, instagram: null, tiktok: null, link: SHOP, shown: true }, 'public teen');
});

test('save_my_link is only for yourself, only when logged in, and not for a banned account', async () => {
  assert.match(await outcome(saveLink(0, SHOP, users[1])), /Your login has changed/);
  assert.match(await outcome(saveLink(0, SHOP, null)), /Your login has changed/);
  assert.match(await outcome(as(0, 'select save_my_link($1, $2)', [SHOP, users[0]], 'anon')), /permission denied/);
  await db.query("update auth.users set banned_until = now() + interval '1 day' where id = $1", [users[0]]);
  assert.match(await outcome(saveLink(0, SHOP)), /Please log in again/);
  assert.equal((await db.query('select count(*)::int as n from profile_socials')).rows[0].n, 0);
  // Nobody can write the link into the table directly.
  await db.query('update auth.users set banned_until = null where id = $1', [users[0]]);
  await saveLink(0, SHOP);
  assert.match(await outcome(as(0, "update profile_socials set link = 'https://evil.example.com' where user_id = $1", [users[0]])), /permission denied/);
  assert.equal(await storedLink(0), SHOP);
  // Who may run what.
  const { rows } = await db.query(`select has_function_privilege('anon', 'public.save_my_link(text, uuid)', 'execute') as anon,
    has_function_privilege('authenticated', 'public.save_my_link(text, uuid)', 'execute') as authed,
    has_function_privilege('authenticated', 'private.link_problem(text)', 'execute') as helper,
    (select prosecdef from pg_proc where oid = 'public.save_my_link(text, uuid)'::regprocedure) as definer,
    (select relrowsecurity from pg_class where oid = 'public.profile_socials'::regclass) as rls`);
  assert.deepEqual(rows[0], { anon: false, authed: true, helper: false, definer: true, rls: true });
});

test('Saving your usernames (the App Store app, 4 named arguments) never touches your link', async () => {
  await saveLink(0, SHOP);
  assert.deepEqual(await saveSocials(0, 'ray.snap', null, null), { snapchat: 'ray.snap', instagram: null, tiktok: null, shown: true });
  assert.equal(await storedLink(0), SHOP);
  await saveSocials(0, null, null, null);
  assert.equal(await storedLink(0), SHOP);
  // And a link saved first, usernames later: both there.
  await saveLink(1, 'mysite.com');
  await saveSocials(1, null, 'ray_b', null);
  assert.deepEqual(await seenBy(1, 1), { snapchat: null, instagram: 'ray_b', tiktok: null, link: 'https://mysite.com', shown: true });
  // The old save_my_socials is still the only one with that name, with the same four arguments.
  const { rows } = await db.query("select pg_get_function_identity_arguments(oid) as args from pg_proc where proname = 'save_my_socials'");
  assert.deepEqual(rows.map((row) => row.args), ['snapchat text, instagram text, tiktok text, expected_user_id uuid']);
});

test('Running the file twice is fine; running the socials file again only hides links until this one runs again', async () => {
  await saveLink(0, SHOP);
  await saveSocials(0, 'ray.snap', null, null);
  await friend(db, users[0], users[1]);
  await applyMigrationFile(db, MIGRATION);
  await applyMigrationFile(db, MIGRATION);
  assert.equal(await storedLink(0), SHOP, 'the link is kept');
  assert.equal((await seenBy(1, 0)).link, SHOP);
  // The socials file again (e.g. after its emergency off switch): the old socials_of, without "link". Nothing
  // breaks, the link is kept in the table, and usernames still show.
  await applyMigrationFile(db, SOCIALS_MIGRATION);
  assert.deepEqual(await seenBy(1, 0), { snapchat: 'ray.snap', instagram: null, tiktok: null, shown: true });
  assert.equal(await storedLink(0), SHOP);
  assert.equal(await outcome(saveLink(0, 'mysite.com')), 'ok', 'saving a link still works');
  // This file again brings links back.
  await applyMigrationFile(db, MIGRATION);
  assert.equal((await seenBy(1, 0)).link, 'https://mysite.com');
  // The emergency off switch for links only.
  await db.exec('revoke execute on function public.save_my_link(text, uuid) from authenticated;');
  assert.match(await outcome(saveLink(0, SHOP)), /permission denied/);
  await applyMigrationFile(db, SOCIALS_MIGRATION);
  assert.equal('link' in (await seenBy(1, 0)), false);
  await applyMigrationFile(db, MIGRATION);
  assert.equal(await outcome(saveLink(0, SHOP)), 'ok');
});

test('Deleting an account deletes its link', async () => {
  await saveLink(0, SHOP);
  await db.query('delete from auth.users where id = $1', [users[0]]);
  assert.equal((await db.query('select count(*)::int as n from profile_socials')).rows[0].n, 0);
});
