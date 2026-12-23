const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { React, renderer, loadScreen, loadPure, act, unmount, host } = require('./harness.cjs');

// 📷 Can a camera really read the code on your invite card? (8 Dec 2026)
// The real code (src/components/QrCode.tsx, with the real src/lib/qr.ts and src/lib/profileCode.ts) is drawn
// here box by box, exactly where the component puts each dot, corner eye and the logo tile, into a picture.
// Then a real QR reader reads that picture: ZXing, the same reader expo-camera uses for scanning on the web
// (the package zxing-wasm comes with expo-camera). The username that comes out must be the one that went in.
// The other tests (invite-friends.test.cjs, tests/unit/qr.test.mjs) check the shape; this one checks it reads.
//
// What this cannot tell: how a real phone camera does in poor light, at an angle or with glare. That still needs
// a try on a real phone.

// ZXing's reader, from its own folder (no internet needed).
function qrReader() {
  let reader;
  let wasm;
  try {
    reader = require(require.resolve('zxing-wasm/reader'));
    wasm = require.resolve('zxing-wasm/reader/zxing_reader.wasm');
  } catch {
    throw new Error('The QR reader (zxing-wasm) is missing. It comes with expo-camera: run npm install.');
  }
  reader.prepareZXingModule({ overrides: { wasmBinary: fs.readFileSync(wasm) } });
  return async (picture) => {
    const found = await reader.readBarcodes(picture, { formats: ['QRCode'], tryHarder: true });
    return found.map((code) => code.text);
  };
}
const read = qrReader();

const qrcode = require('qrcode-generator');
const qrLib = loadPure('src/lib/qr.ts', { 'qrcode-generator': qrcode });
const profileCode = loadPure('src/lib/profileCode.ts');
const flat = (style) => [style].flat(Infinity).reduce((all, part) => ({ ...all, ...(part || {}) }), {});

// Blends behind the logo: the logo's own pink → purple (src/theme.ts, gradients.logo), and – to be sure a code
// still reads on lighter blends – two of the Peekaboo+ blends: gold is the lightest, midnight a light blue.
const BLENDS = {
  pinkPurple: ['#FF4F9A', '#9B5CFF'],
  gold: ['#FFF0B8', '#E9B44C', '#A8741A'],
  midnight: ['#9BE7FF', '#38B6FF', '#7B5CFF'],
};
// The Peekaboo eyes picture is painted as one solid dark block: the hardest case for a reader.
const PICTURE = '#1E1636';

// The real code on a phone with `pixelRatio` screen dots per point.
function loadCode({ pixelRatio, blend }) {
  return loadScreen('src/components/QrCode.tsx', {
    'react-native': { View: host('View'), StyleSheet: { create: (value) => value }, PixelRatio: { get: () => pixelRatio } },
    'expo-image': { Image: host('Image') },
    'expo-linear-gradient': { LinearGradient: host('LinearGradient') },
    '../../assets/images/logo-eyes.png': 'the-peekaboo-eyes.png',
    '@/theme': { gradients: { brand: blend, logo: blend }, radius: { sm: 10, md: 16, lg: 24, pill: 999 } },
    '@/lib/qr': qrLib,
  });
}

// ---------------------------------------------------------------------------
// Painting the boxes into a picture (one colour per screen dot, checked at the middle of each dot)
// ---------------------------------------------------------------------------

function rgb(hex) {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}
// Is the point (x, y) inside a box with round corners?
function insideBox(x, y, box) {
  const { left, top, width, height } = box;
  if (x < left || y < top || x >= left + width || y >= top + height) return false;
  const round = Math.max(0, Math.min(box.round, width / 2, height / 2));
  const nearestX = Math.min(Math.max(x, left + round), left + width - round);
  const nearestY = Math.min(Math.max(y, top + round), top + height - round);
  return (x - nearestX) ** 2 + (y - nearestY) ** 2 <= round * round;
}

// Paints what QrCode drew (`drawn` = the test renderer's tree) into a picture `size` points wide.
function paint(drawn, size, pixelRatio, { skip } = {}) {
  const wide = Math.round(size * pixelRatio);
  const data = new Uint8ClampedArray(wide * wide * 4).fill(255); // white, like the card around the code
  // Fills a box; `color` is one colour, or a function of where the screen dot is (for the brand blend).
  const fill = (box, color, hole) => {
    const from = (at) => Math.max(0, Math.floor(at * pixelRatio));
    const to = (at) => Math.min(wide, Math.ceil(at * pixelRatio));
    for (let row = from(box.top); row < to(box.top + box.height); row++) {
      for (let col = from(box.left); col < to(box.left + box.width); col++) {
        const x = (col + 0.5) / pixelRatio;
        const y = (row + 0.5) / pixelRatio;
        if (!insideBox(x, y, box) || (hole && insideBox(x, y, hole))) continue;
        const [red, green, blue] = typeof color === 'function' ? color(x, y) : rgb(color);
        const at = (row * wide + col) * 4;
        data[at] = red;
        data[at + 1] = green;
        data[at + 2] = blue;
      }
    }
  };
  // The brand blend from the top-left corner to the bottom-right one.
  const blendIn = (colors, box) => (x, y) => {
    const along = Math.min(1, Math.max(0, (x - box.left + y - box.top) / (box.width + box.height))) * (colors.length - 1);
    const [a, b] = [rgb(colors[Math.floor(along)]), rgb(colors[Math.ceil(along)])];
    const part = along - Math.floor(along);
    return a.map((value, index) => Math.round(value + (b[index] - value) * part));
  };
  // Where each box sits: boxes placed with top/left sit inside their parent; others are centred when the parent
  // centres what it holds (the logo picture in its tile), or sit in its top-left corner.
  const walk = (node, parent, parentStyle) => {
    if (!node || typeof node === 'string') return;
    const style = flat(node.props.style);
    let box;
    if (style.position === 'absolute') {
      const width = style.width ?? parent.width - (style.left ?? 0) - (style.right ?? 0);
      const height = style.height ?? parent.height - (style.top ?? 0) - (style.bottom ?? 0);
      box = { left: parent.left + (style.left ?? 0), top: parent.top + (style.top ?? 0), width, height };
    } else if (style.width !== undefined) {
      const centred = parentStyle.alignItems === 'center' && parentStyle.justifyContent === 'center';
      box = {
        left: parent.left + (centred ? (parent.width - style.width) / 2 : 0),
        top: parent.top + (centred ? (parent.height - style.height) / 2 : 0),
        width: style.width,
        height: style.height,
      };
    } else {
      box = { ...parent };
    }
    box.round = style.borderRadius ?? 0;
    if (skip?.(node, style)) return;
    if (node.type === 'LinearGradient') fill(box, blendIn(node.props.colors, box));
    else if (node.type === 'Image') fill(box, PICTURE);
    else {
      if (style.backgroundColor) fill(box, style.backgroundColor);
      if (style.borderWidth) {
        const edge = style.borderWidth;
        const inner = { left: box.left + edge, top: box.top + edge, width: box.width - edge * 2, height: box.height - edge * 2, round: Math.max(0, box.round - edge) };
        fill(box, style.borderColor, inner);
      }
    }
    for (const child of node.children ?? []) walk(child, box, style);
  };
  walk(drawn, { left: 0, top: 0, width: size, height: size }, {});
  return { data, width: wide, height: wide, colorSpace: 'srgb' };
}

// The same picture seen by a camera further away: `dots` camera dots for each square of the code (`square` =
// how many screen dots one square is). Each camera dot is the mix of the screen dots it covers, part by part,
// like a real camera's. (A camera close enough to see more than that gets the picture as it is.)
function fromFurther(picture, square, dots) {
  if (square <= dots) return picture;
  const wide = Math.round((picture.width / square) * dots);
  const step = picture.width / wide;
  // For each camera dot along one side: the screen dots under it, and how much of each it covers.
  const under = Array.from({ length: wide }, (_, index) => {
    const [start, end] = [index * step, (index + 1) * step];
    const parts = [];
    for (let at = Math.floor(start); at < Math.min(picture.width, Math.ceil(end)); at++) {
      parts.push([at, Math.min(end, at + 1) - Math.max(start, at)]);
    }
    return parts;
  });
  const data = new Uint8ClampedArray(wide * wide * 4);
  for (let row = 0; row < wide; row++) {
    for (let col = 0; col < wide; col++) {
      const sum = [0, 0, 0];
      let total = 0;
      for (const [y, high] of under[row]) {
        for (const [x, across] of under[col]) {
          const at = (y * picture.width + x) * 4;
          const share = high * across;
          for (let part = 0; part < 3; part++) sum[part] += picture.data[at + part] * share;
          total += share;
        }
      }
      const at = (row * wide + col) * 4;
      for (let part = 0; part < 3; part++) data[at + part] = Math.round(sum[part] / total);
      data[at + 3] = 255;
    }
  }
  return { data, width: wide, height: wide, colorSpace: 'srgb' };
}

async function draw(text, size, setup) {
  const code = loadCode(setup);
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(code.exports.QrCode, { text, size })); });
  const drawn = tree.toJSON();
  await unmount(tree);
  return drawn;
}

// Usernames of 3, 11, 20 and 30 letters (codes of 37, 41 and 45 squares). The card makes the code 120 to 200
// points wide (src/components/InviteCard.tsx: 170 on a 320-wide phone), on phones with 2, 2.625 and 3 screen
// dots per point.
const NAMES = ['abc', 'ray.the_1st', 'twenty_letters_name_', 'a_very_long_username_30_chars.'];
const SIZES = [120, 170, 200];
const RATIOS = [2, 2.625, 3];

test('the code on your invite card reads back to your username – every size, every screen, every theme', async () => {
  const blends = Object.values(BLENDS);
  let turn = 0;
  for (const pixelRatio of RATIOS) {
    for (const name of NAMES) {
      for (const size of SIZES) {
        const blend = blends[turn++ % blends.length];
        const text = profileCode.profileCodeText(name);
        const drawn = await draw(text, size, { pixelRatio, blend });
        const label = `@${name}, ${size} wide at ${pixelRatio}x, logo on ${blend.join(' → ')}`;
        const picture = paint(drawn, size, pixelRatio);

        // As it is on the screen.
        const onScreen = await read(picture);
        assert.deepEqual(onScreen, [text], `${label}: read on the screen`);
        assert.equal(profileCode.usernameFromCode(onScreen[0]), name, label);

        // From further away: only 3 camera dots for each square of the code.
        const square = qrLib.qrDrawing(qrLib.qrMatrix(text), size, { pixelRatio }).cell * pixelRatio;
        const far = await read(fromFurther(picture, square, 3));
        assert.deepEqual(far, [text], `${label}: read from further away`);
      }
    }
  }
});

test('the check is real: with the dots left out (only the three corner eyes and the logo), nothing can be read', async () => {
  const text = profileCode.profileCodeText('coolname');
  const drawn = await draw(text, 200, { pixelRatio: 3, blend: BLENDS.pinkPurple });
  // The plain dots are the boxes with nothing inside them that are not part of a corner eye (which has 2 parts).
  const parts = drawn.children[0].children;
  const dots = new Set(parts.filter((part) => part.type === 'View' && !part.children));
  assert.ok(dots.size > 300, 'the dots are found');
  const withoutDots = paint(drawn, 200, 3, { skip: (node) => dots.has(node) });
  assert.deepEqual(await read(withoutDots), []);
  // And the whole code reads.
  assert.deepEqual(await read(paint(drawn, 200, 3)), [text]);
});
