const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, loadPure, act, unmount, host, textOf } = require('./harness.cjs');

// The drawn 3D globe 🌍 itself (src/components/globe/GlobeView.tsx): what it puts on screen, and what dragging,
// pinching and tapping do. The sums and the drawing are the real ones' own tests (tests/unit/globe.test.mjs); here
// the drawing is a stand-in that writes down what it was asked to draw.
//
// The stand-ins behave like the real animations: a value that is told to glide keeps its old value until the test
// says the animations are finished (`finish()`).

const W = 390;
const H = 844;
const plain = value => JSON.parse(JSON.stringify(value));
const math = loadPure('src/lib/globeMath.ts');
const data = loadPure('src/components/globe/globeData.ts');

async function renderGlobe({ people = [], start = { latitude: 43.5, longitude: -79.9 }, still = false, paintFails = false, clearTop = 170, clearBottom = 150 } = {}) {
  const gestures = {};
  const values = [];
  const styles = [];
  const drawn = [];
  const pictures = [];
  const went = [];
  let brokenCalls = 0;
  let derived = [];
  const makeShared = (initial) => ({
    value: initial, glide: null, cancelled: 0,
    get() { return this.value; },
    set(next) {
      if (next && typeof next === 'object' && next.qa) this.glide = next; // starts gliding
      else { this.value = next; this.glide = null; }
    },
  });
  const useSharedValue = (initial) => {
    const ref = React.useRef(null);
    if (ref.current === null) {
      ref.current = makeShared(initial);
      values.push(ref.current);
    }
    return ref.current;
  };
  const screen = loadScreen('src/components/globe/GlobeView.tsx', {
    '@shopify/react-native-skia': {
      Canvas: host('Canvas'), Picture: host('Picture'),
      createPicture: (draw) => {
        const picture = { disposed: false, dispose() { this.disposed = true; } };
        pictures.push(picture);
        draw({ qa: 'canvas' });
        return picture;
      },
    },
    'react-native-reanimated': {
      __esModule: true,
      default: { View: host('AnimatedView'), Text: host('AnimatedText') },
      Easing: { out: f => f, cubic: x => x, linear: x => x },
      useSharedValue,
      useAnimatedStyle: (callback) => { styles.push(callback); return callback(); },
      // Worked out fresh every time it is read (the real one re-runs when its numbers change).
      useDerivedValue: (callback) => { const one = { get: () => callback() }; derived.push(one); return one; },
      useAnimatedReaction: () => {},
      useReducedMotion: () => still,
      cancelAnimation: (value) => { value.cancelled += 1; value.glide = null; },
      withTiming: (to, config) => ({ qa: 'timing', to, config }),
      withDecay: (config) => ({ qa: 'decay', config }),
      withRepeat: (animation, times) => ({ qa: 'repeat', animation, times }),
    },
    'react-native-gesture-handler': {
      GestureDetector: host('GestureDetector'),
      usePinchGesture: (config) => { gestures.pinch = config; return {}; },
      usePanGesture: (config) => { gestures.pan = config; return {}; },
      useTapGesture: (config) => { gestures.tap = config; return {}; },
      useSimultaneousGestures: () => ({}),
    },
    'react-native-worklets': { scheduleOnRN: (fn, ...args) => fn(...args), scheduleOnUI: fn => fn() },
    '@/components/Avatar': { Avatar: host('Avatar') },
    '@/lib/globeMath': math,
    './globeData': data,
    './globePaint': {
      paintSpace: (...args) => { if (paintFails) throw new Error('no drawing today'); drawn.push(['space', ...args.slice(1, 5), args[6]]); args[7].push({ dispose() {} }); },
      paintGlobe: (...args) => { drawn.push(['globe', ...args.slice(1, 6)]); },
    },
  });
  const props = { people, start, clearTop, clearBottom, onGo: (spot, close) => went.push([spot, close]), onBroken: () => { brokenCalls += 1; } };
  let tree;
  const warn = console.warn;
  console.warn = () => {};
  try {
    await act(async () => { tree = renderer.create(React.createElement(screen.exports.GlobeView, props)); });
    await act(() => tree.root.findByType('GestureDetector').findByType('AnimatedView').props.onLayout({ nativeEvent: { layout: { width: W, height: H } } }));
  } finally { console.warn = warn; }
  // The shared values, in the order the component makes them.
  const named = () => { const [bubbleSpots, size, lat0, lng0, scale, shown, top, bottom, pinchedAt, broken] = values; return { bubbleSpots, size, lat0, lng0, scale, shown, top, bottom, pinchedAt, broken }; };
  // Every timed glide arrives (the opening, the room at the top and bottom).
  const finish = () => { for (const value of values) if (value.glide?.qa === 'timing') value.set(value.glide.to); };
  // Where the ball is now (the first worked-out value) and one fresh drawing (the last one).
  const ball = () => derived[0].get();
  const draw = () => { drawn.length = 0; derived.at(-1).get(); return plain(drawn); };
  return { tree, gestures, values, named, finish, ball, draw, went, pictures, styles, rerender: async (changes) => { derived = []; await act(() => tree.update(React.createElement(screen.exports.GlobeView, { ...props, ...changes }))); }, broken: () => brokenCalls };
}

const me = { id: 'me', latitude: 43.5, longitude: -79.9, name: 'You', me: true };
const bob = { id: 'bob', latitude: 43.7, longitude: -79.4, name: 'Bob' };
const cara = { id: 'cara', latitude: 48.8, longitude: 2.3, name: 'Cara', down: true };

test('the globe opens facing the start place, sits in the middle of the free room, and turns slowly by itself', async () => {
  const globe = await renderGlobe({ people: [me] });
  try {
    const { lat0, lng0, scale, shown } = globe.named();
    assert.equal(lat0.get(), 43.5);
    assert.equal(lng0.get(), -79.9);
    assert.equal(scale.get(), 1);
    // Opening: it fades and grows in.
    assert.equal(shown.glide.to, 1);
    // By itself: one whole turn, again and again, slowly.
    assert.equal(lng0.glide.qa, 'repeat');
    assert.equal(lng0.glide.animation.to, -79.9 + 360);
    assert.ok(lng0.glide.animation.config.duration >= 60_000, 'slow');
    assert.equal(lng0.glide.times, -1);
    globe.finish();
    const ball = globe.ball();
    assert.equal(ball.cx, W / 2);
    assert.equal(ball.cy, 170 + (H - 170 - 150) / 2);
    assert.ok(Math.abs(ball.r - W * 0.46) < 1e-9, 'as wide as the phone allows');
    // What is drawn: space, then the ball, facing the same place.
    const [space, ballDrawn] = globe.draw();
    assert.deepEqual(space, ['space', W, H, ball.cx, ball.cy, -79.9]);
    assert.deepEqual(ballDrawn, ['globe', ball.cx, ball.cy, ball.r, 43.5, -79.9]);
  } finally { await unmount(globe.tree); }
});

test('"Reduce motion": it does not turn by itself; a start right at a pole is tilted back so the ball never flips', async () => {
  const globe = await renderGlobe({ still: true, start: { latitude: 89, longitude: 10 } });
  try {
    const { lat0, lng0 } = globe.named();
    assert.equal(lng0.glide, null);
    assert.equal(lat0.get(), math.MOST_TILT);
  } finally { await unmount(globe.tree); }
});

test('a small phone with a tall card: the ball never gets tiny', async () => {
  const globe = await renderGlobe({ clearTop: 170, clearBottom: 560 });
  try {
    globe.finish();
    assert.ok(globe.ball().r >= 100, `a ball of ${globe.ball().r} points`);
  } finally { await unmount(globe.tree); }
});

test('dragging spins the ball with your finger and stops it turning by itself; letting go lets it glide on', async () => {
  const globe = await renderGlobe({ start: { latitude: 0, longitude: 0 } });
  try {
    globe.finish();
    const { lat0, lng0 } = globe.named();
    const r = globe.ball().r;
    globe.gestures.pan.onBegin();
    assert.ok(lng0.cancelled >= 1, 'the slow turning stops');
    // A quarter of the way round to the right: the place facing you is now 90° further west.
    globe.gestures.pan.onUpdate({ changeX: (Math.PI / 2) * r, changeY: 0 });
    assert.ok(Math.abs(lng0.get() + 90) < 1e-9);
    assert.equal(lat0.get(), 0);
    // Down: more of the north – never past the tilt limit.
    globe.gestures.pan.onUpdate({ changeX: 0, changeY: 5000 });
    assert.equal(lat0.get(), math.MOST_TILT);
    // Let go while moving right and up: it glides the same way (west, and back south), staying inside the limit.
    globe.gestures.pan.onDeactivate({ velocityX: 300, velocityY: -200 });
    assert.equal(lng0.glide.qa, 'decay');
    assert.ok(lng0.glide.config.velocity < 0);
    assert.ok(lat0.glide.config.velocity < 0);
    assert.deepEqual(plain(lat0.glide.config.clamp), [-math.MOST_TILT, math.MOST_TILT]);
  } finally { await unmount(globe.tree); }
});

test('pinching makes the ball bigger or smaller within limits; pinched all the way in, the map opens at the place facing you', async () => {
  const globe = await renderGlobe({ start: { latitude: 10, longitude: 20 } });
  try {
    globe.finish();
    const { scale } = globe.named();
    const before = globe.ball().r;
    globe.gestures.pinch.onBegin();
    globe.gestures.pinch.onUpdate({ scaleChange: 1.5 });
    assert.equal(scale.get(), 1.5);
    assert.ok(Math.abs(globe.ball().r - before * 1.5) < 1e-9);
    globe.gestures.pinch.onDeactivate();
    assert.equal(globe.went.length, 0, 'not all the way in yet');
    globe.gestures.pinch.onUpdate({ scaleChange: 0.01 });
    assert.equal(scale.get(), math.SMALLEST);
    globe.gestures.pinch.onUpdate({ scaleChange: 100 });
    assert.equal(scale.get(), math.BIGGEST);
    globe.gestures.pinch.onDeactivate();
    assert.deepEqual(plain(globe.went), [[{ latitude: 10, longitude: 20 }, false]]);
  } finally { await unmount(globe.tree); }
});

test('a tap on the ball opens the map at the place under your finger; off the ball nothing; right after a pinch nothing', async () => {
  const globe = await renderGlobe({ start: { latitude: 0, longitude: 0 }, still: true });
  try {
    globe.finish();
    const { cx, cy, r } = globe.ball();
    // Off the ball (a corner of the screen).
    globe.gestures.tap.onActivate({ x: 4, y: 4 });
    assert.equal(globe.went.length, 0);
    // The middle: the place facing you.
    globe.gestures.tap.onActivate({ x: cx, y: cy });
    let [[spot, close]] = globe.went;
    assert.ok(Math.abs(spot.latitude) < 1e-9 && Math.abs(spot.longitude) < 1e-9);
    assert.equal(close, false);
    // Half-way to the right-hand edge: 30° east (the ball is round). Up is north.
    globe.gestures.tap.onActivate({ x: cx + r / 2, y: cy });
    assert.ok(Math.abs(globe.went.at(-1)[0].longitude - 30) < 1e-6);
    globe.gestures.tap.onActivate({ x: cx, y: cy - r / 2 });
    assert.ok(Math.abs(globe.went.at(-1)[0].latitude - 30) < 1e-6);
    // Two fingers lifting after a pinch can look like a tap: ignored.
    const count = globe.went.length;
    globe.gestures.pinch.onUpdate({ scaleChange: 1.01 });
    globe.gestures.tap.onActivate({ x: cx, y: cy });
    assert.equal(globe.went.length, count);
  } finally { await unmount(globe.tree); }
});

test('friends who are close together share one bubble ("You +1"); a tap on a bubble opens the map close in on them', async () => {
  const globe = await renderGlobe({ people: [me, bob, cara], start: { latitude: 45, longitude: -40 }, still: true });
  try {
    globe.finish();
    const bubbles = globe.tree.root.findAll(node => node.type === 'AnimatedView' && node.props.accessibilityRole === 'button');
    assert.deepEqual(bubbles.map(node => node.props.accessibilityLabel), ['You and 1 more. Opens the map here.', 'Cara. Opens the map here.']);
    const words = globe.tree.root.findAllByType('Text').map(textOf);
    assert.ok(words.includes('You +1') && words.includes('Cara') && words.includes('+1'));
    // The bubbles' own spots are known to the taps.
    assert.deepEqual(plain(globe.named().bubbleSpots.get()), [{ latitude: 43.5, longitude: -79.9 }, { latitude: 48.8, longitude: 2.3 }]);
    const { cx, cy, r } = globe.ball();
    const at = math.onGlobe(48.8, 2.3, 45, -40);
    // A tap a few points off Cara's bubble still counts as her bubble.
    globe.gestures.tap.onActivate({ x: cx + at.x * r + 8, y: cy - at.y * r - 6 });
    assert.deepEqual(plain(globe.went.at(-1)), [{ latitude: 48.8, longitude: 2.3 }, true]);
    // A screen reader's double tap on the first bubble does the same for that group.
    await act(() => bubbles[0].props.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } }));
    assert.deepEqual(plain(globe.went.at(-1)), [{ latitude: 43.5, longitude: -79.9 }, true]);
    // A bubble round the back can't be tapped: the tap there is just the place on the ball (or nothing).
    globe.named().lat0.set(-45);
    globe.named().lng0.set(140);
    const before = globe.went.length;
    const hidden = math.onGlobe(48.8, 2.3, -45, 140);
    assert.ok(hidden.z < 0);
    globe.gestures.tap.onActivate({ x: cx + hidden.x * r, y: cy - hidden.y * r });
    assert.ok(globe.went.length === before || globe.went.at(-1)[1] === false);
  } finally { await unmount(globe.tree); }
});

test('country names: one for each, moved with the ball, hidden round the back, under the title and under the card; a screen reader skips them', async () => {
  const globe = await renderGlobe({ start: { latitude: 60, longitude: 100 }, still: true });
  try {
    globe.finish();
    const names = globe.tree.root.findAllByType('AnimatedText');
    assert.equal(names.length, data.LABELS.length);
    const layer = globe.tree.root.findAll(node => node.props.importantForAccessibility === 'no-hide-descendants')[0];
    assert.ok(layer && layer.props.accessibilityElementsHidden && layer.props.pointerEvents === 'none');
    // The styles are worked out from where the ball is now: Russia (facing you) shows, Brazil (round the back) not.
    // (The first style is the globe's own fade-in; the names' styles follow, in order.)
    const styleOf = name => globe.styles[1 + data.LABELS.findIndex(label => label.name === name)]();
    assert.ok(styleOf('Russia').opacity > 0.9);
    assert.equal(styleOf('Brazil').opacity, 0);
    const { cx, cy } = globe.ball();
    const russia = styleOf('Russia').transform;
    assert.ok(Math.abs(russia[0].translateX + 65 - cx) < 40 && Math.abs(russia[1].translateY + 8 - cy) < 40, 'near the middle of the ball');
    // Small countries only show once the ball is pinched bigger.
    assert.equal(styleOf('Turkmenistan').opacity, 0);
    globe.named().lat0.set(39);
    globe.named().lng0.set(59);
    globe.named().scale.set(2);
    assert.ok(styleOf('Turkmenistan').opacity > 0.9);
    // Pinched big, a name that would sit under the title is hidden.
    globe.named().lat0.set(-10);
    assert.equal(styleOf('Russia').opacity, 0);
  } finally { await unmount(globe.tree); }
});

test('if the drawing fails, the globe says so once and stops drawing (it never takes the app down)', async () => {
  const globe = await renderGlobe({ paintFails: true });
  try {
    const warn = console.warn;
    console.warn = () => {};
    try { assert.deepEqual(globe.draw(), []); } finally { console.warn = warn; }
    assert.equal(globe.broken(), 1);
    assert.equal(globe.named().broken.get(), true);
    assert.deepEqual(globe.draw(), []);
    assert.equal(globe.broken(), 1, 'not again');
  } finally { await unmount(globe.tree); }
});

test('closing the globe stops its animations and lets go of its last drawing', async () => {
  const globe = await renderGlobe({ people: [me] });
  const { lng0 } = globe.named();
  const before = lng0.cancelled;
  await unmount(globe.tree);
  assert.ok(lng0.cancelled > before);
  assert.ok(globe.pictures.some(picture => picture.disposed), 'a drawing was let go of');
});
