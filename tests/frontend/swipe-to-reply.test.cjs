const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, act, unmount, host } = require('./harness.cjs');

// ↩ Swipe a chat message to the right to reply (src/components/chat/SwipeToReply.tsx). The message follows your
// finger; pulled far enough, the phone buzzes once and letting go starts the reply.
async function renderSwipe(props = {}) {
  const gesture = {};
  const calls = { replies: 0, buzzes: 0 };
  let styles = [];
  const screen = loadScreen('src/components/chat/SwipeToReply.tsx', {
    'expo-haptics': { impactAsync: async () => { calls.buzzes += 1; }, ImpactFeedbackStyle: { Light: 'light' } },
    'react-native-gesture-handler': { GestureDetector: host('GestureDetector'), usePanGesture: (config) => { Object.assign(gesture, config); return {}; } },
    'react-native-reanimated': {
      __esModule: true, default: { View: host('AnimatedView') },
      useSharedValue: (initial) => React.useRef({ value: initial, get() { return this.value; }, set(next) { this.value = next; } }).current,
      useAnimatedStyle: (updater) => { styles.push(updater); return updater(); },
      withTiming: (to) => to,
    },
    'react-native-worklets': { scheduleOnRN: (fn, ...args) => fn(...args) },
  });
  let tree;
  const element = (more = {}) => React.createElement(screen.exports.SwipeToReply, { onReply: () => { calls.replies += 1; }, ...props, ...more }, React.createElement('Message'));
  await act(async () => { tree = renderer.create(element()); });
  const [slide] = styles;
  // How far the message has moved right now.
  const moved = () => slide().transform[0].translateX;
  // One whole swipe: finger down at `from`, moved `by` points to the right, then lifted (or taken away by the phone).
  const swipe = (by, { from = 200, canceled = false, lift = true } = {}) => {
    gesture.onBegin({ absoluteX: from });
    gesture.onUpdate({ translationX: by });
    const far = moved();
    if (lift) { gesture.onDeactivate({ canceled }); gesture.onFinalize({ canceled }); }
    return far;
  };
  return { tree, gesture, calls, moved, swipe, element, at: screen.exports.SWIPE_REPLY_AT };
}

test('the swipe only starts on a clear move to the right, and gives way to scrolling up and down', async () => {
  const s = await renderSwipe();
  assert.ok(s.gesture.activeOffsetX > 0, 'to the right only');
  assert.deepEqual(Array.from(s.gesture.failOffsetY, Math.sign), [-1, 1]);
  await unmount(s.tree);
});

test('pulled far enough and let go: one buzz, one reply, and the message goes back', async () => {
  const s = await renderSwipe();
  const far = s.swipe(120);
  assert.ok(far >= s.at, 'it followed the finger past the reply point');
  assert.ok(far <= 84, 'and never further than its limit');
  assert.equal(s.calls.buzzes, 1);
  assert.equal(s.calls.replies, 1);
  assert.equal(s.moved(), 0);
  await unmount(s.tree);
});

test('a short pull follows the finger but does nothing when you let go', async () => {
  const s = await renderSwipe();
  const far = s.swipe(40);
  assert.ok(far > 0 && far < s.at);
  assert.deepEqual(s.calls, { replies: 0, buzzes: 0 });
  assert.equal(s.moved(), 0);
  await unmount(s.tree);
});

test('pulling far and then back before letting go does not reply; the buzz comes once each time you get there', async () => {
  const s = await renderSwipe();
  s.gesture.onBegin({ absoluteX: 200 });
  s.gesture.onUpdate({ translationX: 120 });
  s.gesture.onUpdate({ translationX: 130 });
  assert.equal(s.calls.buzzes, 1, 'not a buzz for every little move');
  s.gesture.onUpdate({ translationX: 30 });
  s.gesture.onDeactivate({ canceled: false });
  s.gesture.onFinalize({ canceled: false });
  assert.equal(s.calls.replies, 0);
  await unmount(s.tree);
});

test('a swipe to the left never moves the message', async () => {
  const s = await renderSwipe();
  assert.equal(s.swipe(-150), 0);
  assert.deepEqual(s.calls, { replies: 0, buzzes: 0 });
  await unmount(s.tree);
});

test('a swipe from the left edge of the screen (the iPhone\'s "go back") is left alone', async () => {
  const s = await renderSwipe();
  assert.equal(s.swipe(150, { from: 10 }), 0);
  assert.deepEqual(s.calls, { replies: 0, buzzes: 0 });
  // The next swipe, from the middle, works as usual.
  s.swipe(150);
  assert.equal(s.calls.replies, 1);
  await unmount(s.tree);
});

test('a swipe the phone takes away (cancelled) does not reply', async () => {
  const s = await renderSwipe();
  s.swipe(150, { canceled: true });
  assert.equal(s.calls.replies, 0);
  assert.equal(s.moved(), 0);
  await unmount(s.tree);
});

test('switched off (enabled=false) is passed on to the gesture; and the newest onReply is the one that runs', async () => {
  const s = await renderSwipe({ enabled: false });
  assert.equal(s.gesture.enabled, false);
  let second = 0;
  await act(async () => { s.tree.update(s.element({ enabled: true, onReply: () => { second += 1; } })); });
  assert.equal(s.gesture.enabled, true);
  s.swipe(150);
  assert.deepEqual([s.calls.replies, second], [0, 1]);
  await unmount(s.tree);
});
