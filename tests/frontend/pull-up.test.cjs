const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, renderScreen, act, textOf, button, unmount, host, readSource } = require('./harness.cjs');

// Pull up 📍 on the screens: picking friends on the friend map, the invite screen (src/app/(app)/pull-up/new.tsx),
// a pull up's own screen (src/app/(app)/pull-up/[id].tsx), the real buttons, map row and Inbox card
// (src/components/PullUp.tsx), and the other ways in (Inbox, the Chat tab's number, Settings, a friend's profile,
// the friends list). Before the server has it, none of it shows. The rules themselves are on the server
// (tests/database/pull-up.test.mjs) and in src/lib/pullUp.ts (tests/unit/pull-up-client.test.mjs).

const ALICE = 'alice'; // the person logged in (tests/frontend/harness.cjs)
const person = (id) => ({ id, username: id, display_name: id.toUpperCase(), avatar_path: null });
const plain = (value) => JSON.parse(JSON.stringify(value));
const pad = (n) => String(n).padStart(2, '0');

// The real time and people helpers from src/lib/pullUp.ts (everything that talks to the server is a stand-in below).
const real = loadScreen('src/lib/pullUp.ts', {
  'expo-crypto': { randomUUID: () => 'uuid' },
  './drop': { localDay: (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` },
  './errors': { isClearRefusal: () => true },
  './notifications': { onNotificationArrived: () => () => {} },
  './safety': { reportContent: async () => {} },
  './supabase': { supabase: {} },
}).exports;
const HELPERS = [
  'PULL_UP_MAX_FRIENDS', 'PULL_UP_NOTE_MAX', 'PULL_UP_PLACE_MAX', 'PULL_UPS_PER_DAY', 'PULL_UP_PEOPLE_PER_DAY', 'PULL_UP_HOURS',
  'PICK_STEP_MINUTES', 'myAnswer', 'pullUpPeople', 'clockTime', 'whenLabel', 'startsIn', 'timeLine', 'timeChoices',
  'startsAtFor', 'defaultPick', 'stepPick', 'timePassed', 'serverHasNoPullUps', 'maybeSent', 'PULL_UP_GONE',
  'startOfLocalDay', 'pickDaysAhead', 'PULL_UP_SUGGESTED', 'PULL_UP_LIST_ALL_UPTO', 'PULL_UP_SEE_ALL_LEAST', 'inviteList', 'fitsSearch',
  'pickedNames',
  // Plan words (18 Dec 2026): a pull up is shown as a plan you invite friends to.
  'placeLine', 'planWords', 'planError', 'inviteNotAvailable',
];
// The real "When?" words of src/lib/plans.ts (the invite screen shares them with the Plans tab).
const realPlans = loadScreen('src/lib/plans.ts', {
  'expo-crypto': { randomUUID: () => 'uuid' },
  './errors': { isClearRefusal: () => true },
  './notifications': { onNotificationArrived: () => () => {} },
  './pullUp': real,
  './safety': { reportContent: async () => {} },
  './supabase': { supabase: {} },
}).exports;
const PLANS_FOR_INVITE = { PLAN_WHEN_WORDS: realPlans.PLAN_WHEN_WORDS, planWhenProblem: realPlans.planWhenProblem };

// A stand-in for src/lib/pullUp.ts: what usePullUps answers (`view`), and what was asked.
function pullUpLib(view = {}, extra = {}) {
  const calls = { use: [], listen: [], stops: 0, refresh: [], send: [], answer: [], cancel: [], report: [] };
  const lib = {
    calls,
    ...Object.fromEntries(HELPERS.map((name) => [name, real[name]])),
    usePullUps: (me, load = true) => {
      calls.use.push([me, load]);
      return { available: true, checked: true, list: [], waiting: 0, callingOff: [], ...view };
    },
    listenForPullUps: (me) => { calls.listen.push(me); return () => { calls.stops += 1; }; },
    refreshPullUps: async (me, force) => { calls.refresh.push([me, force]); return true; },
    pullUpsChanged() {},
    sendPullUp: async (me, invite) => { calls.send.push([me, invite]); return invite.friends.length; },
    // The invite screen's way since 18 Dec 2026 (a plan for the picked friends): recorded with the same calls.
    inviteToPlan: async (me, invite) => { calls.send.push([me, invite]); return invite.friends.length; },
    answerPullUp: async (me, id, coming) => { calls.answer.push([me, id, coming]); return coming ? 'going' : 'cant'; },
    cancelPullUp: async (me, id) => { calls.cancel.push([me, id]); },
    reportPullUp: async (me, pullUp, reason) => { calls.report.push([me, pullUp.id, reason]); },
    newPullUpId: () => 'qa-pull-up',
    ...extra,
  };
  return lib;
}
const HIDDEN = { available: false, checked: true, list: [], waiting: 0, callingOff: [] };

const HOUR = 3_600_000;
const invitee = (id, answer = 'waiting') => ({ id: `row-${id}`, user_id: id, answer, answered_at: answer === 'waiting' ? null : '2026-11-27T18:00:00Z', person: person(id) });
function pullUpRow({ id = 'p1', sender = 'sam', invitees = [], invited, going, cant, startsIn = 2 * HOUR, note = '🎉 Party' } = {}) {
  const starts = Date.now() + startsIn;
  return {
    id, sender_id: sender, note, place: 'My place',
    starts_at: new Date(starts).toISOString(), ends_at: new Date(starts + 6 * HOUR).toISOString(), created_at: new Date().toISOString(),
    invited_count: invited ?? invitees.length,
    going_count: going ?? invitees.filter((i) => i.answer === 'going').length,
    cant_count: cant ?? invitees.filter((i) => i.answer === 'cant').length,
    sender: person(sender), invitees,
  };
}

async function renderElement(element) {
  let tree;
  await renderer.act(async () => { tree = renderer.create(element); });
  return tree;
}
const routesRecorder = (routes, extra = {}) => ({
  push: (...args) => routes.push(['push', ...args]),
  replace: (...args) => routes.push(['replace', ...args]),
  back: () => routes.push(['back']),
  dismissTo: (...args) => routes.push(['dismissTo', ...args]),
  ...extra,
});

// The real src/components/PullUp.tsx with these stand-ins.
function realComponents(lib, { routes = [], toasts = [] } = {}) {
  return loadScreen('src/components/PullUp.tsx', {
    'expo-router': { router: routesRecorder(routes) },
    '@/components/Overlays': { useOverlays: () => ({ showToast: (message) => toasts.push(message), showOptions() {} }) },
    '@/lib/pullUp': lib,
  });
}

// ---------------------------------------------------------------------------
// The friend map
// ---------------------------------------------------------------------------

const namedTheme = { colors: new Proxy({}, { get: (_target, name) => String(name) }), font: {}, radius: {}, space: {} };
const baseNative = loadScreen('src/lib/time.ts').modules['react-native'];
const spot = (id) => ({ user_id: id, latitude: 43.65, longitude: -79.38, updated_at: '2026-11-27T17:58:00Z', profile: person(id) });
const flat = (style) => (Array.isArray(style) ? Object.assign({}, ...style.flat(Infinity).filter(Boolean)) : style ?? {});

function mapScreen(lib, spots, { height = 844, os = 'android' } = {}) {
  const routes = [];
  const fits = [];
  class MapView extends React.Component {
    fitToCoordinates(points, options) { fits.push(options.edgePadding); }
    render() { return React.createElement('MapView', this.props, this.props.children); }
  }
  const screen = loadScreen('src/app/(app)/map.tsx', {
    'react-native': { ...baseNative, Platform: { OS: os }, Linking: { openSettings() {} }, Dimensions: { get: () => ({ width: 375, height }) } },
    'react-native-maps': { __esModule: true, default: MapView, Marker: host('Marker') },
    'expo-router': { router: routesRecorder(routes), useFocusEffect: (callback) => React.useEffect(callback, [callback]) },
    '@/components/IconButton': { IconButton: host('IconButton') },
    '@/components/SafeEdge': { SafeEdge: host('SafeEdge') },
    '@/lib/auth': { useMe: () => ({ userId: ALICE, profile: { ...person(ALICE), location_sharing: true }, setProfile() {} }) },
    '@/lib/location': { fetchMapLocations: async () => spots, setLocationSharing: async () => null },
    '@/lib/supabase': { supabase: { channel() { return { on() { return this; }, subscribe() { return this; } }; }, removeChannel() {} } },
    '@/lib/time': { timeAgo: () => '2m' },
    '@/lib/pullUp': lib,
    '@/theme': namedTheme,
  });
  return { screen, routes, fits };
}

// The map with its own way of loading the spots (`locations` gives back a promise).
function loadMapWith(locations) {
  const { screen } = mapScreen(pullUpLib(), []);
  screen.modules['@/lib/location'].fetchMapLocations = locations;
  return { screen };
}

// A bubble by the name on it ('You' for your own).
const markerOf = (tree, id) => tree.root.findAllByType('Marker').find((marker) => textOf(marker.findAllByType('Text')[0]) === (id === 'you' ? 'You' : id.toUpperCase()));
const ringOf = (marker) => flat(marker.findAllByType('View')[1].props.style).backgroundColor;

test('the map: tapping a bubble picks the friend (orange ring and ✓) instead of opening their profile; again takes them off', async () => {
  const lib = pullUpLib();
  const { screen, routes } = mapScreen(lib, [spot(ALICE), spot('bob'), spot('cara')]);
  const tree = await renderScreen(screen);
  try {
    const styles = screen.getBinding('styles');
    const badges = () => tree.root.findAll((node) => node.type === 'View' && node.props.style === styles.pickedBadge).length;
    assert.equal(ringOf(markerOf(tree, 'bob')), 'purple');
    assert.equal(badges(), 0);
    // The row in the bottom card starts with nobody picked.
    assert.deepEqual(tree.root.findByType('PullUpMapRow').props.picked, []);

    await act(() => markerOf(tree, 'bob').props.onPress());
    assert.deepEqual(routes, [], 'no profile opened');
    assert.equal(ringOf(markerOf(tree, 'bob')), 'orange');
    assert.equal(badges(), 1);
    assert.deepEqual(tree.root.findByType('PullUpMapRow').props.picked.map((s) => s.user_id), ['bob']);

    // Your own bubble does nothing.
    await act(() => markerOf(tree, 'you').props.onPress());
    assert.deepEqual(routes, []);

    await act(() => markerOf(tree, 'cara').props.onPress());
    assert.deepEqual(tree.root.findByType('PullUpMapRow').props.picked.map((s) => s.user_id), ['bob', 'cara']);
    // Tap Bob again: off.
    await act(() => markerOf(tree, 'bob').props.onPress());
    assert.equal(ringOf(markerOf(tree, 'bob')), 'purple');
    assert.deepEqual(tree.root.findByType('PullUpMapRow').props.picked.map((s) => s.user_id), ['cara']);
    // With one friend picked, "See profile" opens theirs.
    await act(() => tree.root.findByType('PullUpMapRow').props.onProfile());
    assert.deepEqual(routes, [['push', '/profile/cara']]);
  } finally { await unmount(tree); }
});

test('the map: "Pull up (2)" opens the invite with both friends ticked and clears the picks', async () => {
  const lib = pullUpLib();
  const { screen, routes } = mapScreen(lib, [spot(ALICE), spot('bob'), spot('cara')]);
  const tree = await renderScreen(screen);
  try {
    await act(() => markerOf(tree, 'bob').props.onPress());
    await act(() => markerOf(tree, 'cara').props.onPress());
    await act(() => tree.root.findByType('PullUpMapRow').props.onGo());
    assert.deepEqual(plain(routes), [['push', { pathname: '/pull-up/new', params: { friends: 'bob,cara' } }]]);
    assert.deepEqual(tree.root.findByType('PullUpMapRow').props.picked, []);
  } finally { await unmount(tree); }
});

test('the map: a 13th friend can\'t be picked (a message says so)', async () => {
  const lib = pullUpLib();
  const ids = Array.from({ length: 13 }, (_, n) => `f${String(n).padStart(2, '0')}`);
  const { screen } = mapScreen(lib, ids.map(spot));
  const tree = await renderScreen(screen);
  try {
    for (const id of ids) await act(() => tree.root.findAllByType('Marker').find((m) => textOf(m).startsWith(id.toUpperCase())).props.onPress());
    assert.equal(tree.root.findByType('PullUpMapRow').props.picked.length, 12);
    assert.deepEqual(screen.calls.toasts, [['You can invite up to 12 friends at a time']]);
  } finally { await unmount(tree); }
});

test('the map stays still when a bubble is tapped (Android would otherwise move it to the bubble with every pick)', async () => {
  const { screen } = mapScreen(pullUpLib(), [spot(ALICE), spot('bob')]);
  const tree = await renderScreen(screen);
  try {
    assert.equal(tree.root.findByType('MapView').props.moveOnMarkerPress, false);
  } finally { await unmount(tree); }
});

// The box at the bottom that holds the card (it slides when the card folds), and the card itself (it takes the swipes).
const cardBox = (tree) => tree.root.find((node) => node.type === 'AnimatedView' && node.props.onLayout);
const cardOf = (tree) => tree.root.find((node) => node.type === 'AnimatedView' && node.props.onPanResponderRelease);
const laidOut = (tree, height) => act(() => cardBox(tree).props.onLayout({ nativeEvent: { layout: { height } } }));

test('the map: on a small phone a tall bottom card still leaves at least 160 points of map to fit everyone into', async () => {
  // An iPhone SE (667 points high): the card with Pull up and Down now in it is about 364 points.
  const small = mapScreen(pullUpLib(), [spot(ALICE), spot('bob'), spot('cara')], { height: 667 });
  let tree = await renderScreen(small.screen);
  try {
    await act(async () => {});
    await laidOut(tree, 364);
    const last = small.fits.at(-1);
    assert.equal(last.top, 160);
    assert.equal(last.bottom, 667 - 160 - 160, 'room for the card, but never more than leaves 160 points of map');
  } finally { await unmount(tree); }
  // A big phone: room for the whole card and a bubble under it, as before.
  const big = mapScreen(pullUpLib(), [spot(ALICE), spot('bob'), spot('cara')], { height: 932 });
  tree = await renderScreen(big.screen);
  try {
    await act(async () => {});
    await laidOut(tree, 364);
    assert.equal(big.fits.at(-1).bottom, 364 + 80);
  } finally { await unmount(tree); }
});

test('the map without Pull up on the server: tapping a bubble opens the profile, as before', async () => {
  const lib = pullUpLib(HIDDEN);
  const { screen, routes } = mapScreen(lib, [spot(ALICE), spot('bob')]);
  const tree = await renderScreen(screen);
  try {
    await act(() => markerOf(tree, 'bob').props.onPress());
    assert.deepEqual(routes, [['push', '/profile/bob']]);
    assert.equal(ringOf(markerOf(tree, 'bob')), 'purple');
  } finally { await unmount(tree); }
});

// The card at the bottom folds down. Its handle is a button: "Hide options" while it's open, and "Show options" while
// it's folded (with nobody picked, the whole slim bar is that same button).
const handleOf = (tree) => tree.root.find((node) => node.type === 'Pressable' && / options$/.test(node.props.accessibilityLabel ?? ''));
const isFolded = (tree) => handleOf(tree).props.accessibilityLabel === 'Show options';
const cardRows = (tree) => ['PullUpMapRow', 'DownNowRow'].filter((name) => tree.root.findAllByType(name).length > 0);
// The slim bar keeps each part in one piece with no-break spaces; plain spaces here, to read it.
const words = (text) => text.replace(/ /g, ' ');
const pickedOnRow = (tree) => tree.root.findByType('PullUpMapRow').props.picked.map((s) => s.user_id);

test('the map: the card folds down to a slim bar (tap the handle or swipe it down) and opens again (tap the bar or swipe it up)', async () => {
  const { screen } = mapScreen(pullUpLib(), [spot(ALICE), spot('bob')]);
  const tree = await renderScreen(screen);
  try {
    await act(async () => {});
    // Open: a small handle at the top, a button that says what it does and that the card is open.
    let handle = handleOf(tree);
    assert.equal(handle.props.accessibilityLabel, 'Hide options');
    assert.equal(handle.props.accessibilityRole, 'button');
    assert.deepEqual(plain(handle.props.accessibilityState), { expanded: true });
    // Easy to hit: 44 points to tap (the space above the card and the gap under the handle count too).
    const styles = screen.getBinding('styles');
    const slop = handle.props.hitSlop;
    assert.deepEqual(plain(slop), { top: 16, bottom: 12 });
    assert.equal(slop.top + styles.handleArea.paddingTop + styles.handle.height + styles.handleArea.paddingBottom + slop.bottom, 44);
    assert.deepEqual(cardRows(tree), ['PullUpMapRow', 'DownNowRow']);
    assert.ok(button(tree, 'Hide me'));
    // Tap it: a slim bar with the most important bits – how to pull up, then whether friends can see you (and the
    // same words for screen readers).
    await act(() => handle.props.onPress());
    handle = handleOf(tree);
    assert.equal(handle.props.accessibilityLabel, 'Show options');
    assert.deepEqual(plain(handle.props.accessibilityState), { expanded: false });
    assert.deepEqual(cardRows(tree), []);
    assert.equal(button(tree, 'Hide me'), undefined);
    assert.deepEqual(handle.findAllByType('Text').map((node) => words(textOf(node))), ['📍 Tap friends to pull up', '👀 Friends can see you']);
    assert.deepEqual(plain(handle.props.accessibilityValue), { text: '📍 Tap friends to pull up. 👀 Friends can see you' });
    // Tap the bar: open again.
    await act(() => handle.props.onPress());
    assert.equal(isFolded(tree), false);
    assert.deepEqual(cardRows(tree), ['PullUpMapRow', 'DownNowRow']);

    // Swipes: only up or down (not sideways, not a tap that wobbles), and only the way the card can go.
    const card = () => cardOf(tree);
    const starts = (dx, dy) => card().props.onMoveShouldSetPanResponder({}, { dx, dy });
    const letGo = (dy, vy) => act(() => card().props.onPanResponderRelease({}, { dx: 0, dy, vx: 0, vy }));
    assert.equal(starts(30, 12), false, 'sideways');
    assert.equal(starts(0, 4), false, 'a tap that wobbles');
    assert.equal(starts(0, -12), false, 'up on the open card');
    // React Native counts the move from 0 again once the swipe starts (12 points in), so the card adds those back:
    // 12 + 40 = 52 points springs back, 12 + 50 = 62 folds it.
    assert.equal(starts(0, 12), true, 'down on the open card');
    await letGo(40, 0.1);
    assert.equal(isFolded(tree), false, 'a short drag springs back');
    assert.equal(starts(0, 12), true);
    await letGo(50, 0.2);
    assert.equal(isFolded(tree), true, 'a long drag folds it');
    await act(() => handleOf(tree).props.onPress());
    assert.equal(starts(0, 12), true);
    await letGo(8, 0.9);
    assert.equal(isFolded(tree), true, 'a quick flick down');
    // Folded: swipe the bar up to open it (down does nothing). A natural short swipe up (12 + 28 = 40 points) opens
    // it; a tiny one doesn't.
    assert.equal(starts(0, 12), false);
    assert.equal(starts(0, -12), true);
    await letGo(-8, -0.1);
    assert.equal(isFolded(tree), true);
    assert.equal(starts(0, -12), true);
    await letGo(-28, -0.2);
    assert.equal(isFolded(tree), false);
    // While the finger moves, the open card follows it down (never up), and the folded bar only lifts a little.
    const dragFor = screen.getBinding('dragFor');
    assert.deepEqual([dragFor(false, 50), dragFor(false, -50), dragFor(true, -30), dragFor(true, -300), dragFor(true, 40)], [50, 0, -10, -16, 0]);
  } finally { await unmount(tree); }
});

test('the map: picking friends on a folded card shows just the Pull up row (the map stays in view); the zoom follows the card', async () => {
  const { screen, fits, routes } = mapScreen(pullUpLib(), [spot(ALICE), spot('bob'), spot('cara')]);
  const tree = await renderScreen(screen);
  try {
    await act(async () => {});
    await laidOut(tree, 360);
    // Fold it: the card is small now, so the zoom leaves less room at the bottom and the bubbles use the rest.
    await act(() => handleOf(tree).props.onPress());
    await laidOut(tree, 120);
    assert.deepEqual(fits.map((padding) => padding.bottom).slice(-2), [440, 200]);
    // Tap a friend: the Pull up row shows by itself ("Bob" and "Pull up (1)") – not the whole card, so the other
    // bubbles stay in view and you can pick more.
    await act(() => markerOf(tree, 'bob').props.onPress());
    assert.equal(isFolded(tree), true);
    assert.deepEqual(cardRows(tree), ['PullUpMapRow']);
    assert.deepEqual(pickedOnRow(tree), ['bob']);
    assert.equal(button(tree, 'Hide me'), undefined);
    // The handle is still there to open the rest ("Show options"), as easy to hit as on the open card.
    assert.deepEqual(plain(handleOf(tree).props.hitSlop), { top: 16, bottom: 12 });
    assert.deepEqual(plain(handleOf(tree).props.accessibilityState), { expanded: false });
    // A bit taller than the slim bar: the zoom makes room, so nobody ends up under it.
    await laidOut(tree, 230);
    assert.equal(fits.at(-1).bottom, 310);
    await act(() => markerOf(tree, 'cara').props.onPress());
    assert.equal(isFolded(tree), true, 'still folded for the next pick');
    assert.deepEqual(pickedOnRow(tree), ['bob', 'cara']);
    // Taking them off again brings back the slim bar.
    await act(() => markerOf(tree, 'bob').props.onPress());
    await act(() => markerOf(tree, 'cara').props.onPress());
    assert.deepEqual(cardRows(tree), []);
    assert.equal(words(textOf(handleOf(tree))), '📍 Tap friends to pull up👀 Friends can see you');
    // Pick again, then "Pull up (1)" on the row opens the invite.
    await act(() => markerOf(tree, 'cara').props.onPress());
    await act(() => tree.root.findByType('PullUpMapRow').props.onGo());
    assert.deepEqual(plain(routes.at(-1)), ['push', { pathname: '/pull-up/new', params: { friends: 'cara' } }]);
    // Opened by hand, it's the whole card again.
    await act(() => handleOf(tree).props.onPress());
    assert.deepEqual(cardRows(tree), ['PullUpMapRow', 'DownNowRow']);
    assert.ok(button(tree, 'Hide me'));
  } finally { await unmount(tree); }
});

test('the map: folded or open is remembered while the app is open (picking friends doesn\'t change it); a fresh start opens it', async () => {
  const { screen } = mapScreen(pullUpLib(), [spot(ALICE), spot('bob')]);
  let tree = await renderScreen(screen);
  await act(async () => {});
  await act(() => handleOf(tree).props.onPress());
  assert.equal(isFolded(tree), true);
  await act(() => markerOf(tree, 'bob').props.onPress());
  assert.equal(isFolded(tree), true);
  await unmount(tree);
  // Back on the map later (the same app session): the way you left it, folded.
  tree = await renderScreen(screen);
  assert.equal(isFolded(tree), true);
  await act(() => handleOf(tree).props.onPress());
  await unmount(tree);
  tree = await renderScreen(screen);
  assert.equal(isFolded(tree), false);
  await act(() => handleOf(tree).props.onPress());
  await unmount(tree);
  // The app starts again (the screen loads afresh, nothing is saved on the phone): open.
  const fresh = mapScreen(pullUpLib(), [spot(ALICE), spot('bob')]);
  tree = await renderScreen(fresh.screen);
  try {
    assert.equal(isFolded(tree), false);
  } finally { await unmount(tree); }
});

test('the map: with no friend on the map, the Pull up row says to pick from your list (not to tap the map)', async () => {
  let loaded;
  const later = new Promise((resolve) => { loaded = resolve; });
  const { screen } = loadMapWith(() => later);
  const tree = await renderScreen(screen);
  try {
    // Still loading: the usual words.
    assert.equal(tree.root.findByType('PullUpMapRow').props.nobodyOnMap, false);
    await act(async () => loaded([spot(ALICE)]));
    assert.equal(tree.root.findByType('PullUpMapRow').props.nobodyOnMap, true);
    // Folded, the slim bar doesn't say to tap friends either.
    await act(() => handleOf(tree).props.onPress());
    assert.equal(words(textOf(handleOf(tree))), '👀 Friends can see you');
  } finally { await unmount(tree); }
  const withFriend = mapScreen(pullUpLib(), [spot(ALICE), spot('bob')]);
  const friendTree = await renderScreen(withFriend.screen);
  try {
    await act(async () => {});
    assert.equal(friendTree.root.findByType('PullUpMapRow').props.nobodyOnMap, false);
  } finally { await unmount(friendTree); }
  // The real row.
  const { exports } = realComponents(pullUpLib());
  const row = await renderElement(React.createElement(exports.PullUpMapRow, { picked: [], nobodyOnMap: true, onGo() {}, onProfile() {} }));
  try {
    assert.deepEqual(row.root.findAllByType('Text').map(textOf), ['📍', 'Pull up', 'Pick friends from your list']);
  } finally { await unmount(row); }
});

test('the map: a card measured just before the friends\' spots arrive still zooms again for the taller card (nobody under it)', async () => {
  let answer;
  const { screen, fits } = mapScreen(pullUpLib(), []);
  screen.modules['@/lib/location'].fetchMapLocations = () => new Promise((resolve) => { answer = resolve; });
  const tree = await renderScreen(screen);
  try {
    // The card's size comes from the phone a moment after it's drawn – here from a drawing from before the spots
    // arrived (Pull up and Down now's rows make it taller).
    const early = cardBox(tree).props.onLayout;
    await act(() => early({ nativeEvent: { layout: { height: 194 } } }));
    await act(async () => answer([spot(ALICE), spot('bob')]));
    assert.deepEqual(fits.map((padding) => padding.bottom), [274]);
    await act(() => early({ nativeEvent: { layout: { height: 352 } } }));
    assert.deepEqual(fits.map((padding) => padding.bottom), [274, 432], 'zoomed again for the taller card');
  } finally { await unmount(tree); }
});

test('the map: once you move it with a finger, folding or opening never zooms it back – also right after its own zoom, and on an iPhone', async () => {
  const touch = (x, y, fingers = 1) => ({ nativeEvent: { pageX: x, pageY: y, touches: Array.from({ length: fingers }, () => ({})) } });
  // The map at 440 (open card), then folded (120): does it zoom again (to 200)?
  async function foldAfter(os, moves) {
    const { screen, fits } = mapScreen(pullUpLib(), [spot(ALICE), spot('bob')], { os });
    const tree = await renderScreen(screen);
    try {
      await act(async () => {});
      await laidOut(tree, 360);
      const map = () => tree.root.findByType('MapView');
      // `later(ms, then)`: runs `then` as if that much time had gone by (on the screen's own clock).
      const clock = screen.getBinding('Date');
      const later = (ms, then) => {
        const realNow = clock.now;
        clock.now = () => realNow() + ms;
        try { return then(); } finally { clock.now = realNow; }
      };
      await act(() => moves(map(), later));
      await act(() => handleOf(tree).props.onPress());
      await laidOut(tree, 120);
      return fits.at(-1).bottom === 200;
    } finally { await unmount(tree); }
  }
  for (const os of ['ios', 'android']) {
    // A pan right after the map zoomed (the iPhone's map can't say it was a finger): stays where you put it.
    assert.equal(await foldAfter(os, (map) => {
      map.props.onTouchStart(touch(100, 300));
      map.props.onTouchMove(touch(100, 340));
      map.props.onRegionChangeComplete({}, { isGesture: false });
    }), false, `${os}: a pan`);
    // A pinch (two fingers).
    assert.equal(await foldAfter(os, (map) => { map.props.onTouchStart(touch(100, 300, 2)); }), false, `${os}: a pinch`);
    // A tap on a bubble wobbles a little: that's not moving the map, so it still zooms.
    assert.equal(await foldAfter(os, (map) => {
      map.props.onTouchStart(touch(100, 300));
      map.props.onTouchMove(touch(103, 304));
      map.props.onRegionChangeComplete({}, { isGesture: false });
    }), true, `${os}: a tap`);
  }
  // No finger seen, but the map moved long after its own zoom: on an iPhone that was you (its map doesn't say).
  assert.equal(await foldAfter('ios', (map, later) => later(3000, () => map.props.onRegionChangeComplete({}, { isGesture: false }))), false);
  // On Android its map says so itself, and that's what counts – a move it says wasn't a finger is never you…
  assert.equal(await foldAfter('android', (map, later) => later(3000, () => map.props.onRegionChangeComplete({}, { isGesture: false }))), true);
  // …and one it says was a finger is, even right after the zoom.
  assert.equal(await foldAfter('android', (map) => map.props.onRegionChangeComplete({}, { isGesture: true })), false);
});

test('the real map row: nothing picked → "Pull up" opens the invite; picked → names, "See profile" and "Pull up (n)"', async () => {
  const routes = [];
  const lib = pullUpLib();
  const { exports } = realComponents(lib, { routes });
  let tree = await renderElement(React.createElement(exports.PullUpMapRow, { picked: [], onGo() {}, onProfile() {} }));
  try {
    const text = textOf(tree.toJSON());
    assert.ok(text.includes('📍') && text.includes('Pull up'));
    // Short, so "or pick from a list" isn't cut off on a small phone.
    assert.ok(text.includes('Tap friends on the map, or pick from a list'));
    await act(() => tree.root.findByProps({ accessibilityRole: 'button' }).props.onPress());
    assert.deepEqual(routes, [['push', '/pull-up/new']]);
    assert.equal(lib.calls.use.every(([, load]) => load === false), true, 'the map loads it, not the row');
  } finally { await unmount(tree); }

  const asked = [];
  tree = await renderElement(React.createElement(exports.PullUpMapRow, { picked: [spot('bob')], onGo: () => asked.push('go'), onProfile: () => asked.push('profile') }));
  try {
    // Short words, so they fit next to the button on a 375-point phone: the name, "See profile" on its own line (not
    // squeezed into a two-line hint where it gets cut off), and a short hint.
    const texts = tree.root.findAllByType('Text').map(textOf);
    assert.deepEqual(texts, ['📍', 'BOB', 'See profile', 'Tap again to leave them out']);
    // The names and the hint may take three lines each, so neither is cut off next to the button on a 320-point
    // phone ("Jordan / Lee and / Priya").
    const title = tree.root.findAllByType('Text')[1];
    assert.equal(title.props.numberOfLines, 3);
    assert.equal(tree.root.findAllByType('Text')[3].props.numberOfLines, 3);
    const links = tree.root.findAll((node) => typeof node.type === 'string' && node.props.accessibilityRole === 'link');
    assert.deepEqual(links.map((node) => node.type), ['Pressable'], '"See profile" is its own tap target');
    const [link] = links;
    assert.equal(link.props.accessibilityLabel, "See BOB's profile");
    await act(() => link.props.onPress());
    await act(() => button(tree, 'Pull up (1)').props.onPress());
    assert.deepEqual(asked, ['profile', 'go']);
  } finally { await unmount(tree); }

  tree = await renderElement(React.createElement(exports.PullUpMapRow, { picked: [spot('bob'), spot('cara')], onGo() {}, onProfile() {} }));
  assert.deepEqual(tree.root.findAllByType('Text').map(textOf), ['📍', 'BOB and CARA', 'Tap again to leave them out']);
  assert.ok(!textOf(tree.toJSON()).includes('See profile'), 'only with one friend picked');
  await unmount(tree);
  tree = await renderElement(React.createElement(exports.PullUpMapRow, { picked: [spot('bob'), spot('cara'), spot('dan')], onGo() {}, onProfile() {} }));
  assert.ok(textOf(tree.toJSON()).includes('BOB and 2 more'));
  assert.ok(button(tree, 'Pull up (3)'));
  await unmount(tree);

  const none = realComponents(pullUpLib(HIDDEN)).exports;
  for (const element of [
    React.createElement(none.PullUpMapRow, { picked: [spot('bob')], onGo() {}, onProfile() {} }),
    React.createElement(none.PullUpButton),
  ]) {
    tree = await renderElement(element);
    assert.equal(tree.toJSON(), null);
    await unmount(tree);
  }
});

test('the "Pull up" row (web map) opens the invite', async () => {
  const routes = [];
  const { exports } = realComponents(pullUpLib(), { routes });
  // (A friend's profile has its own small "Pull up" button – components/FriendActions.tsx, friend-actions.test.cjs.)
  // The same kind of row as Down now and Plans board next to it, saying what Pull up is.
  let tree;
  tree = await renderElement(React.createElement(exports.PullUpButton));
  assert.equal(tree.root.findAllByType('Button').length, 0);
  assert.deepEqual(tree.root.findAllByType('Text').map(textOf), ['📍', 'Pull up', 'Invite friends to hang out – a party, food, chilling']);
  const row = tree.root.findByProps({ accessibilityRole: 'button' });
  assert.equal(row.props.accessibilityLabel, 'Pull up. Invite friends to hang out.');
  assert.equal(tree.root.findAllByType('Ionicons').map((icon) => icon.props.name).join(), 'chevron-forward');
  await act(() => row.props.onPress());
  await unmount(tree);
  assert.deepEqual(plain(routes), [['push', '/pull-up/new']]);
});

// ---------------------------------------------------------------------------
// The invite screen
// ---------------------------------------------------------------------------

// `fetchFriends`: how loading your friends answers (by default: `friends`). `cached`: the list this phone already has
// from earlier (src/lib/friends.ts, cachedFriends), or null.
// `onMap`: how loading the friend map's list answers (who shares their spot, most recent first).
function newScreen({ params = { friends: 'bob,zed' }, friends = ['ann', 'bob', 'cara', 'ghost'].map(person), fetchFriends, cached = null, lib = pullUpLib(), clean, down, theme, haptics, onMap } = {}) {
  const routes = [];
  const mapLoads = [];
  const overrides = {
    'expo-router': { router: routesRecorder(routes), useLocalSearchParams: () => params },
    '@/components/IconButton': { IconButton: host('IconButton') },
    '@/lib/friends': { fetchFriends: fetchFriends ?? (async () => friends), cachedFriends: () => cached },
    '@/lib/invite': { inviteFriends() {} },
    '@/lib/location': { fetchMapLocations: async () => { mapLoads.push(Date.now()); return onMap ? onMap() : []; } },
    '@/lib/plans': PLANS_FOR_INVITE,
    '@/lib/pullUp': lib,
  };
  if (clean) overrides['@/lib/cleanWords'] = { checkClean: clean };
  if (down) overrides['@/lib/downNow'] = down;
  if (theme) overrides['@/theme'] = theme;
  if (haptics) {
    overrides['expo-haptics'] = {
      selectionAsync: async () => { haptics.push('selection'); }, notificationAsync: async () => { haptics.push('notification'); },
      impactAsync: async () => {}, NotificationFeedbackType: { Success: 'success' }, ImpactFeedbackStyle: { Light: 'light' },
    };
  }
  const screen = loadScreen('src/app/(app)/pull-up/new.tsx', overrides);
  return { screen, routes, lib, mapLoads };
}
const boxes = (tree) => tree.root.findAll((node) => node.type === 'Pressable' && node.props.accessibilityRole === 'checkbox');
const rowsOf = (tree) => boxes(tree).map((row) => [textOf(row.findAllByType('Text')[0]), row.props.accessibilityState.checked]);
// The Where box: up to you since 18 Dec 2026 (a plan can have no place).
const WHERE = 'Where (if you want)';
const field = (tree, label) => tree.root.findAllByType('TextField').find((node) => node.props.label === label);
// The plan box ("What's the plan?", with the quick picks under it).
const PLAN = "What's the plan?";
const chip = (tree, text) => tree.root.findAll((node) => node.type === 'Pressable' && textOf(node) === text)[0];

test('the invite screen: friends picked before are ticked and first (also friends hidden on the map); strangers drop off', async () => {
  const { screen } = newScreen();
  const tree = await renderScreen(screen);
  try {
    await act(async () => {});
    // zed isn't a friend (the map can't have them), so only Bob stays ticked. Ghost (hidden on the map) is listed.
    assert.deepEqual(rowsOf(tree), [['BOB', true], ['ANN', false], ['CARA', false], ['GHOST', false]]);
    assert.ok(textOf(tree.toJSON()).includes("Who's invited · 1 picked"));
    assert.ok(button(tree, 'Send to 1 friend'));
    assert.ok(textOf(tree.toJSON()).includes('Only the friends you invite see this. It shows in their plans for today.'));
    assert.equal(field(tree, PLAN).props.maxLength, 100);
    assert.equal(field(tree, WHERE).props.maxLength, 60);
    // Untick Bob: nothing picked, and Send waits.
    await act(() => boxes(tree)[0].props.onPress());
    assert.equal(button(tree, 'Pick some friends').props.disabled, true);
  } finally { await unmount(tree); }
});

test('the invite screen: a quick pick fills the note (never over words you typed)', async () => {
  const { screen } = newScreen();
  const tree = await renderScreen(screen);
  try {
    await act(async () => {});
    await act(() => chip(tree, '🎉 Party').props.onPress());
    assert.equal(field(tree, PLAN).props.value, '🎉 Party');
    await act(() => chip(tree, '🍕 Food').props.onPress());
    assert.equal(field(tree, PLAN).props.value, '🍕 Food');
    assert.deepEqual(plain(chip(tree, '🍕 Food').props.accessibilityState), { selected: true, disabled: false });
    await act(() => field(tree, PLAN).props.onChangeText('Movie night'));
    await act(() => chip(tree, '🛋️ Chill at mine').props.onPress());
    assert.equal(field(tree, PLAN).props.value, 'Movie night');
    // Your own words: the quick picks fade and can't be tapped (they would do nothing); empty again brings them back.
    const styles = screen.getBinding('styles');
    for (const plan of ['🎉 Party', '🛋️ Chill at mine', '📍 Meet up', '🍕 Food']) {
      assert.equal(chip(tree, plan).props.disabled, true, plan);
      assert.deepEqual(plain(chip(tree, plan).props.accessibilityState), { selected: false, disabled: true }, plan);
      assert.ok([chip(tree, plan).props.style].flat(Infinity).includes(styles.off), plan);
    }
    await act(() => field(tree, PLAN).props.onChangeText(''));
    assert.equal(chip(tree, '🎉 Party').props.disabled, false);
  } finally { await unmount(tree); }
});

test('the invite screen: the plan box counts its letters from 80 on, and its "Next" key goes on to Where', async () => {
  const { screen } = newScreen();
  const focused = [];
  let tree;
  await renderer.act(async () => {
    tree = renderer.create(React.createElement(screen.Component), {
      createNodeMock: (element) => ({ focus: () => focused.push(element.props.label), scrollToOffset() {} }),
    });
  });
  try {
    await act(async () => {});
    assert.equal(field(tree, PLAN).props.hint, null);
    await act(() => field(tree, PLAN).props.onChangeText('x'.repeat(80)));
    assert.equal(field(tree, PLAN).props.hint, '80/100');
    // "Next" puts the cursor in Where, with the keyboard still up.
    assert.equal(field(tree, PLAN).props.returnKeyType, 'next');
    assert.equal(field(tree, PLAN).props.submitBehavior, 'submit');
    await act(() => field(tree, PLAN).props.onSubmitEditing());
    assert.deepEqual(focused, [WHERE]);
    assert.equal(field(tree, WHERE).props.returnKeyType, 'done');
  } finally { await unmount(tree); }
});

test('the invite screen: no note says so in red under the box (and goes back up to it); no place is fine; a slur says "Plan not sent"', async () => {
  const lib = pullUpLib();
  const { screen } = newScreen({ lib, clean: (text) => (text.includes('slur') ? "That word isn't allowed on Peekaboo." : null) });
  const scrolled = [];
  let tree;
  await renderer.act(async () => {
    tree = renderer.create(React.createElement(screen.Component), {
      createNodeMock: (element) => ({ focus() {}, scrollToOffset: (where) => scrolled.push([element.type, plain(where)]) }),
    });
  });
  try {
    await act(async () => {});
    const errors = () => [field(tree, PLAN).props.error, field(tree, WHERE).props.error];
    // Nothing red before Send is tapped.
    assert.deepEqual(errors(), [null, undefined]);
    const send = () => act(() => button(tree, 'Send to 1 friend').props.onPress());
    await send();
    // The note is needed; the place is up to you since 18 Dec 2026 (never red). The list goes back up to the box.
    assert.deepEqual(errors(), ['Add a short note about the plan', undefined]);
    assert.deepEqual(scrolled, [['FlatList', { offset: 0, animated: true }]]);
    await act(() => field(tree, PLAN).props.onChangeText('Movie night'));
    assert.deepEqual(errors(), [null, undefined]);
    await act(() => field(tree, WHERE).props.onChangeText('the slur place'));
    await send();
    assert.equal(scrolled.length, 1, 'nothing to go back up to');
    // The word filter still pops up (it says which words aren't allowed).
    assert.deepEqual(screen.calls.alerts, [['Plan not sent', "That word isn't allowed on Peekaboo."]]);
    assert.deepEqual(lib.calls.send, []);
  } finally { await unmount(tree); }
});

test('the invite screen: Send sends the friends, note, place and "In 1 hour", says so, and opens the pull up', async () => {
  const lib = pullUpLib();
  const { screen, routes } = newScreen({ lib });
  const tree = await renderScreen(screen);
  try {
    await act(async () => {});
    await act(() => boxes(tree)[2].props.onPress()); // Cara
    await act(() => chip(tree, '🎉 Party').props.onPress());
    await act(() => field(tree, WHERE).props.onChangeText('My place'));
    // "In 1 hour" is picked when the screen opens.
    assert.equal(chip(tree, 'In 1 hour').props.accessibilityState.selected, true);
    const before = Date.now();
    await act(() => button(tree, 'Send to 2 friends').props.onPress());
    const after = Date.now();
    assert.equal(lib.calls.send.length, 1);
    const [me, invite] = lib.calls.send[0];
    assert.equal(me, ALICE);
    assert.deepEqual(plain({ ...invite, startsAt: undefined }), { id: 'qa-pull-up', friends: ['bob', 'cara'], note: '🎉 Party', place: 'My place' });
    const at = invite.startsAt.getTime();
    assert.ok(at >= before + HOUR && at <= after + HOUR, 'one hour from now');
    assert.deepEqual(screen.calls.toasts, [['📍 Sent to 2 friends!']]);
    assert.deepEqual(routes, [['replace', '/pull-up/qa-pull-up']]);
  } finally { await unmount(tree); }
});

test('the invite screen: "Now" sends no time (the server\'s now); "Pick a time" steps 15 minutes and stops a time that passed', async () => {
  const lib = pullUpLib();
  const { screen } = newScreen({ lib });
  const tree = await renderScreen(screen);
  try {
    await act(async () => {});
    await act(() => field(tree, PLAN).props.onChangeText('Hi'));
    await act(() => field(tree, WHERE).props.onChangeText('Park'));
    await act(() => chip(tree, 'Now').props.onPress());
    assert.ok(textOf(tree.toJSON()).includes('Starts now'));
    await act(() => button(tree, 'Send to 1 friend').props.onPress());
    assert.equal(lib.calls.send[0][1].startsAt, null);

    await act(() => chip(tree, 'Pick a time').props.onPress());
    const clock = () => textOf(tree.root.findAll((node) => node.type === 'Text' && /\d:\d\d/.test(textOf(node)) && !textOf(node).startsWith('Starts'))[0]);
    const first = clock();
    const later = tree.root.findAllByType('IconButton').find((node) => node.props.label === '15 minutes later');
    const earlier = tree.root.findAllByType('IconButton').find((node) => node.props.label === '15 minutes earlier');
    await act(() => later.props.onPress());
    assert.notEqual(clock(), first);
    await act(() => earlier.props.onPress());
    assert.equal(clock(), first);
    // Back far enough on "Today" and it has passed (unless it's just after midnight): Send waits and says why.
    // (From 10 PM the picker starts on tomorrow just after midnight, so "Today" alone is already past – and stepping
    // back from 12:00 AM today would go round to tomorrow night.)
    const now = new Date();
    if (now.getHours() >= 1) {
      await act(() => chip(tree, 'Today').props.onPress());
      const back = now.getHours() >= 22 ? 0 : 4 * 3;
      for (let n = 0; n < back; n++) await act(() => earlier.props.onPress());
      assert.ok(textOf(tree.toJSON()).includes('That time has passed – pick a later one.'));
      assert.equal(button(tree, 'Send to 1 friend').props.disabled, true);
    }
  } finally { await unmount(tree); }
});

test('the invite screen: "Pick a time" is one "Time" control for screen readers, −/+ keep going when held, and Today/Tomorrow buzz', async () => {
  const haptics = [];
  const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 };
  const { screen } = newScreen({ haptics, theme: { colors: {}, font: {}, radius: {}, space } });
  const tree = await renderScreen(screen);
  try {
    await act(async () => {});
    // The friends heading lines up with "When" and the other labels.
    const styles = screen.getBinding('styles');
    assert.equal(styles.sectionTitle.marginLeft, 4);
    assert.equal(styles.label.marginLeft, 4);
    await act(() => chip(tree, 'Pick a time').props.onPress());
    const time = () => tree.root.findAll((node) => node.type === 'View' && node.props.accessibilityRole === 'adjustable')[0];
    assert.equal(time().props.accessible, true);
    assert.equal(time().props.accessibilityLabel, 'Time');
    assert.deepEqual(plain(time().props.accessibilityActions), [{ name: 'increment' }, { name: 'decrement' }]);
    const first = time().props.accessibilityValue.text;
    assert.match(first, /\d:\d\d/);
    // Swipe up: 15 minutes later, and they hear the new time. Swipe down: back again.
    await act(() => time().props.onAccessibilityAction({ nativeEvent: { actionName: 'increment' } }));
    assert.notEqual(time().props.accessibilityValue.text, first);
    await act(() => time().props.onAccessibilityAction({ nativeEvent: { actionName: 'decrement' } }));
    assert.equal(time().props.accessibilityValue.text, first);
    // Hold − or + to move faster (tests/frontend/plans.test.cjs has IconButton's timing).
    for (const label of ['15 minutes earlier', '15 minutes later']) {
      assert.equal(tree.root.findAllByType('IconButton').find((node) => node.props.label === label).props.repeat, true, label);
    }
    // Today and Tomorrow buzz like every other chip.
    haptics.length = 0;
    await act(() => chip(tree, 'Tomorrow').props.onPress());
    await act(() => chip(tree, 'Today').props.onPress());
    assert.deepEqual(haptics, ['selection', 'selection']);
  } finally { await unmount(tree); }
});

test('the invite screen: "Sent to 1 of 2 friends" when the server left someone out; a "no" shows the reason and keeps the same id', async () => {
  let fail = false;
  const sends = [];
  const lib = pullUpLib({}, {
    inviteToPlan: async (me, invite) => {
      sends.push(invite.id);
      if (fail) throw new Error("You've sent a lot of pull ups today – try again tomorrow.");
      return 1;
    },
  });
  const { screen, routes } = newScreen({ lib });
  const tree = await renderScreen(screen);
  try {
    await act(async () => {});
    await act(() => boxes(tree)[1].props.onPress()); // Ann
    await act(() => field(tree, PLAN).props.onChangeText('Hi'));
    await act(() => field(tree, WHERE).props.onChangeText('Park'));
    fail = true;
    await act(() => button(tree, 'Send to 2 friends').props.onPress());
    assert.deepEqual(screen.calls.alerts, [['Plan not sent', "You've sent a lot of pull ups today – try again tomorrow."]]);
    assert.deepEqual(routes, []);
    fail = false;
    await act(() => button(tree, 'Send to 2 friends').props.onPress());
    assert.deepEqual(screen.calls.toasts, [['📍 Sent to 1 of 2 friends']]);
    assert.deepEqual(sends, ['qa-pull-up', 'qa-pull-up'], 'the same id for every try');
  } finally { await unmount(tree); }
});

test('the invite screen: after a lost answer nothing can be changed until a try gets a clear answer, so a retry sends the same pull up', async () => {
  const tries = [];
  const answers = [
    () => { throw Object.assign(new Error("Can't reach the internet – check your connection."), { maybeSent: true }); },
    () => { throw new Error("You've sent a lot of pull ups today – try again tomorrow."); },
    () => 2,
  ];
  const lib = pullUpLib({}, { inviteToPlan: async (me, invite) => { tries.push(plain({ ...invite, startsAt: undefined })); return answers[tries.length - 1](); } });
  const { screen, routes } = newScreen({ lib });
  const tree = await renderScreen(screen);
  try {
    await act(async () => {});
    await act(() => boxes(tree)[1].props.onPress()); // Ann
    await act(() => field(tree, PLAN).props.onChangeText('Movie night'));
    await act(() => field(tree, WHERE).props.onChangeText('My place'));
    await act(() => button(tree, 'Send to 2 friends').props.onPress());
    // It may have gone through, so the alert never says "not sent" (someone who believed it might send a second one).
    assert.deepEqual(screen.calls.alerts.at(-1), ['Not sure it went through 📶', "Your signal dropped. Tap Send again to check – it won't be sent twice."]);
    // Locked (and faded): the words, the plan picks, the time and the friends.
    const line = "📶 Not sure it went through – tap Send to check. It won't send twice.";
    assert.ok(textOf(tree.toJSON()).includes(line));
    assert.equal(field(tree, PLAN).props.editable, false);
    assert.equal(field(tree, WHERE).props.editable, false);
    assert.equal(chip(tree, '🎉 Party').props.disabled, true);
    assert.equal(chip(tree, 'Now').props.disabled, true);
    assert.ok(boxes(tree).every((row) => row.props.disabled === true));
    const styles = screen.getBinding('styles');
    const faded = (node) => [node.props.style].flat(Infinity).includes(styles.locked);
    assert.ok(boxes(tree).every(faded), 'the friend rows look locked');
    const form = tree.root.findAll((node) => node.type === 'View' && faded(node));
    assert.equal(form.length, 1, 'the form looks locked');
    assert.equal(form[0].props.pointerEvents, 'none', 'and nothing in it reacts to a tap');
    await act(() => boxes(tree)[2].props.onPress()); // Cara: can't be ticked now
    assert.ok(button(tree, 'Send to 2 friends'));
    // The second try gets a clear "no": it wasn't sent, so it can be changed again.
    await act(() => button(tree, 'Send to 2 friends').props.onPress());
    assert.deepEqual(tries[1], tries[0], 'exactly the same pull up');
    assert.deepEqual(screen.calls.alerts.at(-1), ['Plan not sent', "You've sent a lot of pull ups today – try again tomorrow."]);
    assert.ok(!textOf(tree.toJSON()).includes(line));
    assert.equal(field(tree, PLAN).props.editable, true);
    assert.ok(boxes(tree).every((row) => row.props.disabled === false));
    assert.ok(!boxes(tree).some(faded));
    await act(() => button(tree, 'Send to 2 friends').props.onPress());
    assert.deepEqual(routes, [['replace', '/pull-up/qa-pull-up']]);
  } finally { await unmount(tree); }
});

// The invite screen's clock (the screen reads `new Date()`), and the clock of the time helpers it uses: set to `at` (ms),
// so a test can move it on. `contexts` are what loadScreen gave back (each runs in its own sandbox).
function setClock(contexts, at) {
  for (const context of contexts) {
    context.getBinding(`(() => {
      if (!globalThis.qaRealDate) {
        const Real = Date;
        globalThis.qaRealDate = Real;
        globalThis.Date = class extends Real {
          constructor(...args) { if (args.length) super(...args); else super(globalThis.qaNow ?? Real.now()); }
          static now() { return globalThis.qaNow ?? Real.now(); }
        };
      }
      globalThis.qaNow = ${at};
    })()`);
  }
}
// The real time helpers in a sandbox of their own (so their clock can be set too), and a stand-in Pull up whose
// `redraw()` makes the screen draw again (like the live updates and the clock do on a phone).
function clockedLib(extra = {}) {
  const helpers = loadScreen('src/lib/pullUp.ts', {
    'expo-crypto': { randomUUID: () => 'uuid' },
    './drop': { localDay: (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` },
    './errors': { isClearRefusal: () => true },
    './notifications': { onNotificationArrived: () => () => {} },
    './safety': { reportContent: async () => {} },
    './supabase': { supabase: {} },
  });
  const listeners = new Set();
  let view = { available: true, checked: true, list: [], waiting: 0, callingOff: [] };
  const lib = pullUpLib({}, {
    ...Object.fromEntries(HELPERS.map((name) => [name, helpers.exports[name]])),
    usePullUps: () => React.useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => view),
    ...extra,
  });
  lib.redraw = () => { view = { ...view }; listeners.forEach((l) => l()); };
  return { lib, helpers };
}
const at = (day, hours, minutes = 0) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), hours, minutes).getTime();

// After a lost answer everything is locked, so the picked time can't be changed. If that time then goes by, Send must
// still ask the server (it answers "already sent" for the same id, or a clear "that time has passed", which unlocks
// the screen) – otherwise nothing on the screen works any more.
test('the invite screen: after a lost answer, Send still asks the server once the picked time has gone by; a clear "no" unlocks it', async () => {
  const tries = [];
  const answers = [
    () => { throw Object.assign(new Error("Can't reach the internet – check your connection."), { maybeSent: true }); },
    () => { throw new Error('That time has already passed – pick a new time.'); },
  ];
  const { lib, helpers } = clockedLib({ inviteToPlan: async (me, invite) => { tries.push(plain(invite)); return answers[tries.length - 1](); } });
  const { screen } = newScreen({ lib });
  const today = new Date();
  setClock([screen, helpers], at(today, 12));
  const tree = await renderScreen(screen);
  const red = () => tree.root.findAll((node) => node.type === 'Text' && [node.props.style].flat(Infinity).includes(screen.getBinding('styles').passed)).length > 0;
  const stepper = (label) => tree.root.findAllByType('IconButton').find((node) => node.props.label === label);
  try {
    await act(async () => {});
    await act(() => field(tree, PLAN).props.onChangeText('Movie night'));
    await act(() => field(tree, WHERE).props.onChangeText('My place'));
    await act(() => chip(tree, 'Pick a time').props.onPress());
    await act(() => chip(tree, 'Today').props.onPress());
    // Step back until the time has passed, then one step on: 12:00 PM today, fine at 12:00 PM.
    for (let n = 0; n < 192 && !red(); n++) await act(() => stepper('15 minutes earlier').props.onPress());
    await act(() => stepper('15 minutes later').props.onPress());
    assert.equal(red(), false);
    await act(() => button(tree, 'Send to 1 friend').props.onPress());
    assert.equal(tries.length, 1);
    assert.equal(Date.parse(tries[0].startsAt), at(today, 12));
    // Locked: the −/+ buttons too (no bounce or buzz).
    assert.equal(stepper('15 minutes earlier').props.disabled, true);
    assert.equal(stepper('15 minutes later').props.disabled, true);
    // Half an hour later 12:00 PM has gone by. Send still works, and nothing asks for a time that can't be changed.
    setClock([screen, helpers], at(today, 12, 30));
    await act(() => lib.redraw());
    assert.equal(red(), false);
    assert.equal(button(tree, 'Send to 1 friend').props.disabled, false);
    await act(() => button(tree, 'Send to 1 friend').props.onPress());
    assert.equal(tries.length, 2);
    assert.deepEqual(tries[1], tries[0], 'the same pull up, the same id');
    // It wasn't saved: the server says why, the time can be changed again, and Send waits for a good one.
    assert.deepEqual(screen.calls.alerts.at(-1), ['Plan not sent', 'That time has already passed – pick a new time.']);
    assert.equal(stepper('15 minutes later').props.disabled, false);
    assert.equal(red(), true);
    assert.equal(button(tree, 'Send to 1 friend').props.disabled, true);
  } finally { await unmount(tree); }
});

// "Pick a time" opened at 11:40 PM starts on Tomorrow 1:00 AM. Sent at 12:02 AM it must still be that 1:00 AM (now
// "today", in about an hour) – never 1:00 AM the next night, which the screen would still call "tomorrow".
test('the invite screen: a "Pick a time" made before midnight still sends that time after midnight (Today/Tomorrow follow the real day)', async () => {
  const { lib, helpers } = clockedLib();
  const { screen } = newScreen({ lib });
  const day = new Date();
  setClock([screen, helpers], at(day, 23, 40));
  const tree = await renderScreen(screen);
  try {
    await act(async () => {});
    await act(() => field(tree, PLAN).props.onChangeText('Late snack'));
    await act(() => field(tree, WHERE).props.onChangeText('The diner'));
    await act(() => chip(tree, 'Pick a time').props.onPress());
    assert.equal(chip(tree, 'Tomorrow').props.accessibilityState.selected, true);
    assert.ok(textOf(tree.toJSON()).includes('Starts tomorrow at'), textOf(tree.toJSON()));
    const oneAm = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1, 1, 0).getTime();
    // 22 minutes later it's the next day.
    setClock([screen, helpers], oneAm - 58 * 60_000);
    await act(() => lib.redraw());
    assert.equal(chip(tree, 'Today').props.accessibilityState.selected, true, 'it is today now');
    assert.ok(textOf(tree.toJSON()).includes('Starts today at'), textOf(tree.toJSON()));
    await act(() => button(tree, 'Send to 1 friend').props.onPress());
    assert.equal(lib.calls.send[0][1].startsAt.getTime(), oneAm, 'the 1:00 AM that was picked, about an hour away');
    // A change after midnight counts from the new day: + gives 1:15 AM today.
    await act(() => tree.root.findAllByType('IconButton').find((node) => node.props.label === '15 minutes later').props.onPress());
    assert.equal(chip(tree, 'Today').props.accessibilityState.selected, true);
    await act(() => button(tree, 'Send to 1 friend').props.onPress());
    assert.equal(lib.calls.send[1][1].startsAt.getTime(), oneAm + 15 * 60_000);
  } finally { await unmount(tree); }
});

// With weak signal (when people are out, and want to pull up), loading the friends can fail. That must never say "No
// friends yet – add some friends first"; the list this phone already has shows straight away instead.
test('the invite screen: the friends this phone already has show at once; a failed load never says "No friends yet" and offers Try again', async () => {
  // The list from earlier shows straight away (the ones picked first), while the fresh one is still loading.
  let { screen } = newScreen({ cached: ['ann', 'bob', 'cara'].map(person), fetchFriends: () => new Promise(() => {}) });
  let tree = await renderScreen(screen);
  try {
    assert.deepEqual(rowsOf(tree), [['BOB', true], ['ANN', false], ['CARA', false]]);
    assert.equal(tree.root.findAllByType('ActivityIndicator').length, 0);
  } finally { await unmount(tree); }

  // No list from earlier and no signal: it says so, and Try again loads again.
  let calls = 0;
  ({ screen } = newScreen({ fetchFriends: async () => { calls += 1; if (calls === 1) throw new Error('Network request failed'); return ['ann', 'bob'].map(person); } }));
  tree = await renderScreen(screen);
  try {
    await act(async () => {});
    const empty = tree.root.findByType('EmptyState');
    assert.deepEqual([empty.props.emoji, empty.props.title, empty.props.message], ['📶', "Couldn't load your friends", 'Check your connection and try again.']);
    assert.ok(!textOf(tree.toJSON()).includes('No friends yet'));
    await act(() => button(tree, 'Try again').props.onPress());
    await act(async () => {});
    assert.equal(calls, 2);
    assert.deepEqual(rowsOf(tree), [['BOB', true], ['ANN', false]]);
  } finally { await unmount(tree); }

  // A failed load with a list from earlier keeps that list (and the friends picked stay picked).
  ({ screen } = newScreen({ cached: ['ann', 'bob'].map(person), fetchFriends: async () => { throw new Error('Network request failed'); } }));
  tree = await renderScreen(screen);
  try {
    await act(async () => {});
    assert.deepEqual(rowsOf(tree), [['BOB', true], ['ANN', false]]);
    assert.equal(tree.root.findAllByType('EmptyState').length, 0);
    assert.ok(button(tree, 'Send to 2 friends'), 'zed (from the map) stays picked until a load says who your friends are');
  } finally { await unmount(tree); }
});

test('the invite screen: picked chips use the theme\'s colour for words on the accent (dark on the gold and blue themes)', async () => {
  const { screen } = newScreen({ theme: namedTheme });
  const tree = await renderScreen(screen);
  try {
    await act(async () => {});
    const words = flat(chip(tree, 'In 1 hour').findAllByType('Text')[0].props.style);
    assert.equal(words.color, 'onAccent');
    assert.equal(screen.getBinding('styles').chipTextOn.color, 'onAccent');
  } finally { await unmount(tree); }
});

test('the invite screen: at most 12 friends; no friends, or no Pull up on the server, says so', async () => {
  const many = Array.from({ length: 13 }, (_, n) => person(`f${String(n).padStart(2, '0')}`));
  const { screen } = newScreen({ params: {}, friends: many });
  let tree = await renderScreen(screen);
  try {
    await act(async () => {});
    // 13 friends, nobody down or on the map: only "See all friends (13)" until it's opened.
    assert.deepEqual(rowsOf(tree), []);
    await act(() => button(tree, 'See all friends (13)').props.onPress());
    for (const row of boxes(tree)) await act(() => row.props.onPress());
    assert.equal(rowsOf(tree).filter(([, on]) => on).length, 12);
    assert.deepEqual(screen.calls.alerts, [["That's a lot of people", 'You can invite up to 12 friends at a time.']]);
  } finally { await unmount(tree); }

  const empty = newScreen({ friends: [] });
  tree = await renderScreen(empty.screen);
  await act(async () => {});
  assert.equal(tree.root.findByType('EmptyState').props.title, 'No friends yet');
  assert.equal(tree.root.findAllByType('Button').filter((b) => /Send|Pick some/.test(b.props.title)).length, 0);
  await unmount(tree);

  const hidden = newScreen({ lib: pullUpLib(HIDDEN) });
  tree = await renderScreen(hidden.screen);
  await act(async () => {});
  assert.equal(tree.root.findByType('EmptyState').props.title, "Pull up isn't here yet");
  await unmount(tree);
});

test('the invite screen: friends who are down now say so', async () => {
  const down = {
    useDownNow: () => ({ available: true, checked: true, mine: null, friends: new Map([['cara', '2026-11-27T19:00:00Z']]) }),
    downLabel: () => '🟢 Down now · 45m left',
  };
  const { screen } = newScreen({ down });
  const tree = await renderScreen(screen);
  try {
    await act(async () => {});
    const cara = boxes(tree).find((row) => textOf(row).startsWith('CARA'));
    assert.ok(textOf(cara).includes('🟢 Down now · 45m left'));
  } finally { await unmount(tree); }
});

// The order things are drawn in, top to bottom (the screen's own boxes and rows).
const drawnOrder = (tree, wanted) => tree.root.findAll((node) => typeof node.type === 'string' && wanted(node)).map((node) => node);

test('the invite screen: one "What\'s the plan?" – the box first, and the quick picks as small chips right under it that fill the box', async () => {
  const { screen } = newScreen();
  const tree = await renderScreen(screen);
  try {
    await act(async () => {});
    // No separate "Note" box any more, and no second "What's the plan?" heading.
    assert.deepEqual(tree.root.findAllByType('TextField').map((node) => node.props.label), [PLAN, WHERE]);
    assert.equal(tree.root.findAll((node) => node.type === 'Text' && textOf(node) === PLAN).length, 0);
    assert.equal(field(tree, PLAN).props.accessibilityLabel, PLAN);
    assert.equal(field(tree, PLAN).props.placeholder, 'Movie night at mine 🍿');
    // In one group: the box, then the four chips, then Where.
    const order = drawnOrder(tree, (node) => node.type === 'TextField' || (node.type === 'Pressable' && /^(🎉|🛋️|📍|🍕) /.test(textOf(node)))).map((node) => node.props.label ?? textOf(node));
    assert.deepEqual(order, [PLAN, '🎉 Party', '🛋️ Chill at mine', '📍 Meet up', '🍕 Food', WHERE]);
    const group = tree.root.findAll((node) => node.type === 'View' && node.findAllByType('TextField').length === 1 && node.findAllByType('TextField')[0].props.label === PLAN && textOf(node).includes('🍕 Food'));
    assert.ok(group.length > 0, 'the box and its chips sit together');
    // Small chips (smaller than the When chips), easy to hit, that say what they do.
    const styles = screen.getBinding('styles');
    const party = chip(tree, '🎉 Party');
    assert.ok([party.props.style].flat(Infinity).includes(styles.chipSmall));
    // Two by two, so none is left alone on a line.
    assert.equal(styles.chipSmall.width, '48%');
    assert.ok(![chip(tree, 'In 1 hour').props.style].flat(Infinity).includes(styles.chipSmall));
    assert.equal(party.props.hitSlop, 4);
    assert.equal(party.props.accessibilityHint, 'Fills in the plan');
    // A chip fills the box (and buzzes); the box still has its 100-letter limit and its own red line.
    await act(() => party.props.onPress());
    assert.equal(field(tree, PLAN).props.value, '🎉 Party');
    assert.equal(field(tree, PLAN).props.maxLength, 100);
    assert.ok(textOf(tree.toJSON()).includes('Only the friends you invite see this. It shows in their plans for today.'));
  } finally { await unmount(tree); }
});

// 12 friends (a–l by name). Bob was picked on the map; Cara and Dan are down now (Bob too); Eve, Bob, Fay, Gus, Hal
// and Ivy share their spot on the map (most recent first).
const TWELVE = ['ann', 'bob', 'cara', 'dan', 'eve', 'fay', 'gus', 'hal', 'ivy', 'jo', 'kim', 'lou'].map(person);
const downFor = (ids) => ({
  useDownNow: () => ({ available: true, checked: true, mine: null, friends: new Map(ids.map((id) => [id, '2026-11-27T19:00:00Z'])) }),
  downLabel: () => '🟢 Down now · 45m left',
});
const twelveScreen = (extra = {}) => newScreen({
  params: { friends: 'bob' },
  friends: TWELVE,
  down: downFor(['cara', 'dan', 'bob']),
  onMap: () => ['eve', 'bob', 'fay', 'gus', 'hal', 'ivy', ALICE].map(spot),
  ...extra,
});
const searchBox = (tree) => tree.root.findAll((node) => node.type === 'TextInput' && node.props.accessibilityLabel === 'Search friends')[0];
// The line over Send that names who's invited (none with nobody picked). (Not the "📍 Meet up" quick pick.)
const invitingLines = (tree) => tree.root.findAll((node) => node.type === 'Text' && /^📍 /.test(textOf(node)) && textOf(node) !== '📍 Meet up');
const invitingLine = (tree) => (invitingLines(tree)[0] ? textOf(invitingLines(tree)[0]) : null);

test('the invite screen: the line over Send names who\'s invited ("Bob", "Bob and Eve", "Bob and 2 more")', async () => {
  const { screen } = twelveScreen();
  const tree = await renderScreen(screen);
  try {
    await act(async () => {});
    assert.equal(invitingLine(tree), '📍 BOB');
    await act(() => boxes(tree)[3].props.onPress()); // Eve
    assert.equal(invitingLine(tree), '📍 BOB and EVE');
    await act(() => boxes(tree)[1].props.onPress()); // Cara: in the order they're listed
    assert.equal(invitingLine(tree), '📍 BOB and 2 more');
    assert.ok(button(tree, 'Send to 3 friends'));
    // Two lines at most, even with long names.
    assert.equal(invitingLines(tree)[0].props.numberOfLines, 2);
    // Nobody picked: no line, and Send says to pick some friends.
    for (const index of [0, 1, 3]) await act(() => boxes(tree)[index].props.onPress());
    assert.equal(invitingLine(tree), null);
    assert.ok(button(tree, 'Pick some friends'));
  } finally { await unmount(tree); }
});

test('the invite screen: tapping the search box moves it up to the top of the list, clear of the keyboard', async () => {
  const { screen } = twelveScreen();
  const scrolled = [];
  let tree;
  await renderer.act(async () => {
    tree = renderer.create(React.createElement(screen.Component), {
      createNodeMock: (element) => ({ focus() {}, scrollToOffset() {}, scrollToIndex: (where) => scrolled.push([element.type, plain(where)]) }),
    });
  });
  try {
    await act(async () => {});
    await act(() => button(tree, 'See all friends (12)').props.onPress());
    const list = tree.root.findByType('FlatList');
    assert.equal(typeof list.props.onScrollToIndexFailed, 'function', 'never an error if it can\'t');
    const timers = screen.calls.timers.length;
    await act(() => searchBox(tree).props.onFocus());
    // A moment later (once the keyboard is up): the search box (after the 1 friend listed first) goes to the top.
    assert.equal(screen.calls.timers.length, timers + 1);
    await act(() => screen.calls.timers.at(-1)());
    assert.deepEqual(scrolled, [['FlatList', { index: 1, viewPosition: 0, animated: true }]]);
    // On a narrow phone the box can shrink, so the ✕ stays inside it.
    assert.equal(screen.getBinding('styles').searchInput.minWidth, 0);
  } finally { await unmount(tree); }
});

test('the invite screen: picked friends first, then up to 5 suggestions (down now, then on the map – never a picked friend again), then "See all friends (12)"', async () => {
  const { screen, mapLoads } = twelveScreen();
  const tree = await renderScreen(screen);
  try {
    await act(async () => {});
    assert.deepEqual(rowsOf(tree), [['BOB', true], ['CARA', false], ['DAN', false], ['EVE', false], ['FAY', false], ['GUS', false]]);
    assert.ok(textOf(tree.toJSON()).includes("Who's invited · 1 picked"));
    const all = button(tree, 'See all friends (12)');
    assert.ok(all);
    assert.equal(all.props.variant, 'secondary');
    assert.equal(all.props.icon, 'chevron-down');
    // A small button in the middle, so Send stays the one big button.
    assert.equal(all.props.small, true);
    assert.equal(flat(all.props.style).alignSelf, 'center');
    // The button comes after the friends, and there's no search box yet.
    assert.equal(searchBox(tree), undefined);
    // Why each one is suggested.
    const lines = (name) => boxes(tree).find((row) => textOf(row.findAllByType('Text')[0]) === name).findAllByType('Text').map(textOf);
    assert.deepEqual(lines('CARA'), ['CARA', '@cara', '🟢 Down now · 45m left']);
    assert.deepEqual(lines('EVE'), ['EVE', '@eve', '🗺️ On the map']);
    // The friend map's own list, loaded once (no new server call).
    assert.equal(mapLoads.length, 1);
    // Ticking a suggestion keeps it where it is (nothing jumps), and no other friend comes in.
    await act(() => boxes(tree)[3].props.onPress()); // Eve
    assert.deepEqual(rowsOf(tree), [['BOB', true], ['CARA', false], ['DAN', false], ['EVE', true], ['FAY', false], ['GUS', false]]);
    assert.ok(button(tree, 'Send to 2 friends'));
    // Unticking the friend from the map keeps them listed first.
    await act(() => boxes(tree)[0].props.onPress());
    assert.deepEqual(rowsOf(tree).slice(0, 2), [['BOB', false], ['CARA', false]]);
  } finally { await unmount(tree); }

  // Nobody down and the map's list can't load (no signal): just the friend from the map and "See all".
  const quiet = twelveScreen({ down: downFor([]), onMap: () => { throw new Error('Network request failed'); } });
  const quietTree = await renderScreen(quiet.screen);
  try {
    await act(async () => {});
    assert.deepEqual(rowsOf(quietTree), [['BOB', true]]);
    assert.ok(button(quietTree, 'See all friends (12)'));
  } finally { await unmount(quietTree); }
});

test('the invite screen: "See all" opens everyone with a search box (name or @username); picked friends always stay; "Show fewer" folds it again', async () => {
  const { screen } = twelveScreen();
  const tree = await renderScreen(screen);
  try {
    await act(async () => {});
    await act(() => button(tree, 'See all friends (12)').props.onPress());
    // Everyone: the picked friend, the search box, the suggestions as before, then the rest by name.
    assert.deepEqual(rowsOf(tree).map(([name]) => name), ['BOB', 'CARA', 'DAN', 'EVE', 'FAY', 'GUS', 'HAL', 'IVY', 'ANN', 'JO', 'KIM', 'LOU']);
    const box = searchBox(tree);
    assert.ok(box);
    assert.equal(box.props.placeholder, 'Search by name or @username');
    assert.equal(box.props.autoCapitalize, 'none');
    assert.equal(box.props.autoCorrect, false);
    const kinds = drawnOrder(tree, (node) => (node.type === 'Pressable' && node.props.accessibilityRole === 'checkbox') || (node.type === 'TextInput' && node.props.accessibilityLabel === 'Search friends'));
    assert.equal(kinds[1].type, 'TextInput', 'the search box sits right under the picked friends');
    const fewer = button(tree, 'Show fewer');
    assert.equal(fewer.props.icon, 'chevron-up');
    assert.equal(button(tree, /^See all/), undefined);

    // Search by name, by @username, in any letters. Picked friends stay, whatever you type.
    await act(() => searchBox(tree).props.onChangeText('KI'));
    assert.deepEqual(rowsOf(tree), [['BOB', true], ['KIM', false]]);
    await act(() => searchBox(tree).props.onChangeText('@lo'));
    assert.deepEqual(rowsOf(tree), [['BOB', true], ['LOU', false]]);
    await act(() => boxes(tree)[1].props.onPress()); // Lou
    await act(() => searchBox(tree).props.onChangeText('zz'));
    assert.deepEqual(rowsOf(tree), [['BOB', true], ['LOU', true]]);
    assert.ok(textOf(tree.toJSON()).includes('No friends match "zz"'));
    // The ✕ clears it.
    const clear = tree.root.findAll((node) => node.type === 'Pressable' && node.props.accessibilityLabel === 'Clear search')[0];
    await act(() => clear.props.onPress());
    assert.equal(searchBox(tree).props.value, '');
    assert.equal(rowsOf(tree).length, 12);
    await act(() => searchBox(tree).props.onChangeText('a'));

    // Show fewer: the search is cleared, and everyone picked by then is listed first.
    await act(() => button(tree, 'Show fewer').props.onPress());
    assert.equal(searchBox(tree), undefined);
    assert.deepEqual(rowsOf(tree), [['BOB', true], ['LOU', true], ['CARA', false], ['DAN', false], ['EVE', false], ['FAY', false], ['GUS', false]]);
    assert.ok(button(tree, 'See all friends (12)'));
    // Opened again, the search starts empty.
    await act(() => button(tree, 'See all friends (12)').props.onPress());
    assert.equal(searchBox(tree).props.value, '');
  } finally { await unmount(tree); }
});

test('the invite screen: with 6 friends or fewer they are all listed (no "See all", no search); 7 get the button', async () => {
  const six = ['ann', 'bob', 'cara', 'dan', 'eve', 'fay'].map(person);
  let { screen } = newScreen({ params: { friends: 'eve' }, friends: six, down: downFor(['dan']), onMap: () => [spot('cara')] });
  let tree = await renderScreen(screen);
  try {
    await act(async () => {});
    // The picked one first, then the suggestions, then the rest.
    assert.deepEqual(rowsOf(tree), [['EVE', true], ['DAN', false], ['CARA', false], ['ANN', false], ['BOB', false], ['FAY', false]]);
    assert.equal(button(tree, /^See all|^Show fewer/), undefined);
    assert.equal(searchBox(tree), undefined);
  } finally { await unmount(tree); }

  // Just one friend.
  ({ screen } = newScreen({ params: {}, friends: [person('ann')] }));
  tree = await renderScreen(screen);
  try {
    await act(async () => {});
    assert.deepEqual(rowsOf(tree), [['ANN', false]]);
    assert.equal(button(tree, /^See all/), undefined);
    assert.ok(button(tree, 'Pick some friends'));
  } finally { await unmount(tree); }

  ({ screen } = newScreen({ params: {}, friends: [...six, person('gus')] }));
  tree = await renderScreen(screen);
  try {
    await act(async () => {});
    assert.ok(button(tree, 'See all friends (7)'));
  } finally { await unmount(tree); }

  // 7 friends, 5 of them suggested: "See all" would only add 2 more, so everyone is simply listed.
  const seven = [...six, person('gus')];
  const busy = { down: downFor(['ann', 'bob', 'cara']), onMap: () => ['dan', 'eve'].map(spot) };
  ({ screen } = newScreen({ params: {}, friends: seven, ...busy }));
  tree = await renderScreen(screen);
  try {
    await act(async () => {});
    assert.deepEqual(rowsOf(tree).map(([name]) => name), ['ANN', 'BOB', 'CARA', 'DAN', 'EVE', 'FAY', 'GUS']);
    assert.equal(button(tree, /^See all|^Show fewer/), undefined);
    assert.equal(searchBox(tree), undefined);
    // Ticking someone never brings the button back.
    await act(() => boxes(tree)[6].props.onPress());
    assert.equal(button(tree, /^See all/), undefined);
  } finally { await unmount(tree); }
  // 8 friends, 5 suggested: 3 more behind "See all" – worth the button.
  ({ screen } = newScreen({ params: {}, friends: [...seven, person('hal')], ...busy }));
  tree = await renderScreen(screen);
  try {
    await act(async () => {});
    assert.equal(rowsOf(tree).length, 5);
    assert.ok(button(tree, 'See all friends (8)'));
  } finally { await unmount(tree); }
});

test('the invite screen: 3 friends picked on the map out of 42 are first, with "3 picked" and "See all friends (42)"', async () => {
  const many = Array.from({ length: 42 }, (_, n) => person(`f${String(n).padStart(2, '0')}`));
  const { screen } = newScreen({ params: { friends: 'f30,f05,f17' }, friends: many, onMap: () => ['f30', 'f05', 'f17'].map(spot) });
  const tree = await renderScreen(screen);
  try {
    await act(async () => {});
    // In the order they were picked on the map, and the friends on the map aren't suggested again.
    assert.deepEqual(rowsOf(tree), [['F30', true], ['F05', true], ['F17', true]]);
    assert.ok(textOf(tree.toJSON()).includes("Who's invited · 3 picked"));
    assert.ok(button(tree, 'See all friends (42)'));
    assert.ok(button(tree, 'Send to 3 friends'));
    // Over Send, who's invited – so it's clear on a small phone too, where the friends are further down.
    assert.equal(invitingLine(tree), '📍 F30 and 2 more');
    await act(() => button(tree, 'See all friends (42)').props.onPress());
    assert.equal(rowsOf(tree).length, 42);
    assert.deepEqual(rowsOf(tree).slice(0, 4).map(([name]) => name), ['F30', 'F05', 'F17', 'F00']);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// A pull up's own screen
// ---------------------------------------------------------------------------

function detailScreen(lib, { canGoBack = true, ago = '5m' } = {}) {
  const routes = [];
  const sheets = [];
  const toasts = [];
  const safety = [];
  const overlays = { useOverlays: () => ({ showToast: (message) => toasts.push(message), showOptions: (request) => sheets.push(request) }) };
  const router = routesRecorder(routes, { canGoBack: () => canGoBack });
  const components = loadScreen('src/components/PullUp.tsx', { 'expo-router': { router }, '@/components/Overlays': overlays, '@/lib/pullUp': lib });
  const screen = loadScreen('src/app/(app)/pull-up/[id].tsx', {
    'expo-router': { router, useLocalSearchParams: () => ({ id: 'p1' }), useFocusEffect: (callback) => React.useEffect(callback, [callback]) },
    '@/components/Overlays': overlays,
    '@/components/PullUp': components.exports,
    '@/components/ScreenHeader': { ScreenHeader: host('ScreenHeader'), RoundIconButton: host('RoundIconButton') },
    '@/lib/pullUp': lib,
    '@/lib/time': { timeAgo: () => ago },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ report: (params) => safety.push(['report', params.user.id, params.contentType, params.send]), confirmBlock: (user) => safety.push(['block', user.id]) }) },
  });
  return { screen, components, routes, sheets, toasts, safety };
}

test('a pull up\'s screen: "just now" for an answer under a minute old; the note about names only when some are hidden', async () => {
  const mine = pullUpRow({ sender: ALICE, invitees: [invitee('bob', 'going')] });
  let tree = await renderScreen(detailScreen(pullUpLib({ list: [mine] }), { ago: 'now' }).screen);
  try {
    assert.ok(textOf(tree.toJSON()).includes('just now'));
    assert.ok(!textOf(tree.toJSON()).includes('now ago'));
  } finally { await unmount(tree); }
  // Invited, and every name is shown (you're friends with everyone on it): nothing to explain.
  const everyone = pullUpRow({ invitees: [invitee(ALICE), invitee('bob', 'going')], invited: 2, going: 1 });
  tree = await renderScreen(detailScreen(pullUpLib({ list: [everyone] })).screen);
  try {
    assert.ok(!textOf(tree.toJSON()).includes('You only see the names'));
    assert.ok(!textOf(tree.toJSON()).includes('more'));
  } finally { await unmount(tree); }
});

test('a pull up you\'re invited to: the note, place and time, the answer buttons, and names only of your friends', async () => {
  // Sam invited Alice, Bob and two others. Alice is friends with nobody else on it: they see themselves, and totals.
  const pullUp = pullUpRow({ invitees: [invitee(ALICE)], invited: 4, going: 2, cant: 0 });
  const lib = pullUpLib({ list: [pullUp], waiting: 1 });
  const { screen, components, toasts } = detailScreen(lib);
  const tree = await renderScreen(screen);
  try {
    const text = textOf(tree.toJSON());
    for (const part of ['SAM invited you', '🎉 Party', '📍 My place', 'In (2)', '+ 2 more', "Haven't answered (2)", 'You', '+ 1 more',
      'You only see the names of people who are your friends.']) assert.ok(text.includes(part), part);
    assert.match(text, /🕘 (Today|Tomorrow) at .* · in [12]h/);
    assert.deepEqual(lib.calls.listen, [ALICE], 'live while open');
    assert.ok(button(tree, "I'm in") && button(tree, "Can't"));
    // Screen readers hear "2 more people" / "1 more person", not the 👤 emoji's name.
    const more = tree.root.findAll((node) => node.type === 'View' && node.props.accessible === true && /more/.test(node.props.accessibilityLabel ?? ''));
    assert.deepEqual(more.map((node) => node.props.accessibilityLabel), ['2 more people', '1 more person']);
    await act(() => button(tree, "I'm in").props.onPress());
    assert.deepEqual(lib.calls.answer, [[ALICE, 'p1', true]]);
    assert.deepEqual(toasts, ["🙌 You're in! SAM will see it."]);
    await act(() => button(tree, "Can't").props.onPress());
    assert.deepEqual(toasts.at(-1), '👍 Got it – SAM will see you can\'t.');
    assert.deepEqual(components.calls.alerts, []);
  } finally { await unmount(tree); }
  assert.equal(lib.calls.stops, 1);
});

test('a pull up you\'re invited to: your answer is filled in with a ✓; a "no" says "Could not answer"', async () => {
  const pullUp = pullUpRow({ invitees: [invitee(ALICE, 'going')] });
  const lib = pullUpLib({ list: [pullUp] }, { answerPullUp: async () => { throw new Error('This pull up has ended or was called off.'); } });
  const { screen, components } = detailScreen(lib);
  const tree = await renderScreen(screen);
  try {
    const going = button(tree, "✓ I'm in");
    assert.equal(going.props.variant, 'primary');
    assert.equal(button(tree, "Can't").props.variant, 'secondary');
    // The one you picked is the gradient; the other is an outlined pill (a card-coloured button on the card would be
    // just words). No icon on either – a filled ✓ icon looked as if it was already picked.
    const styles = components.getBinding('styles');
    const styleOf = (title) => [button(tree, title).props.style].flat(Infinity);
    assert.ok(!styleOf("✓ I'm in").includes(styles.answerIdle));
    assert.ok(styleOf("Can't").includes(styles.answerIdle));
    assert.equal(styles.answerIdle.borderWidth, 1.5);
    assert.deepEqual([button(tree, "✓ I'm in").props.icon, button(tree, "Can't").props.icon], [undefined, undefined]);
    // Tapping the answer you already gave asks nothing.
    await act(() => going.props.onPress());
    assert.deepEqual(components.calls.alerts, []);
    await act(() => button(tree, "Can't").props.onPress());
    // The server's words say "pull up"; here they say "plan".
    assert.deepEqual(components.calls.alerts, [['Could not answer', 'This plan is over or was called off.']]);
  } finally { await unmount(tree); }
});

test('your own pull up: everyone\'s names and answers in three lists, no answer buttons; ⋯ → Call it off', async () => {
  const pullUp = pullUpRow({ sender: ALICE, invitees: [invitee('bob', 'going'), invitee('cara', 'cant'), invitee('dan')] });
  const lib = pullUpLib({ list: [pullUp] });
  const { screen, routes, sheets, toasts } = detailScreen(lib);
  const tree = await renderScreen(screen);
  try {
    const text = textOf(tree.toJSON());
    for (const part of ['Your plan', 'In (1)', 'BOB', "Can't (1)", 'CARA', "Haven't answered (1)", 'DAN']) assert.ok(text.includes(part), part);
    assert.ok(!text.includes('more'), 'the sender sees everyone');
    assert.ok(!text.includes('You only see the names'), 'only for invited friends');
    assert.equal(tree.root.findAllByType('Button').filter((b) => /I'm in|Can't/.test(b.props.title)).length, 0);
    // When they answered: "5m ago" (a bare "5m" on a screen about a future time reads like "in 5 minutes").
    assert.ok(text.includes('5m ago'), 'when they answered');

    await act(() => tree.root.findByType('ScreenHeader').props.right.props.onPress());
    assert.deepEqual(plain(sheets.map((sheet) => sheet.options.map((o) => o.label))), [['❌ Call it off']]);
    await act(() => sheets[0].options[0].onPress());
    const [title, message, buttons] = screen.calls.alerts.at(-1);
    // Opened from the Plans tab too: "plan", never "pull up".
    assert.equal(title, 'Call off this plan?');
    assert.equal(message, "Everyone you invited stops seeing it. Friends who said they're in get a notification.");
    assert.deepEqual(plain(buttons.map((b) => b.text)), ['Keep it', 'Call it off']);
    await act(() => buttons[1].onPress());
    assert.deepEqual(lib.calls.cancel, [[ALICE, 'p1']]);
    assert.deepEqual(toasts, ['❌ Plan called off']);
    assert.deepEqual(routes, [['back']]);
  } finally { await unmount(tree); }
});

test('calling off from its own screen: the pull up stays on screen until it goes back (no "This pull up is over" flash)', async () => {
  const pullUp = pullUpRow({ sender: ALICE, invitees: [invitee('bob', 'going')] });
  const base = { available: true, checked: true, waiting: 0 };
  let view = { ...base, list: [pullUp], callingOff: [] };
  const listeners = new Set();
  const set = (next) => { view = { ...base, ...next }; listeners.forEach((listener) => listener()); };
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const lib = pullUpLib({}, {
    usePullUps: () => React.useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, () => view),
    // Like the real one: out of the list at once, then gone for good when the server says yes.
    cancelPullUp: async (me, id) => {
      lib.calls.cancel.push([me, id]);
      set({ list: [], callingOff: [pullUp] });
      await gate;
      set({ list: [], callingOff: [] });
    },
  });
  const { screen, routes, sheets, toasts } = detailScreen(lib);
  const tree = await renderScreen(screen);
  try {
    await act(() => tree.root.findByType('ScreenHeader').props.right.props.onPress());
    await act(() => sheets[0].options[0].onPress());
    let pending;
    await act(() => { pending = screen.calls.alerts.at(-1)[2][1].onPress(); });
    const showing = () => textOf(tree.toJSON()).includes('🎉 Party') && tree.root.findAllByType('EmptyState').length === 0
      && tree.root.findAllByType('ActivityIndicator').length === 0;
    assert.ok(showing(), 'still shown while calling off');
    await act(async () => { release(); await pending; });
    assert.ok(showing(), 'still shown while it goes back');
    assert.deepEqual(toasts, ['❌ Plan called off']);
    assert.deepEqual(routes, [['back']]);
    assert.deepEqual(lib.calls.refresh, [], 'it never looked for it as if it were gone');
  } finally { await unmount(tree); }
});

test('someone else\'s pull up: ⋯ has See profile, Report and Block', async () => {
  const lib = pullUpLib({ list: [pullUpRow({ invitees: [invitee(ALICE)] })] });
  const { screen, routes, sheets, safety } = detailScreen(lib);
  const tree = await renderScreen(screen);
  try {
    await act(() => tree.root.findByType('ScreenHeader').props.right.props.onPress());
    assert.deepEqual(plain(sheets[0].options.map((o) => o.label)), ['See profile', 'Report', 'Block']);
    for (const choice of sheets[0].options) await act(() => choice.onPress());
    assert.deepEqual(routes, [['push', '/profile/sam']]);
    assert.deepEqual(safety.map((entry) => entry.slice(0, 3)), [['report', 'sam', 'user'], ['block', 'sam']]);
    // The report goes through the pull up's own report (it keeps a copy of the note, place and time).
    const send = safety[0][3];
    assert.equal(typeof send, 'function');
    await act(() => send('spam'));
    assert.deepEqual(lib.calls.report, [[ALICE, 'p1', 'spam']]);
  } finally { await unmount(tree); }
});

test('Report: the shared report sheet uses the pull up\'s own report when given one, and the plain report otherwise', async () => {
  const sheets = [];
  const plainReports = [];
  const { exports, calls } = loadScreen('src/lib/useSafetyActions.ts', {
    'expo-router': { router: routesRecorder([], { canGoBack: () => true }) },
    '@/components/Overlays': { useOverlays: () => ({ showToast() {}, showOptions: (request) => sheets.push(request) }) },
    './auth': { useAuth: () => ({ userId: ALICE }) },
    './errors': { friendlyError: (error) => error.message },
    './safety': {
      REPORT_REASONS: [{ code: 'bullying', label: 'Bullying 😢' }],
      reportContent: async (params) => { plainReports.push(params); },
      blockUser: async () => {},
    },
  });
  let actions;
  function Probe() { actions = exports.useSafetyActions(); return null; }
  const tree = await renderElement(React.createElement(Probe));
  try {
    const sent = [];
    await act(() => actions.report({ user: { id: 'sam', username: 'sam' }, contentType: 'user', contentId: 'sam', send: async (reason) => { sent.push(reason); } }));
    await act(() => sheets.at(-1).options[0].onPress());
    assert.deepEqual(sent, ['bullying']);
    assert.deepEqual(plainReports, [], 'not saved twice');
    assert.equal(calls.alerts.at(-1)[0], 'Thanks for telling us 💛');
    await act(() => actions.report({ user: { id: 'sam', username: 'sam' }, contentType: 'user', contentId: 'sam' }));
    await act(() => sheets.at(-1).options[0].onPress());
    assert.deepEqual(plain(plainReports), [{ reporterUserId: ALICE, reportedUserId: 'sam', contentType: 'user', contentId: 'sam', reason: 'bullying' }]);
  } finally { await unmount(tree); }
});

test('a pull up that is gone: it asks the server once, then says it is over (or, with no signal, offers Try again)', async () => {
  const lib = pullUpLib({ list: [] });
  const { screen } = detailScreen(lib);
  let tree = await renderScreen(screen);
  try {
    await act(async () => {});
    assert.deepEqual(lib.calls.refresh, [[ALICE, true]]);
    assert.equal(tree.root.findByType('EmptyState').props.title, 'This plan is over');
    assert.equal(tree.root.findByType('EmptyState').props.message, 'It ended or was called off.');
  } finally { await unmount(tree); }

  const offline = pullUpLib({ list: [] }, { refreshPullUps: async (me, force) => { offline.calls.refresh.push([me, force]); return false; } });
  const second = detailScreen(offline);
  tree = await renderScreen(second.screen);
  try {
    await act(async () => {});
    assert.equal(tree.root.findByType('EmptyState').props.title, "Couldn't load this plan");
    await act(() => button(tree, 'Try again').props.onPress());
    await act(async () => {});
    assert.equal(offline.calls.refresh.length, 2);
  } finally { await unmount(tree); }

  const hidden = detailScreen(pullUpLib(HIDDEN));
  tree = await renderScreen(hidden.screen);
  assert.equal(tree.root.findByType('EmptyState').props.title, "Plans aren't here yet");
  await unmount(tree);
});

// ---------------------------------------------------------------------------
// The Inbox card, the Inbox, the Chat tab's number and Settings
// ---------------------------------------------------------------------------

test('the Inbox card: an invite has the answer buttons; your own says who answered; tapping opens the pull up', async () => {
  const routes = [];
  const lib = pullUpLib();
  const loaded = realComponents(lib, { routes });
  const { exports } = loaded;
  const exportsStyles = () => loaded.getBinding('styles');
  let tree = await renderElement(React.createElement(exports.PullUpCard, { pullUp: pullUpRow({ invitees: [invitee(ALICE)], invited: 3, going: 2 }), me: ALICE }));
  try {
    const text = textOf(tree.toJSON());
    for (const part of ['SAM invited you', '🎉 Party', '📍 My place', '2 in']) assert.ok(text.includes(part), part);
    // The time line may take two lines, so "· in 2h" is never cut off on a small phone (320 points wide).
    const when = tree.root.findAll((node) => node.type === 'Text' && / · in \d+[mh]$/.test(textOf(node)))[0];
    assert.equal(when.props.numberOfLines, 2);
    // The title too, so a long name never hides "invited you".
    const title = tree.root.findAll((node) => node.type === 'Text' && textOf(node) === 'SAM invited you')[0];
    assert.equal(title.props.numberOfLines, 2);
    // Both answers look like buttons on the card before you answer (outlined pills, no icon).
    const styles = exportsStyles();
    for (const answer of ["I'm in", "Can't"]) {
      assert.ok([button(tree, answer).props.style].flat(Infinity).includes(styles.answerIdle), answer);
      assert.equal(button(tree, answer).props.icon, undefined, answer);
    }
    await act(() => button(tree, "I'm in").props.onPress());
    assert.deepEqual(lib.calls.answer, [[ALICE, 'p1', true]]);
    // One tap area opens it, and the answer buttons are outside it, so a screen reader can reach each one.
    const openers = tree.root.findAll((node) => node.type === 'Pressable' && node.props.accessibilityRole === 'button');
    assert.equal(openers.length, 1);
    assert.equal(openers[0].findAllByType('Button').length, 0, 'no buttons inside the tap area');
    assert.equal(tree.root.findAllByType('Button').length, 2);
    assert.match(openers[0].props.accessibilityLabel, /^SAM invited you: 🎉 Party, My place, /);
    await act(() => openers[0].props.onPress());
    assert.deepEqual(routes, [['push', '/pull-up/p1']]);
  } finally { await unmount(tree); }

  const mine = (invitees) => React.createElement(exports.PullUpCard, { pullUp: pullUpRow({ sender: ALICE, invitees }), me: ALICE });
  tree = await renderElement(mine([invitee('bob', 'going'), invitee('cara', 'cant'), invitee('dan'), invitee('eve')]));
  assert.ok(textOf(tree.toJSON()).includes("1 in · 1 can't · 2 haven't answered"));
  assert.equal(tree.root.findAllByType('Button').length, 0);
  await unmount(tree);
  tree = await renderElement(mine([invitee('bob', 'going'), invitee('cara')]));
  assert.ok(textOf(tree.toJSON()).includes("1 in · 1 hasn't answered"));
  await unmount(tree);
  tree = await renderElement(mine([invitee('bob'), invitee('cara')]));
  assert.ok(textOf(tree.toJSON()).includes('No answers yet'));
  await unmount(tree);
  tree = await renderElement(mine([invitee('bob', 'going')]));
  assert.ok(textOf(tree.toJSON()).includes('Your plan'));
  assert.ok(textOf(tree.toJSON()).endsWith('1 in'));
  await unmount(tree);
});

// `focus.again()` leaves the Inbox and comes back to it (the screen stays open underneath, like on a phone).
// `components`: the real src/components/PullUp.tsx to use (otherwise a stand-in card).
function inboxScreen(lib, { focus = {}, components } = {}) {
  const noop = () => {};
  return loadScreen('src/app/(app)/inbox.tsx', {
    'expo-router': { router: { push() {} }, useFocusEffect: (callback) => React.useEffect(() => {
      let cleanup = callback();
      focus.again = () => { cleanup?.(); cleanup = callback(); };
      return () => cleanup?.();
    }, [callback]) },
    ...(components ? { '@/components/PullUp': components } : {}),
    '@/components/FollowButton': { FollowButton: host('FollowButton') }, '@/components/PersonRow': { PersonRow: host('PersonRow') },
    '@/components/Overlays': { useOverlays: () => ({ showToast: noop, showOptions: noop }) },
    '@/lib/activity': { useActivity: () => ({ items: [], seenAt: null, markSeen: noop, clear: noop, reload: noop }), describeActivity: () => '' },
    '@/lib/friends': { fetchIncomingRequests: async () => [], relationFrom: () => ({ kind: 'received' }), friendsChanged: noop },
    '@/lib/hitups': { useHitUps: () => ({ hitUps: [], reload: noop }), respondToHitUp: async () => {} },
    '@/lib/notifications': { clearDeliveredNotifications: noop },
    '@/lib/supabase': { supabase: { channel: () => ({ on() { return this; }, subscribe() { return this; } }), removeChannel: noop } },
    '@/lib/time': { timeAgo: () => 'now' },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ report: noop, confirmBlock: noop }) },
    '@/lib/pullUp': lib,
  });
}

test('the Inbox: "Pull ups 📍" first, invites you still have to answer before the rest; it listens and refreshes', async () => {
  const answered = pullUpRow({ id: 'answered', invitees: [invitee(ALICE, 'going')], startsIn: HOUR });
  const mine = pullUpRow({ id: 'mine', sender: ALICE, invitees: [invitee('bob')], startsIn: 2 * HOUR });
  const owed = pullUpRow({ id: 'owed', invitees: [invitee(ALICE)], startsIn: 3 * HOUR });
  const lib = pullUpLib({ list: [answered, mine, owed], waiting: 1 });
  const screen = inboxScreen(lib);
  const tree = await renderScreen(screen);
  try {
    await act(async () => {});
    assert.ok(textOf(tree.toJSON()).includes('Pull ups 📍'));
    assert.deepEqual(tree.root.findAllByType('PullUpCard').map((card) => card.props.pullUp.id), ['owed', 'answered', 'mine']);
    assert.ok(tree.root.findAllByType('PullUpCard').every((card) => card.props.me === ALICE));
    assert.deepEqual(lib.calls.listen, [ALICE]);
    assert.ok(lib.calls.use.some(([, load]) => load === true), 'loads while the Inbox is open');
    await act(() => tree.root.findAllByType('ScrollView')[0].props.refreshControl.props.onRefresh());
    assert.deepEqual(lib.calls.refresh.at(-1), [ALICE, true]);
  } finally { await unmount(tree); }
  assert.equal(lib.calls.stops, 1);
});

// Two invites you haven't answered, Jordan's (sooner) then Bartholomew's. Tapping "I'm in" on Jordan's shows your
// answer straight away (src/lib/pullUp.ts does that before the server answers). The card must stay where it is: if it
// jumped down, Bartholomew's buttons would slide under your finger and a second tap would answer the wrong invite.
test('the Inbox: a card you answer keeps its place, so the next invite never slides under your finger; the next visit sorts again', async () => {
  const listeners = new Set();
  let view = {
    list: [
      pullUpRow({ id: 'jordan', sender: 'jordan', invitees: [invitee(ALICE)], startsIn: HOUR }),
      pullUpRow({ id: 'bart', sender: 'bart', invitees: [invitee(ALICE)], startsIn: 2 * HOUR }),
    ],
  };
  let release = () => {};
  const lib = pullUpLib({}, {
    usePullUps: () => React.useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => view),
    answerPullUp: (me, id, coming) => {
      lib.calls.answer.push([me, id, coming]);
      // Shown at once (the same tap), like the real shared copy; the server answers later.
      const answer = coming ? 'going' : 'cant';
      view = { ...view, list: view.list.map((p) => (p.id === id ? { ...p, invitees: p.invitees.map((i) => (i.user_id === me ? { ...i, answer } : i)) } : p)) };
      listeners.forEach((l) => l());
      return new Promise((resolve) => { release = () => resolve(answer); });
    },
  });
  view = { available: true, checked: true, waiting: 2, callingOff: [], ...view };
  const components = realComponents(lib).exports;
  const focus = {};
  const tree = await renderScreen(inboxScreen(lib, { focus, components }));
  const order = () => tree.root.findAllByType(components.PullUpCard).map((card) => card.props.pullUp.id);
  const buttonsOf = (id) => tree.root.findAllByType(components.PullUpCard).find((card) => card.props.pullUp.id === id).findAllByType('Button');
  try {
    await act(async () => {});
    assert.deepEqual(order(), ['jordan', 'bart']);
    await act(async () => { buttonsOf('jordan')[0].props.onPress(); });
    assert.deepEqual(lib.calls.answer, [[ALICE, 'jordan', true]]);
    // Still first, with the ✓ you just set (and still busy while the server answers).
    assert.deepEqual(order(), ['jordan', 'bart']);
    assert.equal(buttonsOf('jordan')[0].props.title, "✓ I'm in");
    await act(async () => { release(); });
    assert.deepEqual(order(), ['jordan', 'bart']);
    // Leave and come back: invites you still owe an answer go first again.
    await act(() => focus.again());
    assert.deepEqual(order(), ['bart', 'jordan']);
  } finally { await unmount(tree); }
});

test('the Inbox: with nothing there, the empty text mentions pull ups only when the server has them', async () => {
  let tree = await renderScreen(inboxScreen(pullUpLib()));
  await act(async () => {});
  assert.equal(tree.root.findByType('EmptyState').props.message, 'Likes, comments, follow requests, hit ups and pull ups show up here.');
  await unmount(tree);
  tree = await renderScreen(inboxScreen(pullUpLib(HIDDEN)));
  await act(async () => {});
  assert.equal(tree.root.findByType('EmptyState').props.message, 'Likes, comments, follow requests and hit ups show up here.');
  assert.equal(tree.root.findAllByType('PullUpCard').length, 0);
  await unmount(tree);
});

// (7 Dec 2026, the new look: the bar has five tabs. Pull ups you haven't answered are in the Inbox count the home
// screen hands to Chat and to Home (for the 🔔), and they light the small dot on the Home tab; the Chat tab's number
// is unread chats only. HomePage and ChatPage are stand-ins here: this checks the numbers they are given, not that
// a bell is drawn – home-shell.test.cjs checks that a page really has the bell.)
test('the Inbox count and the Home tab\'s dot count pull ups you haven\'t answered (after the app has finished opening); pulling down refreshes them', async () => {
  let done = false;
  const startListeners = new Set();
  const subscribe = (listener) => { startListeners.add(listener); return () => startListeners.delete(listener); };
  const lib = pullUpLib({ waiting: 2 });
  const screen = loadScreen('src/app/(app)/index.tsx', {
    'expo-router': { router: { push() {}, setParams() {} }, useIsFocused: () => true, useLocalSearchParams: () => ({}) },
    'expo-status-bar': { StatusBar: host('StatusBar') },
    '@/components/home/CameraPage': { CameraPage: host('CameraPage') },
    '@/components/home/ChatPage': { ChatPage: host('ChatPage') },
    '@/components/home/HomePage': { HomePage: host('HomePage') },
    '@/components/home/HomeTabBar': { HomeTabBar: host('HomeTabBar') },
    '@/components/ThemeScene': { ThemeScene: host('ThemeScene') },
    '@/lib/activity': { useActivity: () => ({ unseen: 1, reload() {} }) },
    '@/lib/birthday': { wasAskedForBirthday: async () => true, fetchMyBirthday: async () => null, markAskedForBirthday() {} },
    '@/lib/chat': { useUnreadCount: () => 0 },
    '@/lib/friends': { useIncomingRequestCount: () => 0 },
    '@/lib/hitups': { useHitUps: () => ({ hitUps: [], reload() {} }) },
    '@/lib/notifications': { useClearNotificationsWhenOpen() {} },
    '@/lib/startup': { noteHomeDrawn() {}, useStartupDone: () => React.useSyncExternalStore(subscribe, () => done) },
    '@/lib/pullUp': lib,
    '@/theme': { colors: {}, isDark: false, themeScene: null },
  });
  const tree = await renderScreen(screen);
  try {
    assert.ok(lib.calls.use.every(([, load]) => load === false), 'waits for the app to finish opening');
    await act(async () => { done = true; startListeners.forEach((listener) => listener()); });
    assert.equal(lib.calls.use.at(-1)[1], true);
    assert.equal(tree.root.findByType('ChatPage').props.inboxCount, 3); // 1 activity + 2 pull ups
    assert.equal(tree.root.findByType('HomePage').props.inboxCount, 3, 'Home is handed the same count, for its bell');
    const bar = tree.root.findByType('HomeTabBar').props;
    assert.equal(bar.homeDot, true, 'a dot on the Home tab');
    assert.equal(bar.unread, 0, 'not on the Chat tab');
    assert.equal(bar.requests, 0, 'not on the Friends tab');
    await act(() => tree.root.findByType('ChatPage').props.onRefreshInbox());
    assert.deepEqual(lib.calls.refresh, [[ALICE, true]]);
  } finally { await unmount(tree); }
});

function settingsScreen(lib, saves) {
  return loadScreen('src/app/(app)/settings.tsx', {
    expo: { reloadAppAsync: async () => {}, requireOptionalNativeModule: () => null },
    'expo-constants': { __esModule: true, default: { expoConfig: { version: '1.0.0' }, executionEnvironment: 'standalone' }, ExecutionEnvironment: { StoreClient: 'storeClient' } },
    'expo-router': { router: { push() {} }, useFocusEffect: (callback) => React.useEffect(callback, [callback]) },
    '@/components/BirthdayForm': { formatBirthday: (value) => value },
    '@/components/DeleteAccountCheck': { DeleteAccountCheck: () => null },
    '@/components/Overlays': { useOverlays: () => ({ showToast() {}, showOptions() {} }) },
    '@/lib/auth': { useMe: () => ({ userId: ALICE, profile: { ...person(ALICE), is_private: false, location_sharing: false, hit_ups_from: 'everyone' }, setProfile() {}, signOut: async () => {}, currentUserId: () => ALICE, refreshProfile: async () => person(ALICE) }) },
    '@/lib/birthday': { fetchMyBirthday: async () => null },
    '@/lib/invite': { prefetchInviteCode() {} },
    '@/lib/legal': { contactEmail: () => null }, '@/lib/legalDocs': { LEGAL_DOCS: { terms: '' } },
    '@/lib/location': { setLocationSharing: async () => null },
    '@/lib/notificationPrefs': {
      ALL_ON: {},
      PLAN_PREF_WORDS: loadScreen('src/lib/notificationPrefs.ts', { './supabase': { supabase: {} } }).exports.PLAN_PREF_WORDS,
      fetchNotificationPrefs: async () => ({ messages: true, friend_requests: true, likes: true, comments: true, drops: true, lives: true, pull_ups: true }),
      saveNotificationPrefs: async (...args) => { saves.push(args); },
    },
    '@/lib/notifications': { scheduleDropNotifications: async () => {} },
    '@/lib/profiles': { deleteMyAccount: async () => {}, updateMyProfile: async () => person(ALICE) },
    '@/lib/plus': { usePlus: () => false, useStorePlus: () => false, openManageSubscription: async () => {} },
    '@/lib/pullUp': lib,
  });
}

test('Settings: "Plan invites" (once "Pull up invites") only once the server has Pull up; every switch saves with that in mind', async () => {
  const saves = [];
  const screen = settingsScreen(pullUpLib(), saves);
  let tree = await renderScreen(screen);
  try {
    await act(async () => {});
    const Row = screen.getBinding('Row');
    const row = tree.root.findAllByType(Row).find((node) => node.props.title === 'Plan invites');
    assert.ok(row, 'the row is there');
    assert.equal(row.props.subtitle, "When a friend invites you to a plan, and who's in on yours");
    await act(() => row.findByType('Switch').props.onValueChange(false));
    assert.equal(saves.length, 1);
    assert.equal(saves[0][0], ALICE);
    assert.equal(saves[0][1].pull_ups, false);
    assert.equal(saves[0][2], true, 'the server has Pull up');
  } finally { await unmount(tree); }

  const savesBefore = [];
  const before = settingsScreen(pullUpLib(HIDDEN), savesBefore);
  tree = await renderScreen(before);
  try {
    await act(async () => {});
    const Row = before.getBinding('Row');
    assert.equal(tree.root.findAllByType(Row).filter((node) => node.props.title === 'Plan invites').length, 0);
    const likes = tree.root.findAllByType(Row).find((node) => node.props.title === 'Likes');
    await act(() => likes.findByType('Switch').props.onValueChange(false));
    assert.equal(savesBefore[0][2], false, "a server without Pull up isn't sent its setting");
  } finally { await unmount(tree); }
});

test('the other ways in: a friend\'s profile has a small Pull up button (not the friends list any more); the Chat menu opens it too', () => {
  const { readSource } = require('./harness.cjs');
  // A friend's profile: the row of small buttons has "Pull up" (strangers get Add friend and Hit up instead).
  const profile = readSource('src/components/profile/ProfilePage.tsx');
  assert.match(profile, /data\.relation\.kind === 'friends' \? \(\s+\/\/[^\n]*\n\s+(?:<>\s+)?<FriendActions/);
  assert.match(profile, /<HitUpButton person=\{profile\} onConnected=\{load\} \/>/);
  assert.doesNotMatch(profile, /PullUpButton/);
  assert.match(readSource('src/components/FriendActions.tsx'), /pullUps\.available \? \(\s+<Tile\s+icon="location"\s+word="Pull up"/);
  // My friends: no Pull up row (the owner, 28 Nov – the map and a friend's profile have it).
  assert.doesNotMatch(readSource('src/app/(app)/friends.tsx'), /PullUpButton/);
  assert.match(readSource('src/app/(app)/map.web.tsx'), /<PullUpButton \/>/);
  // The Chat friend menu, only once the server has it.
  const chat = readSource('src/components/home/ChatPage.tsx');
  assert.match(chat, /pullUps\.available\s*\?\s*\[\{ label: '📍 Pull up', onPress: \(\) => router\.push\(\{ pathname: '\/pull-up\/new', params: \{ friends: friend\.id \} \}\) \}\]/);
});
