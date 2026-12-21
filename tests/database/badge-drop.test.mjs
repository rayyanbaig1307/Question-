// Gold coins 🪙, limited badges (20270222000000_badge_drop.sql): "Gold Eye #7 of 100".
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite). Invented users only.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { asUser, createLocalDatabase, seedUsers } from './local-db.mjs';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  // Emptying the accounts also empties the sold badges (and the coin history), so every test starts fresh.
  await db.exec('truncate auth.users cascade;');
  await db.exec("delete from badge_drops where id <> 'gold_eye';");
  await db.exec("update badge_drops set total = 100, price_coins = 500, active = true, starts_at = now() - interval '1 minute' where id = 'gold_eye';");
  users = await seedUsers(db, 8);
});

const as = (i, sql, args = []) => asUser(db, users[i], (tx) => tx.query(sql, args));
const balance = async (i) => Number((await as(i, 'select my_coins() as n')).rows[0].n);
// Coins for a test person, straight into the history (the way a reward would arrive).
const give = (i, coins) =>
  db.query("insert into coin_ledger(user_id, amount, kind, reason) values ($1, $2, 'reward', 'test')", [users[i], coins]);
const buyBadge = async (i, drop = 'gold_eye') =>
  (await as(i, 'select buy_badge($1, $2) as r', [drop, users[i]])).rows[0].r;
const status = async (i, drop = 'gold_eye') =>
  (await as(i, 'select badge_drop_status($1) as r', [drop])).rows[0].r;
const badgesOf = async (i, people) =>
  (await as(i, 'select badges_of($1::uuid[]) as r', [people])).rows[0].r;
const ownedCount = async (drop = 'gold_eye') =>
  (await db.query('select count(*)::int as n from badges_owned where drop_id = $1', [drop])).rows[0].n;
const refuses = (promise, pattern) => assert.rejects(promise, pattern);
// A small test drop: 3 badges, 10 coins each.
const smallDrop = () =>
  db.query("insert into badge_drops(id, name, total, price_coins) values ('tiny', 'Tiny', 3, 10)");

test('The Gold Eye drop is there: 100 badges, 500 coins, and the app can read it', async () => {
  const { rows } = await as(0, "select id, name, total, price_coins, active from badge_drops where id = 'gold_eye'");
  assert.deepEqual(rows, [{ id: 'gold_eye', name: 'Gold Eye', total: 100, price_coins: 500, active: true }]);
});

test('The first buyer gets #1, the next #2, and each pays the price once', async () => {
  await give(0, 600);
  await give(1, 500);
  assert.deepEqual(await buyBadge(0), { drop_id: 'gold_eye', name: 'Gold Eye', number: 1, total: 100, balance: 100 });
  assert.deepEqual(await buyBadge(1), { drop_id: 'gold_eye', name: 'Gold Eye', number: 2, total: 100, balance: 0 });
  assert.equal(await balance(0), 100);
  assert.equal(await balance(1), 0);
  const spent = (await db.query("select user_id, amount, kind, reason, ref from coin_ledger where kind = 'spend' order by id")).rows;
  assert.deepEqual(spent, [
    { user_id: users[0], amount: -500, kind: 'spend', reason: 'badge', ref: 'gold_eye' },
    { user_id: users[1], amount: -500, kind: 'spend', reason: 'badge', ref: 'gold_eye' },
  ]);
});

test('A second buy says already_owned and takes no coins', async () => {
  await give(0, 2000);
  await buyBadge(0);
  await refuses(buyBadge(0), /already_owned/);
  assert.equal(await balance(0), 1500);
  assert.equal(await ownedCount(), 1);
});

test('A double tap (two buys at the same moment) sells one badge and charges once', async () => {
  await give(0, 2000);
  const results = await Promise.allSettled([buyBadge(0), buyBadge(0), buyBadge(0)]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  for (const r of results.filter((x) => x.status === 'rejected')) assert.match(r.reason.message, /already_owned/);
  assert.equal(await balance(0), 1500);
  assert.equal(await ownedCount(), 1);
});

test('Not enough coins: nothing is sold and nothing is taken', async () => {
  await give(0, 499);
  await refuses(buyBadge(0), /not_enough_coins/);
  assert.equal(await balance(0), 499);
  assert.equal(await ownedCount(), 0);
  // The number was not used up: the next buyer still gets #1.
  await give(1, 500);
  assert.equal((await buyBadge(1)).number, 1);
});

test('A drop that is switched off, has not started, or does not exist is refused', async () => {
  await give(0, 2000);
  await db.query("update badge_drops set active = false where id = 'gold_eye'");
  await refuses(buyBadge(0), /not_for_sale/);
  assert.equal((await status(0)).active, false);
  await db.query("update badge_drops set active = true, starts_at = now() + interval '1 day' where id = 'gold_eye'");
  await refuses(buyBadge(0), /not_for_sale/);
  assert.equal((await status(0)).active, false);
  await refuses(buyBadge(0, 'no_such_badge'), /no_such_drop/);
  await refuses(as(0, 'select buy_badge(null, $1)', [users[0]]), /no_such_drop/);
  assert.equal(await balance(0), 2000);
  assert.equal(await ownedCount(), 0);
});

test('Only the logged-in account can buy, and only for itself', async () => {
  await give(0, 2000);
  await give(1, 2000);
  await refuses(as(0, "select buy_badge('gold_eye', $1)", [users[1]]), /login has changed/);
  await refuses(as(0, "select buy_badge('gold_eye', null)"), /login has changed/);
  await refuses(asUser(db, null, (tx) => tx.query("select buy_badge('gold_eye', $1)", [users[0]]), 'anon'), /permission denied/);
  assert.equal(await ownedCount(), 0);
  assert.equal(await balance(1), 2000);
});

test('A banned account cannot buy', async () => {
  await give(0, 2000);
  await db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [users[0]]);
  // The short word 'not_allowed', so the app shows its plain words instead of "That didn't work. Please try again."
  await assert.rejects(buyBadge(0), (error) => error.message === 'not_allowed' && error.code === 'P0001');
  assert.equal(await balance(0), 2000);
});

test('A drop of 3: the 4th buyer gets sold_out and is not charged', async () => {
  await smallDrop();
  for (let i = 0; i < 4; i++) await give(i, 50);
  assert.equal((await buyBadge(0, 'tiny')).number, 1);
  assert.equal((await buyBadge(1, 'tiny')).number, 2);
  assert.deepEqual(await buyBadge(2, 'tiny'), { drop_id: 'tiny', name: 'Tiny', number: 3, total: 3, balance: 40 });
  await refuses(buyBadge(3, 'tiny'), /sold_out/);
  assert.equal(await balance(3), 50);
  assert.equal(await ownedCount('tiny'), 3);
  const s = await status(3, 'tiny');
  assert.equal(s.sold, 3);
  assert.equal(s.left, 0);
});

test('After an owner deletes their account the number stays taken and is never sold again', async () => {
  await smallDrop();
  for (let i = 0; i < 5; i++) await give(i, 50);
  await buyBadge(0, 'tiny');
  await buyBadge(1, 'tiny');
  // #1 and #2 are sold. Both owners delete their accounts.
  await db.query('delete from auth.users where id = any($1::uuid[])', [[users[0], users[1]]]);
  const left = (await db.query("select number, user_id from badges_owned where drop_id = 'tiny' order by number")).rows;
  assert.deepEqual(left, [{ number: 1, user_id: null }, { number: 2, user_id: null }]);
  const s = await status(2, 'tiny');
  assert.equal(s.sold, 2, 'sold still counts the deleted accounts');
  assert.equal(s.left, 1);
  // The next buyer gets #3 – not #1 or #2 again – and then it is sold out at 3.
  assert.equal((await buyBadge(2, 'tiny')).number, 3);
  await refuses(buyBadge(3, 'tiny'), /sold_out/);
  await refuses(buyBadge(4, 'tiny'), /sold_out/);
  assert.equal(await balance(3), 50);
  assert.equal(await ownedCount('tiny'), 3);
  const numbers = (await db.query("select number from badges_owned where drop_id = 'tiny' order by number")).rows.map((r) => r.number);
  assert.deepEqual(numbers, [1, 2, 3]);
});

test('Changing the total after the first sale is refused; price and on/off can still change', async () => {
  await smallDrop();
  // Before any sale the total may still be corrected.
  await db.query("update badge_drops set total = 4 where id = 'tiny'");
  await db.query("update badge_drops set total = 3 where id = 'tiny'");
  await give(0, 50);
  await give(1, 50);
  await buyBadge(0, 'tiny');
  await refuses(db.query("update badge_drops set total = 5 where id = 'tiny'"), /can't be changed/);
  await refuses(db.query("update badge_drops set total = 1 where id = 'tiny'"), /can't be changed/);
  await refuses(db.query("update badge_drops set id = 'tiny2' where id = 'tiny'"), /can't be changed|foreign key/);
  await refuses(db.query("delete from badge_drops where id = 'tiny'"), /foreign key/);
  await db.query("update badge_drops set price_coins = 20, name = 'Tiny!' where id = 'tiny'");
  assert.deepEqual(await buyBadge(1, 'tiny'), { drop_id: 'tiny', name: 'Tiny!', number: 2, total: 3, balance: 30 });
  await db.query("update badge_drops set active = false where id = 'tiny'");
  assert.equal((await status(0, 'tiny')).mine, 1, 'a badge stays yours when the drop is switched off');
});

test('Not even the server can change, move or remove a sold badge, or add one above the total', async () => {
  await smallDrop();
  await give(0, 50);
  await buyBadge(0, 'tiny');
  await refuses(db.query('update badges_owned set number = 2'), /never changed/);
  await refuses(db.query('update badges_owned set user_id = $1', [users[1]]), /never changed/);
  await refuses(db.query('delete from badges_owned'), /never changed/);
  await refuses(db.query("insert into badges_owned(drop_id, number, user_id) values ('tiny', 4, $1)", [users[1]]), /sold_out/);
  await refuses(db.query("insert into badges_owned(drop_id, number, user_id) values ('tiny', 1, $1)", [users[1]]), /duplicate key/);
  await refuses(db.query("insert into badges_owned(drop_id, number, user_id) values ('tiny', 2, $1)", [users[0]]), /badges_owned_one_each/);
  await refuses(db.query("insert into badges_owned(drop_id, number, user_id) values ('tiny', 0, $1)", [users[1]]), /check/);
});

test('The app cannot write either table or call the server-only helpers', async () => {
  await give(0, 600);
  await buyBadge(0);
  await refuses(as(1, "insert into badges_owned(drop_id, number, user_id) values ('gold_eye', 7, $1)", [users[1]]), /permission denied/);
  await refuses(as(0, 'update badges_owned set number = 100'), /permission denied/);
  await refuses(as(0, 'delete from badges_owned'), /permission denied/);
  await refuses(as(0, "insert into badge_drops(id, name, total, price_coins) values ('free', 'Free', 5, 1)"), /permission denied/);
  await refuses(as(0, 'update badge_drops set price_coins = 1'), /permission denied/);
  await refuses(as(0, 'delete from badge_drops'), /permission denied/);
  await refuses(as(0, "select private.coin_spend($1, 1, 'badge', 'gold_eye')", [users[1]]), /permission denied/);
  // The app can't read who owns which badge straight from the table either – not even your own row. Badges
  // on profiles come from badges_of, which leaves out people you blocked or who blocked you.
  await refuses(as(1, 'select drop_id, number, user_id from badges_owned'), /permission denied/);
  await refuses(as(0, 'select number from badges_owned where user_id = $1', [users[0]]), /permission denied/);
  await refuses(as(1, 'select count(*) from badges_owned'), /permission denied/);
  assert.deepEqual(await badgesOf(1, [users[0]]), [{ user_id: users[0], drop_id: 'gold_eye', name: 'Gold Eye', number: 1, total: 100 }]);
  assert.equal((await status(0)).mine, 1);
  // The list of badges for sale can still be read.
  assert.equal((await as(1, 'select count(*)::int as n from badge_drops')).rows[0].n, 1);
  // Someone who isn't logged in can read nothing and ask nothing.
  const anon = (run) => asUser(db, null, run, 'anon');
  await refuses(anon((tx) => tx.query('select * from badges_owned')), /permission denied/);
  await refuses(anon((tx) => tx.query('select * from badge_drops')), /permission denied/);
  await refuses(anon((tx) => tx.query("select badge_drop_status('gold_eye')")), /permission denied/);
  await refuses(anon((tx) => tx.query('select badges_of($1::uuid[])', [[users[0]]])), /permission denied/);
});

test('badge_drop_status: what the store screen shows', async () => {
  await give(0, 500);
  await give(1, 500);
  assert.deepEqual(await status(0), {
    id: 'gold_eye', name: 'Gold Eye', total: 100, sold: 0, left: 100, price_coins: 500, active: true, mine: null,
  });
  await buyBadge(1);
  await buyBadge(0);
  assert.deepEqual(await status(0), {
    id: 'gold_eye', name: 'Gold Eye', total: 100, sold: 2, left: 98, price_coins: 500, active: true, mine: 2,
  });
  assert.equal((await status(1)).mine, 1);
  assert.equal((await status(2)).mine, null);
  assert.equal(await status(0, 'no_such_badge'), null);
});

test('badges_of: each person\'s badges, for profiles and lists', async () => {
  await smallDrop();
  await give(0, 600);
  await give(1, 600);
  await buyBadge(0);
  await buyBadge(1);
  await buyBadge(1, 'tiny');
  assert.deepEqual(await badgesOf(2, [users[1], users[0], users[1], users[3], null]), [
    { user_id: users[0], drop_id: 'gold_eye', name: 'Gold Eye', number: 1, total: 100 },
    { user_id: users[1], drop_id: 'gold_eye', name: 'Gold Eye', number: 2, total: 100 },
    { user_id: users[1], drop_id: 'tiny', name: 'Tiny', number: 1, total: 3 },
  ]);
  assert.deepEqual(await badgesOf(0, [users[0]]), [
    { user_id: users[0], drop_id: 'gold_eye', name: 'Gold Eye', number: 1, total: 100 },
  ], 'your own too');
  assert.deepEqual(await badgesOf(2, []), []);
  assert.deepEqual(await badgesOf(2, null), []);
  assert.deepEqual(await badgesOf(2, [users[3]]), []);
});

test('badges_of leaves out people you blocked and people who blocked you', async () => {
  await give(0, 500);
  await give(1, 500);
  await buyBadge(0);
  await buyBadge(1);
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[2], users[0]]);
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[1], users[3]]);
  assert.deepEqual((await badgesOf(2, [users[0], users[1]])).map((b) => b.user_id), [users[1]]);
  assert.deepEqual((await badgesOf(3, [users[0], users[1]])).map((b) => b.user_id), [users[0]]);
  assert.deepEqual((await badgesOf(0, [users[2], users[0]])).map((b) => b.user_id), [users[0]]);
});

test('badges_of looks at no more than the first 200 people', async () => {
  await give(0, 500);
  await buyBadge(0);
  const filler = Array.from({ length: 200 }, (_, i) => `99999999-9999-4999-8999-${String(i).padStart(12, '0')}`);
  assert.equal((await badgesOf(1, [users[0], ...filler])).length, 1, 'within the first 200');
  assert.equal((await badgesOf(1, [...filler, users[0]])).length, 0, 'number 201 is not looked at');
});

// Many people buying in the same instant.
//
// PGlite has ONE connection, so these Promise.all buys really run one after the other: this test proves the
// counting rules (no number twice, never more than the total, losers keep their coins), not the waiting.
// On real PostgreSQL, where buys do run side by side, the same result holds because of the row lock:
//   * buy_badge starts with `select … from badge_drops … for update`. Only one transaction can hold that
//     row's lock; every other buyer of the same drop waits there until the holder commits or rolls back.
//   * buy_badge is plpgsql under READ COMMITTED, so each statement after the lock takes a fresh snapshot.
//     The waiting buyer therefore counts badges_owned only AFTER the earlier sale is committed and sees it:
//     its number is one higher, or it gets sold_out. The primary key (drop_id, number) is the backstop: a
//     second insert of the same number fails, and the whole buy, coin row included, is rolled back.
//   * A double tap by one person is two buyers of the same drop, so it queues the same way; the second one
//     sees the first one's row and stops with already_owned before any coins move. The unique index on
//     (drop_id, user_id) is the backstop.
//   * No deadlock: every path takes the drop's row lock first and the buyer's coin lock (inside
//     private.coin_spend) second. Other coin spenders only ever take coin locks, never a drop lock after one.
//   * The owner changing `total` is an UPDATE of the same row, so it also waits for a running sale and is
//     then refused by the trigger.
test('Eight people buy a drop of 3 at the same moment: exactly #1, #2, #3 are sold, five keep their coins', async () => {
  await smallDrop();
  for (let i = 0; i < 8; i++) await give(i, 50);
  const results = await Promise.allSettled(users.map((_, i) => buyBadge(i, 'tiny')));
  const won = results.filter((r) => r.status === 'fulfilled').map((r) => r.value.number).sort();
  assert.deepEqual(won, [1, 2, 3]);
  for (const r of results.filter((x) => x.status === 'rejected')) assert.match(r.reason.message, /sold_out/);
  const rows = (await db.query("select number, user_id from badges_owned where drop_id = 'tiny' order by number")).rows;
  assert.deepEqual(rows.map((r) => r.number), [1, 2, 3]);
  assert.equal(new Set(rows.map((r) => r.user_id)).size, 3, 'three different owners');
  let paid = 0;
  for (let i = 0; i < 8; i++) {
    const coins = await balance(i);
    const owns = rows.some((r) => r.user_id === users[i]);
    assert.equal(coins, owns ? 40 : 50, 'only the owners paid, and only once');
    if (owns) paid++;
  }
  assert.equal(paid, 3);
  assert.equal((await db.query("select count(*)::int as n from coin_ledger where kind = 'spend' and ref = 'tiny'")).rows[0].n, 3);
});

test('A block cannot be got round by reading the badges table directly', async () => {
  await give(0, 600);
  await buyBadge(0);
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[0], users[1]]);
  // The function hides the badge from the blocked person …
  assert.deepEqual(await badgesOf(1, [users[0]]), []);
  // … and the table itself gives nothing away: no rows, no counts, no "is this number taken".
  await refuses(as(1, 'select * from badges_owned'), /permission denied/);
  await refuses(as(1, "select 1 from badges_owned where drop_id = 'gold_eye' and number = 1"), /permission denied/);
  // No rule is left on the table that would let the app's login read it, and it holds no right to.
  const rules = (await db.query("select count(*)::int as n from pg_policies where schemaname = 'public' and tablename = 'badges_owned'")).rows[0].n;
  assert.equal(rules, 0);
  for (const role of ['anon', 'authenticated']) {
    const rights = (await db.query(
      "select privilege_type from information_schema.role_table_grants where table_schema = 'public' and table_name = 'badges_owned' and grantee = $1", [role])).rows;
    assert.deepEqual(rights, [], `${role} holds rights on badges_owned`);
  }
});
