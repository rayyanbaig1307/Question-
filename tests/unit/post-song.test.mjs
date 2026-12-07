// 🎵 A song on a post (the owner, 7 Dec 2026). The song's five fields are saved with the post – only when a song was
// picked – and the outbox carries it to the post only (not to the story or the peeks sent with it).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadLibrary } from './libHarness.mjs';
import { backend } from './outboxHarness.mjs';

const SONG = {
  id: 42,
  title: 'Dancing Queen',
  artist: 'ABBA',
  artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/a/300x300bb.jpg',
  previewUrl: 'https://audio-ssl.itunes.apple.com/itunes-assets/preview.m4a',
  linkUrl: 'https://music.apple.com/us/album/dancing-queen/1?i=2',
};
const SAVED = {
  song_title: 'Dancing Queen',
  song_artist: 'ABBA',
  song_artwork_url: SONG.artworkUrl,
  song_preview_url: SONG.previewUrl,
  song_link_url: SONG.linkUrl,
};
const plain = (value) => JSON.parse(JSON.stringify(value));

describe('reading a song from a profile or a post', () => {
  const songs = loadLibrary('songs');

  it('a whole song with Apple links is a song', () => {
    expect(plain(songs.songOf({ id: 'p1', ...SAVED }))).toEqual({ ...SONG, id: 0 });
    expect(plain(songs.profileSong(SAVED))).toEqual({ ...SONG, id: 0 });
  });

  it('no song, half a song, or a link that is not Apple\'s: no song at all', () => {
    expect(songs.songOf(null)).toBe(null);
    expect(songs.songOf({})).toBe(null);
    for (const key of Object.keys(SAVED)) expect(songs.songOf({ ...SAVED, [key]: null })).toBe(null);
    for (const [key, value] of [
      ['song_artwork_url', 'https://evil.example/cover.jpg'],
      ['song_preview_url', 'https://evil.example/apple.com/song.m4a'],
      ['song_link_url', 'https://music.apple.com.evil.example/'],
      ['song_link_url', 'javascript:alert(1)'],
      ['song_link_url', 'http://music.apple.com/song'],
    ]) {
      expect(songs.songOf({ ...SAVED, [key]: value })).toBe(null);
    }
  });

  it('what is saved: the five fields, the name and artist cut at 200; no song saves five empty fields', () => {
    expect(plain(songs.songFields(SONG))).toEqual(SAVED);
    expect(songs.songFields({ ...SONG, title: 'a'.repeat(300) }).song_title).toHaveLength(200);
    expect(plain(songs.songFields(null))).toEqual(Object.fromEntries(Object.keys(SAVED).map((key) => [key, null])));
  });
});

describe('saving a post with a song', () => {
  function setup() {
    const inserted = [];
    const supabase = {
      from: () => ({
        insert: (row) => ({ select: () => ({ single: async () => { inserted.push(plain(row)); return { data: row, error: null, status: 201 }; } }) }),
      }),
    };
    const posts = loadLibrary('posts', {
      supabase,
      mocks: {
        'expo-crypto': { randomUUID: () => 'id-1' },
        './audienceList': { prepareAudience: async () => {} },
        './dares': { todayDareDay: () => '2026-12-07' },
        './drop': { forgetMyDrop() {}, timeZoneOffsetMinutes: () => 0 },
        './errors': { serverFailure: (error) => new Error(error.message) },
        './media': {
          planCapturePaths: (userId, folder, capture) => ({ media: `${userId}/${folder}/${capture.uri.slice(8)}`, poster: null, overlay: null }),
          uploadCapture: async (_userId, _folder, capture, options) => ({
            fields: { media_path: options.paths.media, media_type: capture.kind, poster_path: null, overlay_path: null },
            stillUri: null,
          }),
          deleteMedia: async () => {},
          mediaFiles: () => [],
          makeBlurPreview: async () => '',
          uploadMedia: async () => '',
        },
      },
    });
    return { posts, inserted };
  }
  const fields = { media_path: 'me/posts/a.jpg', media_type: 'photo', poster_path: null, overlay_path: null };

  it('the song rides on the post row', async () => {
    const { posts, inserted } = setup();
    await posts.insertPost('me', { id: 'x', fields, caption: 'Summer', song: SONG });
    expect(inserted[0]).toMatchObject({ id: 'x', caption: 'Summer', ...SAVED });
  });

  it('no song: none of the song fields are sent at all (so nothing changes for a normal post)', async () => {
    const { posts, inserted } = setup();
    await posts.insertPost('me', { id: 'x', fields, caption: '' });
    await posts.insertPost('me', { id: 'y', fields, caption: '', song: null });
    for (const row of inserted) for (const key of Object.keys(SAVED)) expect(Object.keys(row)).not.toContain(key);
  });

  it('a post with several photos carries the song too', async () => {
    const { posts, inserted } = setup();
    const captures = [{ kind: 'photo', uri: 'file:///1.jpg' }, { kind: 'photo', uri: 'file:///2.jpg' }];
    await posts.createMultiPost('me', captures, '', posts.planMultiPost('me', captures), { song: SONG });
    expect(inserted[0]).toMatchObject(SAVED);
    expect(inserted[0].more).toHaveLength(1);
  });
});

describe('the outbox carries the song to the post only', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 7, 12, 0));
  });
  afterEach(() => vi.useRealTimers());

  it('a profile post, a story and a peek from one send: only the post has the song', async () => {
    const b = backend();
    const outbox = b.load('outbox');
    await vi.advanceTimersByTimeAsync(0);
    b.files.set('A/posts/early.jpg', true);
    const photo = { kind: 'photo', uri: 'file:///photo.jpg' };
    const saved = { media_path: 'A/posts/early.jpg', media_type: 'photo', poster_path: null, overlay_path: null };
    const prepared = {
      key: 'p1', owner: 'A', uri: photo.uri, folder: 'posts', capture: photo, ready: Promise.resolve(photo),
      paths: { media: 'A/posts/early.jpg', poster: null, overlay: null }, done: Promise.resolve(saved),
      blur: Promise.resolve(null), blurPath: null, state: 'used',
    };
    const plan = { friendIds: ['B'], story: true, profile: true, guess: false, caption: 'Summer', audience: 'everyone', song: SONG, post: null };
    outbox.queueShare('A', plan, prepared);
    await vi.advanceTimersByTimeAsync(2000);
    expect(b.db.posts).toHaveLength(1);
    expect(b.db.posts[0]).toMatchObject({ caption: 'Summer', ...SAVED });
    expect(b.db.stories).toHaveLength(1);
    for (const key of Object.keys(SAVED)) {
      expect(Object.keys(b.db.stories[0])).not.toContain(key);
      expect(Object.keys(b.db.messages[0])).not.toContain(key);
    }
  });

  it('a dare post made by the same send has the song as well; without a song nothing is added', async () => {
    const b = backend();
    const outbox = b.load('outbox');
    await vi.advanceTimersByTimeAsync(0);
    const photo = { kind: 'photo', uri: 'file:///photo.jpg' };
    const withSong = outbox.sendLater('A', 'me', { kind: 'post', caption: '', audience: 'everyone', dare: true, song: SONG }, { capture: photo });
    await vi.advanceTimersByTimeAsync(2000);
    expect((await outbox.whenSent(withSong)).state).toBe('sent');
    expect(b.db.posts[0]).toMatchObject(SAVED);
    const without = outbox.sendLater('A', 'me', { kind: 'post', caption: '', audience: 'everyone' }, { capture: photo });
    await vi.advanceTimersByTimeAsync(2000);
    expect((await outbox.whenSent(without)).state).toBe('sent');
    expect(Object.keys(b.db.posts[1])).not.toContain('song_title');
  });
});
