// 📸 Screenshots of a profile (src/lib/profileShots.ts, 16 Dec 2026 – the owner: "make sure users get notifications
// when someone does it"):
// 1. the phone that took the screenshot keeps it and tries again later when the server couldn't be told;
// 2. the owner's phone remembers how many screenshots were already looked at, so new ones show in the app even
//    when the notification was missed.
// Also: while a profile is the screen on top, the post or story screen underneath does not report the screenshot
// as its own (src/lib/insights.ts + src/lib/screenshots.ts).
import { describe, expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

const WAITING = 'peekaboo-profile-shots-waiting';
const SEEN = (me) => `peekaboo-profile-shots-seen:${me}`;
const HOUR = 60 * 60 * 1000;

// A pretend phone and server. `answers`: what the server says to each call, in order (the last one repeats):
// 'ok', 'fail' (an error comes back), 'throw' (no connection at all), 'old-server', a number (that many people
// took one screenshot of your profile each), { people, screenshots }, or a promise of one of these (a slow answer).
function setup({ answers = ['ok'], saved = {}, broken = false } = {}) {
  const memory = new Map(Object.entries(saved));
  const calls = { rpc: [], set: [], removed: [] };
  let turn = 0;
  const storage = {
    getItem: async (key) => { if (broken) throw new Error('memory is broken'); return memory.get(key) ?? null; },
    setItem: async (key, value) => { calls.set.push(key); if (broken) throw new Error('memory is full'); memory.set(key, value); },
    removeItem: async (key) => { calls.removed.push(key); memory.delete(key); },
  };
  const lib = loadLibrary('profileShots', {
    supabase: {
      rpc: async (name, args) => {
        calls.rpc.push(args ? [name, args.person] : [name]);
        const answer = await answers[Math.min(turn++, answers.length - 1)];
        if (answer === 'throw') throw new Error('Network request failed');
        if (answer === 'fail') return { data: null, error: { message: 'Network request failed' } };
        if (answer === 'old-server') return { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } };
        if (typeof answer === 'number') return { data: { plus: false, people: answer, screenshots: answer, takers: [] }, error: null };
        if (typeof answer === 'object') return { data: { plus: false, takers: [], ...answer }, error: null };
        return { data: null, error: null };
      },
    },
    mocks: {
      '@react-native-async-storage/async-storage': { __esModule: true, default: storage, ...storage },
      react: { useEffect() {}, useCallback: (work) => work, useSyncExternalStore: (watch, get) => get() },
      'react-native': { AppState: { addEventListener: () => ({ remove() {} }) } },
      './notifications': { onNotificationArrived: () => () => {} },
      './screenshots': { useProfileOnTop() {}, useScreenshotDetector() {} },
    },
  });
  const waiting = () => JSON.parse(memory.get(WAITING) ?? '[]');
  return { lib, memory, calls, waiting, setAnswers: (next) => { answers = next; turn = 0; } };
}

describe('telling the server about a screenshot of a profile', () => {
  it('told at once: nothing is kept on the phone', async () => {
    const { lib, calls, memory } = setup();
    await lib.recordProfileScreenshot('me', 'bob');
    expect(calls.rpc).toEqual([['record_profile_screenshot', 'bob']]);
    expect(memory.has(WAITING)).toBe(false);
  });

  it('your own profile, or nobody: the server is not asked at all', async () => {
    const { lib, calls } = setup();
    await lib.recordProfileScreenshot('me', 'me');
    await lib.recordProfileScreenshot('me', '');
    await lib.recordProfileScreenshot('', 'bob');
    expect(calls.rpc).toEqual([]);
  });

  for (const answer of ['fail', 'throw']) {
    it(`no signal (${answer}): kept on the phone, and sent the next time the app opens`, async () => {
      const { lib, calls, waiting, memory, setAnswers } = setup({ answers: [answer] });
      await lib.recordProfileScreenshot('me', 'bob');
      expect(waiting().map((item) => [item.from, item.person])).toEqual([['me', 'bob']]);
      setAnswers(['ok']);
      await lib.sendWaitingProfileScreenshots('me');
      expect(calls.rpc).toEqual([['record_profile_screenshot', 'bob'], ['record_profile_screenshot', 'bob']]);
      expect(memory.has(WAITING)).toBe(false);
      // Nothing left: opening the app again asks nothing.
      await lib.sendWaitingProfileScreenshots('me');
      expect(calls.rpc.length).toBe(2);
    });
  }

  it('a server from before profile screenshots: not kept (trying again would never work)', async () => {
    const { lib, memory } = setup({ answers: ['old-server'] });
    await lib.recordProfileScreenshot('me', 'bob');
    expect(memory.has(WAITING)).toBe(false);
  });

  it('still no signal when the app opens: it keeps waiting; the same person waits only once', async () => {
    const { lib, waiting } = setup({ answers: ['fail'] });
    await lib.recordProfileScreenshot('me', 'bob');
    await lib.recordProfileScreenshot('me', 'bob');
    await lib.recordProfileScreenshot('me', 'cara');
    await lib.sendWaitingProfileScreenshots('me');
    expect(waiting().map((item) => item.person)).toEqual(['bob', 'cara']);
  });

  it('a pass stops at the first one that gets no answer, and what was told is saved straight away', async () => {
    const { lib, calls, waiting, setAnswers } = setup({ answers: ['fail'] });
    for (const person of ['bob', 'cara', 'dan']) await lib.recordProfileScreenshot('me', person);
    calls.rpc.length = 0;
    setAnswers(['ok', 'fail', 'ok']);
    await lib.sendWaitingProfileScreenshots('me');
    expect(calls.rpc.map((call) => call[1])).toEqual(['bob', 'cara'], 'dan is not tried while there is no signal');
    expect(waiting().map((item) => item.person)).toEqual(['cara', 'dan']);
  });

  it('coming back to the app again and again while a pass is running starts no second pass', async () => {
    let give;
    const slow = new Promise((resolve) => { give = resolve; });
    const { lib, calls, waiting, setAnswers } = setup({ answers: ['fail'] });
    await lib.recordProfileScreenshot('me', 'bob');
    calls.rpc.length = 0;
    setAnswers([slow]);
    const first = lib.sendWaitingProfileScreenshots('me');
    await lib.sendWaitingProfileScreenshots('me');
    await lib.sendWaitingProfileScreenshots('me');
    give('ok');
    await first;
    expect(calls.rpc.length).toBe(1);
    expect(waiting()).toEqual([]);
  });

  it('only the account that took the screenshot sends it', async () => {
    const { lib, calls, waiting, setAnswers } = setup({ answers: ['fail'] });
    await lib.recordProfileScreenshot('me', 'bob');
    setAnswers(['ok']);
    await lib.sendWaitingProfileScreenshots('someone-else');
    expect(calls.rpc.length).toBe(1);
    expect(waiting().length).toBe(1);
    await lib.sendWaitingProfileScreenshots('me');
    expect(waiting()).toEqual([]);
  });

  it('a phone whose memory is broken never crashes the app', async () => {
    const { lib } = setup({ answers: ['fail'], broken: true });
    await expect(lib.recordProfileScreenshot('me', 'bob')).resolves.toBeUndefined();
    await expect(lib.sendWaitingProfileScreenshots('me')).resolves.toBeUndefined();
  });

  it('what may wait: nothing older than a day, nothing broken, one per person, 20 at most (the newest)', () => {
    const { lib } = setup();
    const now = 1_000_000_000_000;
    expect(lib.keepWaiting('nonsense', now)).toEqual([]);
    expect(lib.keepWaiting([
      { from: 'me', person: 'old', at: now - 25 * HOUR },
      { from: 'me', person: 'future', at: now + 25 * HOUR },
      { from: 'me', person: 'me', at: now },
      { from: 'me', at: now },
      null,
      { from: 'me', person: 'bob', at: now - 2 * HOUR },
      { from: 'me', person: 'bob', at: now - HOUR },
      { from: 'me', person: 'cara', at: now - 3 * HOUR },
    ], now)).toEqual([
      { from: 'me', person: 'cara', at: now - 3 * HOUR },
      { from: 'me', person: 'bob', at: now - HOUR },
    ]);
    const many = Array.from({ length: 30 }, (_, i) => ({ from: 'me', person: `p${i}`, at: now - (30 - i) * 1000 }));
    const kept = lib.keepWaiting(many, now);
    expect(kept.length).toBe(lib.WAITING_MOST);
    expect(kept.at(-1).person).toBe('p29');
    expect(kept[0].person).toBe('p10');
  });
});

describe('new screenshots of your own profile', () => {
  const numbers = (lib, me = 'me') => lib.useNewProfileScreenshots(me, false);

  it('the maths: nothing is new until both numbers are known, and never less than none', () => {
    const { lib } = setup();
    expect(lib.newProfileScreenshots(null, 2)).toBe(0);
    expect(lib.newProfileScreenshots(5, null)).toBe(0);
    expect(lib.newProfileScreenshots(5, 2)).toBe(3);
    expect(lib.newProfileScreenshots(2, 5)).toBe(0);
  });

  it('before the server has answered: nothing', () => {
    const { lib } = setup();
    expect(numbers(lib)).toEqual({ total: 0, fresh: 0 });
  });

  it('the first time: every screenshot is new; looking counts them as seen, on this phone', async () => {
    const { lib, memory } = setup({ answers: [3] });
    await lib.refreshProfileScreenshots('me');
    expect(numbers(lib)).toEqual({ total: 3, fresh: 3 });
    lib.markProfileScreenshotsSeen('me');
    expect(numbers(lib)).toEqual({ total: 3, fresh: 0 });
    expect(memory.get(SEEN('me'))).toBe('3');
  });

  it('a new person is new; the phone remembers who you saw after a restart', async () => {
    const { lib } = setup({ answers: [5], saved: { [SEEN('me')]: '3' } });
    await lib.refreshProfileScreenshots('me');
    expect(numbers(lib)).toEqual({ total: 5, fresh: 2 });
  });

  // One notification per person (the owner, 16 Dec 2026) – the same inside the app.
  it('the same person again: the number of screenshots goes up, but nobody is new', async () => {
    const { lib, setAnswers } = setup({ answers: [{ people: 1, screenshots: 1 }] });
    await lib.refreshProfileScreenshots('me');
    expect(numbers(lib)).toEqual({ total: 1, fresh: 1 });
    lib.markProfileScreenshotsSeen('me');
    setAnswers([{ people: 1, screenshots: 4 }]);
    await lib.refreshProfileScreenshots('me');
    expect(numbers(lib)).toEqual({ total: 4, fresh: 0 });
    setAnswers([{ people: 2, screenshots: 5 }]);
    await lib.refreshProfileScreenshots('me');
    expect(numbers(lib)).toEqual({ total: 5, fresh: 1 });
  });

  it('an answer without the numbers (an older server) changes nothing', async () => {
    const { lib } = setup({ answers: [{ screenshots: 3 }] });
    await lib.refreshProfileScreenshots('me');
    expect(numbers(lib)).toEqual({ total: 0, fresh: 0 });
  });

  it('fewer than you had seen (an account was deleted): counts from there, so the next one is new', async () => {
    const { lib, memory, setAnswers } = setup({ answers: [2], saved: { [SEEN('me')]: '5' } });
    await lib.refreshProfileScreenshots('me');
    expect(numbers(lib)).toEqual({ total: 2, fresh: 0 });
    expect(memory.get(SEEN('me'))).toBe('2');
    setAnswers([3]);
    await lib.refreshProfileScreenshots('me');
    expect(numbers(lib)).toEqual({ total: 3, fresh: 1 });
  });

  it('no signal: the numbers you had stay, and nothing counts as seen by mistake', async () => {
    const { lib, calls, setAnswers } = setup({ answers: [4], saved: { [SEEN('me')]: '1' } });
    await lib.refreshProfileScreenshots('me');
    setAnswers(['throw']);
    await lib.refreshProfileScreenshots('me');
    expect(numbers(lib)).toEqual({ total: 4, fresh: 3 });
    // Never known: marking as seen does nothing.
    const fresh = setup({ answers: ['fail'] });
    await fresh.lib.refreshProfileScreenshots('me');
    fresh.lib.markProfileScreenshotsSeen('me');
    expect(fresh.calls.set).toEqual([]);
    expect(calls.set).toEqual([]);
  });

  it('another account on the same phone starts with its own numbers', async () => {
    const { lib, setAnswers } = setup({ answers: [4] });
    await lib.refreshProfileScreenshots('me');
    expect(numbers(lib, 'other')).toEqual({ total: 0, fresh: 0 });
    setAnswers([1]);
    await lib.refreshProfileScreenshots('other');
    expect(numbers(lib, 'other')).toEqual({ total: 1, fresh: 1 });
    expect(numbers(lib, 'me')).toEqual({ total: 0, fresh: 0 });
    lib.markProfileScreenshotsSeen('me');
    expect(numbers(lib, 'other')).toEqual({ total: 1, fresh: 1 });
  });

  it('an older answer that comes in late never covers a newer one', async () => {
    let give;
    const slow = new Promise((resolve) => { give = resolve; });
    // The first ask is answered late with 2, the second at once with 5.
    const { lib } = setup({ answers: [slow, 5] });
    const first = lib.refreshProfileScreenshots('me');
    await lib.refreshProfileScreenshots('me');
    expect(numbers(lib)).toEqual({ total: 5, fresh: 5 });
    give(2);
    await first;
    expect(numbers(lib)).toEqual({ total: 5, fresh: 5 });
  });
});

describe('a profile opened from a post or story', () => {
  // insights.ts with the real screenshots.ts counter; the detector hands back the function a screenshot would call.
  function setup() {
    const calls = { rpc: [] };
    const effects = [];
    let detector = null;
    const react = {
      useEffect: (work) => { effects.push(work); },
      useEffectEvent: (work) => work,
      useCallback: (work) => work,
    };
    const screenshots = loadLibrary('screenshots', {
      mocks: { react, './chat': { sendScreenshotNotice: async () => {} } },
    });
    const insights = loadLibrary('insights', {
      supabase: { rpc: async (name, args) => { calls.rpc.push([name, args]); return { error: null }; } },
      mocks: {
        react,
        './stories': { markStorySeen: async () => {} },
        './screenshots': { profileOnTop: screenshots.profileOnTop, useScreenshotDetector: (enabled, onScreenshot) => { detector = enabled ? onScreenshot : null; } },
      },
    });
    // Runs the effects a screen would run, and gives back how to undo them (the screen going away).
    const run = () => { const undo = effects.splice(0).map((work) => work()); return () => undo.forEach((stop) => stop?.()); };
    return { calls, screenshots, insights, run, screenshot: () => detector?.() };
  }

  it('a screenshot of a post is recorded as usual', () => {
    const { calls, insights, screenshot } = setup();
    insights.useContentScreenshots('post', 'p1', true);
    screenshot();
    expect(calls.rpc).toEqual([['record_screenshot', { kind: 'post', target: 'p1' }]]);
  });

  it('while a profile is the screen on top, the post underneath says nothing; after going back it counts again', () => {
    const { calls, insights, screenshots, run, screenshot } = setup();
    insights.useContentScreenshots('post', 'p1', true);
    screenshots.useProfileOnTop(true);
    const leave = run();
    expect(screenshots.profileOnTop()).toBe(true);
    screenshot();
    expect(calls.rpc).toEqual([]);
    leave();
    expect(screenshots.profileOnTop()).toBe(false);
    screenshot();
    expect(calls.rpc.length).toBe(1);
  });

  it('your own profile (not "on top" for this) changes nothing', () => {
    const { screenshots, run } = setup();
    screenshots.useProfileOnTop(false);
    run();
    expect(screenshots.profileOnTop()).toBe(false);
  });
});
