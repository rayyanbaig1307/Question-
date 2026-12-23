const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, renderScreen, act, unmount, host, textOf, button } = require('./harness.cjs');

// 🌍 World map, part 1: the friend map's place title, the whole-world and back-to-me buttons, rough areas, the
// check-in entry points and the location intro; the rough-area switch in Settings; the intro pages themselves;
// the check-in spot bar, the "Post" step, the Check-ins list and My map.
const plain = value => JSON.parse(JSON.stringify(value));
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const texts = tree => tree.root.findAllByType('Text').map(textOf);
const byLabel = (tree, label) => tree.root.findAll(node => typeof node.type === 'string' && typeof node.props.onPress === 'function'
  && (label instanceof RegExp ? label.test(node.props.accessibilityLabel ?? '') : node.props.accessibilityLabel === label))[0];
const person = id => ({ id, username: id, display_name: id.toUpperCase(), avatar_path: null });
const spot = (id, changes = {}) => ({ user_id: id, latitude: 43.5, longitude: -79.9, updated_at: '2026-11-30T10:00:00Z', profile: person(id), ...changes });
const checkIn = (changes = {}) => ({
  id: 'c1', user_id: 'bob', photo_path: 'bob/p.jpg', place_name: 'Kelso Beach', area_name: 'Milton', latitude: 43.5, longitude: -79.9, rough: false,
  audience: null, created_at: '2026-11-30T10:00:00Z', expires_at: '2026-12-01T10:00:00Z', mine: false, username: 'bob', display_name: 'Bob',
  avatar_path: null, my_reaction: null, reactions: null, ...changes,
});

// ---------------------------------------------------------------------------
// The friend map
// ---------------------------------------------------------------------------
function mapScreen({ sharing = true, spots = [], os = 'ios', checkIns = null, settings = null, introSeen = true, neverAsked = false, title = 'Milton', here = null, globe = false, down = [], insets = null } = {}) {
  const calls = { camera: [], region: [], fits: [], pushed: [], toasts: [], seen: [], stopped: [], shared: [], whereAmI: 0 };
  class MapView extends React.Component {
    fitToCoordinates(...args) { calls.fits.push(args); }
    animateCamera(...args) { calls.camera.push(args); }
    animateToRegion(...args) { calls.region.push(args); }
    // Where a place is on the screen (a simple pretend map: 1000 points for each degree).
    async pointForCoordinate({ latitude, longitude }) { return { x: 100 + (longitude + 79.9) * 1000, y: 400 - (latitude - 43.5) * 1000 }; }
    render() { return React.createElement('MapView', this.props, this.props.children); }
  }
  const native = loadScreen('src/lib/time.ts').modules['react-native'];
  let profile = { ...person('alice'), location_sharing: sharing };
  const screen = loadScreen('src/app/(app)/map.tsx', {
    'react-native': { ...native, Platform: { OS: os }, Linking: { openSettings() {} }, Dimensions: { get: () => ({ width: 390, height: 844 }) } },
    'react-native-maps': { __esModule: true, default: MapView, Marker: host('Marker'), Circle: host('Circle') },
    'expo-router': { router: { back() {}, push: to => calls.pushed.push(to) }, useFocusEffect: callback => React.useEffect(callback, [callback]) },
    '@/components/IconButton': { IconButton: host('IconButton') },
    '@/components/SafeEdge': { SafeEdge: host('SafeEdge') },
    '@/components/DownNow': { DownNowRow: host('DownNowRow') },
    '@/components/Overlays': { useOverlays: () => ({ showToast: message => calls.toasts.push(message), showOptions() {} }) },
    '@/lib/auth': { useMe: () => ({ userId: 'alice', profile, setProfile: next => { profile = next; } }) },
    '@/lib/location': { fetchMapLocations: async () => spots, setLocationSharing: async (me, share) => { calls.shared.push([me, share]); return { ...profile, location_sharing: share }; } },
    '@/lib/worldMap': {
      // `here` may be a function (a test that decides when the phone answers).
      whereAmI: async () => { calls.whereAmI += 1; return typeof here === 'function' ? here() : here; }, locationNeverAsked: async () => neverAsked,
      useLocationSettings: () => ({ settings, setSettings() {}, reload() {} }),
    },
    '@/lib/mapTitle': { useMapTitle: () => ({ title, mapStopped: region => calls.stopped.push(region) }) },
    '@/lib/locationIntro': { mapIntroSeen: async () => introSeen, markMapIntroSeen: async id => { calls.seen.push(id); } },
    '@/lib/checkIns': { useCheckIns: () => ({ list: checkIns, available: Array.isArray(checkIns), reload() {} }) },
    '@/lib/supabase': { supabase: { channel() { return { on() { return this; }, subscribe() { return this; } }; }, removeChannel() {} } },
    '@/lib/time': { timeAgo: () => '2m' },
    // 🌍 The drawn globe: only in the tests that ask for it (a stand-in that shows what it was given).
    ...(insets ? { 'react-native-safe-area-context': { useSafeAreaInsets: () => insets } } : {}),
    ...(globe ? { '@/components/globe/GlobeViewSafe': { GLOBE_AVAILABLE: true, Globe: host('Globe') } } : {}),
    ...(down.length ? { '@/lib/downNow': { useDownNow: () => ({ available: true, mine: null, friends: new Map(down.map(id => [id, '2026-11-30T12:00:00Z'])) }), listenForDownNow: () => () => {}, downLabel: () => 'down' } } : {}),
  });
  return { screen, calls };
}
const render = async screen => { const tree = await renderScreen(screen); await act(flush); return tree; };

test('the map says where you are looking, big, and hands every stop of the map to the place lookup', async () => {
  const { screen, calls } = mapScreen({ spots: [spot('alice')] });
  const tree = await render(screen);
  try {
    const title = tree.root.findAll(node => node.type === 'Text' && node.props.accessibilityRole === 'header')[0];
    assert.equal(textOf(title), 'Milton');
    assert.equal(title.props.accessibilityLabel, 'Looking at Milton');
    await act(() => tree.root.findByType('MapView').props.onRegionChangeComplete({ latitude: 1, longitude: 2, latitudeDelta: 0.5, longitudeDelta: 0.5 }));
    assert.deepEqual(plain(calls.stopped), [{ latitude: 1, longitude: 2, latitudeDelta: 0.5, longitudeDelta: 0.5 }]);
  } finally { await unmount(tree); }
});

test('on an iPhone the map is always Apple\'s 3D globe map (never the flat one); 🌍 flies out to the whole Earth over where you are', async () => {
  const { screen, calls } = mapScreen({ spots: [spot('alice', { latitude: 43.5, longitude: -79.9 })] });
  const tree = await render(screen);
  try {
    const map = () => tree.root.findByType('MapView');
    // From the first moment, before any button.
    assert.equal(map().props.mapType, 'hybridFlyover');
    await act(() => byLabel(tree, 'See the whole world').props.onPress());
    const [[camera]] = calls.camera;
    assert.deepEqual(plain(camera.center), { latitude: 43.5, longitude: -79.9 });
    assert.ok(camera.altitude >= 15_000_000, 'far enough out to see the whole globe');
    // Far out or right down at the streets: it is the same 3D map all the way (one zoom, no switch).
    await act(() => map().props.onRegionChangeComplete({ latitude: 0, longitude: 0, latitudeDelta: 90, longitudeDelta: 90 }));
    assert.equal(map().props.mapType, 'hybridFlyover');
    await act(() => map().props.onRegionChangeComplete({ latitude: 0, longitude: 0, latitudeDelta: 0.01, longitudeDelta: 0.01 }));
    assert.equal(map().props.mapType, 'hybridFlyover');
    // Our own drawn globe is not used.
    assert.equal(tree.root.findAllByType('Globe').length, 0);
  } finally { await unmount(tree); }
});

// Where the logo's letters and the word "Legal" really are for a box placed `bottom` points up (measured on an
// iPhone: the logo's letters are 12.5 tall and float 13.5 above the bottom of their box; "Legal" is 8.5 tall and
// sits on the bottom of its box).
const logoLetters = bottom => ({ from: bottom + 13.5, to: bottom + 13.5 + 12.5, middle: bottom + 13.5 + 6.25 });
const legalWord = bottom => ({ from: bottom, to: bottom + 8.5, middle: bottom + 4.25 });

test('Apple\'s logo and its Legal link: one in each bottom corner under the card, the same distance from each side and on the same line', async () => {
  // A phone with a home line (34 points under the card).
  const tall = mapScreen({ spots: [spot('alice')], checkIns: [checkIn()], insets: { top: 47, bottom: 34, left: 0, right: 0 } });
  let tree = await render(tall.screen);
  try {
    const map = () => tree.root.findByType('MapView');
    const card = () => tree.root.findAll(node => typeof node.props.onLayout === 'function' && node.props.pointerEvents === 'box-none')[0];
    await act(() => card().props.onLayout({ nativeEvent: { layout: { height: 300 } } }));
    const logo = map().props.appleLogoInsets;
    const legal = map().props.legalLabelInsets;
    // Symmetrical: the Legal link as far from the left as the logo is from the right.
    assert.ok(logo.right > 0 && !logo.left, 'the logo on the right');
    assert.ok(legal.left > 0 && !legal.right, 'the Legal link on the left');
    assert.equal(legal.left, logo.right);
    // On one line: what you SEE of each is centred in the middle of the 34-point strip (to within a point)…
    assert.ok(Math.abs(logoLetters(logo.bottom).middle - 17) <= 1, `logo centred at ${logoLetters(logo.bottom).middle}`);
    assert.ok(Math.abs(legalWord(legal.bottom).middle - 17) <= 1, `Legal centred at ${legalWord(legal.bottom).middle}`);
    // …and all of it inside the strip: clear of the card above (it starts 34 up) and of the screen's edge.
    for (const seen of [logoLetters(logo.bottom), legalWord(legal.bottom)]) assert.ok(seen.from >= 4 && seen.to <= 30);
    // The map reads 0 as "not set": never 0.
    assert.ok(logo.bottom !== 0 && legal.bottom !== 0);
    // They stay there whatever the card does.
    await act(() => card().props.onLayout({ nativeEvent: { layout: { height: 130 } } }));
    assert.deepEqual(plain(map().props.appleLogoInsets), plain(logo));
    assert.deepEqual(plain(map().props.legalLabelInsets), plain(legal));
  } finally { await unmount(tree); }
  // A phone with no home line: nothing under the card, so side by side just above it on the right, on one line,
  // moving with the card.
  const small = mapScreen({ spots: [spot('alice')], checkIns: [checkIn()] });
  tree = await render(small.screen);
  try {
    const map = () => tree.root.findByType('MapView');
    const card = () => tree.root.findAll(node => typeof node.props.onLayout === 'function' && node.props.pointerEvents === 'box-none')[0];
    await act(() => card().props.onLayout({ nativeEvent: { layout: { height: 300 } } }));
    const logo = map().props.appleLogoInsets;
    const legal = map().props.legalLabelInsets;
    // In the Check-ins button's row (its middle is 36 under the top of the 300-point bottom area).
    assert.ok(Math.abs(logoLetters(logo.bottom).middle - 264) <= 1);
    assert.ok(Math.abs(legalWord(legal.bottom).middle - 264) <= 1);
    assert.ok(legal.right > logo.right + 40, 'the Legal link sits to the left of the logo, not on it');
    await act(() => card().props.onLayout({ nativeEvent: { layout: { height: 130 } } }));
    assert.ok(Math.abs(logoLetters(map().props.appleLogoInsets.bottom).middle - 94) <= 1, 'it follows the card down');
  } finally { await unmount(tree); }
});

test('🌍 on other phones: the flat map zooms all the way out (no satellite switch)', async () => {
  const { screen, calls } = mapScreen({ os: 'android', spots: [spot('alice')] });
  const tree = await render(screen);
  try {
    await act(() => byLabel(tree, 'See the whole world').props.onPress());
    assert.equal(tree.root.findByType('MapView').props.mapType, 'standard');
    assert.equal(calls.camera.length, 0);
    assert.ok(calls.region[0][0].latitudeDelta >= 100);
  } finally { await unmount(tree); }
});

// ---- Our own drawn 3D globe 🌍. It is SWITCHED OFF in the app (the owner picked Apple's own 3D map, 30 Nov):
// these keep it working for the day it is switched on again (they run with it on). ---------------------------------
const globeOf = tree => tree.root.findAllByType('Globe')[0];
const header = tree => tree.root.findAll(node => node.type === 'Text' && node.props.accessibilityRole === 'header')[0];

test('🌍 opens our own drawn globe: it faces you, has everyone on it (you first), the title says Earth, and the map under it is left alone', async () => {
  const { screen, calls } = mapScreen({
    globe: true, down: ['cara'],
    spots: [spot('bob', { latitude: 51.5, longitude: -0.1 }), spot('alice', { latitude: 43.5, longitude: -79.9 }), spot('cara', { latitude: -33.9, longitude: 151.2 })],
  });
  const tree = await render(screen);
  try {
    assert.equal(globeOf(tree), undefined, 'no globe until you ask for it');
    await act(() => byLabel(tree, 'See the whole world').props.onPress());
    const globe = globeOf(tree);
    assert.ok(globe, 'the globe is on screen');
    assert.deepEqual(plain(globe.props.start), { latitude: 43.5, longitude: -79.9 });
    assert.deepEqual(plain(globe.props.people.map(one => [one.id, one.name, one.me, one.down])), [
      ['alice', 'You', true, false], ['bob', 'BOB', false, false], ['cara', 'CARA', false, true],
    ]);
    assert.ok(globe.props.clearTop > 100, 'room for the close button and the title');
    assert.equal(textOf(header(tree)), 'Earth');
    assert.ok(texts(tree).includes('Spin it · Tap a place to go there'));
    // The map under it: left alone, no flying about.
    assert.equal(tree.root.findByType('MapView').props.mapType, 'hybridFlyover');
    assert.equal(calls.camera.length + calls.region.length, 0);
    // 🌍 again: back to the map as it was.
    await act(() => byLabel(tree, 'Back to the map').props.onPress());
    assert.equal(globeOf(tree), undefined);
    assert.equal(textOf(header(tree)), 'Milton');
    assert.ok(byLabel(tree, 'See the whole world'));
  } finally { await unmount(tree); }
});

test('🌍 tapping a place on the globe opens the normal map there (about a country); a bubble opens it close in', async () => {
  const { screen, calls } = mapScreen({ globe: true, spots: [spot('alice'), spot('bob', { latitude: 48.8, longitude: 2.3 })] });
  const tree = await render(screen);
  try {
    await act(() => byLabel(tree, 'See the whole world').props.onPress());
    await act(() => globeOf(tree).props.onGo({ latitude: -25, longitude: 134 }, false));
    assert.equal(globeOf(tree), undefined, 'the globe closes');
    let [region, ms] = calls.region.at(-1);
    assert.deepEqual([region.latitude, region.longitude], [-25, 134]);
    assert.ok(region.latitudeDelta >= 5 && region.latitudeDelta <= 30, 'about a country');
    assert.ok(ms > 0);
    await act(() => byLabel(tree, 'See the whole world').props.onPress());
    await act(() => globeOf(tree).props.onGo({ latitude: 48.8, longitude: 2.3 }, true));
    [region] = calls.region.at(-1);
    assert.deepEqual([region.latitude, region.longitude], [48.8, 2.3]);
    assert.ok(region.latitudeDelta <= 1, 'close in on the friends');
    assert.equal(globeOf(tree), undefined);
  } finally { await unmount(tree); }
});

test('🌍 the card folds down while the globe is open (so the ball has room) and is back as you left it afterwards', async () => {
  const { screen } = mapScreen({ globe: true, spots: [spot('alice')] });
  const tree = await render(screen);
  try {
    assert.ok(byLabel(tree, 'Hide options'), 'the card starts open');
    await act(() => byLabel(tree, 'See the whole world').props.onPress());
    assert.ok(byLabel(tree, 'Show options'), 'folded on the globe');
    assert.equal(byLabel(tree, 'Hide options'), undefined);
    await act(() => globeOf(tree).props.onGo({ latitude: 0, longitude: 0 }, false));
    assert.ok(byLabel(tree, 'Hide options'), 'open again on the map');
  } finally { await unmount(tree); }
});

test('🌍 pinching the normal map all the way out opens the globe, facing where you were looking; just being far out does not', async () => {
  const { screen } = mapScreen({ globe: true, sharing: false, spots: [spot('bob')] });
  const tree = await render(screen);
  try {
    const map = () => tree.root.findByType('MapView');
    const far = { latitude: 12, longitude: 34, latitudeDelta: 120, longitudeDelta: 120 };
    // The map's own first look is the whole world: that is not you.
    await act(() => map().props.onRegionChangeComplete(far));
    assert.equal(globeOf(tree), undefined);
    // One finger moving the map far out: not a pinch.
    await act(() => map().props.onTouchStart({ nativeEvent: { pageX: 10, pageY: 10, touches: [{}] } }));
    await act(() => map().props.onRegionChangeComplete(far));
    assert.equal(globeOf(tree), undefined);
    // Two fingers, not far out yet: still the map.
    await act(() => map().props.onTouchStart({ nativeEvent: { pageX: 10, pageY: 10, touches: [{}, {}] } }));
    await act(() => map().props.onRegionChangeComplete({ ...far, latitudeDelta: 40, longitudeDelta: 40 }));
    assert.equal(globeOf(tree), undefined);
    // Two fingers and all the way out: the globe (you're hidden, so it faces where the map was looking).
    await act(() => map().props.onRegionChangeComplete(far));
    assert.ok(globeOf(tree));
    assert.deepEqual(plain(globeOf(tree).props.start), { latitude: 12, longitude: 34 });
    // On the globe, the map under it settling does nothing.
    await act(() => map().props.onRegionChangeComplete({ ...far, latitudeDelta: 2, longitudeDelta: 2 }));
    assert.ok(globeOf(tree));
  } finally { await unmount(tree); }
  // Android's map says itself when a move was a finger.
  const android = mapScreen({ globe: true, os: 'android', spots: [spot('alice')] });
  const droid = await render(android.screen);
  try {
    const map = () => droid.root.findByType('MapView');
    await act(() => map().props.onRegionChangeComplete({ latitude: 0, longitude: 0, latitudeDelta: 130, longitudeDelta: 130 }, { isGesture: false }));
    assert.equal(globeOf(droid), undefined);
    await act(() => map().props.onRegionChangeComplete({ latitude: 0, longitude: 0, latitudeDelta: 130, longitudeDelta: 130 }, { isGesture: true }));
    assert.ok(globeOf(droid));
  } finally { await unmount(droid); }
});

test('🌍 "Back to me" on the globe closes it and flies to you; a globe that cannot be drawn gives way to the old whole-world view', async () => {
  const { screen, calls } = mapScreen({ globe: true, spots: [spot('alice', { latitude: 10, longitude: 20 })] });
  const tree = await render(screen);
  try {
    await act(() => byLabel(tree, 'See the whole world').props.onPress());
    await act(() => byLabel(tree, 'Back to me').props.onPress());
    assert.equal(globeOf(tree), undefined);
    assert.deepEqual([calls.region.at(-1)[0].latitude, calls.region.at(-1)[0].longitude], [10, 20]);
    // The drawing fails: the globe goes, the normal map is back.
    await act(() => byLabel(tree, 'See the whole world').props.onPress());
    await act(() => globeOf(tree).props.onBroken());
    assert.equal(globeOf(tree), undefined);
    assert.ok(byLabel(tree, 'Hide options'), 'the card is back');
    // 🌍 now does it the normal way (an iPhone: Apple's own globe, flown out to the whole Earth).
    await act(() => byLabel(tree, 'See the whole world').props.onPress());
    assert.equal(globeOf(tree), undefined);
    assert.equal(tree.root.findByType('MapView').props.mapType, 'hybridFlyover');
    assert.equal(calls.camera.length, 1);
  } finally { await unmount(tree); }
});

// 🏙️ The map opens on your own area, about a city (18 Dec 2026), not zoomed out to fit friends all over the world.
const corners = fit => plain(fit[0]).map(({ latitude, longitude }) => [Number(latitude.toFixed(2)), Number(longitude.toFixed(2))]);

test('the map opens on your area (about a city) around your own spot – not on everyone, even with friends far away', async () => {
  const { screen, calls } = mapScreen({ spots: [spot('alice', { latitude: 10, longitude: 20 }), spot('bob', { latitude: 51.5, longitude: -0.1 })] });
  const tree = await render(screen);
  try {
    assert.equal(calls.fits.length, 1, 'one first zoom');
    assert.deepEqual(corners(calls.fits[0]), [[10.12, 19.88], [9.88, 20.12]]);
    // Your spot is enough: the phone isn't even asked where it is.
    assert.equal(calls.whereAmI, 0);
    // The card's height arriving later fits the same area again (never "everyone" instead).
    const card = tree.root.find(node => node.type === 'AnimatedView' && node.props.onLayout);
    await act(async () => card.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 450 } } }));
    assert.equal(calls.fits.length, 2);
    assert.deepEqual(corners(calls.fits[1]), [[10.12, 19.88], [9.88, 20.12]]);
  } finally { await unmount(tree); }
});

test('hidden from the map, it opens on where the phone is (only if Peekaboo may already use the location); with neither, the biggest group of friends – never everyone', async () => {
  const hidden = mapScreen({ sharing: false, spots: [spot('bob')], here: { latitude: 30, longitude: 40 } });
  let tree = await render(hidden.screen);
  try {
    assert.equal(hidden.calls.whereAmI, 1);
    assert.equal(hidden.calls.fits.length, 1);
    assert.deepEqual(corners(hidden.calls.fits[0]), [[30.12, 39.88], [29.88, 40.12]]);
  } finally { await unmount(tree); }
  // Nobody on the map yet, but the phone knows where it is: still your area (no empty Earth).
  const alone = mapScreen({ sharing: false, spots: [], here: { latitude: 30, longitude: 40 } });
  tree = await render(alone.screen);
  try {
    assert.deepEqual(corners(alone.calls.fits[0]), [[30.12, 39.88], [29.88, 40.12]]);
  } finally { await unmount(tree); }
  // No spot of yours and no position (location never allowed): about a city around the BIGGEST group of friends
  // (two in Toronto beat one in Montreal) – never a fit of everyone, which would be half a continent.
  const nowhere = mapScreen({ sharing: false, spots: [
    spot('bob', { latitude: 43.65, longitude: -79.38 }),
    spot('dan', { latitude: 43.7, longitude: -79.4 }),
    spot('cara', { latitude: 45.5, longitude: -73.6, updated_at: '2026-11-30T11:00:00Z' }),
  ] });
  tree = await render(nowhere.screen);
  try {
    assert.equal(nowhere.calls.fits.length, 1);
    const [[north, west], [south, east]] = corners(nowhere.calls.fits[0]);
    assert.ok(north - south < 0.5 && east - west < 0.5, 'about a city, not everyone');
    assert.ok(Math.abs((north + south) / 2 - 43.65) < 0.1 && Math.abs((east + west) / 2 + 79.38) < 0.1, 'on the Toronto group');
  } finally { await unmount(tree); }
});

test('the map never opens on the whole Earth: it starts on a city, and with nobody at all it shows a city, once', async () => {
  const { readSource } = require('./harness.cjs');
  const rules = require('./harness.cjs').loadPure('src/components/home/plans/mapPreview.ts');
  const nobody = mapScreen({ sharing: false, spots: [] });
  const tree = await render(nobody.screen);
  try {
    const start = plain(tree.root.findByType('MapView').props.initialRegion);
    assert.ok(start.latitudeDelta < 1 && start.longitudeDelta < 1, `a city, not the world: ${JSON.stringify(start)}`);
    assert.deepEqual(start, plain(rules.NEUTRAL_REGION));
    // Nobody at all (no spot, no phone, no friends): the neutral city, fitted once (never the Earth).
    assert.equal(nobody.calls.fits.length, 1);
    const [[north, west], [south, east]] = corners(nobody.calls.fits[0]);
    assert.ok(north - south < 0.5 && east - west < 0.5);
    assert.ok(Math.abs((north + south) / 2 - rules.NEUTRAL_CITY.latitude) < 0.01);
    assert.equal(nobody.calls.region.length, 0, 'never flown out to the world');
  } finally { await unmount(tree); }
  // The map's own code: WHOLE_WORLD is only for the 🌍 button, never where it opens, and no "fit everyone" is left.
  const map = readSource('src/app/(app)/map.tsx');
  assert.doesNotMatch(map, /initialRegion=\{WHOLE_WORLD\}/);
  assert.doesNotMatch(map, /pointsOf/);
  const firstZoom = map.slice(map.indexOf('const firstZoom'), map.indexOf('const load = useCallback'));
  assert.match(firstZoom, /previewCentre/);
  assert.match(firstZoom, /areaAround/);
});

test('the first zoom never asks the phone for your location, and leaves the map alone if you moved it while the phone was looking', async () => {
  // whereAmI only reads a position Peekaboo may already use: it never pops the phone's question.
  const { readSource } = require('./harness.cjs');
  const lib = readSource('src/lib/worldMap.ts');
  const whereAmI = lib.slice(lib.indexOf('export async function whereAmI'), lib.indexOf('export async function locationNeverAsked'));
  assert.match(whereAmI, /getForegroundPermissionsAsync/);
  assert.doesNotMatch(whereAmI, /request/i);
  // …and never Android's "turn on better location accuracy?" pop-up either.
  assert.match(whereAmI, /mayShowUserSettingsDialog: false/);
  const map = readSource('src/app/(app)/map.tsx');
  const firstZoom = map.slice(map.indexOf('const firstZoom'), map.indexOf('const load = useCallback'));
  assert.doesNotMatch(firstZoom, /request|Permission/);

  let answer;
  const slow = mapScreen({ sharing: false, spots: [spot('bob')], here: () => new Promise(resolve => { answer = resolve; }) });
  const tree = await render(slow.screen);
  try {
    assert.equal(slow.calls.fits.length, 0, 'waiting for the phone');
    // A finger drags the map before the phone answers.
    const map = tree.root.findByType('MapView');
    await act(() => map.props.onTouchStart(touch(100, 100, 1000)));
    await act(() => map.props.onTouchMove(touch(200, 220, 1040)));
    await act(async () => { answer({ latitude: 30, longitude: 40 }); await flush(); });
    assert.equal(slow.calls.fits.length, 0, 'it stays where you put it');
  } finally { await unmount(tree); }
});

test('"Back to me" flies to your spot; hidden, it uses where the phone is; with neither it says how', async () => {
  const shown = mapScreen({ spots: [spot('alice', { latitude: 10, longitude: 20 }), spot('bob')] });
  let tree = await render(shown.screen);
  try {
    await act(() => byLabel(tree, 'Back to me').props.onPress());
    assert.deepEqual([shown.calls.region.at(-1)[0].latitude, shown.calls.region.at(-1)[0].longitude], [10, 20]);
    assert.ok(shown.calls.region.at(-1)[0].latitudeDelta < 0.5, 'close in');
  } finally { await unmount(tree); }
  const hidden = mapScreen({ sharing: false, spots: [spot('bob')], here: { latitude: 30, longitude: 40 } });
  tree = await render(hidden.screen);
  try {
    await act(() => byLabel(tree, 'Back to me').props.onPress());
    assert.deepEqual([hidden.calls.region.at(-1)[0].latitude, hidden.calls.region.at(-1)[0].longitude], [30, 40]);
  } finally { await unmount(tree); }
  const nowhere = mapScreen({ sharing: false, spots: [] });
  tree = await render(nowhere.screen);
  try {
    await act(() => byLabel(tree, 'Back to me').props.onPress());
    assert.equal(nowhere.calls.region.length, 0);
    assert.match(nowhere.calls.toasts.at(-1), /Show yourself on the map first/);
  } finally { await unmount(tree); }
});

// ---- Taps on Apple's 3D map. The owner (30 Nov): "how come I cannot click on people on the friend map?" – that map
// doesn't pass a tap on to a bubble, so the app works out itself what is under your finger. ---------------------------
// Bob's spot is at screen point (200, 300) on the pretend map; his face sits 18 points above it.
const bobSpot = () => spot('bob', { latitude: 43.6, longitude: -79.8 });
const touch = (x, y, at, touches = 1) => ({ nativeEvent: { pageX: x, pageY: y, timestamp: at, touches: Array(touches).fill({}) } });
const fingerTap = async (tree, x, y, { held = 80, movedTo = null, fingers = 1 } = {}) => {
  const map = tree.root.findByType('MapView');
  await act(() => map.props.onTouchStart(touch(x, y, 1000, fingers)));
  if (movedTo) await act(() => map.props.onTouchMove(touch(movedTo[0], movedTo[1], 1040, fingers)));
  await act(async () => { map.props.onTouchEnd(touch(movedTo ? movedTo[0] : x, movedTo ? movedTo[1] : y, 1000 + held, 0)); await flush(); });
};

test('on the iPhone\'s 3D map a tap on a friend\'s bubble works again: the app finds the bubble under your finger', async () => {
  const { screen, calls } = mapScreen({ spots: [spot('alice'), bobSpot()] });
  const tree = await render(screen);
  try {
    // Right on Bob's face, and a little off it: his profile (Pull up isn't on in this test, so a tap opens the profile).
    await fingerTap(tree, 200, 282);
    assert.deepEqual(plain(calls.pushed), ['/profile/bob']);
    await fingerTap(tree, 222, 300);
    assert.deepEqual(plain(calls.pushed), ['/profile/bob', '/profile/bob']);
    // Far from any bubble, or on your own bubble (at 100, 400): nothing.
    await fingerTap(tree, 320, 600);
    await fingerTap(tree, 100, 382);
    assert.equal(calls.pushed.length, 2);
  } finally { await unmount(tree); }
});

test('moving the map, holding a finger down, or two fingers is not a tap', async () => {
  const { screen, calls } = mapScreen({ spots: [spot('alice'), bobSpot()] });
  const tree = await render(screen);
  try {
    await fingerTap(tree, 200, 282, { movedTo: [240, 282] });
    await fingerTap(tree, 200, 282, { held: 900 });
    await fingerTap(tree, 200, 282, { fingers: 2 });
    assert.deepEqual(plain(calls.pushed), []);
  } finally { await unmount(tree); }
});

test('one tap that reaches the app several ways (the bubble, the map picking it, the map\'s own tap, the finger) counts once; the next tap counts again', async () => {
  const { screen, calls } = mapScreen({ spots: [spot('alice'), bobSpot()] });
  const tree = await render(screen);
  try {
    const map = tree.root.findByType('MapView');
    const bob = tree.root.findAllByType('Marker').find(marker => textOf(marker).includes('BOB'));
    await act(() => bob.props.onPress());
    await act(() => bob.props.onSelect());
    await act(async () => { map.props.onPress({ nativeEvent: { position: { x: 200, y: 282 } } }); await flush(); });
    await fingerTap(tree, 200, 282);
    assert.deepEqual(plain(calls.pushed), ['/profile/bob']);
    // A real second tap on the bubble itself counts again straight away.
    await act(() => bob.props.onPress());
    assert.deepEqual(plain(calls.pushed), ['/profile/bob', '/profile/bob']);
  } finally { await unmount(tree); }
});

test('a tap on a check-in pin on the 3D map opens that check-in (a bubble under the finger wins over a pin)', async () => {
  const pin = checkIn({ id: 'c9', latitude: 43.2, longitude: -79.9 }); // stands on screen point (100, 700)
  const { screen, calls } = mapScreen({ spots: [spot('alice'), bobSpot()], checkIns: [pin] });
  const tree = await render(screen);
  try {
    await fingerTap(tree, 130, 685);
    assert.deepEqual(plain(calls.pushed), [{ pathname: '/check-ins', params: { open: 'c9' } }]);
    await fingerTap(tree, 200, 282);
    assert.deepEqual(plain(calls.pushed.at(-1)), '/profile/bob');
  } finally { await unmount(tree); }
});

test('on Android (the flat map passes taps to the bubbles itself) the finger is not used: a bubble tap still works, once', async () => {
  const { screen, calls } = mapScreen({ os: 'android', spots: [spot('alice'), bobSpot()] });
  const tree = await render(screen);
  try {
    await fingerTap(tree, 200, 282);
    assert.deepEqual(plain(calls.pushed), []);
    const bob = tree.root.findAllByType('Marker').find(marker => textOf(marker).includes('BOB'));
    await act(() => bob.props.onPress());
    assert.deepEqual(plain(calls.pushed), ['/profile/bob']);
  } finally { await unmount(tree); }
});

test('a rough area is drawn as a blob about 2 km wide, and its bubble says "rough area"; an exact spot has no blob', async () => {
  const { screen } = mapScreen({ spots: [spot('alice'), spot('bob', { rough: true, latitude: 43.51, longitude: -79.87 })] });
  const tree = await render(screen);
  try {
    const blobs = tree.root.findAllByType('Circle');
    assert.equal(blobs.length, 1);
    assert.deepEqual(plain(blobs[0].props.center), { latitude: 43.51, longitude: -79.87 });
    assert.ok(blobs[0].props.radius >= 900 && blobs[0].props.radius <= 1300, 'about 2 km across');
    assert.ok(texts(tree).includes('rough area · 2m'));
    assert.ok(texts(tree).includes('2m'), 'the exact one just says how long ago');
  } finally { await unmount(tree); }
});

test('check-ins are hidden until the server has them; then ONE button, Check-ins (with how many) – no second check-in button and no My map', async () => {
  const without = mapScreen({ spots: [spot('alice')] });
  let tree = await render(without.screen);
  try {
    assert.equal(byLabel(tree, /^Check-ins/), undefined);
    assert.equal(byLabel(tree, 'Check in'), undefined);
    assert.equal(byLabel(tree, 'My map'), undefined);
  } finally { await unmount(tree); }
  const withThem = mapScreen({ spots: [spot('alice')], checkIns: [checkIn(), checkIn({ id: 'c2', latitude: null, longitude: null }), checkIn({ id: 'c3', rough: true, place_name: null })] });
  tree = await render(withThem.screen);
  try {
    // The owner (30 Nov): "two check in buttons that do the same thing" and "remove the my map button".
    assert.equal(byLabel(tree, 'Check in'), undefined);
    assert.equal(byLabel(tree, 'My map'), undefined);
    assert.ok(texts(tree).includes('📍 Check-ins · 3'));
    await act(() => byLabel(tree, /^Check-ins, 3$/).props.onPress());
    assert.deepEqual(plain(withThem.calls.pushed), ['/check-ins']);
    // On the map: only the ones with a spot. A tap opens it in the list.
    const pins = tree.root.findAllByType('Marker').filter(marker => /checked in at/.test(marker.props.accessibilityLabel ?? ''));
    assert.deepEqual(pins.map(pin => pin.props.accessibilityLabel), ['Bob checked in at Kelso Beach · Milton', 'Bob checked in at Milton']);
    assert.match(textOf(pins[1]), /≈/, 'a rough one says so');
    await act(() => pins[0].props.onPress());
    assert.deepEqual(plain(withThem.calls.pushed.at(-1)), { pathname: '/check-ins', params: { open: 'c1' } });
  } finally { await unmount(tree); }
});

test('the intro shows once, the first time you open the map while hidden; "Not now" closes it for good and shares nothing', async () => {
  const first = mapScreen({ sharing: false, introSeen: false });
  let tree = await render(first.screen);
  try {
    const intro = () => tree.root.findByType('LocationIntro');
    assert.equal(intro().props.visible, true);
    await act(() => intro().props.onNotNow());
    assert.equal(intro().props.visible, false);
    assert.deepEqual(first.calls.seen, ['alice']);
    assert.deepEqual(first.calls.shared, []);
  } finally { await unmount(tree); }
  for (const options of [{ sharing: false, introSeen: true }, { sharing: true, introSeen: false }]) {
    const again = mapScreen(options);
    tree = await render(again.screen);
    try { assert.equal(tree.root.findByType('LocationIntro').props.visible, false, JSON.stringify(options)); } finally { await unmount(tree); }
  }
});

test('"Show me to my friends" before the phone ever asked about location: the intro comes first, and its Continue turns sharing on', async () => {
  const { screen, calls } = mapScreen({ sharing: false, introSeen: true, neverAsked: true, settings: { roughArea: true, canChoose: false } });
  const tree = await render(screen);
  try {
    await act(() => button(tree, 'Show me to my friends').props.onPress());
    await act(flush);
    const intro = tree.root.findByType('LocationIntro');
    assert.equal(intro.props.visible, true);
    assert.equal(intro.props.roughOnly, true, 'under 18: the pages say "only your rough area"');
    assert.deepEqual(calls.shared, [], 'nothing is shared before Continue');
    await act(() => intro.props.onContinue());
    await act(flush);
    assert.deepEqual(calls.shared, [['alice', true]]);
  } finally { await unmount(tree); }
  // The phone already asked once: no intro, straight to sharing.
  const asked = mapScreen({ sharing: false, introSeen: true, neverAsked: false });
  const second = await render(asked.screen);
  try {
    await act(() => button(second, 'Show me to my friends').props.onPress());
    await act(flush);
    assert.equal(second.root.findByType('LocationIntro').props.visible, false);
    assert.deepEqual(asked.calls.shared, [['alice', true]]);
  } finally { await unmount(second); }
});

// ---------------------------------------------------------------------------
// The intro pages
// ---------------------------------------------------------------------------
async function renderIntro(props = {}) {
  const calls = { notNow: 0, continued: 0 };
  const native = loadScreen('src/lib/time.ts').modules['react-native'];
  const screen = loadScreen('src/components/map/LocationIntro.tsx', {
    'react-native': { ...native, useWindowDimensions: () => ({ width: 320, height: 568 }) },
    'expo-linear-gradient': { LinearGradient: host('LinearGradient') },
  });
  let tree;
  await act(async () => {
    tree = renderer.create(React.createElement(screen.exports.LocationIntro, { visible: true, roughOnly: false, onNotNow: () => { calls.notNow += 1; }, onContinue: () => { calls.continued += 1; }, ...props }));
  });
  const buttons = () => tree.root.findAllByType('Pressable').map(node => textOf(node));
  const tap = title => act(() => tree.root.findAllByType('Pressable').find(node => textOf(node) === title).props.onPress());
  return { tree, calls, buttons, tap };
}

test('the intro: three pages in our words; "Not now" is on every one of them and always closes it', async () => {
  const intro = await renderIntro();
  try {
    const words = texts(intro.tree).join(' | ');
    for (const part of ['Your friends, on a map', 'never strangers', 'Exact spot or rough area', 'about 2 km wide', 'Hide any time', 'your spot is deleted']) {
      assert.ok(words.includes(part), part);
    }
    assert.ok(!/allow/i.test(words), 'no button or line says "Allow"');
    for (let page = 0; page < 3; page++) {
      assert.deepEqual(intro.buttons(), [page < 2 ? 'Next' : 'Share my spot', 'Not now']);
      if (page < 2) await intro.tap('Next');
    }
    await intro.tap('Not now');
    assert.deepEqual(intro.calls, { notNow: 1, continued: 0 });
  } finally { await unmount(intro.tree); }
});

test('the intro: the card right before the phone\'s pop-up has ONE button, and it says "Continue" (Apple\'s rule)', async () => {
  const intro = await renderIntro();
  try {
    await intro.tap('Next');
    await intro.tap('Next');
    await intro.tap('Share my spot');
    assert.deepEqual(intro.buttons(), ['Continue']);
    assert.ok(texts(intro.tree).some(text => /Your phone will ask next/.test(text)));
    assert.ok(texts(intro.tree).some(text => /Never in the\s+background/.test(text)));
    assert.equal(intro.calls.continued, 0);
    await intro.tap('Continue');
    assert.deepEqual(intro.calls, { notNow: 0, continued: 1 });
  } finally { await unmount(intro.tree); }
});

test('the intro for under-18s says friends only ever see a rough area (no "exact spot" choice)', async () => {
  const intro = await renderIntro({ roughOnly: true });
  try {
    const words = texts(intro.tree).join(' | ');
    assert.ok(words.includes('Only your rough area'));
    assert.ok(words.includes('never your exact spot'));
    assert.ok(!words.includes('Exact spot or rough area'));
  } finally { await unmount(intro.tree); }
});

// ---------------------------------------------------------------------------
// The check-in spot bar, and the "Post" step
// ---------------------------------------------------------------------------
const SPOTS = [{ place: 'Kelso Beach', area: 'Old Milton', city: 'Milton' }, { place: null, area: 'Old Milton', city: 'Milton' }, { place: null, area: 'Milton', city: 'Milton' }];
function spotBar({ here = { latitude: 1, longitude: 2, choices: SPOTS }, adult = true } = {}) {
  const calls = { asked: [], mayAsk: [], options: [], settingsOpened: 0 };
  let draft = null;
  const listeners = new Set();
  const native = loadScreen('src/lib/time.ts').modules['react-native'];
  const screen = loadScreen('src/components/map/CheckInSpotBar.tsx', {
    'react-native': { ...native, Linking: { openSettings: () => { calls.settingsOpened += 1; } } },
    '@/components/Overlays': { useOverlays: () => ({ showToast() {}, showOptions: request => calls.options.push(request) }) },
    '@/lib/worldMap': { fetchLocationSettings: async () => ({ roughArea: !adult, canChoose: adult }) },
    '@/lib/checkIns': {
      findHere: async (isAdult, ask) => { calls.asked.push(isAdult); calls.mayAsk.push(ask); return typeof here === 'function' ? here(ask) : here; },
      getCheckInDraft: () => draft,
      setCheckInDraft: next => { draft = next; listeners.forEach(listener => listener()); },
      useCheckInDraft: () => { const [, redraw] = React.useState(0); React.useEffect(() => { const l = () => redraw(n => n + 1); listeners.add(l); return () => listeners.delete(l); }, []); return draft; },
    },
  });
  return { screen, calls, draft: () => draft };
}
async function renderBar(bar) {
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(bar.screen.exports.CheckInSpotBar, { dark: true })); });
  await act(flush);
  return tree;
}

test('the spot bar finds where you are, picks the first spot, and "Change spot" offers the place and "Just the area"', async () => {
  const bar = spotBar();
  const tree = await renderBar(bar);
  try {
    assert.deepEqual(bar.calls.asked, [true]);
    assert.ok(texts(tree).some(text => text.includes('Kelso Beach · Old Milton')));
    await act(() => byLabel(tree, 'Change spot').props.onPress());
    const [sheet] = bar.calls.options;
    assert.deepEqual(sheet.options.map(option => option.label), ['📍 Kelso Beach · Old Milton', '🌫️ Just the area: Old Milton', '🌫️ Just the area: Milton']);
    await act(() => sheet.options[2].onPress());
    assert.deepEqual(plain(bar.draft().spot), { place: null, area: 'Milton', city: 'Milton' });
    assert.ok(texts(tree).some(text => /📍\s*Milton$/.test(text)));
  } finally { await unmount(tree); }
});

test('the spot bar: under 18 asks for areas only; no permission opens Settings; nothing found offers "Try again"', async () => {
  const teen = spotBar({ adult: false, here: { latitude: 1, longitude: 2, choices: [SPOTS[2]] } });
  let tree = await renderBar(teen);
  try {
    assert.deepEqual(teen.calls.asked, [false]);
    assert.equal(byLabel(tree, 'Change spot'), undefined, 'one choice: nothing to change');
  } finally { await unmount(tree); }
  const denied = spotBar({ here: null });
  tree = await renderBar(denied);
  try {
    await act(() => byLabel(tree, /Allow location for Peekaboo to check in/).props.onPress());
    assert.equal(denied.calls.settingsOpened, 1);
  } finally { await unmount(tree); }
  let answer = { latitude: 1, longitude: 2, choices: [] };
  const lost = spotBar({ here: () => answer });
  tree = await renderBar(lost);
  try {
    answer = { latitude: 1, longitude: 2, choices: SPOTS };
    await act(() => byLabel(tree, /Couldn't find where you are/).props.onPress());
    await act(flush);
    assert.equal(lost.draft().spot.place, 'Kelso Beach');
  } finally { await unmount(tree); }
});

test('the spot bar never pops the phone\'s location question by itself: it says what it\'s for first, and asks on a tap', async () => {
  const bar = spotBar({ here: ask => (ask ? { latitude: 1, longitude: 2, choices: SPOTS } : 'ask-first') });
  const tree = await renderBar(bar);
  try {
    assert.deepEqual(bar.calls.mayAsk, [false], 'the first look may not ask');
    assert.equal(bar.draft(), null);
    await act(() => byLabel(tree, 'Add your spot. Uses your location once, for this check-in').props.onPress());
    await act(flush);
    assert.deepEqual(bar.calls.mayAsk, [false, true]);
    assert.equal(bar.draft().spot.place, 'Kelso Beach');
  } finally { await unmount(tree); }
});

function postScreen({ draft = { here: { latitude: 1, longitude: 2, choices: SPOTS }, spot: SPOTS[0] }, post, sharing = true } = {}) {
  const calls = { posted: [], routes: [], cleared: 0, toasts: [] };
  const screen = loadScreen('src/app/(app)/check-ins/post.tsx', {
    'expo-image': { Image: host('ExpoImage') },
    'expo-router': { router: { dismissTo: to => calls.routes.push(to) }, useLocalSearchParams: () => ({ uri: 'file:///qa-check-in.jpg' }) },
    '@/components/SafeEdge': { SafeEdge: host('SafeEdge') },
    '@/components/Overlays': { useOverlays: () => ({ showToast: message => calls.toasts.push(message) }) },
    '@/lib/auth': { useMe: () => ({ userId: 'alice', profile: { id: 'alice', location_sharing: sharing } }) },
    '@/lib/checkIns': {
      newCheckInSend: (me, uri) => ({ id: 'send-1', photoPath: `${me}/p.jpg`, uri, uploaded: false }),
      postCheckIn: async (...args) => { calls.posted.push(plain(args)); if (post) await post(); },
      setCheckInDraft: next => { if (next === null) calls.cleared += 1; },
      useCheckInDraft: () => draft,
    },
  });
  return { screen, calls };
}

test('Post: your photo, the spot and who sees it – Friends unless you pick Close friends; then back to the map', async () => {
  const { screen, calls } = postScreen();
  const tree = await renderScreen(screen);
  try {
    assert.equal(tree.root.findByType('ExpoImage').props.source.uri, 'file:///qa-check-in.jpg');
    assert.equal(tree.root.findAllByType('CheckInSpotBar').length, 1);
    const radios = () => tree.root.findAllByType('Pressable').filter(node => node.props.accessibilityRole === 'radio');
    assert.deepEqual(radios().map(radio => radio.props.accessibilityState.checked), [true, false]);
    await act(() => radios()[1].props.onPress());
    assert.deepEqual(radios().map(radio => radio.props.accessibilityState.checked), [false, true]);
    await act(() => button(tree, 'Post check-in').props.onPress());
    await act(flush);
    const [[me, send, picked, audience, onMap]] = calls.posted;
    assert.deepEqual([me, send.id, picked.spot.place, audience, onMap], ['alice', 'send-1', 'Kelso Beach', 'close_friends', true]);
    assert.deepEqual(calls.routes, ['/map']);
    assert.equal(calls.cleared, 1);
    assert.match(calls.toasts[0], /Checked in/);
  } finally { await unmount(tree); }
});

test('Post: a failed post says why and keeps the same id for "Post" again (never two check-ins); no spot, no posting', async () => {
  let fail = true;
  const { screen, calls } = postScreen({ post: async () => { if (fail) throw new Error('No internet'); } });
  const tree = await renderScreen(screen);
  try {
    await act(() => button(tree, 'Post check-in').props.onPress());
    await act(flush);
    assert.deepEqual(screen.calls.alerts.at(-1).slice(0, 2), ['Could not check in', 'No internet']);
    assert.deepEqual(calls.routes, []);
    fail = false;
    await act(() => button(tree, 'Post check-in').props.onPress());
    await act(flush);
    assert.deepEqual(calls.posted.map(([, send]) => send.id), ['send-1', 'send-1']);
    assert.deepEqual(calls.routes, ['/map']);
  } finally { await unmount(tree); }
  // Hidden from the map: the post is told so (then where the phone is isn't sent at all).
  const hidden = postScreen({ sharing: false });
  const third = await renderScreen(hidden.screen);
  try {
    await act(() => button(third, 'Post check-in').props.onPress());
    await act(flush);
    assert.equal(hidden.calls.posted[0][4], false);
  } finally { await unmount(third); }
  const none = postScreen({ draft: null });
  const second = await renderScreen(none.screen);
  try { assert.equal(button(second, 'Post check-in').props.disabled, true); } finally { await unmount(second); }
});

// ---------------------------------------------------------------------------
// The Check-ins list
// ---------------------------------------------------------------------------
function listScreen({ list = [], open, react, remove, report } = {}) {
  const calls = { pushed: [], reacted: [], deleted: [], reported: [], options: [], toasts: [], changed: 0 };
  const screen = loadScreen('src/app/(app)/check-ins/index.tsx', {
    'expo-image': { Image: host('ExpoImage') },
    'expo-router': { router: { push: to => calls.pushed.push(to) }, useFocusEffect: callback => React.useEffect(callback, [callback]), useLocalSearchParams: () => ({ open }) },
    '@/components/Overlays': { useOverlays: () => ({ showToast: message => calls.toasts.push(message), showOptions: request => calls.options.push(request) }) },
    '@/lib/checkIns': {
      CHECK_IN_REACTIONS: ['❤️', '😂', '🔥', '😮', '😢', '👍'],
      useCheckIns: () => ({ list, available: Array.isArray(list), reload() {} }),
      checkInPhotoUrls: async paths => Object.fromEntries(paths.map(path => [path, `https://qa.invalid/${path}`])),
      reactToCheckIn: async (...args) => { calls.reacted.push(args); if (react) await react(); },
      deleteCheckIn: async (...args) => { calls.deleted.push(args); if (remove) await remove(); },
      reportCheckIn: async (...args) => { calls.reported.push(args); if (report) await report(); },
      noteCheckInsChanged: () => { calls.changed += 1; },
      timeLeft: () => '23h left',
    },
    '@/lib/safety': { REPORT_REASONS: [{ code: 'spam', label: 'Spam 🗑️' }, { code: 'nudity', label: 'Nudity 🔞' }] },
    '@/lib/time': { timeAgo: () => '5m' },
  });
  return { screen, calls };
}

test('the empty list says "Check in and show your friends what you\'re up to" with a "New check-in" button', async () => {
  const { screen, calls } = listScreen();
  const tree = await render(screen);
  try {
    const empty = tree.root.findByType('EmptyState');
    assert.equal(empty.props.message, "Check in and show your friends what you're up to");
    await act(() => button(tree, 'New check-in').props.onPress());
    assert.deepEqual(plain(calls.pushed), [{ pathname: '/camera', params: { checkIn: '1' } }]);
  } finally { await unmount(tree); }
});

test('the list: newest first (the one tapped on the map on top), with the spot, how long is left and the photo', async () => {
  const { screen } = listScreen({ open: 'c2', list: [checkIn(), checkIn({ id: 'c2', user_id: 'cara', display_name: 'Cara', photo_path: 'cara/p.jpg', place_name: null, rough: true })] });
  const tree = await render(screen);
  try {
    const list = tree.root.findByType('FlatList');
    assert.deepEqual(plain(list.props.data.map(item => item.id)), ['c2', 'c1']);
    assert.ok(texts(tree).some(text => /^📍\s*Kelso Beach · Milton$/.test(text)));
    assert.ok(texts(tree).some(text => text === '5m · 23h left · rough area on the map'));
    assert.deepEqual(plain(tree.root.findAllByType('ExpoImage').map(image => image.props.source?.uri)), ['https://qa.invalid/cara/p.jpg', 'https://qa.invalid/bob/p.jpg']);
  } finally { await unmount(tree); }
});

test('a friend\'s check-in: react (shown at once, put back if refused), reply opens your chat, report asks why', async () => {
  let refuse = false;
  const { screen, calls } = listScreen({ list: [checkIn()], react: async () => { if (refuse) throw new Error('offline'); } });
  const tree = await render(screen);
  try {
    const fire = () => byLabel(tree, /🔥/);
    await act(() => fire().props.onPress());
    assert.deepEqual(plain(calls.reacted), [['alice', 'c1', '🔥']]);
    assert.equal(fire().props.accessibilityState.selected, true);
    refuse = true;
    await act(() => fire().props.onPress());
    await act(flush);
    assert.deepEqual(plain(calls.reacted.at(-1)), ['alice', 'c1', null], 'the same one again takes it back');
    assert.equal(fire().props.accessibilityState.selected, true, 'refused: it is put back');
    assert.match(calls.toasts.at(-1), /Couldn't react/);
    await act(() => byLabel(tree, 'Reply to Bob in your chat').props.onPress());
    assert.deepEqual(plain(calls.pushed), ['/chat/bob']);
    // Report: the menu, then the reason.
    await act(() => byLabel(tree, 'More').props.onPress());
    assert.deepEqual(plain(calls.options[0].options.map(option => option.label)), ['👤 See profile', 'Report']);
    await act(() => calls.options[0].options[1].onPress());
    await act(() => calls.options[1].options[1].onPress());
    assert.deepEqual(plain(calls.reported), [['alice', 'c1', 'nudity', null]]);
    assert.ok(calls.deleted.length === 0);
  } finally { await unmount(tree); }
});

test('your own check-in: who reacted, who it was shared with, and Delete (after "are you sure") – no react or report', async () => {
  const mine = checkIn({ mine: true, user_id: 'alice', audience: 'close_friends', latitude: null, longitude: null, reactions: [{ user_id: 'bob', emoji: '🔥', name: 'Bob' }] });
  const { screen, calls } = listScreen({ list: [mine] });
  const tree = await render(screen);
  try {
    assert.ok(texts(tree).includes('🔥 Bob'));
    assert.ok(texts(tree).some(text => text.includes('💚 Close friends only') && text.includes('not on the map')));
    assert.equal(byLabel(tree, /^React/), undefined);
    await act(() => byLabel(tree, 'More').props.onPress());
    assert.deepEqual(plain(calls.options[0].options.map(option => option.label)), ['Delete check-in']);
    await act(() => calls.options[0].options[0].onPress());
    const [title, , choices] = screen.calls.alerts.at(-1);
    assert.equal(title, 'Delete this check-in?');
    await act(() => choices.find(choice => choice.text === 'Delete').onPress());
    assert.deepEqual(plain(calls.deleted), [['alice', 'c1']]);
    assert.equal(calls.changed, 1);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// My map
// ---------------------------------------------------------------------------
function myMap({ stats = { week: 3, places: 2, cities: ['Toronto', 'Milton'], rank: 2, ranked: 5, leftToday: 7 }, ranking = [] } = {}) {
  const calls = { cleared: [], toasts: [], back: 0 };
  const screen = loadScreen('src/components/map/MyMapPanel.tsx', {
    'expo-linear-gradient': { LinearGradient: host('LinearGradient') },
    'expo-router': { router: { back: () => { calls.back += 1; } }, useFocusEffect: callback => React.useEffect(callback, [callback]) },
    '@/components/Overlays': { useOverlays: () => ({ showToast: message => calls.toasts.push(message) }) },
    '@/lib/checkIns': { fetchMapStats: async () => stats, fetchRanking: async () => ranking, clearMyPlaces: async me => { calls.cleared.push(me); } },
  });
  return { screen, calls };
}
async function renderMyMap(panel) {
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(panel.screen.exports.MyMapPanel, { title: 'Milton' })); });
  await act(flush);
  return tree;
}

test('My map: the place, and three counters – check-ins this week, places, and your rank among friends', async () => {
  const panel = myMap();
  const tree = await renderMyMap(panel);
  try {
    assert.ok(texts(tree).includes('Milton'));
    const labels = tree.root.findAll(node => typeof node.type === 'string' && /check-ins this week|places\.|number 2 of 5/.test(node.props.accessibilityLabel ?? '')).map(node => node.props.accessibilityLabel);
    assert.deepEqual(labels, ['3 check-ins this week', '2 places. Shows the list', 'You are number 2 of 5 among your friends. Shows the ranking']);
    assert.ok(texts(tree).includes('#2'));
  } finally { await unmount(tree); }
});

test('My map: the ranking lists you and your friends with their counts; the places list can be cleared', async () => {
  const row = (id, check_ins, place, me = false) => ({ user_id: id, check_ins, place, me, username: id, display_name: id.toUpperCase(), avatar_path: null });
  const panel = myMap({ ranking: [row('bob', 5, 1), row('alice', 3, 2, true), row('cara', 0, 3)] });
  const tree = await renderMyMap(panel);
  try {
    await act(() => byLabel(tree, /Shows the ranking/).props.onPress());
    await act(flush);
    const rows = tree.root.findAll(node => typeof node.type === 'string' && /^Number \d/.test(node.props.accessibilityLabel ?? '')).map(node => node.props.accessibilityLabel);
    assert.deepEqual(rows, ['Number 1: BOB, 5 check-ins', 'Number 2: You, 3 check-ins', 'Number 3: CARA, 0 check-ins']);
    await act(() => byLabel(tree, /places\. Shows the list/).props.onPress());
    assert.ok(texts(tree).some(text => /📍\s*Toronto/.test(text)));
    assert.ok(texts(tree).some(text => /never tracks where you go/.test(text)));
    await act(() => button(tree, 'Clear my places').props.onPress());
    const [, , choices] = panel.screen.calls.alerts.at(-1);
    await act(() => choices.find(choice => choice.text === 'Clear').onPress());
    assert.deepEqual(plain(panel.calls.cleared), ['alice']);
  } finally { await unmount(tree); }
});

test('My map while hidden from the map: no rank ("–"), and it says why', async () => {
  const panel = myMap({ stats: { week: 1, places: 1, cities: ['Milton'], rank: null, ranked: 0, leftToday: 9 } });
  const tree = await renderMyMap(panel);
  try {
    assert.ok(texts(tree).includes('–'));
    assert.ok(texts(tree).some(text => /hidden on the map, so you're not in the ranking/.test(text)));
  } finally { await unmount(tree); }
});
