// The row of small buttons on a friend's profile (src/components/FriendActions.tsx). The owner, 6 Dec 2026: "Add the
// send a message button here as well as pin as a bestie button here make them small and not super big like it is
// here and make it super simple and symmetrical good to view".
const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, act, textOf, unmount } = require('./harness.cjs');

const BOB = { id: 'bob', username: 'bob', display_name: 'Bob' };

async function row(props = {}, { pullUp = true, unfriendFails = null } = {}) {
  const calls = { routes: [], sheets: [], toasts: [], removed: [], bestie: 0, changed: 0 };
  const screen = loadScreen('src/components/FriendActions.tsx', {
    'expo-router': { router: { push: (to) => calls.routes.push(to) } },
    '@/components/Overlays': { useOverlays: () => ({ showOptions: (sheet) => calls.sheets.push(sheet), showToast: (text) => calls.toasts.push(text) }) },
    '@/lib/auth': { useMe: () => ({ userId: 'me' }) },
    '@/lib/errors': { friendlyError: (error) => error.message },
    '@/lib/friends': { removeFriendLink: async (id) => { if (unfriendFails) throw new Error(unfriendFails); calls.removed.push(id); } },
    '@/lib/pullUp': { usePullUps: () => ({ available: pullUp }) },
    '@/theme': { colors: { accent: '#FF4F9A', card: '#1E1E2A', text: '#FFFFFF' }, font: { small: { fontSize: 13 } }, radius: { md: 16 }, space: { xs: 4, sm: 8 } },
  });
  let tree;
  const element = React.createElement(screen.exports.FriendActions, {
    person: BOB, linkId: 'link-1', bestie: false, onBestie: () => { calls.bestie++; }, onChanged: () => { calls.changed++; }, ...props,
  });
  await act(async () => { tree = renderer.create(element); });
  const tiles = () => tree.root.findAllByType('Pressable');
  const words = () => tiles().map((tile) => textOf(tile.findByType('Text')));
  const flat = (style) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
  const look = (tile) => flat(typeof tile.props.style === 'function' ? tile.props.style({ pressed: false }) : tile.props.style);
  return { tree, calls, tiles, words, look, screen };
}

test('four small buttons of the same size, in one row: Message, Bestie, Pull up, Friends', async () => {
  const { tree, tiles, words, look } = await row();
  try {
    assert.deepEqual(words(), ['Message', 'Bestie', 'Pull up', 'Friends']);
    assert.deepEqual(tiles().map((tile) => tile.findByType('Ionicons').props.name), ['chatbubble-ellipses', 'heart-outline', 'location', 'checkmark-circle']);
    // The same size and look, so the row is even from side to side.
    const looks = tiles().map(look);
    for (const style of looks) assert.deepEqual(style, looks[0]);
    assert.equal(looks[0].flex, 1);
    assert.ok(tiles().every((tile) => tile.findByType('Ionicons').props.size === 20), 'small pictures');
    // One word each, on one line; it shrinks a little before it is cut and grows only a little with big text.
    for (const tile of tiles()) {
      const text = tile.findByType('Text');
      assert.equal(text.props.numberOfLines, 1);
      assert.equal(text.props.adjustsFontSizeToFit, true);
      assert.ok(text.props.maxFontSizeMultiplier <= 1.3);
    }
    // A screen reader hears what each one does.
    assert.deepEqual(tiles().map((tile) => tile.props.accessibilityLabel),
      ['Send Bob a message', 'Pin Bob as a bestie', 'Invite Bob to pull up', 'You and Bob are friends. Options']);
    assert.ok(tiles().every((tile) => tile.props.accessibilityRole === 'button'));
  } finally { await unmount(tree); }
});

test('Message opens the chat, Pull up opens the invite with them ticked, Bestie asks the profile to pin', async () => {
  const { tree, tiles, calls } = await row();
  try {
    const [message, bestie, pullUp] = tiles();
    await act(() => message.props.onPress());
    await act(() => pullUp.props.onPress());
    assert.equal(calls.routes[0], '/chat/bob');
    assert.equal(calls.routes[1].pathname, '/pull-up/new');
    assert.equal(calls.routes[1].params.friends, 'bob');
    await act(() => bestie.props.onPress());
    assert.equal(calls.bestie, 1);
  } finally { await unmount(tree); }
});

test('a pinned bestie: a filled heart and a pink edge; the button now unpins', async () => {
  const { tree, tiles, look } = await row({ bestie: true });
  try {
    const bestie = tiles()[1];
    assert.equal(bestie.findByType('Ionicons').props.name, 'heart');
    assert.equal(look(bestie).borderColor, '#FF4F9A');
    assert.equal(bestie.props.accessibilityState.selected, true);
    assert.equal(bestie.props.accessibilityLabel, 'Bob is pinned as a bestie. Unpin');
    assert.equal(look(tiles()[0]).borderColor, 'transparent', 'the others keep their size (an unseen edge)');
  } finally { await unmount(tree); }
});

test('a button whose feature the server doesn\'t have is left out, and the rest share the row evenly', async () => {
  const noBesties = await row({ bestie: undefined });
  try { assert.deepEqual(noBesties.words(), ['Message', 'Pull up', 'Friends']); } finally { await unmount(noBesties.tree); }
  const noPullUp = await row({}, { pullUp: false });
  try { assert.deepEqual(noPullUp.words(), ['Message', 'Bestie', 'Friends']); } finally { await unmount(noPullUp.tree); }
  const neither = await row({ bestie: undefined }, { pullUp: false });
  try {
    assert.deepEqual(neither.words(), ['Message', 'Friends']);
    assert.ok(neither.tiles().every((tile) => neither.look(tile).flex === 1));
  } finally { await unmount(neither.tree); }
});

test('Friends asks before unfollowing (which ends the friendship, said plainly), then says so and loads the profile again; a failure says why', async () => {
  const { tree, tiles, calls } = await row();
  try {
    await act(() => tiles()[3].props.onPress());
    const [sheet] = calls.sheets;
    assert.equal(sheet.title, '@bob');
    assert.equal(sheet.options.length, 1);
    assert.match(sheet.message, /stop being friends/);
    assert.equal(sheet.options[0].label, 'Unfollow');
    assert.equal(sheet.options[0].destructive, true);
    assert.deepEqual(calls.removed, [], 'nothing happens until you choose');
    await act(() => sheet.options[0].onPress());
    assert.deepEqual(calls.removed, ['link-1']);
    assert.equal(calls.toasts.at(-1), "Unfollowed @bob. You're not friends any more.");
    assert.equal(calls.changed, 1);
  } finally { await unmount(tree); }

  const failing = await row({}, { unfriendFails: 'No internet' });
  try {
    await act(() => failing.tiles()[3].props.onPress());
    await act(() => failing.calls.sheets[0].options[0].onPress());
    assert.deepEqual(failing.screen.calls.alerts.at(-1).slice(0, 2), ['Oops', 'No internet']);
    assert.equal(failing.calls.changed, 0);
    assert.equal(failing.tiles()[3].props.disabled, false, 'the button works again');
  } finally { await unmount(failing.tree); }
});

test('someone without a name is called by their @username', async () => {
  const { tree, tiles } = await row({ person: { id: 'zed', username: 'zed', display_name: '  ' } });
  try { assert.equal(tiles()[0].props.accessibilityLabel, 'Send @zed a message'); } finally { await unmount(tree); }
});
