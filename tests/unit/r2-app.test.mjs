import { expect, it, vi } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

// The phone's side of Cloudflare R2 (src/lib/r2.ts + the upload and link parts of src/lib/media.ts).
// A fake server and a fake R2; invented names only. The rule under test everywhere: R2 may help, but it may
// never be the reason an upload or a photo fails – "no" always means "do it through Supabase as before".
const ME = '00000000-0000-4000-8000-000000000001';

function setup({ on = true, keepCopy = true, begin = 'go', putStatus = 200, finish = 'ready', links = null, webp = false } = {}) {
  const calls = { invoke: [], puts: [], uploads: [], signed: [] };
  let authListener;
  const invoke = vi.fn(async (name, { body }) => {
    calls.invoke.push([name, body]);
    if (name === 'media-links') {
      if (!links) return { data: { on: false }, error: null };
      const answer = typeof links === 'function' ? links(body.paths) : links;
      return answer === 'broken' ? { data: null, error: { message: 'offline' } } : { data: { on: true, ...answer }, error: null };
    }
    if (!on) return { data: { on: false }, error: null };
    if (body.action === 'begin') {
      return { data: { on: true, keepCopy, files: body.files.map((file) => ({
        path: file.path, status: begin,
        put: begin === 'go' ? { url: `test-only://r2/${file.path}`, headers: { 'content-type': file.type, 'cache-control': 'private, max-age=31536000, immutable' } } : null,
        small: begin === 'go' && file.small ? { url: `test-only://r2/${file.path}.small`, headers: { 'content-type': file.smallType } } : null,
      })) }, error: null };
    }
    return { data: { on: true, keepCopy, files: body.files.map((file) => ({ path: file.path, status: finish, small: file.small })) }, error: null };
  });
  const fetch = vi.fn(async (url, init) => {
    calls.puts.push({ url, method: init.method, headers: init.headers, size: init.body.byteLength });
    const status = typeof putStatus === 'function' ? putStatus(url) : putStatus;
    if (status === 0) throw new TypeError('Network request failed');
    return { status };
  });
  const supabase = {
    auth: { onAuthStateChange: (fn) => { authListener = fn; return { data: { subscription: { unsubscribe() {} } } }; } },
    functions: { invoke },
    storage: { from: () => ({
      upload: async (path, bytes, options) => { calls.uploads.push({ path, size: bytes.byteLength, contentType: options.contentType }); return { data: null, error: null }; },
      createSignedUrls: async (paths) => { calls.signed.push(paths); return { data: paths.map((path) => ({ path, signedUrl: `test-only://supabase/${path}` })), error: null }; },
      remove: async () => ({ error: null }),
    }) },
  };
  // The photo is 5000 bytes, its small copy 300, a WebP of it 2000.
  const sizes = { 'file:///photo.jpg': 5000, 'file:///small.webp': 300, 'file:///small.jpg': 320, 'file:///video.mp4': 90000, 'file:///voice.m4a': 4000, 'file:///layer.png': 700 };
  const media = loadLibrary('media', {
    // The app ships with R2 switched off (R2_IN_APP in src/lib/r2.ts); these tests check the code behind the switch.
    rewrite: (source) => source.replace('export const R2_IN_APP: boolean = false;', 'export const R2_IN_APP: boolean = true;'),
    supabase,
    globals: { fetch, AbortController },
    mocks: {
      'expo-file-system': { File: class { constructor(uri) { this.uri = uri; } async arrayBuffer() { return new ArrayBuffer(sizes[this.uri] ?? 1000); } }, Paths: {} },
      'expo-image-manipulator': {
        SaveFormat: webp ? { JPEG: 'jpeg', WEBP: 'webp' } : { JPEG: 'jpeg' },
        ImageManipulator: { manipulate: () => ({
          resize() { return this; },
          renderAsync: async () => ({ width: 1440, saveAsync: async ({ format }) => ({ uri: format === 'webp' ? 'file:///small.webp' : 'file:///small.jpg' }) }),
        }) },
      },
    },
  });
  authListener?.('SIGNED_IN', { user: { id: ME } });
  return { media, calls, invoke, fetch, switchTo: (id) => authListener?.('SIGNED_IN', { user: { id } }) };
}

it('a photo goes to R2 with its small copy, and (keep a copy on) the whole photo also goes to Supabase under the same name', async () => {
  const { media, calls } = setup({ webp: true });
  const path = await media.uploadMedia(ME, 'posts', 'file:///photo.jpg');
  expect(path).toBe(`${ME}/posts/test-file.jpg`);
  expect(calls.invoke.map(([name, body]) => [name, body.action])).toEqual([['media-upload', 'begin'], ['media-upload', 'finish']]);
  expect(calls.invoke[0][1].files).toEqual([{ path, type: 'image/jpeg', size: 5000, small: true, smallType: 'image/webp', smallSize: 300 }]);
  expect(calls.puts.map((put) => [put.method, put.url, put.size])).toEqual(expect.arrayContaining([
    ['PUT', `test-only://r2/${path}`, 5000],
    ['PUT', `test-only://r2/${path}.small`, 300],
  ]));
  // The headers the server tied the link to are sent exactly.
  expect(calls.puts.find((put) => put.url.endsWith('.jpg')).headers).toEqual({ 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=31536000, immutable' });
  expect(calls.uploads).toEqual([{ path, size: 5000, contentType: 'image/jpeg' }]);
});

it('keep a copy off: Supabase gets only the small copy of a photo, and a few bytes for a video or voice note', async () => {
  const { media, calls } = setup({ keepCopy: false, webp: true });
  const photo = await media.uploadMedia(ME, 'stories', 'file:///photo.jpg');
  const video = await media.uploadMedia(ME, 'stories', 'file:///video.mp4', 'video');
  const voice = await media.uploadMedia(ME, 'voice', 'file:///voice.m4a', 'audio');
  const layer = await media.uploadMedia(ME, 'stories', 'file:///layer.png', 'png');
  expect(calls.uploads[0]).toEqual({ path: photo, size: 300, contentType: 'image/webp' });
  for (const [index, path, type] of [[1, video, 'video/mp4'], [2, voice, 'audio/mp4'], [3, layer, 'image/png']]) {
    expect(calls.uploads[index].path).toBe(path);
    expect(calls.uploads[index].contentType).toBe(type);
    expect(calls.uploads[index].size).toBeLessThan(100);
  }
  // The real files went to R2 whole.
  expect(calls.puts.filter((put) => !put.url.endsWith('.small')).map((put) => put.size)).toEqual([5000, 90000, 4000, 700]);
});

it('keep a copy off but no small copy could be made: the whole photo is kept in Supabase, never nothing', async () => {
  const { media, calls } = setup({ keepCopy: false, putStatus: (url) => (url.endsWith('.small') ? 500 : 200) });
  const media2 = media;
  const path = await media2.uploadMedia(ME, 'posts', 'file:///photo.jpg');
  // The small copy was made (as a JPEG – this phone has no WebP) but its upload failed: still fine.
  expect(calls.invoke[1][1].files).toEqual([{ path, small: false }]);
  expect(calls.uploads.length).toBe(1);
});

it('Guess Who photos get no small copy, and the tiny blurry previews never go to R2', async () => {
  const { media, calls } = setup({ webp: true });
  const guess = await media.uploadMedia(ME, 'mystery', 'file:///photo.jpg');
  expect(guess).toBe('mystery/test-file.jpg');
  expect(calls.invoke[0][1].files).toEqual([{ path: guess, type: 'image/jpeg', size: 5000, small: false }]);
  const before = calls.invoke.length;
  await media.uploadMedia(ME, 'blurs', 'file:///photo.jpg');
  expect(calls.invoke.length).toBe(before);
  expect(calls.uploads.at(-1)).toMatchObject({ path: `${ME}/blurs/test-file.jpg`, size: 5000 });
});

it('the server says R2 is off: the file goes to Supabase as always, and the server is left alone for a while', async () => {
  const { media, calls, invoke } = setup({ on: false });
  await media.uploadMedia(ME, 'posts', 'file:///photo.jpg');
  await media.uploadMedia(ME, 'posts', 'file:///photo.jpg');
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(calls.puts).toEqual([]);
  expect(calls.uploads.map((upload) => upload.size)).toEqual([5000, 5000]);
});

it.each([
  ['R2 does not answer', { putStatus: 0 }],
  ['R2 has a hiccup', { putStatus: 503 }],
  ['R2 refuses the upload', { putStatus: 403 }],
  ['the server cannot find the file afterwards', { finish: 'missing' }],
  ['the file is too big for R2', { finish: 'too_big' }],
  ['the name is refused', { begin: 'no' }],
  ['too many unfinished uploads', { begin: 'busy' }],
])('%s: the upload still works, through Supabase', async (_label, options) => {
  const { media, calls } = setup(options);
  const path = await media.uploadMedia(ME, 'snaps', 'file:///photo.jpg');
  expect(calls.uploads).toEqual([{ path, size: 5000, contentType: 'image/jpeg' }]);
});

it('an earlier try that finished everything is not uploaded again', async () => {
  const { media, calls } = setup({ begin: 'done' });
  await media.uploadMedia(ME, 'posts', 'file:///photo.jpg', 'jpg', { path: `${ME}/posts/3f2b8c1e-aaaa-4bbb-8ccc-0123456789ab.jpg` });
  expect(calls.puts).toEqual([]);
  expect(calls.uploads).toEqual([]);
});

it('already on R2 from an earlier try: only the Supabase file is saved', async () => {
  const { media, calls } = setup({ begin: 'ready' });
  await media.uploadMedia(ME, 'posts', 'file:///photo.jpg');
  expect(calls.puts).toEqual([]);
  expect(calls.uploads.length).toBe(1);
});

it('the app has no R2 keys and no R2 address of its own', async () => {
  const { readFileSync } = await import('node:fs');
  for (const file of ['src/lib/r2.ts', 'src/lib/media.ts']) {
    const source = readFileSync(file, 'utf8');
    expect(source).not.toMatch(/r2\.cloudflarestorage\.com|R2_SECRET|R2_ACCESS|X-Amz-/);
  }
  expect(readFileSync('.env.example', 'utf8')).not.toMatch(/R2_/);
});

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------
it('links come from the server function; a grid asks for the small copies', async () => {
  const links = (paths) => ({
    urls: Object.fromEntries(paths.filter((path) => path !== 'hidden.jpg').map((path) => [path, `test-only://r2/${path}`])),
    small: { 'a.jpg': 'test-only://r2/a.jpg.small' },
  });
  const { media, calls, invoke } = setup({ links });
  expect(await media.getMediaUrls(['a.jpg', 'b.mp4', 'hidden.jpg'])).toEqual({ 'a.jpg': 'test-only://r2/a.jpg', 'b.mp4': 'test-only://r2/b.mp4' });
  // Remembered: the grid's question needs no second trip, and a file without a small copy gets its normal link.
  expect(await media.getMediaUrls(['a.jpg', 'b.mp4'], { small: true })).toEqual({ 'a.jpg': 'test-only://r2/a.jpg.small', 'b.mp4': 'test-only://r2/b.mp4' });
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(calls.signed).toEqual([]);
});

it.each([['off', null], ['broken', 'broken']])('links while the function is %s come from Supabase, as before', async (_label, links) => {
  const { media, calls, invoke } = setup({ links });
  expect(await media.getMediaUrls(['a.jpg'])).toEqual({ 'a.jpg': 'test-only://supabase/a.jpg' });
  expect(await media.getMediaUrls(['b.jpg'], { small: true })).toEqual({ 'b.jpg': 'test-only://supabase/b.jpg' });
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(calls.signed).toEqual([['a.jpg'], ['b.jpg']]);
});

it('a new login starts fresh: no links of the person before, and the server is asked again', async () => {
  const { media, invoke, switchTo } = setup({ links: null });
  await media.getMediaUrls(['a.jpg']);
  switchTo('someone-else');
  await media.getMediaUrls(['a.jpg']);
  expect(invoke).toHaveBeenCalledTimes(2);
});

it('more than 200 files are asked for in pieces', async () => {
  const links = (paths) => ({ urls: Object.fromEntries(paths.map((path) => [path, `test-only://r2/${path}`])), small: {} });
  const { media, calls } = setup({ links });
  const many = Array.from({ length: 450 }, (_, i) => `${i}.jpg`);
  expect(Object.keys(await media.getMediaUrls(many)).length).toBe(450);
  expect(calls.invoke.map(([, body]) => body.paths.length)).toEqual([200, 200, 50]);
});

it('as shipped, R2 is switched off: the server functions are never asked', async () => {
  const invoke = vi.fn();
  const upload = vi.fn(async () => ({ data: null, error: null }));
  const media = loadLibrary('media', {
    supabase: {
      auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) },
      functions: { invoke },
      storage: { from: () => ({ upload, createSignedUrls: async (paths) => ({ data: paths.map((path) => ({ path, signedUrl: `test-only://${path}` })), error: null }) }) },
    },
  });
  await media.uploadMedia(ME, 'posts', 'file:///photo.jpg');
  await media.getMediaUrls(['a.jpg']);
  expect(invoke).not.toHaveBeenCalled();
  expect(upload).toHaveBeenCalledTimes(1);
});
