const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { React, renderer, loadScreen, loadPure, renderScreen, act, textOf, button, unmount, host } = require('./harness.cjs');

// 👯 Add your friends (the owner, 2 Dec 2026): the step for new accounts right after the birthday step, the screen
// itself (src/app/(app)/add-friends.tsx), the "Find your friends" card on Home, and Quick Add (called People you
// may know until 8 Dec 2026) on Friends.
const ALICE = 'alice';
const person = (id) => ({ id, username: id, display_name: id[0].toUpperCase() + id.slice(1), avatar_path: null });
const link = (id, requester, addressee, status) => ({ id, requester_id: requester, addressee_id: addressee, status, requester: person(requester), addressee: person(addressee) });
const suggestion = (id, mutual = 1, reason = 'mutual') => ({ person: person(id), mutual, reason });
const channel = { supabase: { channel: () => ({ on() { return this; }, subscribe() { return this; } }), removeChannel() {} } };
const flush = () => act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
// The real words and counts, with the server's answers given by the test.
const suggestionsLib = (extra = {}) => ({
  ...loadPure('src/lib/friendSuggestions.ts', {
    '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => {} },
    './friends': { fetchMyFriendLinks: async () => [] },
    './supabase': { supabase: {} },
  }),
  ...extra,
});
const realFriends = () => loadPure('src/lib/friends.ts', { react: React, './supabase': { supabase: {} }, './moments': loadPure('src/lib/moments.ts') });

// ---------------------------------------------------------------------------
// 1. Home opens the step once, after the birthday step
// ---------------------------------------------------------------------------
function loadHome({ askedBirthday, birthday, needsStep }) {
  let done = false;
  const listeners = new Set();
  const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
  const seen = { pushed: [], marked: [], askedFor: [] };
  // (The pages and the bar are stand-ins; the home screen has no pager any more – 7 Dec 2026.)
  const screen = loadScreen('src/app/(app)/index.tsx', {
    'expo-router': { router: { push: (to) => seen.pushed.push(to), setParams() {} }, useIsFocused: () => true, useLocalSearchParams: () => ({}) },
    'expo-status-bar': { StatusBar: host('StatusBar') },
    '@/components/home/CameraPage': { CameraPage: host('CameraPage') },
    '@/components/home/ChatPage': { ChatPage: host('ChatPage') },
    '@/components/home/HomePage': { HomePage: host('HomePage') },
    '@/components/home/HomeTabBar': { HomeTabBar: host('HomeTabBar') },
    '@/components/ThemeScene': { ThemeScene: host('ThemeScene') },
    '@/lib/auth': { useMe: () => ({ userId: ALICE, profile: { id: ALICE, username: ALICE, created_at: '2026-12-01T10:00:00Z' } }) },
    '@/lib/activity': { useActivity: () => ({ unseen: 0, reload() {} }) },
    '@/lib/birthday': { wasAskedForBirthday: async () => askedBirthday, fetchMyBirthday: async () => birthday, markAskedForBirthday() {} },
    '@/lib/chat': { useUnreadCount: () => 0 },
    '@/lib/friends': { useIncomingRequestCount: () => 0 },
    '@/lib/friendSuggestions': {
      needsAddFriendsStep: async (me, createdAt) => { seen.askedFor.push([me, createdAt]); return needsStep; },
      // (What was already opened when the step is marked as shown: nothing – it is marked first, then opened.)
      markAddFriendsStepShown: (me) => { seen.marked.push(me); seen.pushedWhenMarked = seen.pushed.length; },
    },
    '@/lib/hitups': { useHitUps: () => ({ hitUps: [], reload() {} }) },
    '@/lib/notifications': { useClearNotificationsWhenOpen() {} },
    '@/lib/startup': { noteHomeDrawn() {}, useStartupDone: () => React.useSyncExternalStore(subscribe, () => done) },
    '@/theme': { colors: {}, isDark: false, themeScene: null },
  });
  return { screen, seen, start() { done = true; listeners.forEach((listener) => listener()); } };
}

// Is there really a screen at this address? (Its file under src/app/(app).) Sending someone to a screen that is
// not there shows "not found".
const APP_SCREENS = path.resolve(__dirname, '../../src/app/(app)');
const screenIsThere = (address) => ['.tsx', '/index.tsx'].some((end) => fs.existsSync(path.join(APP_SCREENS, address + end)));
const addressOf = (to) => (typeof to === 'string' ? to : to.pathname);

// 🧭 Which screen is the step? The new look brings its own "Find your friends" screen, /onboarding/friends. The
// home screen may only send people there once that screen is really in the app (the step is offered once, so a
// "not found" there is a lost step). So this test follows the app:
//   - the new screen is not in the app yet → today's Add your friends screen, /add-friends?first=1;
//   - the new screen is in the app          → /onboarding/friends, and nothing else.
// If it fails right after the new screen went in: change the one line in src/app/(app)/index.tsx to
// router.push('/onboarding/friends').
// Since 1 Jan 2027 the step starts one screen earlier, on "Who invited you?" (/onboarding/invited), which goes on
// to /onboarding/friends by itself (tests/frontend/onboarding-invited.test.cjs).
const NEW_STEP = '/onboarding/invited';
const newStepIsThere = screenIsThere(NEW_STEP);
const FIRST_STEP = newStepIsThere ? NEW_STEP : { pathname: '/add-friends', params: { first: '1' } };
const WHY_THIS_STEP = newStepIsThere
  ? 'the new sign-up steps are in the app: the home screen (src/app/(app)/index.tsx) must open /onboarding/invited now'
  : 'the new Find your friends screen is not in the app yet: the home screen must still open /add-friends?first=1';

test('a new account with too few friends gets the Find your friends step once – after the birthday step, never before it', async () => {
  // The birthday hasn't been asked yet: only the birthday screen opens.
  const first = loadHome({ askedBirthday: false, birthday: null, needsStep: true });
  let tree = await renderScreen(first.screen);
  try {
    await flush();
    assert.deepEqual(first.seen.pushed, [], 'nothing while the app is still opening');
    await act(() => first.start());
    await flush();
    assert.deepEqual(first.seen.pushed, ['/birthday']);
    assert.ok(screenIsThere('/birthday'));
    assert.deepEqual(first.seen.marked, []);
  } finally { await unmount(tree); }

  // The birthday step is behind you (saved, or "Not now"): now Find your friends opens, and is marked as shown.
  for (const birthday of ['2008-05-01', null]) {
    const next = loadHome({ askedBirthday: true, birthday, needsStep: true });
    tree = await renderScreen(next.screen);
    try {
      await act(() => next.start());
      await flush();
      assert.deepEqual(JSON.parse(JSON.stringify(next.seen.pushed)), [FIRST_STEP], WHY_THIS_STEP);
      // Wherever it sends you, that screen is really there (the step is used up the moment it opens).
      for (const to of next.seen.pushed) assert.ok(screenIsThere(addressOf(to)), `${addressOf(to)} is a screen in the app`);
      assert.deepEqual(next.seen.marked, [ALICE]);
      assert.equal(next.seen.pushedWhenMarked, 0, 'marked as shown before it opens');
      assert.deepEqual(next.seen.askedFor, [[ALICE, '2026-12-01T10:00:00Z']], 'it goes by when the account was made');
    } finally { await unmount(tree); }
  }
});

test('an account that is not new, already has friends or saw the step before goes straight to Home', async () => {
  const home = loadHome({ askedBirthday: true, birthday: '2008-05-01', needsStep: false });
  const tree = await renderScreen(home.screen);
  try {
    await act(() => home.start());
    await flush();
    assert.deepEqual(home.seen.pushed, []);
    assert.deepEqual(home.seen.marked, []);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// 2. The Add your friends screen
// ---------------------------------------------------------------------------
function addFriendsScreen({ links = [], suggestions = [], found = [], first = '1', canGoBack = true } = {}) {
  const calls = { invited: [], routes: [], searched: [] };
  const state = { links };
  const screen = loadScreen('src/app/(app)/add-friends.tsx', {
    'expo-router': {
      router: { back: () => calls.routes.push('back'), replace: (to) => calls.routes.push(['replace', to]), canGoBack: () => canGoBack },
      useFocusEffect: (callback) => React.useEffect(callback, [callback]),
      useLocalSearchParams: () => (first ? { first } : {}),
    },
    '@/components/FollowButton': { FollowButton: host('FollowButton') },
    '@/components/PersonRow': { PersonRow: host('PersonRow') },
    '@/lib/friends': {
      ...realFriends(),
      fetchMyFriendLinks: async () => state.links,
      searchUsers: async (typed) => { calls.searched.push(typed); return found; },
      friendsChanged() {},
    },
    '@/lib/friendSuggestions': suggestionsLib({ fetchFriendSuggestions: async () => suggestions }),
    '@/lib/invite': { inviteFriends: (username) => calls.invited.push(username) },
    '@/lib/supabase': channel,
  }, { timers: 'recorded' });
  return { screen, calls, state };
}
const rows = (tree) => tree.root.findAllByType('PersonRow').map((row) => [row.props.person.id, row.props.note ?? null, row.props.right.props.relation.kind]);
const titles = (tree) => tree.root.findAllByType('Button').map((node) => node.props.title);
const said = (tree) => tree.root.findAllByType('Text').map(textOf).join(' | ');

test('a brand-new account: people asking to follow you, people you may know, "0 of 3 followed", a big Invite button and a small Skip', async () => {
  const setup = addFriendsScreen({
    links: [link('l1', 'eve', ALICE, 'pending')],
    // Eve asked you already: she is under "Follow requests", not twice.
    suggestions: [suggestion('bob', 3), suggestion('eve', 1), suggestion('cara', 1), suggestion('dan', 0, 'invite')],
  });
  const tree = await renderScreen(setup.screen);
  try {
    await flush();
    assert.deepEqual(rows(tree), [
      ['eve', 'Wants to follow you', 'asked_you'],
      ['bob', '3 friends in common', 'none'],
      ['cara', '1 friend in common', 'none'],
      ['dan', 'From an invite link', 'none'],
    ]);
    assert.match(said(tree), /Follow requests \(1\)/);
    assert.match(said(tree), /Quick Add/);
    assert.match(said(tree), /0 of 3 followed/);
    assert.match(said(tree), /Follow 3 or more to get started\. When they follow you back, you're friends!/);
    // The first time there is no back arrow: the way out is the small button at the bottom.
    assert.equal(tree.root.findByType('ScreenHeader').props.showBack, false);
    assert.deepEqual(titles(tree), ['Invite friends', 'Skip for now']);
    assert.equal(button(tree, 'Invite friends').props.variant ?? 'primary', 'primary', 'the big button');
    assert.equal(button(tree, 'Skip for now').props.variant, 'plain', 'the small one');
    await act(() => button(tree, 'Invite friends').props.onPress());
    assert.deepEqual(setup.calls.invited, [ALICE], 'your username goes in the invite');
    await act(() => button(tree, 'Skip for now').props.onPress());
    assert.deepEqual(setup.calls.routes, ['back']);
  } finally { await unmount(tree); }
});

test('following counts up: a request you sent counts too, and at 3 the button becomes "Let\'s go 🎉"', async () => {
  const setup = addFriendsScreen({ links: [], suggestions: [suggestion('bob', 2), suggestion('cara', 1), suggestion('dan', 1)] });
  const tree = await renderScreen(setup.screen);
  try {
    await flush();
    assert.match(said(tree), /0 of 3 followed/);
    // Bob accepted at once (a public adult), Cara got a request: 2 added. Both stay in the list where they were.
    setup.state.links = [link('l1', ALICE, 'bob', 'accepted'), link('l2', ALICE, 'cara', 'pending')];
    await act(() => tree.root.findAllByType('PersonRow')[0].props.right.props.onChanged());
    await flush();
    assert.deepEqual(rows(tree), [['bob', '2 friends in common', 'friends'], ['cara', '1 friend in common', 'requested'], ['dan', '1 friend in common', 'none']]);
    assert.match(said(tree), /2 of 3 followed/);
    assert.deepEqual(titles(tree), ['Invite friends', 'Continue']);
    // A request someone sent YOU doesn't count until you accept it.
    setup.state.links = [...setup.state.links, link('l3', 'eve', ALICE, 'pending')];
    await act(() => tree.root.findAllByType('PersonRow')[0].props.right.props.onChanged());
    await flush();
    assert.match(said(tree), /2 of 3 followed/);
    setup.state.links = [link('l1', ALICE, 'bob', 'accepted'), link('l2', ALICE, 'cara', 'pending'), link('l3', 'eve', ALICE, 'accepted')];
    await act(() => tree.root.findAllByType('PersonRow')[0].props.right.props.onChanged());
    await flush();
    assert.match(said(tree), /3 followed 🎉/);
    assert.deepEqual(titles(tree), ["Let's go 🎉", 'Invite more friends']);
    await act(() => button(tree, "Let's go 🎉").props.onPress());
    assert.deepEqual(setup.calls.routes, ['back']);
  } finally { await unmount(tree); }
});

test('"Who invited you?" searches usernames; nobody found says so and points at the invite', async () => {
  const setup = addFriendsScreen({ found: [person('zed')], suggestions: [suggestion('bob', 2)] });
  const tree = await renderScreen(setup.screen);
  try {
    await flush();
    const field = () => tree.root.findByType('TextField');
    assert.equal(field().props.label, 'Who invited you?');
    await act(() => field().props.onChangeText('@Zed '));
    // A moment after you stop typing.
    await act(async () => { for (const timer of setup.screen.calls.timers.splice(0)) timer(); });
    await flush();
    assert.deepEqual(setup.calls.searched, ['Zed']);
    assert.deepEqual(rows(tree), [['zed', null, 'none']]);
    assert.match(said(tree), /Results/);
  } finally { await unmount(tree); }

  const nobody = addFriendsScreen({ found: [] });
  const empty = await renderScreen(nobody.screen);
  try {
    await flush();
    await act(() => empty.root.findByType('TextField').props.onChangeText('ghost'));
    await act(async () => { for (const timer of nobody.screen.calls.timers.splice(0)) timer(); });
    await flush();
    assert.match(said(empty), /Nobody called @ghost/);
    assert.equal(empty.root.findAllByType('PersonRow').length, 0);
  } finally { await unmount(empty); }
});

test('nobody to show (no birthday saved, or an older server): a friendly note, and search and Invite still work', async () => {
  const setup = addFriendsScreen({ suggestions: [], first: null });
  const tree = await renderScreen(setup.screen);
  try {
    await flush();
    assert.equal(tree.root.findAllByType('PersonRow').length, 0);
    assert.match(said(tree), /Know someone on Peekaboo\? Type their username above/);
    assert.match(said(tree), /@alice/);
    // Opened from Home's card (not the first time): the normal back arrow is there.
    assert.equal(tree.root.findByType('ScreenHeader').props.showBack, true);
    assert.deepEqual(titles(tree), ['Invite friends', 'Skip for now']);
  } finally { await unmount(tree); }

  // Nothing to go back to (the app was opened straight on this screen): the button goes Home.
  const alone = addFriendsScreen({ canGoBack: false });
  const lonely = await renderScreen(alone.screen);
  try {
    await flush();
    await act(() => button(lonely, 'Skip for now').props.onPress());
    assert.deepEqual(alone.calls.routes, [['replace', '/']]);
  } finally { await unmount(lonely); }
});

// ---------------------------------------------------------------------------
// 3. The "Find your friends" card at the top of Home
// ---------------------------------------------------------------------------
async function renderCard({ links = [], suggestions = [], hidden = false, watch = true, startupDone = true } = {}) {
  const calls = { asked: [], hidden: [], pushed: [] };
  const state = { links, hidden };
  const screen = loadScreen('src/components/home/FriendSuggestionsCard.tsx', {
    'expo-router': { router: { push: (to) => calls.pushed.push(to) } },
    '@/components/FollowButton': { FollowButton: host('FollowButton') },
    '@/components/PersonRow': { PersonRow: host('PersonRow') },
    '@/lib/friends': { ...realFriends(), fetchMyFriendLinks: async () => state.links },
    '@/lib/friendSuggestions': suggestionsLib({
      fetchFriendSuggestions: async (me, howMany) => { calls.asked.push([me, howMany]); return suggestions; },
      friendsCardHidden: async () => state.hidden,
      hideFriendsCard: (me) => { calls.hidden.push(me); state.hidden = true; },
    }),
    '@/lib/startup': { useStartupDone: () => startupDone },
  });
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.FriendSuggestionsCard, { me: ALICE, watch })); });
  await flush();
  return { tree, calls, state };
}

test('Home: with fewer than 3 friends the card shows up to 3 people you may know, and "Find friends" opens the screen', async () => {
  const card = await renderCard({
    links: [link('l1', ALICE, 'zoe', 'accepted')],
    suggestions: [suggestion('bob', 3), suggestion('cara', 2), suggestion('dan', 1), suggestion('eve', 1)],
  });
  try {
    assert.match(said(card.tree), /👯 Find your friends/);
    assert.match(said(card.tree), /You have 1 friend here/);
    assert.deepEqual(rows(card.tree), [['bob', '3 friends in common', 'none'], ['cara', '2 friends in common', 'none'], ['dan', '1 friend in common', 'none']]);
    // It asks for 20 more than it shows, in case some were hidden with ✕ on the Friends tab.
    assert.deepEqual(card.calls.asked, [[ALICE, 23]]);
    await act(() => button(card.tree, 'Find friends').props.onPress());
    assert.deepEqual(card.calls.pushed, ['/add-friends']);
  } finally { await unmount(card.tree); }

  // No friends yet and nobody to suggest: the card is still there, with its button.
  const empty = await renderCard();
  try {
    assert.match(said(empty.tree), /No friends here yet\. Follow people you know – when they follow you back, you're friends!/);
    assert.equal(empty.tree.root.findAllByType('PersonRow').length, 0);
    assert.ok(button(empty.tree, 'Find friends'));
  } finally { await unmount(empty.tree); }
});

test('Home: with Quick Add the card still shows 3 only; people your age you have not added say "On Peekaboo"', async () => {
  const card = await renderCard({
    suggestions: [suggestion('bob', 1), suggestion('gus', 0, 'new'), suggestion('hal', 0, 'new'), suggestion('ivy', 0, 'new')],
  });
  try {
    assert.deepEqual(card.calls.asked, [[ALICE, 23]]);
    assert.deepEqual(rows(card.tree), [['bob', '1 friend in common', 'none'], ['gus', 'On Peekaboo', 'none'], ['hal', 'On Peekaboo', 'none']]);
  } finally { await unmount(card.tree); }
});

test('Home: 3 friends or more – no card, and the server is not even asked for suggestions', async () => {
  const card = await renderCard({
    links: [link('l1', ALICE, 'bob', 'accepted'), link('l2', 'cara', ALICE, 'accepted'), link('l3', ALICE, 'dan', 'accepted')],
    suggestions: [suggestion('eve', 2)],
  });
  try {
    assert.equal(card.tree.toJSON(), null);
    assert.deepEqual(card.calls.asked, []);
  } finally { await unmount(card.tree); }
  // Requests don't count as friends here: 2 friends and a request you sent still shows the card.
  const almost = await renderCard({ links: [link('l1', ALICE, 'bob', 'accepted'), link('l2', 'cara', ALICE, 'accepted'), link('l3', ALICE, 'dan', 'pending')] });
  try {
    assert.match(said(almost.tree), /You have 2 friends here/);
  } finally { await unmount(almost.tree); }
});

test('Home: "Not now" hides the card for 3 days; a hidden card asks the server nothing; and it waits for Home to be on screen', async () => {
  const card = await renderCard({ suggestions: [suggestion('bob', 1)] });
  try {
    await act(() => button(card.tree, 'Not now').props.onPress());
    assert.deepEqual(card.calls.hidden, [ALICE]);
    assert.equal(card.tree.toJSON(), null);
  } finally { await unmount(card.tree); }

  const hidden = await renderCard({ hidden: true, suggestions: [suggestion('bob', 1)] });
  try {
    assert.equal(hidden.tree.toJSON(), null);
    assert.deepEqual(hidden.calls.asked, []);
  } finally { await unmount(hidden.tree); }

  for (const waiting of [{ watch: false }, { startupDone: false }]) {
    const later = await renderCard({ ...waiting, suggestions: [suggestion('bob', 1)] });
    try {
      assert.equal(later.tree.toJSON(), null);
      assert.deepEqual(later.calls.asked, []);
    } finally { await unmount(later.tree); }
  }
});

// ---------------------------------------------------------------------------
// 4. Quick Add on the Friends screen
// ---------------------------------------------------------------------------
test('Friends: "Quick Add" shows under your requests, and never someone you are already linked with', async () => {
  const screen = loadScreen('src/app/(app)/friends.tsx', {
    'expo-router': { router: { push() {} }, useFocusEffect: (callback) => React.useEffect(callback, [callback]) },
    '@/components/FollowButton': { FollowButton: host('FollowButton') },
    '@/components/PersonRow': { PersonRow: host('PersonRow') },
    '@/lib/friends': {
      ...realFriends(),
      fetchMyFriendLinks: async () => [link('l1', ALICE, 'cara', 'accepted'), link('l4', 'eve', ALICE, 'pending'), link('l5', ALICE, 'fay', 'pending')],
      searchUsers: async () => [],
      friendsChanged() {},
    },
    '@/lib/friendSuggestions': suggestionsLib({ fetchFriendSuggestions: async () => [suggestion('bob', 2), suggestion('eve', 1), suggestion('fay', 1)] }),
    '@/lib/invite': { inviteFriends() {} },
    '@/lib/supabase': channel,
  });
  const tree = await renderScreen(screen);
  try {
    await flush();
    assert.deepEqual(tree.root.findAllByType('PersonRow').map((row) => [row.props.person.id, row.props.note ?? null]), [
      ['eve', null], // Friend requests
      ['bob', '2 friends in common'], // Quick Add (Eve and Fay are already in other lists)
      ['cara', null], // My friends
      ['fay', null], // Waiting for them
    ]);
    assert.match(said(tree), /Quick Add/);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// 5. The "follow requests waiting" banner at the top of Home
// ---------------------------------------------------------------------------
async function renderBanner({ count = 0, watch = true, startupDone = true } = {}) {
  const calls = { pushed: [], watching: [] };
  const screen = loadScreen('src/components/home/FriendRequestsBanner.tsx', {
    'expo-router': { router: { push: (to) => calls.pushed.push(to) } },
    '@/lib/friends': { useIncomingRequestCount: (me, active) => { calls.watching.push([me, active]); return active ? count : 0; } },
    '@/lib/startup': { useStartupDone: () => startupDone },
  });
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.FriendRequestsBanner, { me: ALICE, watch })); });
  return { tree, calls };
}

test('Home: follow requests waiting show as a banner that opens Friends; none waiting, no banner', async () => {
  const banner = await renderBanner({ count: 3 });
  try {
    assert.match(said(banner.tree), /3 follow requests waiting/);
    const pressable = banner.tree.root.findByType('Pressable');
    assert.equal(pressable.props.accessibilityLabel, '3 follow requests waiting. Open Friends to answer');
    await act(() => pressable.props.onPress());
    assert.deepEqual(banner.calls.pushed, ['/friends']);
  } finally { await unmount(banner.tree); }

  const single = await renderBanner({ count: 1 });
  try { assert.match(said(single.tree), /1 follow request waiting/); } finally { await unmount(single.tree); }

  const none = await renderBanner({ count: 0 });
  try { assert.equal(none.tree.toJSON(), null); } finally { await unmount(none.tree); }

  // It only listens while Home is on screen, and not while the app is still opening.
  for (const waiting of [{ watch: false }, { startupDone: false }]) {
    const later = await renderBanner({ count: 3, ...waiting });
    try {
      assert.equal(later.tree.toJSON(), null);
      assert.deepEqual(later.calls.watching.at(-1), [ALICE, false]);
    } finally { await unmount(later.tree); }
  }
});
