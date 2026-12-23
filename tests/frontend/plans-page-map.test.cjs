const test = require('node:test');
const assert = require('node:assert/strict');
const { React, loadScreen, loadPure, act, unmount, readSource, host } = require('./harness.cjs');
const { ME, person, flush, plain, words, pressable, pill, render } = require('./plans-page-helpers.cjs');

// 📅 The Plans tab, part (e): the small map (the owner, 18 Dec 2026: "zoomed to my city … not the whole Earth"; tap
// opens the Friend Map; nobody sharing → "No friends on the map yet." + Invite friends).
// src/components/home/plans/MapPreviewCard.tsx, its web twin MapPreviewCard.web.tsx, and the centring rules in
// mapPreview.ts (plain code, loaded for real).

const rules = loadPure('src/components/home/plans/mapPreview.ts');
const spot = (id, latitude, longitude, { rough = false, minutesAgo = 5 } = {}) => ({
  user_id: id, latitude, longitude, rough, updated_at: new Date(Date.now() - minutesAgo * 60e3).toISOString(), profile: person(id),
});
const TORONTO = [43.65, -79.38];
const LONDON = [51.5, -0.12];

test('Centre: my own saved spot first, then where the phone is, then the biggest group of friends – never a fit of everyone', () => {
  const friends = [spot('sam', ...TORONTO), spot('zoe', 43.7, -79.4, { minutesAgo: 20 }), spot('kim', ...LONDON, { minutesAgo: 1 })];
  assert.deepEqual(plain(rules.previewCentre([...friends, spot(ME, 45.5, -73.6)], ME, { latitude: 1, longitude: 2 })), { latitude: 45.5, longitude: -73.6, from: 'mine' });
  assert.deepEqual(plain(rules.previewCentre(friends, ME, { latitude: 1, longitude: 2 })), { latitude: 1, longitude: 2, from: 'phone' });
  // Two friends in Toronto, one (newer) in London: Toronto wins.
  assert.deepEqual(plain(rules.previewCentre(friends, ME, null)), { latitude: TORONTO[0], longitude: TORONTO[1], from: 'friends' });
  // A tie: the newest spot.
  assert.equal(rules.previewCentre([spot('sam', ...TORONTO, { minutesAgo: 30 }), spot('kim', ...LONDON, { minutesAgo: 1 })], ME, null).latitude, LONDON[0]);
  assert.equal(rules.previewCentre([], ME, null), null);
  assert.equal(rules.previewCentre(null, ME, null), null);
});

test('Zoom: always about a city across, whatever the centre', () => {
  const region = plain(rules.previewRegion({ latitude: 10, longitude: 20 }));
  assert.deepEqual(region, { latitude: 10, longitude: 20, latitudeDelta: rules.CITY_DELTA, longitudeDelta: rules.CITY_DELTA });
  assert.ok(rules.CITY_DELTA > 0.01 && rules.CITY_DELTA < 0.5, 'a city – not a street and never the whole Earth');
  assert.equal(rules.onMapWords(1), '1 friend on the map');
  assert.equal(rules.onMapWords(3), '3 friends on the map');
  assert.deepEqual(plain(rules.friendSpots([spot(ME, 1, 1), spot('sam', 2, 2)], ME).map((one) => one.user_id)), ['sam']);
  // The Friend Map's first zoom (map.tsx) uses the same rules: about a city around the centre, and with nobody at all
  // a neutral city – never the whole Earth.
  assert.deepEqual(plain(rules.areaAround({ latitude: 10, longitude: 20 })), [{ latitude: 10.12, longitude: 19.88 }, { latitude: 9.88, longitude: 20.12 }]);
  assert.ok(rules.NEUTRAL_REGION.latitudeDelta < 1 && rules.NEUTRAL_REGION.longitudeDelta < 1, 'a city, not the world');
});

function card({ phone = null } = {}) {
  const calls = { routes: [], asked: 0, maps: [] };
  const MapView = (props) => {
    calls.maps.push(props);
    return React.createElement('MapView', props, props.children);
  };
  const screen = loadScreen('src/components/home/plans/MapPreviewCard.tsx', {
    'expo-router': { router: { push: (...args) => calls.routes.push(['push', ...args]) } },
    'react-native-maps': { __esModule: true, default: MapView, Marker: host('Marker'), Circle: host('Circle') },
    '@/lib/worldMap': { whereAmI: async () => { calls.asked += 1; return phone; } },
    './mapPreview': rules,
  });
  return { calls, MapPreviewCard: screen.exports.MapPreviewCard, pinLetter: screen.exports.pinLetter };
}

test('The map card: friends who share – a still map of the city, pins for friends, a soft circle for a rough area; a tap opens the Friend Map', async () => {
  const { calls, MapPreviewCard } = card({ phone: { latitude: 43.6, longitude: -79.3 } });
  const spots = [spot('sam', ...TORONTO), spot('teen', 43.7, -79.4, { rough: true })];
  const tree = await render(React.createElement(MapPreviewCard, { me: ME, visible: true, spots, failed: false }));
  try {
    await flush();
    const map = tree.root.findByType('MapView');
    for (const off of ['scrollEnabled', 'zoomEnabled', 'rotateEnabled', 'pitchEnabled']) assert.equal(map.props[off], false, off);
    assert.equal(map.props.showsUserLocation, false);
    // Where the phone is (Peekaboo may already use the location – it is never asked for here).
    assert.deepEqual(plain(map.props.region), { latitude: 43.6, longitude: -79.3, latitudeDelta: 0.12, longitudeDelta: 0.12 });
    assert.equal(calls.asked, 1);
    // The map can't be touched: the card takes every touch.
    const wrapper = tree.root.findAll((node) => node.type === 'View' && node.props.pointerEvents === 'none');
    assert.equal(wrapper.length, 1);
    assert.equal(wrapper[0].findAllByType('MapView').length, 1);
    assert.equal(tree.root.findAllByType('Marker').length, 1);
    assert.equal(tree.root.findAllByType('Circle').length, 1);
    assert.deepEqual(plain(tree.root.findByType('Circle').props.center), { latitude: 43.7, longitude: -79.4 });
    assert.ok(words(tree).includes('🗺️ 2 friends on the map'));
    await act(() => pressable(tree, 'Friend Map, 2 friends on the map').props.onPress());
    assert.deepEqual(calls.routes, [['push', '/map']]);
  } finally { await unmount(tree); }
});

test('The map card: a pin is the friend\'s first letter, never a photo – so it can\'t come out blank on Android', async () => {
  const { MapPreviewCard } = card();
  const withPhoto = { ...spot('sam', ...TORONTO), profile: { ...person('sam', 'sam'), avatar_path: 'sam/me.jpg' } };
  const tree = await render(React.createElement(MapPreviewCard, { me: ME, visible: true, spots: [withPhoto, spot('zoe', 43.66, -79.39)], failed: false }));
  try {
    const pins = tree.root.findAllByType('Marker');
    assert.equal(pins.length, 2);
    for (const pin of pins) {
      // Drawn once (Android takes a still picture of it): only a letter in it, nothing that loads later.
      assert.equal(pin.props.tracksViewChanges, false);
      assert.equal(pin.findAll((node) => node.type === 'Avatar' || node.type === 'Image').length, 0);
    }
    const letters = pins.map((pin) => pin.findAllByType('Text').map((text) => [].concat(text.props.children).join('')).join(''));
    assert.deepEqual(letters, ['S', 'Z']);
  } finally { await unmount(tree); }
  const { pinLetter } = card();
  assert.equal(pinLetter('🦋Mia'), '🦋');
  assert.equal(pinLetter('  zoe'), 'Z');
  assert.equal(pinLetter(''), '?');
  assert.doesNotMatch(readSource('src/components/home/plans/MapPreviewCard.tsx'), /<Avatar/);
});

test('The map card: my own saved spot is the centre, and the phone is not asked', async () => {
  const { calls, MapPreviewCard } = card({ phone: { latitude: 1, longitude: 1 } });
  const tree = await render(React.createElement(MapPreviewCard, { me: ME, visible: true, spots: [spot(ME, 45.5, -73.6), spot('sam', ...TORONTO)], failed: false }));
  try {
    assert.equal(calls.asked, 0);
    assert.equal(tree.root.findByType('MapView').props.region.latitude, 45.5);
    // I'm not drawn as a friend.
    assert.equal(tree.root.findAllByType('Marker').length, 1);
  } finally { await unmount(tree); }
});

test('The map card: no map while the tab is hidden (the page is kept, hidden, behind other tabs)', async () => {
  const { calls, MapPreviewCard } = card();
  const tree = await render(React.createElement(MapPreviewCard, { me: ME, visible: false, spots: [spot('sam', ...TORONTO)], failed: false }));
  try {
    assert.equal(tree.root.findAllByType('MapView').length, 0);
    assert.equal(calls.asked, 0, 'the phone is not asked where it is either');
  } finally { await unmount(tree); }
});

test('The map card: nobody sharing – your own city when Peekaboo knows where you are, else words; always "No friends on the map yet." and Invite friends', async () => {
  // Peekaboo doesn't know where you are (no saved spot, location not allowed): words and two buttons, no map.
  {
    const { calls, MapPreviewCard } = card();
    const tree = await render(React.createElement(MapPreviewCard, { me: ME, visible: true, spots: [], failed: false }));
    try {
      assert.ok(words(tree).includes('🗺️ No friends on the map yet.'));
      assert.equal(tree.root.findAllByType('MapView').length, 0);
      await act(() => pill(tree, 'Invite friends').props.onPress());
      assert.deepEqual(calls.routes.at(-1), ['push', '/invite-friends']);
      await act(() => pill(tree, 'Open the map').props.onPress());
      assert.deepEqual(calls.routes.at(-1), ['push', '/map']);
    } finally { await unmount(tree); }
  }
  // Your saved spot, or where the phone is: a still map of your own city with nobody on it, never the whole Earth.
  for (const [spots, phone] of [[[spot(ME, 43.65, -79.38)], null], [[], { latitude: 43.65, longitude: -79.38 }]]) {
    const { calls, MapPreviewCard } = card({ phone });
    const tree = await render(React.createElement(MapPreviewCard, { me: ME, visible: true, spots, failed: false }));
    try {
      await act(async () => {});
      assert.ok(words(tree).includes('🗺️ No friends on the map yet.'));
      const maps = tree.root.findAllByType('MapView');
      assert.equal(maps.length, 1);
      assert.ok(maps[0].props.region.latitudeDelta < 1, 'a city, not the world');
      assert.equal(tree.root.findAllByType('Marker').length, 0);
      await act(() => pill(tree, 'Invite friends').props.onPress());
      assert.deepEqual(calls.routes.at(-1), ['push', '/invite-friends']);
    } finally { await unmount(tree); }
  }
  const { calls, MapPreviewCard } = card();
  const loading = await render(React.createElement(MapPreviewCard, { me: ME, visible: true, spots: null, failed: false }));
  try {
    assert.equal(words(loading).length, 0);
  } finally { await unmount(loading); }
  const failed = await render(React.createElement(MapPreviewCard, { me: ME, visible: true, spots: null, failed: true }));
  try {
    assert.equal(words(failed).some((line) => /No friends/.test(line)), false);
    await act(() => pressable(failed, 'Open the Friend Map').props.onPress());
    assert.deepEqual(calls.routes.at(-1), ['push', '/map']);
  } finally { await unmount(failed); }
});

test('The web twin: no phone map at all – the count and a tap to the Friend Map, or the same "nobody" card', async () => {
  const routes = [];
  const screen = loadScreen('src/components/home/plans/MapPreviewCard.web.tsx', {
    'expo-router': { router: { push: (...args) => routes.push(['push', ...args]) } },
    './mapPreview': rules,
  });
  const { MapPreviewCard } = screen.exports;
  const tree = await render(React.createElement(MapPreviewCard, { me: ME, visible: true, spots: [spot('sam', ...TORONTO)], failed: false }));
  try {
    assert.ok(words(tree).includes('🗺️ 1 friend on the map'));
    await act(() => pressable(tree, 'Open the Friend Map').props.onPress());
    assert.deepEqual(routes, [['push', '/map']]);
  } finally { await unmount(tree); }
  const nobody = await render(React.createElement(MapPreviewCard, { me: ME, visible: true, spots: [], failed: false }));
  try {
    assert.ok(words(nobody).includes('🗺️ No friends on the map yet.'));
  } finally { await unmount(nobody); }
  const web = readSource('src/components/home/plans/MapPreviewCard.web.tsx');
  const imports = web.split('\n').filter((line) => line.startsWith('import ')).join('\n');
  assert.doesNotMatch(imports, /react-native-maps|worldMap|expo-location/);
});

test('The map card never asks for location permission, and the two cards take the same props', () => {
  const phone = readSource('src/components/home/plans/MapPreviewCard.tsx');
  // Only whereAmI (lib/worldMap.ts), which never asks.
  assert.doesNotMatch(phone, /requestForegroundPermissionsAsync|expo-location|shareMyLocationNow|setLocationSharing/);
  assert.match(phone, /import \{ whereAmI \} from '@\/lib\/worldMap';/);
  const props = (source) => /export function MapPreviewCard\(\{[^}]*\}: \{([^}]*)\}\)/.exec(source)[1].replace(/\s+/g, ' ').trim();
  assert.equal(props(phone), props(readSource('src/components/home/plans/MapPreviewCard.web.tsx')));
});
