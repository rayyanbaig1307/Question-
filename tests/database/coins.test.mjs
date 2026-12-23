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
  assert.equal(await refund('tx-1', 'peekaboo_plus_monthly'), 'unknown_product', 'a Peekaboo+ refund takes no coins');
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
  // The server's small private record still knows the purchase (20270223000000_coin_refund_follows.sql), so a
  // refund that arrives later is still done once – there is just nobody left to take coins from.
  assert.equal(await refund('tx-1'), 'refunded');
  assert.equal(await refund('tx-1'), 'already');
  assert.equal((await db.query('select count(*)::int as n from coin_ledger')).rows[0].n, 0);
  assert.equal(await refund('tx-never'), 'unknown');
});

// ---------------------------------------------------------------------------
// All the coin tables together (every coin file is loaded here).
// ---------------------------------------------------------------------------
test('What the app can do with each coin table: read only what it should, write nothing', async () => {
  // What each login holds on each table. (Row rules on top of this: coin_ledger and boosts show your own rows only.)
  const rights = async (role) => (await db.query(
    `select table_name, string_agg(privilege_type, ',' order by privilege_type) as can
       from information_schema.role_table_grants
      where table_schema = 'public' and grantee = $1
        and table_name in ('coin_ledger', 'coin_packs', 'coin_settings', 'boosts', 'badge_drops', 'badges_owned')
      group by table_name order by table_name`, [role])).rows;
  assert.deepEqual(await rights('authenticated'), [
    { table_name: 'badge_drops', can: 'SELECT' },
    { table_name: 'boosts', can: 'SELECT' },
    { table_name: 'coin_ledger', can: 'SELECT' },
    { table_name: 'coin_packs', can: 'SELECT' },
    { table_name: 'coin_settings', can: 'SELECT' },
  ]);
  assert.deepEqual(await rights('anon'), []);
  // The server-only coin tables: nothing at all for the app.
  const hidden = (await db.query(
    `select table_name from information_schema.role_table_grants
      where table_schema = 'private' and grantee in ('anon', 'authenticated', 'PUBLIC')
        and table_name in ('profile_view_unlocks', 'boost_views', 'rich_list_weeks', 'rich_list_scores')`)).rows;
  assert.deepEqual(hidden, []);
  // Every coin table has row rules switched on, and the only rules are "read" rules.
  const tables = (await db.query(
    `select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where (n.nspname = 'public' and c.relname in ('coin_ledger', 'coin_packs', 'coin_settings', 'boosts', 'badge_drops', 'badges_owned'))
         or (n.nspname = 'private' and c.relname in ('profile_view_unlocks', 'boost_views', 'rich_list_weeks', 'rich_list_scores'))`)).rows;
  assert.equal(tables.length, 10);
  for (const t of tables) assert.equal(t.relrowsecurity, true, `${t.relname} has no row rules`);
  const rules = (await db.query(
    `select tablename, cmd, qual from pg_policies
      where schemaname in ('public', 'private')
        and tablename in ('coin_ledger', 'coin_packs', 'coin_settings', 'boosts', 'badge_drops', 'badges_owned',
                          'profile_view_unlocks', 'boost_views', 'rich_list_weeks', 'rich_list_scores')
      order by tablename`)).rows;
  assert.deepEqual(rules.map((r) => [r.tablename, r.cmd]), [
    ['badge_drops', 'SELECT'], ['boosts', 'SELECT'], ['coin_ledger', 'SELECT'], ['coin_packs', 'SELECT'], ['coin_settings', 'SELECT'],
  ]);
  // Own rows only on the two tables that are about one person.
  for (const r of rules.filter((x) => ['boosts', 'coin_ledger'].includes(x.tablename))) assert.match(r.qual, /user_id = .*auth\.uid\(\)/);

  // And in practice: your own history only, the shop lists, and nothing from a visitor.
  await buy(0, 'glimpse_coins_100', 'tx-1');
  await buy(1, 'glimpse_coins_550', 'tx-2');
  assert.deepEqual((await as(0, 'select user_id, amount from coin_ledger')).rows, [{ user_id: users[0], amount: 100 }]);
  assert.equal((await as(0, 'select count(*)::int as n from coin_packs')).rows[0].n, 4);
  assert.ok((await as(0, 'select count(*)::int as n from coin_settings')).rows[0].n >= 2);
  assert.equal((await as(0, 'select count(*)::int as n from badge_drops')).rows[0].n, 1);
  assert.equal((await as(0, 'select count(*)::int as n from boosts')).rows[0].n, 0);
  await refuses(as(0, 'select * from badges_owned'), /permission denied/);
  const anon = (sql) => asUser(db, null, (tx) => tx.query(sql), 'anon');
  for (const table of ['coin_ledger', 'coin_packs', 'coin_settings', 'boosts', 'badge_drops', 'badges_owned']) {
    await refuses(anon(`select * from ${table}`), /permission denied/);
  }
});

test('Every link from a coin table to a person, post, plan or week has an index', async () => {
  // Deleting an account, a post or a plan makes the database look up the rows that point at it. Without an
  // index on that column it would read the whole table every time.
  const coinTables = ['coin_ledger', 'boosts', 'badges_owned', 'private.boost_views', 'private.rich_list_scores', 'private.profile_view_unlocks'];
  const links = (await db.query(
    `select c.conrelid::regclass::text as tbl, a.attname as col,
            exists (
              select 1 from pg_index i
               where i.indrelid = c.conrelid and i.indisvalid and i.indkey[0] = c.conkey[1]
                 -- A whole index, or one that only leaves out the rows where the column is empty.
                 and (i.indpred is null or pg_get_expr(i.indpred, i.indrelid) = '(' || a.attname || ' IS NOT NULL)')
            ) as has_index
       from pg_constraint c
       join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
      where c.contype = 'f' and c.conrelid::regclass::text = any($1)
      order by 1, 2`, [coinTables])).rows;
  assert.deepEqual(links.map((l) => `${l.tbl}.${l.col}`), [
    'badges_owned.drop_id', 'badges_owned.user_id',
    'boosts.plan_id', 'boosts.post_id', 'boosts.user_id',
    'coin_ledger.other_user', 'coin_ledger.user_id',
    'private.boost_views.boost_id', 'private.boost_views.viewer_id',
    'private.profile_view_unlocks.user_id',
    'private.rich_list_scores.user_id', 'private.rich_list_scores.week_start',
  ]);
  assert.deepEqual(links.filter((l) => !l.has_index).map((l) => `${l.tbl}.${l.col}`), []);

  // The database really picks them for the look-ups a delete makes.
  const plan = async (sql) => {
    await db.exec('set enable_seqscan = off');
    try { return (await db.query(`explain ${sql}`)).rows.map((r) => r['QUERY PLAN']).join('\n'); }
    finally { await db.exec('reset enable_seqscan'); }
  };
  assert.match(await plan(`update coin_ledger set other_user = null where other_user = '${users[0]}'`), /coin_ledger_other_user/);
  assert.match(await plan(`delete from boosts where post_id = '${users[0]}'`), /boosts_post/);
  assert.match(await plan(`delete from boosts where plan_id = '${users[0]}'`), /boosts_plan/);
});

test('Running the coin files a second time changes nothing and breaks nothing', async () => {
  const { readFile, readdir } = await import('node:fs/promises');
  const folder = new URL('../../supabase/migrations/', import.meta.url);
  const coinFiles = (await readdir(folder)).filter((name) => name >= '20270217000000_coins.sql' && name <= '20270222000000_badge_drop.sql').sort();
  assert.equal(coinFiles.length, 6);
  await buy(0, 'glimpse_coins_100', 'tx-1');
  // The owner changed two settings: running the files again must not put the old numbers back.
  await db.query("update coin_settings set value = 72 where key = 'gift_hold_hours'");
  await db.query("update coin_settings set value = 99 where key = 'who_viewed_price'");
  const snapshot = async () => ({
    policies: (await db.query("select tablename, policyname from pg_policies where tablename in ('coin_ledger','coin_packs','coin_settings','boosts','badge_drops','badges_owned') order by 1, 2")).rows,
    indexes: (await db.query("select indexname from pg_indexes where tablename in ('coin_ledger','boosts','badges_owned','boost_views','rich_list_scores') order by 1")).rows,
    rights: (await db.query("select table_name, grantee, privilege_type from information_schema.role_table_grants where grantee in ('anon','authenticated') and table_name in ('coin_ledger','coin_packs','coin_settings','boosts','badge_drops','badges_owned') order by 1, 2, 3")).rows,
  });
  const before = await snapshot();
  try {
    for (const name of coinFiles) await db.exec(await readFile(new URL(name, folder), 'utf8'));
    assert.deepEqual(await snapshot(), before);
    assert.equal(await balance(0), 100);
    assert.equal((await db.query("select value from coin_settings where key = 'gift_hold_hours'")).rows[0].value, 72);
    assert.equal((await db.query("select value from coin_settings where key = 'who_viewed_price'")).rows[0].value, 99);
  } finally {
    await db.query("update coin_settings set value = 0 where key = 'gift_hold_hours'");
    await db.query("update coin_settings set value = 50 where key = 'who_viewed_price'");
  }
});
