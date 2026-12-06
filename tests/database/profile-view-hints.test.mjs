// Hints on Profile views (20270126000000_profile_view_hints.sql): without Peekaboo+ each viewer gives ONE small
// clue, worked out on the server, and nothing that says who it is.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite). Invented users only.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { asUser, createLocalDatabase, friend, seedUsers } from './local-db.mjs';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects, net.sent restart identity;');
  users = await seedUsers(db, 40);
});

const OWNER = 0;
const as = (i, sql, args = []) => asUser(db, users[i], (tx) => tx.query(sql, args));
const one = async (i, sql, args = []) => (await as(i, sql, args)).rows[0];
const visit = async (i, j = OWNER) => (await one(i, 'select record_profile_view($1) as ok', [users[j]])).ok;
const views = async (i = OWNER) => (await one(i, 'select my_profile_views() as v')).v;
const givePlus = (i) => db.query("insert into plus_members(user_id, expires_at) values ($1, now() + interval '30 days')", [users[i]]);
const ageViews = (interval) => db.query(`update private.profile_views set viewed_at = viewed_at - interval '${interval}'`);
const rename = (i, name) => db.query('update profiles set display_name = $2 where id = $1', [users[i], name]);
const clue = async (i, owner = OWNER) =>
  (await db.query('select kind, friend_id from private.profile_view_clues where profile_id = $1 and viewer_id = $2', [users[owner], users[i]])).rows[0];
// Which clue each made-up person would like to give the owner (the server's own answer), so the tests can pick
// one person of each kind.
async function wishes(owner = OWNER) {
  const found = { letter: [], friend: [], count: [] };
  for (let i = 1; i < users.length; i++) {
    if (i === owner) continue;
    const { wish } = (await db.query('select private.profile_view_clue_wish($1, $2) as wish', [users[owner], users[i]])).rows[0];
    found[wish].push(i);
  }
  for (const kind of Object.keys(found)) assert.ok(found[kind].length >= 3, `need 3 people who wish for "${kind}"`);
  return found;
}

test('Without Plus: one clue per viewer, newest first, and nothing in the answer says who it is', async () => {
  const wish = await wishes();
  const [letterPerson] = wish.letter;
  const [friendPerson] = wish.friend;
  const [countPerson] = wish.count;
  const shared = wish.letter[1];
  await rename(letterPerson, 'lily Vandyke');
  await rename(shared, 'Bentley Griffin');
  await friend(db, users[OWNER], users[shared]);
  await friend(db, users[friendPerson], users[shared]);

  assert.equal(await visit(countPerson), true);
  await ageViews('3 hours');
  assert.equal(await visit(countPerson), true);
  await ageViews('1 minute');
  assert.equal(await visit(friendPerson), true);
  await ageViews('1 minute');
  assert.equal(await visit(letterPerson), true);

  const answer = await views();
  assert.equal(answer.plus, false);
  assert.equal(answer.people, 3);
  assert.equal(answer.visits, 4);
  assert.deepEqual(answer.viewers, [], 'no names without Plus');
  assert.equal(answer.hints.length, 3);
  const [first, second, third] = answer.hints;
  assert.deepEqual({ kind: first.kind, letter: first.letter }, { kind: 'letter', letter: 'L' });
  assert.deepEqual({ kind: second.kind, friend: second.friend }, { kind: 'friend', friend: 'Bentley' });
  assert.deepEqual({ kind: third.kind, visits: third.visits }, { kind: 'count', visits: 2 });
  // Each clue carries only its own piece.
  assert.deepEqual(Object.keys(first).sort(), ['kind', 'last_viewed_at', 'letter']);
  assert.deepEqual(Object.keys(second).sort(), ['friend', 'kind', 'last_viewed_at']);
  assert.deepEqual(Object.keys(third).sort(), ['kind', 'last_viewed_at', 'visits']);
  // No id, username or full name of a viewer anywhere in what the phone gets.
  const sent = JSON.stringify(answer);
  for (const i of [letterPerson, friendPerson, countPerson]) {
    assert.ok(!sent.includes(users[i]), 'no viewer id');
    assert.ok(!sent.includes(`qa_user_${i}"`), 'no viewer username');
  }
  assert.ok(!/lily|Vandyke/i.test(sent), 'no viewer name');
  assert.ok(!sent.includes(users[shared]) && !sent.includes('Griffin'), 'only the first name of the shared friend');
});

test('A viewer keeps the same clue for good: more visits or a new shared friend never add a second one', async () => {
  const wish = await wishes();
  // Wishes for "a friend you both have" but has none yet: gives the first letter – and keeps giving it.
  const [person] = wish.friend;
  const shared = wish.letter[0];
  await rename(person, 'Sam');
  await visit(person);
  assert.deepEqual(await clue(person), { kind: 'letter', friend_id: null });
  assert.deepEqual((await views()).hints.map((h) => [h.kind, h.letter]), [['letter', 'S']]);

  await friend(db, users[OWNER], users[shared]);
  await friend(db, users[person], users[shared]);
  for (let round = 0; round < 3; round++) {
    await ageViews('2 hours');
    await visit(person);
  }
  const hints = (await views()).hints;
  assert.equal(hints.length, 1);
  assert.deepEqual(Object.keys(hints[0]).sort(), ['kind', 'last_viewed_at', 'letter'], 'still the letter, no friend, no count');
  assert.equal((await db.query('select count(*)::int as n from private.profile_view_clues')).rows[0].n, 1);

  // A "how often" person: one visit says nothing more than "someone"; never a letter or a friend.
  const [counter] = wish.count;
  await friend(db, users[counter], users[shared]);
  await visit(counter);
  let mine = (await views()).hints[0];
  assert.deepEqual(Object.keys(mine).sort(), ['kind', 'last_viewed_at']);
  assert.equal(mine.kind, 'someone');
  await ageViews('2 hours');
  await visit(counter);
  mine = (await views()).hints[0];
  assert.deepEqual({ kind: mine.kind, visits: mine.visits, letter: mine.letter, friend: mine.friend },
    { kind: 'count', visits: 2, letter: undefined, friend: undefined });
});

test('The shared friend clue names only a friend who is still yours; when they go it turns plain, never into a letter', async () => {
  const wish = await wishes();
  const [person] = wish.friend;
  const [sharedA, sharedB] = wish.letter;
  await rename(sharedA, '  Zoë   Smith ');
  await rename(sharedB, 'Yusuf');
  for (const shared of [sharedA, sharedB]) {
    await friend(db, users[OWNER], users[shared]);
    await friend(db, users[person], users[shared]);
  }
  await visit(person);
  const saved = await clue(person);
  assert.equal(saved.kind, 'friend');
  const picked = saved.friend_id === users[sharedA] ? sharedA : sharedB;
  assert.ok([users[sharedA], users[sharedB]].includes(saved.friend_id));
  const name = picked === sharedA ? 'Zoë' : 'Yusuf';
  assert.deepEqual((await views()).hints.map((h) => [h.kind, h.friend]), [['friend', name]]);

  // The same friend every time, also after more visits.
  await ageViews('2 hours');
  await visit(person);
  assert.equal((await clue(person)).friend_id, users[picked]);

  // The owner unfriends that friend: the clue says "someone" – not the other friend, not a letter.
  await db.query('delete from friendships where (requester_id = $1 and addressee_id = $2) or (requester_id = $2 and addressee_id = $1)',
    [users[OWNER], users[picked]]);
  const after = (await views()).hints;
  assert.equal(after.length, 1);
  assert.deepEqual(Object.keys(after[0]).sort(), ['kind', 'last_viewed_at']);
  assert.equal(after[0].kind, 'someone');

  // A friend the owner has, but the viewer doesn't, is never named.
  const [other] = wish.friend.slice(1);
  await visit(other);
  assert.equal((await clue(other)).kind, 'letter');
});

test('The letter: from the name; from the username when the name starts with an emoji or a sign', async () => {
  const wish = await wishes();
  const [a, b, c] = wish.letter;
  await rename(a, '🦋 Mia');
  await rename(b, 'élodie');
  await rename(c, '');
  for (const i of [c, b, a]) {
    await visit(i);
    await ageViews('1 minute');
  }
  const letters = (await views()).hints.map((h) => h.letter);
  // Newest first: a (emoji name -> username "qa_user_…" -> Q), b (É), c (no name -> Q).
  assert.deepEqual(letters, ['Q', 'É', 'Q']);
});

test('Plus members get the names and no hints; sharing off gives neither; blocked and hidden viewers give no clue', async () => {
  const wish = await wishes();
  const [a, b, c] = wish.letter;
  for (const i of [a, b, c]) await visit(i);
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[OWNER], users[b]]);
  await as(c, 'select set_show_in_profile_views(false)');
  let answer = await views();
  assert.equal(answer.people, 1);
  assert.equal(answer.hints.length, 1, 'only the viewer who is not blocked and still shows up');

  await givePlus(OWNER);
  answer = await views();
  assert.equal(answer.plus, true);
  assert.deepEqual(answer.hints, [], 'Plus: the real list, no hints');
  assert.deepEqual(answer.viewers.map((v) => v.viewer_id), [users[a]]);

  await db.query('delete from plus_members');
  await as(OWNER, 'select set_show_in_profile_views(false)');
  answer = await views();
  assert.deepEqual({ sharing: answer.sharing, people: answer.people, hints: answer.hints }, { sharing: false, people: 0, hints: [] });
});

test('At most the newest 20 clues are sent; the count still says how many people there are', async () => {
  for (let i = 1; i <= 25; i++) {
    await visit(i);
    await ageViews('1 minute');
  }
  const answer = await views();
  assert.equal(answer.people, 25);
  assert.equal(answer.hints.length, 20);
  const times = answer.hints.map((h) => new Date(h.last_viewed_at).getTime());
  assert.deepEqual(times, [...times].sort((x, y) => y - x), 'newest first');
});

test('Visits from before the change get their clue once (the migration\'s last step), and it is the same clue', async () => {
  const wish = await wishes();
  const people = [wish.letter[0], wish.friend[0], wish.count[0]];
  for (const i of people) await visit(i);
  const before = (await db.query('select viewer_id, kind, friend_id from private.profile_view_clues order by viewer_id')).rows;
  await db.query('delete from private.profile_view_clues');
  assert.deepEqual((await views()).hints.map((h) => h.kind), ['someone', 'someone', 'someone'], 'no saved clue: plain rows');

  const file = readFileSync(new URL('../../supabase/migrations/20270126000000_profile_view_hints.sql', import.meta.url), 'utf8');
  const backfill = file.split('-- backfill:start')[1].split('-- backfill:end')[0];
  await db.exec(backfill);
  await db.exec(backfill);
  const after = (await db.query('select viewer_id, kind, friend_id from private.profile_view_clues order by viewer_id')).rows;
  assert.deepEqual(after, before);
});

test('The clue table and its helpers can\'t be reached from the app', async () => {
  await visit(1);
  await assert.rejects(() => as(OWNER, 'select * from private.profile_view_clues'), /permission denied/i);
  await assert.rejects(() => as(OWNER, 'select private.profile_view_clue_wish($1, $2)', [users[0], users[1]]), /permission denied/i);
  await assert.rejects(() => as(OWNER, 'select private.save_profile_view_clue($1, $2)', [users[0], users[1]]), /permission denied/i);
  const { rls } = (await db.query("select relrowsecurity as rls from pg_class where oid = 'private.profile_view_clues'::regclass")).rows[0];
  assert.equal(rls, true);
});
