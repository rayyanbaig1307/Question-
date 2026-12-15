const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, loadPure, renderScreen, act, textOf, unmount, host } = require('./harness.cjs');
const { loadProfileScreen } = require('./profile-helpers.cjs');

// 💗 Pin a bestie (the owner, 6 Dec 2026): Home puts each bestie's newest post first with a "💗 Bestie" label, the
// profile's ••• menu pins and unpins, and Settings → Besties manages the list. Private: only you see it.
const ME = 'alice';
const flush = () => act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
const hoursAgo = (hours) => new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
const feedPost = (id, user, hours, extra = {}) => ({
  id, user_id: user, drop_day: null, media_type: 'photo', media_path: `${user}/posts/${id}.jpg`, poster_path: null, overlay_path: null,
  blur_path: null, created_at: hoursAgo(hours), likeCount: 0, commentCount: 0, likedByMe: false, fromEveryone: false,
  author: { id: user, username: user, display_name: user }, ...extra,
});
// The real "besties first" order, with the pins given by the test.
const realBesties = (extra = {}) => ({
  ...loadPure('src/lib/besties.ts', {
    '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => {} },
    react: React,
    './supabase': { supabase: {} },
  }),
  ...extra,
});

// ---------------------------------------------------------------------------
// 1. Home
// ---------------------------------------------------------------------------
function loadHome({ posts, besties = [], older = [] }) {
  const asked = [];
  const screen = loadScreen('src/components/home/HomePage.tsx', {
    '@/components/FeedCard': { FeedCard: host('FeedCard') },
    '@/components/Overlays': { useOverlays: () => ({ showToast() {}, showOptions() {} }) },
    '@/lib/besties': realBesties({ useBesties: () => ({ ids: besties, available: true }) }),
    '@/lib/drop': {
      DROPS_NEED_A_POST: false,
      fetchMyDrops: async () => ({ days: new Set(), windows: [] }), NO_DROPS: { days: new Set(), windows: [] },
      useDropKeyOpen: () => false, useMyDropPosts: () => 0, useWithMyNewDrop: (_me, mine) => mine,
      postMedia: () => ({ still: null, video: null, overlay: null, locked: false, lock: null }),
    },
    '@/lib/feed': {
      fetchDiscover: async () => ({ posts, next: null }), setLiked: async () => {},
      fetchNewestPostsOf: async (me, people, since) => { asked.push([me, [...people], since]); return older.filter((post) => people.includes(post.user_id)); },
    },
    '@/lib/guess': { countUnguessed: async () => 0 },
    '@/lib/invite': { inviteFriends() {} },
    '@/lib/notifications': { onNotificationArrived: () => () => {} },
    '@/lib/peeks': { noteDropSeen() {} },
    '@/lib/media': { useMediaUrls: () => ({}) },
    '@/lib/posts': { onPostEdited: () => () => {}, deletePost: async () => {} },
    '@/lib/stories': { fetchStoryRings: async () => ({ mine: null, friends: [] }) },
    '@/lib/storyRings': { setStoryRings() {}, storyRingsTicket: () => 1 },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ report() {}, confirmBlock() {} }) },
    '@/theme': { colors: {}, font: {}, space: {}, pageBackground: {} },
    './HomeTabBar': { useTabBarSpace: () => 0 },
    './StoryRow': { StoryRow: host('StoryRow') },
  });
  return { screen, asked };
}
async function renderHome(setup) {
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(setup.screen.exports.HomePage, { visible: true, onCamera() {} })); });
  await flush();
  await flush();
  return tree;
}
const cards = (tree) => tree.root.findAllByType('FeedCard').map((card) => [card.props.post.id, card.props.bestie === true]);

test('Home: each bestie\'s newest post is first, in the order you pinned them, with the Bestie label – the rest keeps its place', async () => {
  const setup = loadHome({
    posts: [feedPost('a1', 'ann', 1), feedPost('b1', 'bob', 2), feedPost('c1', 'cara', 3), feedPost('b2', 'bob', 5), feedPost('d1', 'dan', 6)],
    besties: ['dan', 'bob'],
  });
  const tree = await renderHome(setup);
  try {
    assert.deepEqual(cards(tree), [['d1', true], ['b1', true], ['a1', false], ['c1', false], ['b2', false]]);
    assert.deepEqual(setup.asked, [], 'both besties are already in the feed: nothing more is asked');
  } finally { await unmount(tree); }
});

test('Home: a bestie whose newest post is not among the first posts is fetched and put first too', async () => {
  const setup = loadHome({
    posts: [feedPost('a1', 'ann', 1), feedPost('c1', 'cara', 3)],
    besties: ['bob'],
    older: [feedPost('b9', 'bob', 60)],
  });
  const tree = await renderHome(setup);
  try {
    assert.deepEqual(cards(tree), [['b9', true], ['a1', false], ['c1', false]]);
    assert.equal(setup.asked.length, 1);
    assert.deepEqual(setup.asked[0].slice(0, 2), [ME, ['bob']]);
    // Only posts from the last 7 days are asked for.
    const since = Date.parse(setup.asked[0][2]);
    assert.ok(Math.abs(Date.now() - 7 * 24 * 60 * 60 * 1000 - since) < 60_000);
  } finally { await unmount(tree); }
});

test('Home: no besties – the feed is exactly as before, no labels, and nothing extra is asked', async () => {
  const setup = loadHome({ posts: [feedPost('a1', 'ann', 1), feedPost('b1', 'bob', 2)] });
  const tree = await renderHome(setup);
  try {
    assert.deepEqual(cards(tree), [['a1', false], ['b1', false]]);
    assert.deepEqual(setup.asked, []);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// 2. The profile's ••• menu
// ---------------------------------------------------------------------------
function profileScreen({ besties = [], available = true, relation = 'friends', pinFails = null } = {}) {
  const calls = { pinned: [], unpinned: [], sheets: [], toasts: [], pushed: [] };
  const screen = loadProfileScreen({
    'expo-router': { router: { push: (to) => calls.pushed.push(to) }, useFocusEffect: (callback) => React.useEffect(callback, [callback]), useLocalSearchParams: () => ({ id: 'bob' }) },
    '@/components/FriendActions': { FriendActions: host('FriendActions') },
    '@/components/FollowButton': { FollowButton: host('FollowButton') },
    '@/components/HitUpButton': { HitUpButton: host('HitUpButton') },
    '@/components/Overlays': { useOverlays: () => ({ showOptions: (sheet) => calls.sheets.push(sheet), showToast: (text) => calls.toasts.push(text) }) },
    '@/components/PlusBadge': { PlusBadge: host('PlusBadge') },
    '@/components/PostGrid': { PostGrid: (props) => React.createElement('PostGrid', props, props.header) },
    '@/components/ScreenHeader': { ScreenHeader: host('ScreenHeader'), RoundIconButton: host('RoundIconButton'), BrandIconButton: host('BrandIconButton') },
    '@/components/SongCard': { SongCard: host('SongCard') },
    '@/components/StoryAvatar': { StoryAvatar: host('StoryAvatar') },
    '@/components/ProfilePhotoZoom': { ProfilePhotoZoom: host('ProfilePhotoZoom'), zoomBuzz() {} },
    '@/lib/auth': { useMe: () => ({ userId: ME, profile: { id: ME, username: ME } }) },
    '@/lib/besties': realBesties({
      useBesties: () => ({ ids: besties, available }),
      pinBestie: async (me, friend) => { if (pinFails) throw new Error(pinFails); calls.pinned.push([me, friend]); },
      unpinBestie: async (me, friend) => { calls.unpinned.push([me, friend]); },
    }),
    '@/lib/friends': { fetchRelation: async () => ({ kind: relation }) },
    '@/lib/insights': { recordProfileView() {}, fetchProfileScreenshots: async () => null, useProfileScreenshots() {} },
    '@/lib/posts': { onPostEdited: () => () => {}, fetchUserPosts: async () => [] },
    '@/lib/profiles': { fetchProfile: async () => ({ id: 'bob', username: 'bob', display_name: 'Bob', bio: '', avatar_path: null }), fetchProfileStats: async () => ({ posts: 0, friends: 1 }) },
    '@/lib/songs': { profileSong: () => null },
    '@/lib/stories': { fetchStoryRing: async () => null },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ report() {}, confirmBlock() {} }) },
  });
  return { screen, calls };
}
// Opens the ••• menu and gives back its choices.
async function menuOf(tree, calls) {
  // (The ••• button is handed to the top bar as its right-hand button.)
  const dots = tree.root.findByType('ScreenHeader').props.right;
  assert.equal(dots.props.label, 'More');
  await act(() => dots.props.onPress());
  return calls.sheets.at(-1).options;
}

test('profile menu: a friend can be pinned as a bestie – privately – and unpinned again', async () => {
  const setup = profileScreen();
  const tree = await renderScreen(setup.screen);
  try {
    await flush();
    const options = await menuOf(tree, setup.calls);
    assert.equal(options[0].label, '💗 Pin as bestie');
    await act(() => options[0].onPress());
    assert.deepEqual(setup.calls.pinned, [[ME, 'bob']]);
    assert.match(setup.calls.toasts.at(-1), /Only you can see this/);
  } finally { await unmount(tree); }

  const pinned = profileScreen({ besties: ['bob'] });
  const again = await renderScreen(pinned.screen);
  try {
    await flush();
    const options = await menuOf(again, pinned.calls);
    assert.equal(options[0].label, '💔 Unpin bestie');
    await act(() => options[0].onPress());
    assert.deepEqual(pinned.calls.unpinned, [[ME, 'bob']]);
  } finally { await unmount(again); }
});

test('profile menu: with 3 besties already, it says so and offers the Besties screen', async () => {
  const setup = profileScreen({ besties: ['x', 'y', 'z'], pinFails: 'You can pin up to 3 besties – unpin one first' });
  const tree = await renderScreen(setup.screen);
  try {
    await flush();
    const options = await menuOf(tree, setup.calls);
    await act(() => options[0].onPress());
    const [title, , buttons] = setup.screen.calls.alerts.at(-1);
    assert.equal(title, '3 besties is the most');
    buttons.find((choice) => choice.text === 'My besties').onPress();
    assert.deepEqual(setup.calls.pushed, ['/besties']);
  } finally { await unmount(tree); }
});

test('profile menu: no bestie option for someone who isn\'t your friend, or before the server has besties', async () => {
  for (const options of [{ relation: 'none' }, { relation: 'sent' }, { available: false }]) {
    const setup = profileScreen(options);
    const tree = await renderScreen(setup.screen);
    try {
      await flush();
      const menu = await menuOf(tree, setup.calls);
      assert.ok(!menu.some((option) => /bestie/i.test(option.label)), JSON.stringify(options));
      assert.ok(menu.some((option) => option.label === 'Report'), 'Report and Block are still there');
    } finally { await unmount(tree); }
  }
});

// The small "Bestie" button in the row on a friend's profile (the owner, 6 Dec 2026).
test('a friend\'s profile: the row of small buttons gets the bestie state, and its button pins and unpins', async () => {
  const setup = profileScreen();
  const tree = await renderScreen(setup.screen);
  try {
    await flush();
    const row = tree.root.findByType('FriendActions');
    assert.equal(row.props.bestie, false);
    assert.equal(row.props.person.id, 'bob');
    assert.equal(tree.root.findAllByType('FollowButton').length, 0, 'no big buttons for a friend');
    assert.equal(tree.root.findAllByType('HitUpButton').length, 0);
    await act(() => row.props.onBestie());
    assert.deepEqual(setup.calls.pinned, [[ME, 'bob']]);
    assert.match(setup.calls.toasts.at(-1), /Only you can see this/);
  } finally { await unmount(tree); }

  const pinned = profileScreen({ besties: ['bob'] });
  const again = await renderScreen(pinned.screen);
  try {
    await flush();
    const row = again.root.findByType('FriendActions');
    assert.equal(row.props.bestie, true);
    await act(() => row.props.onBestie());
    assert.deepEqual(pinned.calls.unpinned, [[ME, 'bob']]);
  } finally { await unmount(again); }

  // Before the server has besties: the row is told to leave the button out.
  const old = profileScreen({ available: false });
  const oldTree = await renderScreen(old.screen);
  try {
    await flush();
    assert.equal(oldTree.root.findByType('FriendActions').props.bestie, undefined);
  } finally { await unmount(oldTree); }
});

test('someone who isn\'t your friend keeps Add friend and Hit up, and gets no row of small buttons', async () => {
  for (const relation of ['none', 'sent', 'received']) {
    const setup = profileScreen({ relation });
    const tree = await renderScreen(setup.screen);
    try {
      await flush();
      assert.equal(tree.root.findAllByType('FriendActions').length, 0, relation);
      assert.equal(tree.root.findAllByType('FollowButton').length, 1, relation);
      assert.equal(tree.root.findAllByType('HitUpButton').length, 1, relation);
    } finally { await unmount(tree); }
  }
});

// ---------------------------------------------------------------------------
// 3. Settings → Besties
// ---------------------------------------------------------------------------
function bestiesScreen({ besties = [] } = {}) {
  const calls = { pinned: [], unpinned: [] };
  const state = { ids: besties };
  const screen = loadScreen('src/app/(app)/besties.tsx', {
    '@/lib/auth': { useMe: () => ({ userId: ME, profile: { id: ME, username: ME } }) },
    '@/lib/besties': realBesties({
      useBesties: () => ({ ids: state.ids, available: true }),
      pinBestie: async (me, friend) => { calls.pinned.push([me, friend]); state.ids = [...state.ids, friend]; },
      unpinBestie: async (me, friend) => { calls.unpinned.push([me, friend]); state.ids = state.ids.filter((id) => id !== friend); },
    }),
    '@/lib/friends': { fetchFriends: async () => ['ann', 'bob', 'cara', 'dan', 'eve'].map((id) => ({ id, username: id, display_name: id[0].toUpperCase() + id.slice(1) })) },
    '@/lib/invite': { inviteFriends() {} },
  });
  return { screen, calls, state };
}
const rows = (tree) => tree.root.findAllByType('Pressable').filter((node) => node.props.accessibilityRole === 'checkbox')
  .map((node) => [textOf(node.findAllByType('Text')[0]), node.props.accessibilityState.checked]);

test('Besties screen: your besties come first in the order pinned, with "2 of 3 pinned"; a tap pins or unpins', async () => {
  const setup = bestiesScreen({ besties: ['dan', 'bob'] });
  const tree = await renderScreen(setup.screen);
  try {
    await flush();
    assert.deepEqual(rows(tree), [['Dan', true], ['Bob', true], ['Ann', false], ['Cara', false], ['Eve', false]]);
    assert.match(tree.root.findAllByType('Text').map(textOf).join(' | '), /2 of 3 pinned/);
    assert.match(tree.root.findAllByType('Text').map(textOf).join(' | '), /Only you see this\s+list – they are never told/);
    const row = (name) => tree.root.findAllByType('Pressable').find((node) => node.props.accessibilityLabel === `${name}, bestie`);
    await act(() => row('Ann').props.onPress());
    await flush();
    assert.deepEqual(setup.calls.pinned, [[ME, 'ann']]);
    await act(() => row('Dan').props.onPress());
    await flush();
    assert.deepEqual(setup.calls.unpinned, [[ME, 'dan']]);
  } finally { await unmount(tree); }
});

test('Besties screen: with 3 pinned, tapping a fourth says to unpin one first and asks the server nothing', async () => {
  const setup = bestiesScreen({ besties: ['ann', 'bob', 'cara'] });
  const tree = await renderScreen(setup.screen);
  try {
    await flush();
    const row = tree.root.findAllByType('Pressable').find((node) => node.props.accessibilityLabel === 'Dan, bestie');
    await act(() => row.props.onPress());
    assert.equal(setup.screen.calls.alerts.at(-1)[0], '3 besties is the most');
    assert.deepEqual(setup.calls.pinned, []);
  } finally { await unmount(tree); }
});
