const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, act, unmount, host, textOf, outboxStore } = require('./harness.cjs');

// The outbox stand-in, plus a way to say "this send just finished" with any job (sent or failed, anyone's).
function outbox() {
  const listeners = new Set();
  const store = { ...outboxStore(), onOutboxDone: (listener) => { listeners.add(listener); return () => listeners.delete(listener); } };
  return { store, finish: (job) => listeners.forEach((listener) => listener(job)), listeners };
}

// 💬 How many comments, under every post (src/components/FeedCard.tsx): the number sits right next to the comment
// button (0 too), like on the full-screen photo (src/app/(app)/post/[id].tsx). A comment that finishes sending after
// you closed the comments (a slow signal) still makes the number go up on Home.

const post = (id, commentCount) => ({
  id, user_id: 'ray', drop_day: null, media_type: 'photo', media_path: `ray/posts/${id}.jpg`, created_at: '2026-11-22T10:00:00Z',
  caption: '', likeCount: 2, commentCount, likedByMe: false, fromEveryone: false, author: { id: 'ray', username: 'ray' },
});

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
    '@/components/ScratchRevealSafe': { ScratchReveal: null },
    '@/components/VideoClipSafe': { VideoClip: host('VideoClip') },
    '@/lib/time': { timeAgo: () => '1h' },
  });
}

async function renderCard(screen, shown) {
  let tree;
  await act(async () => {
    tree = renderer.create(React.createElement(screen.exports.FeedCard, { post: shown, url: 'https://x/p.jpg', onLike() {}, onMenu() {} }));
  });
  return tree;
}

const commentButton = (tree) => tree.root.findAllByType('Bouncy').find((node) => /comment/i.test(node.props.accessibilityLabel ?? ''));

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
      // Tapping it opens the comments, as before.
      await act(async () => button.props.onPress());
      assert.deepEqual(screen.calls.routes.at(-1), ['push', '/comments/p1']);
    } finally { await unmount(tree); }
  }
});

test('the "View all" line under the caption still shows when there are comments', async () => {
  const screen = loadCard();
  const tree = await renderCard(screen, post('p1', 3));
  try {
    const words = tree.root.findAllByType('Text').map(textOf);
    assert.ok(words.includes('View all 3 comments'), JSON.stringify(words));
  } finally { await unmount(tree); }
});

test('commentsLabel reads naturally', () => {
  const { commentsLabel } = loadCard().exports;
  assert.equal(commentsLabel(0), 'No comments yet');
  assert.equal(commentsLabel(1), '1 comment');
  assert.equal(commentsLabel(2), '2 comments');
});

// Home: a comment that finishes sending later makes its post's number go up (asked from the server, so it is the
// real number – never counted twice).
function loadHome(store, stats) {
  const asked = [];
  const screen = loadScreen('src/components/home/HomePage.tsx', {
    '@/components/FeedCard': { FeedCard: host('FeedCard') },
    '@/components/Overlays': { useOverlays: () => ({ showToast() {}, showOptions() {} }) },
    '@/lib/drop': {
      fetchMyDrops: async () => ({ days: new Set(), windows: [] }), NO_DROPS: { days: new Set(), windows: [] },
      useDropKeyOpen: () => false, useMyDropPosts: () => 0, useWithMyNewDrop: (_me, mine) => mine,
      postMedia: () => ({ still: null, video: null, overlay: null, locked: false, lock: null }),
    },
    '@/lib/feed': {
      fetchDiscover: async () => ({ posts: [post('p1', 1), post('p2', 0)], next: null }),
      fetchPostStats: async (me, id) => { asked.push([me, id]); return stats; },
      setLiked: async () => {},
    },
    '@/lib/guess': { countUnguessed: async () => 0 },
    '@/lib/invite': { inviteFriends() {} },
    '@/lib/notifications': { onNotificationArrived: () => () => {} },
    '@/lib/outbox': { ...store, useDropSending: () => null },
    '@/lib/peeks': { noteDropSeen() {} },
    '@/lib/media': { useMediaUrls: () => ({}) },
    '@/lib/posts': { deletePost: async () => {} },
    '@/lib/preferences': { useScratchToReveal: () => [false, () => {}] },
    '@/lib/stories': { fetchStoryRings: async () => ({ mine: null, friends: [] }) },
    '@/lib/storyRings': { setStoryRings() {}, storyRingsTicket: () => 1 },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ report() {}, confirmBlock() {} }) },
    '@/theme': { colors: {}, font: {}, space: {}, pageBackground: {} },
    './HomeTabBar': { useTabBarSpace: () => 0 },
    './PageHeader': { PageHeader: host('PageHeader') },
    './StoryRow': { StoryRow: host('StoryRow') },
  });
  return { screen, asked };
}

async function renderHome(screen) {
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.HomePage, { visible: true, onCamera() {} })); });
  await act(async () => {});
  return tree;
}

const counts = (tree) => Object.fromEntries(tree.root.findAllByType('FeedCard').map((card) => [card.props.post.id, card.props.post.commentCount]));

test('Home: a comment that finished sending later makes the number go up', async () => {
  const { store, finish, listeners } = outbox();
  const { screen, asked } = loadHome(store, { likeCount: 2, commentCount: 2, likedByMe: false });
  const tree = await renderHome(screen);
  try {
    assert.deepEqual(counts(tree), { p1: 1, p2: 0 });
    assert.equal(listeners.size, 1, 'Home listens for finished sends');
    await act(async () => {
      finish({ owner: 'alice', state: 'sent', what: { kind: 'comment', postId: 'p1', body: 'hi', parentId: null } });
    });
    await act(async () => {});
    assert.deepEqual(asked, [['alice', 'p1']]);
    assert.deepEqual(counts(tree), { p1: 2, p2: 0 });
  } finally { await unmount(tree); }
  assert.equal(listeners.size, 0, 'and stops listening when Home goes away');
});

test("Home: other sends, failed comments and someone else's jobs don't ask the server", async () => {
  const { store, finish } = outbox();
  const { screen, asked } = loadHome(store, { likeCount: 2, commentCount: 9, likedByMe: false });
  const tree = await renderHome(screen);
  try {
    await act(async () => {
      finish({ owner: 'alice', state: 'failed', what: { kind: 'comment', postId: 'p1', body: 'hi', parentId: null } });
      finish({ owner: 'bob', state: 'sent', what: { kind: 'comment', postId: 'p1', body: 'hi', parentId: null } });
      finish({ owner: 'alice', state: 'sent', what: { kind: 'text', friendId: 'bob', body: 'hi' } });
    });
    await act(async () => {});
    assert.deepEqual(asked, []);
    assert.deepEqual(counts(tree), { p1: 1, p2: 0 });
  } finally { await unmount(tree); }
});
