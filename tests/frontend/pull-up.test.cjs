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
];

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

function mapScreen(lib, spots, { height = 844 } = {}) {
  const routes = [];
  const fits = [];
  class MapView extends React.Component {
    fitToCoordinates(points, options) { fits.push(options.edgePadding); }
    render() { return React.createElement('MapView', this.props, this.props.children); }
  }
  const screen = loadScreen('src/app/(app)/map.tsx', {
    'react-native': { ...baseNative, Linking: { openSettings() {} }, Dimensions: { get: () => ({ width: 375, height }) } },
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

test('the map: on a small phone a tall bottom card still leaves at least 160 points of map to fit everyone into', async () => {
  const laidOut = (tree, height) => act(() => tree.root.findAllByType('SafeEdge').find((edge) => edge.props.onLayout).props.onLayout({ nativeEvent: { layout: { height } } }));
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

test('the real map row: nothing picked → "Pull up" opens the invite; picked → names, "See profile" and "Pull up (n)"', async () => {
  const routes = [];
  const lib = pullUpLib();
  const { exports } = realComponents(lib, { routes });
  let tree = await renderElement(React.createElement(exports.PullUpMapRow, { picked: [], onGo() {}, onProfile() {} }));
  try {
    const text = textOf(tree.toJSON());
    assert.ok(text.includes('📍') && text.includes('Pull up'));
    assert.ok(text.includes('Tap friends on the map to invite them, or pick from your list'));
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
    assert.deepEqual(texts, ['📍', 'BOB', 'See profile', 'Tap again to take off']);
    const title = tree.root.findAllByType('Text')[1];
    assert.equal(title.props.numberOfLines, 2);
    const links = tree.root.findAll((node) => typeof node.type === 'string' && node.props.accessibilityRole === 'link');
    assert.deepEqual(links.map((node) => node.type), ['Pressable'], '"See profile" is its own tap target');
    const [link] = links;
    assert.equal(link.props.accessibilityLabel, "See BOB's profile");
    await act(() => link.props.onPress());
    await act(() => button(tree, 'Pull up (1)').props.onPress());
    assert.deepEqual(asked, ['profile', 'go']);
  } finally { await unmount(tree); }

  tree = await renderElement(React.createElement(exports.PullUpMapRow, { picked: [spot('bob'), spot('cara')], onGo() {}, onProfile() {} }));
  assert.deepEqual(tree.root.findAllByType('Text').map(textOf), ['📍', 'BOB and CARA', 'Tap again to take off']);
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
    React.createElement(none.PullUpButton, { person: person('bob') }),
  ]) {
    tree = await renderElement(element);
    assert.equal(tree.toJSON(), null);
    await unmount(tree);
  }
});

test('the buttons: "Pull up" on a friend\'s profile ticks them; "Pull up with friends" opens the invite', async () => {
  const routes = [];
  const { exports } = realComponents(pullUpLib(), { routes });
  let tree = await renderElement(React.createElement(exports.PullUpButton, { person: person('bob') }));
  await act(() => button(tree, 'Pull up').props.onPress());
  await unmount(tree);
  tree = await renderElement(React.createElement(exports.PullUpButton));
  await act(() => button(tree, 'Pull up with friends').props.onPress());
  await unmount(tree);
  assert.deepEqual(plain(routes), [['push', { pathname: '/pull-up/new', params: { friends: 'bob' } }], ['push', '/pull-up/new']]);
});

// ---------------------------------------------------------------------------
// The invite screen
// ---------------------------------------------------------------------------

function newScreen({ params = { friends: 'bob,zed' }, friends = ['ann', 'bob', 'cara', 'ghost'].map(person), lib = pullUpLib(), clean, down, theme } = {}) {
  const routes = [];
  const overrides = {
    'expo-router': { router: routesRecorder(routes), useLocalSearchParams: () => params },
    '@/components/IconButton': { IconButton: host('IconButton') },
    '@/lib/friends': { fetchFriends: async () => friends },
    '@/lib/invite': { inviteFriends() {} },
    '@/lib/pullUp': lib,
  };
  if (clean) overrides['@/lib/cleanWords'] = { checkClean: clean };
  if (down) overrides['@/lib/downNow'] = down;
  if (theme) overrides['@/theme'] = theme;
  const screen = loadScreen('src/app/(app)/pull-up/new.tsx', overrides);
  return { screen, routes, lib };
}
const boxes = (tree) => tree.root.findAll((node) => node.type === 'Pressable' && node.props.accessibilityRole === 'checkbox');
const rowsOf = (tree) => boxes(tree).map((row) => [textOf(row.findAllByType('Text')[0]), row.props.accessibilityState.checked]);
const field = (tree, label) => tree.root.findAllByType('TextField').find((node) => node.props.label === label);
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
    assert.ok(textOf(tree.toJSON()).includes('Only the friends you invite see this.'));
    assert.equal(field(tree, 'Note').props.maxLength, 100);
    assert.equal(field(tree, 'Where').props.maxLength, 60);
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
    assert.equal(field(tree, 'Note').props.value, '🎉 Party');
    await act(() => chip(tree, '🍕 Food').props.onPress());
    assert.equal(field(tree, 'Note').props.value, '🍕 Food');
    await act(() => field(tree, 'Note').props.onChangeText('Movie night'));
    await act(() => chip(tree, '🛋️ Chill at mine').props.onPress());
    assert.equal(field(tree, 'Note').props.value, 'Movie night');
  } finally { await unmount(tree); }
});

test('the invite screen: no note, no place, or a slur says "Pull up not sent" and sends nothing', async () => {
  const lib = pullUpLib();
  const { screen } = newScreen({ lib, clean: (text) => (text.includes('slur') ? "That word isn't allowed on Peekaboo." : null) });
  const tree = await renderScreen(screen);
  try {
    await act(async () => {});
    const send = () => act(() => button(tree, 'Send to 1 friend').props.onPress());
    await send();
    await act(() => field(tree, 'Note').props.onChangeText('Movie night'));
    await send();
    await act(() => field(tree, 'Where').props.onChangeText('the slur place'));
    await send();
    assert.deepEqual(screen.calls.alerts, [
      ['Pull up not sent', 'Add a short note about the plan.'],
      ['Pull up not sent', 'Add where it is.'],
      ['Pull up not sent', "That word isn't allowed on Peekaboo."],
    ]);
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
    await act(() => field(tree, 'Where').props.onChangeText('My place'));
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
    await act(() => field(tree, 'Note').props.onChangeText('Hi'));
    await act(() => field(tree, 'Where').props.onChangeText('Park'));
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

test('the invite screen: "Sent to 1 of 2 friends" when the server left someone out; a "no" shows the reason and keeps the same id', async () => {
  let fail = false;
  const sends = [];
  const lib = pullUpLib({}, {
    sendPullUp: async (me, invite) => {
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
    await act(() => field(tree, 'Note').props.onChangeText('Hi'));
    await act(() => field(tree, 'Where').props.onChangeText('Park'));
    fail = true;
    await act(() => button(tree, 'Send to 2 friends').props.onPress());
    assert.deepEqual(screen.calls.alerts, [['Pull up not sent', "You've sent a lot of pull ups today – try again tomorrow."]]);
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
  const lib = pullUpLib({}, { sendPullUp: async (me, invite) => { tries.push(plain({ ...invite, startsAt: undefined })); return answers[tries.length - 1](); } });
  const { screen, routes } = newScreen({ lib });
  const tree = await renderScreen(screen);
  try {
    await act(async () => {});
    await act(() => boxes(tree)[1].props.onPress()); // Ann
    await act(() => field(tree, 'Note').props.onChangeText('Movie night'));
    await act(() => field(tree, 'Where').props.onChangeText('My place'));
    await act(() => button(tree, 'Send to 2 friends').props.onPress());
    assert.deepEqual(screen.calls.alerts.at(-1), ['Pull up not sent', "Can't reach the internet – check your connection."]);
    // Locked: the words, the plan picks, the time and the friends.
    const line = "We couldn't tell if it went through – tap Send to check.";
    assert.ok(textOf(tree.toJSON()).includes(line));
    assert.equal(field(tree, 'Note').props.editable, false);
    assert.equal(field(tree, 'Where').props.editable, false);
    assert.equal(chip(tree, '🎉 Party').props.disabled, true);
    assert.equal(chip(tree, 'Now').props.disabled, true);
    assert.ok(boxes(tree).every((row) => row.props.disabled === true));
    await act(() => boxes(tree)[2].props.onPress()); // Cara: can't be ticked now
    assert.ok(button(tree, 'Send to 2 friends'));
    // The second try gets a clear "no": it wasn't sent, so it can be changed again.
    await act(() => button(tree, 'Send to 2 friends').props.onPress());
    assert.deepEqual(tries[1], tries[0], 'exactly the same pull up');
    assert.ok(!textOf(tree.toJSON()).includes(line));
    assert.equal(field(tree, 'Note').props.editable, true);
    assert.ok(boxes(tree).every((row) => row.props.disabled === false));
    await act(() => button(tree, 'Send to 2 friends').props.onPress());
    assert.deepEqual(routes, [['replace', '/pull-up/qa-pull-up']]);
  } finally { await unmount(tree); }
});

test('the invite screen: picked chips use the theme\'s colour for words on the accent (dark on the gold and blue themes), like posting', async () => {
  const { screen } = newScreen({ theme: namedTheme });
  const tree = await renderScreen(screen);
  try {
    await act(async () => {});
    const words = flat(chip(tree, 'In 1 hour').findAllByType('Text')[0].props.style);
    assert.equal(words.color, 'onAccent');
    assert.equal(screen.getBinding('styles').chipTextOn.color, 'onAccent');
  } finally { await unmount(tree); }
  const compose = loadScreen('src/app/(app)/post-compose.tsx', { '@/theme': namedTheme });
  assert.equal(compose.getBinding('styles').chipTextOn.color, 'onAccent');
});

test('the invite screen: at most 12 friends; no friends, or no Pull up on the server, says so', async () => {
  const many = Array.from({ length: 13 }, (_, n) => person(`f${String(n).padStart(2, '0')}`));
  const { screen } = newScreen({ params: {}, friends: many });
  let tree = await renderScreen(screen);
  try {
    await act(async () => {});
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

// ---------------------------------------------------------------------------
// A pull up's own screen
// ---------------------------------------------------------------------------

function detailScreen(lib, { canGoBack = true } = {}) {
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
    '@/lib/time': { timeAgo: () => '5m' },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ report: (params) => safety.push(['report', params.user.id, params.contentType, params.send]), confirmBlock: (user) => safety.push(['block', user.id]) }) },
  });
  return { screen, components, routes, sheets, toasts, safety };
}

test('a pull up you\'re invited to: the note, place and time, the answer buttons, and names only of your friends', async () => {
  // Sam invited Alice, Bob and two others. Alice is friends with nobody else on it: they see themselves, and totals.
  const pullUp = pullUpRow({ invitees: [invitee(ALICE)], invited: 4, going: 2, cant: 0 });
  const lib = pullUpLib({ list: [pullUp], waiting: 1 });
  const { screen, components, toasts } = detailScreen(lib);
  const tree = await renderScreen(screen);
  try {
    const text = textOf(tree.toJSON());
    for (const part of ['SAM invited you', '🎉 Party', '📍 My place', 'Coming (2)', '+ 2 more', "Haven't answered (2)", 'You', '+ 1 more',
      'You only see the names of people who are your friends.']) assert.ok(text.includes(part), part);
    assert.match(text, /🕘 (Today|Tomorrow) at .* · in [12]h/);
    assert.deepEqual(lib.calls.listen, [ALICE], 'live while open');
    assert.ok(button(tree, "I'm coming") && button(tree, "Can't make it"));
    await act(() => button(tree, "I'm coming").props.onPress());
    assert.deepEqual(lib.calls.answer, [[ALICE, 'p1', true]]);
    assert.deepEqual(toasts, ["✅ You're coming! SAM will see it."]);
    await act(() => button(tree, "Can't make it").props.onPress());
    assert.deepEqual(toasts.at(-1), '👍 Got it – SAM will see you can\'t make it.');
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
    const going = button(tree, "✓ I'm coming");
    assert.equal(going.props.variant, 'primary');
    assert.equal(button(tree, "Can't make it").props.variant, 'secondary');
    // Tapping the answer you already gave asks nothing.
    await act(() => going.props.onPress());
    assert.deepEqual(components.calls.alerts, []);
    await act(() => button(tree, "Can't make it").props.onPress());
    assert.deepEqual(components.calls.alerts, [['Could not answer', 'This pull up has ended or was called off.']]);
  } finally { await unmount(tree); }
});

test('your own pull up: everyone\'s names and answers in three lists, no answer buttons; ⋯ → Call it off', async () => {
  const pullUp = pullUpRow({ sender: ALICE, invitees: [invitee('bob', 'going'), invitee('cara', 'cant'), invitee('dan')] });
  const lib = pullUpLib({ list: [pullUp] });
  const { screen, routes, sheets, toasts } = detailScreen(lib);
  const tree = await renderScreen(screen);
  try {
    const text = textOf(tree.toJSON());
    for (const part of ['Your pull up', 'Coming (1)', 'BOB', "Can't make it (1)", 'CARA', "Haven't answered (1)", 'DAN']) assert.ok(text.includes(part), part);
    assert.ok(!text.includes('more'), 'the sender sees everyone');
    assert.ok(!text.includes('You only see the names'), 'only for invited friends');
    assert.equal(tree.root.findAllByType('Button').filter((b) => /coming|make it/.test(b.props.title)).length, 0);
    assert.ok(text.includes('5m'), 'when they answered');

    await act(() => tree.root.findByType('ScreenHeader').props.right.props.onPress());
    assert.deepEqual(plain(sheets.map((sheet) => sheet.options.map((o) => o.label))), [['❌ Call it off']]);
    await act(() => sheets[0].options[0].onPress());
    const [title, message, buttons] = screen.calls.alerts.at(-1);
    assert.equal(title, 'Call off this pull up?');
    assert.equal(message, "Everyone you invited stops seeing it. Friends who said they're coming get a notification.");
    assert.deepEqual(plain(buttons.map((b) => b.text)), ['Keep it', 'Call it off']);
    await act(() => buttons[1].onPress());
    assert.deepEqual(lib.calls.cancel, [[ALICE, 'p1']]);
    assert.deepEqual(toasts, ['❌ Pull up called off']);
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
    assert.deepEqual(toasts, ['❌ Pull up called off']);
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
    assert.equal(tree.root.findByType('EmptyState').props.title, 'This pull up is over');
    assert.equal(tree.root.findByType('EmptyState').props.message, 'It ended or was called off.');
  } finally { await unmount(tree); }

  const offline = pullUpLib({ list: [] }, { refreshPullUps: async (me, force) => { offline.calls.refresh.push([me, force]); return false; } });
  const second = detailScreen(offline);
  tree = await renderScreen(second.screen);
  try {
    await act(async () => {});
    assert.equal(tree.root.findByType('EmptyState').props.title, "Couldn't load this pull up");
    await act(() => button(tree, 'Try again').props.onPress());
    await act(async () => {});
    assert.equal(offline.calls.refresh.length, 2);
  } finally { await unmount(tree); }

  const hidden = detailScreen(pullUpLib(HIDDEN));
  tree = await renderScreen(hidden.screen);
  assert.equal(tree.root.findByType('EmptyState').props.title, "Pull up isn't here yet");
  await unmount(tree);
});

// ---------------------------------------------------------------------------
// The Inbox card, the Inbox, the Chat tab's number and Settings
// ---------------------------------------------------------------------------

test('the Inbox card: an invite has the answer buttons; your own says who answered; tapping opens the pull up', async () => {
  const routes = [];
  const lib = pullUpLib();
  const { exports } = realComponents(lib, { routes });
  let tree = await renderElement(React.createElement(exports.PullUpCard, { pullUp: pullUpRow({ invitees: [invitee(ALICE)], invited: 3, going: 2 }), me: ALICE }));
  try {
    const text = textOf(tree.toJSON());
    for (const part of ['SAM invited you', '🎉 Party', '📍 My place', '2 coming']) assert.ok(text.includes(part), part);
    await act(() => button(tree, "I'm coming").props.onPress());
    assert.deepEqual(lib.calls.answer, [[ALICE, 'p1', true]]);
    // One tap area opens it, and the answer buttons are outside it, so a screen reader can reach each one.
    const openers = tree.root.findAll((node) => node.type === 'Pressable' && node.props.accessibilityRole === 'button');
    assert.equal(openers.length, 1);
    assert.equal(openers[0].findAllByType('Button').length, 0, 'no buttons inside the tap area');
    assert.equal(tree.root.findAllByType('Button').length, 2);
    assert.match(openers[0].props.accessibilityLabel, /^SAM invited you to pull up: 🎉 Party, My place, /);
    await act(() => openers[0].props.onPress());
    assert.deepEqual(routes, [['push', '/pull-up/p1']]);
  } finally { await unmount(tree); }

  const mine = (invitees) => React.createElement(exports.PullUpCard, { pullUp: pullUpRow({ sender: ALICE, invitees }), me: ALICE });
  tree = await renderElement(mine([invitee('bob', 'going'), invitee('cara', 'cant'), invitee('dan'), invitee('eve')]));
  assert.ok(textOf(tree.toJSON()).includes("1 coming · 1 can't make it · 2 haven't answered"));
  assert.equal(tree.root.findAllByType('Button').length, 0);
  await unmount(tree);
  tree = await renderElement(mine([invitee('bob', 'going'), invitee('cara')]));
  assert.ok(textOf(tree.toJSON()).includes("1 coming · 1 hasn't answered"));
  await unmount(tree);
  tree = await renderElement(mine([invitee('bob'), invitee('cara')]));
  assert.ok(textOf(tree.toJSON()).includes('No answers yet'));
  await unmount(tree);
  tree = await renderElement(mine([invitee('bob', 'going')]));
  assert.ok(textOf(tree.toJSON()).includes('Your pull up'));
  assert.ok(textOf(tree.toJSON()).endsWith('1 coming'));
  await unmount(tree);
});

function inboxScreen(lib) {
  const noop = () => {};
  return loadScreen('src/app/(app)/inbox.tsx', {
    'expo-router': { router: { push() {} }, useFocusEffect: (callback) => React.useEffect(callback, [callback]) },
    '@/components/FriendButton': { FriendButton: host('FriendButton') }, '@/components/PersonRow': { PersonRow: host('PersonRow') },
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

test('the Inbox: with nothing there, the empty text mentions pull ups only when the server has them', async () => {
  let tree = await renderScreen(inboxScreen(pullUpLib()));
  await act(async () => {});
  assert.equal(tree.root.findByType('EmptyState').props.message, 'Likes, comments, friend requests, hit ups and pull ups show up here.');
  await unmount(tree);
  tree = await renderScreen(inboxScreen(pullUpLib(HIDDEN)));
  await act(async () => {});
  assert.equal(tree.root.findByType('EmptyState').props.message, 'Likes, comments, friend requests and hit ups show up here.');
  assert.equal(tree.root.findAllByType('PullUpCard').length, 0);
  await unmount(tree);
});

test('the Chat tab and the 🔔 count pull ups you haven\'t answered (after the app has finished opening); pulling down refreshes them', async () => {
  let done = false;
  const startListeners = new Set();
  const subscribe = (listener) => { startListeners.add(listener); return () => startListeners.delete(listener); };
  class Value { constructor(value) { this.value = value; } interpolate() { return 0; } }
  const lib = pullUpLib({ waiting: 2 });
  const screen = loadScreen('src/app/(app)/index.tsx', {
    'expo-router': { router: { push() {}, setParams() {} }, useIsFocused: () => true, useLocalSearchParams: () => ({}) },
    'expo-status-bar': { StatusBar: host('StatusBar') },
    'react-native': { Animated: { Value, add: () => ({ interpolate: () => 0 }), event: () => () => {}, View: host('AnimatedView') }, StyleSheet: { create: (value) => value, absoluteFill: {} }, View: host('View') },
    '@/components/home/CameraPage': { CameraPage: host('CameraPage') },
    '@/components/home/ChatPage': { ChatPage: host('ChatPage') },
    '@/components/home/HomePage': { HomePage: host('HomePage') },
    '@/components/home/HomePager': { HomePager: host('HomePager') },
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
    '@/components/Overlays': { useOverlays: () => ({ showToast() {}, showOptions() {} }) },
    '@/lib/auth': { useMe: () => ({ userId: ALICE, profile: { ...person(ALICE), is_private: false, location_sharing: false, hit_ups_from: 'everyone' }, setProfile() {}, signOut: async () => {}, currentUserId: () => ALICE, refreshProfile: async () => person(ALICE) }) },
    '@/lib/birthday': { fetchMyBirthday: async () => null },
    '@/lib/invite': { prefetchInviteCode() {} },
    '@/lib/legal': { contactEmail: () => null }, '@/lib/legalDocs': { LEGAL_DOCS: { terms: '' } },
    '@/lib/location': { setLocationSharing: async () => null },
    '@/lib/notificationPrefs': {
      ALL_ON: {},
      fetchNotificationPrefs: async () => ({ messages: true, friend_requests: true, likes: true, comments: true, drops: true, lives: true, pull_ups: true }),
      saveNotificationPrefs: async (...args) => { saves.push(args); },
    },
    '@/lib/notifications': { scheduleDropNotifications: async () => {} },
    '@/lib/preferences': { useScratchToReveal: () => [true, () => {}] },
    '@/lib/profiles': { deleteMyAccount: async () => {}, updateMyProfile: async () => person(ALICE) },
    '@/lib/plus': { usePlus: () => false, useStorePlus: () => false, openManageSubscription: async () => {} },
    '@/lib/pullUp': lib,
  });
}

test('Settings: "Pull up invites 📍" only once the server has Pull up; every switch saves with that in mind', async () => {
  const saves = [];
  const screen = settingsScreen(pullUpLib(), saves);
  let tree = await renderScreen(screen);
  try {
    await act(async () => {});
    const Row = screen.getBinding('Row');
    const row = tree.root.findAllByType(Row).find((node) => node.props.title === 'Pull up invites 📍');
    assert.ok(row, 'the row is there');
    assert.equal(row.props.subtitle, "Invites from friends, and who's coming to yours");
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
    assert.equal(tree.root.findAllByType(Row).filter((node) => node.props.title === 'Pull up invites 📍').length, 0);
    const likes = tree.root.findAllByType(Row).find((node) => node.props.title === 'Likes');
    await act(() => likes.findByType('Switch').props.onValueChange(false));
    assert.equal(savesBefore[0][2], false, "a server without Pull up isn't sent its setting");
  } finally { await unmount(tree); }
});

test('the other ways in: a friend\'s profile and the friends list use the Pull up button; the Chat menu opens it too', () => {
  const { readSource } = require('./harness.cjs');
  // A friend's profile: "Pull up" instead of Hit up (strangers keep Hit up).
  assert.match(readSource('src/app/(app)/profile/[id].tsx'), /\{isFriend \? <PullUpButton person=\{profile\} \/> : <HitUpButton person=\{profile\} onConnected=\{load\} \/>\}/);
  // My friends: right under Down now's row, once you have friends.
  assert.match(readSource('src/app/(app)/friends.tsx'), /<DownNowRow \/>\s*\{\/\* Pull up[^}]*\*\/\}\s*\{friends\.length > 0 \? <PullUpButton \/> : null\}/);
  assert.match(readSource('src/app/(app)/map.web.tsx'), /<PullUpButton \/>/);
  // The Chat friend menu, only once the server has it.
  const chat = readSource('src/components/home/ChatPage.tsx');
  assert.match(chat, /pullUps\.available\s*\?\s*\[\{ label: '📍 Pull up', onPress: \(\) => router\.push\(\{ pathname: '\/pull-up\/new', params: \{ friends: friend\.id \} \}\) \}\]/);
});

test('a friend\'s profile shows "Pull up" only for friends', async () => {
  const source = require('./harness.cjs').readSource('src/app/(app)/profile/[id].tsx');
  const line = source.split('\n').find((text) => text.includes('<PullUpButton'));
  assert.ok(line.includes('isFriend ?'));
  // The real button stays hidden without the server part (above), so strangers and old servers see Hit up only.
  const routes = [];
  const { exports } = realComponents(pullUpLib(), { routes });
  const tree = await renderElement(React.createElement(exports.PullUpButton, { person: person('bob') }));
  assert.equal(button(tree, 'Pull up').props.icon, 'location');
  await unmount(tree);
});
