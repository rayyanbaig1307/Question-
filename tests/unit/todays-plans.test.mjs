// "Today's plans" on the Plans tab 📅 (src/lib/todaysPlans.ts, 18 Dec 2026): the one list that holds both kinds of
// plan (for all friends → plans, for picked friends → pull ups), "Can't" kept on this phone only, the buttons on a
// card, and the numbers on Home's thin bar. The two shared copies are stand-ins here (their own tests are
// plans-client.test.mjs and pull-up-client.test.mjs); isIn and myAnswer are the real ones.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

const START = new Date(2026, 11, 18, 18, 0).getTime(); // 6:00 PM on the phone
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const iso = (ms) => new Date(ms).toISOString();
const plain = (value) => JSON.parse(JSON.stringify(value));
const flush = async () => { for (let n = 0; n < 6; n++) await new Promise((resolve) => setImmediate(resolve)); };
const person = (id) => ({ id, username: id, display_name: id.toUpperCase(), avatar_path: null });

// A plan for all friends, as src/lib/plans.ts hands it on.
function plan({ id = 'p1', poster = 'sam', startsIn = HOUR, place = '', joins = [], joined, note = '🍔 Food' } = {}) {
  const starts = startsIn === null ? null : START + startsIn;
  return {
    id, user_id: poster, note, place,
    starts_at: starts === null ? null : iso(starts),
    expires_at: iso(starts === null ? START + 20 * HOUR : starts + 3 * HOUR),
    created_at: iso(START - 10 * MINUTE),
    joined_count: joined ?? joins.length,
    poster: person(poster),
    joins: joins.map((userId) => ({ id: `j-${userId}`, user_id: userId, created_at: iso(START), person: person(userId) })),
  };
}
// A plan for picked friends (a pull up), as src/lib/pullUp.ts hands it on.
function invite({ id = 'u1', sender = 'sam', startsIn = HOUR, place = 'Park', answers = { me: 'waiting' }, note = '🎉 Party' } = {}) {
  const invitees = Object.entries(answers).map(([userId, answer]) => ({ id: `i-${userId}`, user_id: userId, answer, answered_at: null, person: person(userId) }));
  return {
    id, sender_id: sender, note, place, starts_at: iso(START + startsIn), ends_at: iso(START + startsIn + 3 * HOUR), created_at: iso(START - 5 * MINUTE),
    invited_count: invitees.length,
    going_count: invitees.filter((i) => i.answer === 'going').length,
    cant_count: invitees.filter((i) => i.answer === 'cant').length,
    sender: person(sender), invitees,
  };
}

// `broken`: the phone's memory fails. `saved`: what is in the phone's memory already.
function setup({ broken = false, saved = {}, plans = [], pullUps = [], down = {}, views = {} } = {}) {
  const clock = { now: START };
  class FakeDate extends Date {
    constructor(...args) { super(...(args.length ? args : [clock.now])); }
    static now() { return clock.now; }
  }
  const memory = new Map(Object.entries(saved));
  const calls = { join: [], answer: [], loads: [], refresh: [] };
  const react = {
    useSyncExternalStore: (_subscribe, read) => read(),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
    useEffect: (effect) => { effect(); },
  };
  const quiet = {
    react,
    'react-native': { AppState: { addEventListener: () => ({ remove() {} }) } },
    './notifications': { onNotificationArrived: () => () => {} },
  };
  const noServer = new Proxy({}, { get() { throw new Error('todaysPlans must not talk to the server itself'); } });
  const realPlans = loadLibrary('plans', { supabase: noServer, mocks: quiet });
  const realPullUp = loadLibrary('pullUp', { supabase: noServer, mocks: quiet });
  const state = { plans, pullUps, down, fail: null };
  const lib = loadLibrary('todaysPlans', {
    supabase: noServer,
    globals: { Date: FakeDate },
    mocks: {
      react,
      '@react-native-async-storage/async-storage': {
        getItem: async (key) => { if (broken) throw new Error('memory is broken'); return memory.get(key) ?? null; },
        setItem: async (key, value) => { if (broken) throw new Error('memory is full'); memory.set(key, value); },
      },
      './plans': {
        isIn: realPlans.isIn,
        joinPlan: async (me, id, joining, profile) => { calls.join.push([me, id, joining, profile?.id ?? null]); if (state.fail) throw state.fail; return joining; },
        plansTabHere: () => state.tabHere ?? true, // the plans list has shown the server has the Plans tab's change
        refreshPlans: async (me, force) => { calls.refresh.push(['plans', me, force ?? false]); if (state.refreshFails) throw new Error('no signal'); return true; },
        usePlans: (me, load) => { calls.loads.push(['plans', me, load]); return { available: true, checked: true, list: state.plans, canMake: true, ...views.plans }; },
      },
      './pullUp': {
        myAnswer: realPullUp.myAnswer,
        planError: realPullUp.planError, // the real word swap
        refreshPullUps: async (me, force) => { calls.refresh.push(['pullUps', me, force ?? false]); return true; },
        answerPullUp: async (me, id, coming) => { calls.answer.push([me, id, coming]); if (state.fail) throw state.fail; return coming ? 'going' : 'cant'; },
        usePullUps: (me, load) => { calls.loads.push(['pullUps', me, load]); return { available: true, checked: true, list: state.pullUps, waiting: 0, canInvite: true, ...views.pullUps }; },
      },
      './downNow': {
        refreshDown: async (me, force) => { calls.refresh.push(['down', me, force ?? false]); },
        useDown: (me, load) => { calls.loads.push(['down', me, load]); return { available: true, checked: true, canTurnOn: true, mine: null, friends: new Map(Object.entries(state.down)) }; },
      },
    },
  });
  return { lib, memory, calls, clock, state };
}
const KEY = (me) => `peekaboo-plans-cant:${me}`;

describe('the one list', () => {
  it('a plan for all friends and a plan for picked friends become the same kind of card', () => {
    const { lib } = setup();
    const mine = lib.planItem(plan({ id: 'p0', poster: 'me', place: ' Tim Hortons ', joins: ['bob', 'cara'] }), 'me');
    expect(plain(mine)).toEqual({
      key: 'plan:p0', id: 'p0', kind: 'plan', note: '🍔 Food', place: 'Tim Hortons',
      startsAt: iso(START + HOUR), endsAt: iso(START + 4 * HOUR), createdAt: iso(START - 10 * MINUTE),
      makerId: 'me', maker: person('me'), going: 2, myAnswer: null, isMine: true,
    });
    const theirs = lib.inviteItem(invite({ answers: { me: 'waiting', bob: 'going' } }), 'me');
    expect(plain(theirs)).toEqual({
      key: 'invite:u1', id: 'u1', kind: 'invite', note: '🎉 Party', place: 'Park',
      startsAt: iso(START + HOUR), endsAt: iso(START + 4 * HOUR), createdAt: iso(START - 5 * MINUTE),
      makerId: 'sam', maker: person('sam'), going: 1, myAnswer: 'waiting', isMine: false,
    });
  });

  it('my answer: "I\'m in" from the server, "Can\'t" from this phone\'s list (plans) or the server (invites), else waiting; none on my own', () => {
    const { lib } = setup();
    const cant = new Set(['p2', 'p3']);
    expect(lib.planItem(plan({ id: 'p1' }), 'me', cant).myAnswer).toBe('waiting');
    expect(lib.planItem(plan({ id: 'p2' }), 'me', cant).myAnswer).toBe('cant');
    // "I'm in" on the server wins over an old "Can't" on the phone.
    expect(lib.planItem(plan({ id: 'p3', joins: ['me'] }), 'me', cant).myAnswer).toBe('in');
    expect(lib.planItem(plan({ id: 'p2', poster: 'me' }), 'me', cant).myAnswer).toBe(null);
    expect(lib.inviteItem(invite({ answers: { me: 'going' } }), 'me').myAnswer).toBe('in');
    expect(lib.inviteItem(invite({ answers: { me: 'cant' } }), 'me').myAnswer).toBe('cant');
    expect(lib.inviteItem(invite({ sender: 'me', answers: { bob: 'going' } }), 'me').myAnswer).toBe(null);
    // No place is empty text, whatever the server sent.
    expect(lib.planItem({ ...plan(), place: undefined }, 'me').place).toBe('');
    expect(lib.inviteItem({ ...invite(), place: null }, 'me').place).toBe('');
  });

  it('mine first, then by start time (both kinds mixed); the ones that are over are left out; the order never changes', () => {
    const { lib } = setup();
    const plans = [
      plan({ id: 'late', startsIn: 5 * HOUR }),
      plan({ id: 'mine-late', poster: 'me', startsIn: 6 * HOUR }),
      plan({ id: 'soon', startsIn: 30 * MINUTE }),
      plan({ id: 'over', startsIn: -4 * HOUR }), // ended an hour ago
      plan({ id: 'started', startsIn: -HOUR }), // started, still 2 hours to go
      plan({ id: 'anytime', startsIn: null }), // from the older app: no set time (counts from when it was posted)
    ];
    const pullUps = [
      invite({ id: 'mine-soon', sender: 'me', startsIn: 2 * HOUR, answers: { bob: 'waiting' } }),
      invite({ id: 'mid', startsIn: 2 * HOUR }),
      invite({ id: 'same', startsIn: 30 * MINUTE }), // the same minute as "soon": a fixed order
    ];
    const keys = (list) => list.map((item) => item.key);
    const expected = ['invite:mine-soon', 'plan:mine-late', 'plan:started', 'plan:anytime', 'invite:same', 'plan:soon', 'invite:mid', 'plan:late'];
    expect(keys(lib.todaysPlans(plans, pullUps, 'me', new Set(), START))).toEqual(expected);
    expect(keys(lib.todaysPlans([...plans].reverse(), [...pullUps].reverse(), 'me', new Set(), START))).toEqual(expected);
    expect(lib.todaysPlans([], [], 'me')).toEqual([]);
  });

  it('startsToday: started, no set time, or before midnight tonight – not tomorrow morning', () => {
    const { lib } = setup();
    const now = new Date(START);
    const item = (startsIn) => lib.planItem(plan({ startsIn }), 'me');
    expect(lib.startsToday(item(-HOUR), now)).toBe(true);
    expect(lib.startsToday(item(null), now)).toBe(true);
    expect(lib.startsToday(item(5 * HOUR + 59 * MINUTE), now)).toBe(true); // 11:59 PM
    expect(lib.startsToday(item(6 * HOUR), now)).toBe(false); // midnight
    expect(lib.startsToday(item(14 * HOUR), now)).toBe(false); // 8 AM tomorrow
  });

  it('the words on a card: how many are going, and the emoji + title from the note', () => {
    const { lib } = setup();
    expect(lib.goingWords(lib.planItem(plan({ joins: ['bob', 'cara', 'dee'] }), 'me'))).toBe('3 going');
    expect(lib.goingWords(lib.planItem(plan({ joins: ['bob'] }), 'me'))).toBe('1 going');
    expect(lib.goingWords(lib.planItem(plan(), 'me'))).toBe('Be the first one in');
    expect(lib.goingWords(lib.planItem(plan({ poster: 'me' }), 'me'))).toBe("Nobody's in yet");
    expect(plain(lib.noteParts('🍔 Food'))).toEqual({ emoji: '🍔', title: 'Food' });
    expect(plain(lib.noteParts('🏋️ Gym at 6'))).toEqual({ emoji: '🏋️', title: 'Gym at 6' });
    expect(plain(lib.noteParts('🎮Chill'))).toEqual({ emoji: '🎮', title: 'Chill' });
    expect(plain(lib.noteParts('anyone down for food?'))).toEqual({ emoji: '📋', title: 'anyone down for food?' });
    expect(plain(lib.noteParts('7 pm movie 🎬'))).toEqual({ emoji: '📋', title: '7 pm movie 🎬' });
    expect(plain(lib.noteParts('🍔'))).toEqual({ emoji: '🍔', title: '🍔' });
    expect(plain(lib.noteParts('  '))).toEqual({ emoji: '📋', title: '' });
  });
});

describe('the thin bar on Home', () => {
  it('counts friends who are down, and other people\'s plans for today that I have not said "Can\'t" to', () => {
    const { lib } = setup();
    const items = lib.todaysPlans(
      [
        plan({ id: 'mine', poster: 'me' }), // my own plan is not news to me
        plan({ id: 'a' }),
        plan({ id: 'b', joins: ['me'] }), // I'm in: still a plan today
        plan({ id: 'no' }), // I said can't
        plan({ id: 'tomorrow', startsIn: 14 * HOUR }),
      ],
      [invite({ id: 'c' }), invite({ id: 'd', answers: { me: 'cant' } })],
      'me', new Set(['no']), START,
    );
    expect(lib.plansBarNumbers(items, 3, new Date(START))).toEqual({ friendsDown: 3, plansToday: 3 });
    expect(lib.plansBarNumbers([], 0, new Date(START))).toEqual({ friendsDown: 0, plansToday: 0 });
  });

  it('the words: both, one of them, one friend / one plan, and nothing at 0 and 0', () => {
    const { lib } = setup();
    expect(lib.plansBarText({ friendsDown: 3, plansToday: 2 })).toBe('3 friends are down · 2 plans today');
    expect(lib.plansBarText({ friendsDown: 1, plansToday: 1 })).toBe('1 friend is down · 1 plan today');
    expect(lib.plansBarText({ friendsDown: 2, plansToday: 0 })).toBe('2 friends are down');
    expect(lib.plansBarText({ friendsDown: 0, plansToday: 4 })).toBe('4 plans today');
    expect(lib.plansBarText({ friendsDown: 0, plansToday: 0 })).toBe(null);
  });

  it('usePlansBar reads the three shared copies (passing `load` on) and adds no timer of its own', () => {
    const t = setup({ plans: [plan({ id: 'a' }), plan({ id: 'mine', poster: 'me' })], pullUps: [invite({ id: 'c' })], down: { bob: iso(START + HOUR), cara: iso(START + 2 * HOUR) } });
    expect(plain(t.lib.usePlansBar('me', false))).toEqual({ friendsDown: 2, plansToday: 2, text: '2 friends are down · 2 plans today' });
    expect(t.calls.loads).toEqual([['down', 'me', false], ['plans', 'me', false], ['pullUps', 'me', false]]);
    t.state.plans = []; t.state.pullUps = []; t.state.down = {};
    expect(plain(t.lib.usePlansBar('me'))).toEqual({ friendsDown: 0, plansToday: 0, text: null });
    const source = readFileSync('src/lib/todaysPlans.ts', 'utf8');
    expect(source).not.toMatch(/setInterval|setTimeout/);
    // It never talks to the server itself: only through plans.ts, pullUp.ts and downNow.ts.
    expect(source).not.toMatch(/from '\.\/supabase'/);
    // The warning for whoever draws the bar: only inside the small PlansBar component, never in Home's page.
    const comment = source.slice(source.indexOf('// The thin bar on Home. `text`'), source.indexOf('export function usePlansBar'));
    expect(comment).toMatch(/ONLY inside the small PlansBar component/);
    expect(comment).toMatch(/never in Home's page/);
    expect(comment).toMatch(/every 30 seconds/);
  });

  it('refreshPlansBar (Home came on screen) asks for all three again the gentle way – who is down too – and never throws', async () => {
    const t = setup();
    await expect(t.lib.refreshPlansBar('me')).resolves.toBeUndefined();
    // Never forced: each of the three keeps its own "at most every 30 seconds".
    expect(t.calls.refresh).toEqual([['down', 'me', false], ['plans', 'me', false], ['pullUps', 'me', false]]);
    await t.lib.refreshPlansBar('');
    expect(t.calls.refresh).toHaveLength(3);
    t.state.refreshFails = true;
    await expect(t.lib.refreshPlansBar('me')).resolves.toBeUndefined();
  });

  it('"Who\'s down": friends whose profile the phone has, the most time left first', () => {
    const { lib } = setup();
    const friends = new Map([['bob', iso(START + 20 * MINUTE)], ['cara', iso(START + 170 * MINUTE)], ['stranger', iso(START + HOUR)]]);
    expect(plain(lib.downPeople(friends, [person('bob'), person('cara'), person('dee')]))).toEqual([
      { person: person('cara'), until: iso(START + 170 * MINUTE) },
      { person: person('bob'), until: iso(START + 20 * MINUTE) },
    ]);
    expect(lib.downPeople(friends, null)).toEqual([]);
  });
});

describe('"Can\'t" on a plan for all friends stays on this phone', () => {
  it('nothing to start with; saying can\'t is remembered per account, the newest last, and can be taken back', async () => {
    const { lib, memory } = setup();
    expect([...(await lib.cantPlanIds('alice'))]).toEqual([]);
    await lib.sayCant('alice', 'p1');
    await lib.sayCant('alice', 'p2');
    await lib.sayCant('alice', 'p1'); // again: moves to the end, never twice
    expect(JSON.parse(memory.get(KEY('alice')))).toEqual(['p2', 'p1']);
    expect([...(await lib.cantPlanIds('alice'))].sort()).toEqual(['p1', 'p2']);
    expect([...lib.useCantPlans('alice')].sort()).toEqual(['p1', 'p2']);
    await lib.takeBackCant('alice', 'p2');
    expect(JSON.parse(memory.get(KEY('alice')))).toEqual(['p1']);
    expect([...lib.useCantPlans('alice')]).toEqual(['p1']);
    // A second account on the same phone has its own list.
    expect([...lib.useCantPlans('bob')]).toEqual([]);
    expect([...(await lib.cantPlanIds('bob'))]).toEqual([]);
    expect(memory.has(KEY('bob'))).toBe(false);
  });

  it('shows on the card straight away, and what was saved before is read from the phone (a quick first tap wipes nothing)', async () => {
    const { lib, memory } = setup({ saved: { [KEY('alice')]: JSON.stringify(['old']) } });
    const saving = lib.sayCant('alice', 'new');
    expect([...lib.useCantPlans('alice')]).toEqual(['new']); // at once, before the phone's memory answered
    await saving;
    await flush();
    expect([...lib.useCantPlans('alice')].sort()).toEqual(['new', 'old']);
    expect(JSON.parse(memory.get(KEY('alice')))).toEqual(['old', 'new']);
  });

  it('only the newest 200 are kept, odd saved data counts as empty, and a broken phone memory is never an error', async () => {
    const many = Array.from({ length: 200 }, (_, n) => `p${n}`);
    const full = setup({ saved: { [KEY('alice')]: JSON.stringify(many) } });
    expect(full.lib.PLANS_CANT_MAX).toBe(200);
    await full.lib.sayCant('alice', 'newest');
    const kept = JSON.parse(full.memory.get(KEY('alice')));
    expect(kept).toHaveLength(200);
    expect(kept.at(-1)).toBe('newest');
    expect(kept).not.toContain('p0');

    for (const odd of ['not json', '{"a":1}', '"p1"', '[1,null,"",{"id":"x"},"ok"]']) {
      const t = setup({ saved: { [KEY('alice')]: odd } });
      expect([...(await t.lib.cantPlanIds('alice'))]).toEqual(odd.includes('"ok"') ? ['ok'] : []);
    }

    const broken = setup({ broken: true });
    await expect(broken.lib.sayCant('alice', 'p1')).resolves.toBeUndefined();
    await expect(broken.lib.takeBackCant('alice', 'p9')).resolves.toBeUndefined();
    expect([...broken.lib.useCantPlans('alice')]).toEqual(['p1']); // still shown while the app is open
    expect([...(await broken.lib.cantPlanIds(''))]).toEqual([]);
  });

  it('nothing about "Can\'t" is ever sent to the server', () => {
    const source = readFileSync('src/lib/todaysPlans.ts', 'utf8');
    expect(source).not.toMatch(/supabase|\.rpc\(|fetch\(/);
  });
});

describe('the buttons on a card', () => {
  const card = (lib, row, cant) => (row.sender_id ? lib.inviteItem(row, 'me') : lib.planItem(row, 'me', cant));

  it('a plan for all friends: "I\'m in" joins and forgets an old can\'t; "Can\'t" leaves (if in) and is kept on the phone; "Change" takes either back', async () => {
    const t = setup({ saved: { [KEY('me')]: JSON.stringify(['p1']) } });
    await t.lib.loadCantPlans('me');
    const me = person('me');
    await t.lib.answerPlanItem('me', card(t.lib, plan(), new Set(['p1'])), 'in', me);
    expect(t.calls.join).toEqual([['me', 'p1', true, 'me']]);
    expect([...t.lib.useCantPlans('me')]).toEqual([]);

    // Now I'm in; "Can't" takes me out on the server and remembers it here.
    await t.lib.answerPlanItem('me', card(t.lib, plan({ joins: ['me'] })), 'cant', me);
    expect(t.calls.join.at(-1)).toEqual(['me', 'p1', false, 'me']);
    expect([...t.lib.useCantPlans('me')]).toEqual(['p1']);

    // "Can't" when I never said I'm in: nothing is sent to the server at all.
    const before = t.calls.join.length;
    await t.lib.answerPlanItem('me', card(t.lib, plan({ id: 'p2' })), 'cant');
    expect(t.calls.join).toHaveLength(before);
    expect([...t.lib.useCantPlans('me')].sort()).toEqual(['p1', 'p2']);

    // "Change": back to not answered.
    await t.lib.answerPlanItem('me', card(t.lib, plan({ id: 'p2' }), new Set(['p2'])), 'waiting');
    expect([...t.lib.useCantPlans('me')]).toEqual(['p1']);
    await t.lib.answerPlanItem('me', card(t.lib, plan({ id: 'p3', joins: ['me'] })), 'waiting');
    expect(t.calls.join.at(-1)).toEqual(['me', 'p3', false, null]);
    expect(t.calls.answer).toEqual([]);
  });

  it('a plan for picked friends: both answers are saved on the server; "Change" sends nothing', async () => {
    const t = setup();
    await t.lib.answerPlanItem('me', card(t.lib, invite()), 'in');
    await t.lib.answerPlanItem('me', card(t.lib, invite({ answers: { me: 'going' } })), 'cant');
    await t.lib.answerPlanItem('me', card(t.lib, invite({ answers: { me: 'cant' } })), 'waiting');
    expect(t.calls.answer).toEqual([['me', 'u1', true], ['me', 'u1', false]]);
    expect(t.calls.join).toEqual([]);
    expect([...t.lib.useCantPlans('me')]).toEqual([]); // never the phone's list
  });

  it('says whether anything was saved: "Change" on a plan for picked friends saves NOTHING (false), so the card keeps its own "both buttons" state', async () => {
    const t = setup();
    // A plan for picked friends: an answer is saved; "Change" is not, whatever the answer was.
    expect(await t.lib.answerPlanItem('me', card(t.lib, invite()), 'in')).toBe(true);
    expect(await t.lib.answerPlanItem('me', card(t.lib, invite({ answers: { me: 'going' } })), 'cant')).toBe(true);
    const sent = t.calls.answer.length;
    for (const mine of ['going', 'cant', 'waiting']) {
      expect(await t.lib.answerPlanItem('me', card(t.lib, invite({ answers: { me: mine } })), 'waiting'), mine).toBe(false);
    }
    expect(t.calls.answer).toHaveLength(sent);
    expect(t.calls.join).toEqual([]);
    expect([...t.lib.useCantPlans('me')]).toEqual([]);
    // The card's answer is still the saved one – nothing here pretends it went back to "not answered".
    expect(t.lib.inviteItem(invite({ answers: { me: 'going' } }), 'me').myAnswer).toBe('in');
    // A plan for all friends: every button saves something (on the server or on this phone), "Change" too.
    expect(await t.lib.answerPlanItem('me', card(t.lib, plan()), 'in')).toBe(true);
    expect(await t.lib.answerPlanItem('me', card(t.lib, plan({ id: 'p2' })), 'cant')).toBe(true);
    expect(await t.lib.answerPlanItem('me', card(t.lib, plan({ id: 'p2' }), new Set(['p2'])), 'waiting')).toBe(true);
    expect(await t.lib.answerPlanItem('me', card(t.lib, plan({ id: 'p3', joins: ['me'] })), 'waiting')).toBe(true);
    // My own plan, or nobody logged in: nothing.
    expect(await t.lib.answerPlanItem('me', card(t.lib, plan({ poster: 'me' })), 'in')).toBe(false);
    expect(await t.lib.answerPlanItem('', card(t.lib, plan()), 'in')).toBe(false);
    // The comment tells whoever builds the card.
    const source = readFileSync('src/lib/todaysPlans.ts', 'utf8');
    const comment = source.slice(source.indexOf("// Your answer on someone else's plan"), source.indexOf('export async function answerPlanItem'));
    expect(comment).toMatch(/false – nothing was saved/);
    expect(comment).toMatch(/card must then keep its own/);
  });

  it('a "no" from the server on a card never says "pull up": the sentence comes out in plan words, with its code', async () => {
    const t = setup();
    t.state.fail = Object.assign(new Error('This pull up has ended or was called off.'), { code: 'P0001' });
    const over = await t.lib.answerPlanItem('me', card(t.lib, invite()), 'in').catch((thrown) => thrown);
    expect(over).toMatchObject({ message: 'This plan is over or was called off.', code: 'P0001' });
    t.state.fail = Object.assign(new Error("Pull ups aren't available on your account right now."), { code: 'P0001' });
    await expect(t.lib.answerPlanItem('me', card(t.lib, invite()), 'cant')).rejects.toMatchObject({ message: "Plans aren't available on your account right now." });
    // A plan for all friends keeps the server's words (they never said "pull up").
    t.state.fail = Object.assign(new Error('Slow down – try again in a few minutes.'), { code: 'P0001' });
    await expect(t.lib.answerPlanItem('me', card(t.lib, plan()), 'in')).rejects.toMatchObject({ message: 'Slow down – try again in a few minutes.', code: 'P0001' });
  });

  it('my own plan has no answer buttons, and a "no" from the server is thrown and changes nothing on the phone', async () => {
    const t = setup({ saved: { [KEY('me')]: JSON.stringify(['p1']) } });
    await t.lib.loadCantPlans('me');
    await t.lib.answerPlanItem('me', card(t.lib, plan({ poster: 'me' })), 'in');
    await t.lib.answerPlanItem('', card(t.lib, plan()), 'in');
    expect(t.calls.join).toEqual([]);
    t.state.fail = Object.assign(new Error('This plan is over or was deleted.'), { code: 'P0001' });
    await expect(t.lib.answerPlanItem('me', card(t.lib, plan(), new Set(['p1'])), 'in')).rejects.toMatchObject({ message: 'This plan is over or was deleted.' });
    expect([...t.lib.useCantPlans('me')]).toEqual(['p1']); // the old "Can't" stays
    await expect(t.lib.answerPlanItem('me', card(t.lib, invite()), 'cant')).rejects.toMatchObject({ code: 'P0001' });
  });
});

describe('useTodaysPlans', () => {
  it('gives the one list in order, the number for the tab, and what "Make a plan" may offer', async () => {
    const t = setup({
      plans: [plan({ id: 'a', startsIn: 2 * HOUR }), plan({ id: 'mine', poster: 'me', startsIn: 3 * HOUR }), plan({ id: 'no' })],
      pullUps: [invite({ id: 'c', startsIn: 30 * MINUTE })],
      views: { pullUps: { waiting: 1 } },
    });
    await t.lib.sayCant('me', 'no');
    const view = t.lib.useTodaysPlans('me');
    expect(view.items.map((item) => [item.key, item.myAnswer])).toEqual([
      ['plan:mine', null], ['invite:c', 'waiting'], ['plan:no', 'cant'], ['plan:a', 'waiting'],
    ]);
    expect(view).toMatchObject({ available: true, checked: true, waiting: 1, canMakeForAll: true, canMakeForPicked: true });
    expect(t.calls.loads.slice(-2)).toEqual([['plans', 'me', true], ['pullUps', 'me', true]]);
  });

  it('a server with only one kind, or without the new way to make them: the sheet offers only what works', () => {
    const noInvites = setup({ plans: [plan()], views: { pullUps: { available: false, list: [], canInvite: false } } });
    expect(noInvites.lib.useTodaysPlans('me', false)).toMatchObject({ available: true, checked: true, canMakeForAll: true, canMakeForPicked: false });
    const older = setup({ views: { plans: { canMake: false }, pullUps: { canInvite: false } } });
    expect(older.lib.useTodaysPlans('me', false)).toMatchObject({ available: true, canMakeForAll: false, canMakeForPicked: false });
    const none = setup({ views: { plans: { available: false }, pullUps: { available: false } } });
    expect(none.lib.useTodaysPlans('me', false)).toMatchObject({ available: false, canMakeForAll: false, canMakeForPicked: false });
    const waiting = setup({ views: { plans: { checked: false } } });
    expect(waiting.lib.useTodaysPlans('me', false).checked).toBe(false);
  });

  it('a server without the Plans tab\'s database change: "Pick friends" is hidden UP FRONT (the plans list showed it), though no send ever failed', () => {
    // What usePullUps knows by itself: nothing failed, so canInvite is still true. The plans list knows better.
    const t = setup({ plans: [plan()], pullUps: [invite()], views: { plans: { canMake: false }, pullUps: { canInvite: true } } });
    t.state.tabHere = false;
    const view = t.lib.useTodaysPlans('me', false);
    expect(view).toMatchObject({ available: true, canMakeForAll: false, canMakeForPicked: false });
    expect(view.items).toHaveLength(2); // the plans that are there still show
    expect(t.calls.answer).toEqual([]); // nobody had to tap and fail
    // The server gets the change (the plans list answers with the place): both come back.
    t.state.tabHere = true;
    expect(t.lib.useTodaysPlans('me', false)).toMatchObject({ canMakeForAll: false, canMakeForPicked: true });
  });
});
