const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, renderScreen, act, unmount, host, textOf } = require('./harness.cjs');

// 🎞️ Film cameras on the Peekaboo camera (the owner, 21 Dec 2026: "different filters and angles – free for all
// users, but some of the best ones need Peekaboo+"). The real controls (components/camera/FilmBar.tsx), the real
// preview and countdown, on the real camera page (components/home/CameraPage.tsx) and the real editor
// (app/(app)/editor.tsx). The looks and sums themselves: tests/unit/film-cameras.test.mjs.
const plain = value => JSON.parse(JSON.stringify(value));

// The pictures (assets/cameras, assets/film): just names here.
const pictures = {
  CAMERA_ICONS: new Proxy({}, { get: (_target, id) => `icon:${String(id)}` }),
  GRAIN: 'grain', VIGNETTE: 'vignette', SCRATCHES: 'scratches', PIXEL_GRID: 'pixel-grid',
};
const filmLayersModule = () => loadScreen('src/components/camera/FilmLayers.tsx', { './filmPictures': pictures }).exports;

function loadCamera(firstAnswer) {
  const calls = { pushed: [], shots: 0, recordings: 0, saved: [] };
  const noop = () => {};
  let answer = firstAnswer;
  const listeners = new Set();
  const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); };
  const usePlusAnswer = () => React.useSyncExternalStore(subscribe, () => answer);
  const setAnswer = next => { answer = next; listeners.forEach(listener => listener()); };
  // A video keeps recording until the test stops it.
  let finishRecording = null;
  class CameraView extends React.Component {
    async takePictureAsync() { calls.shots++; return { uri: 'file:///qa-shot.jpg' }; }
    recordAsync() { calls.recordings++; return new Promise(resolve => { finishRecording = () => resolve({ uri: 'file:///qa-video.mov' }); }); }
    stopRecording() { finishRecording?.(); }
    render() { return React.createElement('CameraView', this.props); }
  }
  const useShared = initial => React.useRef({ value: initial, get() { return this.value; }, set(value) { this.value = value; } }).current;
  const film = filmLayersModule();
  const preview = loadScreen('src/components/camera/FilmPreview.tsx', { './FilmLayers': film }).exports;
  const bar = loadScreen('src/components/camera/FilmBar.tsx', {
    './filmPictures': pictures,
  }).exports;
  const countdown = loadScreen('src/components/camera/Countdown.tsx').exports;
  const screen = loadScreen('src/components/home/CameraPage.tsx', {
    'expo-camera': { CameraView, useCameraPermissions: () => [{ granted: true }, noop], useMicrophonePermissions: () => [{ granted: true }, noop] },
    'expo-image-picker': { launchImageLibraryAsync: async () => ({ canceled: true, assets: [] }) },
    'expo-router': { router: { push: to => calls.pushed.push(to), back: noop } },
    'react-native-reanimated': {
      __esModule: true, default: { View: host('AnimatedView') },
      cancelAnimation: noop, Easing: { linear: 'linear' }, useAnimatedStyle: callback => callback(), useSharedValue: useShared,
      withSequence: (...values) => values[0], withTiming: value => value,
    },
    'react-native-gesture-handler': { GestureDetector: host('GestureDetector'), usePinchGesture: () => ({}), useSimultaneousGestures: () => ({}), useTapGesture: () => ({}) },
    'react-native-worklets': { scheduleOnRN: noop },
    '@/components/Bouncy': { Bouncy: host('Bouncy') },
    '@/components/DropPill': { DropPill: host('DropPill'), DropTimer: host('DropTimer') },
    '@/components/IconButton': { IconButton: host('IconButton') },
    '@/components/SafeEdge': { SafeEdge: host('SafeEdge') },
    '@/lib/drop': { useDropDone: () => null, useDropStatus: () => ({ kind: 'waiting' }) },
    '@/lib/faceLens': { FACE_LENS_AVAILABLE: false },
    '@/lib/faceMesh': { FACE_MESH_AVAILABLE: false },
    '@/lib/friends': { useIncomingRequestCount: () => 0 },
    '@/lib/plus': { usePlus: () => answer === 'yes', usePlusAnswer },
    '@/lib/screenFlash': { brightenScreen: async () => async () => {}, SCREEN_FLASH_COLOR: 'white', SCREEN_FLASH_WARMUP_MS: 0 },
    '@/lib/filmSettings': { loadCameraSettings: () => new Promise(() => {}), saveCameraSettings: saved => calls.saved.push(plain(saved)) },
    './ModeDial': { ModeDial: host('ModeDial'), GroupGuessCaption: host('GroupGuessCaption'), MainCharacterCaption: host('MainCharacterCaption') },
    '@/components/camera/FilmBar': bar,
    '@/components/camera/FilmPreview': preview,
    '@/components/camera/Countdown': countdown,
  });
  return { screen, calls, setAnswer, parts: { FilmBar: bar.FilmBar, FilmPreview: preview.FilmPreview, Countdown: countdown.Countdown } };
}

async function renderCamera(answer = 'no', props = {}) {
  const { screen, calls, setAnswer, parts } = loadCamera(answer);
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.CameraPage, { active: true, ...props })); });
  const all = type => tree.root.findAll(node => node.type === type);
  const pressable = label => tree.root.findAll(node => node.type === 'Pressable' && node.props.accessibilityLabel === label)[0] ?? null;
  const press = async label => {
    const node = pressable(label);
    assert.ok(node, `no button "${label}"`);
    await act(() => node.props.onPress());
  };
  const bar = () => all(parts.FilmBar)[0] ?? null;
  // The film looks are bubbles on the mode row (its own test: mode-dial.test.cjs); this is a pick there.
  const dial = () => all('ModeDial')[0] ?? null;
  const film = async id => { let answer; await act(() => { answer = dial().props.onFilm(id); }); return answer; };
  const look = () => dial().props.film;
  const iconButton = label => all('IconButton').find(node => node.props.label === label) ?? null;
  // The controls are hidden until you tap their button next to the shutter.
  const controls = async () => { await act(() => iconButton('Camera controls').props.onPress()); };
  const closeControls = async () => { await act(() => iconButton('Close camera controls').props.onPress()); };
  const preview = () => all(parts.FilmPreview)[0] ?? null;
  const shutter = () => tree.root.findByType('Bouncy');
  const countdown = () => all(parts.Countdown)[0] ?? null;
  // Runs the timers there are right now (each once), not the ones they start.
  const ran = new Set();
  const tickOnce = async () => {
    const upTo = screen.calls.timers.length;
    for (let i = 0; i < upTo; i++) {
      if (ran.has(i) || screen.calls.clearedTimers.has(i + 1)) continue;
      ran.add(i);
      await act(() => screen.calls.timers[i]());
    }
  };
  const editorParams = () => calls.pushed.filter(to => to && to.pathname === '/editor').map(to => plain(to.params));
  return { tree, calls, screen, all, pressable, press, bar, dial, film, look, iconButton, controls, closeControls, preview, shutter, countdown, tickOnce, editorParams, setAnswer: next => act(() => setAnswer(next)) };
}

test('the camera opens clear: film looks on the mode row, controls hidden behind one button, no lens label', async () => {
  const camera = await renderCamera('no');
  try {
    assert.equal(camera.bar(), null, 'no controls until you ask');
    assert.equal(camera.look(), 'natural');
    assert.equal(camera.preview().props.lens, null, 'no "24mm" on the normal lens');
    // Nothing picked: the photo goes to the editor exactly as before.
    await act(() => camera.shutter().props.onPress());
    assert.deepEqual(camera.editorParams(), [{ uri: 'file:///qa-shot.jpg', fit: 'cover' }]);

    await camera.controls();
    for (const label of ['Shape', 'Exposure', 'Lens', 'Colour', 'Flash', 'Timer', 'More camera settings']) assert.ok(camera.pressable(label), label);
    assert.equal(camera.dial(), null, 'the controls take the row\'s place, so the screen never gets fuller');
    assert.equal(camera.preview().props.lens, '24mm');
    await camera.closeControls();
    assert.equal(camera.bar(), null);
    assert.ok(camera.dial());
  } finally { await unmount(camera.tree); }
});

test('a changed control leaves a small dot on the controls button; a look alone does not', async () => {
  const camera = await renderCamera('no');
  const dot = () => camera.tree.root.findAll(node => node.props.testID === 'controls-moved').length > 0;
  try {
    assert.equal(dot(), false);
    await camera.film('snapsquare');
    assert.equal(dot(), false, 'its square shape came with the look');
    await camera.controls();
    await camera.press('Timer');
    await camera.press('Timer: 3s');
    await camera.closeControls();
    assert.equal(dot(), true);
  } finally { await unmount(camera.tree); }
});

test('one thing at a time: another mode or the plain camera takes the look (and the shape it brought) off', async () => {
  const camera = await renderCamera('no');
  try {
    await camera.film('snapsquare');
    assert.equal(camera.preview().props.settings.shape, '1:1');
    await act(() => camera.dial().props.onChange('photo'));
    assert.equal(camera.look(), 'natural');
    assert.equal(camera.preview().props.settings.shape, 'full');
    // From Googly straight to a film look: back on the photo camera with that look.
    await act(() => camera.dial().props.onChange('googly'));
    assert.equal(camera.preview(), null);
    await camera.film('noir');
    assert.equal(camera.dial().props.mode, 'photo');
    assert.equal(camera.preview().props.settings.look, 'noir');
    await act(() => camera.dial().props.onChange('googly'));
    assert.equal(camera.look(), 'natural');
  } finally { await unmount(camera.tree); }
});

test('picking a free camera: the preview shows it, it is remembered, and the photo takes it to the editor', async () => {
  const camera = await renderCamera('no');
  try {
    await camera.film('noir');
    assert.equal(camera.look(), 'noir');
    assert.equal(camera.preview().props.settings.look, 'noir');
    // The preview draws the softened colour layers with blend modes.
    const layers = camera.preview().findAll(node => node.type === 'View' && Array.isArray(node.props.style) && node.props.style[1] && node.props.style[1].mixBlendMode);
    assert.ok(layers.length >= 2);
    assert.ok(layers.every(layer => layer.props.style[1].opacity <= 0.35 + 1e-9), 'the preview is never hidden');
    assert.equal(camera.calls.saved.at(-1).film.look, 'noir');
    assert.deepEqual(camera.calls.pushed, [], 'no Peekaboo+ screen for a free camera');
    await act(() => camera.shutter().props.onPress());
    const [params] = camera.editorParams();
    assert.equal(params.uri, 'file:///qa-shot.jpg');
    assert.equal(JSON.parse(params.film).look, 'noir');
  } finally { await unmount(camera.tree); }
});

test('a Peekaboo+ camera: refused (Peekaboo+ screen) when sure you have no Plus, fine with Plus, and a short wait while checking', async () => {
  const no = await renderCamera('no');
  try {
    assert.equal(await no.film('cinematic'), false, 'the row glides back');
    assert.deepEqual(no.calls.pushed, ['/plus']);
    assert.equal(no.look(), 'natural');
  } finally { await unmount(no.tree); }

  const yes = await renderCamera('yes');
  try {
    await yes.film('cinematic');
    assert.equal(yes.look(), 'cinematic');
    assert.deepEqual(yes.calls.pushed, []);
    await act(() => yes.shutter().props.onPress());
    assert.equal(JSON.parse(yes.editorParams()[0].film).look, 'cinematic');
  } finally { await unmount(yes.tree); }

  const checking = await renderCamera('checking');
  try {
    await checking.film('studio67');
    assert.equal(checking.look(), 'studio67');
    assert.equal(checking.preview().props.settings.shape, '1:1', 'its square shape comes with it');
    // Plus never got confirmed: back to Natural and the Peekaboo+ screen.
    await checking.tickOnce();
    assert.equal(checking.look(), 'natural');
    assert.deepEqual(checking.calls.pushed, ['/plus']);
    // The wait is used up: the next pick is refused straight away.
    await checking.film('vivid');
    assert.equal(checking.look(), 'natural');
    assert.deepEqual(checking.calls.pushed, ['/plus', '/plus']);
  } finally { await unmount(checking.tree); }

  const confirmed = await renderCamera('checking');
  try {
    await confirmed.film('dusk125');
    await confirmed.setAnswer('yes');
    await confirmed.tickOnce();
    assert.equal(confirmed.look(), 'dusk125', 'confirmed in time: it stays');
    assert.deepEqual(confirmed.calls.pushed, []);
  } finally { await unmount(confirmed.tree); }
});

test('the round controls open their panel under the row and close again', async () => {
  const camera = await renderCamera('no');
  try {
    await camera.controls();
    await camera.press('Shape');
    await camera.press('Shape: 1:1');
    assert.equal(camera.bar().props.settings.shape, '1:1');
    assert.equal(camera.preview().props.settings.shape, '1:1');
    await camera.press('Close Shape');
    assert.equal(camera.pressable('Shape: 1:1'), null, 'the panel is gone');

    await camera.press('Lens');
    // Android: the real zoom can't be worked out, so only 24mm (back to normal) – never a "50mm" that does nothing.
    for (const label of ['Lens: 13mm .5x', 'Lens: 28mm 1.2x', 'Lens: 35mm 1.5x', 'Lens: 50mm 2x']) assert.equal(camera.pressable(label), null, label);
    await camera.press('Lens: 24mm 1x');
    assert.equal(camera.preview().props.lens, '24mm');
    assert.equal(camera.tree.root.findAll(node => node.type === 'CameraView')[0].props.zoom, 0);
    await camera.press('Close Lens');

    await camera.press('Exposure');
    assert.ok(camera.tree.root.findAll(node => node.props.accessibilityLabel === 'Exposure' && node.props.accessibilityRole === 'adjustable').length > 0);
    await camera.press('Close Exposure');

    await camera.press('Colour');
    await camera.press('Colour: Indoor light');
    assert.deepEqual(plain(camera.bar().props.settings.wb), { preset: 'tungsten', x: -0.55, y: 0 });
    await camera.press('Close Colour');

    await camera.press('Flash');
    await camera.press('Flash: Auto');
    assert.equal(camera.tree.root.findAll(node => node.type === 'CameraView')[0].props.flash, 'auto');
    await camera.press('Close Flash');

    await camera.press('More camera settings');
    await camera.press('More: Date on'.replace('on', 'off'));
    assert.equal(camera.bar().props.settings.date, true);
    await camera.press('More: Reset all');
    assert.equal(camera.bar().props.settings.shape, 'full');
    assert.equal(camera.bar().props.settings.date, null);
    assert.equal(camera.tree.root.findAll(node => node.type === 'CameraView')[0].props.flash, 'off');
    assert.equal(camera.preview().props.lens, '24mm');
    assert.equal(camera.pressable('More: Reset all'), null, 'reset closes the panel');
  } finally { await unmount(camera.tree); }
});

test('the timer counts down with big numbers, then takes the photo; a tap stops it', async () => {
  const camera = await renderCamera('no');
  try {
    await camera.controls();
    await camera.press('Timer');
    await camera.press('Timer: 3s');
    await camera.closeControls();
    await act(() => camera.shutter().props.onPress());
    assert.equal(camera.calls.shots, 0, 'not yet');
    assert.equal(camera.countdown().props.left, 3);
    assert.equal(textOf(camera.countdown()).startsWith('3'), true);
    await camera.tickOnce();
    assert.equal(camera.countdown().props.left, 2);
    await camera.tickOnce();
    assert.equal(camera.countdown().props.left, 1);
    await camera.tickOnce();
    assert.equal(camera.countdown(), null);
    assert.equal(camera.calls.shots, 1, 'the photo at 0');
    assert.equal(camera.editorParams().length, 1);

    // Again, and this time a tap stops it.
    await act(() => camera.shutter().props.onPress());
    assert.equal(camera.countdown().props.left, 3);
    await act(() => camera.tree.root.findAll(node => node.type === 'Pressable' && /Tap to stop the timer/.test(node.props.accessibilityLabel ?? ''))[0].props.onPress());
    assert.equal(camera.countdown(), null);
    await camera.tickOnce();
    await camera.tickOnce();
    await camera.tickOnce();
    assert.equal(camera.calls.shots, 1, 'no second photo');
    // The shutter during a countdown stops it too.
    await act(() => camera.shutter().props.onPress());
    await act(() => camera.shutter().props.onPress());
    assert.equal(camera.countdown(), null);
    await camera.tickOnce();
    assert.equal(camera.calls.shots, 1);
  } finally { await unmount(camera.tree); }
});

test("a chat's camera has the film cameras too, and its photo takes the look along", async () => {
  const camera = await renderCamera('no', { sendTo: 'bob' });
  try {
    assert.ok(camera.iconButton('Camera controls'));
    await camera.film('sepia80');
    await act(() => camera.shutter().props.onPress());
    const [params] = camera.editorParams();
    assert.equal(params.to, 'bob');
    assert.equal(JSON.parse(params.film).look, 'sepia80');
  } finally { await unmount(camera.tree); }
});

test('hidden in other modes, for drops, Guess Who and check-ins, and while recording (videos are plain)', async () => {
  const camera = await renderCamera('no');
  try {
    await camera.film('noir');
    await act(() => camera.tree.root.findByType('ModeDial').props.onChange('guess'));
    assert.equal(camera.iconButton('Camera controls'), null);
    assert.equal(camera.preview(), null);
    await act(() => camera.shutter().props.onPress());
    assert.equal(camera.editorParams()[0].film, undefined, 'a Guess Who photo has no look');
    await camera.film('noir');
    await camera.controls();
    assert.ok(camera.bar());

    // Hold for a video: the controls go while recording, and the video has no look.
    let recording;
    await act(() => { recording = camera.shutter().props.onLongPress(); });
    // (The camera waits a moment for video mode.)
    for (let i = 0; i < 3 && camera.calls.recordings === 0; i++) await camera.tickOnce();
    assert.equal(camera.bar(), null, 'no film controls while recording');
    assert.equal(camera.preview(), null);
    await act(async () => { camera.shutter().props.onPressOut(); await recording; });
    const video = camera.editorParams().at(-1);
    assert.equal(video.video, '1');
    assert.equal(video.film, undefined);
    assert.ok(camera.bar(), 'back after recording');
  } finally { await unmount(camera.tree); }

  for (const props of [{ drop: true }, { guess: true }, { checkIn: true }]) {
    const other = await renderCamera('no', props);
    try {
      assert.equal(other.iconButton('Camera controls'), null, JSON.stringify(props));
      assert.equal(other.dial()?.props.film, undefined);
      assert.equal(other.preview(), null);
    } finally { await unmount(other.tree); }
  }
});

test('the shape guide sits in the free space above the controls, and the editor gets that same box', async () => {
  const camera = await renderCamera('no');
  try {
    await camera.controls();
    // Before anything is measured: the middle of the screen.
    await camera.press('Shape');
    await camera.press('Shape: 1:1');
    assert.deepEqual(plain(camera.preview().props.box), { left: 0, top: 124, width: 320, height: 320 });
    // The buttons at the top end at 70; the controls at the bottom start at 300 (a short phone with a tall stack).
    const edges = camera.all('SafeEdge');
    await act(() => edges.find(node => node.props.edge === 'top').props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 320, height: 70 } } }));
    await act(() => edges.find(node => node.props.edge === 'bottom').props.onLayout({ nativeEvent: { layout: { x: 0, y: 300, width: 320, height: 268 } } }));
    // Free: 70 + 30 (room for the "24mm" label) … 300 - 8 = 100 … 292, so a 192 square in the middle of it.
    const box = plain(camera.preview().props.box);
    assert.deepEqual(box, { left: 64, top: 100, width: 192, height: 192 });
    assert.ok(box.top + box.height <= 300, 'nothing in the guide is behind the controls');
    await act(() => camera.shutter().props.onPress());
    const [params] = camera.editorParams();
    assert.deepEqual(JSON.parse(params.filmBox), box);
    assert.equal(JSON.parse(params.film).shape, '1:1');
  } finally { await unmount(camera.tree); }

  // Full screen: no box is sent.
  const full = await renderCamera('no');
  try {
    await full.film('noir');
    await act(() => full.shutter().props.onPress());
    assert.equal(full.editorParams()[0].filmBox, undefined);
  } finally { await unmount(full.tree); }
});

test('a face mode turning to the selfie camera starts it fresh: normal lens, and no auto flash', async () => {
  const camera = await renderCamera('yes');
  try {
    await camera.controls();
    await camera.press('Flash');
    await camera.press('Flash: Auto');
    await camera.closeControls();
    const cameraView = () => camera.tree.root.findAll(node => node.type === 'CameraView')[0];
    assert.equal(cameraView().props.flash, 'auto');
    await act(() => camera.tree.root.findByType('ModeDial').props.onChange('googly'));
    await act(() => camera.tree.root.findByType('ModeDial').props.onChange('photo'));
    assert.equal(cameraView().props.facing, 'front');
    await camera.controls();
    assert.equal(camera.bar().props.flash, 'off', 'auto is for the back camera only');
    assert.deepEqual(plain(camera.bar().props.flashModes), ['off', 'on']);
    assert.equal(camera.bar().props.lens, '24');
    assert.equal(camera.preview().props.lens, '24mm');
    assert.deepEqual(plain(camera.bar().props.lenses.map(lens => lens.id)), ['24']);
  } finally { await unmount(camera.tree); }
});

// The film bar on its own, as the camera shows it (the harness's phone is 320 × 568).
async function renderBar(overrides = {}) {
  const { parts } = loadCamera('no');
  const settings = { look: 'natural', shape: 'full', exposure: 0, wb: { preset: 'auto', x: 0, y: 0 }, grain: true, date: null };
  const calls = { settings: [] };
  let tree;
  const Bar = () => {
    const [now, setNow] = React.useState(settings);
    return React.createElement(parts.FilmBar, {
      settings: now, onSettings: next => { calls.settings.push(next); setNow(next); },
      lenses: [{ id: '24', mm: 24, factor: 1, label: '1x', ultraWide: false }], lens: '24', lensText: '24mm', onLens() {},
      flash: 'off', flashModes: ['off', 'on'], onFlash() {}, timer: 0, onTimer() {}, onReset() {}, ...overrides,
    });
  };
  await act(async () => { tree = renderer.create(React.createElement(Bar)); });
  const press = async label => {
    const node = tree.root.findAll(n => n.type === 'Pressable' && n.props.accessibilityLabel === label)[0];
    assert.ok(node, `no button "${label}"`);
    await act(() => node.props.onPress());
  };
  return { tree, calls, press };
}
const flat = style => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));

test('on a 320-wide phone all seven round buttons fit across (the "⋯" is not cut off)', async () => {
  const bar = await renderBar();
  try {
    const labels = ['Shape', 'Exposure', 'Lens', 'Colour', 'Flash', 'Timer', 'More camera settings'];
    const bubbles = labels.map(label => bar.tree.root.findAll(n => n.type === 'Pressable' && n.props.accessibilityLabel === label)[0]);
    const widths = bubbles.map(node => flat(node.props.style).width);
    const row = bar.tree.root.findAll(n => n.type === 'ScrollView')[0];
    const gap = flat(row.props.contentContainerStyle).gap;
    // 320 minus the camera's side margins (16 each).
    assert.ok(widths.reduce((a, b) => a + b, 0) + gap * (labels.length - 1) <= 320 - 32, `${widths} gap ${gap}`);
  } finally { await unmount(bar.tree); }
});

test('with big phone text, the words in the film bar only grow a little (they sit in fixed-size buttons)', async () => {
  const bar = await renderBar({ timer: 3 });
  try {
    const check = () => {
      // (A word inside another one, like the small "mm", takes its limit from the outer one.)
      const insideText = node => { for (let up = node.parent; up; up = up.parent) if (up.type === 'Text') return true; return false; };
      const texts = bar.tree.root.findAll(n => n.type === 'Text' && !insideText(n));
      assert.ok(texts.length > 0);
      for (const text of texts) assert.ok(text.props.maxFontSizeMultiplier && text.props.maxFontSizeMultiplier <= 1.3, `"${textOf(text)}" grows without a limit`);
    };
    check();
    for (const panel of ['Shape', 'Exposure', 'Colour', 'Timer', 'More camera settings']) {
      await bar.press(panel);
      check();
      await bar.press(`Close ${panel}`);
    }
    // The choice pills can grow taller instead of spilling their words.
    await bar.press('Lens');
    const pill = bar.tree.root.findAll(n => n.type === 'Pressable' && n.props.accessibilityLabel === 'Lens: 24mm 1x')[0];
    assert.equal(flat(pill.props.style).height, undefined);
    assert.equal(flat(pill.props.style).minHeight, 44);
  } finally { await unmount(bar.tree); }
});

test('picked and "on" things are white, never yellow (the Peekaboo look)', async () => {
  const bar = await renderBar();
  try {
    const colours = () => JSON.stringify(bar.tree.toJSON()).toUpperCase();
    await bar.press('Exposure');
    assert.ok(!colours().includes('#FFC14D'), 'the exposure marker');
    await bar.press('Close Exposure');
    await bar.press('Colour');
    await bar.press('Colour: Indoor light');
    await bar.press('Close Colour');
    assert.ok(!colours().includes('#FFC14D'), 'the thermometer');
    const dot = bar.tree.root.findAll(n => n.props.testID === 'colour-on')[0];
    assert.ok(dot, 'a small dot says a colour shift is on');
    assert.equal(flat(dot.props.style).backgroundColor, '#FFFFFF');
  } finally { await unmount(bar.tree); }
});

test('a screen reader can use the colour pad: warmer, cooler, pinker, greener, said in words', async () => {
  const bar = await renderBar();
  try {
    await bar.press('Colour');
    const pad = () => bar.tree.root.findAll(n => n.type === 'View' && n.props.accessibilityLabel === 'Colour pad')[0];
    assert.equal(pad().props.accessible, true);
    assert.equal(pad().props.accessibilityRole, 'adjustable');
    assert.deepEqual(plain(pad().props.accessibilityActions.map(action => action.name)), ['increment', 'decrement', 'pinker', 'greener']);
    assert.equal(pad().props.accessibilityValue.text, 'No change');
    await act(() => pad().props.onAccessibilityAction({ nativeEvent: { actionName: 'increment' } }));
    await act(() => pad().props.onAccessibilityAction({ nativeEvent: { actionName: 'pinker' } }));
    assert.deepEqual(plain(bar.calls.settings.at(-1).wb), { preset: 'custom', x: 0.1, y: 0.1 });
    assert.equal(pad().props.accessibilityValue.text, 'A little warmer and a little pinker');
    await act(() => pad().props.onAccessibilityAction({ nativeEvent: { actionName: 'decrement' } }));
    await act(() => pad().props.onAccessibilityAction({ nativeEvent: { actionName: 'greener' } }));
    assert.deepEqual(plain(bar.calls.settings.at(-1).wb), { preset: 'auto', x: 0, y: 0 });
  } finally { await unmount(bar.tree); }
});

// ---------------------------------------------------------------------------
// The editor: the look is laid over the photo inside the box that becomes the picture.
// ---------------------------------------------------------------------------

function editorFixture({ film, answer = 'no', params = {} } = {}) {
  const calls = { pushed: [], dismissedTo: [] };
  const useShared = initial => React.useRef({ value: initial, get() { return this.value; }, set(value) { this.value = value; } }).current;
  let plusAnswer = answer;
  const screen = loadScreen('src/app/(app)/editor.tsx', {
    ...Object.fromEntries(['CropTool', 'DraggableItem', 'StickerPicker', 'TextComposer'].map(name => [`@/components/editor/${name}`, { [name]: host(name) }])),
    'expo-crypto': { randomUUID: () => 'qa-id' },
    'expo-router': { useFocusEffect: () => {}, router: { dismissTo(path) { calls.dismissedTo.push(path); }, push(to) { calls.pushed.push(to); }, back() {} }, useLocalSearchParams: () => ({ uri: 'file:///qa-photo.jpg', fit: 'cover', to: 'bob', ...(film ? { film: JSON.stringify(film) } : {}), ...params }) },
    'expo-status-bar': { StatusBar: host('StatusBar') },
    'react-native-gesture-handler': { GestureDetector: host('GestureDetector'), usePanGesture: () => ({}), usePinchGesture: () => ({}), useTapGesture: () => ({}), useSimultaneousGestures: () => ({}) },
    'react-native-reanimated': { __esModule: true, default: { View: host('AnimatedView') }, useSharedValue: useShared, useAnimatedStyle: callback => callback(), withTiming: value => value },
    'react-native-view-shot': { captureRef: async () => 'file:///qa-finished.jpg' },
    'react-native-worklets': { scheduleOnRN() {} },
    '@/components/editor/filters': { FILTERS: [{ name: 'No filter', layers: [] }], FilterLayers: host('FilterLayers') },
    '@/components/editor/stickers': { TEXT_COLORS: ['white'], randomOffset: () => 0 },
    '@/components/IconButton': { IconButton: host('IconButton') },
    '@/components/SafeEdge': { SafeEdge: host('SafeEdge') },
    '@/lib/eyeTrack': { CAN_TRACK_EYES: false },
    '@/lib/keeps': { addKeep: async () => {} },
    '@/lib/plus': { usePlus: () => plusAnswer === 'yes', usePlusAnswer: () => plusAnswer },
    '@/components/camera/FilmLayers': filmLayersModule(),
  }, { timers: 'real' });
  return { screen, calls };
}
const sendButton = tree => tree.root.findAllByType('Pressable').find(node => node.props.accessibilityRole === 'button' && /^Send/.test(textOf(node)));
const canvasOf = tree => tree.root.findAll(node => node.type === 'View' && node.props.collapsable === false)[0];

// The shaped box inside the editor's picture (the View that holds the photo, the filter and the look).
const shapedBox = tree => tree.root.findAll(node => node.type === 'View' && Array.isArray(node.props.style) && node.props.style[0] && node.props.style[0].isolation === 'isolate' && node.props.style[1] && node.props.style[1].width !== undefined)[0] ?? null;
const coverPhoto = tree => tree.root.findAll(node => node.type === 'Image' && node.props.resizeMode === 'cover')[0];

test('the editor lays the look on the photo in a shaped box inside a screen-shaped picture, and sends it baked in', async () => {
  const { screen, calls } = editorFixture({ film: { look: 'snapsquare', shape: '1:1', exposure: 1, wb: { preset: 'custom', x: 0.5, y: 0 }, grain: true, date: true } });
  const tree = await renderScreen(screen);
  try {
    const canvas = canvasOf(tree);
    // The picture that is sent stays the whole (screen-shaped) canvas, like every other photo: the story and peek
    // viewers fill the screen with it, so a square photo would otherwise lose its sides there.
    assert.equal(Array.isArray(canvas.props.style[0]), false, 'the whole screen, not a box');
    // In its middle, the 1:1 box, as wide as the 320 × 568 screen (black around it).
    const box = shapedBox(tree);
    assert.ok(box);
    assert.deepEqual(plain(box.props.style[1]), { left: 0, top: 124, width: 320, height: 320 });
    // No guide box from the camera: the middle of the screen, so the photo sits as it was.
    assert.deepEqual(plain(coverPhoto(tree).props.style), { position: 'absolute', left: 0, top: -124, width: 320, height: 568 });
    // Inside the shaped box: the look's colour layers (with blend modes), the instant border and the date.
    const layers = box.findAll(node => node.type === 'View' && node.props.testID === 'film-layers');
    assert.equal(layers.length, 1);
    const blends = layers[0].findAll(node => node.type === 'View' && Array.isArray(node.props.style) && node.props.style[1] && node.props.style[1].mixBlendMode);
    // 2 of the camera (its third, "less colour", is mixed into the photo itself), 1 colour (warmer), 2 exposure (lighter).
    assert.equal(blends.length, 5);
    assert.equal(blends[0].props.style[1].opacity, 0.35, 'the full strength on the photo (not the preview)');
    assert.ok(layers[0].findAll(node => node.type === 'Text').some(node => /^'\d\d \d\d \d\d$/.test(textOf(node))), 'the date stamp');
    assert.ok(layers[0].findAll(node => node.type === 'Image' && node.props.source === 'grain').length === 1, 'grain');
    assert.equal(box.findAll(node => node.type === 'FilterLayers').length, 1, "the editor's own filter stays inside the box too");
    assert.equal(screen.calls.alerts.length, 0);
    // Send: the picture (with the look in it) goes to the chat.
    await act(() => sendButton(tree).props.onPress());
    assert.equal(screen.calls.outbox.sendLater.length, 1);
    assert.deepEqual(plain(screen.calls.outbox.sendLater[0][3].capture), { kind: 'photo', uri: 'file:///qa-finished.jpg' });
    assert.deepEqual(calls.dismissedTo, ['/chat/bob']);
  } finally { await unmount(tree); }
});

test("the camera's guide box (filmBox) is exactly what fills the shaped box; a bad one is the middle of the screen", async () => {
  // The guide was a 160 × 160 square at (80, 60) on the camera screen: the photo is made twice as big, so exactly
  // that part fills the 320 × 320 box.
  const good = editorFixture({ film: { look: 'noir', shape: '1:1' }, params: { filmBox: JSON.stringify({ left: 80, top: 60, width: 160, height: 160 }) } });
  let tree = await renderScreen(good.screen);
  try {
    assert.deepEqual(plain(shapedBox(tree).props.style[1]), { left: 0, top: 124, width: 320, height: 320 });
    assert.deepEqual(plain(coverPhoto(tree).props.style), { position: 'absolute', left: -160, top: -120, width: 640, height: 1136 });
  } finally { await unmount(tree); }

  for (const filmBox of ['not json', JSON.stringify({ left: 0, top: 0, width: 100, height: 300 }), JSON.stringify({ left: 900, top: 0, width: 100, height: 100 })]) {
    const bad = editorFixture({ film: { look: 'noir', shape: '1:1' }, params: { filmBox } });
    tree = await renderScreen(bad.screen);
    try {
      assert.deepEqual(plain(coverPhoto(tree).props.style), { position: 'absolute', left: 0, top: -124, width: 320, height: 568 }, filmBox);
    } finally { await unmount(tree); }
  }
});

test('without a film look the editor is just as before', async () => {
  const { screen } = editorFixture();
  const tree = await renderScreen(screen);
  try {
    assert.equal(tree.root.findAll(node => node.type === 'View' && node.props.testID === 'film-layers').length, 0);
    assert.equal(canvasOf(tree).props.style[0].position, undefined, 'the whole screen, not a box');
  } finally { await unmount(tree); }
});

test('the editor refuses a Peekaboo+ look without Peekaboo+: plain photo when sure, nothing sent while still checking', async () => {
  // Sure you don't have Plus: the photo is plain (the free extras stay), and you're told why.
  const no = editorFixture({ film: { look: 'cinematic', shape: '3:4' }, answer: 'no' });
  let tree = await renderScreen(no.screen);
  try {
    const layers = tree.root.findAll(node => node.type === 'FilmLayers' || (node.props.testID === 'film-layers'));
    const filmNode = tree.root.findAll(node => node.props && node.props.settings && node.props.settings.look !== undefined)[0];
    assert.ok(layers.length > 0);
    assert.equal(filmNode.props.settings.look, 'natural');
    assert.equal(filmNode.props.settings.shape, '3:4', 'the shape is free');
    assert.equal(no.screen.calls.alerts.length, 1);
    assert.match(no.screen.calls.alerts[0][1], /Big Screen comes with Peekaboo\+/);
    await act(() => sendButton(tree).props.onPress());
    assert.equal(no.screen.calls.outbox.sendLater.length, 1, 'sent – without the Peekaboo+ look');
  } finally { await unmount(tree); }

  // Still checking: Send waits (nothing goes out) until you remove the look.
  const checking = editorFixture({ film: { look: 'oldfilm' }, answer: 'checking' });
  tree = await renderScreen(checking.screen);
  try {
    const filmNode = () => tree.root.findAll(node => node.props && node.props.settings && node.props.settings.look !== undefined)[0];
    assert.equal(filmNode().props.settings.look, 'oldfilm', 'shown while we check');
    await act(() => sendButton(tree).props.onPress());
    assert.equal(checking.screen.calls.outbox.sendLater.length, 0, 'nothing sent');
    const [title, , buttons] = checking.screen.calls.alerts.at(-1);
    assert.match(title, /Peekaboo\+ camera/);
    // Save is held back the same way.
    const saveButton = tree.root.findAllByType('Pressable').find(node => node.props.accessibilityLabel === 'Save to Photos and Keeps');
    const before = checking.screen.calls.alerts.length;
    await act(() => saveButton.props.onPress());
    assert.equal(checking.screen.calls.alerts.length, before + 1);
    await act(() => buttons.find(button => button.text === 'Remove the look').onPress());
    assert.equal(filmNode().props.settings.look, 'natural');
    await act(() => sendButton(tree).props.onPress());
    assert.equal(checking.screen.calls.outbox.sendLater.length, 1);
  } finally { await unmount(tree); }

  // With Plus: sent with the look.
  const yes = editorFixture({ film: { look: 'oldfilm' }, answer: 'yes' });
  tree = await renderScreen(yes.screen);
  try {
    await act(() => sendButton(tree).props.onPress());
    assert.equal(yes.screen.calls.outbox.sendLater.length, 1);
    assert.equal(yes.screen.calls.alerts.length, 0);
  } finally { await unmount(tree); }
});
