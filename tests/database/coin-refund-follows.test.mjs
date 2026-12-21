// Gold coins 🪙 – a refund follows the coins that were given away (20270223000000_coin_refund_follows.sql).
// Someone buys coins, sends them to friends, then gets their money back from Apple: the missing coins are taken
// back from the people they were sent to (and passed on to), up to 5 steps.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite). Invented users only.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { asUser, createLocalDatabase, friend, seedUsers } from './local-db.mjs';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  // The private record has no link to accounts (on purpose), so it is emptied here by hand.
  await db.exec(`truncate auth.users cascade; truncate net.sent restart identity;
    truncate private.coin_purchase_records, private.coin_gift_records, private.coin_gift_undos, private.coin_deleted_balances;`);
  users = await seedUsers(db, 8);
});

let giftNo = 0;
const gift = () => `bbbbbbbb-bbbb-4bbb-8bbb-${String(++giftNo).padStart(12, '0')}`;
// Every test uses its own transaction ids (Apple's are never used twice).
let txNo = 0;
const newTx = () => `tx-follow-${++txNo}`;
const as = (i, sql, args = []) => asUser(db, users[i], (tx) => tx.query(sql, args));
const balance = async (i) => Number((await db.query('select private.coin_balance($1) as n', [users[i]])).rows[0].n);
const balances = async (...people) => Promise.all(people.map(balance));
const buy = async (i, product, tx, pretend = false) =>
  (await db.query('select coin_purchase($1, $2, $3, $4) as r', [users[i], product, tx, pretend])).rows[0].r;
const refund = async (tx, product) => (await db.query('select coin_refund($1, $2) as r', [product, tx])).rows[0].r;
const spend = (i, coins) => db.query("select private.coin_spend($1, $2, 'test')", [users[i], coins]);
const send = async (from, to, coins) => {
  await friend(db, users[from], users[to]);
  return (await as(from, 'select send_coins($1, $2, $3, $4) as r', [users[to], coins, gift(), users[from]])).rows[0].r;
};
const remove = (i) => db.query('delete from auth.users where id = $1', [users[i]]);
const total = async () => Number((await db.query('select coalesce(sum(amount), 0)::int as n from coin_ledger')).rows[0].n);
// The undone-gift rows, as [person, amount, other person] with people as their number (null = deleted).
const undone = async () => (await db.query("select user_id, amount, other_user, ref, reason from coin_ledger where kind = 'gift_undone' order by id")).rows
  .map((r) => [users.indexOf(r.user_id), r.amount, r.other_user ? users.indexOf(r.other_user) : null]);

test('Buy, send it all to a friend, refund: the friend gives the coins back and both end at zero', async () => {
  const tx = newTx();
  assert.equal(await buy(0, 'glimpse_coins_550', tx), 'added');
  await send(0, 1, 550);
  assert.deepEqual(await balances(0, 1), [0, 550]);

  assert.equal(await refund(tx, 'glimpse_coins_550'), 'refunded');
  assert.deepEqual(await balances(0, 1), [0, 0]);
  assert.deepEqual(await undone(), [[1, -550, 0], [0, 550, 1]]);
  // Linked to the refund, with a reason the app turns into plain words.
  const rows = (await db.query("select ref, reason, sandbox from coin_ledger where kind = 'gift_undone'")).rows;
  assert.deepEqual(rows, [{ ref: `${tx}/1`, reason: 'refunded', sandbox: false }, { ref: `${tx}/1`, reason: 'refunded', sandbox: false }]);
  // Only the refund row really takes coins away: everything else just moved.
  assert.equal(await total(), 0);
  // The friend sees it in their own history.
  const theirs = (await as(1, 'select coin_history() as r')).rows[0].r;
  assert.deepEqual(theirs.map((r) => [r.kind, r.amount, r.reason, r.other_user]), [
    ['gift_undone', -550, 'refunded', users[0]],
    ['gift_received', 550, 'gift', users[0]],
  ]);
});

test('Partial: the buyer still has some coins – only the missing part is taken back, newest gift first', async () => {
  const tx = newTx();
  await buy(0, 'glimpse_coins_100', newTx());
  await buy(0, 'glimpse_coins_550', tx);
  await send(0, 1, 300); // older gift
  await send(0, 2, 200); // newer gift
  assert.equal(await balance(0), 150);
  // Refund of 550: the buyer covers 150 themselves, 400 is missing.
  assert.equal(await refund(tx, 'glimpse_coins_550'), 'refunded');
  // The newest gift first (all 200), then 200 of the older gift of 300.
  assert.deepEqual(await balances(0, 1, 2), [0, 100, 0]);
  assert.deepEqual(await undone(), [[2, -200, 0], [0, 200, 2], [1, -200, 0], [0, 200, 1]]);
});

test('The buyer still has all the coins: nobody else is touched', async () => {
  const tx = newTx();
  await buy(0, 'glimpse_coins_3000', newTx());
  await buy(0, 'glimpse_coins_550', tx);
  await send(0, 1, 500);
  assert.equal(await refund(tx, 'glimpse_coins_550'), 'refunded');
  assert.deepEqual(await balances(0, 1), [2500, 500]);
  assert.deepEqual(await undone(), []);
});

test('A chain of 3: coins passed on are followed to whoever has them now', async () => {
  const tx = newTx();
  await buy(0, 'glimpse_coins_550', tx);
  await send(0, 1, 550);
  await send(1, 2, 550);
  await send(2, 3, 550);
  assert.equal(await refund(tx, 'glimpse_coins_550'), 'refunded');
  assert.deepEqual(await balances(0, 1, 2, 3), [0, 0, 0, 0]);
  // Each gift goes backwards, from the far end to the buyer.
  assert.deepEqual(await undone(), [[3, -550, 2], [2, 550, 3], [2, -550, 1], [1, 550, 2], [1, -550, 0], [0, 550, 1]]);
  assert.equal(await total(), 0);
});

test('Coins are followed 5 steps at most; the person at step 5 goes below zero', async () => {
  const tx = newTx();
  await buy(0, 'glimpse_coins_100', tx);
  // 0 → 1 → 2 → 3 → 4 → 5 → 6: person 6 is 6 steps away.
  for (let i = 0; i < 6; i++) await send(i, i + 1, 100);
  assert.equal(await refund(tx, 'glimpse_coins_100'), 'refunded');
  assert.deepEqual(await balances(0, 1, 2, 3, 4, 5, 6), [0, 0, 0, 0, 0, -100, 100]);
  await assert.rejects(as(5, 'select send_coins($1, 1, $2, $3)', [users[6], gift(), users[5]]), /not_enough_coins/);
});

test('A friend who already SPENT the coins goes below zero and can\'t send or spend', async () => {
  const tx = newTx();
  await buy(0, 'glimpse_coins_550', tx);
  await send(0, 1, 550);
  await spend(1, 500);
  assert.equal(await refund(tx, 'glimpse_coins_550'), 'refunded');
  assert.deepEqual(await balances(0, 1), [0, -500]);
  await friend(db, users[1], users[2]);
  await assert.rejects(as(1, 'select send_coins($1, 1, $2, $3)', [users[2], gift(), users[1]]), /not_enough_coins/);
  await assert.rejects(spend(1, 1), /not_enough_coins/);
});

test('Gifts made BEFORE the purchase are never touched', async () => {
  const before = newTx();
  const tx = newTx();
  await buy(0, 'glimpse_coins_100', before);
  await send(0, 1, 100); // before the purchase
  await buy(0, 'glimpse_coins_550', tx);
  await spend(0, 550);
  assert.equal(await refund(tx, 'glimpse_coins_550'), 'refunded');
  assert.deepEqual(await balances(0, 1), [-550, 100]);
  assert.deepEqual(await undone(), []);
  // A friend's gift passed on BEFORE they got the buyer's coins is not followed either.
  const tx2 = newTx();
  await buy(2, 'glimpse_coins_100', newTx());
  await send(2, 3, 100); // 2 gives their own coins to 3 first
  await buy(4, 'glimpse_coins_100', tx2);
  await send(4, 2, 100); // then 4 sends the bought coins to 2, who spends them
  await spend(2, 100);
  assert.equal(await refund(tx2, 'glimpse_coins_100'), 'refunded');
  assert.deepEqual(await balances(2, 3, 4), [-100, 100, 0]);
});

test('The same refund twice, or twice at once: the coins are taken back only once', async () => {
  const tx = newTx();
  await buy(0, 'glimpse_coins_550', tx);
  await send(0, 1, 300);
  await send(1, 2, 300);
  assert.equal(await refund(tx, 'glimpse_coins_550'), 'refunded');
  assert.equal(await refund(tx, 'glimpse_coins_550'), 'already');
  assert.deepEqual(await balances(0, 1, 2), [0, 0, 0]);
  assert.equal((await db.query("select count(*)::int as n from coin_ledger where kind = 'gift_undone'")).rows[0].n, 4);

  const tx2 = newTx();
  await buy(3, 'glimpse_coins_550', tx2);
  await send(3, 4, 550);
  const answers = await Promise.all([refund(tx2, 'glimpse_coins_550'), refund(tx2, 'glimpse_coins_550')]);
  assert.deepEqual(answers.sort(), ['already', 'refunded']);
  assert.deepEqual(await balances(3, 4), [0, 0]);
  // Writing the same undone gift twice is refused by the database itself.
  await assert.rejects(
    db.query("insert into coin_ledger(user_id, amount, kind, reason, other_user, ref) values ($1, -1, 'gift_undone', 'refunded', $2, $3)", [users[4], users[3], `${tx2}/1`]),
    /coin_ledger_one_gift_undone/,
  );
});

test('A buyer who deleted their account: the refund still takes the coins back from the friends', async () => {
  const tx = newTx();
  await buy(0, 'glimpse_coins_550', tx);
  await send(0, 1, 300);
  await send(1, 2, 300);
  await send(0, 3, 200);
  await remove(0);
  assert.equal(await refund(tx, 'glimpse_coins_550'), 'refunded');
  assert.deepEqual(await balances(1, 2, 3), [0, 0, 0]);
  // The rows of people still here; the deleted buyer has no rows and shows as nobody.
  assert.deepEqual(await undone(), [[3, -200, null], [2, -300, 1], [1, 300, 2], [1, -300, null]]);
  assert.equal(await refund(tx, 'glimpse_coins_550'), 'already');
  assert.deepEqual(await balances(1, 2, 3), [0, 0, 0]);
});

test('A friend who deleted their account: nothing to take there, no error – what they passed on is followed', async () => {
  const tx = newTx();
  await buy(0, 'glimpse_coins_550', tx);
  await send(0, 1, 550);
  await remove(1);
  assert.equal(await refund(tx, 'glimpse_coins_550'), 'refunded');
  assert.equal(await balance(0), -550);
  assert.deepEqual(await undone(), []);

  // Someone who passed the coins on before deleting their account.
  const tx2 = newTx();
  await buy(2, 'glimpse_coins_550', tx2);
  await send(2, 3, 550);
  await send(3, 4, 200);
  await remove(3);
  assert.equal(await refund(tx2, 'glimpse_coins_550'), 'refunded');
  assert.deepEqual(await balances(2, 4), [-350, 0]);
  assert.deepEqual(await undone(), [[4, -200, null], [2, 200, null]]);
});

test('A friend in the middle who deleted their account while still holding the coins: nobody they later paid with their OWN coins loses anything', async () => {
  // A buys 100 and sends them to B. B buys 1200 of their own and sends 500 to E. B still has 800 – A's 100 among them.
  const tx = newTx();
  await buy(0, 'glimpse_coins_100', tx);
  await send(0, 1, 100);
  await buy(1, 'glimpse_coins_1200', newTx());
  await send(1, 4, 500);
  assert.equal(await balance(1), 800);
  await remove(1);
  // What B could still send is kept in the private record (app users can't read it).
  assert.deepEqual((await db.query('select coins from private.coin_deleted_balances where user_id = $1', [users[1]])).rows, [{ coins: 800 }]);
  assert.equal(await refund(tx, 'glimpse_coins_100'), 'refunded');
  // E only ever got B's own coins: E keeps all 500. A's coins went with B's account, so nothing comes back for them.
  assert.equal(await balance(4), 500);
  assert.equal(await balance(0), -100);
  assert.deepEqual(await undone(), []);
  // The kept coins are used up by what they covered, so they can't cover the same coins twice.
  assert.deepEqual((await db.query('select coins from private.coin_deleted_balances where user_id = $1', [users[1]])).rows, [{ coins: 700 }]);
});

test('Kept coins of a deleted account cover each refund only once; what is still missing is followed as before', async () => {
  // A buys 550 twice and sends 300 + 300 to B. B passes 500 on to E and deletes the account with 100 left.
  const tx1 = newTx();
  const tx2 = newTx();
  await buy(0, 'glimpse_coins_550', tx1);
  await buy(0, 'glimpse_coins_550', tx2);
  await send(0, 1, 300);
  await send(0, 1, 300);
  await send(1, 4, 500);
  await remove(1);
  assert.equal(await balance(0), 500);
  // First refund: A covers 500 of 550 themselves; 50 is missing. B's 100 left over cover it: E untouched.
  assert.equal(await refund(tx2, 'glimpse_coins_550'), 'refunded');
  assert.deepEqual(await balances(0, 4), [-50, 500]);
  // Second refund: all 550 missing. B's last 50 cover 50 of the newest gift (300); the other 250 of it and 250
  // of the older gift were passed on to E, so E gives back 500.
  assert.equal(await refund(tx1, 'glimpse_coins_550'), 'refunded');
  assert.deepEqual(await balances(0, 4), [-100, 0]);
});

test('Accounts that were never sent coins leave nothing in the private record when deleted', async () => {
  await buy(0, 'glimpse_coins_550', newTx());
  await remove(0);
  assert.equal((await db.query('select count(*)::int as n from private.coin_deleted_balances')).rows[0].n, 0);
});

test('A refund of a test purchase takes coins from the buyer only (test coins are never sent)', async () => {
  const tx = newTx();
  assert.equal(await buy(0, 'glimpse_coins_3000', tx, true), 'added');
  await buy(0, 'glimpse_coins_550', newTx());
  await send(0, 1, 550); // real coins: test coins can't be sent
  await spend(0, 3000);
  assert.equal(await refund(tx, 'glimpse_coins_3000'), 'refunded');
  assert.deepEqual(await balances(0, 1), [-3000, 550]);
  assert.deepEqual(await undone(), []);
});

test('Free test coins never pay for a real refund: the buyer\'s test coins don\'t stop the gift being taken back', async () => {
  // The buyer has 3000 free test coins (TestFlight), then buys 550 real coins and sends all 550 to a friend.
  assert.equal(await buy(0, 'glimpse_coins_3000', newTx(), true), 'added');
  const tx = newTx();
  await buy(0, 'glimpse_coins_550', tx);
  await send(0, 1, 550);
  assert.deepEqual(await balances(0, 1), [3000, 550]);
  assert.equal(await refund(tx, 'glimpse_coins_550'), 'refunded');
  // The real coins come back from the friend; the buyer keeps only the test coins.
  assert.deepEqual(await balances(0, 1), [3000, 0]);
  assert.deepEqual(await undone(), [[1, -550, 0], [0, 550, 1]]);
  // And the friend has nothing left to send on.
  await friend(db, users[1], users[2]);
  await assert.rejects(as(1, 'select send_coins($1, $2, $3, $4)', [users[2], 550, gift(), users[1]]), /not_enough_coins/);
});

test('Free test coins never pay for a real refund: a friend in the middle with test coins, who passed the real ones on', async () => {
  // The friend in the middle has 3000 free test coins.
  assert.equal(await buy(1, 'glimpse_coins_3000', newTx(), true), 'added');
  const tx = newTx();
  await buy(0, 'glimpse_coins_550', tx);
  await send(0, 1, 550);
  await send(1, 2, 550);
  assert.deepEqual(await balances(0, 1, 2), [0, 3000, 550]);
  assert.equal(await refund(tx, 'glimpse_coins_550'), 'refunded');
  // The middle friend's test coins don't count: the coins are followed to whoever has the real ones.
  assert.deepEqual(await balances(0, 1, 2), [0, 3000, 0]);
});

// ---------------------------------------------------------------------------
// The rich list
// ---------------------------------------------------------------------------
const adult = (i) => db.query('insert into age_checks(user_id, birthday, blocked) values ($1, (current_date - interval \'30 years\')::date, false)', [users[i]]);
const top = async (i, offset = 0) =>
  (await as(i, "select rich_list('everyone', null, $1) as r", [offset])).rows[0].r.top.map((r) => [users.indexOf(r.user_id), r.rank, r.given]);

test('Rich list: an undone gift stops counting, for the buyer and for whoever passed it on', async () => {
  for (const i of [0, 1, 2, 3]) await adult(i);
  const tx = newTx();
  await buy(0, 'glimpse_coins_1200', newTx());
  await buy(0, 'glimpse_coins_550', tx);
  await send(0, 1, 1500);
  await send(1, 2, 1500);
  // 1 only passed the coins on, so 1 scores nothing.
  assert.deepEqual(await top(3), [[0, 1, 1500]]);
  // The refund: 0 still has 250, so 300 is missing. It comes back from 2, through 1.
  assert.equal(await refund(tx, 'glimpse_coins_550'), 'refunded');
  assert.deepEqual(await balances(0, 1, 2), [0, 0, 1200]);
  assert.deepEqual(await top(3), [[0, 1, 1200]]);
  // Fully undone: off the board.
  const tx2 = newTx();
  await buy(3, 'glimpse_coins_100', tx2);
  await send(3, 2, 100);
  assert.deepEqual(await top(3), [[0, 1, 1200], [3, 2, 100]]);
  assert.equal(await refund(tx2, 'glimpse_coins_100'), 'refunded');
  assert.deepEqual(await top(3), [[0, 1, 1200]]);
});

// The 5 minutes after Monday 00:00 UTC, last week isn't saved yet (by design).
const WEEK = 7 * 24 * 3600 * 1000;
const now = new Date();
const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - ((now.getUTCDay() + 6) % 7)));
const lastWeek = (seconds) => new Date(monday.getTime() - WEEK + seconds * 1000).toISOString();
const lastWeekIsSaved = Date.now() >= monday.getTime() + 5 * 60 * 1000;

test('Rich list: a refund after last week was saved still takes the undone gift off last week\'s board', { skip: !lastWeekIsSaved }, async () => {
  for (const i of [0, 1, 2]) await adult(i);
  await db.exec('truncate private.rich_list_weeks cascade');
  const tx = newTx();
  // Bought and given away last week (written straight into the history with last week's time).
  await db.query("insert into coin_ledger(user_id, amount, kind, reason, ref, created_at) values ($1, 550, 'purchase', 'glimpse_coins_550', $2, $3)", [users[0], tx, lastWeek(10)]);
  for (const [from, to, coins, at, ref] of [[0, 1, 550, 60, gift()], [2, 1, 100, 70, gift()]]) {
    await db.query("insert into coin_ledger(user_id, amount, kind, reason, other_user, ref, created_at) values ($1, $2, 'gift_sent', 'gift', $3, $4, $5)", [users[from], -coins, users[to], ref, lastWeek(at)]);
    await db.query("insert into coin_ledger(user_id, amount, kind, reason, other_user, ref, created_at) values ($1, $2, 'gift_received', 'gift', $3, $4, $5)", [users[to], coins, users[from], ref, lastWeek(at)]);
  }
  await db.query("insert into coin_ledger(user_id, amount, kind) values ($1, 100, 'reward')", [users[2]]);
  assert.deepEqual(await top(0, -1), [[0, 1, 550], [2, 2, 100]]);
  assert.equal((await db.query('select count(*)::int as n from private.rich_list_weeks')).rows[0].n, 1, 'last week is saved');
  assert.equal(await refund(tx, 'glimpse_coins_550'), 'refunded');
  assert.deepEqual(await balances(0, 1), [0, 100]);
  assert.deepEqual(await top(0, -1), [[2, 1, 100]]);
  assert.deepEqual((await as(0, 'select rich_badges($1::uuid[]) as r', [users])).rows[0].r, [{ user_id: users[2], rank: 1, given: 100 }]);
});

// ---------------------------------------------------------------------------
// The private record
// ---------------------------------------------------------------------------
test('The private record: app users can\'t read it, and rows older than 180 days are tidied away every night', async () => {
  for (const table of ['coin_purchase_records', 'coin_gift_records', 'coin_gift_undos', 'coin_deleted_balances']) {
    await assert.rejects(as(0, `select * from private.${table}`), /permission denied/);
  }
  await assert.rejects(as(0, 'select private.coin_records_tidy()'), /permission denied/);
  await assert.rejects(as(0, 'select private.coin_take_back($1, true, 1, 0, 1, $2)', [users[0], 'x']), /permission denied/);

  const tx = newTx();
  await buy(0, 'glimpse_coins_550', tx);
  await send(0, 1, 550);
  assert.equal(await refund(tx, 'glimpse_coins_550'), 'refunded');
  const count = async (table, where = '') =>
    (await db.query(`select count(*)::int as n from private.${table} ${where}`)).rows[0].n;
  const mine = (column) => `where ${column} = '${users[0]}'`;
  assert.deepEqual([await count('coin_purchase_records', mine('buyer')), await count('coin_gift_records', mine('sender')), await count('coin_gift_undos', mine('given_to'))], [1, 1, 1]);
  // Deleting the account keeps the record (that is its whole point) …
  await remove(0);
  assert.deepEqual([await count('coin_purchase_records', mine('buyer')), await count('coin_gift_records', mine('sender'))], [1, 1]);
  // … for 180 days.
  await db.query("update private.coin_purchase_records set bought_at = now() - interval '181 days' where buyer = $1", [users[0]]);
  await db.query("update private.coin_gift_records set sent_at = now() - interval '181 days' where sender = $1", [users[0]]);
  await db.query("update private.coin_gift_undos set undone_at = now() - interval '181 days' where given_to = $1", [users[0]]);
  await db.query("insert into private.coin_purchase_records(transaction_id, buyer, product, coins, ledger_id, bought_at) values ('tx-follow-recent', $1, 'glimpse_coins_100', 100, 1, now() - interval '179 days')", [users[2]]);
  await db.query('select private.public_chat_tidy()');
  assert.deepEqual([await count('coin_purchase_records', mine('buyer')), await count('coin_gift_records', mine('sender')), await count('coin_gift_undos', mine('given_to'))], [0, 0, 0]);
  assert.equal(await count('coin_purchase_records', "where transaction_id = 'tx-follow-recent'"), 1);
  // The coins kept for a deleted account go after 180 days too.
  await db.query("insert into private.coin_deleted_balances(user_id, coins, deleted_at) values ($1, 5, now() - interval '181 days'), ($2, 5, now() - interval '179 days')", [users[3], users[4]]);
  await db.query('select private.public_chat_tidy()');
  assert.deepEqual((await db.query('select user_id from private.coin_deleted_balances')).rows.map((r) => users.indexOf(r.user_id)), [4]);
});

test('Undone gifts keep the history\'s rules: an app user can\'t write or change them', async () => {
  const tx = newTx();
  await buy(0, 'glimpse_coins_550', tx);
  await send(0, 1, 550);
  await refund(tx, 'glimpse_coins_550');
  await assert.rejects(as(1, "insert into coin_ledger(user_id, amount, kind) values ($1, 550, 'gift_undone')", [users[1]]), /permission denied/);
  await assert.rejects(db.query("update coin_ledger set amount = 1 where kind = 'gift_undone'"), /never changed/);
  // Other rows still can't name another person.
  await assert.rejects(db.query("insert into coin_ledger(user_id, amount, kind, other_user) values ($1, 5, 'reward', $2)", [users[0], users[1]]), /coin_ledger_gift_person/);
  await assert.rejects(db.query("insert into coin_ledger(user_id, amount, kind) values ($1, 5, 'gift_redone')", [users[0]]), /coin_ledger_kind_check/);
});
