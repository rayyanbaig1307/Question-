// Gold coins 🪙 – sending coins to a friend (20270218000000_coin_gifts.sql).
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite). Invented users only.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { asUser, createLocalDatabase, friend, seedUsers } from './local-db.mjs';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate net.sent restart identity;');
  users = await seedUsers(db, 5);
});

const NOBODY = '99999999-9999-4999-8999-999999999999';
// A gift id per number, so a test can use "the same gift" twice on purpose.
const gift = (n) => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12, '0')}`;
const as = (i, sql, args = []) => asUser(db, users[i], (tx) => tx.query(sql, args));
const balance = async (i) => Number((await as(i, 'select my_coins() as n')).rows[0].n);
const buy = async (i, product, tx) =>
  (await db.query('select coin_purchase($1, $2, $3) as r', [users[i], product, tx])).rows[0].r;
const send = async (from, to, coins, giftNo, expected = users[from]) =>
  (await as(from, 'select send_coins($1, $2, $3, $4) as r', [typeof to === 'number' ? users[to] : to, coins, gift(giftNo), expected])).rows[0].r;
const history = async (i, args = '') => (await as(i, `select coin_history(${args}) as r`)).rows[0].r;
const refuses = (promise, pattern) => assert.rejects(promise, pattern);
const total = async () => Number((await db.query('select coalesce(sum(amount), 0)::int as n from coin_ledger')).rows[0].n);
const rowCount = async () => (await db.query('select count(*)::int as n from coin_ledger')).rows[0].n;
const block = (i, j) => db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[i], users[j]]);
const birthday = (i, years = 30) => db.query('insert into age_checks(user_id, birthday, blocked) values ($1, (current_date - make_interval(years => $2))::date, false)', [users[i], years]);
const follow = (i, j) => as(i, 'select follow($1, $2)', [users[j], users[i]]);

test('Sending coins to a friend: the sender has less, the friend has more, both see it in their history', async () => {
  await friend(db, users[0], users[1]);
  await buy(0, 'glimpse_coins_550', 'tx-1');
  assert.deepEqual(await send(0, 1, 100, 1), { balance: 450, sent: true });
  assert.equal(await balance(0), 450);
  assert.equal(await balance(1), 100);

  const { rows } = await db.query("select user_id, amount, kind, other_user, ref from coin_ledger where kind like 'gift%' order by id");
  assert.deepEqual(rows, [
    { user_id: users[0], amount: -100, kind: 'gift_sent', other_user: users[1], ref: gift(1) },
    { user_id: users[1], amount: 100, kind: 'gift_received', other_user: users[0], ref: gift(1) },
  ]);

  const mine = await history(0);
  assert.equal(mine.length, 2);
  assert.deepEqual(
    { amount: mine[0].amount, kind: mine[0].kind, reason: mine[0].reason, other_user: mine[0].other_user },
    { amount: -100, kind: 'gift_sent', reason: 'gift', other_user: users[1] },
  );
  assert.ok(mine[0].id > mine[1].id, 'newest first');
  assert.ok(mine[0].created_at);
  assert.equal(mine[1].kind, 'purchase');
  assert.equal(mine[1].other_user, null);
  const theirs = await history(1);
  assert.deepEqual(theirs.map((r) => [r.amount, r.kind, r.other_user]), [[100, 'gift_received', users[0]]]);
});

test('Following each other for real (through the follow buttons) is enough to send coins', async () => {
  for (const i of [0, 1]) await birthday(i);
  await buy(0, 'glimpse_coins_100', 'tx-1');
  await follow(0, 1);
  await refuses(send(0, 1, 10, 1), /not_friends/); // only one way so far
  await refuses(send(1, 0, 10, 2), /not_friends|not_enough_coins/);
  await follow(1, 0);
  assert.deepEqual(await send(0, 1, 10, 3), { balance: 90, sent: true });
  assert.equal(await balance(1), 10);
});

test('Not friends: refused, and nothing moves', async () => {
  await buy(0, 'glimpse_coins_100', 'tx-1');
  await refuses(send(0, 1, 10, 1), /not_friends/);
  // A friend request that was never answered is not enough either.
  await db.query("insert into friendships(requester_id, addressee_id, status) values ($1, $2, 'pending')", [users[0], users[2]]);
  await refuses(send(0, 2, 10, 2), /not_friends/);
  assert.equal(await balance(0), 100);
  assert.equal(await rowCount(), 1);
});

test('Blocked, either way round: refused', async () => {
  await friend(db, users[0], users[1]);
  await friend(db, users[0], users[2]);
  await buy(0, 'glimpse_coins_100', 'tx-1');
  await block(0, 1); // the sender blocked the receiver
  await block(2, 0); // the receiver blocked the sender
  // (Blocking also ends the friendship, so either word is a correct "no".)
  await refuses(send(0, 1, 10, 1), /blocked|not_friends/);
  await refuses(send(0, 2, 10, 2), /blocked|not_friends/);
  // Even if the friendship row were still there, the block alone stops it.
  await friend(db, users[0], users[1]);
  await friend(db, users[0], users[2]);
  await refuses(send(0, 1, 10, 3), /blocked/);
  await refuses(send(0, 2, 10, 4), /blocked/);
  assert.equal(await balance(0), 100);
  assert.equal(await rowCount(), 1);
});

test('Not to yourself, not to nobody, not from the wrong login, not when logged out', async () => {
  await buy(0, 'glimpse_coins_100', 'tx-1');
  await refuses(send(0, 0, 10, 1), /not_yourself/);
  await refuses(send(0, NOBODY, 10, 2), /no_such_person/);
  await refuses(send(0, null, 10, 3), /no_such_person/);
  await friend(db, users[0], users[1]);
  await refuses(send(0, 1, 10, 4, users[1]), /login has changed/);
  await refuses(send(0, 1, 10, 5, null), /login has changed/);
  await refuses(as(0, 'select send_coins($1, 10, null, $2)', [users[1], users[0]]), /bad_gift/);
  await refuses(
    asUser(db, null, (tx) => tx.query('select send_coins($1, 10, $2, $3)', [users[1], gift(6), users[0]]), 'anon'),
    /permission denied/,
  );
  assert.equal(await balance(0), 100);
  assert.equal(await rowCount(), 1);
});

test('Zero, less than zero, or more than you have: refused', async () => {
  await friend(db, users[0], users[1]);
  await buy(0, 'glimpse_coins_100', 'tx-1');
  await refuses(send(0, 1, 0, 1), /bad_amount/);
  await refuses(send(0, 1, -50, 2), /bad_amount/);
  await refuses(send(0, 1, null, 3), /bad_amount/);
  await refuses(as(0, 'select send_coins($1, 1.5, $2, $3)', [users[1], gift(4), users[0]]), /does not exist|invalid input/);
  await refuses(send(0, 1, 101, 5), /not_enough_coins/);
  await refuses(send(1, 0, 1, 6), /not_enough_coins/); // someone with no coins at all
  assert.equal(await balance(0), 100);
  assert.equal(await balance(1), 0);
  // Exactly everything is fine.
  assert.deepEqual(await send(0, 1, 100, 7), { balance: 0, sent: true });
  await refuses(send(0, 1, 1, 8), /not_enough_coins/);
});

test('Someone whose balance is below zero after a refund cannot send', async () => {
  await friend(db, users[0], users[1]);
  await buy(0, 'glimpse_coins_100', 'tx-1');
  await send(0, 1, 80, 1);
  await db.query("select coin_refund('glimpse_coins_100', 'tx-1')");
  assert.equal(await balance(0), -80);
  await refuses(send(0, 1, 1, 2), /not_enough_coins/);
  assert.equal(await balance(1), 80);
});

test('The same gift twice (a double tap) moves the coins once', async () => {
  await friend(db, users[0], users[1]);
  await buy(0, 'glimpse_coins_100', 'tx-1');
  assert.deepEqual(await send(0, 1, 40, 1), { balance: 60, sent: true });
  assert.deepEqual(await send(0, 1, 40, 1), { balance: 60, sent: false });
  // Both taps at the very same moment.
  const both = await Promise.all([send(0, 1, 10, 2), send(0, 1, 10, 2)]);
  assert.deepEqual(both.map((r) => r.sent).sort(), [false, true]);
  assert.equal(await balance(0), 50);
  assert.equal(await balance(1), 50);
  // The repeat still answers kindly when the coins are all gone or the friendship has ended.
  await send(0, 1, 50, 3);
  await db.query('delete from friendships');
  assert.deepEqual(await send(0, 1, 50, 3), { balance: 0, sent: false });
  assert.equal(await balance(1), 100);
  assert.equal(await rowCount(), 7);
});

test('Two friends sending to each other at the same moment both go through', async () => {
  await friend(db, users[0], users[1]);
  await buy(0, 'glimpse_coins_100', 'tx-1');
  await buy(1, 'glimpse_coins_100', 'tx-2');
  const both = await Promise.all([send(0, 1, 30, 1), send(1, 0, 10, 2)]);
  assert.deepEqual(both.map((r) => r.sent), [true, true]);
  assert.equal(await balance(0), 80);
  assert.equal(await balance(1), 120);
});

test('Another account re-using someone else\'s gift id gets nothing', async () => {
  await friend(db, users[0], users[1]);
  await friend(db, users[2], users[0]);
  await friend(db, users[2], users[1]);
  await buy(0, 'glimpse_coins_100', 'tx-1');
  await buy(2, 'glimpse_coins_100', 'tx-2');
  await send(0, 1, 40, 1);
  await refuses(send(2, 0, 40, 1), /gift_id_used/);
  await refuses(send(2, 1, 40, 1), /gift_id_used/);
  // The receiver can't replay it to get the coins again either.
  await refuses(send(1, 0, 40, 1), /gift_id_used/);
  assert.deepEqual([await balance(0), await balance(1), await balance(2)], [60, 40, 100]);
  // Not even the server can write a second row for the same gift.
  await refuses(
    db.query("insert into coin_ledger(user_id, amount, kind, other_user, ref) values ($1, 40, 'gift_received', $2, $3)", [users[2], users[0], gift(1)]),
    /coin_ledger_one_gift_received/,
  );
  await refuses(
    db.query("insert into coin_ledger(user_id, amount, kind, other_user, ref) values ($1, -1, 'gift_sent', $2, $3)", [users[2], users[0], gift(1)]),
    /coin_ledger_one_gift_sent/,
  );
});

test('Coins from a friend can be sent on or spent, just like bought ones', async () => {
  await friend(db, users[0], users[1]);
  await friend(db, users[1], users[2]);
  await buy(0, 'glimpse_coins_100', 'tx-1');
  await send(0, 1, 100, 1);
  assert.deepEqual(await send(1, 2, 30, 2), { balance: 70, sent: true });
  await db.query("select private.coin_spend($1, 50, 'test')", [users[1]]);
  assert.equal(await balance(1), 20);
  await refuses(db.query("select private.coin_spend($1, 21, 'test')", [users[1]]), /not_enough_coins/);
  await refuses(send(1, 2, 21, 3), /not_enough_coins/);
  assert.equal(await balance(2), 30);
});

test('Gifts never make or lose coins: everyone\'s coins added up stay the same', async () => {
  for (const [a, b] of [[0, 1], [1, 2], [2, 0], [2, 3]]) await friend(db, users[a], users[b]);
  await buy(0, 'glimpse_coins_550', 'tx-1');
  await buy(2, 'glimpse_coins_100', 'tx-2');
  const before = await total();
  assert.equal(before, 650);
  await send(0, 1, 200, 1);
  await send(1, 2, 150, 2);
  await send(2, 0, 249, 3);
  await send(2, 3, 1, 4);
  await send(0, 1, 200, 1); // a repeat
  await refuses(send(3, 2, 2, 5), /not_enough_coins/);
  await refuses(send(0, 3, 5, 6), /not_friends/);
  assert.equal(await total(), before);
  assert.deepEqual([await balance(0), await balance(1), await balance(2), await balance(3)], [599, 50, 0, 1]);
  // Every gift is one "sent" and one "received" of the same size.
  const { rows } = await db.query("select ref, sum(amount)::int as net, count(*)::int as n from coin_ledger where kind like 'gift%' group by ref");
  assert.equal(rows.length, 4);
  for (const r of rows) assert.deepEqual([r.net, r.n], [0, 2]);
});

test('The app cannot write gift rows itself or reach the server-only pieces', async () => {
  await friend(db, users[0], users[1]);
  await buy(1, 'glimpse_coins_100', 'tx-1');
  await refuses(
    as(0, "insert into coin_ledger(user_id, amount, kind, other_user, ref) values ($1, 1000, 'gift_received', $2, $3)", [users[0], users[1], gift(1)]),
    /permission denied/,
  );
  await refuses(
    as(0, "insert into coin_ledger(user_id, amount, kind, other_user, ref) values ($1, -100, 'gift_sent', $2, $3)", [users[1], users[0], gift(2)]),
    /permission denied/,
  );
  await send(1, 0, 10, 3);
  await refuses(as(0, "update coin_ledger set amount = 1000 where kind = 'gift_received'"), /permission denied/);
  await refuses(as(1, "delete from coin_ledger where kind = 'gift_sent'"), /permission denied/);
  await refuses(as(0, 'select private.coin_lock($1)', [users[0]]), /permission denied/);
  await refuses(db.query("update coin_ledger set amount = 1000 where kind = 'gift_received'"), /never changed/);
  assert.equal(await balance(0), 10);
  assert.equal(await balance(1), 90);
});

test('Deleting the receiver\'s account keeps the sender\'s row, with the other person empty', async () => {
  await friend(db, users[0], users[1]);
  await friend(db, users[0], users[2]);
  await buy(0, 'glimpse_coins_100', 'tx-1');
  await send(0, 1, 30, 1);
  await send(0, 2, 5, 2);
  await db.query('delete from auth.users where id = $1', [users[1]]);
  assert.equal(await balance(0), 65, 'the sender\'s coins don\'t come back and don\'t go further down');
  assert.equal(await balance(2), 5);
  const { rows } = await db.query("select user_id, amount, kind, other_user from coin_ledger where ref = $1", [gift(1)]);
  assert.deepEqual(rows, [{ user_id: users[0], amount: -30, kind: 'gift_sent', other_user: null }]);
  const mine = await history(0);
  assert.deepEqual(mine.map((r) => [r.amount, r.kind, r.other_user]), [
    [-5, 'gift_sent', users[2]], [-30, 'gift_sent', null], [100, 'purchase', null],
  ]);
  // The used gift id stays used, and asking again changes nothing.
  assert.deepEqual(await send(0, 1, 30, 1), { balance: 65, sent: false });
  await refuses(send(0, 1, 30, 3), /no_such_person/);
  // Deleting the sender: the receiver keeps the coins.
  await db.query('delete from auth.users where id = $1', [users[0]]);
  assert.equal(await balance(2), 5);
  assert.equal((await history(2))[0].other_user, null);
  assert.equal(await total(), 5);
});

test('A banned account cannot send, and nobody can send to it', async () => {
  await friend(db, users[0], users[1]);
  await buy(0, 'glimpse_coins_100', 'tx-1');
  await buy(1, 'glimpse_coins_100', 'tx-2');
  await db.query("update auth.users set banned_until = now() + interval '1 year' where id = $1", [users[1]]);
  await refuses(send(1, 0, 10, 1), /not_allowed/);
  await refuses(send(0, 1, 10, 2), /no_such_person/);
  assert.deepEqual([await balance(0), await balance(1)], [100, 100]);
});

test('The receiver gets a notification with the sender\'s name and the amount', async () => {
  await friend(db, users[0], users[1]);
  await buy(0, 'glimpse_coins_100', 'tx-1');
  await db.query("insert into push_tokens(token, user_id, platform) values ('ExponentPushToken[qa-coins-1]', $1, 'ios')", [users[1]]);
  await db.query("insert into push_tokens(token, user_id, platform) values ('ExponentPushToken[qa-coins-0]', $1, 'ios')", [users[0]]);
  await send(0, 1, 100, 1);
  let sent = (await db.query('select body from net.sent order by id')).rows.flatMap((r) => r.body);
  assert.equal(sent.length, 1, 'only the receiver hears about it');
  assert.equal(sent[0].to, 'ExponentPushToken[qa-coins-1]');
  assert.equal(sent[0].title, '🪙 QA 0 sent you 100 coins');
  assert.deepEqual(sent[0].data, { type: 'coins' });
  // A repeat sends no second notification.
  await send(0, 1, 100, 1);
  assert.equal((await db.query('select count(*)::int as n from net.sent')).rows[0].n, 1);
  // No display name: the @username. One coin: "1 coin".
  await db.query("update profiles set display_name = '' where id = $1", [users[1]]);
  await send(1, 0, 1, 2);
  sent = (await db.query('select body from net.sent order by id')).rows.flatMap((r) => r.body);
  assert.equal(sent[1].title, '🪙 @qa_user_1 sent you 1 coin');
});

test('A notification that breaks never stops the gift', async () => {
  await friend(db, users[0], users[1]);
  await buy(0, 'glimpse_coins_100', 'tx-1');
  await db.query("insert into push_tokens(token, user_id, platform) values ('ExponentPushToken[qa-coins-1]', $1, 'ios')", [users[1]]);
  await db.exec('alter table net.sent rename to sent_broken');
  try {
    assert.deepEqual(await send(0, 1, 25, 1), { balance: 75, sent: true });
  } finally {
    await db.exec('alter table net.sent_broken rename to sent');
  }
  assert.equal(await balance(1), 25);
});

test('Coin history: only your own rows, newest first, a page at a time, never more than 100', async () => {
  await friend(db, users[0], users[1]);
  await buy(0, 'glimpse_coins_550', 'tx-1');
  for (let n = 1; n <= 120; n += 1) await send(0, 1, 1, n);
  assert.equal((await history(0)).length, 30);
  assert.equal((await history(0, 'null, 5')).length, 5);
  assert.equal((await history(0, 'null, 100000')).length, 100);
  assert.equal((await history(0, 'null, 0')).length, 1);
  assert.equal((await history(0, 'null, null')).length, 30);
  // Paging through everything gives each row once, in order.
  const seen = [];
  let before = null;
  for (;;) {
    const page = await history(0, `${before ?? 'null'}, 50`);
    if (page.length === 0) break;
    seen.push(...page.map((r) => r.id));
    before = page[page.length - 1].id;
  }
  assert.equal(seen.length, 121);
  assert.deepEqual(seen, [...seen].sort((a, b) => b - a));
  assert.equal(new Set(seen).size, 121);
  // The friend sees only their side; a stranger sees nothing; a visitor can't ask.
  const theirs = await history(1, 'null, 100');
  assert.ok(theirs.every((r) => r.kind === 'gift_received' && r.amount === 1 && r.other_user === users[0]));
  assert.deepEqual(await history(2), []);
  await refuses(asUser(db, null, (tx) => tx.query('select coin_history()'), 'anon'), /permission denied/);
});
