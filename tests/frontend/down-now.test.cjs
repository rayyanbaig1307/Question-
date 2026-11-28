const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, loadPure, renderScreen, act, textOf, unmount, readSource, host } = require('./harness.cjs');

// Down now 🟢 on the screens: the friends list (down friends first, with a green line), the real toggle row and Home
// button (src/components/DownNow.tsx), the friend map (green ring and line, never a ghost), the web map, and the two
// small changes it needed (PersonRow's `status`, PageHeader's `right`). The rules themselves are on the server
// (tests/database/down-now.test.mjs) and in src/lib/downNow.ts (tests/unit/down-now-client.test.mjs).

const UNTIL = '2026-11-27T19:00:00.000Z';
const person = (id) => ({ id, username: id, display_name: id.toUpperCase(), avatar_path: null });
const time = loadPure('src/lib/time.ts');
// Objects made inside a loaded screen come from another "realm": compare them as plain data.
const plain = (value) => JSON.parse(JSON.stringify(value));

// A stand-in for src/lib/downNow.ts: `available`, whether the server answered yet (`checked`), your own (`mine`) and
// friends' (`friends`), and what was asked.
function downNowMock({ available = true, checked = true, mine = null, friends = {}, setDownNow } = {}) {
  const calls = { listen: [], stops: 0, refresh: [], set: [], use: [] };
  const mock = {
    calls,
    DOWN_NOW_LIMIT: 10,
    useDownNow: (me, load = true) => {
      calls.use.push([me, load]);
      return available
        ? { available: true, checked: true, mine, friends: new Map(Object.entries(friends)) }
        : { available: false, checked, mine: null, friends: new Map() };
    },
    listenForDownNow: (me) => { calls.listen.push(me); return () => { calls.stops += 1; }; },
    refreshDownNow: async (me, force) => { calls.refresh.push([me, force]); },
    setDownNow: setDownNow ?? (async (me, on) => { calls.set.push([me, on]); return on ? UNTIL : null; }),
    downNowChanged() {},
    downLabel: (until, short) => (short ? '🟢 Down · 45m left' : '🟢 Down now · 45m left'),
    downTimeLeft: (until) => time.timeLeft(until),
    isDownActive: () => true,
    serverHasNoDownNow: () => false,
  };
  return mock;
}

// The real DownNow.tsx with this stand-in.
function realDownNow(down, extra = {}) {
  return loadScreen('src/components/DownNow.tsx', { '@/lib/downNow': down, ...extra });
}

async function renderElement(element) {
  let tree;
  await renderer.act(async () => { tree = renderer.create(element); });
  return tree;
}

// ---------------------------------------------------------------------------
// Friends list
// ---------------------------------------------------------------------------

const ALICE = 'alice'; // the person logged in (tests/frontend/harness.cjs)
const link = (id, requester, addressee, status) => ({ id, requester_id: requester, addressee_id: addressee, status, requester: person(requester), addressee: person(addressee) });

function friendsScreen(down) {
  const component = realDownNow(down);
  const screen = loadScreen('src/app/(app)/friends.tsx', {
    'expo-router': { router: { push() {} }, useFocusEffect: (callback) => React.useEffect(callback, [callback]) },
    '@/components/FriendButton': { FriendButton: host('FriendButton') },
    '@/components/PersonRow': { PersonRow: host('PersonRow') },
    '@/components/DownNow': component.exports,
    '@/lib/friends': {
      fetchMyFriendLinks: async () => [
        link('l1', ALICE, 'cara', 'accepted'),
        link('l2', 'bob', ALICE, 'accepted'),
        link('l3', ALICE, 'dan', 'accepted'),
        link('l4', 'eve', ALICE, 'pending'), // a request to you
        link('l5', ALICE, 'fay', 'pending'), // your request
      ],
      otherPerson: (l, me) => (l.requester_id === me ? l.addressee : l.requester),
      relationFrom: () => ({ kind: 'friends' }),
      searchUsers: async () => [],
      friendsChanged() {},
    },
    '@/lib/invite': { inviteFriends() {} },
    '@/lib/downNow': down,
    '@/lib/supabase': { supabase: { channel: () => ({ on() { return this; }, subscribe() { return this; } }), removeChannel() {} } },
  });
  return screen;
}

const rows = (tree) => tree.root.findAllByType('PersonRow').map((row) => [row.props.person.id, row.props.status ?? null]);

test('Friends: a friend who is down now is first in My friends with the green line; requests never get one', async () => {
  // Eve and Fay are "down" here too, but only friends' lines may show (the server only sends friends anyway).
  const down = downNowMock({ friends: { bob: UNTIL, eve: UNTIL, fay: UNTIL } });
  const tree = await renderScreen(friendsScreen(down));
  try {
    assert.deepEqual(rows(tree), [
      ['eve', null], // Friend requests
      ['bob', '🟢 Down now · 45m left'], // My friends: Bob first…
      ['cara', null],
      ['dan', null],
      ['fay', null], // Waiting for them
    ]);
    // The toggle row is there (with its switch), and the list listens for changes while it's open.
    assert.equal(tree.root.findAllByType('Switch').length, 1);
    assert.deepEqual(down.calls.listen, [ALICE]);
    assert.equal(down.calls.stops, 0);
  } finally { await unmount(tree); }
  assert.equal(down.calls.stops, 1, 'leaving the screen stops listening');
});

test('Friends: a server without Down now shows no row and no green lines, in the same order as before', async () => {
  const down = downNowMock({ available: false, friends: { bob: UNTIL } });
  const tree = await renderScreen(friendsScreen(down));
  try {
    assert.deepEqual(rows(tree), [['eve', null], ['cara', null], ['bob', null], ['dan', null], ['fay', null]]);
    assert.equal(tree.root.findAllByType('Switch').length, 0);
    assert.ok(!textOf(tree.toJSON()).includes('Free right now?'));
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// The toggle row and the Home button (the real DownNow.tsx)
// ---------------------------------------------------------------------------

test('the row: off says "Free right now?"; tapping turns it on for alice and says so', async () => {
  const down = downNowMock();
  const screen = realDownNow(down);
  const tree = await renderElement(React.createElement(screen.exports.DownNowRow));
  try {
    const text = textOf(tree.toJSON());
    assert.ok(text.includes('🙋'));
    assert.ok(text.includes('Free right now?'));
    assert.ok(text.includes("Tell your friends you're free for the next hour."));
    const toggle = tree.root.findByType('Switch');
    assert.equal(toggle.props.value, false);
    assert.equal(toggle.props.accessibilityLabel, 'Down now');
    await act(() => toggle.props.onValueChange(true));
    assert.deepEqual(down.calls.set, [[ALICE, true]]);
    assert.deepEqual(screen.calls.toasts, [["🟢 You're down now! Your friends can see it for 1 hour."]]);
    assert.deepEqual(screen.calls.alerts, []);
  } finally { await unmount(tree); }
});

test('the row: on says how long is left; tapping the row turns it off', async () => {
  const down = downNowMock({ mine: new Date(Date.now() + 45 * 60_000 + 20_000).toISOString() });
  const screen = realDownNow(down);
  const tree = await renderElement(React.createElement(screen.exports.DownNowRow));
  try {
    const text = textOf(tree.toJSON());
    assert.ok(text.includes('🟢'));
    assert.ok(text.includes("You're down now"));
    assert.ok(text.includes('Your friends can see it · 45m left'));
    assert.equal(tree.root.findByType('Switch').props.value, true);
    await act(() => tree.root.findAllByType('Pressable')[0].props.onPress());
    assert.deepEqual(down.calls.set, [[ALICE, false]]);
    assert.deepEqual(screen.calls.toasts, [['👋 Down now is off']]);
  } finally { await unmount(tree); }
});

test('the row on the map in ghost mode says friends only see it in their friends list', async () => {
  const down = downNowMock({ mine: new Date(Date.now() + 45 * 60_000 + 20_000).toISOString() });
  const screen = realDownNow(down);
  const tree = await renderElement(React.createElement(screen.exports.DownNowRow, { hiddenOnMap: true }));
  try {
    assert.ok(textOf(tree.toJSON()).includes("You're hidden on the map, so friends see it in their friends list · 45m left"));
  } finally { await unmount(tree); }
});

test('a "no" from the server shows "Could not change it" with the reason, and no toast', async () => {
  const limit = "You've turned on Down now a lot this hour – try again a bit later.";
  const down = downNowMock({ setDownNow: async () => { throw new Error(limit); } });
  const screen = realDownNow(down);
  const tree = await renderElement(React.createElement(screen.exports.DownNowRow));
  try {
    await act(() => tree.root.findByType('Switch').props.onValueChange(true));
    assert.deepEqual(screen.calls.alerts, [['Could not change it', limit]]);
    assert.deepEqual(screen.calls.toasts, []);
    assert.equal(tree.root.findByType('Switch').props.disabled, false, 'ready for another try');
  } finally { await unmount(tree); }
});

test('a quick double tap only asks once, and the switch waits while it works', async () => {
  let finish;
  const asked = [];
  const down = downNowMock({ setDownNow: (me, on) => { asked.push([me, on]); return new Promise((resolve) => { finish = resolve; }); } });
  const screen = realDownNow(down);
  const tree = await renderElement(React.createElement(screen.exports.DownNowRow));
  try {
    const toggle = tree.root.findByType('Switch');
    await act(async () => {
      toggle.props.onValueChange(true);
      toggle.props.onValueChange(true);
      tree.root.findAllByType('Pressable')[0].props.onPress();
    });
    assert.deepEqual(asked, [[ALICE, true]]);
    assert.equal(tree.root.findByType('Switch').props.disabled, true);
    await act(async () => finish(UNTIL));
    assert.equal(tree.root.findByType('Switch').props.disabled, false);
    assert.equal(screen.calls.toasts.length, 1);
  } finally { await unmount(tree); }
});

test('without Down now on the server, the row and the Home button show nothing', async () => {
  const screen = realDownNow(downNowMock({ available: false }));
  for (const name of ['DownNowRow', 'DownNowButton']) {
    const tree = await renderElement(React.createElement(screen.exports[name]));
    assert.equal(tree.toJSON(), null, name);
    await unmount(tree);
  }
});

test('the Home button: 🙋, a green ring and dot when on, and one tap turns it on or off', async () => {
  const off = downNowMock();
  const offScreen = realDownNow(off);
  let tree = await renderElement(React.createElement(offScreen.exports.DownNowButton));
  try {
    const button = tree.root.findByProps({ accessibilityRole: 'button' });
    assert.equal(button.props.accessibilityLabel, "Down now. Tap to tell your friends you're free.");
    assert.deepEqual(plain(button.props.accessibilityState), { checked: false });
    assert.ok(textOf(tree.toJSON()).includes('🙋'));
    await act(() => button.props.onPress());
    assert.deepEqual(off.calls.set, [[ALICE, true]]);
    assert.deepEqual(offScreen.calls.toasts, [["🟢 You're down now! Your friends can see it for 1 hour."]]);
  } finally { await unmount(tree); }

  const on = downNowMock({ mine: new Date(Date.now() + 45 * 60_000 + 20_000).toISOString() });
  const onScreen = realDownNow(on);
  tree = await renderElement(React.createElement(onScreen.exports.DownNowButton));
  try {
    const button = tree.root.findByProps({ accessibilityRole: 'button' });
    assert.equal(button.props.accessibilityLabel, "You're down now, 45m left. Tap to turn it off.");
    assert.deepEqual(plain(button.props.accessibilityState), { checked: true });
    const styles = onScreen.getBinding('styles');
    assert.ok(button.props.style.includes(styles.buttonOn), 'green ring');
    assert.equal(tree.root.findAll((node) => node.type === 'View' && node.props.style === styles.dot).length, 1, 'green dot');
    await act(() => button.props.onPress());
    assert.deepEqual(on.calls.set, [[ALICE, false]]);
    assert.deepEqual(onScreen.calls.toasts, [['👋 Down now is off']]);
  } finally { await unmount(tree); }
});

test('the Home button waits until the app has finished opening before it loads anything', async () => {
  const down = downNowMock();
  const screen = realDownNow(down, { '@/lib/startup': { useStartupDone: () => false } });
  const tree = await renderElement(React.createElement(screen.exports.DownNowButton, { visible: true }));
  try {
    assert.deepEqual(down.calls.refresh, []);
    assert.equal(screen.calls.appState.size, 0);
    assert.ok(down.calls.use.every(([, load]) => load === false), 'the shared hook never loads by itself here');
  } finally { await unmount(tree); }
});

test('the Home button checks again when Home comes back on screen and when you come back to the app', async () => {
  const down = downNowMock();
  const screen = realDownNow(down);
  const Button = screen.exports.DownNowButton;
  // Home isn't the page on screen (you're on the camera): nothing yet.
  const tree = await renderElement(React.createElement(Button, { visible: false }));
  try {
    assert.deepEqual(down.calls.refresh, []);
    // Swipe to Home: it checks (the 30-second wait is in refreshDownNow, so this can't ask too often).
    await renderer.act(async () => tree.update(React.createElement(Button, { visible: true })));
    assert.deepEqual(down.calls.refresh, [[ALICE, undefined]]);
    // Back to the app after a while.
    await act(async () => { for (const listener of screen.calls.appState) listener('active'); });
    assert.deepEqual(down.calls.refresh, [[ALICE, undefined], [ALICE, undefined]]);
    // The server answered, so no 30-second retry is running.
    assert.equal(screen.calls.intervals.size, 0);
    // Away from Home: it stops listening.
    await renderer.act(async () => tree.update(React.createElement(Button, { visible: false })));
    assert.equal(screen.calls.appState.size, 0);
  } finally { await unmount(tree); }
});

test('the Home button: a first check that got no answer is tried again every 30 seconds, and then the button shows', async () => {
  // No signal when the app opened: the server hasn't answered at all yet, so there's no button.
  let down = downNowMock({ available: false, checked: false });
  const mock = { ...down };
  // The screen always asks the current stand-in (so the test can make the server answer).
  for (const name of ['useDownNow', 'refreshDownNow', 'setDownNow']) mock[name] = (...args) => down[name](...args);
  const screen = realDownNow(mock);
  const Button = screen.exports.DownNowButton;
  const tree = await renderElement(React.createElement(Button, { visible: true }));
  try {
    assert.equal(tree.toJSON(), null);
    assert.equal(down.calls.refresh.length, 1);
    assert.equal(screen.calls.intervals.size, 1, 'it tries again while Home is on screen');
    const calls = down.calls;
    await act(async () => { for (const retry of screen.calls.intervals.values()) retry(); });
    assert.equal(calls.refresh.length, 2);
    // The server answers (Down now is there, and you're off): the button shows and the retries stop.
    down = downNowMock();
    await renderer.act(async () => tree.update(React.createElement(Button, { visible: true })));
    assert.ok(textOf(tree.toJSON()).includes('🙋'));
    assert.equal(screen.calls.intervals.size, 0);
  } finally { await unmount(tree); }
  // A server that answered "no Down now here" isn't asked again every 30 seconds.
  const none = realDownNow(downNowMock({ available: false, checked: true }));
  const noneTree = await renderElement(React.createElement(none.exports.DownNowButton, { visible: true }));
  assert.equal(none.calls.intervals.size, 0);
  await unmount(noneTree);
});

test('Home puts the 🙋 button at the top right (and Plans 📋 at the top left), and tells both when Home is on screen', () => {
  assert.match(readSource('src/components/home/HomePage.tsx'), /<PageHeader logo left=\{<PlansHomeButton visible=\{visible\} \/>\} right=\{<DownNowButton visible=\{visible\} \/>\} \/>/);
});

// ---------------------------------------------------------------------------
// The friend map
// ---------------------------------------------------------------------------

// Theme colors by name, so a test can tell the green ring from the purple one.
const namedTheme = { colors: new Proxy({}, { get: (_target, name) => String(name) }), font: {}, radius: {}, space: {} };
const baseNative = loadScreen('src/lib/time.ts').modules['react-native'];

function mapScreen(down, { sharing = true, spots, locations }) {
  const channels = [];
  const fits = [];
  class MapView extends React.Component {
    fitToCoordinates(...args) { fits.push(args); }
    render() { return React.createElement('MapView', this.props, this.props.children); }
  }
  const screen = loadScreen('src/app/(app)/map.tsx', {
    react: React,
    // A big phone (932 points high), so the zoom's room for the card is never capped here (the cap for small phones
    // is in tests/frontend/pull-up.test.cjs).
    'react-native': { ...baseNative, Linking: { openSettings() {} }, Dimensions: { get: () => ({ width: 430, height: 932 }) } },
    'react-native-maps': { __esModule: true, default: MapView, Marker: host('Marker') },
    'expo-router': { router: { back() {}, push() {} }, useFocusEffect: (callback) => React.useEffect(callback, [callback]) },
    '@/components/IconButton': { IconButton: host('IconButton') },
    '@/components/SafeEdge': { SafeEdge: host('SafeEdge') },
    '@/components/DownNow': { DownNowRow: host('DownNowRow'), DownNowButton: host('DownNowButton') },
    '@/lib/auth': { useMe: () => ({ userId: ALICE, profile: { ...person(ALICE), location_sharing: sharing }, setProfile() {} }) },
    '@/lib/downNow': down,
    '@/lib/location': { fetchMapLocations: locations ?? (async () => spots), setLocationSharing: async () => null },
    '@/lib/supabase': {
      supabase: {
        channel(name) { const channel = { name, bindings: [], on(kind, filter) { this.bindings.push([kind, filter]); return this; }, subscribe() { return this; } }; channels.push(channel); return channel; },
        removeChannel() {},
      },
    },
    '@/lib/time': { timeAgo: () => '2m' },
    '@/theme': namedTheme,
  });
  return { screen, channels, fits };
}

const spot = (id) => ({ user_id: id, latitude: 43.65, longitude: -79.38, updated_at: '2026-11-27T17:58:00Z', profile: person(id) });
const flat = (style) => (Array.isArray(style) ? Object.assign({}, ...style.flat(Infinity).filter(Boolean)) : style ?? {});

test('the map: a friend who is down gets a green ring and "🟢 Down · …"; a ghost friend who is down is nowhere', async () => {
  // Dan is down but in ghost mode, so the server sends no spot for them (only the friends list shows it).
  const down = downNowMock({ friends: { bob: UNTIL, dan: UNTIL } });
  const { screen, channels } = mapScreen(down, { spots: [spot(ALICE), spot('bob'), spot('cara')] });
  const tree = await renderScreen(screen);
  try {
    const markers = tree.root.findAllByType('Marker');
    assert.deepEqual(markers.map((marker) => marker.findAllByType('Text').map((t) => textOf(t))), [
      ['You', '2m'],
      ['BOB', '2m', '🟢 Down · 45m left'],
      ['CARA', '2m'],
    ]);
    const ring = (marker) => flat(marker.findAllByType('View')[1].props.style).backgroundColor;
    assert.deepEqual(markers.map(ring), ['pink', 'green', 'purple']);
    const all = textOf(tree.toJSON());
    assert.ok(!all.includes('DAN') && !all.includes('dan'), 'a ghost never shows on the map');
    assert.ok(all.includes('2 friends sharing · 1 down now'));
    // The map's own live updates are as before: one channel, on locations only. Down now listens by itself.
    assert.deepEqual(plain(channels.map((channel) => [channel.name.replace(/\d+$/, 'n'), channel.bindings])), [
      ['map-alice-n', [['postgres_changes', { event: '*', schema: 'public', table: 'locations' }]]],
    ]);
    assert.deepEqual(down.calls.listen, [ALICE]);
    // The toggle row sits in the bottom card; sharing is on, so it isn't the ghost-mode wording.
    assert.equal(tree.root.findByType('DownNowRow').props.hiddenOnMap, false);
  } finally { await unmount(tree); }
  assert.equal(down.calls.stops, 1);
});

test('the map: you are down too → your ring is green; in ghost mode the row says so; no Down now → as before', async () => {
  const down = downNowMock({ mine: UNTIL });
  const { screen } = mapScreen(down, { spots: [spot(ALICE), spot('bob')] });
  const tree = await renderScreen(screen);
  try {
    const me = tree.root.findAllByType('Marker')[0];
    assert.equal(flat(me.findAllByType('View')[1].props.style).backgroundColor, 'green');
    assert.ok(textOf(me).includes('🟢 Down · 45m left'));
    assert.ok(textOf(tree.toJSON()).includes('1 friend sharing'));
    assert.ok(!textOf(tree.toJSON()).includes('down now'), 'only friends are counted');
  } finally { await unmount(tree); }

  const ghost = mapScreen(downNowMock({ mine: UNTIL }), { sharing: false, spots: [spot('bob')] });
  const ghostTree = await renderScreen(ghost.screen);
  try {
    assert.equal(ghostTree.root.findByType('DownNowRow').props.hiddenOnMap, true);
  } finally { await unmount(ghostTree); }

  const none = mapScreen(downNowMock({ available: false, friends: { bob: UNTIL } }), { spots: [spot('bob')] });
  const noneTree = await renderScreen(none.screen);
  try {
    const bob = noneTree.root.findAllByType('Marker')[0];
    assert.equal(flat(bob.findAllByType('View')[1].props.style).backgroundColor, 'purple');
    assert.ok(!textOf(noneTree.toJSON()).includes('🟢'));
    assert.ok(textOf(noneTree.toJSON()).includes('1 friend sharing'));
  } finally { await unmount(noneTree); }
});

test('the map: zooming to fit everyone leaves room for the card at the bottom (also when Down now makes it taller)', async () => {
  let answer;
  const locations = () => new Promise((resolve) => { answer = resolve; });
  const { screen, fits } = mapScreen(downNowMock(), { locations });
  const tree = await renderScreen(screen);
  const card = tree.root.findAll((node) => node.type === 'SafeEdge' && node.props.edge === 'bottom')[0];
  const laidOut = (height) => act(async () => card.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 375, height } } }));
  const bottoms = () => fits.map(([, options]) => options.edgePadding.bottom);
  try {
    // The card (with Down now's row) is 330 tall: everyone is fitted above it, with room for a bubble's name tag.
    await laidOut(330);
    assert.deepEqual(fits, []);
    await act(async () => answer([spot(ALICE), spot('bob')]));
    assert.deepEqual(bottoms(), [410]);
    assert.deepEqual(plain(fits[0][0]), [{ latitude: 43.65, longitude: -79.38 }, { latitude: 43.65, longitude: -79.38 }]);
    // A small change (a line of text) doesn't move the map.
    await laidOut(345);
    assert.deepEqual(bottoms(), [410]);
    // Down now's row came in after the first zoom: zoom once more for the taller card…
    await laidOut(450);
    assert.deepEqual(bottoms(), [410, 530]);
    // …but only once, so the map never keeps jumping while you look around.
    await laidOut(600);
    assert.deepEqual(bottoms(), [410, 530]);
  } finally { await unmount(tree); }

  // A small card never leaves less room than before (260).
  const small = mapScreen(downNowMock({ available: false }), { spots: [spot('bob')] });
  const smallTree = await renderScreen(small.screen);
  try {
    assert.deepEqual(small.fits.map(([, options]) => options.edgePadding.bottom), [260]);
  } finally { await unmount(smallTree); }
});

test('the web map lists who is down (read only) and loads it each time it opens', async () => {
  const down = downNowMock({ friends: { bob: UNTIL } });
  const screen = loadScreen('src/app/(app)/map.web.tsx', {
    'expo-router': { router: { back() {}, push() {} }, useFocusEffect: (callback) => React.useEffect(callback, [callback]) },
    '@/components/IconButton': { IconButton: host('IconButton') },
    '@/components/SafeEdge': { SafeEdge: host('SafeEdge') },
    '@/lib/downNow': down,
    '@/lib/location': { fetchMapLocations: async () => [spot('bob'), spot('cara')] },
    '@/lib/time': { timeAgo: () => '2m' },
  });
  const tree = await renderScreen(screen);
  try {
    const rowsShown = tree.root.findAll((node) => node.type === 'Pressable' && node.props.accessibilityRole === 'button').map((row) => row.findAllByType('Text').map((t) => textOf(t)));
    assert.deepEqual(rowsShown, [['BOB', '2m', '🟢 Down now · 45m left'], ['CARA', '2m']]);
    assert.deepEqual(down.calls.refresh, [[ALICE, true]]);
    assert.equal(tree.root.findAllByType('Switch').length, 0, 'no switch on the web');
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// PersonRow's status line and PageHeader's right side
// ---------------------------------------------------------------------------

test('PersonRow shows a status line only when given one', async () => {
  const screen = loadScreen('src/components/PersonRow.tsx', { '@/components/PlusBadge': { PlusBadge: host('PlusBadge') } });
  const withStatus = await renderElement(React.createElement(screen.exports.PersonRow, { person: person('bob'), status: '🟢 Down now · 45m left' }));
  const line = withStatus.root.findAllByType('Text').find((node) => textOf(node) === '🟢 Down now · 45m left');
  assert.ok(line, 'the status line is there');
  assert.equal(line.props.numberOfLines, 1);
  await unmount(withStatus);
  const without = await renderElement(React.createElement(screen.exports.PersonRow, { person: person('bob') }));
  assert.deepEqual(without.root.findAllByType('Text').map((node) => textOf(node)), ['BOB', '@bob']);
  await unmount(without);
});

test('PageHeader shows what the page puts on the right', async () => {
  const screen = loadScreen('src/components/home/PageHeader.tsx', { '@/components/Wordmark': { Wordmark: host('Wordmark') } });
  const tree = await renderElement(React.createElement(screen.exports.PageHeader, { logo: true, right: React.createElement('DownNowButton') }));
  assert.equal(tree.root.findAllByType('DownNowButton').length, 1);
  assert.equal(tree.root.findAllByType('Wordmark').length, 1);
  await unmount(tree);
  const plain = await renderElement(React.createElement(screen.exports.PageHeader, { title: 'Chat' }));
  assert.equal(plain.root.findAllByType('DownNowButton').length, 0);
  await unmount(plain);
});
