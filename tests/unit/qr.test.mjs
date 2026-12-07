import { createRequire } from 'node:module';

import { describe, expect, it } from 'vitest';

import { loadLibrary } from './libHarness.mjs';

// The squares of the QR code on your invite card (src/lib/qr.ts): the grid itself, and where the dots, the
// three corner eyes and the logo go when it is drawn.
// (No QR reader is part of this project, so the tests check the grid's shape and the drawing's rules. The
// drawing was read back with a reader at many sizes when it was made – see the note at QR_DOT in the file.)
const require = createRequire(import.meta.url);
const qrcode = require('qrcode-generator');
const qr = loadLibrary('qr', { mocks: { 'qrcode-generator': { __esModule: true, default: qrcode } } });
const profileCode = loadLibrary('profileCode');

const LINK = 'https://apps.apple.com/app/id6829561855';
const ALICE = `${LINK}#@alice`;

// The 7×7 corner eye every QR code has: a dark ring, a light ring, a dark 3×3 middle.
const EYE = [
  '#######',
  '#.....#',
  '#.###.#',
  '#.###.#',
  '#.###.#',
  '#.....#',
  '#######',
];
function eyeAt(rows, top, left) {
  return EYE.every((line, r) => [...line].every((mark, c) => rows[top + r][left + c] === (mark === '#')));
}
const darkCount = (rows) => rows.flat().filter(Boolean).length;

describe('qrMatrix: the grid of a code', () => {
  it('is square, made of true and false only, in one of the sizes a QR code can have', () => {
    const rows = qr.qrMatrix(ALICE);
    expect(rows.length).toBeGreaterThanOrEqual(21);
    expect((rows.length - 17) % 4).toBe(0);
    for (const row of rows) {
      expect(row.length).toBe(rows.length);
      for (const square of row) expect(typeof square).toBe('boolean');
    }
  });

  it('has the three corner eyes (top left, top right, bottom left) and none in the fourth corner', () => {
    for (const text of [ALICE, 'hi', `${LINK}#@a_very_long_username_30_chars.`]) {
      const rows = qr.qrMatrix(text);
      const last = rows.length - 7;
      expect(eyeAt(rows, 0, 0), text).toBe(true);
      expect(eyeAt(rows, 0, last), text).toBe(true);
      expect(eyeAt(rows, last, 0), text).toBe(true);
      expect(eyeAt(rows, last, last), text).toBe(false);
      // A light line all around each eye keeps it apart from the rest.
      for (let i = 0; i < 8; i++) {
        expect(rows[7][i]).toBe(false);
        expect(rows[i][7]).toBe(false);
        expect(rows[7][rows.length - 1 - i]).toBe(false);
        expect(rows[rows.length - 8][i]).toBe(false);
      }
    }
  });

  it('gives the same grid for the same text, and another grid for another text', () => {
    expect(qr.qrMatrix(ALICE)).toEqual(qr.qrMatrix(ALICE));
    expect(qr.qrMatrix(ALICE)).not.toEqual(qr.qrMatrix(`${LINK}#@alicf`));
  });

  it('grows when the text gets longer', () => {
    const short = qr.qrMatrix('hi').length;
    const middle = qr.qrMatrix(ALICE).length;
    const long = qr.qrMatrix(`${ALICE}${'x'.repeat(200)}`).length;
    expect(short).toBeLessThan(middle);
    expect(middle).toBeLessThan(long);
  });

  it('uses the strongest repair level, so the logo in the middle can cover part of it', () => {
    // The same text at the weakest level fits in a smaller grid: ours is bigger because it carries more spare.
    const weakest = qrcode(0, 'L');
    weakest.addData(ALICE);
    weakest.make();
    expect(qr.qrMatrix(ALICE).length).toBeGreaterThan(weakest.getModuleCount());
    const strongest = qrcode(0, 'H');
    strongest.addData(ALICE);
    strongest.make();
    expect(qr.qrMatrix(ALICE).length).toBe(strongest.getModuleCount());
  });

  it('stays small enough to draw for every username (3 to 20 letters, and up to 30)', () => {
    for (const letters of [1, 3, 8, 12, 16, 20, 30]) {
      const rows = qr.qrMatrix(profileCode.profileCodeText('a'.repeat(letters)));
      expect(rows.length, `${letters} letters`).toBeGreaterThanOrEqual(37);
      expect(rows.length, `${letters} letters`).toBeLessThanOrEqual(49);
    }
  });

  it('never throws: a text that is far too long gives an empty grid', () => {
    expect(qr.qrMatrix('x'.repeat(5000))).toEqual([]);
  });
});

describe('qrDrawing: where everything goes', () => {
  const rows = qr.qrMatrix(ALICE);
  const inEye = (row, col, count) => (row < 7 && col < 7) || (row < 7 && col >= count - 7) || (row >= count - 7 && col < 7);

  it('keeps a white border of at least 2 squares on every side, on every kind of screen', () => {
    for (const size of [120, 150, 163, 170, 186, 200, 213.5, 240]) {
      for (const pixelRatio of [undefined, 1, 1.5, 2, 2.625, 3, 3.5]) {
        const d = qr.qrDrawing(rows, size, { pixelRatio });
        expect(d.cell, `${size}@${pixelRatio}`).toBeGreaterThan(0);
        expect(d.inset / d.cell, `${size}@${pixelRatio}`).toBeGreaterThanOrEqual(qr.QR_QUIET - 1e-9);
        expect(qr.QR_QUIET).toBeGreaterThanOrEqual(2);
        // The code and its two borders are exactly as wide as the box.
        expect(d.inset * 2 + d.count * d.cell).toBeCloseTo(size, 6);
      }
    }
  });

  it('makes every square a whole number of screen dots, so all the dots are the same size', () => {
    for (const size of [150, 170, 200, 213.5]) {
      for (const pixelRatio of [2, 2.625, 3, 3.5]) {
        const d = qr.qrDrawing(rows, size, { pixelRatio });
        expect(Math.abs(d.cell * pixelRatio - Math.round(d.cell * pixelRatio)), `${size}@${pixelRatio}`).toBeLessThan(1e-9);
      }
    }
  });

  it('draws a dot for every dark square outside the eyes and the logo, and for nothing else', () => {
    const d = qr.qrDrawing(rows, 200, { pixelRatio: 3 });
    expect(d.count).toBe(rows.length);
    const inHole = (row, col) => row >= d.hole.start && row < d.hole.start + d.hole.count && col >= d.hole.start && col < d.hole.start + d.hole.count;
    const wanted = [];
    rows.forEach((line, row) => line.forEach((dark, col) => {
      if (dark && !inEye(row, col, d.count) && !inHole(row, col)) wanted.push([row, col]);
    }));
    expect(d.dots).toEqual(wanted);
    expect(d.dots.length).toBeGreaterThan(300);
    expect(d.dots.length).toBeLessThan(darkCount(rows));
  });

  it('puts the three eyes in the three corners', () => {
    const d = qr.qrDrawing(rows, 200, { pixelRatio: 2 });
    expect(qr.QR_EYE).toBe(7);
    expect(d.eyes).toEqual([[0, 0], [0, d.count - 7], [d.count - 7, 0]]);
  });

  it('leaves an empty square for the logo: exactly in the middle, and never more than 26% of the width', () => {
    expect(qr.QR_LOGO_SHARE).toBeLessThanOrEqual(0.26);
    for (const letters of [1, 3, 8, 12, 16, 20, 30]) {
      const grid = qr.qrMatrix(profileCode.profileCodeText('a'.repeat(letters)));
      for (const size of [150, 170, 200]) {
        for (const pixelRatio of [1, 2, 3, 3.5]) {
          const d = qr.qrDrawing(grid, size, { pixelRatio });
          const label = `${letters} letters, ${size}@${pixelRatio}`;
          expect(d.hole, label).not.toBeNull();
          // An odd number of squares, the same room on both sides.
          expect(d.hole.count % 2, label).toBe(1);
          expect(d.hole.start, label).toBe((d.count - d.hole.count) / 2);
          expect(Number.isInteger(d.hole.start), label).toBe(true);
          expect((d.hole.count * d.cell) / size, label).toBeLessThanOrEqual(0.26);
          // …and never so big that a camera can't repair the code (it was read back at up to 28% of the code).
          expect(d.hole.count / d.count, label).toBeLessThan(0.28);
          // Big enough to see the eyes in.
          expect(d.hole.count, label).toBeGreaterThanOrEqual(7);
          // It never touches a corner eye.
          expect(d.hole.start, label).toBeGreaterThan(8);
        }
      }
    }
  });

  it('leaves the middle alone when no logo is wanted', () => {
    const d = qr.qrDrawing(rows, 200, { logo: false });
    expect(d.hole).toBeNull();
    const dark = [];
    rows.forEach((line, row) => line.forEach((isDark, col) => {
      if (isDark && !inEye(row, col, d.count)) dark.push([row, col]);
    }));
    expect(d.dots).toEqual(dark);
  });

  it('draws each dot a little wider than its square (that is what a camera reads best)', () => {
    expect(qr.QR_DOT).toBeGreaterThanOrEqual(1.08);
    expect(qr.QR_DOT).toBeLessThanOrEqual(1.25);
  });

  it('gives an empty drawing for no grid or no room, without throwing', () => {
    const nothing = { count: 0, cell: 0, inset: 0, dots: [], eyes: [], hole: null };
    expect(qr.qrDrawing([], 200)).toEqual(nothing);
    expect(qr.qrDrawing(rows, 0)).toEqual(nothing);
    expect(qr.qrDrawing(rows, -5)).toEqual(nothing);
    expect(qr.qrDrawing(rows, NaN)).toEqual(nothing);
  });
});
