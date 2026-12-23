const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { React, renderer, loadScreen, loadPure, act, unmount, host, readSource } = require('./harness.cjs');

// 🧭 The home screen (src/app/(app)/index.tsx) after the new look: five pages – Home · Plans · Camera · Chat · Me –
// and a bar to move between them. No swiping any more (this file takes the place of home-pager.test.cjs, which
// checked the old sideways pager). The pages you're not on stay where they are, hidden.
// The second page is Plans since 18 Dec 2026 (the owner); FRIENDS is its old name (the same number).
const { HOME, FRIENDS, PLANS, CAMERA, CHAT, ME, START_PAGE } = loadPure('src/lib/homeTabs.ts');
const PAGE_TYPES = { [HOME]: 'HomePage', [PLANS]: 'PlansPage', [CAMERA]: 'CameraPage', [CHAT]: 'ChatPage', [ME]: 'MePage' };

// The home screen with stand-in pages. `world` is what a test can change while the screen is up: is the screen
// showing (focused), the ?page= in the address, and the numbers the server would give.
function loadHome({ os = 'android', theme = {} } = {}) {
  const world = { focused: true, params: {}, unread: 0, requests: 0, hitUps: [], activity: 0, pullUps: 0 };
  const calls = { haptics: 0, setParams: [], pushed: [], reloadHitUps: 0, backListeners: new Set() };
  const screen = loadScreen('src/app/(app)/index.tsx', {
    'expo-haptics': { selectionAsync: async () => { calls.haptics++; } },
    'expo-router': {
      router: { push: (to) => calls.pushed.push(to), setParams: (params) => { calls.setParams.push(params); world.params = { ...world.params, ...params }; } },
      useIsFocused: () => world.focused,
      useLocalSearchParams: () => world.params,
    },
    'expo-status-bar': { StatusBar: host('StatusBar') },
    'react-native': {
      View: host('View'),
      StyleSheet: { create: (value) => value, absoluteFill: {} },
      Platform: { OS: os },
      BackHandler: {
        addEventListener: (event, listener) => {
          assert.equal(event, 'hardwareBackPress');
          calls.backListeners.add(listener);
          return { remove: () => calls.backListeners.delete(listener) };
        },
      },
    },
    '@/components/home/CameraPage': { CameraPage: host('CameraPage') },
    '@/components/home/ChatPage': { ChatPage: host('ChatPage') },
    '@/components/home/HomePage': { HomePage: host('HomePage') },
    '@/components/ThemeScene': { ThemeScene: host('ThemeScene') },
    '@/lib/activity': { useActivity: () => ({ unseen: world.activity, reload() {} }) },
    '@/lib/birthday': { wasAskedForBirthday: async () => true, fetchMyBirthday: async () => '2000-01-01', markAskedForBirthday() {} },
    '@/lib/chat': { useUnreadCount: () => world.unread },
    '@/lib/friends': { useIncomingRequestCount: () => world.requests },
    '@/lib/hitups': { useHitUps: () => ({ hitUps: world.hitUps, reload: reloadHitUps }) },
    '@/lib/notifications': { useClearNotificationsWhenOpen() {} },
    // 📸 New screenshots of your profile (lib/profileShots.ts): `world.newShots` of them.
    '@/lib/profileShots': { useNewProfileScreenshots: () => ({ total: world.newShots ?? 0, fresh: world.newShots ?? 0 }), refreshProfileScreenshots: async () => {} },
    '@/lib/pullUp': { usePullUps: () => ({ available: true, checked: true, list: [], waiting: world.pullUps, callingOff: [] }), refreshPullUps: async () => true },
    '@/theme': { colors: { bg: 'bg', black: 'black' }, isDark: false, themeScene: null, ...theme },
  });
  function reloadHitUps() { calls.reloadHitUps++; }
  return { screen, world, calls };
}

async function open(setup) {
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(setup.screen.Component)); });
  const redraw = () => act(async () => { tree.update(React.createElement(setup.screen.Component)); });
  const bar = () => tree.root.findByType('HomeTabBar').props;
  const pageProps = (index) => tree.root.findAllByType(PAGE_TYPES[index])[0]?.props ?? null;
  const flat = (style) => [style].flat(Infinity).reduce((all, part) => ({ ...all, ...(part || {}) }), {});
  // The full-size box around a page (the nearest View above it): hidden (display: none) unless it is the page showing.
  const box = (index) => {
    let node = tree.root.findByType(PAGE_TYPES[index]).parent;
    while (node.type !== 'View') node = node.parent;
    return flat(node.props.style);
  };
  const hidden = (index) => box(index).display === 'none';
  const select = (index) => act(async () => { bar().onSelect(index); });
  // Press Android's back button: the newest listener answers first, like on a phone. true = "I handled it".
  const pressBack = async () => {
    let handled = false;
    await act(async () => { handled = [...setup.calls.backListeners].reverse().some((listener) => listener() === true); });
    return handled;
  };
  return { tree, redraw, bar, pageProps, box, hidden, select, pressBack };
}

// What the screen took off the address: [name, new value] for each router.setParams call.
const cleared = (setup) => setup.calls.setParams.flatMap((params) => Object.entries(params));

test('the page numbers and the page the app opens on come from one place (lib/homeTabs.ts)', () => {
  const source = readSource('src/app/(app)/index.tsx');
  // The owner (7 Nov): Home first, not the camera.
  assert.equal(START_PAGE, HOME);
  assert.match(source, /from '@\/lib\/homeTabs'/);
  assert.match(source, /useState\(START_PAGE\)/);
  // If the screen kept its own numbers, the bar could point at the wrong page (or switch the camera on under Home).
  assert.doesNotMatch(source, /const (HOME|FRIENDS|CAMERA|CHAT|ME) = \d/);
  assert.doesNotMatch(source, /useState\(CAMERA\)/);
});

test('the sideways pager is gone: nothing in the app loads it any more (it crashed the web)', () => {
  // The top folder of the project (this file is in tests/frontend).
  const root = path.resolve(path.dirname(require.resolve('./harness.cjs')), '../..');
  for (const file of ['src/components/home/HomePager.tsx', 'src/components/home/HomePager.web.tsx']) {
    assert.equal(fs.existsSync(path.join(root, file)), false, `${file} is deleted`);
  }
  const files = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? files(full) : /\.tsx?$/.test(entry.name) ? [full] : [];
  });
  for (const file of files(path.join(root, 'src'))) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /react-native-pager-view|HomePager/, path.relative(root, file));
  }
});

test('the app opens on Home: Home, Camera and Chat are there from the start, Plans and Me are not built yet', async () => {
  const setup = loadHome();
  const home = await open(setup);
  try {
    assert.equal(home.bar().page, HOME);
    assert.equal(home.pageProps(HOME).visible, true);
    assert.equal(home.pageProps(CAMERA).active, false, 'the camera is off');
    assert.equal(home.pageProps(CHAT).visible, false);
    assert.equal(home.pageProps(PLANS), null, 'Plans waits for its first visit');
    assert.equal(home.pageProps(ME), null, 'Me waits for its first visit');
    assert.equal(home.hidden(HOME), false);
    assert.equal(home.hidden(CAMERA), true);
    assert.equal(home.hidden(CHAT), true);
    assert.equal(setup.calls.haptics, 0, 'opening the app is not a page change');
  } finally { await unmount(home.tree); }
});

test('only the page you are on shows; the others are hidden, not removed (so lists keep their place)', async () => {
  const setup = loadHome();
  const home = await open(setup);
  try {
    // Something a page would lose if it were built again.
    const chatBefore = home.tree.root.findByType('ChatPage').instance ?? home.tree.root.findByType('ChatPage');
    for (const index of [CHAT, CAMERA, HOME, CHAT]) {
      await home.select(index);
      assert.equal(home.bar().page, index);
      for (const other of [HOME, CAMERA, CHAT]) assert.equal(home.hidden(other), other !== index, `page ${other} while on ${index}`);
      assert.equal(home.pageProps(HOME).visible, index === HOME);
      assert.equal(home.pageProps(CHAT).visible, index === CHAT);
      assert.equal(home.pageProps(CAMERA).active, index === CAMERA);
    }
    // (Compared as yes/no: printing two drawn pages side by side when they differ uses up all the memory.)
    assert.ok((home.tree.root.findByType('ChatPage').instance ?? home.tree.root.findByType('ChatPage')) === chatBefore, 'Chat is still the same page, not built again');
    assert.equal(home.tree.root.findAllByType('ChatPage').length, 1);
  } finally { await unmount(home.tree); }
});

test('Plans and Me are built the first time you open them, and then stay', async () => {
  const setup = loadHome();
  const home = await open(setup);
  try {
    await home.select(PLANS);
    assert.equal(home.pageProps(PLANS).visible, true);
    assert.equal(home.hidden(PLANS), false);
    assert.equal(home.hidden(HOME), true);
    assert.equal(home.pageProps(ME), null, 'Me is still not built');

    await home.select(ME);
    assert.equal(home.pageProps(ME).visible, true);
    assert.equal(home.hidden(ME), false);
    // Plans stays, hidden and told it is not showing.
    assert.equal(home.pageProps(PLANS).visible, false);
    assert.equal(home.hidden(PLANS), true);

    await home.select(HOME);
    assert.equal(home.pageProps(PLANS).visible, false);
    assert.equal(home.pageProps(ME).visible, false);
    assert.equal(home.hidden(PLANS), true);
    assert.equal(home.hidden(ME), true);
    assert.equal(home.tree.root.findAllByType('PlansPage').length, 1);
    assert.equal(home.tree.root.findAllByType('MePage').length, 1);
  } finally { await unmount(home.tree); }
});

test('the camera only runs on its own tab, and never while another screen covers the home screen', async () => {
  const setup = loadHome();
  const home = await open(setup);
  try {
    assert.equal(home.pageProps(CAMERA).active, false);
    await home.select(CAMERA);
    assert.equal(home.pageProps(CAMERA).active, true);
    // No "warm" any more: that kept the camera running while you swiped towards it, and there is no swiping now.
    assert.equal('warm' in home.pageProps(CAMERA), false);
    // The moving Peekaboo+ picture stops while the camera covers it, and the status bar is light over the camera.
    assert.equal(home.tree.root.findByType('ThemeScene').props.paused, true);
    assert.equal(home.tree.root.findByType('StatusBar').props.style, 'light');

    // Another screen opens on top (a chat, the editor…): the camera goes off. (The other pages: the next test.)
    setup.world.focused = false;
    await home.redraw();
    assert.equal(home.pageProps(CAMERA).active, false);
    assert.equal(home.tree.root.findAllByType('StatusBar').length, 0, 'the screen on top sets the status bar');
    setup.world.focused = true;
    await home.redraw();
    assert.equal(home.pageProps(CAMERA).active, true);

    // Leaving the tab switches it off straight away.
    for (const index of [HOME, PLANS, CHAT, ME]) {
      await home.select(index);
      assert.equal(home.pageProps(CAMERA).active, false, `off on page ${index}`);
      assert.equal(home.tree.root.findByType('ThemeScene').props.paused, false);
      assert.equal(home.tree.root.findByType('StatusBar').props.style, 'dark');
      await home.select(CAMERA);
      assert.equal(home.pageProps(CAMERA).active, true);
    }
  } finally { await unmount(home.tree); }
});

test('while another screen covers the home screen, every page is told it is not showing – and the one you were on again when you come back', async () => {
  // A page stops its loading, its live listeners, its videos and its sound when it is told "not showing". Without
  // this, a video could keep playing under an open chat.
  const setup = loadHome();
  const home = await open(setup);
  const PAGES = [HOME, PLANS, CHAT, ME];
  // Plans and Me are only there once they were opened: a page that is not built yet has nothing to be told.
  const built = () => PAGES.filter((index) => home.pageProps(index) !== null);
  try {
    for (const index of PAGES) {
      await home.select(index);
      assert.equal(home.pageProps(index).visible, true, `page ${index} is showing`);

      // A chat, a post, the editor… opens on top of the home screen.
      setup.world.focused = false;
      await home.redraw();
      assert.ok(built().includes(index));
      for (const page of built()) assert.equal(home.pageProps(page).visible, false, `page ${page}, with another screen on top of page ${index}`);
      assert.equal(home.pageProps(CAMERA).active, false);
      // Only told – nothing moves: it is still the page you were on, drawn as before, for when you come back.
      assert.equal(home.bar().page, index);
      assert.equal(home.hidden(index), false);

      // Back on the home screen: the page you were on is showing again, and only that one.
      setup.world.focused = true;
      await home.redraw();
      for (const page of built()) assert.equal(home.pageProps(page).visible, page === index, `page ${page}, back on page ${index}`);
    }
    assert.deepEqual(built(), PAGES, 'all four were checked');
  } finally { await unmount(home.tree); }
});

test('"Take a photo" on Home and on Me goes to the camera tab', async () => {
  const setup = loadHome();
  const home = await open(setup);
  try {
    await act(async () => { home.pageProps(HOME).onCamera(); });
    assert.equal(home.bar().page, CAMERA);
    await home.select(ME);
    await act(async () => { home.pageProps(ME).onCamera(); });
    assert.equal(home.bar().page, CAMERA);
    assert.equal(home.pageProps(CAMERA).active, true);
  } finally { await unmount(home.tree); }
});

test('a little tap you can feel when the page really changes – not when you tap the tab you are on', async () => {
  const setup = loadHome();
  const home = await open(setup);
  try {
    await home.select(CHAT);
    assert.equal(setup.calls.haptics, 1);
    await home.select(CHAT);
    assert.equal(setup.calls.haptics, 1, 'already on Chat: nothing');
    await home.select(PLANS);
    await home.select(CAMERA);
    assert.equal(setup.calls.haptics, 3);
  } finally { await unmount(home.tree); }
});

test('?page= lands on that page (home, plans – or its old name friends –, camera, chat, me), and the name is taken off the address again', async () => {
  for (const [name, index] of [['chat', CHAT], ['camera', CAMERA], ['plans', PLANS], ['friends', FRIENDS], ['me', ME], ['home', HOME]]) {
    const setup = loadHome();
    // Start somewhere else, so every name really has to move the page.
    const home = await open(setup);
    try {
      await home.select(index === CHAT ? CAMERA : CHAT);
      const hapticsBefore = setup.calls.haptics;
      setup.world.params = { page: name };
      await home.redraw();
      assert.equal(home.bar().page, index, name);
      assert.equal(home.hidden(index), false, name);
      assert.deepEqual(cleared(setup), [['page', undefined]], `${name} is cleared`);
      assert.equal(setup.calls.haptics, hapticsBefore + 1, `${name}: the page changed`);
      // Chat's hit ups are asked for again (a notification about one may have brought you here).
      assert.equal(setup.calls.reloadHitUps, name === 'chat' ? 1 : 0, name);

      // The same name works a second time (the address was cleared in between).
      await home.select(index === CHAT ? CAMERA : CHAT);
      setup.world.params = { page: name };
      await home.redraw();
      assert.equal(home.bar().page, index, `${name} again`);
    } finally { await unmount(home.tree); }
  }
});

test('?page= with a name that is not a page, or a list of names, changes nothing', async () => {
  for (const page of ['settings', '', 'CAMERAS', ['chat', 'me'], 3]) {
    const setup = loadHome();
    setup.world.params = { page };
    const home = await open(setup);
    try {
      assert.equal(home.bar().page, HOME, String(page));
      assert.equal(setup.calls.setParams.length, 0);
      // Drawing again with the same odd value must not loop or move anything.
      await home.redraw();
      assert.equal(home.bar().page, HOME);
    } finally { await unmount(home.tree); }
  }
});

test('opening the app with ?page=chat already in the address starts on Chat', async () => {
  const setup = loadHome();
  setup.world.params = { page: 'chat' };
  const home = await open(setup);
  try {
    assert.equal(home.bar().page, CHAT);
    assert.equal(home.pageProps(CHAT).visible, true);
    assert.equal(home.pageProps(CAMERA).active, false);
    assert.deepEqual(cleared(setup), [['page', undefined]]);
  } finally { await unmount(home.tree); }
});

test('Android back: on another tab it goes to Home first (and the app stays open); on Home it is left alone', async () => {
  const setup = loadHome({ os: 'android' });
  const home = await open(setup);
  try {
    // On Home nobody listens: the phone does what it always does (leaves the app).
    assert.equal(setup.calls.backListeners.size, 0);
    assert.equal(await home.pressBack(), false);

    for (const index of [PLANS, CAMERA, CHAT, ME]) {
      await home.select(index);
      assert.equal(setup.calls.backListeners.size, 1, `listening on page ${index}`);
      assert.equal(await home.pressBack(), true, 'the press is swallowed');
      assert.equal(home.bar().page, HOME);
      assert.equal(setup.calls.backListeners.size, 0, 'back on Home: nobody listens');
    }
    // The feed is not sent to the top by coming back this way.
    assert.equal(home.pageProps(HOME).toTop, 0);
  } finally { await unmount(home.tree); }
});

test('Android back is only caught while the home screen is the one showing, and never on iPhone or the web', async () => {
  const setup = loadHome({ os: 'android' });
  const home = await open(setup);
  try {
    await home.select(CHAT);
    assert.equal(setup.calls.backListeners.size, 1);
    // A chat opens on top: back must close that chat, not change the tab underneath.
    setup.world.focused = false;
    await home.redraw();
    assert.equal(setup.calls.backListeners.size, 0);
    assert.equal(await home.pressBack(), false);
    assert.equal(home.bar().page, CHAT);
    setup.world.focused = true;
    await home.redraw();
    assert.equal(setup.calls.backListeners.size, 1);
  } finally { await unmount(home.tree); }
  // Leaving the home screen for good takes the listener away too.
  assert.equal(setup.calls.backListeners.size, 0);

  for (const os of ['ios', 'web']) {
    const other = loadHome({ os });
    const screen = await open(other);
    try {
      await screen.select(ME);
      assert.equal(other.calls.backListeners.size, 0, os);
    } finally { await unmount(screen.tree); }
  }
});

test('badge maths: unread → Chat tab, follow requests + plan invites → Plans tab, everything in the Inbox → the bell, the rest of it → Home\'s dot', async () => {
  const setup = loadHome();
  const home = await open(setup);
  const marks = () => [home.bar().unread, home.bar().requests, home.bar().invites, home.bar().homeDot];
  try {
    // Nothing waiting.
    assert.deepEqual(marks(), [0, 0, 0, false]);
    assert.equal(home.pageProps(HOME).inboxCount, 0);
    assert.equal(home.pageProps(CHAT).inboxCount, 0);

    // Unread chats only count on the Chat tab.
    setup.world.unread = 4;
    await home.redraw();
    assert.deepEqual(marks(), [4, 0, 0, false]);
    assert.equal(home.pageProps(HOME).inboxCount, 0);

    // Follow requests: part of the number on Plans, and they count on the bell – but they do not light Home's dot.
    setup.world.requests = 2;
    await home.redraw();
    assert.deepEqual(marks(), [4, 2, 0, false]);
    assert.equal(home.pageProps(HOME).inboxCount, 2);
    assert.equal(home.pageProps(CHAT).inboxCount, 2);

    // A plan invite waiting for your answer: the other part of the number on Plans, and on the bell – it does not
    // light Home's dot either (nothing lights two tabs).
    setup.world.pullUps = 1;
    await home.redraw();
    assert.deepEqual(marks(), [4, 2, 1, false]);
    assert.equal(home.pageProps(HOME).inboxCount, 3);

    // Hit ups and activity: on the bell, and Home's dot comes on.
    setup.world.hitUps = [{ id: 'h1' }];
    setup.world.activity = 3;
    await home.redraw();
    assert.deepEqual(marks(), [4, 2, 1, true]);
    assert.equal(home.pageProps(HOME).inboxCount, 7); // 1 hit up + 2 requests + 3 activity + 1 plan invite
    assert.equal(home.pageProps(CHAT).inboxCount, 7);

    // 📸 New screenshots of your profile: one more on the bell, however many there are.
    setup.world.newShots = 4;
    await home.redraw();
    assert.equal(home.pageProps(HOME).inboxCount, 8);
    assert.equal(home.pageProps(CHAT).inboxCount, 8);

    // Each one alone lights the dot – but not follow requests or plan invites alone.
    for (const only of [{ hitUps: [{ id: 'h1' }] }, { activity: 1 }, { newShots: 1 }]) {
      Object.assign(setup.world, { requests: 5, hitUps: [], activity: 0, pullUps: 2, newShots: 0 }, only);
      await home.redraw();
      assert.equal(home.bar().homeDot, true, JSON.stringify(only));
      assert.equal(home.bar().requests, 5);
      assert.equal(home.bar().invites, 2);
    }
    Object.assign(setup.world, { requests: 5, hitUps: [], activity: 0, pullUps: 2, newShots: 0 });
    await home.redraw();
    assert.equal(home.bar().homeDot, false, 'only things the Plans tab already counts');
  } finally { await unmount(home.tree); }
});

test('Home\'s Plans bar and 📋 open the Plans tab (the onPlans callback), like "Take a photo" opens the camera', async () => {
  const setup = loadHome();
  const home = await open(setup);
  try {
    assert.equal(home.pageProps(PLANS), null);
    const hapticsBefore = setup.calls.haptics;
    await act(async () => { home.pageProps(HOME).onPlans(); });
    assert.equal(home.bar().page, PLANS);
    assert.equal(home.pageProps(PLANS).visible, true, 'built on its first visit, and told it is showing');
    assert.equal(home.hidden(HOME), true);
    assert.equal(setup.calls.haptics, hapticsBefore + 1);
    // From another tab and back: the same callback still works.
    await home.select(CHAT);
    await act(async () => { home.pageProps(HOME).onPlans(); });
    assert.equal(home.bar().page, PLANS);
    assert.equal(home.tree.root.findAllByType('PlansPage').length, 1, 'never built twice');
  } finally { await unmount(home.tree); }
});

test('the second page is the Plans page – or the Friends page while the Plans tab is switched off (lib/homeTabs.ts)', () => {
  const source = readSource('src/app/(app)/index.tsx');
  assert.match(source, /import \{ PlansPage \} from '@\/components\/home\/PlansPage';/);
  assert.match(source, /import \{ FriendsPage \} from '@\/components\/home\/FriendsPage';/);
  assert.match(source, /\{PLANS_TAB_SHOWN \? <PlansPage visible=\{focused && page === PLANS\} \/> : <FriendsPage visible=\{focused && page === PLANS\} \/>\}/);
  assert.equal(FRIENDS, PLANS, 'the old name is the same page');
});

test('the Inbox bell 🔔 is never lost: Chat keeps it until Home has it, and Home must have it once it gets its new top', () => {
  // The home screen lights a dot on the Home tab ("new in your Inbox") and hands Home the count for a bell. That
  // only makes sense with a bell on Home to tap. Home's new top is built after this home screen, so until then
  // the bell is still the one on Chat. This check reads the two pages' code (notes in the files do not count).
  const code = (file) => readSource(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  const homePage = code('src/components/home/HomePage.tsx');
  const chatPage = code('src/components/home/ChatPage.tsx');
  // Home is given the count…
  assert.match(code('src/app/(app)/index.tsx'), /<HomePage [^>]*\binboxCount=\{inboxCount\}/);
  // …and does something with it: more than only naming it in its list of props.
  const homeUsesCount = (homePage.match(/\binboxCount\b/g) ?? []).length >= 2;
  // Today's bell at the top of Chat.
  const chatHasBell = /\binbox=\{\{/.test(chatPage);
  assert.ok(homeUsesCount || chatHasBell, 'no page has the Inbox bell any more: Home must show it (it is given inboxCount for that)');
  // Home's new top is in (it uses TabHeader): from now on the bell must be on Home.
  if (/\bTabHeader\b/.test(homePage)) {
    assert.ok(homeUsesCount, 'Home has its new top but does nothing with inboxCount: the Home tab\'s dot says "new in your Inbox", so Home needs the bell that opens /inbox');
  }
});

test('the pages sit on the app background (see-through on a Peekaboo+ moving picture); the camera page is black', async () => {
  let setup = loadHome();
  let home = await open(setup);
  try {
    assert.equal(home.box(HOME).backgroundColor, 'bg');
    assert.equal(home.box(CHAT).backgroundColor, 'bg');
    assert.equal(home.box(CAMERA).backgroundColor, 'black');
    await home.select(PLANS);
    assert.equal(home.box(PLANS).backgroundColor, 'bg');
  } finally { await unmount(home.tree); }
  setup = loadHome({ theme: { themeScene: 'dust' } });
  home = await open(setup);
  try {
    assert.equal(home.box(HOME).backgroundColor, 'transparent');
    assert.equal(home.box(CAMERA).backgroundColor, 'black');
  } finally { await unmount(home.tree); }
});
