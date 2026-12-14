// 📍 "Add location" (src/app/(app)/add-place.tsx): type a place, or tap one near you; the answer goes back.
const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, act, textOf, unmount, host } = require('./harness.cjs');

async function open({ adult = true, params = {} } = {}) {
  const routes = [];
  const screen = loadScreen('src/app/(app)/add-place.tsx', {
    'expo-router': { router: { back: () => routes.push('back') }, useLocalSearchParams: () => params },
    '@/components/TextField': { TextField: host('TextField') },
    '@/components/Button': { Button: host('Button') },
    '@/lib/geotag': {
      PLACE_MOST: 80,
      canTypePlace: async () => adult,
      findPlacesHere: async () => ({ kind: 'ready', places: ['Milton'], adult }),
      placeProblem: () => 'No place found',
      tidyPlace: (text) => text.replace(/\s+/g, ' ').trim(),
      typedPlaceProblem: (text) => (/school/i.test(text) ? 'No schools' : null),
    },
  });
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.default)); });
  const handBack = screen.modules['@/lib/handBack'];
  return { tree, routes, handBack };
}

test('an adult types a place: it is checked, tidied and handed back to the post', async () => {
  const { tree, routes, handBack } = await open();
  try {
    const field = () => tree.root.findByType('TextField');
    await act(async () => { field().props.onChangeText('Milton School'); });
    await act(async () => { tree.root.findByType('Button').props.onPress(); });
    assert.equal(field().props.error, 'No schools');
    assert.deepEqual(routes, []);
    await act(async () => { field().props.onChangeText('  Kelso   Beach '); });
    await act(async () => { tree.root.findByType('Button').props.onPress(); });
    assert.equal(handBack.takeHandBack('place:post'), 'Kelso Beach');
    assert.deepEqual(routes, ['back']);
  } finally { await unmount(tree); }
});

test('tapping a place near you works too, and a sticker gets its own answer', async () => {
  const { tree, routes, handBack } = await open({ params: { for: 'sticker' } });
  try {
    const row = tree.root.findAll((node) => node.props.accessibilityRole === 'button' && textOf(node).includes('Milton'))[0];
    await act(async () => { row.props.onPress(); });
    assert.equal(handBack.takeHandBack('place:post'), undefined);
    assert.equal(handBack.takeHandBack('place:sticker'), 'Milton');
    assert.deepEqual(routes, ['back']);
  } finally { await unmount(tree); }
});

test('under 18: no typing, only the area', async () => {
  const { tree } = await open({ adult: false });
  try {
    assert.equal(tree.root.findAllByType('TextField').length, 0);
    assert.ok(textOf(tree.root).includes('Under 18s can show their area only'));
  } finally { await unmount(tree); }
});
