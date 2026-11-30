const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, loadPure, act, unmount, host } = require('./harness.cjs');
const plain = value => JSON.parse(JSON.stringify(value));

// Videos cost a download every time they are fetched from the store, and the free plan only allows so much a
// month (two big videos in the feed used up the month in a day). So: a post or story video is only fetched while
// it is really playing, and once you've watched a bit of it a copy is kept on the phone (src/lib/videoKeep.ts,
// src/components/VideoClip.tsx).

// ---- The player --------------------------------------------------------------------------------------------------
async function renderClip(first, { kept = {} } = {}) {
  const sources = [];
  const keeps = [];
  const player = { play() { player.plays += 1; }, pause() {}, plays: 0, status: 'idle', currentTime: 0, muted: false, loop: false };
  const screen = loadScreen('src/components/VideoClip.tsx', {
    expo: { useEvent: () => ({ status: 'idle' }), useEventListener() {} },
    'expo-image': { Image: host('ExpoImage') },
    'expo-video': { VideoView: host('VideoView'), useVideoPlayer: (source, setup) => { sources.push(source); setup?.(player); return player; } },
    '@/components/TrackedEyes': { TrackedEyes: host('TrackedEyes') },
    '@/lib/eyeTrack': { readTrack: async () => null },
    '@/lib/videoKeep': { keptVideo: path => kept[path] ?? null, keepVideo: async (path, url) => { keeps.push([path, url]); return null; } },
  });
  const Clip = screen.exports.VideoClip;
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(Clip, first)); });
  const set = props => act(() => tree.update(React.createElement(Clip, props)));
  // The timers the clip has running now (set and not cleared), run as if their time had passed.
  const timersPass = () => act(() => screen.calls.timers.forEach((run, index) => { if (!screen.calls.clearedTimers.has(index + 1)) run(); }));
  return { tree, sources, keeps, kept, set, timersPass, exports: screen.exports };
}

const LINK = 'https://store.invalid/media/abc/posts/1.mov?token=x';
const PATH = 'abc/posts/1.mov';

test('a feed video that is only near the screen fetches nothing; it is fetched when it plays, and let go of again when you scroll on', async () => {
  const clip = await renderClip({ uri: LINK, posterUri: 'https://store.invalid/poster.jpg', playing: false, keepAs: PATH, fetchOnlyWhilePlaying: true });
  try {
    assert.equal(clip.sources.at(-1), null, 'not playing: no link for the player, so no download');
    assert.ok(clip.tree.root.findAllByType('ExpoImage').some(image => image.props.source.uri === 'https://store.invalid/poster.jpg'), 'the still picture shows');
    await clip.set({ uri: LINK, playing: true, keepAs: PATH, fetchOnlyWhilePlaying: true });
    assert.equal(clip.sources.at(-1), LINK, 'playing: from the store');
    // Scrolled past before 2 seconds: nothing is kept, and the player lets go of the video.
    await clip.set({ uri: LINK, playing: false, keepAs: PATH, fetchOnlyWhilePlaying: true });
    assert.equal(clip.sources.at(-1), null);
    await clip.timersPass();
    assert.deepEqual(clip.keeps, []);
  } finally { await unmount(clip.tree); }
});

test('watched for a moment: a copy is kept (once), this play carries on, and next time it plays from the phone – also before it is on screen', async () => {
  const clip = await renderClip({ uri: LINK, playing: true, keepAs: PATH });
  try {
    assert.equal(clip.exports.KEEP_AFTER_MS, 2000);
    assert.deepEqual(clip.keeps, [], 'not before the 2 seconds are up');
    await clip.timersPass();
    assert.deepEqual(clip.keeps, [[PATH, LINK]]);
    // The copy arrives while it is still playing: the player is left alone (the video doesn't jump back).
    clip.kept[PATH] = 'file:///cache/kept-videos/abc_posts_1.mov';
    await clip.set({ uri: LINK, playing: true, keepAs: PATH, muted: true });
    assert.equal(clip.sources.at(-1), LINK);
    // You scroll on, and come back: the phone's own copy, no download.
    await clip.set({ uri: LINK, playing: false, keepAs: PATH });
    assert.equal(clip.sources.at(-1), 'file:///cache/kept-videos/abc_posts_1.mov');
    await clip.set({ uri: LINK, playing: true, keepAs: PATH });
    assert.equal(clip.sources.at(-1), 'file:///cache/kept-videos/abc_posts_1.mov');
    await clip.timersPass();
    assert.equal(clip.keeps.length, 1, 'never fetched a second time');
  } finally { await unmount(clip.tree); }
});

test('a story (a screen that waits for the video to load before it plays it) loads straight away, and is kept once watched', async () => {
  const clip = await renderClip({ uri: LINK, playing: false, keepAs: PATH });
  try {
    assert.equal(clip.sources.at(-1), LINK, 'loads before it plays – otherwise the story would never start');
    await clip.timersPass();
    assert.deepEqual(clip.keeps, [], 'not kept while it is not playing');
    await clip.set({ uri: LINK, playing: true, keepAs: PATH });
    await clip.timersPass();
    assert.deepEqual(clip.keeps, [[PATH, LINK]]);
  } finally { await unmount(clip.tree); }
});

test('a new link for the same video (links change every hour) still plays the kept copy', async () => {
  const clip = await renderClip({ uri: LINK, playing: true, keepAs: PATH }, { kept: { [PATH]: 'file:///cache/kept-videos/abc_posts_1.mov' } });
  try {
    assert.equal(clip.sources.at(-1), 'file:///cache/kept-videos/abc_posts_1.mov');
    await clip.set({ uri: LINK.replace('token=x', 'token=y'), playing: true, keepAs: PATH });
    assert.equal(clip.sources.at(-1), 'file:///cache/kept-videos/abc_posts_1.mov');
    await clip.timersPass();
    assert.deepEqual(clip.keeps, []);
  } finally { await unmount(clip.tree); }
});

test('view-once videos and videos already on the phone (no keepAs) work exactly as before: straight from their link, never kept', async () => {
  const clip = await renderClip({ uri: LINK, playing: false });
  try {
    assert.equal(clip.sources.at(-1), LINK);
    await clip.set({ uri: LINK, playing: true });
    assert.equal(clip.sources.at(-1), LINK);
    await clip.timersPass();
    assert.deepEqual(clip.keeps, []);
  } finally { await unmount(clip.tree); }
});

// ---- Keeping the files ------------------------------------------------------------------------------------------------
// A pretend phone: files by name, and every download written down.
function pretendPhone({ failing = false } = {}) {
  const files = new Map(); // name → { size, changed }
  const downloads = [];
  let clock = 0;
  let waiting = [];
  class Directory {
    constructor(_parent, name) { this.name = name; }
    get exists() { return true; }
    create() {}
    list() { return [...files.keys()].map(name => new File(this, name)); }
  }
  class File {
    constructor(_dir, name) { this.name = name; }
    get exists() { return files.has(this.name); }
    get size() { return files.get(this.name)?.size ?? null; }
    get modificationTime() { return files.get(this.name)?.changed; }
    get uri() { return `file:///cache/kept-videos/${this.name}`; }
    delete() { files.delete(this.name); }
    move(to) { files.set(to.name, files.get(this.name)); files.delete(this.name); }
    static downloadFileAsync(url, to) {
      downloads.push(url);
      return new Promise((resolve, reject) => waiting.push(() => {
        if (failing) { files.set(to.name, { size: 10, changed: ++clock }); reject(new Error('no signal')); return; }
        files.set(to.name, { size: 5_000_000, changed: ++clock });
        resolve(to);
      }));
    }
  }
  const lib = loadPure('src/lib/videoKeep.ts', { 'expo-file-system': { Directory, File, Paths: { cache: {} } } });
  const arrive = async () => { const now = waiting; waiting = []; now.forEach(run => run()); await new Promise(resolve => setTimeout(resolve, 0)); };
  return { lib, files, downloads, arrive, put: (name, size, changed) => files.set(name, { size, changed }) };
}

test('keeping a video: one download, never a half file, and asking again (or twice at once) never downloads it again', async () => {
  const phone = pretendPhone();
  assert.equal(phone.lib.keptVideo(PATH), null);
  assert.equal(phone.lib.keptVideo(null), null);
  const first = phone.lib.keepVideo(PATH, LINK);
  const second = phone.lib.keepVideo(PATH, LINK.replace('x', 'y'));
  assert.equal(phone.downloads.length, 1, 'asked twice at once: still one download');
  assert.equal(phone.lib.keptVideo(PATH), null, 'not playable until it is all there');
  await phone.arrive();
  assert.equal(await first, 'file:///cache/kept-videos/abc_posts_1.mov');
  assert.equal(await second, 'file:///cache/kept-videos/abc_posts_1.mov');
  assert.deepEqual([...phone.files.keys()], ['abc_posts_1.mov'], 'the finished file only');
  assert.equal(phone.lib.keptVideo(PATH), 'file:///cache/kept-videos/abc_posts_1.mov');
  assert.equal(await phone.lib.keepVideo(PATH, LINK), 'file:///cache/kept-videos/abc_posts_1.mov');
  assert.equal(phone.downloads.length, 1, 'kept already: no download');
});

test('a download that fails leaves nothing behind, and the video simply plays from the store as before', async () => {
  const phone = pretendPhone({ failing: true });
  const job = phone.lib.keepVideo(PATH, LINK);
  await phone.arrive();
  assert.equal(await job, null);
  assert.equal(phone.files.size, 0);
  assert.equal(phone.lib.keptVideo(PATH), null);
});

test('kept videos never take more than their room: the oldest go first; a file name is always a safe one', () => {
  const { lib } = pretendPhone();
  const MB = 1024 * 1024;
  assert.equal(lib.MOST_BYTES, 300 * MB);
  const files = [{ name: 'old', size: 150 * MB, changed: 1 }, { name: 'newest', size: 100 * MB, changed: 3 }, { name: 'middle', size: 100 * MB, changed: 2 }];
  // 350 MB is over 300: the oldest goes (200 left, which is under the 200 it tidies down to).
  assert.deepEqual(plain(lib.overTheLimit(files).map(file => file.name)), ['old']);
  assert.deepEqual(plain(lib.overTheLimit(files.slice(1))), [], 'under the limit: nothing goes');
  assert.deepEqual(plain(lib.overTheLimit(files, 100 * MB, 50 * MB).map(file => file.name)), ['old', 'middle', 'newest']);
  assert.equal(lib.keptName('abc-1/posts/x y.mov'), 'abc_1_posts_x_y.mov');
  assert.ok(!/[/\\]/.test(lib.keptName('../../etc/passwd')));
});

test('tidying deletes the oldest kept videos over the limit and half-finished downloads left behind', async () => {
  const phone = pretendPhone();
  const MB = 1024 * 1024;
  phone.put('a.mov', 200 * MB, 1);
  phone.put('b.mov', 90 * MB, 2);
  phone.put('c.mov', 90 * MB, 3);
  phone.put('d.mov.part', 5 * MB, 4);
  phone.lib.tidyKeptVideos();
  assert.deepEqual([...phone.files.keys()].sort(), ['b.mov', 'c.mov']);
});
