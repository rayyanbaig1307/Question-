const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, act, unmount, host } = require('./harness.cjs');

// 🕵️ The group chat camera (src/components/home/CameraPage.tsx with sendToGroup): its dial has a Guess Who bubble
// when the chat says Guess Who can work there (groupGuessOk: at least 3 people, and a server that has it).
// In that mode the shutter only takes photos and the editor is told it's a group Guess Who (groupGuess=1) – never
// the friends' Guess Who (guess=1). A group dare proof camera has no Guess Who.
const plain = value => JSON.parse(JSON.stringify(value));

// picked: what the phone's Photos picker gives back (by default you cancel it). A list: several were picked.
function loadCamera({ picked = null, os = 'android' } = {}) {
  const calls = { pushed: [], dismissed: [], pickers: [], shots: 0 };
  const noop = () => {};
  class CameraView extends React.Component {
    async takePictureAsync() { calls.shots++; return { uri: 'file:///qa-shot.jpg' }; }
    render() { return React.createElement('CameraView', this.props); }
  }
  const shared = initial => React.useRef({ value: initial, get() { return this.value; }, set(value) { this.value = value; } }).current;
  const screen = loadScreen('src/components/home/CameraPage.tsx', {
    'expo-camera': { CameraView, useCameraPermissions: () => [{ granted: true }, noop], useMicrophonePermissions: () => [{ granted: true }, noop] },
    'expo-image-picker': { launchImageLibraryAsync: async options => { calls.pickers.push(options); return picked ? { canceled: false, assets: [picked].flat() } : { canceled: true, assets: [] }; } },
    'expo-router': { router: { push: to => calls.pushed.push(to), back: noop, dismissTo: to => calls.dismissed.push(to) } },
    'react-native-reanimated': {
      __esModule: true, default: { View: host('AnimatedView') },
      cancelAnimation: noop, Easing: { linear: 'linear' }, useAnimatedStyle: callback => callback(), useSharedValue: shared,
      withSequence: (...values) => values[0], withTiming: value => value,
    },
    'react-native-gesture-handler': { GestureDetector: host('GestureDetector'), usePinchGesture: () => ({}), useSimultaneousGestures: () => ({}), useTapGesture: () => ({}) },
    'react-native-worklets': { scheduleOnRN: noop },
    '@/components/Bouncy': { Bouncy: host('Bouncy') },
    '@/components/DareBanner': { DareBanner: host('DareBanner'), DarePill: host('DarePill') },
    '@/components/DropPill': { DropPill: host('DropPill'), DropTimer: host('DropTimer') },
    '@/components/IconButton': { IconButton: host('IconButton') },
    '@/components/SafeEdge': { SafeEdge: host('SafeEdge') },
    '@/lib/dares': { todayDareDay: () => '2026-11-04', useDareDone: () => null },
    '@/lib/drop': { useDropDone: () => null, useDropStatus: () => ({ kind: 'waiting' }) },
    '@/lib/faceLens': { FACE_LENS_AVAILABLE: false },
    '@/lib/faceMesh': { FACE_MESH_AVAILABLE: false },
    '@/lib/friends': { useIncomingRequestCount: () => 0 },
    '@/lib/screenFlash': { brightenScreen: async () => async () => {}, SCREEN_FLASH_COLOR: 'white', SCREEN_FLASH_WARMUP_MS: 0 },
    '@/lib/videoLimits': { checkPickedVideo: () => 'ok', FREE_VIDEO_SECONDS: 30, PLUS_VIDEO_SECONDS: 60, maxVideoSeconds: () => 30, TOO_BIG_VIDEO: 'Too big' },
    './HomeTabBar': { TAB_BAR_HEIGHT: 60 },
    './ModeDial': { ModeDial: host('ModeDial'), GroupGuessCaption: host('GroupGuessCaption') },
  });
  screen.modules['react-native'].Platform.OS = os;
  return { CameraPage: screen.exports.CameraPage, calls, screen };
}

async function renderCamera(props, options) {
  const { CameraPage, calls, screen } = loadCamera(options);
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(CameraPage, { active: true, ...props })); });
  const shutter = () => tree.root.findByType('Bouncy');
  const dial = () => tree.root.findByType('ModeDial');
  return { tree, calls, shutter, dial, screen };
}

test('in a group chat camera, Guess Who mode opens the editor as a group Guess Who (never the friends one)', async () => {
  const { tree, calls, shutter, dial } = await renderCamera({ sendToGroup: 'squad', groupGuessOk: true });
  try {
    assert.equal(dial().props.lensesOnly, true);
    assert.equal(dial().props.withGuess, true);
    assert.equal(tree.root.findAllByType('GroupGuessCaption').length, 0);
    await act(() => dial().props.onChange('guess'));
    assert.equal(tree.root.findAllByType('GroupGuessCaption').length, 1);
    assert.equal(shutter().props.accessibilityLabel, 'Take your Guess Who photo');
    await act(() => shutter().props.onPress());
    assert.equal(calls.shots, 1);
    const [opened] = plain(calls.pushed);
    assert.equal(opened.pathname, '/editor');
    assert.deepEqual(opened.params, { uri: 'file:///qa-shot.jpg', fit: 'cover', group: 'squad', groupGuess: '1' });
  } finally { await unmount(tree); }
});

test('Guess Who in a group is photos only: holding the shutter takes a photo, and the gallery offers only photos', async () => {
  const { tree, calls, shutter, dial } = await renderCamera({ sendToGroup: 'squad', groupGuess: true, groupGuessOk: true });
  try {
    assert.equal(dial().props.mode, 'guess', 'opened straight in Guess Who mode');
    assert.equal(shutter().props.onLongPress, shutter().props.onPress, 'no video recording in this mode');
    await act(() => tree.root.findAllByType('IconButton').find(node => node.props.label === 'Pick from gallery').props.onPress());
    assert.deepEqual(plain(calls.pickers[0].mediaTypes), ['images']);
  } finally { await unmount(tree); }
});

test('the normal group camera still sends a normal group photo, and can record videos', async () => {
  const { tree, calls, shutter } = await renderCamera({ sendToGroup: 'squad' });
  try {
    assert.notEqual(shutter().props.onLongPress, shutter().props.onPress);
    await act(() => tree.root.findAllByType('IconButton').find(node => node.props.label === 'Pick from gallery').props.onPress());
    assert.deepEqual(plain(calls.pickers[0].mediaTypes), ['images', 'videos']);
    await act(() => shutter().props.onPress());
    assert.deepEqual(plain(calls.pushed[0].params), { uri: 'file:///qa-shot.jpg', fit: 'cover', group: 'squad' });
  } finally { await unmount(tree); }
});

test('a group dare proof camera has no Guess Who bubble, even if asked to start in Guess Who mode', async () => {
  const { tree, calls, shutter, dial } = await renderCamera({ sendToGroup: 'squad', groupDare: 'dare1', groupGuess: true, groupGuessOk: true });
  try {
    assert.equal(dial().props.withGuess, false);
    assert.equal(dial().props.mode, 'photo');
    await act(() => shutter().props.onPress());
    assert.deepEqual(plain(calls.pushed[0].params), { uri: 'file:///qa-shot.jpg', fit: 'cover', group: 'squad', groupDare: 'dare1' });
  } finally { await unmount(tree); }
});

test('a one-to-one chat camera has no Guess Who bubble', async () => {
  const { tree, dial } = await renderCamera({ sendTo: 'bob' });
  try {
    assert.equal(dial().props.withGuess, false);
  } finally { await unmount(tree); }
});

test('without the chat saying Guess Who can work (fewer than 3 people, or a server without it): no bubble, never a Guess Who', async () => {
  // Even when asked to start in Guess Who mode.
  const { tree, calls, shutter, dial } = await renderCamera({ sendToGroup: 'squad', groupGuess: true });
  try {
    assert.equal(dial().props.withGuess, false, 'no Guess Who bubble');
    assert.equal(dial().props.mode, 'photo');
    assert.equal(tree.root.findAllByType('GroupGuessCaption').length, 0);
    // Even if the dial somehow lands on Guess Who, the photo is a normal group photo.
    await act(() => dial().props.onChange('guess'));
    assert.equal(tree.root.findAllByType('GroupGuessCaption').length, 0);
    assert.notEqual(shutter().props.accessibilityLabel, 'Take your Guess Who photo');
    await act(() => shutter().props.onPress());
    const [opened] = plain(calls.pushed);
    assert.equal(opened.params.groupGuess, undefined, 'never sent as a group Guess Who');
    assert.deepEqual(opened.params, { uri: 'file:///qa-shot.jpg', fit: 'cover', group: 'squad' });
  } finally { await unmount(tree); }
});

test('the camera screen passes on what the group chat said (groupGuessOk=1 only)', async () => {
  const seen = [];
  for (const params of [{ group: 'squad', groupGuessOk: '1' }, { group: 'squad' }, { group: 'squad', groupGuessOk: '0' }]) {
    const screen = loadScreen('src/app/(app)/camera.tsx', {
      'expo-router': { useIsFocused: () => true, useLocalSearchParams: () => params },
      'expo-status-bar': { StatusBar: host('StatusBar') },
      '@/components/home/CameraPage': { CameraPage: host('CameraPage') },
    });
    let tree;
    await act(async () => { tree = renderer.create(React.createElement(screen.Component)); });
    try {
      const page = tree.root.findByType('CameraPage');
      seen.push([page.props.sendToGroup, page.props.groupGuessOk]);
    } finally { await unmount(tree); }
  }
  assert.deepEqual(seen, [['squad', true], ['squad', false], ['squad', false]]);
});

// ---------------------------------------------------------------------------
// 👀 Where the picture came from. In a chat, a picture taken with the camera goes as a peek (view once); one picked
// from Photos (the camera roll) goes as a normal photo. The camera tells the editor with roll=1.
// ---------------------------------------------------------------------------
const gallery = tree => tree.root.findAllByType('IconButton').find(node => node.props.label === 'Pick from gallery');

test('a photo picked from Photos in a group chat camera tells the editor it came from the camera roll (roll=1)', async () => {
  const { tree, calls } = await renderCamera({ sendToGroup: 'squad' }, { picked: { uri: 'file:///qa-roll.jpg', type: 'image' } });
  try {
    await act(() => gallery(tree).props.onPress());
    assert.deepEqual(plain(calls.pushed[0].params), { uri: 'file:///qa-roll.jpg', fit: 'contain', roll: '1', group: 'squad' });
  } finally { await unmount(tree); }
});

test('a video picked from Photos says roll=1 too; a dare\'s proof camera in a 1:1 chat does the same', async () => {
  const { tree, calls } = await renderCamera({ sendTo: 'bob', chatDare: 'dare1' }, { picked: { uri: 'file:///qa-roll.mp4', type: 'video', duration: 3000, fileSize: 1000 } });
  try {
    await act(() => gallery(tree).props.onPress());
    assert.deepEqual(plain(calls.pushed[0].params), { uri: 'file:///qa-roll.mp4', fit: 'cover', video: '1', roll: '1', to: 'bob', chatDare: 'dare1' });
  } finally { await unmount(tree); }
});

// 🖼️ The owner (30 Nov): in a 1-on-1 chat the camera roll button is next to the message box, not on the camera
// (components/chat/RollButton.tsx – tests/frontend/roll-button.test.cjs).
test('the 1:1 chat camera has no camera roll button any more; group chat cameras and a dare\'s proof camera keep theirs', async () => {
  const direct = await renderCamera({ sendTo: 'bob' });
  try {
    assert.equal(gallery(direct.tree), undefined);
  } finally { await unmount(direct.tree); }
  for (const props of [{ sendToGroup: 'squad' }, { sendTo: 'bob', chatDare: 'dare1' }, {}]) {
    const kept = await renderCamera(props);
    try {
      assert.ok(gallery(kept.tree), JSON.stringify(props));
    } finally { await unmount(kept.tree); }
  }
});

test('a picture taken with the shutter never says roll=1 (it goes as a peek in a chat)', async () => {
  for (const props of [{ sendToGroup: 'squad' }, { sendTo: 'bob' }, { sendToGroup: 'squad', groupDare: 'dare1' }]) {
    const { tree, calls, shutter } = await renderCamera(props);
    try {
      await act(() => shutter().props.onPress());
      assert.equal(calls.pushed[0].params.roll, undefined);
    } finally { await unmount(tree); }
  }
});

// ---------------------------------------------------------------------------
// 📷📷 Several photos at once. In a chat or a group chat the Photos picker lets you pick up to 10. One picked: the
// editor, as before. Two or more: you're asked once, then they all go to the chat as normal photos, in order.
// ---------------------------------------------------------------------------
const photo = n => ({ uri: `file:///qa-roll-${n}.jpg`, type: 'image' });
const sends = screen => plain(screen.calls.outbox.sendLater);
const lastAlert = screen => screen.calls.alerts.at(-1);
const tapAlert = (screen, text) => lastAlert(screen)[2].find(choice => choice.text === text).onPress?.();

// (📸📸 The home camera picks up to 10 too – for one post with several; see the tests at the bottom.)
test('the group chat cameras and the home camera let you pick up to 10; every other camera picks one', async () => {
  const many = [{ sendToGroup: 'squad' }, { sendToGroup: 'squad', groupGuessOk: true }, {}];
  const one = [{ dare: true }, { drop: true }, { guess: true }, { forfeit: 'f1' }, { sendTo: 'bob', chatDare: 'dare1' }, { sendToGroup: 'squad', groupDare: 'dare1' }];
  for (const [list, several] of [[many, true], [one, false]]) {
    for (const props of list) {
      const { tree, calls } = await renderCamera(props);
      try {
        await act(() => gallery(tree).props.onPress());
        const [asked] = calls.pickers;
        assert.equal(asked.allowsMultipleSelection, several ? true : undefined, JSON.stringify(props));
        assert.equal(asked.selectionLimit, several ? 10 : undefined, JSON.stringify(props));
      } finally { await unmount(tree); }
    }
  }
});

test('Guess Who mode in a group chat camera picks one photo only', async () => {
  const { tree, calls, dial } = await renderCamera({ sendToGroup: 'squad', groupGuessOk: true });
  try {
    await act(() => dial().props.onChange('guess'));
    await act(() => gallery(tree).props.onPress());
    assert.equal(calls.pickers[0].allowsMultipleSelection, undefined);
  } finally { await unmount(tree); }
});

test('three photos picked in a group chat: asked once, then all three go as normal photos, in order', async () => {
  const { tree, calls, screen } = await renderCamera({ sendToGroup: 'squad' }, { picked: [photo(1), photo(2), photo(3)] });
  try {
    await act(() => gallery(tree).props.onPress());
    assert.deepEqual(calls.pushed, [], 'no editor');
    assert.deepEqual(sends(screen), [], 'nothing goes before you say Send');
    assert.equal(lastAlert(screen)[0], 'Send 3 photos?');
    assert.equal(lastAlert(screen)[1], 'They go to this chat and stay there.');
    await act(() => tapAlert(screen, 'Send'));
    assert.deepEqual(sends(screen), [
      ['alice', 'group:squad', { kind: 'groupMedia', groupId: 'squad', snap: false }, { capture: { kind: 'photo', uri: 'file:///qa-roll-1.jpg' } }],
      // Each one waits for the one before it.
      ['alice', 'group:squad', { kind: 'groupMedia', groupId: 'squad', snap: false }, { capture: { kind: 'photo', uri: 'file:///qa-roll-2.jpg' }, after: 'job-1' }],
      ['alice', 'group:squad', { kind: 'groupMedia', groupId: 'squad', snap: false }, { capture: { kind: 'photo', uri: 'file:///qa-roll-3.jpg' }, after: 'job-2' }],
    ]);
    assert.deepEqual(calls.dismissed, ['/groups/chat/squad']);
  } finally { await unmount(tree); }
});

test('Cancel sends nothing and stays on the camera', async () => {
  const { tree, calls, screen } = await renderCamera({ sendToGroup: 'squad' }, { picked: [photo(1), photo(2)] });
  try {
    await act(() => gallery(tree).props.onPress());
    await act(() => tapAlert(screen, 'Cancel'));
    assert.deepEqual(sends(screen), []);
    assert.deepEqual(calls.dismissed, []);
  } finally { await unmount(tree); }
});

test('a video that is too long is left out, and the question says so; the rest still go', async () => {
  const picked = [photo(1), { uri: 'file:///qa-long.mp4', type: 'video', duration: 90_000, fileSize: 1000 }, { uri: 'file:///qa-short.mp4', type: 'video', duration: 5000, fileSize: 1000 }];
  const { tree, screen } = await renderCamera({ sendToGroup: 'squad' }, { picked });
  try {
    await act(() => gallery(tree).props.onPress());
    assert.equal(lastAlert(screen)[0], 'Send 1 photo and 1 video?');
    assert.match(lastAlert(screen)[1], /1 video is left out: videos can be up to 30 seconds and 30 MB\.$/);
    await act(() => tapAlert(screen, 'Send'));
    assert.deepEqual(sends(screen).map(send => send[3].capture), [
      { kind: 'photo', uri: 'file:///qa-roll-1.jpg' },
      { kind: 'video', uri: 'file:///qa-short.mp4', overlayUri: null },
    ]);
  } finally { await unmount(tree); }
});

test('only videos that are too long were picked: it says why and sends nothing', async () => {
  const long = n => ({ uri: `file:///qa-long-${n}.mp4`, type: 'video', duration: 90_000, fileSize: 1000 });
  const { tree, calls, screen } = await renderCamera({ sendToGroup: 'squad' }, { picked: [long(1), long(2)] });
  try {
    await act(() => gallery(tree).props.onPress());
    assert.deepEqual(lastAlert(screen).slice(0, 2), ['Could not send', '2 videos are left out: videos can be up to 30 seconds and 30 MB.']);
    assert.deepEqual(sends(screen), []);
    assert.deepEqual(calls.dismissed, []);
  } finally { await unmount(tree); }
});

test('on the web (no question box there) several picked photos go straight away', async () => {
  const { tree, calls, screen } = await renderCamera({ sendToGroup: 'squad' }, { picked: [photo(1), photo(2)], os: 'web' });
  try {
    await act(() => gallery(tree).props.onPress());
    assert.equal(screen.calls.alerts.length, 0);
    assert.equal(sends(screen).length, 2);
    assert.deepEqual(calls.dismissed, ['/groups/chat/squad']);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// 📍 The check-in camera (from the friend map's "Check in"): "What are you up to?", your spot under the shutter,
// photos only, and the editor is told it's a check-in.
// ---------------------------------------------------------------------------
test('the check-in camera: its words, the spot bar, photos only (also from Photos), and checkIn=1 for the editor', async () => {
  const { tree, calls, shutter } = await renderCamera({ checkIn: true }, { picked: { uri: 'file:///qa-roll.jpg', type: 'image' } });
  try {
    const words = tree.root.findAllByType('Text').map(node => node.children.join(''));
    assert.ok(words.includes('What are you up to?'));
    assert.equal(tree.root.findAllByType('CheckInSpotBar').length, 1);
    assert.equal(tree.root.findAllByType('ModeDial').length, 0, 'no lenses or other modes');
    assert.equal(shutter().props.accessibilityLabel, 'Take your check-in photo');
    assert.equal(shutter().props.onLongPress, shutter().props.onPress, 'holding it takes a photo too');
    await act(() => shutter().props.onPress());
    assert.deepEqual(plain(calls.pushed[0].params), { uri: 'file:///qa-shot.jpg', fit: 'cover', checkIn: '1' });
    await act(() => gallery(tree).props.onPress());
    assert.deepEqual(plain(calls.pickers[0].mediaTypes), ['images']);
    assert.equal(calls.pickers[0].allowsMultipleSelection, undefined, 'one photo');
    assert.equal(plain(calls.pushed[1].params).checkIn, '1');
  } finally { await unmount(tree); }
});

test('every other camera has no spot bar and no check-in words', async () => {
  for (const props of [{}, { sendTo: 'bob' }, { sendToGroup: 'squad' }, { dare: true }, { drop: true }]) {
    const { tree, calls, shutter } = await renderCamera(props);
    try {
      assert.equal(tree.root.findAllByType('CheckInSpotBar').length, 0, JSON.stringify(props));
      await act(() => shutter().props.onPress());
      assert.equal(calls.pushed[0]?.params?.checkIn, undefined);
    } finally { await unmount(tree); }
  }
});

// ---------------------------------------------------------------------------
// 📸📸 A post with several photos and videos (the owner, 6 Dec 2026). On the home camera the Photos picker lets you
// pick up to 10. One picked: the editor, as before. Two or more: on to the "New post" screen (post-new.tsx).
// ---------------------------------------------------------------------------
const draft = screen => plain(screen.modules['@/lib/newPost'].takeNewPost());

test('three picked on the home camera: no question, straight to New post with all three, in order', async () => {
  const { tree, calls, screen } = await renderCamera({}, { picked: [photo(1), { uri: 'file:///qa-roll-2.mp4', type: 'video', duration: 3000, fileSize: 1000 }, photo(3)] });
  try {
    await act(() => gallery(tree).props.onPress());
    assert.deepEqual(calls.pushed, ['/post-new']);
    assert.equal(screen.calls.alerts.length, 0);
    assert.deepEqual(sends(screen), [], 'nothing is sent or uploaded yet');
    assert.deepEqual(draft(screen), [
      { kind: 'photo', uri: 'file:///qa-roll-1.jpg' },
      { kind: 'video', uri: 'file:///qa-roll-2.mp4', overlayUri: null },
      { kind: 'photo', uri: 'file:///qa-roll-3.jpg' },
    ]);
  } finally { await unmount(tree); }
});

test('one picked on the home camera still opens the editor, as before', async () => {
  const { tree, calls, screen } = await renderCamera({}, { picked: [photo(1)] });
  try {
    await act(() => gallery(tree).props.onPress());
    assert.equal(calls.pushed.length, 1);
    assert.equal(calls.pushed[0].pathname, '/editor');
    assert.deepEqual(plain(calls.pushed[0].params), { uri: 'file:///qa-roll-1.jpg', fit: 'contain', roll: '1' });
    assert.deepEqual(draft(screen), []);
  } finally { await unmount(tree); }
});

test('the home camera in dare or Guess Who mode picks one only (those are always one picture)', async () => {
  for (const mode of ['dare', 'guess']) {
    const { tree, calls, dial } = await renderCamera({});
    try {
      await act(() => dial().props.onChange(mode));
      await act(() => gallery(tree).props.onPress());
      assert.equal(calls.pickers[0].allowsMultipleSelection, undefined, mode);
    } finally { await unmount(tree); }
  }
});
