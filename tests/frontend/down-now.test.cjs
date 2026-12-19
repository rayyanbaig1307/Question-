const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, loadPure, renderScreen, act, textOf, unmount, readSource, host } = require('./harness.cjs');

// Down now 🟢 on the screens: the friends list (down friends first, with a green line), the real toggle row and Home
// button (src/components/DownNow.tsx), the friend map (green ring and line, never a ghost), the web map, and the two
// small changes it needed (PersonRow's `status`, a spot in Home's header). The rules themselves are on the server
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
    '@/components/FollowButton': { FollowButton: host('FollowButton') },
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
    // No Down now row on My friends any more (the owner, 28 Nov: Home's 🙋 and the map have it), and no Pull up or
    // Plans rows either. The list still listens for changes while it's open.
    assert.equal(tree.root.findAllByType('Switch').length, 0);
    assert.ok(!textOf(tree.toJSON()).includes('Free right now?'));
    for (const name of ['DownNowRow', 'PullUpButton', 'PlansRow']) assert.equal(tree.root.findAllByType(name).length, 0, name);
    assert.deepEqual(down.calls.listen, [ALICE]);
    assert.equal(down.calls.stops, 0);
  } finally { await unmount(tree); }
  assert.equal(down.calls.stops, 1, 'leaving the screen stops listening');
});

test('Friends: with no friends yet (only requests), there is no Down now row – nobody would see it', async () => {
  const component = realDownNow(downNowMock());
  const screen = loadScreen('src/app/(app)/friends.tsx', {
    'expo-router': { router: { push() {} }, useFocusEffect: (callback) => React.useEffect(callback, [callback]) },
    '@/components/FollowButton': { FollowButton: host('FollowButton') },
    '@/components/PersonRow': { PersonRow: host('PersonRow') },
    '@/components/DownNow': component.exports,
    '@/lib/friends': {
      fetchMyFriendLinks: async () => [link('l4', 'eve', ALICE, 'pending'), link('l5', ALICE, 'fay', 'pending')],
      otherPerson: (l, me) => (l.requester_id === me ? l.addressee : l.requester),
      relationFrom: () => ({ kind: 'friends' }),
      searchUsers: async () => [],
      friendsChanged() {},
    },
    '@/lib/invite': { inviteFriends() {} },
    '@/lib/downNow': downNowMock(),
    '@/lib/supabase': { supabase: { channel: () => ({ on() { return this; }, subscribe() { return this; } }), removeChannel() {} } },
  });
  const tree = await renderScreen(screen);
  try {
    assert.deepEqual(rows(tree), [['eve', null], ['fay', null]]);
    assert.equal(tree.root.findAllByType('Switch').length, 0);
    assert.ok(!textOf(tree.toJSON()).includes('Free right now?'));
  } finally { await unmount(tree); }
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

const ON_TOAST = "🟢 You're down for the next hour! Tap again to turn it off.";
const rowOf = (tree) => tree.root.findAllByType('Pressable')[0];

test('the row: off says "Free right now?"; tapping turns it on for alice and says how to turn it off', async () => {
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
    // For screen readers the whole row is the switch: it starts with the words on screen (so Voice Control's "Tap
    // Free right now" works), and the little switch inside is hidden from them so it isn't read twice.
    const row = rowOf(tree);
    assert.equal(row.props.accessibilityRole, 'switch');
    assert.deepEqual(plain(row.props.accessibilityState), { checked: false, disabled: false });
    assert.equal(row.props.accessibilityLabel, "Free right now? Tell your friends you're free for the next hour.");
    assert.equal(toggle.props.accessible, false);
    assert.equal(toggle.props.importantForAccessibility, 'no-hide-descendants');
    assert.equal(toggle.props.accessibilityElementsHidden, true);
    await act(() => toggle.props.onValueChange(true));
    assert.deepEqual(down.calls.set, [[ALICE, true]]);
    assert.deepEqual(screen.calls.toasts, [[ON_TOAST]]);
    assert.deepEqual(screen.calls.alerts, []);
  } finally { await unmount(tree); }
});

test('the row says what it does (and the plain one on the map has no box)', async () => {
  const screen = realDownNow(downNowMock());
  const styles = screen.getBinding('styles');
  for (const words of ["Tell your friends you're free for the next hour."]) {
    const tree = await renderElement(React.createElement(screen.exports.DownNowRow));
    try {
      assert.ok(textOf(tree.toJSON()).includes(words), words);
      assert.equal(rowOf(tree).props.accessibilityLabel, `Free right now? ${words}`);
      assert.ok(!rowOf(tree).props.style.includes(styles.rowPlain));
    } finally { await unmount(tree); }
  }
  const map = await renderElement(React.createElement(screen.exports.DownNowRow, { plain: true }));
  try {
    assert.ok(rowOf(map).props.style.includes(styles.rowPlain), 'no box of its own');
    assert.deepEqual(plain(styles.rowPlain), { backgroundColor: 'transparent', padding: 0 });
    const title = map.root.findAllByType('Text').find((node) => textOf(node) === 'Free right now?');
    assert.equal(title.props.numberOfLines, 1, 'one line, so the card stays small');
  } finally { await unmount(map); }
});

test('the row: on says how long is left; tapping the row turns it off', async () => {
  const down = downNowMock({ mine: new Date(Date.now() + 45 * 60_000 + 20_000).toISOString() });
  const screen = realDownNow(down);
  const tree = await renderElement(React.createElement(screen.exports.DownNowRow));
  try {
    const text = textOf(tree.toJSON());
    assert.ok(text.includes('🟢'));
    assert.ok(text.includes("You're down now"));
    // "45m left" is kept together with a no-break space, so "left" never wraps onto a line of its own.
    assert.ok(text.includes("Friends can see you're free · 45m\u00a0left"));
    assert.equal(tree.root.findByType('Switch').props.value, true);
    assert.equal(rowOf(tree).props.accessibilityLabel, "You're down now, 45m left");
    assert.deepEqual(plain(rowOf(tree).props.accessibilityState), { checked: true, disabled: false });
    await act(() => rowOf(tree).props.onPress());
    assert.deepEqual(down.calls.set, [[ALICE, false]]);
    assert.deepEqual(screen.calls.toasts, [['👋 Down now is off']]);
  } finally { await unmount(tree); }
});

test('the row on the map in ghost mode says friends only see it in their list', async () => {
  const down = downNowMock({ mine: new Date(Date.now() + 45 * 60_000 + 20_000).toISOString() });
  const screen = realDownNow(down);
  const tree = await renderElement(React.createElement(screen.exports.DownNowRow, { hiddenOnMap: true }));
  try {
    assert.ok(textOf(tree.toJSON()).includes('Friends see it in their list, not on the map · 45m\u00a0left'));
  } finally { await unmount(tree); }
});

test('a "no" from the server says what couldn\'t be done ("Could not turn on Down now") with the reason, and no toast', async () => {
  const limit = "You've turned on Down now a lot this hour – try again a bit later.";
  const down = downNowMock({ setDownNow: async () => { throw new Error(limit); } });
  const screen = realDownNow(down);
  const tree = await renderElement(React.createElement(screen.exports.DownNowRow));
  try {
    await act(() => tree.root.findByType('Switch').props.onValueChange(true));
    assert.deepEqual(screen.calls.alerts, [['Could not turn on Down now', limit]]);
    assert.deepEqual(screen.calls.toasts, []);
    assert.equal(tree.root.findByType('Switch').props.disabled, false, 'ready for another try');
  } finally { await unmount(tree); }
  // Turning it off: "Could not turn off Down now".
  const on = downNowMock({ mine: UNTIL, setDownNow: async () => { throw new Error('No signal'); } });
  const onScreen = realDownNow(on);
  const onTree = await renderElement(React.createElement(onScreen.exports.DownNowRow));
  try {
    await act(() => onTree.root.findByType('Switch').props.onValueChange(false));
    assert.deepEqual(onScreen.calls.alerts, [['Could not turn off Down now', 'No signal']]);
  } finally { await unmount(onTree); }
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

test('the Home button: 🙋, a green ring and the time left when on, and one tap turns it on or off', async () => {
  const off = downNowMock();
  const offScreen = realDownNow(off);
  let tree = await renderElement(React.createElement(offScreen.exports.DownNowButton));
  try {
    const button = tree.root.findByProps({ accessibilityRole: 'switch' });
    assert.equal(button.props.accessibilityLabel, 'Down now');
    assert.equal(button.props.accessibilityHint, "Tells your friends you're free for the next hour");
    assert.deepEqual(plain(button.props.accessibilityState), { checked: false });
    assert.ok(textOf(tree.toJSON()).includes('🙋'));
    // The emoji is an icon in a 40pt circle: it never grows with the phone's text size.
    assert.equal(tree.root.findAllByType('Text').find((node) => textOf(node) === '🙋').props.allowFontScaling, false);
    await act(() => button.props.onPress());
    assert.deepEqual(off.calls.set, [[ALICE, true]]);
    assert.deepEqual(offScreen.calls.toasts, [[ON_TOAST]]);
  } finally { await unmount(tree); }

  const on = downNowMock({ mine: new Date(Date.now() + 45 * 60_000 + 20_000).toISOString() });
  const onScreen = realDownNow(on);
  tree = await renderElement(React.createElement(onScreen.exports.DownNowButton));
  try {
    const button = tree.root.findByProps({ accessibilityRole: 'switch' });
    assert.equal(button.props.accessibilityLabel, 'Down now, 45m left');
    assert.equal(button.props.accessibilityHint, 'Turns it off');
    assert.deepEqual(plain(button.props.accessibilityState), { checked: true });
    const styles = onScreen.getBinding('styles');
    assert.ok(button.props.style.includes(styles.buttonOn), 'green ring');
    // A green pill with the time left ("45m", black words), not a dot like 📋's "something new".
    const pill = tree.root.findAll((node) => node.type === 'View' && node.props.style === styles.timeBadge);
    assert.equal(pill.length, 1, 'the time pill');
    const pillText = pill[0].findByType('Text');
    assert.equal(textOf(pillText), '45m');
    assert.equal(pillText.props.allowFontScaling, false);
    assert.equal(styles.timeBadgeText.color, onScreen.modules['@/theme'].colors.black);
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

test('Home puts the 🙋 button at the top right (after Plans 📋, before the Inbox bell), and tells both when Home is on screen', () => {
  // (Home's new top, 7 Dec 2026: the logo on the left, the round buttons on the right.)
  const home = readSource('src/components/home/HomePage.tsx');
  const top = home.slice(home.indexOf('<TabHeader'), home.lastIndexOf('<FlatList'));
  assert.match(top, /<TabHeader\s+logo\s+right=\{/);
  assert.match(top, /<PlansHomeButton visible=\{visible\} onOpen=\{onPlans\} \/>\s*<DownNowButton visible=\{visible\} \/>[\s\S]*<CircleButton/);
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
    // The toggle row sits in the bottom card, without a box of its own (like the row under it); sharing is on, so it
    // isn't the ghost-mode wording. The map has no friends count for it (the title pill counts who's on the map).
    const row = tree.root.findByType('DownNowRow');
    assert.equal(row.props.hiddenOnMap, false);
    assert.equal(row.props.plain, true);
    assert.equal(row.props.friendsDown, undefined);
    // The title pill and the name tags are always dark, so their words are white in every theme (also Light).
    const styles = screen.getBinding('styles');
    assert.equal(styles.title.color, 'white');
    assert.equal(styles.subtitle.color, 'white');
    assert.equal(styles.labelTime.color, 'white');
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

test('the map: folded, the slim bar still says whether friends can see you and whether you are down', async () => {
  const bar = (tree) => tree.root.find((node) => node.type === 'Pressable' && / options$/.test(node.props.accessibilityLabel ?? ''));
  const { screen } = mapScreen(downNowMock({ mine: UNTIL }), { spots: [spot(ALICE), spot('bob')] });
  let tree = await renderScreen(screen);
  try {
    await act(() => bar(tree).props.onPress());
    assert.equal(bar(tree).props.accessibilityLabel, 'Show options');
    // Each part stays in one piece (no-break spaces inside it), so a line only breaks at a "·" – never between 🟢
    // and "You're down".
    const line = bar(tree).findAllByType('Text')[0];
    assert.equal(textOf(line), "👀\u00a0Friends\u00a0can\u00a0see\u00a0you · 🟢\u00a0You're\u00a0down");
    // Screen readers get ordinary words.
    assert.deepEqual(plain(bar(tree).props.accessibilityValue), { text: "👀 Friends can see you. 🟢 You're down" });
    // The Down now row is in the open card only.
    assert.equal(tree.root.findAllByType('DownNowRow').length, 0);
    // Two lines at most (big text), never cut off in the middle of the card.
    assert.equal(line.props.numberOfLines, 2);
  } finally { await unmount(tree); }

  // Hidden (ghost mode) but down: friends still see you're down in their list, so it says hidden *on the map*.
  const ghost = mapScreen(downNowMock({ mine: UNTIL }), { sharing: false, spots: [spot('bob')] });
  tree = await renderScreen(ghost.screen);
  try {
    await act(() => bar(tree).props.onPress());
    assert.equal(textOf(bar(tree)).replace(/\u00a0/g, ' '), "🙈 Hidden on the map · 🟢 You're down");
  } finally { await unmount(tree); }
});

test('the map: the first zoom (your own area, since 18 Dec 2026) leaves room for the card at the bottom, and follows it when it changes a lot', async () => {
  let answer;
  const locations = () => new Promise((resolve) => { answer = resolve; });
  const { screen, fits } = mapScreen(downNowMock(), { locations });
  const tree = await renderScreen(screen);
  // The box at the bottom that holds the card (it slides when the card folds or opens).
  const card = tree.root.find((node) => node.type === 'AnimatedView' && node.props.onLayout);
  const laidOut = (height) => act(async () => card.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 375, height } } }));
  const bottoms = () => fits.map(([, options]) => options.edgePadding.bottom);
  try {
    // The card (with Down now's row) is 330 tall: your own area (your spot is on the list) is fitted above it, with
    // room for a bubble's name tag.
    await laidOut(330);
    assert.deepEqual(fits, []);
    await act(async () => answer([spot(ALICE), spot('bob')]));
    assert.deepEqual(bottoms(), [410]);
    const area = plain(fits[0][0]).map(({ latitude, longitude }) => [latitude.toFixed(2), longitude.toFixed(2)]);
    assert.deepEqual(area, [['43.77', '-79.50'], ['43.53', '-79.26']]);
    // Our own zoom ending doesn't count as you moving the map.
    await act(() => tree.root.findByType('MapView').props.onRegionChangeComplete({}, { isGesture: false }));
    // A small change (a line of text) doesn't move the map.
    await laidOut(345);
    assert.deepEqual(bottoms(), [410]);
    // Down now's row came in after the first zoom: zoom again for the taller card…
    await laidOut(450);
    assert.deepEqual(bottoms(), [410, 530]);
    // …and again when the card folds down to a slim bar (the bubbles get the room).
    await laidOut(110);
    assert.deepEqual(bottoms(), [410, 530, 190]);
    // Once you move the map yourself, it stays where you put it, whatever the card does.
    await act(() => tree.root.findByType('MapView').props.onRegionChangeComplete({}, { isGesture: true }));
    await laidOut(450);
    assert.deepEqual(bottoms(), [410, 530, 190]);
  } finally { await unmount(tree); }

  // Before the card has been measured, the zoom leaves as much room as it always did (260).
  const small = mapScreen(downNowMock({ available: false }), { spots: [spot('bob')] });
  const smallTree = await renderScreen(small.screen);
  try {
    assert.deepEqual(small.fits.map(([, options]) => options.edgePadding.bottom), [260]);
  } finally { await unmount(smallTree); }
});

test('the web map lists who is down first (read only), counts them, and loads it each time it opens', async () => {
  // Dan and Bob are down; Cara and Eve aren't. Down friends go first, each keeping its place otherwise.
  const down = downNowMock({ friends: { bob: UNTIL, dan: UNTIL } });
  const screen = loadScreen('src/app/(app)/map.web.tsx', {
    'expo-router': { router: { back() {}, push() {} }, useFocusEffect: (callback) => React.useEffect(callback, [callback]) },
    '@/components/IconButton': { IconButton: host('IconButton') },
    '@/components/SafeEdge': { SafeEdge: host('SafeEdge') },
    '@/lib/downNow': down,
    '@/lib/location': { fetchMapLocations: async () => [spot('cara'), spot('bob'), spot('eve'), spot('dan')] },
    '@/lib/time': { timeAgo: () => '2m' },
    '@/theme': namedTheme,
  });
  const tree = await renderScreen(screen);
  try {
    const friendRows = tree.root.findAll((node) => node.type === 'Pressable' && node.props.accessibilityRole === 'button');
    const rowsShown = friendRows.map((row) => row.findAllByType('Text').map((t) => textOf(t)));
    assert.deepEqual(rowsShown, [
      ['BOB', '2m', '🟢 Down now · 45m left'],
      ['DAN', '2m', '🟢 Down now · 45m left'],
      ['CARA', '2m'],
      ['EVE', '2m'],
    ]);
    // Screen readers hear it too.
    assert.deepEqual(friendRows.map((row) => row.props.accessibilityLabel), [
      'BOB, seen 2m, Down now · 45m left', 'DAN, seen 2m, Down now · 45m left', 'CARA, seen 2m', 'EVE, seen 2m',
    ]);
    assert.ok(textOf(tree.toJSON()).includes('4 friends sharing · 2 down now'));
    const styles = screen.getBinding('styles');
    assert.equal(styles.title.color, 'white');
    assert.equal(styles.subtitle.color, 'white');
    assert.equal(styles.rowDown.color, 'greenText');
    assert.deepEqual(down.calls.refresh, [[ALICE, true]]);
    assert.equal(tree.root.findAllByType('Switch').length, 0, 'no switch on the web');
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// PersonRow's status line
// ---------------------------------------------------------------------------

test('PersonRow shows a status line only when given one, and screen readers hear it too', async () => {
  const screen = loadScreen('src/components/PersonRow.tsx', { '@/components/PlusBadge': { PlusBadge: host('PlusBadge') }, '@/theme': namedTheme });
  const withStatus = await renderElement(React.createElement(screen.exports.PersonRow, { person: person('bob'), status: '🟢 Down now · 45m left' }));
  const line = withStatus.root.findAllByType('Text').find((node) => textOf(node) === '🟢 Down now · 45m left');
  assert.ok(line, 'the status line is there');
  assert.equal(line.props.numberOfLines, 1);
  // The darker green for words (easy to read on the pale Light cards).
  assert.equal(line.props.style.color, 'greenText');
  // The label replaces the words inside for screen readers, so it says the status too.
  const open = (tree) => tree.root.findAll((node) => node.type === 'Pressable')[0];
  assert.equal(open(withStatus).props.accessibilityLabel, 'Open @bob. Down now · 45m left');
  await unmount(withStatus);
  const without = await renderElement(React.createElement(screen.exports.PersonRow, { person: person('bob') }));
  assert.deepEqual(without.root.findAllByType('Text').map((node) => textOf(node)), ['BOB', '@bob']);
  assert.equal(open(without).props.accessibilityLabel, 'Open @bob');
  await unmount(without);
});

test('Light theme: the green for words is dark enough to read on the cards; Dark keeps its bright green', () => {
  const source = readSource('src/theme.ts');
  assert.match(source, /const dark = \{[\s\S]*?greenText: '#00BA7C'/);
  assert.match(source, /const light: typeof dark = \{[\s\S]*?greenText: '#00875A'/);
  // The status lines use it (My friends, the web map, the Pull up invite list).
  for (const file of ['src/components/PersonRow.tsx', 'src/app/(app)/map.web.tsx', 'src/app/(app)/pull-up/new.tsx']) {
    assert.match(readSource(file), /color: colors\.greenText/, file);
  }
});


// 🔁 The owner, 19 Dec 2026: on Home's Pull up tab, going to another tab and back lost the friend on the map. Apple's
// map can drop its bubbles when it is hidden and shown again, so each time the tab comes back the map is drawn fresh
// (a new MapView), starting where you left it, with the friends on it.
test('Pull up tab: coming back to the map draws it fresh where you left it, with the friends still on it', async () => {
  const down = downNowMock();
  const { screen } = mapScreen(down, { spots: [spot(ALICE), spot('bob')] });
  const View = screen.exports.FriendMapView;
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(View, { embedded: true, active: true })); });
  try {
    const first = tree.root.findByType('MapView');
    const mapClass = () => tree.root.find((node) => typeof node.type === 'function' && node.type.name === 'MapView').instance;
    const firstMap = mapClass();
    const left = { latitude: 43.7, longitude: -79.4, latitudeDelta: 0.1, longitudeDelta: 0.1 };
    await act(async () => { first.props.onRegionChangeComplete(left, { isGesture: true }); });
    // Away (another tab): a hidden map's size-0 place is not kept.
    await act(async () => { tree.update(React.createElement(View, { embedded: true, active: false })); });
    await act(async () => {
      tree.root.findByType('MapView').props.onRegionChangeComplete({ latitude: 0, longitude: 0, latitudeDelta: 0, longitudeDelta: 0 }, {});
    });
    // Back on Pull up.
    await act(async () => { tree.update(React.createElement(View, { embedded: true, active: true })); });
    const again = tree.root.findByType('MapView');
    assert.notEqual(mapClass(), firstMap, 'a new map');
    assert.deepEqual(again.props.initialRegion, left, 'where you left it');
    assert.deepEqual(tree.root.findAllByType('Marker').map((m) => m.props.coordinate && m.findAllByType('Text').map((t) => textOf(t))[0]), ['You', 'BOB']);
  } finally { await unmount(tree); }
});

test('Pull up tab: left before the first zoom settled → coming back zooms to your area again (not a stranger city)', async () => {
  const down = downNowMock();
  const { screen, fits } = mapScreen(down, { spots: [spot(ALICE), spot('bob')] });
  const View = screen.exports.FriendMapView;
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(View, { embedded: true, active: true })); });
  try {
    const before = fits.length;
    // Away before the map ever reported a settled place, then back.
    await act(async () => { tree.update(React.createElement(View, { embedded: true, active: false })); });
    await act(async () => { tree.update(React.createElement(View, { embedded: true, active: true })); });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    assert.ok(fits.length > before, 'zoomed again on the new map');
  } finally { await unmount(tree); }
});
