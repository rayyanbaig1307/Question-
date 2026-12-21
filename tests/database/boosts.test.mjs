// Gold coins 🪙 – Boosts (20270220000000_boosts.sql): pay coins so more PEOPLE see your post.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite). Invented users only.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { asUser, createLocalDatabase, friend, seedUsers } from './local-db.mjs';

// Who is who. Everyone is an adult with a public account unless a test says otherwise.
const POSTER = 0;
const VIEWER = 1;
const POSTER_B = 2;
const POSTER_C = 3;
const OTHER = 4;
const TEEN = 5; // 16, switched to public

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects restart identity;');
  await db.exec(`
    update coin_settings set value = 10 where key = 'boost_price_per_100';
    update coin_settings set value = 100 where key = 'boost_min_people';
    update coin_settings set value = 100000 where key = 'boost_max_people';
    update coin_settings set value = 30 where key = 'sponsored_per_hour';`);
  users = await seedUsers(db, 8);
  for (let i = 0; i < users.length; i++) await birthday(i, i === TEEN ? 16 : 30);
  await db.query('update profiles set is_private = false where id = any($1)', [users]);
});

const as = (i, sql, args = []) => asUser(db, users[i], (tx) => tx.query(sql, args));
const refuses = (promise, pattern) => assert.rejects(promise, pattern);
const birthday = (i, years) => db.query(
  "insert into age_checks(user_id, birthday, blocked) values ($1, (current_date - make_interval(years => $2))::date, $3) on conflict (user_id) do update set birthday = excluded.birthday",
  [users[i], years, years < 18]);
const balance = async (i) => Number((await as(i, 'select my_coins() as n')).rows[0].n);
// Coins straight into the history (as the server does after a purchase).
const give = (i, coins) => db.query("insert into coin_ledger(user_id, amount, kind, reason) values ($1, $2, 'reward', 'test')", [users[i], coins]);
async function post(i, audience = 'everyone') {
  const id = randomUUID();
  const photo = `${users[i]}/posts/${randomUUID()}.jpg`;
  await as(i, "insert into storage.objects(bucket_id, name) values ('media', $1)", [photo]);
  await as(i, 'insert into posts(id, user_id, media_path, audience) values ($1, $2, $3, $4)', [id, users[i], photo, audience]);
  return id;
}
const boost = async (i, postId, people, id = randomUUID()) =>
  (await as(i, 'select boost_post($1, $2, $3, $4) as r', [postId, people, id, users[i]])).rows[0].r;
const next = async (i, skip = []) => (await as(i, 'select next_sponsored($1::uuid[]) as r', [skip])).rows[0].r;
const boostRow = async (id) => (await db.query('select * from boosts where id = $1', [id])).rows[0];
const boostCount = async () => (await db.query('select count(*)::int as n from boosts')).rows[0].n;
const viewCount = async () => (await db.query('select count(*)::int as n from private.boost_views')).rows[0].n;
// A running boost of POSTER's fresh "Everyone" post, for the next_sponsored checks.
async function running(i = POSTER, people = 100) {
  await give(i, 1000);
  const postId = await post(i);
  const b = await boost(i, postId, people);
  return { postId, boostId: b.id };
}

test('The four boost numbers are in the settings', async () => {
  const { rows } = await as(0, "select key, value from coin_settings where key like 'boost%' or key = 'sponsored_per_hour' order by key");
  assert.deepEqual(rows, [
    { key: 'boost_max_people', value: 100000 },
    { key: 'boost_min_people', value: 100 },
    { key: 'boost_price_per_100', value: 10 },
    { key: 'sponsored_per_hour', value: 30 },
  ]);
});

test('The price: 500 people = 50 coins, 2,000 = 200, 10,000 = 1,000', async () => {
  await give(POSTER, 2000);
  let left = 2000;
  for (const [people, price] of [[500, 50], [2000, 200], [10000, 1000]]) {
    const postId = await post(POSTER);
    const id = randomUUID();
    const b = await boost(POSTER, postId, people, id);
    left -= price;
    assert.equal(b.id, id);
    assert.equal(b.post_id, postId);
    assert.equal(b.plan_id, null);
    assert.equal(b.people_paid, people);
    assert.equal(b.people_shown, 0);
    assert.equal(b.coins, price);
    assert.equal(b.ended_at, null);
    assert.ok(b.created_at);
    assert.equal(b.balance, left);
    assert.equal(await balance(POSTER), left);
    const spent = (await db.query("select amount, kind, reason from coin_ledger where ref = $1", [id])).rows;
    assert.deepEqual(spent, [{ amount: -price, kind: 'spend', reason: 'boost' }]);
  }
});

test('The price follows the setting', async () => {
  await db.query("update coin_settings set value = 25 where key = 'boost_price_per_100'");
  await give(POSTER, 1000);
  const b = await boost(POSTER, await post(POSTER), 300);
  assert.equal(b.coins, 75);
  assert.equal(await balance(POSTER), 925);
});

test('The number of people: a multiple of 100, not below the smallest, not above the biggest', async () => {
  await give(POSTER, 100000);
  const postId = await post(POSTER);
  for (const people of [150, 1, 99, 250, 0, -100, null]) {
    await refuses(boost(POSTER, postId, people), /bad_people/);
  }
  await db.query("update coin_settings set value = 300 where key = 'boost_min_people'");
  await refuses(boost(POSTER, postId, 200), /too_few_people/);
  await db.query("update coin_settings set value = 1000 where key = 'boost_max_people'");
  await refuses(boost(POSTER, postId, 1100), /too_many_people/);
  await db.exec("update coin_settings set value = 100 where key = 'boost_min_people'; update coin_settings set value = 100000 where key = 'boost_max_people';");
  await refuses(boost(POSTER, postId, 100100), /too_many_people/);
  assert.equal(await boostCount(), 0);
  assert.equal(await balance(POSTER), 100000);
  // The edges are fine.
  assert.equal((await boost(POSTER, postId, 100)).coins, 10);
  assert.equal((await boost(POSTER, await post(POSTER), 100000)).coins, 10000);
});

test('Only your own post, with your own login', async () => {
  await give(VIEWER, 1000);
  const postId = await post(POSTER);
  await refuses(boost(VIEWER, postId, 100), /not_your_post/);
  await refuses(boost(VIEWER, randomUUID(), 100), /not_your_post/);
  await refuses(as(VIEWER, 'select boost_post($1, 100, $2, $3)', [postId, randomUUID(), users[POSTER]]), /login has changed/);
  await refuses(as(VIEWER, 'select boost_post($1, 100, $2, null)', [postId, randomUUID()]), /login has changed/);
  await refuses(as(VIEWER, 'select boost_post($1, 100, null, $2)', [await post(VIEWER), users[VIEWER]]), /boost_id_needed/);
  await refuses(asUser(db, null, (tx) => tx.query('select boost_post($1, 100, $2, $3)', [postId, randomUUID(), users[POSTER]])), /log in again/);
  await refuses(asUser(db, users[POSTER], (tx) => tx.query('select boost_post($1, 100, $2, $3)', [postId, randomUUID(), users[POSTER]]), 'anon'), /permission denied/);
  assert.equal(await boostCount(), 0);
  assert.equal(await balance(VIEWER), 1000);
});

test('A close-friends post, a picked-people post and a private account\'s post cannot be boosted', async () => {
  await give(POSTER, 1000);
  await refuses(boost(POSTER, await post(POSTER, 'close_friends'), 100), /post_not_public/);
  const everyone = await post(POSTER);
  await as(POSTER, 'update profiles set is_private = true where id = $1', [users[POSTER]]);
  await refuses(boost(POSTER, everyone, 100), /post_not_public/);
  // No birthday saved also counts as private.
  await as(POSTER, 'update profiles set is_private = false where id = $1', [users[POSTER]]);
  await db.query('delete from age_checks where user_id = $1', [users[POSTER]]);
  await refuses(boost(POSTER, everyone, 100), /post_not_public/);
  assert.equal(await boostCount(), 0);
  assert.equal(await balance(POSTER), 1000);
});

test('A price of 0 (a free boost promotion): the boost is made and no coins are taken', async () => {
  await db.query("update coin_settings set value = 0 where key = 'boost_price_per_100'");
  const b = await boost(POSTER, await post(POSTER), 500);
  assert.equal(b.coins, 0);
  assert.equal(b.people_paid, 500);
  assert.equal(await balance(POSTER), 0);
  assert.equal((await db.query("select count(*)::int as n from coin_ledger where user_id = $1", [users[POSTER]])).rows[0].n, 0);
  // It is shown like any other boost.
  assert.ok(await next(VIEWER));
});

test('The price the app showed must be the price now: otherwise price_changed and nothing is taken', async () => {
  await give(POSTER, 1000);
  const postId = await post(POSTER);
  const withPrice = (expected, id = randomUUID()) =>
    as(POSTER, 'select boost_post($1, $2, $3, $4, $5) as r', [postId, 500, id, users[POSTER], expected]).then((r) => r.rows[0].r);
  // The screen showed 50; the owner has since made it 20 for every 100 people (100 for 500).
  await db.query("update coin_settings set value = 20 where key = 'boost_price_per_100'");
  await assert.rejects(withPrice(50), (error) => error.message === 'price_changed' && error.code === 'P0001');
  assert.equal(await boostCount(), 0);
  assert.equal(await balance(POSTER), 1000);
  // With the new price it goes through.
  assert.equal((await withPrice(100)).coins, 100);
  assert.equal(await balance(POSTER), 900);
});

test('Not enough coins: refused, and no boost is saved', async () => {
  await give(POSTER, 49);
  const postId = await post(POSTER);
  await refuses(boost(POSTER, postId, 500), /not_enough_coins/);
  assert.equal(await boostCount(), 0);
  assert.equal(await balance(POSTER), 49);
  await give(POSTER, 1);
  assert.equal((await boost(POSTER, postId, 500)).balance, 0);
});

test('The same boost id twice (a double tap) charges once and answers with the same boost', async () => {
  await give(POSTER, 100);
  const postId = await post(POSTER);
  const id = randomUUID();
  const [first, second] = await Promise.all([boost(POSTER, postId, 500, id), boost(POSTER, postId, 500, id)]);
  const third = await boost(POSTER, postId, 500, id);
  for (const b of [first, second, third]) {
    assert.equal(b.id, id);
    assert.equal(b.coins, 50);
    assert.equal(b.balance, 50);
  }
  assert.equal(await boostCount(), 1);
  assert.equal(await balance(POSTER), 50);
  assert.equal((await db.query("select count(*)::int as n from coin_ledger where kind = 'spend'")).rows[0].n, 1);
  // Somebody else can't use that id.
  await give(VIEWER, 100);
  await refuses(boost(VIEWER, await post(VIEWER), 100, id), /boost_id_taken/);
  assert.equal(await balance(VIEWER), 100);
});

test('One running boost per post; allowed again after it ended', async () => {
  await give(POSTER, 1000);
  const postId = await post(POSTER);
  const first = await boost(POSTER, postId, 100);
  await refuses(boost(POSTER, postId, 100), /already_boosted/);
  const both = await Promise.allSettled([boost(POSTER, await post(POSTER), 100), boost(POSTER, postId, 200)]);
  assert.equal(both[0].status, 'fulfilled', 'another post of yours is fine');
  assert.match(both[1].reason.message, /already_boosted/);
  assert.equal(await balance(POSTER), 980);
  // Not even the server can put a second running boost on the post.
  await refuses(db.query('insert into boosts(id, user_id, post_id, people_paid, coins) values ($1, $2, $3, 100, 10)', [randomUUID(), users[POSTER], postId]), /boosts_one_running_per_post/);
  await db.query('update boosts set people_shown = people_paid, ended_at = now() where id = $1', [first.id]);
  const again = await boost(POSTER, postId, 200);
  assert.equal(again.people_paid, 200);
  assert.equal(await balance(POSTER), 960);
});

test('A boost is for a post or a plan, never both or neither, and never counts above what was paid', async () => {
  const postId = await post(POSTER);
  await refuses(db.query('insert into boosts(id, user_id, people_paid, coins) values ($1, $2, 100, 10)', [randomUUID(), users[POSTER]]), /boosts_one_thing/);
  await db.query('insert into boosts(id, user_id, post_id, people_paid, coins) values ($1, $2, $3, 100, 10)', [randomUUID(), users[POSTER], postId]);
  await refuses(db.query('update boosts set people_shown = 101'), /boosts_never_over/);
  // The plan column is tied to the plans table: a boosted plan would go away with its plan.
  await refuses(db.query('insert into boosts(id, user_id, plan_id, people_paid, coins) values ($1, $2, $3, 100, 10)', [randomUUID(), users[POSTER], randomUUID()]), /boosts_plan_id_fkey/);
});

test('next_sponsored gives a stranger\'s boosted post and counts exactly one person per call', async () => {
  const { postId, boostId } = await running();
  assert.deepEqual(await next(VIEWER), { boost_id: boostId, post_id: postId });
  assert.equal((await boostRow(boostId)).people_shown, 1);
  assert.equal(await viewCount(), 1);
  // The post it names is one the viewer can really load.
  assert.equal((await as(VIEWER, 'select count(*)::int as n from posts where id = $1', [postId])).rows[0].n, 1);
  // The same boost is never given to the same person again, and nothing more is counted.
  assert.equal(await next(VIEWER), null);
  assert.equal(await next(VIEWER), null);
  assert.equal((await boostRow(boostId)).people_shown, 1);
  // Another person: one more.
  assert.deepEqual(await next(OTHER), { boost_id: boostId, post_id: postId });
  assert.equal((await boostRow(boostId)).people_shown, 2);
  assert.equal((await boostRow(boostId)).ended_at, null);
});

test('Two calls at the same moment from one person count once', async () => {
  const { boostId } = await running();
  const answers = await Promise.all([next(VIEWER), next(VIEWER), next(VIEWER)]);
  assert.equal(answers.filter(Boolean).length, 1);
  assert.equal((await boostRow(boostId)).people_shown, 1);
  assert.equal(await viewCount(), 1);
});

test('next_sponsored never gives your own post', async () => {
  const { boostId } = await running();
  assert.equal(await next(POSTER), null);
  assert.equal((await boostRow(boostId)).people_shown, 0);
});

test('next_sponsored never gives a post by someone you follow or are friends with', async () => {
  const { boostId } = await running();
  assert.equal((await as(VIEWER, 'select follow($1, $2) as r', [users[POSTER], users[VIEWER]])).rows[0].r, 'following');
  assert.equal(await next(VIEWER), null);
  await friend(db, users[OTHER], users[POSTER]);
  assert.equal(await next(OTHER), null);
  assert.equal((await boostRow(boostId)).people_shown, 0);
  // Someone the POSTER follows (but who doesn't follow back) is still a stranger to the post.
  assert.equal((await as(POSTER, 'select follow($1, $2) as r', [users[POSTER_B], users[POSTER]])).rows[0].r, 'following');
  assert.ok(await next(POSTER_B));
});

test('next_sponsored never gives a post when either person blocked the other', async () => {
  const { boostId } = await running();
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[VIEWER], users[POSTER]]);
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[POSTER], users[OTHER]]);
  assert.equal(await next(VIEWER), null);
  assert.equal(await next(OTHER), null);
  assert.equal((await boostRow(boostId)).people_shown, 0);
});

test('next_sponsored leaves out posts already on the screen (skip)', async () => {
  const a = await running(POSTER);
  const b = await running(POSTER_B);
  assert.equal(await next(VIEWER, [a.postId, b.postId]), null);
  assert.deepEqual(await next(VIEWER, [a.postId]), { boost_id: b.boostId, post_id: b.postId });
  assert.deepEqual(await next(VIEWER, [b.postId]), { boost_id: a.boostId, post_id: a.postId });
  assert.equal(await viewCount(), 2);
  // No list, or an empty one, is fine too.
  assert.ok((await as(OTHER, 'select next_sponsored() as r')).rows[0].r);
  assert.ok((await as(OTHER, 'select next_sponsored(null) as r')).rows[0].r);
});

test('Fair choice: the boost with the smallest share shown so far goes first, the older one when equal', async () => {
  const a = await running(POSTER, 100);
  const b = await running(POSTER_B, 1000);
  await db.query("update boosts set created_at = now() - interval '1 hour' where id = $1", [a.boostId]);
  await db.query('update boosts set people_shown = 60 where id = $1', [a.boostId]);   // 60%
  await db.query('update boosts set people_shown = 100 where id = $1', [b.boostId]);  // 10%
  assert.equal((await next(VIEWER)).boost_id, b.boostId);
  assert.equal((await next(VIEWER)).boost_id, a.boostId);
  // Equal shares: the older boost first.
  await db.query('update boosts set people_shown = 0');
  assert.equal((await next(OTHER)).boost_id, a.boostId);
});

test('The boost stops at the number paid for and is never given again', async () => {
  const { postId, boostId } = await running();
  // A small paid number so the test can fill it (the smallest a person can buy is 100).
  await db.query('update boosts set people_paid = 3 where id = $1', [boostId]);
  assert.ok(await next(VIEWER));
  assert.ok(await next(POSTER_B));
  assert.equal((await boostRow(boostId)).ended_at, null);
  // Two people arrive for the last place: one gets it.
  const last = await Promise.all([next(POSTER_C), next(OTHER)]);
  assert.equal(last.filter(Boolean).length, 1);
  const done = await boostRow(boostId);
  assert.equal(done.people_shown, 3);
  assert.ok(done.ended_at);
  assert.equal(await viewCount(), 3);
  for (const i of [VIEWER, POSTER_B, POSTER_C, OTHER, 6, 7]) assert.equal(await next(i), null);
  assert.equal((await boostRow(boostId)).people_shown, 3);
  // The progress screen shows it finished, and the post can be boosted again.
  const mine = (await as(POSTER, 'select my_boosts() as r')).rows[0].r;
  assert.equal(mine[0].people_shown, 3);
  assert.ok(mine[0].ended_at);
  assert.ok(await boost(POSTER, postId, 100));
});

test('A post that stops being visible is no longer given: the poster goes private', async () => {
  const { boostId, postId } = await running();
  await as(POSTER, 'update profiles set is_private = true where id = $1', [users[POSTER]]);
  assert.equal(await next(VIEWER), null);
  assert.equal((await boostRow(boostId)).people_shown, 0);
  // Public again: it carries on.
  await as(POSTER, 'update profiles set is_private = false where id = $1', [users[POSTER]]);
  assert.deepEqual(await next(VIEWER), { boost_id: boostId, post_id: postId });
});

test('A post that stops being visible is no longer given: the audience changed', async () => {
  const { boostId } = await running();
  await db.query("update posts set audience = 'close_friends' where user_id = $1", [users[POSTER]]);
  assert.equal(await next(VIEWER), null);
  assert.equal((await boostRow(boostId)).people_shown, 0);
});

test('A banned poster\'s boost is not given, and a banned viewer gets nothing', async () => {
  const { boostId } = await running();
  await db.query("update auth.users set banned_until = now() + interval '1 year' where id = $1", [users[VIEWER]]);
  assert.equal(await next(VIEWER), null);
  await db.query("update auth.users set banned_until = now() + interval '1 year' where id = $1", [users[POSTER]]);
  assert.equal(await next(OTHER), null);
  assert.equal((await boostRow(boostId)).people_shown, 0);
});

test('Boosts stay inside the poster\'s age group', async () => {
  const adults = await running(POSTER);
  assert.equal(await next(TEEN), null, 'an adult\'s boost is not shown to someone under 18');
  await db.query('update profiles set is_private = false where id = $1', [users[TEEN]]);
  const teens = await running(TEEN);
  assert.equal((await next(VIEWER)).boost_id, adults.boostId);
  assert.equal(await next(VIEWER), null, 'a teen\'s boost is not shown to an adult');
  // Another under-18 does get it.
  await birthday(6, 15);
  assert.equal((await next(6)).boost_id, teens.boostId);
});

test('The speed limit: only so many sponsored posts per person per hour', async () => {
  await db.query("update coin_settings set value = 2 where key = 'sponsored_per_hour'");
  const a = await running(POSTER);
  const b = await running(POSTER_B);
  const c = await running(POSTER_C);
  assert.ok(await next(VIEWER));
  assert.ok(await next(VIEWER));
  assert.equal(await next(VIEWER), null, 'the third within the hour gets nothing');
  assert.equal(await viewCount(), 2);
  const shown = async () => (await db.query('select sum(people_shown)::int as n from boosts where id = any($1)', [[a.boostId, b.boostId, c.boostId]])).rows[0].n;
  assert.equal(await shown(), 2);
  // The limit is per person.
  assert.ok(await next(OTHER));
  // An hour later the first person may go on.
  await db.query("update private.boost_views set created_at = now() - interval '61 minutes' where viewer_id = $1", [users[VIEWER]]);
  assert.ok(await next(VIEWER));
  assert.equal(await shown(), 4);
});

test('Someone who isn\'t logged in gets nothing', async () => {
  await running();
  await refuses(asUser(db, null, (tx) => tx.query('select next_sponsored()')), /log in again/);
  await refuses(asUser(db, null, (tx) => tx.query('select next_sponsored()'), 'anon'), /permission denied/);
  await refuses(asUser(db, null, (tx) => tx.query('select my_boosts()'), 'anon'), /permission denied/);
});

test('my_boosts: your own boosts, newest first', async () => {
  await give(POSTER, 1000);
  const first = await boost(POSTER, await post(POSTER), 100);
  const second = await boost(POSTER, await post(POSTER), 500);
  await db.query("update boosts set created_at = now() - interval '1 day' where id = $1", [first.id]);
  const other = await running(POSTER_B);
  assert.equal((await next(VIEWER, [first.post_id, other.postId])).boost_id, second.id);
  const mine = (await as(POSTER, 'select my_boosts() as r')).rows[0].r;
  assert.deepEqual(mine.map((b) => b.id), [second.id, first.id]);
  assert.deepEqual(Object.keys(mine[0]).sort(),
    ['coins', 'created_at', 'ended_at', 'id', 'people_paid', 'people_shown', 'plan_id', 'post_id']);
  assert.deepEqual([mine[0].people_paid, mine[0].people_shown, mine[0].coins, mine[0].post_id, mine[0].ended_at],
    [500, 1, 50, second.post_id, null]);
  assert.deepEqual((await as(VIEWER, 'select my_boosts() as r')).rows[0].r, []);
});

test('The app cannot write boosts, cannot touch the "who was shown" list, and reads only its own boosts', async () => {
  const { postId, boostId } = await running();
  await next(VIEWER);
  // Reading: the payer sees their own row, nobody else sees any.
  assert.equal((await as(POSTER, 'select count(*)::int as n from boosts')).rows[0].n, 1);
  assert.equal((await as(VIEWER, 'select count(*)::int as n from boosts')).rows[0].n, 0);
  await refuses(asUser(db, null, (tx) => tx.query('select * from boosts'), 'anon'), /permission denied/);
  // Writing: never.
  await refuses(as(POSTER, 'insert into boosts(id, user_id, post_id, people_paid, coins) values ($1, $2, $3, 100000, 1)', [randomUUID(), users[POSTER], await post(POSTER)]), /permission denied/);
  await refuses(as(POSTER, 'update boosts set people_paid = 1000000'), /permission denied/);
  await refuses(as(POSTER, 'update boosts set people_shown = 0, ended_at = null'), /permission denied/);
  await refuses(as(POSTER, 'delete from boosts'), /permission denied/);
  await refuses(as(VIEWER, 'select * from private.boost_views'), /permission denied/);
  await refuses(as(VIEWER, 'insert into private.boost_views(boost_id, viewer_id) values ($1, $2)', [boostId, users[OTHER]]), /permission denied/);
  await refuses(as(VIEWER, 'delete from private.boost_views'), /permission denied/);
  await refuses(as(VIEWER, 'update private.boost_views set created_at = now() - interval \'1 day\''), /permission denied/);
  await refuses(as(POSTER, 'select private.boost_json(b) from boosts b'), /permission denied/);
  await refuses(as(POSTER, "update coin_settings set value = 0 where key = 'boost_price_per_100'"), /permission denied/);
  const row = await boostRow(boostId);
  assert.deepEqual([row.post_id, row.people_paid, row.people_shown], [postId, 100, 1]);
});

test('Deleting the post removes the boost (and who was shown it); no coins come back', async () => {
  const { postId } = await running();
  await next(VIEWER);
  assert.equal(await balance(POSTER), 990);
  await as(POSTER, 'delete from posts where id = $1', [postId]);
  assert.equal(await boostCount(), 0);
  assert.equal(await viewCount(), 0);
  assert.equal(await balance(POSTER), 990, 'unused people are not refunded');
  assert.equal(await next(OTHER), null);
});

test('Deleting an account removes its boosts, and a viewer\'s account going away keeps the count', async () => {
  const { boostId } = await running();
  await next(VIEWER);
  await db.query('delete from auth.users where id = $1', [users[VIEWER]]);
  assert.equal((await boostRow(boostId)).people_shown, 1);
  await db.query('delete from auth.users where id = $1', [users[POSTER]]);
  assert.equal(await boostCount(), 0);
});
