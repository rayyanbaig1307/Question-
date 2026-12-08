import qrcode from 'qrcode-generator';

// ---------------------------------------------------------------------------
// The squares of a QR code – the code on your invite card (components/QrCode.tsx draws it).
//
// `qrMatrix` turns a text into the grid of dark and light squares. `qrDrawing` says where each part goes
// when the code is drawn with dots: which squares become dots, where the three big corner "eyes" sit, and
// which squares in the middle stay empty for the Peekaboo logo.
//
// The package (qrcode-generator) is plain JavaScript: no native part, so it works in every app build.
// ---------------------------------------------------------------------------

// White squares kept free all around the code, so a camera can tell where the code starts.
export const QR_QUIET = 2;
// Each of the three corner eyes is 7 squares wide.
export const QR_EYE = 7;
// The logo in the middle covers at most this much of the white box's width (0.26 = 26%). The code is made
// with the strongest repair level, so a camera still reads it with the middle covered.
export const QR_LOGO_SHARE = 0.26;
// Each dot is drawn a little wider than its square, so neighbours join up slightly. Tried with a QR reader
// (7 Dec 2026, 168 sizes and screens): dots exactly as wide as a square were not read about 1 time in 6;
// these were read every time.
export const QR_DOT = 1.12;

// The grid of a QR code for `text`, row by row from the top: true = a dark square.
// Gives [] if the text can't be made into a code (it never throws).
export function qrMatrix(text: string): boolean[][] {
  try {
    // 0 = pick the smallest code that fits. 'H' = the strongest repair level (see QR_LOGO_SHARE).
    const code = qrcode(0, 'H');
    code.addData(text);
    code.make();
    const count = code.getModuleCount();
    return Array.from({ length: count }, (_, row) => Array.from({ length: count }, (_, col) => code.isDark(row, col)));
  } catch {
    return [];
  }
}

export type QrDrawing = {
  // How many squares wide (and high) the code is. 0 = no code.
  count: number;
  // The size of one square, and how far the code starts from the edge of its white box.
  cell: number;
  inset: number;
  // Every dark square that is drawn as a round dot: [row, column].
  dots: [number, number][];
  // The top-left square of each corner eye: [row, column].
  eyes: [number, number][];
  // The empty square in the middle for the logo: its first row/column and how many squares wide. null = none.
  hole: { start: number; count: number } | null;
};

// Works out how to draw the grid in a white box that is `size` wide.
// `pixelRatio` is how many screen dots make one point on this phone: with it, every square is a whole
// number of screen dots, so all the dots come out the same size and touch each other (that keeps the code
// easy to read for a camera).
export function qrDrawing(rows: boolean[][], size: number, options: { logo?: boolean; pixelRatio?: number } = {}): QrDrawing {
  const count = rows.length;
  if (count === 0 || !(size > 0)) return { count: 0, cell: 0, inset: 0, dots: [], eyes: [], hole: null };

  const ratio = options.pixelRatio && options.pixelRatio > 0 ? options.pixelRatio : 1;
  const wanted = size / (count + QR_QUIET * 2);
  // Rounded DOWN to whole screen dots, so the white border is never smaller than QR_QUIET squares.
  const snapped = Math.floor(wanted * ratio) / ratio;
  const cell = snapped > 0 ? snapped : wanted;
  const inset = (size - count * cell) / 2;

  // The logo's square: an odd number of squares (so it sits exactly in the middle), as big as allowed.
  // Counted against the code with its white border, so it is never more than QR_LOGO_SHARE of the box.
  let hole: QrDrawing['hole'] = null;
  if (options.logo !== false) {
    let wide = Math.floor(QR_LOGO_SHARE * (count + QR_QUIET * 2));
    if (wide % 2 === 0) wide -= 1;
    if (wide >= 3) hole = { start: (count - wide) / 2, count: wide };
  }

  const eyes: [number, number][] = [
    [0, 0],
    [0, count - QR_EYE],
    [count - QR_EYE, 0],
  ];
  const inEye = (row: number, col: number) =>
    eyes.some(([top, left]) => row >= top && row < top + QR_EYE && col >= left && col < left + QR_EYE);
  const inHole = (row: number, col: number) =>
    hole !== null && row >= hole.start && row < hole.start + hole.count && col >= hole.start && col < hole.start + hole.count;

  const dots: [number, number][] = [];
  for (let row = 0; row < count; row++) {
    for (let col = 0; col < count; col++) {
      if (rows[row][col] && !inEye(row, col) && !inHole(row, col)) dots.push([row, col]);
    }
  }
  return { count, cell, inset, dots, eyes, hole };
}
