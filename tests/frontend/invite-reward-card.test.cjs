// 🎁 "Bring 5 friends, get 3 months of Peekaboo+ free" – the card on the invite screen
// (src/components/InviteRewardCard.tsx) and its small helper (src/lib/inviteReward.ts).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, loadPure, act, textOf, unmount } = require('./harness.cjs');

function setup({ reward, sayFails = null } = {}) {
  const calls = [];
  const real = loadPure('src/lib/inviteReward.ts', { './supabase': { supabase: {} } });
  const card = loadScreen('src/components/InviteRewardCard.tsx', {
    'expo-router': { useFocusEffect: (run) => React.useEffect(() => run(), [run]) },
    '@/lib/auth': { useMe: () => ({ userId: 'ray', profile: { username: 'ray_1' } }) },
    '@/lib/inviteReward': {
      friendsToGo: real.friendsToGo,
      fetchInviteReward: async () => reward,
      sayWhoInvitedMe: async (...args) => {
        calls.push(args);
        if (sayFails) throw new Error(sayFails);
      },
    },
  });
  return { card, calls };
}
async function show(options) {
  const made = setup(options);
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(made.card.exports.InviteRewardCard)); });
  await act(async () => {});
  return { ...made, tree };
}
const words = (tree) => textOf(tree.root).replace(/\s+/g, ' ');
const REWARD = { friends: 2, need: 5, months: 3, rewards: 0, giftUntil: null, canSay: false };

test('it says what you get and how far you are', async () => {
  const { tree } = await show({ reward: REWARD });
  try {
    const seen = words(tree);
    assert.match(seen, /Bring 5 friends, get 3 months of Peekaboo\+ free/);
    assert.match(seen, /@ray_1/);
    assert.match(seen, /2 of 5/);
    assert.match(seen, /3 more friends for 3 months/);
    assert.equal(tree.root.findAll((node) => node.props.accessibilityLabel === '2 of 5 friends joined').length > 0, true);
    assert.equal(tree.root.findAll((node) => node.type === 'TextInput').length, 0, 'an old account is not asked who invited it');
  } finally { await unmount(tree); }
});

test('after a reward it shows until when, and counts the next five', async () => {
  const { tree } = await show({ reward: { ...REWARD, friends: 9, rewards: 1, giftUntil: '2027-04-01T12:00:00Z' } });
  try {
    const seen = words(tree);
    assert.match(seen, /4 of 5/);
    assert.match(seen, /free Peekaboo\+ until .*2027/);
    assert.match(seen, /1 more friend for another 3 months/);
  } finally { await unmount(tree); }
});

test('a new account can say who invited it, once', async () => {
  const { tree, calls } = await show({ reward: { ...REWARD, friends: 0, canSay: true } });
  try {
    const input = tree.root.findAll((node) => node.type === 'TextInput')[0];
    const send = () => tree.root.findAll((node) => node.props.accessibilityLabel === 'Send who invited you' && typeof node.props.onPress === 'function')[0];
    await act(async () => input.props.onChangeText('maya'));
    await act(async () => send().props.onPress());
    assert.deepEqual(calls, [['ray', 'maya']]);
    assert.match(words(tree), /Thanks!/);
    assert.equal(tree.root.findAll((node) => node.type === 'TextInput').length, 0);
  } finally { await unmount(tree); }
});

test('the server’s own words are shown when it says no', async () => {
  const { tree } = await show({ reward: { ...REWARD, canSay: true }, sayFails: "We couldn't find that username" });
  try {
    const input = tree.root.findAll((node) => node.type === 'TextInput')[0];
    await act(async () => input.props.onChangeText('nobody'));
    await act(async () => tree.root.findAll((node) => node.props.accessibilityLabel === 'Send who invited you' && typeof node.props.onPress === 'function')[0].props.onPress());
    assert.match(words(tree), /couldn't find that username/);
    assert.equal(tree.root.findAll((node) => node.type === 'TextInput').length, 1, 'you can try again');
  } finally { await unmount(tree); }
});

test('nothing is drawn on a server without invite rewards', async () => {
  const { tree } = await show({ reward: null });
  try { assert.equal(tree.toJSON(), null); } finally { await unmount(tree); }
});

test('friends to go: 5, 4 … 1, then 5 again', () => {
  const { friendsToGo } = loadPure('src/lib/inviteReward.ts', { './supabase': { supabase: {} } });
  assert.deepEqual([0, 1, 4, 5, 9].map((friends) => friendsToGo({ friends, need: 5 })), [5, 4, 1, 5, 1]);
});
