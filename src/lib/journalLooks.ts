// ---------------------------------------------------------------------------
// How a journal looks 📓: the eight covers, the four handwritings, and the colours of the desk, the paper and the
// little post windows. Plain lists only – no imports – so the tests can load this file alone.
// The cover and handwriting ids are the same as in supabase/migrations/20270303000000_journals.sql
// (tests/unit/journal-looks.test.mjs compares them).
// Everything here is Peekaboo's own: the colours are from docs/journal/journal-design.html.
// ---------------------------------------------------------------------------

export type CoverId = 'plum' | 'midnight' | 'pink' | 'teal' | 'denim' | 'forest' | 'marble' | 'computer';
export type CoverFeel = 'leather' | 'cloth' | 'marble' | 'computer';
export type HandId = 'kalam' | 'patrick' | 'caveat' | 'shadows';

export type Cover = {
  id: CoverId;
  name: string;
  feel: CoverFeel;
  // The cover's own colour.
  colour: string;
  // The stretchy band, the ribbon and (mixed with cream) the tape.
  ribbon: string;
  // What is on the front: the Peekaboo eyes pressed in, or a paper label with the name.
  front: 'eyes' | 'label';
};

export const COVERS: Cover[] = [
  { id: 'plum', name: 'Plum leather', feel: 'leather', colour: '#5a2848', ribbon: '#d9a441', front: 'eyes' },
  { id: 'midnight', name: 'Midnight leather', feel: 'leather', colour: '#2a2b33', ribbon: '#d8557f', front: 'eyes' },
  { id: 'pink', name: 'Pink leather', feel: 'leather', colour: '#c2407a', ribbon: '#3d2a63', front: 'eyes' },
  { id: 'teal', name: 'Teal leather', feel: 'leather', colour: '#1d5a5c', ribbon: '#e08a3c', front: 'eyes' },
  { id: 'denim', name: 'Denim cloth', feel: 'cloth', colour: '#3a5a8a', ribbon: '#d9483b', front: 'label' },
  { id: 'forest', name: 'Forest cloth', feel: 'cloth', colour: '#2c5a41', ribbon: '#e2b64a', front: 'label' },
  { id: 'marble', name: 'School marble', feel: 'marble', colour: '#1c1c22', ribbon: '#b8323e', front: 'label' },
  { id: 'computer', name: 'Old computer', feel: 'computer', colour: '#c9bfa3', ribbon: '#4a6ea8', front: 'eyes' },
];

// `family` is the name the font is loaded under (components/journal/fonts.ts). `size` evens out handwritings that
// look small or big next to Kalam; `tall` is how much room a line needs.
export const HANDS: { id: HandId; name: string; family: string; size: number; tall: number }[] = [
  { id: 'kalam', name: 'kalam', family: 'Kalam_400Regular', size: 1, tall: 1.38 },
  { id: 'patrick', name: 'patrick hand', family: 'PatrickHand_400Regular', size: 1.06, tall: 1.25 },
  { id: 'caveat', name: 'caveat', family: 'Caveat_700Bold', size: 1.16, tall: 1.15 },
  { id: 'shadows', name: 'shadows into light', family: 'ShadowsIntoLight_400Regular', size: 1.04, tall: 1.4 },
];

export type JournalLook = { cover: CoverId; hand: HandId; title: string };

// A new journal: plum leather, Kalam, "my journal".
export const FIRST_LOOK: JournalLook = { cover: 'plum', hand: 'kalam', title: 'my journal' };
export const TITLE_MAX = 28;

export function coverOf(id: string | null | undefined): Cover {
  return COVERS.find((cover) => cover.id === id) ?? COVERS[0];
}
export function handOf(id: string | null | undefined) {
  return HANDS.find((hand) => hand.id === id) ?? HANDS[0];
}

// What the server gave us, made safe: an id we don't know (a newer app's cover) shows as the first one.
export function lookFrom(row: { cover?: string | null; hand?: string | null; title?: string | null } | null | undefined): JournalLook {
  const title = (row?.title ?? '').trim().slice(0, TITLE_MAX);
  return { cover: coverOf(row?.cover).id, hand: handOf(row?.hand).id, title: title || FIRST_LOOK.title };
}

// The fixed colours (the same for every cover).
export const JOURNAL_COLOURS = {
  desk: ['#2c4645', '#182828', '#0e1919'] as const,
  deskDim: '#070d0d',
  paper: '#f3ead2',
  ink: '#26304f',
  // Dates, month names, the + of "add something".
  accent: '#b0446a',
  pageEdges: '#e9dfc6',
  pageEdgeLine: '#b9ac8d',
  // The paper cards (welcome, "make it yours", "what's new?").
  card: '#f7efdc',
  cardInk: '#26304f',
  cardHot: '#a53c62',
  warn: '#9a1f1f',
  // The paper label on the cloth and marble covers.
  label: '#f6eeda',
  labelInk: '#2b2a33',
  // The "Classic mail" post window.
  window: '#ffffff',
  windowInk: '#1b1b20',
  windowBarTop: '#f5f3ef',
  windowBarBottom: '#e2dfd8',
  windowBarWord: '#5c5a55',
  windowDot: '#d8d3c6',
  print: '#ffffff',
} as const;

function channels(hex: string): [number, number, number] {
  return [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16)) as [number, number, number];
}

// Two colours mixed: `share` of the first one (0 to 1).
export function mix(first: string, second: string, share: number): string {
  const a = channels(first);
  const b = channels(second);
  return '#' + a.map((value, i) => Math.round(value * share + b[i] * (1 - share)).toString(16).padStart(2, '0')).join('');
}

// Is this cover dark? (Decides whether the name and the eyes are pressed in light or dark.)
export function isDark(hex: string): boolean {
  const [r, g, b] = channels(hex).map((value) => {
    const part = value / 255;
    return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.28;
}

// The tape that holds things on the page: the ribbon's colour, mostly cream.
export function tapeOf(cover: Cover): string {
  return mix(cover.ribbon, '#f0e2b8', 0.38);
}
// The colour of the name (and the eyes) on the cover.
export function stampOf(cover: Cover): string {
  return isDark(cover.colour) ? 'rgba(255,255,255,0.72)' : 'rgba(0,0,0,0.67)';
}
