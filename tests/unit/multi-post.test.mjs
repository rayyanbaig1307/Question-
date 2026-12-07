// 📸📸 Saving a post with several photos and videos (src/lib/posts.ts createMultiPost, the owner 6 Dec 2026).
// They upload one after another, in order, to file names chosen beforehand; then ONE post is saved: the first in
// the usual columns, the others in `more`. A second try uses the same plan, so nothing is saved twice.
import { describe, expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

const plain = (value) => JSON.parse(JSON.stringify(value));
const photo = (n) => ({ kind: 'photo', uri: `file:///${n}.jpg` });
const video = (n) => ({ kind: 'video', uri: `file:///${n}.mp4`, overlayUri: null });

function setup({ insertError = null, existing = null, uploadFails = {} } = {}) {
  const log = { uploads: [], inserted: [], removed: [], audience: [], looked: [] };
  let ids = 0;
  const supabase = {
    from: () => ({
      insert: (row) => ({
        select: () => ({
          single: async () => {
            log.inserted.push(plain(row));
            return insertError ? { data: null, error: insertError, status: 409 } : { data: { ...row, created_at: 'now' }, error: null, status: 201 };
          },
        }),
      }),
      select: () => ({ eq: (_column, id) => ({ maybeSingle: async () => { log.looked.push(id); return { data: existing, error: null, status: 200 }; } }) }),
      delete: () => ({ eq: async () => ({ error: null }) }),
    }),
  };
  const posts = loadLibrary('posts', {
    supabase,
    mocks: {
      'expo-crypto': { randomUUID: () => `id-${++ids}` },
      './audienceList': { prepareAudience: async (...args) => { log.audience.push(plain(args)); } },
      './dares': { todayDareDay: () => '2026-12-06' },
      './drop': { forgetMyDrop() {}, timeZoneOffsetMinutes: () => 0 },
      './errors': { serverFailure: (error, status) => Object.assign(new Error(error.message), { code: error.code, status }) },
      './media': {
        planCapturePaths: (userId, folder, capture) => ({
          media: `${userId}/${folder}/${capture.uri.slice(8)}`,
          poster: capture.kind === 'video' ? `${userId}/${folder}/${capture.uri.slice(8)}.jpg` : null,
          overlay: null,
        }),
        uploadCapture: async (userId, folder, capture, options) => {
          log.uploads.push([folder, capture.uri, options.paths.media]);
          if (uploadFails[capture.uri]) throw new Error(uploadFails[capture.uri]);
          return {
            fields: { media_path: options.paths.media, media_type: capture.kind, poster_path: options.paths.poster, overlay_path: options.paths.overlay },
            stillUri: null,
          };
        },
        deleteMedia: async (paths) => { log.removed.push([...paths]); },
        mediaFiles: (row) => [row.media_path, row.poster_path, row.overlay_path, row.blur_path].filter(Boolean),
        makeBlurPreview: async () => '',
        uploadMedia: async () => '',
      },
    },
  });
  return { posts, log };
}

describe('a post with several photos and videos', () => {
  it('uploads them in order, then saves one post: the first in the usual place, the others in "more"', async () => {
    const { posts, log } = setup();
    const captures = [photo(1), video(2), photo(3)];
    const plan = posts.planMultiPost('me', captures);
    expect(plan.id).toBe('id-1');
    const progress = [];
    const saved = await posts.createMultiPost('me', captures, '  Beach day ', plan, {
      audience: 'list:abc', people: ['sam'], onProgress: (done, total) => progress.push([done, total]),
    });

    expect(log.uploads).toEqual([
      ['posts', 'file:///1.jpg', 'me/posts/1.jpg'],
      ['posts', 'file:///2.mp4', 'me/posts/2.mp4'],
      ['posts', 'file:///3.jpg', 'me/posts/3.jpg'],
    ]);
    expect(progress).toEqual([[0, 3], [1, 3], [2, 3], [3, 3]]);
    // The list of people is saved before the post (a post for specific people must never be seen by all friends).
    expect(log.audience).toEqual([['me', 'list:abc', ['sam']]]);
    expect(log.inserted).toEqual([{
      id: 'id-1', user_id: 'me',
      media_path: 'me/posts/1.jpg', media_type: 'photo', poster_path: null, overlay_path: null,
      more: [
        { media_path: 'me/posts/2.mp4', media_type: 'video', poster_path: 'me/posts/2.mp4.jpg', overlay_path: null },
        { media_path: 'me/posts/3.jpg', media_type: 'photo', poster_path: null, overlay_path: null },
      ],
      caption: 'Beach day', audience: 'list:abc',
    }]);
    expect(saved.id).toBe('id-1');
  });

  it('one photo through the same door is a normal post (no "more" is sent at all)', async () => {
    const { posts, log } = setup();
    const plan = posts.planMultiPost('me', [photo(1)]);
    await posts.createMultiPost('me', [photo(1)], '', plan);
    expect(Object.keys(log.inserted[0])).not.toContain('more');
    expect(log.inserted[0].audience).toBe('everyone');
  });

  it('a normal post (the camera, the outbox) never sends "more" either, so it works on an older server', async () => {
    const { posts, log } = setup();
    await posts.insertPost('me', { id: 'x', fields: { media_path: 'me/posts/a.jpg', media_type: 'photo', poster_path: null, overlay_path: null }, caption: '' });
    expect(Object.keys(log.inserted[0])).not.toContain('more');
  });

  it('never more than 10, however many are handed over', async () => {
    const { posts, log } = setup();
    const captures = Array.from({ length: 13 }, (_, i) => photo(i));
    await posts.createMultiPost('me', captures, '', posts.planMultiPost('me', captures));
    expect(log.uploads).toHaveLength(10);
    expect(log.inserted[0].more).toHaveLength(9);
  });

  it('an upload that fails stops there: no post is saved, and the same plan is used for the next try', async () => {
    const failing = setup({ uploadFails: { 'file:///2.jpg': 'No connection' } });
    const captures = [photo(1), photo(2), photo(3)];
    const plan = failing.posts.planMultiPost('me', captures);
    await expect(failing.posts.createMultiPost('me', captures, '', plan)).rejects.toThrow('No connection');
    expect(failing.log.uploads.map((upload) => upload[1])).toEqual(['file:///1.jpg', 'file:///2.jpg']);
    expect(failing.log.inserted).toEqual([]);
    expect(failing.log.removed).toEqual([], 'the uploaded ones are kept for the next try');

    // The next try: the same names again (an upload to a name that's already there counts as done).
    const { posts, log } = setup();
    await posts.createMultiPost('me', captures, '', plan);
    expect(log.uploads.map((upload) => upload[2])).toEqual(plan.paths.map((item) => item.media));
    expect(log.inserted[0].id).toBe(plan.id);
  });

  it('"already there" on saving means the first try did save it: that post is the answer, not an error', async () => {
    const already = { id: 'id-1', user_id: 'me', media_path: 'me/posts/1.jpg' };
    const { posts, log } = setup({ insertError: { message: 'duplicate key', code: '23505' }, existing: already });
    const captures = [photo(1), photo(2)];
    const saved = await posts.createMultiPost('me', captures, '', posts.planMultiPost('me', captures));
    expect(saved).toEqual(already);
    expect(log.looked).toEqual(['id-1']);

    // Any other "no" from the server is passed on (with its own words).
    const refused = setup({ insertError: { message: 'A post can have up to 10 photos and videos', code: '23514' } });
    await expect(refused.posts.createMultiPost('me', captures, '', refused.posts.planMultiPost('me', captures)))
      .rejects.toThrow('A post can have up to 10 photos and videos');
  });

  it('nothing picked, or a plan for fewer photos, is refused before anything is uploaded', async () => {
    const { posts, log } = setup();
    await expect(posts.createMultiPost('me', [], '', { id: 'x', paths: [] })).rejects.toThrow('Pick a photo or video first.');
    await expect(posts.createMultiPost('me', [photo(1), photo(2)], '', posts.planMultiPost('me', [photo(1)]))).rejects.toThrow();
    expect(log.uploads).toEqual([]);
  });

  it('leaving after a try that did not finish removes what was uploaded for it', async () => {
    const { posts, log } = setup();
    await posts.discardMultiPost(posts.planMultiPost('me', [photo(1), video(2)]));
    expect(log.removed).toEqual([['me/posts/1.jpg', 'me/posts/2.mp4', 'me/posts/2.mp4.jpg']]);
  });

  it('deleting the post removes every file: the first one and all the others', async () => {
    const { posts, log } = setup();
    await posts.deletePost({
      id: 'p1', user_id: 'me', drop_day: null,
      media_path: 'me/posts/1.jpg', media_type: 'photo', poster_path: null, overlay_path: null,
      more: [
        { media_path: 'me/posts/2.mp4', media_type: 'video', poster_path: 'me/posts/2.jpg', overlay_path: 'me/posts/2.png' },
        { media_path: 'me/posts/3.jpg', media_type: 'photo', poster_path: null, overlay_path: null },
      ],
    });
    expect(log.removed).toEqual([['me/posts/1.jpg', 'me/posts/2.mp4', 'me/posts/2.jpg', 'me/posts/2.png', 'me/posts/3.jpg']]);
  });
});
