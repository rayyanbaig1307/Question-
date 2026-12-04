const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, act, unmount, host } = require('./harness.cjs');

// 🏠 The owner (4 Dec 2026): "When I scroll down the home feed and then I click the home button, it should take me
// back to the top." Tapping the Home tab while Home is already showing scrolls the feed up; from another page it
// just goes to Home, as before.
const CHAT = 0;
const CAMERA = 1;
const HOME = 2;

// The home screen (src/app/(app)/index.tsx) with a pager that remembers which page it was sent to.
function loadIndex() {
  const calls = { setPage: [], haptics: 0 };
  class Value { constructor(value) { this.value = value; } interpolate() { return 0; } }
  const HomePager = React.forwardRef(function HomePager(props, ref) {
    React.useImperativeHandle(ref, () => ({ setPage: (index) => calls.setPage.push(index) }));
    return React.createElement('HomePager', props, props.children);
  });
  const screen = loadScreen('src/app/(app)/index.tsx', {
    'expo-haptics': { selectionAsync: async () => { calls.haptics++; } },
    'expo-router': { router: { push() {}, setParams() {} }, useIsFocused: () => true, useLocalSearchParams: () => ({}) },
    'expo-status-bar': { StatusBar: host('StatusBar') },
    'react-native': {
      Animated: { Value, add: () => ({ interpolate: () => 0 }), event: () => () => {}, View: host('AnimatedView') },
      StyleSheet: { create: (value) => value, absoluteFill: {} },
      View: host('View'),
    },
    '@/components/home/CameraPage': { CameraPage: host('CameraPage') },
    '@/components/home/ChatPage': { ChatPage: host('ChatPage') },
    '@/components/home/HomePage': { HomePage: host('HomePage') },
    '@/components/home/HomePager': { HomePager },
    '@/components/home/HomeTabBar': { HomeTabBar: host('HomeTabBar') },
    '@/components/ThemeScene': { ThemeScene: host('ThemeScene') },
    '@/lib/activity': { useActivity: () => ({ unseen: 0, reload() {} }) },
    '@/lib/birthday': { wasAskedForBirthday: async () => true, fetchMyBirthday: async () => '2000-01-01', markAskedForBirthday() {} },
    '@/lib/chat': { useUnreadCount: () => 0 },
    '@/lib/friends': { useIncomingRequestCount: () => 0 },
    '@/lib/hitups': { useHitUps: () => ({ hitUps: [], reload() {} }) },
    '@/lib/notifications': { useClearNotificationsWhenOpen() {} },
    '@/lib/startup': { noteHomeDrawn() {}, useStartupDone: () => false },
    '@/theme': { colors: {}, isDark: false, themeScene: null },
  });
  return { screen, calls };
}

test('tapping Home while Home is showing sends the feed to the top (and does not move the pager)', async () => {
  const { screen, calls } = loadIndex();
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.Component)); });
  try {
    const tabs = () => tree.root.findByType('HomeTabBar').props;
    const home = () => tree.root.findByType('HomePage').props;
    // The app opens on Home, at the top: nothing to do yet.
    assert.equal(tabs().page, HOME);
    assert.equal(home().toTop, 0);
    await act(() => tabs().onSelect(HOME));
    assert.equal(home().toTop, 1, 'the Home page is told to go to the top');
    assert.deepEqual(calls.setPage, [], 'the pager stays where it is');
    assert.equal(calls.haptics, 1, 'a little tap you can feel');
    // Again: every tap counts.
    await act(() => tabs().onSelect(HOME));
    assert.equal(home().toTop, 2);
  } finally { await unmount(tree); }
});

test('from Chat or the Camera, the Home tab just goes to Home (the feed stays where you left it); the other tabs work as before', async () => {
  const { screen, calls } = loadIndex();
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.Component)); });
  try {
    const tabs = () => tree.root.findByType('HomeTabBar').props;
    const home = () => tree.root.findByType('HomePage').props;
    const swipeTo = (position) => act(() => tree.root.findByType('HomePager').props.onPageSelected({ nativeEvent: { position } }));
    await act(() => tabs().onSelect(CHAT));
    await act(() => tabs().onSelect(CAMERA));
    assert.deepEqual(calls.setPage, [CHAT, CAMERA]);
    // Now on the Chat page: Home goes to Home, and the feed is not sent to the top.
    await swipeTo(CHAT);
    assert.equal(tabs().page, CHAT);
    await act(() => tabs().onSelect(HOME));
    assert.deepEqual(calls.setPage, [CHAT, CAMERA, HOME]);
    assert.equal(home().toTop, 0);
    // Tapping Chat while on Chat still just asks the pager (nothing new there).
    await act(() => tabs().onSelect(CHAT));
    assert.deepEqual(calls.setPage, [CHAT, CAMERA, HOME, CHAT]);
    assert.equal(home().toTop, 0);
  } finally { await unmount(tree); }
});

// The Home page itself (src/components/home/HomePage.tsx), with a list that remembers where it was scrolled to.
function loadHomePage() {
  const scrolls = [];
  const screen = loadScreen('src/components/home/HomePage.tsx', {
    '@/components/FeedCard': { FeedCard: host('FeedCard') },
    '@/components/Overlays': { useOverlays: () => ({ showToast() {}, showOptions() {} }) },
    '@/lib/drop': {
      DROPS_NEED_A_POST: false,
      fetchMyDrops: async () => ({ days: new Set(), windows: [] }), NO_DROPS: { days: new Set(), windows: [] },
      useDropKeyOpen: () => false, useMyDropPosts: () => 0, useWithMyNewDrop: (_me, mine) => mine,
      postMedia: () => ({ still: null, video: null, overlay: null, locked: false, lock: null }),
    },
    '@/lib/feed': { fetchDiscover: async () => ({ posts: [], next: null }), setLiked: async () => {} },
    '@/lib/guess': { countUnguessed: async () => 0 },
    '@/lib/invite': { inviteFriends() {} },
    '@/lib/notifications': { onNotificationArrived: () => () => {} },
    '@/lib/peeks': { noteDropSeen() {} },
    '@/lib/media': { useMediaUrls: () => ({}) },
    '@/lib/posts': { deletePost: async () => {} },
    '@/lib/stories': { fetchStoryRings: async () => ({ mine: null, friends: [] }) },
    '@/lib/storyRings': { setStoryRings() {}, storyRingsTicket: () => 1 },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ report() {}, confirmBlock() {} }) },
    '@/theme': { colors: {}, font: {}, space: {}, pageBackground: {} },
    './HomeTabBar': { useTabBarSpace: () => 0 },
    './PageHeader': { PageHeader: host('PageHeader') },
    './StoryRow': { StoryRow: host('StoryRow') },
  });
  // A list that can be scrolled (the harness's own stand-in has nothing to scroll).
  screen.modules['react-native'].FlatList = React.forwardRef(function FlatList(props, ref) {
    React.useImperativeHandle(ref, () => ({ scrollToOffset: (where) => scrolls.push({ ...where }) }));
    return React.createElement('FlatList', props, props.ListHeaderComponent, props.ListEmptyComponent);
  });
  return { screen, scrolls };
}

test('the Home page scrolls to the top each time it is told to – and not when it first opens', async () => {
  const { screen, scrolls } = loadHomePage();
  const page = (toTop) => React.createElement(screen.exports.HomePage, { visible: true, onCamera() {}, toTop });
  let tree;
  await act(async () => { tree = renderer.create(page(0)); });
  await act(async () => {});
  try {
    assert.deepEqual(scrolls, [], 'opening Home scrolls nothing');
    await act(async () => { tree.update(page(1)); });
    assert.deepEqual(scrolls, [{ offset: 0, animated: true }]);
    // Drawn again with the same number (something else changed): no second scroll.
    await act(async () => { tree.update(page(1)); });
    assert.equal(scrolls.length, 1);
    await act(async () => { tree.update(page(2)); });
    assert.equal(scrolls.length, 2);
  } finally { await unmount(tree); }
});
