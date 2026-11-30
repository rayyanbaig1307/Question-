import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

// See who's online 🟢 in the app (src/lib/online.ts), with a stand-in clock, stand-in timers, a stand-in AppState and
// a pretend Supabase where every call waits until the test answers it. The server's own rules (friends only, the
// switch, 30 seconds, 47 hours) are in tests/database/online.test.mjs.

const MIGRATION = 'supabase/migrations/20270108000000_online.sql';
// "How long ago" for up to 2 days: friends_online() with a 47-hour window.
const TWO_DAYS = 'supabase/migrations/20270110000000_online_two_days.sql';
const START = Date.parse('2026-11-29T18:00:00.000Z');
const SECOND = 1000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const iso = (ms) => new Date(ms).toISOString();

function setup({ appState = 'active' } = {}) {
  const clock = { now: START };
  class FakeDate extends Date {
    constructor(...args) { super(...(args.length ? args : [clock.now])); }
    static now() { return clock.now; }
  }
  const intervals = new Map();
  // The one-off timers that draw the words again when they change.
  const timeouts = new Map();
  let nextId = 0;
  const globals = {
    Date: FakeDate,
    setInterval: (callback, ms) => { const id = ++nextId; intervals.set(id, { callback, ms }); return id; },
    clearInterval: (id) => { intervals.delete(id); },
    setTimeout: (callback, ms) => { const id = ++nextId; timeouts.set(id, { callback, ms }); return id; },
    clearTimeout: (id) => { timeouts.delete(id); },
  };
  // The app coming to the front or going to the background: the test calls each listener.
  const app = { currentState: appState, listeners: new Set() };
  const AppState = {
    get currentState() { return app.currentState; },
    addEventListener: (_event, listener) => { app.listeners.add(listener); return { remove: () => app.listeners.delete(listener) }; },
  };
  const goTo = (next) => { app.currentState = next; [...app.listeners].forEach((listener) => listener(next)); };

  const calls = [];
  const supabase = {
    rpc(name, args) {
      return new Promise((resolve, reject) => calls.push({ name, args, answer: (data, error = null, status = error ? 400 : 200) => resolve({ data, error, status }), fail: reject }));
    },
  };
  // Effects run straight away (and give back their clean-up), the way the screens use the hook.
  const cleanups = [];
  const react = {
    useSyncExternalStore: (_subscribe, read) => read(),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: (effect) => { const cleanup = effect(); if (typeof cleanup === 'function') cleanups.push(cleanup); },
  };
  const lib = loadLibrary('online', { supabase, mocks: { react, 'react-native': { AppState } }, globals });
  const named = (name) => calls.filter((call) => call.name === name);
  return { lib, clock, intervals, timeouts, calls, named, app, goTo, cleanups };
}

const flush = async () => { for (let n = 0; n < 5; n++) await new Promise((resolve) => setImmediate(resolve)); };
const intervalsOf = (intervals, ms) => [...intervals.values()].filter((timer) => timer.ms === ms);
// What a screen sees (without asking the server itself).
const shown = (lib, me) => Object.fromEntries([...lib.useFriendsOnline(me)].map(([id, p]) => [id, p.label]));

// ---------------------------------------------------------------------------
// The words
// ---------------------------------------------------------------------------
const ONLINE_NOW = { online: true, label: 'Online now', ago: null, spoken: 'Online now' };
// What screen readers hear: whole words, never "5m" (which can be read out as "5 meters").
const UNIT = { m: 'minute', h: 'hour', d: 'day' };
const spokenFor = (ago) => {
  const n = Number.parseInt(ago, 10);
  return `Active ${n} ${UNIT[ago.at(-1)]}${n === 1 ? '' : 's'} ago`;
};
const away = (ago) => ({ online: false, label: `Active ${ago} ago`, ago, spoken: spokenFor(ago) });

it('"Online now" up to 3 minutes, then how long ago – minutes, hours, then "1d" – up to 47 hours, then nothing', () => {
  const { lib } = setup();
  const at = (agoMs) => lib.presenceFor(iso(START - agoMs), START);
  expect(at(0)).toEqual(ONLINE_NOW);
  expect(at(2 * MINUTE + 59 * SECOND)).toEqual(ONLINE_NOW);
  expect(at(3 * MINUTE)).toEqual(away('3m'));
  expect(at(5 * MINUTE + 59 * SECOND)).toEqual(away('5m'));
  expect(at(59 * MINUTE)).toEqual(away('59m'));
  expect(at(59 * MINUTE + 59 * SECOND)).toEqual(away('59m'));
  expect(at(HOUR)).toEqual(away('1h'));
  expect(at(3 * HOUR + 59 * MINUTE)).toEqual(away('3h'));
  expect(at(23 * HOUR + 59 * MINUTE)).toEqual(away('23h'));
  expect(at(23 * HOUR + 59 * MINUTE + 59 * SECOND)).toEqual(away('23h'));
  expect(at(24 * HOUR)).toEqual(away('1d'));
  expect(at(36 * HOUR)).toEqual(away('1d'));
  expect(at(46 * HOUR + 59 * MINUTE + 59 * SECOND), 'never "2d"').toEqual(away('1d'));
  // 47 hours (the server's limit) and past it: nothing.
  expect(at(47 * HOUR)).toBe(null);
  expect(at(48 * HOUR)).toBe(null);
  expect(at(3 * 24 * HOUR)).toBe(null);
  // A time a little ahead of the phone's clock is "just now", never "Active -1m ago".
  expect(lib.presenceFor(iso(START + 90 * SECOND), START)).toEqual(ONLINE_NOW);
  // Nothing to go on.
  for (const bad of [null, undefined, '', 'not a time']) expect(lib.presenceFor(bad, START)).toBe(null);
  // Numbers (the shared copy keeps times as numbers) work the same.
  expect(lib.presenceFor(START - 10 * MINUTE, START)).toEqual(away('10m'));
  expect(lib.presenceFor(START - 5 * HOUR, START)).toEqual(away('5h'));
});

it('screen readers hear whole words: "Active 5 minutes ago", "Active 1 hour ago", "Active 3 hours ago", "Active 1 day ago"', () => {
  const { lib } = setup();
  const said = (agoMs) => lib.presenceFor(START - agoMs, START)?.spoken ?? null;
  expect(said(0)).toBe('Online now');
  expect(said(3 * MINUTE)).toBe('Active 3 minutes ago');
  expect(said(5 * MINUTE + 30 * SECOND)).toBe('Active 5 minutes ago');
  expect(said(59 * MINUTE + 59 * SECOND)).toBe('Active 59 minutes ago');
  expect(said(HOUR)).toBe('Active 1 hour ago');
  expect(said(3 * HOUR)).toBe('Active 3 hours ago');
  expect(said(23 * HOUR + 59 * MINUTE)).toBe('Active 23 hours ago');
  expect(said(24 * HOUR)).toBe('Active 1 day ago');
  expect(said(46 * HOUR + 59 * MINUTE)).toBe('Active 1 day ago');
  expect(said(47 * HOUR)).toBe(null);
  // Never a bare "5m", "3h" or "1d".
  for (let age = 0; age < 47 * HOUR; age += 7 * MINUTE + 13 * SECOND) expect(said(age)).not.toMatch(/\d[mhd]\b/);
});

it('the app and the server agree: 3 minutes and 47 hours here, 30 seconds and 47 hours there', () => {
  const { lib } = setup();
  const sql = readFileSync(MIGRATION, 'utf8');
  const twoDays = readFileSync(TWO_DAYS, 'utf8');
  expect(lib.ONLINE_FOR_MS).toBe(3 * MINUTE);
  expect(lib.ACTIVE_FOR_MS).toBe(47 * HOUR);
  // The server hands out the last 47 hours: everything the hourly tidy-up keeps. Never more than the 2 days the
  // Privacy Policy says.
  expect(twoDays).toContain("l.seen_at > now() - interval '47 hours'");
  expect(twoDays).not.toContain("'60 minutes'");
  expect(sql).toContain("delete from private.last_seen l where l.seen_at <= now() - interval '47 hours';");
  expect(lib.ACTIVE_FOR_MS).toBeLessThan(2 * 24 * HOUR);
  expect(twoDays.match(/create or replace function public\.friends_online\(\)/g)).toHaveLength(1);
  expect(twoDays).not.toMatch(/create or replace function public\.(?!friends_online)/);
  expect(lib.SERVER_SAVES_EVERY_MS).toBe(30 * SECOND);
  expect(sql).toContain("l.seen_at > now() - interval '30 seconds'");
  expect(sql).toContain("where l.seen_at <= now() - interval '30 seconds'");
  // Asking every minute is more than the server's 30 seconds, so each minute really saves a new time.
  expect(lib.PING_EVERY_MS).toBeGreaterThan(lib.SERVER_SAVES_EVERY_MS);
  // "Online now" lasts longer than the oldest a time can look while the friend's app is open: one "I'm here" that
  // didn't count (a minute plus the server's 30 seconds between two saved times), plus a minute before this phone
  // asks again – with some room to spare. So an open app never blinks off.
  expect(lib.ONLINE_FOR_MS).toBeGreaterThanOrEqual(lib.PING_EVERY_MS + lib.SERVER_SAVES_EVERY_MS + lib.ASK_EVERY_MS + 20 * SECOND);
  // The arguments the app sends are the ones the server functions take.
  const params = (name) => sql.match(new RegExp(`create or replace function public\\.${name}\\(([^)]*)\\)`))[1]
    .split(',').map((p) => p.trim().split(/\s+/)[0]).filter(Boolean).sort();
  expect(params('i_am_here')).toEqual([]);
  expect(params('friends_online')).toEqual([]);
  expect(params('my_show_online')).toEqual([]);
  expect(params('set_show_online')).toEqual(['expected_user_id', 'show']);
});

it.each([
  ['PGRST202', 404], // no function yet (PostgREST)
  ['42883', 404], // no function yet (the database)
  ['42501', 401], // the emergency off switch (no permission)
  [undefined, 404], // just "not found"
])('the server has no See who\'s online (%s, %s): that is "not there", anything else is a real error', (code, status) => {
  const { lib } = setup();
  expect(lib.serverHasNoOnline({ code }, status)).toBe(true);
  expect(lib.serverHasNoOnline({ code: '57014' }, 500)).toBe(false);
  expect(lib.serverHasNoOnline({ message: 'Network request failed' }, 0)).toBe(false);
});

// ---------------------------------------------------------------------------
// "I'm here"
// ---------------------------------------------------------------------------
it('"I\'m here" goes out straight away and then every minute, only while the app is open; stopping ends it', async () => {
  const { lib, intervals, named, goTo } = setup();
  const stop = lib.startOnlinePings();
  expect(named('i_am_here').length).toBe(1);
  expect(named('i_am_here')[0].args).toBe(undefined);
  const [timer] = intervalsOf(intervals, 60_000);
  expect(timer).toBeTruthy();
  timer.callback();
  timer.callback();
  expect(named('i_am_here').length).toBe(3);
  // In the background: the timer stops, nothing goes out.
  goTo('background');
  expect(intervalsOf(intervals, 60_000)).toEqual([]);
  // Back to the front: straight away, and the minute timer again (only one).
  goTo('active');
  expect(named('i_am_here').length).toBe(4);
  goTo('active');
  expect(named('i_am_here').length, 'a second "active" does not start a second timer').toBe(4);
  expect(intervalsOf(intervals, 60_000).length).toBe(1);
  // Logging out stops everything for good.
  stop();
  expect(intervals.size).toBe(0);
  goTo('active');
  expect(named('i_am_here').length).toBe(4);
});

it('an app that starts in the background waits until it comes to the front', () => {
  const { lib, intervals, named, goTo } = setup({ appState: 'background' });
  const stop = lib.startOnlinePings();
  expect(named('i_am_here')).toEqual([]);
  expect(intervals.size).toBe(0);
  goTo('active');
  expect(named('i_am_here').length).toBe(1);
  stop();
});

it('a "not there" answer the last account got never holds up the next login\'s "I\'m here"', async () => {
  const { lib, named } = setup();
  const stopOld = lib.startOnlinePings();
  // Logged out a moment before: the minute's "I'm here" was refused (42501 counts as "not there").
  named('i_am_here')[0].answer(null, { code: '42501', message: 'permission denied for function i_am_here' }, 401);
  await flush();
  stopOld();
  const stopNew = lib.startOnlinePings();
  expect(named('i_am_here').length, 'the new login says "I\'m here" straight away').toBe(2);
  stopNew();
});

it('useOnlinePings starts once for a logged-in account, and not at all when logged out', () => {
  const logged = setup();
  logged.lib.useOnlinePings('me');
  expect(logged.named('i_am_here').length).toBe(1);
  logged.cleanups.forEach((cleanup) => cleanup());
  expect(logged.intervals.size).toBe(0);
  const out = setup();
  out.lib.useOnlinePings(null);
  expect(out.calls).toEqual([]);
  expect(out.intervals.size).toBe(0);
});

it('before the server has it: "I\'m here" stops asking for 10 minutes after a "not there" answer, quietly', async () => {
  const { lib, intervals, named, clock } = setup();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const stop = lib.startOnlinePings();
  named('i_am_here')[0].answer(null, { code: 'PGRST202', message: 'Could not find the function public.i_am_here' }, 404);
  await flush();
  const [timer] = intervalsOf(intervals, 60_000);
  for (let n = 0; n < 9; n++) { clock.now += MINUTE; timer.callback(); }
  expect(named('i_am_here').length, 'nothing for 10 minutes').toBe(1);
  clock.now += MINUTE + SECOND;
  timer.callback();
  expect(named('i_am_here').length, 'then it tries once more').toBe(2);
  // A lost answer (no signal) is never an error on screen; the next minute just tries again.
  named('i_am_here')[1].fail(new TypeError('Network request failed'));
  await flush();
  clock.now += MINUTE;
  timer.callback();
  expect(named('i_am_here').length).toBe(3);
  expect(warn).not.toHaveBeenCalled();
  warn.mockRestore();
  stop();
});

// ---------------------------------------------------------------------------
// Which friends are online
// ---------------------------------------------------------------------------
it('a screen that shows it asks once, then every minute (one timer for all screens), and stops when the last one goes', async () => {
  const { lib, intervals, named } = setup();
  const stopChats = lib.watchFriendsOnline('me');
  expect(named('friends_online').length).toBe(1);
  named('friends_online')[0].answer([
    { friend_id: 'bob', seen_at: iso(START - 30 * SECOND) },
    { friend_id: 'cat', seen_at: iso(START - 7 * MINUTE) },
  ]);
  await flush();
  expect(shown(lib, 'me')).toEqual({ bob: 'Online now', cat: 'Active 7m ago' });
  // A second screen (a chat on top of the Chat list) shares the fresh copy and the one timer.
  const stopChat = lib.watchFriendsOnline('me');
  expect(named('friends_online').length).toBe(1);
  expect(intervalsOf(intervals, 60_000).length).toBe(1);
  intervalsOf(intervals, 60_000)[0].callback();
  expect(named('friends_online').length).toBe(2);
  named('friends_online')[1].answer([{ friend_id: 'cat', seen_at: iso(START) }]);
  await flush();
  expect(shown(lib, 'me')).toEqual({ cat: 'Online now' });
  stopChat();
  expect(intervalsOf(intervals, 60_000).length, 'the Chat list is still open').toBe(1);
  stopChats();
  expect(intervalsOf(intervals, 60_000)).toEqual([]);
});

it('in the background it stops asking, and asks again when the app comes back', async () => {
  const { lib, intervals, named, goTo, clock } = setup();
  const stop = lib.watchFriendsOnline('me');
  named('friends_online')[0].answer([]);
  await flush();
  goTo('background');
  expect(intervalsOf(intervals, 60_000)).toEqual([]);
  clock.now += 5 * MINUTE;
  goTo('active');
  expect(named('friends_online').length).toBe(2);
  expect(intervalsOf(intervals, 60_000).length).toBe(1);
  stop();
});

it('the words count up on the phone: "Online now", minutes, hours, "1d", then gone after 47 hours', async () => {
  const { lib, named, clock } = setup();
  const stop = lib.watchFriendsOnline('me');
  named('friends_online')[0].answer([{ friend_id: 'bob', seen_at: iso(START), seconds_ago: 0 }]);
  await flush();
  expect(shown(lib, 'me')).toEqual({ bob: 'Online now' });
  expect(lib.useFriendsOnline('me').get('bob').online).toBe(true);
  clock.now += 3 * MINUTE;
  expect(shown(lib, 'me')).toEqual({ bob: 'Active 3m ago' });
  expect(lib.useFriendsOnline('me').get('bob')).toEqual(away('3m'));
  // The screen keeps asking (every minute); each answer says the same time (seconds ago by the server's clock).
  const askAgain = async () => {
    lib.refreshFriendsOnline('me', true);
    named('friends_online').at(-1).answer([{ friend_id: 'bob', seconds_ago: Math.floor((clock.now - START) / SECOND) }]);
    await flush();
  };
  clock.now += 57 * MINUTE;
  await askAgain();
  expect(shown(lib, 'me')).toEqual({ bob: 'Active 1h ago' });
  clock.now += 23 * HOUR - 5 * MINUTE;
  await askAgain();
  clock.now += 5 * MINUTE - SECOND;
  expect(shown(lib, 'me')).toEqual({ bob: 'Active 23h ago' });
  clock.now += SECOND;
  expect(shown(lib, 'me')).toEqual({ bob: 'Active 1d ago' });
  clock.now += 23 * HOUR - 5 * MINUTE - SECOND;
  await askAgain();
  clock.now += 5 * MINUTE;
  expect(shown(lib, 'me')).toEqual({ bob: 'Active 1d ago' });
  clock.now += SECOND;
  expect(shown(lib, 'me')).toEqual({});
  stop();
});

it('a copy with no new answer for 10 minutes (no signal, or no screen asked) is not shown: the friend may have been on since', async () => {
  const { lib, intervals, named, clock } = setup();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const stop = lib.watchFriendsOnline('me');
  expect(lib.KEEP_COPY_FOR_MS).toBe(10 * MINUTE);
  named('friends_online')[0].answer([{ friend_id: 'bob', seconds_ago: 0 }, { friend_id: 'cat', seconds_ago: 3 * 3600 }]);
  await flush();
  const [timer] = intervalsOf(intervals, 60_000);
  // No signal: every minute's ask fails.
  for (let n = 1; n < 10; n++) {
    clock.now += MINUTE;
    timer.callback();
    named('friends_online').at(-1).fail(new TypeError('Network request failed'));
    await flush();
  }
  clock.now += MINUTE - 1;
  expect(shown(lib, 'me'), 'up to 10 minutes: what it last knew, counting up').toEqual({ bob: 'Active 9m ago', cat: 'Active 3h ago' });
  clock.now += 1;
  expect(shown(lib, 'me'), 'then nothing – not "Active 10m ago" for a friend who may be on right now').toEqual({});
  // The next answer brings it back.
  timer.callback();
  named('friends_online').at(-1).answer([{ friend_id: 'bob', seconds_ago: 5 }]);
  await flush();
  expect(shown(lib, 'me')).toEqual({ bob: 'Online now' });
  warn.mockRestore();
  stop();
});

it('each time knows when its words next change: right then (not a moment late), and less often for older times', () => {
  const { lib } = setup();
  const label = (at, now) => lib.presenceFor(at, now)?.label ?? null;
  const ages = [0, SECOND, 2 * MINUTE + 59 * SECOND, 3 * MINUTE, 3 * MINUTE + 1, 7 * MINUTE + 30 * SECOND, 59 * MINUTE + 59 * SECOND,
    HOUR, HOUR + 1, 90 * MINUTE, 23 * HOUR + 59 * MINUTE + 59 * SECOND, 24 * HOUR, 30 * HOUR + 17 * SECOND, 46 * HOUR + 59 * MINUTE + 59 * SECOND];
  for (let n = 0; n < 300; n++) ages.push(Math.floor(((n * 7919) % 1000) / 1000 * 47 * HOUR) + n);
  for (const age of ages) {
    const at = START - age;
    const wait = lib.nextChangeIn(at, START);
    expect(wait, `age ${age}`).toBeGreaterThan(0);
    expect(label(at, START + wait - 1), `the same words until then (age ${age})`).toBe(label(at, START));
    expect(label(at, START + wait), `new words right then (age ${age})`).not.toBe(label(at, START));
  }
  // The next change: "Online now" → 3 minutes; minutes → the next minute; hours → the next hour; "1d" → gone at 47h.
  expect(lib.nextChangeIn(START - 30 * SECOND, START)).toBe(2 * MINUTE + 30 * SECOND);
  expect(lib.nextChangeIn(START - (5 * MINUTE + 20 * SECOND), START)).toBe(40 * SECOND);
  expect(lib.nextChangeIn(START - (3 * HOUR + 20 * MINUTE), START)).toBe(40 * MINUTE);
  expect(lib.nextChangeIn(START - 30 * HOUR, START)).toBe(17 * HOUR);
  expect(lib.nextChangeIn(START - 47 * HOUR, START)).toBe(Infinity);
  // A time ahead of the phone's clock stays "Online now" until 3 minutes after it.
  expect(lib.nextChangeIn(START + 90 * SECOND, START)).toBe(4 * MINUTE + 30 * SECOND);
  expect(label(START + 90 * SECOND, START + 4 * MINUTE + 30 * SECOND - 1)).toBe('Online now');
  expect(label(START + 90 * SECOND, START + 4 * MINUTE + 30 * SECOND)).toBe('Active 3m ago');

  // For all the friends on screen: the soonest change (a quarter second after it), at least 30 seconds, at most an
  // hour – or when the copy gets too old to show (`shownUntil`).
  const redraw = (ages, shownUntil) => lib.nextRedrawIn(new Map(ages.map((age, i) => [`f${i}`, START - age])), START, shownUntil);
  expect(lib.SHORTEST_WAIT_MS).toBe(30 * SECOND);
  expect(redraw([30 * SECOND, 5 * HOUR])).toBe(2 * MINUTE + 30 * SECOND + 250);
  expect(redraw([5 * HOUR + 20 * MINUTE])).toBe(40 * MINUTE + 250);
  expect(redraw([5 * MINUTE + 20 * SECOND])).toBe(40 * SECOND + 250);
  expect(redraw([30 * HOUR]), 'only "1d": once an hour at most').toBe(HOUR);
  expect(redraw([3 * MINUTE - 100]), 'never sooner than 30 seconds').toBe(30 * SECOND);
  expect(redraw([5 * MINUTE + 50 * SECOND, 7 * MINUTE + 55 * SECOND])).toBe(30 * SECOND);
  expect(redraw([]), 'nobody').toBe(null);
  expect(redraw([47 * HOUR, 50 * HOUR]), 'all too old').toBe(null);
  // The copy gets too old to show in 10 minutes: drawn again then (everything goes).
  expect(redraw([30 * HOUR], START + 10 * MINUTE)).toBe(10 * MINUTE + 250);
  expect(redraw([5 * MINUTE + 20 * SECOND], START + 10 * MINUTE)).toBe(40 * SECOND + 250);
  expect(redraw([30 * HOUR], START), 'already too old: nothing to draw').toBe(null);
  expect(redraw([], START + 10 * MINUTE), 'nobody shown: nothing to draw').toBe(null);
});

it('with many friends the screen is drawn again at most twice a minute, and every change shows at most 30 seconds late', () => {
  const { lib } = setup();
  const label = (at, now) => lib.presenceFor(at, now)?.label ?? null;
  for (const count of [1, 5, 20, 40]) {
    // Friends seen at different seconds of the last 50 minutes, plus some hours and a day ago.
    const seen = new Map();
    for (let i = 0; i < count; i++) seen.set(`f${i}`, START - (((i * 7919) % 3000) * SECOND + (i % 4 === 3 ? (i % 30) * HOUR : 0)));
    const end = START + 10 * MINUTE;
    const draws = [START];
    for (let now = START; ;) {
      const wait = lib.nextRedrawIn(seen, now);
      if (wait === null || now + wait > end) break;
      now += wait;
      draws.push(now);
    }
    expect(draws.length - 1, `${count} friends: redraws in 10 minutes`).toBeLessThanOrEqual(20);
    // Every time a friend's words change, a redraw comes within 30¼ seconds (or the 10 minutes are over).
    for (const [id, at] of seen) {
      for (let now = START; ;) {
        const change = now + lib.nextChangeIn(at, now);
        if (!Number.isFinite(change) || change > end - 31 * SECOND) break;
        const drawn = draws.find((t) => t >= change);
        expect(drawn - change, `${id}: "${label(at, change)}" drawn late`).toBeLessThanOrEqual(30 * SECOND + 250);
        now = change;
      }
    }
  }
});

it('the screen sets one timer for the next change – a minute at most for "Active 5m ago", 10 minutes for "Active 1d ago"', async () => {
  const { lib, named, timeouts } = setup();
  const stop = lib.watchFriendsOnline('me');
  named('friends_online')[0].answer([{ friend_id: 'bob', seconds_ago: 30 * 3600 }]);
  await flush();
  const draw = (options) => {
    const before = new Set(timeouts.keys());
    lib.useFriendsOnline('me', false, options);
    return [...timeouts].filter(([id]) => !before.has(id)).map(([, timer]) => timer.ms);
  };
  // "1d" changes in 17 hours, but with no new answer the copy is too old in 10 minutes (the screen asks every minute,
  // so a new answer comes first and sets a new timer).
  expect(draw()).toEqual([10 * MINUTE + 250]);
  lib.refreshFriendsOnline('me', true);
  named('friends_online')[1].answer([{ friend_id: 'bob', seconds_ago: 3 * 3600 + 20 * 60 }, { friend_id: 'cat', seconds_ago: 5 * 60 + 20 }]);
  await flush();
  expect(draw()).toEqual([40 * SECOND + 250]);
  // A chat with Bob shows only Bob: Cat's next minute doesn't draw it again.
  expect(draw({ only: 'bob' })).toEqual([10 * MINUTE + 250]);
  expect(draw({ only: 'cat' })).toEqual([40 * SECOND + 250]);
  expect(draw({ only: 'dan' }), 'not in the answer').toEqual([]);
  // A screen that isn't on screen (the Chat page while the Camera shows) isn't drawn again.
  expect(draw({ draw: false })).toEqual([]);
  // Nobody to show: no timer at all.
  lib.refreshFriendsOnline('me', true);
  named('friends_online')[2].answer([]);
  await flush();
  expect(draw()).toEqual([]);
  stop();
});

it('the App Store app (commit 81b714a) hides anything older than an hour, so the 2-day server change can go first', async (context) => {
  let source;
  try {
    source = execFileSync('git', ['show', '81b714a:src/lib/online.ts'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    context.skip(); // a copy of the code without that commit
    return;
  }
  const folder = mkdtempSync(join(tmpdir(), 'online-81b714a-'));
  try {
    writeFileSync(join(folder, 'online.ts'), source);
    const calls = [];
    const supabase = { rpc: (name) => new Promise((resolve) => calls.push({ name, answer: (data) => resolve({ data, error: null, status: 200 }) })) };
    const react = { useSyncExternalStore: (_subscribe, read) => read(), useState: (initial) => [initial, () => {}], useEffect: () => {} };
    const AppState = { currentState: 'active', addEventListener: () => ({ remove() {} }) };
    const old = loadLibrary(join(folder, 'online'), { supabase, mocks: { react, 'react-native': { AppState } }, globals: { setInterval: () => 0, clearInterval() {} } });
    expect(old.ACTIVE_FOR_MS).toBe(HOUR);
    const stop = old.watchFriendsOnline('me');
    // The new server hands out up to 47 hours.
    calls[0].answer([
      { friend_id: 'bob', seconds_ago: 30 }, { friend_id: 'cat', seconds_ago: 59 * 60 },
      { friend_id: 'dan', seconds_ago: 3600 }, { friend_id: 'eve', seconds_ago: 3 * 3600 }, { friend_id: 'fay', seconds_ago: 46 * 3600 },
    ]);
    await flush();
    const seen = Object.fromEntries([...old.useFriendsOnline('me')].map(([id, p]) => [id, p.label]));
    expect(seen, 'exactly what it shows today').toEqual({ bob: 'Online now', cat: 'Active 59m ago' });
    stop();
  } finally { rmSync(folder, { recursive: true, force: true }); }
});

it('before the server has it: nothing is shown, nothing is logged, and it asks again only after 10 minutes', async () => {
  const { lib, intervals, named, clock } = setup();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const stop = lib.watchFriendsOnline('me');
  named('friends_online')[0].answer(null, { code: 'PGRST202', message: 'Could not find the function public.friends_online' }, 404);
  await flush();
  expect(shown(lib, 'me')).toEqual({});
  const [timer] = intervalsOf(intervals, 60_000);
  for (let n = 0; n < 9; n++) { clock.now += MINUTE; timer.callback(); }
  // Opening another screen doesn't ask either.
  lib.watchFriendsOnline('me')();
  expect(named('friends_online').length).toBe(1);
  clock.now += MINUTE + SECOND;
  timer.callback();
  expect(named('friends_online').length).toBe(2);
  expect(warn).not.toHaveBeenCalled();
  warn.mockRestore();
  stop();
});

it('another failure (no signal) keeps what is shown and only says so in the log', async () => {
  const { lib, intervals, named } = setup();
  const stop = lib.watchFriendsOnline('me');
  named('friends_online')[0].answer([{ friend_id: 'bob', seen_at: iso(START) }]);
  await flush();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  intervalsOf(intervals, 60_000)[0].callback();
  named('friends_online')[1].answer(null, { code: '57014', message: 'canceling statement due to statement timeout' }, 500);
  await flush();
  expect(shown(lib, 'me')).toEqual({ bob: 'Online now' });
  expect(warn).toHaveBeenCalledTimes(1);
  warn.mockRestore();
  stop();
});

it('another account on the phone never sees the old account\'s friends, even from a late answer', async () => {
  const { lib, named } = setup();
  const stopOld = lib.watchFriendsOnline('old');
  stopOld();
  const stopNew = lib.watchFriendsOnline('new');
  expect(shown(lib, 'new')).toEqual({});
  // The old account's answer comes in late.
  named('friends_online')[0].answer([{ friend_id: 'bob', seen_at: iso(START) }]);
  await flush();
  expect(shown(lib, 'new')).toEqual({});
  expect(shown(lib, 'old')).toEqual({});
  stopNew();
});

it('rows that make no sense are left out', async () => {
  const { lib, named } = setup();
  const result = lib.fetchFriendsOnline();
  named('friends_online')[0].answer([
    { friend_id: 'bob', seen_at: iso(START) }, null, { friend_id: 7, seen_at: iso(START) }, { friend_id: 'cat' },
    { friend_id: 'dan', seen_at: 'yesterday-ish' }, { friend_id: 'eve', seconds_ago: -5 }, { friend_id: 'fay', seconds_ago: 'soon' },
  ]);
  expect([...(await result).keys()]).toEqual(['bob']);
});

it('"how long ago" comes from the server\'s clock, so a phone whose clock is wrong still shows it right', async () => {
  // This phone's clock is 3 minutes fast. The friend's app saved a time 20 seconds ago (by the server's clock).
  const fast = setup();
  const stopFast = fast.lib.watchFriendsOnline('me');
  const serverNow = START - 3 * MINUTE;
  fast.named('friends_online')[0].answer([{ friend_id: 'bob', seen_at: iso(serverNow - 20 * SECOND), seconds_ago: 20 }]);
  await flush();
  expect(shown(fast.lib, 'me')).toEqual({ bob: 'Online now' });
  fast.clock.now += 3 * MINUTE;
  expect(shown(fast.lib, 'me'), 'then it counts up on the phone').toEqual({ bob: 'Active 3m ago' });
  stopFast();

  // This phone's clock is 10 minutes slow. The friend closed the app 9 minutes ago.
  const slow = setup();
  const stopSlow = slow.lib.watchFriendsOnline('me');
  slow.named('friends_online')[0].answer([{ friend_id: 'bob', seen_at: iso(START + MINUTE), seconds_ago: 9 * 60 }]);
  await flush();
  expect(shown(slow.lib, 'me')).toEqual({ bob: 'Active 9m ago' });
  stopSlow();

  // Hours and days too. This phone's clock is a whole day behind: seen_at looks like tomorrow, but the server says
  // 3 hours ago and 46 hours 59 minutes ago.
  const behind = setup();
  const stopBehind = behind.lib.watchFriendsOnline('me');
  behind.named('friends_online')[0].answer([
    { friend_id: 'bob', seen_at: iso(START + 21 * HOUR), seconds_ago: 3 * 3600 },
    { friend_id: 'cat', seen_at: iso(START - 23 * HOUR), seconds_ago: 47 * 3600 - 60 },
  ]);
  await flush();
  expect(shown(behind.lib, 'me')).toEqual({ bob: 'Active 3h ago', cat: 'Active 1d ago' });
  behind.clock.now += MINUTE;
  expect(shown(behind.lib, 'me'), 'a minute later the 47 hours are up').toEqual({ bob: 'Active 3h ago' });
  stopBehind();

  // This phone's clock is 2 hours fast: seen_at looks 2 hours older than it is, but the server says 23h 30m ago.
  const ahead = setup();
  const stopAhead = ahead.lib.watchFriendsOnline('me');
  ahead.named('friends_online')[0].answer([{ friend_id: 'bob', seen_at: iso(START - 25 * HOUR - 30 * MINUTE), seconds_ago: 23 * 3600 + 30 * 60 }]);
  await flush();
  expect(shown(ahead.lib, 'me')).toEqual({ bob: 'Active 23h ago' });
  ahead.clock.now += 9 * MINUTE;
  expect(shown(ahead.lib, 'me')).toEqual({ bob: 'Active 23h ago' });
  // 30 minutes later the screen has asked again: still by the server's clock.
  ahead.clock.now += 21 * MINUTE;
  ahead.lib.refreshFriendsOnline('me', true);
  ahead.named('friends_online')[1].answer([{ friend_id: 'bob', seen_at: iso(START - 25 * HOUR - 30 * MINUTE), seconds_ago: 24 * 3600 }]);
  await flush();
  expect(shown(ahead.lib, 'me')).toEqual({ bob: 'Active 1d ago' });
  stopAhead();
});

it('an older server answer without seconds_ago still works (from seen_at)', async () => {
  const { lib, named } = setup();
  const result = lib.fetchFriendsOnline();
  named('friends_online')[0].answer([{ friend_id: 'bob', seen_at: iso(START - 5 * MINUTE) }]);
  expect([...(await result)]).toEqual([['bob', START - 5 * MINUTE]]);
});

// ---------------------------------------------------------------------------
// The switch
// ---------------------------------------------------------------------------
it('the switch: reads on/off, hides when the server has no answer, and saves with the account the screen is for', async () => {
  const { lib, named } = setup();
  const on = lib.fetchShowOnline();
  named('my_show_online')[0].answer(true);
  expect(await on).toBe(true);
  const off = lib.fetchShowOnline();
  named('my_show_online')[1].answer(false);
  expect(await off).toBe(false);
  const missing = lib.fetchShowOnline();
  named('my_show_online')[2].answer(null, { code: 'PGRST202', message: 'not here' }, 404);
  expect(await missing).toBe(null);
  const lost = lib.fetchShowOnline();
  named('my_show_online')[3].fail(new TypeError('Network request failed'));
  expect(await lost).toBe(null);

  const save = lib.setShowOnline('me', false);
  expect(named('set_show_online')[0].args).toEqual({ show: false, expected_user_id: 'me' });
  named('set_show_online')[0].answer(false);
  expect(await save).toBe(false);
  const refused = lib.setShowOnline('me', true);
  named('set_show_online')[1].answer(null, { code: 'P0001', message: 'Your login has changed - please try again' });
  await expect(refused).rejects.toMatchObject({ message: 'Your login has changed - please try again', code: 'P0001' });
});

it('turning the switch back on says "I\'m here" straight away (turning it off deleted your time); off does not', async () => {
  const { lib, named } = setup();
  const off = lib.setShowOnline('me', false);
  named('set_show_online')[0].answer(false);
  await off;
  await flush();
  expect(named('i_am_here')).toEqual([]);
  const on = lib.setShowOnline('me', true);
  expect(named('i_am_here'), 'not before the server saved it').toEqual([]);
  named('set_show_online')[1].answer(true);
  await on;
  await flush();
  expect(named('i_am_here').length).toBe(1);
  // A refused save says nothing.
  const refused = lib.setShowOnline('me', true);
  named('set_show_online')[2].answer(null, { code: 'P0001', message: 'Your login has changed - please try again' });
  await expect(refused).rejects.toThrow();
  expect(named('i_am_here').length).toBe(1);
});

it('turning the switch off takes every friend\'s dot away at once (and a late older answer cannot bring them back)', async () => {
  const { lib, intervals, named } = setup();
  const stop = lib.watchFriendsOnline('me');
  named('friends_online')[0].answer([{ friend_id: 'bob', seen_at: iso(START) }]);
  await flush();
  // An ask that is still on its way when you turn it off.
  intervalsOf(intervals, 60_000)[0].callback();
  const off = lib.setShowOnline('me', false);
  named('set_show_online')[0].answer(false);
  await off;
  expect(shown(lib, 'me')).toEqual({});
  named('friends_online')[1].answer([{ friend_id: 'bob', seen_at: iso(START) }]);
  await flush();
  expect(shown(lib, 'me')).toEqual({});
  // The next screen asks again straight away (the copy counts as old now).
  lib.watchFriendsOnline('me')();
  expect(named('friends_online').length).toBe(3);
  stop();
});

// ---------------------------------------------------------------------------
// Two phones and a pretend server, with the real timers (minute "I'm here", minute asking) running
// ---------------------------------------------------------------------------
// The friend's phone and your phone each run their own copy of src/lib/online.ts. The pretend server keeps one time
// for the friend and, like 20270108000000_online.sql, saves a new one only if the last is 30 seconds old or more (and,
// like 20270110000000_online_two_days.sql, hands it out for 47 hours).
// Time moves one second at a time; every timer that is due goes off.
function twoPhones({ yourClockOff = 0 } = {}) {
  const real = { now: START };
  const timers = new Map();
  let nextId = 0;
  const phone = (clockOff) => {
    class FakeDate extends Date {
      constructor(...args) { super(...(args.length ? args : [real.now + clockOff])); }
      static now() { return real.now + clockOff; }
    }
    const app = { currentState: 'active', listeners: new Set() };
    const AppState = {
      get currentState() { return app.currentState; },
      addEventListener: (_event, listener) => { app.listeners.add(listener); return { remove: () => app.listeners.delete(listener) }; },
    };
    const goTo = (next) => { app.currentState = next; [...app.listeners].forEach((listener) => listener(next)); };
    const globals = {
      Date: FakeDate,
      setInterval: (callback, ms) => { const id = ++nextId; timers.set(id, { callback, ms, next: real.now + ms }); return id; },
      clearInterval: (id) => { timers.delete(id); },
    };
    return { AppState, goTo, globals };
  };
  let saved = null; // the friend's time on the server (the server's clock = the real time)
  const answer = (data) => Promise.resolve({ data, error: null, status: 200 });
  const supabase = {
    rpc(name) {
      if (name === 'i_am_here') {
        if (saved === null || real.now - saved >= 30 * SECOND) saved = real.now;
        return answer(true);
      }
      if (name === 'friends_online') {
        const rows = saved !== null && real.now - saved < 47 * HOUR
          ? [{ friend_id: 'friend', seen_at: iso(saved), seconds_ago: Math.floor((real.now - saved) / SECOND) }]
          : [];
        return answer(rows);
      }
      return answer(null);
    },
  };
  const react = { useSyncExternalStore: (_subscribe, read) => read(), useState: (initial) => [initial, () => {}], useEffect: () => {} };
  const theirs = phone(0);
  const yours = phone(yourClockOff);
  const friend = loadLibrary('online', { supabase, mocks: { react, 'react-native': { AppState: theirs.AppState } }, globals: theirs.globals });
  const you = loadLibrary('online', { supabase, mocks: { react, 'react-native': { AppState: yours.AppState } }, globals: yours.globals });
  const settle = async () => { for (let n = 0; n < 20; n++) await null; };
  // Moves time on to `until` (seconds after the start), one second at a time; `each(second)` looks at your screen.
  async function runTo(until, each) {
    while (real.now < START + until * SECOND) {
      real.now += SECOND;
      for (;;) {
        const due = [...timers.values()].filter((timer) => timer.next <= real.now).sort((a, b) => a.next - b.next)[0];
        if (!due) break;
        due.next += due.ms;
        due.callback();
        await settle();
      }
      await settle();
      each?.((real.now - START) / SECOND);
    }
  }
  const at = async (second) => runTo(second);
  return { friend, you, theirs, yours, runTo, at, settle, seenFor: () => you.useFriendsOnline('you').get('friend') ?? null };
}

it('two phones: a friend with the app open never blinks to "Active Xm ago", even after Control Center or Face ID', async () => {
  const blinks = [];
  for (let opened = 0; opened < 60; opened += 3) {
    for (let blip = 60; blip < 180; blip += 3) {
      const world = twoPhones();
      const stopFriend = world.friend.startOnlinePings();
      await world.settle();
      let stopYou = null;
      await world.runTo(6 * 60, (second) => {
        // You open the Chat list at `opened`; the friend pulls down Control Center at `blip` for a second.
        if (second === opened + 1) { stopYou = world.you.watchFriendsOnline('you'); return; }
        if (second === blip) world.theirs.goTo('inactive');
        if (second === blip + 1) world.theirs.goTo('active');
        if (stopYou && second > opened + 1 && world.seenFor()?.online !== true) blinks.push({ opened, blip, second, shown: world.seenFor()?.label });
      });
      stopYou?.();
      stopFriend();
    }
  }
  expect(blinks.slice(0, 3)).toEqual([]);
});

it('two phones: when the friend closes the app, "Online now" goes within a few minutes – whatever your clock says', async () => {
  for (const yourClockOff of [0, 3 * MINUTE, -10 * MINUTE]) {
    const world = twoPhones({ yourClockOff });
    const stopFriend = world.friend.startOnlinePings();
    await world.settle();
    const stopYou = world.you.watchFriendsOnline('you');
    await world.settle();
    const seen = [];
    await world.runTo(5 * 60, () => seen.push(world.seenFor()?.online));
    expect(seen.every((online) => online === true), `open the whole time (your clock ${yourClockOff / MINUTE}m off)`).toBe(true);
    world.theirs.goTo('background');
    // The last time saved is at most a minute old; then "Online now" lasts 3 minutes, and you ask once a minute.
    await world.runTo(5 * 60 + 60 + 180 + 60 + 5);
    expect(world.seenFor(), `closed (your clock ${yourClockOff / MINUTE}m off)`).toMatchObject({ online: false });
    expect(world.seenFor().label).toMatch(/^Active [3-5]m ago$/);
    stopYou();
    stopFriend();
  }
});
