// 14 Dec 2026, the owner: "Don't put filters allow all written words to be typed and sent" → "Remove every filter".
// supabase/migrations/20270209000000_word_filter_off.sql switches the word filter off. These tests use the
// database as it is on the real server (switch off). Communities still refuse links and phone numbers (keeping
// strangers, and teens, from swapping contact details). Local PGlite only.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asUser, createLocalDatabase, seedUsers, wordFilterOn } from './local-db.mjs';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec(`truncate auth.users cascade; truncate storage.objects, net.sent restart identity;
    create or replace function private.word_filter_on() returns boolean
      language sql stable set search_path = '' as $$ select false $$;`);
  users = await seedUsers(db, 3);
  await db.query(
    `insert into public.age_checks(user_id, birthday, blocked) values
       ($1, (current_date - interval '30 years')::date, false), ($2, (current_date - interval '25 years')::date, false),
       ($3, (current_date - interval '15 years')::date, true)`,
    users,
  );
});

const as = (i, sql, args = []) => asUser(db, users[i], (tx) => tx.query(sql, args));
const outcome = (work) => work.then(() => 'ok', (error) => error.message);
const slur = async () => (await db.query("select (private.word_filter_list('hateful'))[1] as w")).rows[0].w;
const create = async (i) =>
  (await as(i, 'select create_community($1, $2, $3, $4, $5) as id', ['Gym rats', 'gymrats', 'Lifting together', 'fitness', users[i]])).rows[0].id;
const join = (i, c) => as(i, 'select join_community($1, $2)', [c, users[i]]);
const post = (i, c, body) => as(i, 'select post_in_community($1, $2, $3, $4)', [c, body, null, users[i]]);

test('The switch is off, and the word check finds nothing', async () => {
  assert.equal((await db.query('select private.word_filter_on() as on')).rows[0].on, false);
  const word = await slur();
  assert.equal((await db.query("select private.blocked_word($1, 'content') as w", [`you ${word}`])).rows[0].w, null);
  assert.equal((await db.query("select private.blocked_word($1, 'username') as w", ['fuckboy'])).rows[0].w, null);
});

test('Any words save: usernames, names, bios and captions', async () => {
  const word = await slur();
  assert.equal(await outcome(as(0, 'update profiles set username = $2 where id = $1', [users[0], 'fuckboy'])), 'ok');
  assert.equal(await outcome(as(0, 'update profiles set display_name = $2, bio = $3 where id = $1', [users[0], `big ${word}`, `you ${word}`])), 'ok');
  assert.equal(await outcome(as(1, 'insert into posts(user_id, media_path, caption) values ($1, $2, $3)',
    [users[1], `${users[1]}/posts/${randomUUID()}.jpg`, `look ${word}`])), 'ok');
});

test('Communities: any words go through, but links and phone numbers are still refused (for every age)', async () => {
  const word = await slur();
  const c = await create(0);
  await join(2, c);
  assert.equal(await outcome(post(0, c, `you ${word}`)), 'ok');
  assert.equal(await outcome(post(2, c, 'i will kill you at the gym lol')), 'ok');
  for (const [i, text] of [[0, 'go to https://x.com'], [0, 'see www.example.com'], [2, 'add me snap.co'], [2, 'call 555 123 4567']]) {
    assert.match(await outcome(post(i, c, text)), /./, text);
    assert.notEqual(await outcome(post(i, c, text)), 'ok', text);
  }
  // Short numbers are fine.
  assert.equal(await outcome(post(0, c, 'Hit 3 sets of 12 at 100kg')), 'ok');
});

test('Switching it back on brings the old checks back', async () => {
  await wordFilterOn(db);
  const word = await slur();
  assert.notEqual((await db.query("select private.blocked_word($1, 'content') as w", [`you ${word}`])).rows[0].w, null);
  const c = await create(0);
  assert.notEqual(await outcome(post(0, c, `you ${word}`)), 'ok');
});
