const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, act, unmount, host, textOf, outboxStore } = require('./harness.cjs');

// ♡ 💬 Under every Home post (src/components/FeedCard.tsx) the number of likes and comments sit right next to their
// buttons (0 too), the same as on the full-screen photo (src/app/(app)/post/[id].tsx). The old "N likes" and "View
// all N comments" lines are gone (they said the same numbers again). A comment that finishes sending after you closed
// the comments (a slow signal) still makes the number go up – on Home and on the full-screen photo – and an older
// answer from the server never puts an older number back.

// The outbox stand-in, plus a way to say "this send just finished" with any job (sent or failed, anyone's).
function outbox() {
  const listeners = new Set();
  const store = { ...outboxStore(), onOutboxDone: (listener) => { listeners.add(listener); return () => listeners.delete(listener); } };
  return { store, finish: (job) => listeners.forEach((listener) => listener(job)), listeners };
}
const commentJob = (postId, extra = {}) => ({ owner: 'alice', state: 'sent', what: { kind: 'comment', postId, body: 'hi', parentId: null }, ...extra });
const later = () => { let settle; let fail; const promise = new Promise((resolve, reject) => { settle = resolve; fail = reject; }); return { promise, settle, fail }; };

const post = (id, commentCount, likeCount = 2) => ({
  id, user_id: 'ray', drop_day: null, media_type: 'photo', media_path: `ray/posts/${id}.jpg`, created_at: '2026-11-22T10:00:00Z',
  caption: 'sunset', likeCount, commentCount, likedByMe: false, fromEveryone: false, author: { id: 'ray', username: 'ray' },
});

// ---------------------------------------------------------------------------------------------------------------
// The card

function loadCard() {
  const animated = new Proxy(() => {}, { get: () => animated, apply: () => animated });
  return loadScreen('src/components/FeedCard.tsx', {
    'react-native-reanimated': {
      __esModule: true,
      default: { View: host('AnimatedView') },
      FadeOut: animated, ZoomIn: animated,
      useSharedValue: () => ({ get: () => 0, set() {} }),
      useAnimatedStyle: () => ({}),
      withDelay: () => 0, withSequence: () => 0, withTiming: () => 0,
    },
    'expo-image': { Image: host('ExpoImage') },
    '@/components/Bouncy': { Bouncy: host('Bouncy'), usePop: () => ({ pop() {}, style: {} }) },
    '@/components/DareBackButton': { DareBackButton: host('DareBackButton') },
    '@/components/DareBanner': { DareTag: host('DareTag'), ForfeitTag: host('ForfeitTag') },
    '@/components/DropPill': { DropBadge: host('DropBadge') },
    '@/components/HypeRating': { HypeRating: host('HypeRating') },
    '@/components/VideoClipSafe': { VideoClip: host('VideoClip') },
    '@/lib/time': { timeAgo: () => '1h' },
  });
}

async function renderCard(screen, shown, onLike = () => {}) {
  let tree;
  await act(async () => {
    tree = renderer.create(React.createElement(screen.exports.FeedCard, { post: shown, url: 'https://x/p.jpg', onLike, onMenu() {} }));
  });
  return tree;
}

const buttons = (tree) => tree.root.findAllByType('Bouncy');
const likeButton = (tree) => buttons(tree).find((node) => /like/i.test(node.props.accessibilityLabel ?? ''));
const likersButton = (tree) => tree.root.findAllByType('Pressable').find((node) => node.props.accessibilityHint === 'Shows who liked it');
const commentButton = (tree) => buttons(tree).find((node) => /comment/i.test(node.props.accessibilityLabel ?? ''));

test('every post shows how many comments it has, next to the comment button – 0 too', async () => {
  const screen = loadCard();
  for (const [count, label] of [[0, 'No comments yet'], [1, '1 comment'], [12, '12 comments']]) {
    const tree = await renderCard(screen, post('p1', count));
    try {
      const button = commentButton(tree);
      assert.ok(button, 'the comment button is there');
      assert.equal(textOf(button), String(count), 'the number is inside the button, next to the 💬');
      assert.equal(button.props.accessibilityLabel, label);
      assert.equal(button.props.accessibilityRole, 'button');
      assert.equal(button.props.accessibilityHint, 'Opens the comments');
      assert.equal(button.props.hitSlop, 8, 'easy to tap – it is the only way into the comments now');
      // Tapping it opens the comments, as before.
      await act(async () => button.props.onPress());
      assert.deepEqual(screen.calls.routes.at(-1), ['push', '/comments/p1']);
    } finally { await unmount(tree); }
  }
});

test('the number of likes sits next to the heart (0 too), and a tap still likes it', async () => {
  const screen = loadCard();
  for (const [count, value] of [[0, 'No likes yet'], [1, '1 like'], [57, '57 likes']]) {
    const liked = [];
    const tree = await renderCard(screen, post('p1', 3, count), (on) => liked.push(on));
    try {
      const button = likeButton(tree);
      assert.equal(button.props.accessibilityLabel, 'Like');
      assert.equal(button.props.accessibilityValue.text, value);
      assert.equal(button.props.accessibilityRole, 'button');
      await act(async () => button.props.onPress());
      assert.deepEqual(liked, [true]);
      // ❤️ The number is its own button right next to the heart: a tap shows who liked it (and doesn't like it).
      const number = likersButton(tree);
      assert.equal(textOf(number), String(count));
      assert.equal(number.props.accessibilityLabel, value);
      assert.equal(number.props.accessibilityRole, 'button');
      assert.equal(number.props.accessibilityHint, 'Shows who liked it');
      await act(async () => number.props.onPress());
      assert.deepEqual(screen.calls.routes.at(-1), ['push', '/likes/p1']);
      assert.deepEqual(liked, [true]);
    } finally { await unmount(tree); }
  }
});

test('the numbers are said once: no "N likes" line and no "View all N comments" line any more', async () => {
  const screen = loadCard();
  const tree = await renderCard(screen, post('p1', 3, 24));
  try {
    const words = tree.root.findAllByType('Text').map(textOf);
    assert.ok(!words.some((text) => /likes?$/.test(text)), JSON.stringify(words));
    assert.ok(!words.some((text) => /View (all|1)/.test(text)), JSON.stringify(words));
    // The caption is still there.
    assert.ok(words.some((text) => text.includes('sunset')), JSON.stringify(words));
  } finally { await unmount(tree); }
});

test('the labels read naturally', () => {
  const { commentsLabel, likesLabel } = loadCard().exports;
  assert.equal(commentsLabel(0), 'No comments yet');
  assert.equal(commentsLabel(1), '1 comment');
  assert.equal(commentsLabel(2), '2 comments');
  assert.equal(likesLabel(0), 'No likes yet');
  assert.equal(likesLabel(1), '1 like');
  assert.equal(likesLabel(2), '2 likes');
});

// ---------------------------------------------------------------------------------------------------------------
// Home: a comment that finishes sending later makes its post's number go up (asked from the server, so it is the
// real number – never counted twice).

function loadHome(store, { stats, feed }) {
  const asked = [];
  const loads = [];
  const screen = loadScreen('src/components/home/HomePage.tsx', {
    '@/components/FeedCard': { FeedCard: host('FeedCard') },
    '@/components/Overlays': { useOverlays: () => ({ showToast() {}, showOptions() {} }) },
    '@/lib/drop': {
      fetchMyDrops: async () => ({ days: new Set(), windows: [] }), NO_DROPS: { days: new Set(), windows: [] },
      useDropKeyOpen: () => false, useMyDropPosts: () => 0, useWithMyNewDrop: (_me, mine) => mine,
      postMedia: () => ({ still: null, video: null, overlay: null, locked: false, lock: null }),
    },
    '@/lib/feed': {
      fetchDiscover: () => { const answer = feed(loads.length); loads.push(answer); return answer; },
      fetchPostStats: (me, id) => { asked.push([me, id]); return stats(asked.length); },
      setLiked: async () => {},
    },
    '@/lib/guess': { countUnguessed: async () => 0 },
    '@/lib/invite': { inviteFriends() {} },
    '@/lib/notifications': { onNotificationArrived: () => () => {} },
    '@/lib/outbox': { ...store, useDropSending: () => null },
    '@/lib/peeks': { noteDropSeen() {} },
    '@/lib/media': { useMediaUrls: () => ({}) },
    '@/lib/posts': { onPostEdited: () => () => {}, deletePost: async () => {} },
    '@/lib/stories': { fetchStoryRings: async () => ({ mine: null, friends: [] }) },
    '@/lib/storyRings': { setStoryRings() {}, storyRingsTicket: () => 1 },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ report() {}, confirmBlock() {} }) },
    '@/theme': { colors: {}, font: {}, space: {}, pageBackground: {} },
    './HomeTabBar': { useTabBarSpace: () => 0 },
    './PageHeader': { PageHeader: host('PageHeader') },
    './StoryRow': { StoryRow: host('StoryRow') },
  });
  return { screen, asked, loads };
}

const firstPage = async () => ({ posts: [post('p1', 1), post('p2', 0)], next: null });

async function renderHome(screen, visible = true) {
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.HomePage, { visible, onCamera() {} })); });
  await act(async () => {});
  return tree;
}
const showHome = async (tree, screen, visible) => {
  await act(async () => { tree.update(React.createElement(screen.exports.HomePage, { visible, onCamera() {} })); });
  await act(async () => {});
};

const counts = (tree) => Object.fromEntries(tree.root.findAllByType('FeedCard').map((card) => [card.props.post.id, card.props.post.commentCount]));

test('Home: a comment that finished sending later makes the number go up', async () => {
  const { store, finish, listeners } = outbox();
  const { screen, asked } = loadHome(store, { feed: firstPage, stats: async () => ({ likeCount: 2, commentCount: 2, likedByMe: false }) });
  const tree = await renderHome(screen);
  try {
    assert.deepEqual(counts(tree), { p1: 1, p2: 0 });
    assert.equal(listeners.size, 1, 'Home listens for finished sends');
    await act(async () => { finish(commentJob('p1')); });
    await act(async () => {});
    assert.deepEqual(asked, [['alice', 'p1']]);
    assert.deepEqual(counts(tree), { p1: 2, p2: 0 });
  } finally { await unmount(tree); }
  assert.equal(listeners.size, 0, 'and stops listening when Home goes away');
});

test("Home: other sends, failed comments, someone else's jobs and posts Home doesn't show don't ask the server", async () => {
  const { store, finish } = outbox();
  const { screen, asked } = loadHome(store, { feed: firstPage, stats: async () => ({ likeCount: 2, commentCount: 9, likedByMe: false }) });
  const tree = await renderHome(screen);
  try {
    await act(async () => {
      finish(commentJob('p1', { state: 'failed' }));
      finish(commentJob('p1', { owner: 'bob' }));
      finish({ owner: 'alice', state: 'sent', what: { kind: 'text', friendId: 'bob', body: 'hi' } });
      finish(commentJob('not-on-home'));
    });
    await act(async () => {});
    assert.deepEqual(asked, []);
    assert.deepEqual(counts(tree), { p1: 1, p2: 0 });
  } finally { await unmount(tree); }
});

test('Home: while Home is hidden it does not listen (coming back loads everything again anyway)', async () => {
  const { store, finish, listeners } = outbox();
  const { screen, asked, loads } = loadHome(store, { feed: firstPage, stats: async () => ({ likeCount: 2, commentCount: 5, likedByMe: false }) });
  const tree = await renderHome(screen);
  try {
    await showHome(tree, screen, false);
    assert.equal(listeners.size, 0);
    await act(async () => { finish(commentJob('p1')); });
    assert.deepEqual(asked, []);
    await showHome(tree, screen, true);
    assert.equal(listeners.size, 1);
    assert.equal(loads.length, 2, 'Home loaded again when it came back');
  } finally { await unmount(tree); }
});

test('Home: a deleted post (no answer) or no signal leaves the number as it is', async () => {
  for (const stats of [async () => null, async () => { throw new Error('offline'); }]) {
    const { store, finish } = outbox();
    const { screen, asked } = loadHome(store, { feed: firstPage, stats });
    const tree = await renderHome(screen);
    try {
      await act(async () => { finish(commentJob('p1')); });
      await act(async () => {});
      assert.equal(asked.length, 1);
      assert.deepEqual(counts(tree), { p1: 1, p2: 0 });
    } finally { await unmount(tree); }
  }
});

test('Home: two comments in a row – an older answer that comes back last never wins', async () => {
  const { store, finish } = outbox();
  const answers = [];
  const { screen } = loadHome(store, { feed: firstPage, stats: () => { const answer = later(); answers.push(answer); return answer.promise; } });
  const tree = await renderHome(screen);
  try {
    await act(async () => { finish(commentJob('p1')); finish(commentJob('p1')); });
    await act(async () => { answers[1].settle({ likeCount: 2, commentCount: 3, likedByMe: false }); });
    assert.deepEqual(counts(tree), { p1: 3, p2: 0 });
    await act(async () => { answers[0].settle({ likeCount: 2, commentCount: 2, likedByMe: false }); });
    assert.deepEqual(counts(tree), { p1: 3, p2: 0 }, 'still 3');
  } finally { await unmount(tree); }
});

test('Home: a feed load that started before the fresh number keeps the fresh number when it lands', async () => {
  const { store, finish } = outbox();
  const pages = [];
  let clock = 1000;
  const { screen } = loadHome(store, {
    feed: (n) => { if (n === 0) return firstPage(); const page = later(); pages.push(page); return page.promise; },
    stats: async () => ({ likeCount: 2, commentCount: 2, likedByMe: false }),
  });
  // Home's own clock (the screen runs in a sandbox with a Date of its own).
  screen.getBinding('Date').now = () => clock;
  {
    const tree = await renderHome(screen);
    try {
      // Away (the comments) and back: Home starts loading again (the server reads the old number, 1).
      await showHome(tree, screen, false);
      clock = 2000;
      await showHome(tree, screen, true);
      // Meanwhile the comment is saved, and the fresh number (2) comes back first.
      clock = 3000;
      await act(async () => { finish(commentJob('p1')); });
      await act(async () => {});
      assert.deepEqual(counts(tree), { p1: 2, p2: 0 });
      // The slower page from before lands with the old number: the fresh one stays.
      await act(async () => { pages[0].settle({ posts: [post('p1', 1), post('p2', 0)], next: null }); });
      assert.deepEqual(counts(tree), { p1: 2, p2: 0 });
      // A load that starts after the fresh number trusts the server again (someone may have deleted a comment).
      clock = 4000;
      await showHome(tree, screen, false);
      await showHome(tree, screen, true);
      await act(async () => { pages[1].settle({ posts: [post('p1', 1), post('p2', 0)], next: null }); });
      assert.deepEqual(counts(tree), { p1: 1, p2: 0 });
    } finally { await unmount(tree); }
  }
});

// ---------------------------------------------------------------------------------------------------------------
// The full-screen photo

function loadViewer(stats, { video = false, kept = false } = {}) {
  const menus = [];
  const { store, finish, listeners } = outbox();
  const asked = [];
  const liking = { answer: async () => {}, calls: [] };
  const screen = loadScreen('src/app/(app)/post/[id].tsx', {
    'expo-image': { Image: host('ExpoImage') },
    'expo-status-bar': { StatusBar: host('StatusBar') },
    'expo-router': {
      router: { back() {}, push() {}, replace() {} },
      useLocalSearchParams: () => ({ id: 'p1' }),
      useFocusEffect: (callback) => React.useEffect(() => callback(), [callback]),
      // 🎵 The post's song plays while the screen is the one you're on.
      useIsFocused: () => true,
    },
    // The big heart of a double tap: its animation steps are plain numbers here (the last step is what it ends on).
    'react-native-reanimated': {
      __esModule: true, default: { View: host('AnimatedView') },
      useSharedValue: (initial) => React.useRef({ value: initial, get() { return this.value; }, set(next) { this.value = next; } }).current,
      useAnimatedStyle: (updater) => updater(), withTiming: (to) => to, withDelay: (_ms, to) => to, withSequence: (...steps) => steps[0],
    },
    '@/components/Button': { Button: host('Button') },
    '@/components/VideoClipSafe': { VideoClip: host('VideoClip') },
    '@/components/ZoomableImage': { ZoomableImage: host('ZoomableImage') },
    '@/components/Bouncy': { Bouncy: host('Bouncy'), usePop: () => ({ pop() {}, style: {} }) },
    '@/components/DareBackButton': { DareBackButton: host('DareBackButton') },
    '@/components/DareBanner': { DareTag: host('DareTag'), ForfeitTag: host('ForfeitTag') },
    '@/components/HypeRating': { HypeRating: host('HypeRating') },
    '@/components/DropPill': { DropBadge: host('DropBadge') },
    '@/components/FeedCard': {
      DropLockAction: host('DropLockAction'),
      commentsLabel: (n) => `${n} comments`,
      likesLabel: (n) => `${n} likes`,
      HEART_HIT_SLOP: {},
      LIKES_HIT_SLOP: {},
    },
    '@/components/IconButton': { IconButton: host('IconButton') },
    '@/components/Overlays': { useOverlays: () => ({ showToast() {}, showOptions: (sheet) => menus.push(sheet) }) },
    '@/lib/keeps': { isPostKept: async (me, id) => kept && me === 'alice' && id === 'p1' },
    '@/components/SafeEdge': { SafeEdge: host('SafeEdge') },
    '@/lib/feed': { fetchPostStats: (me, id) => { asked.push([me, id]); return stats(asked.length); }, setLiked: (...args) => { liking.calls.push(args); return liking.answer(); } },
    '@/lib/friends': { fetchRelation: async () => ({ kind: 'none' }) },
    '@/lib/insights': { fetchPostScreenshots: async () => null, useContentScreenshots() {} },
    '@/lib/drop': { postMedia: () => ({ still: 'a.jpg', video: video ? 'a.mp4' : null, overlay: null, locked: false, lock: null }), useMyDrops: () => null },
    '@/lib/media': { useMediaUrls: () => ({ 'a.jpg': 'https://x/a.jpg', 'a.mp4': 'https://x/a.mp4' }) },
    '@/lib/outbox': store,
    '@/lib/peeks': { noteDropSeen() {} },
    '@/lib/posts': { onPostEdited: () => () => {}, deletePost: async () => {}, fetchPost: async () => ({ id: 'p1', user_id: 'ray', drop_day: null, media_type: 'photo', media_path: 'a.jpg', created_at: '2026-11-22T10:00:00Z', caption: '', author: { id: 'ray', username: 'ray' } }) },
    '@/lib/time': { timeAgo: () => '1h' },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ report() {}, confirmBlock() {} }) },
    '@/theme': { colors: {}, font: {}, space: {}, radius: {} },
  });
  return { screen, finish, listeners, asked, liking, menus };
}

async function renderViewer(screen) {
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.Component)); });
  await act(async () => {});
  return tree;
}
const viewerComments = (tree) => {
  const button = tree.root.findAll((node) => node.props?.accessibilityHint === 'Opens the comments' && typeof node.type === 'string');
  return button.length ? button[0].props.accessibilityLabel : null;
};

test('full-screen photo: only your own sent comment on this post asks again; the number goes up', async () => {
  let count = 1;
  const { screen, finish, listeners, asked } = loadViewer(async () => ({ likeCount: 5, commentCount: count, likedByMe: false }));
  const tree = await renderViewer(screen);
  try {
    assert.equal(viewerComments(tree), '1 comments');
    assert.equal(asked.length, 1);
    count = 2;
    await act(async () => {
      finish(commentJob('other'));
      finish(commentJob('p1', { state: 'failed' }));
      finish(commentJob('p1', { owner: 'bob' }));
    });
    assert.equal(asked.length, 1, 'nothing else asks');
    await act(async () => { finish(commentJob('p1')); });
    await act(async () => {});
    assert.equal(asked.length, 2);
    assert.equal(viewerComments(tree), '2 comments');
  } finally { await unmount(tree); }
  assert.equal(listeners.size, 0, 'stops listening when it closes');
});

test('full-screen photo: an older answer (from when the screen opened) never puts the old number back', async () => {
  const answers = [];
  const { screen, finish } = loadViewer(() => { const answer = later(); answers.push(answer); return answer.promise; });
  const tree = await renderViewer(screen);
  try {
    await act(async () => { finish(commentJob('p1')); });
    await act(async () => { answers[1].settle({ likeCount: 5, commentCount: 2, likedByMe: false }); });
    assert.equal(viewerComments(tree), '2 comments');
    await act(async () => { answers[0].settle({ likeCount: 5, commentCount: 1, likedByMe: false }); });
    assert.equal(viewerComments(tree), '2 comments', 'still 2');
  } finally { await unmount(tree); }
});

// ❤️ Double-tap the post to like it (pinching still zooms the photo).
const likeLabels = (tree) => tree.root.findAll((node) => ['Like', 'Unlike'].includes(node.props?.accessibilityLabel) && typeof node.type === 'string').map((node) => node.props.accessibilityLabel);

test('full-screen photo: a double tap likes it once; a double tap on a liked post never takes the like back', async () => {
  const { screen, liking } = loadViewer(async () => ({ likeCount: 5, commentCount: 1, likedByMe: false }));
  const tree = await renderViewer(screen);
  try {
    assert.deepEqual(likeLabels(tree), ['Like']);
    const photo = tree.root.findByType('ZoomableImage');
    assert.equal(typeof photo.props.onDoubleTap, 'function', 'the photo is told what a double tap does');
    await act(async () => { tree.root.findByType('ZoomableImage').props.onDoubleTap(); });
    assert.deepEqual(liking.calls, [['alice', 'p1', true]]);
    assert.deepEqual(likeLabels(tree), ['Unlike'], 'the heart button is filled in');
    await act(async () => { tree.root.findByType('ZoomableImage').props.onDoubleTap(); });
    assert.equal(liking.calls.length, 1, 'still liked: nothing more is sent');
    assert.deepEqual(likeLabels(tree), ['Unlike']);
  } finally { await unmount(tree); }
});

test('full-screen video: two quick taps like it; one tap does nothing', async () => {
  const { screen, liking } = loadViewer(async () => ({ likeCount: 0, commentCount: 0, likedByMe: false }), { video: true });
  const tree = await renderViewer(screen);
  try {
    const video = () => tree.root.findAll((node) => typeof node.props?.onPress === 'function' && node.findAllByType('VideoClip').length > 0 && node.props.accessible === false)[0];
    await act(async () => { video().props.onPress(); });
    assert.equal(liking.calls.length, 0);
    await act(async () => { video().props.onPress(); });
    assert.deepEqual(liking.calls, [['alice', 'p1', true]]);
    assert.deepEqual(likeLabels(tree), ['Unlike']);
  } finally { await unmount(tree); }
});

test('full-screen photo: a like that fails is undone without undoing a newer comment number', async () => {
  let count = 1;
  const { screen, finish, liking } = loadViewer(async () => ({ likeCount: 5, commentCount: count, likedByMe: false }));
  const tree = await renderViewer(screen);
  try {
    const failing = later();
    liking.answer = () => failing.promise;
    const heart = tree.root.findAll((node) => node.props?.accessibilityLabel === 'Like' && typeof node.props.onPress === 'function')[0];
    await act(async () => { heart.props.onPress(); });
    count = 2;
    await act(async () => { finish(commentJob('p1')); });
    await act(async () => {});
    assert.equal(viewerComments(tree), '2 comments');
    await act(async () => { failing.fail(new Error('offline')); });
    await act(async () => {});
    assert.equal(viewerComments(tree), '2 comments', 'the comment number stays');
    assert.ok(tree.root.findAll((node) => node.props?.accessibilityLabel === 'Like').length > 0, 'the like was undone');
  } finally { await unmount(tree); }
});

test('full-screen photo: the number next to the heart opens who liked it; ••• offers Save to Keeps (or Remove, once saved)', async () => {
  for (const kept of [false, true]) {
    const { screen, menus, liking } = loadViewer(async () => ({ likeCount: 5, commentCount: 1, likedByMe: false }), { kept });
    const pushed = [];
    screen.modules['expo-router'].router.push = (to) => pushed.push(to);
    const tree = await renderViewer(screen);
    try {
      const number = tree.root.findAll((node) => node.props?.accessibilityHint === 'Shows who liked it' && typeof node.type === 'string')[0];
      assert.equal(number.props.accessibilityLabel, '5 likes');
      await act(async () => number.props.onPress());
      assert.deepEqual(pushed, ['/likes/p1']);
      assert.deepEqual(liking.calls, [], 'a tap on the number never likes it');
      const more = tree.root.findAllByType('IconButton').find((node) => node.props.label === 'More');
      await act(async () => more.props.onPress());
      assert.equal(menus.at(-1).options[0].label, kept ? '📦 Remove from Keeps' : '📦 Save to Keeps');
      await act(async () => menus.at(-1).options[0].onPress());
      assert.deepEqual(screen.calls.keeps, [[kept ? 'remove' : 'save', 'p1']]);
      // The menu knows the new answer straight away.
      await act(async () => more.props.onPress());
      assert.equal(menus.at(-1).options[0].label, kept ? '📦 Save to Keeps' : '📦 Remove from Keeps');
    } finally { await unmount(tree); }
  }
});
