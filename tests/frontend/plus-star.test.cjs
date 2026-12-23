const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, act, unmount, host } = require('./harness.cjs');

// The gold "⭐ Plus" pill next to a Plus user's name (src/components/PlusStar.tsx). The owner, 6 Dec 2026: "shown
// everywhere a Plus user's name appears… tapping the badge on someone else's name opens a small Get Plus screen",
// then "I want the plus badge like how it is on the profile to be there on the messages. Instead of just a star" and
// "It should show it everywhere the plus pill". So it is the profile's pill everywhere, never a star.
async function renderStar(props, { plus = ['sam'], iHavePlus = false, me = 'alice' } = {}) {
  const calls = { sheets: [], pushed: [] };
  const state = { plus: new Set(plus) };
  const screen = loadScreen('src/components/PlusStar.tsx', {
    'expo-router': { router: { push: (to) => calls.pushed.push(to) } },
    '@/components/Overlays': { useOverlays: () => ({ showToast() {}, showOptions: (sheet) => calls.sheets.push(sheet) }) },
    '@/components/PlusBadge': { PlusPill: host('PlusPill') },
    '@/lib/auth': { useMe: () => ({ userId: me }) },
    '@/lib/plus': { usePersonPlus: (id) => !!id && state.plus.has(id), usePlus: () => iHavePlus },
  });
  let tree;
  const element = () => React.createElement(screen.exports.PlusStar, props);
  await act(async () => { tree = renderer.create(element()); });
  const redraw = () => act(async () => { tree.update(element()); });
  const pills = () => tree.root.findAllByType('PlusPill');
  const icons = () => tree.root.findAllByType('Ionicons');
  const pressable = () => tree.root.findAllByType('Pressable')[0];
  return { tree, calls, state, redraw, pills, icons, pressable, screen };
}

test('someone with Plus gets the gold "⭐ Plus" pill, never a star; everyone else gets nothing at all', async () => {
  const star = await renderStar({ userId: 'sam', name: 'Sam' });
  try {
    const [pill] = star.pills();
    assert.equal(pill.props.size, 'small', 'the small pill next to a name');
    assert.equal(star.icons().length, 0, 'no star icon any more');
    assert.equal(star.pressable().props.accessibilityLabel, 'Sam has Peekaboo+');
  } finally { await unmount(star.tree); }

  for (const props of [{ userId: 'bob', name: 'Bob' }, { userId: null }, { userId: undefined }]) {
    const none = await renderStar(props);
    try { assert.equal(none.tree.toJSON(), null); } finally { await unmount(none.tree); }
  }
});

test('when their Plus runs out the pill is gone the next time the row is drawn', async () => {
  const star = await renderStar({ userId: 'sam', name: 'Sam' });
  try {
    assert.equal(star.pills().length, 1);
    star.state.plus.delete('sam');
    await star.redraw();
    assert.equal(star.tree.toJSON(), null);
  } finally { await unmount(star.tree); }
});

test('tapping the pill on someone else\'s name opens a small sheet about Peekaboo+ with a button to get it', async () => {
  const star = await renderStar({ userId: 'sam', name: 'Sam' });
  try {
    assert.ok(star.pressable().props.hitSlop >= 8, 'easy to hit even though the pill is small');
    await act(() => star.pressable().props.onPress());
    const [sheet] = star.calls.sheets;
    assert.equal(sheet.title, '⭐ Sam has Peekaboo+');
    assert.match(sheet.message, /gold Plus badge next to your name/);
    assert.equal(sheet.options.map((option) => option.label).join(' | '), 'Get Peekaboo+ ⭐');
    assert.deepEqual(star.calls.pushed, [], 'nothing opens until you choose');
    sheet.options[0].onPress();
    assert.deepEqual(star.calls.pushed, ['/plus']);
  } finally { await unmount(star.tree); }

  // You already have Plus: it says so instead of selling it to you.
  const both = await renderStar({ userId: 'sam', name: 'Sam' }, { iHavePlus: true });
  try {
    await act(() => both.pressable().props.onPress());
    assert.equal(both.calls.sheets[0].title, '⭐ Sam has Peekaboo+ too');
    assert.equal(both.calls.sheets[0].options.map((option) => option.label).join(' | '), 'See my Peekaboo+');
  } finally { await unmount(both.tree); }
});

test('your own pill is just the pill: no tap, no sheet', async () => {
  const mine = await renderStar({ userId: 'alice', name: 'Alice' }, { plus: ['alice'] });
  try {
    assert.equal(mine.pills().length, 1);
    assert.equal(mine.tree.root.findAllByType('Pressable').length, 0);
    assert.equal(mine.tree.root.findAllByType('View')[0].props.accessibilityLabel, 'You have Peekaboo+');
  } finally { await unmount(mine.tree); }
});

test('on a map pin the pill is tiny and takes no tap (a tap there belongs to the pin)', async () => {
  const pin = await renderStar({ userId: 'sam', name: 'Sam', tiny: true, plain: true });
  try {
    assert.equal(pin.pills()[0].props.size, 'tiny');
    assert.equal(pin.tree.root.findAllByType('Pressable').length, 0);
    assert.equal(pin.tree.root.findAllByType('View')[0].props.accessibilityLabel, 'Sam has Peekaboo+');
  } finally { await unmount(pin.tree); }
});

test('inside a line of text (a comment) the pill takes the tap and has a space after it', async () => {
  const inline = await renderStar({ userId: 'sam', name: 'Sam', inline: true });
  try {
    assert.equal(inline.pills().length, 1);
    assert.equal(inline.pressable().props.accessibilityLabel, 'Sam has Peekaboo+');
    const shown = [inline.tree.toJSON()].flat();
    assert.equal(shown.at(-1), ' ', 'a space, so the pill never touches the words after it');
    await act(() => inline.pressable().props.onPress());
    assert.equal(inline.calls.sheets[0].title, '⭐ Sam has Peekaboo+');
  } finally { await unmount(inline.tree); }
});

test('every place a name shows asks for the pill, and nowhere draws a star for Plus any more', () => {
  const { readSource } = require('./harness.cjs');
  const places = {
    'src/components/FeedCard.tsx': /<PlusStar userId=\{author\?\.id\} name=\{name\} \/>/,
    'src/components/PersonRow.tsx': /<PlusStar userId=\{person\.id\} name=\{person\.display_name \|\| person\.username\} \/>/,
    'src/components/home/ChatPage.tsx': /<PlusStar userId=\{row\.friend\.id\} name=\{name\} \/>/,
    'src/app/(app)/chat/[id].tsx': /<PlusStar userId=\{friend\.id\} name=\{name\} \/>/,
    'src/app/(app)/post/[id].tsx': /<PlusStar userId=\{author\.id\} name=\{authorName\} \/>/,
    'src/app/(app)/peekers/[postId].tsx': /<PlusStar userId=\{item\.viewer_id\} name=\{name\} \/>/,
    'src/app/(app)/comments/[postId].tsx': /<PlusStar userId=\{item\.user_id\} name=\{name\} inline \/>/,
    'src/app/(app)/groups/chat/[id].tsx': /<PlusStar userId=\{sender\.id\} name=\{name\} tiny \/>/,
    'src/app/(app)/map.tsx': /<PlusStar userId=\{spot\.user_id\} name=\{name\} tiny plain \/>/,
  };
  for (const [file, pattern] of Object.entries(places)) assert.match(readSource(file), pattern, file);
  const source = readSource('src/components/PlusStar.tsx');
  assert.doesNotMatch(source, /Ionicons/, 'the star icon is gone');
  assert.match(source, /<PlusPill size=\{tiny \? 'tiny' : 'small'\} \/>/);
});

test('the pill itself: gold in every theme, "⭐ Plus", three sizes, and it grows only a little with big text', async () => {
  const screen = loadScreen('src/components/PlusBadge.tsx', {
    'expo-linear-gradient': { LinearGradient: host('LinearGradient') },
    '@/lib/plus': { usePersonPlus: (id) => id === 'sam' },
    '@/theme': { radius: { pill: 999 }, space: { sm: 8 } },
  });
  const flat = (style) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
  const sizes = {};
  for (const size of ['normal', 'small', 'tiny']) {
    let tree;
    await act(async () => { tree = renderer.create(React.createElement(screen.exports.PlusPill, { size })); });
    try {
      const [text] = tree.root.findAllByType('Text');
      assert.equal([text.props.children].flat().join('').trim(), '⭐ Plus');
      assert.equal(text.props.maxFontSizeMultiplier, 1.3);
      assert.deepEqual([...tree.root.findByType('LinearGradient').props.colors], ['#FFD84D', '#FF9F1C']);
      sizes[size] = flat(text.props.style).fontSize;
    } finally { await unmount(tree); }
  }
  assert.ok(sizes.normal > sizes.small && sizes.small > sizes.tiny, JSON.stringify(sizes));

  // The profile's badge: only for someone with Plus, and it says so to a screen reader.
  let badge;
  await act(async () => { badge = renderer.create(React.createElement(screen.exports.PlusBadge, { userId: 'sam' })); });
  try { assert.equal(badge.root.findByType('LinearGradient').props.accessibilityLabel, 'Has Peekaboo+'); } finally { await unmount(badge); }
  await act(async () => { badge = renderer.create(React.createElement(screen.exports.PlusBadge, { userId: 'bob' })); });
  try { assert.equal(badge.toJSON(), null); } finally { await unmount(badge); }
});
