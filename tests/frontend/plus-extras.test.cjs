// Peekaboo+ extras in the app: the ⏰ drop rewind choice on Send to, the 🙈 Peek-a-Save card and the late-drop
// choice itself, also right after buying (the App Store says Plus, the server doesn't know yet). The server
// parts are tested in tests/database/plus-extras.test.mjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadScreen, renderScreen, renderer, act, button, textOf, unmount } = require('./harness.cjs');

const ALLOWANCES = { plus: true, savesLeft: 1, saveResetsAt: '2026-12-01T00:00:00Z', rewindsLeft: 1, rewindResetsAt: '2026-11-09T00:00:00Z' };
const dropParams = { 'expo-router': { router: { dismissTo() {}, push() {}, back() {} }, useLocalSearchParams: () => ({ uri: 'file:///qa-photo.jpg', drop: '1' }) } };

test('Send to: the drop rewind choice is hidden when the server does not have it', async () => {
  const tree = await renderScreen(loadScreen('src/app/(app)/share.tsx', dropParams));
  try {
    assert.equal(tree.root.findAllByType('DropRewindOption').length, 0);
  } finally { await unmount(tree); }
});

// Send to… now hands the drop to the outbox and closes at once; the toast comes when the post is saved
// (src/components/OutboxBanner.tsx postWords), from the saved row.
test('Send to: a rewound late drop asks the server for it and says so', async () => {
  const screen = loadScreen('src/app/(app)/share.tsx', {
    ...dropParams,
    '@/lib/plusExtras': { fetchPlusAllowances: async () => ALLOWANCES },
  });
  const tree = await renderScreen(screen);
  try {
    const choice = tree.root.findByType('DropRewindOption');
    assert.equal(choice.props.selected, false);
    await act(() => choice.props.onChange(true));
    await act(() => button(tree, /^Send to/).props.onPress());
    const shares = screen.calls.outbox.queueShare;
    assert.equal(shares.length, 1);
    assert.equal(shares[0][1].post.drop, true);
    assert.equal(shares[0][1].post.rewind, true);
  } finally { await unmount(tree); }
  const banner = loadScreen('src/components/OutboxBanner.tsx').exports;
  assert.match(banner.postWords({ what: { kind: 'post', drop: true, rewind: true }, result: { dropLate: 0, dropRewound: true } }), /No 'late' label/);
});

test('Send to: when the server says no, the drop is posted late and the toast says the rewind was not used', async () => {
  const banner = loadScreen('src/components/OutboxBanner.tsx', {
    '@/lib/drop': { lateLabel: (s) => (s <= 120 ? { onTime: true, text: 'On time' } : { onTime: false, text: 'Late by 3h' }) },
  }).exports;
  const words = banner.postWords({ what: { kind: 'post', drop: true, rewind: true }, result: { dropLate: 11000, dropRewound: false } });
  assert.match(words, /Late by 3h \(the rewind wasn't available\)/);
});

// `store` = the App Store says you have Plus; `server` = the server knows it (from your plus_members row).
// `refreshes` counts how often the server was asked again.
function plusMock({ plus, store = false, server = false }) {
  const state = { refreshes: 0 };
  const mock = {
    usePlus: () => plus,
    useStorePlus: () => store,
    useServerPlus: () => server,
    refreshServerPlus: async () => { state.refreshes++; },
  };
  return { state, mock };
}

function rewindOption({ plus, late = true, store = false, server = false }) {
  const { state, mock } = plusMock({ plus, store, server });
  const screen = loadScreen('src/components/DropRewindOption.tsx', {
    '@/lib/drop': { useDropStatus: () => ({ kind: late ? 'late' : 'live', now: 0 }) },
    '@/lib/plus': mock,
    '@/lib/plusExtras': { shortDate: () => '9 Nov' },
  });
  const element = (props) => require('react').createElement(screen.exports.DropRewindOption, props);
  return { screen, element, state };
}

test('Drop rewind choice: shows the weekly count for Plus, and Peekaboo+ for everyone else', async () => {
  const render = async (element) => { let tree; await act(async () => { tree = renderer.create(element); }); return tree; };
  const changes = [];
  const plus = rewindOption({ plus: true });
  let tree = await render(plus.element({ allowances: ALLOWANCES, selected: false, onChange: (on) => changes.push(on) }));
  assert.equal(textOf(tree.root.findAllByType('Text')[0]), "⏰ Post without 'late' (1 left this week)");
  await act(() => tree.root.findByType('Pressable').props.onPress());
  assert.deepEqual(changes, [true]);
  await unmount(tree);

  const usedUp = rewindOption({ plus: true });
  tree = await render(usedUp.element({ allowances: { ...ALLOWANCES, rewindsLeft: 0 }, selected: false, onChange: (on) => changes.push(on) }));
  assert.equal(textOf(tree.root.findAllByType('Text')[0]), "⏰ Post without 'late' (0 left this week)");
  assert.equal(tree.root.findByType('Pressable').props.disabled, true);
  await unmount(tree);

  const free = rewindOption({ plus: false });
  tree = await render(free.element({ allowances: { ...ALLOWANCES, plus: false }, selected: false, onChange: (on) => changes.push(on) }));
  await act(() => tree.root.findByType('Pressable').props.onPress());
  assert.deepEqual(free.screen.calls.routes, [['push', '/plus']]);
  assert.deepEqual(changes, [true]);
  await unmount(tree);

  const notLate = rewindOption({ plus: true, late: false });
  tree = await render(notLate.element({ allowances: ALLOWANCES, selected: false, onChange: () => {} }));
  assert.equal(tree.toJSON(), null, 'only shown once the drop is late');
  await unmount(tree);
});

test('Drop rewind choice right after buying: "Unlocking…" (asks the server again), never the Peekaboo+ screen', async () => {
  const render = async (element) => { let tree; await act(async () => { tree = renderer.create(element); }); return tree; };
  const changes = [];
  const unlocking = rewindOption({ plus: true, store: true, server: false });
  let tree = await render(unlocking.element({ allowances: { ...ALLOWANCES, plus: false }, selected: false, onChange: (on) => changes.push(on) }));
  const texts = tree.root.findAllByType('Text').map(textOf);
  assert.equal(texts[0], "⏰ Post without 'late'");
  assert.equal(texts[1], '⏳ Unlocking your Peekaboo+… tap to check again');
  assert.ok(!texts.includes('⭐'), 'no Peekaboo+ star');
  assert.equal(unlocking.state.refreshes, 1, 'the server is asked again when the choice appears');
  await act(() => tree.root.findByType('Pressable').props.onPress());
  assert.equal(unlocking.state.refreshes, 2, 'tapping asks the server again');
  assert.deepEqual(unlocking.screen.calls.routes, [], 'never sent to buy Peekaboo+ again');
  assert.deepEqual(changes, [], 'it cannot be picked until the server knows');
  await unmount(tree);

  // The server knows now (even though this list of allowances is older): it can be picked.
  const known = rewindOption({ plus: true, store: true, server: true });
  tree = await render(known.element({ allowances: { ...ALLOWANCES, plus: false }, selected: false, onChange: (on) => changes.push(on) }));
  assert.equal(textOf(tree.root.findAllByType('Text')[0]), "⏰ Post without 'late' (1 left this week)");
  await act(() => tree.root.findByType('Pressable').props.onPress());
  assert.deepEqual(changes, [true]);
  assert.equal(known.state.refreshes, 0);
  await unmount(tree);
});
