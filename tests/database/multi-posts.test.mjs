// Posts with several photos and videos (20270127000000_multi_posts.sql): the first one stays in the old columns,
// the others ride in "more". The server checks the list, and the extra files follow the post's privacy rules.
// Every check runs all migrations in a local, in-memory PostgreSQL (PGlite). Invented users only.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { asUser, createLocalDatabase, friend, seedUsers } from './local-db.mjs';

let db;
let users;
before(async () => {
  db = await createLocalDatabase();
  // The storage rule can't be called by the app directly; this stand-in asks it as the logged-in person, the way
  // the storage policy does.
  await db.exec(`
    create or replace function public.private_can_read(object_name text) returns boolean
    language sql stable security definer set search_path = '' as $$ select private.can_read_media(object_name) $$;
    grant execute on function public.private_can_read(text) to authenticated;`);
});
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects, net.sent restart identity; truncate private.media_cleanup_claims, private.media_deferred_deletions;');
  users = await seedUsers(db, 8);
});

const POSTER = 0;
const FRIEND = 1;
const STRANGER = 2;
const rpc = (i, sql, args = []) => asUser(db, users[i], (tx) => tx.query(sql, args));
const server = (sql, args = []) => asUser(db, null, (tx) => tx.query(sql, args), 'service_role');
const canRead = async (i, path) => (await rpc(i, 'select private_can_read($1) as ok', [path])).rows[0].ok;
const claimed = async () => (await db.query('select object_name from private.media_cleanup_claims order by 1')).rows.map((r) => r.object_name);
const deferred = async () => (await db.query('select object_name from private.media_deferred_deletions order by 1')).rows.map((r) => r.object_name);

async function upload(i, ending = 'jpg', folder = 'posts') {
  const path = `${users[i]}/${folder}/${randomUUID()}.${ending}`;
  await rpc(i, "insert into storage.objects(bucket_id,name) values('media',$1)", [path]);
  return path;
}
const photo = async (i) => ({ media_path: await upload(i), media_type: 'photo', poster_path: null, overlay_path: null });
const video = async (i) => ({ media_path: await upload(i, 'mp4'), media_type: 'video', poster_path: await upload(i), overlay_path: await upload(i, 'png') });
async function post(i, more, extra = {}) {
  const fields = { user_id: users[i], media_path: await upload(i), more: JSON.stringify(more), ...extra };
  const keys = Object.keys(fields);
  return (await rpc(i, `insert into posts(${keys}) values(${keys.map((_, n) => `$${n + 1}`)}) returning *`, Object.values(fields))).rows[0];
}
const paths = (items) => items.flatMap((item) => [item.media_path, item.poster_path, item.overlay_path]).filter(Boolean);

test('A post with a photo and a video after the first: saved in order, and the server keeps the file list itself', async () => {
  const more = [await video(POSTER), await photo(POSTER)];
  const saved = await post(POSTER, more, { caption: 'Beach day' });
  assert.deepEqual(saved.more, more);
  assert.deepEqual(saved.more_paths, paths(more));
  assert.equal(saved.media_type, 'photo');

  // A plain post is as it always was.
  const plain = (await rpc(POSTER, 'insert into posts(user_id, media_path) values ($1, $2) returning more, more_paths', [users[POSTER], await upload(POSTER)])).rows[0];
  assert.deepEqual(plain, { more: [], more_paths: [] });
  // null counts as "no list".
  const nulled = (await rpc(POSTER, 'insert into posts(user_id, media_path, more) values ($1, $2, null) returning more, more_paths', [users[POSTER], await upload(POSTER)])).rows[0];
  assert.deepEqual(nulled, { more: [], more_paths: [] });

  // The app can't write the file list: the server works it out again.
  const forged = (await rpc(POSTER, 'update posts set more_paths = $2 where id = $1 returning more_paths', [saved.id, [`${users[STRANGER]}/posts/x.jpg`]])).rows[0];
  assert.deepEqual(forged.more_paths, paths(more));
  // Changing the caption leaves the list alone.
  const edited = (await rpc(POSTER, "update posts set caption = 'Beach day 2' where id = $1 returning more, more_paths", [saved.id])).rows[0];
  assert.deepEqual(edited, { more, more_paths: paths(more) });
});

test('The server says no to a list that is too long, misshapen, on a drop, or points at files that are not yours', async () => {
  const mine = await photo(POSTER);
  const nine = [];
  for (let i = 0; i < 9; i++) nine.push(await photo(POSTER));
  assert.equal((await post(POSTER, nine)).more.length, 9, '9 extra (10 in all) is fine');
  await assert.rejects(() => post(POSTER, [...nine, mine]), /up to 10 photos and videos/);

  const theirs = await photo(STRANGER);
  const bad = [
    [{ ...mine, media_type: 'gif' }, /could not be saved/],
    [{ media_type: 'photo' }, /could not be saved/],
    [{ ...mine, extra: 'x' }, /could not be saved/],
    ['just-a-path', /could not be saved/],
    [{ ...mine, poster_path: 7 }, /could not be saved/],
    [theirs, /could not be saved/],
    [{ ...mine, media_path: `${users[POSTER]}/snaps/a.jpg` }, /could not be saved/],
    [{ ...mine, media_path: `${users[POSTER]}/posts/deeper/a.jpg` }, /could not be saved/],
    [{ ...mine, media_path: `${users[POSTER]}/posts/` }, /could not be saved/],
    [{ ...mine, poster_path: theirs.media_path }, /could not be saved/],
  ];
  for (const [item, why] of bad) await assert.rejects(() => post(POSTER, [item]), why, JSON.stringify(item));
  await assert.rejects(() => post(POSTER, { media_path: mine.media_path }), /could not be saved/, 'not a list');
  await assert.rejects(() => post(POSTER, [mine, mine]), /twice/);
  const first = await upload(POSTER);
  await assert.rejects(
    () => rpc(POSTER, 'insert into posts(user_id, media_path, more) values ($1, $2, $3)', [users[POSTER], first, JSON.stringify([{ ...mine, media_path: first }])]),
    /twice/);

  // A drop is always one photo or video – also when the list is added afterwards.
  // (A time zone where today's drop is surely over – 11pm there – so the server takes a drop now.)
  const utcMinutes = (await db.query("select (extract(hour from now() at time zone 'utc') * 60 + extract(minute from now() at time zone 'utc'))::int as m")).rows[0].m;
  let offset = 23 * 60 - utcMinutes;
  if (offset < -720) offset += 1440;
  if (offset > 840) offset -= 1440;
  await assert.rejects(() => post(POSTER, [mine], { drop_offset_minutes: offset }), /A drop is one photo or video/);
  const drop = await post(POSTER, [], { drop_offset_minutes: offset });
  assert.ok(drop.drop_day);
  await assert.rejects(() => rpc(POSTER, 'update posts set more = $2 where id = $1', [drop.id, JSON.stringify([mine])]), /A drop is one photo or video/);
  await assert.rejects(
    () => rpc(POSTER, 'update posts set more = $2, drop_day = null, drop_offset_minutes = null where id = $1', [drop.id, JSON.stringify([mine])]),
    /A drop is one photo or video/);

  // Nobody can add a list to someone else's post.
  const other = await post(STRANGER, []);
  await friend(db, users[POSTER], users[STRANGER]);
  const changed = await rpc(POSTER, 'update posts set more = $2 where id = $1 returning id', [other.id, JSON.stringify([mine])]);
  assert.equal(changed.rows.length, 0);
});

test('The extra files open for exactly the people who can see the post', async () => {
  await db.query('update profiles set is_private = true where id = $1', [users[POSTER]]);
  await friend(db, users[POSTER], users[FRIEND]);
  const more = [await video(POSTER), await photo(POSTER)];
  const saved = await post(POSTER, more);
  const all = [saved.media_path, ...paths(more)];

  for (const path of all) {
    assert.equal(await canRead(POSTER, path), true, 'the poster');
    assert.equal(await canRead(FRIEND, path), true, 'a friend');
    assert.equal(await canRead(STRANGER, path), false, 'a stranger (private account)');
  }
  // What the friend's phone gets includes the list; the stranger gets no row at all.
  assert.deepEqual((await rpc(FRIEND, 'select more from posts where id = $1', [saved.id])).rows[0].more, more);
  assert.equal((await rpc(STRANGER, 'select more from posts where id = $1', [saved.id])).rows.length, 0);

  // A file that was uploaded but is in no post stays closed to everyone else.
  const loose = await upload(POSTER);
  assert.equal(await canRead(FRIEND, loose), false);

  // Blocked: closed.
  await db.query('insert into blocks(blocker_id, blocked_id) values ($1, $2)', [users[POSTER], users[FRIEND]]);
  for (const path of all) assert.equal(await canRead(FRIEND, path), false, 'blocked');
  await db.query('delete from blocks');

  // Close friends only: a friend who isn't on the list can't open any of the files.
  const close = await post(POSTER, [await photo(POSTER)], { audience: 'close_friends' });
  assert.equal(await canRead(FRIEND, close.more_paths[0]), false);
  await db.query('insert into close_friends(owner, friend) values ($1, $2)', [users[POSTER], users[FRIEND]]);
  assert.equal(await canRead(FRIEND, close.more_paths[0]), true);

  // Someone else can't open your files by listing them in THEIR post (the server refuses the list).
  await assert.rejects(() => post(STRANGER, [more[1]]), /could not be saved/);

  // The post is deleted: the extra files are closed again.
  await rpc(POSTER, 'delete from posts where id = $1', [saved.id]);
  for (const path of paths(more)) assert.equal(await canRead(FRIEND, path), false, 'after the post is gone');
});

test('Deleting the post hands the extra files to the daily cleanup – also when an older app deletes it', async () => {
  const more = [await video(POSTER), await photo(POSTER)];
  const saved = await post(POSTER, more);
  const extra = paths(more).sort();

  // While the post is there, its files can't be deleted from under it.
  await assert.rejects(() => rpc(POSTER, "delete from storage.objects where bucket_id='media' and name=$1", [extra[0]]), /still in use/);

  // An older app only knows the first photo: it deletes the row, then the first file.
  await rpc(POSTER, 'delete from posts where id = $1', [saved.id]);
  assert.deepEqual(await deferred(), extra);
  assert.deepEqual(await claimed(), extra);
  await rpc(POSTER, "delete from storage.objects where bucket_id='media' and name=$1", [saved.media_path]);

  // The newer app also deletes the extra files itself: that is fine, and changes nothing.
  await rpc(POSTER, "delete from storage.objects where bucket_id='media' and name = any($1)", [extra]);
  assert.deepEqual(await deferred(), [...extra, saved.media_path].sort());

  // The daily cleanup then really removes them.
  const names = (await server('select name from claim_media_cleanup(1000)')).rows.map((r) => r.name).sort();
  assert.deepEqual(names, [...extra, saved.media_path].sort());
  await server("delete from storage.objects where bucket_id='media' and name = any($1)", [names]);
  assert.equal((await db.query("select count(*)::int as n from storage.objects where bucket_id='media'")).rows[0].n, 0);
  assert.deepEqual(await deferred(), []);

  // Files that are already gone leave no notes behind.
  const again = await post(POSTER, [await photo(POSTER)]);
  await db.query('delete from storage.objects where name = any($1)', [again.more_paths]).catch(() => null);
});

test('A reported post keeps ALL its photos and videos as evidence, and they survive the delete', async () => {
  await friend(db, users[POSTER], users[FRIEND]);
  const more = [await video(POSTER), await photo(POSTER)];
  const saved = await post(POSTER, more);
  const all = [saved.media_path, ...paths(more)].sort();

  await rpc(FRIEND, 'insert into reports(reporter_id,reported_user_id,content_type,content_id,reason) values($1,$2,$3,$4,$5)',
    [users[FRIEND], users[POSTER], 'post', saved.id, 'spam']);
  const kept = (await db.query('select object_name from private.report_media_evidence order by 1')).rows.map((r) => r.object_name);
  assert.deepEqual(kept, all);

  // The poster deletes the post and its files: the cleanup leaves the files a report still needs.
  await rpc(POSTER, 'delete from posts where id = $1', [saved.id]);
  await rpc(POSTER, "delete from storage.objects where bucket_id='media' and name = any($1)", [all]);
  const names = (await server('select name from claim_media_cleanup(1000)')).rows.map((r) => r.name);
  assert.deepEqual(names, []);
  assert.equal((await db.query('select count(*)::int as n from storage.objects where name = any($1)', [all])).rows[0].n, all.length);
  // …and they look deleted to the poster.
  assert.equal((await rpc(POSTER, 'select name from storage.objects where name = any($1)', [all])).rows.length, 0);
});

test('A file that the cleanup already took can\'t be put in a new post\'s list', async () => {
  const gone = await photo(POSTER);
  const saved = await post(POSTER, [gone]);
  await rpc(POSTER, 'delete from posts where id = $1', [saved.id]);
  await assert.rejects(() => post(POSTER, [gone]), /expired/);
});

test('The migration can be run again, and the helper can\'t be called from the app', async () => {
  const more = [await photo(POSTER)];
  const saved = await post(POSTER, more);
  const file = readFileSync(new URL('../../supabase/migrations/20270127000000_multi_posts.sql', import.meta.url), 'utf8');
  const before = (await db.query("select md5(pg_get_functiondef('private.can_read_media(text)'::regprocedure)) as h")).rows[0].h;
  await db.exec(file);
  const after = (await db.query("select md5(pg_get_functiondef('private.can_read_media(text)'::regprocedure)) as h")).rows[0].h;
  assert.equal(after, before, 'the second run changes nothing');
  assert.deepEqual((await db.query('select more, more_paths from posts where id = $1', [saved.id])).rows[0], { more, more_paths: paths(more) });

  await assert.rejects(() => rpc(POSTER, "select private.post_more_paths('[]'::jsonb)"), /permission denied/i);
  assert.deepEqual((await db.query(`select private.post_more_paths('"x"'::jsonb) as a, private.post_more_paths(null) as b, private.post_more_paths('[1, "x", {"media_path": "p"}]'::jsonb) as c`)).rows[0],
    { a: [], b: [], c: ['p'] });
});
