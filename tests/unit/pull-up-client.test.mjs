import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

// Pull up 📍 in the app (src/lib/pullUp.ts), with a stand-in clock, stand-in timers and a pretend Supabase where
// every load and every tap waits until the test answers it. Also the "Pull up invites" setting
// (src/lib/notificationPrefs.ts) and tapping a Pull up notification (src/lib/notifications.ts). The server's own
// rules (friends only, who sees which names, the limits, the notifications) are in tests/database/pull-up.test.mjs.

const MIGRATION = 'supabase/migrations/20270105000000_pull_up.sql';
const START = Date.parse('2026-11-27T18:00:00.000Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const iso = (ms) => new Date(ms).toISOString();
const plain = (value) => JSON.parse(JSON.stringify(value));
const flush = async () => { for (let n = 0; n < 6; n++) await new Promise((resolve) => setImmediate(resolve)); };

const person = (id) => ({ id, username: id, display_name: id.toUpperCase(), avatar_path: null });
const guest = (rowId, userId, answer = 'waiting') => ({ id: rowId, user_id: userId, answer, answered_at: null, person: person(userId) });
function pullUp({ id = 'p1', sender = 'sam', invitees = [guest('i-me', 'me')], startsIn = HOUR, invited, going, cant } = {}) {
  const starts = START + startsIn;
  return {
    id, sender_id: sender, note: '🎉 Party', place: 'My place', starts_at: iso(starts), ends_at: iso(starts + 6 * HOUR), created_at: iso(START),
    invited_count: invited ?? invitees.length,
    going_count: going ?? invitees.filter((i) => i.answer === 'going').length,
    cant_count: cant ?? invitees.filter((i) => i.answer === 'cant').length,
    sender: person(sender), invitees,
  };
}

function setup() {
  const clock = { now: START };
  class FakeDate extends Date {
    constructor(...args) { super(...(args.length ? args : [clock.now])); }
    static now() { return clock.now; }
  }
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
  const answerWith = (resolve) => (data, error = null, status = error ? 400 : 200) => resolve({ data, error, status });
  const reports = [];
  const supabase = {
    from(table) {
      // A plain report (src/lib/safety.ts), when a pull up's own report can't be used.
      if (table === 'reports') return { insert: async (row) => { reports.push(row); return { error: null }; } };
      expect(table).toBe('pull_ups');
      return {
        select(columns) {
          return {
            order(column, options) {
              return new Promise((resolve) => loads.push({ columns, column, options, answer: answerWith(resolve) }));
            },
          };
        },
      };
    },
    rpc(name, args) {
      return new Promise((resolve, reject) => taps.push({ name, args, answer: answerWith(resolve), fail: reject }));
    },
    channel(name) {
      const channel = { name, bindings: [], on(kind, filter, callback) { this.bindings.push({ kind, filter, callback }); return this; }, subscribe() { return this; } };
      channels.push(channel);
      return channel;
    },
    removeChannel(channel) { removed.push(channel); },
  };
  const appListeners = new Set();
  const arrived = [];
  const react = {
    useSyncExternalStore: (_subscribe, read) => read(),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: (effect) => { effect(); },
  };
  const lib = loadLibrary('pullUp', {
    supabase,
    globals,
    mocks: {
      react,
      'react-native': { AppState: { addEventListener: (_event, listener) => { appListeners.add(listener); return { remove: () => appListeners.delete(listener) }; } } },
      'expo-crypto': { randomUUID: () => 'phone-made-id' },
      './notifications': { onNotificationArrived: (type, callback) => { arrived.push({ type, callback }); return () => {}; } },
    },
  });
  return { lib, clock, timers, intervals, loads, taps, channels, removed, appListeners, arrived, reports };
}

// What a screen sees (without loading anything itself).
const seen = (lib, me) => {
  const view = lib.usePullUps(me, false);
  return { available: view.available, ids: view.list.map((p) => p.id), waiting: view.waiting };
};
const shown = (lib, me, id = 'p1') => lib.usePullUps(me, false).list.find((p) => p.id === id);
async function loaded(t, rows) {
  const load = t.lib.refreshPullUps('me', true);
  t.loads.at(-1).answer(rows);
  await load;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

it('reads exactly the app\'s columns with all three foreign-key hints, soonest first, and drops people it can\'t see', async () => {
  const t = setup();
  const rows = t.lib.fetchPullUps();
  expect(t.loads[0].columns).toBe(
    'id,sender_id,note,place,starts_at,ends_at,created_at,invited_count,going_count,cant_count,'
    + 'sender:profiles!pull_ups_sender_id_fkey(*),'
    + 'invitees:pull_up_invitees!pull_up_invitees_pull_up_id_fkey(id,user_id,answer,answered_at,person:profiles!pull_up_invitees_user_id_fkey(*))',
  );
  expect([t.loads[0].column, plain(t.loads[0].options)]).toEqual(['starts_at', { ascending: true }]);
  const blockedMe = { ...pullUp({ id: 'gone' }), sender: null };
  const withHidden = pullUp({ invitees: [guest('i-me', 'me'), { ...guest('i-x', 'x'), person: null }] });
  t.loads[0].answer([blockedMe, withHidden]);
  const answer = plain(await rows);
  expect(answer.map((p) => p.id)).toEqual(['p1']);
  expect(answer[0].invitees.map((i) => i.user_id)).toEqual(['me']);
});

it('sends exactly the arguments the three server functions take', async () => {
  const t = setup();
  const send = t.lib.sendPullUp('me', { id: 'p1', friends: ['bob', 'cara'], note: 'Hi', place: 'Park', startsAt: new Date(START + HOUR) });
  t.taps[0].answer(2);
  await send;
  const answer = t.lib.answerPullUp('me', 'p2', true);
  t.taps[1].answer('going');
  await answer;
  const cancel = t.lib.cancelPullUp('me', 'p3');
  t.taps[2].answer(null);
  await cancel;
  const report = t.lib.reportPullUp('me', { id: 'p5', sender_id: 'sam' }, 'spam');
  t.taps[3].answer(null);
  await report;
  expect(t.taps.map((tap) => [tap.name, plain(tap.args)])).toEqual([
    ['send_pull_up', { invite_id: 'p1', friend_ids: ['bob', 'cara'], note_text: 'Hi', place_text: 'Park', starts: iso(START + HOUR), expected_user_id: 'me' }],
    ['answer_pull_up', { invite_id: 'p2', coming: true, expected_user_id: 'me' }],
    ['cancel_pull_up', { invite_id: 'p3', expected_user_id: 'me' }],
    ['report_pull_up', { invite_id: 'p5', reason: 'spam', expected_user_id: 'me' }],
  ]);
  const sql = readFileSync(MIGRATION, 'utf8');
  for (const tap of t.taps) {
    const match = sql.match(new RegExp(`create or replace function public\\.${tap.name}\\(([^)]*)\\)`));
    expect(match, tap.name).toBeTruthy();
    const params = match[1].split(',').map((p) => p.trim().split(/\s+/)[0]);
    expect(params.sort()).toEqual(Object.keys(tap.args).sort());
  }
  // The app's limits are the server's.
  expect(sql).toContain(`if cardinality(wanted) > ${t.lib.PULL_UP_MAX_FRIENDS} then`);
  expect(sql).toContain(`char_length(clean_note) > ${t.lib.PULL_UP_NOTE_MAX}`);
  expect(sql).toContain(`char_length(clean_place) > ${t.lib.PULL_UP_PLACE_MAX}`);
  expect(sql).toContain(`if sent_invites + 1 > ${t.lib.PULL_UPS_PER_DAY} then`);
  expect(sql).toContain(`if sent_people + cardinality(invited) > ${t.lib.PULL_UP_PEOPLE_PER_DAY} then`);
  expect(sql).toContain(`raise exception '${t.lib.PULL_UP_GONE}';`);
  expect(sql).toContain(`interval '${t.lib.PULL_UP_HOURS} hours'`);
  // "Now" is sent as no time at all (the server's own clock).
  const now = t.lib.sendPullUp('me', { id: 'p4', friends: ['bob'], note: 'Hi', place: 'Park', startsAt: null });
  expect(t.taps[4].args.starts).toBe(null);
  t.taps[4].answer(1);
  await now;
  expect(t.lib.newPullUpId()).toBe('phone-made-id');
});

it.each([
  ['PGRST205', 404], // no table yet (PostgREST)
  ['42P01', 404], // no table yet (the database)
  ['42501', 401], // the emergency off switch (no permission to read)
  ['PGRST202', 404],
  ['42883', 404],
  [undefined, 404],
])('a server without Pull up (%s, %s) hides it quietly and opens no live channel', async (code, status) => {
  const t = setup();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const stop = t.lib.listenForPullUps('me');
  t.loads[0].answer(null, { code, message: 'not here' }, status);
  await flush();
  expect(seen(t.lib, 'me')).toEqual({ available: false, ids: [], waiting: 0 });
  expect(t.lib.usePullUps('me', false).checked).toBe(true);
  expect(t.channels).toEqual([]);
  expect(warn).not.toHaveBeenCalled();
  warn.mockRestore();
  stop();
});

it('another failure (no signal) keeps what is shown, and says the server didn\'t answer', async () => {
  const t = setup();
  await loaded(t, [pullUp()]);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const again = t.lib.refreshPullUps('me', true);
  t.loads[1].answer(null, { message: 'Network request failed' }, 0);
  await expect(again).resolves.toBe(false);
  expect(warn).toHaveBeenCalledTimes(1);
  warn.mockRestore();
  expect(seen(t.lib, 'me')).toEqual({ available: true, ids: ['p1'], waiting: 1 });
  // Before the first answer, the hook says nothing is known yet.
  const fresh = setup();
  void fresh.lib.refreshPullUps('me');
  expect(fresh.lib.usePullUps('me', false)).toMatchObject({ available: false, checked: false });
});

it('loads again only after 30 seconds unless forced; two screens opening at once share one load', async () => {
  const t = setup();
  const first = t.lib.refreshPullUps('me');
  expect(t.lib.refreshPullUps('me')).toBe(first);
  t.loads[0].answer([]);
  await first;
  await t.lib.refreshPullUps('me');
  expect(t.loads).toHaveLength(1);
  t.clock.now += 31_000;
  void t.lib.refreshPullUps('me');
  expect(t.loads).toHaveLength(2);
});

it('ended pull ups drop off by the clock; "waiting" counts only invites you haven\'t answered', async () => {
  const t = setup();
  // (The server sends them soonest first.)
  await loaded(t, [
    pullUp({ id: 'soon', startsIn: 10 * MINUTE }), // ends 6h10m from now
    pullUp({ id: 'mine', sender: 'me', invitees: [guest('i-3', 'bob')] }), // yours: never "waiting" for you
    pullUp({ id: 'later', startsIn: 2 * HOUR, invitees: [guest('i-2', 'me', 'going')] }),
  ]);
  expect(seen(t.lib, 'me')).toEqual({ available: true, ids: ['soon', 'mine', 'later'], waiting: 1 });
  t.clock.now = START + 10 * MINUTE + 6 * HOUR + 1; // "soon" has ended (before any new load)
  expect(seen(t.lib, 'me')).toEqual({ available: true, ids: ['mine', 'later'], waiting: 0 });
  t.clock.now = START + 9 * HOUR;
  expect(seen(t.lib, 'me').ids).toEqual([]);
});

it('a screen with `load` loads when it opens, when you come back to the app, and once for a burst of Pull up notifications', async () => {
  const t = setup();
  t.lib.usePullUps('me', true);
  expect(t.loads).toHaveLength(1);
  t.loads[0].answer([]);
  await flush();
  expect(t.arrived.map((a) => a.type)).toEqual(['pull_up']);
  // Back to the app after a while.
  t.clock.now += 31_000;
  for (const listener of t.appListeners) listener('active');
  expect(t.loads).toHaveLength(2);
  t.loads[1].answer([]);
  await flush();
  // Two notifications arrive at once: one load.
  t.arrived[0].callback();
  t.arrived[0].callback();
  expect(t.timers).toHaveLength(1);
  t.timers.shift().callback();
  expect(t.loads).toHaveLength(3);
  // Without `load`, nothing at all.
  const other = setup();
  other.lib.usePullUps('me', false);
  expect(other.loads).toHaveLength(0);
  expect(other.arrived).toEqual([]);
});

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

it('sending: gives back how many got it and loads again; a clear "no" throws the server\'s words', async () => {
  const t = setup();
  const send = t.lib.sendPullUp('me', { id: 'p1', friends: ['bob', 'cara'], note: 'Hi', place: 'Park', startsAt: null });
  t.taps[0].answer(1);
  await expect(send).resolves.toBe(1);
  expect(t.loads).toHaveLength(1);

  const limit = "You've sent a lot of pull ups today – try again tomorrow.";
  const refused = t.lib.sendPullUp('me', { id: 'p2', friends: ['bob'], note: 'Hi', place: 'Park', startsAt: null });
  t.taps[1].answer(null, { code: 'P0001', message: limit });
  await expect(refused).rejects.toMatchObject({ message: limit, code: 'P0001' });
  expect(t.loads).toHaveLength(1); // nothing to check after a clear "no"

  const word = t.lib.sendPullUp('me', { id: 'p3', friends: ['bob'], note: 'bad', place: 'Park', startsAt: null });
  t.taps[2].answer(null, { code: '23514', message: "That word isn't allowed on Peekaboo." });
  const clear = await word.catch((error) => error);
  expect(clear).toMatchObject({ code: '23514', message: "That word isn't allowed on Peekaboo." });
  // A clear "no" was never sent: the screen may change it again.
  expect(t.lib.maybeSent(clear)).toBe(false);
  expect(t.lib.maybeSent(null)).toBe(false);
});

it('sending: when the answer got lost, it asks the server – there means sent, not there means the error', async () => {
  const t = setup();
  // No answer at all, but the server did save it.
  const lost = t.lib.sendPullUp('me', { id: 'p1', friends: ['bob', 'cara'], note: 'Hi', place: 'Park', startsAt: null });
  t.taps[0].fail(new Error('Network request failed'));
  await flush();
  expect(t.loads).toHaveLength(1);
  t.loads[0].answer([pullUp({ id: 'p1', sender: 'me', invitees: [guest('i-1', 'bob'), guest('i-2', 'cara')] })]);
  await expect(lost).resolves.toBe(2);

  // A gateway that gave up (504, no code), and the server didn't save it: the error, so the screen can try again.
  const gateway = t.lib.sendPullUp('me', { id: 'p2', friends: ['bob'], note: 'Hi', place: 'Park', startsAt: null });
  t.taps[1].answer(null, { message: 'Gateway Timeout' }, 504);
  await flush();
  t.loads[1].answer([pullUp({ id: 'p1', sender: 'me' })]);
  const unsure = await gateway.catch((error) => error);
  expect(unsure).toMatchObject({ message: 'Gateway Timeout' });
  // Marked "may have been sent", so the invite screen keeps everything as it is for the next try.
  expect(t.lib.maybeSent(unsure)).toBe(true);

  // Someone else's pull up with that id never counts as yours.
  const theirs = t.lib.sendPullUp('me', { id: 'p9', friends: ['bob'], note: 'Hi', place: 'Park', startsAt: null });
  t.taps[2].fail(new Error('Network request failed'));
  await flush();
  t.loads[2].answer([pullUp({ id: 'p9', sender: 'sam' })]);
  const lostAgain = await theirs.catch((error) => error);
  expect(lostAgain).toMatchObject({ message: 'Network request failed' });
  expect(t.lib.maybeSent(lostAgain)).toBe(true);
});

it('sending to a server without Pull up says so in plain words, and the table decides whether to hide it', async () => {
  const t = setup();
  await loaded(t, []);
  const send = t.lib.sendPullUp('me', { id: 'p1', friends: ['bob'], note: 'Hi', place: 'Park', startsAt: null });
  t.taps[0].answer(null, { code: '42501', message: 'permission denied for function send_pull_up' }, 401);
  await expect(send).rejects.toMatchObject({ message: "Pull up isn't available right now.", code: '42501' });
  // Only sending was switched off: the pull ups already sent still show.
  t.loads[1].answer([pullUp()]);
  await flush();
  expect(seen(t.lib, 'me').available).toBe(true);
});

// ---------------------------------------------------------------------------
// Answering and calling off
// ---------------------------------------------------------------------------

it('answering shows at once (with the totals), and stays after the server says yes', async () => {
  const t = setup();
  await loaded(t, [pullUp({ invitees: [guest('i-me', 'me')], invited: 3, going: 1, cant: 1 })]);
  const going = t.lib.answerPullUp('me', 'p1', true);
  expect(t.lib.myAnswer(shown(t.lib, 'me'), 'me')).toBe('going');
  expect([shown(t.lib, 'me').going_count, shown(t.lib, 'me').cant_count]).toEqual([2, 1]);
  expect(seen(t.lib, 'me').waiting).toBe(0);
  // A load that was asked before the answer was saved comes back late: it can't undo it.
  const old = t.lib.refreshPullUps('me', true);
  t.taps[0].answer('going');
  await expect(going).resolves.toBe('going');
  t.loads[1].answer([pullUp({ invitees: [guest('i-me', 'me')], invited: 3, going: 1, cant: 1 })]);
  await old;
  expect(t.lib.myAnswer(shown(t.lib, 'me'), 'me')).toBe('going');
  expect(shown(t.lib, 'me').going_count).toBe(2);

  // Changing your mind moves you from one total to the other.
  const cant = t.lib.answerPullUp('me', 'p1', false);
  expect([shown(t.lib, 'me').going_count, shown(t.lib, 'me').cant_count]).toEqual([1, 2]);
  t.taps[1].answer('cant');
  await cant;
  expect(t.lib.myAnswer(shown(t.lib, 'me'), 'me')).toBe('cant');
});

it('answering: a "no" or a lost answer puts it back and asks the server what is true; a double tap sends once', async () => {
  const t = setup();
  await loaded(t, [pullUp()]);
  const ended = 'This pull up has ended or was called off.';
  const first = t.lib.answerPullUp('me', 'p1', true);
  const second = t.lib.answerPullUp('me', 'p1', false);
  expect(t.taps).toHaveLength(1);
  await expect(second).resolves.toBe('going');
  t.taps[0].answer(null, { code: 'P0001', message: ended });
  await expect(first).rejects.toMatchObject({ message: ended, code: 'P0001' });
  expect(t.lib.myAnswer(shown(t.lib, 'me'), 'me')).toBe('waiting');
  expect(shown(t.lib, 'me').going_count).toBe(0);
  expect(t.loads).toHaveLength(2);
  t.loads[1].answer([]); // it really is over
  await flush();
  expect(seen(t.lib, 'me').ids).toEqual([]);

  await loaded(t, [pullUp()]);
  const lost = t.lib.answerPullUp('me', 'p1', true);
  t.taps[1].fail(new Error('Network request failed'));
  await expect(lost).rejects.toMatchObject({ message: 'Network request failed' });
  expect(t.lib.myAnswer(shown(t.lib, 'me'), 'me')).toBe('waiting');
  expect(t.loads).toHaveLength(4);
  t.loads[3].answer([pullUp({ invitees: [guest('i-me', 'me', 'going')] })]); // it was saved after all
  await flush();
  expect(t.lib.myAnswer(shown(t.lib, 'me'), 'me')).toBe('going');
  // And the next tap works (it isn't stuck).
  void t.lib.answerPullUp('me', 'p1', false);
  expect(t.taps).toHaveLength(3);
});

it('calling off: gone at once; a "no" or a lost answer brings it back (and asks again); a late old load never brings it back', async () => {
  const t = setup();
  const mine = () => [pullUp({ sender: 'me', invitees: [guest('i-1', 'bob')] })];
  await loaded(t, mine());
  const refused = t.lib.cancelPullUp('me', 'p1');
  expect(seen(t.lib, 'me').ids).toEqual([]);
  // Out of the list at once, but kept as "being called off" so its own screen can keep showing it.
  expect(t.lib.usePullUps('me', false).callingOff.map((p) => p.id)).toEqual(['p1']);
  t.taps[0].answer(null, { code: 'P0001', message: 'Your login has changed - please try again' });
  await expect(refused).rejects.toMatchObject({ message: 'Your login has changed - please try again' });
  expect(seen(t.lib, 'me').ids).toEqual(['p1']);
  t.loads[1].answer(mine());
  await flush();

  const lost = t.lib.cancelPullUp('me', 'p1');
  t.taps[1].fail(new Error('Network request failed'));
  await expect(lost).rejects.toMatchObject({ message: 'Network request failed' });
  expect(seen(t.lib, 'me').ids).toEqual(['p1']);
  expect(t.loads).toHaveLength(3);
  t.loads[2].answer(mine());
  await flush();

  const old = t.lib.refreshPullUps('me', true);
  const done = t.lib.cancelPullUp('me', 'p1');
  t.taps[2].answer(null);
  await done;
  expect(t.lib.usePullUps('me', false).callingOff).toEqual([]);
  t.loads[3].answer(mine()); // asked before it was called off
  await old;
  expect(seen(t.lib, 'me').ids).toEqual([]);
  // A second tap while calling off does nothing.
  await loaded(t, mine());
  void t.lib.cancelPullUp('me', 'p1');
  void t.lib.cancelPullUp('me', 'p1');
  expect(t.taps).toHaveLength(4);
});

it('reporting: the server keeps a copy with the report; without that (older server, or it just ended) a plain report still goes in', async () => {
  const t = setup();
  const target = { id: 'p1', sender_id: 'sam' };
  const saved = t.lib.reportPullUp('me', target, 'bullying');
  t.taps[0].answer(null);
  await saved;
  expect(t.reports).toEqual([]);
  // The pull up was just called off, or the server doesn't have report_pull_up yet: a plain report about the sender.
  for (const [error, status] of [
    [{ code: 'P0001', message: 'This pull up has ended or was called off.' }, 400],
    [{ code: 'PGRST202', message: 'Could not find the function' }, 404],
  ]) {
    const plainReport = t.lib.reportPullUp('me', target, 'bullying');
    t.taps.at(-1).answer(null, error, status);
    await plainReport;
  }
  expect(plain(t.reports)).toEqual([
    { reporter_id: 'me', reported_user_id: 'sam', content_type: 'user', content_id: 'sam', reason: 'bullying' },
    { reporter_id: 'me', reported_user_id: 'sam', content_type: 'user', content_id: 'sam', reason: 'bullying' },
  ]);
  // Any other "no" is shown (nothing else is saved).
  const refused = t.lib.reportPullUp('me', target, 'bullying');
  t.taps.at(-1).answer(null, { code: 'P0001', message: 'Your login has changed - please try again' });
  await expect(refused).rejects.toMatchObject({ message: 'Your login has changed - please try again' });
  expect(t.reports).toHaveLength(2);
});

// ---------------------------------------------------------------------------
// Live updates, accounts
// ---------------------------------------------------------------------------

it('live updates: a removed row nobody here knew about is ignored; a burst makes one load', async () => {
  const t = setup();
  await loaded(t, [pullUp({ invitees: [guest('i-me', 'me')] })]);
  t.lib.pullUpsChanged('me', { eventType: 'DELETE', old: { id: 'a-stranger-row' } });
  t.lib.pullUpsChanged('me', { eventType: 'DELETE', old: {} });
  expect(t.timers).toHaveLength(0);
  // Your invited row was removed (unfriended or blocked): load again – once for the whole burst.
  t.lib.pullUpsChanged('me', { eventType: 'DELETE', old: { id: 'i-me' } });
  t.lib.pullUpsChanged('me', { eventType: 'UPDATE', new: {}, old: {} });
  t.lib.pullUpsChanged('me', { eventType: 'DELETE', old: { id: 'p1' } });
  expect(t.timers).toHaveLength(1);
  expect(t.timers[0].ms).toBe(800);
  t.timers.shift().callback();
  expect(t.loads).toHaveLength(2);
  t.loads[1].answer([]);
  await flush();
  t.lib.pullUpsChanged('me', { eventType: 'DELETE', old: { id: 'p1' } });
  expect(t.timers).toHaveLength(0);
  t.lib.pullUpsChanged('someone-else', { eventType: 'INSERT', new: {}, old: {} });
  expect(t.timers).toHaveLength(0);
});

it('each listener has its own channel on the two Pull up tables only, plus a load every minute; stop ends both', async () => {
  const t = setup();
  const stopOne = t.lib.listenForPullUps('me');
  t.loads[0].answer([]);
  await flush();
  const stopTwo = t.lib.listenForPullUps('me');
  t.loads[1].answer([]);
  await flush();
  expect(t.channels.map((channel) => channel.name)).toEqual(['pull-ups-me-1', 'pull-ups-me-2']);
  for (const channel of t.channels) {
    expect(channel.bindings.map((binding) => [binding.kind, plain(binding.filter)])).toEqual([
      ['postgres_changes', { event: '*', schema: 'public', table: 'pull_ups' }],
      ['postgres_changes', { event: '*', schema: 'public', table: 'pull_up_invitees' }],
    ]);
  }
  expect([...t.intervals.values()].map((interval) => interval.ms)).toEqual([60_000, 60_000]);
  [...t.intervals.values()][0].callback();
  expect(t.loads).toHaveLength(3);
  stopOne();
  stopTwo();
  expect(t.removed).toEqual(t.channels);
  expect(t.intervals.size).toBe(0);
});

it('another account never sees the previous account\'s pull ups, not even from a load still on its way', async () => {
  const t = setup();
  const first = t.lib.refreshPullUps('alice', true);
  t.loads[0].answer([pullUp({ invitees: [guest('i-a', 'alice')] })]);
  await first;
  expect(seen(t.lib, 'alice').ids).toEqual(['p1']);
  const late = t.lib.refreshPullUps('alice', true);
  const switched = t.lib.refreshPullUps('zed');
  expect(seen(t.lib, 'zed')).toEqual({ available: false, ids: [], waiting: 0 });
  expect(seen(t.lib, 'alice')).toEqual({ available: false, ids: [], waiting: 0 });
  t.loads[1].answer([pullUp({ invitees: [guest('i-a', 'alice')] })]);
  await late;
  expect(seen(t.lib, 'zed').ids).toEqual([]);
  t.loads[2].answer([pullUp({ id: 'z1', invitees: [guest('i-z', 'zed')] })]);
  await switched;
  expect(seen(t.lib, 'zed').ids).toEqual(['z1']);
});

// ---------------------------------------------------------------------------
// The pure helpers
// ---------------------------------------------------------------------------

it('who is coming: the names you can see (you first), and how many more you can\'t', () => {
  const { lib } = setup();
  const p = pullUp({ invitees: [guest('i-b', 'bob', 'going'), guest('i-me', 'me', 'going'), guest('i-c', 'cara')], invited: 6, going: 3, cant: 1 });
  const people = lib.pullUpPeople(p, 'me');
  expect(people.going.map((i) => i.user_id)).toEqual(['me', 'bob']);
  expect(people.cant).toEqual([]);
  expect(people.waiting.map((i) => i.user_id)).toEqual(['cara']);
  expect([people.hiddenGoing, people.hiddenCant, people.hiddenWaiting]).toEqual([1, 1, 1]);
  // Never below 0 (a total that hasn't caught up yet).
  const behind = lib.pullUpPeople(pullUp({ invitees: [guest('i-b', 'bob', 'going')], invited: 0, going: 0, cant: 0 }), 'me');
  expect([behind.hiddenGoing, behind.hiddenCant, behind.hiddenWaiting]).toEqual([0, 0, 0]);
  expect(lib.myAnswer(p, 'me')).toBe('going');
  expect(lib.myAnswer(p, 'sam')).toBe(null);
});

it('the invite list: picked first, then up to 5 suggestions (down now, then on the map), each friend once; short lists show everyone', () => {
  const { lib } = setup();
  const names = (people) => people.map((friend) => friend.id);
  const friends = ['ann', 'bob', 'cara', 'dan', 'eve', 'fay', 'gus', 'hal', 'ivy', 'jo'].map(person);
  const base = { first: ['hal', 'zed'], picked: new Set(['hal']), down: new Set(['jo', 'cara', 'hal']), onMap: ['eve', 'jo', 'bob', 'me', 'fay', 'gus', 'ivy'], all: false, search: '' };
  expect(lib.PULL_UP_SUGGESTED).toBe(5);
  expect(lib.PULL_UP_LIST_ALL_UPTO).toBe(6);
  // zed isn't a friend; Hal is down but picked, so not suggested again; Jo is down and on the map, suggested once.
  let list = lib.inviteList(friends, base);
  expect(names(list.first)).toEqual(['hal']);
  expect(names(list.others)).toEqual(['cara', 'jo', 'eve', 'bob', 'fay']);
  expect([list.short, list.noMatch]).toEqual([false, false]);
  // A ticked friend outside the suggestions stays listed (in the same order as the full list).
  list = lib.inviteList(friends, { ...base, picked: new Set(['hal', 'ann']) });
  expect(names(list.others)).toEqual(['cara', 'jo', 'eve', 'bob', 'fay', 'ann']);
  // Ticking a suggestion changes nothing in the order.
  expect(names(lib.inviteList(friends, { ...base, picked: new Set(['hal', 'eve']) }).others)).toEqual(['cara', 'jo', 'eve', 'bob', 'fay']);
  // See all: everyone else, suggestions first, then by name.
  list = lib.inviteList(friends, { ...base, all: true });
  expect(names(list.others)).toEqual(['cara', 'jo', 'eve', 'bob', 'fay', 'gus', 'ivy', 'ann', 'dan']);
  // 6 friends or fewer: everyone, in the same order, whatever "See all" says.
  const six = friends.slice(0, 6);
  list = lib.inviteList(six, { ...base, first: ['eve'], picked: new Set(['eve']) });
  expect(list.short).toBe(true);
  expect(names(list.first)).toEqual(['eve']);
  expect(names(list.others)).toEqual(['cara', 'bob', 'fay', 'ann', 'dan']);
  expect(lib.inviteList([], base)).toEqual({ short: true, first: [], others: [], noMatch: false });
});

it('the invite list\'s search: by name or @username, any letters; picked friends always stay; nobody found says so', () => {
  const { lib } = setup();
  const names = (people) => people.map((friend) => friend.id);
  const friends = [
    { id: 'a', username: 'sam.k', display_name: 'Samira', avatar_path: null },
    { id: 'b', username: 'bobby', display_name: null, avatar_path: null },
    { id: 'c', username: 'cee', display_name: 'Cara Sampson', avatar_path: null },
    ...['d', 'e', 'f', 'g'].map((id) => ({ id, username: `user${id}`, display_name: `Person ${id}`, avatar_path: null })),
  ];
  const search = (text, picked = []) => lib.inviteList(friends, { first: [], picked: new Set(picked), down: new Set(), onMap: [], all: true, search: text });
  expect(names(search('SAM').others)).toEqual(['a', 'c']);
  expect(names(search('  @bob ').others)).toEqual(['b']);
  expect(names(search('sam.k').others)).toEqual(['a']);
  expect(names(search('zz', ['e']).others)).toEqual(['e']);
  expect(search('zz', ['e']).noMatch).toBe(true);
  expect(search('cee').noMatch).toBe(false);
  expect(names(search('').others)).toHaveLength(7);
  expect(search('').noMatch).toBe(false);
  expect(lib.fitsSearch(friends[1], '@')).toBe(true);
  // A friend listed first who fits is a match too ("No friends match" only when nobody at all fits).
  const firstFour = (text) => lib.inviteList(friends, { first: ['a', 'b', 'c', 'd'], picked: new Set(), down: new Set(), onMap: [], all: true, search: text });
  expect(firstFour('bob')).toMatchObject({ short: false, others: [], noMatch: false });
  expect(names(firstFour('').others)).toEqual(['e', 'f', 'g']);
  expect(firstFour('@')).toMatchObject({ noMatch: false });
  expect(firstFour('zz')).toMatchObject({ others: [], noMatch: true });
  // With everyone listed first there's nothing to search: everyone is listed (no "See all", no search box).
  const everyoneFirst = lib.inviteList(friends, { first: friends.map((friend) => friend.id), picked: new Set(), down: new Set(), onMap: [], all: true, search: 'zz' });
  expect(everyoneFirst).toMatchObject({ short: true, others: [], noMatch: false });
});

it('the invite list: "See all" only when it shows at least 3 more friends (otherwise everyone is listed); ticking never changes that', () => {
  const { lib } = setup();
  const names = (people) => people.map((friend) => friend.id);
  expect(lib.PULL_UP_SEE_ALL_LEAST).toBe(3);
  const friends = (count) => ['ann', 'bob', 'cara', 'dan', 'eve', 'fay', 'gus', 'hal', 'ivy', 'jo'].slice(0, count).map(person);
  // Ann, Bob and Cara are down; Dan and Eve are on the map: 5 suggestions.
  const busy = { first: [], picked: new Set(), down: new Set(['ann', 'bob', 'cara']), onMap: ['dan', 'eve'], all: false, search: '' };
  // 7 friends: "See all" would add 2 – everyone is listed.
  let list = lib.inviteList(friends(7), busy);
  expect(list.short).toBe(true);
  expect(names(list.others)).toEqual(['ann', 'bob', 'cara', 'dan', 'eve', 'fay', 'gus']);
  // 8 friends: 3 more – the button.
  list = lib.inviteList(friends(8), busy);
  expect(list.short).toBe(false);
  expect(names(list.others)).toEqual(['ann', 'bob', 'cara', 'dan', 'eve']);
  // Ticking one of the 3 in "See all" keeps the button (and the search box) where they are.
  expect(lib.inviteList(friends(8), { ...busy, all: true, picked: new Set(['hal']) }).short).toBe(false);
  // Nobody suggested: 7 friends hide all 7 behind the button, as before.
  expect(lib.inviteList(friends(7), { ...busy, down: new Set(), onMap: [] }).short).toBe(false);
  // Friends listed first count as shown: 9 friends, 2 picked on the map, 5 suggested → 2 more → everyone.
  list = lib.inviteList(friends(9), { ...busy, first: ['hal', 'ivy'], picked: new Set(['hal', 'ivy']) });
  expect(list.short).toBe(true);
  expect(names([...list.first, ...list.others])).toEqual(['hal', 'ivy', 'ann', 'bob', 'cara', 'dan', 'eve', 'fay', 'gus']);
});

it('picked names, short enough for one line: "Sam", "Sam and Alex", "Sam and 2 more"', () => {
  const { lib } = setup();
  expect(lib.pickedNames([])).toBe('');
  expect(lib.pickedNames(['Sam'])).toBe('Sam');
  expect(lib.pickedNames(['Sam', 'Alex'])).toBe('Sam and Alex');
  expect(lib.pickedNames(['Sam', 'Alex', 'Jo'])).toBe('Sam and 2 more');
});

it('times use the phone\'s own clock: Now, Today, Tomorrow or the day, and "in 25m" / "started 10m ago"', () => {
  const { lib, clock } = setup();
  const local = (...parts) => new Date(...parts);
  const now = local(2026, 10, 27, 18, 0);
  clock.now = now.getTime();
  const at = (date) => date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const nine = local(2026, 10, 27, 21, 0);
  expect(lib.whenLabel(nine.toISOString(), now)).toBe(`Today at ${at(nine)}`);
  expect(at(nine).replace(/\s/g, ' ')).toMatch(/^9:00 PM$|^21:00$/);
  const tomorrow = local(2026, 10, 28, 9, 30);
  expect(lib.whenLabel(tomorrow.toISOString(), now)).toBe(`Tomorrow at ${at(tomorrow)}`);
  const later = local(2026, 10, 29, 19, 0);
  expect(lib.whenLabel(later.toISOString(), now)).toBe(`${later.toLocaleDateString([], { weekday: 'short' })} at ${at(later)}`);
  expect(lib.whenLabel(new Date(now.getTime() + 30_000).toISOString(), now)).toBe('Now');
  expect(lib.whenLabel(new Date(now.getTime() - HOUR).toISOString(), now)).toBe('Now');

  const t0 = now.getTime();
  expect(lib.startsIn(iso(t0 + 25 * MINUTE), t0)).toBe('in 25m');
  expect(lib.startsIn(iso(t0 + 2 * HOUR + 5 * MINUTE), t0)).toBe('in 2h');
  expect(lib.startsIn(iso(t0 - 10 * MINUTE), t0)).toBe('started 10m ago');
  expect(lib.startsIn(iso(t0 - 3 * HOUR), t0)).toBe('started 3h ago');
  expect(lib.startsIn(iso(t0 + 20_000), t0)).toBe('starting now');
  expect(lib.timeLine(nine.toISOString(), now)).toBe(`Today at ${at(nine)} · in 3h`);
  // More than 12 hours away: only the day and time ("Tomorrow at 8:00 PM", never "· in 26h").
  const tomorrowNight = local(2026, 10, 28, 20, 0);
  expect(lib.timeLine(tomorrowNight.toISOString(), now)).toBe(`Tomorrow at ${at(tomorrowNight)}`);
  expect(lib.timeLine(iso(t0 + 12 * HOUR + MINUTE), now)).not.toContain(' · in ');
  expect(lib.timeLine(iso(t0 + 11 * HOUR), now)).toContain(' · in 11h');
  expect(lib.timeLine(iso(t0 - 20_000), now)).toBe('Starting now');
  expect(lib.timeLine(iso(t0 - HOUR), now)).toBe(`Started at ${at(new Date(t0 - HOUR))} · happening now`);
});

it('the time choices: "Tonight 9 PM" only until 8:30 PM; the picker starts an hour after the next whole hour and steps 15 minutes', () => {
  const { lib } = setup();
  const keys = (now) => lib.timeChoices(now).map((choice) => choice.key);
  expect(plain(lib.timeChoices(new Date(2026, 10, 27, 18, 0)))).toEqual([
    { key: 'now', label: 'Now' }, { key: '30m', label: 'In 30 min' }, { key: '1h', label: 'In 1 hour' },
    { key: 'tonight', label: 'Tonight 9 PM' }, { key: 'pick', label: 'Pick a time' },
  ]);
  expect(keys(new Date(2026, 10, 27, 20, 29))).toContain('tonight');
  expect(keys(new Date(2026, 10, 27, 20, 30))).not.toContain('tonight');

  const now = new Date(2026, 10, 27, 18, 20);
  const pick = { tomorrow: false, minutes: 20 * 60 };
  expect(lib.startsAtFor('now', pick, now)).toBe(null);
  expect(lib.startsAtFor('30m', pick, now).getTime()).toBe(now.getTime() + 30 * MINUTE);
  expect(lib.startsAtFor('1h', pick, now).getTime()).toBe(now.getTime() + HOUR);
  expect(lib.startsAtFor('tonight', pick, now).getTime()).toBe(new Date(2026, 10, 27, 21, 0).getTime());
  expect(lib.startsAtFor('pick', pick, now).getTime()).toBe(new Date(2026, 10, 27, 20, 0).getTime());
  expect(lib.startsAtFor('pick', { tomorrow: true, minutes: 9 * 60 + 30 }, now).getTime()).toBe(new Date(2026, 10, 28, 9, 30).getTime());

  expect(plain(lib.defaultPick(now))).toEqual({ tomorrow: false, minutes: 20 * 60 });
  expect(plain(lib.defaultPick(new Date(2026, 10, 27, 22, 10)))).toEqual({ tomorrow: true, minutes: 0 });
  expect(plain(lib.defaultPick(new Date(2026, 10, 27, 23, 59)))).toEqual({ tomorrow: true, minutes: 60 });
  expect(plain(lib.stepPick({ tomorrow: false, minutes: 20 * 60 }, 1))).toEqual({ tomorrow: false, minutes: 20 * 60 + 15 });
  // Past midnight tonight goes on to tomorrow (not back to 12:00 AM today, which has passed), and back again.
  expect(plain(lib.stepPick({ tomorrow: false, minutes: 23 * 60 + 45 }, 1))).toEqual({ tomorrow: true, minutes: 0 });
  expect(plain(lib.stepPick({ tomorrow: true, minutes: 0 }, -1))).toEqual({ tomorrow: false, minutes: 23 * 60 + 45 });
  // Only the two ends go round.
  expect(plain(lib.stepPick({ tomorrow: true, minutes: 23 * 60 + 45 }, 1))).toEqual({ tomorrow: false, minutes: 0 });
  expect(plain(lib.stepPick({ tomorrow: false, minutes: 0 }, -1))).toEqual({ tomorrow: true, minutes: 23 * 60 + 45 });
  // A time more than a minute ago has passed (8:00 PM picked at 9:00 PM); "now" never has.
  expect(lib.timePassed(new Date(2026, 10, 27, 20, 0), new Date(2026, 10, 27, 21, 0).getTime())).toBe(true);
  expect(lib.timePassed(new Date(2026, 10, 27, 20, 59, 30), new Date(2026, 10, 27, 21, 0).getTime())).toBe(false);
  expect(lib.timePassed(null)).toBe(false);
});

// The invite screen opened at 11:40 PM: "Pick a time" starts on Tomorrow 1:00 AM. Send is tapped at 12:02 AM. The time
// sent is still that 1:00 AM (about an hour away, "today" now) – never 1:00 AM the night after (25 hours away).
it('"Pick a time" and "Tonight" count from the day they were picked on, so a screen open past midnight sends the time that was picked', () => {
  const { lib } = setup();
  const opened = new Date(2026, 10, 28, 23, 40);
  const pick = lib.defaultPick(opened);
  expect(plain(pick)).toEqual({ tomorrow: true, minutes: 60 });
  const day = lib.startOfLocalDay(opened);
  expect(day.getTime()).toBe(new Date(2026, 10, 28).getTime());
  expect(lib.pickDaysAhead(pick, day, opened)).toBe(1); // Tomorrow, when it was picked
  const sent = new Date(2026, 10, 29, 0, 2);
  const at = lib.startsAtFor('pick', pick, sent, day);
  expect(at.getTime()).toBe(new Date(2026, 10, 29, 1, 0).getTime());
  expect((at.getTime() - sent.getTime()) / MINUTE).toBe(58);
  expect(lib.pickDaysAhead(pick, day, sent)).toBe(0); // and Today now
  // A "Today 11:55 PM" pick from last night has gone by (it shows as passed, it never moves to tonight).
  const lateToday = { tomorrow: false, minutes: 23 * 60 + 55 };
  expect(lib.startsAtFor('pick', lateToday, sent, day).getTime()).toBe(new Date(2026, 10, 28, 23, 55).getTime());
  expect(lib.timePassed(lib.startsAtFor('pick', lateToday, sent, day), sent.getTime())).toBe(true);
  expect(lib.pickDaysAhead(lateToday, day, sent)).toBe(-1);
  // "Tonight 9 PM" picked yesterday is yesterday's 9 PM (passed), not tonight's.
  expect(lib.startsAtFor('tonight', pick, sent, day).getTime()).toBe(new Date(2026, 10, 28, 21, 0).getTime());
  // Without a day it's counted from `now`, as before.
  expect(lib.startsAtFor('pick', pick, opened).getTime()).toBe(new Date(2026, 10, 29, 1, 0).getTime());
});

// ---------------------------------------------------------------------------
// The "Pull up invites" setting and tapping a notification
// ---------------------------------------------------------------------------

function loadPrefs(row) {
  const saved = [];
  const lib = loadLibrary('notificationPrefs', {
    supabase: {
      from: () => ({
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }),
        upsert: async (value) => { saved.push(value); return { error: null }; },
      }),
    },
  });
  return { lib, saved };
}

it('the "Pull up invites" setting is on unless turned off, and is only saved to a server that has it', async () => {
  const older = { user_id: 'me', messages: true, friend_requests: true, likes: true, comments: true, drops: true, lives: true };
  // A server from before Pull up: the setting counts as on, and saving never sends it (or every switch would fail).
  let prefs = loadPrefs(older);
  let got = await prefs.lib.fetchNotificationPrefs('me');
  expect(got.pull_ups).toBe(true);
  await prefs.lib.saveNotificationPrefs('me', { ...got, likes: false });
  expect('pull_ups' in prefs.saved[0]).toBe(false);
  expect(prefs.saved[0].likes).toBe(false);
  // …unless the app knows the server has Pull up.
  await prefs.lib.saveNotificationPrefs('me', { ...got, pull_ups: false }, true);
  expect(prefs.saved[1].pull_ups).toBe(false);

  // A server with it: read and saved.
  prefs = loadPrefs({ ...older, pull_ups: false });
  got = await prefs.lib.fetchNotificationPrefs('me');
  expect(got.pull_ups).toBe(false);
  await prefs.lib.saveNotificationPrefs('me', { ...got, pull_ups: true });
  expect(prefs.saved[0].pull_ups).toBe(true);

  // Nothing saved yet: everything on, and the setting only goes with a known Pull up server.
  prefs = loadPrefs(null);
  got = await prefs.lib.fetchNotificationPrefs('me');
  expect(got.pull_ups).toBe(true);
  await prefs.lib.saveNotificationPrefs('me', got);
  expect('pull_ups' in prefs.saved[0]).toBe(false);
});

it('tapping a Pull up notification opens that pull up; a broken one does nothing', () => {
  const routes = [];
  const lib = loadLibrary('notifications', {
    mocks: {
      expo: { requireOptionalNativeModule: () => null },
      'expo-router': { router: { push: (...args) => routes.push(args) }, useFocusEffect() {} },
      react: { useCallback: (fn) => fn, useEffect() {} },
      'react-native': { AppState: { addEventListener: () => ({ remove() {} }) }, Platform: { OS: 'ios' } },
      './drop': { dropAt: () => 0, localDay: () => '2026-11-27' },
      './liveAccess': { isLiveNow: () => false, liveMaybeAvailable: () => false, liveNowRole: () => null },
      './liveExit': { openUnlessLive: (open) => open() },
    },
  });
  lib.openFor({ type: 'pull_up', pull_up: 'abc' });
  lib.openFor({ type: 'pull_up', pull_up: 42 });
  lib.openFor({ type: 'pull_up' });
  expect(routes).toEqual([['/pull-up/abc']]);
  // The server sends exactly that shape.
  expect(readFileSync(MIGRATION, 'utf8')).toContain("jsonb_build_object('type', 'pull_up', 'pull_up', pull_up)");
});

// ---------------------------------------------------------------------------
// The Plans tab (18 Dec 2026): a plan for picked friends is sent with inviteToPlan and saved as a pull up
// ---------------------------------------------------------------------------

it('inviteToPlan sends exactly the six arguments of invite_to_plan; the place may be empty text and "now" is no time at all', async () => {
  const t = setup();
  const send = t.lib.inviteToPlan('me', { id: 'p1', friends: ['bob', 'cara'], note: ' 🍔 Food ', place: ' Tim Hortons ', startsAt: new Date(START + HOUR) });
  t.taps[0].answer(2);
  await expect(send).resolves.toBe(2);
  const bare = t.lib.inviteToPlan('me', { id: 'p2', friends: ['bob'], note: '🎮 Chill', place: '', startsAt: null });
  t.taps[1].answer(1);
  await expect(bare).resolves.toBe(1);
  expect(t.taps.map((tap) => [tap.name, plain(tap.args)])).toEqual([
    ['invite_to_plan', { invite_id: 'p1', friend_ids: ['bob', 'cara'], note_text: '🍔 Food', place_text: 'Tim Hortons', starts: iso(START + HOUR), expected_user_id: 'me' }],
    ['invite_to_plan', { invite_id: 'p2', friend_ids: ['bob'], note_text: '🎮 Chill', place_text: '', starts: null, expected_user_id: 'me' }],
  ]);
  expect(t.lib.INVITE_HOURS).toBe(3);
  expect(t.lib.PULL_UP_HOURS).toBe(6); // the older way is unchanged
});

it('inviteToPlan: a clear "no" throws the server\'s words; a lost answer asks the server, and the invite being there means it was sent', async () => {
  const t = setup();
  const refused = t.lib.inviteToPlan('me', { id: 'p1', friends: ['bob'], note: 'Hi', place: '12 Main St', startsAt: null });
  t.taps[0].answer(null, { code: 'P0001', message: 'Name a spot, not an address.' });
  const no = await refused.catch((thrown) => thrown);
  expect(no).toMatchObject({ message: 'Name a spot, not an address.', code: 'P0001' });
  expect(t.lib.inviteNotAvailable(no)).toBe(false);

  const lost = t.lib.inviteToPlan('me', { id: 'p2', friends: ['bob', 'cara'], note: 'Hi', place: '', startsAt: null });
  t.taps[1].fail(new TypeError('Network request failed'));
  await flush();
  t.loads.at(-1).answer([{ ...pullUp({ id: 'p2', sender: 'me', invitees: [guest('i1', 'bob'), guest('i2', 'cara')] }), place: '' }]);
  await expect(lost).resolves.toBe(2);
});

it.each([
  ['PGRST202', 404],
  ['42883', 404],
  [undefined, 404],
])('a server without invite_to_plan (%s, %s): "not available", the tab hides picking friends, and it NEVER sends the old kind instead', async (code, status) => {
  const t = setup();
  const load = t.lib.refreshPullUps('me', true);
  t.loads[0].answer([pullUp()]);
  await load;
  expect(t.lib.usePullUps('me', false)).toMatchObject({ available: true, canInvite: true });
  const send = t.lib.inviteToPlan('me', { id: 'p9', friends: ['bob'], note: 'Hi', place: 'Park', startsAt: null });
  t.taps[0].answer(null, { ...(code ? { code } : {}), message: 'Could not find the function public.invite_to_plan' }, status);
  const error = await send.catch((thrown) => thrown);
  expect(error).toMatchObject({ message: "Plans aren't available right now.", notAvailable: true });
  expect(t.lib.inviteNotAvailable(error)).toBe(true);
  await flush();
  expect(t.taps.map((tap) => tap.name)).toEqual(['invite_to_plan']); // no quiet send_pull_up
  // Invites you already have still show; only sending a new one is hidden.
  const view = t.lib.usePullUps('me', false);
  expect(view).toMatchObject({ available: true, canInvite: false });
  expect(view.list.map((p) => p.id)).toEqual(['p1']);
});

it('a failed send that found invite_to_plan missing is forgotten when you come back to the app, so a phone recovers once the server is updated', async () => {
  const t = setup();
  t.lib.usePullUps('me'); // the page is on screen (this is what listens for coming back)
  t.loads[0].answer([pullUp()]);
  await flush();
  const send = t.lib.inviteToPlan('me', { id: 'p9', friends: ['bob'], note: 'Hi', place: '', startsAt: null });
  t.taps[0].answer(null, { code: 'PGRST202', message: 'Could not find the function public.invite_to_plan' }, 404);
  await send.catch(() => {});
  expect(t.lib.usePullUps('me', false).canInvite).toBe(false);
  // A later load alone doesn't bring it back.
  await loaded(t, [pullUp()]);
  expect(t.lib.usePullUps('me', false).canInvite).toBe(false);
  // Coming back to the app does, and the list is still there.
  for (const listener of t.appListeners) listener('active');
  const view = t.lib.usePullUps('me', false);
  expect(view).toMatchObject({ available: true, canInvite: true });
  expect(view.list.map((p) => p.id)).toEqual(['p1']);
  // The next send asks the server again (invite_to_plan, never the old kind).
  const again = t.lib.inviteToPlan('me', { id: 'p9', friends: ['bob'], note: 'Hi', place: '', startsAt: null });
  expect(t.taps.map((tap) => tap.name)).toEqual(['invite_to_plan', 'invite_to_plan']);
  t.taps[1].answer(1);
  await expect(again).resolves.toBe(1);
});

it('planWords: the server\'s "pull up" sentences come out in plan words; everything else is left alone', () => {
  const { lib } = setup();
  // Every sentence with "pull up" that the server functions a Plans tab card can reach may answer with.
  const sql = ['supabase/migrations/20270105000000_pull_up.sql', 'supabase/migrations/20270214000000_plans_tab.sql']
    .map((file) => readFileSync(file, 'utf8')).join('\n');
  const sentences = [...new Set([...sql.matchAll(/raise exception '((?:[^']|'')*)'/g)].map((m) => m[1].replaceAll("''", "'")))];
  const about = sentences.filter((sentence) => /pull.?up/i.test(sentence));
  expect(about.sort()).toEqual([
    'None of the friends you picked can get a pull up from you right now.',
    "Pull ups aren't available on your account right now.",
    'This pull up has ended or was called off.',
    "You've sent a lot of pull ups today – try again tomorrow.",
  ]);
  expect(Object.fromEntries(about.map((sentence) => [sentence, lib.planWords(sentence)]))).toEqual({
    'This pull up has ended or was called off.': 'This plan is over or was called off.',
    "Pull ups aren't available on your account right now.": "Plans aren't available on your account right now.",
    'None of the friends you picked can get a pull up from you right now.': 'None of the friends you picked can get a plan from you right now.',
    "You've sent a lot of pull ups today – try again tomorrow.": "You've invited friends to a lot of plans today – try again tomorrow.",
  });
  // The app's own sentence, and one nobody knows yet: the two words are swapped.
  expect(lib.planWords("Pull up isn't available right now.")).toBe("Plans aren't available right now.");
  expect(lib.planWords('Too many pull ups. This Pull up is full.')).toBe('Too many plans. This Plan is full.');
  // No sentence comes out still saying it; the others are untouched.
  for (const sentence of sentences) {
    expect(lib.planWords(sentence)).not.toMatch(/pull.?up/i);
    if (!about.includes(sentence)) expect(lib.planWords(sentence)).toBe(sentence);
  }
  // planError keeps the same error, its code and its marks.
  const error = Object.assign(new Error('This pull up has ended or was called off.'), { code: 'P0001', maybeSent: true });
  expect(lib.planError(error)).toBe(error);
  expect(error).toMatchObject({ message: 'This plan is over or was called off.', code: 'P0001', maybeSent: true });
  expect(lib.planError('plain text')).toBe('plain text');
  expect(lib.planError(null)).toBe(null);
});

it('inviteToPlan never throws a "pull up" sentence: a refusal, "not on this server" and a lost answer all speak of plans', async () => {
  const t = setup();
  const refused = t.lib.inviteToPlan('me', { id: 'p1', friends: ['bob'], note: 'Hi', place: '', startsAt: null });
  t.taps[0].answer(null, { code: 'P0001', message: "Pull ups aren't available on your account right now." });
  await expect(refused).rejects.toMatchObject({ message: "Plans aren't available on your account right now.", code: 'P0001' });

  const off = t.lib.inviteToPlan('me', { id: 'p2', friends: ['bob'], note: 'Hi', place: '', startsAt: null });
  t.taps[1].answer(null, { code: '42501', message: 'permission denied for function invite_to_plan' }, 403);
  const gone = await off.catch((thrown) => thrown);
  expect(gone).toMatchObject({ message: "Plans aren't available right now.", notAvailable: true });
  t.loads.at(-1)?.answer([]);
  await flush();

  const lost = t.lib.inviteToPlan('me', { id: 'p3', friends: ['bob'], note: 'Hi', place: '', startsAt: null });
  t.taps[2].answer(null, { message: 'This pull up has ended or was called off.' }, 503);
  await flush();
  t.loads.at(-1).answer([]);
  const error = await lost.catch((thrown) => thrown);
  expect(t.lib.maybeSent(error)).toBe(true);
  expect(error.message).toBe('This plan is over or was called off.');
  // The older call keeps the older words (the old invite screen is about pull ups).
  const old = t.lib.sendPullUp('me', { id: 'p4', friends: ['bob'], note: 'Hi', place: 'Park', startsAt: null });
  t.taps[3].answer(null, { code: 'P0001', message: "Pull ups aren't available on your account right now." });
  await expect(old).rejects.toMatchObject({ message: "Pull ups aren't available on your account right now." });
});

it('an empty place is always empty text (never null), and placeLine draws nothing for it', async () => {
  const t = setup();
  const rows = t.lib.fetchPullUps();
  t.loads[0].answer([{ ...pullUp({ id: 'a' }), place: '' }, { ...pullUp({ id: 'b' }), place: null }, { ...pullUp({ id: 'c' }), place: '  Park ' }]);
  const answer = await rows;
  expect(Object.fromEntries(answer.map((p) => [p.id, p.place]))).toEqual({ a: '', b: '', c: 'Park' });
  expect(answer.map((p) => t.lib.placeLine(p.place))).toEqual([null, null, '📍 Park']);
  expect(t.lib.placeLine(undefined)).toBe(null);
});
