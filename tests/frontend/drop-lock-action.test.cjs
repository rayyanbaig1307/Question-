const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, act, unmount, host, textOf } = require('./harness.cjs');

const words = (tree) => tree.root.findAllByType('Text').map(textOf).join('\n');

// The bottom of a locked drop card (DropLockAction in src/components/FeedCard.tsx): before today's drop goes off it
// says "⏰ Today's drop is at 5:13 PM"; once it has, it offers Open camera. It must change by itself while Home stays
// open – the React Compiler used to keep the first answer, so the card said "Today's drop is at…" until the app was
// closed (found by the release check, 28 Nov).

function loadAction(clock) {
  const animated = new Proxy(() => {}, { get: () => animated, apply: () => animated });
  return loadScreen('src/components/FeedCard.tsx', {
    'react-native-reanimated': {
      __esModule: true,
      default: { View: host('AnimatedView') },
      FadeOut: animated, ZoomIn: animated,
      useSharedValue: () => ({ get: () => 0, set() {} }),
      useAnimatedStyle: () => ({}),
      withDelay: () => 0, withSequence: () => 0, withTiming: () => 0,
    },
    'expo-image': { Image: host('ExpoImage') },
    '@/components/Bouncy': { Bouncy: host('Bouncy'), usePop: () => ({ pop() {}, style: {} }) },
    '@/components/DareBackButton': { DareBackButton: host('DareBackButton') },
    '@/components/DareBanner': { DareTag: host('DareTag'), ForfeitTag: host('ForfeitTag') },
    '@/components/DropPill': { DropBadge: host('DropBadge') },
    '@/components/HypeRating': { HypeRating: host('HypeRating') },
    '@/components/ScratchRevealSafe': { ScratchReveal: null },
    '@/components/VideoClipSafe': { VideoClip: host('VideoClip') },
    '@/lib/time': { timeAgo: () => '1h' },
    // Today's drop at 17:13 on the made-up clock.
    '@/lib/drop': {
      dropStatus: () => (clock.now < clock.dropAt
        ? { kind: 'waiting', at: new Date(clock.dropAt), now: clock.now }
        : { kind: 'late', at: new Date(clock.dropAt), now: clock.now }),
      dropNotYetAt: () => (clock.now < clock.dropAt ? '5:13 PM' : null),
    },
  });
}

test('a locked drop card turns from "Today\'s drop is at…" into Open camera by itself when the drop goes off', async () => {
  const dropAt = new Date(2026, 10, 28, 17, 13).getTime();
  const clock = { now: dropAt - 20 * 60_000, dropAt };
  const screen = loadAction(clock);
  // The screen's own clock, so its timer waits for the right time.
  screen.getBinding('Date').now = () => clock.now;
  let tree;
  await act(async () => {
    tree = renderer.create(React.createElement(screen.exports.DropLockAction, { text: 'Post your drop to see it', waitingText: 'Missed it' }));
  });
  try {
    assert.ok(words(tree).includes("Today's drop is at 5:13 PM"), words(tree));
    assert.equal(tree.root.findAllByType('Button').length, 0);
    // It waits until just after the drop (20 minutes, plus a second).
    const timer = screen.calls.timers.at(-1);
    assert.equal(typeof timer, 'function');
    // The drop goes off; the timer fires.
    clock.now = dropAt + 2000;
    await act(async () => timer());
    assert.ok(!words(tree).includes("Today's drop is at"), words(tree));
    assert.ok(words(tree).includes('Post your drop to see it'));
    assert.equal(tree.root.findAllByType('Button')[0].props.title, 'Open camera');
  } finally { await unmount(tree); }
});

test('the card never sets a timer longer than 30 minutes, and stops its timer when it goes away', async () => {
  const dropAt = new Date(2026, 10, 28, 17, 13).getTime();
  const clock = { now: dropAt - 5 * 60 * 60_000, dropAt };
  const screen = loadAction(clock);
  screen.getBinding('Date').now = () => clock.now;
  const waits = [];
  const realSet = screen.getBinding('setTimeout');
  screen.getBinding('globalThis').setTimeout = (callback, ms) => { waits.push(ms); return realSet(callback, ms); };
  let tree;
  await act(async () => {
    tree = renderer.create(React.createElement(screen.exports.DropLockAction, { text: 'x', waitingText: 'y' }));
  });
  assert.ok(waits.length > 0 && waits.every((ms) => ms <= 30 * 60_000), JSON.stringify(waits));
  const before = screen.calls.clearedTimers.size;
  await unmount(tree);
  assert.ok(screen.calls.clearedTimers.size > before, 'the timer is stopped');
});
