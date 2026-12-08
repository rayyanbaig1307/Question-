// ❤️ Who liked a post (src/app/(app)/likes/[postId].tsx) and 📦 saved posts in Keeps (src/app/(app)/keeps/index.tsx,
// "Save to Keeps" in the full-screen post's ⋯ menu – src/app/(app)/post/[id].tsx). The owner, 8 Dec 2026.
const test = require('node:test');
const assert = require('node:assert/strict');
const { React, loadScreen, renderScreen, act, textOf, unmount, host } = require('./harness.cjs');

const texts = (tree) => tree.root.findAllByType('Text').map(textOf);
const focusRouter = (routes, params = {}) => ({
  router: { push: (to) => routes.push(['push', to]), back() {}, dismissTo: (to) => routes.push(['dismissTo', to]) },
  useLocalSearchParams: () => params,
  useFocusEffect: (callback) => React.useEffect(() => callback(), [callback]),
});
const person = (id, name) => ({ id, username: id, display_name: name, avatar_path: null });

// ---------------------------------------------------------------------------------------------------------------
// Who liked

function likesScreen(answer) {
  const routes = [];
  const asked = [];
  const screen = loadScreen('src/app/(app)/likes/[postId].tsx', {
    'expo-router': focusRouter(routes, { postId: 'p1' }),
    '@/components/PlusStar': { PlusStar: host('PlusStar') },
    '@/lib/feed': { fetchLikers: async (postId) => { asked.push(postId); return answer(); } },
    '@/lib/time': { timeAgo: () => '2h' },
  });
  return { screen, routes, asked };
}

test('Liked by: everyone who liked the post, newest first, with the Plus pill; a tap opens their profile', async () => {
  const { screen, routes, asked } = likesScreen(() => [
    { user_id: 'bob', created_at: '2026-12-08T10:00:00Z', user: person('bob', 'Bob') },
    { user_id: 'cat', created_at: '2026-12-08T09:00:00Z', user: person('cat', '') },
  ]);
  const tree = await renderScreen(screen);
  try {
    assert.deepEqual(asked, ['p1']);
    assert.ok(texts(tree).includes('Liked by') || tree.root.findAllByType('ScreenHeader')[0].props.title === 'Liked by');
    const rows = tree.root.findAllByType('Pressable').filter((node) => node.props.accessibilityHint === 'Opens their profile');
    assert.deepEqual(rows.map((row) => row.props.accessibilityLabel), ['Bob, liked 2h', 'cat, liked 2h']);
    assert.deepEqual(tree.root.findAllByType('PlusStar').map((star) => star.props.userId), ['bob', 'cat']);
    assert.ok(texts(tree).includes('@bob · 2h'));
    await act(async () => rows[1].props.onPress());
    assert.deepEqual(routes.at(-1), ['push', '/profile/cat']);
  } finally { await unmount(tree); }
});

test('Liked by: no likes yet, or no signal, says so in plain words', async () => {
  for (const [answer, title] of [[() => [], 'No likes yet'], [() => { throw new Error('offline'); }, "Couldn't load the likes"]]) {
    const { screen } = likesScreen(answer);
    const tree = await renderScreen(screen);
    try {
      assert.equal(tree.root.findAllByType('EmptyState')[0].props.title, title);
    } finally { await unmount(tree); }
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Keeps: Kept | Saved posts

function keepsScreen({ keeps = [], saved = [] } = {}) {
  const routes = [];
  const screen = loadScreen('src/app/(app)/keeps/index.tsx', {
    'expo-router': focusRouter(routes),
    'expo-image': { Image: host('ExpoImage') },
    '@/components/Bouncy': { Bouncy: host('Bouncy') },
    '@/components/PostGrid': { PostGrid: host('PostGrid') },
    '@/lib/keeps': { fetchKeeps: async () => keeps, fetchKeptPosts: async () => saved },
    '@/lib/media': { useMediaUrls: () => ({}) },
  });
  return { screen, routes };
}
const pills = (tree) => tree.root.findAllByType('Bouncy').filter((node) => node.props.accessibilityRole === 'tab');

test('Keeps opens on "Kept" (the editor saves, as before); "Saved posts" shows the saved posts in the post grid', async () => {
  const post = { id: 'p9', user_id: 'bob', media_path: 'bob/posts/x.jpg' };
  const { screen } = keepsScreen({
    keeps: [{ id: 'k1', user_id: 'alice', media_path: 'alice/keeps/a.jpg', media_type: 'photo', poster_path: null, created_at: 'now' }],
    saved: [{ post_id: 'p9', created_at: 'now', post }],
  });
  const tree = await renderScreen(screen);
  try {
    assert.deepEqual(pills(tree).map((pill) => textOf(pill)), ['Kept', 'Saved posts']);
    assert.deepEqual(pills(tree).map((pill) => pill.props.accessibilityState.selected), [true, false]);
    assert.equal(tree.root.findAllByType('PostGrid').length, 0);
    assert.equal(tree.root.findAllByType('ExpoImage').length, 1, 'the one kept photo');
    await act(async () => pills(tree)[1].props.onPress());
    assert.deepEqual(pills(tree).map((pill) => pill.props.accessibilityState.selected), [false, true]);
    const grid = tree.root.findByType('PostGrid');
    assert.deepEqual(grid.props.posts, [post]);
    assert.equal(grid.props.header.props.children, 'Only you can see what you saved. Nobody is told.');
  } finally { await unmount(tree); }
});

test('Saved posts, none yet: it says how to save one', async () => {
  const { screen } = keepsScreen();
  const tree = await renderScreen(screen);
  try {
    await act(async () => pills(tree)[1].props.onPress());
    const grid = tree.root.findByType('PostGrid');
    assert.deepEqual(grid.props.posts, []);
    assert.equal(grid.props.empty.props.title, 'No saved posts yet');
    assert.match(grid.props.empty.props.message, /Save to Keeps/);
  } finally { await unmount(tree); }
});
