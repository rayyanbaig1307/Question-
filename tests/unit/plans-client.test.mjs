import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

// The Plans board 📋 in the app (src/lib/plans.ts), with a stand-in clock, stand-in timers and a pretend Supabase where
// every load and every tap waits until the test answers it. Also the "New plans" setting (src/lib/notificationPrefs.ts)
// and tapping a Plans notification (src/lib/notifications.ts). The server's own rules (friends only, who sees which
// names, the times, the limits, the notifications) are in tests/database/plans.test.mjs.

const MIGRATION = 'supabase/migrations/20270106000000_plans.sql';
const START = Date.parse('2026-11-27T18:00:00.000Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const iso = (ms) => new Date(ms).toISOString();
const plain = (value) => JSON.parse(JSON.stringify(value));
const flush = async () => { for (let n = 0; n < 6; n++) await new Promise((resolve) => setImmediate(resolve)); };

const person = (id) => ({ id, username: id, display_name: id.toUpperCase(), avatar_path: null });
const joinRow = (rowId, userId) => ({ id: rowId, user_id: userId, created_at: iso(START), person: person(userId) });
// A plan as the server sends it. `startsIn` null: no set time (it disappears 24 hours after it was posted).
function plan({ id = 'p1', poster = 'sam', startsIn = null, postedAt = START - 10 * MINUTE, joins = [], joined } = {}) {
  const starts = startsIn === null ? null : START + startsIn;
  return {
    id, user_id: poster, note: '🏋️ Gym at 6',
    starts_at: starts === null ? null : iso(starts),
    expires_at: iso(Math.min(starts ?? Infinity, postedAt + 24 * HOUR)),
    created_at: iso(postedAt),
    joined_count: joined ?? joins.length,
    poster: person(poster), joins,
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
      // A plain report (src/lib/safety.ts), when the plan's own report can't be used.
      if (table === 'reports') return { insert: async (row) => { reports.push(row); return { error: null }; } };
      expect(table).toBe('plans');
      // One load is three asks at once (src/lib/plans.ts, fetchPlans): your friends' plans (`neq` you, the newest
      // first), your own (`eq` you), and plans asked for by id (`in`, only when there are some). They are kept
      // together as one entry in `loads`, and `answer(rows)` gives each ask the rows it would get from the server.
      return {
        select(columns) {
          const ask = { columns, filters: [] };
          const finish = (count) => new Promise((resolve) => {
            ask.count = count;
            ask.resolve = resolve;
            const kind = ask.filters[0]?.[0];
            if (kind === 'neq') {
              loads.push({
                columns, column: ask.column, options: ask.options, count, friends: ask, asks: [ask],
                answer(rows, error = null, status = error ? 400 : 200) {
                  for (const one of this.asks) {
                    const [how, column, value] = one.filters[0];
                    const mine = (row) => (how === 'in' ? value.includes(row[column]) : how === 'eq' ? row[column] === value : row[column] !== value);
                    one.resolve({ data: error ? null : (rows ?? null)?.filter(mine) ?? null, error, status });
                  }
                },
              });
            } else {
              const load = loads.at(-1);
              expect(load, 'the friends ask comes first').toBeTruthy();
              load.asks.push(ask);
              load[kind === 'eq' ? 'mine' : 'byId'] = ask;
            }
          });
          const chain = {
            neq(column, value) { ask.filters.push(['neq', column, value]); return chain; },
            eq(column, value) { ask.filters.push(['eq', column, value]); return chain; },
            in(column, value) { ask.filters.push(['in', column, value]); return chain; },
            order(column, options) { ask.column = column; ask.options = options; return chain; },
            limit: finish,
          };
          return chain;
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
  const lib = loadLibrary('plans', {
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
const seen = (lib, me = 'me') => {
  const view = lib.usePlans(me, false);
  return { available: view.available, ids: view.list.map((p) => p.id), mine: view.mine.map((p) => p.id), friends: view.friends.map((p) => p.id), fresh: view.fresh };
};
const shown = (lib, id = 'p1', me = 'me') => lib.usePlans(me, false).list.find((p) => p.id === id);
async function loaded(t, rows, me = 'me') {
  const load = t.lib.refreshPlans(me, true);
  t.loads.at(-1).answer(rows);
  await load;
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

it('reads exactly the app\'s columns with all three foreign-key hints, the soonest to disappear first, and drops people it can\'t see', async () => {
  const t = setup();
  const rows = t.lib.fetchPlans('me');
  expect(t.loads[0].columns).toBe(
    'id,user_id,note,place,starts_at,expires_at,created_at,joined_count,'
    + 'poster:profiles!plans_user_id_fkey(*),'
    + 'joins:plan_joins!plan_joins_plan_id_fkey(id,user_id,created_at,person:profiles!plan_joins_user_id_fkey(*))',
  );
  expect(t.lib.PLAN_COLUMNS).toBe(t.loads[0].columns);
  expect(t.loads[0].mine.columns).toBe(t.lib.PLAN_COLUMNS);
  const blockedMe = { ...plan({ id: 'gone' }), poster: null };
  const withHidden = plan({ joins: [joinRow('j-me', 'me'), { ...joinRow('j-x', 'x'), person: null }] });
  const mineToo = plan({ id: 'mine', poster: 'me', startsIn: 2 * HOUR });
  t.loads[0].answer([blockedMe, withHidden, mineToo]);
  const answer = plain(await rows);
  expect(answer.map((p) => p.id)).toEqual(['mine', 'p1']);
  expect(answer[1].joins.map((j) => j.user_id)).toEqual(['me']);
});

// More than 200 friends' plans up (an adult with hundreds of one-tap friends): the cap is only on friends' plans, the
// newest first, so a plan someone just posted is never the one left out, and your own plans are always loaded.
it('loads your own plans on their own and caps only friends\' plans (the newest 200), so a new plan is never left out', async () => {
  const t = setup();
  const rows = t.lib.fetchPlans('me');
  const [friends, mine] = [t.loads[0].friends, t.loads[0].mine];
  expect(plain(friends.filters)).toEqual([['neq', 'user_id', 'me']]);
  expect([friends.column, plain(friends.options), friends.count]).toEqual(['created_at', { ascending: false }, 200]);
  expect(plain(mine.filters)).toEqual([['eq', 'user_id', 'me']]);
  expect(mine.count).toBeGreaterThanOrEqual(t.lib.PLANS_OPEN_MAX);
  expect(t.loads[0].byId).toBe(undefined);
  // The server keeps the newest 200 friends' plans; yours comes back from its own ask.
  t.loads[0].answer([plan({ id: 'f1', startsIn: 3 * HOUR }), plan({ id: 'new-food', poster: 'me', postedAt: START })]);
  expect(plain(await rows).map((p) => p.id)).toEqual(['f1', 'new-food']);
});

it('a plan opened on its own screen that is not in the list is asked for by its id, with every load until it is over', async () => {
  const t = setup();
  await loaded(t, [plan({ id: 'f1' })]);
  const find = t.lib.findPlan('me', 'old-friend-plan');
  expect(t.loads).toHaveLength(2);
  expect(plain(t.loads[1].byId.filters)).toEqual([['in', 'id', ['old-friend-plan']]]);
  t.loads[1].answer([plan({ id: 'f1' }), plan({ id: 'old-friend-plan', poster: 'kim' })]);
  expect(await find).toBe(true);
  expect(seen(t.lib).ids).toEqual(['f1', 'old-friend-plan']);
  // The next load asks for it again (it isn't in the newest 200), so it doesn't flash "This plan is over".
  const again = t.lib.refreshPlans('me', true);
  expect(plain(t.loads[2].byId.filters)).toEqual([['in', 'id', ['old-friend-plan']]]);
  t.loads[2].answer([plan({ id: 'f1' }), plan({ id: 'old-friend-plan', poster: 'kim' })]);
  await again;
  expect(seen(t.lib).ids).toEqual(['f1', 'old-friend-plan']);
  // Once it's over the server leaves it out, and it isn't asked for any more.
  await loaded(t, [plan({ id: 'f1' })]);
  expect(seen(t.lib).ids).toEqual(['f1']);
  await loaded(t, [plan({ id: 'f1' })]);
  expect(t.loads.at(-1).byId).toBe(undefined);
  // Without a signal it says so (the screen offers Try again).
  const offline = t.lib.findPlan('me', 'p9');
  t.loads.at(-1).answer(null, { message: 'Network request failed' }, 0);
  expect(await offline).toBe(false);
});

it('sends exactly the arguments the four server functions take, and the app\'s limits are the server\'s', async () => {
  const t = setup();
  const post = t.lib.postPlan('me', { id: 'p1', note: 'Gym at 6', startsAt: new Date(START + HOUR) });
  t.taps[0].answer(iso(START + HOUR));
  await post;
  const join = t.lib.joinPlan('me', 'p2', true);
  t.taps[1].answer(true);
  await join;
  const remove = t.lib.deletePlan('me', 'p3');
  t.taps[2].answer(null);
  await remove;
  const report = t.lib.reportPlan('me', { id: 'p5', user_id: 'sam' }, 'spam');
  t.taps[3].answer(null);
  await report;
  expect(t.taps.map((tap) => [tap.name, plain(tap.args)])).toEqual([
    ['post_plan', { plan: 'p1', note_text: 'Gym at 6', starts: iso(START + HOUR), expected_user_id: 'me' }],
    ['join_plan', { plan: 'p2', joining: true, expected_user_id: 'me' }],
    ['delete_plan', { plan: 'p3', expected_user_id: 'me' }],
    ['report_plan', { plan: 'p5', reason: 'spam', expected_user_id: 'me' }],
  ]);
  const sql = readFileSync(MIGRATION, 'utf8');
  for (const tap of t.taps) {
    const match = sql.match(new RegExp(`create or replace function public\\.${tap.name}\\(([^)]*)\\)`));
    expect(match, tap.name).toBeTruthy();
    const params = match[1].split(',').map((p) => p.trim().split(/\s+/)[0]);
    expect(params.sort()).toEqual(Object.keys(tap.args).sort());
  }
  expect(sql).toContain(`if open_now >= ${t.lib.PLANS_OPEN_MAX} then`);
  expect(sql).toContain(`if posted + 1 > ${t.lib.PLANS_PER_DAY} then`);
  expect(sql).toContain(`tell := pushed < ${t.lib.PLAN_PUSHES_PER_DAY};`);
  expect(sql).toContain(`char_length(clean_note) > ${t.lib.PLAN_NOTE_MAX}`);
  expect(sql).toContain(`interval '${t.lib.PLAN_MIN_LEAD_MINUTES} minutes'`);
  expect(sql).toContain(`interval '${t.lib.PLAN_HOURS} hours'`);
  expect(sql).toContain(`raise exception '${t.lib.PLAN_GONE}';`);
  expect(sql).toContain(`raise exception '${t.lib.PLANS_FULL}';`);
  expect(sql).toContain(`raise exception '${t.lib.PLAN_TIME_WORDS.soon}';`);
  expect(sql).toContain(`raise exception '${t.lib.PLAN_TIME_WORDS.far}';`);
  // At most 10 "I'm in" changes in 10 minutes, and "is in" at most every 10 minutes per plan.
  expect(sql).toContain(`if known and since > now() - interval '10 minutes' and changes_now >= ${t.lib.PLAN_CHANGES_MAX} then`);
  expect(sql).toContain(`raise exception '${t.lib.PLAN_SLOW_DOWN}';`);
  expect(t.lib.PLAN_SLOW_DOWN).toBe('Slow down – try again in a few minutes.');
  expect(sql).toContain("where c.plan_id = plan and c.pushed_at > now() - interval '10 minutes'");
  // No set time is sent as no time at all.
  const untimed = t.lib.postPlan('me', { id: 'p4', note: 'Food?', startsAt: null });
  expect(t.taps[4].args.starts).toBe(null);
  t.taps[4].answer(iso(START + 24 * HOUR));
  await untimed;
  expect(t.lib.newPlanId()).toBe('phone-made-id');
});

it.each([
  ['PGRST205', 404], // no table yet (PostgREST)
  ['42P01', 404], // no table yet (the database)
  ['42501', 401], // the emergency off switch (no permission to read)
  ['PGRST202', 404],
  ['42883', 404],
  [undefined, 404],
])('a server without Plans (%s, %s) hides it quietly and opens no live channel', async (code, status) => {
  const t = setup();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const stop = t.lib.listenForPlans('me');
  t.loads[0].answer(null, { code, message: 'not here' }, status);
  await flush();
  expect(seen(t.lib)).toEqual({ available: false, ids: [], mine: [], friends: [], fresh: 0 });
  expect(t.lib.usePlans('me', false).checked).toBe(true);
  expect(t.channels).toEqual([]);
  expect(warn).not.toHaveBeenCalled();
  expect(t.lib.serverHasNoPlans({ code: 'P0001' }, 400)).toBe(false);
  warn.mockRestore();
  stop();
});

it('another failure (no signal) keeps what is shown, and says the server didn\'t answer', async () => {
  const t = setup();
  await loaded(t, [plan()]);
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const again = t.lib.refreshPlans('me', true);
  t.loads[1].answer(null, { message: 'Network request failed' }, 0);
  await expect(again).resolves.toBe(false);
  expect(warn).toHaveBeenCalledTimes(1);
  warn.mockRestore();
  expect(seen(t.lib).ids).toEqual(['p1']);
  // Before the first answer, the hook says nothing is known yet.
  const fresh = setup();
  void fresh.lib.refreshPlans('me');
  expect(fresh.lib.usePlans('me', false)).toMatchObject({ available: false, checked: false });
});

it('loads again only after 30 seconds unless forced; two screens opening at once share one load', async () => {
  const t = setup();
  const first = t.lib.refreshPlans('me');
  expect(t.lib.refreshPlans('me')).toBe(first);
  t.loads[0].answer([]);
  await first;
  await t.lib.refreshPlans('me');
  expect(t.loads).toHaveLength(1);
  t.clock.now += 31_000;
  void t.lib.refreshPlans('me');
  expect(t.loads).toHaveLength(2);
  void t.lib.refreshPlans('me', true);
  expect(t.loads).toHaveLength(3);
});

it('another account never sees the previous account\'s plans, not even from a load still on its way; an older load never wins', async () => {
  const t = setup();
  await loaded(t, [plan()], 'alice');
  expect(seen(t.lib, 'alice').ids).toEqual(['p1']);
  const late = t.lib.refreshPlans('alice', true);
  const switched = t.lib.refreshPlans('zed');
  expect(seen(t.lib, 'zed').ids).toEqual([]);
  expect(seen(t.lib, 'alice').available).toBe(false);
  t.loads[1].answer([plan()]);
  await late;
  expect(seen(t.lib, 'zed').ids).toEqual([]);
  t.loads[2].answer([plan({ id: 'z1' })]);
  await switched;
  expect(seen(t.lib, 'zed').ids).toEqual(['z1']);
  // Two loads at once: the older answer arriving last is left out.
  const older = t.lib.refreshPlans('zed', true);
  const newer = t.lib.refreshPlans('zed', true);
  t.loads[4].answer([plan({ id: 'z2' })]);
  await newer;
  t.loads[3].answer([plan({ id: 'z1' })]);
  await older;
  expect(seen(t.lib, 'zed').ids).toEqual(['z2']);
});

// ---------------------------------------------------------------------------
// Live updates
// ---------------------------------------------------------------------------

it('live updates: a removed row nobody here knew about is ignored; a burst makes one load', async () => {
  const t = setup();
  await loaded(t, [plan({ joins: [joinRow('j-me', 'me')] })]);
  t.lib.plansChanged('me', { eventType: 'DELETE', old: { id: 'a-stranger-row' } });
  t.lib.plansChanged('me', { eventType: 'DELETE', old: {} });
  expect(t.timers).toHaveLength(0);
  // Your "I'm in" row was removed (unfriended or blocked): load again – once for the whole burst.
  t.lib.plansChanged('me', { eventType: 'DELETE', old: { id: 'j-me' } });
  t.lib.plansChanged('me', { eventType: 'UPDATE', new: {}, old: {} });
  t.lib.plansChanged('me', { eventType: 'DELETE', old: { id: 'p1' } });
  expect(t.timers).toHaveLength(1);
  expect(t.timers[0].ms).toBe(800);
  t.timers.shift().callback();
  expect(t.loads).toHaveLength(2);
  t.loads[1].answer([]);
  await flush();
  t.lib.plansChanged('me', { eventType: 'DELETE', old: { id: 'p1' } });
  expect(t.timers).toHaveLength(0);
  t.lib.plansChanged('someone-else', { eventType: 'INSERT', new: {}, old: {} });
  expect(t.timers).toHaveLength(0);
});

it('each listener has its own channel on the two Plans tables only (only once the server has Plans), plus a load every minute; stop ends both', async () => {
  const t = setup();
  const stopOne = t.lib.listenForPlans('me');
  expect(t.channels).toEqual([]);
  t.loads[0].answer([]);
  await flush();
  const stopTwo = t.lib.listenForPlans('me');
  t.loads[1].answer([]);
  await flush();
  expect(t.channels.map((channel) => channel.name)).toEqual(['plans-me-1', 'plans-me-2']);
  for (const channel of t.channels) {
    expect(channel.bindings.map((binding) => [binding.kind, plain(binding.filter)])).toEqual([
      ['postgres_changes', { event: '*', schema: 'public', table: 'plans' }],
      ['postgres_changes', { event: '*', schema: 'public', table: 'plan_joins' }],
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

it('no live channel while the server hasn\'t answered yet (no signal); it opens once a later load says Plans is there', async () => {
  const t = setup();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  const stop = t.lib.listenForPlans('me');
  t.loads[0].answer(null, { message: 'Network request failed' }, 0);
  await flush();
  expect(t.lib.usePlans('me', false)).toMatchObject({ available: false, checked: false });
  expect(t.channels).toEqual([]);
  // The load every minute gets through.
  [...t.intervals.values()][0].callback();
  t.loads[1].answer([]);
  await flush();
  expect(t.channels.map((channel) => channel.name)).toEqual(['plans-me-1']);
  warn.mockRestore();
  stop();
});

// ---------------------------------------------------------------------------
// Posting
// ---------------------------------------------------------------------------

it('posting: gives back when it disappears and loads again; a clear "no" throws the server\'s words', async () => {
  const t = setup();
  const post = t.lib.postPlan('me', { id: 'p1', note: 'Food?', startsAt: null });
  t.taps[0].answer(iso(START + 24 * HOUR));
  await expect(post).resolves.toBe(iso(START + 24 * HOUR));
  expect(t.loads).toHaveLength(1);

  const refused = t.lib.postPlan('me', { id: 'p2', note: 'Food?', startsAt: null });
  t.taps[1].answer(null, { code: 'P0001', message: t.lib.PLANS_FULL });
  await expect(refused).rejects.toMatchObject({ message: 'You have 3 plans up already – delete one first.', code: 'P0001' });
  expect(t.loads).toHaveLength(1); // nothing to check after a clear "no"

  const word = t.lib.postPlan('me', { id: 'p3', note: 'bad', startsAt: null });
  t.taps[2].answer(null, { code: '23514', message: "That word isn't allowed on Peekaboo." });
  const clear = await word.catch((error) => error);
  expect(clear).toMatchObject({ code: '23514', message: "That word isn't allowed on Peekaboo." });
  // A clear "no" was never posted: the screen may change it again.
  expect(t.lib.maybePosted(clear)).toBe(false);
  expect(t.lib.maybePosted(null)).toBe(false);
});

it('posting: when the answer got lost, it asks the server – there means posted, not there means "maybe posted"', async () => {
  const t = setup();
  const lost = t.lib.postPlan('me', { id: 'p1', note: 'Food?', startsAt: null });
  t.taps[0].fail(new Error('Network request failed'));
  await flush();
  expect(t.loads).toHaveLength(1);
  t.loads[0].answer([plan({ id: 'p1', poster: 'me' })]);
  await expect(lost).resolves.toBe(plan({ id: 'p1', poster: 'me' }).expires_at);

  // A gateway that gave up (504, no code), and the server didn't save it.
  const gateway = t.lib.postPlan('me', { id: 'p2', note: 'Food?', startsAt: null });
  t.taps[1].answer(null, { message: 'Gateway Timeout' }, 504);
  await flush();
  t.loads[1].answer([plan({ id: 'p1', poster: 'me' })]);
  const unsure = await gateway.catch((error) => error);
  expect(unsure).toMatchObject({ message: 'Gateway Timeout' });
  expect(t.lib.maybePosted(unsure)).toBe(true);

  // Someone else's plan with that id never counts as yours.
  const theirs = t.lib.postPlan('me', { id: 'p9', note: 'Food?', startsAt: null });
  t.taps[2].fail(new Error('Network request failed'));
  await flush();
  t.loads[2].answer([plan({ id: 'p9', poster: 'sam' })]);
  const lostAgain = await theirs.catch((error) => error);
  expect(lostAgain).toMatchObject({ message: 'Network request failed' });
  expect(t.lib.maybePosted(lostAgain)).toBe(true);
});

it('posting to a server without Plans says so in plain words, and the table decides whether to hide it', async () => {
  const t = setup();
  await loaded(t, []);
  const post = t.lib.postPlan('me', { id: 'p1', note: 'Food?', startsAt: null });
  t.taps[0].answer(null, { code: '42501', message: 'permission denied for function post_plan' }, 401);
  await expect(post).rejects.toMatchObject({ message: "Plans aren't available right now.", code: '42501' });
  // Only posting was switched off: the plans already up still show.
  t.loads[1].answer([plan()]);
  await flush();
  expect(seen(t.lib).available).toBe(true);
});

// ---------------------------------------------------------------------------
// "I'm in", deleting and reporting
// ---------------------------------------------------------------------------

it('"I\'m in" shows at once (you, and the count), stays after the server says yes, and taking it back counts down', async () => {
  const t = setup();
  await loaded(t, [plan({ joins: [joinRow('j-bob', 'bob')], joined: 2 })]);
  const going = t.lib.joinPlan('me', 'p1', true, person('me'));
  expect(t.lib.isIn(shown(t.lib), 'me')).toBe(true);
  expect(shown(t.lib).joined_count).toBe(3);
  expect(t.lib.joinedLine(shown(t.lib), 'me')).toBe('You, BOB and 1 more are in');
  // A load that was asked before the tap was saved comes back late: it can't undo it.
  const old = t.lib.refreshPlans('me', true);
  t.taps[0].answer(true);
  await expect(going).resolves.toBe(true);
  t.loads[1].answer([plan({ joins: [joinRow('j-bob', 'bob')], joined: 2 })]);
  await old;
  expect(t.lib.isIn(shown(t.lib), 'me')).toBe(true);
  expect(shown(t.lib).joined_count).toBe(3);

  const out = t.lib.joinPlan('me', 'p1', false);
  expect(t.lib.isIn(shown(t.lib), 'me')).toBe(false);
  expect(shown(t.lib).joined_count).toBe(2);
  t.taps[1].answer(false);
  await expect(out).resolves.toBe(false);
  expect(t.lib.isIn(shown(t.lib), 'me')).toBe(false);
});

it('"I\'m in": a "no" or a lost answer puts it back and asks the server what is true; a double tap sends once', async () => {
  const t = setup();
  await loaded(t, [plan()]);
  const first = t.lib.joinPlan('me', 'p1', true);
  const second = t.lib.joinPlan('me', 'p1', false);
  expect(t.taps).toHaveLength(1);
  await expect(second).resolves.toBe(true);
  t.taps[0].answer(null, { code: 'P0001', message: t.lib.PLAN_GONE });
  await expect(first).rejects.toMatchObject({ message: 'This plan is over or was deleted.', code: 'P0001' });
  expect(t.lib.isIn(shown(t.lib), 'me')).toBe(false);
  expect(shown(t.lib).joined_count).toBe(0);
  expect(t.loads).toHaveLength(2);
  t.loads[1].answer([]); // it really is over
  await flush();
  expect(seen(t.lib).ids).toEqual([]);

  await loaded(t, [plan()]);
  const lost = t.lib.joinPlan('me', 'p1', true);
  t.taps[1].fail(new Error('Network request failed'));
  await expect(lost).rejects.toMatchObject({ message: 'Network request failed' });
  expect(t.lib.isIn(shown(t.lib), 'me')).toBe(false);
  expect(t.loads).toHaveLength(4);
  t.loads[3].answer([plan({ joins: [joinRow('j-me', 'me')] })]); // it was saved after all
  await flush();
  expect(t.lib.isIn(shown(t.lib), 'me')).toBe(true);
  // And the next tap works (it isn't stuck).
  const next = t.lib.joinPlan('me', 'p1', false);
  expect(t.taps).toHaveLength(3);
  // A server without Plans: plain words.
  t.taps[2].answer(null, { code: 'PGRST202', message: 'Could not find the function' }, 404);
  await expect(next).rejects.toMatchObject({ message: "Plans aren't available right now.", code: 'PGRST202' });
  expect(t.lib.isIn(shown(t.lib), 'me')).toBe(true);
  // Too many changes: the server's own words, and it goes back.
  const busy = t.lib.joinPlan('me', 'p1', false);
  t.taps[3].answer(null, { code: 'P0001', message: t.lib.PLAN_SLOW_DOWN });
  await expect(busy).rejects.toMatchObject({ message: 'Slow down – try again in a few minutes.' });
  expect(t.lib.isIn(shown(t.lib), 'me')).toBe(true);
});

it('deleting: gone at once (kept as "deleting" for its own screen); a "no" or a lost answer brings it back; a late old load never brings it back', async () => {
  const t = setup();
  const mine = () => [plan({ poster: 'me' })];
  await loaded(t, mine());
  const refused = t.lib.deletePlan('me', 'p1');
  expect(seen(t.lib).ids).toEqual([]);
  expect(t.lib.usePlans('me', false).deleting.map((p) => p.id)).toEqual(['p1']);
  t.taps[0].answer(null, { code: 'P0001', message: 'Your login has changed - please try again' });
  await expect(refused).rejects.toMatchObject({ message: 'Your login has changed - please try again' });
  expect(seen(t.lib).ids).toEqual(['p1']);
  t.loads[1].answer(mine());
  await flush();

  const lost = t.lib.deletePlan('me', 'p1');
  t.taps[1].fail(new Error('Network request failed'));
  await expect(lost).rejects.toMatchObject({ message: 'Network request failed' });
  expect(seen(t.lib).ids).toEqual(['p1']);
  expect(t.loads).toHaveLength(3);
  t.loads[2].answer(mine());
  await flush();

  const old = t.lib.refreshPlans('me', true);
  const done = t.lib.deletePlan('me', 'p1');
  t.taps[2].answer(null);
  await done;
  expect(t.lib.usePlans('me', false).deleting).toEqual([]);
  t.loads[3].answer(mine()); // asked before it was deleted
  await old;
  expect(seen(t.lib).ids).toEqual([]);
  // A second tap while deleting does nothing.
  await loaded(t, mine());
  void t.lib.deletePlan('me', 'p1');
  void t.lib.deletePlan('me', 'p1');
  expect(t.taps).toHaveLength(4);
});

it('reporting: the server keeps a copy with the report; without that (older server, or it is over) a plain report still goes in', async () => {
  const t = setup();
  const target = { id: 'p1', user_id: 'sam' };
  const saved = t.lib.reportPlan('me', target, 'bullying');
  t.taps[0].answer(null);
  await saved;
  expect(t.reports).toEqual([]);
  for (const [error, status] of [
    [{ code: 'P0001', message: 'This plan is over or was deleted.' }, 400],
    [{ code: 'PGRST202', message: 'Could not find the function' }, 404],
  ]) {
    const plainReport = t.lib.reportPlan('me', target, 'bullying');
    t.taps.at(-1).answer(null, error, status);
    await plainReport;
  }
  expect(plain(t.reports)).toEqual([
    { reporter_id: 'me', reported_user_id: 'sam', content_type: 'user', content_id: 'sam', reason: 'bullying' },
    { reporter_id: 'me', reported_user_id: 'sam', content_type: 'user', content_id: 'sam', reason: 'bullying' },
  ]);
  // Any other "no" is shown (nothing else is saved).
  const refused = t.lib.reportPlan('me', target, 'bullying');
  t.taps.at(-1).answer(null, { code: 'P0001', message: 'Your login has changed - please try again' });
  await expect(refused).rejects.toMatchObject({ message: 'Your login has changed - please try again' });
  expect(t.reports).toHaveLength(2);
});

it('the mark on words a reporter sends in themselves is exactly the same in the Pull up and Plans files (either one is enough), covers every kind of report, and the app never sends any', () => {
  const guard = (file) => {
    const sql = readFileSync(file, 'utf8');
    const start = sql.indexOf('create or replace function private.mark_reporter_words()');
    const end = sql.indexOf('execute function private.mark_reporter_words();', start);
    expect(start, file).toBeGreaterThan(-1);
    expect(end, file).toBeGreaterThan(start);
    return sql.slice(start, end);
  };
  const plans = guard(MIGRATION);
  expect(guard('supabase/migrations/20270105000000_pull_up.sql')).toBe(plans);
  // It must not run as the server (it tells an app user's own report from one the server saves).
  expect(plans).toContain("returns trigger language plpgsql set search_path = '' as $$");
  expect(plans).not.toContain('security definer');
  expect(plans).toContain("if current_user in ('authenticated', 'anon') and new.details is not null");
  // Every report with words, not only reports about a person: a made-up report about a message or a post (whose
  // person the server fills in) with words like "Plan <id>: …" must be marked too (tests/database/plans.test.mjs).
  expect(plans).toContain('for each row when (new.details is not null)');
  expect(plans).not.toContain("new.content_type = 'user'");
  // The app's plain report has no words of its own (see the plain reports above), so it is never marked.
  expect(readFileSync('src/lib/safety.ts', 'utf8')).not.toMatch(/details/);
});

// ---------------------------------------------------------------------------
// What screens see
// ---------------------------------------------------------------------------

it('plans that are over drop off by the clock; yours and friends\' are each in order (with a time first, soonest first, then newest first)', async () => {
  const t = setup();
  // (The server sends them the soonest to disappear first.)
  await loaded(t, [
    plan({ id: 'soon', poster: 'bob', startsIn: 10 * MINUTE }),
    plan({ id: 'mine-timed', poster: 'me', startsIn: 2 * HOUR }),
    plan({ id: 'old-any', poster: 'cara', postedAt: START - 20 * HOUR }),
    plan({ id: 'later', poster: 'dan', startsIn: 5 * HOUR }),
    plan({ id: 'mine-any', poster: 'me', postedAt: START - HOUR }),
    plan({ id: 'new-any', poster: 'eve', postedAt: START - 5 * MINUTE }),
  ]);
  expect(seen(t.lib)).toMatchObject({
    mine: ['mine-timed', 'mine-any'],
    friends: ['soon', 'later', 'new-any', 'old-any'],
  });
  t.clock.now = START + 10 * MINUTE + 1; // "soon" is over (before any new load)
  expect(seen(t.lib).friends).toEqual(['later', 'new-any', 'old-any']);
  t.clock.now = START + 4 * HOUR + 1; // "old-any" was posted 24 hours ago
  expect(seen(t.lib).friends).toEqual(['later', 'new-any']);
  expect(seen(t.lib).mine).toEqual(['mine-any']);
  // The same order every time, also for ties (by id).
  const a = plan({ id: 'a', startsIn: HOUR });
  const b = plan({ id: 'b', startsIn: HOUR });
  expect(t.lib.sortPlans([b, a]).map((p) => p.id)).toEqual(['a', 'b']);
});

it('the Home dot: friends\' plans you\'re not in count as new until you look at the board (by the server\'s post times)', async () => {
  const t = setup();
  await loaded(t, [
    plan({ id: 'a', poster: 'bob', postedAt: START - 30 * MINUTE }),
    plan({ id: 'b', poster: 'cara', postedAt: START - 20 * MINUTE, joins: [joinRow('j-me', 'me')] }), // you're in
    plan({ id: 'c', poster: 'me', postedAt: START - 10 * MINUTE }), // yours
  ]);
  expect(seen(t.lib).fresh).toBe(1);
  t.lib.markPlansSeen('me');
  expect(seen(t.lib).fresh).toBe(0);
  // A new one comes in (posted after the newest you saw): new again.
  await loaded(t, [
    plan({ id: 'a', poster: 'bob', postedAt: START - 30 * MINUTE }),
    plan({ id: 'd', poster: 'dan', postedAt: START - 5 * MINUTE }),
  ]);
  expect(seen(t.lib).fresh).toBe(1);
  t.lib.markPlansSeen('me');
  expect(seen(t.lib).fresh).toBe(0);
  // Your own plans never count: a friend's plan posted just before your newest one, that wasn't loaded yet when you
  // looked, is still new.
  await loaded(t, [plan({ id: 'mine', poster: 'me', postedAt: START + MINUTE })]);
  t.lib.markPlansSeen('me');
  await loaded(t, [plan({ id: 'mine', poster: 'me', postedAt: START + MINUTE }), plan({ id: 'e', poster: 'eve', postedAt: START })]);
  expect(seen(t.lib).fresh).toBe(1);
  // Someone else's account starts fresh.
  void t.lib.refreshPlans('zed');
  t.lib.markPlansSeen('me');
  expect(seen(t.lib, 'zed').fresh).toBe(0);
});

it('a screen with `load` loads when it opens, when you come back to the app, and once for a burst of Plans notifications', async () => {
  const t = setup();
  t.lib.usePlans('me', true);
  expect(t.loads).toHaveLength(1);
  t.loads[0].answer([]);
  await flush();
  expect(t.arrived.map((a) => a.type)).toEqual(['plan']);
  t.clock.now += 31_000;
  for (const listener of t.appListeners) listener('active');
  expect(t.loads).toHaveLength(2);
  t.loads[1].answer([]);
  await flush();
  t.arrived[0].callback();
  t.arrived[0].callback();
  expect(t.timers).toHaveLength(1);
  t.timers.shift().callback();
  expect(t.loads).toHaveLength(3);
  // Without `load`, nothing at all.
  const other = setup();
  other.lib.usePlans('me', false);
  expect(other.loads).toHaveLength(0);
  expect(other.arrived).toEqual([]);
});

// ---------------------------------------------------------------------------
// The pure helpers
// ---------------------------------------------------------------------------

it('who\'s in: the names you can see (you first), how many more you can\'t, and the line that says it', () => {
  const { lib } = setup();
  const line = (joins, extra = {}) => lib.joinedLine(plan({ joins, ...extra }), 'me');
  const people = lib.planPeople(plan({ joins: [joinRow('j-b', 'bob'), joinRow('j-me', 'me')], joined: 5 }), 'me');
  expect(people.named.map((j) => j.user_id)).toEqual(['me', 'bob']);
  expect(people.hidden).toBe(3);
  // Never below 0 (a count that hasn't caught up yet).
  expect(lib.planPeople(plan({ joins: [joinRow('j-b', 'bob')], joined: 0 }), 'me').hidden).toBe(0);
  expect(lib.isIn(plan({ joins: [joinRow('j-me', 'me')] }), 'me')).toBe(true);
  expect(lib.isIn(plan(), 'me')).toBe(false);

  expect(line([])).toBe('Be the first one in!');
  expect(line([], { poster: 'me' })).toBe("Nobody's in yet");
  expect(line([], { joined: 1 })).toBe('1 person is in');
  expect(line([], { joined: 3 })).toBe('3 people are in');
  expect(line([joinRow('j-me', 'me')])).toBe("You're in");
  expect(line([joinRow('j-b', 'bob')])).toBe('BOB is in');
  expect(line([joinRow('j-me', 'me'), joinRow('j-b', 'bob')])).toBe('You and BOB are in');
  expect(line([joinRow('j-b', 'bob'), joinRow('j-me', 'me')])).toBe('You and BOB are in');
  expect(line([joinRow('j-b', 'bob'), joinRow('j-c', 'cara')])).toBe('BOB and CARA are in');
  expect(line([joinRow('j-b', 'bob')], { joined: 3 })).toBe('BOB and 2 more are in');
  expect(line([joinRow('j-b', 'bob'), joinRow('j-c', 'cara'), joinRow('j-d', 'dan')])).toBe('BOB and 2 more are in');
  expect(line([joinRow('j-me', 'me'), joinRow('j-b', 'bob')], { joined: 3 })).toBe('You, BOB and 1 more are in');
  expect(line([joinRow('j-me', 'me')], { joined: 2 })).toBe('You and 1 more are in');
});

it('the time choices: "No time" first, "Tonight 9 PM" only until 8:30 PM; when each one is; what is too soon or too far', () => {
  const { lib } = setup();
  const keys = (now) => lib.planTimeChoices(now).map((choice) => choice.key);
  expect(plain(lib.planTimeChoices(new Date(2026, 10, 27, 18, 0)))).toEqual([
    { key: 'none', label: 'No time' }, { key: '30m', label: 'In 30 min' }, { key: '1h', label: 'In 1 hour' },
    { key: 'tonight', label: 'Tonight 9 PM' }, { key: 'pick', label: 'Pick a time' },
  ]);
  expect(keys(new Date(2026, 10, 27, 20, 29))).toContain('tonight');
  expect(keys(new Date(2026, 10, 27, 20, 30))).not.toContain('tonight');

  const now = new Date(2026, 10, 27, 18, 20);
  const pick = { tomorrow: false, minutes: 20 * 60 };
  expect(lib.planStartsAt('none', pick, now)).toBe(null);
  expect(lib.planStartsAt('30m', pick, now).getTime()).toBe(now.getTime() + 30 * MINUTE);
  expect(lib.planStartsAt('1h', pick, now).getTime()).toBe(now.getTime() + HOUR);
  expect(lib.planStartsAt('tonight', pick, now).getTime()).toBe(new Date(2026, 10, 27, 21, 0).getTime());
  expect(lib.planStartsAt('pick', pick, now).getTime()).toBe(new Date(2026, 10, 27, 20, 0).getTime());
  expect(lib.planStartsAt('pick', { tomorrow: true, minutes: 9 * 60 }, now).getTime()).toBe(new Date(2026, 10, 28, 9, 0).getTime());

  // The server needs at least 5 minutes, and at most 24 hours: the app keeps a minute to spare each way.
  const t0 = now.getTime();
  expect(lib.planTimeProblem(null, t0)).toBe(null);
  expect(lib.planTimeProblem(new Date(t0 - MINUTE), t0)).toBe('soon');
  expect(lib.planTimeProblem(new Date(t0 + 5 * MINUTE), t0)).toBe('soon');
  expect(lib.planTimeProblem(new Date(t0 + 6 * MINUTE), t0)).toBe(null);
  expect(lib.planTimeProblem(new Date(t0 + 30 * MINUTE), t0)).toBe(null);
  expect(lib.planTimeProblem(new Date(t0 + 24 * HOUR - MINUTE), t0)).toBe(null);
  expect(lib.planTimeProblem(new Date(t0 + 24 * HOUR), t0)).toBe('far');
  expect(lib.PLAN_TIME_WORDS).toEqual({ soon: 'That time is too soon or has passed – pick a later one.', far: 'Pick a time in the next 24 hours.' });
  // The shared Pull up pickers are the same ones.
  expect(plain(lib.defaultPick(now))).toEqual({ tomorrow: false, minutes: 20 * 60 });
  expect(plain(lib.stepPick({ tomorrow: false, minutes: 23 * 60 + 45 }, 1))).toEqual({ tomorrow: true, minutes: 0 });
  expect(lib.PICK_STEP_MINUTES).toBe(15);
});

it('the time lines: "⏰ Today at … · in 2h", only the day and time far ahead, "Starting now", "🙌 Any time · posted 5m ago", and when it disappears', () => {
  const { lib, clock } = setup();
  const now = new Date(2026, 10, 27, 18, 0);
  clock.now = now.getTime();
  const t0 = now.getTime();
  const at = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const timed = (ms, created = t0 - 10 * MINUTE) => ({ ...plan(), starts_at: iso(ms), expires_at: iso(ms), created_at: iso(created) });
  const untimed = (created) => ({ ...plan(), starts_at: null, expires_at: iso(created + 24 * HOUR), created_at: iso(created) });

  expect(lib.planTimeLine(timed(t0 + 2 * HOUR + 5 * MINUTE), now)).toBe(`⏰ Today at ${at(t0 + 2 * HOUR + 5 * MINUTE)} · in 2h`);
  expect(lib.planTimeLine(timed(t0 + 25 * MINUTE), now)).toBe(`⏰ Today at ${at(t0 + 25 * MINUTE)} · in 25m`);
  const tomorrowMorning = new Date(2026, 10, 28, 8, 0).getTime();
  expect(lib.planTimeLine(timed(tomorrowMorning), now)).toBe(`⏰ Tomorrow at ${at(tomorrowMorning)}`);
  expect(lib.planTimeLine(timed(t0 + 30_000), now)).toBe('⏰ Starting now');
  expect(lib.planTimeLine(untimed(t0 - 5 * MINUTE), now)).toBe('🙌 Any time · posted 5m ago');
  expect(lib.planTimeLine(untimed(t0 - 3 * HOUR - MINUTE), now)).toBe('🙌 Any time · posted 3h ago');
  expect(lib.planTimeLine(untimed(t0 - 20_000), now)).toBe('🙌 Any time · posted just now');

  // A plan with a time goes at that time, and the line above already says it, so the clock time isn't said twice.
  expect(lib.planGoneLine(timed(t0 + HOUR), now)).toBe('⌛ Disappears when it starts');
  expect(lib.planGoneLine(timed(tomorrowMorning), now)).toBe('⌛ Disappears when it starts');
  expect(lib.planGoneLine(timed(t0 + 30_000), now)).toBe('⌛ Disappears when it starts');
  expect(lib.planGoneLine(untimed(t0 - 2 * HOUR), now)).toBe('⌛ Disappears in 22h');
  expect(lib.planGoneLine(untimed(t0 - 24 * HOUR + 40 * MINUTE), now)).toBe('⌛ Disappears in 40m');

  // A plan made on the Plans tab stays 3 hours after it starts: it says "Started at …", not "Starting now" for 3
  // hours, and "Stays up until …", not "Disappears when it starts".
  const stays = (ms) => ({ ...plan(), starts_at: iso(ms), expires_at: iso(ms + 3 * HOUR), created_at: iso(t0 - 4 * HOUR) });
  expect(lib.planTimeLine(stays(t0 + 25 * MINUTE), now)).toBe(`⏰ Today at ${at(t0 + 25 * MINUTE)} · in 25m`);
  expect(lib.planTimeLine(stays(t0 - 30_000), now)).toBe('⏰ Starting now');
  expect(lib.planTimeLine(stays(t0 - 70 * MINUTE), now)).toBe(`⏰ Started at ${at(t0 - 70 * MINUTE)} · happening now`);
  expect(lib.planGoneLine(stays(t0 + HOUR), now)).toBe(`⌛ Stays up until ${at(t0 + 4 * HOUR)}`);
  expect(lib.planGoneLine(stays(t0 - 70 * MINUTE), now)).toBe(`⌛ Stays up until ${at(t0 - 70 * MINUTE + 3 * HOUR)}`);
  // The one line for a card in "Today's plans" (both kinds of plan use it).
  expect(lib.planWhenLine(iso(t0 + 25 * MINUTE), now)).toBe(`Today at ${at(t0 + 25 * MINUTE)} · in 25m`);
  expect(lib.planWhenLine(iso(t0 - 70 * MINUTE), now)).toBe(`Started at ${at(t0 - 70 * MINUTE)} · happening now`);
  expect(lib.planWhenLine(iso(t0), now)).toBe('Starting now');
  expect(lib.planWhenLine(null, now)).toBe('Any time');
});

// ---------------------------------------------------------------------------
// The Plans tab (18 Dec 2026): makePlan, the place, and the "Make a plan" sheet
// ---------------------------------------------------------------------------

it('makePlan sends exactly the five arguments of make_plan; an empty place is empty text and "now" is no time at all', async () => {
  const t = setup();
  const make = t.lib.makePlan('me', { id: 'p1', note: ' 🍔 Food ', place: '  Tim Hortons ', startsAt: new Date(START + HOUR) });
  t.taps[0].answer(iso(START + 4 * HOUR));
  await expect(make).resolves.toBe(iso(START + 4 * HOUR)); // when it disappears: 3 hours after the start
  const now = t.lib.makePlan('me', { id: 'p2', note: '🎮 Chill', place: '', startsAt: null });
  t.taps[1].answer(iso(START + 3 * HOUR));
  await now;
  expect(t.taps.map((tap) => [tap.name, plain(tap.args)])).toEqual([
    ['make_plan', { plan: 'p1', note_text: '🍔 Food', place_text: 'Tim Hortons', starts: iso(START + HOUR), expected_user_id: 'me' }],
    ['make_plan', { plan: 'p2', note_text: '🎮 Chill', place_text: '', starts: null, expected_user_id: 'me' }],
  ]);
  expect(t.lib.PLAN_PLACE_MAX).toBe(60);
  expect(t.lib.PLAN_STAYS_HOURS).toBe(3);
  expect(t.lib.PLAN_NOW_SLACK_MINUTES).toBe(5);
});

it('makePlan: a clear "no" throws the server\'s words; a lost answer asks the server, and the plan being there means it was made', async () => {
  const t = setup();
  await loaded(t, []);
  const refused = t.lib.makePlan('me', { id: 'p1', note: 'Food', place: '12 Main St', startsAt: null });
  t.taps[0].answer(null, { code: 'P0001', message: 'Name a spot, not an address.' });
  await expect(refused).rejects.toMatchObject({ message: 'Name a spot, not an address.', code: 'P0001' });
  expect(t.lib.plansNotAvailable(await refused.catch((e) => e))).toBe(false);
  expect(t.lib.usePlans('me', false).canMake).toBe(true);

  const lost = t.lib.makePlan('me', { id: 'p2', note: 'Food', place: '', startsAt: null });
  t.taps[1].fail(new TypeError('Network request failed'));
  await flush();
  const mine = { ...plan({ id: 'p2', poster: 'me', startsIn: 0 }), place: '', expires_at: iso(START + 3 * HOUR) };
  t.loads.at(-1).answer([mine]);
  await expect(lost).resolves.toBe(iso(START + 3 * HOUR));

  const unknown = t.lib.makePlan('me', { id: 'p3', note: 'Food', place: '', startsAt: null });
  t.taps[2].fail(new TypeError('Network request failed'));
  await flush();
  t.loads.at(-1).answer([mine]);
  const error = await unknown.catch((thrown) => thrown);
  expect(t.lib.maybePosted(error)).toBe(true);
});

it.each([
  ['PGRST202', 404],
  ['42883', 404],
  [undefined, 404],
])('a server without make_plan (%s, %s): "not available", the tab hides "Make a plan", and it NEVER posts the old kind instead', async (code, status) => {
  const t = setup();
  await loaded(t, []);
  expect(t.lib.usePlans('me', false)).toMatchObject({ available: true, canMake: true });
  const make = t.lib.makePlan('me', { id: 'p1', note: 'Food', place: '', startsAt: null });
  t.taps[0].answer(null, { ...(code ? { code } : {}), message: 'Could not find the function public.make_plan' }, status);
  const error = await make.catch((thrown) => thrown);
  expect(error).toMatchObject({ message: "Plans aren't available right now.", notAvailable: true });
  expect(t.lib.plansNotAvailable(error)).toBe(true);
  await flush();
  expect(t.taps.map((tap) => tap.name)).toEqual(['make_plan']); // no quiet post_plan
  // Friends' plans still show; only making one is hidden.
  expect(t.lib.usePlans('me', false)).toMatchObject({ available: true, canMake: false });
});

it('a server from before the Plans tab (no place column): it asks once more without the place, remembers it, gives every plan an empty place and hides "Make a plan"', async () => {
  const t = setup();
  const first = t.lib.refreshPlans('me', true);
  expect(t.loads[0].columns).toBe(t.lib.PLAN_COLUMNS);
  t.loads[0].answer(null, { code: '42703', message: 'column plans.place does not exist' }, 400);
  await flush();
  expect(t.loads).toHaveLength(2);
  expect(t.loads[1].columns).toBe(t.lib.PLAN_COLUMNS_NO_PLACE);
  expect(t.loads[1].mine.columns).toBe(t.lib.PLAN_COLUMNS_NO_PLACE);
  expect(t.lib.PLAN_COLUMNS_NO_PLACE).toBe(t.lib.PLAN_COLUMNS.replace('note,place,', 'note,'));
  t.loads[1].answer([plan({ id: 'old' })]);
  await expect(first).resolves.toBe(true);
  const view = t.lib.usePlans('me', false);
  expect(view).toMatchObject({ available: true, canMake: false });
  expect(view.list.map((p) => [p.id, p.place])).toEqual([['old', '']]);
  // The next load goes straight to the columns the server has.
  t.clock.now += 31_000;
  void t.lib.refreshPlans('me');
  expect(t.loads).toHaveLength(3);
  expect(t.loads[2].columns).toBe(t.lib.PLAN_COLUMNS_NO_PLACE);
  t.loads[2].answer([]);
  await flush();
});

it('"Make a plan" is hidden until the first load has answered with the place, and a failed load proves nothing', async () => {
  const t = setup();
  const first = t.lib.refreshPlans('me', true);
  t.loads[0].answer(null, { message: 'TypeError: Network request failed' }, 0); // no signal
  await expect(first).resolves.toBe(false);
  expect(t.lib.plansTabUnknown()).toBe(true);
  expect(t.lib.usePlans('me', false).canMake).toBe(false);
  // Not known yet: the next load really asks, even inside the 30 seconds.
  const second = t.lib.refreshPlans('me');
  expect(t.loads).toHaveLength(2);
  expect(t.loads[1].columns).toBe(t.lib.PLAN_COLUMNS);
  t.loads[1].answer([]);
  await second;
  expect(t.lib.usePlans('me', false)).toMatchObject({ available: true, canMake: true });
  expect(t.lib.plansTabHere()).toBe(true); // "I'm down" and "Pick friends" read this same note
  // Known now: the 30 seconds count again.
  await t.lib.refreshPlans('me');
  expect(t.loads).toHaveLength(2);
});

it('a server without the place column hides all three buttons up front; coming back to the app asks again with the place, and a server that was updated gets them back', async () => {
  const t = setup();
  t.lib.usePlans('me'); // the page is on screen: it loads, and listens for coming back to the app
  t.loads[0].answer(null, { code: '42703', message: 'column plans.place does not exist' }, 400);
  await flush();
  t.loads[1].answer([plan({ id: 'old' })]);
  await flush();
  expect(t.lib.usePlans('me', false)).toMatchObject({ available: true, canMake: false });
  expect(t.lib.plansTabHere()).toBe(false); // "I'm down" and "Pick friends" read this: hidden too
  expect(t.taps).toHaveLength(0); // nobody had to tap and fail to find out

  // Back in the app a few seconds later (inside the 30 seconds): it still asks, and with the place again.
  t.clock.now += 5_000;
  for (const listener of t.appListeners) listener('active');
  expect(t.loads).toHaveLength(3);
  expect(t.loads[2].columns).toBe(t.lib.PLAN_COLUMNS);
  expect(t.lib.usePlans('me', false).canMake).toBe(false); // hidden until the answer is in
  // Still the old server: the same again.
  t.loads[2].answer(null, { code: 'PGRST204', message: "Could not find the 'place' column" }, 400);
  await flush();
  expect(t.loads[3].columns).toBe(t.lib.PLAN_COLUMNS_NO_PLACE);
  t.loads[3].answer([plan({ id: 'old' })]);
  await flush();
  expect(t.lib.usePlans('me', false).canMake).toBe(false);

  // The owner runs the database change. Back in the app: the place is there, the buttons come back.
  t.clock.now += 5_000;
  for (const listener of t.appListeners) listener('active');
  expect(t.loads[4].columns).toBe(t.lib.PLAN_COLUMNS);
  t.loads[4].answer([{ ...plan({ id: 'new' }), place: 'The mall' }]);
  await flush();
  expect(t.lib.usePlans('me', false)).toMatchObject({ available: true, canMake: true });
  expect(t.lib.plansTabHere()).toBe(true);
  expect(t.lib.usePlans('me', false).list.map((p) => [p.id, p.place])).toEqual([['new', 'The mall']]);

  // On a server that has everything, coming back forgets nothing and the 30 seconds hold: no extra load, no blink.
  const loadsBefore = t.loads.length;
  t.clock.now += 5_000;
  for (const listener of t.appListeners) listener('active');
  expect(t.loads).toHaveLength(loadsBefore);
  expect(t.lib.usePlans('me', false).canMake).toBe(true);
});

it('a load asked WITHOUT the place that is still on its way when you come back is not trusted: a new one asks with the place', async () => {
  const t = setup();
  t.lib.usePlans('me');
  t.loads[0].answer(null, { code: '42703', message: 'column plans.place does not exist' }, 400);
  await flush();
  t.loads[1].answer([]);
  await flush();
  t.clock.now += 31_000;
  void t.lib.refreshPlans('me'); // asked without the place, not answered yet
  expect(t.loads[2].columns).toBe(t.lib.PLAN_COLUMNS_NO_PLACE);
  for (const listener of t.appListeners) listener('active');
  expect(t.loads).toHaveLength(4);
  expect(t.loads[3].columns).toBe(t.lib.PLAN_COLUMNS);
  t.loads[2].answer([]);
  await flush();
  expect(t.lib.usePlans('me', false).canMake).toBe(false); // the old-shape answer says nothing
  t.loads[3].answer([]);
  await flush();
  expect(t.lib.usePlans('me', false).canMake).toBe(true);
});

it('Plans switched off by the owner (42501) says nothing about the rest of the tab; no plans table at all means the change is missing', async () => {
  const off = setup();
  const a = off.lib.refreshPlans('me', true);
  off.loads[0].answer(null, { code: '42501', message: 'permission denied for table plans' }, 403);
  await a;
  expect(off.lib.usePlans('me', false)).toMatchObject({ available: false, checked: true, canMake: false });
  expect(off.lib.plansTabHere()).toBe(true);
  const none = setup();
  const b = none.lib.refreshPlans('me', true);
  none.loads[0].answer(null, { code: 'PGRST205', message: 'Could not find the table public.plans' }, 404);
  await b;
  expect(none.lib.plansTabHere()).toBe(false);
  expect(none.lib.plansTabUnknown()).toBe(false);
});

it('the note about the server: screens are told when it changes, the same answer twice tells nobody, and coming back does nothing when nothing was missing', async () => {
  const t = setup();
  let drawn = 0;
  const stop = t.lib.subscribePlansTab(() => { drawn += 1; });
  expect(t.lib.plansTabUnknown()).toBe(true);
  expect(t.lib.plansTabHere()).toBe(false);
  expect(t.lib.recheckPlansTab()).toBe(false); // nothing known yet, nothing to forget
  await loaded(t, []);
  expect(t.lib.plansTabHere()).toBe(true);
  expect(drawn).toBe(1);
  const version = t.lib.plansTabVersion();
  await loaded(t, []); // the same answer again
  expect(drawn).toBe(1);
  expect(t.lib.recheckPlansTab()).toBe(false); // everything is here: no redraw, no blink
  expect(t.lib.plansTabVersion()).toBe(version);

  // A tap finds make_plan missing: only "Make a plan" goes; coming back to the app forgets it and asks again.
  const make = t.lib.makePlan('me', { id: 'p1', note: 'Food', place: '', startsAt: null });
  t.taps[0].answer(null, { code: 'PGRST202', message: 'Could not find the function public.make_plan' }, 404);
  await make.catch(() => {});
  expect(drawn).toBe(2);
  expect(t.lib.usePlans('me', false).canMake).toBe(false);
  expect(t.lib.plansTabHere()).toBe(true);
  expect(t.lib.recheckPlansTab()).toBe(true);
  expect(t.lib.plansTabUnknown()).toBe(true);
  expect(t.lib.usePlans('me', false).canMake).toBe(false); // hidden until the plans list answers again
  await loaded(t, []);
  expect(t.lib.usePlans('me', false).canMake).toBe(true);
  stop();
  const before = drawn;
  t.lib.recheckPlansTab();
  expect(drawn).toBe(before); // stopped listening
});

it('the place comes back as text: trimmed, and empty when the server sends nothing', async () => {
  const t = setup();
  const rows = t.lib.fetchPlans('me');
  t.loads[0].answer([{ ...plan({ id: 'a' }), place: ' Tim Hortons ' }, { ...plan({ id: 'b' }), place: null }, plan({ id: 'c' })]);
  const answer = await rows;
  expect(Object.fromEntries(answer.map((p) => [p.id, p.place]))).toEqual({ a: 'Tim Hortons', b: '', c: '' });
  expect(t.lib.placeLine('Tim Hortons')).toBe('📍 Tim Hortons');
  expect(t.lib.placeLine('  ')).toBe(null);
  expect(t.lib.placeLine('')).toBe(null);
  expect(t.lib.placeLine(null)).toBe(null);
  expect(t.lib.placeLine(undefined)).toBe(null);
});

it('the quick picks are the owner\'s six, in his order, and write "emoji + word" as the note', () => {
  const { lib } = setup();
  expect(lib.PLAN_QUICK_PICKS.map((pick) => lib.quickPickNote(pick))).toEqual(['🍔 Food', '🏋️ Gym', '🎮 Chill', '📚 Study', '🎉 Party', '🚗 Drive']);
  expect(lib.PLAN_QUICK_PICKS.map((pick) => pick.key)).toEqual(['food', 'gym', 'chill', 'study', 'party', 'drive']);
  for (const pick of lib.PLAN_QUICK_PICKS) expect(lib.quickPickNote(pick).length).toBeLessThanOrEqual(lib.PLAN_NOTE_MAX);
});

it('the "When?" choices: Now · In 1 hour · Tonight (9 PM, until 8:30 PM) · Pick a time – built on the shared time helpers', () => {
  const { lib } = setup();
  const evening = new Date(2026, 10, 27, 18, 0);
  expect(plain(lib.planWhenChoices(evening))).toEqual([
    { key: 'now', label: 'Now' }, { key: '1h', label: 'In 1 hour' }, { key: 'tonight', label: 'Tonight' }, { key: 'pick', label: 'Pick a time' },
  ]);
  expect(lib.planWhenChoices(new Date(2026, 10, 27, 20, 29)).map((c) => c.key)).toContain('tonight');
  expect(lib.planWhenChoices(new Date(2026, 10, 27, 20, 30)).map((c) => c.key)).toEqual(['now', '1h', 'pick']);

  const pick = { tomorrow: true, minutes: 8 * 60 };
  expect(lib.planWhenStartsAt('now', pick, evening)).toBe(null); // the server's own "now"
  expect(lib.planWhenStartsAt('1h', pick, evening).getTime()).toBe(evening.getTime() + HOUR);
  expect(lib.planWhenStartsAt('tonight', pick, evening).getTime()).toBe(new Date(2026, 10, 27, 21, 0).getTime());
  expect(lib.planWhenStartsAt('pick', pick, evening).getTime()).toBe(new Date(2026, 10, 28, 8, 0).getTime());
  // A sheet left open past midnight still means the day it was picked on.
  expect(lib.planWhenStartsAt('tonight', pick, new Date(2026, 10, 28, 0, 5), evening).getTime()).toBe(new Date(2026, 10, 27, 21, 0).getTime());

  const at = (date) => date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  expect(lib.planWhenWords(null, evening)).toBe('Now');
  expect(lib.planWhenWords(new Date(2026, 10, 27, 21, 0), evening)).toBe(`Today at ${at(new Date(2026, 10, 27, 21, 0))}`);
  expect(lib.planWhenWords(new Date(2026, 10, 28, 8, 0), evening)).toBe(`Tomorrow at ${at(new Date(2026, 10, 28, 8, 0))}`);
});

it('planWhenProblem: "now" is always fine, a passed time is "soon", more than 24 hours is "far" – for BOTH kinds of plan', () => {
  const { lib } = setup();
  const t0 = START;
  expect(lib.planWhenProblem(null, t0)).toBe(null);
  expect(lib.planWhenProblem(new Date(t0 + 30_000), t0)).toBe(null); // a plan may start right now (no 5-minute wait)
  expect(lib.planWhenProblem(new Date(t0 - 30_000), t0)).toBe(null); // the server counts it as now
  expect(lib.planWhenProblem(new Date(t0 - 2 * MINUTE), t0)).toBe('soon');
  expect(lib.planWhenProblem(new Date(t0 + 23 * HOUR), t0)).toBe(null);
  expect(lib.planWhenProblem(new Date(t0 + 24 * HOUR), t0)).toBe('far');
  // A plan for picked friends has the same 24 hours (the server's invite_to_plan refuses more), whatever an older
  // caller passes as the third value.
  for (const allFriends of [true, false, undefined]) {
    expect(lib.planWhenProblem(new Date(t0 + 30 * HOUR), t0, allFriends)).toBe('far');
    expect(lib.planWhenProblem(new Date(t0 + 24 * HOUR), t0, allFriends)).toBe('far');
    expect(lib.planWhenProblem(new Date(t0 + 24 * HOUR - 2 * MINUTE), t0, allFriends)).toBe(null);
    expect(lib.planWhenProblem(new Date(t0 - 2 * MINUTE), t0, allFriends)).toBe('soon');
    expect(lib.planWhenProblem(null, t0, allFriends)).toBe(null);
  }
  expect(lib.PLAN_AHEAD_HOURS).toBe(24);
  expect(lib.PLAN_WHEN_WORDS).toEqual({ soon: 'That time has passed – pick a later one.', far: 'Pick a time in the next 24 hours.' });
});

// ---------------------------------------------------------------------------
// The "New plans" setting and tapping a notification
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

it('the "New plans" setting is on unless turned off, and is only saved to a server that has it (Pull up\'s is unaffected)', async () => {
  const older = { user_id: 'me', messages: true, friend_requests: true, likes: true, comments: true, drops: true, lives: true, pull_ups: false };
  // A server from before Plans: the setting counts as on, and saving never sends it (or every switch would fail).
  let prefs = loadPrefs(older);
  let got = await prefs.lib.fetchNotificationPrefs('me');
  expect(got.plans).toBe(true);
  expect(got.pull_ups).toBe(false);
  await prefs.lib.saveNotificationPrefs('me', { ...got, likes: false });
  expect('plans' in prefs.saved[0]).toBe(false);
  expect(prefs.saved[0].pull_ups).toBe(false); // that server has Pull up's setting
  expect(prefs.saved[0].likes).toBe(false);
  // …unless the app knows the server has Plans.
  await prefs.lib.saveNotificationPrefs('me', { ...got, plans: false }, false, true);
  expect(prefs.saved[1].plans).toBe(false);

  // A server with it: read and saved.
  prefs = loadPrefs({ ...older, plans: false });
  got = await prefs.lib.fetchNotificationPrefs('me');
  expect(got.plans).toBe(false);
  await prefs.lib.saveNotificationPrefs('me', { ...got, plans: true });
  expect(prefs.saved[0].plans).toBe(true);

  // Nothing saved yet: everything on, and each setting only goes with a server known to have it.
  prefs = loadPrefs(null);
  got = await prefs.lib.fetchNotificationPrefs('me');
  expect(got.plans).toBe(true);
  await prefs.lib.saveNotificationPrefs('me', got);
  expect('plans' in prefs.saved[0]).toBe(false);
  expect('pull_ups' in prefs.saved[0]).toBe(false);
  await prefs.lib.saveNotificationPrefs('me', got, true, false);
  expect(['pull_ups' in prefs.saved[1], 'plans' in prefs.saved[1]]).toEqual([true, false]);
  // The column the migration adds.
  expect(readFileSync(MIGRATION, 'utf8')).toContain('alter table public.notification_prefs add column if not exists plans boolean not null default true;');
});

it('tapping a Plans notification opens that plan; a broken one does nothing', () => {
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
  lib.openFor({ type: 'plan', plan: 'p1' });
  lib.openFor({ type: 'plan', plan: 42 });
  lib.openFor({ type: 'plan' });
  expect(routes).toEqual([['/plans/p1']]);
  // The server sends exactly that shape (both notifications).
  const sql = readFileSync(MIGRATION, 'utf8');
  expect(sql).toContain("jsonb_build_object('type', 'plan', 'plan', plan)");
  expect(sql).toContain("'data', jsonb_build_object('type', 'plan', 'plan', p.id)");
});

it('the words Settings shows for the two Plans switches: "Plan invites" and "Friends\' plans" (the saved names stay)', () => {
  const { lib } = loadPrefs({});
  expect(lib.PLAN_PREF_WORDS.pull_ups.title).toBe('Plan invites');
  expect(lib.PLAN_PREF_WORDS.plans.title).toBe("Friends' plans");
  expect(Object.keys(lib.PLAN_PREF_WORDS)).toEqual(['pull_ups', 'plans']);
  for (const words of Object.values(lib.PLAN_PREF_WORDS)) {
    expect(words.subtitle.length).toBeGreaterThan(10);
    expect(`${words.title} ${words.subtitle}`.toLowerCase()).not.toContain('pull up');
  }
  expect(Object.keys(lib.ALL_ON)).toEqual(expect.arrayContaining(['pull_ups', 'plans']));
});
