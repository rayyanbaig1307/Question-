// Gold coins 🪙, "Who viewed you" (20270219000000_coin_profile_views.sql): pay coins to see the names of the
// people who viewed your profile for a week.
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
  await db.exec("update coin_settings set value = 50 where key = 'who_viewed_price'; update coin_settings set value = 7 where key = 'who_viewed_days';");
  users = await seedUsers(db, 6);
  // Users 1, 2 and 3 view user 0's profile; user 1 twice, and last.
  for (const i of [1, 2, 3]) await as(i, 'select record_profile_view($1)', [users[0]]);
  await db.query("update private.profile_views set viewed_at = viewed_at - interval '2 hours'");
  await as(1, 'select record_profile_view($1)', [users[0]]);
});

const OWNER = 0;
const DAY = 24 * 60 * 60 * 1000;
const as = (i, sql, args = []) => asUser(db, users[i], (tx) => tx.query(sql, args));
const balance = async (i = OWNER) => Number((await as(i, 'select my_coins() as n')).rows[0].n);
const giveCoins = (i, coins) =>
  db.query("insert into coin_ledger(user_id, amount, kind, reason) values ($1, $2, 'adjust', 'test')", [users[i], coins]);
const givePlus = (i) => db.query("insert into plus_members(user_id, expires_at) values ($1, now() + interval '30 days')", [users[i]]);
const views = async (i = OWNER) => (await as(i, 'select my_profile_views() as v')).rows[0].v;
const unlock = async (i = OWNER, expected = users[i]) =>
  (await as(i, 'select unlock_profile_views($1) as r', [expected])).rows[0].r;
const spends = async (i = OWNER) =>
  (await db.query("select amount, kind, reason from coin_ledger where user_id = $1 and kind = 'spend' order by id", [users[i]])).rows;
const unlockRows = async () => (await db.query('select user_id, unlocked_until from private.profile_view_unlocks')).rows;
const setting = (key, value) => db.query('update coin_settings set value = $2 where key = $1', [key, value]);
const refuses = (promise, pattern) => assert.rejects(promise, pattern);
const daysFromNow = (time) => (new Date(time).getTime() - Date.now()) / DAY;

test('The two settings are there, with plain notes', async () => {
  const { rows } = await as(0, "select key, value, note from coin_settings where key like 'who_viewed_%' order by key");
  assert.deepEqual(rows.map((r) => [r.key, r.value]), [['who_viewed_days', 7], ['who_viewed_price', 50]]);
  for (const row of rows) assert.ok(row.note.length > 10);
});

test('Without an unlock nothing old has changed: counts, clues, no names – plus the price for the button', async () => {
  const answer = await views();
  assert.deepEqual(Object.keys(answer).sort(),
    ['hints', 'people', 'plus', 'sharing', 'unlock_price', 'unlocked', 'unlocked_until', 'viewers', 'visits']);
  assert.deepEqual(
    { sharing: answer.sharing, plus: answer.plus, people: answer.people, visits: answer.visits, viewers: answer.viewers },
    { sharing: true, plus: false, people: 3, visits: 4, viewers: [] },
  );
  assert.equal(answer.hints.length, 3);
  for (const hint of answer.hints) {
    assert.ok(['letter', 'friend', 'count', 'someone'].includes(hint.kind));
    assert.equal(typeof hint.last_viewed_at, 'string');
  }
  assert.deepEqual({ unlocked: answer.unlocked, until: answer.unlocked_until, price: answer.unlock_price },
    { unlocked: false, until: null, price: 50 });
  const sent = JSON.stringify(answer);
  for (const i of [1, 2, 3]) assert.ok(!sent.includes(users[i]), 'no viewer id');
});

test('Paying 50 coins shows the same list a Peekaboo+ member gets, for 7 days', async () => {
  await giveCoins(OWNER, 120);
  const paid = await unlock();
  assert.equal(paid.charged, true);
  assert.equal(paid.balance, 70);
  assert.ok(Math.abs(daysFromNow(paid.unlocked_until) - 7) < 0.01);
  assert.equal(await balance(), 70);
  assert.deepEqual(await spends(), [{ amount: -50, kind: 'spend', reason: 'who_viewed' }]);

  const withCoins = await views();
  assert.equal(withCoins.plus, false, '"plus" still means Peekaboo+ only');
  assert.equal(withCoins.unlocked, true);
  assert.equal(new Date(withCoins.unlocked_until).getTime(), new Date(paid.unlocked_until).getTime());
  assert.equal(withCoins.unlock_price, 50);
  assert.deepEqual(withCoins.hints, [], 'names, so no clues');
  assert.deepEqual({ people: withCoins.people, visits: withCoins.visits }, { people: 3, visits: 4 });
  assert.equal(withCoins.viewers[0].viewer_id, users[1], 'newest first');
  assert.equal(withCoins.viewers[0].visits, 2);

  // The very same list a Peekaboo+ member would get.
  await db.query('delete from private.profile_view_unlocks');
  await givePlus(OWNER);
  const withPlus = await views();
  assert.equal(withPlus.plus, true);
  assert.equal(withPlus.unlocked, false);
  assert.deepEqual(withCoins.viewers, withPlus.viewers);

  // Nobody else's names opened.
  assert.deepEqual((await views(1)).unlocked, false);
});

test('A second tap while the names are unlocked charges nothing and keeps the same end time', async () => {
  await giveCoins(OWNER, 200);
  const first = await unlock();
  const second = await unlock();
  const third = await unlock();
  assert.equal(second.charged, false);
  assert.equal(third.charged, false);
  assert.equal(second.balance, 150);
  assert.equal(second.unlocked_until, first.unlocked_until);
  assert.equal(third.unlocked_until, first.unlocked_until);
  assert.equal((await spends()).length, 1);
  assert.equal((await unlockRows()).length, 1);
});

test('Two taps at the very same moment charge once', async () => {
  await giveCoins(OWNER, 200);
  const [a, b] = await Promise.all([unlock(), unlock()]);
  assert.deepEqual([a.charged, b.charged].sort(), [false, true]);
  assert.equal(a.unlocked_until, b.unlocked_until);
  assert.equal(await balance(), 150);
  assert.equal((await spends()).length, 1);
});

test('When the time is up the names hide again, and paying again works', async () => {
  await giveCoins(OWNER, 120);
  await unlock();
  await db.query("update private.profile_view_unlocks set unlocked_until = now() - interval '1 minute'");

  const over = await views();
  assert.deepEqual({ unlocked: over.unlocked, until: over.unlocked_until, viewers: over.viewers },
    { unlocked: false, until: null, viewers: [] });
  assert.equal(over.hints.length, 3, 'back to clues');

  const again = await unlock();
  assert.equal(again.charged, true);
  assert.equal(again.balance, 20);
  assert.ok(Math.abs(daysFromNow(again.unlocked_until) - 7) < 0.01);
  assert.equal((await spends()).length, 2);
  assert.equal((await unlockRows()).length, 1, 'still one row for this person');
  assert.equal((await views()).viewers.length, 3);

  // Run out again with only 20 coins left: refused.
  await db.query("update private.profile_view_unlocks set unlocked_until = now() - interval '1 minute'");
  await refuses(unlock(), /not_enough_coins/);
});

test('Not enough coins: refused, nothing taken, nothing unlocked', async () => {
  await giveCoins(OWNER, 49);
  await refuses(unlock(), /not_enough_coins/);
  assert.equal(await balance(), 49);
  assert.deepEqual(await spends(), []);
  assert.deepEqual(await unlockRows(), []);
  const answer = await views();
  assert.equal(answer.unlocked, false);
  assert.deepEqual(answer.viewers, []);
  // No coins at all.
  await refuses(unlock(1), /not_enough_coins/);
});

test('A Peekaboo+ member is never charged', async () => {
  await giveCoins(OWNER, 100);
  await givePlus(OWNER);
  const answer = await unlock();
  assert.deepEqual(answer, { unlocked_until: null, balance: 100, charged: false });
  assert.deepEqual(await spends(), []);
  assert.deepEqual(await unlockRows(), []);
  const seen = await views();
  assert.deepEqual({ plus: seen.plus, unlocked: seen.unlocked, people: seen.viewers.length }, { plus: true, unlocked: false, people: 3 });
  // A Peekaboo+ member with no coins isn't refused either.
  await givePlus(1);
  assert.equal((await unlock(1)).charged, false);
});

test('A banned account is refused with the short word not_allowed and is not charged', async () => {
  await giveCoins(OWNER, 100);
  await db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [users[OWNER]]);
  // The short word, so the app shows its plain words ("Coins aren't available on your account right now.").
  await assert.rejects(unlock(), (error) => error.message === 'not_allowed' && error.code === 'P0001');
  assert.equal(await balance(), 100);
  assert.deepEqual(await unlockRows(), []);
});

test('"Show me in Profile views" off: refused and not charged; an unlock paid for earlier shows nothing while it is off', async () => {
  await giveCoins(OWNER, 100);
  await as(OWNER, 'select set_show_in_profile_views(false)');
  await refuses(unlock(), /sharing_off/);
  assert.equal(await balance(), 100);
  assert.deepEqual(await unlockRows(), []);

  await as(OWNER, 'select set_show_in_profile_views(true)');
  await unlock();
  await as(OWNER, 'select set_show_in_profile_views(false)');
  const off = await views();
  assert.deepEqual(
    { sharing: off.sharing, plus: off.plus, people: off.people, visits: off.visits, viewers: off.viewers, hints: off.hints },
    { sharing: false, plus: false, people: 0, visits: 0, viewers: [], hints: [] },
  );
  assert.equal(off.unlock_price, 50);
  // A viewer who switches it off disappears from a paid list too, and so does a blocked one.
  await as(OWNER, 'select set_show_in_profile_views(true)');
  await as(2, 'select set_show_in_profile_views(false)');
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[3], users[OWNER]]);
  assert.deepEqual((await views()).viewers.map((v) => v.viewer_id), [users[1]]);
});

test('Changing the price or the days in the settings changes what is charged and for how long', async () => {
  await setting('who_viewed_price', 30);
  await setting('who_viewed_days', 2);
  await giveCoins(OWNER, 100);
  assert.equal((await views()).unlock_price, 30);
  const paid = await unlock();
  assert.equal(paid.balance, 70);
  assert.ok(Math.abs(daysFromNow(paid.unlocked_until) - 2) < 0.01);
  assert.deepEqual((await spends()).map((s) => s.amount), [-30]);

  // A price of 0 = free for now: unlocked, nothing taken.
  await setting('who_viewed_price', 0);
  const free = await unlock(1);
  assert.equal(free.charged, false);
  assert.equal(free.balance, 0);
  assert.equal((await views(1)).unlocked, true);

  // 0 days would sell nothing: refused before any coins are taken.
  await setting('who_viewed_price', 50);
  await setting('who_viewed_days', 0);
  await giveCoins(2, 100);
  await refuses(unlock(2), /who_viewed_days/);
  assert.equal(await balance(2), 100);

  // A missing price stops the sale, but the screen still loads.
  await db.query("delete from coin_settings where key = 'who_viewed_price'");
  await setting('who_viewed_days', 7);
  await refuses(unlock(2), /is missing/);
  assert.equal(await balance(2), 100);
  assert.equal((await views(2)).unlock_price, null);
  await db.query("insert into coin_settings(key, value, note) values ('who_viewed_price', 50, 'test')");
});

test('Only for the account the screen belongs to, and only when logged in', async () => {
  await giveCoins(OWNER, 100);
  await refuses(unlock(OWNER, users[1]), /login has changed/);
  await refuses(unlock(OWNER, null), /login has changed/);
  await refuses(asUser(db, null, (tx) => tx.query('select unlock_profile_views($1)', [users[0]]), 'anon'), /permission denied/);
  assert.equal(await balance(), 100);
  assert.deepEqual(await unlockRows(), []);
});

test('The app cannot unlock for free: no reaching the table or the server-only helpers', async () => {
  await giveCoins(OWNER, 100);
  await unlock();
  await refuses(as(1, "insert into private.profile_view_unlocks(user_id, unlocked_until) values ($1, now() + interval '10 years')", [users[1]]), /permission denied/);
  await refuses(as(OWNER, "update private.profile_view_unlocks set unlocked_until = now() + interval '10 years'"), /permission denied/);
  await refuses(as(OWNER, 'delete from private.profile_view_unlocks'), /permission denied/);
  await refuses(as(OWNER, 'select * from private.profile_view_unlocks'), /permission denied/);
  await refuses(as(1, 'select private.profile_views_unlocked_until($1)', [users[0]]), /permission denied/);
  await refuses(as(1, "select private.coin_spend($1, 1, 'who_viewed')", [users[0]]), /permission denied/);
  await refuses(as(1, "update coin_settings set value = 0 where key = 'who_viewed_price'"), /permission denied/);
  const { rls } = (await db.query("select relrowsecurity as rls from pg_class where oid = 'private.profile_view_unlocks'::regclass")).rows[0];
  assert.equal(rls, true);
  assert.equal((await views(1)).unlocked, false);
});

test('Deleting an account removes its unlock', async () => {
  await giveCoins(OWNER, 100);
  await giveCoins(1, 100);
  await unlock();
  await unlock(1);
  await db.query('delete from auth.users where id = $1', [users[0]]);
  assert.deepEqual((await unlockRows()).map((r) => r.user_id), [users[1]]);
});
