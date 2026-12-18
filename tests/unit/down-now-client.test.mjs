import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

// Down now 🟢 in the app (src/lib/downNow.ts), with a stand-in clock, stand-in timers and a pretend Supabase where
// every load and every tap waits until the test answers it. The server's own rules (friends only, 1 hour, 10 an
// hour) are in tests/database/down-now.test.mjs.
//
// Since the Plans tab (18 Dec 2026) the file has two switches. DOWN_NOW_SHOWN (off) is for the old places and their
// old names (useDownNow, setDownNow, …: 1 hour). DOWN_ON_PLANS_TAB (on) is for the Plans tab and Home's thin bar and
// their new names (useDown, setDown, …: 3 hours). The first part of this file checks the old names with the old
// switch turned back on; the part at the end checks the app as it really is.

const MIGRATION = 'supabase/migrations/20270104000000_down_now.sql';
const START = Date.parse('2026-11-27T18:00:00.000Z');
const MINUTE = 60_000;
const iso = (ms) => new Date(ms).toISOString();

// `server`: what the plans list has shown about the Plans tab's database change (the note at the top of
// src/lib/plans.ts) – 'here' (the usual case), 'missing' (the server hasn't got it yet) or 'unknown' (the plans list
// hasn't answered yet).
function setup({ shown = true, tab = true, server = 'here' } = {}) {
  const clock = { now: START };
  class FakeDate extends Date {
    constructor(...args) { super(...(args.length ? args : [clock.now])); }
    static now() { return clock.now; }
  }
  // Timers that only run when the test says so.
  const timers = [];
  const intervals = new Map();
  let nextId = 0;
  const globals = {
    Date: FakeDate,
    setTimeout: (callback, ms) => { const id = ++nextId; timers.push({ id, callback, ms }); return id; },
    clearTimeout: (id) => { const at = timers.findIndex((timer) => timer.id === id); if (at !== -1) timers.splice(at, 1); },
    setInterval: (callback, ms) => { const id = ++nextId; intervals.set(id, { callback, ms }); return id; },
    clearInterval: (id) => { intervals.delete(id); },
  };

  const loads = [];
  const taps = [];
  const channels = [];
  const removed = [];
  const supabase = {
    from(table) {
      expect(table).toBe('down_now');
      return {
        select(columns) {
          return new Promise((resolve) => loads.push({ columns, answer: (data, error = null, status = error ? 400 : 200) => resolve({ data, error, status }) }));
        },
      };
    },
    rpc(name, args) {
      return new Promise((resolve, reject) => taps.push({ name, args, answer: (data, error = null, status = error ? 400 : 200) => resolve({ data, error, status }), fail: reject }));
    },
    channel(name) {
      const channel = { name, bindings: [], on(kind, filter, callback) { this.bindings.push({ kind, filter, callback }); return this; }, subscribe() { return this; } };
      channels.push(channel);
      return channel;
    },
    removeChannel(channel) { removed.push(channel); },
  };
  const react = {
    useSyncExternalStore: (_subscribe, read) => read(),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: (effect) => { effect(); },
  };
  // Down now is switched off in the app since 8 Dec 2026 (DOWN_NOW_SHOWN). These tests switch it back on, so it stays
  // safe to bring back; the test at the end checks the switched-off app.
  // Coming back to the app (only the Plans tab's useDown listens for it).
  const appListeners = new Set();
  const reactNative = {
    AppState: { addEventListener: (_kind, callback) => { appListeners.add(callback); return { remove() { appListeners.delete(callback); } }; } },
  };
  const rewrite = (source, path) => tabSwitch(shown ? switchedOn(source, path) : source, path, tab);
  // A stand-in for the note in src/lib/plans.ts with the same four names downNow.ts reads (the real one is checked
  // in plans-client.test.mjs). `plansTab.answer(true | false)` is the plans list answering.
  const plansTab = {
    state: server,
    rechecks: 0,
    answer(here) { this.state = here ? 'here' : 'missing'; },
    plansTabHere: () => plansTab.state === 'here',
    plansTabVersion: () => plansTab.state,
    subscribePlansTab: () => () => {},
    recheckPlansTab: () => { plansTab.rechecks += 1; if (plansTab.state !== 'missing') return false; plansTab.state = 'unknown'; return true; },
  };
  const lib = loadLibrary('downNow', { supabase, mocks: { react, 'react-native': reactNative, './plans': plansTab }, globals, rewrite });
  return { lib, clock, timers, intervals, loads, taps, channels, removed, appListeners, plansTab };
}

const TAB_ON = 'export const DOWN_ON_PLANS_TAB: boolean = true;';
function tabSwitch(source, path, on) {
  if (!path.endsWith('downNow.ts')) return source;
  if (!source.includes(TAB_ON)) throw new Error('DOWN_ON_PLANS_TAB is not switched on in src/lib/downNow.ts');
  return on ? source : source.replace(TAB_ON, 'export const DOWN_ON_PLANS_TAB: boolean = false;');
}

const OFF = 'export const DOWN_NOW_SHOWN: boolean = false;';
function switchedOn(source, path) {
  if (!path.endsWith('downNow.ts')) return source;
  if (!source.includes(OFF)) throw new Error('DOWN_NOW_SHOWN is not switched off in src/lib/downNow.ts');
  return source.replace(OFF, 'export const DOWN_NOW_SHOWN: boolean = true;');
}

const flush = async () => { for (let n = 0; n < 5; n++) await new Promise((resolve) => setImmediate(resolve)); };
const row = (id, userId, until) => ({ id, user_id: userId, until });
const plain = (value) => JSON.parse(JSON.stringify(value));
// What a screen sees (without loading anything itself).
const seen = (lib, me) => {
  const down = lib.useDownNow(me, false);
  return { available: down.available, mine: down.mine, friends: Object.fromEntries(down.friends) };
};

it('asks for exactly id, user_id and until, and gives back the rows (or null when the server has no Down now)', async () => {
  const { lib, loads } = setup();
  const rows = lib.fetchDownNow();
  expect(loads[0].columns).toBe('id, user_id, until');
  loads[0].answer([row('r1', 'bob', iso(START + 30 * MINUTE))]);
  expect(plain(await rows)).toEqual([row('r1', 'bob', iso(START + 30 * MINUTE))]);

  const missing = lib.fetchDownNow();
  loads[1].answer(null, { code: 'PGRST205', message: "Could not find the table 'public.down_now'" }, 404);
  expect(await missing).toBe(null);

  const broken = lib.fetchDownNow();
  loads[2].answer(null, { code: '57014', message: 'canceling statement due to statement timeout' }, 500);
  await expect(broken).rejects.toMatchObject({ code: '57014' });
});

it('turning on and off sends exactly the arguments the server function takes', async () => {
  const { lib, taps, loads } = setup();
  const on = lib.setDownNow('me', true);
  taps[0].answer(iso(START + 60 * MINUTE));
  await on;
  loads[0]?.answer([row('r1', 'me', iso(START + 60 * MINUTE))]);
  const off = lib.setDownNow('me', false);
  taps[1].answer(null);
  await off;
  expect(taps.map((tap) => [tap.name, plain(tap.args)])).toEqual([
    ['set_down_now', { turn_on: true, expected_user_id: 'me' }],
    ['set_down_now', { turn_on: false, expected_user_id: 'me' }],
  ]);
  const sql = readFileSync(MIGRATION, 'utf8');
  const match = sql.match(/create or replace function public\.set_down_now\(([^)]*)\)/);
  expect(match).toBeTruthy();
  const params = match[1].split(',').map((p) => p.trim().split(/\s+/)[0]);
  expect(params.sort()).toEqual(Object.keys(taps[0].args).sort());
  // The app's limit is the server's.
  expect(sql).toContain(`if used > ${lib.DOWN_NOW_LIMIT} then`);
});

it.each([
  ['PGRST205', 404], // no table yet (PostgREST)
  ['42P01', 404], // no table yet (the database)
  ['42501', 401], // the emergency off switch (no permission to read)
  ['PGRST202', 404], // no function yet
  ['42883', 404],
  [undefined, 404], // just "not found"
])('a server without Down now (%s, %s) hides it quietly and opens no live channel', async (code, status) => {
  const { lib, loads, channels } = setup();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const stop = lib.listenForDownNow('me');
  loads[0].answer(null, { code, message: 'not here' }, status);
  await flush();
  expect(seen(lib, 'me').available).toBe(false);
  expect(channels).toEqual([]);
  expect(warn).not.toHaveBeenCalled();
  warn.mockRestore();
  stop();
});

it('another failure (no signal) keeps what is shown and says so in the log only', async () => {
  const { lib, loads, clock } = setup();
  const first = lib.refreshDownNow('me', true);
  loads[0].answer([row('r1', 'bob', iso(START + 40 * MINUTE))]);
  await first;
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  clock.now += 31_000;
  const again = lib.refreshDownNow('me');
  loads[1].answer(null, { message: 'Network request failed' }, 0);
  await expect(again).resolves.toBe(undefined);
  expect(warn).toHaveBeenCalledTimes(1);
  warn.mockRestore();
  expect(seen(lib, 'me')).toEqual({ available: true, mine: null, friends: { bob: iso(START + 40 * MINUTE) } });
});

it('loads again only after 30 seconds unless forced, and a slow older answer never replaces a newer one', async () => {
  const { lib, loads, clock } = setup();
  const first = lib.refreshDownNow('me');
  expect(lib.refreshDownNow('me')).toBe(first); // two screens opening at once share one load
  loads[0].answer([row('r1', 'bob', iso(START + 40 * MINUTE))]);
  await first;
  await lib.refreshDownNow('me');
  expect(loads).toHaveLength(1);
  clock.now += 31_000;
  void lib.refreshDownNow('me');
  expect(loads).toHaveLength(2);

  const newer = lib.refreshDownNow('me', true); // e.g. a live update: Bob turned theirs off
  loads[2].answer([]);
  await newer;
  loads[1].answer([row('r1', 'bob', iso(START + 40 * MINUTE))]);
  await flush();
  expect(seen(lib, 'me').friends).toEqual({});
});

it('your own and your friends\' are kept apart, and only ones still on are shown', async () => {
  const { lib, loads, clock } = setup();
  const load = lib.refreshDownNow('me', true);
  loads[0].answer([row('r1', 'me', iso(START + 50 * MINUTE)), row('r2', 'bob', iso(START + 5 * MINUTE)), row('r3', 'cara', iso(START + 59 * MINUTE))]);
  await load;
  expect(seen(lib, 'me')).toEqual({ available: true, mine: iso(START + 50 * MINUTE), friends: { bob: iso(START + 5 * MINUTE), cara: iso(START + 59 * MINUTE) } });
  clock.now += 6 * MINUTE; // Bob's hour is over (before the next load)
  expect(seen(lib, 'me').friends).toEqual({ cara: iso(START + 59 * MINUTE) });
  clock.now += 50 * MINUTE; // and now yours too
  expect(seen(lib, 'me').mine).toBe(null);
});

it('turning on shows at once, then the server\'s time; it loads once more for the new row', async () => {
  const { lib, taps, loads } = setup();
  const before = lib.refreshDownNow('me', true);
  loads[0].answer([]);
  await before;
  const on = lib.setDownNow('me', true);
  expect(seen(lib, 'me').mine).toBe(iso(START + 60 * MINUTE)); // straight away
  const serverUntil = iso(START + 60 * MINUTE - 1500);
  taps[0].answer(serverUntil);
  await expect(on).resolves.toBe(serverUntil);
  expect(seen(lib, 'me').mine).toBe(serverUntil);
  expect(loads).toHaveLength(2);
  loads[1].answer([row('mine-1', 'me', serverUntil)]);
  await flush();
  expect(seen(lib, 'me').mine).toBe(serverUntil);

  // Off: gone at once, and the server's "null" keeps it off.
  const off = lib.setDownNow('me', false);
  expect(seen(lib, 'me').mine).toBe(null);
  taps[1].answer(null);
  await expect(off).resolves.toBe(null);
  expect(seen(lib, 'me').mine).toBe(null);
});

it('a "no" from the server puts it back the way it was and throws the server\'s words and code', async () => {
  const { lib, taps, loads } = setup();
  const before = lib.refreshDownNow('me', true);
  loads[0].answer([]);
  await before;
  const on = lib.setDownNow('me', true);
  expect(seen(lib, 'me').mine).not.toBe(null);
  const limit = "You've turned on Down now a lot this hour – try again a bit later.";
  taps[0].answer(null, { code: 'P0001', message: limit });
  await expect(on).rejects.toMatchObject({ message: limit, code: 'P0001' });
  expect(seen(lib, 'me')).toEqual({ available: true, mine: null, friends: {} });
  expect(loads).toHaveLength(1); // nothing new to load after a "no"

  // Turning off that the server refuses keeps it on.
  const load = lib.refreshDownNow('me', true);
  loads[1].answer([row('r1', 'me', iso(START + 30 * MINUTE))]);
  await load;
  const off = lib.setDownNow('me', false);
  expect(seen(lib, 'me').mine).toBe(null);
  taps[1].answer(null, { code: 'P0001', message: 'Your login has changed - please try again' });
  await expect(off).rejects.toMatchObject({ message: 'Your login has changed - please try again', code: 'P0001' });
  expect(seen(lib, 'me').mine).toBe(iso(START + 30 * MINUTE));
  expect(loads).toHaveLength(2); // a clear "no": nothing to check again
});

it('an answer that got lost (no signal, or too late) puts it back, then asks the server what is really true', async () => {
  const { lib, taps, loads, clock } = setup();
  const before = lib.refreshDownNow('me', true);
  loads[0].answer([]);
  await before;

  // The phone gave up waiting (no code, status 0), but the server did turn it on.
  const on = lib.setDownNow('me', true);
  taps[0].answer(null, { message: 'AbortError: Aborted' }, 0);
  await expect(on).rejects.toMatchObject({ message: 'AbortError: Aborted' });
  expect(seen(lib, 'me').mine).toBe(null); // back to how it was…
  expect(loads).toHaveLength(2); // …and it asks straight away (not waiting 30 seconds)
  loads[1].answer([row('r1', 'me', iso(START + 60 * MINUTE))]);
  await flush();
  expect(seen(lib, 'me').mine).toBe(iso(START + 60 * MINUTE)); // the truth: it's on

  // No answer at all (the request itself failed), turning it off: back to on, then checked again.
  clock.now += MINUTE;
  const off = lib.setDownNow('me', false);
  taps[1].fail(new Error('Network request failed'));
  await expect(off).rejects.toMatchObject({ message: 'Network request failed' });
  expect(seen(lib, 'me').mine).toBe(iso(START + 60 * MINUTE));
  expect(loads).toHaveLength(3);
  loads[2].answer([]); // the server did turn it off
  await flush();
  expect(seen(lib, 'me').mine).toBe(null);

  // A gateway that gave up (504, no code) may have saved it too.
  const again = lib.setDownNow('me', true);
  taps[2].answer(null, { message: 'Gateway Timeout' }, 504);
  await expect(again).rejects.toMatchObject({ message: 'Gateway Timeout' });
  expect(loads).toHaveLength(4);
});

it('a tap whose request itself fails (no answer at all) also puts it back', async () => {
  const { lib, taps, loads } = setup();
  const before = lib.refreshDownNow('me', true);
  loads[0].answer([]);
  await before;
  const on = lib.setDownNow('me', true);
  expect(seen(lib, 'me').mine).not.toBe(null);
  taps[0].fail(new Error('Network request failed'));
  await expect(on).rejects.toMatchObject({ message: 'Network request failed' });
  expect(seen(lib, 'me').mine).toBe(null);
  // And the next tap works (it isn't stuck "busy").
  const again = lib.setDownNow('me', true);
  expect(taps).toHaveLength(2);
  taps[1].answer(iso(START + 60 * MINUTE));
  await expect(again).resolves.toBe(iso(START + 60 * MINUTE));
});

it('a server without the function hides Down now and says so in plain words', async () => {
  const { lib, taps, loads } = setup();
  const before = lib.refreshDownNow('me', true);
  loads[0].answer([]);
  await before;
  const on = lib.setDownNow('me', true);
  taps[0].answer(null, { code: 'PGRST202', message: 'Could not find the function public.set_down_now' }, 404);
  await expect(on).rejects.toMatchObject({ message: "Down now isn't available right now.", code: 'PGRST202' });
  expect(seen(lib, 'me').available).toBe(false);
});

it('a second tap while the first is still going sends nothing more', async () => {
  const { lib, taps } = setup();
  const first = lib.setDownNow('me', true);
  const second = lib.setDownNow('me', false);
  expect(taps).toHaveLength(1);
  await expect(second).resolves.toBe(iso(START + 60 * MINUTE)); // still the first tap's (on)
  taps[0].answer(iso(START + 60 * MINUTE));
  await first;
});

it('a load that answers while you are turning it on never flips your own back', async () => {
  const { lib, taps, loads } = setup();
  const on = lib.setDownNow('me', true);
  const load = lib.refreshDownNow('me', true); // asked before the server saved it
  loads[0].answer([row('r2', 'bob', iso(START + 20 * MINUTE))]);
  await load;
  expect(seen(lib, 'me')).toEqual({ available: true, mine: iso(START + 60 * MINUTE), friends: { bob: iso(START + 20 * MINUTE) } });
  taps[0].answer(iso(START + 60 * MINUTE));
  await on;
  expect(seen(lib, 'me').mine).toBe(iso(START + 60 * MINUTE));
});

it('another account never sees the previous account\'s Down now, not even from a load still on its way', async () => {
  const { lib, loads } = setup();
  const first = lib.refreshDownNow('alice', true);
  loads[0].answer([row('r1', 'alice', iso(START + 10 * MINUTE)), row('r2', 'bob', iso(START + 10 * MINUTE))]);
  await first;
  expect(seen(lib, 'alice').friends).toEqual({ bob: iso(START + 10 * MINUTE) });

  const late = lib.refreshDownNow('alice', true);
  const switched = lib.refreshDownNow('zed'); // logged out, and zed logged in
  expect(seen(lib, 'zed')).toEqual({ available: false, mine: null, friends: {} });
  expect(seen(lib, 'alice')).toEqual({ available: false, mine: null, friends: {} });
  loads[1].answer([row('r1', 'alice', iso(START + 10 * MINUTE)), row('r2', 'bob', iso(START + 10 * MINUTE))]);
  await late;
  expect(seen(lib, 'zed')).toEqual({ available: false, mine: null, friends: {} });
  loads[2].answer([row('r9', 'yan', iso(START + 10 * MINUTE))]);
  await switched;
  expect(seen(lib, 'zed')).toEqual({ available: true, mine: null, friends: { yan: iso(START + 10 * MINUTE) } });
});

it('live updates: a removed row nobody here knew about is ignored; a burst makes one load', async () => {
  const { lib, loads, timers } = setup();
  const load = lib.refreshDownNow('me', true);
  loads[0].answer([row('known', 'bob', iso(START + 10 * MINUTE))]);
  await load;

  lib.downNowChanged('me', { eventType: 'DELETE', old: { id: 'a-stranger-row' } });
  lib.downNowChanged('me', { eventType: 'DELETE', old: {} });
  expect(timers).toHaveLength(0);

  lib.downNowChanged('me', { eventType: 'INSERT', new: {}, old: {} });
  lib.downNowChanged('me', { eventType: 'INSERT', new: {}, old: {} });
  lib.downNowChanged('me', { eventType: 'DELETE', old: { id: 'known' } });
  expect(timers).toHaveLength(1);
  expect(timers[0].ms).toBe(800);
  timers.shift().callback();
  expect(loads).toHaveLength(2);
  loads[1].answer([]);
  await flush();
  expect(seen(lib, 'me').friends).toEqual({});

  // After that load the row isn't known any more, so another "removed" update for it does nothing.
  lib.downNowChanged('me', { eventType: 'DELETE', old: { id: 'known' } });
  expect(timers).toHaveLength(0);
  // Another account's screen ignores it all.
  lib.downNowChanged('someone-else', { eventType: 'INSERT', new: {}, old: {} });
  expect(timers).toHaveLength(0);
});

it('each listener has its own channel on the down_now table only, plus a load every minute; stop ends both', async () => {
  const { lib, loads, channels, removed, intervals } = setup();
  const stopOne = lib.listenForDownNow('me');
  expect(loads).toHaveLength(1);
  loads[0].answer([]);
  await flush();
  const stopTwo = lib.listenForDownNow('me');
  loads[1].answer([]);
  await flush();
  expect(channels.map((channel) => channel.name)).toEqual(['down-now-me-1', 'down-now-me-2']);
  for (const channel of channels) {
    expect(channel.bindings.map((binding) => [binding.kind, plain(binding.filter)])).toEqual([
      ['postgres_changes', { event: '*', schema: 'public', table: 'down_now' }],
    ]);
  }
  expect([...intervals.values()].map((interval) => interval.ms)).toEqual([60_000, 60_000]);

  // The minute's load is forced (even if one was just made).
  [...intervals.values()][0].callback();
  expect(loads).toHaveLength(3);
  loads[2].answer([]);
  await flush();
  expect(channels).toHaveLength(2); // no extra channel

  stopOne();
  stopTwo();
  expect(removed).toEqual(channels);
  expect(intervals.size).toBe(0);
});

it('stopping before the first load answers never opens a channel; a server that gets Down now later opens one', async () => {
  const { lib, loads, channels, intervals } = setup();
  const stop = lib.listenForDownNow('me');
  stop();
  loads[0].answer([]);
  await flush();
  expect(channels).toEqual([]);
  expect(intervals.size).toBe(0);

  // The migration goes live while the map is open: the next minute's load finds it and starts listening.
  const stopAgain = lib.listenForDownNow('me');
  loads[1].answer(null, { code: 'PGRST205', message: 'no table' }, 404);
  await flush();
  expect(channels).toEqual([]);
  [...intervals.values()][0].callback();
  loads[2].answer([]);
  await flush();
  expect(channels).toHaveLength(1);
  stopAgain();
});

it('a screen that is already loading shares that load with its listener', async () => {
  const { lib, loads } = setup();
  void lib.refreshDownNow('me');
  const stop = lib.listenForDownNow('me');
  expect(loads).toHaveLength(1);
  stop();
});

// The phone's clock is wrong by 2 hours (set by hand). The server's answer to "turn it on" says when it ends, 1 hour
// after the server's "now", so the app goes by the server's clock: it shows on with the right minutes, and the next
// tap turns it off (before, the phone thought it had already ended, so every tap turned it on again).
it('a phone clock 2 hours ahead: it shows on with the right minutes left, and the next tap turns it off', async () => {
  const { lib, taps, loads, clock } = setup();
  const server = START - 2 * 60 * MINUTE; // the real time
  const before = lib.refreshDownNow('me', true);
  loads[0].answer([]);
  await before;
  const on = lib.setDownNow('me', true);
  clock.now += 2000; // the answer takes 2 seconds to arrive
  taps[0].answer(iso(server + 60 * MINUTE));
  await on;
  expect(seen(lib, 'me').mine).toBe(iso(server + 60 * MINUTE));
  expect(lib.downLabel(iso(server + 60 * MINUTE))).toBe('🟢 Down now · 59m left');
  // The load after turning it on (with a friend who has 30 minutes left) keeps both on.
  loads[1].answer([row('r1', 'me', iso(server + 60 * MINUTE)), row('r2', 'bob', iso(server + 30 * MINUTE))]);
  await flush();
  expect(seen(lib, 'me')).toEqual({ available: true, mine: iso(server + 60 * MINUTE), friends: { bob: iso(server + 30 * MINUTE) } });
  expect(lib.downLabel(iso(server + 30 * MINUTE), true)).toBe('🟢 Down · 29m left');

  // The next tap sees it's on, so it turns it off.
  const shownOn = seen(lib, 'me').mine !== null;
  void lib.setDownNow('me', !shownOn);
  expect(plain(taps[1].args)).toEqual({ turn_on: false, expected_user_id: 'me' });

  // And it still ends by itself after the hour (by the server's clock).
  taps[1].answer(null);
  await flush();
  clock.now += 61 * MINUTE;
  expect(seen(lib, 'me').friends).toEqual({});
});

it('a phone clock 2 hours behind shows 59m left, not 2h; a phone clock that is right is left alone', async () => {
  const behind = setup();
  const on = behind.lib.setDownNow('me', true);
  behind.clock.now += 1000;
  behind.taps[0].answer(iso(START + 3 * 60 * MINUTE)); // the real time is 2 hours later than the phone says
  await on;
  expect(behind.lib.downLabel(iso(START + 3 * 60 * MINUTE))).toBe('🟢 Down now · 59m left');
  behind.clock.now += 61 * MINUTE;
  expect(seen(behind.lib, 'me').mine).toBe(null); // and it ends after the hour, not 3 hours

  // A right clock, and it was already on from another phone (40 minutes left): the phone's clock is kept.
  const right = setup();
  const already = right.lib.setDownNow('me', true);
  right.clock.now += 1000;
  right.taps[0].answer(iso(START + 40 * MINUTE));
  await already;
  expect(right.lib.downLabel(iso(START + 40 * MINUTE))).toBe('🟢 Down now · 39m left');
  expect(right.lib.isDownActive(iso(START + 2000))).toBe(true);
  right.clock.now += 40 * MINUTE;
  expect(seen(right.lib, 'me').mine).toBe(null);
});

it('useDownNow says whether the server has answered yet (Home tries again until it has)', async () => {
  const { lib, loads } = setup();
  expect(lib.useDownNow('me', false)).toMatchObject({ available: false, checked: false });
  const first = lib.refreshDownNow('me', true);
  expect(lib.useDownNow('me', false)).toMatchObject({ available: false, checked: false });
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  loads[0].answer(null, { message: 'Network request failed' }, 0);
  await first;
  warn.mockRestore();
  expect(lib.useDownNow('me', false)).toMatchObject({ available: false, checked: false }); // still no answer
  const second = lib.refreshDownNow('me');
  expect(loads).toHaveLength(2); // a failed load doesn't count as "loaded" for the 30-second wait
  loads[1].answer(null, { code: 'PGRST205', message: 'no table' }, 404);
  await second;
  expect(lib.useDownNow('me', false)).toMatchObject({ available: false, checked: true });
  const third = lib.refreshDownNow('me', true);
  loads[2].answer([]);
  await third;
  expect(lib.useDownNow('me', false)).toMatchObject({ available: true, checked: true });
  expect(lib.useDownNow('someone-else', false)).toMatchObject({ available: false, checked: false });
});

it('downLabel and isDownActive', () => {
  const { lib, clock } = setup();
  expect(lib.downLabel(iso(START + 45 * MINUTE + 10_000))).toBe('🟢 Down now · 45m left');
  expect(lib.downLabel(iso(START + 45 * MINUTE + 10_000), true)).toBe('🟢 Down · 45m left');
  expect(lib.downLabel(iso(START + 59 * MINUTE + 59_000))).toBe('🟢 Down now · 59m left');
  // The last minute says "1m left", never "0m left" (which looks like a mistake).
  expect(lib.downTimeLeft(iso(START + 40_000))).toBe('1m left');
  expect(lib.downLabel(iso(START + 1000), true)).toBe('🟢 Down · 1m left');
  expect(lib.isDownActive(iso(START + 1000))).toBe(true);
  expect(lib.isDownActive(iso(START))).toBe(false);
  expect(lib.isDownActive(iso(START - 1))).toBe(false);
  expect(lib.isDownActive(null)).toBe(false);
  expect(lib.isDownActive('not a time')).toBe(false);
  expect(lib.isDownActive(iso(START + 1000), START + 2000)).toBe(false);
  clock.now += 2000;
  expect(lib.isDownActive(iso(START + 1000))).toBe(false);
  expect(lib.serverHasNoDownNow({ code: 'P0001' })).toBe(false);
  expect(lib.serverHasNoDownNow(null, 404)).toBe(true);
});

it('useDownNow loads when a screen opens (Home\'s button only once the app has finished opening)', async () => {
  const { lib, loads } = setup();
  lib.useDownNow('me', false);
  expect(loads).toHaveLength(0);
  lib.useDownNow('me');
  expect(loads).toHaveLength(1);
  loads[0].answer([]);
  await flush();
  expect(lib.useDownNow('me')).toMatchObject({ available: true, mine: null });
  expect(lib.useDownNow('')).toMatchObject({ available: false });
});

it.each([
  ['the app as it is (the Plans tab switch on)', true],
  ['both switches off', false],
])('the old places are switched off (8 Dec 2026, the owner) – %s: the old names never ask the server, open no channel, and every old screen hides it', async (_name, tab) => {
  expect(readFileSync('src/lib/downNow.ts', 'utf8')).toContain(OFF);
  const { lib, loads, taps, channels, intervals } = setup({ shown: false, tab });
  // Nothing at all before anything loads.
  expect(lib.useDownNow('me', false)).toMatchObject({ available: false, mine: null });
  // A screen that opens asks nothing and learns it isn't there – exactly like a server without Down now.
  lib.useDownNow('me');
  await lib.refreshDownNow('me', true);
  expect(loads).toHaveLength(0);
  expect(lib.useDownNow('me')).toMatchObject({ available: false, checked: true, mine: null });
  expect(lib.useDownNow('me').friends.size).toBe(0);
  // The friend map and friends list listen to nothing and load nothing every minute.
  const stop = lib.listenForDownNow('me');
  await flush();
  expect(channels).toHaveLength(0);
  expect(intervals.size).toBe(0);
  stop();
  // Turning it on does nothing (there is no button for it anyway).
  expect(await lib.setDownNow('me', true)).toBeNull();
  expect(taps).toHaveLength(0);
  expect(loads).toHaveLength(0);
});

// ---------------------------------------------------------------------------
// "I'm down" on the Plans tab (18 Dec 2026): the app as it really is – DOWN_NOW_SHOWN off, DOWN_ON_PLANS_TAB on.
// ---------------------------------------------------------------------------

const asItIs = () => setup({ shown: false });
// What the Plans tab sees (without loading anything itself).
const tabSees = (lib, me) => {
  const down = lib.useDown(me, false);
  return { available: down.available, canTurnOn: down.canTurnOn, mine: down.mine, friends: Object.fromEntries(down.friends) };
};

it('the two switches are where the app and the tests expect them: the old places off, the Plans tab on', () => {
  const source = readFileSync('src/lib/downNow.ts', 'utf8');
  expect(source).toContain(OFF);
  expect(source).toContain(TAB_ON);
  const { lib } = asItIs();
  expect(lib.DOWN_NOW_SHOWN).toBe(false);
  expect(lib.DOWN_ON_PLANS_TAB).toBe(true);
  expect(lib.DOWN_HOURS).toBe(3);
  expect(lib.DOWN_NOW_HOURS).toBe(1);
});

it('the Plans tab turns it on with set_down for 3 hours, shows that at once, and off again', async () => {
  const { lib, taps, loads } = asItIs();
  const before = lib.refreshDown('me', true);
  expect(loads[0].columns).toBe('id, user_id, until');
  loads[0].answer([]);
  await before;
  expect(tabSees(lib, 'me')).toEqual({ available: true, canTurnOn: true, mine: null, friends: {} });

  const on = lib.setDown('me', true);
  expect(tabSees(lib, 'me').mine).toBe(iso(START + 180 * MINUTE)); // straight away: 3 hours, not 1
  const serverUntil = iso(START + 180 * MINUTE - 1500);
  taps[0].answer(serverUntil);
  await expect(on).resolves.toBe(serverUntil);
  expect(tabSees(lib, 'me').mine).toBe(serverUntil);
  expect(loads).toHaveLength(2); // once more, for the new row
  loads[1].answer([row('mine-1', 'me', serverUntil)]);
  await flush();
  expect(lib.downTimeLeft(serverUntil)).toBe('2h left');
  expect(lib.downTimeLeftLong(serverUntil)).toBe('2h 59m left');

  const off = lib.setDown('me', false);
  expect(tabSees(lib, 'me').mine).toBe(null);
  taps[1].answer(null);
  await expect(off).resolves.toBe(null);
  expect(taps.map((tap) => [tap.name, plain(tap.args)])).toEqual([
    ['set_down', { turn_on: true, expected_user_id: 'me' }],
    ['set_down', { turn_on: false, expected_user_id: 'me' }],
  ]);
});

// The bug the reviewers found: checking a 3-hour answer against the old 1 hour makes the app "learn" that the
// phone's clock is 2 hours wrong. Then it would show 59 minutes left and hide friends 2 hours early.
it('a 3-hour answer on a phone whose clock is right is NOT taken for a wrong clock', async () => {
  const { lib, taps, loads, clock } = asItIs();
  const before = lib.refreshDown('me', true);
  loads[0].answer([]);
  await before;
  const on = lib.setDown('me', true);
  clock.now += 1000;
  const until = iso(START + 180 * MINUTE);
  taps[0].answer(until);
  await on;
  expect(lib.serverNow()).toBe(clock.now); // the phone's own clock is kept
  expect(lib.downTimeLeftLong(until)).toBe('2h 59m left');
  // A friend with 90 minutes left is still shown as down (with a 2-hour mistake they would look ended).
  loads[1].answer([row('r1', 'me', until), row('r2', 'bob', iso(START + 90 * MINUTE))]);
  await flush();
  expect(tabSees(lib, 'me').friends).toEqual({ bob: iso(START + 90 * MINUTE) });
  // And it is still on after 2 hours, off after 3.
  clock.now += 120 * MINUTE;
  expect(tabSees(lib, 'me').mine).toBe(until);
  clock.now += 60 * MINUTE;
  expect(tabSees(lib, 'me').mine).toBe(null);
});

it('a phone clock that is clearly wrong is still found out, by the 3 hours', async () => {
  // 4 hours ahead: the server's end time has already passed by the phone's clock, which can't be right.
  const ahead = asItIs();
  const server = START - 4 * 60 * MINUTE; // the real time
  const on = ahead.lib.setDown('me', true);
  ahead.clock.now += 2000;
  ahead.taps[0].answer(iso(server + 180 * MINUTE));
  await on;
  // The app goes by the server's clock: 3 hours, less the 2 seconds the answer took.
  expect(ahead.lib.downTimeLeftLong(iso(server + 180 * MINUTE))).toBe('2h 59m left');
  expect(ahead.lib.serverNow()).toBe(server + 2000);
  expect(ahead.lib.useDown('me', false).mine).toBe(iso(server + 180 * MINUTE));

  // A known limit: a clock less than 3 hours ahead looks just like "it was already on, with less time left" (the
  // server keeps the old end time then), so it is left alone and the status only looks shorter on that phone.
  const bitAhead = asItIs();
  const soon = bitAhead.lib.setDown('me', true);
  bitAhead.clock.now += 1000;
  bitAhead.taps[0].answer(iso(START + 60 * MINUTE)); // the real time is 2 hours earlier than the phone says
  await soon;
  expect(bitAhead.lib.serverNow()).toBe(bitAhead.clock.now);
  expect(bitAhead.lib.downTimeLeftLong(iso(START + 60 * MINUTE))).toBe('59m left');

  const behind = asItIs();
  const late = behind.lib.setDown('me', true);
  behind.clock.now += 1000;
  behind.taps[0].answer(iso(START + 5 * 60 * MINUTE)); // the real time is 2 hours later than the phone says
  await late;
  expect(behind.lib.downTimeLeftLong(iso(START + 5 * 60 * MINUTE))).toBe('2h 59m left');

  // Already on from another phone (40 minutes left): less than the length is fine, the phone's clock is kept.
  const right = asItIs();
  const already = right.lib.setDown('me', true);
  right.clock.now += 1000;
  right.taps[0].answer(iso(START + 40 * MINUTE));
  await already;
  expect(right.lib.serverNow()).toBe(right.clock.now);
  expect(right.lib.downTimeLeftLong(iso(START + 40 * MINUTE))).toBe('39m left');
});

it.each([
  ['PGRST202', 404],
  ['42883', 404],
  [undefined, 404],
])('a server without set_down (%s, %s): it says "not available", goes back to off, hides the button, and NEVER turns it on the 1-hour way', async (code, status) => {
  const { lib, taps, loads } = asItIs();
  const before = lib.refreshDown('me', true);
  loads[0].answer([row('r2', 'bob', iso(START + 30 * MINUTE))]); // the table is there (the older database part)
  await before;
  expect(tabSees(lib, 'me').canTurnOn).toBe(true);
  const on = lib.setDown('me', true);
  expect(tabSees(lib, 'me').mine).toBe(iso(START + 180 * MINUTE));
  taps[0].answer(null, { ...(code ? { code } : {}), message: 'Could not find the function public.set_down' }, status);
  const error = await on.catch((thrown) => thrown);
  expect(error).toMatchObject({ message: "I'm down isn't available right now.", notAvailable: true });
  expect(lib.downNotAvailable(error)).toBe(true);
  expect(lib.downNotAvailable(new Error('other'))).toBe(false);
  await flush();
  // Only the one ask, and it was set_down: no quiet second try with set_down_now.
  expect(taps.map((tap) => tap.name)).toEqual(['set_down']);
  // Back to off, the button is hidden, friends who are down still show.
  expect(tabSees(lib, 'me')).toEqual({ available: true, canTurnOn: false, mine: null, friends: { bob: iso(START + 30 * MINUTE) } });
  // A later load doesn't bring the button back.
  const again = lib.refreshDown('me', true);
  loads.at(-1).answer([]);
  await again;
  expect(tabSees(lib, 'me').canTurnOn).toBe(false);
});

it('the off switch on the server (42501) or a missing table hides the whole thing on the tab too', async () => {
  const { lib, taps, loads } = asItIs();
  const before = lib.refreshDown('me', true);
  loads[0].answer([]);
  await before;
  const on = lib.setDown('me', true);
  taps[0].answer(null, { code: '42501', message: 'permission denied for function set_down' }, 403);
  await expect(on).rejects.toMatchObject({ message: "I'm down isn't available right now.", code: '42501' });
  expect(tabSees(lib, 'me')).toEqual({ available: false, canTurnOn: false, mine: null, friends: {} });

  const missing = asItIs();
  const load = missing.lib.refreshDown('me', true);
  missing.loads[0].answer(null, { code: 'PGRST205', message: 'no table' }, 404);
  await load;
  expect(missing.lib.useDown('me', false)).toMatchObject({ available: false, checked: true, canTurnOn: false });
});

it('a server without the Plans tab\'s database change: "I\'m down" is hidden up front (no tap needed), also before the plans list has answered; friends who are down still show', async () => {
  for (const server of ['missing', 'unknown']) {
    const { lib, taps, loads } = setup({ shown: false, server });
    const before = lib.refreshDown('me', true);
    loads[0].answer([row('r2', 'bob', iso(START + 30 * MINUTE))]);
    await before;
    expect(tabSees(lib, 'me'), server).toEqual({ available: true, canTurnOn: false, mine: null, friends: { bob: iso(START + 30 * MINUTE) } });
    expect(taps, server).toHaveLength(0);
  }
  // The plans list answers "the change is here": the button shows, without loading Down now again.
  const { lib, loads, plansTab } = setup({ shown: false, server: 'unknown' });
  const before = lib.refreshDown('me', true);
  loads[0].answer([]);
  await before;
  expect(tabSees(lib, 'me').canTurnOn).toBe(false);
  plansTab.answer(true);
  expect(tabSees(lib, 'me').canTurnOn).toBe(true);
  expect(loads).toHaveLength(1);
});

it('coming back to the app forgets "not here", so a phone gets the button back once the server is updated', async () => {
  // 1. The plans list had shown that the change is missing.
  const t = setup({ shown: false, server: 'missing' });
  t.lib.useDown('me'); // the page is on screen (this is what listens for coming back)
  t.loads[0].answer([]);
  await flush();
  expect(tabSees(t.lib, 'me').canTurnOn).toBe(false);
  for (const listener of t.appListeners) listener('active');
  // Forgotten: not known again (still hidden) until the plans list answers.
  expect(t.plansTab.state).toBe('unknown');
  expect(tabSees(t.lib, 'me').canTurnOn).toBe(false);
  t.plansTab.answer(true); // the server was updated meanwhile
  expect(tabSees(t.lib, 'me').canTurnOn).toBe(true);

  // 2. A tap had found out that set_down is missing.
  const tap = setup({ shown: false });
  tap.lib.useDown('me');
  tap.loads[0].answer([]);
  await flush();
  const on = tap.lib.setDown('me', true);
  tap.taps[0].answer(null, { code: 'PGRST202', message: 'Could not find the function public.set_down' }, 404);
  await on.catch(() => {});
  expect(tabSees(tap.lib, 'me').canTurnOn).toBe(false);
  // A later load alone doesn't bring it back; coming back to the app does.
  const again = tap.lib.refreshDown('me', true);
  tap.loads.at(-1).answer([]);
  await again;
  expect(tabSees(tap.lib, 'me').canTurnOn).toBe(false);
  tap.clock.now += 31_000;
  for (const listener of tap.appListeners) listener('active');
  expect(tabSees(tap.lib, 'me').canTurnOn).toBe(true);
  // The next tap asks the server again (set_down, never the 1-hour way).
  const retry = tap.lib.setDown('me', true);
  expect(tap.taps.map((one) => one.name)).toEqual(['set_down', 'set_down']);
  tap.taps[1].answer(iso(tap.clock.now + 180 * MINUTE));
  await retry;
  expect(tabSees(tap.lib, 'me').mine).toBe(iso(tap.clock.now + 180 * MINUTE));

  // 3. On a server that has everything, coming back forgets nothing: the button never blinks.
  const fine = setup({ shown: false });
  fine.lib.useDown('me');
  fine.loads[0].answer([]);
  await flush();
  for (const listener of fine.appListeners) listener('active');
  expect(fine.plansTab.rechecks).toBe(1); // it asked the note to check again…
  expect(fine.plansTab.state).toBe('here'); // …which had nothing to forget
  expect(tabSees(fine.lib, 'me').canTurnOn).toBe(true);
});

it('a "no" from the server (the 10-an-hour limit) puts it back and throws the server\'s words', async () => {
  const { lib, taps, loads } = asItIs();
  const before = lib.refreshDown('me', true);
  loads[0].answer([]);
  await before;
  const on = lib.setDown('me', true);
  taps[0].answer(null, { code: 'P0001', message: 'Slow down – try again later.' }, 400);
  await expect(on).rejects.toMatchObject({ message: 'Slow down – try again later.', code: 'P0001' });
  expect(tabSees(lib, 'me')).toEqual({ available: true, canTurnOn: true, mine: null, friends: {} });
  expect(lib.downNotAvailable({ code: 'P0001' })).toBe(false);
});

it('useDown works while the old places are off: it loads when the page shows and when you come back to the app; the old names stay empty', async () => {
  const { lib, loads, appListeners, clock, intervals, channels } = asItIs();
  expect(lib.useDown('me', false)).toMatchObject({ available: false, checked: false, canTurnOn: false });
  expect(loads).toHaveLength(0);
  lib.useDown('me'); // the page is on screen
  expect(loads).toHaveLength(1);
  loads[0].answer([row('r1', 'me', iso(START + 100 * MINUTE)), row('r2', 'bob', iso(START + 20 * MINUTE)), row('r3', 'cara', iso(START + 170 * MINUTE))]);
  await flush();
  expect(tabSees(lib, 'me')).toEqual({
    available: true, canTurnOn: true, mine: iso(START + 100 * MINUTE),
    friends: { bob: iso(START + 20 * MINUTE), cara: iso(START + 170 * MINUTE) },
  });
  // The "Who's down" row: the most time left first.
  expect(plain(lib.downFriendList(lib.useDown('me', false).friends))).toEqual([
    { id: 'cara', until: iso(START + 170 * MINUTE) },
    { id: 'bob', until: iso(START + 20 * MINUTE) },
  ]);
  // Ended ones drop off by the clock.
  clock.now += 21 * MINUTE;
  expect(Object.keys(tabSees(lib, 'me').friends)).toEqual(['cara']);
  // Coming back to the app loads again (the copy is older than 30 seconds).
  expect(appListeners.size).toBeGreaterThan(0);
  for (const listener of appListeners) listener('active');
  expect(loads).toHaveLength(2);
  loads[1].answer([]);
  await flush();

  // The OLD names see nothing and ask nothing, even though the tab's copy is loaded.
  expect(lib.useDownNow('me')).toMatchObject({ available: false, checked: true, mine: null });
  expect(lib.useDownNow('me').friends.size).toBe(0);
  await lib.refreshDownNow('me', true);
  expect(await lib.setDownNow('me', true)).toBeNull();
  const before = intervals.size;
  const stopOld = lib.listenForDownNow('me');
  expect(channels).toHaveLength(0);
  expect(intervals.size).toBe(before);
  stopOld();
  expect(loads).toHaveLength(2);
  // And they did not wipe the tab's copy.
  expect(tabSees(lib, 'me').available).toBe(true);
});

it('listenForDown (the Plans tab on screen) loads, opens its own live channel, loads every minute, and stops', async () => {
  const { lib, loads, channels, intervals, removed } = asItIs();
  const stop = lib.listenForDown('me');
  expect(loads).toHaveLength(1);
  loads[0].answer([]);
  await flush();
  expect(channels).toHaveLength(1);
  expect(channels[0].bindings[0].filter).toEqual({ event: '*', schema: 'public', table: 'down_now' });
  expect([...intervals.values()].map((timer) => timer.ms)).toContain(60_000);
  stop();
  expect(removed).toEqual([channels[0]]);
  expect(lib.listenForDown('')).toBeTypeOf('function');
});

it('with the Plans tab switch off too, the new names do nothing either', async () => {
  const { lib, loads, taps, channels } = setup({ shown: false, tab: false });
  lib.useDown('me');
  await lib.refreshDown('me', true);
  expect(await lib.setDown('me', true)).toBeNull();
  lib.listenForDown('me')();
  expect(loads).toHaveLength(0);
  expect(taps).toHaveLength(0);
  expect(channels).toHaveLength(0);
  expect(lib.useDown('me', false)).toMatchObject({ available: false, checked: true, canTurnOn: false, mine: null });
});

it('the old button with its switch back on still uses set_down_now and 1 hour (the two never mix)', async () => {
  const { lib, taps, loads } = setup({ shown: true });
  const before = lib.refreshDownNow('me', true);
  loads[0].answer([]);
  await before;
  const on = lib.setDownNow('me', true);
  expect(seen(lib, 'me').mine).toBe(iso(START + 60 * MINUTE));
  taps[0].answer(iso(START + 60 * MINUTE));
  await on;
  expect(taps[0].name).toBe('set_down_now');
  expect(lib.serverNow()).toBe(START);
});

it('downTimeLeftLong: "2h 15m left", "2h left", "45m left", and never "0m left"', () => {
  const { lib } = asItIs();
  expect(lib.downTimeLeftLong(iso(START + 135 * MINUTE + 5000))).toBe('2h 15m left');
  expect(lib.downTimeLeftLong(iso(START + 120 * MINUTE + 5000))).toBe('2h left');
  expect(lib.downTimeLeftLong(iso(START + 45 * MINUTE + 5000))).toBe('45m left');
  expect(lib.downTimeLeftLong(iso(START + 20_000))).toBe('1m left');
});
