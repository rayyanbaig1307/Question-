const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, act, unmount, readSource, gestureStandIn, workletsStandIn } = require('./harness.cjs');

// ↩ Swipe to reply (src/components/SwipeToReply.tsx), used around every message in the one-on-one and group chats.
// The finger is played by calling the gesture's own callbacks (onUpdate while it moves, onDeactivate + onFinalize
// when it lets go), the way react-native-gesture-handler calls them on the phone.

// Values made inside the component come from its own little world: compare them as plain data.
const plain = (value) => JSON.parse(JSON.stringify(value));

function load() {
  const haptics = [];
  const screen = loadScreen('src/components/SwipeToReply.tsx', {
    'react-native-gesture-handler': gestureStandIn(),
    'react-native-worklets': workletsStandIn(),
    'expo-haptics': {
      impactAsync: async (style) => { haptics.push(`impact:${style}`); },
      selectionAsync: async () => { haptics.push('selection'); },
      notificationAsync: async () => { haptics.push('notification'); },
      ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
      NotificationFeedbackType: { Success: 'success' },
    },
  });
  return { screen, haptics, ...screen.exports };
}

// A message to swipe. `draw()` draws it again (the moving parts are worked out each time it's drawn).
async function open({ enabled } = {}) {
  const loaded = load();
  const replies = [];
  const Message = ({ n }) => React.createElement(loaded.SwipeToReply, { enabled, onReply: () => replies.push(n) }, React.createElement('Text', null, 'Hello 👋'));
  let tree;
  let n = 0;
  await act(() => { tree = renderer.create(React.createElement(Message, { n })); });
  const gesture = () => tree.root.findByType('GestureDetector').props.gesture;
  const draw = () => act(() => { n += 1; tree.update(React.createElement(Message, { n })); });
  // [the ↩ spot, the moving message]
  const parts = () => tree.root.findByType('GestureDetector').findByType('AnimatedView').children;
  const flat = (style) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
  const moved = () => plain(flat(parts()[1].props.style)).transform[0].translateX;
  const icon = () => plain(flat(parts()[0].props.style));
  const move = (translationX) => act(() => gesture().onUpdate({ translationX, translationY: 0, velocityX: 0, velocityY: 0 }));
  const letGo = (translationX, canceled = false) => act(() => {
    gesture().onDeactivate({ translationX, translationY: 0, velocityX: 0, velocityY: 0, canceled });
    gesture().onFinalize({ canceled });
  });
  return { ...loaded, tree, replies, gesture, draw, moved, icon, move, letGo };
}

test('it only starts on a clear drag to the right, and leaves up and down for scrolling the list', async () => {
  const swipe = await open();
  try {
    const config = swipe.gesture();
    // Right only: a single positive number starts it after 15 points to the right, never to the left.
    assert.equal(config.activeOffsetX, 15);
    // Gives up if the finger goes left first…
    assert.ok(config.failOffsetX < 0 && config.failOffsetX >= -15, String(config.failOffsetX));
    // …or up or down (that's the list scrolling).
    assert.deepEqual(plain(config.failOffsetY), [-12, 12]);
    // Never a minDistance (it can't be used with the offsets above).
    assert.equal(config.minDistance, undefined);
    assert.equal(config.enabled, true);
  } finally { await unmount(swipe.tree); }
});

test('letting go past the reply point replies once; short of it, left, or stopped by the phone does nothing', async () => {
  const swipe = await open();
  try {
    assert.equal(swipe.REPLY_SWIPE_DISTANCE, 60);
    await swipe.move(40);
    await swipe.letGo(40);
    assert.deepEqual(swipe.replies, [], 'a short swipe');
    await swipe.move(-120);
    await swipe.letGo(-120);
    assert.deepEqual(swipe.replies, [], 'a swipe to the left');
    await swipe.move(90);
    await swipe.letGo(90, true);
    assert.deepEqual(swipe.replies, [], 'the phone stopped the swipe (e.g. a call came in)');
    await swipe.move(90);
    await swipe.letGo(30);
    assert.deepEqual(swipe.replies, [], 'past it, then back before letting go');
    await swipe.move(75);
    await swipe.letGo(75);
    assert.deepEqual(swipe.replies, [0], 'past the reply point');
    await swipe.move(60);
    await swipe.letGo(60);
    assert.deepEqual(swipe.replies, [0, 0], 'right at the reply point counts');
  } finally { await unmount(swipe.tree); }
});

test('a light tick when the finger passes the reply point – once, and again only after going back', async () => {
  const swipe = await open();
  try {
    await swipe.move(30);
    await swipe.move(59);
    assert.deepEqual(swipe.haptics, []);
    await swipe.move(61);
    await swipe.move(90);
    await swipe.move(140);
    assert.deepEqual(swipe.haptics, ['impact:light'], 'one tick, not one per move');
    await swipe.move(50);
    await swipe.move(70);
    assert.deepEqual(swipe.haptics, ['impact:light', 'impact:light'], 'back under, then past again');
    await swipe.letGo(70);
    // A new swipe ticks again.
    await swipe.move(80);
    assert.deepEqual(swipe.haptics, ['impact:light', 'impact:light', 'impact:light']);
    await swipe.letGo(80);
  } finally { await unmount(swipe.tree); }
});

test('the message follows the finger a little, never further than 80 points, never left, and springs back', async () => {
  const swipe = await open();
  try {
    await swipe.draw();
    assert.equal(swipe.moved(), 0);
    assert.equal(swipe.icon().opacity, 0, 'the ↩ is hidden at rest');
    await swipe.move(30);
    await swipe.draw();
    assert.equal(swipe.moved(), 15, 'it keeps up with the finger once the swipe has started');
    await swipe.move(60);
    await swipe.draw();
    assert.equal(swipe.moved(), 45);
    assert.equal(swipe.icon().opacity, 1, 'the ↩ is all there at the reply point');
    await swipe.move(400);
    await swipe.draw();
    assert.ok(swipe.moved() > 45 && swipe.moved() < 80, `pulled hard it slows down and stops short of 80 (${swipe.moved()})`);
    await swipe.move(-200);
    await swipe.draw();
    assert.equal(swipe.moved(), 0, 'left: it does not move');
    await swipe.move(120);
    await swipe.letGo(120);
    await swipe.draw();
    assert.equal(swipe.moved(), 0, 'let go: back where it was');
    assert.equal(swipe.icon().opacity, 0);
  } finally { await unmount(swipe.tree); }
});

test('the ↩ turns pink at the reply point (easy to see in Dark too), and back when the finger goes back', async () => {
  const swipe = await open();
  const flat = (style) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
  // The pink circle with a white ↩ that sits on top of the plain one.
  const pink = () => {
    const spot = swipe.tree.root.findByType('GestureDetector').findByType('AnimatedView').children[0];
    const ready = spot.findAllByType('AnimatedView').find((node) => node.findAllByType('Ionicons').length === 1 && node !== spot);
    return plain(flat(ready.props.style));
  };
  try {
    await swipe.draw();
    assert.equal(pink().opacity, 0, 'not pink at rest');
    await swipe.move(50);
    await swipe.draw();
    assert.equal(pink().opacity, 0, 'not pink before the reply point');
    await swipe.move(60);
    await swipe.draw();
    assert.equal(pink().opacity, 1, 'pink at the reply point: let go now to reply');
    assert.equal(pink().backgroundColor, swipe.screen.modules['@/theme'].colors.accent);
    await swipe.move(40);
    await swipe.draw();
    assert.equal(pink().opacity, 0, 'back under it: not pink any more');
    await swipe.letGo(40);
  } finally { await unmount(swipe.tree); }
});

test('pullFor: nothing at first or to the left, as far as the finger up to the reply point, then less and less', () => {
  const { pullFor } = load();
  assert.equal(pullFor(-50), 0);
  assert.equal(pullFor(0), 0);
  assert.equal(pullFor(15), 0);
  assert.equal(pullFor(Number.NaN), 0);
  assert.equal(pullFor(40), 25);
  assert.equal(pullFor(60), 45);
  let last = { dx: 60, pull: 45 };
  for (const dx of [61, 70, 90, 150, 300, 1000, 100000]) {
    const pull = pullFor(dx);
    assert.ok(pull > last.pull && pull < 80, `${dx} → ${pull}`);
    // Harder to pull: the message moves less than the finger did.
    assert.ok(pull - last.pull < dx - last.dx, `${last.dx} → ${dx}: ${last.pull} → ${pull}`);
    last = { dx, pull };
  }
  assert.ok(pullFor(300) - pullFor(200) < 10, 'far out it hardly moves');
});

test('a message that cannot be replied to does not swipe', async () => {
  const swipe = await open({ enabled: false });
  try {
    assert.equal(swipe.gesture().enabled, false);
  } finally { await unmount(swipe.tree); }
});

test('the ↩ is hidden from screen readers; they get a "Reply" action on the bubble instead', async () => {
  const swipe = await open();
  try {
    const spot = swipe.tree.root.findByType('GestureDetector').findByType('AnimatedView').children[0];
    assert.equal(spot.props.accessibilityElementsHidden, true);
    assert.equal(spot.props.importantForAccessibility, 'no-hide-descendants');
    assert.equal(spot.props.pointerEvents, 'none', 'it never takes a tap meant for the message');
    assert.deepEqual(spot.findAllByType('Ionicons').map((icon) => icon.props.name), ['arrow-undo', 'arrow-undo']);
  } finally { await unmount(swipe.tree); }
  const { replyActionProps } = load();
  assert.deepEqual(plain(replyActionProps(undefined)), {}, 'nothing for a message that cannot be replied to');
  const replies = [];
  const props = replyActionProps(() => replies.push('reply'));
  assert.deepEqual(plain(props.accessibilityActions), [{ name: 'reply', label: 'Reply' }]);
  props.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } });
  assert.deepEqual(replies, [], 'a plain double tap still opens the message (not a reply)');
  props.onAccessibilityAction({ nativeEvent: { actionName: 'reply' } });
  assert.deepEqual(replies, ['reply']);
});

// No new native code: an update over the air must run on App Store builds 10 and 12, which already have all of these.
test('the swipe only uses packages every build already has', () => {
  const source = readSource('src/components/SwipeToReply.tsx');
  const imports = [...source.matchAll(/from '([^']+)'/g)].map((match) => match[1]).sort();
  assert.deepEqual(imports, [
    '@/theme', '@expo/vector-icons/Ionicons', 'expo-haptics', 'react', 'react-native', 'react-native-gesture-handler',
    'react-native-reanimated', 'react-native-worklets',
  ].sort());
  // react-native-gesture-handler 3.3's own hooks, the same ones the editor uses.
  assert.match(source, /import \{ GestureDetector, usePanGesture \} from 'react-native-gesture-handler';/);
});
