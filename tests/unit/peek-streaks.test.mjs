// Peek streak ⚡ in the app (src/lib/peekStreaks.ts): what stands next to a friend's name, what the server's answer
// turns into, the shared copy every screen reads, and the little "well done" at 7, 30, 100 days.
// The server's own counting is tested in tests/database/peek-streaks.test.mjs. No phone, no live project.
import { describe, expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

const plain = (value) => JSON.parse(JSON.stringify(value));
// A pretend server: answers from a list, one per call, and counts the calls.
function server(answers) {
  const calls = [];
  return {
    calls,
    supabase: { rpc: async (name) => { calls.push(name); const next = answers.length > 1 ? answers.shift() : answers[0]; return typeof next === 'function' ? next() : next; } },
  };
}
const ok = (rows) => ({ data: rows, error: null, status: 200 });
const row = (friend, days, more = {}) => ({ friend_id: friend, days, sleepy: false, sent_today: false, got_today: false, ...more });

describe('the words', () => {
  const lib = loadLibrary('peekStreaks');
  it('"⚡ 12" for a running streak, "😴 12" on the last-chance day', () => {
    expect(lib.streakLabel({ days: 12, sleepy: false })).toBe('⚡ 12');
    expect(lib.streakLabel({ days: 12, sleepy: true })).toBe('😴 12');
  });
  it('screen readers hear the days, and on the last-chance day what has to happen', () => {
    expect(lib.streakSpoken({ days: 5, sleepy: false, sentToday: false })).toBe('Peek streak, 5 days');
    expect(lib.streakSpoken({ days: 1, sleepy: false, sentToday: true })).toBe('Peek streak, 1 day');
    expect(lib.streakSpoken({ days: 5, sleepy: true, sentToday: false })).toBe('Peek streak, 5 days. It ends today unless you both send a peek');
    expect(lib.streakSpoken({ days: 5, sleepy: true, sentToday: true })).toBe('Peek streak, 5 days. It ends today unless they send you a peek');
  });
  it('a "well done" only when the streak goes UP to 7, 30, 100 or 365 from a number seen before', () => {
    expect(lib.reachedMilestone(6, 7)).toBe(7);
    expect(lib.reachedMilestone(29, 30)).toBe(30);
    expect(lib.reachedMilestone(undefined, 7)).toBe(null); // the app only just opened
    expect(lib.reachedMilestone(7, 7)).toBe(null);
    expect(lib.reachedMilestone(7, 8)).toBe(null);
    expect(lib.reachedMilestone(8, 7)).toBe(null);
    expect(lib.milestoneWords(7, 'Sam')).toBe('⚡ 7 days! You and Sam are on a peek streak');
  });
  it('nothing about paying, and the streak emoji is not the dare streak\'s flame', () => {
    expect(lib.STREAK_ON).toBe('⚡');
    expect(lib.STREAK_SLEEPY).toBe('😴');
    expect(lib.STREAK_ON).not.toBe('🔥');
  });
});

describe('the server\'s answer', () => {
  it('becomes one streak per friend – from the very first day; a 0 or a broken row is left out', async () => {
    const { supabase } = server([ok([row('bob', 12, { sleepy: true, sent_today: true }), row('cara', 0), { friend_id: 7, days: 3 }, null, row('dan', 2.9, { got_today: true }), row('eve', 1, { sent_today: true, got_today: true })])]);
    const lib = loadLibrary('peekStreaks', { supabase });
    const streaks = await lib.fetchPeekStreaks();
    expect(plain([...streaks.values()])).toEqual([
      { friendId: 'bob', days: 12, sleepy: true, sentToday: true, gotToday: false },
      { friendId: 'dan', days: 2, sleepy: false, sentToday: false, gotToday: true },
      { friendId: 'eve', days: 1, sleepy: false, sentToday: true, gotToday: true },
    ]);
    expect(lib.STREAK_SHOWS_FROM).toBe(1);
    expect(lib.streakLabel({ days: 1, sleepy: false })).toBe('⚡ 1');
  });
  it('a server without it (not there yet, or switched off) is "none" – not an error; a real error is thrown', async () => {
    for (const answer of [{ data: null, error: { code: 'PGRST202' }, status: 404 }, { data: null, error: { code: '42883' }, status: 400 }, { data: null, error: { code: '42501' }, status: 403 }]) {
      const lib = loadLibrary('peekStreaks', { supabase: server([answer]).supabase });
      expect(await lib.fetchPeekStreaks()).toBe(null);
    }
    const lib = loadLibrary('peekStreaks', { supabase: server([{ data: null, error: { code: '08006', message: 'no signal' }, status: 0 }]).supabase });
    await expect(lib.fetchPeekStreaks()).rejects.toBeTruthy();
  });
});

describe('the shared copy', () => {
  it('asks once while fresh, again when forced, and tells screens when a streak reaches a milestone', async () => {
    const pretend = server([ok([row('bob', 6)]), ok([row('bob', 7)]), ok([row('bob', 7)])]);
    const lib = loadLibrary('peekStreaks', { supabase: pretend.supabase });
    const reached = [];
    lib.onPeekMilestone((friend, days) => reached.push([friend, days]));
    await lib.refreshPeekStreaks('alice');
    await lib.refreshPeekStreaks('alice'); // still fresh: not asked again
    expect(pretend.calls.length).toBe(1);
    expect(reached).toEqual([]); // the first number is never a "well done"
    await lib.refreshPeekStreaks('alice', true); // a peek was just sent: asked again → 6 became 7
    expect(pretend.calls.length).toBe(2);
    expect(reached).toEqual([['bob', 7]]);
    await lib.refreshPeekStreaks('alice', true);
    expect(reached).toEqual([['bob', 7]]); // still 7: said once
  });
  it('two screens asking at the same moment share one request; another account starts from nothing', async () => {
    let finish;
    const waiting = new Promise((resolve) => { finish = resolve; });
    const pretend = server([() => waiting.then(() => ok([row('bob', 6)])), ok([row('zed', 7)])]);
    const lib = loadLibrary('peekStreaks', { supabase: pretend.supabase });
    const reached = [];
    lib.onPeekMilestone((friend, days) => reached.push([friend, days]));
    const first = lib.refreshPeekStreaks('alice');
    const second = lib.refreshPeekStreaks('alice', true);
    finish();
    await Promise.all([first, second]);
    expect(pretend.calls.length).toBe(1);
    await lib.refreshPeekStreaks('erin');
    expect(pretend.calls.length).toBe(2);
    expect(reached).toEqual([]); // another account's 7 is not "went up to 7"
  });
  it('a server without it is only asked again after 10 minutes; a failed check keeps what is shown', async () => {
    const pretend = server([{ data: null, error: { code: 'PGRST202' }, status: 404 }]);
    const lib = loadLibrary('peekStreaks', { supabase: pretend.supabase });
    await lib.refreshPeekStreaks('alice');
    await lib.refreshPeekStreaks('alice', true);
    await lib.refreshPeekStreaks('alice', true);
    expect(pretend.calls.length).toBe(1);
    expect(lib.WAIT_WHEN_MISSING_MS).toBe(10 * 60_000);
    // No signal: nothing is thrown at the screens.
    const failing = loadLibrary('peekStreaks', { supabase: { rpc: async () => { throw new Error('no signal'); } }, globals: { console: { warn() {} } } });
    await expect(failing.refreshPeekStreaks('alice')).resolves.toBeUndefined();
  });
});
