// Gold coins 🪙, piece 1 (20270217000000_coins.sql): the coin history, the balance, buying and refunds.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite). Invented users only.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { asUser, createLocalDatabase, seedUsers } from './local-db.mjs';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade;');
  users = await seedUsers(db, 3);
});

const as = (i, sql, args = []) => asUser(db, users[i], (tx) => tx.query(sql, args));
const balance = async (i) => Number((await as(i, 'select my_coins() as n')).rows[0].n);
const buy = async (i, product, tx, pretend = false) =>
  (await db.query('select coin_purchase($1, $2, $3, $4) as r', [users[i], product, tx, pretend])).rows[0].r;
const refund = async (tx, product = 'glimpse_coins_100') =>
  (await db.query('select coin_refund($1, $2) as r', [product, tx])).rows[0].r;
const refuses = (promise, pattern) => assert.rejects(promise, pattern);

test('The four coin packs are for sale, and the app can read them', async () => {
  const { rows } = await as(0, 'select product_id, coins, bonus_coins, price_usd::text from coin_packs order by sort_order');
  assert.deepEqual(rows, [
    { product_id: 'glimpse_coins_100', coins: 100, bonus_coins: 0, price_usd: '0.99' },
    { product_id: 'glimpse_coins_550', coins: 550, bonus_coins: 50, price_usd: '4.99' },
    { product_id: 'glimpse_coins_1200', coins: 1200, bonus_coins: 200, price_usd: '9.99' },
    { product_id: 'glimpse_coins_3000', coins: 3000, bonus_coins: 500, price_usd: '24.99' },
  ]);
});

test('A new account has 0 coins; buying a pack adds its coins', async () => {
  assert.equal(await balance(0), 0);
  assert.equal(await buy(0, 'glimpse_coins_550', 'tx-1'), 'added');
  assert.equal(await balance(0), 550);
  assert.equal(await balance(1), 0, 'nobody else gets them');
});

test('The same App Store purchase arriving twice gives coins only once', async () => {
  assert.equal(await buy(0, 'glimpse_coins_100', 'tx-1'), 'added');
  assert.equal(await buy(0, 'glimpse_coins_100', 'tx-1'), 'already');
  assert.equal(await buy(1, 'glimpse_coins_3000', 'tx-1'), 'already', 'not for another account or pack either');
  assert.equal(await balance(0), 100);
  assert.equal(await balance(1), 0);
});

test('A made-up pack or a made-up person gets nothing', async () => {
  assert.equal(await buy(0, 'glimpse_coins_999999', 'tx-1'), 'unknown_product');
  assert.equal(
    (await db.query("select coin_purchase('99999999-9999-4999-8999-999999999999', 'glimpse_coins_100', 'tx-2', false) as r")).rows[0].r,
    'unknown_person',
  );
  assert.equal((await db.query('select count(*)::int as n from coin_ledger')).rows[0].n, 0);
});

test('A pack that is no longer in the store still gives its coins to someone who paid', async () => {
  await db.query("update coin_packs set active = false where product_id = 'glimpse_coins_100'");
  assert.equal(await buy(0, 'glimpse_coins_100', 'tx-1'), 'added');
  assert.equal(await balance(0), 100);
});

test('A refund takes that pack\'s coins back, once', async () => {
  await buy(0, 'glimpse_coins_100', 'tx-1');
  await buy(0, 'glimpse_coins_550', 'tx-2');
  assert.equal(await refund('tx-2'), 'refunded');
  assert.equal(await balance(0), 100);
  assert.equal(await refund('tx-2'), 'already');
  assert.equal(await balance(0), 100);
  assert.equal(await refund('tx-never'), 'unknown');
  assert.equal(await refund('tx-1', 'peekaboo_plus_monthly'), 'unknown_product', 'a Glimpse+ refund takes no coins');
  assert.equal(await balance(0), 100);
});

test('A refund after the coins were spent leaves the balance below zero, and then nothing can be spent', async () => {
  await buy(0, 'glimpse_coins_100', 'tx-1');
  await db.query("select private.coin_spend($1, 80, 'test')", [users[0]]);
  assert.equal(await balance(0), 20);
  assert.equal(await refund('tx-1'), 'refunded');
  assert.equal(await balance(0), -80);
  await refuses(db.query("select private.coin_spend($1, 1, 'test')", [users[0]]), /not_enough_coins/);
  // Buying again brings it back above zero.
  await buy(0, 'glimpse_coins_100', 'tx-2');
  assert.equal(await balance(0), 20);
});

test('Spending: never more than you have, never zero or less', async () => {
  await buy(0, 'glimpse_coins_100', 'tx-1');
  await refuses(db.query("select private.coin_spend($1, 101, 'test')", [users[0]]), /not_enough_coins/);
  await refuses(db.query("select private.coin_spend($1, 0, 'test')", [users[0]]), /more than zero/);
  await refuses(db.query("select private.coin_spend($1, -5, 'test')", [users[0]]), /more than zero/);
  await db.query("select private.coin_spend($1, 100, 'test')", [users[0]]);
  assert.equal(await balance(0), 0);
});

test('The app cannot give itself coins: no writing to the tables, no calling the server-only functions', async () => {
  await refuses(as(0, "insert into coin_ledger(user_id, amount, kind) values ($1, 1000000, 'reward')", [users[0]]), /permission denied/);
  await buy(0, 'glimpse_coins_100', 'tx-1');
  await refuses(as(0, 'update coin_ledger set amount = 1000000'), /permission denied/);
  await refuses(as(0, 'delete from coin_ledger'), /permission denied/);
  await refuses(as(0, 'update coin_packs set coins = 1000000'), /permission denied/);
  await refuses(as(0, "insert into coin_settings(key, value) values ('x', 0)"), /permission denied/);
  await refuses(as(0, "select coin_purchase($1, 'glimpse_coins_3000', 'fake', false)", [users[0]]), /permission denied/);
  await refuses(as(0, "select coin_refund('glimpse_coins_100', 'tx-1')"), /permission denied/);
  await refuses(as(0, "select private.coin_spend($1, 1, 'x')", [users[1]]), /permission denied/);
  await refuses(as(0, 'select private.coin_balance($1)', [users[1]]), /permission denied/);
  assert.equal(await balance(0), 100);
});

test('You see your own coin history and nobody else\'s', async () => {
  await buy(0, 'glimpse_coins_100', 'tx-1');
  await buy(1, 'glimpse_coins_550', 'tx-2');
  const mine = (await as(0, 'select amount, kind, reason from coin_ledger')).rows;
  assert.deepEqual(mine, [{ amount: 100, kind: 'purchase', reason: 'glimpse_coins_100' }]);
  assert.equal((await as(2, 'select count(*)::int as n from coin_ledger')).rows[0].n, 0);
});

test('Not even the server can change a history row afterwards', async () => {
  await buy(0, 'glimpse_coins_100', 'tx-1');
  await refuses(db.query('update coin_ledger set amount = 5'), /never changed/);
  await refuses(db.query("update coin_ledger set kind = 'reward'"), /never changed/);
  await refuses(db.query('update coin_ledger set user_id = $1', [users[1]]), /never changed/);
});

test('A row cannot say "coins in" and take coins out', async () => {
  await refuses(db.query("insert into coin_ledger(user_id, amount, kind) values ($1, -5, 'purchase')", [users[0]]), /coin_ledger_sign/);
  await refuses(db.query("insert into coin_ledger(user_id, amount, kind) values ($1, 5, 'spend')", [users[0]]), /coin_ledger_sign/);
  await refuses(db.query("insert into coin_ledger(user_id, amount, kind) values ($1, 0, 'adjust')", [users[0]]), /check/);
});

test('Pretend purchases (TestFlight, Apple review) give coins, but only up to the cap for each account', async () => {
  assert.equal(await buy(0, 'glimpse_coins_1200', 'test-1', true), 'added');
  assert.equal(await buy(0, 'glimpse_coins_1200', 'test-2', true), 'added');
  assert.equal(await buy(0, 'glimpse_coins_1200', 'test-3', true), 'sandbox_cap', '3,600 would be over 3,000');
  assert.equal(await buy(0, 'glimpse_coins_550', 'test-4', true), 'added', '2,950 still fits');
  assert.equal(await buy(0, 'glimpse_coins_100', 'test-5', true), 'sandbox_cap');
  assert.equal(await balance(0), 2950);
  // Real money is never capped, and someone else has their own cap.
  assert.equal(await buy(0, 'glimpse_coins_3000', 'real-1'), 'added');
  assert.equal(await buy(1, 'glimpse_coins_3000', 'test-6', true), 'added');
  assert.equal(await balance(0), 5950);
  // The cap counts what was ever given, so spending the test coins doesn't open it again.
  await db.query("select private.coin_spend($1, 5000, 'test')", [users[0]]);
  assert.equal(await buy(0, 'glimpse_coins_100', 'test-7', true), 'sandbox_cap');
});

test('Pretend purchases can be switched off', async () => {
  await db.query("update coin_settings set value = 0 where key = 'sandbox_purchases'");
  try {
    assert.equal(await buy(0, 'glimpse_coins_100', 'test-1', true), 'sandbox_off');
    assert.equal(await buy(0, 'glimpse_coins_100', 'real-1'), 'added');
    assert.equal(await balance(0), 100);
  } finally {
    await db.query("update coin_settings set value = 1 where key = 'sandbox_purchases'");
  }
});

test('A missing setting stops with a clear message instead of making something free', async () => {
  await refuses(db.query("select private.coin_setting('no_such_price')"), /is missing/);
  await db.query("insert into coin_settings(key, value, note) values ('test_price', 50, 'test')");
  assert.equal((await db.query("select private.coin_setting('test_price') as v")).rows[0].v, 50);
  assert.equal((await as(0, "select value from coin_settings where key = 'test_price'")).rows[0].value, 50);
});

test('Deleting an account removes its coin history', async () => {
  await buy(0, 'glimpse_coins_100', 'tx-1');
  await db.query('delete from auth.users where id = $1', [users[0]]);
  assert.equal((await db.query('select count(*)::int as n from coin_ledger')).rows[0].n, 0);
  assert.equal(await refund('tx-1'), 'unknown');
});
