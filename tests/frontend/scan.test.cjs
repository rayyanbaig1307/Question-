const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, loadPure, act, textOf, unmount, host, readSource } = require('./harness.cjs');

// 📷 "Scan a code" (7 Dec 2026): src/app/(app)/scan.tsx. You point the camera at a friend's Peekaboo code (the
// one on their invite card) and their profile opens.
// What a camera reads can be anything, so the screen is careful: only a real Peekaboo code or an old invite
// link opens something, and a scanned link is NEVER opened.
// The screen is the real file, with the real readers of codes (src/lib/profileCode.ts, src/lib/inviteCode.ts).
// The camera, the phone and the server are stand-ins.

const LINK = 'https://apps.apple.com/app/id6829561855';
const codeFor = (username) => `${LINK}#@${username}`;
const ALICE = { id: 'alice-id', username: 'alice', display_name: 'Alice' };
const person = (username, id = `${username}-id`) => ({ id, username, display_name: username, avatar_path: null });
const flush = () => act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
const flat = (style) => [style].flat(Infinity).reduce((all, part) => ({ ...all, ...(part || {}) }), {});
const plain = (value) => JSON.parse(JSON.stringify(value));
const theme = {
  colors: new Proxy({}, { get: (_target, name) => String(name) }),
  font: { title: { fontSize: 28 }, body: { fontSize: 16 } },
  radius: { sm: 10, md: 16, lg: 24, pill: 999 },
  space: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
};
async function quietly(work) {
  const warn = console.warn;
  console.warn = () => {};
  try { await work(); } finally { console.warn = warn; }
}

// The scanner with a pretend phone. `world` can be changed while the screen is open: the camera permission, the
// clock, who the server finds.
function loadScan({ os = 'ios', permission = { granted: true, canAskAgain: true }, me = ALICE, found = [], canGoBack = true, width = 320 } = {}) {
  const calls = { routes: [], searches: [], asked: 0, settings: 0, opened: [], buzzes: 0 };
  const world = { permission, focused: true, found, searchFail: false, searchWait: null, now: 1_700_000_000_000 };
  const screen = loadScreen('src/app/(app)/scan.tsx', {
    'expo-camera': {
      CameraView: host('CameraView'),
      useCameraPermissions: () => [world.permission, async () => { calls.asked += 1; }],
    },
    'expo-haptics': { notificationAsync: async () => { calls.buzzes += 1; }, NotificationFeedbackType: { Success: 'success' } },
    'expo-status-bar': { StatusBar: host('StatusBar') },
    'expo-router': {
      router: {
        ...Object.fromEntries(['push', 'back', 'replace', 'dismissTo'].map((name) => [name, (...args) => calls.routes.push([name, ...args])])),
        canGoBack: () => canGoBack,
      },
      useIsFocused: () => world.focused,
    },
    'react-native': {
      View: host('View'),
      Text: host('Text'),
      StyleSheet: { create: (value) => value, absoluteFill: 'FILLS-THE-SCREEN' },
      Platform: { OS: os },
      // Opening a link in another app: written down – the scanner must never do it.
      Linking: { openSettings: async () => { calls.settings += 1; }, openURL: async (link) => { calls.opened.push(link); } },
      useWindowDimensions: () => ({ width, height: 568 }),
    },
    '@/lib/auth': { useMe: () => ({ userId: me.id, profile: me }) },
    '@/lib/friends': {
      searchUsers: async (query, who) => {
        calls.searches.push([query, who]);
        if (world.searchWait) await world.searchWait;
        if (world.searchFail) throw new Error('no signal');
        return typeof world.found === 'function' ? world.found(query) : world.found;
      },
    },
    '@/lib/inviteCode': loadPure('src/lib/inviteCode.ts'),
    '@/lib/profileCode': loadPure('src/lib/profileCode.ts'),
    '@/theme': theme,
  });
  // The screen's clock: a test moves it forward itself.
  screen.getBinding('Date').now = () => world.now;
  return { screen, calls, world };
}

async function open(setup) {
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(setup.screen.Component)); });
  const all = (type) => tree.root.findAllByType(type);
  return {
    tree,
    all,
    camera: () => all('CameraView')[0] ?? null,
    pill: (title) => all('PillButton').find((node) => node.props.title === title),
    texts: () => all('Text').map(textOf),
    toasts: () => setup.screen.calls.toasts.map(([words]) => words),
    // The camera sees a code.
    async read(data, more = {}) {
      await act(async () => { all('CameraView')[0].props.onBarcodeScanned({ type: 'qr', data, ...more }); });
      await flush();
    },
    later(ms) { setup.world.now += ms; },
    redraw: () => act(async () => { tree.update(React.createElement(setup.screen.Component)); }),
    close: () => unmount(tree),
  };
}

// ---------------------------------------------------------------------------
// 1. Asking for the camera
// ---------------------------------------------------------------------------

test('camera not allowed yet: a friendly screen with "Allow camera" – and no camera running', async () => {
  const setup = loadScan({ permission: { granted: false, canAskAgain: true } });
  const view = await open(setup);
  try {
    assert.equal(view.camera(), null);
    assert.deepEqual(view.texts(), ['📸', "Scan a friend's code", 'Peekaboo needs your camera to read a code.']);
    assert.equal(view.all('Text')[1].props.accessibilityRole, 'header');
    // The big emoji is only for the eyes.
    assert.equal(view.all('Text')[0].props.accessibilityElementsHidden, true);
    assert.deepEqual(view.all('PillButton').map((node) => node.props.title), ['Allow camera']);
    await act(() => view.pill('Allow camera').props.onPress());
    assert.equal(setup.calls.asked, 1, 'the phone asks');
    assert.equal(setup.calls.settings, 0);

    // You said yes: the camera starts.
    setup.world.permission = { granted: true, canAskAgain: true };
    await view.redraw();
    assert.ok(view.camera());
    assert.equal(view.pill('Allow camera'), undefined);
  } finally { await view.close(); }
});

test('camera refused for good: "Open Settings" instead (the phone would not ask again)', async () => {
  const setup = loadScan({ permission: { granted: false, canAskAgain: false } });
  const view = await open(setup);
  try {
    assert.equal(view.camera(), null);
    assert.deepEqual(view.all('PillButton').map((node) => node.props.title), ['Open Settings']);
    await act(() => view.pill('Open Settings').props.onPress());
    assert.equal(setup.calls.settings, 1);
    assert.equal(setup.calls.asked, 0);
    // The close button is there on this screen too.
    assert.equal(view.tree.root.findByType('CircleButton').props.label, 'Close');
  } finally { await view.close(); }
});

test('while the phone has not said yet whether the camera is allowed: only the close button, no camera', async () => {
  const setup = loadScan({ permission: null });
  const view = await open(setup);
  try {
    assert.equal(view.camera(), null);
    assert.deepEqual(view.texts(), []);
    assert.equal(view.all('PillButton').length, 0);
    assert.equal(view.tree.root.findByType('CircleButton').props.label, 'Close');
  } finally { await view.close(); }
});

// ---------------------------------------------------------------------------
// 2. The scanner
// ---------------------------------------------------------------------------

test('the scanner: the back camera looking for QR codes only, a frame, the line, and a close button', async () => {
  const setup = loadScan();
  const view = await open(setup);
  try {
    const camera = view.camera().props;
    assert.deepEqual(plain(camera.barcodeScannerSettings), { barcodeTypes: ['qr'] });
    assert.equal(camera.facing, 'back');
    assert.equal(camera.style, 'FILLS-THE-SCREEN');
    assert.equal(typeof camera.onBarcodeScanned, 'function');
    assert.deepEqual(view.texts(), ["Point at a friend's Peekaboo code"]);
    // Light status bar over the camera picture.
    assert.equal(view.tree.root.findByType('StatusBar').props.style, 'light');

    // The frame (four white corners) is only for the eyes, and taps go through it.
    const hidden = view.all('View').filter((node) => node.props.accessibilityElementsHidden);
    assert.equal(hidden.length, 1);
    assert.equal(hidden[0].props.importantForAccessibility, 'no-hide-descendants');
    assert.equal(hidden[0].findAllByType('View').length, 5, 'the frame and its four corners');
    const frame = flat(hidden[0].props.style);
    assert.ok(frame.width === frame.height && frame.width <= 320 - 32 * 2 && frame.width >= 160, `the frame is ${frame.width} wide`);

    // The close button: a round button a screen reader calls "Close".
    const close = view.tree.root.findByType('CircleButton').props;
    assert.equal(close.icon, 'close');
    assert.equal(close.label, 'Close');
    await act(() => close.onPress());
    assert.deepEqual(plain(setup.calls.routes), [['back']]);
  } finally { await view.close(); }

  // Nothing to go back to: Home.
  const alone = loadScan({ canGoBack: false });
  const lonely = await open(alone);
  try {
    await act(() => lonely.tree.root.findByType('CircleButton').props.onPress());
    assert.deepEqual(plain(alone.calls.routes), [['replace', '/']]);
  } finally { await lonely.close(); }
});

test('the camera only runs while this screen is the one showing', async () => {
  const setup = loadScan();
  const view = await open(setup);
  try {
    assert.ok(view.camera());
    setup.world.focused = false;
    await view.redraw();
    assert.equal(view.camera(), null);
    setup.world.focused = true;
    await view.redraw();
    assert.ok(view.camera());
  } finally { await view.close(); }
});

test("a friend's Peekaboo code: the username is looked up and their profile opens in place of the scanner", async () => {
  // The search finds every username that STARTS with "sam": only the exact one counts.
  const setup = loadScan({ found: [person('sam_1'), person('sam'), person('samira')] });
  const view = await open(setup);
  try {
    await view.read(codeFor('sam'));
    assert.deepEqual(setup.calls.searches, [['sam', 'alice-id']]);
    assert.deepEqual(plain(setup.calls.routes), [['replace', '/profile/sam-id']]);
    assert.equal(setup.calls.buzzes, 1, 'a little buzz when it worked');
    assert.deepEqual(view.toasts(), []);
    assert.deepEqual(setup.calls.opened, [], 'no link is opened');
  } finally { await view.close(); }
});

test('capitals in a code are fine: the username is looked up in small letters', async () => {
  const setup = loadScan({ found: [person('Ray.The_1st', 'ray-id')] });
  const view = await open(setup);
  try {
    await view.read(`  ${codeFor('RAY.the_1ST')}\n`);
    assert.deepEqual(setup.calls.searches, [['ray.the_1st', 'alice-id']]);
    assert.deepEqual(plain(setup.calls.routes), [['replace', '/profile/ray-id']]);
  } finally { await view.close(); }
});

test('it never opens two screens: once a profile is opening, nothing is read any more', async () => {
  const setup = loadScan({ found: (query) => [person(query)] });
  const view = await open(setup);
  try {
    await view.read(codeFor('sam'));
    // The camera keeps sending codes for a moment – the same one, another one, an old invite link.
    view.later(5000);
    await view.read(codeFor('sam'));
    await view.read(codeFor('bob'));
    await view.read('peekaboo://invite/BCDFGHJKLM');
    await view.read('rubbish');
    assert.deepEqual(plain(setup.calls.routes), [['replace', '/profile/sam-id']]);
    assert.deepEqual(setup.calls.searches, [['sam', 'alice-id']]);
    assert.deepEqual(view.toasts(), []);
  } finally { await view.close(); }
});

test('a second read while a lookup is running is ignored; the line says who is being looked for', async () => {
  let letGo;
  const setup = loadScan({ found: (query) => [person(query)] });
  setup.world.searchWait = new Promise((resolve) => { letGo = resolve; });
  const view = await open(setup);
  try {
    await view.read(codeFor('sam'));
    assert.deepEqual(view.texts(), ['Looking for @sam…']);
    assert.equal(view.all('Text')[0].props.accessibilityLiveRegion, 'polite');
    // The camera sees the same code again and again, and then another one: nothing more is asked.
    await view.read(codeFor('sam'));
    await view.read(codeFor('bob'));
    await view.read('rubbish');
    assert.deepEqual(setup.calls.searches, [['sam', 'alice-id']]);
    assert.deepEqual(plain(setup.calls.routes), []);
    assert.deepEqual(view.toasts(), [], 'not even "not a Peekaboo code" while it is busy');

    await act(() => letGo());
    await flush();
    assert.deepEqual(plain(setup.calls.routes), [['replace', '/profile/sam-id']]);
  } finally { await view.close(); }
});

test('your own code: "That\'s your own code 🙂" – nothing is looked up, and it keeps scanning', async () => {
  const setup = loadScan({ found: [person('bob')] });
  const view = await open(setup);
  try {
    await view.read(codeFor('alice'));
    await view.read(codeFor('ALICE'));
    assert.deepEqual(view.toasts(), ["That's your own code 🙂"], 'said once, not for every read');
    assert.deepEqual(setup.calls.searches, []);
    assert.deepEqual(plain(setup.calls.routes), []);

    // Reads in the next 2 seconds are left alone – also a friend's code.
    view.later(1900);
    await view.read(codeFor('bob'));
    assert.deepEqual(setup.calls.searches, []);
    // After that it reads again.
    view.later(200);
    await view.read(codeFor('bob'));
    assert.deepEqual(plain(setup.calls.routes), [['replace', '/profile/bob-id']]);
  } finally { await view.close(); }
});

test('an invite link from before opens that invite – in every shape such a link can have', async () => {
  for (const link of [
    'https://peekaboo-4gz.pages.dev/invite?c=BCDFGHJKLM',
    'https://peekaboo-4gz.pages.dev/invite#bcdfg-hjklm',
    'peekaboo://invite/BCDFGHJKLM',
  ]) {
    const setup = loadScan();
    const view = await open(setup);
    try {
      await view.read(link);
      assert.deepEqual(plain(setup.calls.routes), [['replace', '/invite/BCDFGHJKLM']], link);
      assert.deepEqual(setup.calls.searches, [], link);
      assert.deepEqual(setup.calls.opened, [], 'the link itself is not opened');
      // …and only once.
      view.later(5000);
      await view.read(link);
      assert.equal(setup.calls.routes.length, 1, link);
    } finally { await view.close(); }
  }
});

test('anything else: "That\'s not a Peekaboo code" – nothing opens, and it keeps scanning', async () => {
  const rubbish = [
    'https://example.com',
    'https://evil.example/app/id6829561855#@sam',
    'https://apps.apple.com/app/id1234567890#@sam', // another app
    'https://apps.apple.com/app/id6829561855', // the App Store link without a username
    `${LINK}#@sam and more`,
    `${LINK}#@sam/../../settings`,
    `${LINK}#@${'x'.repeat(31)}`,
    'https://peekaboo-4gz.pages.dev/invite?c=NOTACODE',
    'peekaboo://profile/sam',
    'tel:+15551234567',
    'WIFI:T:WPA;S:home;P:secret;;',
    '',
  ];
  const setup = loadScan({ found: [person('sam')] });
  const view = await open(setup);
  try {
    for (const [index, text] of rubbish.entries()) {
      await view.read(text);
      assert.equal(view.toasts().length, index + 1, text);
      assert.equal(view.toasts().at(-1), "That's not a Peekaboo code", text);
      view.later(2001);
    }
    // What the camera hands over is not always text.
    for (const odd of [undefined, null, 42, { link: codeFor('sam') }, [codeFor('sam')]]) {
      await view.read(odd);
      assert.equal(view.toasts().at(-1), "That's not a Peekaboo code");
      view.later(2001);
    }
    assert.deepEqual(setup.calls.searches, []);
    assert.deepEqual(plain(setup.calls.routes), []);
    assert.deepEqual(setup.calls.opened, []);
    // Still scanning: a real code works right after.
    await view.read(codeFor('sam'));
    assert.deepEqual(plain(setup.calls.routes), [['replace', '/profile/sam-id']]);
  } finally { await view.close(); }
});

test('the same wrong code held in front of the camera is not said over and over: one note every 2 seconds at most', async () => {
  const setup = loadScan();
  const view = await open(setup);
  try {
    for (let read = 0; read < 20; read++) {
      await view.read('https://example.com');
      view.later(100); // 20 reads in 2 seconds
    }
    assert.deepEqual(view.toasts(), ["That's not a Peekaboo code"]);
    view.later(100);
    await view.read('https://example.com');
    assert.equal(view.toasts().length, 2);
  } finally { await view.close(); }
});

test('nobody has that username (any more): "Couldn\'t find @name", and it keeps scanning', async () => {
  // The search only found other people whose name starts the same.
  const setup = loadScan({ found: [person('sammy'), person('sam_1')] });
  const view = await open(setup);
  try {
    await view.read(codeFor('sam'));
    assert.deepEqual(view.toasts(), ["Couldn't find @sam"]);
    assert.deepEqual(plain(setup.calls.routes), []);
    assert.deepEqual(view.texts(), ["Point at a friend's Peekaboo code"], 'the line is back');

    // Not asked again straight away; after 2 seconds it is.
    await view.read(codeFor('sam'));
    assert.equal(setup.calls.searches.length, 1);
    view.later(2001);
    setup.world.found = [person('sam')];
    await view.read(codeFor('sam'));
    assert.deepEqual(plain(setup.calls.routes), [['replace', '/profile/sam-id']]);
  } finally { await view.close(); }
});

test('no internet while looking someone up: a friendly note, and you can try again', async () => {
  await quietly(async () => {
    const setup = loadScan({ found: [person('sam')] });
    setup.world.searchFail = true;
    const view = await open(setup);
    try {
      await view.read(codeFor('sam'));
      assert.deepEqual(view.toasts(), ["Couldn't check that code. Check your internet and try again."]);
      assert.deepEqual(plain(setup.calls.routes), []);
      assert.deepEqual(view.texts(), ["Point at a friend's Peekaboo code"]);

      setup.world.searchFail = false;
      view.later(2001);
      await view.read(codeFor('sam'));
      assert.deepEqual(plain(setup.calls.routes), [['replace', '/profile/sam-id']]);
    } finally { await view.close(); }
  });
});

test('you closed the scanner while a lookup was running: no profile opens afterwards', async () => {
  let letGo;
  const setup = loadScan({ found: [person('sam')] });
  setup.world.searchWait = new Promise((resolve) => { letGo = resolve; });
  const view = await open(setup);
  await view.read(codeFor('sam'));
  await view.close();
  await act(() => letGo());
  await flush();
  assert.deepEqual(plain(setup.calls.routes), []);
  assert.deepEqual(setup.screen.calls.toasts, []);
});

// ---------------------------------------------------------------------------
// 3. No camera
// ---------------------------------------------------------------------------

test('in a web browser there is no scanner: a friendly line instead of a crash', async () => {
  const setup = loadScan({ os: 'web' });
  const view = await open(setup);
  try {
    assert.equal(view.camera(), null);
    assert.deepEqual(view.texts(), ['📱', 'Scan on your phone', 'Scanning a code works in the Peekaboo app on a phone.']);
    assert.equal(view.tree.root.findByType('CircleButton').props.label, 'Close');
    assert.equal(view.all('PillButton').length, 0);
  } finally { await view.close(); }
});

test('the camera could not start on this phone: a friendly line and the close button', async () => {
  const setup = loadScan();
  const view = await open(setup);
  try {
    await act(() => view.camera().props.onMountError({ message: 'no camera' }));
    assert.equal(view.camera(), null);
    assert.deepEqual(view.texts(), ['🙈', "The camera didn't start", 'Close this and try again.']);
    assert.equal(view.tree.root.findByType('CircleButton').props.label, 'Close');
  } finally { await view.close(); }
});

// ---------------------------------------------------------------------------
// 4. Rules the screen must keep
// ---------------------------------------------------------------------------

test('the scanner never opens a link, and uses the camera that is in every app build', () => {
  const source = readSource('src/app/(app)/scan.tsx');
  assert.doesNotMatch(source, /openURL|canOpenURL|WebBrowser|expo-linking/);
  // The only thing it asks the phone to open is the app's own page in Settings.
  assert.deepEqual([...source.matchAll(/Linking\.(\w+)/g)].map(([, name]) => name), ['openSettings']);
  assert.match(source, /import \{ CameraView, useCameraPermissions[^}]*\} from 'expo-camera';/);
  assert.doesNotMatch(source, /vision-camera|launchScanner/);
  // Where it may go: a profile, an old invite, or back.
  assert.deepEqual([...source.matchAll(/router\.(replace|push|dismissTo)\(([^)]*)\)/g)].map(([, how, to]) => `${how} ${to}`), [
    "replace '/'",
    'replace `/profile/${person.id}`',
    'replace `/invite/${invite}`',
  ]);
  // It never talks to the server itself.
  assert.doesNotMatch(source, /@\/lib\/supabase/);
  // No fixed colours: the theme's own.
  assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b/);
});
