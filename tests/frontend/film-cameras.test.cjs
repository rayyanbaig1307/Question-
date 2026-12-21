const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, renderScreen, act, unmount, host, textOf } = require('./harness.cjs');

// 🎞️ Film cameras on the Glimpse camera (the owner, 21 Dec 2026: "different filters and angles – free for all
// users, but some of the best ones need Glimpse+"). The real controls (components/camera/FilmBar.tsx), the real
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
    '@/components/PlusBadge': { PlusPill: host('PlusPill') },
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
  return { tree, calls, screen, all, pressable, press, bar, preview, shutter, countdown, tickOnce, editorParams, setAnswer: next => act(() => setAnswer(next)) };
}

test('the home camera shows the film camera row and its controls, Natural picked, with Glimpse+ stars', async () => {
  const camera = await renderCamera('no');
  try {
    assert.ok(camera.bar(), 'the controls are there');
    for (const label of ['Shape', 'Exposure', 'Lens', 'Colour', 'Flash', 'Timer', 'More camera settings']) assert.ok(camera.pressable(label), label);
    const natural = camera.pressable('Natural camera');
    assert.equal(natural.props.accessibilityState.selected, true);
    assert.ok(camera.pressable('Noir camera'));
    const cinematic = camera.pressable('Cinematic camera, Glimpse+');
    assert.ok(cinematic);
    assert.equal(cinematic.findAll(node => node.type === 'PlusPill').length, 1, 'the ⭐ on a Glimpse+ camera');
    assert.equal(camera.pressable('Noir camera').findAll(node => node.type === 'PlusPill').length, 0);
    // The preview and the lens label.
    assert.ok(camera.preview());
    assert.equal(camera.preview().props.lens, '24mm');
    // Nothing picked: the photo goes to the editor exactly as before.
    await act(() => camera.shutter().props.onPress());
    assert.deepEqual(camera.editorParams(), [{ uri: 'file:///qa-shot.jpg', fit: 'cover' }]);
  } finally { await unmount(camera.tree); }
});

test('picking a free camera: the preview shows it, it is remembered, and the photo takes it to the editor', async () => {
  const camera = await renderCamera('no');
  try {
    await camera.press('Noir camera');
    assert.equal(camera.pressable('Noir camera').props.accessibilityState.selected, true);
    assert.equal(camera.bar().props.settings.look, 'noir');
    assert.equal(camera.preview().props.settings.look, 'noir');
    // The preview draws the softened colour layers with blend modes.
    const layers = camera.preview().findAll(node => node.type === 'View' && Array.isArray(node.props.style) && node.props.style[1] && node.props.style[1].mixBlendMode);
    assert.ok(layers.length >= 2);
    assert.ok(layers.every(layer => layer.props.style[1].opacity <= 0.35 + 1e-9), 'the preview is never hidden');
    assert.equal(camera.calls.saved.at(-1).film.look, 'noir');
    assert.deepEqual(camera.calls.pushed, [], 'no Glimpse+ screen for a free camera');
    await act(() => camera.shutter().props.onPress());
    const [params] = camera.editorParams();
    assert.equal(params.uri, 'file:///qa-shot.jpg');
    assert.equal(JSON.parse(params.film).look, 'noir');
  } finally { await unmount(camera.tree); }
});

test('a Glimpse+ camera: refused (Glimpse+ screen) when sure you have no Plus, fine with Plus, and a short wait while checking', async () => {
  const no = await renderCamera('no');
  try {
    await no.press('Cinematic camera, Glimpse+');
    assert.deepEqual(no.calls.pushed, ['/plus']);
    assert.equal(no.bar().props.settings.look, 'natural');
  } finally { await unmount(no.tree); }

  const yes = await renderCamera('yes');
  try {
    assert.equal(yes.pressable('Cinematic camera, Glimpse+').findAll(node => node.type === 'PlusPill').length, 0, 'no ⭐ for Plus members');
    await yes.press('Cinematic camera, Glimpse+');
    assert.equal(yes.bar().props.settings.look, 'cinematic');
    assert.deepEqual(yes.calls.pushed, []);
    await act(() => yes.shutter().props.onPress());
    assert.equal(JSON.parse(yes.editorParams()[0].film).look, 'cinematic');
  } finally { await unmount(yes.tree); }

  const checking = await renderCamera('checking');
  try {
    await checking.press('Studio 67 camera, Glimpse+');
    assert.equal(checking.bar().props.settings.look, 'studio67');
    assert.equal(checking.bar().props.settings.shape, '1:1', 'its square shape comes with it');
    // Plus never got confirmed: back to Natural and the Glimpse+ screen.
    await checking.tickOnce();
    assert.equal(checking.bar().props.settings.look, 'natural');
    assert.deepEqual(checking.calls.pushed, ['/plus']);
    // The wait is used up: the next pick is refused straight away.
    await checking.press('Vivid camera, Glimpse+');
    assert.equal(checking.bar().props.settings.look, 'natural');
    assert.deepEqual(checking.calls.pushed, ['/plus', '/plus']);
  } finally { await unmount(checking.tree); }

  const confirmed = await renderCamera('checking');
  try {
    await confirmed.press('Dusk 125 camera, Glimpse+');
    await confirmed.setAnswer('yes');
    await confirmed.tickOnce();
    assert.equal(confirmed.bar().props.settings.look, 'dusk125', 'confirmed in time: it stays');
    assert.deepEqual(confirmed.calls.pushed, []);
  } finally { await unmount(confirmed.tree); }
});

test('the round controls open their panel in place of the camera row and close again', async () => {
  const camera = await renderCamera('no');
  try {
    await camera.press('Shape');
    assert.equal(camera.pressable('Natural camera'), null, 'the camera row makes room');
    await camera.press('Shape: 1:1');
    assert.equal(camera.bar().props.settings.shape, '1:1');
    assert.equal(camera.preview().props.settings.shape, '1:1');
    await camera.press('Close Shape');
    assert.ok(camera.pressable('Natural camera'), 'the camera row is back');

    await camera.press('Lens');
    // Android: no 13mm.
    assert.equal(camera.pressable('Lens: 13mm .5x'), null);
    await camera.press('Lens: 50mm 2x');
    assert.equal(camera.preview().props.lens, '50mm');
    const view = camera.tree.root.findAll(node => node.type === 'CameraView')[0];
    assert.equal(view.props.zoom, 2 / 8, 'Android: 2 ÷ the largest zoom (8×)');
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
    assert.ok(camera.pressable('Natural camera'), 'reset closes the panel');
  } finally { await unmount(camera.tree); }
});

test('the timer counts down with big numbers, then takes the photo; a tap stops it', async () => {
  const camera = await renderCamera('no');
  try {
    await camera.press('Timer');
    await camera.press('Timer: 3s');
    await camera.press('Close Timer');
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
    assert.ok(camera.bar());
    await camera.press('Sepia 80 camera');
    await act(() => camera.shutter().props.onPress());
    const [params] = camera.editorParams();
    assert.equal(params.to, 'bob');
    assert.equal(JSON.parse(params.film).look, 'sepia80');
  } finally { await unmount(camera.tree); }
});

test('hidden in other modes, for drops, Guess Who and check-ins, and while recording (videos are plain)', async () => {
  const camera = await renderCamera('no');
  try {
    await camera.press('Noir camera');
    await act(() => camera.tree.root.findByType('ModeDial').props.onChange('guess'));
    assert.equal(camera.bar(), null);
    assert.equal(camera.preview(), null);
    await act(() => camera.shutter().props.onPress());
    assert.equal(camera.editorParams()[0].film, undefined, 'a Guess Who photo has no look');
    await act(() => camera.tree.root.findByType('ModeDial').props.onChange('photo'));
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
      assert.equal(other.bar(), null, JSON.stringify(props));
      assert.equal(other.preview(), null);
    } finally { await unmount(other.tree); }
  }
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
    '@/components/editor/filters': { FILTERS: [{ name: 'No filter' }], FilterLayers: host('FilterLayers') },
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

test('the editor lays the look on the photo inside the picture box, cut to its shape, and sends it baked in', async () => {
  const { screen, calls } = editorFixture({ film: { look: 'snapsquare', shape: '1:1', exposure: 1, wb: { preset: 'custom', x: 0.5, y: 0 }, grain: true, date: true } });
  const tree = await renderScreen(screen);
  try {
    const canvas = canvasOf(tree);
    // The whole picture box is the 1:1 shape, in the middle of the 320 × 568 screen.
    const box = plain(canvas.props.style[0][1]);
    assert.deepEqual(box, { left: 0, top: 124, width: 320, height: 320 });
    // The photo sits where it was on the camera screen (the box cuts it).
    const photo = canvas.findAll(node => node.type === 'Image' && node.props.resizeMode === 'cover')[0];
    assert.deepEqual(plain(photo.props.style), { position: 'absolute', left: 0, top: -124, width: 320, height: 568 });
    // Inside the picture box: the look's colour layers (with blend modes), the instant border and the date.
    const layers = canvas.findAll(node => node.type === 'View' && node.props.testID === 'film-layers');
    assert.equal(layers.length, 1);
    const blends = layers[0].findAll(node => node.type === 'View' && Array.isArray(node.props.style) && node.props.style[1] && node.props.style[1].mixBlendMode);
    // 3 of the camera, 1 colour (warmer), 2 exposure (lighter).
    assert.equal(blends.length, 6);
    assert.equal(blends[0].props.style[1].opacity, 0.35, 'the full strength on the photo (not the preview)');
    assert.ok(layers[0].findAll(node => node.type === 'Text').some(node => /^'\d\d \d\d \d\d$/.test(textOf(node))), 'the date stamp');
    assert.ok(layers[0].findAll(node => node.type === 'Image' && node.props.source === 'grain').length === 1, 'grain');
    assert.equal(screen.calls.alerts.length, 0);
    // Send: the picture of the box (with the look in it) goes to the chat.
    await act(() => sendButton(tree).props.onPress());
    assert.equal(screen.calls.outbox.sendLater.length, 1);
    assert.deepEqual(plain(screen.calls.outbox.sendLater[0][3].capture), { kind: 'photo', uri: 'file:///qa-finished.jpg' });
    assert.deepEqual(calls.dismissedTo, ['/chat/bob']);
  } finally { await unmount(tree); }
});

test('without a film look the editor is just as before', async () => {
  const { screen } = editorFixture();
  const tree = await renderScreen(screen);
  try {
    assert.equal(tree.root.findAll(node => node.type === 'View' && node.props.testID === 'film-layers').length, 0);
    assert.equal(canvasOf(tree).props.style[0].position, undefined, 'the whole screen, not a box');
  } finally { await unmount(tree); }
});

test('the editor refuses a Glimpse+ look without Glimpse+: plain photo when sure, nothing sent while still checking', async () => {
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
    assert.match(no.screen.calls.alerts[0][1], /Cinematic comes with Glimpse\+/);
    await act(() => sendButton(tree).props.onPress());
    assert.equal(no.screen.calls.outbox.sendLater.length, 1, 'sent – without the Glimpse+ look');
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
    assert.match(title, /Glimpse\+ camera/);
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
