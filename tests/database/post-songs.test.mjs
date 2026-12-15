// A song on a post 🎵 (20270128000000_post_songs.sql): five columns, like the profile song. Only whole songs with
// Apple's own links are saved. Every check runs all migrations in a local, in-memory PostgreSQL (PGlite).
// Invented users only.
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { asUser, createLocalDatabase, friend, seedUsers, wordFilterOn } from './local-db.mjs';

let db;
let users;
before(async () => { db = await createLocalDatabase(); await wordFilterOn(db); });
after(async () => { await db?.close(); });
beforeEach(async () => {
  await db.exec('truncate auth.users cascade; truncate storage.objects restart identity;');
  users = await seedUsers(db, 4);
});

const POSTER = 0;
const FRIEND = 1;
const STRANGER = 2;
const rpc = (i, sql, args = []) => asUser(db, users[i], (tx) => tx.query(sql, args));

const SONG = {
  song_title: 'Dancing Queen',
  song_artist: 'ABBA',
  song_artwork_url: 'https://is1-ssl.mzstatic.com/image/thumb/Music/v4/aa/bb/cc/cover.jpg/300x300bb.jpg',
  song_preview_url: 'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview/v4/aa/bb/preview.m4a',
  song_link_url: 'https://music.apple.com/us/album/dancing-queen/1422648512?i=1422648513&uo=4',
};

async function upload(i) {
  const path = `${users[i]}/posts/${randomUUID()}.jpg`;
  await rpc(i, "insert into storage.objects(bucket_id,name) values('media',$1)", [path]);
  return path;
}
async function post(i, extra = {}) {
  const fields = { user_id: users[i], media_path: await upload(i), ...extra };
  const keys = Object.keys(fields);
  return (await rpc(i, `insert into posts(${keys}) values(${keys.map((_, n) => `$${n + 1}`)}) returning *`, Object.values(fields))).rows[0];
}
const songOf = (row) => Object.fromEntries(Object.keys(SONG).map((key) => [key, row[key]]));

test('A post with a song keeps the song; a post without one has five empty fields', async () => {
  const saved = await post(POSTER, { caption: 'Summer', ...SONG });
  assert.deepEqual(songOf(saved), SONG);

  const plain = await post(POSTER);
  assert.deepEqual(songOf(plain), Object.fromEntries(Object.keys(SONG).map((key) => [key, null])));
});

test('The song is part of the post: whoever can see the post sees it, nobody else', async () => {
  await db.query('update profiles set is_private = true where id = $1', [users[POSTER]]);
  await friend(db, users[POSTER], users[FRIEND]);
  const saved = await post(POSTER, SONG);
  const seenBy = async (i) => (await rpc(i, 'select song_title, song_link_url from posts where id = $1', [saved.id])).rows;
  assert.deepEqual(await seenBy(FRIEND), [{ song_title: SONG.song_title, song_link_url: SONG.song_link_url }]);
  assert.deepEqual(await seenBy(STRANGER), []);
});

test('Half a song is refused', async () => {
  for (const missing of Object.keys(SONG)) {
    const half = { ...SONG };
    delete half[missing];
    await assert.rejects(post(POSTER, half), /posts_song_check/, `without ${missing}`);
  }
  await assert.rejects(post(POSTER, { song_title: 'Only a name' }), /posts_song_check/);
});

test('Only Apple links are saved – no strange link can ride on a post', async () => {
  const bad = [
    { song_artwork_url: 'https://evil.example/cover.jpg' },
    { song_artwork_url: 'https://evil.example/.mzstatic.com/cover.jpg' },
    { song_artwork_url: 'http://is1-ssl.mzstatic.com/cover.jpg' },
    { song_artwork_url: 'https://mzstatic.com.evil.example/cover.jpg' },
    { song_preview_url: 'https://evil.example/song.m4a' },
    { song_preview_url: 'https://audio.apple.com.evil.example/song.m4a' },
    { song_preview_url: 'javascript:alert(1)' },
    { song_link_url: 'https://evil.example/music.apple.com/' },
    { song_link_url: 'https://music.apple.com.evil.example/song' },
    { song_link_url: 'https://notmusic.apple.com/song' },
    { song_link_url: 'peekaboo://post/123' },
    { song_link_url: `https://music.apple.com/${'x'.repeat(1000)}` },
  ];
  for (const change of bad) {
    await assert.rejects(post(POSTER, { ...SONG, ...change }), /posts_song_check/, JSON.stringify(change));
  }
});

test('The name and artist can be 200 long, never empty and never longer', async () => {
  const long = await post(POSTER, { ...SONG, song_title: 'a'.repeat(200), song_artist: 'b'.repeat(200) });
  assert.equal(long.song_title.length, 200);
  await assert.rejects(post(POSTER, { ...SONG, song_title: 'a'.repeat(201) }), /posts_song_check/);
  await assert.rejects(post(POSTER, { ...SONG, song_artist: 'b'.repeat(201) }), /posts_song_check/);
  await assert.rejects(post(POSTER, { ...SONG, song_title: '' }), /posts_song_check/);
  await assert.rejects(post(POSTER, { ...SONG, song_artist: '' }), /posts_song_check/);
});

test('Song names are not word-filtered (real song names contain such words); the caption still is', async () => {
  const word = (await db.query("select (private.word_filter_list('hateful'))[1] as w")).rows[0].w;
  assert.ok(word, 'the filter has words');
  const saved = await post(POSTER, { ...SONG, song_title: `${word} (Remix)` });
  assert.equal(saved.song_title, `${word} (Remix)`);
  await assert.rejects(post(POSTER, { ...SONG, caption: word }));
});

test('Nobody else can put a song on your post; you can take yours off', async () => {
  const saved = await post(POSTER);
  const keys = Object.keys(SONG);
  const set = keys.map((key, n) => `${key} = $${n + 2}`).join(', ');
  const byOther = await rpc(FRIEND, `update posts set ${set} where id = $1 returning id`, [saved.id, ...Object.values(SONG)]);
  assert.equal(byOther.rows.length, 0);
  const byMe = await rpc(POSTER, `update posts set ${set} where id = $1 returning song_title`, [saved.id, ...Object.values(SONG)]);
  assert.equal(byMe.rows[0].song_title, SONG.song_title);
  const off = await rpc(POSTER, `update posts set ${keys.map((key) => `${key} = null`).join(', ')} where id = $1 returning song_title`, [saved.id]);
  assert.equal(off.rows[0].song_title, null);
});

test('A song also rides on a post with several photos', async () => {
  const more = [{ media_path: await upload(POSTER), media_type: 'photo', poster_path: null, overlay_path: null }];
  const several = await post(POSTER, { more: JSON.stringify(more), ...SONG });
  assert.equal(several.song_artist, 'ABBA');
  assert.equal(several.more.length, 1);
});

test('The migration can be run again, and no existing post is changed by it', async () => {
  const before = await post(POSTER, SONG);
  await db.exec(readFileSync(new URL('../../supabase/migrations/20270128000000_post_songs.sql', import.meta.url), 'utf8'));
  const after = (await db.query('select * from posts where id = $1', [before.id])).rows[0];
  assert.deepEqual(songOf(after), SONG);
  await assert.rejects(post(POSTER, { ...SONG, song_link_url: 'https://evil.example/' }), /posts_song_check/);
});
