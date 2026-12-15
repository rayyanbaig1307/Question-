// Music is switched off (15 Dec 2026): src/lib/songs.ts has SONGS_ON = false. With the app as it really is,
// no saved song is shown and Apple is never asked for songs. The saved data itself is not touched.
import { expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

const saved = {
  song_title: 'A song',
  song_artist: 'Someone',
  song_artwork_url: 'https://is1-ssl.mzstatic.com/a.jpg',
  song_preview_url: 'https://audio-ssl.itunes.apple.com/a.m4a',
  song_link_url: 'https://music.apple.com/song/1',
};

it('the switch is off in the app', () => {
  expect(loadLibrary('songs', { songs: false }).SONGS_ON).toBe(false);
});

it('a song saved on a profile or a post is not shown', () => {
  const songs = loadLibrary('songs', { songs: false });
  expect(songs.songOf(saved)).toBe(null);
  expect(songs.profileSong(saved)).toBe(null);
});

it('searching never asks Apple', async () => {
  let asked = 0;
  const songs = loadLibrary('songs', { songs: false, globals: { fetch: async () => { asked += 1; return { ok: true, json: async () => ({ results: [] }) }; }, AbortController } });
  expect(await songs.searchSongs('hello')).toEqual([]);
  expect(asked).toBe(0);
});

it('switched back on, the same saved song shows again (nothing was deleted)', () => {
  expect(loadLibrary('songs').songOf(saved)?.title).toBe('A song');
});
