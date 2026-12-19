// Music is switched off (15 Dec 2026, the owner: "remove music from profiles and from posts for now"):
// SONGS_ON = false in src/lib/songs.ts. With the app as it really is, there is no "Add a song" row, no music
// sticker button, no "Add a profile song" button and no song search. Saved songs are only hidden, not deleted.
const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, loadPure, act, host, readSource, songsOn } = require('./harness.cjs');

const theme = { colors: { pink: '#FF4F9A', textFaint: '#777', card: '#1E1E2A', surface: '#15151E', text: '#fff' }, font: { body: {}, small: {} }, radius: { sm: 8, md: 16 }, space: { sm: 8, md: 12 } };
async function addSong(songs) {
  const screen = loadScreen('src/components/AddSong.tsx', {
    'expo-image': { Image: host('Image') },
    'expo-router': { useFocusEffect: () => {}, router: { push: () => {} } },
    '@/theme': theme,
    '@/lib/songs': songs,
  });
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.AddSong)); });
  return tree;
}

test('the switch is off in the app', () => {
  assert.equal(loadPure('src/lib/songs.ts').SONGS_ON, false);
  assert.equal(loadPure('src/lib/songs.ts', {}, songsOn).SONGS_ON, true);
});

test('making a post: no "Add a song" row while music is off (and it is back when switched on)', async () => {
  const off = await addSong(loadPure('src/lib/songs.ts'));
  assert.equal(off.toJSON(), null);
  const on = await addSong(loadPure('src/lib/songs.ts', {}, songsOn));
  assert.equal(on.root.findAllByType('Pressable').length, 1);
});

test('a saved song is hidden everywhere, because every screen reads it with songOf', () => {
  const songs = loadPure('src/lib/songs.ts');
  const saved = {
    song_title: 'A song', song_artist: 'Someone', song_artwork_url: 'https://is1-ssl.mzstatic.com/a.jpg',
    song_preview_url: 'https://audio-ssl.itunes.apple.com/a.m4a', song_link_url: 'https://music.apple.com/song/1',
  };
  assert.equal(songs.songOf(saved), null);
  assert.equal(songs.profileSong(saved), null);
});

test('the other ways in are behind the same switch: profile button, music sticker, the search screen', () => {
  assert.match(readSource('src/components/profile/ProfilePage.tsx'), /isMe && SONGS_ON \? \(\s*<Button title="Add a profile song/);
  assert.match(readSource('src/app/(app)/editor.tsx'), /\{SONGS_ON \? \(\s*<IconButton icon="musical-notes-outline"/);
  const picker = readSource('src/app/(app)/song.tsx');
  assert.match(picker, /if \(!SONGS_ON\) router\.back\(\);/);
  assert.match(picker, /if \(!SONGS_ON\) return null;/);
});
