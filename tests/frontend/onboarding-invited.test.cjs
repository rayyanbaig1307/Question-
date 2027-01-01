// 🎁 "Who invited you?" – the first sign-up step (src/app/(app)/onboarding/invited.tsx): a new account types the
// username of the friend who invited it, and that friend gets one of the 5 points for free Peekaboo+.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, act, textOf, unmount } = require('./harness.cjs');

function setup({ reward = { canSay: true }, fetchFails = false, never = false, sayFails = null } = {}) {
  const seen = { replaced: [], said: [] };
  const screen = loadScreen('src/app/(app)/onboarding/invited.tsx', {
    'expo-router': { router: { replace: (to) => seen.replaced.push(to) } },
    '@/lib/auth': { useMe: () => ({ userId: 'newbie' }) },
    '@/lib/inviteReward': {
      fetchInviteReward: () => (never ? new Promise(() => {}) : fetchFails ? Promise.reject(new Error('offline')) : Promise.resolve(reward)),
      sayWhoInvitedMe: async (...args) => {
        seen.said.push(args);
        if (sayFails) throw new Error(sayFails);
      },
    },
  });
  return { screen, seen };
}
async function show(options) {
  const made = setup(options);
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(made.screen.exports.default)); });
  await act(async () => {});
  return { ...made, tree };
}
const words = (tree) => textOf(tree.root).replace(/\s+/g, ' ');
const input = (tree) => tree.root.findAll((node) => node.type === 'TextInput')[0];
const press = (tree, label) => {
  const button = tree.root.findAll((node) => typeof node.props.onPress === 'function' && (node.props.accessibilityLabel === label || node.props.title === label))[0];
  assert.ok(button, `a "${label}" button`);
  return act(async () => { await button.props.onPress(); });
};

test('a new account is asked, types the username, and the friend gets the point', async () => {
  const { tree, seen } = await show();
  try {
    assert.match(words(tree), /Who invited you\?/);
    assert.deepEqual(seen.replaced, []);
    await act(async () => { input(tree).props.onChangeText(' @Ray_1 '); });
    await press(tree, 'Send who invited you');
    assert.deepEqual(seen.said, [['newbie', 'Ray_1']]);
    assert.match(words(tree), /Thanks!/);
    assert.match(words(tree), /@ray_1 got the point/);
    assert.equal(input(tree), undefined, 'it can only be answered once');
    await press(tree, 'Next');
    assert.deepEqual(seen.replaced, ['/onboarding/friends']);
  } finally { await unmount(tree); }
});

test('nothing is sent while the box is empty', async () => {
  const { tree, seen } = await show();
  try {
    await act(async () => { input(tree).props.onChangeText('  @ '); });
    await act(async () => { await input(tree).props.onSubmitEditing(); });
    assert.deepEqual(seen.said, []);
  } finally { await unmount(tree); }
});

test("the server's own words are shown when the username is wrong, and you can try again", async () => {
  const { tree, seen } = await show({ sayFails: "We couldn't find that username" });
  try {
    await act(async () => { input(tree).props.onChangeText('nobody'); });
    await press(tree, 'Send who invited you');
    assert.match(words(tree), /couldn.t find that username/);
    assert.ok(input(tree), 'the box is still there');
    assert.deepEqual(seen.replaced, []);
  } finally { await unmount(tree); }
});

test('Skip goes on without sending anything', async () => {
  const { tree, seen } = await show();
  try {
    await press(tree, 'Skip');
    assert.deepEqual(seen.said, []);
    assert.deepEqual(seen.replaced, ['/onboarding/friends']);
  } finally { await unmount(tree); }
});

for (const [label, options] of [
  ['an account that already answered or is too old', { reward: { canSay: false } }],
  ['a server without invite rewards', { reward: null }],
  ['a server that cannot be reached', { fetchFails: true }],
]) {
  test(`${label} never sees the question: straight on to Find your friends`, async () => {
    const { tree, seen } = await show(options);
    try {
      assert.deepEqual(seen.replaced, ['/onboarding/friends']);
      assert.doesNotMatch(words(tree), /Who invited you/);
    } finally { await unmount(tree); }
  });
}

test('a slow server never holds a new person on this screen', async () => {
  const { tree, seen, screen } = await show({ never: true });
  try {
    assert.deepEqual(seen.replaced, []);
    // The screen set one timer (the harness keeps it instead of waiting): running it moves on.
    assert.equal(screen.calls.timers.length, 1);
    await act(async () => { screen.calls.timers[0](); });
    assert.deepEqual(seen.replaced, ['/onboarding/friends']);
  } finally { await unmount(tree); }
});
