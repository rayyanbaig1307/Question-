const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, loadPure, act, textOf, unmount, host, readSource } = require('./harness.cjs');
const { plansWorld } = require('./plans-page-helpers.cjs');

// 📅 The Plans tab switched off (PLANS_TAB_SHOWN = false in src/lib/homeTabs.ts – the owner, 19 Dec 2026: "Let that
// stay out. Let the friends tab be exactly how it is"). This is how the app ships for now: the second tab is
// Friends, as before Plans, and the plans open on a screen of their own (/plans) from the 📋 on Home and on the map.
// The other tests load the Plans tab switched ON (harness.cjs plansTabOn), so they keep checking the tab itself.
const OFF = loadPure('src/lib/homeTabs.ts');
const { HOME, FRIENDS, PLANS, CAMERA, CHAT, ME } = OFF;

test('the app ships with the Plans tab switched off, and Friends is the same page number as Plans', () => {
  assert.match(readSource('src/lib/homeTabs.ts'), /export const PLANS_TAB_SHOWN: boolean = false;/);
  assert.equal(OFF.PLANS_TAB_SHOWN, false);
  assert.equal(FRIENDS, PLANS);
  assert.equal(FRIENDS, 1);
});

// ---------------------------------------------------------------------------
// The bar at the bottom
// ---------------------------------------------------------------------------

async function drawBar(props) {
  const screen = loadScreen('src/components/home/HomeTabBar.tsx', {
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
    'expo-linear-gradient': { LinearGradient: host('LinearGradient') },
    '@/components/Bouncy': { Bouncy: host('Bouncy') },
    '@/lib/homeTabs': OFF,
    '@/theme': { colors: { text: 'TEXT', textMuted: 'MUTED', white: 'WHITE', accent: 'ACCENT', onAccent: 'ON_ACCENT', bg: '#000000', border: 'BORDER' }, gradients: { brand: ['A', 'A'] }, themeScene: null },
  });
  const selected = [];
  const all = { page: HOME, unread: 0, requests: 0, homeDot: false, onSelect: (index) => selected.push(index), ...props };
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.HomeTabBar, all)); });
  const tabs = () => tree.root.findAllByType('Bouncy');
  return { tree, tabs, selected };
}

test('the bar: Home, Friends (people icon), Camera, Chat, Me – and Friends opens the second page', async () => {
  const { tree, tabs, selected } = await drawBar({});
  try {
    assert.deepEqual(tabs().map((node) => node.props.accessibilityLabel), ['Home', 'Friends', 'Camera', 'Chat', 'Me']);
    const friends = tabs()[1];
    assert.ok(friends.findAll((node) => node.type === 'Ionicons' && /people/.test(node.props.name)).length > 0, 'the people icon');
    assert.equal(friends.findAll((node) => node.type === 'Ionicons' && /calendar/.test(node.props.name)).length, 0);
    await act(async () => friends.props.onPress());
    assert.deepEqual(selected, [FRIENDS]);
    assert.ok(!tabs().some((node) => /Plans/.test(node.props.accessibilityLabel)), 'no Plans tab');
  } finally { await unmount(tree); }
});

test('the number on Friends is the follow requests only (plan invites are not counted there), said in words', async () => {
  const { tree, tabs } = await drawBar({ requests: 2, invites: 3 });
  try {
    const friends = tabs()[1];
    // The same words as the Friends tab said before Plans.
    assert.equal(friends.props.accessibilityLabel, 'Friends, 2 friend requests');
    const words = friends.findAllByType('Text').map(textOf).filter((text) => text !== 'Friends');
    assert.deepEqual(words, ['2']);
  } finally { await unmount(tree); }
  const one = await drawBar({ requests: 1 });
  try {
    assert.equal(one.tabs()[1].props.accessibilityLabel, 'Friends, 1 friend request');
  } finally { await unmount(one.tree); }
});

// ---------------------------------------------------------------------------
// The home screen
// ---------------------------------------------------------------------------

function loadHome(world) {
  const opened = [];
  const screen = loadScreen('src/app/(app)/index.tsx', {
    'expo-haptics': { selectionAsync: async () => {} },
    'expo-router': { router: { push() {}, setParams() {} }, useIsFocused: () => true, useLocalSearchParams: () => ({}) },
    'expo-status-bar': { StatusBar: host('StatusBar') },
    'react-native': { View: host('View'), StyleSheet: { create: (value) => value, absoluteFill: {} }, Platform: { OS: 'ios' }, BackHandler: { addEventListener: () => ({ remove() {} }) } },
    '@/components/home/CameraPage': { CameraPage: host('CameraPage') },
    '@/components/home/ChatPage': { ChatPage: host('ChatPage') },
    '@/components/home/HomePage': { HomePage: host('HomePage') },
    '@/components/ThemeScene': { ThemeScene: host('ThemeScene') },
    '@/components/Plans': { openPlansTab: (how) => opened.push(how) },
    '@/lib/homeTabs': OFF,
    '@/lib/activity': { useActivity: () => ({ unseen: 0, reload() {} }) },
    '@/lib/birthday': { wasAskedForBirthday: async () => true, fetchMyBirthday: async () => '2000-01-01', markAskedForBirthday() {} },
    '@/lib/chat': { useUnreadCount: () => 0 },
    '@/lib/friends': { useIncomingRequestCount: () => world.requests },
    '@/lib/hitups': { useHitUps: () => ({ hitUps: [], reload() {} }) },
    '@/lib/notifications': { useClearNotificationsWhenOpen() {} },
    '@/lib/profileShots': { useNewProfileScreenshots: () => ({ total: 0, fresh: 0 }), refreshProfileScreenshots: async () => {} },
    '@/lib/pullUp': { usePullUps: () => ({ available: true, checked: true, list: [], waiting: world.invites, callingOff: [] }), refreshPullUps: async () => true },
    '@/theme': { colors: { bg: 'bg', black: 'black' }, isDark: false, themeScene: null },
  });
  return { screen, opened };
}

test('the home screen: the second page is the Friends page as it was before Plans, and the 📋 on Home opens the Plans screen', async () => {
  const { screen, opened } = loadHome({ requests: 0, invites: 0 });
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.Component)); });
  try {
    const bar = () => tree.root.findByType('HomeTabBar').props;
    await act(async () => bar().onSelect(PLANS));
    assert.equal(tree.root.findAllByType('FriendsPage').length, 1);
    assert.equal(tree.root.findAllByType('PlansPage').length, 0, 'no Plans tab page');
    assert.equal(tree.root.findByType('FriendsPage').props.visible, true);
    await act(async () => bar().onSelect(HOME));
    await act(async () => tree.root.findByType('HomePage').props.onPlans());
    assert.equal(JSON.stringify(opened), JSON.stringify([{ fromHome: true }]), 'on top of the home screen, never in its place');
    assert.equal(bar().page, HOME, 'Home stays the page underneath');
  } finally { await unmount(tree); }
});

test('the home screen: plan invites are not on the Friends tab – they light the Home dot instead', async () => {
  const { screen } = loadHome({ requests: 1, invites: 2 });
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.Component)); });
  try {
    const bar = tree.root.findByType('HomeTabBar').props;
    assert.equal(bar.requests, 1);
    assert.equal(bar.invites, 0);
    assert.equal(bar.homeDot, true);
    assert.equal(tree.root.findByType('HomePage').props.inboxCount, 3);
  } finally { await unmount(tree); }
  const quiet = loadHome({ requests: 1, invites: 0 });
  await act(async () => { tree = renderer.create(React.createElement(quiet.screen.Component)); });
  try {
    assert.equal(tree.root.findByType('HomeTabBar').props.homeDot, false, 'a follow request alone is on Friends, not Home');
  } finally { await unmount(tree); }
});

test('Home has no thin Plans bar while the tab is off (the 📋 stays)', () => {
  const source = readSource('src/components/home/HomePage.tsx');
  assert.match(source, /\{PLANS_TAB_SHOWN \? <PlansBar me=\{userId\} watch=\{visible\} onOpen=\{onPlans\} \/> : null\}/);
  assert.match(source, /<PlansHomeButton visible=\{visible\} onOpen=\{onPlans\} \/>/);
});

// ---------------------------------------------------------------------------
// Opening the plans
// ---------------------------------------------------------------------------

test('openPlansTab opens the Plans screen: on top of the home screen, and from another screen back to an open one (never a pile)', () => {
  const routes = [];
  const { exports } = loadScreen('src/components/Plans.tsx', {
    'expo-router': { router: { push: (to) => routes.push(['push', to]), dismissTo: (to) => routes.push(['dismissTo', to]) } },
    '@/lib/homeTabs': OFF,
  });
  exports.openPlansTab({ fromHome: true });
  // expo-router's dismissTo goes back to /plans when it is open underneath, and otherwise takes the current
  // screen's place – so plans → map → 📋 → map … never stacks copies. (Never from the home screen: it would take
  // Home's place.)
  exports.openPlansTab();
  exports.openPlansTab({});
  assert.deepEqual(routes, [['push', '/plans'], ['dismissTo', '/plans'], ['dismissTo', '/plans']]);
});

test('the friend map 📋 goes through openPlansTab, and says when it is the map on Home\'s Pull up tab', () => {
  const source = readSource('src/app/(app)/map.tsx');
  assert.match(source, /import \{ openPlansTab \} from '@\/components\/Plans';/);
  assert.match(source, /openPlansTab\(\{ fromHome: embedded \}\);/);
  assert.doesNotMatch(source, /params: \{ page: 'plans' \}/);
  assert.match(readSource('src/app/(app)/map.web.tsx'), /<PlansRow fromHome=\{embedded\} \/>/);
  assert.match(readSource('src/app/(app)/plans/[id].tsx'), /onPress=\{\(\) => openPlansTab\(\)\}/);
});

test('/plans is the Plans page on its own (asScreen), told when it is on screen – not a jump back to the home screen', async () => {
  let focused = true;
  const routes = [];
  const screen = loadScreen('src/app/(app)/plans/index.tsx', {
    'expo-router': { useIsFocused: () => focused },
    '@/components/home/PlansPage': { PlansPage: host('PlansPage') },
    '@/components/Plans': { openPlansTab: () => routes.push('tab') },
    '@/lib/homeTabs': OFF,
  });
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.Component)); });
  try {
    const page = tree.root.findByType('PlansPage');
    assert.equal(page.props.visible, true);
    assert.equal(page.props.asScreen, true);
    focused = false;
    await act(async () => tree.update(React.createElement(screen.Component)));
    assert.equal(tree.root.findByType('PlansPage').props.visible, false);
    assert.deepEqual(routes, []);
  } finally { await unmount(tree); }
});

test('the Plans page on its own: a back button and the title, the plans – and no friends part (nothing of it loaded)', async () => {
  const friendsAsked = [];
  const screen = loadScreen('src/components/home/PlansPage.tsx', {
    ...plansWorld().shared,
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 30, left: 0, right: 0 }) },
    './friends/FriendsSection': {
      FriendsSection: host('FriendsSection'),
      FriendsSearchResults: host('FriendsSearchResults'),
      useFriendsSection: (visible, query) => { friendsAsked.push([visible, query]); return { trimmed: '', refresh: async () => {} }; },
    },
    './plans/DownToggle': { DownToggle: host('DownToggle') },
    './plans/WhoIsDown': { WhoIsDown: host('WhoIsDown') },
    './plans/TodaysPlans': { TodaysPlans: host('TodaysPlans') },
    './plans/MapPreviewCard': { MapPreviewCard: host('MapPreviewCard') },
    './plans/MakePlanSheet': { MakePlanSheet: host('MakePlanSheet') },
    './HomeTabBar': { useTabBarSpace: () => 500 },
    '@/theme': { colors: { accent: 'ACCENT' }, pageBackground: 'BG', space: { sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } },
    '@/lib/friends': { cachedFriends: () => null, fetchFriends: async () => [] },
    '@/lib/location': { fetchMapLocations: async () => [] },
  });
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.PlansPage, { visible: true, asScreen: true })); });
  try {
    assert.equal(tree.root.findByType('ScreenHeader').props.title, 'Plans');
    assert.equal(tree.root.findAllByType('TabHeader').length, 0, 'no search or "Scan a code" here');
    assert.equal(tree.root.findAllByType('FriendsSection').length, 0, 'the Friends tab has that part');
    for (const part of ['DownToggle', 'WhoIsDown', 'TodaysPlans', 'MapPreviewCard']) assert.equal(tree.root.findAllByType(part).length, 1, part);
    assert.ok(friendsAsked.length > 0 && friendsAsked.every(([visible]) => visible === false), 'the friends part loads nothing');
    // Room at the bottom for the phone's home bar (30 here), not for a tab bar (there is none on this screen).
    const list = tree.root.findByType('ScrollView');
    const style = [list.props.contentContainerStyle].flat().reduce((all, part) => ({ ...all, ...(part || {}) }), {});
    assert.equal(style.paddingBottom, 30 + 16);
  } finally { await unmount(tree); }
});

test('the Friends tab is the page that was live before the Plans tab (not the Plans tab\'s friends part)', () => {
  const page = readSource('src/components/home/FriendsPage.tsx');
  assert.doesNotMatch(page, /FriendsSection/);
  assert.match(page, /export function FriendsPage\(\{ visible \}: \{ visible: boolean \}\)/);
});
