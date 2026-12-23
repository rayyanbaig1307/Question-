// Right after buying Peekaboo+, the App Store knows at once but the server (which decides who sees the names
// in Profile views, Screenshots and who gets a Guess Who hint) only hears a few seconds later. These screens
// must then say "Unlocking your Peekaboo+…" instead of asking you to buy it again, ask the server again when
// they open or when you pull down to refresh, and show the Plus parts as soon as the server knows.
// (Peek-a-Save and Drop rewind are tested in plus-extras.test.cjs; the buying itself in
// tests/unit/plus-purchases.test.mjs.)
const test = require('node:test');
const assert = require('node:assert/strict');
const { React, loadScreen, renderScreen, act, textOf, button, unmount, host } = require('./harness.cjs');

const UNLOCKING = '⏳ Unlocking your Peekaboo+…';

// A pretend '@/lib/plus' whose answers can change while a screen is open (like the real one).
// `store` = the App Store says you have Plus; `server` = the server knows it.
// `serverKnowsAfterAsking`: asking the server again finds your Plus (the webhook has arrived).
function plusState({ store = false, server = false, serverKnowsAfterAsking = false } = {}) {
  const watchers = new Set();
  const state = { store, server, serverKnowsAfterAsking, refreshes: 0 };
  const subscribe = (watcher) => { watchers.add(watcher); return () => watchers.delete(watcher); };
  const set = (change) => { Object.assign(state, change); watchers.forEach((watcher) => watcher()); };
  const mock = {
    usePlus: () => React.useSyncExternalStore(subscribe, () => state.store || state.server),
    useStorePlus: () => React.useSyncExternalStore(subscribe, () => state.store),
    useServerPlus: () => React.useSyncExternalStore(subscribe, () => state.server),
    refreshServerPlus: async () => {
      state.refreshes++;
      if (state.serverKnowsAfterAsking) set({ server: true });
    },
  };
  return { state, set, mock };
}

// expo-router: `routes` records where the screen sends you; the focus effect runs like on a screen that is open.
const router = (routes = []) => ({
  router: { push: (to) => routes.push(to), back() {} },
  useFocusEffect: (callback) => React.useEffect(callback, [callback]),
});
const texts = (tree) => tree.root.findAllByType('Text').map(textOf);
const pull = (tree) => tree.root.findByType('FlatList').props.onRefresh();

// --- 👀 Profile views ---------------------------------------------------------------------------------------

const VIEWER = { profile: { id: 'bob', username: 'bob', display_name: 'Bob' }, lastViewedAt: '2026-11-06T10:00:00Z', visits: 2 };
const views = (plus, hints = []) => ({ sharing: true, plus, people: 1, visits: 2, viewers: plus ? [VIEWER] : [], hints: plus ? [] : hints });
// The real words for a clue (src/lib/insights.ts), so the screen is tested with what people will read.
const { viewHintText } = loadScreen('src/lib/insights.ts', {
  './screenshots': { useScreenshotDetector() {} },
  './stories': { markStorySeen: async () => {} },
  './supabase': { supabase: {} },
}).exports;

// The harness's pretend phone, to add the phone's Settings to it.
const baseNative = loadScreen('src/lib/time.ts').modules['react-native'];

// `shots`: screenshots of your profile ({ total, fresh }); `access`: what the phone says about notifications
// ('granted' | 'ask' | 'blocked' | 'none'); `allow`: what happens when the phone's popup is shown.
function profileViews(plus, { serverPlus, routes, hints, people, shots = { total: 0, fresh: 0 }, access = 'granted', allow } = {}) {
  const loads = { count: 0 };
  const calls = { seen: [], refreshed: [], allowed: [], toasts: [], settings: 0 };
  const phone = { access };
  // What the server answers: names only once it knows about your Plus.
  const fetchMyProfileViews = async () => {
    loads.count++;
    const answer = views(serverPlus ? serverPlus() : false, hints);
    return people ? { ...answer, people } : answer;
  };
  const screen = loadScreen('src/app/(app)/profile-views.tsx', {
    'expo-router': router(routes),
    'react-native': { ...baseNative, Linking: { openSettings: async () => { calls.settings++; } } },
    '@/components/HiddenPersonRow': { HiddenPersonRow: host('HiddenPersonRow') },
    '@/components/PersonRow': { PersonRow: host('PersonRow') },
    '@/components/Overlays': { useOverlays: () => ({ showToast: (text) => calls.toasts.push(text) }) },
    '@/lib/auth': { useMe: () => ({ userId: 'me' }) },
    '@/lib/insights': { fetchMyProfileViews, viewHintText },
    '@/lib/notifications': { notificationAccess: async () => phone.access },
    '@/lib/notificationAsk': {
      allowNotifications: async (me) => {
        calls.allowed.push(me);
        if (allow) phone.access = allow;
        return phone.access === 'granted';
      },
    },
    '@/lib/plus': plus.mock,
    '@/lib/profileShots': {
      useNewProfileScreenshots: () => shots,
      markProfileScreenshotsSeen: (me) => calls.seen.push(me),
      refreshProfileScreenshots: async (me) => { calls.refreshed.push(me); },
    },
    '@/lib/time': { timeAgo: (iso) => (iso === 'now' ? 'now' : '1h') },
  });
  return { screen, loads, calls };
}

test('Profile views right after buying: "Unlocking…" instead of the buy button, and the server is asked again', async () => {
  const plus = plusState({ store: true, server: false });
  const { screen } = profileViews(plus);
  const tree = await renderScreen(screen);
  try {
    assert.ok(texts(tree).includes(UNLOCKING));
    assert.ok(texts(tree).includes('This takes a few seconds. Pull down to refresh.'));
    assert.equal(button(tree, 'Unlock with Plus to see who ⭐'), undefined, 'never asked to buy it again');
    assert.equal(tree.root.findAllByType('HiddenPersonRow').length, 1, 'the faces stay hidden until the server knows');
    assert.equal(plus.state.refreshes, 1, 'opening the screen asks the server again');
  } finally { await unmount(tree); }
});

test('Profile views: pulling down asks the server again, and the names show once it knows', async () => {
  const plus = plusState({ store: true, server: false, serverKnowsAfterAsking: true });
  const { screen, loads } = profileViews(plus, { serverPlus: () => plus.state.server });
  const tree = await renderScreen(screen);
  try {
    plus.state.refreshes = 0;
    const before = loads.count;
    await act(() => pull(tree));
    assert.ok(plus.state.refreshes >= 1, 'pulling down asks the server about your Plus');
    assert.ok(loads.count > before, 'and loads the views again');
    assert.equal(tree.root.findAllByType('PersonRow').length, 1, 'the names are there now');
    assert.ok(!texts(tree).includes(UNLOCKING));
  } finally { await unmount(tree); }
});

test('Profile views: when the server hears about your Plus by itself, the names show without pulling', async () => {
  const plus = plusState({ store: true, server: false });
  const { screen } = profileViews(plus, { serverPlus: () => plus.state.server });
  const tree = await renderScreen(screen);
  try {
    assert.ok(texts(tree).includes(UNLOCKING));
    // The checks a few seconds after buying find it (src/lib/plus.ts).
    await act(async () => { plus.set({ server: true }); });
    assert.equal(tree.root.findAllByType('PersonRow').length, 1);
    assert.ok(!texts(tree).includes(UNLOCKING));
  } finally { await unmount(tree); }
});

test('Profile views without Peekaboo+: the buy button, and no extra questions to the server', async () => {
  const plus = plusState();
  const routes = [];
  const { screen } = profileViews(plus, { routes });
  const tree = await renderScreen(screen);
  try {
    assert.ok(!texts(tree).includes(UNLOCKING));
    await act(() => button(tree, 'Unlock with Plus to see who ⭐').props.onPress());
    assert.deepEqual(routes, ['/plus']);
    assert.equal(plus.state.refreshes, 0);
  } finally { await unmount(tree); }
});

// Hints (the owner, 6 Dec 2026): without Peekaboo+ each viewer gives one small clue instead of a blank row.
test('Profile views without Peekaboo+: one clue per viewer, the face stays hidden, and the button to unlock', async () => {
  const plus = plusState();
  const routes = [];
  const hints = [
    { kind: 'letter', letter: 'L', lastViewedAt: '2026-12-06T10:00:00Z' },
    { kind: 'friend', friend: 'Bentley', lastViewedAt: '2026-12-06T09:00:00Z' },
    { kind: 'count', visits: 3, lastViewedAt: '2026-12-06T08:00:00Z' },
    { kind: 'someone', lastViewedAt: 'now' },
  ];
  const { screen } = profileViews(plus, { routes, hints, people: 9 });
  const tree = await renderScreen(screen);
  try {
    const shown = texts(tree);
    for (const words of ['L•••• viewed you', "A friend of Bentley's viewed you", 'Someone viewed you 3 times 👀', 'Someone viewed you 👀']) {
      assert.ok(shown.includes(words), words);
    }
    assert.ok(shown.includes('1h ago') && shown.includes('just now'));
    assert.equal(tree.root.findAllByType('HiddenPersonRow').length, 0, 'clues instead of blank rows');
    assert.equal(tree.root.findAllByType('PersonRow').length, 0, 'never a real person');
    assert.equal(shown.filter((text) => text === '🙈').length, 4, 'every face stays hidden');
    assert.ok(shown.includes('…and 5 more'), 'says how many more there are');
    // A screen reader hears the clue and the time as one thing.
    const labels = tree.root.findAll((node) => node.props.accessible === true && typeof node.props.accessibilityLabel === 'string')
      .map((node) => node.props.accessibilityLabel);
    assert.ok(labels.includes('L•••• viewed you, 1h ago'));
    assert.ok(labels.includes('Someone viewed you 👀, just now'));
    await act(() => button(tree, 'Unlock with Plus to see who ⭐').props.onPress());
    assert.deepEqual(routes, ['/plus']);
  } finally { await unmount(tree); }
});

test('Profile views with an older server (no clues): the blank rows, as before', async () => {
  const plus = plusState();
  const { screen } = profileViews(plus, { people: 12 });
  const tree = await renderScreen(screen);
  try {
    assert.equal(tree.root.findAllByType('HiddenPersonRow').length, 8);
    assert.ok(!texts(tree).some((text) => /more$/.test(text)));
  } finally { await unmount(tree); }
});

test('The words for a clue, and a clue with a missing piece falls back to "Someone"', () => {
  assert.equal(viewHintText({ kind: 'letter', letter: 'É' }), 'É•••• viewed you');
  assert.equal(viewHintText({ kind: 'friend', friend: 'Zoë' }), "A friend of Zoë's viewed you");
  assert.equal(viewHintText({ kind: 'count', visits: 2 }), 'Someone viewed you 2 times 👀');
  for (const hint of [{ kind: 'letter' }, { kind: 'friend' }, { kind: 'count', visits: 1 }, { kind: 'someone' }]) {
    assert.equal(viewHintText(hint), 'Someone viewed you 👀');
  }
});

// 📸 Screenshots of your profile live on this screen (the owner, 16 Dec 2026: "put profile screenshots in profile views").
const row = (tree, label) => tree.root.findAllByProps({ accessibilityLabel: label }).find((node) => typeof node.props.onPress === 'function');

test('Profile views shows "📸 N profile screenshots" with "N new" on top; a tap opens who took them; leaving counts them as seen', async () => {
  const plus = plusState();
  const routes = [];
  const { screen, calls } = profileViews(plus, { routes, shots: { total: 3, fresh: 2 } });
  const tree = await renderScreen(screen);
  try {
    assert.ok(texts(tree).includes('📸 3 profile screenshots'));
    assert.ok(texts(tree).includes('2 new'));
    await act(() => row(tree, 'See who took screenshots of your profile').props.onPress());
    assert.equal(JSON.stringify(routes), JSON.stringify([{ pathname: '/screenshots/[id]', params: { id: 'profile' } }]));
    assert.deepEqual(calls.seen, [], 'still new while you are looking');
  } finally { await unmount(tree); }
  assert.deepEqual(calls.seen, ['me'], 'leaving the screen counts them as seen');
});

test('Profile views: one screenshot says "screenshot", nothing new says no "new", and with none there is no row', async () => {
  const one = await renderScreen(profileViews(plusState(), { shots: { total: 1, fresh: 0 } }).screen);
  try {
    assert.ok(texts(one).includes('📸 1 profile screenshot'));
    assert.ok(!texts(one).some((text) => / new$/.test(text)));
  } finally { await unmount(one); }
  const none = await renderScreen(profileViews(plusState()).screen);
  try {
    assert.ok(!texts(none).some((text) => text.includes('profile screenshot')));
  } finally { await unmount(none); }
});

test('Profile views: pulling down also asks again about the screenshots', async () => {
  const { screen, calls } = profileViews(plusState());
  const tree = await renderScreen(screen);
  try {
    await act(() => pull(tree));
    assert.deepEqual(calls.refreshed, ['me']);
  } finally { await unmount(tree); }
});

// 🔔 So the owner really hears about the next screenshot (the owner, 16 Dec 2026).
test('Profile views with notifications on (or on an app without them): no bell row', async () => {
  for (const access of ['granted', 'none']) {
    const tree = await renderScreen(profileViews(plusState(), { access }).screen);
    try {
      assert.ok(!texts(tree).some((text) => text.startsWith('🔔')));
    } finally { await unmount(tree); }
  }
});

test('Profile views, the phone was never asked: "Turn on" shows the phone\'s popup; allowed → the row goes and a toast says so', async () => {
  const { screen, calls } = profileViews(plusState(), { access: 'ask', allow: 'granted' });
  const tree = await renderScreen(screen);
  try {
    assert.ok(texts(tree).includes('🔔 Get told when someone screenshots your profile'));
    assert.ok(texts(tree).includes('Turn on'));
    await act(() => row(tree, 'Turn on notifications').props.onPress());
    assert.deepEqual(calls.allowed, ['me']);
    assert.ok(!texts(tree).some((text) => text.startsWith('🔔')));
    assert.deepEqual(calls.toasts, ["Notifications are on 🔔 We'll let you know"]);
  } finally { await unmount(tree); }
});

test('Profile views, they say no to the popup: the row then points to the phone\'s Settings, and never shows the popup again', async () => {
  const { screen, calls } = profileViews(plusState(), { access: 'ask', allow: 'blocked' });
  const tree = await renderScreen(screen);
  try {
    await act(() => row(tree, 'Turn on notifications').props.onPress());
    assert.ok(texts(tree).includes('🔔 Notifications are off for Peekaboo on this phone'));
    assert.deepEqual(calls.toasts, []);
    await act(() => row(tree, 'Open Settings to turn on notifications').props.onPress());
    assert.equal(calls.settings, 1);
    assert.deepEqual(calls.allowed, ['me'], 'the popup was only asked for once');
  } finally { await unmount(tree); }
});

// --- 📸 Who screenshotted your post ----------------------------------------------------------------------------

function postScreenshots(plus) {
  const TAKER = { profile: { id: 'bob', username: 'bob', display_name: 'Bob' }, lastAt: '2026-11-06T10:00:00Z', times: 1 };
  const screen = loadScreen('src/app/(app)/screenshots/[id].tsx', {
    'expo-router': { ...router(), useLocalSearchParams: () => ({ id: 'post-1' }) },
    '@/components/HiddenPersonRow': { HiddenPersonRow: host('HiddenPersonRow') },
    '@/components/PersonRow': { PersonRow: host('PersonRow') },
    '@/lib/insights': {
      fetchPostScreenshots: async () => (plus.state.server
        ? { plus: true, people: 1, screenshots: 1, takers: [TAKER] }
        : { plus: false, people: 1, screenshots: 1, takers: [] }),
    },
    '@/lib/plus': plus.mock,
    '@/lib/time': { timeAgo: () => '1h' },
  });
  return screen;
}

test('Screenshots right after buying: "Unlocking…", and pulling down shows the names once the server knows', async () => {
  const plus = plusState({ store: true, server: false, serverKnowsAfterAsking: true });
  const tree = await renderScreen(postScreenshots(plus));
  try {
    // Opening the screen already asked the server again, and it knew: the names are there.
    assert.equal(plus.state.refreshes, 1);
    assert.equal(tree.root.findAllByType('PersonRow').length, 1);
  } finally { await unmount(tree); }

  const slow = plusState({ store: true, server: false });
  const slowTree = await renderScreen(postScreenshots(slow));
  try {
    assert.ok(texts(slowTree).includes(UNLOCKING));
    assert.equal(button(slowTree, 'See who with Peekaboo+ ⭐'), undefined);
    slow.state.serverKnowsAfterAsking = true; // the webhook arrives
    await act(() => pull(slowTree));
    assert.equal(slowTree.root.findAllByType('PersonRow').length, 1);
    assert.ok(!texts(slowTree).includes(UNLOCKING));
  } finally { await unmount(slowTree); }

  const free = plusState();
  const freeTree = await renderScreen(postScreenshots(free));
  try {
    assert.ok(button(freeTree, 'See who with Peekaboo+ ⭐'));
    assert.ok(!texts(freeTree).includes(UNLOCKING));
  } finally { await unmount(freeTree); }
});

// --- 🕵️ Guess Who hint -------------------------------------------------------------------------------------------

const POST = {
  id: 'post-1', media_path: 'p.jpg', media_type: 'photo', poster_path: null, overlay_path: null, caption: '',
  created_at: '2026-11-06T10:00:00Z', expires_at: '2026-11-07T10:00:00Z', mine: false, options: ['bob', 'cara'],
  my_guess: null, poster: null, guess_count: null, right_count: null,
};

function guessWho(plus) {
  const asked = [];
  const routes = [];
  const screen = loadScreen('src/app/(app)/guess.tsx', {
    'expo-image': { Image: host('Image') },
    'expo-router': router(routes),
    'react-native-reanimated': { __esModule: true, default: { View: host('AnimatedView'), Text: host('AnimatedText') } },
    '@/components/Bouncy': { Bouncy: host('Bouncy') },
    '@/components/ScreenHeader': { ScreenHeader: host('ScreenHeader'), RoundIconButton: host('RoundIconButton') },
    '@/components/Overlays': { useOverlays: () => ({ showOptions() {}, showToast: (...args) => screen.calls.toasts.push(args) }) },
    '@/lib/guess': {
      fetchMysteryFeed: async () => ({ posts: [POST], people: new Map() }),
      guessMystery: async () => 'bob', deleteMystery: async () => {}, reportMystery: async () => {}, blockMysteryPoster: async () => {},
    },
    '@/lib/media': { useMediaUrls: () => ({}) },
    '@/lib/plus': plus.mock,
    '@/lib/plusExtras': { fetchMysteryHints: async () => new Map(), getMysteryHint: async (id) => { asked.push(id); return 'They love cats'; } },
    '@/lib/safety': { REPORT_REASONS: [] },
    '@/lib/time': { timeAgo: () => '1h' },
  });
  return { screen, asked, routes };
}

const hintButton = (tree) => tree.root.findAllByType('Pressable').find((node) => /hint|Unlocking/i.test(node.props.accessibilityLabel ?? ''));

test('Guess Who hint right after buying: "Unlocking…", tapping asks the server again (never the Peekaboo+ screen)', async () => {
  const plus = plusState({ store: true, server: false });
  const { screen, asked, routes } = guessWho(plus);
  const tree = await renderScreen(screen);
  try {
    assert.equal(plus.state.refreshes, 1, 'opening Guess Who asks the server again');
    assert.equal(textOf(hintButton(tree)), '⏳ Unlocking Peekaboo+…');
    await act(() => hintButton(tree).props.onPress());
    assert.equal(plus.state.refreshes, 2);
    assert.match(screen.calls.toasts.at(-1)[0], /Unlocking your Peekaboo\+… pull down to refresh/);
    assert.deepEqual(routes, [], 'never sent to buy Peekaboo+ again');
    assert.deepEqual(asked, [], 'the server would still say no');

    // Pull down to refresh: the server knows now, and the hint works.
    plus.state.serverKnowsAfterAsking = true;
    await act(() => tree.root.findByType('FlatList').props.refreshControl.props.onRefresh());
    assert.equal(textOf(hintButton(tree)), '🕵️ Hint');
    await act(() => hintButton(tree).props.onPress());
    assert.deepEqual(asked, ['post-1']);
  } finally { await unmount(tree); }
});

test('Guess Who hint without Peekaboo+ goes to the Peekaboo+ screen', async () => {
  const plus = plusState();
  const { screen, asked, routes } = guessWho(plus);
  const tree = await renderScreen(screen);
  try {
    assert.equal(textOf(hintButton(tree)), '🕵️ Hint · Peekaboo+ ⭐');
    await act(() => hintButton(tree).props.onPress());
    assert.deepEqual(routes, ['/plus']);
    assert.deepEqual(asked, []);
    assert.equal(plus.state.refreshes, 0);
  } finally { await unmount(tree); }
});
