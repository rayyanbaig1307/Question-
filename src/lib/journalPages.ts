// ---------------------------------------------------------------------------
// Which things go on which page of a journal 📓, and the small words next to them ("mon 28").
// Plain code only – no imports – so the tests can load this file alone.
//
// The rules (docs/journal/journal-design.html):
// * Oldest first. Every month starts on a new LEFT page, with its name big at the top.
// * Things are put on a page until it is full. Sizes are counted in "em" (1 em = the page's width / 24), so a
//   page fills the same way on a small and a big phone.
// * Something too tall for a page (a very long note) shows its first lines; tapping it shows all of it.
// * After the last thing comes the "+ add something" box (your own journal only).
// * Pages come in pairs (left + right), so there is always an even number.
// ---------------------------------------------------------------------------

export type PageEntry = {
  id: string;
  kind: 'tweet' | 'note' | 'photo';
  body: string;
  caption?: string | null;
  photo_path: string | null;
  created_at: string;
};

export type PageItem<E extends PageEntry> = {
  entry: E;
  // Its place in the whole journal (0, 1, 2 …): odd ones are taped on tilted the other way.
  n: number;
  // The most lines of its words the page shows (the rest is behind a tap). undefined = all of them.
  lines?: number;
};

export type JournalPage<E extends PageEntry> = {
  left: boolean;
  month?: string;
  // The year of that month (for the list of months to jump to).
  year?: number;
  items: PageItem<E>[];
  // The "+ add something" box goes here.
  add?: boolean;
  // A page with nothing on it yet says so ("a fresh page" / "nothing here yet").
  hint?: string;
};

export const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// "mon 28" – written next to each thing.
export function dayWords(iso: string): string {
  const when = new Date(iso);
  return `${DAYS[when.getDay()]} ${when.getDate()}`;
}
// "Dec 28, 2026" and "6:58 AM" – in the corner of a post window.
export function stampWords(iso: string): { date: string; time: string } {
  const when = new Date(iso);
  const hour = when.getHours();
  return {
    date: `${SHORT_MONTHS[when.getMonth()]} ${when.getDate()}, ${when.getFullYear()}`,
    time: `${hour % 12 || 12}:${String(when.getMinutes()).padStart(2, '0')} ${hour < 12 ? 'AM' : 'PM'}`,
  };
}

// ---- Sizes, in em. The same numbers the pages are drawn with (components/journal/pageSizes.ts reads these). ----
export const PAGE = {
  wide: 24,
  tall: 36,
  padTop: 1.7,
  padSide: 1.9,
  padBottom: 2.6,
  // A right page starts a little lower, level with the first thing under a month's name.
  rightTop: 3,
  gap: 1.9,
  monthTall: 3,
  monthGap: 1.4,
  addTall: 6,
  // The thin line under each thing where its small pencil heart sits.
  heartTall: 1.5,
  // A note this long is written smaller.
  longNote: 220,
} as const;

const ROOM = PAGE.wide - PAGE.padSide * 2;

// About how many lines these words take, at `perLine` letters a line.
function linesOf(words: string, perLine: number): number {
  let lines = 0;
  for (const part of words.split('\n')) lines += Math.max(1, Math.ceil(part.length / perLine));
  return lines;
}

type Sized = { fixed: number; lines: number; lineTall: number };

// How tall a thing is: the part that is always there, and its lines of words. `big` = the phone's text size
// (1 = normal; the pages go up to 1.2).
function sizeOf(entry: PageEntry, big: number): Sized {
  if (entry.kind === 'note') {
    const long = entry.body.length > PAGE.longNote;
    const perLine = Math.floor((long ? 34 : 27) / big);
    return { fixed: PAGE.heartTall, lines: linesOf('mon 28  ' + entry.body, perLine), lineTall: (long ? 1.5 : 1.85) * big };
  }
  const captionLines = (words: string) => linesOf('mon 28  ' + words, Math.floor(28 / big)) * 1.7 * big + 0.5;
  if (entry.kind === 'photo') {
    // The tape, the print with its picture (4:3), then the words under it.
    return { fixed: 1 + 1 + (ROOM * 0.86 - 1) * 0.75 + captionLines(entry.body) + PAGE.heartTall, lines: 0, lineTall: 0 };
  }
  // A post window: tape, bar, who, words, maybe a photo (3:2). Nothing is written under it.
  const inside = ROOM - 0.8 - 1.9;
  const photo = entry.photo_path ? 0.6 + inside * (2 / 3) : 0;
  const words = entry.body.trim();
  return {
    fixed: 1 + 0.8 + 1.9 + 1.7 + 2.4 * big + photo + (words ? 0.75 : 0) + PAGE.heartTall,
    lines: words ? linesOf(words, Math.floor(31 / big)) : 0,
    lineTall: 1.4 * big,
  };
}

export function paginate<E extends PageEntry>(
  entries: E[],
  options: { mine: boolean; now?: Date; textSize?: number },
): JournalPage<E>[] {
  const big = Math.min(1.2, Math.max(1, options.textSize ?? 1));
  const pages: JournalPage<E>[] = [];
  let page: JournalPage<E> | null = null;
  let used = 0;
  let monthKey = '';
  const roomOn = (p: JournalPage<E>) => PAGE.tall - PAGE.padTop - PAGE.padBottom - (p.left ? 0 : PAGE.rightTop);
  const turn = () => {
    page = { left: pages.length % 2 === 0, items: [] };
    pages.push(page);
    used = 0;
    return page;
  };

  const sorted = [...entries].sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0));
  sorted.forEach((entry, n) => {
    const when = new Date(entry.created_at);
    const key = `${when.getFullYear()}-${when.getMonth()}`;
    if (key !== monthKey) {
      // A new month: on the next left page.
      if (pages.length % 2 === 1) turn();
      const first = turn();
      first.month = MONTHS[when.getMonth()];
      first.year = when.getFullYear();
      used = PAGE.monthTall * big + PAGE.monthGap;
      monthKey = key;
    }
    const size = sizeOf(entry, big);
    const whole = size.fixed + size.lines * size.lineTall;
    let current = page as JournalPage<E>;
    const before = () => (current.items.length ? PAGE.gap : 0);
    if (current.items.length && used + before() + whole > roomOn(current)) {
      current = turn();
    }
    const room = roomOn(current) - used - before();
    const item: PageItem<E> = { entry, n };
    let tall = whole;
    if (whole > room && size.lines > 0) {
      // Too tall even alone: show as many lines as fit (never fewer than 3).
      item.lines = Math.max(3, Math.floor((room - size.fixed) / size.lineTall));
      tall = size.fixed + item.lines * size.lineTall;
    }
    used += before() + tall;
    current.items.push(item);
  });

  if (!page) {
    turn().month = MONTHS[(options.now ?? new Date()).getMonth()];
    used = PAGE.monthTall * big + PAGE.monthGap;
  }
  let last = page as unknown as JournalPage<E>;
  if (options.mine) {
    if (last.items.length && used + PAGE.gap + PAGE.addTall * big > roomOn(last)) last = turn();
    last.add = true;
    if (!last.items.length && !last.month) last.hint = 'a fresh page';
  } else if (!sorted.length) {
    last.hint = 'nothing here yet';
  }
  if (pages.length % 2 === 1) turn();
  return pages;
}

// Which page a thing is on (-1 = not in the book).
export function pageOf<E extends PageEntry>(pages: JournalPage<E>[], id: string): number {
  return pages.findIndex((page) => page.items.some((item) => item.entry.id === id));
}
