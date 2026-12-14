// 📍 "Add location" (src/app/(app)/add-place.tsx): places come up as you type (closest first), or tap one near you.
const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, act, textOf, unmount, host } = require('./harness.cjs');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function open({ adult = true, params = {} } = {}) {
  const routes = [];
  const searches = [];
  const screen = loadScreen('src/app/(app)/add-place.tsx', {
    'expo-router': { router: { back: () => routes.push('back') }, useLocalSearchParams: () => params },
    '@/components/TextField': { TextField: host('TextField') },
    '@/lib/geotag': {
      PLACE_MOST: 80,
      canTypePlace: async () => adult,
      findPlacesHere: async () => ({ kind: 'ready', places: ['Milton', 'Kelso Beach · Milton'], adult, near: { latitude: 43.51, longitude: -79.88 } }),
      placeProblem: () => 'No place found',
      tidyPlace: (text) => text.replace(/\s+/g, ' ').trim(),
      typedPlaceProblem: (text) => (/school/i.test(text) ? 'No schools' : null),
    },
    '@/lib/placeSearch': {
      searchPlaces: async (words, near) => {
        searches.push([words, near]);
        return [{ place: `${words}ronto`, detail: 'Ontario, Canada' }, { place: 'Milton', detail: 'Ontario, Canada' }];
      },
    },
  }, { timers: 'real' });
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.default)); });
  const handBack = screen.modules['@/lib/handBack'];
  const rows = () => tree.root.findAll((node) => node.type === 'Pressable' && node.props.accessibilityRole === 'button');
  const rowWords = () => rows().map((row) => textOf(row));
  const type = async (text) => {
    await act(async () => { tree.root.findByType('TextField').props.onChangeText(text); });
    await act(async () => { await wait(300); });
  };
  return { tree, routes, handBack, searches, rows, rowWords, type };
}

test('places come up from the first letter: near-you matches first, then the search, then "use what I typed"', async () => {
  const { tree, routes, handBack, searches, rows, rowWords, type } = await open();
  try {
    await type('M');
    assert.deepEqual(searches, [['M', { latitude: 43.51, longitude: -79.88 }]], 'searched with where you are');
    const words = rowWords();
    assert.ok(words[0].startsWith('Milton'), 'a place near you that starts with the letter comes first');
    assert.ok(words[0].includes('Near you'));
    assert.ok(words.some((word) => word.startsWith('Mronto')), 'then the search results');
    assert.equal(words.filter((word) => word.startsWith('Milton')).length, 1, 'never the same place twice');
    assert.ok(words.at(-1).startsWith('Use “M”'));
    await act(async () => { rows()[1].props.onPress(); });
    assert.equal(handBack.takeHandBack('place:post'), 'Mronto');
    assert.deepEqual(routes, ['back']);
  } finally { await unmount(tree); }
});

test('"Use what I typed" is checked and tidied first', async () => {
  const { tree, routes, handBack, rows, type } = await open();
  try {
    await type('Milton School');
    await act(async () => { rows().at(-1).props.onPress(); });
    assert.equal(tree.root.findByType('TextField').props.error, 'No schools');
    assert.deepEqual(routes, []);
    await type('  Kelso   Pier ');
    await act(async () => { rows().at(-1).props.onPress(); });
    assert.equal(handBack.takeHandBack('place:post'), 'Kelso Pier');
  } finally { await unmount(tree); }
});

test('a sticker gets its own answer; with nothing typed, the places near you show', async () => {
  const { tree, handBack, rows, rowWords } = await open({ params: { for: 'sticker' } });
  try {
    assert.ok(textOf(tree.root).includes('NEAR YOU'));
    assert.deepEqual(rowWords(), ['Milton', 'Kelso Beach · Milton']);
    await act(async () => { rows()[0].props.onPress(); });
    assert.equal(handBack.takeHandBack('place:post'), undefined);
    assert.equal(handBack.takeHandBack('place:sticker'), 'Milton');
  } finally { await unmount(tree); }
});

test('under 18: no typing and no search, only the area', async () => {
  const { tree, searches } = await open({ adult: false });
  try {
    assert.equal(tree.root.findAllByType('TextField').length, 0);
    assert.ok(textOf(tree.root).includes('Under 18s can show their area only'));
    assert.deepEqual(searches, []);
  } finally { await unmount(tree); }
});
