// Shared stand-ins for the Plans tab's tests (plans-page*.test.cjs): a pretend server for "I'm down", plans and
// invites, the safety menu, and the real lib/todaysPlans.ts (so the cards use the real list, words and answers).
// Invented people only; nothing here talks to a real server.
const { React, act, loadPure, host } = require('./harness.cjs');

const ME = 'alice'; // the person logged in (tests/frontend/harness.cjs useMe)
const person = (id, name) => ({ id, username: id, display_name: name ?? id[0].toUpperCase() + id.slice(1), avatar_path: null });
const flush = () => act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
// Objects made inside a loaded screen come from another "realm": compare them as plain data.
const plain = (value) => JSON.parse(JSON.stringify(value));
const HOUR = 60 * 60 * 1000;
const iso = (ms) => new Date(ms).toISOString();

// A plan for all friends (lib/types.ts Plan).
function plan(id, maker, { note = '🍔 Food', place = '', startsIn = HOUR, joins = [], joined = joins.length } = {}) {
  const start = Date.now() + startsIn;
  return {
    id, user_id: maker, note, place, starts_at: iso(start), expires_at: iso(start + 3 * HOUR), created_at: iso(Date.now() - 60000),
    joined_count: joined, poster: person(maker), joins: joins.map((who) => ({ id: `join-${who}`, user_id: who, created_at: iso(Date.now()), person: person(who) })),
  };
}
// A plan for picked friends (lib/types.ts PullUp). `invitees`: { id: answer }.
function invite(id, maker, { note = '🎮 Chill', place = 'Park', startsIn = HOUR, invitees = { [ME]: 'waiting' } } = {}) {
  const start = Date.now() + startsIn;
  const list = Object.entries(invitees).map(([who, answer]) => ({ id: `inv-${who}`, user_id: who, answer, answered_at: null, person: person(who) }));
  return {
    id, sender_id: maker, note, place, starts_at: iso(start), ends_at: iso(start + 3 * HOUR), created_at: iso(Date.now() - 60000),
    invited_count: list.length, going_count: list.filter((one) => one.answer === 'going').length, cant_count: list.filter((one) => one.answer === 'cant').length,
    sender: person(maker), invitees: list,
  };
}

// The pretend world. `state` can be changed by a test; `calls` records everything that was asked.
function plansWorld({ plans = [], pullUps = [], down = {}, mine = null, downAvailable = true, canTurnOn = true, canAll = true, canPick = true } = {}) {
  const calls = {
    routes: [], sheets: [], toasts: [], reports: [], blocks: [], setDown: [], joins: [], answers: [], deletes: [], cancels: [],
    reportPlan: [], reportPullUp: [], makePlan: [], invite: [], listen: [], stops: [], refresh: [], loads: [],
  };
  const state = {
    plans, pullUps, down, mine, downAvailable, canTurnOn, canAll, canPick, plansChecked: true, plansAvailable: true, pullUpsAvailable: true,
    setDownFails: null, joinFails: null, answerFails: null, makeFails: null, inviteFails: null, inviteCount: null,
  };
  const memory = new Map();
  const storage = {
    getItem: async (key) => memory.get(key) ?? null,
    setItem: async (key, value) => { memory.set(key, value); },
  };
  const myAnswer = (pullUp, me) => pullUp.invitees.find((one) => one.user_id === me)?.answer ?? null;
  const plansLib = {
    isIn: (item, me) => item.joins.some((join) => join.user_id === me),
    joinPlan: async (me, id, joining) => {
      calls.joins.push([me, id, joining]);
      if (state.joinFails) throw new Error(state.joinFails);
      state.plans = state.plans.map((item) => (item.id !== id ? item : {
        ...item,
        joins: joining ? [...item.joins, { id: `join-${me}`, user_id: me, created_at: iso(Date.now()), person: person(me) }] : item.joins.filter((join) => join.user_id !== me),
        joined_count: item.joined_count + (joining ? 1 : -1),
      }));
      return joining;
    },
    plansTabHere: () => true,
    refreshPlans: async (me, force) => { calls.refresh.push(['plans', me, force]); return true; },
    usePlans: (me, load) => {
      calls.loads.push(['plans', me, load]);
      return { available: state.plansAvailable, checked: state.plansChecked, list: state.plans, mine: [], friends: [], fresh: 0, deleting: [], canMake: state.canAll };
    },
  };
  const pullUpLib = {
    answerPullUp: async (me, id, coming) => {
      calls.answers.push([me, id, coming]);
      if (state.answerFails) throw Object.assign(new Error(state.answerFails), { code: 'P0001' });
      state.pullUps = state.pullUps.map((item) => (item.id !== id ? item : { ...item, invitees: item.invitees.map((one) => (one.user_id === me ? { ...one, answer: coming ? 'going' : 'cant' } : one)) }));
      return coming ? 'going' : 'cant';
    },
    myAnswer,
    planError: (error) => {
      if (error && typeof error.message === 'string') error.message = error.message.replace(/pull up/gi, 'plan');
      return error;
    },
    refreshPullUps: async (me, force) => { calls.refresh.push(['pullUps', me, force]); return true; },
    usePullUps: (me, load) => {
      calls.loads.push(['pullUps', me, load]);
      return { available: state.pullUpsAvailable, checked: true, list: state.pullUps, waiting: 0, canInvite: state.canPick };
    },
  };
  const downLib = {
    DOWN_HOURS: 3,
    useDown: (me, load) => {
      calls.loads.push(['down', me, load]);
      if (!state.downAvailable) return { available: false, checked: true, mine: null, friends: new Map(), canTurnOn: false };
      return { available: true, checked: true, mine: state.mine, friends: new Map(Object.entries(state.down)), canTurnOn: state.canTurnOn };
    },
    refreshDown: async (me, force) => { calls.refresh.push(['down', me, force]); },
  };
  // The real "Today's plans" list, words and answers, on the pretend libraries above.
  const todaysPlans = loadPure('src/lib/todaysPlans.ts', {
    '@react-native-async-storage/async-storage': { __esModule: true, default: storage },
    react: React,
    './downNow': downLib,
    './plans': plansLib,
    './pullUp': pullUpLib,
  });
  // useTodaysPlans with what this world says the server can make.
  const realUseTodaysPlans = todaysPlans.useTodaysPlans;
  const todays = {
    ...todaysPlans,
    useTodaysPlans: (me, load) => {
      const view = realUseTodaysPlans(me, load);
      return { ...view, canMakeForAll: state.canAll, canMakeForPicked: state.canPick };
    },
  };

  const shared = {
    'expo-router': { router: { push: (...args) => calls.routes.push(['push', ...args]), back() {}, replace() {}, dismissTo() {} } },
    '@/components/Overlays': { useOverlays: () => ({ showToast: (text) => calls.toasts.push(text), showOptions: (sheet) => calls.sheets.push(sheet) }) },
    '@/lib/useSafetyActions': {
      useSafetyActions: () => ({
        report: (params) => calls.reports.push(params),
        confirmBlock: (user, onBlocked) => calls.blocks.push([user, onBlocked]),
      }),
    },
    '@/lib/downNow': {
      ...downLib,
      setDown: async (me, on) => {
        calls.setDown.push([me, on]);
        if (state.setDownFails) throw state.setDownFails;
        state.mine = on ? iso(Date.now() + 3 * HOUR) : null;
        return state.mine;
      },
      downNotAvailable: (error) => error?.notAvailable === true,
      downTimeLeftLong: () => '2h 59m left',
      downTimeLeft: () => '3h left',
      listenForDown: (me) => { calls.listen.push(['down', me]); return () => calls.stops.push('down'); },
    },
    '@/lib/plans': {
      ...plansLib,
      placeLine: (place) => ((place ?? '').trim() ? `📍 ${place.trim()}` : null),
      planWhenLine: (startsAt) => (startsAt ? 'Today at 9:00 PM · in 1h' : 'Any time'),
      joinedLine: (item) => `${item.joins.map((join) => join.person.display_name).join(' and ')} ${item.joins.length === 1 ? 'is' : 'are'} in`,
      deletePlan: async (me, id) => { calls.deletes.push([me, id]); },
      reportPlan: async (me, item, reason) => { calls.reportPlan.push([me, item, reason]); },
      listenForPlans: (me) => { calls.listen.push(['plans', me]); return () => calls.stops.push('plans'); },
    },
    '@/lib/pullUp': {
      ...pullUpLib,
      pickedNames: (names) => (names.length <= 1 ? names[0] ?? '' : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names[0]} and ${names.length - 1} more`),
      pullUpPeople: (item) => ({ going: item.invitees.filter((one) => one.answer === 'going' && one.person), hiddenGoing: 0 }),
      cancelPullUp: async (me, id) => { calls.cancels.push([me, id]); },
      reportPullUp: async (me, item, reason) => { calls.reportPullUp.push([me, item, reason]); },
      listenForPullUps: (me) => { calls.listen.push(['pullUps', me]); return () => calls.stops.push('pullUps'); },
    },
    '@/lib/todaysPlans': todays,
    '@/lib/errors': { friendlyError: (error) => error?.message || String(error) },
  };
  return { shared, calls, state, memory, todays };
}

// Every Text on the screen, as words.
function words(tree) {
  const textOf = (node) => (typeof node === 'string' ? node : node.children?.map(textOf).join('') || '');
  return tree.root.findAllByType('Text').map(textOf);
}
const pressable = (tree, label) => tree.root.findAllByType('Pressable').find((node) => node.props.accessibilityLabel === label);
const pills = (tree) => tree.root.findAllByType('PillButton');
const pill = (tree, title) => pills(tree).find((node) => node.props.title === title);

async function render(element) {
  const renderer = require('react-test-renderer');
  let tree;
  await act(async () => { tree = renderer.create(element); });
  await flush();
  return tree;
}

module.exports = { ME, person, plan, invite, plansWorld, flush, plain, words, pressable, pills, pill, render, host, HOUR, iso };
