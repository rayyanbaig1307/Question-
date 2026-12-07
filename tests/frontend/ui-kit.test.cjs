const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, loadPure, act, textOf, unmount, host } = require('./harness.cjs');

// 🎨 The shared parts of the new look (7 Dec 2026): the two theme additions (`pill`, `avatarTint`), the letter
// pictures, and the five small parts in src/components/ui that every page uses.

const flat = (style) => [style].flat(Infinity).reduce((all, part) => ({ ...all, ...(part || {}) }), {});
async function render(element, options) {
  let tree;
  await act(async () => { tree = renderer.create(element, options); });
  return tree;
}

// ---------------------------------------------------------------------------
// 1. theme.ts: the main button's colors and the letter-picture colors
// ---------------------------------------------------------------------------

// The real src/theme.ts, started with a saved theme choice (null = nothing saved yet) on a dark or light phone.
function loadTheme(saved = null, phone = 'dark') {
  return loadPure('src/theme.ts', {
    'expo-file-system': { File: class { constructor() { this.exists = saved !== null; } textSync() { return saved; } }, Paths: { document: 'documents' } },
    'expo-router': { DarkTheme: { colors: {} }, DefaultTheme: { colors: {} } },
    'react-native': { Appearance: { getColorScheme: () => phone, setColorScheme() {} } },
  });
}

// How easy two colors are to tell apart (the usual contrast number: 1 = the same, 21 = black on white).
function contrast(a, b) {
  const light = (hex) => {
    const [r, g, bl] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test('pill: the main button is the text color with words in the background color, in every theme', () => {
  for (const [saved, phone] of [[null, 'dark'], ['dark', 'light'], ['light', 'dark'], ['system', 'light'], ['system', 'dark'], ['gold', 'dark'], ['midnight', 'dark'], ['sunset', 'dark']]) {
    const theme = loadTheme(saved, phone);
    assert.equal(theme.pill.bg, theme.colors.text, `${saved} on a ${phone} phone`);
    assert.equal(theme.pill.text, theme.colors.bg, `${saved} on a ${phone} phone`);
    // The words on the button are always easy to read.
    assert.ok(contrast(theme.pill.bg, theme.pill.text) >= 7, `${saved}: ${theme.pill.bg} on ${theme.pill.text}`);
  }
  // Dark: white with near-black words. Light: near-black with cream words (the mockups' button, flipped).
  assert.deepEqual({ ...loadTheme('dark').pill }, { bg: '#FFFFFF', text: '#0B0B10' });
  assert.deepEqual({ ...loadTheme('light').pill }, { bg: '#1B1428', text: '#FFF8FC' });
});

test('avatarTint: the same name always gets the same color, whatever the theme', () => {
  const dark = loadTheme('dark');
  const light = loadTheme('light');
  const gold = loadTheme('gold');
  for (const name of ['Lily Vandyke', 'perdwag', 'Matteo Soto', 'Ayaan A', 'Weekend crew', '🦋Mia', 'Zoë', '李雷']) {
    const color = dark.avatarTint(name);
    assert.match(color, /^#[0-9A-F]{6}$/, name);
    assert.equal(dark.avatarTint(name), color, 'asked twice');
    assert.equal(light.avatarTint(name), color, 'the same in Light');
    assert.equal(gold.avatarTint(name), color, 'the same on a Peekaboo+ theme');
    // Capitals and spaces around the name don't change who it is.
    assert.equal(dark.avatarTint(`  ${name.toUpperCase()} `), dark.avatarTint(name.toUpperCase()));
    assert.equal(dark.avatarTint(name.toLowerCase()), dark.avatarTint(name.toUpperCase()), name);
  }
});

test('avatarTint: six colors, all used, and white letters are easy to read on each', () => {
  const { avatarTint } = loadTheme('dark');
  const counts = new Map();
  for (let n = 0; n < 600; n++) {
    const color = avatarTint(`friend_${n}`);
    counts.set(color, (counts.get(color) ?? 0) + 1);
  }
  assert.equal(counts.size, 6);
  // Spread out fairly: no color is rare (600 names over 6 colors is 100 each).
  for (const [color, count] of counts) assert.ok(count >= 60, `${color} was picked ${count} times`);
  for (const color of counts.keys()) {
    assert.ok(contrast(color, '#FFFFFF') >= 4.5, `white on ${color}`);
    // …and the circle itself shows up on the dark and on the light page background.
    assert.ok(contrast(color, loadTheme('dark').colors.bg) >= 2, `${color} on the dark background`);
    assert.ok(contrast(color, loadTheme('light').colors.bg) >= 3, `${color} on the light background`);
  }
  // People who really are different get different colors often enough to tell a list apart.
  const some = ['Lily', 'Perdwag', 'Matteo', 'Ayaan', 'Abdullah', 'Sam', 'Jo', 'Kai', 'Noor', 'Eve'].map((name) => avatarTint(name));
  assert.ok(new Set(some).size >= 4, some.join(' '));
});

test('avatarTint: no name (empty, spaces, nothing) falls back to one color instead of crashing', () => {
  const { avatarTint } = loadTheme('light');
  const fallback = avatarTint('');
  assert.match(fallback, /^#[0-9A-F]{6}$/);
  for (const nothing of [undefined, null, '', '   ', '\n']) assert.equal(avatarTint(nothing), fallback, JSON.stringify(nothing));
});

test('Avatar: a person without a photo gets their letter on their own color; a photo is not tinted', async () => {
  const tints = [];
  const screen = loadScreen('src/components/Avatar.tsx', {
    'expo-image': { Image: host('ExpoImage') },
    'expo-linear-gradient': { LinearGradient: host('LinearGradient') },
    '@/lib/media': { avatarUrl: (path) => (path ? `https://qa.invalid/${path}` : null) },
    '@/theme': { colors: { white: 'WHITE', bg: 'BG' }, gradients: { brand: ['#000', '#111'] }, avatarTint: (name) => { tints.push(name); return `tint-of-${name}`; } },
  });
  let tree = await render(React.createElement(screen.exports.Avatar, { name: 'lily', size: 48 }));
  const circle = flat(tree.root.findByType('View').props.style);
  assert.equal(circle.backgroundColor, 'tint-of-lily');
  assert.deepEqual([circle.width, circle.height, circle.borderRadius], [48, 48, 24]);
  assert.equal(textOf(tree.root.findByType('Text')), 'L');
  assert.equal(flat(tree.root.findByType('Text').props.style).color, 'WHITE');
  // One solid color – not the same blue-to-purple blend for everyone any more.
  assert.equal(tree.root.findAllByType('LinearGradient').length, 0);
  await unmount(tree);

  // With the story ring around it, the letter circle inside is still tinted.
  tree = await render(React.createElement(screen.exports.Avatar, { name: 'lily', size: 48, ring: true }));
  assert.equal(tree.root.findAllByType('LinearGradient').length, 1, 'the ring');
  assert.ok(tree.root.findAllByType('View').some((node) => flat(node.props.style).backgroundColor === 'tint-of-lily'));
  await unmount(tree);

  tints.length = 0;
  tree = await render(React.createElement(screen.exports.Avatar, { name: 'lily', path: 'lily/me.jpg' }));
  assert.equal(tree.root.findAllByType('ExpoImage').length, 1);
  assert.equal(tree.root.findAllByType('Text').length, 0);
  assert.deepEqual(tints, []);
  await unmount(tree);
});

// ---------------------------------------------------------------------------
// 2. The parts in src/components/ui
// ---------------------------------------------------------------------------

const THEME = {
  colors: { card: 'CARD', text: 'TEXT', textMuted: 'MUTED', pink: 'PINK', white: 'WHITE', bg: 'BG', accent: 'ACCENT' },
  pill: { bg: 'PILL_BG', text: 'PILL_TEXT' },
  radius: { pill: 999 },
  space: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
  font: { title: { fontSize: 28, fontWeight: '900', color: 'TEXT' } },
  pageBackground: 'PAGE',
  keyboardAppearance: 'dark',
};

function loadPart(name, extra = {}) {
  const haptics = { light: 0, selection: 0 };
  const screen = loadScreen(`src/components/ui/${name}.tsx`, {
    'expo-haptics': { impactAsync: async (style) => { assert.equal(style, 'light'); haptics.light++; }, selectionAsync: async () => { haptics.selection++; }, ImpactFeedbackStyle: { Light: 'light' } },
    '@/components/Bouncy': { Bouncy: host('Bouncy') },
    '@/theme': THEME,
    ...extra,
  });
  return { Part: screen.exports[name], haptics };
}

test('PillButton: a button with its title as the label; pressing it gives a light tap and runs onPress', async () => {
  const { Part, haptics } = loadPart('PillButton');
  let pressed = 0;
  const tree = await render(React.createElement(Part, { title: 'Next', onPress: () => { pressed++; } }));
  const button = tree.root.findByType('Bouncy');
  assert.equal(button.props.accessibilityRole, 'button');
  assert.equal(button.props.accessibilityLabel, 'Next');
  assert.equal(button.props.disabled, false);
  assert.deepEqual({ ...button.props.accessibilityState }, { disabled: false, busy: false });
  assert.equal(textOf(tree.root.findByType('Text')), 'Next');
  await act(() => button.props.onPress());
  assert.equal(pressed, 1);
  assert.equal(haptics.light, 1);
  // 48 high, fully rounded.
  const style = flat(button.props.style);
  assert.equal(style.minHeight, 48);
  assert.equal(style.borderRadius, 999);
  assert.equal(style.opacity, undefined);
  await unmount(tree);
});

test('PillButton: solid is the main button, soft is the card color, pink is pink with white words', async () => {
  const { Part } = loadPart('PillButton');
  for (const [tone, background, words] of [[undefined, 'PILL_BG', 'PILL_TEXT'], ['solid', 'PILL_BG', 'PILL_TEXT'], ['soft', 'CARD', 'TEXT'], ['pink', 'PINK', 'WHITE']]) {
    const tree = await render(React.createElement(Part, { title: 'Add', onPress() {}, tone, icon: 'person-add' }));
    assert.equal(flat(tree.root.findByType('Bouncy').props.style).backgroundColor, background, String(tone));
    assert.equal(flat(tree.root.findByType('Text').props.style).color, words, String(tone));
    const icon = tree.root.findByType('Ionicons').props;
    assert.equal(icon.name, 'person-add');
    assert.equal(icon.color, words, 'the icon matches the words');
    await unmount(tree);
  }
});

test('PillButton: the words stay on one line, grow only a little with big text and shrink before they are cut off', async () => {
  const { Part } = loadPart('PillButton');
  for (const small of [false, true]) {
    const tree = await render(React.createElement(Part, { title: 'Share profile', onPress() {}, small }));
    const words = tree.root.findByType('Text').props;
    assert.equal(words.numberOfLines, 1);
    assert.equal(words.adjustsFontSizeToFit, true);
    assert.equal(words.minimumFontScale, 0.8);
    assert.equal(words.maxFontSizeMultiplier, 1.3);
    const button = flat(tree.root.findByType('Bouncy').props.style);
    // The button may get taller (minHeight), never shorter than the words: nothing is clipped.
    assert.equal('height' in button, false);
    assert.ok(flat(words.style).fontSize * 1.3 * 1.25 <= button.minHeight, 'the biggest words fit');
    assert.equal(flat(words.style).flexShrink, 1);
    await unmount(tree);
  }
});

test('PillButton small: 36 high, with extra touch room to make 44', async () => {
  const { Part } = loadPart('PillButton');
  let tree = await render(React.createElement(Part, { title: 'Add', onPress() {}, small: true }));
  const button = tree.root.findByType('Bouncy').props;
  assert.equal(flat(button.style).minHeight, 36);
  assert.equal(flat(button.style).minHeight + button.hitSlop.top + button.hitSlop.bottom, 44);
  await unmount(tree);
  tree = await render(React.createElement(Part, { title: 'Add', onPress() {} }));
  assert.equal(tree.root.findByType('Bouncy').props.hitSlop, undefined, 'the big one is big enough');
  await unmount(tree);
});

test('PillButton: disabled and loading cannot be pressed, and say so to a screen reader', async () => {
  const { Part } = loadPart('PillButton');
  let tree = await render(React.createElement(Part, { title: 'Next', onPress() {}, disabled: true }));
  let button = tree.root.findByType('Bouncy').props;
  assert.equal(button.disabled, true);
  assert.deepEqual({ ...button.accessibilityState }, { disabled: true, busy: false });
  assert.equal(flat(button.style).opacity, 0.5);
  assert.equal(textOf(tree.root.findByType('Text')), 'Next');
  await unmount(tree);

  // Loading: a spinner in the words' color takes the place of the words; the label still says what it is.
  tree = await render(React.createElement(Part, { title: 'Next', onPress() {}, loading: true, tone: 'pink', icon: 'add' }));
  button = tree.root.findByType('Bouncy').props;
  assert.equal(button.disabled, true);
  assert.deepEqual({ ...button.accessibilityState }, { disabled: true, busy: true });
  assert.equal(button.accessibilityLabel, 'Next');
  assert.equal(tree.root.findByType('ActivityIndicator').props.color, 'WHITE');
  assert.equal(tree.root.findAllByType('Text').length, 0);
  assert.equal(tree.root.findAllByType('Ionicons').length, 0);
  await unmount(tree);
});

test('PillButton: its own label, hint and style when a page gives them', async () => {
  const { Part } = loadPart('PillButton');
  const tree = await render(React.createElement(Part, { title: 'Add', onPress() {}, accessibilityLabel: 'Add @sam', accessibilityHint: 'Sends a friend request', style: { alignSelf: 'flex-start' } }));
  const button = tree.root.findByType('Bouncy').props;
  assert.equal(button.accessibilityLabel, 'Add @sam');
  assert.equal(button.accessibilityHint, 'Sends a friend request');
  assert.equal(flat(button.style).alignSelf, 'flex-start');
  await unmount(tree);
});

test('CircleButton: a round button with a label; pressing it gives a little tap and runs onPress', async () => {
  const { Part, haptics } = loadPart('CircleButton');
  let pressed = 0;
  const tree = await render(React.createElement(Part, { icon: 'settings-outline', label: 'Settings', onPress: () => { pressed++; } }));
  const button = tree.root.findByType('Bouncy');
  assert.equal(button.props.accessibilityRole, 'button');
  assert.equal(button.props.accessibilityLabel, 'Settings');
  const style = flat(button.props.style);
  assert.deepEqual([style.width, style.height, style.borderRadius], [40, 40, 20]);
  assert.equal(style.backgroundColor, 'CARD');
  const icon = tree.root.findByType('Ionicons').props;
  assert.equal(icon.name, 'settings-outline');
  assert.equal(icon.color, 'TEXT');
  // Nothing on its corner unless asked.
  assert.equal(tree.root.findAllByType('View').length, 0);
  assert.equal(tree.root.findAllByType('Text').length, 0);
  await act(() => button.props.onPress());
  assert.equal(pressed, 1);
  assert.equal(haptics.selection, 1);
  await unmount(tree);
});

test('CircleButton: the touch area is at least 44 at every size, without reaching into the button next to it', async () => {
  const { Part } = loadPart('CircleButton');
  for (const size of [28, 32, 36, 40, 44, 56]) {
    const tree = await render(React.createElement(Part, { icon: 'create-outline', label: 'Edit profile', onPress() {}, size }));
    const button = tree.root.findByType('Bouncy').props;
    assert.ok(size + 2 * button.hitSlop >= 44, `size ${size}`);
    assert.equal(flat(button.style).width, size);
    await unmount(tree);
  }
  // Two 40 buttons sit 8 apart in a header: each one's extra room is at most half of that gap.
  const tree = await render(React.createElement(Part, { icon: 'create-outline', label: 'Edit profile', onPress() {} }));
  assert.ok(tree.root.findByType('Bouncy').props.hitSlop <= 4);
  await unmount(tree);
});

test('CircleButton: soft, solid and pink', async () => {
  const { Part } = loadPart('CircleButton');
  for (const [tone, background, iconColor] of [[undefined, 'CARD', 'TEXT'], ['soft', 'CARD', 'TEXT'], ['solid', 'PILL_BG', 'PILL_TEXT'], ['pink', 'PINK', 'WHITE']]) {
    const tree = await render(React.createElement(Part, { icon: 'share-outline', label: 'Share', onPress() {}, tone }));
    assert.equal(flat(tree.root.findByType('Bouncy').props.style).backgroundColor, background, String(tone));
    assert.equal(tree.root.findByType('Ionicons').props.color, iconColor, String(tone));
    await unmount(tree);
  }
});

test('CircleButton: a small pink dot, or a small pink number (99+ above 99), hidden from screen readers', async () => {
  const { Part } = loadPart('CircleButton');
  const corner = (tree) => tree.root.findAllByType('View').map((node) => ({ style: flat(node.props.style), node }));

  let tree = await render(React.createElement(Part, { icon: 'notifications-outline', label: 'Inbox, 3 new', onPress() {}, dot: true }));
  let marks = corner(tree);
  assert.equal(marks.length, 1);
  assert.equal(marks[0].style.backgroundColor, 'PINK');
  assert.ok(marks[0].style.width <= 12 && marks[0].style.width === marks[0].style.height);
  assert.equal(marks[0].node.props.importantForAccessibility, 'no-hide-descendants');
  assert.equal(marks[0].node.props.accessibilityElementsHidden, true);
  assert.equal(tree.root.findAllByType('Text').length, 0);
  // What is new is said in the label, in words.
  assert.equal(tree.root.findByType('Bouncy').props.accessibilityLabel, 'Inbox, 3 new');
  await unmount(tree);

  for (const [count, shown] of [[1, '1'], [9, '9'], [42, '42'], [99, '99'], [100, '99+'], [2500, '99+']]) {
    tree = await render(React.createElement(Part, { icon: 'notifications-outline', label: 'Inbox', onPress() {}, count, dot: true }));
    marks = corner(tree);
    assert.equal(marks.length, 1, 'the number takes the dot\'s place');
    assert.equal(marks[0].style.backgroundColor, 'PINK');
    assert.equal(textOf(tree.root.findByType('Text')), shown);
    assert.equal(flat(tree.root.findByType('Text').props.style).color, 'WHITE');
    assert.ok(tree.root.findByType('Text').props.maxFontSizeMultiplier <= 1.2);
    assert.equal(marks[0].node.props.importantForAccessibility, 'no-hide-descendants');
    await unmount(tree);
  }

  // Nothing waiting: no dot, no number.
  for (const props of [{}, { dot: false }, { count: 0 }, { count: 0, dot: false }]) {
    tree = await render(React.createElement(Part, { icon: 'notifications-outline', label: 'Inbox', onPress() {}, ...props }));
    assert.equal(corner(tree).length, 0, JSON.stringify(props));
    await unmount(tree);
  }
});

test('CircleButton: disabled cannot be pressed and says so', async () => {
  const { Part } = loadPart('CircleButton');
  const tree = await render(React.createElement(Part, { icon: 'qr-code-outline', label: 'Scan a code', onPress() {}, disabled: true }));
  const button = tree.root.findByType('Bouncy').props;
  assert.equal(button.disabled, true);
  assert.deepEqual({ ...button.accessibilityState }, { disabled: true });
  assert.equal(flat(button.style).opacity, 0.5);
  await unmount(tree);
});

const headerMocks = (top = 0) => ({
  'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top, bottom: 0, left: 0, right: 0 }) },
  '@/components/Wordmark': { Wordmark: host('Wordmark') },
});

test('TabHeader: a big title on the left, marked as a heading, on one line', async () => {
  const { Part } = loadPart('TabHeader', headerMocks(47));
  const tree = await render(React.createElement(Part, { title: 'Chat' }));
  const title = tree.root.findByType('Text');
  assert.equal(textOf(title), 'Chat');
  assert.equal(title.props.accessibilityRole, 'header');
  assert.equal(title.props.numberOfLines, 1);
  assert.equal(title.props.maxFontSizeMultiplier, 1.2);
  assert.deepEqual([flat(title.props.style).fontSize, flat(title.props.style).fontWeight], [28, '900']);
  assert.equal(tree.root.findAllByType('Wordmark').length, 0);
  // Room for the phone's status bar, and the page's own background behind it.
  const bar = flat(tree.root.findAllByType('View')[0].props.style);
  assert.equal(bar.paddingTop, 47 + 8);
  assert.equal(bar.backgroundColor, 'PAGE');
  await unmount(tree);
});

test('TabHeader: the Peekaboo logo instead of a title (Home), read once as a heading', async () => {
  const { Part } = loadPart('TabHeader', headerMocks());
  const tree = await render(React.createElement(Part, { logo: true, title: 'ignored' }));
  assert.equal(tree.root.findAllByType('Text').length, 0);
  const logo = tree.root.findByType('Wordmark');
  assert.equal(logo.props.height, 26);
  const heading = tree.root.findAllByType('View').find((node) => node.props.accessibilityRole === 'header');
  assert.ok(heading, 'the logo is the page heading');
  assert.equal(heading.props.accessible, true);
  assert.equal(heading.props.accessibilityLabel, 'Peekaboo');
  await unmount(tree);
});

test('TabHeader: the buttons sit in a row on the right, 8 apart', async () => {
  const { Part } = loadPart('TabHeader', headerMocks());
  const buttons = React.createElement(React.Fragment, null,
    React.createElement('QaButton', { key: 'a', name: 'plans' }),
    React.createElement('QaButton', { key: 'b', name: 'down' }),
    React.createElement('QaButton', { key: 'c', name: 'bell' }));
  let tree = await render(React.createElement(Part, { logo: true, right: buttons }));
  assert.deepEqual(tree.root.findAllByType('QaButton').map((node) => node.props.name), ['plans', 'down', 'bell']);
  const row = flat(tree.root.findAllByType('QaButton')[0].parent.props.style);
  assert.equal(row.flexDirection, 'row');
  assert.equal(row.gap, 8);
  await unmount(tree);
  // No buttons: no empty box on the right.
  tree = await render(React.createElement(Part, { title: 'Friends' }));
  assert.equal(tree.root.findAllByType('View').length, 2);
  await unmount(tree);
});

test('TabHeader: the logo and three 40-wide buttons fit side by side on a 320-wide phone, and the left side gives way first', async () => {
  const { Part } = loadPart('TabHeader', headerMocks());
  const tree = await render(React.createElement(Part, { logo: true, right: React.createElement('QaButton') }));
  const views = tree.root.findAllByType('View').map((node) => flat(node.props.style));
  const bar = views[0];
  const row = views.find((style) => style.flexDirection === 'row' && style.minHeight === 40);
  const left = flat(tree.root.findByType('Wordmark').parent.parent.props.style);
  const right = flat(tree.root.findByType('QaButton').parent.props.style);
  // The logo's shape comes from the picture (1171 × 240), as in components/Wordmark.tsx.
  const logoWidth = Math.round(26 * (1171 / 240));
  const buttons = 3 * 40 + 2 * right.gap;
  const room = 320 - 2 * bar.paddingHorizontal - row.gap - buttons;
  assert.ok(logoWidth <= room, `logo ${logoWidth} wide, ${room} free`);
  // If there is ever less room (a fourth button, a long title), the left side shrinks; the buttons never do.
  assert.equal(left.flex, 1);
  assert.equal(left.minWidth, 0);
  assert.equal(right.flexShrink, 0);
  assert.equal(flat(tree.root.findByType('Wordmark').props.style).maxWidth, '100%');
  await unmount(tree);

  const titled = await render(React.createElement(Part, { title: 'A very long page title', right: React.createElement('QaButton') }));
  const title = titled.root.findByType('Text');
  assert.equal(flat(title.props.style).flex, 1);
  assert.equal(title.props.adjustsFontSizeToFit, true);
  await unmount(titled);
});

test('SectionLabel: a small grey heading in capitals, read in normal letters', async () => {
  const { Part } = loadPart('SectionLabel');
  const tree = await render(React.createElement(Part, { title: 'PEOPLE YOU MAY KNOW' }));
  const label = tree.root.findByType('Text');
  assert.equal(textOf(label), 'PEOPLE YOU MAY KNOW');
  assert.equal(label.props.accessibilityRole, 'header');
  assert.equal(label.props.accessibilityLabel, 'People you may know');
  const style = flat(label.props.style);
  assert.equal(style.textTransform, 'uppercase');
  assert.equal(style.color, 'MUTED');
  assert.ok(label.props.maxFontSizeMultiplier <= 1.3);
  // Long labels wrap; they are not cut to one line.
  assert.equal(label.props.numberOfLines, undefined);
  // No action given: nothing to tap.
  assert.equal(tree.root.findAllByType('Pressable').length, 0);
  await unmount(tree);
});

test('SectionLabel: the pink action on the right is a button with its own label', async () => {
  const { Part, haptics } = loadPart('SectionLabel');
  let pressed = 0;
  let tree = await render(React.createElement(Part, { title: 'Groups', action: { label: '+ New', onPress: () => { pressed++; }, accessibilityLabel: 'New group' } }));
  // Written in small letters by the page: still shown in capitals, still read normally.
  assert.equal(flat(tree.root.findAllByType('Text')[0].props.style).textTransform, 'uppercase');
  assert.equal(tree.root.findAllByType('Text')[0].props.accessibilityLabel, 'Groups');
  const action = tree.root.findByType('Pressable');
  assert.equal(action.props.accessibilityRole, 'button');
  assert.equal(action.props.accessibilityLabel, 'New group');
  assert.equal(textOf(action), '+ New');
  assert.equal(flat(action.findByType('Text').props.style).color, 'PINK');
  // Big enough for a finger: its own height plus the extra touch room.
  assert.ok(flat(action.props.style({ pressed: false })).minHeight + 2 * action.props.hitSlop >= 44);
  await act(() => action.props.onPress());
  assert.equal(pressed, 1);
  assert.equal(haptics.selection, 1);
  await unmount(tree);

  // Without its own label, the words on it are the label.
  tree = await render(React.createElement(Part, { title: 'CHATS', action: { label: 'See all', onPress() {} } }));
  assert.equal(tree.root.findByType('Pressable').props.accessibilityLabel, 'See all');
  await unmount(tree);
});

test('SearchPill: a labelled search box that reports what is typed', async () => {
  const { Part } = loadPart('SearchPill');
  const typed = [];
  let submitted = 0;
  const tree = await render(React.createElement(Part, { value: '', onChangeText: (text) => typed.push(text), placeholder: 'Search chats', label: 'Search chats and friends', onSubmitEditing: () => { submitted++; } }));
  const input = tree.root.findByType('TextInput');
  assert.equal(input.props.accessibilityLabel, 'Search chats and friends');
  assert.equal(input.props.placeholder, 'Search chats');
  assert.equal(input.props.value, '');
  assert.equal(input.props.autoFocus, false);
  assert.equal(input.props.autoCapitalize, 'none');
  assert.equal(input.props.autoCorrect, false);
  assert.equal(input.props.returnKeyType, 'search');
  assert.ok(input.props.maxFontSizeMultiplier <= 1.3);
  await act(() => input.props.onChangeText('li'));
  assert.deepEqual(typed, ['li']);
  await act(() => input.props.onSubmitEditing());
  assert.equal(submitted, 1);
  // The magnifying glass, and a box at least 44 high in the card color.
  assert.equal(tree.root.findAllByType('Ionicons').map((node) => node.props.name).join(), 'search');
  // The glass is only decoration: hidden from screen readers on iPhone and on Android. (An icon is a piece of
  // text, and it is not inside a button here – so a screen reader would stop on it and have nothing to say.)
  const glass = tree.root.findByType('Ionicons');
  assert.equal(glass.props.accessibilityElementsHidden, true);
  assert.equal(glass.props.importantForAccessibility, 'no');
  assert.equal('accessibilityLabel' in glass.props, false);
  const box = flat(tree.root.findByType('View').props.style);
  assert.equal(box.minHeight, 44);
  assert.equal(box.backgroundColor, 'CARD');
  assert.equal(box.borderRadius, 999);
  assert.equal('height' in box, false, 'it can grow with big text');
  // Nothing typed: no ✕.
  assert.equal(tree.root.findAllByType('Pressable').length, 0);
  await unmount(tree);
});

test('SearchPill: the ✕ shows once something is typed, is called "Clear search" and empties the box', async () => {
  const { Part } = loadPart('SearchPill');
  const typed = [];
  const tree = await render(React.createElement(Part, { value: 'lily', onChangeText: (text) => typed.push(text), placeholder: 'Add or search friends', label: 'Search friends', autoFocus: true }));
  assert.equal(tree.root.findByType('TextInput').props.value, 'lily');
  assert.equal(tree.root.findByType('TextInput').props.autoFocus, true);
  const clear = tree.root.findByType('Pressable');
  assert.equal(clear.props.accessibilityRole, 'button');
  assert.equal(clear.props.accessibilityLabel, 'Clear search');
  // The ✕ is small (18): the touch room around it makes 44.
  assert.ok(clear.findByType('Ionicons').props.size + 2 * clear.props.hitSlop >= 44);
  // The ✕ picture sits inside its button, which has the name – only the magnifying glass has to be hidden.
  const hiddenIcons = tree.root.findAllByType('Ionicons').filter((node) => node.props.accessibilityElementsHidden);
  assert.deepEqual(hiddenIcons.map((node) => node.props.name), ['search']);
  await act(() => clear.props.onPress());
  assert.deepEqual(typed, ['']);
  await unmount(tree);
});

test('SearchPill: inputRef (or ref) reaches the text box, so another button can put the cursor in it', async () => {
  const { Part } = loadPart('SearchPill');
  let focused = 0;
  const options = { createNodeMock: (element) => (element.type === 'TextInput' ? { isTheTextBox: true, focus() { focused++; } } : null) };
  for (const name of ['inputRef', 'ref']) {
    const box = React.createRef();
    const tree = await render(React.createElement(Part, { value: '', onChangeText() {}, placeholder: 'Search chats', label: 'Search chats', [name]: box }), options);
    assert.equal(box.current?.isTheTextBox, true, name);
    box.current.focus();
    await unmount(tree);
  }
  assert.equal(focused, 2);
});
