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
// pretend = true: a test purchase (TestFlight, Apple's reviewers) – no real money.
const buy = async (i, product, tx, pretend = false) =>
  (await db.query('select coin_purchase($1, $2, $3, $4) as r', [users[i], product, tx, pretend])).rows[0].r;
const refund = async (tx, product) => (await db.query('select coin_refund($1, $2) as r', [product, tx])).rows[0].r;
const spend = (i, coins) => db.query("select private.coin_spend($1, $2, 'test')", [users[i], coins]);
// Runs something with "freshly bought coins can't be sent for this many hours" switched on, then off again.
const withHold = async (hours, run) => {
  await db.query("update coin_settings set value = $1 where key = 'gift_hold_hours'", [hours]);
  try { await run(); } finally { await db.query("update coin_settings set value = 0 where key = 'gift_hold_hours'"); }
};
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
  // The friend spends the 80 coins, then the buyer gets the money back from Apple. The refund takes the
  // missing 80 back from the friend (20270223000000_coin_refund_follows.sql), who already spent them.
  await spend(1, 80);
  await db.query("select coin_refund('glimpse_coins_100', 'tx-1')");
  assert.equal(await balance(0), 0);
  assert.equal(await balance(1), -80);
  await refuses(send(1, 0, 1, 2), /not_enough_coins/);
});

test('Below zero: no sending and no spending of any kind, even after a small gift comes in', async () => {
  for (const [a, b] of [[0, 1], [0, 2]]) await friend(db, users[a], users[b]);
  await buy(0, 'glimpse_coins_3000', 'tx-1');
  await buy(2, 'glimpse_coins_100', 'tx-2');
  await spend(0, 3000);
  assert.equal(await refund('tx-1', 'glimpse_coins_3000'), 'refunded');
  assert.equal(await balance(0), -3000);
  // A friend sends 100: still far below zero, so still nothing goes out.
  await send(2, 0, 100, 2);
  assert.equal(await balance(0), -2900);
  await refuses(send(0, 1, 1, 3), /not_enough_coins/);
  await refuses(spend(0, 1), /not_enough_coins/);
  await refuses(as(0, 'select unlock_profile_views($1)', [users[0]]), /not_enough_coins/);
  await refuses(as(0, "select buy_badge('gold_eye', $1)", [users[0]]), /not_enough_coins/);
  assert.equal(await balance(0), -2900);
  assert.equal((await db.query("select count(*)::int as n from badges_owned where user_id = $1", [users[0]])).rows[0].n, 0);
});

test('Coins from test purchases can be spent but never sent', async () => {
  for (const [a, b] of [[0, 1], [0, 2]]) await friend(db, users[a], users[b]);
  assert.equal(await buy(0, 'glimpse_coins_3000', 'test-1', true), 'added');
  await refuses(send(0, 1, 3000, 1), /test_coins_stay/);
  await refuses(send(0, 1, 1, 2), /test_coins_stay/);
  // More than the balance is still "not enough".
  await refuses(send(0, 1, 3001, 3), /not_enough_coins/);
  assert.deepEqual([await balance(0), await balance(1), await rowCount()], [3000, 0, 1]);
  // Spending them inside the app is fine.
  await spend(0, 500);
  assert.equal(await balance(0), 2500);
  await refuses(send(0, 1, 1, 4), /test_coins_stay/);
});

test('Someone with test coins can still send their other coins – exactly those and no more', async () => {
  for (const [a, b] of [[0, 1], [0, 2]]) await friend(db, users[a], users[b]);
  await buy(0, 'glimpse_coins_1200', 'test-1', true);
  // 100 real coins bought, and 50 from a friend.
  await buy(0, 'glimpse_coins_100', 'tx-1');
  await buy(2, 'glimpse_coins_100', 'tx-2');
  await send(2, 0, 50, 1);
  assert.equal(await balance(0), 1350);
  await refuses(send(0, 1, 151, 2), /test_coins_stay/);
  assert.deepEqual(await send(0, 1, 150, 3), { balance: 1200, sent: true });
  await refuses(send(0, 1, 1, 4), /test_coins_stay/);
  assert.equal(await balance(1), 150);
  // A test purchase that is taken back no longer holds anything.
  await buy(0, 'glimpse_coins_100', 'tx-3');
  assert.equal(await refund('test-1', 'glimpse_coins_1200'), 'refunded');
  assert.equal(await balance(0), 100);
  assert.deepEqual(await send(0, 1, 100, 5), { balance: 0, sent: true });
});

test('Spending uses up test coins first: a tester who spent them can send real coins bought later', async () => {
  await friend(db, users[0], users[1]);
  // 3,000 test coins and 100 real ones.
  await buy(0, 'glimpse_coins_3000', 'test-1', true);
  await buy(0, 'glimpse_coins_100', 'tx-1');
  await refuses(send(0, 1, 101, 1), /test_coins_stay/);
  // They spend 3,000 inside the app: that is the test coins gone. The 100 real coins are what is left.
  await spend(0, 3000);
  assert.equal(await balance(0), 100);
  await refuses(send(0, 1, 101, 2), /not_enough_coins/);
  assert.deepEqual(await send(0, 1, 100, 3), { balance: 0, sent: true });
  assert.equal(await balance(1), 100);
  // Real coins bought after the test coins were spent can be sent too – all of them, and no more.
  await buy(0, 'glimpse_coins_550', 'tx-2');
  await refuses(send(0, 1, 551, 4), /not_enough_coins/);
  assert.deepEqual(await send(0, 1, 550, 5), { balance: 0, sent: true });
});

test('Spending part of the test coins: only the real coins can be sent, never more', async () => {
  for (const [a, b] of [[0, 1], [0, 2]]) await friend(db, users[a], users[b]);
  // 3,000 test coins, then 500 real coins from a friend, then 200 spent.
  await buy(0, 'glimpse_coins_3000', 'test-1', true);
  await buy(2, 'glimpse_coins_550', 'tx-2');
  await send(2, 0, 500, 1);
  await spend(0, 200);
  assert.equal(await balance(0), 3300);
  // The 200 came out of the test coins: 2,800 of those are left and stay. The friend's 500 can go.
  await refuses(send(0, 1, 501, 2), /test_coins_stay/);
  assert.deepEqual(await send(0, 1, 500, 3), { balance: 2800, sent: true });
  await refuses(send(0, 1, 1, 4), /test_coins_stay/);
  // Spending more than the test coins that are left eats into real coins, it never frees test coins.
  await buy(0, 'glimpse_coins_100', 'tx-3');
  await spend(0, 2850);
  assert.equal(await balance(0), 50);
  await refuses(send(0, 1, 51, 5), /not_enough_coins/);
  assert.deepEqual(await send(0, 1, 50, 6), { balance: 0, sent: true });
});

test('Test coins cannot be turned into coins that can be sent by spending real coins first', async () => {
  await friend(db, users[0], users[1]);
  // 100 real coins bought and spent BEFORE any test coins: that spending used real coins, not test coins.
  await buy(0, 'glimpse_coins_100', 'tx-1');
  await spend(0, 100);
  await buy(0, 'glimpse_coins_1200', 'test-1', true);
  assert.equal(await balance(0), 1200);
  await refuses(send(0, 1, 100, 1), /test_coins_stay/);
  await refuses(send(0, 1, 1, 2), /test_coins_stay/);
  // The same in the middle: 100 test + 550 real, 650 spent (all of both), then 1,200 new test coins.
  await buy(1, 'glimpse_coins_100', 'test-2', true);
  await buy(1, 'glimpse_coins_550', 'tx-2');
  await db.query("select private.coin_spend($1, 650, 'test')", [users[1]]);
  await buy(1, 'glimpse_coins_1200', 'test-3', true);
  assert.equal(await balance(1), 1200);
  await refuses(send(1, 0, 1, 3), /test_coins_stay/);
  // However the spending and buying are mixed, the coins someone has sent are never more than their real coins.
  await buy(1, 'glimpse_coins_100', 'tx-3');
  await db.query("select private.coin_spend($1, 300, 'test')", [users[1]]);
  await refuses(send(1, 0, 101, 4), /test_coins_stay/);
  assert.deepEqual(await send(1, 0, 100, 5), { balance: 900, sent: true });
  await refuses(send(1, 0, 1, 6), /test_coins_stay/);
  // A test purchase that is taken back after part of it was spent leaves nothing to send.
  assert.equal(await refund('test-3', 'glimpse_coins_1200'), 'refunded');
  assert.equal(await balance(1), -300);
  await refuses(send(1, 0, 1, 7), /not_enough_coins/);
});

test('Mixed up any way: test coins held back always match "spending uses test coins first", and nobody sends more than their real coins', async () => {
  await friend(db, users[0], users[1]);
  // The same made-up "random" steps every run.
  let seedNo = 20270218;
  const pick = (n) => { seedNo = (seedNo * 1103515245 + 12345) % 2147483648; return seedNo % n; };
  const packs = { glimpse_coins_100: 100, glimpse_coins_550: 550, glimpse_coins_1200: 1200 };
  const names = Object.keys(packs);
  // What the numbers should be, worked out here step by step.
  let coins = 0; let testCoins = 0; let realIn = 0; let sent = 0; let giftNo = 100;
  const done = { testBuys: 0, spends: 0, sends: 0, refunds: 0 };
  const testBuys = [];
  for (let step = 0; step < 70; step++) {
    const what = pick(9);
    if (step % 20 === 19 && testBuys.length > 0) {
      // Now and then a test purchase is taken back.
      const [tx, product] = testBuys.pop();
      assert.equal(await refund(tx, product), 'refunded');
      coins -= packs[product]; testCoins = Math.max(testCoins - packs[product], 0);
      done.refunds++;
    } else if (what < 2) {
      const product = names[pick(3)];
      if (await buy(0, product, `mix-test-${step}`, true) === 'added') {
        coins += packs[product]; testCoins += packs[product]; testBuys.push([`mix-test-${step}`, product]);
        done.testBuys++;
      }
    } else if (what < 4) {
      const product = names[pick(2)];
      await buy(0, product, `mix-real-${step}`);
      coins += packs[product]; realIn += packs[product];
    } else if (what < 7 && coins > 0) {
      const amount = 1 + pick(Math.min(coins, 700));
      await spend(0, amount);
      coins -= amount; testCoins = Math.max(testCoins - amount, 0);
      done.spends++;
    } else if (what < 9 && coins > 0) {
      const canSend = coins - testCoins;
      await refuses(send(0, 1, canSend + 1, giftNo++), canSend === coins ? /not_enough_coins/ : /test_coins_stay/);
      const amount = canSend > 0 ? 1 + pick(canSend) : 0;
      if (amount > 0) {
        assert.deepEqual(await send(0, 1, amount, giftNo++), { balance: coins - amount, sent: true });
        coins -= amount; sent += amount;
        done.sends++;
      }
    }
    assert.equal(await balance(0), coins, `balance after step ${step}`);
    const held = Number((await db.query('select private.coin_test_coins($1) as n', [users[0]])).rows[0].n);
    assert.equal(held, testCoins, `test coins held back after step ${step}`);
    assert.ok(sent <= realIn, `sent ${sent} of ${realIn} real coins after step ${step}`);
  }
  // The steps really did a bit of everything.
  for (const [name, times] of Object.entries(done)) assert.ok(times > 0, `${name} happened`);
  assert.equal(await balance(1), sent);
});

test('Test coins cannot be piled up on one account by sending them from many', async () => {
  for (const i of [1, 2, 3]) await friend(db, users[0], users[i]);
  for (const i of [1, 2, 3]) {
    assert.equal(await buy(i, 'glimpse_coins_3000', `test-${i}`, true), 'added');
    await refuses(send(i, 0, 3000, i), /test_coins_stay/);
    await refuses(send(i, 0, 1, 10 + i), /test_coins_stay/);
  }
  assert.equal(await balance(0), 0);
  assert.equal((await db.query("select count(*)::int as n from coin_ledger where kind like 'gift%'")).rows[0].n, 0);
  // So test coins never reach the rich list either.
  for (const i of [1, 2, 3]) {
    assert.deepEqual((await as(i, "select rich_list('everyone') as r")).rows[0].r.me, { rank: null, given: 0 });
  }
});

test('The hold on freshly bought coins is off to start with: bought coins can be sent at once', async () => {
  const { rows } = await as(0, "select value, note from coin_settings where key = 'gift_hold_hours'");
  assert.equal(rows[0].value, 0);
  assert.match(rows[0].note, /0 = off/);
  await friend(db, users[0], users[1]);
  await buy(0, 'glimpse_coins_3000', 'tx-1');
  assert.deepEqual(await send(0, 1, 3000, 1), { balance: 0, sent: true });
});

test('With the hold switched on, freshly bought coins cannot be sent – so "buy, send, refund" gives nobody free coins', async () => {
  await friend(db, users[0], users[1]);
  await withHold(48, async () => {
    await buy(0, 'glimpse_coins_3000', 'tx-1');
    await refuses(send(0, 1, 3000, 1), /coins_on_hold/);
    await refuses(send(0, 1, 1, 2), /coins_on_hold/);
    await refuses(send(0, 1, 3001, 3), /not_enough_coins/);
    // The refund arrives: the buyer is back at zero and the friend never got anything.
    assert.equal(await refund('tx-1', 'glimpse_coins_3000'), 'refunded');
    assert.deepEqual([await balance(0), await balance(1)], [0, 0]);
    await refuses(send(0, 1, 1, 4), /not_enough_coins/);
  });
});

test('The hold only covers coins bought in the last hours; older coins, gifts and spending are not touched', async () => {
  for (const [a, b] of [[0, 1], [0, 2]]) await friend(db, users[a], users[b]);
  // The friend's 20 coins arrive before the hold is switched on.
  await buy(2, 'glimpse_coins_100', 'tx-0');
  await send(2, 0, 20, 1);
  // 550 coins bought three days ago (written straight into the history with an old date).
  await db.query(
    "insert into coin_ledger(user_id, amount, kind, reason, ref, created_at) values ($1, 550, 'purchase', 'glimpse_coins_550', 'tx-old', now() - interval '3 days')",
    [users[0]]);
  await withHold(48, async () => {
    await buy(0, 'glimpse_coins_100', 'tx-new');
    assert.equal(await balance(0), 670);
    // 550 old + 20 from a friend can go; the 100 from just now can't.
    await refuses(send(0, 1, 571, 2), /coins_on_hold/);
    assert.deepEqual(await send(0, 1, 570, 3), { balance: 100, sent: true });
    await refuses(send(0, 1, 1, 4), /coins_on_hold/);
    // Spending the fresh coins inside the app is allowed.
    await spend(0, 60);
    assert.equal(await balance(0), 40);
    // A fresh purchase that was refunded holds nothing back any more.
    await db.query(
      "insert into coin_ledger(user_id, amount, kind, reason, ref, created_at) values ($1, 100, 'purchase', 'glimpse_coins_100', 'tx-old-2', now() - interval '3 days')",
      [users[0]]);
    await refuses(send(0, 1, 100, 5), /coins_on_hold/);
    assert.equal(await refund('tx-new', 'glimpse_coins_100'), 'refunded');
    assert.equal(await balance(0), 40);
    assert.deepEqual(await send(0, 1, 40, 6), { balance: 0, sent: true });
    // A shorter hold lets coins go sooner: bought 3 days ago is "fresh" for 100 hours, not for 48.
    await db.query(
      "insert into coin_ledger(user_id, amount, kind, reason, ref, created_at) values ($1, 100, 'purchase', 'glimpse_coins_100', 'tx-old-3', now() - interval '3 days')",
      [users[0]]);
    await db.query("update coin_settings set value = 100 where key = 'gift_hold_hours'");
    await refuses(send(0, 1, 100, 7), /coins_on_hold/);
    await db.query("update coin_settings set value = 48 where key = 'gift_hold_hours'");
    assert.deepEqual(await send(0, 1, 100, 8), { balance: 0, sent: true });
  });
  // A repeat of a gift that already went through still answers kindly while the hold is on.
  await withHold(48, async () => {
    assert.deepEqual(await send(0, 1, 570, 3), { balance: 0, sent: false });
  });
});

test('The app cannot change the hold or reach the two "coins that stay" helpers', async () => {
  await refuses(as(0, "update coin_settings set value = 0 where key = 'gift_hold_hours'"), /permission denied/);
  await refuses(as(0, "delete from coin_settings where key = 'gift_hold_hours'"), /permission denied/);
  await refuses(as(0, 'select private.coin_test_coins($1)', [users[0]]), /permission denied/);
  await refuses(as(0, 'select private.coin_held_coins($1)', [users[0]]), /permission denied/);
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
