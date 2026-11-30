import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

// Friends' birthdays 🎂 in the app (src/lib/birthdays.ts), with a stand-in clock, stand-in timers, a stand-in AppState
// and a pretend Supabase where every call waits until the test answers it. The server's own rules (only if they said
// yes, friends only, the ±1 day window, 29 February) are in tests/database/birthdays.test.mjs.

const MIGRATION = 'supabase/migrations/20270109000000_birthdays.sql';
const MINUTE = 60_000;

// `start`: the phone's clock (its own time zone is the machine's – the dates below are built from local parts).
function setup({ start = new Date(2026, 10, 29, 18, 0, 0).getTime() } = {}) {
  const clock = { now: start };
  class FakeDate extends Date {
    constructor(...args) { super(...(args.length ? args : [clock.now])); }
    static now() { return clock.now; }
  }
  const timeouts = new Map();
  let nextId = 0;
  const globals = {
    Date: FakeDate,
    setTimeout: (callback, ms) => { const id = ++nextId; timeouts.set(id, { callback, ms }); return id; },
    clearTimeout: (id) => { timeouts.delete(id); },
  };
  const app = { listeners: new Set() };
  const AppState = {
    currentState: 'active',
    addEventListener: (_event, listener) => { app.listeners.add(listener); return { remove: () => app.listeners.delete(listener) }; },
  };
  const goTo = (next) => [...app.listeners].forEach((listener) => listener(next));

  const calls = [];
  const supabase = {
    rpc(name, args) {
      return new Promise((resolve, reject) => calls.push({ name, args, answer: (data, error = null, status = error ? 400 : 200) => resolve({ data, error, status }), fail: reject }));
    },
  };
  // Effects run straight away (and give back their clean-up); setState is counted so a test can see a redraw.
  const cleanups = [];
  const redraws = { count: 0 };
  const react = {
    useSyncExternalStore: (_subscribe, read) => read(),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => { redraws.count++; }],
    useEffect: (effect) => { const cleanup = effect(); if (typeof cleanup === 'function') cleanups.push(cleanup); },
  };
  const lib = loadLibrary('birthdays', { supabase, mocks: { react, 'react-native': { AppState } }, globals });
  const named = (name) => calls.filter((call) => call.name === name);
  return { lib, clock, timeouts, calls, named, goTo, cleanups, redraws, app };
}

const flush = async () => { for (let n = 0; n < 5; n++) await new Promise((resolve) => setImmediate(resolve)); };
const ids = (set) => [...set].sort();

// ---------------------------------------------------------------------------
// The phone's date
// ---------------------------------------------------------------------------
it('the date sent is the phone\'s own date (its time zone), as YYYY-MM-DD', () => {
  const { lib } = setup();
  expect(lib.localDay(new Date(2026, 10, 29, 23, 59, 59))).toBe('2026-11-29');
  expect(lib.localDay(new Date(2026, 10, 30, 0, 0, 0))).toBe('2026-11-30');
  expect(lib.localDay(new Date(2027, 0, 5, 12))).toBe('2027-01-05');
  expect(lib.localDay(new Date(2028, 1, 29, 8))).toBe('2028-02-29');
  // Without a date: now, on the phone's clock.
  expect(lib.localDay()).toBe('2026-11-29');
});

it('the next day starts one second after the phone\'s midnight', () => {
  const { lib } = setup();
  expect(lib.msUntilTomorrow(new Date(2026, 10, 29, 23, 59, 0))).toBe(61_000);
  expect(lib.msUntilTomorrow(new Date(2026, 10, 29, 0, 0, 0))).toBe(24 * 60 * MINUTE + 1000);
  // Never 0 (a timer that fires straight away again and again).
  expect(lib.msUntilTomorrow(new Date(2026, 10, 30, 0, 0, 0, 999))).toBeGreaterThanOrEqual(1000);
});

it('useLocalDay draws again just after midnight and when the app comes back, and stops when the screen goes', () => {
  const { lib, clock, timeouts, goTo, cleanups, redraws, app } = setup({ start: new Date(2026, 10, 29, 23, 59, 0).getTime() });
  expect(lib.useLocalDay()).toBe('2026-11-29');
  const [timer] = [...timeouts.values()];
  expect(timer.ms).toBe(61_000);
  clock.now += 61_000;
  timer.callback();
  expect(redraws.count).toBe(1);
  // The redraw reads the date fresh.
  expect(lib.localDay()).toBe('2026-11-30');
  expect(timeouts.size, 'the next midnight is planned').toBe(1);
  // The phone was asleep: coming back to the front draws again too.
  goTo('background');
  expect(redraws.count).toBe(1);
  goTo('active');
  expect(redraws.count).toBe(2);
  cleanups.forEach((cleanup) => cleanup());
  expect(timeouts.size).toBe(0);
  expect(app.listeners.size).toBe(0);
});

// ---------------------------------------------------------------------------
// The app and the server agree
// ---------------------------------------------------------------------------
it('the app sends what the server functions take', () => {
  const { lib } = setup();
  const sql = readFileSync(MIGRATION, 'utf8');
  const params = (name) => sql.match(new RegExp(`create or replace function public\\.${name}\\(([^)]*)\\)`))[1]
    .split(',').map((p) => p.trim().split(/\s+/)[0]).filter(Boolean).sort();
  expect(params('friends_birthdays_today')).toEqual(['local_day']);
  expect(params('birthday_sharing_status')).toEqual([]);
  expect(params('set_birthday_sharing')).toEqual(['expected_user_id', 'turn_on']);
  expect(sql).toContain("'sharing', coalesce(saved.share_birthday, false)");
  expect(sql).toContain("'asked', saved.user_id is not null");
  expect(sql).toContain("'has_birthday', exists");
  expect(sql).toContain("using errcode = '22023'");
  expect(lib.HAPPY_BIRTHDAY_TEXT).toBe('Happy birthday! 🎂');
});

it.each([
  ['PGRST202', 404], // no function yet (PostgREST)
  ['42883', 404], // no function yet (the database)
  ['42501', 401], // the emergency off switch (no permission)
  [undefined, 404], // just "not found"
])('the server has no birthdays (%s, %s): that is "not there", anything else is a real error', (code, status) => {
  const { lib } = setup();
  expect(lib.serverHasNoBirthdays({ code }, status)).toBe(true);
  expect(lib.serverHasNoBirthdays({ code: '57014' }, 500)).toBe(false);
  expect(lib.serverHasNoBirthdays({ message: 'Network request failed' }, 0)).toBe(false);
});

// ---------------------------------------------------------------------------
// Whose birthday it is (one shared copy)
// ---------------------------------------------------------------------------
it('asks for the phone\'s date, shares one copy between screens, and asks again only after 15 minutes', async () => {
  const { lib, clock, named } = setup();
  expect(ids(lib.useFriendsBirthdays('me'))).toEqual([]);
  expect(named('friends_birthdays_today').length).toBe(1);
  expect(named('friends_birthdays_today')[0].args).toEqual({ local_day: '2026-11-29' });
  named('friends_birthdays_today')[0].answer([{ friend_id: 'bob' }, { friend_id: 'cat' }, { nope: 1 }, null]);
  await flush();
  expect(ids(lib.useFriendsBirthdays('me', false))).toEqual(['bob', 'cat']);
  // Another screen: the fresh copy, no new question.
  lib.useFriendsBirthdays('me');
  expect(named('friends_birthdays_today').length).toBe(1);
  clock.now += 15 * MINUTE + 1000;
  lib.useFriendsBirthdays('me');
  expect(named('friends_birthdays_today').length).toBe(2);
  // While that one is on its way, another ask shares it (even a forced one).
  void lib.refreshFriendsBirthdays('me', '2026-11-29', true);
  expect(named('friends_birthdays_today').length, 'the one already on its way is shared').toBe(2);
  named('friends_birthdays_today')[1].answer([{ friend_id: 'bob' }]);
  await flush();
  expect(ids(lib.useFriendsBirthdays('me', false))).toEqual(['bob']);
  // Pulling down always asks, even with a fresh copy.
  void lib.refreshFriendsBirthdays('me', '2026-11-29', true);
  expect(named('friends_birthdays_today').length).toBe(3);
  named('friends_birthdays_today')[2].answer([]);
  await flush();
  expect(ids(lib.useFriendsBirthdays('me', false))).toEqual([]);
});

it('a new day forgets yesterday\'s 🎂 straight away and asks for the new date', async () => {
  const { lib, clock, named } = setup({ start: new Date(2026, 10, 29, 23, 59, 30).getTime() });
  lib.useFriendsBirthdays('me');
  named('friends_birthdays_today')[0].answer([{ friend_id: 'bob' }]);
  await flush();
  expect(ids(lib.useFriendsBirthdays('me', false))).toEqual(['bob']);
  // A pull down just before midnight: its answer comes back after midnight.
  void lib.refreshFriendsBirthdays('me', '2026-11-29', true);
  clock.now += MINUTE;
  // Even a screen that isn't asking shows nothing for the new day.
  expect(ids(lib.useFriendsBirthdays('me', false))).toEqual([]);
  lib.useFriendsBirthdays('me');
  expect(named('friends_birthdays_today').length).toBe(3);
  expect(named('friends_birthdays_today')[2].args).toEqual({ local_day: '2026-11-30' });
  // The late answer for yesterday is dropped.
  named('friends_birthdays_today')[1].answer([{ friend_id: 'eve' }]);
  await flush();
  expect(ids(lib.useFriendsBirthdays('me', false))).toEqual([]);
  named('friends_birthdays_today')[2].answer([{ friend_id: 'cat' }]);
  await flush();
  expect(ids(lib.useFriendsBirthdays('me', false))).toEqual(['cat']);
});

it('another account on the phone never sees the first one\'s friends', async () => {
  const { lib, named } = setup();
  lib.useFriendsBirthdays('me');
  // Logged out and someone else logged in before the first account's answer came back.
  lib.useFriendsBirthdays('other');
  expect(named('friends_birthdays_today').length).toBe(2);
  named('friends_birthdays_today')[0].answer([{ friend_id: 'bob' }]);
  await flush();
  expect(ids(lib.useFriendsBirthdays('other', false)), 'the late answer for the first account is dropped').toEqual([]);
  expect(ids(lib.useFriendsBirthdays('me', false))).toEqual([]);
  named('friends_birthdays_today')[1].answer([{ friend_id: 'dan' }]);
  await flush();
  expect(ids(lib.useFriendsBirthdays('other', false))).toEqual(['dan']);
  expect(ids(lib.useFriendsBirthdays('', false))).toEqual([]);
});

it('before the server has it: nothing shown, no warning, and no new question for 10 minutes', async () => {
  const { lib, clock, named } = setup();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  lib.useFriendsBirthdays('me');
  named('friends_birthdays_today')[0].answer(null, { code: 'PGRST202', message: 'Could not find the function' }, 404);
  await flush();
  expect(ids(lib.useFriendsBirthdays('me', false))).toEqual([]);
  clock.now += 9 * MINUTE;
  await lib.refreshFriendsBirthdays('me', '2026-11-29', true);
  expect(named('friends_birthdays_today').length).toBe(1);
  clock.now += 2 * MINUTE;
  lib.useFriendsBirthdays('me');
  expect(named('friends_birthdays_today').length).toBe(2);
  expect(warn).not.toHaveBeenCalled();
  warn.mockRestore();
});

it('a phone date the server won\'t take shows nothing quietly; no signal keeps what is on screen', async () => {
  const { lib, clock, named } = setup();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  lib.useFriendsBirthdays('me');
  named('friends_birthdays_today')[0].answer([{ friend_id: 'bob' }]);
  await flush();
  clock.now += 16 * MINUTE;
  lib.useFriendsBirthdays('me');
  named('friends_birthdays_today')[1].fail(new TypeError('Network request failed'));
  await flush();
  expect(ids(lib.useFriendsBirthdays('me', false))).toEqual(['bob']);
  expect(warn).toHaveBeenCalledTimes(1);
  void lib.refreshFriendsBirthdays('me', '2026-11-29', true);
  named('friends_birthdays_today')[2].answer(null, { code: '22023', message: "That isn't today's date" });
  await flush();
  expect(ids(lib.useFriendsBirthdays('me', false))).toEqual([]);
  expect(warn).toHaveBeenCalledTimes(1);
  warn.mockRestore();
});

// ---------------------------------------------------------------------------
// Your switch
// ---------------------------------------------------------------------------
it('your status comes from the server; the card asks at most once a minute and stops asking once you answered', async () => {
  const { lib, clock, named } = setup();
  expect(lib.useBirthdaySharing('me')).toBe(null);
  named('birthday_sharing_status')[0].answer({ sharing: false, asked: false, has_birthday: true });
  await flush();
  expect(lib.useBirthdaySharing('me', false)).toEqual({ sharing: false, asked: false, hasBirthday: true });
  lib.useBirthdaySharing('me');
  expect(named('birthday_sharing_status').length).toBe(1);
  clock.now += MINUTE + 1;
  lib.useBirthdaySharing('me');
  expect(named('birthday_sharing_status').length).toBe(2);
  named('birthday_sharing_status')[1].answer({ sharing: false, asked: false, has_birthday: true });
  await flush();
  // "No thanks": remembered, and the copy says so straight away.
  const saving = lib.setBirthdaySharing('me', false);
  expect(named('set_birthday_sharing')[0].args).toEqual({ turn_on: false, expected_user_id: 'me' });
  named('set_birthday_sharing')[0].answer(false);
  expect(await saving).toBe(false);
  expect(lib.useBirthdaySharing('me', false)).toEqual({ sharing: false, asked: true, hasBirthday: true });
  clock.now += 10 * MINUTE;
  lib.useBirthdaySharing('me');
  expect(named('birthday_sharing_status').length, 'never asks again once answered').toBe(2);
  // Another account starts from nothing.
  expect(lib.useBirthdaySharing('other', false)).toBe(null);
});

it('answering and then a check that was read before the answer was saved: the card never comes back', async () => {
  const { lib, clock, named } = setup();
  lib.useBirthdaySharing('me');
  named('birthday_sharing_status')[0].answer({ sharing: false, asked: false, has_birthday: true });
  await flush();
  // "Yes" in Settings, and straight back to the Chat page, which checks again while the save is still on its way.
  const saving = lib.setBirthdaySharing('me', true);
  clock.now += MINUTE + 1;
  lib.useBirthdaySharing('me');
  expect(named('birthday_sharing_status').length).toBe(2);
  // The check was read before the save was done, and comes back first.
  named('birthday_sharing_status')[1].answer({ sharing: false, asked: false, has_birthday: true });
  await flush();
  named('set_birthday_sharing')[0].answer(true);
  await saving;
  await flush();
  expect(lib.useBirthdaySharing('me', false)).toEqual({ sharing: true, asked: true, hasBirthday: true });

  // The other way round: the save comes back first, then the old check – still answered.
  const other = setup();
  other.lib.useBirthdaySharing('me');
  other.named('birthday_sharing_status')[0].answer({ sharing: false, asked: false, has_birthday: true });
  await flush();
  other.clock.now += MINUTE + 1;
  other.lib.useBirthdaySharing('me');
  const no = other.lib.setBirthdaySharing('me', false);
  other.named('set_birthday_sharing')[0].answer(false);
  await no;
  other.named('birthday_sharing_status')[1].answer({ sharing: false, asked: false, has_birthday: true });
  await flush();
  expect(other.lib.useBirthdaySharing('me', false)).toEqual({ sharing: false, asked: true, hasBirthday: true });
});

it('a save that fails throws (the screen says why) and changes nothing; a status the server lacks is null', async () => {
  const { lib, named } = setup();
  lib.useBirthdaySharing('me');
  named('birthday_sharing_status')[0].answer({ sharing: false, asked: false, has_birthday: true });
  await flush();
  const saving = lib.setBirthdaySharing('me', true);
  named('set_birthday_sharing')[0].answer(null, { code: 'P0001', message: 'Your login has changed - please try again' });
  await expect(saving).rejects.toThrow('Your login has changed');
  expect(lib.useBirthdaySharing('me', false)).toEqual({ sharing: false, asked: false, hasBirthday: true });
  const fresh = setup();
  const status = fresh.lib.fetchBirthdaySharing();
  fresh.named('birthday_sharing_status')[0].answer(null, { code: '42883', message: 'no function' }, 404);
  expect(await status).toBe(null);
  await fresh.lib.refreshBirthdaySharing('me');
  expect(fresh.named('birthday_sharing_status').length, 'waits 10 minutes before asking again').toBe(1);
  expect(fresh.lib.useBirthdaySharing('me', false)).toBe(null);
});
