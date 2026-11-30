// World map 🌍, part 2 (supabase/migrations/20270113000000_check_ins.sql): check-ins 📍, My map and the ranking 🏆.
// A check-in is a photo with a spot that friends see for 24 hours. The server decides everything that matters:
// who sees it, how exact its spot is, whether a place name may show, the 10 a day, and when it's over.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite) with invented users.
// Nothing here talks to a live project.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { applyMigrationFile, asUser, createLocalDatabase, friend, seedUsers } from './local-db.mjs';

const MIGRATION = '20270113000000_check_ins.sql';
const HOME = { lat: 43.518312, lng: -79.877421 };
const GONE = 'This check-in is gone';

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
const count = async (sql, args = []) => (await one(`select count(*)::int as n from ${sql}`, args)).n;
const birthday = (i, years) => rpc(i, 'select set_birthday((current_date - make_interval(years => $1))::date)', [years]);
const adults = async (...people) => { for (const i of people) await birthday(i, 30); };
const shareOn = (i, on = true) => rpc(i, 'update profiles set location_sharing = $2 where id = $1', [users[i], on]);
// Uploads a photo into person i's own folder of the check-ins store, the way the app does.
const upload = async (i, path = `${users[i]}/${randomUUID()}.jpg`) => {
  await rpc(i, "insert into storage.objects(bucket_id, name) values('check-ins', $1)", [path]);
  return path;
};
// Posts a check-in as the app does. Gives back what the server saved.
const post = async (i, changes = {}) => {
  const c = { id: randomUUID(), place: 'Rattlesnake Point', area: 'Milton', city: 'Milton', ...HOME, audience: 'friends', expected: users[i], ...changes };
  const photo = 'photo' in c ? c.photo : await upload(i);
  return (await rpc(i, 'select post_check_in($1, $2, $3, $4, $5, $6, $7, $8, $9) as c',
    [c.id, photo, c.place, c.area, c.city, c.lat, c.lng, c.audience, c.expected])).rows[0].c;
};
const feed = async (i) => (await rpc(i, 'select check_ins_feed() as f')).rows[0].f;
const feedIds = async (i) => (await feed(i)).map((c) => c.id);
// Can person i get this photo? (Storage only hands out files the person can "see" in storage.objects.)
const canGet = async (i, path) => (await rpc(i, 'select count(*)::int as n from storage.objects where name = $1', [path])).rows[0].n === 1;
const stored = (id) => one('select * from check_ins where id = $1', [id]);
// Pretends time went by for one check-in (both times, so the 24-hour check holds).
const goBack = (id, hours) => db.query(
  'update check_ins set created_at = created_at - make_interval(hours => $2), expires_at = expires_at - make_interval(hours => $2) where id = $1', [id, hours]);
const km = (a, b) => {
  const rad = Math.PI / 180;
  return Math.hypot((b.longitude - a.lng) * rad * Math.cos(a.lat * rad), (b.latitude - a.lat) * rad) * 6371;
};

test('Running the migration again changes nothing; the tables can\'t be read or written through the app', async () => {
  await adults(0);
  const mine = await post(0);
  await applyMigrationFile(db, MIGRATION);
  await applyMigrationFile(db, MIGRATION);
  assert.deepEqual(await feedIds(0), [mine.id]);
  assert.deepEqual((await db.query("select schedule, command from cron.job where jobname = 'peekaboo-check-ins-tidy'")).rows,
    [{ schedule: '29 * * * *', command: 'select private.check_ins_tidy()' }]);
  assert.deepEqual(await one("select public, allowed_mime_types from storage.buckets where id = 'check-ins'"), { public: false, allowed_mime_types: ['image/jpeg'] });
  for (const table of ['check_ins', 'check_in_reactions', 'private.check_in_log', 'private.check_in_places']) {
    for (const run of [rpc(0, `select * from ${table}`), visitor(`select * from ${table}`),
      rpc(0, `delete from ${table}`)]) {
      assert.match(await outcome(run), /permission denied/, table);
    }
  }
  // The cleanup list is only for the server's own key.
  assert.match(await outcome(rpc(0, 'select check_in_cleanup_candidates()')), /permission denied/);
});

test('Friends see a check-in and its photo; a stranger, a waiting request and visitors see nothing', async () => {
  await adults(0, 1, 2, 3);
  await friend(db, users[0], users[1]);
  await db.query("insert into friendships(requester_id, addressee_id, status) values($1, $2, 'pending')", [users[2], users[0]]);
  const c = await post(0);
  assert.equal(c.mine, true);
  assert.deepEqual(await feedIds(0), [c.id]);
  assert.deepEqual(await feedIds(1), [c.id]);
  const [theirs] = await feed(1);
  assert.deepEqual([theirs.mine, theirs.place_name, theirs.area_name, theirs.audience, theirs.reactions], [false, 'Rattlesnake Point', 'Milton', null, null]);
  assert.equal(await canGet(1, c.photo_path), true);
  assert.equal(await canGet(0, c.photo_path), true);
  for (const stranger of [2, 3]) {
    assert.deepEqual(await feedIds(stranger), []);
    assert.equal(await canGet(stranger, c.photo_path), false);
    assert.equal(await outcome(rpc(stranger, 'select react_to_check_in($1, $2, $3)', [c.id, '🔥', users[stranger]])), GONE);
    assert.match(await outcome(rpc(stranger, 'select report_check_in($1, $2, $3, $4)', [c.id, 'Spam', null, users[stranger]])), /gone or you can't see it/);
  }
  assert.match(await outcome(visitor('select check_ins_feed()')), /permission denied/);
  assert.equal(await outcome(loggedOut('select check_ins_feed()')), 'Please log in again');
  assert.equal((await visitor("select count(*)::int as n from storage.objects where bucket_id = 'check-ins'")).rows[0].n, 0);
});

test('Blocked (either way), banned, and the lives rule: nothing of the check-in, not even its photo', async () => {
  await adults(0, 1, 2);
  await birthday(3, 15);
  for (const i of [1, 2]) await friend(db, users[0], users[i]);
  const c = await post(0);
  // Blocked, either way.
  await db.query('insert into blocks(blocker_id, blocked_id) values($1, $2)', [users[0], users[1]]);
  await db.query('insert into blocks(blocker_id, blocked_id) values($1, $2)', [users[2], users[0]]);
  for (const i of [1, 2]) {
    assert.deepEqual(await feedIds(i), []);
    assert.equal(await canGet(i, c.photo_path), false);
  }
  await db.query('delete from blocks');
  assert.deepEqual(await feedIds(1), [c.id]);
  // A banned poster's check-in shows to nobody; a banned friend sees nobody's.
  await db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [users[0]]);
  assert.deepEqual(await feedIds(1), []);
  assert.equal(await canGet(1, c.photo_path), false);
  assert.equal(await outcome(post(0)), 'Check-ins aren\'t available on your account right now.');
  await db.query('update auth.users set banned_until = null');
  await db.query("update auth.users set banned_until = now() + interval '30 days' where id = $1", [users[1]]);
  assert.deepEqual(await feedIds(1), []);
  await db.query('update auth.users set banned_until = null');
  // The teen's check-in: an older one-tap add never sees it; a friend they said yes to does.
  await friend(db, users[1], users[3]);
  await friend(db, users[2], users[3]);
  await db.query('insert into private.live_unconfirmed_friends(teen, other) values($1, $2)', [users[3], users[1]]);
  const teens = await post(3);
  assert.ok(!(await feedIds(1)).includes(teens.id));
  assert.equal(await canGet(1, teens.photo_path), false);
  assert.ok((await feedIds(2)).includes(teens.id));
});

test('Close friends only: the other friends don\'t see it, and it never shows in a number', async () => {
  await adults(0, 1, 2);
  for (const i of [0, 1, 2]) await shareOn(i);
  for (const i of [1, 2]) await friend(db, users[0], users[i]);
  await db.query('insert into close_friends(owner, friend) values($1, $2)', [users[0], users[1]]);
  const c = await post(0, { audience: 'close_friends' });
  assert.equal(c.audience, 'close_friends');
  assert.deepEqual(await feedIds(1), [c.id]);
  assert.deepEqual(await feedIds(2), []);
  assert.equal(await canGet(2, c.photo_path), false);
  // The ranking counts only check-ins shared with all friends – for everyone, the poster too.
  const ranking = (await rpc(2, 'select check_in_ranking() as r')).rows[0].r;
  assert.equal(ranking.find((r) => r.user_id === users[0]).check_ins, 0);
  assert.equal((await rpc(0, 'select my_map_stats() as s')).rows[0].s.week, 1, 'your own counter has all of yours');
  assert.equal(await outcome(post(0, { audience: 'everyone' })), 'Pick who can see it: friends or close friends.');
});

test('The spot: exact only for an adult who shares their exact spot and picked a place; rough otherwise; none when hidden', async () => {
  await adults(0, 1);
  await friend(db, users[0], users[1]);
  // Hidden from the map: no spot is saved at all – friends see it in the list only.
  const hidden = await post(0);
  assert.deepEqual([hidden.latitude, hidden.longitude], [null, null]);
  assert.deepEqual([(await stored(hidden.id)).latitude, (await stored(hidden.id)).longitude], [null, null]);
  await shareOn(0);
  const exact = await post(0);
  assert.deepEqual([exact.latitude, exact.longitude, exact.rough], [43.51831, -79.87742, false]);
  // "Just the area": a rough spot, even for an exact sharer.
  const area = await post(0, { place: null });
  assert.equal(area.rough, true);
  assert.ok(km(HOME, area) > 0.05 && km(HOME, area) < 1.7);
  assert.notEqual((await stored(area.id)).latitude, HOME.lat);
  // Rough area on: rough, with a place too.
  await rpc(0, 'select set_rough_area(true, $1)', [users[0]]);
  const rough = await post(0);
  assert.deepEqual([rough.rough, rough.latitude, rough.longitude], [true, area.latitude, area.longitude]);
  assert.equal(await count('check_ins where latitude = $1 or longitude = $2', [HOME.lat, HOME.lng]), 0, 'the full exact spot is never stored');
  // Going hidden later takes the spots off the map for friends (the list stays).
  await shareOn(0, false);
  for (const c of await feed(1)) assert.deepEqual([c.latitude, c.longitude], [null, null]);
  assert.equal((await feed(1)).length, 4);
  // A spot that isn't on Earth is not saved.
  await shareOn(0);
  assert.equal((await post(0, { lat: 200, lng: 5 })).latitude, null);
});

test('Under 18 (or no birthday saved): only the area – a place name is dropped, and the spot is always rough', async () => {
  await birthday(0, 16);
  for (const i of [0, 1]) {
    await shareOn(i);
    const c = await post(i);
    assert.deepEqual([c.place_name, c.area_name, c.rough], [null, 'Milton', true]);
    assert.equal((await stored(c.id)).place_name, null);
    assert.notEqual((await stored(c.id)).latitude, HOME.lat);
  }
});

test('Place names: never a street address, a school, a daycare, a playground or a hospital – the check-in goes with just the area', async () => {
  await adults(0);
  const dropped = ['123 Main St', '55 Ontario Street South', 'Unit 4, Derry Rd', 'Apt 12 Maple Towers', '#204', 'Milton District High School',
    'Sunny Day Care', 'Little Stars Daycare', 'Optimist Park Playground', 'Milton District Hospital', 'Walk-in Clinic', 'École élémentaire Saint-Nicolas',
    'Hôpital général', 'Kids Zone Preschool', 'at 9 Elm Rd tonight'];
  for (const place of dropped) {
    assert.equal(await one('select private.check_in_place_ok($1) as ok', [place]).then((r) => r.ok), false, place);
  }
  const kept = ['Rattlesnake Point', 'Milton Mall', "Tim Hortons", 'Pearson Airport', 'Kelso Beach', 'The 6ix Café', 'Streetsville Pub', 'Schooner Bar', 'Hospitality Lounge'];
  for (const place of kept) {
    assert.equal(await one('select private.check_in_place_ok($1) as ok', [place]).then((r) => r.ok), true, place);
  }
  const c = await post(0, { place: '123 Main St' });
  assert.deepEqual([c.place_name, c.area_name], [null, 'Milton']);
  assert.equal((await post(0, { place: '  Kelso   Beach ' })).place_name, 'Kelso Beach');
  // Too long: the place is dropped, a too-long area is refused.
  assert.equal((await post(0, { place: 'x'.repeat(61) })).place_name, null);
  assert.equal(await outcome(post(0, { area: 'x'.repeat(61) })), 'Pick an area for your check-in.');
  assert.equal(await outcome(post(0, { area: '   ' })), 'Pick an area for your check-in.');
  assert.equal(await outcome(post(0, { place: 'x'.repeat(5000) })), 'That place name is too long.');
});

test('The word filter refuses a slur in a place or an area name', async () => {
  await adults(0);
  const slur = (await one("select word from private.blocked_words where place = 'content' limit 1").catch(() => null))?.word;
  if (!slur) return; // (the list is empty in this copy of the database)
  assert.match(await outcome(post(0, { place: `${slur} bar` })), /./);
  assert.notEqual(await outcome(post(0, { area: slur })), 'ok');
  assert.equal(await count('check_ins'), 0);
});

test('After 24 hours it is gone: not in the list, the photo can\'t be opened, and the tidy-up and cleanup remove it', async () => {
  await adults(0, 1);
  await friend(db, users[0], users[1]);
  const c = await post(0);
  const fresh = await post(0);
  assert.ok(new Date(c.expires_at) - new Date(c.created_at) === 24 * 3_600_000);
  await goBack(c.id, 23);
  assert.ok((await feedIds(1)).includes(c.id));
  await goBack(c.id, 2);
  assert.deepEqual(await feedIds(1), [fresh.id]);
  assert.deepEqual(await feedIds(0), [fresh.id], 'gone for you too');
  assert.equal(await canGet(1, c.photo_path), false);
  assert.equal(await outcome(rpc(1, 'select react_to_check_in($1, $2, $3)', [c.id, '🔥', users[1]])), GONE);
  // Before the tidy-up the row is still there, so the file is not on the cleanup list yet.
  await db.query("update storage.objects set created_at = now() - interval '3 hours'");
  const candidates = async () => (await asUser(db, null, (tx) => tx.query('select check_in_cleanup_candidates() as name'), 'service_role')).rows.map((r) => r.name);
  assert.deepEqual(await candidates(), []);
  await db.query('select private.check_ins_tidy()');
  assert.equal(await stored(c.id), undefined);
  assert.ok(await stored(fresh.id), 'one that is still up stays');
  assert.deepEqual(await candidates(), [c.photo_path]);
  // A photo that was uploaded but never posted is cleaned up too – but not in its first 2 hours.
  const orphan = await upload(0);
  assert.deepEqual(await candidates(), [c.photo_path]);
  await db.query("update storage.objects set created_at = now() - interval '3 hours' where name = $1", [orphan]);
  assert.deepEqual((await candidates()).sort(), [c.photo_path, orphan].sort());
  // Nothing may last longer than 24 hours, whatever is saved.
  assert.match(await outcome(db.query("update check_ins set expires_at = created_at + interval '25 hours' where id = $1", [fresh.id])), /check_ins_one_day/);
});

test('10 check-ins a day; a deleted one still counts; the count is per person', async () => {
  await adults(0, 1);
  const first = await post(0);
  await rpc(0, 'select delete_check_in($1, $2)', [first.id, users[0]]);
  for (let n = 0; n < 9; n++) await post(0);
  assert.equal((await rpc(0, 'select my_map_stats() as s')).rows[0].s.left_today, 0);
  assert.equal(await outcome(post(0)), 'You\'ve checked in 10 times today – try again tomorrow. 🙏');
  assert.equal(await count('check_ins where user_id = $1', [users[0]]), 9);
  assert.equal((await post(1)).mine, true, 'someone else is not held back');
  // A day later there is room again.
  await db.query("update private.check_in_log set at = at - interval '25 hours' where user_id = $1", [users[0]]);
  assert.equal((await post(0)).mine, true);
});

test('A send that is tried twice stays one check-in; the photo must be your own and really uploaded', async () => {
  await adults(0, 1);
  const id = randomUUID();
  const photo = await upload(0);
  const first = await post(0, { id, photo });
  const again = await post(0, { id, photo, place: 'Somewhere Else' });
  assert.deepEqual(again, first);
  assert.equal(await count('check_ins'), 1);
  assert.equal(await count('private.check_in_log'), 1);
  // Someone else's id, someone else's photo, a photo that isn't there.
  assert.equal(await outcome(post(1, { id })), 'Something went wrong – please try again.');
  assert.equal(await outcome(post(1, { photo: await upload(0) })), 'The photo didn\'t upload – please try again.');
  assert.equal(await outcome(post(1, { photo: `${users[1]}/nothing.jpg` })), 'The photo didn\'t upload – please try again.');
  assert.match(await outcome(rpc(1, "insert into storage.objects(bucket_id, name) values('check-ins', $1)", [`${users[0]}/sneaky.jpg`])), /row-level security/);
  // The account the screen belongs to.
  assert.equal(await outcome(post(0, { expected: users[1] })), 'Your login has changed - please try again');
  assert.equal(await outcome(loggedOut('select post_check_in($1, $2, $3, $4, $5, $6, $7, $8, $9)', [randomUUID(), 'x', null, 'a', null, 1, 1, 'friends', users[0]])), 'Please log in again');
});

test('Reactions: one each, changeable, taken back; only the owner is told who reacted; not on your own', async () => {
  await adults(0, 1, 2);
  for (const i of [1, 2]) await friend(db, users[0], users[i]);
  const c = await post(0);
  const react = (i, emoji) => rpc(i, 'select react_to_check_in($1, $2, $3)', [c.id, emoji, users[i]]);
  await react(1, '🔥');
  await react(1, '❤️');
  await react(2, '😂');
  assert.equal((await feed(1))[0].my_reaction, '❤️');
  assert.equal((await feed(1))[0].reactions, null, 'a friend isn\'t told who else reacted');
  assert.deepEqual((await feed(0))[0].reactions.map((r) => [r.user_id, r.emoji]), [[users[1], '❤️'], [users[2], '😂']]);
  await react(1, null);
  assert.equal((await feed(1))[0].my_reaction, null);
  assert.equal(await outcome(react(1, '💩')), 'Pick one of the reactions');
  assert.equal(await outcome(react(0, '🔥')), GONE);
  assert.equal(await outcome(rpc(1, 'select react_to_check_in($1, $2, $3)', [c.id, '🔥', users[2]])), 'Your login has changed - please try again');
  // Someone who blocked the owner afterwards is no longer in the owner's list of reactions.
  await db.query('insert into blocks(blocker_id, blocked_id) values($1, $2)', [users[2], users[0]]);
  assert.deepEqual((await feed(0))[0].reactions, []);
});

test('Delete your own any time; nobody else can', async () => {
  await adults(0, 1);
  await friend(db, users[0], users[1]);
  const c = await post(0);
  await rpc(1, 'select delete_check_in($1, $2)', [c.id, users[1]]);
  assert.deepEqual(await feedIds(1), [c.id]);
  assert.equal(await outcome(rpc(0, 'select delete_check_in($1, $2)', [c.id, users[1]])), 'Your login has changed - please try again');
  await rpc(0, 'select delete_check_in($1, $2)', [c.id, users[0]]);
  assert.deepEqual(await feedIds(1), []);
  assert.equal(await stored(c.id), undefined);
  assert.equal(await canGet(1, c.photo_path), false);
  assert.equal((await rpc(0, 'select my_map_stats() as s')).rows[0].s.week, 0, 'a deleted one no longer counts this week');
});

test('A report is filed about the person, and the check-in is kept (hidden once it ends) for the review', async () => {
  await adults(0, 1);
  await friend(db, users[0], users[1]);
  const c = await post(0);
  await rpc(1, 'select report_check_in($1, $2, $3, $4)', [c.id, 'Nudity', 'not ok', users[1]]);
  const report = await one('select reporter_id, reported_user_id, content_type, reason, details from reports');
  assert.deepEqual([report.reporter_id, report.reported_user_id, report.content_type, report.reason], [users[1], users[0], 'user', 'Nudity']);
  assert.match(report.details, new RegExp(`^Check-in ${c.id} at Rattlesnake Point, Milton \\(photo: check-ins/${c.photo_path}\\)\\nnot ok$`));
  assert.equal(await outcome(rpc(0, 'select report_check_in($1, $2, $3, $4)', [c.id, 'Spam', null, users[0]])), 'This can\'t be reported - it is gone or you can\'t see it');
  // The owner deletes it: it ends at once for everyone, but the row and the photo stay for the review.
  await rpc(0, 'select delete_check_in($1, $2)', [c.id, users[0]]);
  assert.deepEqual(await feedIds(1), []);
  assert.deepEqual(await feedIds(0), []);
  await db.query('select private.check_ins_tidy()');
  assert.ok(await stored(c.id));
  // After the 14 days it goes.
  await db.query("update check_ins set held_until = now() - interval '1 minute'");
  await db.query('select private.check_ins_tidy()');
  assert.equal(await stored(c.id), undefined);
});

test('The ranking: you and your friends who are on the map, by this week\'s check-ins – never a stranger, a blocked person or someone hidden', async () => {
  await adults(0, 1, 2, 3, 4, 5);
  for (const i of [0, 1, 2, 3, 4, 5]) await shareOn(i);
  for (const i of [1, 2, 3, 5]) await friend(db, users[0], users[i]);
  await post(1); await post(1); await post(1);
  await post(0); await post(0);
  await post(2);
  await post(4);                                   // a stranger
  await post(5);
  await db.query('insert into blocks(blocker_id, blocked_id) values($1, $2)', [users[5], users[0]]);
  await shareOn(3, false);                         // a friend who is hidden from the map
  const ranking = async (i) => (await rpc(i, 'select check_in_ranking() as r')).rows[0].r;
  assert.deepEqual((await ranking(0)).map((r) => [r.user_id, r.check_ins, r.place, r.me]), [
    [users[1], 3, 1, false], [users[0], 2, 2, true], [users[2], 1, 3, false]]);
  const stats = async (i) => (await rpc(i, 'select my_map_stats() as s')).rows[0].s;
  assert.deepEqual(await stats(0), { week: 2, places: 1, cities: ['Milton'], rank: 2, ranked: 3, left_today: 8 });
  // Hidden yourself: you're in nobody's ranking, and you have no place.
  await shareOn(0, false);
  assert.equal((await stats(0)).rank, null);
  assert.ok(!(await ranking(1)).some((r) => r.user_id === users[0]));
  assert.ok(!(await ranking(0)).some((r) => r.me));
  await shareOn(0);
  // It starts fresh every Monday: last week's don't count (they are still within the 8 days kept).
  await db.query("update private.check_in_log set at = private.check_in_week_start() - interval '1 hour' where user_id = $1", [users[1]]);
  assert.deepEqual((await ranking(0)).map((r) => [r.user_id, r.check_ins, r.place]), [[users[0], 2, 1], [users[2], 1, 2], [users[1], 0, 3]]);
  // Notes older than 8 days are deleted by the tidy-up.
  await db.query("update private.check_in_log set at = now() - interval '9 days' where user_id = $1", [users[1]]);
  await db.query('select private.check_ins_tidy()');
  assert.equal(await count('private.check_in_log where user_id = $1', [users[1]]), 0);
  assert.match(await outcome(visitor('select check_in_ranking()')), /permission denied/);
  assert.match(await outcome(visitor('select my_map_stats()')), /permission denied/);
});

test('Places are the cities of your own check-ins, each once; "Clear my places" forgets them', async () => {
  await adults(0, 1);
  await post(0);
  await post(0);
  await post(0, { area: 'Trinity Bellwoods', city: 'Toronto' });
  await post(0, { city: null });
  await post(1, { city: 'Oakville' });
  const stats = async (i) => (await rpc(i, 'select my_map_stats() as s')).rows[0].s;
  assert.deepEqual([(await stats(0)).places, (await stats(0)).cities.sort()], [2, ['Milton', 'Toronto']]);
  assert.equal(await outcome(rpc(0, 'select clear_my_places($1)', [users[1]])), 'Your login has changed - please try again');
  await rpc(0, 'select clear_my_places($1)', [users[0]]);
  assert.deepEqual([(await stats(0)).places, (await stats(0)).cities], [0, []]);
  assert.equal((await stats(1)).places, 1, 'someone else\'s list is untouched');
  assert.equal((await stats(0)).week, 4, 'this week\'s count stays');
});

test('The emergency off switch hides it from the app, and running the file again brings it back', async () => {
  await adults(0);
  await post(0);
  await db.exec('revoke execute on function public.check_ins_feed() from authenticated');
  const refused = await rpc(0, 'select check_ins_feed()').then(() => null, (error) => error);
  assert.equal(refused.code, '42501');
  await applyMigrationFile(db, MIGRATION);
  assert.equal((await feed(0)).length, 1);
});

test('Deleting an account removes its check-ins, reactions, notes and places', async () => {
  await adults(0, 1);
  await friend(db, users[0], users[1]);
  const c = await post(0);
  const theirs = await post(1);
  await rpc(1, 'select react_to_check_in($1, $2, $3)', [c.id, '🔥', users[1]]);
  await rpc(0, 'select react_to_check_in($1, $2, $3)', [theirs.id, '🔥', users[0]]);
  await db.query('delete from auth.users where id = $1', [users[0]]);
  assert.equal(await count('check_ins where user_id = $1', [users[0]]), 0);
  assert.equal(await count('check_in_reactions'), 0);
  assert.equal(await count('private.check_in_log where user_id = $1', [users[0]]), 0);
  assert.equal(await count('private.check_in_places where user_id = $1', [users[0]]), 0);
  assert.equal(await count('check_ins'), 1, 'the other person\'s check-in stays');
  // Its photo has no check-in any more, so the daily cleanup takes it.
  await db.query("update storage.objects set created_at = now() - interval '3 hours'");
  const names = (await asUser(db, null, (tx) => tx.query('select check_in_cleanup_candidates() as name'), 'service_role')).rows.map((r) => r.name);
  assert.deepEqual(names, [c.photo_path]);
});
