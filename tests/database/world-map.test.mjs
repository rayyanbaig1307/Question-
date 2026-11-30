// World map 🌍, part 1 (supabase/migrations/20270112000000_world_map.sql): the rough-area choice and old spots.
// With rough area on, THE SERVER moves the spot to the middle of a fixed square about 2 km wide before it is saved,
// so the exact spot is never stored and never sent – also when the app (like the App Store app today) writes the
// table itself. Under-18s are always on rough area. A spot not updated for 24 hours is no longer shown, and the
// friend map now uses the full friends rule (no blocks, no banned accounts, the lives rule).
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users.
// Nothing here talks to a live project.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { applyMigrationFile, asUser, createLocalDatabase, friend, seedUsers } from './local-db.mjs';

const MIGRATION = '20270112000000_world_map.sql';
// A real spot (Milton, Ontario), with many digits – so "it was stored exactly" is easy to tell.
const HOME = { lat: 43.518312, lng: -79.877421 };

let db;
let users;
before(async () => { db = await createLocalDatabase(); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects, net.sent restart identity;');
  users = await seedUsers(db, 8);
});

const rpc = (i, sql, args = []) => asUser(db, users[i], (tx) => tx.query(sql, args));
const visitor = (sql, args = []) => asUser(db, null, (tx) => tx.query(sql, args), 'anon');
const loggedOut = (sql, args = []) => asUser(db, null, (tx) => tx.query(sql, args));
const outcome = (run) => run.then(() => 'ok', (error) => error.message);
const one = async (sql, args = []) => (await db.query(sql, args)).rows[0];
const birthday = (i, years) => rpc(i, 'select set_birthday((current_date - make_interval(years => $1))::date)', [years]);
const adults = async (...people) => { for (const i of people) await birthday(i, 30); };
const shareOn = (i, on = true) => rpc(i, 'update profiles set location_sharing = $2 where id = $1', [users[i], on]);
// Saves a spot the way the app does it today: straight into the table, with the phone's own time.
const save = (i, spot = HOME, phoneTime = '2020-01-01T00:00:00Z') => rpc(i,
  `insert into locations(user_id, latitude, longitude, updated_at) values($1, $2, $3, $4)
   on conflict (user_id) do update set latitude = excluded.latitude, longitude = excluded.longitude, updated_at = excluded.updated_at`,
  [users[i], spot.lat, spot.lng, phoneTime]);
// What is really in the table (as the owner in the dashboard).
const stored = async (i) => one('select latitude as lat, longitude as lng, rough, updated_at from locations where user_id = $1', [users[i]]);
// Whose spots person i's app gets back.
const seenWho = async (i) => (await rpc(i, 'select user_id from locations order by user_id')).rows.map((r) => r.user_id);
const settings = async (i) => (await rpc(i, 'select my_location_settings() as s')).rows[0].s;
const setRough = async (i, rough, expected = users[i]) => (await rpc(i, 'select set_rough_area($1, $2) as on', [rough, expected])).rows[0].on;
// How far apart two spots are, in km.
const km = (a, b) => {
  const rad = Math.PI / 180;
  const x = (b.lng - a.lng) * rad * Math.cos(((a.lat + b.lat) / 2) * rad);
  const y = (b.lat - a.lat) * rad;
  return Math.hypot(x, y) * 6371;
};

test('Running the migration again changes nothing: one rule for reading, the trigger and the tidy-up once', async () => {
  await adults(0);
  await shareOn(0);
  await save(0);
  const before = await stored(0);
  await applyMigrationFile(db, MIGRATION);
  await applyMigrationFile(db, MIGRATION);
  assert.deepEqual(await stored(0), before);
  assert.deepEqual((await db.query("select policyname, cmd from pg_policies where schemaname = 'public' and tablename = 'locations' order by cmd")).rows.map((r) => r.cmd),
    ['DELETE', 'INSERT', 'SELECT', 'UPDATE']);
  assert.equal((await one("select count(*)::int as n from pg_trigger where tgname = 'locations_prepare' and not tgisinternal")).n, 1);
  assert.deepEqual((await db.query("select schedule, command from cron.job where jobname = 'peekaboo-world-map-tidy'")).rows,
    [{ schedule: '11 * * * *', command: 'select private.world_map_tidy()' }]);
  // The settings can't be read or written through the app.
  for (const run of [rpc(0, 'select * from private.location_settings'), visitor('select * from private.location_settings')]) {
    assert.match(await outcome(run), /permission denied/);
  }
});

test('An adult shares the exact spot unless they pick rough area; the server stamps its own time', async () => {
  await adults(0);
  await shareOn(0);
  assert.deepEqual(await settings(0), { rough_area: false, can_choose: true });
  await save(0);
  const saved = await stored(0);
  assert.deepEqual({ lat: saved.lat, lng: saved.lng, rough: saved.rough }, { ...HOME, rough: false });
  assert.ok(Date.now() - new Date(saved.updated_at).getTime() < 60_000, 'the phone said 2020 – the server used its own clock');
});

test('Rough area: the exact spot is never stored – not the one saved before, and none saved after', async () => {
  await adults(0);
  await shareOn(0);
  await save(0);
  assert.equal(await setRough(0, true), true);
  // The spot that was already saved is made rough straight away.
  const first = await stored(0);
  assert.equal(first.rough, true);
  assert.notDeepEqual({ lat: first.lat, lng: first.lng }, HOME);
  assert.ok(km(first, HOME) < 1.7, `the rough spot stays within its ~2 km square (${km(first, HOME)} km)`);
  assert.ok(km(first, HOME) > 0.05, 'and it is not the real spot');
  // Many saves from around the same place all give the very same stored spot: nothing to average back.
  const seenSpots = new Set();
  for (const [dLat, dLng] of [[0, 0], [0.001, 0.001], [-0.0012, 0.002], [0.0004, -0.0009], [0.0016, 0.0003]]) {
    await save(0, { lat: HOME.lat + dLat, lng: HOME.lng + dLng });
    const now = await stored(0);
    assert.equal(now.rough, true);
    seenSpots.add(`${now.lat},${now.lng}`);
  }
  assert.equal(seenSpots.size, 1);
  // The exact numbers are nowhere in the table.
  assert.equal((await one('select count(*)::int as n from locations where latitude = $1 or longitude = $2', [HOME.lat, HOME.lng])).n, 0);
  // A friend gets the rough spot and the "rough" mark (so the app draws a blob).
  await adults(1);
  await friend(db, users[0], users[1]);
  const [theirs] = (await rpc(1, 'select latitude as lat, longitude as lng, rough from locations where user_id = $1', [users[0]])).rows;
  assert.deepEqual(theirs, { lat: first.lat, lng: first.lng, rough: true });
});

test('Rough squares are about 2 km wide everywhere, and a spot is always inside its own square', async () => {
  for (const spot of [HOME, { lat: 0.004, lng: 0.004 }, { lat: 64.1466, lng: -21.9426 }, { lat: -33.8688, lng: 151.2093 }, { lat: 78.2232, lng: 15.6267 }]) {
    const r = await one('select rough_lat as lat, rough_lng as lng from private.rough_spot($1, $2)', [spot.lat, spot.lng]);
    assert.ok(km(r, spot) < 1.7, `${JSON.stringify(spot)} → ${JSON.stringify(r)} is ${km(r, spot)} km away`);
  }
  // The poles and the date line stay real places on the map.
  for (const spot of [{ lat: 90, lng: 180 }, { lat: -90, lng: -180 }, { lat: 89.999, lng: 0 }]) {
    const r = await one('select rough_lat as lat, rough_lng as lng from private.rough_spot($1, $2)', [spot.lat, spot.lng]);
    assert.ok(r.lat >= -90 && r.lat <= 90 && r.lng >= -180 && r.lng <= 180, JSON.stringify(r));
  }
});

test('Back to the exact spot: the rough one is deleted, and the next save is exact again', async () => {
  await adults(0);
  await shareOn(0);
  await setRough(0, true);
  await save(0);
  assert.equal(await setRough(0, false), false);
  assert.equal(await stored(0), undefined, 'no rough spot is left behind marked as exact');
  await save(0);
  assert.deepEqual({ lat: (await stored(0)).lat, rough: (await stored(0)).rough }, { lat: HOME.lat, rough: false });
});

test('Under 18, or no birthday saved: always rough area, and it can\'t be switched to exact', async () => {
  await birthday(0, 15);
  for (const i of [0, 1]) {
    await shareOn(i);
    assert.deepEqual(await settings(i), { rough_area: true, can_choose: false });
    await save(i);
    assert.equal((await stored(i)).rough, true);
    assert.notEqual((await stored(i)).lat, HOME.lat);
    assert.equal(await outcome(setRough(i, false)), 'If you\'re under 18, friends only ever see your rough area.');
    assert.equal((await stored(i)).rough, true, 'the refused switch deleted nothing');
    // Asking for rough is fine (it changes nothing).
    assert.equal(await setRough(i, true), true);
  }
  // Turning 18: the choice opens up, and exact is the start.
  await db.query("update age_checks set birthday = (current_date - interval '18 years')::date where user_id = $1", [users[0]]);
  assert.deepEqual(await settings(0), { rough_area: true, can_choose: true }, 'they asked for rough above, so it stays on');
  assert.equal(await setRough(0, false), false);
});

test('Spots saved before this update: an under-18\'s is made rough by the migration, and keeps its time', async () => {
  await birthday(0, 15);
  await adults(1);
  for (const i of [0, 1]) await shareOn(i);
  // As it was before the update: exact, not marked rough, saved 3 hours ago.
  await db.exec('alter table locations disable trigger locations_prepare');
  for (const i of [0, 1]) {
    await db.query("insert into locations(user_id, latitude, longitude, updated_at) values($1, $2, $3, now() - interval '3 hours')", [users[i], HOME.lat, HOME.lng]);
  }
  await db.exec('alter table locations enable trigger locations_prepare');
  await applyMigrationFile(db, MIGRATION);
  const teen = await stored(0);
  assert.equal(teen.rough, true);
  assert.notEqual(teen.lat, HOME.lat);
  assert.ok(Date.now() - new Date(teen.updated_at).getTime() > 2.9 * 3_600_000, 'it does not look fresh');
  assert.deepEqual({ lat: (await stored(1)).lat, rough: (await stored(1)).rough }, { lat: HOME.lat, rough: false }, 'the adult\'s is untouched');
});

test('Friends only: a stranger, a pending request and a blocked person (either way) get nothing', async () => {
  await adults(0, 1, 2, 3, 4);
  for (const i of [0, 1, 2, 3, 4]) { await shareOn(i); await save(i); }
  await friend(db, users[0], users[1]);
  // A request that wasn't answered yet.
  await db.query("insert into friendships(requester_id, addressee_id, status) values($1, $2, 'pending')", [users[2], users[0]]);
  assert.deepEqual(await seenWho(1), [users[0], users[1]]);
  assert.deepEqual(await seenWho(0), [users[0], users[1]]);
  assert.deepEqual(await seenWho(2), [users[2]], 'a request that is still waiting shows nothing');
  assert.deepEqual(await seenWho(4), [users[4]], 'a stranger only sees themselves');
  assert.deepEqual((await visitor('select user_id from locations').catch(() => ({ rows: [] }))).rows, []);
  assert.deepEqual((await loggedOut('select user_id from locations')).rows, []);
  // Blocked, either way.
  await friend(db, users[0], users[3]);
  await db.query('insert into blocks(blocker_id, blocked_id) values($1, $2)', [users[0], users[3]]);
  assert.deepEqual(await seenWho(3), [users[3]]);
  assert.deepEqual(await seenWho(0), [users[0], users[1]]);
  await db.query('delete from blocks');
  await db.query('insert into blocks(blocker_id, blocked_id) values($1, $2)', [users[3], users[0]]);
  assert.deepEqual(await seenWho(3), [users[3]]);
  assert.deepEqual(await seenWho(0), [users[0], users[1]]);
  // Hidden from the map: turning sharing off deletes the spot.
  await shareOn(0, false);
  assert.deepEqual(await seenWho(1), [users[1]]);
  assert.equal(await stored(0), undefined);
});

test('A banned account is on nobody\'s map and sees nobody; the lives rule keeps an older one-tap add away from an under-18', async () => {
  await adults(0, 1, 2);
  await birthday(3, 14);
  for (const i of [0, 1, 2, 3]) { await shareOn(i); await save(i); }
  await friend(db, users[0], users[1]);
  await db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [users[0]]);
  assert.deepEqual(await seenWho(1), [users[1]]);
  assert.deepEqual(await seenWho(0), [users[0]]);
  await db.query('update auth.users set banned_until = null where id = $1', [users[0]]);
  assert.deepEqual(await seenWho(1), [users[0], users[1]]);
  // The teen: person 1 added them in one tap long ago (never said yes to); person 2 is a friend they said yes to.
  await friend(db, users[1], users[3]);
  await friend(db, users[2], users[3]);
  await db.query('insert into private.live_unconfirmed_friends(teen, other) values($1, $2)', [users[3], users[1]]);
  assert.ok(!(await seenWho(1)).includes(users[3]), 'the one-tap adult doesn\'t see the teen');
  assert.ok((await seenWho(2)).includes(users[3]), 'a friend the teen said yes to does');
  assert.ok((await seenWho(3)).includes(users[1]), 'the teen still sees the adult');
});

test('A spot that wasn\'t updated for 24 hours is no longer shown to friends; the tidy-up deletes it', async () => {
  await adults(0, 1);
  for (const i of [0, 1]) { await shareOn(i); await save(i); }
  await friend(db, users[0], users[1]);
  const age = async (hours) => {
    await db.exec('alter table locations disable trigger locations_prepare');
    await db.query('update locations set updated_at = now() - make_interval(hours => $2) where user_id = $1', [users[0], hours]);
    await db.exec('alter table locations enable trigger locations_prepare');
  };
  await age(23);
  assert.deepEqual(await seenWho(1), [users[0], users[1]]);
  await db.query('select private.world_map_tidy()');
  assert.ok(await stored(0), 'not deleted before 24 hours');
  await age(25);
  assert.deepEqual(await seenWho(1), [users[1]], 'gone for the friend');
  assert.deepEqual(await seenWho(0), [users[0], users[1]], 'you still see your own');
  await db.query('select private.world_map_tidy()');
  assert.equal(await stored(0), undefined);
  assert.ok(await stored(1), 'a fresh one stays');
  // Opening the app saves a new one.
  await save(0);
  assert.deepEqual(await seenWho(1), [users[0], users[1]]);
});

test('Only you can change your choice: another account, a logged-out phone and visitors are refused', async () => {
  await adults(0);
  assert.equal(await outcome(setRough(0, true, users[1])), 'Your login has changed - please try again');
  assert.equal(await outcome(setRough(0, true, null)), 'Your login has changed - please try again');
  assert.equal(await outcome(loggedOut('select set_rough_area(true, $1)', [users[0]])), 'Please log in again');
  assert.equal(await outcome(loggedOut('select my_location_settings()')), 'Please log in again');
  assert.match(await outcome(visitor('select set_rough_area(true, $1)', [users[0]])), /permission denied/);
  assert.match(await outcome(visitor('select my_location_settings()')), /permission denied/);
  assert.deepEqual(await settings(0), { rough_area: false, can_choose: true });
  // Nobody can save a spot for someone else, or while hidden.
  await adults(1);
  assert.match(await outcome(rpc(1, 'insert into locations(user_id, latitude, longitude) values($1, 1, 1)', [users[0]])), /row-level security/);
  assert.match(await outcome(save(1)), /row-level security/);
});

test('The emergency off switch hides the choice from the app, spots stay rough, and running the file again brings it back', async () => {
  await adults(0);
  await shareOn(0);
  await setRough(0, true);
  await db.exec('revoke execute on function public.my_location_settings() from authenticated');
  assert.match(await outcome(settings(0)), /permission denied/);
  await save(0);
  assert.equal((await stored(0)).rough, true);
  await applyMigrationFile(db, MIGRATION);
  assert.deepEqual(await settings(0), { rough_area: true, can_choose: true });
});

test('Deleting an account deletes its spot and its choice', async () => {
  await adults(0);
  await shareOn(0);
  await setRough(0, true);
  await save(0);
  await db.query('delete from auth.users where id = $1', [users[0]]);
  assert.equal((await one('select count(*)::int as n from locations')).n, 0);
  assert.equal((await one('select count(*)::int as n from private.location_settings')).n, 0);
});
