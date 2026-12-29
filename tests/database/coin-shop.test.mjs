// Coin shop 🛍️ (20270225000000_coin_shop.sql + 20270226000000_shop_memes.sql): map icons, profile effects, ragebait
// stickers bought one at a time and avatars, all bought with coins. The Googly moods pack is off sale.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite). Invented users only.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { asUser, createLocalDatabase, friend, seedUsers } from './local-db.mjs';

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  // Emptying the accounts also empties what they own and wear (and the coin history).
  await db.exec('truncate auth.users cascade;');
  await db.exec("update shop_items set active = (id <> 'stickers-googly'), price_coins = case kind when 'map_icon' then 50 when 'sticker_pack' then 150 when 'sticker' then 25 when 'avatar' then 250 when 'background' then 500 else 200 end;");
  users = await seedUsers(db, 5);
});

const as = (i, sql, args = []) => asUser(db, users[i], (tx) => tx.query(sql, args));
const balance = async (i) => Number((await as(i, 'select my_coins() as n')).rows[0].n);
const give = (i, coins) =>
  db.query("insert into coin_ledger(user_id, amount, kind, reason) values ($1, $2, 'reward', 'test')", [users[i], coins]);
const buy = async (i, item, price) =>
  (await as(i, 'select buy_shop_item($1, $2, $3) as r', [item, users[i], price])).rows[0].r;
const wear = (i, kind, item) => as(i, 'select wear_shop_item($1, $2)', [kind, item]);
const mine = async (i) => (await as(i, 'select my_shop() as r')).rows[0].r;
const wornOf = async (i, people) => (await as(i, 'select shop_worn_of($1::uuid[]) as r', [people])).rows[0].r;
const refuses = (promise, pattern) => assert.rejects(promise, pattern);

test('The shop is there: 24 map icons at 50, 4 profile effects at 200, 24 stickers at 25, 12 avatars at 250 – and Googly moods is off sale', async () => {
  const { rows } = await as(0, 'select kind, count(*)::int as n, min(price_coins) as low, max(price_coins) as high from shop_items where active group by kind order by kind');
  assert.deepEqual(rows, [
    { kind: 'avatar', n: 12, low: 250, high: 250 },
    { kind: 'background', n: 10, low: 500, high: 500 },
    { kind: 'map_icon', n: 24, low: 50, high: 50 },
    { kind: 'profile_effect', n: 4, low: 200, high: 200 },
    { kind: 'sticker', n: 24, low: 25, high: 25 },
  ]);
  assert.deepEqual((await as(0, 'select id from shop_items where not active')).rows, [{ id: 'stickers-googly' }]);
  await give(0, 500);
  await refuses(buy(0, 'stickers-googly', 150), /not_for_sale/);
  assert.equal(await balance(0), 500);
});

test('Buying takes the coins once, gives the item, and writes it in the coin history', async () => {
  await give(0, 120);
  assert.deepEqual(await buy(0, 'map-crown', 50), { item_id: 'map-crown', balance: 70 });
  assert.deepEqual(await mine(0), { owned: ['map-crown'], map_icon: null, profile_effect: null, avatar: null, background: null });
  const spent = (await db.query("select user_id, amount, reason, ref from coin_ledger where kind = 'spend'")).rows;
  assert.deepEqual(spent, [{ user_id: users[0], amount: -50, reason: 'shop', ref: 'map-crown' }]);
  // A second buy of the same thing takes nothing.
  await refuses(buy(0, 'map-crown', 50), /already_owned/);
  assert.equal(await balance(0), 70);
});

test('Not enough coins, a made-up item, an item that is switched off, or a changed price: nothing is taken', async () => {
  await give(0, 40);
  await refuses(buy(0, 'map-crown', 50), /not_enough_coins/);
  await give(0, 1000);
  await refuses(buy(0, 'map-unicorn', 50), /no_such_item/);
  await db.query("update shop_items set active = false where id = 'map-ghost'");
  await refuses(buy(0, 'map-ghost', 50), /not_for_sale/);
  await db.query("update shop_items set price_coins = 80 where id = 'map-flame'");
  await refuses(buy(0, 'map-flame', 50), /price_changed/);
  await refuses(buy(0, 'map-flame', null), /price_changed/);
  assert.equal(await balance(0), 1040);
  assert.deepEqual((await mine(0)).owned, []);
  assert.deepEqual(await buy(0, 'map-flame', 80), { item_id: 'map-flame', balance: 960 });
});

test('Nobody can buy for someone else, or while logged out', async () => {
  await give(1, 500);
  await refuses(as(0, 'select buy_shop_item($1, $2, $3)', ['map-crown', users[1], 50]), /login has changed/);
  await refuses(db.query('select buy_shop_item($1, $2, $3)', ['map-crown', users[1], 50]), /log in|permission denied/i);
  assert.equal(await balance(1), 500);
});

test('Two taps at the same moment buy it once', async () => {
  await give(0, 500);
  const results = await Promise.allSettled([buy(0, 'effect-hearts', 200), buy(0, 'effect-hearts', 200)]);
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(await balance(0), 300);
});

test('You wear only what you own, one map icon and one profile effect at a time, and can take it off', async () => {
  await give(0, 1000);
  await refuses(wear(0, 'map_icon', 'map-crown'), /not_owned/);
  await buy(0, 'map-crown', 50);
  await buy(0, 'map-star', 50);
  await buy(0, 'effect-flames', 200);
  await wear(0, 'map_icon', 'map-crown');
  await wear(0, 'profile_effect', 'effect-flames');
  assert.deepEqual(await mine(0), { owned: ['effect-flames', 'map-crown', 'map-star'].sort((a, b) => (a === 'effect-flames' ? 1 : b === 'effect-flames' ? -1 : a.localeCompare(b))), map_icon: 'map-crown', profile_effect: 'effect-flames', avatar: null, background: null });
  await wear(0, 'map_icon', 'map-star');
  assert.equal((await mine(0)).map_icon, 'map-star');
  // An effect is not a map icon, and the other way round.
  await refuses(wear(0, 'map_icon', 'effect-flames'), /not_owned/);
  await refuses(wear(0, 'profile_effect', 'map-crown'), /not_owned/);
  await refuses(wear(0, 'sticker_pack', null), /no_such_item/);
  await wear(0, 'map_icon', null);
  assert.deepEqual(await mine(0), { ...(await mine(0)), map_icon: null, profile_effect: 'effect-flames' });
});

test('Others see what you wear – but not people you blocked or who blocked you, and nobody can read the table itself', async () => {
  await give(0, 1000);
  await buy(0, 'map-rocket', 50);
  await wear(0, 'map_icon', 'map-rocket');
  assert.deepEqual(await wornOf(1, [users[0], users[2]]), [{ user_id: users[0], map_icon: 'map-rocket', profile_effect: null, avatar: null, background: null }]);
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[0], users[1]]);
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[2], users[0]]);
  assert.deepEqual(await wornOf(1, [users[0]]), []);
  assert.deepEqual(await wornOf(2, [users[0]]), []);
  assert.deepEqual(await wornOf(3, [users[0]]), [{ user_id: users[0], map_icon: 'map-rocket', profile_effect: null, avatar: null, background: null }]);
  await refuses(as(3, 'select * from shop_worn'), /permission denied/);
  // What someone owns is theirs alone to see.
  assert.deepEqual((await as(3, 'select * from shop_owned')).rows, []);
  await refuses(as(3, "insert into shop_owned(user_id, item_id) values ($1, 'map-crown')", [users[3]]), /permission denied/);
  await refuses(as(3, "update shop_items set price_coins = 1"), /permission denied/);
});

test('Coin stickers go through only for people who own the pack; other stickers are as before', async () => {
  await friend(db, users[0], users[1]);
  const send = (i, to, sticker) => as(i, "insert into messages(sender_id, recipient_id, kind, sticker, body) values ($1, $2, 'sticker', $3, 'Sticker')", [users[i], users[to], sticker]);
  const before = await send(0, 1, 'googly-eyes').then(() => 'sent', (error) => error.message);
  // (If plain stickers can't be sent between these two test people, this test can't say anything.)
  assert.equal(before, 'sent');
  await refuses(send(0, 1, 'coin-googly-laugh'), /coin shop/);
  // The pack is off sale now; someone who bought it before can still send from it.
  await db.query("insert into shop_owned(user_id, item_id) values ($1, 'stickers-googly')", [users[0]]);
  await send(0, 1, 'coin-googly-laugh');
  // The friend doesn't own it.
  await refuses(send(1, 0, 'coin-googly-laugh'), /coin shop/);
  // A made-up pack name is nobody's.
  await refuses(send(0, 1, 'coin-other-thing'), /coin shop/);
});

test('Meme stickers are free for everyone; a ragebait sticker is bought on its own and only its owner can send it', async () => {
  await friend(db, users[0], users[1]);
  const send = (i, to, sticker) => as(i, "insert into messages(sender_id, recipient_id, kind, sticker, body) values ($1, $2, 'sticker', $3, 'Sticker')", [users[i], users[to], sticker]);
  await send(0, 1, 'meme-sus');
  await send(1, 0, 'meme-ghosted');
  await refuses(send(0, 1, 'rage-ur-trash'), /coin shop/);
  await give(0, 60);
  assert.deepEqual(await buy(0, 'rage-ur-trash', 25), { item_id: 'rage-ur-trash', balance: 35 });
  await send(0, 1, 'rage-ur-trash');
  // Buying one does not open the others, and the friend has to buy their own.
  await refuses(send(0, 1, 'rage-cope'), /coin shop/);
  await refuses(send(1, 0, 'rage-ur-trash'), /coin shop/);
  // A made-up ragebait name is nobody's, and a sticker is not something you wear.
  await refuses(send(0, 1, 'rage-made-up'), /coin shop/);
  await refuses(wear(0, 'sticker', 'rage-ur-trash'), /no_such_item/);
});

test('An avatar: you wear one you own, others see it, and you can take it off', async () => {
  await give(0, 600);
  await refuses(wear(0, 'avatar', 'avatar-king-frog'), /not_owned/);
  await buy(0, 'avatar-king-frog', 250);
  await buy(0, 'avatar-robot', 250);
  await buy(0, 'map-clown', 50);
  // A map icon is not an avatar.
  await refuses(wear(0, 'avatar', 'map-clown'), /not_owned/);
  await wear(0, 'avatar', 'avatar-king-frog');
  assert.equal((await mine(0)).avatar, 'avatar-king-frog');
  assert.deepEqual(await wornOf(1, [users[0]]), [{ user_id: users[0], map_icon: null, profile_effect: null, avatar: 'avatar-king-frog', background: null }]);
  await wear(0, 'avatar', 'avatar-robot');
  await wear(0, 'map_icon', 'map-clown');
  assert.deepEqual(await wornOf(1, [users[0]]), [{ user_id: users[0], map_icon: 'map-clown', profile_effect: null, avatar: 'avatar-robot', background: null }]);
  await wear(0, 'avatar', null);
  await wear(0, 'map_icon', null);
  assert.deepEqual(await wornOf(1, [users[0]]), []);
});

test('A profile background: 500 coins, worn only when owned, others see it, and it comes off', async () => {
  await give(0, 600);
  await refuses(wear(0, 'background', 'bg-neon'), /not_owned/);
  assert.deepEqual(await buy(0, 'bg-neon', 500), { item_id: 'bg-neon', balance: 100 });
  await wear(0, 'background', 'bg-neon');
  assert.equal((await mine(0)).background, 'bg-neon');
  assert.deepEqual(await wornOf(1, [users[0]]), [{ user_id: users[0], map_icon: null, profile_effect: null, avatar: null, background: 'bg-neon' }]);
  // A background is not a profile effect.
  await refuses(wear(0, 'profile_effect', 'bg-neon'), /not_owned/);
  await wear(0, 'background', null);
  assert.deepEqual(await wornOf(1, [users[0]]), []);
});

test('Deleting an account takes its shop things with it', async () => {
  await give(0, 500);
  await buy(0, 'map-crown', 50);
  await wear(0, 'map_icon', 'map-crown');
  await db.query('delete from auth.users where id = $1', [users[0]]);
  assert.equal((await db.query('select count(*)::int as n from shop_owned')).rows[0].n, 0);
  assert.equal((await db.query('select count(*)::int as n from shop_worn')).rows[0].n, 0);
});
