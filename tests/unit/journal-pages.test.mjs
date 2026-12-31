// 📓 The journal's plain rules: how things are laid out on pages (src/lib/journalPages.ts), the covers and
// handwritings (src/lib/journalLooks.ts) and that the app's list is the same as the database's.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, test } from 'vitest';

const require = createRequire(import.meta.url);
const { loadPure } = require('../frontend/harness.cjs');
const pages = loadPure('src/lib/journalPages.ts');
const looks = loadPure('src/lib/journalLooks.ts');
const sql = readFileSync(new URL('../../supabase/migrations/20270303000000_journals.sql', import.meta.url), 'utf8');

const thing = (id, kind, at, more = {}) => ({ id, kind, body: 'hello', caption: '', photo_path: kind === 'photo' ? 'a/b.jpg' : null, created_at: at, ...more });
const plain = (value) => JSON.parse(JSON.stringify(value));

test('the eight covers and four handwritings are the same in the app and in the database', () => {
  const listIn = (column) => {
    const found = sql.match(new RegExp(`${column} in \\(([^)]+)\\)`));
    return found[1].split(',').map((word) => word.trim().replace(/'/g, ''));
  };
  expect(plain(looks.COVERS.map((cover) => cover.id))).toEqual(listIn('cover'));
  expect(plain(looks.HANDS.map((hand) => hand.id))).toEqual(listIn('hand'));
  expect(looks.COVERS.length).toBe(8);
  expect(plain(looks.COVERS.map((cover) => cover.name))).toEqual(['Plum leather', 'Midnight leather', 'Pink leather', 'Teal leather', 'Denim cloth', 'Forest cloth', 'School marble', 'Old computer']);
});

test('a new journal starts as Plum leather, Kalam, "my journal" – in the app and in the database', () => {
  expect(plain(looks.FIRST_LOOK)).toEqual({ cover: 'plum', hand: 'kalam', title: 'my journal' });
  expect(sql).toMatch(/cover text not null default 'plum'/);
  expect(sql).toMatch(/hand text not null default 'kalam'/);
  expect(sql).toMatch(/title text not null default 'my journal'/);
  expect(looks.TITLE_MAX).toBe(28);
});

test('a look that is missing or odd falls back to the first look, piece by piece', () => {
  expect(plain(looks.lookFrom(null))).toEqual(plain(looks.FIRST_LOOK));
  expect(plain(looks.lookFrom({ cover: 'gold', hand: 'caveat', title: '  ' }))).toEqual({ cover: 'plum', hand: 'caveat', title: 'my journal' });
  expect(plain(looks.lookFrom({ cover: 'teal', hand: 'comic', title: 'mine' }))).toEqual({ cover: 'teal', hand: 'kalam', title: 'mine' });
});

test('leather and the old computer have the eyes pressed in; cloth and marble have a paper label', () => {
  const stamp = Object.fromEntries(looks.COVERS.map((cover) => [cover.id, cover.front]));
  expect(stamp).toEqual({ plum: 'eyes', midnight: 'eyes', pink: 'eyes', teal: 'eyes', denim: 'label', forest: 'label', marble: 'label', computer: 'eyes' });
});

test('every month starts on a new left page, oldest first', () => {
  const made = pages.paginate([
    thing('d1', 'note', '2026-12-28T18:00:00Z'),
    thing('n1', 'note', '2026-11-20T18:00:00Z'),
    thing('d2', 'tweet', '2026-12-29T18:00:00Z'),
  ], { mine: false });
  expect(made.length % 2).toBe(0);
  const starts = made.filter((page) => page.month);
  expect(starts.map((page) => page.month)).toEqual(['november', 'december']);
  expect(starts.every((page) => page.left)).toBe(true);
  expect(made.flatMap((page) => page.items.map((item) => item.entry.id))).toEqual(['n1', 'd1', 'd2']);
  // Left, right, left, right…
  expect(made.map((page) => page.left)).toEqual(made.map((_, index) => index % 2 === 0));
});

test('your own journal ends in the add box; someone else’s never has one', () => {
  const things = [thing('a', 'note', '2026-12-28T18:00:00Z')];
  const mine = pages.paginate(things, { mine: true });
  expect(mine.filter((page) => page.add).length).toBe(1);
  const last = mine.findLast((page) => page.items.length || page.add);
  expect(last.add).toBe(true);
  expect(pages.paginate(things, { mine: false }).some((page) => page.add)).toBe(false);
});

test('an empty journal: yours has this month and the add box, someone else’s says nothing here yet', () => {
  const now = new Date('2026-12-31T12:00:00Z');
  const mine = pages.paginate([], { mine: true, now });
  expect(mine.length).toBe(2);
  expect(mine[0].month).toBe('december');
  expect(mine[0].add).toBe(true);
  const theirs = pages.paginate([], { mine: false, now });
  expect(theirs[0].hint).toBe('nothing here yet');
  expect(theirs.some((page) => page.add)).toBe(false);
});

test('lots of things spill onto more pages, and nothing is lost', () => {
  const many = Array.from({ length: 40 }, (_, index) => thing(`p${index}`, index % 3 === 0 ? 'photo' : 'tweet', `2026-12-${String(1 + (index % 28)).padStart(2, '0')}T18:00:00Z`));
  const made = pages.paginate(many, { mine: true });
  expect(made.length).toBeGreaterThan(4);
  expect(made.flatMap((page) => page.items).length).toBe(40);
  for (const page of made) expect(page.items.length).toBeLessThanOrEqual(4);
});

test('bigger letters mean fewer things per page and long words cut to fewer lines', () => {
  const long = 'Today was one of those days that just keeps going. '.repeat(11).trim();
  const one = [thing('l', 'note', '2026-12-28T18:00:00Z', { body: long })];
  expect(pages.paginate(one, { mine: false })[0].items[0].lines ?? null).toBe(null);
  expect(pages.paginate(one, { mine: false, textSize: 1.5 })[0].items[0].lines).toBeGreaterThan(3);
});

test('pageOf finds the page a thing is on', () => {
  const made = pages.paginate([thing('n1', 'note', '2026-11-20T18:00:00Z'), thing('d1', 'note', '2026-12-28T18:00:00Z')], { mine: true });
  expect(made[pages.pageOf(made, 'd1')].items.some((item) => item.entry.id === 'd1')).toBe(true);
  expect(pages.pageOf(made, 'nope')).toBe(-1);
});

test('the day under a thing reads like "mon 28", and a post’s stamp like "Dec 28, 2026 · 6:58 AM"', () => {
  const at = new Date(2026, 11, 28, 6, 58);
  expect(pages.dayWords(at.toISOString())).toBe('mon 28');
  expect(plain(pages.stampWords(at.toISOString()))).toEqual({ date: 'Dec 28, 2026', time: '6:58 AM' });
});

test('the thing you just added is remembered for a short while only', () => {
  const kept = loadPure('src/lib/journalJustAdded.ts');
  expect(kept.takeJustAdded(1000)).toBe(null);
  kept.setJustAdded('x', 1000);
  expect(kept.takeJustAdded(2000)).toBe('x');
  expect(kept.takeJustAdded(9000)).toBe('x');
  expect(kept.takeJustAdded(1000 + 16000)).toBe(null);
});
