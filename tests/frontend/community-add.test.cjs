// 👥 "Add people" (src/app/(app)/communities/add/[id].tsx): your friends, with Add (or Added when already in it).
const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, act, textOf, unmount, host } = require('./harness.cjs');

const sam = { id: 'sam', username: 'sam', display_name: 'Sam', avatar_path: null };
const jo = { id: 'jo', username: 'jo', display_name: 'Jo', avatar_path: null };

test('friends not in it get Add; adding says so and turns the button into Added; search narrows the list', async () => {
  const added = [];
  const screen = loadScreen('src/app/(app)/communities/add/[id].tsx', {
    'expo-router': { useLocalSearchParams: () => ({ id: 'c1' }) },
    '@/components/ui/PillButton': { PillButton: host('PillButton') },
    '@/lib/friends': { fetchFriends: async () => [sam, jo] },
    '@/lib/communities': {
      // Communities are hidden in the app (since 18 Dec 2026); this checks the screen as it is when switched on.
      COMMUNITIES_SHOWN: true,
      fetchCommunityMembers: async () => [{ user_id: 'jo', role: 'member' }],
      addToCommunity: async (...args) => { added.push(args); },
    },
  });
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.default)); });
  try {
    const buttons = () => tree.root.findAllByType('PillButton');
    assert.deepEqual(buttons().map((b) => b.props.title), ['Add', 'Added']);
    await act(async () => { await buttons()[0].props.onPress(); });
    assert.deepEqual(added, [['alice', 'c1', 'sam']]);
    assert.deepEqual(buttons().map((b) => b.props.title), ['Added', 'Added']);
    assert.ok(screen.calls.toasts.some((t) => String(t).includes('Sam is in')));
    await act(async () => { tree.root.findByType('TextInput').props.onChangeText('jo'); });
    assert.equal(buttons().length, 1);
    assert.ok(textOf(tree.root).includes('@jo'));
  } finally { await unmount(tree); }
});
