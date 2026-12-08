// Who you have messaged 💬 (supabase/migrations/20270130000000_chat_partners.sql): public.my_chat_partners gives the
// ids of everyone YOU have sent something to, only for yourself, and nobody else's list.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users.
// Nothing here talks to a live project.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyMigrationFile, asUser, createLocalDatabase, friend, seedUsers } from './local-db.mjs';

const MIGRATION = '20270130000000_chat_partners.sql';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects, net.sent restart identity;');
  users = await seedUsers(db, 6);
  for (const [a, b] of [[0, 1], [0, 2], [0, 3], [0, 4], [1, 2], [1, 5]]) await friend(db, users[a], users[b]);
});

const outcome = (run) => run.then(() => 'ok', (error) => error.message);
// A message from one made-up person to another (straight into the table, like the app's insert).
// A peek ('snap') has its photo in the sender's snaps folder; a screenshot notice says 'chat'.
const send = async (from, to, kind = 'text') =>
  (await db.query('insert into public.messages(sender_id, recipient_id, kind, body, media_path) values ($1, $2, $3, $4, $5) returning id', [
    users[from], users[to], kind,
    kind === 'snap' ? null : kind === 'screenshot' ? 'chat' : 'hi',
    kind === 'snap' ? `${users[from]}/snaps/peek.jpg` : null,
  ])).rows[0].id;
// Who person i has messaged, as indexes, sorted. `expected`: the id the app sends (its own account).
const partners = async (i, expected = users[i]) =>
  (await asUser(db, users[i], (tx) => tx.query('select partner_id from my_chat_partners($1)', [expected]))).rows
    .map((row) => users.indexOf(row.partner_id)).sort();

test('Only the people you sent something to (peeks too), each once – not people who only wrote to you', async () => {
  await send(0, 1); await send(0, 1); await send(0, 2, 'snap'); await send(0, 3, 'dare');
  await send(4, 0); // 4 wrote to 0; 0 never answered
  await send(1, 2); // someone else's chat
  assert.deepEqual(await partners(0), [1, 2, 3]);
  assert.deepEqual(await partners(4), [0]);
  assert.deepEqual(await partners(1), [2]);
  assert.deepEqual(await partners(5), []);
});

test('A screenshot notice (sent by the app itself) does not count', async () => {
  await send(0, 1, 'screenshot');
  assert.deepEqual(await partners(0), []);
  await send(0, 1, 'reaction');
  assert.deepEqual(await partners(0), [1]);
});

test('It only answers for yourself: another id, no id, or a logged-out visitor get nothing', async () => {
  await send(0, 1); await send(1, 2);
  // Person 0 asking for person 1's list gets nothing (never 1's partners).
  assert.deepEqual(await partners(0, users[1]), []);
  assert.deepEqual(await partners(0, null), []);
  // A random id: nothing.
  assert.deepEqual(await partners(0, '00000000-0000-4000-8000-999999999999'), []);
  // Logged out: not allowed at all.
  assert.match(await outcome(asUser(db, null, (tx) => tx.query('select * from my_chat_partners($1)', [users[0]]), 'anon')), /permission denied/);
});

test('A message you unsent, deleted "for me", or a chat you cleared no longer counts – and their side is untouched', async () => {
  const unsent = await send(0, 1);
  await send(0, 2);
  await send(0, 3);
  assert.deepEqual(await partners(0), [1, 2, 3]);
  await db.query('delete from public.messages where id = $1', [unsent]);
  assert.deepEqual(await partners(0), [2, 3]);
  // "Delete for me" / "Clear chat" hide messages from you only.
  await asUser(db, users[0], (tx) => tx.query('select clear_chat($1)', [users[2]]));
  assert.deepEqual(await partners(0), [3]);
  // Person 2 still has the chat: the messages are only hidden from person 0.
  assert.equal((await asUser(db, users[2], (tx) => tx.query('select count(*)::int as n from messages where sender_id = $1', [users[0]]))).rows[0].n, 1);
});

test('It only reads, runs as the caller (security invoker), and is safe to run again; the off switch works', async () => {
  await send(0, 1);
  const before = (await db.query('select count(*)::int as n from public.messages')).rows[0].n;
  assert.deepEqual(await partners(0), [1]);
  assert.equal((await db.query('select count(*)::int as n from public.messages')).rows[0].n, before);
  const fn = (await db.query(`
    select p.prosecdef, p.provolatile, p.proconfig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'my_chat_partners'`)).rows;
  assert.equal(fn.length, 1);
  assert.equal(fn[0].prosecdef, false, 'security invoker');
  assert.equal(fn[0].provolatile, 's', 'stable');
  assert.deepEqual(fn[0].proconfig, ['search_path=""']);
  // Running the file again changes nothing.
  await applyMigrationFile(db, MIGRATION);
  assert.deepEqual(await partners(0), [1]);
  // The emergency off switch: the app then falls back to the newest messages (42501 = permission denied).
  await db.exec('revoke execute on function public.my_chat_partners(uuid) from authenticated;');
  assert.match(await outcome(partners(0)), /permission denied/);
  await applyMigrationFile(db, MIGRATION);
  assert.deepEqual(await partners(0), [1]);
  // No backslashes (so the Supabase tool can't change anything on the way), and nothing is written.
  const sql = readFileSync(new URL(`../../supabase/migrations/${MIGRATION}`, import.meta.url), 'utf8');
  assert.ok(!sql.includes('\\'));
  assert.doesNotMatch(sql, /create table|insert into|update public|delete from|send_push|security definer/i);
});

// supabase/migrations/20270130000100_stickers_read.sql
test('Opening a chat marks a sticker as read too (it used to stay "new" for good); peeks still wait to be tapped', async () => {
  // Safe to run again, and no backslashes.
  await applyMigrationFile(db, '20270130000100_stickers_read.sql');
  assert.ok(!readFileSync(new URL('../../supabase/migrations/20270130000100_stickers_read.sql', import.meta.url), 'utf8').includes('\\'));
  const sticker = (await db.query(
    "insert into public.messages(sender_id, recipient_id, kind, body, sticker) values ($1, $2, 'sticker', 'Sticker', 'heart-eyes') returning id",
    [users[1], users[0]],
  )).rows[0].id;
  const text = await send(1, 0);
  const peek = await send(1, 0, 'snap');
  // Someone else can't open person 0's messages by calling it.
  await asUser(db, users[2], (tx) => tx.query('select mark_chat_read($1)', [users[1]]));
  const opened = async (id) => (await db.query('select opened_at is not null as yes from public.messages where id = $1', [id])).rows[0].yes;
  assert.equal(await opened(sticker), false);
  await asUser(db, users[0], (tx) => tx.query('select mark_chat_read($1)', [users[1]]));
  assert.equal(await opened(sticker), true);
  assert.equal(await opened(text), true);
  assert.equal(await opened(peek), false);
});
