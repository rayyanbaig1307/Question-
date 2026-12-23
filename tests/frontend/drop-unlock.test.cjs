const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');
const { React, renderer, loadScreen, act, unmount, host, textOf, liveAccessMock, livesMock } = require('./harness.cjs');

// "Give a peek to get a peek" on Home and on profiles, with the app's real drop rules (src/lib/drop.ts).
// The owner posted his drop, but a friend's older drop still said "Post your Peekaboo drop to see Prab's":
// a drop only opened if you had posted your own drop that SAME day. Now posting your drop opens every drop
// (friends' and everyone's, old ones too) until the next day's drop goes off (drops from your drop's day and
// before: an hour longer, for the clocks going back). The database has the same rule
// (supabase/migrations/20261228000000_drop_unlock.sql, tested in tests/database/drop-unlock.test.mjs).

const DAY_MS = 24 * 60 * 60 * 1000;
const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);

// The real src/lib/drop.ts, with a pretend clock and pretend timers, and a stand-in database that answers
// "which drops have I posted?" with `state.mine`. `reactCompiler`: built the way the app is (babel-preset-expo with
// the React Compiler, which remembers answers inside hooks), not just with its types taken off.
// The days the camera asked "have you posted that day's drop?" for go in `state.askedDays` (when the test gives one).
// `needsAPost`: the old "give a peek to get a peek" rule is switched ON for the test (it is off in the app since
// 3 Dec 2026 – DROPS_NEED_A_POST – but still in the code, so these tests keep it safe to bring back). The tests at the
// end of this file use `needsAPost: false`: the app as it is, where nobody has to post to see.
function loadDrop(state, { reactCompiler = false, needsAPost = true } = {}) {
  const file = path.resolve(__dirname, '../../src/lib/drop.ts');
  const off = 'export const DROPS_NEED_A_POST: boolean = false;';
  const real = fs.readFileSync(file, 'utf8');
  assert.ok(real.includes(off), 'DROPS_NEED_A_POST is off in the app');
  const source = needsAPost ? real.replace(off, 'export const DROPS_NEED_A_POST: boolean = true;') : real;
  const compiled = reactCompiler
    ? require('@babel/core').transformSync(source, {
      presets: [['babel-preset-expo', { 'react-compiler': {} }]],
      filename: file,
      babelrc: false,
      configFile: false,
      caller: { name: 'metro', platform: 'ios', bundler: 'metro', supportsReactCompiler: true },
    }).code
    : ts.transpileModule(source, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
  if (reactCompiler) assert.match(compiled, /_compilerRuntime/, 'the React Compiler really ran on drop.ts');
  class ClockDate extends Date {
    constructor(...args) { if (args.length === 0) super(state.now); else super(...args); }
    static now() { return state.now; }
  }
  const query = {
    select() { return query; },
    eq(column, value) { if (column === 'drop_day') state.askedDays?.push(value); return query; },
    // "Have you posted today's drop?" (a count, no rows): answered with `state.head` (a promise the test settles).
    then(resolve, reject) { return Promise.resolve(state.head ?? { count: 0, error: null }).then(resolve, reject); },
    // `state.hang`: a weak signal – loading your drops again never answers.
    not() { return state.hang ? new Promise(() => {}) : Promise.resolve({ data: state.mine.map((row) => ({ ...row })), error: null }); },
  };
  const supabase = { from: (table) => { assert.equal(table, 'posts'); return query; } };
  const module = { exports: {} };
  vm.runInContext(compiled, vm.createContext({
    module, exports: module.exports, console, Date: ClockDate,
    setTimeout: (callback, ms) => { state.timers.push({ callback, at: state.now + ms }); return state.timers.length; },
    clearTimeout: (id) => { if (state.timers[id - 1]) state.timers[id - 1].cleared = true; },
    setInterval: () => 0, clearInterval: () => {},
    require: (id) => {
      if (id === 'react') return React;
      if (id === './supabase') return { supabase };
      // What the compiled file needs (the React Compiler's memory, Babel's small helpers).
      if (reactCompiler && (id === 'react/compiler-runtime' || id.startsWith('@babel/runtime/'))) return require(id);
      throw new Error(`drop.ts must not import ${id}`);
    },
  }), { filename: 'src/lib/drop.ts' });
  return module.exports;
}

function newState({ mine = [] } = {}) {
  return { now: Date.now(), mine, timers: [] };
}

// Moves the pretend clock on and runs the timers that are due.
async function advance(state, ms) {
  state.now += ms;
  await act(async () => {
    for (const timer of state.timers) {
      if (!timer.cleared && !timer.done && timer.at <= state.now) { timer.done = true; timer.callback(); }
    }
  });
}

function dropPost(id, user, day, extra = {}) {
  return {
    id, user_id: user, drop_day: day, drop_late_seconds: 0, media_path: `${user}/posts/${id}.jpg`, media_type: 'photo',
    poster_path: null, overlay_path: null, blur_path: `${user}/blurs/${id}.jpg`, group_hold: false,
    created_at: '2026-11-20T20:00:00Z', likeCount: 0, commentCount: 0, likedByMe: false, fromEveryone: false,
    author: { id: user, username: user, display_name: user }, ...extra,
  };
}

// ---------------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------------

function loadHome(state, posts, extra = {}, { needsAPost = true } = {}) {
  const toasts = [];
  const loads = { feed: 0 };
  const drop = loadDrop(state, { needsAPost });
  const screen = loadScreen('src/components/home/HomePage.tsx', {
    '@/components/FeedCard': { FeedCard: host('FeedCard') },
    '@/components/Overlays': { useOverlays: () => ({ showToast: (text) => toasts.push(text), showOptions() {} }) },
    '@/lib/drop': drop,
    '@/lib/feed': { fetchDiscover: async () => { loads.feed++; return { posts, next: null }; }, setLiked: async () => {} },
    '@/lib/guess': { countUnguessed: async () => 0 },
    '@/lib/invite': { inviteFriends() {}, prefetchInviteCode() {} },
    '@/lib/liveAccess': liveAccessMock(false),
    '@/lib/lives': livesMock(),
    '@/lib/notifications': { onNotificationArrived: () => () => {} },
    '@/lib/peeks': { noteDropSeen() {} },
    '@/lib/media': { useMediaUrls: (paths) => Object.fromEntries(paths.map((p) => [p, `https://example.invalid/${p}`])) },
    '@/lib/posts': { onPostEdited: () => () => {}, deletePost: async () => {} },
    '@/lib/stories': { fetchStoryRings: async () => ({ mine: null, friends: [] }) },
    '@/lib/storyRings': { setStoryRings() {}, storyRingsTicket: () => 1 },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ report() {}, confirmBlock() {} }) },
    '@/theme': { colors: {}, font: {}, space: {}, pageBackground: {} },
    './HomeTabBar': { useTabBarSpace: () => 0 },
    './PageHeader': { PageHeader: host('PageHeader') },
    './StoryRow': { StoryRow: host('StoryRow') },
    ...extra,
  });
  return { screen, toasts, drop, loads };
}

async function renderHome(setup) {
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(setup.screen.exports.HomePage, { visible: true, onCamera() {} })); });
  await act(async () => {});
  return tree;
}

// Each card's lock ('drop' = the 🙈 "Give a peek to get a peek" card, 'group' = waiting on your group, null = open)
// and the picture it was given (a locked drop only ever gets its blurry preview).
const cards = (tree) => Object.fromEntries(tree.root.findAllByType('FeedCard').map((card) => [card.props.post.id, { lock: card.props.lock, url: card.props.url }]));
const pullToRefresh = (tree) => act(async () => { await tree.root.findByType('FlatList').props.refreshControl.props.onRefresh(); });

test('the owner\'s bug: after posting your drop, a friend\'s OLDER drop opens too (not just ones from the same day)', async () => {
  const state = newState();
  const today = utcDay(state.now);
  const posts = [
    dropPost('prab-today', 'prab', today),
    dropPost('prab-old', 'prab', utcDay(state.now - 4 * DAY_MS)),
    dropPost('stranger-old', 'stranger', utcDay(state.now - 8 * DAY_MS), { fromEveryone: true }),
    { ...dropPost('normal', 'prab', null), drop_day: null },
  ];
  const setup = loadHome(state, posts);
  const tree = await renderHome(setup);
  try {
    // No drop of your own yet: every drop is the 🙈 card with only its blurry preview; normal posts are open.
    let shown = cards(tree);
    for (const id of ['prab-today', 'prab-old', 'stranger-old']) {
      assert.equal(shown[id].lock, 'drop', id);
      assert.match(shown[id].url, /\/blurs\//, id);
    }
    assert.equal(shown.normal.lock, null);
    assert.deepEqual(setup.toasts, []);

    // You post today's drop (the database now has it) and come back to Home.
    state.mine = [{ drop_day: utcDay(state.now), drop_offset_minutes: 0 }];
    await pullToRefresh(tree);
    shown = cards(tree);
    for (const id of ['prab-today', 'prab-old', 'stranger-old']) {
      assert.equal(shown[id].lock, null, `${id} should be open`);
      assert.match(shown[id].url, /\/posts\//, id);
    }
    assert.deepEqual(setup.toasts, ['🔓 All drops unlocked!']);
  } finally { await unmount(tree); }
});

test('when the next drop goes off, the new day\'s drops lock on screen by themselves, older ones an hour later; same-day drops stay open', async () => {
  const state = newState();
  const yesterday = utcDay(state.now - DAY_MS);
  // Your drop from yesterday, posted in UTC: open until today's drop goes off.
  state.mine = [{ drop_day: yesterday, drop_offset_minutes: 0 }];
  const setup = loadHome(state, [
    dropPost('prab-yesterday', 'prab', yesterday),
    dropPost('prab-old', 'prab', utcDay(state.now - 6 * DAY_MS)),
    // A friend a few time zones ahead already posted the NEW day's drop.
    dropPost('ana-new', 'ana', utcDay(state.now)),
  ]);
  const until = setup.drop.nextDropAt(yesterday, 0);
  // (Run the test as if it were an hour before that.)
  state.now = until - 60 * 60 * 1000;
  const tree = await renderHome(setup);
  try {
    assert.deepEqual(Object.values(cards(tree)).map((c) => c.lock), [null, null, null]);
    // A minute before the new drop: still open.
    await advance(state, 59 * 60 * 1000);
    assert.equal(cards(tree)['ana-new'].lock, null);
    // The new drop goes off: the new day's drop locks by itself ("give a peek to get a peek")...
    await advance(state, 61 * 1000);
    assert.equal(cards(tree)['ana-new'].lock, 'drop');
    assert.match(cards(tree)['ana-new'].url, /\/blurs\//);
    // ...older drops get an hour more (so the clocks going back can't lock them before you can post)...
    assert.equal(cards(tree)['prab-old'].lock, null);
    await advance(state, 58 * 60 * 1000);
    assert.equal(cards(tree)['prab-old'].lock, null);
    // ...then they lock too; yesterday's (the day you posted) stays open.
    await advance(state, 2 * 60 * 1000);
    assert.equal(cards(tree)['prab-old'].lock, 'drop');
    assert.equal(cards(tree)['prab-yesterday'].lock, null);
    // You post the new drop: everything opens again, with the happy message.
    state.mine = [...state.mine, { drop_day: utcDay(state.now), drop_offset_minutes: 0 }];
    await pullToRefresh(tree);
    assert.equal(cards(tree)['prab-old'].lock, null);
    assert.equal(cards(tree)['ana-new'].lock, null);
    assert.deepEqual(setup.toasts, ['🔓 All drops unlocked!']);
  } finally { await unmount(tree); }
});

test('a Group Peek drop still waits for the group, even after you posted', async () => {
  const state = newState({ mine: [] });
  state.mine = [{ drop_day: utcDay(state.now), drop_offset_minutes: 0 }];
  const setup = loadHome(state, [dropPost('group-drop', 'prab', utcDay(state.now), { group_hold: true })]);
  const tree = await renderHome(setup);
  try {
    assert.equal(cards(tree)['group-drop'].lock, 'group');
    assert.match(cards(tree)['group-drop'].url, /\/blurs\//);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// Speed: your drop unlocks everything the moment it's saved
// ---------------------------------------------------------------------------

test('your friends\' drops unlock the moment your drop is saved, without waiting for Home to load again', async () => {
  const state = newState();
  const today = utcDay(state.now);
  const setup = loadHome(state, [dropPost('prab-today', 'prab', today), dropPost('prab-old', 'prab', utcDay(state.now - 3 * DAY_MS))]);
  const tree = await renderHome(setup);
  try {
    assert.equal(cards(tree)['prab-today'].lock, 'drop');
    // One bar of signal: loading your drops again never answers.
    state.hang = true;
    // The outbox saved your drop (the server's row says which day it is for).
    await act(async () => { setup.drop.noteMyDropPosted('alice', { drop_day: today, drop_offset_minutes: 0 }); });
    const shown = cards(tree);
    assert.equal(shown['prab-today'].lock, null);
    assert.equal(shown['prab-old'].lock, null);
    assert.match(shown['prab-today'].url, /\/posts\//);
    assert.deepEqual(setup.toasts, ['🔓 All drops unlocked!']);
  } finally { await unmount(tree); }
});

test('someone else\'s saved drop never unlocks yours', async () => {
  const state = newState();
  const today = utcDay(state.now);
  const setup = loadHome(state, [dropPost('prab-today', 'prab', today)]);
  const tree = await renderHome(setup);
  try {
    await act(async () => { setup.drop.noteMyDropPosted('bob', { drop_day: today, drop_offset_minutes: 0 }); });
    assert.equal(cards(tree)['prab-today'].lock, 'drop');
  } finally { await unmount(tree); }
});

test('the camera knows at once that your drop is saved, and a "not posted" answer asked before that never undoes it', async () => {
  const state = newState();
  let answer;
  state.head = new Promise((resolve) => { answer = resolve; });
  const drop = loadDrop(state);
  let seen;
  function Probe() { seen = drop.useDropDone('alice', true); return null; }
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(Probe)); });
  try {
    assert.equal(seen, null, 'still asking');
    await act(async () => { drop.noteMyDropPosted('alice', { drop_day: drop.localDay(), drop_offset_minutes: 0 }); });
    assert.equal(seen, true);
    // The question was asked before the drop was saved: its "not posted" is out of date.
    await act(async () => { answer({ count: 0, error: null }); });
    assert.equal(seen, true);
  } finally { await unmount(tree); }
  // Opening the camera again: the answer is known straight away (no waiting).
  state.head = new Promise(() => {});
  await act(async () => { tree = renderer.create(React.createElement(Probe)); });
  try { assert.equal(seen, true); } finally { await unmount(tree); }
});

// The same camera question, built the way the app is (with the React Compiler). The compiler used to work the day
// out once and keep it, so after midnight – with the app left open – the camera kept yesterday's "drop posted"
// answer; and it read "how many answers are saved" when the answer came back, not when the question was asked
// (the release check on 29 Nov found both).
test('built with the React Compiler: after midnight the camera asks again for the new day\'s drop', async () => {
  const state = newState();
  state.now = new Date(2026, 10, 28, 23, 59, 30).getTime();
  state.askedDays = [];
  state.head = { count: 1, error: null }; // yesterday's drop is posted
  const drop = loadDrop(state, { reactCompiler: true });
  let seen;
  // The camera redraws every second (its drop timer): `tick` stands in for that.
  function Probe() { seen = drop.useDropDone('alice', true); return null; }
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(Probe, { tick: 0 })); });
  try {
    assert.equal(seen, true, 'posted the 28th\'s drop');
    assert.deepEqual(state.askedDays, ['2026-11-28']);
    // Midnight goes by with the camera open. Today's drop isn't posted yet.
    state.now = new Date(2026, 10, 29, 0, 0, 30).getTime();
    state.head = { count: 0, error: null };
    await act(async () => { tree.update(React.createElement(Probe, { tick: 1 })); });
    assert.deepEqual(state.askedDays, ['2026-11-28', '2026-11-29'], 'asked again for the new day');
    assert.equal(seen, false, 'the new day\'s drop is not posted yet');
  } finally { await unmount(tree); }
});

test('built with the React Compiler: a "not posted" answer asked before your drop was saved still never undoes it', async () => {
  const state = newState();
  let answer;
  state.head = new Promise((resolve) => { answer = resolve; });
  const drop = loadDrop(state, { reactCompiler: true });
  let seen;
  function Probe() { seen = drop.useDropDone('alice', true); return null; }
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(Probe)); });
  try {
    assert.equal(seen, null, 'still asking');
    await act(async () => { drop.noteMyDropPosted('alice', { drop_day: drop.localDay(), drop_offset_minutes: 0 }); });
    assert.equal(seen, true);
    await act(async () => { answer({ count: 0, error: null }); });
    assert.equal(seen, true, 'the old "not posted" answer is out of date');
  } finally { await unmount(tree); }
});

// A stand-in for the outbox's "is your drop still on its way?" that the test can change.
function dropSendingSwitch(start) {
  let sending = start;
  const listeners = new Set();
  return {
    set(next) { sending = next; listeners.forEach((listener) => listener()); },
    // (Home also listens for finished comments – nothing finishes here.)
    mock: { onOutboxDone: () => () => {}, useDropSending: () => React.useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, () => sending) },
  };
}

test('back on Home while your drop is still sending, Home waits for it (so it doesn\'t slow the drop down), then loads once', async () => {
  const state = newState();
  const today = utcDay(state.now);
  const sending = dropSendingSwitch(true);
  const setup = loadHome(state, [dropPost('prab-today', 'prab', today)], { '@/lib/outbox': sending.mock });
  const tree = await renderHome(setup);
  try {
    assert.equal(setup.loads.feed, 0, 'nothing loads while the drop is on its way');
    // The outbox saved your drop: the server has it now (a load asked after this trusts the server).
    state.mine = [{ drop_day: today, drop_offset_minutes: 0 }];
    await act(async () => {
      setup.drop.noteMyDropPosted('alice', { drop_day: today, drop_offset_minutes: 0 });
      sending.set(false);
    });
    await act(async () => {});
    assert.equal(setup.loads.feed, 1, 'one load once it is saved');
    assert.equal(cards(tree)['prab-today'].lock, null);
  } finally { await unmount(tree); }
});

test('Home never waits more than 3 seconds for a drop that is still sending', async () => {
  const state = newState();
  const sending = dropSendingSwitch(true);
  const setup = loadHome(state, [dropPost('prab-today', 'prab', utcDay(state.now))], { '@/lib/outbox': sending.mock });
  const tree = await renderHome(setup);
  try {
    assert.equal(setup.loads.feed, 0);
    const timers = setup.screen.calls.timers;
    assert.ok(timers.length >= 1, 'a 3 second limit is set');
    await act(async () => { timers.forEach((timer) => timer()); });
    await act(async () => {});
    assert.equal(setup.loads.feed, 1);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// Profile grids (src/components/PostGrid.tsx) and the drop rule itself
// ---------------------------------------------------------------------------

test('profile grid: your drop opens every old drop on a friend\'s profile (no 🙈 tiles left)', async () => {
  const state = newState();
  const drop = loadDrop(state);
  const posts = [0, 2, 5, 9].map((n) => dropPost(`d${n}`, 'prab', utcDay(state.now - n * DAY_MS)));
  const screen = loadScreen('src/components/PostGrid.tsx', {
    'expo-image': { Image: host('ExpoImage') },
    'expo-router': { router: { push() {} } },
    '@/lib/drop': drop,
    '@/lib/media': { useMediaUrls: (paths) => Object.fromEntries(paths.map((p) => [p, `https://example.invalid/${p}`])) },
  });
  const render = async () => {
    let tree;
    await act(async () => {
      tree = renderer.create(React.createElement(screen.exports.PostGrid, { posts, header: null, refreshing: false, onRefresh() {} }));
    });
    await act(async () => {});
    return tree;
  };
  let tree = await render();
  try {
    assert.equal((textOf(tree.toJSON()).match(/🙈/g) ?? []).length, 4);
  } finally { await unmount(tree); }
  state.mine = [{ drop_day: utcDay(state.now), drop_offset_minutes: 0 }];
  tree = await render();
  try {
    assert.equal((textOf(tree.toJSON()).match(/🙈/g) ?? []).length, 0);
    const sources = tree.root.findAllByType('ExpoImage').map((image) => image.props.source.uri);
    assert.ok(sources.every((uri) => uri.includes('/posts/')), 'full photos, not blurry previews');
  } finally { await unmount(tree); }
});

test('the rule: never posted → locked; your drop opens other days until the next drop (older days: an hour more); your own posts and normal posts are never locked', () => {
  const state = newState();
  const drop = loadDrop(state);
  const theirs = (day) => ({ drop_day: day, user_id: 'prab', group_hold: false });
  const day = '2026-11-20';
  const until = drop.nextDropAt(day, -300); // posted in New York time
  const mine = { days: new Set([day]), windows: [{ day, until }] };
  const hour = 60 * 60 * 1000;
  assert.equal(drop.dropLock(theirs('2026-11-12'), 'me', null, until - 1), 'drop', 'still loading counts as locked');
  assert.equal(drop.dropLock(theirs('2026-11-12'), 'me', drop.NO_DROPS, until - 1), 'drop');
  assert.equal(drop.dropLock(theirs('2026-11-12'), 'me', mine, until - 1), null);
  assert.equal(drop.dropLock(theirs('2026-11-12'), 'me', mine, until + hour - 1), null, 'older drops: an hour more');
  assert.equal(drop.dropLock(theirs('2026-11-12'), 'me', mine, until + hour), 'drop');
  assert.equal(drop.dropLock(theirs('2026-11-21'), 'me', mine, until - 1), null);
  assert.equal(drop.dropLock(theirs('2026-11-21'), 'me', mine, until), 'drop', 'the new day\'s drops lock on time');
  assert.equal(drop.dropLock(theirs(day), 'me', mine, until + 7 * DAY_MS), null, 'a day you posted stays open');
  assert.equal(drop.dropLock({ ...theirs('2026-11-12'), group_hold: true }, 'me', mine, until - 1), 'group');
  assert.equal(drop.dropLock({ drop_day: '2026-11-12', user_id: 'me' }, 'me', null), null);
  assert.equal(drop.dropLock({ drop_day: null, user_id: 'prab' }, 'me', null), null);
  // 20 Nov 2026's next drop (21 Nov) is at 19:14 in New York = 00:14 UTC on 22 Nov.
  assert.equal(new Date(until).toISOString(), '2026-11-22T00:14:00.000Z');
});

// ---------------------------------------------------------------------------
// Deleting your own drop locks the drops again (src/lib/posts.ts deletePost → forgetMyDrop)
// ---------------------------------------------------------------------------

// The real src/lib/posts.ts, sharing the real drop.ts above. Deleting a post takes it out of the stand-in database
// (`state.mine` is what "which drops have I posted?" answers).
// `state.loseDeleteAnswer`: the server deletes it, but its answer never gets back (a weak signal).
function loadPosts(state, drop) {
  const supabase = {
    from: (table) => {
      assert.equal(table, 'posts');
      return {
        delete: () => ({
          eq: async (_column, id) => {
            state.deleted = [...(state.deleted ?? []), id];
            state.mine = [];
            return { error: state.loseDeleteAnswer ? { name: 'AbortError', message: 'The request took too long' } : null };
          },
        }),
      };
    },
  };
  return loadScreen('src/lib/posts.ts', {
    'expo-crypto': { randomUUID: () => 'qa-id' },
    './audienceList': { prepareAudience: async () => {} },
    './dares': { todayDareDay: () => '2026-11-23' },
    './drop': drop,
    './errors': { serverFailure: () => null },
    './media': { deleteMedia: async () => {}, mediaFiles: (row) => [row.media_path] },
    './supabase': { supabase },
  }).exports;
}

test('deleting the drop you just posted locks your friends\' drops on Home again (no empty "unlocked" cards)', async () => {
  const state = newState();
  const today = utcDay(state.now);
  const menus = [];
  const drop = loadDrop(state);
  const posts = loadPosts(state, drop);
  const setup = loadHome(state, [dropPost('alice-today', 'alice', today), dropPost('prab-today', 'prab', today), dropPost('prab-old', 'prab', utcDay(state.now - 3 * DAY_MS))], {
    '@/lib/drop': drop,
    '@/lib/posts': posts,
    '@/components/Overlays': { useOverlays: () => ({ showToast() {}, showOptions: (menu) => menus.push(menu) }) },
  });
  const tree = await renderHome(setup);
  try {
    assert.equal(cards(tree)['prab-today'].lock, 'drop');
    // The outbox saved your drop, and Home loaded again (the server has it now).
    state.mine = [{ drop_day: today, drop_offset_minutes: 0 }];
    await act(async () => { drop.noteMyDropPosted('alice', { drop_day: today, drop_offset_minutes: 0 }); });
    await act(async () => {});
    assert.equal(cards(tree)['prab-today'].lock, null);
    assert.equal(cards(tree)['prab-old'].lock, null);

    // ⋯ on your drop → Delete post → Delete.
    await act(async () => { tree.root.findAllByType('FeedCard').find((card) => card.props.post.id === 'alice-today').props.onMenu(); });
    await act(async () => { menus.at(-1).options.find((option) => option.label === 'Delete post').onPress(); });
    const [, , choices] = setup.screen.calls.alerts.at(-1);
    await act(async () => { await choices.find((choice) => choice.text === 'Delete').onPress(); });
    await act(async () => {});
    assert.deepEqual(state.deleted, ['alice-today']);

    // Your friends' drops are the 🙈 cards again, with only their blurry preview (the server won't show more).
    const shown = cards(tree);
    for (const id of ['prab-today', 'prab-old']) {
      assert.equal(shown[id].lock, 'drop', id);
      assert.match(shown[id].url, /\/blurs\//, id);
    }
  } finally { await unmount(tree); }
});

test('profile grid: after you delete your drop, the drops lock again without leaving the profile', async () => {
  const state = newState();
  const today = utcDay(state.now);
  state.mine = [{ drop_day: today, drop_offset_minutes: 0 }];
  const drop = loadDrop(state);
  const posts = [0, 2].map((n) => dropPost(`d${n}`, 'prab', utcDay(state.now - n * DAY_MS)));
  const screen = loadScreen('src/components/PostGrid.tsx', {
    'expo-image': { Image: host('ExpoImage') },
    'expo-router': { router: { push() {} } },
    '@/lib/drop': drop,
    '@/lib/media': { useMediaUrls: (paths) => Object.fromEntries(paths.map((p) => [p, `https://example.invalid/${p}`])) },
  });
  let tree;
  await act(async () => {
    tree = renderer.create(React.createElement(screen.exports.PostGrid, { posts, header: null, refreshing: false, onRefresh() {} }));
  });
  await act(async () => {});
  try {
    assert.equal((textOf(tree.toJSON()).match(/🙈/g) ?? []).length, 0);
    // You delete your drop (somewhere else in the app): the server no longer has it.
    await loadPosts(state, drop).deletePost({ id: 'mine', user_id: 'alice', drop_day: today, media_path: 'alice/posts/mine.jpg' });
    await act(async () => {});
    assert.equal((textOf(tree.toJSON()).match(/🙈/g) ?? []).length, 2);
  } finally { await unmount(tree); }
});

// SPEED-2 (second review): the delete went through on the server, but its answer got lost. The app says "Could not
// delete", and used to keep every drop "open" for good (empty cards). Home's next load now asks the server, which
// knows the drop is gone: your friends' drops lock again.
test('a drop delete whose answer got lost: the next Home load locks your friends\' drops again', async () => {
  const state = newState();
  const today = utcDay(state.now);
  const menus = [];
  const drop = loadDrop(state);
  const posts = loadPosts(state, drop);
  const setup = loadHome(state, [dropPost('alice-today', 'alice', today), dropPost('prab-today', 'prab', today), dropPost('prab-old', 'prab', utcDay(state.now - 3 * DAY_MS))], {
    '@/lib/drop': drop,
    '@/lib/posts': posts,
    '@/components/Overlays': { useOverlays: () => ({ showToast() {}, showOptions: (menu) => menus.push(menu) }) },
  });
  const tree = await renderHome(setup);
  try {
    state.mine = [{ drop_day: today, drop_offset_minutes: 0 }];
    await act(async () => { drop.noteMyDropPosted('alice', { drop_day: today, drop_offset_minutes: 0 }); });
    await act(async () => {});
    assert.equal(cards(tree)['prab-today'].lock, null);

    // ⋯ on your drop → Delete post → Delete, on a weak signal.
    state.loseDeleteAnswer = true;
    await act(async () => { tree.root.findAllByType('FeedCard').find((card) => card.props.post.id === 'alice-today').props.onMenu(); });
    await act(async () => { menus.at(-1).options.find((option) => option.label === 'Delete post').onPress(); });
    const [, , choices] = setup.screen.calls.alerts.at(-1);
    await act(async () => { await choices.find((choice) => choice.text === 'Delete').onPress(); });
    assert.equal(setup.screen.calls.alerts.at(-1)[0], 'Could not delete');
    assert.deepEqual(state.mine, [], 'the server deleted it all the same');

    // Pull down to load Home again: the server has no drop of yours, so your friends' drops lock again.
    await pullToRefresh(tree);
    const shown = cards(tree);
    for (const id of ['prab-today', 'prab-old']) {
      assert.equal(shown[id].lock, 'drop', id);
      assert.match(shown[id].url, /\/blurs\//, id);
    }
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// The app as it is since 3 Dec 2026: nobody has to post to see drops (DROPS_NEED_A_POST is off)
// The owner: "a bunch of people don't want to post, they just want to view other people's things … allow people to
// view posts without them posting themselves."
// ---------------------------------------------------------------------------

test('Home: someone who has never posted a drop sees every drop open – today\'s, old ones, and a Group Peek one', async () => {
  const state = newState({ mine: [] });
  const today = utcDay(state.now);
  const setup = loadHome(state, [
    dropPost('todays', 'prab', today),
    dropPost('old', 'prab', utcDay(state.now - 6 * 24 * 60 * 60 * 1000)),
    dropPost('group-drop', 'sam', today, { group_hold: true }),
    dropPost('normal', 'zoe', null),
  ], {}, { needsAPost: false });
  const tree = await renderHome(setup);
  try {
    const shown = cards(tree);
    for (const id of ['todays', 'old', 'group-drop', 'normal']) {
      assert.equal(shown[id].lock, null, id);
      assert.match(shown[id].url, /\/posts\//, `${id} gets the real photo, not the blurry preview`);
    }
  } finally { await unmount(tree); }
});

test('Home: posting your drop says "Your drop is up" – nothing was locked, so nothing "unlocks"', async () => {
  const state = newState({ mine: [] });
  const setup = loadHome(state, [dropPost('todays', 'prab', utcDay(state.now))], {}, { needsAPost: false });
  const tree = await renderHome(setup);
  try {
    assert.equal(cards(tree).todays.lock, null);
    await act(async () => { setup.drop.noteMyDropPosted('alice', { drop_day: utcDay(state.now), drop_offset_minutes: 0 }); });
    await act(async () => {});
    assert.equal(cards(tree).todays.lock, null);
    assert.ok(!setup.toasts.some((text) => /unlocked/i.test(text)), JSON.stringify(setup.toasts));
  } finally { await unmount(tree); }
});

test('the rule with the switch off: nothing is ever locked, whatever you posted; with it on, the old rule is still there', async () => {
  const state = newState({ mine: [] });
  const open = loadDrop(state, { needsAPost: false });
  const old = loadDrop(state, { needsAPost: true });
  assert.equal(open.DROPS_NEED_A_POST, false);
  assert.equal(old.DROPS_NEED_A_POST, true);
  const post = { drop_day: utcDay(state.now), user_id: 'prab', media_path: 'prab/posts/a.jpg', media_type: 'photo', poster_path: null, overlay_path: null, blur_path: 'prab/blurs/a.jpg' };
  // Never posted, and not even loaded yet (null): still open.
  for (const mine of [null, { days: new Set(), windows: [] }]) {
    assert.equal(open.dropLock(post, 'alice', mine, state.now), null);
    assert.equal(open.isDropLocked({ ...post, group_hold: true }, 'alice', mine, state.now), false);
    const media = open.postMedia(post, 'alice', mine, state.now);
    assert.equal(media.locked, false);
    assert.equal(media.still, 'prab/posts/a.jpg');
    assert.equal(open.visiblePath(post, 'alice', mine, state.now), 'prab/posts/a.jpg');
  }
  // The old rule (for when it is switched back on): not loaded yet counts as locked.
  assert.equal(old.dropLock(post, 'alice', null, state.now), 'drop');
});
