const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, loadPure, act, textOf, unmount, host, readSource } = require('./harness.cjs');

// 💌 "Invite your friends to peek" (7 Dec 2026): src/app/(app)/invite-friends.tsx, your invite card
// (src/components/InviteCard.tsx) and the code on it (src/components/QrCode.tsx).
// The screen is the second step for a new account (?first=1: "Skip" and "Done" go Home), and "Share profile"
// on your own profile opens it too (then it has a back button).
// The screen, the card and the code are the real files, with the real code maker (src/lib/qr.ts) and the real
// words inside the code (src/lib/profileCode.ts). The phone and the five share buttons' work are stand-ins.

const LINK = 'https://apps.apple.com/app/id6829561855';
const RAY = { id: 'ray', username: 'coolname', display_name: 'Ray' };
const flush = () => act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
const flat = (style) => [style].flat(Infinity).reduce((all, part) => ({ ...all, ...(part || {}) }), {});
const plain = (value) => JSON.parse(JSON.stringify(value));
// Theme colors by name ("card", "white"…) and the real sizes.
const theme = {
  colors: new Proxy({}, { get: (_target, name) => String(name) }),
  font: { title: { fontSize: 28 }, body: { fontSize: 16 }, small: { fontSize: 13 } },
  gradients: { brand: ['BRAND-1', 'BRAND-2'] },
  radius: { sm: 10, md: 16, lg: 24, pill: 999 },
  space: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
};
const qrcode = require('qrcode-generator');
const qrLib = loadPure('src/lib/qr.ts', { 'qrcode-generator': qrcode });
const profileCode = loadPure('src/lib/profileCode.ts');

// The phone: how wide it is and how many screen dots make one point.
function phone({ width = 320, height = 568, pixelRatio = 2 } = {}) {
  return {
    'react-native': {
      ...Object.fromEntries(['View', 'Text', 'ScrollView', 'Pressable'].map((name) => [name, host(name)])),
      StyleSheet: { create: (value) => value },
      useWindowDimensions: () => ({ width, height }),
      PixelRatio: { get: () => pixelRatio },
    },
    'expo-image': { Image: host('Image') },
    'expo-linear-gradient': { LinearGradient: host('LinearGradient') },
    '../../assets/images/logo-eyes.png': 'the-peekaboo-eyes.png',
    '@/theme': theme,
  };
}
function loadCode(options) {
  return loadScreen('src/components/QrCode.tsx', { ...phone(options), '@/lib/qr': qrLib });
}
function loadCard(options) {
  const code = loadCode(options);
  const card = loadScreen('src/components/InviteCard.tsx', { ...phone(options), '@/components/QrCode': code.exports, '@/lib/profileCode': profileCode });
  return { code, card };
}

// The invite screen. `outcomes`: what each share button's work answers (the default: it worked).
function loadInvite({ first, canGoBack = true, profile = RAY, outcomes = {}, insets = { top: 0, bottom: 0 }, ...options } = {}) {
  const calls = { routes: [], shares: [] };
  const world = { hold: null };
  const { code, card } = loadCard(options);
  const shareWith = (name, answer, note) => async (username, onCopied) => {
    calls.shares.push([name, username]);
    if (world.hold) await world.hold;
    if (note && (outcomes[name] ?? answer) !== 'shared') onCopied?.();
    return outcomes[name] ?? answer;
  };
  const screen = loadScreen('src/app/(app)/invite-friends.tsx', {
    ...phone(options),
    'expo-router': {
      router: {
        ...Object.fromEntries(['push', 'back', 'replace', 'dismissTo'].map((name) => [name, (...args) => calls.routes.push([name, ...args])])),
        canGoBack: () => canGoBack,
      },
      useLocalSearchParams: () => (first ? { first } : {}),
    },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ left: 0, right: 0, ...insets }) },
    '@/components/InviteCard': card.exports,
    '@/components/InviteRewardCard': { InviteRewardCard: host('InviteRewardCard') },
    '@/lib/auth': { useMe: () => ({ userId: profile?.id ?? 'ray', profile }) },
    '@/lib/inviteApps': {
      copyInviteLink: shareWith('copy', 'copied'),
      inviteByInstagram: shareWith('instagram', 'opened', true),
      inviteByWhatsApp: shareWith('whatsapp', 'opened'),
      inviteBySnapchat: shareWith('snapchat', 'opened', true),
      inviteByMessages: shareWith('messages', 'opened'),
    },
  });
  return { screen, code, card, calls, world };
}

async function open(setup) {
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(setup.screen.Component)); });
  const all = (type) => tree.root.findAllByType(type);
  return {
    tree,
    all,
    pill: (title) => all('PillButton').find((node) => node.props.title === title),
    texts: () => all('Text').map(textOf),
    // The five round share buttons, left to right.
    apps: () => all('Pressable').map((node) => ({
      node,
      says: node.props.accessibilityLabel,
      label: textOf(node.findByType('Text')),
      icon: node.findByType('Ionicons').props.name,
      round: flat(node.findAllByType('View')[0].props.style),
    })),
    tap: async (label) => {
      await act(async () => { all('Pressable').find((node) => textOf(node.findByType('Text')) === label).props.onPress(); });
      await flush();
    },
    toasts: () => setup.screen.calls.toasts.map(([words]) => words),
    close: () => unmount(tree),
  };
}

// ---------------------------------------------------------------------------
// 1. The screen
// ---------------------------------------------------------------------------

test('the words on the screen: the title, the line under it, your card, Scan a code and five ways to share', async () => {
  const setup = loadInvite();
  const view = await open(setup);
  try {
    const title = view.all('Text').find((node) => textOf(node) === 'Invite your friends to peek');
    assert.equal(title.props.accessibilityRole, 'header');
    assert.ok(view.texts().includes('Peekaboo is better with your close friends'));

    // Your card: your name and your username (the card makes the code from the username).
    const card = view.tree.root.findByType(setup.card.exports.InviteCard);
    assert.deepEqual(plain(card.props), { name: 'Ray', username: 'coolname' });

    // "Scan a code": a quiet pill with the scan icon → the scanner.
    const scan = view.pill('Scan a code');
    assert.equal(scan.props.tone, 'soft');
    assert.equal(scan.props.icon, 'scan');
    await act(() => scan.props.onPress());
    assert.deepEqual(plain(setup.calls.routes), [['push', '/scan']]);

    // Five round buttons, each with its name under it and a full sentence for screen readers.
    assert.deepEqual(view.apps().map((app) => [app.label, app.says, app.icon]), [
      ['Copy link', 'Copy my invite link', 'link'],
      ['Instagram', 'Share on Instagram', 'logo-instagram'],
      ['WhatsApp', 'Share on WhatsApp', 'logo-whatsapp'],
      ['Snapchat', 'Share on Snapchat', 'logo-snapchat'],
      ['Messages', 'Share in Messages', 'chatbubble'],
    ]);
    for (const app of view.apps()) assert.equal(app.node.props.accessibilityRole, 'button');

    // The whole screen scrolls, so nothing is cut off on a small phone or with big text.
    assert.equal(flat(view.all('ScrollView')[0].props.contentContainerStyle).flexGrow, 1);
    for (const node of view.all('Text')) assert.ok(node.props.maxFontSizeMultiplier <= 1.5, textOf(node));
    assert.doesNotMatch(view.texts().join(' '), /contacts|phone number|unblur/i);
  } finally { await view.close(); }
});

test('the name on the card: your display name, or your username when you have none', async () => {
  const setup = loadInvite({ profile: { id: 'sam', username: 'sam_1', display_name: '' } });
  const view = await open(setup);
  try {
    assert.deepEqual(plain(view.tree.root.findByType(setup.card.exports.InviteCard).props), { name: 'sam_1', username: 'sam_1' });
  } finally { await view.close(); }
});

test('the five share buttons always fit side by side – also on a 320-wide phone – and stay big enough to tap', async () => {
  for (const [width, wanted] of [[320, 54], [360, 56], [430, 56]]) {
    const setup = loadInvite({ width });
    const view = await open(setup);
    try {
      const apps = view.apps();
      const row = flat(apps[0].node.parent.parent.props.style);
      const sizes = apps.map((app) => app.round.width);
      assert.deepEqual(sizes, Array(5).fill(wanted), `${width} wide`);
      assert.ok(sizes.reduce((sum, size) => sum + size, 0) + row.gap * 4 <= width - 16 * 2, `${width} wide`);
      for (const app of apps) {
        assert.ok(app.round.width >= 44 && app.round.height === app.round.width, 'a round button of at least 44');
        assert.equal(app.round.borderRadius, app.round.width / 2);
        // The name under it stays on one line and shrinks before it would be cut off.
        const label = app.node.findByType('Text').props;
        assert.equal(label.numberOfLines, 1);
        assert.equal(label.adjustsFontSizeToFit, true);
        assert.ok(label.maxFontSizeMultiplier <= 1.2);
      }
    } finally { await view.close(); }
  }
});

test('"Copy link" uses the theme\'s card color; the four apps keep their own colors in every theme', async () => {
  const setup = loadInvite();
  const view = await open(setup);
  try {
    const colors = view.apps().map((app) => app.round.backgroundColor);
    assert.equal(colors[0], 'card');
    for (const color of colors.slice(1)) assert.match(color, /^#[0-9A-F]{6}$/);
    assert.equal(new Set(colors).size, 5, 'five different colors');
  } finally { await view.close(); }
});

test('sign-up step (first=1): "Skip" at the top right and "Done" at the bottom both go back Home; no back button', async () => {
  for (const title of ['Skip', 'Done']) {
    const setup = loadInvite({ first: '1' });
    const view = await open(setup);
    try {
      assert.deepEqual(view.all('PillButton').map((node) => node.props.title), ['Skip', 'Scan a code', 'Done']);
      assert.equal(view.all('CircleButton').length, 0);
      const skip = view.pill('Skip').props;
      assert.equal(skip.tone, 'soft');
      assert.equal(skip.small, true);
      // "Done" is the main button.
      assert.equal(view.pill('Done').props.tone, undefined);

      await act(() => view.pill(title).props.onPress());
      assert.deepEqual(plain(setup.calls.routes), [['back']], title);
    } finally { await view.close(); }

    // Nothing to go back to (the app was opened straight on this screen): Home takes its place.
    const alone = loadInvite({ first: '1', canGoBack: false });
    const lonely = await open(alone);
    try {
      await act(() => lonely.pill(title).props.onPress());
      assert.deepEqual(plain(alone.calls.routes), [['replace', '/']], title);
    } finally { await lonely.close(); }
  }
});

test('opened from your profile (no first=1): a back button, and no "Skip" or "Done"', async () => {
  const setup = loadInvite();
  const view = await open(setup);
  try {
    assert.deepEqual(view.all('PillButton').map((node) => node.props.title), ['Scan a code']);
    const back = view.tree.root.findByType('CircleButton').props;
    assert.equal(back.icon, 'chevron-back');
    assert.equal(back.label, 'Go back');
    await act(() => back.onPress());
    assert.deepEqual(plain(setup.calls.routes), [['back']]);
  } finally { await view.close(); }

  // "first" must be exactly 1.
  for (const first of ['0', 'yes', 'true']) {
    const other = loadInvite({ first });
    const shown = await open(other);
    try {
      assert.equal(shown.pill('Skip'), undefined, first);
      assert.equal(shown.pill('Done'), undefined, first);
    } finally { await shown.close(); }
  }
});

test('Copy link: your invite words are copied and the screen says "Copied"', async () => {
  const setup = loadInvite();
  const view = await open(setup);
  try {
    await view.tap('Copy link');
    assert.deepEqual(setup.calls.shares, [['copy', 'coolname']]);
    assert.deepEqual(view.toasts(), ['Copied']);
  } finally { await view.close(); }

  // A phone that can't copy in one tap showed its share sheet instead: the screen does not say "Copied".
  for (const outcome of ['shared', 'nothing']) {
    const other = loadInvite({ outcomes: { copy: outcome } });
    const shown = await open(other);
    try {
      await shown.tap('Copy link');
      assert.deepEqual(shown.toasts(), [], outcome);
    } finally { await shown.close(); }
  }
});

test('Instagram and Snapchat: the words are copied, the screen says where to paste them, then the app opens', async () => {
  const setup = loadInvite();
  const view = await open(setup);
  try {
    await view.tap('Instagram');
    assert.deepEqual(setup.calls.shares, [['instagram', 'coolname']]);
    assert.deepEqual(view.toasts(), ['Copied. Paste it in Instagram.']);
    await view.tap('Snapchat');
    assert.deepEqual(setup.calls.shares.at(-1), ['snapchat', 'coolname']);
    assert.deepEqual(view.toasts(), ['Copied. Paste it in Instagram.', 'Copied. Paste it in Snapchat.']);
  } finally { await view.close(); }

  // Nothing was copied (the share sheet showed instead): no "Copied".
  const other = loadInvite({ outcomes: { instagram: 'shared', snapchat: 'shared' } });
  const shown = await open(other);
  try {
    await shown.tap('Instagram');
    await shown.tap('Snapchat');
    assert.deepEqual(shown.toasts(), []);
  } finally { await shown.close(); }
});

test('WhatsApp and Messages open with your invite words; the screen itself says nothing', async () => {
  const setup = loadInvite();
  const view = await open(setup);
  try {
    await view.tap('WhatsApp');
    await view.tap('Messages');
    assert.deepEqual(setup.calls.shares, [['whatsapp', 'coolname'], ['messages', 'coolname']]);
    assert.deepEqual(view.toasts(), []);
  } finally { await view.close(); }
});

test('one share at a time: a second tap while an app is still opening does nothing', async () => {
  const setup = loadInvite();
  const view = await open(setup);
  try {
    let letGo;
    setup.world.hold = new Promise((resolve) => { letGo = resolve; });
    await view.tap('WhatsApp');
    await view.tap('Messages');
    await view.tap('Copy link');
    assert.deepEqual(setup.calls.shares, [['whatsapp', 'coolname']]);
    // Once the first one is done, the buttons work again.
    setup.world.hold = null;
    await act(() => letGo());
    await flush();
    await view.tap('Messages');
    assert.deepEqual(setup.calls.shares, [['whatsapp', 'coolname'], ['messages', 'coolname']]);
  } finally { await view.close(); }
});

test('your profile is still loading: no empty card, and the share buttons still work', async () => {
  const setup = loadInvite({ profile: null });
  const view = await open(setup);
  try {
    assert.equal(view.all(setup.code.exports.QrCode).length, 0);
    assert.equal(view.tree.root.findByType(setup.card.exports.InviteCard).children.length, 0, 'the card draws nothing');
    await view.tap('Copy link');
    assert.deepEqual(setup.calls.shares, [['copy', undefined]]);
  } finally { await view.close(); }
});

// ---------------------------------------------------------------------------
// 2. The invite card
// ---------------------------------------------------------------------------

async function drawCard(props, options) {
  const { code, card } = loadCard(options);
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(card.exports.InviteCard, props)); });
  return { tree, code, card };
}

test('the card: your name, your @username and your code – white with dark words, a little tilted', async () => {
  const { tree, code } = await drawCard({ name: 'Ray', username: 'coolname' });
  try {
    assert.deepEqual(tree.root.findAllByType('Text').map(textOf), ['Ray', '@coolname']);
    const box = tree.root.findAllByType('View')[1].props;
    const style = flat(box.style);
    // White with black words in EVERY theme (these two never change with the theme): the code must be dark on white.
    assert.equal(style.backgroundColor, 'white');
    for (const node of tree.root.findAllByType('Text')) assert.equal(flat(node.props.style).color, 'black');
    assert.deepEqual(plain(style.transform), [{ rotate: '-4deg' }]);

    // The code holds the App Store link with the username after "#@".
    const qr = tree.root.findByType(code.exports.QrCode).props;
    assert.equal(qr.text, `${LINK}#@coolname`);
    assert.equal(profileCode.usernameFromCode(qr.text), 'coolname');

    // Names stay on one line: they shrink before they would be cut off, and big text only grows them a little.
    for (const node of tree.root.findAllByType('Text')) {
      assert.equal(node.props.numberOfLines, 1);
      assert.equal(node.props.adjustsFontSizeToFit, true);
      assert.ok(node.props.maxFontSizeMultiplier <= 1.3);
    }
  } finally { await unmount(tree); }
});

test('the card fits every phone: the code is 200 at most and smaller on a narrow phone, with room for the tilt', async () => {
  for (const [width, wanted] of [[320, 170], [360, 200], [390, 200], [430, 200], [280, 130]]) {
    const { tree, code } = await drawCard({ name: 'Ray', username: 'coolname' }, { width });
    try {
      const size = tree.root.findByType(code.exports.QrCode).props.size;
      assert.equal(size, wanted, `${width} wide`);
      // The card (the code plus its padding) and the corners the tilt pushes out stay inside the screen's margins.
      const card = flat(tree.root.findAllByType('View')[1].props.style);
      assert.equal(card.width, size + 24 * 2);
      const tall = card.width + 90; // name, username and padding above the code
      const tilted = card.width * Math.cos((4 * Math.PI) / 180) + tall * Math.sin((4 * Math.PI) / 180);
      assert.ok(tilted <= width - 16 * 2, `${width} wide: the tilted card is ${Math.round(tilted)} wide`);
    } finally { await unmount(tree); }
  }
});

test('the card tidies the username, and shows no code when there is no username to put in it', async () => {
  const tidy = await drawCard({ name: '  Ray  ', username: ' @CoolName ' });
  try {
    assert.deepEqual(tidy.tree.root.findAllByType('Text').map(textOf), ['Ray', '@CoolName']);
    assert.equal(tidy.tree.root.findByType(tidy.code.exports.QrCode).props.text, `${LINK}#@coolname`);
  } finally { await unmount(tidy.tree); }

  const nameOnly = await drawCard({ name: 'Ray', username: null });
  try {
    assert.deepEqual(nameOnly.tree.root.findAllByType('Text').map(textOf), ['Ray']);
    assert.equal(nameOnly.tree.root.findAllByType(nameOnly.code.exports.QrCode).length, 0);
  } finally { await unmount(nameOnly.tree); }

  for (const props of [{}, { name: null, username: null }, { name: '   ', username: '' }]) {
    const empty = await drawCard(props);
    try {
      assert.equal(empty.tree.toJSON(), null, JSON.stringify(props));
    } finally { await unmount(empty.tree); }
  }
});

// ---------------------------------------------------------------------------
// 3. The code itself
// ---------------------------------------------------------------------------

const ALICE_CODE = `${LINK}#@alice`;
async function drawCode(props, options) {
  const code = loadCode(options);
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(code.exports.QrCode, props)); });
  const [box, inner] = tree.root.findAllByType('View');
  // Everything drawn right inside the code (looking through the stand-in wrappers).
  const parts = inner.children.map((child) => { let at = child; while (typeof at.type !== 'string') at = at.children[0]; return at; });
  const dots = parts.filter((part) => part.type === 'View' && part.children.length === 0);
  const eyes = parts.filter((part) => part.type === 'View' && part.children.length === 2);
  const logo = parts.filter((part) => part.type === 'LinearGradient');
  return { tree, box, inner, dots, eyes, logo };
}

test('the code: one picture for a screen reader ("Your Peekaboo code"), the dots inside are not read out', async () => {
  const { tree, box, inner } = await drawCode({ text: ALICE_CODE, size: 200 });
  try {
    assert.equal(box.props.accessible, true);
    assert.equal(box.props.accessibilityRole, 'image');
    assert.equal(box.props.accessibilityLabel, 'Your Peekaboo code');
    assert.equal(inner.props.accessibilityElementsHidden, true);
    assert.equal(inner.props.importantForAccessibility, 'no-hide-descendants');
  } finally { await unmount(tree); }

  const named = await drawCode({ text: ALICE_CODE, size: 200, label: "Sam's Peekaboo code" });
  try {
    assert.equal(named.box.props.accessibilityLabel, "Sam's Peekaboo code");
  } finally { await unmount(named.tree); }
});

test('the code is always dark dots on white – the same in every theme – with a white border of 2 squares or more', async () => {
  for (const size of [130, 170, 200]) {
    for (const pixelRatio of [2, 3]) {
      const { tree, box, inner, dots } = await drawCode({ text: ALICE_CODE, size }, { pixelRatio });
      try {
        const drawing = qrLib.qrDrawing(qrLib.qrMatrix(ALICE_CODE), size, { pixelRatio });
        const label = `${size} wide at ${pixelRatio}x`;
        // Fixed colours (not the theme's): white box, near-black dots.
        assert.equal(flat(box.props.style).backgroundColor, '#FFFFFF', label);
        assert.deepEqual([flat(box.props.style).width, flat(box.props.style).height], [size, size], label);
        for (const dot of dots) assert.equal(flat(dot.props.style).backgroundColor, '#111118', label);

        // The quiet white border all around.
        const place = flat(inner.props.style);
        assert.ok(place.left >= drawing.cell * 2 - 1e-9 && place.top === place.left, label);
        assert.ok(Math.abs(place.left * 2 + place.width - size) < 1e-6, label);

        // One round dot for every dark square outside the three corner eyes and the logo.
        assert.equal(dots.length, drawing.dots.length, label);
        assert.ok(dots.length > 300, label);
        const wide = drawing.cell * qrLib.QR_DOT;
        dots.forEach((dot, index) => {
          const style = flat(dot.props.style);
          const [row, col] = drawing.dots[index];
          assert.ok(Math.abs(style.width - wide) < 1e-9 && style.height === style.width, label);
          assert.equal(style.borderRadius, style.width / 2, 'a full circle');
          // Each dot sits in the middle of its own square.
          assert.ok(Math.abs(style.left + style.width / 2 - (col + 0.5) * drawing.cell) < 1e-9, label);
          assert.ok(Math.abs(style.top + style.height / 2 - (row + 0.5) * drawing.cell) < 1e-9, label);
        });
        // Dots as wide as their square or a touch wider (neighbours join up – that is what cameras read best).
        assert.ok(wide >= drawing.cell && wide <= drawing.cell * 1.25, label);
      } finally { await unmount(tree); }
    }
  }
});

test('the three corner eyes are solid rounded squares: a thick ring with a rounded square inside', async () => {
  const { tree, eyes } = await drawCode({ text: ALICE_CODE, size: 200 }, { pixelRatio: 2 });
  try {
    const drawing = qrLib.qrDrawing(qrLib.qrMatrix(ALICE_CODE), 200, { pixelRatio: 2 });
    const { cell, count } = drawing;
    assert.equal(eyes.length, 3);
    assert.deepEqual(eyes.map((eye) => [flat(eye.props.style).top / cell, flat(eye.props.style).left / cell]), [[0, 0], [0, count - 7], [count - 7, 0]]);
    for (const eye of eyes) {
      assert.deepEqual([flat(eye.props.style).width, flat(eye.props.style).height], [7 * cell, 7 * cell]);
      const [ring, middle] = eye.findAllByType('View').slice(1).map((part) => flat(part.props.style));
      // The ring: one square thick, dark, with round corners.
      assert.equal(ring.borderWidth, cell);
      assert.equal(ring.borderColor, '#111118');
      assert.ok(ring.borderRadius > 0);
      // The middle: 3 × 3 squares, dark, rounded, with one light square between it and the ring.
      assert.deepEqual([middle.top, middle.left, middle.width, middle.height], [2 * cell, 2 * cell, 3 * cell, 3 * cell]);
      assert.equal(middle.backgroundColor, '#111118');
      assert.ok(middle.borderRadius > 0 && middle.borderRadius < 1.5 * cell);
    }
  } finally { await unmount(tree); }
});

test('the Peekaboo eyes sit in the middle on the brand colors, and cover at most 26% of the width', async () => {
  for (const [text, size] of [[ALICE_CODE, 200], [ALICE_CODE, 170], [`${LINK}#@a_very_long_username_30_chars.`, 170], [`${LINK}#@a`, 130]]) {
    const { tree, inner, logo } = await drawCode({ text, size }, { pixelRatio: 3 });
    try {
      assert.equal(logo.length, 1);
      const tile = flat(logo[0].props.style);
      assert.deepEqual(plain(logo[0].props.colors), ['BRAND-1', 'BRAND-2']);
      assert.ok(tile.width / size <= 0.26, `${size}: the tile is ${Math.round((tile.width / size) * 100)}%`);
      assert.ok(tile.width / size >= 0.15, 'big enough to see the eyes');
      assert.equal(tile.width, tile.height);
      // Exactly in the middle of the code.
      const code = flat(inner.props.style);
      assert.ok(Math.abs(tile.left + tile.width / 2 - code.width / 2) < 1e-6);
      assert.ok(Math.abs(tile.top + tile.height / 2 - code.height / 2) < 1e-6);
      // The picture is the Peekaboo eyes, kept whole inside the tile.
      const picture = logo[0].findByType('Image').props;
      assert.equal(picture.source, 'the-peekaboo-eyes.png');
      assert.equal(picture.contentFit, 'contain');
      assert.ok(flat(picture.style).width < tile.width);
    } finally { await unmount(tree); }
  }
});

test('no dot is drawn under the logo or inside a corner eye; without the logo the middle is dots again', async () => {
  const withLogo = await drawCode({ text: ALICE_CODE, size: 200 });
  const without = await drawCode({ text: ALICE_CODE, size: 200, logo: false });
  try {
    assert.equal(without.logo.length, 0);
    assert.ok(without.dots.length > withLogo.dots.length);
    const drawing = qrLib.qrDrawing(qrLib.qrMatrix(ALICE_CODE), 200, { pixelRatio: 2 });
    const tile = flat(withLogo.logo[0].props.style);
    for (const dot of withLogo.dots) {
      const style = flat(dot.props.style);
      const [x, y] = [style.left + style.width / 2, style.top + style.height / 2];
      const underLogo = x > tile.left && x < tile.left + tile.width && y > tile.top && y < tile.top + tile.height;
      assert.equal(underLogo, false);
      const [col, row] = [x / drawing.cell, y / drawing.cell];
      const inEye = (row < 7 && col < 7) || (row < 7 && col > drawing.count - 7) || (row > drawing.count - 7 && col < 7);
      assert.equal(inEye, false);
    }
  } finally { await unmount(withLogo.tree); await unmount(without.tree); }
});

test('the code is built once: drawing the card again does not make the dots again', async () => {
  const code = loadCode();
  let tree;
  const element = () => React.createElement(code.exports.QrCode, { text: ALICE_CODE, size: 200 });
  await act(async () => { tree = renderer.create(element()); });
  try {
    const before = tree.root.findAllByType('View')[1].props.children;
    await act(async () => { tree.update(element()); });
    assert.equal(tree.root.findAllByType('View')[1].props.children[0], before[0], 'the very same dots');
    // Another username is another code.
    await act(async () => { tree.update(React.createElement(code.exports.QrCode, { text: `${LINK}#@bob`, size: 200 })); });
    assert.notEqual(tree.root.findAllByType('View')[1].props.children[0], before[0]);
  } finally { await unmount(tree); }
});

test('a text that cannot be made into a code draws an empty white box instead of crashing', async () => {
  const { tree, box, dots, eyes, logo } = await drawCode({ text: 'x'.repeat(5000), size: 200 });
  try {
    assert.equal(flat(box.props.style).backgroundColor, '#FFFFFF');
    assert.deepEqual([dots.length, eyes.length, logo.length], [0, 0, 0]);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// 4. Rules these files must keep
// ---------------------------------------------------------------------------

test('the code is drawn with plain boxes only (no drawing library), so it works in every app build', () => {
  const source = readSource('src/components/QrCode.tsx');
  assert.doesNotMatch(source, /react-native-svg|react-native-skia|@shopify/);
  // The only fixed colours: the dark and the white of the code.
  assert.deepEqual([...source.matchAll(/#[0-9a-fA-F]{6}\b/g)].map(([color]) => color), ['#111118', '#FFFFFF']);
  // The card has no fixed colours at all.
  assert.doesNotMatch(readSource('src/components/InviteCard.tsx'), /#[0-9a-fA-F]{3,8}\b/);
  // The code maker is plain JavaScript, pinned to one exact version.
  const pack = JSON.parse(readSource('package.json'));
  assert.equal(pack.dependencies['qrcode-generator'], '1.4.4');
});

test('the three new screens are registered: the two sign-up steps plain, the scanner sliding up from the bottom', () => {
  const layout = readSource('src/app/(app)/_layout.tsx');
  assert.match(layout, /<Stack\.Screen name="onboarding\/friends" \/>/);
  assert.match(layout, /<Stack\.Screen name="invite-friends" \/>/);
  assert.match(layout, /<Stack\.Screen name="scan" options=\{\{ animation: 'slide_from_bottom' \}\} \/>/);
});
