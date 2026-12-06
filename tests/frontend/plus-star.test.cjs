const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, act, unmount, host } = require('./harness.cjs');

// ⭐ The little gold star next to a Plus user's name (src/components/PlusStar.tsx). The owner, 6 Dec 2026: "shown
// everywhere a Plus user's name appears… keep the badge small… tapping the badge on someone else's name opens a small
// Get Plus screen."
async function renderStar(props, { plus = ['sam'], iHavePlus = false, me = 'alice' } = {}) {
  const calls = { sheets: [], pushed: [] };
  const state = { plus: new Set(plus) };
  const screen = loadScreen('src/components/PlusStar.tsx', {
    'expo-router': { router: { push: (to) => calls.pushed.push(to) } },
    '@/components/Overlays': { useOverlays: () => ({ showToast() {}, showOptions: (sheet) => calls.sheets.push(sheet) }) },
    '@/lib/auth': { useMe: () => ({ userId: me }) },
    '@/lib/plus': { usePersonPlus: (id) => !!id && state.plus.has(id), usePlus: () => iHavePlus },
  });
  let tree;
  const element = () => React.createElement(screen.exports.PlusStar, props);
  await act(async () => { tree = renderer.create(element()); });
  const redraw = () => act(async () => { tree.update(element()); });
  const icons = () => tree.root.findAllByType('Ionicons');
  const pressable = () => tree.root.findAllByType('Pressable')[0];
  return { tree, calls, state, redraw, icons, pressable, screen };
}

test('someone with Plus gets a small gold star; everyone else gets nothing at all', async () => {
  const star = await renderStar({ userId: 'sam', name: 'Sam' });
  try {
    const [icon] = star.icons();
    assert.equal(icon.props.name, 'star');
    assert.equal(icon.props.color, '#FFB300');
    assert.equal(icon.props.size, 14, 'smaller than the name next to it');
    assert.equal(star.pressable().props.accessibilityLabel, 'Sam has Peekaboo+');
  } finally { await unmount(star.tree); }

  for (const props of [{ userId: 'bob', name: 'Bob' }, { userId: null }, { userId: undefined }]) {
    const none = await renderStar(props);
    try { assert.equal(none.tree.toJSON(), null); } finally { await unmount(none.tree); }
  }
});

test('when their Plus runs out the star is gone the next time the row is drawn', async () => {
  const star = await renderStar({ userId: 'sam', name: 'Sam' });
  try {
    assert.equal(star.icons().length, 1);
    star.state.plus.delete('sam');
    await star.redraw();
    assert.equal(star.tree.toJSON(), null);
  } finally { await unmount(star.tree); }
});

test('tapping the star on someone else\'s name opens a small sheet about Peekaboo+ with a button to get it', async () => {
  const star = await renderStar({ userId: 'sam', name: 'Sam' });
  try {
    assert.ok(star.pressable().props.hitSlop >= 8, 'easy to hit even though the star is small');
    await act(() => star.pressable().props.onPress());
    const [sheet] = star.calls.sheets;
    assert.equal(sheet.title, '⭐ Sam has Peekaboo+');
    assert.match(sheet.message, /gold star next to your name/);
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

test('your own star is just a star: no tap, no sheet', async () => {
  const mine = await renderStar({ userId: 'alice', name: 'Alice' }, { plus: ['alice'] });
  try {
    assert.equal(mine.icons().length, 1);
    assert.equal(mine.tree.root.findAllByType('Pressable').length, 0);
    assert.equal(mine.tree.root.findAllByType('View')[0].props.accessibilityLabel, 'You have Peekaboo+');
  } finally { await unmount(mine.tree); }
});

test('on a map pin the star takes no tap (a tap there belongs to the pin)', async () => {
  const pin = await renderStar({ userId: 'sam', name: 'Sam', size: 11, plain: true });
  try {
    assert.equal(pin.icons()[0].props.size, 11);
    assert.equal(pin.tree.root.findAllByType('Pressable').length, 0);
    assert.equal(pin.tree.root.findAllByType('View')[0].props.accessibilityLabel, 'Sam has Peekaboo+');
  } finally { await unmount(pin.tree); }
});

test('inside a line of text (a comment) the star is text itself, takes the tap, and has a space after it', async () => {
  const inline = await renderStar({ userId: 'sam', name: 'Sam', size: 13, inline: true });
  try {
    assert.equal(inline.tree.root.findAllByType('Pressable').length, 0, 'no box inside the text');
    const [icon] = inline.icons();
    assert.equal(icon.props.size, 13);
    assert.equal(icon.props.accessibilityLabel, 'Sam has Peekaboo+');
    const shown = [inline.tree.toJSON()].flat();
    assert.equal(shown.at(-1), ' ', 'a space, so the star never touches the words after it');
    await act(() => icon.props.onPress());
    assert.equal(inline.calls.sheets[0].title, '⭐ Sam has Peekaboo+');
  } finally { await unmount(inline.tree); }
});
