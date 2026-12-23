const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, loadPure, act, textOf, unmount, host, readSource } = require('./harness.cjs');

// The bar at the bottom of the home screen (src/components/home/HomeTabBar.tsx), the new look of 7 Dec 2026:
// Home · Plans · (round camera button) · Chat · Me. (Plans took the place of Friends on 18 Dec 2026 – the owner.)
const { HOME, PLANS, CAMERA, CHAT, ME } = loadPure('src/lib/homeTabs.ts');
const COLORS = { text: 'TEXT', textMuted: 'MUTED', white: 'WHITE', pink: 'PINK', blue: 'BLUE', accent: 'ACCENT', onAccent: 'ON_ACCENT', bg: '#000000', border: 'BORDER' };
// The main color as a blend of one color (the round camera button: plain white, black in Light).
const GRADIENTS = { brand: ['ACCENT', 'ACCENT'] };

function loadBar({ bottom = 0, themeScene = null } = {}) {
  return loadScreen('src/components/home/HomeTabBar.tsx', {
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom, left: 0, right: 0 }) },
    'expo-linear-gradient': { LinearGradient: host('LinearGradient') },
    '@/components/Bouncy': { Bouncy: host('Bouncy') },
    '@/theme': { colors: COLORS, gradients: GRADIENTS, themeScene },
  });
}

const flat = (style) => [style].flat(Infinity).reduce((all, part) => ({ ...all, ...(part || {}) }), {});

// How dark a black fade is ('rgba(0,0,0,0.55)' → 0.55), and how easy white is to see on a WHITE screen with that
// much black laid over it (the usual contrast number: 1 = cannot be seen, 3 = fine for an icon, 4.5 = fine for words).
const darkness = (color) => {
  const parts = /^rgba\(0,\s*0,\s*0,\s*([\d.]+)\)$/.exec(color);
  assert.ok(parts, `${color} is black with some see-through`);
  return Number(parts[1]);
};
const whiteOnWhiteUnder = (dark) => {
  const grey = 1 - dark;
  const light = grey <= 0.03928 ? grey / 12.92 : ((grey + 0.055) / 1.055) ** 2.4;
  return 1.05 / (light + 0.05);
};
// The fade's darkness at a height, counted in points down from the top edge of the bar (above the bar is negative).
function fadeAt(fade, y, barHeight) {
  const style = flat(fade.props.style);
  const height = -style.top + barHeight;
  const at = (y - style.top) / height;
  const stops = fade.props.locations.map((location, index) => [location, darkness(fade.props.colors[index])]);
  for (let index = 1; index < stops.length; index++) {
    const [from, fromDark] = stops[index - 1];
    const [to, toDark] = stops[index];
    if (at <= to) return to === from ? toDark : fromDark + (toDark - fromDark) * Math.max(0, (at - from) / (to - from));
  }
  return stops.at(-1)[1];
}

async function draw(screen, props) {
  const selected = [];
  const all = { page: HOME, unread: 0, requests: 0, homeDot: false, onSelect: (index) => selected.push(index), ...props };
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.HomeTabBar, all)); });
  const tabs = () => tree.root.findAllByType('Bouncy');
  const tab = (name) => tabs().find((node) => node.props.accessibilityLabel.split(',')[0] === name);
  // The pink number on a tab ('' when there is none).
  const badge = (name) => tab(name).findAllByType('Text').map(textOf).filter((words) => words !== name).join('');
  return { tree, tabs, tab, badge, selected };
}

test('five tabs in order – Home, Plans, Camera, Chat, Me – and each one opens its page', async () => {
  const bar = await draw(loadBar(), {});
  try {
    assert.deepEqual(bar.tabs().map((node) => node.props.accessibilityLabel), ['Home', 'Plans', 'Camera', 'Chat', 'Me']);
    assert.ok(bar.tabs().every((node) => node.props.accessibilityRole === 'tab'));
    // The bar itself is a list of tabs for a screen reader.
    assert.equal(bar.tree.root.findAllByType('View').find((node) => node.props.accessibilityRole === 'tablist') !== undefined, true);
    // A word under each icon; the round camera button has none.
    assert.deepEqual(bar.tree.root.findAllByType('Text').map(textOf), ['Home', 'Plans', 'Chat', 'Me']);
    for (const node of bar.tabs()) await act(() => node.props.onPress());
    assert.deepEqual(bar.selected, [HOME, PLANS, CAMERA, CHAT, ME]);
  } finally { await unmount(bar.tree); }
});

test('the tab you are on is marked as selected, with a filled icon in the text color; the others are grey outlines', async () => {
  const icons = { Home: ['home', 'home-outline'], Plans: ['calendar', 'calendar-outline'], Chat: ['chatbubble', 'chatbubble-outline'], Me: ['person', 'person-outline'] };
  for (const [page, name] of [[HOME, 'Home'], [PLANS, 'Plans'], [CHAT, 'Chat'], [ME, 'Me']]) {
    const bar = await draw(loadBar(), { page });
    try {
      assert.deepEqual(bar.tabs().filter((node) => node.props.accessibilityState.selected).map((node) => node.props.accessibilityLabel), [name]);
      // The web app does not read accessibilityState, so every tab also says it the web's way.
      for (const node of bar.tabs()) assert.equal(node.props['aria-selected'], node.props.accessibilityState.selected, node.props.accessibilityLabel);
      for (const [label, [on, off]] of Object.entries(icons)) {
        const icon = bar.tab(label).findByType('Ionicons').props;
        const word = flat(bar.tab(label).findAllByType('Text').find((node) => textOf(node) === label).props.style);
        assert.equal(icon.name, label === name ? on : off, `${label} icon on ${name}`);
        // The page you're on is in Peekaboo pink (the owner, 8 Dec); the others are grey.
        assert.equal(icon.color, label === name ? COLORS.accent : COLORS.textMuted);
        assert.equal(word.color, label === name ? COLORS.accent : COLORS.textMuted);
      }
    } finally { await unmount(bar.tree); }
  }
});

test('the round camera button: a 52-wide circle in the main color with a thin camera, fully inside the bar', async () => {
  const screen = loadBar();
  const bar = await draw(screen, {});
  try {
    const camera = bar.tab('Camera');
    const gradient = camera.findByType('LinearGradient');
    assert.deepEqual(gradient.props.colors, GRADIENTS.brand);
    const circle = flat(gradient.props.style);
    assert.equal(circle.width, 52);
    assert.equal(circle.height, 52);
    assert.equal(circle.borderRadius, 26);
    assert.equal(circle.overflow, 'hidden');
    const icon = camera.findByType('Ionicons').props;
    assert.equal(icon.name, 'camera-outline');
    assert.equal(icon.color, COLORS.onAccent);
    // It does not stick up: the circle is smaller than the bar, and nothing lifts it.
    assert.equal(screen.exports.TAB_BAR_HEIGHT, 64);
    assert.ok(circle.height <= screen.exports.TAB_BAR_HEIGHT);
    for (const key of ['marginTop', 'top', 'transform', 'position']) assert.equal(key in circle, false, key);
    const slot = flat(camera.props.style);
    assert.equal(slot.height, screen.exports.TAB_BAR_HEIGHT);
    assert.equal(slot.justifyContent, 'center');
  } finally { await unmount(bar.tree); }
});

test('five slots of the same width, so the bar fits a 320-wide phone (64 each) and nothing moves between pages', async () => {
  for (const page of [HOME, CAMERA, ME]) {
    const bar = await draw(loadBar(), { page });
    try {
      const strip = bar.tree.root.findAllByType('View').find((node) => node.props.accessibilityRole === 'tablist');
      assert.equal(flat(strip.props.style).flexDirection, 'row');
      // Every child that takes room (the solid background is laid over the bar, it takes none).
      const drawn = (node) => (typeof node.type === 'string' ? node : node.findAll((inner) => typeof inner.type === 'string')[0]);
      const slots = strip.children.map((child) => flat(drawn(child).props.style)).filter((style) => style.flex === 1);
      assert.equal(slots.length, 5, `page ${page}`);
      assert.ok(slots.every((style) => style.height === 64));
      // 320 / 5 = 64: room for the 52 camera circle.
      assert.ok(320 / slots.length >= 52);
    } finally { await unmount(bar.tree); }
  }
});

test('on the Camera page the round button is not drawn (the shutter sits above that gap), the bar is see-through and the icons are white', async () => {
  const bar = await draw(loadBar(), { page: CAMERA, unread: 2 });
  try {
    assert.deepEqual(bar.tabs().map((node) => node.props.accessibilityLabel), ['Home', 'Plans', 'Chat, 2 unread', 'Me']);
    assert.equal(bar.tree.root.findAllByType('Ionicons').some((node) => node.props.name === 'camera'), false);
    assert.equal(bar.tabs().some((node) => node.props.accessibilityState.selected || node.props['aria-selected']), false);
    // No solid background anywhere in the bar.
    assert.equal(bar.tree.root.findAllByType('View').some((node) => flat(node.props.style).backgroundColor === COLORS.bg), false);
    for (const node of bar.tree.root.findAllByType('Ionicons')) assert.equal(node.props.color, COLORS.white);
    for (const node of bar.tree.root.findAllByType('Text').filter((text) => ['Home', 'Plans', 'Chat', 'Me'].includes(textOf(text)))) {
      const style = flat(node.props.style);
      assert.equal(style.color, COLORS.white);
      assert.ok(style.textShadowRadius > 0, 'a soft shadow keeps the words readable on a bright picture');
    }
    // The icons get the same soft shadow as the words (they had none: white icons on a white wall were lost).
    const shadowOf = (style) => ({ color: style.textShadowColor, radius: style.textShadowRadius, offset: style.textShadowOffset });
    const wordShadow = shadowOf(flat(bar.tree.root.findAllByType('Text').find((text) => textOf(text) === 'Home').props.style));
    assert.equal(bar.tree.root.findAllByType('Ionicons').length, 4);
    for (const node of bar.tree.root.findAllByType('Ionicons')) {
      const style = flat(node.props.style);
      assert.ok(style.textShadowRadius > 0, `${node.props.name} has a shadow`);
      assert.match(style.textShadowColor, /^rgba\(0,0,0,0\.[5-9]\d*\)$/, 'a dark one');
      assert.deepEqual(shadowOf(style), wordShadow, `${node.props.name}: the same shadow as the words`);
    }
    // The other four still open their pages from here.
    for (const node of bar.tabs()) await act(() => node.props.onPress());
    assert.deepEqual(bar.selected, [HOME, PLANS, CHAT, ME]);
  } finally { await unmount(bar.tree); }
  // The camera page leaves room for the bar by its real height.
  assert.match(readSource('src/components/home/CameraPage.tsx'), /bottomAboveTabs: \{\s*paddingBottom: TAB_BAR_HEIGHT \+ space\.md,/);
});

test('on the Camera page a soft dark fade sits behind the bar, so the white icons and words show on a white screen too', async () => {
  // In Light mode the "Allow camera" screen is pure white, and so is a bright sky or wall. The bar is the only way
  // off the Camera page on an iPhone, so it must always be seen. Checked with and without the phone's home-bar area.
  for (const bottom of [0, 34]) {
    const screen = loadBar({ bottom });
    const bar = await draw(screen, { page: CAMERA });
    try {
      const barHeight = screen.exports.TAB_BAR_HEIGHT + bottom;
      const strip = bar.tree.root.findAllByType('View').find((node) => node.props.accessibilityRole === 'tablist');
      const fades = bar.tree.root.findAllByType('LinearGradient');
      assert.equal(fades.length, 1);
      const fade = fades[0];
      // Behind the tabs (drawn first), across the whole bar down to the bottom edge of the screen, and a tap goes
      // straight through it.
      // (Compared as yes/no: printing two drawn parts side by side when they differ uses up all the memory.)
      assert.ok(strip.children[0] === fade.parent, 'the fade is the first thing in the bar: everything else is drawn on top of it');
      const style = flat(fade.props.style);
      assert.equal(style.position, 'absolute');
      assert.deepEqual([style.left, style.right, style.bottom], [0, 0, 0]);
      assert.equal(fade.props.pointerEvents, 'none');
      assert.equal('flex' in style, false, 'it takes no room of its own');
      // It covers the bar from its top edge down, and nothing above it: the camera and its own buttons (they end
      // 12 above the bar) are never darkened.
      assert.equal(style.top, 0, 'it starts at the top edge of the bar, not above it');
      assert.match(readSource('src/components/home/CameraPage.tsx'), /bottomAboveTabs: \{\s*paddingBottom: TAB_BAR_HEIGHT \+ space\.md,/);
      assert.equal(loadPure('src/theme.ts', {
        'expo-file-system': { File: class { constructor() { this.exists = false; } }, Paths: { document: 'documents' } },
        'expo-router': { DarkTheme: { colors: {} }, DefaultTheme: { colors: {} } },
        'react-native': { Appearance: { getColorScheme: () => 'light', setColorScheme() {} } },
      }).space.md, 12);
      // One stop for each color, going down, from nothing at the top to its darkest at the bottom.
      assert.equal(fade.props.colors.length, fade.props.locations.length);
      assert.equal(fade.props.locations[0], 0);
      assert.equal(fade.props.locations.at(-1), 1);
      for (let index = 1; index < fade.props.locations.length; index++) assert.ok(fade.props.locations[index] >= fade.props.locations[index - 1]);
      assert.equal(darkness(fade.props.colors[0]), 0, 'see-through at its top edge: no hard line across the picture');
      // From where the icons begin (12 below the bar's top edge: a 24 icon, a gap and a word, centred in 64) down to
      // the bottom of the bar, white on pure white is easy to see: good enough for words, so for icons too.
      for (let y = 12; y <= barHeight; y += 2) {
        assert.ok(whiteOnWhiteUnder(fadeAt(fade, y, barHeight)) >= 4.5, `${y} below the top of the bar (home-bar area ${bottom}): ${whiteOnWhiteUnder(fadeAt(fade, y, barHeight)).toFixed(2)}`);
      }
      // Without the fade it was 1: white on white.
      assert.equal(whiteOnWhiteUnder(0), 1);
    } finally { await unmount(bar.tree); }
  }
});

test('away from the camera there is no dark fade and no shadow: the bar has its own solid background', async () => {
  for (const page of [HOME, PLANS, CHAT, ME]) {
    const bar = await draw(loadBar(), { page });
    try {
      // The only gradient is the round camera button's own pink → purple.
      const gradients = bar.tree.root.findAllByType('LinearGradient');
      assert.deepEqual(gradients.map((node) => node.props.colors), [GRADIENTS.brand], `page ${page}`);
      for (const node of [...bar.tree.root.findAllByType('Ionicons'), ...bar.tree.root.findAllByType('Text')]) {
        assert.equal(flat(node.props.style).textShadowRadius, undefined, `page ${page}`);
      }
    } finally { await unmount(bar.tree); }
  }
});

test('away from the camera the bar is solid with a thin line on top; a little see-through over a Peekaboo+ moving picture', async () => {
  const solid = (tree) => tree.root.findAllByType('View').map((node) => flat(node.props.style)).find((style) => 'borderTopColor' in style);
  let bar = await draw(loadBar(), { page: CHAT });
  try {
    assert.equal(solid(bar.tree).backgroundColor, COLORS.bg);
    assert.equal(solid(bar.tree).borderTopColor, COLORS.border);
  } finally { await unmount(bar.tree); }
  bar = await draw(loadBar({ themeScene: 'night' }), { page: HOME });
  try {
    assert.equal(solid(bar.tree).backgroundColor, `${COLORS.bg}CC`);
  } finally { await unmount(bar.tree); }
});

test('blue marks: unread chats on Chat, follow requests on Plans (9+ above 9), a small dot on Home', async () => {
  const pink = (node) => node.findAllByType('View').map((view) => flat(view.props.style)).filter((style) => style.backgroundColor === COLORS.blue);
  let bar = await draw(loadBar(), {});
  try {
    for (const name of ['Home', 'Plans', 'Chat', 'Me']) {
      assert.equal(bar.badge(name), '', `${name}: no number`);
      assert.equal(pink(bar.tab(name)).length, 0, `${name}: nothing pink`);
    }
  } finally { await unmount(bar.tree); }

  bar = await draw(loadBar(), { unread: 2, requests: 1, homeDot: true });
  try {
    assert.equal(bar.badge('Chat'), '2');
    assert.equal(bar.badge('Plans'), '1');
    assert.equal(bar.badge('Home'), '', 'Home has a dot, not a number');
    assert.equal(bar.badge('Me'), '');
    // Pink with white numbers (not the old red).
    for (const name of ['Chat', 'Plans']) {
      assert.equal(pink(bar.tab(name)).length, 1, name);
      const number = bar.tab(name).findAllByType('Text').find((node) => textOf(node) !== name);
      assert.equal(flat(number.props.style).color, COLORS.white);
    }
    const dot = pink(bar.tab('Home'));
    assert.equal(dot.length, 1);
    assert.ok(dot[0].width <= 12 && dot[0].width === dot[0].height, 'a small round dot');
    assert.equal(pink(bar.tab('Me')).length, 0);
  } finally { await unmount(bar.tree); }

  bar = await draw(loadBar(), { unread: 9, requests: 10 });
  try {
    assert.equal(bar.badge('Chat'), '9');
    assert.equal(bar.badge('Plans'), '9+');
  } finally { await unmount(bar.tree); }
  bar = await draw(loadBar(), { unread: 137, requests: 9 });
  try {
    assert.equal(bar.badge('Chat'), '9+');
    assert.equal(bar.badge('Plans'), '9');
  } finally { await unmount(bar.tree); }
});

test('a screen reader hears what is waiting in words, with the real number', async () => {
  const labels = async (props) => {
    const bar = await draw(loadBar(), props);
    try { return bar.tabs().map((node) => node.props.accessibilityLabel); } finally { await unmount(bar.tree); }
  };
  assert.deepEqual(await labels({ unread: 2 }), ['Home', 'Plans', 'Camera', 'Chat, 2 unread', 'Me']);
  assert.deepEqual(await labels({ unread: 1, requests: 1 }), ['Home', 'Plans, 1 follow request', 'Camera', 'Chat, 1 unread', 'Me']);
  // The badge says 9+, the words say how many there really are.
  assert.deepEqual(await labels({ unread: 12, requests: 30, homeDot: true }), ['Home, new in your Inbox', 'Plans, 30 follow requests', 'Camera', 'Chat, 12 unread', 'Me']);
  // Plan invites waiting for your answer are said apart from follow requests.
  assert.deepEqual(await labels({ invites: 1 }), ['Home', 'Plans, 1 plan invite', 'Camera', 'Chat', 'Me']);
  assert.deepEqual(await labels({ requests: 2, invites: 3 }), ['Home', 'Plans, 2 follow requests, 3 plan invites', 'Camera', 'Chat', 'Me']);
  assert.deepEqual(await labels({ page: CHAT, unread: 3 }), ['Home', 'Plans', 'Camera', 'Chat, 3 unread', 'Me']);
});

test('big text: the words in the bar grow only a little and stay on one line, so nothing is cut off', async () => {
  const bar = await draw(loadBar(), { unread: 12, requests: 3 });
  try {
    const texts = bar.tree.root.findAllByType('Text');
    assert.equal(texts.length, 6); // four words and two numbers
    for (const node of texts) {
      assert.ok(node.props.maxFontSizeMultiplier <= 1.2, textOf(node));
      assert.notEqual(node.props.allowFontScaling, false);
    }
    for (const node of texts.filter((text) => ['Home', 'Plans', 'Chat', 'Me'].includes(textOf(text)))) {
      assert.equal(node.props.numberOfLines, 1);
      const style = flat(node.props.style);
      assert.equal(style.fontSize, 11);
      assert.equal(style.fontWeight, '700');
      // Icon (24) + gap + the word at its biggest (11 × 1.2, about 16 high) fits in the 64-high bar.
      assert.ok(24 + 2 + Math.ceil(style.fontSize * 1.2 * 1.25) <= 64);
    }
    // A number that grows makes its pink pill taller instead of being clipped.
    const pill = bar.tab('Chat').findAllByType('View').map((view) => flat(view.props.style)).find((style) => style.backgroundColor === COLORS.blue);
    assert.equal(pill.minHeight, 18);
    assert.equal('height' in pill, false);
  } finally { await unmount(bar.tree); }
});

test('the bar sits above the phone\'s home-bar area, and pages leave that much room at the bottom', async () => {
  const screen = loadBar({ bottom: 34 });
  const bar = await draw(screen, {});
  try {
    const strip = bar.tree.root.findAllByType('View').find((node) => node.props.accessibilityRole === 'tablist');
    const style = flat(strip.props.style);
    assert.equal(style.paddingBottom, 34);
    assert.equal(style.position, 'absolute');
    assert.equal(style.bottom, 0);
  } finally { await unmount(bar.tree); }
  let space = null;
  function Probe() { space = screen.exports.useTabBarSpace(); return null; }
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(Probe)); });
  assert.equal(space, 34 + 64);
  await unmount(tree);
});

test('the number on Plans is follow requests and plan invites together (9+ above 9); nothing below zero', async () => {
  for (const [props, number] of [
    [{ invites: 1 }, '1'],
    [{ requests: 2, invites: 3 }, '5'],
    [{ requests: 6, invites: 4 }, '9+'],
    [{ requests: 0, invites: 0 }, ''],
    [{ requests: -3, invites: 2 }, '2'],
  ]) {
    const bar = await draw(loadBar(), props);
    try {
      assert.equal(bar.badge('Plans'), number, JSON.stringify(props));
      // Nothing about plans on Home, Chat or Me.
      for (const name of ['Home', 'Chat', 'Me']) assert.equal(bar.badge(name), '', name);
    } finally { await unmount(bar.tree); }
  }
});

test('the Plans tab is in the same slot Friends had (page 1), and no other tab changed', () => {
  assert.equal(PLANS, 1);
  const source = readSource('src/components/home/HomeTabBar.tsx');
  assert.match(source, /const PLANS_TAB: Tab = \{ page: PLANS, label: 'Plans', on: 'calendar', off: 'calendar-outline' \};/);
  assert.match(source, /const HOME_TAB: Tab = \{ page: HOME, label: 'Home', on: 'home', off: 'home-outline' \};/);
  assert.match(source, /const CHAT_TAB: Tab = \{ page: CHAT, label: 'Chat', on: 'chatbubble', off: 'chatbubble-outline' \};/);
  assert.match(source, /const ME_TAB: Tab = \{ page: ME, label: 'Me', on: 'person', off: 'person-outline' \};/);
  // While the Plans tab is switched off (lib/homeTabs.ts) the same slot is Friends, as before Plans.
  assert.match(source, /const FRIENDS_TAB: Tab = \{ page: FRIENDS, label: 'Friends', on: 'people', off: 'people-outline' \};/);
  assert.match(source, /\{PLANS_TAB_SHOWN\s*\? tab\(PLANS_TAB,/);
});
