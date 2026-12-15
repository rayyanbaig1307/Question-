// 📸📸 The "New post" screen for a post with several photos and videos (src/app/(app)/post-new.tsx). The owner,
// 6 Dec 2026: "add the ability to add multi video posts, (pictures, and videos)".
// You get here with what you picked from Photos. The first one is the cover; tap one to move or remove it; Add
// picks more; Post uploads them in order and saves ONE post.
const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, act, textOf, button, unmount, host } = require('./harness.cjs');

const plain = (value) => JSON.parse(JSON.stringify(value));
const photo = (n) => ({ kind: 'photo', uri: `file:///pick-${n}.jpg` });
const video = (n) => ({ kind: 'video', uri: `file:///pick-${n}.mp4`, overlayUri: null });

async function newPost(picked, { more = null, fail = [], canGoBack = true, clean = null, edited = null } = {}) {
  const calls = { created: [], discarded: [], plans: 0, picker: [], sheets: [], toasts: [], remembered: [], progress: [] };
  const failures = [...fail];
  let release = null;
  const screen = loadScreen('src/app/(app)/post-new.tsx', {
    'expo-image': { Image: host('Image') },
    'expo-router': {
      router: {
        back: () => calls.routes.push(['back']),
        replace: (to) => calls.routes.push(['replace', to]),
        push: (to) => calls.routes.push(['push', to]),
        dismissTo: (to) => calls.routes.push(['dismissTo', to]),
        canGoBack: () => canGoBack,
      },
      useFocusEffect: (callback) => React.useEffect(callback, [callback]),
    },
    '@/components/Overlays': { useOverlays: () => ({ showOptions: (sheet) => calls.sheets.push(sheet), showToast: (text) => calls.toasts.push(text) }) },
    '@/lib/cleanWords': { checkClean: () => clean },
    '@/lib/media': { makePoster: async (uri) => `${uri}.still.jpg`, videoTooBig: () => false },
    '@/lib/pickForPost': { pickMoreForPost: async (room, plus) => { calls.picker.push([room, plus]); return more; } },
    '@/lib/plus': { usePlus: () => false },
    '@/lib/posts': { onPostEdited: () => () => {},
      planMultiPost: (userId, captures) => ({ id: `post-${++calls.plans}`, paths: captures.map((_, i) => ({ media: `m${i}`, poster: null, overlay: null })) }),
      createMultiPost: async (userId, captures, caption, plan, options) => {
        calls.created.push(plain({ userId, captures, caption, plan, audience: options.audience, people: options.people, ...(options.song ? { song: options.song } : {}) }));
        options.onProgress(0, captures.length);
        if (calls.hold) await new Promise((resolve) => { release = resolve; });
        const failure = failures.shift();
        if (failure) throw new Error(failure);
        options.onProgress(captures.length, captures.length);
        return { id: plan.id };
      },
      discardMultiPost: async (plan) => { calls.discarded.push(plan.id); },
    },
    '@/lib/videoLimits': { maxVideoSeconds: () => 30 },
    '@/theme': {
      colors: { bg: '#000', card: '#1E1E2A', border: '#333', accent: '#FF4F9A', white: '#fff', textMuted: '#999' },
      font: { small: { fontSize: 13 } }, radius: { md: 16 }, space: { xs: 4, sm: 8, md: 12, lg: 16 },
    },
  });
  calls.routes = [];
  screen.modules['@/lib/newPost'].startNewPost(picked);
  if (edited) screen.modules['@/lib/newPost'].giveEditedPostItem(edited.from, edited.to);
  screen.modules['@/lib/audience'].rememberAudience = (...args) => calls.remembered.push(plain(args));
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.default)); });
  const tiles = () => tree.root.findAllByType('Pressable');
  const labels = () => tiles().map((tile) => tile.props.accessibilityLabel);
  const badges = () => tiles().filter((tile) => tile.props.accessibilityLabel !== 'Add more photos or videos').map((tile) => textOf(tile.findAllByType('Text')[0]));
  const postButton = () => tree.root.findByType('Button');
  const sheet = () => calls.sheets.at(-1);
  const tapOption = (label) => act(async () => { sheet().options.find((option) => option.label === label).onPress(); });
  const words = () => tree.root.findAllByType('Text').map(textOf);
  return { tree, calls, screen, tiles, labels, badges, postButton, sheet, tapOption, words, release: () => release?.() };
}

test('what you picked shows in order: the first is the cover, the others are numbered, videos show a still picture', async () => {
  const { tree, labels, badges, tiles, postButton, words } = await newPost([photo(1), video(2), photo(3)]);
  try {
    assert.deepEqual(labels(), ['Photo 1 of 3, the cover', 'Video 2 of 3', 'Photo 3 of 3', 'Add more photos or videos']);
    assert.deepEqual(badges(), ['Cover', '2', '3']);
    assert.deepEqual(tiles().slice(0, 3).map((tile) => tile.findByType('Image').props.source.uri),
      ['file:///pick-1.jpg', 'file:///pick-2.mp4.still.jpg', 'file:///pick-3.jpg']);
    assert.equal(tiles()[1].findAllByType('Ionicons').some((icon) => icon.props.name === 'play'), true, 'a video has a play mark');
    assert.equal(postButton().props.title, 'Post 3 to my profile');
    assert.ok(words().includes('2 photos and 1 video in one post'));
    // Big text can't blow the little number badges up.
    for (const tile of tiles().slice(0, 3)) assert.ok(tile.findAllByType('Text')[0].props.maxFontSizeMultiplier <= 1.3);
    assert.ok(tiles().every((tile) => tile.props.accessibilityRole === 'button'));
  } finally { await unmount(tree); }
});

test('tap one to move it, make it the cover, or remove it', async () => {
  const { tree, tiles, sheet, tapOption, labels, calls } = await newPost([photo(1), video(2), photo(3)]);
  try {
    const uris = () => tiles().slice(0, -1).map((tile) => tile.findByType('Image').props.source.uri.replace('file:///pick-', '').replace('.still.jpg', ''));
    await act(async () => { tiles()[0].props.onPress(); });
    assert.equal(sheet().title, 'Photo 1 of 3');
    assert.deepEqual([...sheet().options.map((option) => option.label)], ['Add stickers & text', 'Move later', 'Remove this photo'], 'the first can only go later');
    await act(async () => { tiles()[2].props.onPress(); });
    assert.deepEqual([...sheet().options.map((option) => option.label)], ['Add stickers & text', 'Make it the cover (first)', 'Move earlier', 'Remove this photo']);
    await tapOption('Make it the cover (first)');
    assert.deepEqual(uris(), ['3.jpg', '1.jpg', '2.mp4']);
    await act(async () => { tiles()[2].props.onPress(); });
    assert.equal(sheet().title, 'Video 3 of 3');
    assert.equal(sheet().options.some((option) => option.label === 'Add stickers & text'), false, 'photos only');
    await tapOption('Move earlier');
    assert.deepEqual(uris(), ['3.jpg', '2.mp4', '1.jpg']);
    await act(async () => { tiles()[0].props.onPress(); });
    await tapOption('Move later');
    assert.deepEqual(uris(), ['2.mp4', '3.jpg', '1.jpg']);
    await act(async () => { tiles()[0].props.onPress(); });
    assert.equal(sheet().options.at(-1).destructive, true);
    await tapOption('Remove this video');
    assert.deepEqual(labels(), ['Photo 1 of 2, the cover', 'Photo 2 of 2', 'Add more photos or videos']);
    assert.deepEqual(calls.routes, []);
  } finally { await unmount(tree); }
});

test('Add picks more: only as many as still fit, nothing twice, and it says when something was left out', async () => {
  const nine = Array.from({ length: 9 }, (_, i) => photo(i + 1));
  const { tree, tiles, calls, labels, screen } = await newPost(nine, { more: { ready: [photo(3), photo(10), photo(11)], leftOut: 1 } });
  try {
    await act(async () => { tiles().at(-1).props.onPress(); });
    assert.deepEqual(calls.picker, [[1, false]], 'room for 1 more');
    assert.equal(labels().length, 10, '10 tiles and no Add tile any more');
    assert.equal(labels().at(-1), 'Photo 10 of 10');
    assert.equal(labels().includes('Add more photos or videos'), false);
    const [title, message] = screen.calls.alerts.at(-1);
    assert.equal(title, 'Some were left out');
    assert.match(message, /1 video is left out/);
    assert.match(message, /A post can have up to 10\./);
  } finally { await unmount(tree); }
});

test('Post uploads them in the order shown, saves one post with your caption and who sees it, and opens it', async () => {
  const { tree, calls, postButton, screen } = await newPost([photo(1), video(2)]);
  try {
    await act(async () => { tree.root.findByType('TextField').props.onChangeText('  Beach day  '); });
    await act(async () => { tree.root.findByType('AudiencePicker').props.onChange({ kind: 'close_friends' }); });
    await act(async () => { postButton().props.onPress(); });
    assert.deepEqual(calls.created, [{
      userId: 'alice', captures: [photo(1), video(2)], caption: '  Beach day  ',
      plan: { id: 'post-1', paths: [{ media: 'm0', poster: null, overlay: null }, { media: 'm1', poster: null, overlay: null }] },
      audience: 'close_friends',
    }]);
    assert.deepEqual(calls.toasts, ['Posted 🎉']);
    assert.deepEqual(calls.routes, [['dismissTo', '/'], ['push', '/post/post-1']]);
    assert.deepEqual(calls.remembered, [['alice', { kind: 'close_friends' }]]);
    assert.equal(screen.calls.alerts.length, 0);
    await unmount(tree);
    assert.deepEqual(calls.discarded, [], 'a post that was saved keeps its files');
  } finally { await unmount(tree).catch(() => {}); }
});

test('while it uploads: the button spins, it says which one is going, and a second tap does nothing', async () => {
  const { tree, calls, postButton, words, release, tiles, sheet } = await newPost([photo(1), photo(2), photo(3)]);
  try {
    calls.hold = true;
    await act(async () => { postButton().props.onPress(); });
    assert.equal(postButton().props.loading, true);
    assert.ok(words().includes('Uploading 1 of 3…'));
    await act(async () => { postButton().props.onPress(); });
    assert.equal(calls.created.length, 1, 'one post, however often Post is tapped');
    // Nothing can be moved, removed or added while it's going.
    await act(async () => { tiles()[0].props.onPress(); });
    assert.equal(sheet(), undefined);
    assert.equal(tiles().at(-1).props.disabled, true);
    await act(async () => { release(); });
    assert.equal(postButton().props.loading, false);
    assert.deepEqual(calls.toasts, ['Posted 🎉']);
  } finally { await unmount(tree).catch(() => {}); }
});

test('a try that fails says so and keeps everything; trying again uses the SAME plan (nothing is saved twice)', async () => {
  const { tree, calls, postButton, screen, labels } = await newPost([photo(1), photo(2)], { fail: ['No connection'] });
  try {
    await act(async () => { postButton().props.onPress(); });
    const [title, message] = screen.calls.alerts.at(-1);
    assert.equal(title, 'Could not post');
    assert.match(message, /No connection/);
    assert.match(message, /Nothing is lost/);
    assert.deepEqual(calls.routes, []);
    assert.equal(labels().length, 3, 'the photos are still there');
    assert.equal(postButton().props.loading, false);

    await act(async () => { postButton().props.onPress(); });
    assert.deepEqual(calls.created.map((call) => call.plan.id), ['post-1', 'post-1']);
    assert.deepEqual(calls.discarded, []);
    assert.deepEqual(calls.routes, [['dismissTo', '/'], ['push', '/post/post-1']]);
  } finally { await unmount(tree).catch(() => {}); }
});

test('changing the photos after a failed try makes a fresh plan and tidies the old uploads away; leaving does too', async () => {
  const { tree, calls, postButton, tiles, tapOption } = await newPost([photo(1), photo(2), photo(3)], { fail: ['No connection', 'No connection'] });
  try {
    await act(async () => { postButton().props.onPress(); });
    await act(async () => { tiles()[2].props.onPress(); });
    await tapOption('Remove this photo');
    await act(async () => { postButton().props.onPress(); });
    assert.deepEqual(calls.created.map((call) => [call.plan.id, call.captures.length]), [['post-1', 3], ['post-2', 2]]);
    assert.deepEqual(calls.discarded, ['post-1']);
    // You give up and leave: what the second try uploaded is tidied away too.
    await unmount(tree);
    assert.deepEqual(calls.discarded, ['post-1', 'post-2']);
  } finally { await unmount(tree).catch(() => {}); }
});

test('a caption with words that are not allowed is not posted', async () => {
  const { tree, calls, postButton, screen } = await newPost([photo(1), photo(2)], { clean: 'Please keep it kind.' });
  try {
    await act(async () => { postButton().props.onPress(); });
    assert.deepEqual(screen.calls.alerts.at(-1).slice(0, 2), ['Not posted', 'Please keep it kind.']);
    assert.equal(calls.created.length, 0);
  } finally { await unmount(tree); }
});

test('opened with nothing picked, or the last one removed: it goes back (home when there is nowhere to go back to)', async () => {
  const empty = await newPost([]);
  try {
    assert.deepEqual(empty.calls.routes, [['back']]);
  } finally { await unmount(empty.tree); }
  const fresh = await newPost([], { canGoBack: false });
  try {
    assert.deepEqual(fresh.calls.routes, [['replace', '/']]);
  } finally { await unmount(fresh.tree); }
  const one = await newPost([photo(1)]);
  try {
    assert.equal(one.postButton().props.title, 'Post to my profile');
    await act(async () => { one.tiles()[0].props.onPress(); });
    assert.deepEqual([...one.sheet().options.map((option) => option.label)], ['Add stickers & text', 'Remove this photo']);
    await one.tapOption('Remove this photo');
    assert.deepEqual(one.calls.routes, [['back']]);
  } finally { await unmount(one.tree); }
});

// 🎵 A song on the post (the owner, 7 Dec 2026).
test('New post has "Add a song"; a picked song is saved with the post and forgotten afterwards', async () => {
  const { tree, postButton, calls, screen } = await newPost([photo(1), photo(2)]);
  const store = screen.modules['@/lib/postSong'];
  const song = { id: 1, title: 'Dancing Queen', artist: 'ABBA', artworkUrl: 'https://a.mzstatic.com/x.jpg', previewUrl: 'https://a.apple.com/x.m4a', linkUrl: 'https://music.apple.com/x' };
  try {
    assert.equal(tree.root.findAllByType('AddSong').length, 1);
    await act(async () => { store.setPostSong(song); });
    await act(async () => { await postButton().props.onPress(); });
    assert.deepEqual(calls.created[0].song, song);
    assert.equal(store.getPostSong(), null);
  } finally { await unmount(tree); }
});

test('New post without a song saves no song', async () => {
  const { tree, postButton, calls, screen } = await newPost([photo(1), photo(2)]);
  screen.modules['@/lib/postSong'].setPostSong(null);
  try {
    await act(async () => { await postButton().props.onPress(); });
    assert.equal('song' in calls.created[0], false);
  } finally { await unmount(tree); }
});

test('"Add stickers & text" opens the editor for that photo, and the finished photo comes back in its place', async () => {
  const first = await newPost([photo(1), photo(2)]);
  try {
    await act(async () => { first.tiles()[1].props.onPress(); });
    await first.tapOption('Add stickers & text');
    assert.deepEqual(JSON.parse(JSON.stringify(first.calls.routes)), [
      ['push', { pathname: '/editor', params: { uri: 'file:///pick-2.jpg', fit: 'contain', roll: '1', postItem: '1' } }],
    ]);
  } finally { await unmount(first.tree); }
  // Coming back: the editor handed over the finished photo, and it takes the old one's place.
  const back = await newPost([photo(1), photo(2)], { edited: { from: 'file:///pick-2.jpg', to: { kind: 'photo', uri: 'file:///edited.jpg' } } });
  try {
    const shown = back.tiles().slice(0, -1).map((tile) => tile.findByType('Image').props.source.uri);
    assert.deepEqual(shown, ['file:///pick-1.jpg', 'file:///edited.jpg']);
  } finally { await unmount(back.tree); }
});
