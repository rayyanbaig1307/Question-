import { expect, it, vi } from 'vitest';
import { loadEdge, request } from './edgeHarness.mjs';

// The two server functions for Cloudflare R2 (media-upload, media-links) and the daily cleanup's R2 part.
// A fake database and a fake R2: invented names and keys only, nothing talks to the internet.
const R2 = { R2_ACCOUNT_ID: 'abc123', R2_ACCESS_KEY_ID: 'test-id', R2_SECRET_ACCESS_KEY: 'test-secret-value', R2_BUCKET_NAME: 'test-bucket' };
const ME = '00000000-0000-4000-8000-000000000001';
const photo = `${ME}/posts/3f2b8c1e-aaaa-4bbb-8ccc-0123456789ab.jpg`;
const video = `${ME}/stories/3f2b8c1e-aaaa-4bbb-8ccc-0123456789ac.mp4`;
const TOKEN = 'test-login';

// `begin`: what the database answers per name. `pending`: this person's unfinished uploads. `sizes`: what is on R2.
function world({ begin = {}, pending = [], sizes = {}, visible = [], onR2 = {}, env = {}, loggedIn = true } = {}) {
  const calls = { person: [], admin: [], r2: [], signed: [], logins: [] };
  const person = (headers) => {
    calls.logins.push(headers.Authorization);
    return {
      rpc: async (name, args) => {
        calls.person.push([name, args]);
        if (!loggedIn) return { data: null, error: { message: 'Please log in again' } };
        if (name === 'r2_begin_upload') return { data: args.names.map((n) => ({ name: n, status: begin[n] ?? 'no' })), error: null };
        if (name === 'r2_my_pending') return { data: args.names.filter((n) => pending.includes(n)), error: null };
        if (name === 'media_visible') return { data: args.paths.filter((p) => visible.includes(p)), error: null };
        throw new Error(`unexpected ${name}`);
      },
      storage: { from: () => ({ createSignedUrls: async (paths, seconds) => {
        calls.signed.push([paths, seconds]);
        return { data: paths.map((path) => ({ path, signedUrl: `test-only://supabase/${path}` })), error: null };
      } }) },
    };
  };
  const admin = { rpc: async (name, args) => {
    calls.admin.push([name, args]);
    if (name === 'r2_lookup') return { data: args.names.filter((n) => n in onR2).map((n) => ({ name: n, has_small: onR2[n] })), error: null };
    return { data: true, error: null };
  } };
  const fetch = async (url, init) => {
    const key = decodeURIComponent(new URL(url).pathname.replace('/test-bucket/', ''));
    calls.r2.push([init.method, key]);
    if (init.method === 'DELETE') return new Response(null, { status: 204 });
    return key in sizes ? new Response(null, { status: 200, headers: { 'content-length': String(sizes[key]) } }) : new Response(null, { status: 404 });
  };
  const load = (name) => loadEdge(name, admin, undefined, { env: { ...R2, R2_UPLOADS: 'on', ...env }, person, fetch });
  return { calls, load };
}
const ask = (body, options = {}) => request(body, { token: TOKEN, ...options });
const beginBody = (files) => ({ action: 'begin', files });

it.each(['media-upload', 'media-links'])('%s turns away anyone without a login, before asking anything', async (name) => {
  const { calls, load } = world();
  const response = await load(name)(request({ action: 'begin', files: [], paths: [photo] }));
  expect(response.status).toBe(401);
  expect(calls.person).toEqual([]);
  expect(calls.r2).toEqual([]);
  expect((await load(name)(request(undefined, { method: 'GET' }))).status).toBe(405);
});

it('uploads are off unless the secrets are there AND the switch says on', async () => {
  for (const env of [{ R2_UPLOADS: '' }, { R2_UPLOADS: 'off' }, { R2_SECRET_ACCESS_KEY: '' }, { R2_BUCKET_NAME: '' }]) {
    const { calls, load } = world({ begin: { [photo]: 'go' }, env });
    const response = await load('media-upload')(ask(beginBody([{ path: photo, type: 'image/jpeg', size: 1000 }])));
    expect(await response.json()).toEqual({ on: false });
    expect(calls.person).toEqual([]);
  }
});

it('begin: the database is asked with the person\'s own login, and an upload link ties down name, kind and keeping time', async () => {
  const { calls, load } = world({ begin: { [photo]: 'go', [video]: 'go' } });
  const response = await load('media-upload')(ask(beginBody([
    { path: photo, type: 'image/jpeg', size: 250_000, small: true, smallType: 'image/webp', smallSize: 20_000 },
    { path: video, type: 'video/mp4', size: 9_000_000 },
  ])));
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(calls.logins).toEqual([`Bearer ${TOKEN}`]);
  expect(calls.person).toEqual([['r2_begin_upload', { names: [photo, video] }]]);
  expect(body.on).toBe(true);
  expect(body.keepCopy).toBe(true);
  const [first, second] = body.files;
  const link = new URL(first.put.url);
  expect(link.origin).toBe('https://abc123.r2.cloudflarestorage.com');
  expect(link.pathname).toBe(`/test-bucket/${photo}`);
  expect(link.searchParams.get('X-Amz-Expires')).toBe('900');
  expect(link.searchParams.get('X-Amz-SignedHeaders')).toBe('cache-control;content-length;content-type;host');
  expect(first.put.headers).toEqual({ 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=31536000, immutable' });
  expect(new URL(first.small.url).pathname).toBe(`/test-bucket/${photo}.small`);
  expect(first.small.headers['content-type']).toBe('image/webp');
  // The exact size is part of the signature: a different size gives a different (so: refused) link.
  const again = await (await world({ begin: { [photo]: 'go' } }).load('media-upload')(ask(beginBody([{ path: photo, type: 'image/jpeg', size: 250_001 }])))).json();
  expect(new URL(again.files[0].put.url).searchParams.get('X-Amz-SignedHeaders')).toContain('content-length');
  expect(second.small).toBeNull();
  // The keys never leave the function.
  expect(JSON.stringify(body)).not.toContain('test-secret-value');
});

it('begin: a name the database refuses gets no link', async () => {
  const { load } = world({ begin: { [photo]: 'no', [video]: 'done' } });
  const body = await (await load('media-upload')(ask(beginBody([{ path: photo, type: 'image/jpeg', size: 1000 }, { path: video, type: 'video/mp4', size: 1000 }])))).json();
  expect(body.files).toEqual([{ path: photo, status: 'no' }, { path: video, status: 'done' }]);
});

it.each([
  [{ path: photo, type: 'text/html', size: 1000 }],
  [{ path: photo, type: 'video/mp4', size: 1000 }],
  [{ path: `${ME}/posts/3f2b8c1e-aaaa-4bbb-8ccc-0123456789ab.exe`, type: 'image/jpeg', size: 1000 }],
  [{ path: photo, type: 'image/jpeg', size: 1000, small: true, smallType: 'image/svg+xml', smallSize: 100 }],
  // Too big, empty, or no size given at all.
  [{ path: photo, type: 'image/jpeg', size: 12 * 1024 * 1024 + 1 }],
  [{ path: video, type: 'video/mp4', size: 30 * 1024 * 1024 + 1 }],
  [{ path: photo, type: 'image/jpeg', size: 0 }],
  [{ path: photo, type: 'image/jpeg' }],
  [{ path: photo, type: 'image/jpeg', size: 1000, small: true, smallSize: 400 * 1024 + 1 }],
])('begin: the wrong kind or size of file is refused before the database is asked', async (file) => {
  const { calls, load } = world({ begin: { [file.path]: 'go' } });
  const response = await load('media-upload')(ask(beginBody([file])));
  expect(response.status).toBe(400);
  expect(calls.person).toEqual([]);
});

it.each([
  { action: 'begin', files: [] },
  { action: 'begin', files: Array.from({ length: 13 }, (_, i) => ({ path: `${ME}/posts/${i}.jpg`, type: 'image/jpeg' })) },
  { action: 'begin', files: [{ path: photo, type: 'image/jpeg' }, { path: photo, type: 'image/jpeg' }] },
  { action: 'steal', files: [{ path: photo, type: 'image/jpeg' }] },
  { action: 'begin' },
  'not json',
])('a malformed request is refused', async (body) => {
  const { calls, load } = world();
  expect((await load('media-upload')(ask(body))).status).toBe(400);
  expect(calls.person).toEqual([]);
});

it('a login the database does not accept gets 401 and no link', async () => {
  const { load } = world({ loggedIn: false });
  expect((await load('media-upload')(ask(beginBody([{ path: photo, type: 'image/jpeg', size: 1000 }])))).status).toBe(401);
  expect((await load('media-links')(ask({ paths: [photo] }))).status).toBe(401);
});

it('finish: the server looks at R2 itself before a file counts', async () => {
  const { calls, load } = world({ pending: [photo], sizes: { [photo]: 250_000, [`${photo}.small`]: 20_000 } });
  const body = await (await load('media-upload')(ask({ action: 'finish', files: [{ path: photo, small: true }] }))).json();
  expect(body.files).toEqual([{ path: photo, status: 'ready', small: true }]);
  expect(calls.r2).toEqual([['HEAD', photo], ['HEAD', `${photo}.small`]]);
  expect(calls.admin).toEqual([['r2_finish_upload', { object_name: photo, bytes: 250_000, has_small: true }]]);
});

it('finish: a file that never arrived, or is not this person\'s unfinished upload, is not marked', async () => {
  const { calls, load } = world({ pending: [photo] });
  const body = await (await load('media-upload')(ask({ action: 'finish', files: [{ path: photo }, { path: video }] }))).json();
  expect(body.files).toEqual([{ path: photo, status: 'missing' }, { path: video, status: 'unknown' }]);
  expect(calls.admin).toEqual([]);
  // Somebody else's name is never even looked at on R2.
  expect(calls.r2).toEqual([['HEAD', photo]]);
});

it('finish: a file that is too big is taken off R2 again and never counts', async () => {
  const { calls, load } = world({ pending: [photo, video], sizes: { [photo]: 13 * 1024 * 1024, [video]: 31 * 1024 * 1024 } });
  const body = await (await load('media-upload')(ask({ action: 'finish', files: [{ path: photo, small: true }, { path: video }] }))).json();
  expect(body.files.map((file) => file.status)).toEqual(['too_big', 'too_big']);
  expect(calls.r2).toEqual([['HEAD', photo], ['DELETE', photo], ['DELETE', `${photo}.small`], ['HEAD', video], ['DELETE', video]]);
  expect(calls.admin).toEqual([]);
});

it('finish: a small copy that is missing or far too big simply is not used', async () => {
  const { calls, load } = world({ pending: [photo], sizes: { [photo]: 250_000, [`${photo}.small`]: 5_000_000 } });
  const body = await (await load('media-upload')(ask({ action: 'finish', files: [{ path: photo, small: true }] }))).json();
  expect(body.files).toEqual([{ path: photo, status: 'ready', small: false }]);
  expect(calls.r2.at(-1)).toEqual(['DELETE', `${photo}.small`]);
  expect(calls.admin[0][1].has_small).toBe(false);
});

it('R2_KEEP_COPY=off tells the phone to save only a stand-in in Supabase', async () => {
  const { load } = world({ begin: { [photo]: 'go' }, env: { R2_KEEP_COPY: 'off' } });
  const body = await (await load('media-upload')(ask(beginBody([{ path: photo, type: 'image/webp', size: 1000 }])))).json();
  expect(body.keepCopy).toBe(false);
});

it('a problem with R2 gives a plain "try again", never details', async () => {
  const { load } = world({ pending: [photo] });
  const broken = loadEdge('media-upload', { rpc: async () => ({ data: null, error: null }) }, undefined, {
    env: { ...R2, R2_UPLOADS: 'on' },
    person: () => ({ rpc: async () => ({ data: [photo], error: null }) }),
    fetch: async () => { throw new Error('boom test-secret-value'); },
  });
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const response = await broken(ask({ action: 'finish', files: [{ path: photo }] }));
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain('boom');
  } finally { warning.mockRestore(); }
  expect(load).toBeTypeOf('function');
});

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------
it('links: until R2 is set up the function only says "off"', async () => {
  const { calls, load } = world({ visible: [photo], env: { R2_ACCOUNT_ID: '' } });
  expect(await (await load('media-links')(ask({ paths: [photo] }))).json()).toEqual({ on: false });
  expect(calls.person).toEqual([]);
});

it('links: only files the person may see get a link – R2 files from R2 (with the small copy), the rest from Supabase', async () => {
  const old = `${ME}/posts/3f2b8c1e-aaaa-4bbb-8ccc-0123456789ad.jpg`;
  const hidden = '00000000-0000-4000-8000-000000000002/snaps/3f2b8c1e-aaaa-4bbb-8ccc-0123456789ae.jpg';
  const { calls, load } = world({ visible: [photo, video, old], onR2: { [photo]: true, [video]: false, [hidden]: true } });
  const body = await (await load('media-links')(ask({ paths: [photo, video, old, hidden, photo] }))).json();
  expect(calls.logins).toEqual([`Bearer ${TOKEN}`]);
  expect(calls.person).toEqual([['media_visible', { paths: [photo, video, old, hidden] }]]);
  // The server's own lookup is only asked about files the person may see.
  expect(calls.admin).toEqual([['r2_lookup', { names: [photo, video, old] }]]);
  expect(Object.keys(body.urls).sort()).toEqual([photo, video, old].sort());
  expect(new URL(body.urls[photo]).pathname).toBe(`/test-bucket/${photo}`);
  expect(new URL(body.urls[photo]).searchParams.get('X-Amz-Expires')).toBe('3600');
  expect(new URL(body.urls[photo]).searchParams.get('X-Amz-SignedHeaders')).toBe('host');
  expect(Object.keys(body.small)).toEqual([photo]);
  expect(new URL(body.small[photo]).pathname).toBe(`/test-bucket/${photo}.small`);
  expect(body.urls[old]).toBe(`test-only://supabase/${old}`);
  expect(calls.signed).toEqual([[[old], 3600]]);
  expect(JSON.stringify(body)).not.toContain(hidden);
  expect(JSON.stringify(body)).not.toContain('test-secret-value');
});

it.each([{ paths: 'x' }, { paths: [1] }, { paths: Array.from({ length: 201 }, (_, i) => `${i}.jpg`) }, {}, 'not json'])('links: a malformed request is refused', async (body) => {
  const { calls, load } = world();
  expect((await load('media-links')(ask(body))).status).toBe(400);
  expect(calls.person).toEqual([]);
});

// ---------------------------------------------------------------------------
// The daily cleanup
// ---------------------------------------------------------------------------
function cleanupWorld({ waiting = [], failing = [], env = R2 } = {}) {
  const deleted = [];
  const rpc = vi.fn(async (name, args) => {
    if (name === 'media_cleanup_key_ok') return { data: args.given === 'test-cleanup-secret', error: null };
    if (name === 'r2_claim_deletes') return { data: waiting, error: null };
    if (name === 'r2_deletes_done') return { data: args.ids.length, error: null };
    return { data: [], error: null };
  });
  const admin = { rpc, storage: { from: () => ({ remove: async (paths) => ({ data: paths.map((name) => ({ name })), error: null }) }) } };
  const fetch = async (url, init) => {
    const key = decodeURIComponent(new URL(url).pathname.replace('/test-bucket/', ''));
    deleted.push([init.method, key]);
    return new Response(null, { status: failing.includes(key) ? 500 : 204 });
  };
  const run = () => loadEdge('cleanup-media', admin, undefined, { env, fetch })(request({}, { headers: { 'x-cleanup-key': 'test-cleanup-secret' } }));
  return { run, rpc, deleted };
}

it('cleanup deletes the R2 files on the list (with their small copies) and only then ticks them off', async () => {
  const { run, rpc, deleted } = cleanupWorld({ waiting: [{ id: 1, name: photo, has_small: true }, { id: 2, name: video, has_small: false }] });
  const response = await run();
  expect(response.status).toBe(200);
  expect(deleted).toEqual([['DELETE', photo], ['DELETE', `${photo}.small`], ['DELETE', video]]);
  expect(rpc).toHaveBeenCalledWith('r2_deletes_done', { ids: [1, 2] });
  expect((await response.json()).onR2).toBe(2);
});

it('cleanup keeps a file on the list when R2 could not delete it, and the rest of the cleanup still counts', async () => {
  const { run, rpc } = cleanupWorld({ waiting: [{ id: 1, name: photo, has_small: false }, { id: 2, name: video, has_small: false }], failing: [photo] });
  const response = await run();
  expect(response.status).toBe(200);
  expect(rpc).toHaveBeenCalledWith('r2_deletes_done', { ids: [2] });
});

it('cleanup leaves R2 alone while it is not set up', async () => {
  const { run, rpc, deleted } = cleanupWorld({ waiting: [{ id: 1, name: photo, has_small: false }], env: {} });
  expect((await run()).status).toBe(200);
  expect(deleted).toEqual([]);
  expect(rpc.mock.calls.some(([name]) => name === 'r2_claim_deletes')).toBe(false);
});

// ---------------------------------------------------------------------------
// The one-time move of the old files (media-move)
// ---------------------------------------------------------------------------
function moveWorld({ files = [], env = R2, putStatus = 200, wrongSize = [] } = {}) {
  const r2 = new Map();
  const calls = { rpc: [], downloads: [], removed: 0 };
  const admin = {
    rpc: async (name, args) => {
      calls.rpc.push([name, args]);
      if (name === 'media_cleanup_key_ok') return { data: args.given === 'test-cleanup-secret', error: null };
      if (name === 'r2_migration_candidates') {
        return { data: files.filter((file) => file.name > args.after_name && (!args.folder || file.name.split('/')[1] === args.folder)).slice(0, args.max_files), error: null };
      }
      if (name === 'r2_register_migrated') return { data: args.names.length, error: null };
      if (name === 'r2_unregister_migrated') return { data: 7, error: null };
      throw new Error(`unexpected ${name}`);
    },
    storage: { from: () => ({
      download: async (name) => {
        calls.downloads.push(name);
        const file = files.find((item) => item.name === name);
        return file?.unreadable ? { data: null, error: { message: 'gone' } } : { data: new Blob([new Uint8Array(file.bytes)]), error: null };
      },
      remove: async () => { calls.removed += 1; return { data: [], error: null }; },
    }) },
  };
  const fetch = async (url, init) => {
    const key = decodeURIComponent(new URL(url).pathname.replace('/test-bucket/', ''));
    if (init.method === 'PUT') {
      if (putStatus !== 200) return new Response(null, { status: putStatus });
      r2.set(key, { size: init.body.byteLength, headers: init.headers });
      return new Response(null, { status: 200 });
    }
    const saved = r2.get(key);
    return saved ? new Response(null, { status: 200, headers: { 'content-length': String(wrongSize.includes(key) ? saved.size - 1 : saved.size) } }) : new Response(null, { status: 404 });
  };
  const run = (body, key = 'test-cleanup-secret') => loadEdge('media-move', admin, undefined, { env, fetch })(request(body, { headers: { 'x-cleanup-key': key } }));
  return { run, calls, r2 };
}
const oldFiles = [
  { name: `${ME}/posts/a.jpg`, bytes: 1200, mime: 'image/jpeg' },
  { name: `${ME}/posts/b.mov`, bytes: 5000, mime: 'application/octet-stream' },
  { name: `${ME}/stories/c.mp4`, bytes: 800, mime: 'video/mp4' },
];

it('the move is only for someone with the cleanup secret', async () => {
  const { run, calls } = moveWorld({ files: oldFiles });
  expect((await run({ action: 'copy' }, 'wrong')).status).toBe(401);
  expect(calls.downloads).toEqual([]);
});

it('without an action it is a dry run: it counts and writes nothing', async () => {
  const { run, calls, r2 } = moveWorld({ files: oldFiles });
  const body = await (await run({})).json();
  expect(body).toMatchObject({ dryRun: true, filesLeft: 3, r2Ready: true });
  expect(calls.downloads).toEqual([]);
  expect(r2.size).toBe(0);
  expect(calls.rpc.some(([name]) => name === 'r2_register_migrated')).toBe(false);
});

it('copy: each file is copied, checked on R2, and only then noted – and nothing is ever deleted from Supabase', async () => {
  const { run, calls, r2 } = moveWorld({ files: oldFiles });
  const body = await (await run({ action: 'copy', folder: 'posts' })).json();
  expect(body).toMatchObject({ copied: 2, noted: 2, failed: [], more: false, deletedFromSupabase: 0 });
  expect([...r2.keys()]).toEqual([`${ME}/posts/a.jpg`, `${ME}/posts/b.mov`]);
  expect(r2.get(`${ME}/posts/a.jpg`).size).toBe(1200);
  expect(r2.get(`${ME}/posts/a.jpg`).headers['cache-control']).toBe('private, max-age=31536000, immutable');
  // A file Supabase has no kind for gets it from its ending.
  expect(r2.get(`${ME}/posts/b.mov`).headers['content-type']).toBe('video/quicktime');
  expect(calls.rpc.at(-1)).toEqual(['r2_register_migrated', { names: [`${ME}/posts/a.jpg`, `${ME}/posts/b.mov`], smalls: [false, false] }]);
  expect(calls.removed).toBe(0);
});

it('copy: a file that could not be read, sent or checked is not noted, and the others still are', async () => {
  const files = [{ ...oldFiles[0], unreadable: true }, oldFiles[1], oldFiles[2]];
  const { run, calls } = moveWorld({ files, wrongSize: [oldFiles[2].name] });
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const body = await (await run({ action: 'copy' })).json();
    expect(body.copied).toBe(1);
    expect(body.failed.map((file) => file.name)).toEqual([oldFiles[0].name, oldFiles[2].name]);
    expect(calls.rpc.at(-1)[1].names).toEqual([oldFiles[1].name]);
  } finally { warning.mockRestore(); }
});

it('copy: at most 25 files per call, and it says when there is more', async () => {
  const many = Array.from({ length: 40 }, (_, i) => ({ name: `${ME}/posts/${String(i).padStart(2, '0')}.jpg`, bytes: 10, mime: 'image/jpeg' }));
  const { run } = moveWorld({ files: many });
  const body = await (await run({ action: 'copy', max: 500 })).json();
  expect(body).toMatchObject({ copied: 25, more: true, last: `${ME}/posts/24.jpg` });
});

it('copy refuses politely while R2 is not set up, and undo deletes nothing', async () => {
  const { run } = moveWorld({ files: oldFiles, env: {} });
  expect((await run({ action: 'copy' })).status).toBe(409);
  const { run: runUndo, calls } = moveWorld({ files: oldFiles });
  expect(await (await runUndo({ action: 'undo' })).json()).toEqual({ undone: 7, deleted: 0 });
  expect(calls.removed).toBe(0);
  expect((await runUndo({ action: 'delete-everything' })).status).toBe(400);
  expect((await runUndo({ action: 'copy', folder: 'blurs' })).status).toBe(400);
});
