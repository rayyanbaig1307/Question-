const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, renderScreen, act, textOf, button, unmount, host, readSource } = require('./harness.cjs');

// The Plans board 📋 on the screens: the board (src/app/(app)/plans/index.tsx), posting a plan (plans/new.tsx), one
// plan (plans/[id].tsx), the real Home button, friends-list row, web map button, card and "I'm in" button
// (src/components/Plans.tsx), and the other ways in (the friend map's 📋, My friends, the web map, Settings). Before
// the server has it, none of it shows. The rules themselves are on the server (tests/database/plans.test.mjs) and in
// src/lib/plans.ts (tests/unit/plans-client.test.mjs).

const ALICE = 'alice'; // the person logged in (tests/frontend/harness.cjs)
const person = (id) => ({ id, username: id, display_name: id.toUpperCase(), avatar_path: null });
const plain = (value) => JSON.parse(JSON.stringify(value));
const pad = (n) => String(n).padStart(2, '0');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const iso = (ms) => new Date(ms).toISOString();

// The real time and people helpers from src/lib/plans.ts (and the Pull up ones it shares). Everything that talks to
// the server is a stand-in below.
const realPullUp = loadScreen('src/lib/pullUp.ts', {
  'expo-crypto': { randomUUID: () => 'uuid' },
  './drop': { localDay: (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` },
  './errors': { isClearRefusal: () => true },
  './notifications': { onNotificationArrived: () => () => {} },
  './safety': { reportContent: async () => {} },
  './supabase': { supabase: {} },
}).exports;
const real = loadScreen('src/lib/plans.ts', {
  'expo-crypto': { randomUUID: () => 'uuid' },
  './errors': { isClearRefusal: () => true },
  './notifications': { onNotificationArrived: () => () => {} },
  './pullUp': realPullUp,
  './safety': { reportContent: async () => {} },
  './supabase': { supabase: {} },
}).exports;
const HELPERS = [
  'PLAN_NOTE_MAX', 'PLANS_OPEN_MAX', 'PLANS_PER_DAY', 'PLAN_PUSHES_PER_DAY', 'PLAN_HOURS', 'PLAN_MIN_LEAD_MINUTES',
  'PLAN_GONE', 'PLANS_FULL', 'PLAN_TIME_WORDS', 'PLAN_COLUMNS', 'PICK_STEP_MINUTES', 'isIn', 'planPeople', 'joinedLine',
  'sortPlans', 'planTimeChoices', 'planStartsAt', 'planTimeProblem', 'planTimeLine', 'planGoneLine', 'serverHasNoPlans',
  'maybePosted', 'clockTime', 'defaultPick', 'stepPick', 'whenLabel', 'startsIn', 'startOfLocalDay', 'pickDaysAhead',
];

const SHOWN = { available: true, checked: true, list: [], mine: [], friends: [], fresh: 0, deleting: [] };
const HIDDEN = { available: false, checked: true, list: [], mine: [], friends: [], fresh: 0, deleting: [] };

// A stand-in for src/lib/plans.ts: what usePlans answers (`set` changes it, and every screen using it draws again),
// and what was asked.
function plansLib(initial = {}, extra = {}) {
  const calls = { use: [], listen: [], stops: 0, refresh: [], find: [], seen: [], post: [], join: [], remove: [], report: [] };
  let view = { ...SHOWN, ...initial };
  const listeners = new Set();
  const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
  const lib = {
    calls,
    ...Object.fromEntries(HELPERS.map((name) => [name, real[name]])),
    set(next) { view = { ...view, ...next }; listeners.forEach((listener) => listener()); },
    usePlans: (me, load = true) => {
      calls.use.push([me, load]);
      return React.useSyncExternalStore(subscribe, () => view);
    },
    listenForPlans: (me) => { calls.listen.push(me); return () => { calls.stops += 1; }; },
    refreshPlans: async (me, force) => { calls.refresh.push([me, force]); return true; },
    findPlan: async (me, id) => { calls.find.push([me, id]); return true; },
    plansChanged() {},
    markPlansSeen: (me) => { calls.seen.push(me); },
    postPlan: async (me, plan) => { calls.post.push([me, plain({ ...plan, startsAt: plan.startsAt && plan.startsAt.toISOString() })]); return iso(Date.now() + 24 * HOUR); },
    joinPlan: async (me, id, joining, profile) => { calls.join.push([me, id, joining, profile?.id ?? null]); return joining; },
    deletePlan: async (me, id) => { calls.remove.push([me, id]); },
    reportPlan: async (me, plan, reason) => { calls.report.push([me, plan.id, reason]); },
    newPlanId: () => 'qa-plan',
    ...extra,
  };
  return lib;
}

// A plan as the server sends it. `startsIn` null: no set time (it disappears 24 hours after it was posted).
function planRow({ id = 'p1', poster = 'sam', note = '🏋️ Gym at 6', startsIn = null, postedAgo = 10 * MINUTE, joins = [], joined } = {}) {
  const created = Date.now() - postedAgo;
  const starts = startsIn === null ? null : Date.now() + startsIn;
  return {
    id, user_id: poster, note,
    starts_at: starts === null ? null : iso(starts),
    expires_at: iso(starts ?? created + 24 * HOUR),
    created_at: iso(created),
    joined_count: joined ?? joins.length,
    poster: person(poster), joins,
  };
}
const joinOf = (id) => ({ id: `j-${id}`, user_id: id, created_at: iso(Date.now()), person: person(id) });

async function renderElement(element) {
  let tree;
  await renderer.act(async () => { tree = renderer.create(element); });
  return tree;
}
const routesRecorder = (routes, extra = {}) => ({
  push: (...args) => routes.push(['push', ...args]),
  replace: (...args) => routes.push(['replace', ...args]),
  back: () => routes.push(['back']),
  dismissTo: (...args) => routes.push(['dismissTo', ...args]),
  ...extra,
});
const focusEffect = (callback) => React.useEffect(callback, [callback]);
// The names of a node's styles (from the screen's own StyleSheet), so a test can tell "with the ring" from "without".
const stylesOf = (node, styles) => [node.props.style].flat(Infinity).filter(Boolean)
  .map((style) => Object.keys(styles).find((name) => styles[name] === style) ?? '?');

// The real src/components/Plans.tsx with these stand-ins.
function realComponents(lib, { routes = [], toasts = [], extra = {} } = {}) {
  return loadScreen('src/components/Plans.tsx', {
    'expo-router': { router: routesRecorder(routes) },
    '@/components/Overlays': { useOverlays: () => ({ showToast: (message) => toasts.push(message), showOptions() {} }) },
    '@/lib/plans': lib,
    ...extra,
  });
}

// ---------------------------------------------------------------------------
// Before the server has it
// ---------------------------------------------------------------------------

test('before the server has Plans, nothing shows: no Home 📋, no friends (and web map) row', async () => {
  const { exports } = realComponents(plansLib(HIDDEN));
  for (const element of [
    React.createElement(exports.PlansHomeButton, { visible: true }),
    React.createElement(exports.PlansRow),
  ]) {
    const tree = await renderElement(element);
    assert.equal(tree.toJSON(), null);
    await unmount(tree);
  }
  // Not known yet (no answer so far): nothing either.
  const waiting = realComponents(plansLib({ available: false, checked: false })).exports;
  const tree = await renderElement(React.createElement(waiting.PlansHomeButton, { visible: true }));
  assert.equal(tree.toJSON(), null);
  await unmount(tree);
});

// ---------------------------------------------------------------------------
// The 📋 at the top left of Home
// ---------------------------------------------------------------------------

test('the Home 📋: loads once the app has finished opening and Home is on screen, retries every 30 seconds until the server answers, then every minute', async () => {
  let done = false;
  const startListeners = new Set();
  const startup = { useStartupDone: () => React.useSyncExternalStore((l) => { startListeners.add(l); return () => startListeners.delete(l); }, () => done) };
  const lib = plansLib({ available: false, checked: false });
  const screen = realComponents(lib, { extra: { '@/lib/startup': startup } });
  const tree = await renderElement(React.createElement(screen.exports.PlansHomeButton, { visible: true }));
  try {
    assert.ok(lib.calls.use.every(([, load]) => load === false), 'waits for the app to finish opening');
    assert.equal(screen.calls.intervals.size, 0);
    await act(async () => { done = true; startListeners.forEach((listener) => listener()); });
    assert.deepEqual(lib.calls.use.at(-1), [ALICE, true], 'loads now (and when you come back to the app or a Plans notification arrives)');
    // No answer yet: every 30 seconds it asks again.
    assert.deepEqual([...screen.calls.intervalMs.values()], [30_000]);
    await act(() => [...screen.calls.intervals.values()][0]());
    assert.deepEqual(lib.calls.refresh, [[ALICE, undefined]]);
    // The server answered: the button shows, and it loads again every minute while Home stays on screen – so a
    // friend's plan that came without a notification still puts the dot on.
    await act(() => lib.set({ ...SHOWN }));
    assert.ok(textOf(tree.toJSON()).includes('📋'));
    assert.deepEqual([...screen.calls.intervalMs.values()], [60_000]);
    await act(() => [...screen.calls.intervals.values()][0]());
    assert.deepEqual(lib.calls.refresh, [[ALICE, undefined], [ALICE, undefined]]);
    await act(() => lib.set({ fresh: 1 }));
    assert.equal(tree.root.findAll((node) => node.type === 'View' && node.props.style === screen.getBinding('styles').dot).length, 1);
    // Home goes off screen: it stops loading, and nothing asks again.
    await renderer.act(async () => tree.update(React.createElement(screen.exports.PlansHomeButton, { visible: false })));
    assert.deepEqual(lib.calls.use.at(-1), [ALICE, false]);
    assert.equal(screen.calls.intervals.size, 0);
    // Back on Home: every minute again.
    await renderer.act(async () => tree.update(React.createElement(screen.exports.PlansHomeButton, { visible: true })));
    assert.deepEqual([...screen.calls.intervalMs.values()], [60_000]);
    // A server without Plans: nothing more is asked.
    await act(() => lib.set({ ...HIDDEN }));
    assert.equal(screen.calls.intervals.size, 0);
  } finally { await unmount(tree); }
});

test('the Home 📋: a ring and a dot only when friends posted plans you haven\'t seen; a tap opens the board', async () => {
  const routes = [];
  const lib = plansLib();
  const screen = realComponents(lib, { routes });
  const styles = screen.getBinding('styles');
  const tree = await renderElement(React.createElement(screen.exports.PlansHomeButton, { visible: true }));
  try {
    const dots = () => tree.root.findAll((node) => node.type === 'View' && node.props.style === styles.dot).length;
    const pressable = () => tree.root.findByType('Pressable');
    assert.equal(dots(), 0);
    assert.equal(pressable().props.accessibilityLabel, 'Plans board');
    assert.deepEqual(stylesOf(pressable(), styles), ['homeButton']);
    await act(() => lib.set({ fresh: 2 }));
    assert.equal(dots(), 1);
    assert.equal(pressable().props.accessibilityLabel, 'Plans board, 2 new from friends');
    assert.deepEqual(stylesOf(pressable(), styles), ['homeButton', 'homeButtonNew']);
    await act(() => pressable().props.onPress());
    assert.deepEqual(routes, [['push', '/plans']]);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// The board
// ---------------------------------------------------------------------------

function boardScreen(lib, { components, shared = [] } = {}) {
  const routes = [];
  const screen = loadScreen('src/app/(app)/plans/index.tsx', {
    'expo-router': { router: routesRecorder(routes), useFocusEffect: focusEffect },
    // Invite friends opens the share sheet straight away (your username + the App Store link).
    '@/lib/invite': { inviteFriends: async (username) => { shared.push(username); } },
    '@/lib/plans': lib,
    ...(components ? { '@/components/Plans': components } : {}),
  });
  return { screen, routes };
}

test('the board: your plans, then friends\' plans in the order given (with a time first, the soonest first), the post card and the footnote', async () => {
  const mine = planRow({ id: 'mine', poster: ALICE, startsIn: 2 * HOUR });
  const soon = planRow({ id: 'soon', startsIn: 30 * MINUTE });
  const later = planRow({ id: 'later', poster: 'bob', startsIn: 3 * HOUR });
  const any = planRow({ id: 'any', poster: 'cara' });
  const lib = plansLib({ list: [mine, soon, later, any], mine: [mine], friends: real.sortPlans([any, later, soon]) });
  const { screen, routes } = boardScreen(lib);
  const tree = await renderScreen(screen);
  try {
    // The same name as everywhere else (the row, Home's 📋 and the map's 📋).
    assert.equal(tree.root.findByType('ScreenHeader').props.title, 'Plans board 📋');
    assert.deepEqual(tree.root.findAllByType('PlanCard').map((card) => card.props.plan.id), ['mine', 'soon', 'later', 'any']);
    assert.ok(tree.root.findAllByType('PlanCard').every((card) => card.props.me === ALICE));
    const text = textOf(tree.toJSON());
    assert.ok(text.indexOf('Your plans') < text.indexOf("Friends' plans"));
    for (const part of ["What's the plan?", "Gym at 6? Anyone down for food? Post it and see who's in.", 'Post',
      'Only your friends see plans. Each one disappears when its time has passed, or after 24 hours.']) assert.ok(text.includes(part), part);
    // The card at the top opens the post screen.
    const prompt = tree.root.findAll((node) => node.type === 'Pressable' && textOf(node).includes("What's the plan?"))[0];
    await act(() => prompt.props.onPress());
    assert.deepEqual(routes, [['push', '/plans/new']]);
    assert.deepEqual(screen.calls.alerts, []);
    // Pull down: loads again (forced).
    await act(() => tree.root.findByType('ScrollView').props.refreshControl.props.onRefresh());
    assert.deepEqual(lib.calls.refresh.at(-1), [ALICE, true]);
  } finally { await unmount(tree); }
});

test('the board: live while open, and friends\' plans count as seen when you open it and when you leave', async () => {
  const lib = plansLib();
  const { screen } = boardScreen(lib);
  const tree = await renderScreen(screen);
  assert.deepEqual(lib.calls.listen, [ALICE]);
  assert.deepEqual(lib.calls.seen, [ALICE]);
  assert.ok(lib.calls.use.some(([, load]) => load === true), 'loads while open');
  await unmount(tree);
  assert.equal(lib.calls.stops, 1);
  assert.deepEqual(lib.calls.seen, [ALICE, ALICE]);
});

test('the board: no plans at all, only yours, and 3 of yours up (the card says so, and a tap explains)', async () => {
  const shared = [];
  let { screen, routes } = boardScreen(plansLib(), { shared });
  let tree = await renderScreen(screen);
  assert.equal(tree.root.findByType('EmptyState').props.title, 'No plans right now');
  // A way on for someone with few or no friends: invite some, so they see your plans.
  assert.equal(tree.root.findByType('EmptyState').props.message, 'Post one, or invite friends so they see your plans!');
  const invite = button(tree, 'Invite friends');
  assert.equal(invite.props.variant, 'secondary');
  await act(() => invite.props.onPress());
  // The share sheet opens straight away with your username – no page in between.
  assert.deepEqual(shared, ['alice']);
  assert.deepEqual(routes, []);
  assert.ok(!textOf(tree.toJSON()).includes("Friends' plans"));
  await unmount(tree);

  const mine = planRow({ id: 'mine', poster: ALICE });
  ({ screen } = boardScreen(plansLib({ list: [mine], mine: [mine] })));
  tree = await renderScreen(screen);
  assert.equal(tree.root.findAllByType('EmptyState').length, 0);
  // You already posted one, so it doesn't tell you to post.
  assert.ok(textOf(tree.toJSON()).includes('Nothing from your friends yet – their plans show up here.'));
  await unmount(tree);

  const three = ['a', 'b', 'c'].map((id) => planRow({ id, poster: ALICE }));
  const full = boardScreen(plansLib({ list: three, mine: three }));
  tree = await renderScreen(full.screen);
  try {
    // It says how: open one to delete it (the plan's own screen has a Delete plan button).
    assert.ok(textOf(tree.toJSON()).includes('You have 3 plans up – open one to delete it.'));
    const prompt = tree.root.findAll((node) => node.type === 'Pressable' && textOf(node).includes("What's the plan?"))[0];
    await act(() => prompt.props.onPress());
    assert.deepEqual(full.screen.calls.alerts, [['You have 3 plans up', 'Delete one first, or wait until one is over.']]);
    assert.deepEqual(full.routes, []);
  } finally { await unmount(tree); }
});

test('the board: a spinner while it loads; "Couldn\'t load plans" with Try again when there\'s no answer; "Plans aren\'t here yet" on an older server', async () => {
  const slow = plansLib({ available: false, checked: false }, { refreshPlans: () => new Promise(() => {}) });
  let tree = await renderScreen(boardScreen(slow).screen);
  assert.equal(tree.root.findAllByType('ActivityIndicator').length, 1);
  await unmount(tree);

  const offline = plansLib({ available: false, checked: false }, {
    refreshPlans: async (me, force) => { offline.calls.refresh.push([me, force]); return false; },
  });
  tree = await renderScreen(boardScreen(offline).screen);
  try {
    await act(async () => {});
    assert.equal(tree.root.findByType('EmptyState').props.title, "Couldn't load plans");
    assert.equal(tree.root.findByType('EmptyState').props.message, 'Check your connection and try again.');
    const asked = offline.calls.refresh.length;
    await act(() => button(tree, 'Try again').props.onPress());
    await act(async () => {});
    assert.equal(offline.calls.refresh.length, asked + 1);
  } finally { await unmount(tree); }

  tree = await renderScreen(boardScreen(plansLib(HIDDEN)).screen);
  assert.equal(tree.root.findByType('EmptyState').props.title, "Plans aren't here yet");
  assert.equal(tree.root.findByType('EmptyState').props.message, 'Check back soon!');
  await unmount(tree);
});

// ---------------------------------------------------------------------------
// The card and the "I'm in" button
// ---------------------------------------------------------------------------

test('a friend\'s plan on the board: who, when, the plan, who\'s in; "🙌 I\'m in" and back out; tapping the top opens it', async () => {
  const routes = [];
  const toasts = [];
  const lib = plansLib();
  const components = realComponents(lib, { routes, toasts });
  const { exports, calls } = components;
  const plan = planRow({ startsIn: 2 * HOUR + 5 * MINUTE, joins: [joinOf('bob')], joined: 3 });
  let tree = await renderElement(React.createElement(exports.PlanCard, { plan, me: ALICE }));
  try {
    const text = textOf(tree.toJSON());
    for (const part of ['SAM', '🏋️ Gym at 6', 'BOB and 2 more are in']) assert.ok(text.includes(part), part);
    assert.match(text, /⏰ (Today|Tomorrow) at .* · in 2h/);
    // The time line may take two lines, so "· in 2h" is never cut off on a small phone (320 points wide).
    const when = tree.root.findAll((node) => node.type === 'Text' && /^⏰ /.test(textOf(node)))[0];
    assert.equal(when.props.numberOfLines, 2);
    // One tap area opens it, and the button is outside it, so a screen reader can reach each one.
    const openers = tree.root.findAll((node) => node.type === 'Pressable' && node.props.accessibilityRole === 'button');
    assert.equal(openers.length, 1);
    assert.equal(openers[0].findAllByType('Button').length, 0, 'no button inside the tap area');
    assert.match(openers[0].props.accessibilityLabel, /^SAM: 🏋️ Gym at 6, ⏰ .*, BOB and 2 more are in$/);
    await act(() => openers[0].props.onPress());
    assert.deepEqual(routes, [['push', '/plans/p1']]);
    // A little picture for each name you can see.
    assert.deepEqual(tree.root.findAllByType('Avatar').map((avatar) => avatar.props.size), [44, 24]);

    // Like Add / ✓ Friends: the thing to do is filled in (the gradient), so it looks like a button on the card.
    const join = button(tree, "🙌 I'm in");
    assert.equal(join.props.variant, 'primary');
    assert.equal(join.props.small, true);
    await act(() => join.props.onPress());
    assert.deepEqual(lib.calls.join, [[ALICE, 'p1', true, ALICE]]);
    assert.deepEqual(toasts, ["🙌 You're in! SAM will see it."]);
    assert.deepEqual(calls.alerts, []);
  } finally { await unmount(tree); }

  // Already in: "✓ You're in", and tapping it takes it back.
  tree = await renderElement(React.createElement(exports.PlanCard, { plan: planRow({ joins: [joinOf(ALICE)] }), me: ALICE }));
  try {
    assert.ok(textOf(tree.toJSON()).includes("You're in"));
    // Quiet, but still a pill on the card (outlined, like a poll option).
    const out = button(tree, "✓ You're in");
    assert.equal(out.props.variant, 'secondary');
    assert.ok([out.props.style].flat(Infinity).includes(components.getBinding('styles').joinedButton));
    await act(() => out.props.onPress());
    assert.deepEqual(lib.calls.join.at(-1), [ALICE, 'p1', false, ALICE]);
    assert.deepEqual(toasts.at(-1), "👋 You're out of this plan.");
  } finally { await unmount(tree); }
});

test('"I\'m in": a "no" says "Could not join the plan" (or "leave") with the reason; a quick double tap counts once', async () => {
  const failing = plansLib({}, { joinPlan: async () => { throw new Error('This plan is over or was deleted.'); } });
  let screen = realComponents(failing);
  let tree = await renderElement(React.createElement(screen.exports.PlanCard, { plan: planRow(), me: ALICE }));
  await act(() => button(tree, "🙌 I'm in").props.onPress());
  assert.deepEqual(screen.calls.alerts, [['Could not join the plan', 'This plan is over or was deleted.']]);
  await unmount(tree);
  // Taking it back: "Could not leave the plan".
  tree = await renderElement(React.createElement(screen.exports.PlanCard, { plan: planRow({ joins: [joinOf(ALICE)] }), me: ALICE }));
  await act(() => button(tree, "✓ You're in").props.onPress());
  assert.deepEqual(screen.calls.alerts.at(-1), ['Could not leave the plan', 'This plan is over or was deleted.']);
  await unmount(tree);
  // Too many changes in a few minutes: the server's own words.
  const tooMany = plansLib({}, { joinPlan: async () => { throw new Error(real.PLAN_SLOW_DOWN); } });
  screen = realComponents(tooMany);
  tree = await renderElement(React.createElement(screen.exports.PlanCard, { plan: planRow(), me: ALICE }));
  await act(() => button(tree, "🙌 I'm in").props.onPress());
  assert.deepEqual(screen.calls.alerts, [['Could not join the plan', 'Slow down – try again in a few minutes.']]);
  await unmount(tree);

  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const slow = plansLib({}, { joinPlan: async (...args) => { slow.calls.join.push(args.slice(0, 3)); await gate; return true; } });
  screen = realComponents(slow);
  tree = await renderElement(React.createElement(screen.exports.PlanCard, { plan: planRow(), me: ALICE }));
  try {
    let first;
    await act(() => { first = button(tree, "🙌 I'm in").props.onPress(); });
    // While it's on its way, the button waits (and a second tap does nothing).
    assert.equal(button(tree, "🙌 I'm in").props.loading, true);
    assert.equal(button(tree, "🙌 I'm in").props.disabled, true);
    await act(() => button(tree, "🙌 I'm in").props.onPress());
    await act(async () => { release(); await first; });
    assert.deepEqual(slow.calls.join, [[ALICE, 'p1', true]]);
  } finally { await unmount(tree); }
});

test('your own plan on the board: "Your plan", an accent border, who\'s in, and no "I\'m in" button', async () => {
  const { exports, getBinding } = realComponents(plansLib());
  const styles = getBinding('styles');
  let tree = await renderElement(React.createElement(exports.PlanCard, { plan: planRow({ poster: ALICE }), me: ALICE }));
  try {
    const text = textOf(tree.toJSON());
    assert.ok(text.includes('Your plan'));
    assert.ok(text.includes("Nobody's in yet"));
    assert.ok(text.includes('🙌 Any time · posted 10m ago'));
    assert.equal(tree.root.findAllByType('Button').length, 0);
    assert.deepEqual(stylesOf(tree.root.findAllByType('View')[0], styles), ['card', 'cardMine']);
  } finally { await unmount(tree); }
  const people = ['bob', 'cara', 'dan', 'eve'].map(joinOf);
  tree = await renderElement(React.createElement(exports.PlanCard, { plan: planRow({ poster: ALICE, joins: people }), me: ALICE }));
  assert.ok(textOf(tree.toJSON()).includes('BOB and 3 more are in'));
  assert.equal(tree.root.findAllByType('Avatar').filter((avatar) => avatar.props.size === 24).length, 3, 'at most 3 little pictures');
  await unmount(tree);
  // A friend's plan you can't see any names on: just the count.
  tree = await renderElement(React.createElement(exports.PlanCard, { plan: planRow({ joined: 2 }), me: ALICE }));
  assert.ok(textOf(tree.toJSON()).includes('2 people are in'));
  await unmount(tree);
});

test('the friends-list (and web map) row: how many plans friends have up (or an idea), and a tap opens the board', async () => {
  const routes = [];
  const lib = plansLib({ friends: [planRow(), planRow({ id: 'p2' })] });
  const { exports } = realComponents(lib, { routes });
  let tree = await renderElement(React.createElement(exports.PlansRow));
  try {
    const text = textOf(tree.toJSON());
    // The big 📋 on the left is enough: the title has no second one.
    assert.ok(text.includes('Plans board'));
    assert.ok(!text.includes('Plans board 📋'));
    assert.ok(text.includes('2 plans from friends right now'));
    await act(() => tree.root.findByType('Pressable').props.onPress());
    assert.deepEqual(routes, [['push', '/plans']]);
    assert.ok(lib.calls.use.some(([, load]) => load === true), 'it loads');
  } finally { await unmount(tree); }
  await act(() => lib.set({ friends: [planRow()] }));
  tree = await renderElement(React.createElement(exports.PlansRow));
  assert.ok(textOf(tree.toJSON()).includes('1 plan from friends right now'));
  await unmount(tree);
  await act(() => lib.set({ friends: [] }));
  tree = await renderElement(React.createElement(exports.PlansRow));
  assert.ok(textOf(tree.toJSON()).includes('Post a plan, like “gym at 6” or “anyone down for food?”'));
  await unmount(tree);
  // The web map uses this same row now (no separate button).
  assert.equal(exports.PlansBoardButton, undefined);
});

// ---------------------------------------------------------------------------
// One plan's own screen
// ---------------------------------------------------------------------------

function detailScreen(lib, { canGoBack = true } = {}) {
  const routes = [];
  const sheets = [];
  const toasts = [];
  const safety = [];
  const overlays = { useOverlays: () => ({ showToast: (message) => toasts.push(message), showOptions: (request) => sheets.push(request) }) };
  const router = routesRecorder(routes, { canGoBack: () => canGoBack });
  const components = loadScreen('src/components/Plans.tsx', { 'expo-router': { router }, '@/components/Overlays': overlays, '@/lib/plans': lib });
  const screen = loadScreen('src/app/(app)/plans/[id].tsx', {
    'expo-router': { router, useLocalSearchParams: () => ({ id: 'p1' }), useFocusEffect: focusEffect },
    '@/components/Overlays': overlays,
    '@/components/Plans': components.exports,
    '@/components/ScreenHeader': { ScreenHeader: host('ScreenHeader'), RoundIconButton: host('RoundIconButton') },
    '@/lib/plans': lib,
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ report: (params) => safety.push(['report', params.user.id, params.contentType, params.send]), confirmBlock: (user) => safety.push(['block', user.id]) }) },
  });
  return { screen, components, routes, sheets, toasts, safety };
}

test('a friend\'s plan: the plan, when, when it disappears, "I\'m in", and only the names of your friends', async () => {
  // Bob (Alice's friend) and two others are in.
  const plan = planRow({ startsIn: 40 * MINUTE, joins: [joinOf('bob')], joined: 3 });
  const lib = plansLib({ list: [plan], friends: [plan] });
  const { screen, components, toasts } = detailScreen(lib);
  const tree = await renderScreen(screen);
  try {
    const text = textOf(tree.toJSON());
    for (const part of ["SAM's plan", '🏋️ Gym at 6', "Who's in (3)", 'BOB', '+ 2 more',
      'You only see the names of people who are your friends.']) assert.ok(text.includes(part), part);
    assert.match(text, /⏰ (Today|Tomorrow) at .* · in 40m/);
    assert.ok(text.includes('⌛ Disappears when it starts'));
    assert.deepEqual(lib.calls.listen, [ALICE], 'live while open');
    // The screen's main button: big and full width.
    assert.equal(button(tree, "🙌 I'm in").props.small, false);
    assert.ok([button(tree, "🙌 I'm in").props.style].flat(Infinity).includes(components.getBinding('styles').bigButton));
    // Screen readers hear "2 more people", not the 👤 emoji's name.
    const more = tree.root.findAll((node) => node.type === 'View' && node.props.accessible === true && /more/.test(node.props.accessibilityLabel ?? ''));
    assert.deepEqual(more.map((node) => node.props.accessibilityLabel), ['2 more people']);
    await act(() => button(tree, "🙌 I'm in").props.onPress());
    assert.deepEqual(lib.calls.join, [[ALICE, 'p1', true, ALICE]]);
    assert.deepEqual(toasts, ["🙌 You're in! SAM will see it."]);
    assert.deepEqual(components.calls.alerts, []);
    // Tapping a name opens their profile.
    const bob = tree.root.findAll((node) => node.type === 'Pressable' && node.props.accessibilityLabel === 'BOB')[0];
    await act(() => bob.props.onPress());
  } finally { await unmount(tree); }
  assert.equal(lib.calls.stops, 1);
});

test('a plan nobody is in yet: "Nobody\'s in yet" (yours) or "be the first!" (a friend\'s); you are "You" and not a link', async () => {
  let tree = await renderScreen(detailScreen(plansLib({ list: [planRow()] })).screen);
  assert.ok(textOf(tree.toJSON()).includes("Who's in (0)"));
  assert.ok(textOf(tree.toJSON()).includes("Nobody's in yet – be the first!"));
  // No names are hidden, so there's nothing to explain.
  assert.ok(!textOf(tree.toJSON()).includes('You only see the names'));
  await unmount(tree);
  tree = await renderScreen(detailScreen(plansLib({ list: [planRow({ poster: ALICE })] })).screen);
  assert.ok(textOf(tree.toJSON()).includes("Nobody's in yet."));
  assert.ok(!textOf(tree.toJSON()).includes('You only see the names'), 'only for friends');
  assert.ok(!textOf(tree.toJSON()).includes('be the first'));
  await unmount(tree);
  tree = await renderScreen(detailScreen(plansLib({ list: [planRow({ joins: [joinOf(ALICE)] })] })).screen);
  const me = tree.root.findAll((node) => node.type === 'Pressable' && node.props.accessibilityLabel === 'You')[0];
  assert.equal(me.props.disabled, true);
  assert.ok(button(tree, "✓ You're in"));
  await unmount(tree);
});

test('your own plan: everyone who is in, no "I\'m in" button; ⋯ → Delete plan asks first, then it\'s gone', async () => {
  const plan = planRow({ poster: ALICE, startsIn: HOUR, joins: [joinOf('bob'), joinOf('cara')] });
  const lib = plansLib({ list: [plan], mine: [plan] });
  const { screen, routes, sheets, toasts } = detailScreen(lib);
  const tree = await renderScreen(screen);
  try {
    const text = textOf(tree.toJSON());
    for (const part of ['Your plan', "Who's in (2)", 'BOB', 'CARA']) assert.ok(text.includes(part), part);
    assert.ok(!text.includes('more'), 'the poster sees everyone');
    // No "I'm in" on your own plan – a quiet "Delete plan" right under the card instead (also in ⋯).
    assert.deepEqual(tree.root.findAllByType('Button').map((node) => [node.props.title, node.props.variant, node.props.icon]), [['Delete plan', 'plain', 'trash-outline']]);
    await act(() => button(tree, 'Delete plan').props.onPress());
    assert.equal(screen.calls.alerts.at(-1)[0], 'Delete this plan?');
    assert.deepEqual(lib.calls.remove, [], 'nothing until you say so');

    await act(() => tree.root.findByType('ScreenHeader').props.right.props.onPress());
    assert.deepEqual(plain(sheets.map((sheet) => [sheet.title, sheet.options.map((o) => o.label)])), [['Your plan', ['🗑️ Delete plan']]]);
    assert.equal(sheets[0].options[0].destructive, true);
    await act(() => sheets[0].options[0].onPress());
    const [title, message, buttons] = screen.calls.alerts.at(-1);
    assert.equal(title, 'Delete this plan?');
    assert.equal(message, 'It disappears for everyone straight away.');
    assert.deepEqual(plain(buttons.map((b) => b.text)), ['Keep it', 'Delete']);
    assert.deepEqual(lib.calls.remove, [], 'nothing until you say so');
    await act(() => buttons[1].onPress());
    assert.deepEqual(lib.calls.remove, [[ALICE, 'p1']]);
    assert.deepEqual(toasts, ['🗑️ Plan deleted']);
    assert.deepEqual(routes, [['back']]);
  } finally { await unmount(tree); }

  // A "no": it says so and stays.
  const failing = plansLib({ list: [plan], mine: [plan] }, { deletePlan: async () => { throw new Error('Your login has changed - please try again'); } });
  const second = detailScreen(failing);
  const again = await renderScreen(second.screen);
  try {
    await act(() => again.root.findByType('ScreenHeader').props.right.props.onPress());
    await act(() => second.sheets[0].options[0].onPress());
    await act(() => second.screen.calls.alerts.at(-1)[2][1].onPress());
    assert.deepEqual(second.screen.calls.alerts.at(-1), ['Could not delete it', 'Your login has changed - please try again']);
    assert.deepEqual(second.routes, []);
  } finally { await unmount(again); }
});

test('deleting from its own screen: the plan stays on screen until it goes back (no "This plan is over" flash)', async () => {
  const plan = planRow({ poster: ALICE });
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const lib = plansLib({ list: [plan], mine: [plan] }, {
    // Like the real one: out of the list at once, then gone for good when the server says yes.
    deletePlan: async (me, id) => {
      lib.calls.remove.push([me, id]);
      lib.set({ list: [], mine: [], deleting: [plan] });
      await gate;
      lib.set({ list: [], mine: [], deleting: [] });
    },
  });
  const { screen, routes, sheets, toasts } = detailScreen(lib);
  const tree = await renderScreen(screen);
  try {
    await act(() => tree.root.findByType('ScreenHeader').props.right.props.onPress());
    await act(() => sheets[0].options[0].onPress());
    let pending;
    await act(() => { pending = screen.calls.alerts.at(-1)[2][1].onPress(); });
    const showing = () => textOf(tree.toJSON()).includes('🏋️ Gym at 6') && tree.root.findAllByType('EmptyState').length === 0
      && tree.root.findAllByType('ActivityIndicator').length === 0;
    assert.ok(showing(), 'still shown while deleting');
    // The ⋯ does nothing while it goes.
    await act(() => tree.root.findByType('ScreenHeader').props.right.props.onPress());
    assert.equal(sheets.length, 1);
    await act(async () => { release(); await pending; });
    assert.ok(showing(), 'still shown while it goes back');
    assert.deepEqual(toasts, ['🗑️ Plan deleted']);
    assert.deepEqual(routes, [['back']]);
    assert.deepEqual(lib.calls.refresh, [], 'it never looked for it as if it were gone');
    assert.deepEqual(lib.calls.find, [], 'it never looked for it as if it were gone');
  } finally { await unmount(tree); }
});

test('someone else\'s plan: ⋯ has See profile, Report (with a copy of the plan) and Block', async () => {
  const lib = plansLib({ list: [planRow()] });
  const { screen, routes, sheets, safety } = detailScreen(lib);
  const tree = await renderScreen(screen);
  try {
    await act(() => tree.root.findByType('ScreenHeader').props.right.props.onPress());
    assert.equal(sheets[0].title, '@sam');
    assert.deepEqual(plain(sheets[0].options.map((o) => o.label)), ['See profile', 'Report', 'Block']);
    for (const choice of sheets[0].options) await act(() => choice.onPress());
    assert.deepEqual(routes, [['push', '/profile/sam']]);
    assert.deepEqual(safety.map((entry) => entry.slice(0, 3)), [['report', 'sam', 'user'], ['block', 'sam']]);
    // The report goes through the plan's own report (the server keeps a copy of the plan and its time).
    await act(() => safety[0][3]('spam'));
    assert.deepEqual(lib.calls.report, [[ALICE, 'p1', 'spam']]);
  } finally { await unmount(tree); }
});

test('a plan that is gone: it asks the server once (for that plan by its id), then says it is over (or, with no signal, offers Try again)', async () => {
  const lib = plansLib();
  const gone = detailScreen(lib);
  let tree = await renderScreen(gone.screen);
  try {
    await act(async () => {});
    // By its id, so a long list of friends' plans can't leave it out (src/lib/plans.ts, findPlan).
    assert.deepEqual(lib.calls.find, [[ALICE, 'p1']]);
    assert.deepEqual(lib.calls.refresh, []);
    assert.equal(tree.root.findByType('EmptyState').props.title, 'This plan is over');
    assert.equal(tree.root.findByType('EmptyState').props.message, 'Its time has passed, or it was deleted.');
    // Never a dead end (it's often a notification tapped a bit late): back to the board, never a second one on top.
    await act(() => button(tree, 'See other plans').props.onPress());
    assert.deepEqual(gone.routes, [['dismissTo', '/plans']]);
  } finally { await unmount(tree); }

  const offline = plansLib({}, { findPlan: async (me, id) => { offline.calls.find.push([me, id]); return false; } });
  tree = await renderScreen(detailScreen(offline).screen);
  try {
    await act(async () => {});
    assert.equal(tree.root.findByType('EmptyState').props.title, "Couldn't load this plan");
    await act(() => button(tree, 'Try again').props.onPress());
    await act(async () => {});
    assert.equal(offline.calls.find.length, 2);
  } finally { await unmount(tree); }

  tree = await renderScreen(detailScreen(plansLib(HIDDEN)).screen);
  assert.equal(tree.root.findByType('EmptyState').props.title, "Plans aren't here yet");
  await unmount(tree);
});

// ---------------------------------------------------------------------------
// Posting a plan
// ---------------------------------------------------------------------------

function newScreen({ lib = plansLib(), clean, haptics } = {}) {
  const routes = [];
  const overrides = {
    'expo-router': { router: routesRecorder(routes) },
    '@/components/IconButton': { IconButton: host('IconButton') },
    '@/lib/plans': lib,
  };
  if (clean) overrides['@/lib/cleanWords'] = { checkClean: clean };
  if (haptics) {
    overrides['expo-haptics'] = {
      selectionAsync: async () => { haptics.push('selection'); }, notificationAsync: async () => { haptics.push('notification'); },
      impactAsync: async () => {}, NotificationFeedbackType: { Success: 'success' }, ImpactFeedbackStyle: { Light: 'light' },
    };
  }
  const screen = loadScreen('src/app/(app)/plans/new.tsx', overrides);
  return { screen, routes, lib };
}
const field = (tree) => tree.root.findByType('TextField');
const chip = (tree, text) => tree.root.findAll((node) => node.type === 'Pressable' && textOf(node) === text)[0];
const post = (tree) => button(tree, 'Post plan');
const iconButton = (tree, label) => tree.root.findAllByType('IconButton').find((node) => node.props.label === label);
// The post screen's own clock (the screen reads `new Date()`): set to `at` (ms), so a test can move it on.
function setClock(screen, at) {
  screen.getBinding(`(() => {
    if (!globalThis.qaRealDate) {
      const Real = Date;
      globalThis.qaRealDate = Real;
      globalThis.Date = class extends Real {
        constructor(...args) { if (args.length) super(...args); else super(globalThis.qaNow ?? Real.now()); }
        static now() { return globalThis.qaNow ?? Real.now(); }
      };
    }
    globalThis.qaNow = ${at};
  })()`);
}
const noonToday = () => { const d = new Date(); d.setHours(12, 0, 0, 0); return d.getTime(); };

test('posting: the text box, the ideas (never over words you typed), "No time" picked, and Post waits for words', async () => {
  const { screen } = newScreen();
  const tree = await renderScreen(screen);
  try {
    assert.equal(tree.root.findByType('ScreenHeader').props.title, 'New plan 📋');
    assert.equal(field(tree).props.label, "What's the plan?");
    assert.equal(field(tree).props.placeholder, 'Gym at 6? Anyone down for food?');
    assert.equal(field(tree).props.maxLength, 100);
    const text = textOf(tree.toJSON());
    assert.ok(text.includes('Only your friends see it.'));
    assert.ok(text.includes('No set time – it disappears in 24 hours.'));
    assert.equal(chip(tree, 'No time').props.accessibilityState.selected, true);
    assert.equal(post(tree).props.icon, 'add-circle');
    assert.equal(post(tree).props.disabled, true, 'nothing written yet');
    // Pressed anyway: it says why, and posts nothing.
    await act(() => post(tree).props.onPress());
    assert.deepEqual(screen.calls.alerts, [['Plan not posted', 'Write what the plan is.']]);

    await act(() => chip(tree, '🍕 Food').props.onPress());
    assert.equal(field(tree).props.value, '🍕 Food');
    assert.equal(post(tree).props.disabled, false);
    await act(() => chip(tree, '☕ Coffee').props.onPress());
    assert.equal(field(tree).props.value, '☕ Coffee');
    await act(() => field(tree).props.onChangeText('Gym at 6'));
    await act(() => chip(tree, '🎮 Games').props.onPress());
    assert.equal(field(tree).props.value, 'Gym at 6');
    for (const idea of ['🏋️ Gym', '🍕 Food', '☕ Coffee', '🎮 Games', '🎬 Movie', '🛍️ Shopping']) assert.ok(chip(tree, idea), idea);
  } finally { await unmount(tree); }
});

test('posting: once you type your own words the ideas fade (a tap would do nothing); clearing the box brings them back', async () => {
  const { screen } = newScreen();
  const styles = screen.getBinding('styles');
  const tree = await renderScreen(screen);
  const faded = (idea) => [chip(tree, idea).props.style].flat(Infinity).includes(styles.off);
  try {
    // An idea: the others still work, and screen readers hear which one is in the box.
    await act(() => chip(tree, '🍕 Food').props.onPress());
    assert.deepEqual(plain(chip(tree, '🍕 Food').props.accessibilityState), { selected: true, disabled: false });
    assert.deepEqual(plain(chip(tree, '☕ Coffee').props.accessibilityState), { selected: false, disabled: false });
    assert.equal(faded('☕ Coffee'), false);
    // Your own words: every idea fades and can't be tapped.
    await act(() => field(tree).props.onChangeText('Gym at 6'));
    for (const idea of ['🏋️ Gym', '🍕 Food', '☕ Coffee']) {
      assert.equal(chip(tree, idea).props.disabled, true, idea);
      assert.deepEqual(plain(chip(tree, idea).props.accessibilityState), { selected: false, disabled: true }, idea);
      assert.equal(faded(idea), true, idea);
    }
    assert.deepEqual(plain(styles.off), { opacity: 0.4 });
    // Empty again: they're back.
    await act(() => field(tree).props.onChangeText(''));
    assert.equal(chip(tree, '🏋️ Gym').props.disabled, false);
    assert.equal(faded('🏋️ Gym'), false);
  } finally { await unmount(tree); }
});

test('posting: the plan box grows to about 3 lines (Return closes the keyboard) and counts letters from 80 on', async () => {
  const { screen } = newScreen();
  const styles = screen.getBinding('styles');
  const tree = await renderScreen(screen);
  try {
    assert.equal(field(tree).props.multiline, true);
    assert.equal(field(tree).props.submitBehavior, 'blurAndSubmit');
    assert.equal(field(tree).props.style, styles.noteInput);
    assert.deepEqual(plain(styles.noteInput), { minHeight: 52, maxHeight: 100, paddingTop: 14 });
    await act(() => field(tree).props.onChangeText('x'.repeat(79)));
    assert.equal(field(tree).props.hint, null);
    await act(() => field(tree).props.onChangeText('x'.repeat(85)));
    assert.equal(field(tree).props.hint, '85/100');
  } finally { await unmount(tree); }
});

test('posting: "Pick a time" is one "Time" control for screen readers, −/+ keep going when held, and Today/Tomorrow buzz', async () => {
  const haptics = [];
  const { screen } = newScreen({ haptics });
  const tree = await renderScreen(screen);
  try {
    await act(() => field(tree).props.onChangeText('Gym'));
    await act(() => chip(tree, 'Pick a time').props.onPress());
    const time = tree.root.findAll((node) => node.type === 'View' && node.props.accessibilityRole === 'adjustable')[0];
    assert.ok(time, 'one adjustable control');
    assert.equal(time.props.accessible, true);
    assert.equal(time.props.accessibilityLabel, 'Time');
    assert.deepEqual(plain(time.props.accessibilityActions), [{ name: 'increment' }, { name: 'decrement' }]);
    const value = () => tree.root.findAll((node) => node.type === 'View' && node.props.accessibilityRole === 'adjustable')[0].props.accessibilityValue.text;
    const first = value();
    assert.match(first, /\d/);
    // Swipe up: 15 minutes later, and the new time is what they hear. Swipe down: back again.
    await act(() => time.props.onAccessibilityAction({ nativeEvent: { actionName: 'increment' } }));
    const later = value();
    assert.notEqual(later, first);
    await act(() => tree.root.findAll((node) => node.type === 'View' && node.props.accessibilityRole === 'adjustable')[0].props.onAccessibilityAction({ nativeEvent: { actionName: 'decrement' } }));
    assert.equal(value(), first);
    // Holding − or + keeps stepping (IconButton's `repeat` – the next test has the timing).
    assert.equal(iconButton(tree, '15 minutes earlier').props.repeat, true);
    assert.equal(iconButton(tree, '15 minutes later').props.repeat, true);
    // Today and Tomorrow buzz like every other chip.
    haptics.length = 0;
    await act(() => chip(tree, 'Tomorrow').props.onPress());
    await act(() => chip(tree, 'Today').props.onPress());
    assert.deepEqual(haptics, ['selection', 'selection']);
  } finally { await unmount(tree); }
});

test('IconButton `repeat`: holding it presses again every 120 ms with the newest onPress, and stops when you let go, when it can\'t be pressed and when it goes away', async () => {
  const screen = loadScreen('src/components/IconButton.tsx', { '@/components/Bouncy': { Bouncy: host('Bouncy') } });
  const presses = [];
  const make = (props) => React.createElement(screen.exports.IconButton, { icon: 'add', label: 'Later', repeat: true, onPress: () => presses.push(props.which), ...props });
  const tree = await renderElement(make({ which: 'a' }));
  const bouncy = () => tree.root.findByType('Bouncy');
  const tick = () => act(async () => { for (const step of screen.calls.intervals.values()) step(); });
  try {
    // A normal tap is one press.
    await act(() => bouncy().props.onPress());
    assert.deepEqual(presses, ['a']);
    // Held: one press straight away, then one every 120 ms…
    await act(() => bouncy().props.onLongPress());
    assert.deepEqual(presses, ['a', 'a']);
    assert.deepEqual([...screen.calls.intervalMs.values()], [120]);
    await tick();
    assert.deepEqual(presses, ['a', 'a', 'a']);
    // …each with the newest onPress (so it steps on from the time on screen now).
    await renderer.act(async () => tree.update(make({ which: 'b' })));
    await tick();
    assert.deepEqual(presses, ['a', 'a', 'a', 'b']);
    // Let go: it stops.
    await act(() => bouncy().props.onPressOut());
    assert.equal(screen.calls.intervals.size, 0);
    // Can't be pressed any more while held (a lost answer locks the time): it stops.
    await act(() => bouncy().props.onLongPress());
    assert.equal(screen.calls.intervals.size, 1);
    await renderer.act(async () => tree.update(make({ which: 'b', disabled: true })));
    assert.equal(screen.calls.intervals.size, 0);
    presses.length = 0;
    await act(() => bouncy().props.onLongPress?.());
    assert.deepEqual(presses, []);
    // Goes off screen while held: it stops.
    await renderer.act(async () => tree.update(make({ which: 'c' })));
    await act(() => bouncy().props.onLongPress());
    assert.equal(screen.calls.intervals.size, 1);
  } finally { await unmount(tree); }
  assert.equal(screen.calls.intervals.size, 0);
  // Without `repeat` (every other round button): no long press at all, as before.
  const once = await renderElement(React.createElement(screen.exports.IconButton, { icon: 'send', label: 'Send', onPress() {} }));
  assert.equal(once.root.findByType('Bouncy').props.onLongPress, undefined);
  assert.equal(once.root.findByType('Bouncy').props.onPressOut, undefined);
  await unmount(once);
});

test('posting: Post sends the words with no time, says so, and opens the plan', async () => {
  const { screen, routes, lib } = newScreen();
  const tree = await renderScreen(screen);
  try {
    await act(() => chip(tree, '🍕 Food').props.onPress());
    await act(() => post(tree).props.onPress());
    assert.deepEqual(lib.calls.post, [[ALICE, { id: 'qa-plan', note: '🍕 Food', startsAt: null }]]);
    assert.deepEqual(screen.calls.toasts, [['📋 Plan posted! Your friends can see it.']]);
    assert.deepEqual(routes, [['replace', '/plans/qa-plan']]);
  } finally { await unmount(tree); }
});

test('posting: "In 1 hour" says when it disappears and sends that time', async () => {
  const { screen, lib } = newScreen();
  const tree = await renderScreen(screen);
  try {
    await act(() => field(tree).props.onChangeText('Gym at 6'));
    await act(() => chip(tree, 'In 1 hour').props.onPress());
    assert.match(textOf(tree.toJSON()), /(Today|Tomorrow) at .* – it disappears then\./);
    const before = Date.now();
    await act(() => post(tree).props.onPress());
    const after = Date.now();
    const at = Date.parse(lib.calls.post[0][1].startsAt);
    assert.ok(at >= before + HOUR && at <= after + HOUR, 'one hour from now');
  } finally { await unmount(tree); }
});

test('posting: "Pick a time" steps 15 minutes; too soon or more than 24 hours away says so in red and Post waits', async () => {
  const { screen } = newScreen();
  const styles = screen.getBinding('styles');
  const tree = await renderScreen(screen);
  try {
    await act(() => field(tree).props.onChangeText('Gym'));
    await act(() => chip(tree, 'Pick a time').props.onPress());
    const clock = () => textOf(tree.root.findAll((node) => node.type === 'Text' && node.props.style === styles.clock)[0]);
    const first = clock();
    await act(() => iconButton(tree, '15 minutes later').props.onPress());
    assert.notEqual(clock(), first);
    await act(() => iconButton(tree, '15 minutes earlier').props.onPress());
    assert.equal(clock(), first);
    const red = () => tree.root.findAll((node) => node.type === 'Text' && Array.isArray(node.props.style) && node.props.style.includes(styles.problem)).map(textOf);

    // Back on "Today" until it's too soon (12:00 AM today always is).
    await act(() => chip(tree, 'Today').props.onPress());
    for (let n = 0; n < 96 && red().length === 0; n++) await act(() => iconButton(tree, '15 minutes earlier').props.onPress());
    assert.deepEqual(red(), ['That time is too soon or has passed – pick a later one.']);
    assert.equal(post(tree).props.disabled, true);

    // "Tomorrow" at a later time than now is more than 24 hours away (not possible in the last quarter hour of the day).
    const now = new Date();
    if (now.getHours() * 60 + now.getMinutes() < 23 * 60 + 44) {
      await act(() => chip(tree, 'Tomorrow').props.onPress());
      for (let n = 0; n < 96 && !red().includes('Pick a time in the next 24 hours.'); n++) {
        await act(() => iconButton(tree, '15 minutes later').props.onPress());
      }
      assert.deepEqual(red(), ['Pick a time in the next 24 hours.']);
      assert.equal(post(tree).props.disabled, true);
    }
    // Back to "No time": fine again.
    await act(() => chip(tree, 'No time').props.onPress());
    assert.deepEqual(red(), []);
    assert.equal(post(tree).props.disabled, false);
  } finally { await unmount(tree); }
});

test('posting: a slur or a "no" says "Plan not posted" with the reason, and the same id is used for every try', async () => {
  const lib = plansLib({}, {
    postPlan: async (me, plan) => { lib.calls.post.push(plan.id); throw new Error("You've posted a lot of plans today – try again tomorrow."); },
  });
  const { screen, routes } = newScreen({ lib, clean: (text) => (text.includes('slur') ? "That word isn't allowed on Peekaboo." : null) });
  const tree = await renderScreen(screen);
  try {
    await act(() => field(tree).props.onChangeText('a slur here'));
    await act(() => post(tree).props.onPress());
    assert.deepEqual(screen.calls.alerts, [['Plan not posted', "That word isn't allowed on Peekaboo."]]);
    assert.deepEqual(lib.calls.post, []);
    await act(() => field(tree).props.onChangeText('Food?'));
    await act(() => post(tree).props.onPress());
    await act(() => post(tree).props.onPress());
    assert.deepEqual(screen.calls.alerts.at(-1), ['Plan not posted', "You've posted a lot of plans today – try again tomorrow."]);
    assert.deepEqual(lib.calls.post, ['qa-plan', 'qa-plan']);
    assert.deepEqual(routes, []);
    // A clear "no" leaves everything changeable.
    assert.equal(field(tree).props.editable, true);
  } finally { await unmount(tree); }
});

test('posting: after a lost answer nothing can be changed until a try gets a clear answer, so a retry posts the same plan', async () => {
  const tries = [];
  const answers = [
    () => { throw Object.assign(new Error("Can't reach the internet – check your connection."), { maybePosted: true }); },
    () => iso(Date.now() + 24 * HOUR),
  ];
  const lib = plansLib({}, { postPlan: async (me, plan) => { tries.push(plain(plan)); return answers[tries.length - 1](); } });
  const { screen, routes } = newScreen({ lib });
  const tree = await renderScreen(screen);
  try {
    await act(() => chip(tree, '🍕 Food').props.onPress());
    await act(() => post(tree).props.onPress());
    // It may have gone through, so the alert never says "not posted" (someone who believed it might post it again).
    assert.deepEqual(screen.calls.alerts.at(-1), ['Not sure it went through 📶', "Your signal dropped. Tap Post plan again to check – it won't be posted twice."]);
    const line = "📶 Not sure it went through – tap Post plan to check. It won't post twice.";
    assert.ok(textOf(tree.toJSON()).includes(line));
    // Locked (and faded): the words, the ideas and the time.
    const styles = screen.getBinding('styles');
    const locked = tree.root.findAll((node) => node.type === 'View' && [node.props.style].flat(Infinity).includes(styles.locked));
    assert.equal(locked.length, 2);
    // Nothing in them reacts to a tap either.
    assert.deepEqual(locked.map((node) => node.props.pointerEvents), ['none', 'none']);
    assert.equal(field(tree).props.editable, false);
    assert.equal(chip(tree, '☕ Coffee').props.disabled, true);
    assert.equal(chip(tree, 'In 1 hour').props.disabled, true);
    await act(() => chip(tree, '☕ Coffee').props.onPress());
    assert.equal(field(tree).props.value, '🍕 Food');
    await act(() => post(tree).props.onPress());
    assert.deepEqual(tries[1], tries[0], 'exactly the same plan');
    assert.deepEqual(routes, [['replace', '/plans/qa-plan']]);
  } finally { await unmount(tree); }
});

test('posting: after a lost answer with "Pick a time", the day and the −/+ buttons are locked too, so a retry sends the same time', async () => {
  const tries = [];
  const answers = [
    () => { throw Object.assign(new Error("Can't reach the internet – check your connection."), { maybePosted: true }); },
    () => iso(Date.now() + 24 * HOUR),
  ];
  const lib = plansLib({}, { postPlan: async (me, plan) => { tries.push(plain({ ...plan, startsAt: plan.startsAt && plan.startsAt.toISOString() })); return answers[tries.length - 1](); } });
  const { screen } = newScreen({ lib });
  const styles = screen.getBinding('styles');
  const tree = await renderScreen(screen);
  try {
    await act(() => field(tree).props.onChangeText('Gym'));
    await act(() => chip(tree, 'Pick a time').props.onPress());
    const clock = () => textOf(tree.root.findAll((node) => node.type === 'Text' && node.props.style === styles.clock)[0]);
    await act(() => post(tree).props.onPress());
    assert.equal(tries.length, 1);
    const first = clock();
    // Locked, and screen readers are told so.
    for (const label of ['15 minutes earlier', '15 minutes later']) {
      assert.equal(iconButton(tree, label).props.disabled, true, label);
      await act(() => iconButton(tree, label).props.onPress());
    }
    for (const day of ['Today', 'Tomorrow']) assert.equal(chip(tree, day).props.disabled, true, day);
    assert.equal(clock(), first);
    await act(() => post(tree).props.onPress());
    assert.deepEqual(tries[1], tries[0], 'exactly the same time');
  } finally { await unmount(tree); }
});

test('posting: after a lost answer the time can become too soon – Post still asks the server, and a clear "no" unlocks it with the reason', async () => {
  const tries = [];
  const answers = [
    () => { throw Object.assign(new Error("Can't reach the internet – check your connection."), { maybePosted: true }); },
    () => { throw new Error('That time is too soon or has passed – pick a later one.'); },
  ];
  const lib = plansLib({}, { postPlan: async (me, plan) => { tries.push(plain({ ...plan, startsAt: plan.startsAt && plan.startsAt.toISOString() })); return answers[tries.length - 1](); } });
  const { screen } = newScreen({ lib });
  const styles = screen.getBinding('styles');
  const start = noonToday();
  setClock(screen, start);
  const tree = await renderScreen(screen);
  try {
    const red = () => tree.root.findAll((node) => node.type === 'Text' && Array.isArray(node.props.style) && node.props.style.includes(styles.problem)).map(textOf);
    await act(() => field(tree).props.onChangeText('Gym'));
    await act(() => chip(tree, 'Pick a time').props.onPress());
    await act(() => chip(tree, 'Today').props.onPress());
    // Step to the first time that is fine at 12:00 PM (12:15 PM): back until it's too soon, then on until it's fine.
    // (Where the picker starts depends on the real time of day, so the steps go both ways.)
    for (let n = 0; n < 192 && red().length === 0; n++) await act(() => iconButton(tree, '15 minutes earlier').props.onPress());
    for (let n = 0; n < 192 && (red().length > 0 || post(tree).props.disabled); n++) await act(() => iconButton(tree, '15 minutes later').props.onPress());
    assert.deepEqual(red(), []);
    await act(() => post(tree).props.onPress());
    assert.equal(tries.length, 1);
    // An hour later (the screen draws again by itself) that time has passed. Post still works: only the server can
    // say whether the first try was saved.
    setClock(screen, start + HOUR);
    await act(() => [...screen.calls.intervals.values()].forEach((tick) => tick()));
    assert.deepEqual(red(), ['That time is too soon or has passed – pick a later one.']);
    assert.equal(post(tree).props.disabled, false);
    await act(() => post(tree).props.onPress());
    assert.equal(tries.length, 2);
    assert.deepEqual(tries[1], tries[0]);
    // It wasn't saved: the server says why, and the time can be changed again (and Post waits for a good one).
    assert.deepEqual(screen.calls.alerts.at(-1), ['Plan not posted', 'That time is too soon or has passed – pick a later one.']);
    assert.equal(iconButton(tree, '15 minutes later').props.disabled, false);
    assert.equal(field(tree).props.editable, true);
    assert.equal(post(tree).props.disabled, true);
  } finally { await unmount(tree); }
});

// "Pick a time" opened at 11:40 PM starts on Tomorrow 1:00 AM. Posted at 12:02 AM it must still be that 1:00 AM (now
// "today", in about an hour) – not 1:00 AM the next night, which would be refused as more than 24 hours away.
test('posting: a "Pick a time" made before midnight still posts that time after midnight (Today/Tomorrow follow the real day)', async () => {
  // The real helpers in sandboxes of their own, so their clock can be set too.
  const pullUpCopy = loadScreen('src/lib/pullUp.ts', {
    'expo-crypto': { randomUUID: () => 'uuid' },
    './drop': { localDay: (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` },
    './errors': { isClearRefusal: () => true },
    './notifications': { onNotificationArrived: () => () => {} },
    './safety': { reportContent: async () => {} },
    './supabase': { supabase: {} },
  });
  const plansCopy = loadScreen('src/lib/plans.ts', {
    'expo-crypto': { randomUUID: () => 'uuid' },
    './errors': { isClearRefusal: () => true },
    './notifications': { onNotificationArrived: () => () => {} },
    './pullUp': pullUpCopy.exports,
    './safety': { reportContent: async () => {} },
    './supabase': { supabase: {} },
  });
  const lib = plansLib({}, Object.fromEntries(HELPERS.map((name) => [name, plansCopy.exports[name]])));
  const { screen } = newScreen({ lib });
  const styles = screen.getBinding('styles');
  const clockAt = (at) => [screen, pullUpCopy, plansCopy].forEach((context) => setClock(context, at));
  const day = new Date();
  clockAt(new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 40).getTime());
  const tree = await renderScreen(screen);
  const red = () => tree.root.findAll((node) => node.type === 'Text' && Array.isArray(node.props.style) && node.props.style.includes(styles.problem)).map(textOf);
  try {
    await act(() => field(tree).props.onChangeText('Late snack'));
    await act(() => chip(tree, 'Pick a time').props.onPress());
    assert.equal(chip(tree, 'Tomorrow').props.accessibilityState.selected, true);
    assert.match(textOf(tree.toJSON()), /Tomorrow at .* – it disappears then\./);
    const oneAm = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1, 1, 0).getTime();
    // 22 minutes later it's the next day (the screen draws again by itself).
    clockAt(oneAm - 58 * MINUTE);
    await act(() => [...screen.calls.intervals.values()].forEach((tick) => tick()));
    assert.deepEqual(red(), []);
    assert.equal(chip(tree, 'Today').props.accessibilityState.selected, true, 'it is today now');
    assert.match(textOf(tree.toJSON()), /Today at .* – it disappears then\./);
    assert.equal(post(tree).props.disabled, false);
    await act(() => post(tree).props.onPress());
    assert.equal(lib.calls.post[0][1].startsAt, iso(oneAm), 'the 1:00 AM that was picked, about an hour away');
  } finally { await unmount(tree); }
});

test('posting: the screen draws again by itself every 30 seconds, so "Today at … – it disappears then" follows the clock', async () => {
  const { screen, lib } = newScreen();
  const start = noonToday();
  setClock(screen, start);
  const tree = await renderScreen(screen);
  try {
    await act(() => field(tree).props.onChangeText('Gym'));
    await act(() => chip(tree, 'In 30 min').props.onPress());
    const helper = (at) => `${real.whenLabel(new Date(at), new Date(start))} – it disappears then.`;
    assert.ok(textOf(tree.toJSON()).includes(helper(start + 30 * MINUTE)));
    assert.deepEqual([...screen.calls.intervalMs.values()], [30_000]);
    // 20 minutes later, with nothing tapped:
    setClock(screen, start + 20 * MINUTE);
    await act(() => [...screen.calls.intervals.values()][0]());
    assert.ok(textOf(tree.toJSON()).includes(helper(start + 50 * MINUTE)), textOf(tree.toJSON()));
    await act(() => post(tree).props.onPress());
    assert.equal(lib.calls.post[0][1].startsAt, iso(start + 50 * MINUTE));
  } finally { await unmount(tree); }
});

test('posting: with 3 plans up already it says so and Post waits; an older server says Plans aren\'t here yet', async () => {
  const three = ['a', 'b', 'c'].map((id) => planRow({ id, poster: ALICE }));
  let { screen } = newScreen({ lib: plansLib({ list: three, mine: three }) });
  let tree = await renderScreen(screen);
  try {
    await act(() => chip(tree, '🍕 Food').props.onPress());
    assert.ok(textOf(tree.toJSON()).includes('You have 3 plans up already – delete one first.'));
    assert.equal(post(tree).props.disabled, true);
  } finally { await unmount(tree); }
  // The plan this screen is posting doesn't count (a try whose answer got lost may already be up).
  const withThis = [planRow({ id: 'qa-plan', poster: ALICE }), ...three.slice(0, 2)];
  ({ screen } = newScreen({ lib: plansLib({ list: withThis, mine: withThis }) }));
  tree = await renderScreen(screen);
  await act(() => chip(tree, '🍕 Food').props.onPress());
  assert.equal(post(tree).props.disabled, false);
  await unmount(tree);

  ({ screen } = newScreen({ lib: plansLib(HIDDEN) }));
  tree = await renderScreen(screen);
  assert.equal(tree.root.findByType('EmptyState').props.title, "Plans aren't here yet");
  assert.equal(tree.root.findAllByType('TextField').length, 0);
  await unmount(tree);
});

// ---------------------------------------------------------------------------
// The other ways in: the friend map, the web map, My friends, Settings
// ---------------------------------------------------------------------------

const namedTheme = { colors: new Proxy({}, { get: (_target, name) => String(name) }), font: {}, radius: {}, space: {} };
const baseNative = loadScreen('src/lib/time.ts').modules['react-native'];

function mapScreen(lib) {
  const routes = [];
  class MapView extends React.Component {
    fitToCoordinates() {}
    render() { return React.createElement('MapView', this.props, this.props.children); }
  }
  const screen = loadScreen('src/app/(app)/map.tsx', {
    'react-native': { ...baseNative, Linking: { openSettings() {} }, Dimensions: { get: () => ({ width: 375, height: 844 }) } },
    'react-native-maps': { __esModule: true, default: MapView, Marker: host('Marker') },
    'expo-router': { router: routesRecorder(routes), useFocusEffect: focusEffect },
    '@/components/IconButton': { IconButton: host('IconButton') },
    '@/components/SafeEdge': { SafeEdge: host('SafeEdge') },
    '@/lib/auth': { useMe: () => ({ userId: ALICE, profile: { ...person(ALICE), location_sharing: true }, setProfile() {} }) },
    '@/lib/location': { fetchMapLocations: async () => [], setLocationSharing: async () => null },
    '@/lib/supabase': { supabase: { channel() { return { on() { return this; }, subscribe() { return this; } }; }, removeChannel() {} } },
    '@/lib/time': { timeAgo: () => '2m' },
    '@/lib/plans': lib,
    '@/theme': namedTheme,
  });
  return { screen, routes };
}

const mapPlansButton = (tree) => tree.root.findAll((node) => node.type === 'Pressable' && node.props.accessibilityLabel === 'Plans board');

test('the friend map: a 📋 at the top right opens the board; before the server has it, the empty space stays', async () => {
  const { screen, routes } = mapScreen(plansLib());
  let tree = await renderScreen(screen);
  try {
    // The same 📋 as on Home (an icon of a clipboard looked like a battery), round and dark like the close button.
    const [board] = mapPlansButton(tree);
    assert.ok(board);
    assert.equal(board.props.accessibilityRole, 'button');
    const styles = screen.getBinding('styles');
    assert.equal(board.props.style, styles.plansButton);
    assert.equal(styles.plansButton.backgroundColor, 'overlayStrong');
    assert.deepEqual([styles.plansButton.width, styles.plansButton.height], [44, 44]);
    const emoji = board.findByType('Text');
    assert.equal(textOf(emoji), '📋');
    assert.equal(emoji.props.allowFontScaling, false, 'never grows out of its circle');
    await act(() => board.props.onPress());
    assert.deepEqual(routes, [['push', '/plans']]);
    assert.equal(tree.root.findAll((node) => node.type === 'View' && node.props.style === styles.topSpacer).length, 0);
  } finally { await unmount(tree); }

  const hidden = mapScreen(plansLib(HIDDEN));
  tree = await renderScreen(hidden.screen);
  try {
    assert.equal(mapPlansButton(tree).length, 0);
    const styles = hidden.screen.getBinding('styles');
    assert.equal(tree.root.findAll((node) => node.type === 'View' && node.props.style === styles.topSpacer).length, 1);
    // The close button is the only round button, as before.
    assert.deepEqual(tree.root.findAllByType('IconButton').map((node) => node.props.label), ['Close map']);
  } finally { await unmount(tree); }
});

test('the web map and My friends: the Plans row comes right after Pull up\'s', async () => {
  const web = loadScreen('src/app/(app)/map.web.tsx', {
    'expo-router': { router: { push() {}, back() {} }, useFocusEffect: focusEffect },
    '@/components/IconButton': { IconButton: host('IconButton') },
    '@/components/SafeEdge': { SafeEdge: host('SafeEdge') },
    '@/lib/location': { fetchMapLocations: async () => [] },
    '@/lib/time': { timeAgo: () => '2m' },
  });
  const tree = await renderScreen(web);
  try {
    // (The real row hides itself before the server has Plans – see the first test.)
    assert.equal(tree.root.findAllByType('PullUpButton').length, 1);
    assert.equal(tree.root.findAllByType('PlansRow').length, 1);
  } finally { await unmount(tree); }
  assert.match(readSource('src/app/(app)/map.web.tsx'), /<PullUpButton \/>\s*<PlansRow \/>/);
  // My friends has no Plans or Pull up row any more (the owner, 28 Nov: Home's 📋 is the way in).
  assert.doesNotMatch(readSource('src/app/(app)/friends.tsx'), /PlansRow|PullUpButton|DownNowRow/);
});

function settingsScreen(lib, saves) {
  return loadScreen('src/app/(app)/settings.tsx', {
    expo: { reloadAppAsync: async () => {}, requireOptionalNativeModule: () => null },
    'expo-constants': { __esModule: true, default: { expoConfig: { version: '1.0.0' }, executionEnvironment: 'standalone' }, ExecutionEnvironment: { StoreClient: 'storeClient' } },
    'expo-router': { router: { push() {} }, useFocusEffect: focusEffect },
    '@/components/BirthdayForm': { formatBirthday: (value) => value },
    '@/components/Overlays': { useOverlays: () => ({ showToast() {}, showOptions() {} }) },
    '@/lib/auth': { useMe: () => ({ userId: ALICE, profile: { ...person(ALICE), is_private: false, location_sharing: false, hit_ups_from: 'everyone' }, setProfile() {}, signOut: async () => {}, currentUserId: () => ALICE, refreshProfile: async () => person(ALICE) }) },
    '@/lib/birthday': { fetchMyBirthday: async () => null },
    '@/lib/invite': { prefetchInviteCode() {} },
    '@/lib/legal': { contactEmail: () => null }, '@/lib/legalDocs': { LEGAL_DOCS: { terms: '' } },
    '@/lib/location': { setLocationSharing: async () => null },
    '@/lib/notificationPrefs': {
      ALL_ON: {},
      fetchNotificationPrefs: async () => ({ messages: true, friend_requests: true, likes: true, comments: true, drops: true, lives: true, pull_ups: true, plans: true }),
      saveNotificationPrefs: async (...args) => { saves.push(args); },
    },
    '@/lib/notifications': { scheduleDropNotifications: async () => {} },
    '@/lib/profiles': { deleteMyAccount: async () => {}, updateMyProfile: async () => person(ALICE) },
    '@/lib/plus': { usePlus: () => false, useStorePlus: () => false, openManageSubscription: async () => {} },
    '@/lib/plans': lib,
  });
}

test('Settings: "New plans 📋" only once the server has Plans; every switch saves with that in mind', async () => {
  const saves = [];
  const screen = settingsScreen(plansLib(), saves);
  let tree = await renderScreen(screen);
  try {
    await act(async () => {});
    const Row = screen.getBinding('Row');
    const row = tree.root.findAllByType(Row).find((node) => node.props.title === 'New plans 📋');
    assert.ok(row, 'the row is there');
    assert.equal(row.props.subtitle, "Friends' new plans, and who's in on yours");
    assert.equal(row.props.icon, 'clipboard');
    await act(() => row.findByType('Switch').props.onValueChange(false));
    assert.equal(saves.length, 1);
    assert.equal(saves[0][0], ALICE);
    assert.equal(saves[0][1].plans, false);
    assert.equal(saves[0][3], true, 'the server has Plans');
  } finally { await unmount(tree); }

  const savesBefore = [];
  const before = settingsScreen(plansLib(HIDDEN), savesBefore);
  tree = await renderScreen(before);
  try {
    await act(async () => {});
    const Row = before.getBinding('Row');
    assert.equal(tree.root.findAllByType(Row).filter((node) => node.props.title === 'New plans 📋').length, 0);
    const likes = tree.root.findAllByType(Row).find((node) => node.props.title === 'Likes');
    await act(() => likes.findByType('Switch').props.onValueChange(false));
    assert.equal(savesBefore[0][3], false, "a server without Plans isn't sent its setting");
  } finally { await unmount(tree); }
});

test('Home: the 📋 sits at the top, first of the round buttons; and PageHeader shows `left` only without the bell', async () => {
  // (Home's new top, 7 Dec 2026: the 📋 is the first of the round buttons on the right, beside the logo.)
  assert.match(readSource('src/components/home/HomePage.tsx'), /<TabHeader\s+logo\s+right=\{\s*<>\s*(\{\/\*[^*]*\*\/\}\s*)?<PlansHomeButton visible=\{visible\} \/>/);
  const header = loadScreen('src/components/home/PageHeader.tsx', { '@/components/Wordmark': { Wordmark: host('Wordmark') }, '@/theme': { ...namedTheme, pageBackground: 'bg' } });
  let tree = await renderElement(React.createElement(header.exports.PageHeader, { logo: true, left: React.createElement('LeftThing'), right: React.createElement('RightThing') }));
  assert.equal(tree.root.findAllByType('LeftThing').length, 1);
  assert.equal(tree.root.findAllByType('RightThing').length, 1);
  await unmount(tree);
  tree = await renderElement(React.createElement(header.exports.PageHeader, { title: 'Chat', inbox: { count: 0, onPress() {} }, left: React.createElement('LeftThing') }));
  assert.equal(tree.root.findAllByType('LeftThing').length, 0, 'the bell wins');
  assert.equal(tree.root.findAll((node) => node.type === 'Pressable' && node.props.accessibilityLabel === 'Inbox').length, 1);
  await unmount(tree);
});
