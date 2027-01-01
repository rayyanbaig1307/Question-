const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const React = require('react');
const renderer = require('react-test-renderer');
const { execFileSync } = require('node:child_process');

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const root = path.resolve(__dirname, '../..');
const originalRevision = 'a9e5ddf88e785bd8378b2b7d9dcd7e341df439b1';

function readSource(relative) {
  if (process.env.QA_ORIGINAL === '1') {
    return execFileSync('git', ['show', `${originalRevision}:${relative.replace(/\\/g, '/')}`], { cwd: root, encoding: 'utf8' });
  }
  return fs.readFileSync(path.join(root, relative), 'utf8');
}

// A small app file with no imports of its own (e.g. src/lib/lensLooks.ts, the list of face filters), loaded for real
// so the screens use the same list as the app. Any import inside it fails on purpose: these files must stay free
// of Skia, the camera and the rest. A file that isn't there (QA_ORIGINAL=1 runs against an older commit) gives {}.
function loadPure(relative, imports = {}, rewrite = (text) => text) {
  let source;
  try { source = rewrite(readSource(relative)); } catch { return {}; }
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  const module = { exports: {} };
  const context = vm.createContext({
    module, exports: module.exports,
    // `imports`: the few other pure files it may use (e.g. pickedMedia uses videoLimits).
    require: id => { if (id in imports) return imports[id]; throw new Error(`pure module must not import ${id}`); },
  });
  vm.runInContext(compiled, context, { filename: relative });
  return module.exports;
}

// 🔗 The real link tidying, checking and short form from src/lib/profileLink.ts (the profile link, 8 Dec 2026).
// `checkClean`: the word check to use (by default nothing is refused). Saving and opening are left to each test.
function realProfileLink(checkClean = () => null) {
  return loadPure('src/lib/profileLink.ts', {
    'react-native': { Linking: { openURL: async () => {} } },
    './cleanWords': { checkClean },
    './supabase': { supabase: {} },
  });
}

// The real word filter (src/lib/cleanWords.ts) with its switch back on. It is off in the app since 14 Dec 2026
// (the owner: "allow all written words"); the tests of the filter itself use this.
// Music is switched off in the app (SONGS_ON = false in src/lib/songs.ts). The screens' song tests check the
// song code behind that switch, so they load it switched back on; songs-off.test.cjs checks it switched off.
// 🔊 Your own sound (src/lib/sounds.ts) for screens that don't test it: no file picker, nothing uploaded.
// 📸 Screenshots of a profile (src/lib/profileShots.ts) for screens that don't test them: nothing new, nothing sent.
const profileShotsStub = {
  useProfileScreenshots() {},
  useNewProfileScreenshots: () => ({ total: 0, fresh: 0 }),
  markProfileScreenshotsSeen() {},
  refreshProfileScreenshots: async () => {},
  sendWaitingProfileScreenshots: async () => {},
  recordProfileScreenshot: async () => {},
};
const soundsStub = {
  SOUND_PICKER_AVAILABLE: false,
  MAX_SOUND_SECONDS: 30,
  soundOf: (row) => (row && row.sound_path) || null,
  soundLabel: (name) => name,
  soundProblem: () => null,
  pickSound: async () => null,
  uploadSound: async () => { throw new Error('no upload in this test'); },
  saveProfileSound: async () => {},
  deleteSounds: async () => {},
  soundUrl: async () => null,
};
const songsOn = (text) => text.replace('export const SONGS_ON: boolean = false;', 'export const SONGS_ON: boolean = true;');

function cleanWordsOn() {
  const off = 'export const WORD_FILTER_ON: boolean = false;';
  return loadPure('src/lib/cleanWords.ts', {}, (text) => {
    if (!text.includes(off)) throw new Error('WORD_FILTER_ON is not where the tests expect it');
    return text.replace(off, 'export const WORD_FILTER_ON: boolean = true;');
  });
}

// The real page numbers of the home screen (src/lib/homeTabs.ts): numbers and one small function, read once.
// 📅 Loaded with the Plans tab switched ON (PLANS_TAB_SHOWN), like songsOn above, so the Plans tab's own tests keep
// checking it. The app ships with it off for now: tests/frontend/plans-tab-off.test.cjs checks that.
const plansTabOn = (text) =>
  text.replace('export const PLANS_TAB_SHOWN: boolean = false;', 'export const PLANS_TAB_SHOWN: boolean = true;');
let homeTabsCache;
function realHomeTabs() {
  if (homeTabsCache === undefined) homeTabsCache = loadPure('src/lib/homeTabs.ts', {}, plansTabOn);
  return homeTabsCache;
}

// The real filterPeople from src/lib/friends.ts (the rest of that file talks to the server, so it is left out).
let filterPeopleCache;
function realFilterPeople() {
  if (filterPeopleCache === undefined) {
    filterPeopleCache = loadPure('src/lib/friends.ts', { react: React, './supabase': { supabase: {} }, './moments': loadPure('src/lib/moments.ts') }).filterPeople ?? ((people) => people);
  }
  return filterPeopleCache;
}

// 👥 Followers (src/lib/follows.ts, 8 Dec 2026): the real file, run in this test's own world (so what it gives back
// compares like any other object). `friends`: the '@/lib/friends' it talks to (the test's own stand-in, with
// do-nothing defaults). `supabase`: the pretend server – by default one WITHOUT follows yet (every follow table and
// function answers "not there"), so the file does the old friend things through `friends`, as the app does on a
// server from before followers. A test about follows passes a server that has them.
let followsCompiled;
let followsHelpers;
function noFollowsServer() {
  const missing = { data: null, error: { code: 'PGRST205', message: 'not there yet' }, status: 404, count: null };
  // Only the follows table is missing; the older tables answer with nothing (an old friend row deleted by its pair).
  const fine = { data: [], error: null, status: 200, count: 0 };
  const query = (table) => {
    const answer = table === 'follows' ? missing : fine;
    const chain = new Proxy(function () {}, {
      get: (_target, name) => (name === 'then' ? (ok, fail) => Promise.resolve(answer).then(ok, fail) : () => chain),
    });
    return chain;
  };
  return {
    from: query,
    rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'not there yet' }, status: 404 }),
    channel() { const channel = { on: () => channel, subscribe: () => channel }; return channel; },
    removeChannel() {},
  };
}
// A server that has follows. `rpcs` maps a function name to (args) => its { data, error } answer; `tables` maps a
// table name to its rows, or to (steps) => rows, where `steps` is the query as [method, ...args] (e.g.
// ['eq', 'follower_id', 'alice']). `calls` keeps each rpc as [name, args]; `queries` each table query as
// [table, steps].
function followsServer({ rpcs = {}, tables = {} } = {}) {
  const calls = [];
  const queries = [];
  const query = (table) => {
    const steps = [];
    queries.push([table, steps]);
    const chain = new Proxy(function () {}, {
      get: (_target, name) => {
        if (name !== 'then') return (...args) => { steps.push([name, ...JSON.parse(JSON.stringify(args))]); return chain; };
        const rows = typeof tables[table] === 'function' ? tables[table](steps) : (tables[table] ?? []);
        const answer = { data: rows, error: null, status: 200, count: rows.length };
        return (ok, fail) => Promise.resolve(answer).then(ok, fail);
      },
    });
    return chain;
  };
  return {
    calls,
    queries,
    from: query,
    rpc: async (name, args) => {
      calls.push([name, JSON.parse(JSON.stringify(args ?? {}))]);
      return name in rpcs ? { error: null, status: 200, ...(await rpcs[name](args)) } : { data: null, error: null, status: 200 };
    },
    channel() { const channel = { on: () => channel, subscribe: () => channel }; return channel; },
    removeChannel() {},
  };
}
function followsLib(friends = {}, supabase = noFollowsServer()) {
  if (followsCompiled === undefined) {
    let source;
    try { source = readSource('src/lib/follows.ts'); } catch { source = null; }
    followsCompiled = source && ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  }
  if (!followsCompiled) return {};
  followsHelpers ??= loadPure('src/lib/friends.ts', { react: React, './supabase': { supabase: {} }, './moments': loadPure('src/lib/moments.ts') });
  const helpers = followsHelpers;
  const defaults = {
    fetchMyFriendLinks: async () => [], fetchFriendIds: async () => [], fetchFriendsOf: async () => [],
    fetchRelation: async () => ({ kind: 'none' }), friendsChanged() {}, sendFriendRequest: async () => 'pending',
    respondToRequest: async () => {}, removeFriendLink: async () => {},
    noFollowsHere: helpers.noFollowsHere ?? (() => true),
  };
  const imports = {
    // Read from the test's friends stand-in each time, so a test that swaps one of its functions later is heard.
    './friends': new Proxy({}, { get: (_target, name) => (friends && friends[name] !== undefined ? friends[name] : defaults[name]) }),
    './moments': { noteMoment() {} },
    './supabase': { supabase },
  };
  const module = { exports: {} };
  // eslint-disable-next-line no-new-func
  new Function('module', 'exports', 'require', followsCompiled)(module, module.exports, (id) => {
    if (id in imports) return imports[id];
    throw new Error(`lib/follows.ts must not import ${id}`);
  });
  return module.exports;
}

// A stand-in for src/lib/frameAccess.ts. `available`: this download has the 4 stretchy filters. `broken`: they
// already switched themselves off on this phone. `framesBroken()` and `markFramesBroken()` work like the real ones
// (the screens re-render when the filters switch themselves off).
function frameAccessMock(available, { broken = false } = {}) {
  let isBroken = broken;
  const listeners = new Set();
  const subscribeFramesBroken = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
  const framesBroken = () => isBroken;
  return {
    WARPS_ENABLED: true, WARPS_ON_ANDROID: false, FRAME_PATH: 'share', FRAME_DELAY: 1, STALE_MS: 1000,
    FRAME_PIXEL_FORMAT: 'yuv', FRAME_PLACEMENT: 'rule', FRAME_SETUP_MS: 4000,
    FRAME_ERROR_WINDOW_MS: 2000, FRAME_ERROR_MIN: 10, FRAME_ERROR_RATE: 0.5, LOOK_COOL_DOWN_MS: 1500, LOOK_MAX_FAILS: 5,
    FRAME_ACCESS_AVAILABLE: available,
    framesBroken,
    markFramesBroken() { if (isBroken) return; isBroken = true; listeners.forEach((listener) => listener()); },
    subscribeFramesBroken,
    useWarpLooksOn() {
      const nowBroken = React.useSyncExternalStore(subscribeFramesBroken, framesBroken, framesBroken);
      return available && !nowBroken;
    },
  };
}

// A stand-in for src/lib/liveAccess.ts (lives 🔴). `available`: this download can do lives (version 1.2.0 or
// newer with LiveKit inside). The default is false, like App Store 1.0/1.1, old TestFlight builds, old APKs and
// Expo Go, so every screen looks the way it does there. `isLiveAvailable` counts its calls (the camera and Home
// must never call it). The live-now flag and the camera hand-off work like the real ones.
function liveAccessMock(available = false, { stage = null } = {}) {
  let role = null;
  let held = false;
  let holdId = 0;
  const leaving = new Set();
  const roleListeners = new Set();
  const cameraListeners = new Set();
  const ended = new Set();
  const waiting = new Map();
  const calls = { isLiveAvailable: 0, holds: 0, releases: 0, released: 0, roles: [], loads: 0, afterLive: [] };
  const tell = (set) => [...set].forEach((listener) => listener());
  const mock = {
    LIVE_ENABLED: true, LIVE_FOR_EVERYONE: false, LIVE_ON_ANDROID: false, HEARTS_ENABLED: true, LIVE_MIN_APP_VERSION: '1.2.0',
    LIVE_NATIVE_MODULES: ['WebRTCModule', 'LivekitReactNativeModule'], CAMERA_RELEASE_MIN_MS: 500, CAMERA_RELEASE_MAX_MS: 1200, LEAVE_WAIT_MS: 8000,
    LIVE_UNAVAILABLE_WORDS: {
      update: 'Update Peekaboo to watch lives 🔴',
      android: "Lives aren't on Android yet – soon! 🔴",
      off: 'Lives are switched off for now.',
      broken: "Lives aren't working on this phone right now.",
    },
    calls,
    // Leaving work the screens registered (whileLeaving); `leaving` lets a test wait for it.
    leaving,
    whileLeaving(work) { const tracked = Promise.resolve(work).catch(() => {}).finally(() => leaving.delete(tracked)); leaving.add(tracked); },
    versionAtLeast: () => true,
    liveBroken: () => false, markLiveBroken() {}, subscribeLiveBroken: () => () => {},
    liveSwitchedOn: () => available,
    liveMaybeAvailable: () => available,
    isLiveAvailable: () => { calls.isLiveAvailable++; return available; },
    liveUnavailableReason: () => (available ? null : 'update'),
    loadLiveStage: () => { calls.loads++; return available ? stage : null; },
    setLiveNow(next) {
      if (role === next) return;
      const before = role;
      role = next;
      calls.roles.push(next);
      tell(roleListeners);
      if (before !== null && next === null) {
        tell(ended);
        const jobs = [...waiting.values()];
        waiting.clear();
        jobs.forEach((job) => job());
      }
    },
    liveNowRole: () => role,
    isLiveNow: () => role !== null,
    useLiveNow: () => React.useSyncExternalStore((l) => { roleListeners.add(l); return () => roleListeners.delete(l); }, () => role),
    onLiveEnded: (listener) => { ended.add(listener); return () => ended.delete(listener); },
    runAfterLive(key, work) { calls.afterLive.push(key); if (role === null) work(); else waiting.set(key, work); },
    holdCameraForLive() { holdId += 1; if (held) return holdId; held = true; calls.holds++; tell(cameraListeners); return holdId; },
    useCameraHeldByLive: () => React.useSyncExternalStore((l) => { cameraListeners.add(l); return () => cameraListeners.delete(l); }, () => held),
    isCameraHeldByLive: () => held,
    markCameraReleased() { calls.released++; },
    waitForCameraRelease: async () => {},
    releaseCameraFromLive(hold) { if (!held) return; if (typeof hold === 'number' && hold !== holdId) return; held = false; calls.releases++; tell(cameraListeners); },
  };
  return mock;
}

// A stand-in for src/lib/lives.ts: the server says nothing is live and you can't go live, unless a test says so.
function livesMock(overrides = {}) {
  return {
    LIVE_COMMENT_MAX: 150,
    LIVE_TOKEN_WORDS: {
      login: 'Please log in again.', login_changed: 'Your login changed – please log in again.', not_set_up: "Lives aren't set up yet.",
      unavailable: "Lives aren't working right now – try again in a bit.", not_allowed: "This live is only for the host's friends.",
      removed: 'You were removed from this live.', ended: 'This live has ended.',
      paused: "Your friend brought someone on – this part is just for their shared friends. We'll let you back in after.",
      full: 'This live is full right now – try again in a bit.', busy: 'Lives are busy right now – try again later.',
      stage_wait: 'Getting the stage ready…', network: "Couldn't reach the server – check your internet.",
    },
    isLiveId: (value) => typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value),
    liveHint: (error) => error?.hint ?? null,
    useLiveBubble: () => false,
    fetchLiveState: async () => ({ can_go_live: false, why_not: 'testers', my_live: null, max_minutes: 60, lives_left_today: 0, rules_accepted: false }),
    fetchFriendsLiveNow: async () => [],
    checkLiveComment: () => null,
    fetchStageWatchers: async () => [],
    listenToLive: () => () => {},
    fetchLiveComments: async () => [],
    ...overrides,
  };
}

// A working stand-in for src/lib/outbox.ts (the sends that go out in the background): sendLater adds a job that
// screens see through useOutbox, so a test can check what shows while it's "Sending…". `set(key, changes)` moves a
// job on (for example to { state: 'failed', error: … }); `finish(key, rows)` marks it sent and tells the screens.
function outboxStore() {
  let jobs = [];
  let count = 0;
  const listeners = new Set();
  const done = new Set();
  const calls = { sendLater: [], queueShare: [], retry: [], discard: [], ackSent: [], visible: [] };
  const emit = () => listeners.forEach((listener) => listener());
  const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
  const inScope = (job, scope) => job.scope === scope || (scope.startsWith('friend:') && job.what.kind === 'peek' && job.what.friendIds.includes(scope.slice(7)));
  const store = {
    calls,
    jobs: () => jobs,
    sendLater(owner, scope, what, extra = {}) {
      calls.sendLater.push([owner, scope, what, extra]);
      const job = { key: `job-${++count}`, owner, scope, what, state: 'sending', rowIds: [`row-${count}`], maybeSaved: false, attempts: 1, createdAt: 0, ...extra };
      jobs = [...jobs, job];
      emit();
      return job.key;
    },
    queueShare(owner, plan, prepared) {
      calls.queueShare.push([owner, plan, prepared]);
      return { group: 'group-1', postId: plan.post ? 'post-1' : null, postJob: plan.post ? 'job-post' : null };
    },
    set(key, changes) { jobs = jobs.map((job) => (job.key === key ? { ...job, ...changes } : job)); emit(); },
    finish(key, rows = []) {
      store.set(key, { state: 'sent', rows });
      const job = jobs.find((entry) => entry.key === key);
      done.forEach((listener) => listener(job));
    },
    useOutbox(owner, scope) {
      const all = React.useSyncExternalStore(subscribe, () => jobs);
      return all.filter((job) => job.owner === owner && (!scope || inScope(job, scope)));
    },
    useOutboxJob: (key) => React.useSyncExternalStore(subscribe, () => jobs.find((job) => job.key === key) ?? null),
    retry: (key) => { calls.retry.push(key); },
    discard: async (key) => { calls.discard.push(key); jobs = jobs.filter((job) => job.key !== key); emit(); },
    ackSent: (key) => { calls.ackSent.push(key); jobs = jobs.filter((job) => job.key !== key); emit(); },
    whenSent: async (key) => ({ key, state: 'sent' }),
    outboxBusy: () => jobs.some((job) => job.state === 'sending' || job.state === 'waiting'),
    setVisibleScope: (scope) => { calls.visible.push(scope); },
    getVisibleScope: () => null,
    onOutboxDone: (listener) => { done.add(listener); return () => done.delete(listener); },
    inScope,
    groupSize: () => 1,
    restoreOutbox: async () => {},
    useDropSending: () => null, dropSendingKey: () => null,
  };
  return store;
}

// lib/audienceList.ts for real, with a server that isn't there (saving a list does nothing unless a test says so).
function audienceListMock(supabase = { rpc: async () => ({ data: 0, error: null }) }) {
  return loadPure('src/lib/audienceList.ts', { './errors': { serverFailure: error => new Error(error.message) }, './supabase': { supabase } });
}

// lib/audience.ts: the real words and planning; the server and the phone's memory are stand-ins a test can replace.
function audienceMock(overrides = {}) {
  const real = loadPure('src/lib/audience.ts', {
    '@react-native-async-storage/async-storage': { __esModule: true, default: { getItem: async () => null, setItem: async () => {} } },
    'expo-crypto': { randomUUID: () => '11111111-2222-4333-8444-555555555555' },
    react: React,
    './audienceList': audienceListMock(),
    './supabase': { supabase: {} },
  });
  return {
    ...real,
    audiencePeopleAvailable: async () => false,
    loadLastAudience: async () => ({ kind: 'everyone' }),
    rememberAudience: () => {},
    noteMyAudience: () => {},
    useAudienceInfo: () => null,
    ...overrides,
  };
}

function host(name) {
  return function Host(props) {
    if (name === 'Modal' && !props.visible) return null;
    return React.createElement(name, props, props.children);
  };
}

// Stand-ins for react-native-gesture-handler and react-native-worklets: a pan gesture is just the settings and
// callbacks it was given (GestureDetector shows them as its `gesture` prop), so a test can call onUpdate /
// onDeactivate / onFinalize itself as if a finger moved. scheduleOnRN runs the function at once.
function gestureStandIn() {
  return { GestureDetector: host('GestureDetector'), usePanGesture: (config) => config, useTapGesture: (config) => config };
}
function workletsStandIn() {
  return { scheduleOnRN: (callback, ...args) => callback(...args) };
}

// A still stand-in for react-native-reanimated (the friend map's card slides when it folds): shared values keep what
// they're set to, animated styles are worked out each drawing, nothing moves, and a layout animation is just a note
// of its name and length. Tests that need more pass their own.
function reanimatedStandIn() {
  const builder = (name) => ({ duration: (ms) => ({ qaAnimation: name, ms }) });
  return {
    __esModule: true,
    default: { View: host('AnimatedView'), createAnimatedComponent: (Component) => Component },
    useSharedValue: (initial) => React.useRef({ value: initial, get() { return this.value; }, set(next) { this.value = next; } }).current,
    useAnimatedStyle: (updater) => updater(),
    withTiming: (to) => to,
    withSpring: (to) => to,
    LinearTransition: builder('LinearTransition'),
    FadeIn: builder('FadeIn'),
    FadeOut: builder('FadeOut'),
  };
}

// `timers: 'real'` lets setTimeout really run (after its delay); the default only records the callbacks so a
// test can run them by hand (timer number n is calls.timers[n - 1]; a timer the screen stopped again is in
// calls.clearedTimers).
let pendingBubble = null;
// ↩ Swipe to reply (src/components/SwipeToReply.tsx) is the real one too, with the gesture stand-ins above: a test
// finds a message's GestureDetector and calls its gesture's callbacks.
let swipeToReply = null;
const SHARED_REAL = ['src/components/chat/PendingBubble.tsx', 'src/components/SwipeToReply.tsx'];

// React Native's own "Animated" for tests: a value jumps straight to where it was sent and the "finished" call comes
// at once. Reduce motion is off unless a test turns it on (movingStandIn({ still: true })).
function movingStandIn({ still = false } = {}) {
  class Value {
    constructor(value) { this.value = value; }
    setValue(value) { this.value = value; }
    stopAnimation() {}
    interpolate(how) { return { interpolated: how, of: this, interpolate: () => ({}) }; }
  }
  const move = (run) => ({ start(done) { run(); if (done) done({ finished: true }); }, stop() {} });
  const sum = () => ({ interpolate: () => ({}) });
  return {
    Animated: {
      Value,
      View: host('Animated.View'),
      timing: (value, to) => move(() => value.setValue(to.toValue)),
      parallel: (moves) => move(() => moves.forEach((one) => one.start())),
      add: sum,
      multiply: sum,
    },
    Easing: { cubic: (t) => t, inOut: (ease) => ease },
    AccessibilityInfo: { isReduceMotionEnabled: async () => still, addEventListener: () => ({ remove() {} }) },
  };
}
function loadScreen(relative, overrides = {}, { timers = 'recorded' } = {}) {
  const calls = { copied: [], alerts: [], toasts: [], routes: [], keyboardDismissed: 0, keyboardListeners: new Map(), timers: [], clearedTimers: new Set(), intervals: new Map(), intervalMs: new Map(), appState: new Set(), outbox: { sendLater: [], queueShare: [] }, preupload: { prepareUpload: [], discardUpload: [], markUsed: [], prepareAvatar: [], discardAvatar: [] } };
  const componentNames = ['Avatar', 'Button', 'PostPreview', 'StoryPreview', 'ScreenHeader', 'VideoClip', 'TextField', 'FormScreen', 'EmptyState', 'LegalText', 'KeyboardSafeView', 'StoryAvatar', 'OnlineDot'];
  const modules = {
    react: React,
    'react/jsx-runtime': require('react/jsx-runtime'),
    'react-native': {
      ...Object.fromEntries(['View', 'Text', 'Pressable', 'Switch', 'ScrollView', 'RefreshControl', 'KeyboardAvoidingView', 'Modal', 'Image', 'ActivityIndicator', 'TextInput'].map(name => [name, host(name)])),
      FlatList: props => React.createElement('FlatList', props,
        props.ListHeaderComponent,
        props.data?.length ? props.data.map((item, index) => React.createElement(React.Fragment, { key: props.keyExtractor?.(item, index) ?? index }, props.renderItem({ item, index }))) : props.ListEmptyComponent,
        props.ListFooterComponent),
      StyleSheet: { create: value => value, absoluteFill: {} },
      Platform: { OS: 'android' },
      Alert: { alert: (...args) => calls.alerts.push(args) },
      // Putting the keyboard away: counted in calls.keyboardDismissed.
      Keyboard: { dismiss: () => { calls.keyboardDismissed += 1; }, addListener: (name, listener) => { calls.keyboardListeners.set(name, listener); return { remove: () => calls.keyboardListeners.delete(name) }; } },
      // Coming back to the app: a test calls each listener in calls.appState with 'active'.
      AppState: { currentState: 'active', addEventListener: (event, listener) => { calls.appState.add(listener); return { remove: () => calls.appState.delete(listener) }; } },
      useWindowDimensions: () => ({ width: 320, height: 568 }),
      // Swipes (the friend map's card): the handlers a screen gives are passed on as they are, so a test can call
      // onPanResponderRelease(event, { dy, vy }) itself.
      PanResponder: { create: (config) => ({ panHandlers: { ...config } }) },
      // Android's back button: nobody presses it here (the home screen's own test brings one that can be pressed).
      BackHandler: { addEventListener: () => ({ remove() {} }) },
      // 📓 Moving things (the journal's book): every move is finished at once, so a test sees where things end up.
      ...movingStandIn(),
    },
    'react-native-reanimated': reanimatedStandIn(),
    '@expo/vector-icons/Ionicons': host('Ionicons'),
    '@expo/vector-icons/MaterialCommunityIcons': host('MaterialCommunityIcons'),
    'expo-haptics': { notificationAsync: async () => {}, impactAsync: async () => {}, selectionAsync: async () => {}, NotificationFeedbackType: { Success: 'success' }, ImpactFeedbackStyle: { Light: 'light' } },
    'expo-router': { router: Object.fromEntries(['back', 'push', 'replace', 'dismissTo'].map(name => [name, (...args) => calls.routes.push([name, ...args])])), useLocalSearchParams: () => ({ uri: 'file:///qa-photo.jpg' }), useIsFocused: () => true },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) },
    // gradients.ocean: the blue → purple blend behind a letter when there is no photo (people and groups).
    '@/theme': { colors: {}, font: {}, radius: {}, space: {}, pill: {}, avatarTint: () => '#7C3AED', gradients: { brand: ['BRAND-1', 'BRAND-2'], ocean: ['OCEAN-1', 'OCEAN-2'] } },
    'expo-linear-gradient': { LinearGradient: host('LinearGradient') },
    // 🧭 The home screen's five tabs (Home · Friends · Camera · Chat · Me): the real page numbers (plain code), and
    // stand-ins for the bar and the two new pages. The bar's own test is home-tab-bar.test.cjs, the home screen's is
    // home-shell.test.cjs.
    '@/lib/homeTabs': realHomeTabs(),
    '@/components/home/HomeTabBar': { HomeTabBar: host('HomeTabBar'), TAB_BAR_HEIGHT: 64, useTabBarSpace: () => 0 },
    './HomeTabBar': { HomeTabBar: host('HomeTabBar'), TAB_BAR_HEIGHT: 64, useTabBarSpace: () => 0 },
    '@/components/home/FriendsPage': { FriendsPage: host('FriendsPage') },
    // 📅 The Plans tab's page (the second tab since 18 Dec 2026) and Home's thin "3 friends are down · 2 plans today"
    // bar: stand-ins that keep what they were given (their own tests load the real ones).
    '@/components/home/PlansPage': { PlansPage: host('PlansPage') },
    './PlansBar': { PlansBar: host('PlansBar') },
    '@/components/home/MePage': { MePage: host('MePage') },
    '@/components/communities/CommunitiesPage': { CommunitiesPage: host('CommunitiesPage') },
    // Home's Pull up tab shows the friend map inside Home (app/(app)/map.tsx FriendMapView). Its own tests load map.tsx.
    '@/app/(app)/map': { FriendMapView: host('FriendMapView'), default: host('FriendMap') },
    // Home's Friends | Communities switch (components/home/HomeSwitch.tsx): a stand-in that keeps what it was given.
    './HomeSwitch': { HomeSwitch: host('HomeSwitch') },
    // 👥 Communities: hidden 18 Dec 2026, shown again 19 Dec (COMMUNITIES_SHOWN = true in lib/communities.ts), as
    // here. A test that checks Communities themselves brings its own '@/lib/communities'.
    '@/lib/communities': { COMMUNITIES_SHOWN: true },
    // 🔒 No birthday saved = always private (lib/accountPrivacy.ts, the real file). Your own birthday
    // (lib/myBirthday.ts): an adult's, unless a test brings its own, so a public account still counts as public.
    '@/lib/accountPrivacy': loadPure('src/lib/accountPrivacy.ts'),
    '@/lib/myBirthday': { useMyBirthday: () => '1990-01-01' },
    // 🏙️ Where a map opens (the Friend Map and the Plans tab's small map): the real rules (plain code).
    '@/components/home/plans/mapPreview': loadPure('src/components/home/plans/mapPreview.ts'),
    // 📍 Geotags (lib/geotag.ts): "Add location" on the posting screens, the place line under a poster's name, and the
    // place search (a stand-in that finds one area). Their own tests: tests/unit/geotag.test.mjs, geotags.test.cjs.
    '@/components/AddPlace': { AddPlace: host('AddPlace') },
    '@/components/communities/CommunityPhoto': { CommunityPhoto: host('CommunityPhoto'), photoShape: () => 4 / 3 },
    '@/components/PlaceLine': { PlaceLine: host('PlaceLine') },
    '@/lib/geotag': {
      PLACE_MOST: 80,
      findPlacesHere: async () => ({ kind: 'ready', places: ['Milton'], adult: true }),
      placeProblem: () => 'No place found',
      canTypePlace: async () => true,
      tidyPlace: (text) => text.replace(/\s+/g, ' ').trim(),
      typedPlaceProblem: (text) => (text.trim() ? null : 'Type a place first.'),
    },
    '@/lib/handBack': loadPure('src/lib/handBack.ts'),
    // 🎨 The new look's shared parts (src/components/ui): stand-ins that keep what they were given, like Button
    // above – find one by its type and call its onPress / onChangeText. TabHeader also draws its `right` buttons,
    // so a test can find and press them. Their own test is ui-kit.test.cjs.
    '@/components/ui/PillButton': { PillButton: host('PillButton') },
    '@/components/ui/CircleButton': { CircleButton: host('CircleButton') },
    '@/components/ui/TabHeader': { TabHeader: (props) => React.createElement('TabHeader', props, props.right) },
    '@/components/ui/SectionLabel': { SectionLabel: host('SectionLabel') },
    '@/components/ui/SearchPill': { SearchPill: host('SearchPill') },
    // 👯 The row of group tiles on the Chat page (components/home/GroupTiles.tsx): a stand-in that keeps what it
    // was given. The tests of the tiles themselves (chat-list.test.cjs) bring the real one.
    './GroupTiles': { GroupTiles: host('GroupTiles') },
    '@/components/Overlays': { useOverlays: () => ({ showToast: (...args) => calls.toasts.push(args) }) },
    '@/lib/auth': { useMe: () => ({ userId: 'alice', profile: { id: 'alice', username: 'alice', display_name: 'Alice' } }) },
    '@/lib/errors': { friendlyError: e => e.message || String(e) },
    // 📦 Save to Keeps (lib/useKeepPost.ts): the menu line, and what it was asked to do in calls.keeps.
    '@/lib/useKeepPost': { useKeepPost: () => (postId, kept = false, onChange) => ({
      label: kept ? '📦 Remove from Keeps' : '📦 Save to Keeps',
      onPress: () => { (calls.keeps ??= []).push([kept ? 'remove' : 'save', postId]); onChange?.(!kept); },
    }) },
    '@/lib/keeps': { isPostKept: async () => false },
    '@/lib/cleanWords': { checkClean: () => null },
    '@/lib/friends': { fetchFriends: async () => [], cachedFriends: () => null, warmFriends() {} },
    // 👥 The Follow button (components/FollowButton.tsx): a stand-in that keeps what it was given.
    '@/components/FollowButton': { FollowButton: host('FollowButton') },
    '@/lib/media': { resizePhoto: async uri => uri, videoTooBig: () => false },
    '@/lib/drop': { lateLabel: () => ({ onTime: true, text: 'On time' }), useMyDropPosts: () => 0, dropStatus: () => ({ kind: 'late', at: new Date(0), now: 0 }), dropNotYetAt: () => null },
    // 📤 The outbox (sends go out in the background): sends are only recorded here. Tests that need to see
    // "Sending…" bubbles pass outboxStore().
    '@/lib/outbox': {
      sendLater: (...args) => { calls.outbox.sendLater.push(args); return `job-${calls.outbox.sendLater.length}`; },
      queueShare: (...args) => { calls.outbox.queueShare.push(args); return { group: 'group-1', postId: args[1].post ? 'post-1' : null, postJob: args[1].post ? 'job-post' : null }; },
      useOutbox: () => [], useOutboxJob: () => null,
      retry() {}, discard: async () => {}, ackSent() {},
      whenSent: async (key) => ({ key, state: 'sent' }),
      outboxBusy: () => false, setVisibleScope() {}, getVisibleScope: () => null,
      onOutboxDone: () => () => {}, inScope: () => false, groupSize: () => 1, restoreOutbox: async () => {},
      useDropSending: () => null, dropSendingKey: () => null,
    },
    // 📤 Early uploads: recorded, and never finish by themselves.
    '@/lib/preupload': {
      prepareUpload: (...args) => { calls.preupload.prepareUpload.push(args); return { key: `early-${calls.preupload.prepareUpload.length}`, owner: args[0], uri: args[1]?.uri, folder: args[2], done: new Promise(() => {}), state: 'uploading' }; },
      discardUpload: (...args) => { calls.preupload.discardUpload.push(args); },
      markUsed: (...args) => { calls.preupload.markUsed.push(args); },
      prepareAvatar: (...args) => { calls.preupload.prepareAvatar.push(args); return { owner: args[0], uri: args[1], path: `${args[0]}/early-avatar.jpg`, done: Promise.resolve(`${args[0]}/early-avatar.jpg`), state: 'uploading' }; },
      discardAvatar: (...args) => { calls.preupload.discardAvatar.push(args); },
      markAvatarUsed() {}, cleanLeftoverUploads: async () => {}, avatarReady: (avatar) => avatar.done,
    },
    // ⚡ The extras that wait until Home is drawn (lib/startup.ts): already started in these tests, unless a test
    // passes its own.
    '@/lib/startup': { useStartupDone: () => true, startupDone: () => true, afterStartup: async () => {}, noteHomeDrawn() {}, subscribeStartup: () => () => {} },
    // No restart for a new app version while the editor or "Send to…" is open: nothing to do in tests.
    '@/lib/appUpdates': { useNoRestartWhileOpen() {}, useStayUpToDate() {}, setLoggedOutForUpdates() {} },
    '@/components/OutboxBanner': { SendingPill: host('SendingPill'), OutboxToasts: host('OutboxToasts') },
    '@/lib/chat': { sendSnap: async () => {}, sendChatPhoto: async () => {}, isChatPhoto: () => false },
    '@/lib/posts': { onPostEdited: () => () => {}, createPost: async () => ({ id: 'qa-post', drop_late_seconds: 0 }) },
    '@/lib/stories': { createStory: async () => {} },
    '@/lib/storyRings': { refreshStoryBadges: async () => {}, setStoryRings: () => {}, useStoryBadge: () => null },
    // Down now 🟢: the server doesn't have it (hidden everywhere), unless a test says so (tests/frontend/down-now.test.cjs).
    '@/lib/downNow': {
      DOWN_NOW_LIMIT: 10,
      useDownNow: () => ({ available: false, checked: true, mine: null, friends: new Map() }),
      listenForDownNow: () => () => {},
      refreshDownNow: async () => {},
      setDownNow: async () => null,
      downNowChanged() {},
      downLabel: (until, short) => (short ? '🟢 Down · 45m left' : '🟢 Down now · 45m left'),
      downTimeLeft: () => '45m left',
      serverNow: () => Date.now(),
      isDownActive: () => true,
      serverHasNoDownNow: () => false,
    },
    '@/components/DownNow': { DownNowRow: host('DownNowRow'), DownNowButton: host('DownNowButton') },
    // See who's online 🟢: the server doesn't have it (no dots, no "Online now", no switch in Settings), unless a test
    // says so (tests/frontend/online.test.cjs).
    '@/lib/online': {
      useFriendsOnline: () => new Map(),
      watchFriendsOnline: () => () => {},
      refreshFriendsOnline: async () => {},
      useOnlinePings() {},
      fetchShowOnline: async () => null,
      setShowOnline: async (_me, show) => show,
    },
    // Friends' birthdays 🎂: the server doesn't have it (no 🎂, no card, no switch in Settings), unless a test says so
    // (tests/frontend/birthdays.test.cjs). The Chat page's two birthday parts are stand-ins unless a test loads them.
    '@/lib/birthdays': {
      HAPPY_BIRTHDAY_TEXT: 'Happy birthday! 🎂',
      SAY_HAPPY_BIRTHDAY: 'birthday',
      localDay: () => '2026-11-29',
      useLocalDay: () => '2026-11-29',
      useFriendsBirthdays: () => new Set(),
      refreshFriendsBirthdays: async () => {},
      useBirthdaySharing: () => null,
      refreshBirthdaySharing: async () => {},
      fetchBirthdaySharing: async () => null,
      setBirthdaySharing: async (_me, on) => on,
    },
    '@/components/home/BirthdayCards': { BirthdayAskCard: host('BirthdayAskCard'), BirthdaysToday: host('BirthdaysToday') },
    // The one-time "friends can now see when you're on Peekaboo" card: a stand-in on the Chat page, and nothing to tell
    // (the server doesn't have it), unless a test says so.
    '@/lib/onlineNotice': { needsOnlineNotice: async () => false, markOnlineNoticeSeen() {} },
    '@/components/home/OnlineNoticeCard': { OnlineNoticeCard: host('OnlineNoticeCard') },
    // Pull up 📍: the server doesn't have it (hidden everywhere), unless a test says so (tests/frontend/pull-up.test.cjs).
    '@/lib/pullUp': {
      PULL_UP_MAX_FRIENDS: 12, PULL_UP_NOTE_MAX: 100, PULL_UP_PLACE_MAX: 60, PULL_UPS_PER_DAY: 10, PULL_UP_PEOPLE_PER_DAY: 60, PULL_UP_HOURS: 6,
      PICK_STEP_MINUTES: 15,
      usePullUps: () => ({ available: false, checked: true, list: [], waiting: 0, callingOff: [] }),
      listenForPullUps: () => () => {},
      refreshPullUps: async () => true,
      pullUpsChanged() {},
      sendPullUp: async () => 0,
      answerPullUp: async () => 'going',
      cancelPullUp: async () => {},
      reportPullUp: async () => {},
      maybeSent: () => false,
      PULL_UP_GONE: 'This pull up has ended or was called off.',
      newPullUpId: () => 'qa-pull-up',
      whenLabel: () => 'Today at 9:00 PM',
      startsIn: () => 'in 2h',
      timeLine: () => 'Today at 9:00 PM · in 2h',
      clockTime: () => '9:00 PM',
      timeChoices: () => [],
      startsAtFor: () => null,
      defaultPick: () => ({ tomorrow: false, minutes: 1260 }),
      stepPick: (pick) => pick,
      startOfLocalDay: (at = new Date()) => new Date(at.getFullYear(), at.getMonth(), at.getDate()),
      pickDaysAhead: (pick) => (pick.tomorrow ? 1 : 0),
      timePassed: () => false,
      myAnswer: () => 'waiting',
      pullUpPeople: () => ({ going: [], cant: [], waiting: [], hiddenGoing: 0, hiddenCant: 0, hiddenWaiting: 0 }),
      serverHasNoPullUps: () => false,
    },
    '@/components/PullUp': {
      PullUpButton: host('PullUpButton'), PullUpMapRow: host('PullUpMapRow'), PullUpCard: host('PullUpCard'),
      PullUpAnswerButtons: host('PullUpAnswerButtons'), usePullUpAnswer: () => ({ busy: null, answer: async () => {} }),
    },
    // Plans 📋: the server doesn't have it (hidden everywhere), unless a test says so (tests/frontend/plans.test.cjs).
    '@/lib/plans': {
      PLAN_NOTE_MAX: 100, PLANS_OPEN_MAX: 3, PLANS_PER_DAY: 10, PLAN_PUSHES_PER_DAY: 3, PLAN_HOURS: 24, PLAN_MIN_LEAD_MINUTES: 5,
      PLAN_CHANGES_MAX: 10, PLAN_SLOW_DOWN: 'Slow down – try again in a few minutes.',
      PLAN_GONE: 'This plan is over or was deleted.',
      PLANS_FULL: 'You have 3 plans up already – delete one first.',
      PLAN_TIME_WORDS: { soon: 'That time is too soon or has passed – pick a later one.', far: 'Pick a time in the next 24 hours.' },
      PLAN_COLUMNS: '',
      PICK_STEP_MINUTES: 15,
      usePlans: () => ({ available: false, checked: true, list: [], mine: [], friends: [], fresh: 0, deleting: [] }),
      listenForPlans: () => () => {},
      refreshPlans: async () => true,
      findPlan: async () => true,
      plansChanged() {},
      markPlansSeen() {},
      fetchPlans: async () => null,
      postPlan: async () => '2026-11-28T18:00:00.000Z',
      joinPlan: async () => true,
      deletePlan: async () => {},
      reportPlan: async () => {},
      maybePosted: () => false,
      newPlanId: () => 'qa-plan',
      isIn: () => false,
      planPeople: () => ({ named: [], hidden: 0 }),
      joinedLine: () => 'Be the first one in!',
      sortPlans: (list) => list,
      planTimeChoices: () => [],
      planStartsAt: () => null,
      planTimeProblem: () => null,
      planTimeLine: () => '🙌 Any time · posted just now',
      planGoneLine: () => '⌛ Disappears in 23h',
      serverHasNoPlans: () => false,
      clockTime: () => '9:00 PM',
      defaultPick: () => ({ tomorrow: false, minutes: 1260 }),
      stepPick: (pick) => pick,
      startOfLocalDay: (at = new Date()) => new Date(at.getFullYear(), at.getMonth(), at.getDate()),
      pickDaysAhead: (pick) => (pick.tomorrow ? 1 : 0),
      whenLabel: () => 'Today at 9:00 PM',
      startsIn: () => 'in 2h',
    },
    '@/components/Plans': {
      PlansHomeButton: host('PlansHomeButton'), PlansRow: host('PlansRow'), openPlansTab() {},
      PlanCard: host('PlanCard'), PlanJoinButton: host('PlanJoinButton'), usePlanJoin: () => ({ busy: false, toggle: async () => {} }),
    },
    '@/lib/guess': { postMystery: async () => {} },
    // 🕵️ Guess Who in group chats: a server without it (nothing to show, nothing to listen to).
    '@/lib/groupGuess': { fetchGroupGuesses: async () => null, subscribeToGroupGuesses: () => () => {}, postGroupGuess: async () => {} },
    '@/components/groups/GroupGuessCard': { GroupGuessCard: host('GroupGuessCard') },
    // 📊 Polls in group chats: a server without them (nothing shows as a poll, the 📊 button stays hidden), unless a
    // test says so (tests/frontend/group-chat.test.cjs loads the real helpers).
    '@/lib/groupPolls': {
      POLL_QUESTION_MAX: 120, POLL_OPTION_MAX: 40, POLL_MIN_OPTIONS: 2, POLL_MAX_OPTIONS: 4,
      POLLS_OFF: "Polls aren't available right now – try again later.",
      pollOf: () => null, isGroupPoll: () => false, pollCountsOf: (value) => (Array.isArray(value) ? value : null),
      pollPreview: (m) => m.body ?? '', cleanPollText: (text) => text.replace(/\s+/g, ' ').trim(), pollProblem: () => null,
      pollTotal: (counts) => counts.reduce((sum, n) => sum + n, 0), pollShare: () => 0, votesWord: (n) => (n === 1 ? '1 vote' : `${n} votes`),
      serverHasNoPolls: () => true, pollIsOver: () => false, pollsLastKnown: () => null,
      fetchMyPollVotes: async () => null, postGroupPoll: async () => { throw new Error('no polls here'); },
      voteGroupPoll: async () => { throw new Error('no polls here'); }, closeGroupPoll: async () => { throw new Error('no polls here'); },
    },
    '@/components/PollComposer': { PollComposer: host('PollComposer') },
    '@/components/groups/GroupPollCard': { GroupPollCard: host('GroupPollCard') },
    // 🚪 Leave / 🗑️ Delete in a group's ⋯ menu: nothing by default (tests/frontend/group-delete.test.cjs loads the real one).
    '@/components/groups/leaveOrDelete': { leaveOrDeleteOptions: () => [] },
    // 📷 A group's own picture (lib/groupPhoto.ts): no picture options and a picker that is never opened, unless a
    // test brings the real one (tests/frontend/group-photo.test.cjs). The round picture button keeps what it was given.
    '@/lib/groupPhoto': {
      GROUP_PHOTO_WORDS: { change: '📷 Change group photo', remove: 'Remove group photo', changed: 'New group photo 📷', removed: 'Group photo removed', failed: 'Could not change the photo', notSaved: "Your group is made, but its photo didn't save. Hold the group on Chat to try again." },
      groupPhotoOptions: () => [],
      changeGroupPhoto: async () => false,
      pickGroupPhoto: async () => null,
      saveGroupPhoto: async () => {},
    },
    '@/components/groups/GroupPhotoButton': { GroupPhotoButton: host('GroupPhotoButton') },
    '@/components/SocialSignIn': { SOCIAL_SIGN_IN_AVAILABLE: false, SocialSignInButtons: host('SocialSignInButtons') },
    // Peekaboo+ (payments, chat backgrounds, pinned chats): off by default, so screens look like they do without it.
    '@/lib/plus': {
      CAN_BUY_PLUS: false, usePlus: () => false, usePlusAnswer: () => 'no', hasPlus: () => false, usePersonPlus: () => false,
      // ⭐ The gold star next to names: nobody has Plus unless a test says so, and nothing is looked up.
      usePlusFor() {}, primePlus() {},
      useStorePlus: () => false, useServerPlus: () => false, refreshServerPlus: async () => {},
      configurePurchases: async () => {}, logOutPurchases: async () => {},
      getPlusPrice: async () => null, getPlusPlans: async () => [], buyPlus: async () => 'cancelled', restorePurchases: async () => 'not-found',
      openManageSubscription: async () => {},
      MANAGE_SUBSCRIPTION_URL: 'https://apps.apple.com/account/subscriptions',
      WAITING_FOR_PARENT: "Waiting for a parent to approve. You'll get Peekaboo+ as soon as it's approved.",
    },
    // Terms agreed on this phone: nothing remembered (tests that need it pass their own).
    // When Peekaboo+ ends (puts the free theme and icon back): does nothing in these tests.
    // Chat screens tell the notifications which chat is open (so its own messages don't pop up): nothing here.
    '@/lib/notifications': { useOpenChat() {} },
    '@/lib/plusLapse': { usePlusLapse() {}, endPlusExtras: async () => {} },
    // The harmful-words check (lib/dareSafety.ts, used by lives): fine unless a test says otherwise (the rules
    // themselves: tests/unit/dare-safety.test.mjs).
    '@/lib/dareSafety': { checkDare: () => null, dareProblem: () => null },
    // "How did you hear about Peekaboo?": not asked unless a test says so.
    '@/lib/heardAbout': { useNeedsHeardAbout: () => [false, () => {}], saveHeardAbout: async () => {}, HEARD_ABOUT_OPTIONS: [] },
    '@/components/HeardAbout': { HeardAbout: host('HeardAbout') },
    '@/lib/termsCache': { knownAgreed: () => false, knownAgreedAny: () => false, rememberAgreed() {}, forgetAgreed() {} },
    // The chat screens' keyboard lift: no keyboard in these tests.
    '@/lib/chatPins': { MAX_PINS: 3, pinKeyForFriend: id => `friend:${id}`, pinKeyForGroup: id => `group:${id}`, sortByPins: items => items, useChatPins: () => ({ pins: [], plus: false, toggle: async () => 'needs-plus' }) },
    // Peekaboo+ insights (profile views, rewatches, screenshots): nothing to show, and the setting is unknown.
    '@/lib/insights': {
      recordProfileView: async () => {}, fetchProfileScreenshots: async () => null, fetchMyProfileViews: async () => null, fetchShowInProfileViews: async () => null,
      setShowInProfileViews: async () => {}, recordStoryView: async () => {}, fetchStoryInsights: async () => null,
      recordScreenshot: async () => {}, useContentScreenshots: () => {}, fetchPostScreenshots: async () => null,
    },
    // Peekaboo+ extras (drop rewind, Guess Who hint): the server doesn't have them, so they stay hidden.
    '@/lib/plusExtras': {
      fetchPlusAllowances: async () => { throw new Error('plus_allowances is not on this server'); },
      fetchMysteryHints: async () => null,
      getMysteryHint: async () => '',
      shortDate: () => '',
    },
    '@/components/DropRewindOption': { DropRewindOption: host('DropRewindOption') },
    '@/lib/chatBackgrounds': { friendChatKey: id => `friend:${id}`, groupChatKey: id => `group:${id}`, useChatBackground: () => ({ plus: false, picked: null, shown: null, choose: async () => {} }) },
    '@/components/chat/ChatBackground': { ChatBackground: host('ChatBackground'), ChatInkProvider: host('ChatInkProvider'), chatInk: () => null, useChatInk: () => null },
    '@/components/chat/ChatBackgroundPicker': { ChatBackgroundPicker: host('ChatBackgroundPicker') },
    // Stickers in chat: the picker and the drawn sticker are stand-ins; Peekaboo+ stickers are the 'plus-…' ones.
    '@/components/chat/ChatSticker': { ChatSticker: host('ChatSticker') },
    '@/components/editor/StickerPicker': { StickerPicker: host('StickerPicker') },
    '@/lib/chatStickers': {
      wordStickerId: word => `word-${word.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      isKnownSticker: id => /^(plus-|word-)/.test(id) || ['googly-eyes', 'googly-eye', 'peekaboo', 'peek-bubble', 'i-see-you', 'caught'].includes(id),
      canSendSticker: (id, plus) => plus || !id.startsWith('plus-'),
      isPlusSticker: id => id.startsWith('plus-'),
      stickerName: id => id, stickerText: id => `Sticker: ${id}`,
    },
    // The list of face filters (no imports, so the real file is used).
    '@/lib/lensLooks': loadPure('src/lib/lensLooks.ts'),
    // 🎞️ Film cameras (the camera's looks and controls): the real list and sums (no imports), the phone's memory of
    // your last camera never answers (so nothing changes by itself), and stand-ins for the camera's controls, its
    // preview, the timer's countdown and the look on the editor's photo. Their own test is film-cameras.test.cjs.
    '@/lib/filmCameras': loadPure('src/lib/filmCameras.ts'),
    // Changing the photo's own colours (black and white, …): the photo as it is. Its own test: photo-colour.test.cjs.
    '@/lib/photoColour': { colourRecipe: () => '', useColouredPhoto: uri => ({ uri, onShown() {}, settled: async () => {} }) },
    '@/lib/filmSettings': { loadCameraSettings: () => new Promise(() => {}), saveCameraSettings() {} },
    '@/components/camera/FilmBar': { FilmBar: host('FilmBar') },
    '@/components/camera/filmPictures': { CAMERA_ICONS: new Proxy({}, { get: (_target, id) => `icon:${String(id)}` }) },
    '@/components/camera/FilmPreview': { FilmPreview: host('FilmPreview') },
    '@/components/camera/Countdown': { Countdown: host('Countdown') },
    '@/components/camera/FilmLayers': { FilmLayers: host('FilmLayers') },
    // 🌆 Main Character Mode's switches (no imports, so the real file is used), and the update channel: the real
    // file, which finds no channel here (like Expo Go), so the 🌆 bubble is off unless a test says otherwise.
    '@/lib/mainCharacter/config': loadPure('src/lib/mainCharacter/config.ts'),
    '@/lib/lensDiagnostics': loadPure('src/lib/lensDiagnostics.ts'),
    // How long and how big a video can be (no imports, so the real file is used).
    '@/lib/videoLimits': loadPure('src/lib/videoLimits.ts'),
    // 🌍 World map: by default the server has none of it (like the App Store app before the database update), so
    // every older screen looks the way it did. Tests for the new parts pass their own.
    '@/lib/placeNames': loadPure('src/lib/placeNames.ts'),
    '@/lib/worldMap': {
      fetchLocationSettings: async () => null, setRoughArea: async () => false, whereAmI: async () => null, locationNeverAsked: async () => false,
      useLocationSettings: () => ({ settings: null, setSettings() {}, reload() {} }),
    },
    '@/lib/mapTitle': { useMapTitle: () => ({ title: 'Earth', mapStopped() {} }) },
    '@/lib/locationIntro': { mapIntroSeen: async () => true, markMapIntroSeen: async () => {} },
    '@/lib/checkIns': {
      CHECK_IN_REACTIONS: ['❤️', '😂', '🔥', '😮', '😢', '👍'], CHECK_INS_A_DAY: 10,
      useCheckIns: () => ({ list: null, available: false, reload() {} }), fetchCheckIns: async () => null,
      useCheckInDraft: () => null, getCheckInDraft: () => null, setCheckInDraft() {}, findHere: async () => null,
      noteCheckInsChanged() {}, timeLeft: () => '23h left', checkInPhotoUrls: async () => ({}),
      fetchMapStats: async () => null, fetchRanking: async () => [],
    },
    // 📋 Copying a message's words: the real rule for which words can be copied; the copying itself is written down
    // (calls.copied) and says "copied".
    '@/lib/copyText': {
      ...loadPure('src/lib/copyText.ts', { expo: { requireOptionalNativeModule: () => null }, 'react-native': { Share: { share: async () => ({ action: 'sharedAction' }), dismissedAction: 'dismissedAction' } } }),
      copyText: async (text) => { calls.copied.push(text); return 'copied'; },
    },
    // ⚡ Peek streaks: by default the server has none (like the App Store app before the database update), so every
    // older screen looks the way it did. The words are the real ones; tests for the streak pass their own.
    '@/lib/peekStreaks': {
      ...loadPure('src/lib/peekStreaks.ts', { react: React, './supabase': { supabase: { rpc: async () => ({ data: [], error: null }) } } }),
      usePeekStreaks: () => new Map(), refreshPeekStreaks: async () => {}, onPeekMilestone: () => () => {},
    },
    // 👯 Add your friends: by default the server has no suggestions and nobody is new (like before the update), so
    // every older screen looks the way it did. The words and counts are the real ones; its own tests pass their own.
    '@/lib/friendSuggestions': {
      ...loadPure('src/lib/friendSuggestions.ts', {
        '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => {} },
        './friends': { fetchMyFriendLinks: async () => [] },
        './supabase': { supabase: {} },
      }),
      fetchFriendSuggestions: async () => [], needsAddFriendsStep: async () => false, markAddFriendsStepShown() {},
      friendsCardHidden: async () => false, hideFriendsCard() {},
    },
    // ✕ on a person you may know (the Friends tab): nobody is hidden and nothing is saved, unless a test brings the
    // real file (its own tests are friends-page.test.cjs and tests/unit/hidden-suggestions.test.mjs).
    '@/lib/hiddenSuggestions': { HIDDEN_SUGGESTIONS_MAX: 200, hiddenSuggestionIds: async () => new Set(), hideSuggestion: async () => {}, withoutHidden: async (me, list) => list },
    // 💌 Your invite card, the code on it, the bubbles of "Find your friends" and the five share buttons: stand-ins
    // that keep what they were given; every share button says it worked. Their own tests (invite-friends.test.cjs,
    // onboarding-friends.test.cjs, tests/unit/invite-apps.test.mjs) bring the real files.
    '@/components/InviteCard': { InviteCard: host('InviteCard') },
    '@/components/QrCode': { QrCode: host('QrCode') },
    '@/components/onboarding/BubbleWall': { BubbleWall: host('BubbleWall') },
    // Live friend changes on "Find your friends": nothing ever changes (its own test is onboarding-friends.test.cjs).
    '@/components/onboarding/useFriendChanges': { useFriendChanges() {} },
    '@/lib/inviteApps': {
      copyInviteLink: async () => 'copied', inviteByInstagram: async () => 'opened', inviteByWhatsApp: async () => 'opened',
      inviteBySnapchat: async () => 'opened', inviteByMessages: async () => 'opened',
    },
    // The "Find your friends" card at the top of Home (its own test is friend-suggestions.test.cjs).
    './FriendSuggestionsCard': { FriendSuggestionsCard: () => null },
    // 👀 The "friend requests waiting" banner at the top of Home (its own test is in add-friends.test.cjs).
    './FriendRequestsBanner': { FriendRequestsBanner: () => null },
    // 👀 The "update the app" card for old App Store downloads at the top of Home (its own test is update-card.test.cjs).
    './UpdateCard': { UpdateCard: () => null },
    // 👀 The "Today's drop is live" card and the Friends | Besties pills on Home: stand-ins that keep what they
    // were given (find one by its type; the pills' onChange picks a pill). Their own test is home-page.test.cjs.
    './DropLiveCard': { DropLiveCard: host('DropLiveCard') },
    './FeedPills': { FeedPills: host('FeedPills') },
    // 🔔 Asking for notifications at a good moment: by default they're allowed, so nothing is asked and Settings
    // behaves as before. The "moments" are the real ones. Its own test is notification-ask.test.cjs.
    '@/lib/moments': loadPure('src/lib/moments.ts'),
    './moments': loadPure('src/lib/moments.ts'),
    '@/lib/notificationAsk': {
      wantNotifications: async () => 'granted', startNotifications: async () => true, allowNotifications: async () => true,
      whatToAsk: async () => null, noteAsked: async () => {}, askWords: () => ({ title: '', body: '', yes: '', no: '' }),
    },
    '@/components/NotificationAsk': { NotificationAsk: () => null },
    // ⭐ The little gold star next to a Plus user's name (its own test is plus-star.test.cjs): nothing by default,
    // so every older screen looks the way it did.
    '@/components/PlusStar': { PlusStar: () => null },
    // 💗 Besties: by default this server has none (like the App Store app before the database change), so every
    // older screen looks the way it did. The "besties first" order is the real one; its own tests pass their own.
    '@/lib/besties': {
      ...loadPure('src/lib/besties.ts', {
        '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => {} },
        react: React,
        './supabase': { supabase: {} },
      }),
      useBesties: () => ({ ids: [], available: false }), refreshBesties: async () => {}, pinBestie: async () => {}, unpinBestie: async () => {},
    },
    // 👀 "Who sees this?" (All friends / Close friends / Specific people): by default this server can't share with
    // specific people yet (like the App Store app before the database change), nothing is remembered, and the label
    // on a post is the old "⭐ Close friends" one – so every older screen looks the way it did. The words and the
    // planning are the real ones. Its own tests (audience.test.cjs) pass their own.
    '@/lib/audience': audienceMock(),
    './audienceList': audienceListMock(),
    '@/components/AudiencePicker': { AudiencePicker: host('AudiencePicker') },
    '@/components/AudienceTag': {
      AudienceTag: ({ audience, style }) => (audience === 'close_friends' ? React.createElement('Text', { style }, '⭐ Close friends') : null),
    },
    // 🔗 Social links (Snapchat, Instagram, TikTok): by default this server has none (like the App Store app before the
    // database change), so every older screen looks the way it did. The cleaning and checking are the real ones.
    '@/lib/socials': {
      ...loadPure('src/lib/socials.ts', {
        'react-native': { Linking: { openURL: async () => {} } },
        './cleanWords': { checkClean: () => null },
        './profileLink': realProfileLink(),
        './supabase': { supabase: {} },
      }),
      fetchSocials: async () => null, socialsAvailable: async () => null, saveMySocials: async () => ({}), setSocialsShown: async () => {},
      openSocial: async () => {},
    },
    // 🔗 The one link on a profile: the real tidying and checking; nothing is saved or opened.
    '@/lib/profileLink': { ...realProfileLink(), saveMyLink: async () => null, openProfileLink: async () => {} },
    '@/components/SocialPills': { SocialPills: host('SocialPills') },
    // 🪙 Gold coins: the server doesn't have them (no chip, no coin buttons), unless a test says so. The coin parts
    // of other screens are stand-ins that keep what they were given (their own tests load the real ones).
    // No sponsored post is ever given; where sponsored posts would go is the real helper (plain code).
    '@/lib/coins': { gold: {}, COINS_SMALL_PRINT: 'Coins are only for use inside Peekaboo.', useCoinsHere: () => false, useCoins: () => null, refreshCoins: async () => {}, fetchNextSponsored: async () => null },
    '@/lib/sponsoredSlots': loadPure('src/lib/sponsoredSlots.ts'),
    // 👑 The rich list is switched off in the app (lib/richList.ts). Screens are loaded with it ON, like the Plans
    // tab, so its own tests keep checking the code behind the switch; rich-list-off.test.cjs checks it off.
    '@/lib/richList': { RICH_LIST_SHOWN: true },
    // 🛍️ The coin shop: you own and wear nothing and nobody else does either, unless a test says so. What the app can
    // draw is the real list (plain code); the drawn parts are stand-ins that keep what they were given.
    '@/lib/shopCatalog': loadPure('src/lib/shopCatalog.ts'),
    '@/lib/memeStickers': loadPure('src/lib/memeStickers.ts'),
    '@/lib/shop': { ...loadPure('src/lib/shopCatalog.ts'), useMyShop: () => ({ owned: new Set(), mapIcon: null, profileEffect: null, avatar: null, background: null }), fetchWornOf: async () => new Map(), fetchShop: async () => null },
    '@/components/shop/MapIcon': { MapIcon: host('MapIcon') },
    '@/components/shop/MemeSticker': { MemeSticker: host('MemeSticker') },
    '@/components/shop/ShopAvatar': { ShopAvatar: host('ShopAvatar') },
    '@/components/shop/ProfileBackground': { ProfileBackground: host('ProfileBackground'), BackgroundTile: host('BackgroundTile'), hasBackground: (id) => typeof id === 'string' && id.startsWith('bg-') },
    '@/components/shop/CoinSticker': { CoinSticker: host('CoinSticker') },
    '@/components/journal/JournalCard': { JournalCard: () => null },
    // 📓 Home's Journal tab: a stand-in that keeps what it was given (the journal's own tests are journal.test.cjs).
    '@/components/journal/JournalDesk': { JournalDesk: host('JournalDesk') },
    '@/components/shop/ProfileEffect': { ProfileEffect: (props) => React.createElement('ProfileEffect', { effect: props.effect, size: props.size }, props.children) },
    '@/components/coins/CoinChip': { CoinChip: host('CoinChip') },
    // The top bar of every coin screen: keeps what it was given and shows what a screen put at its right end.
    // (Its own test is in coin-store.test.cjs; send-coins.test.cjs loads the real one.)
    '@/components/coins/GoldHeader': { GoldHeader: (props) => React.createElement('GoldHeader', props, props.right) },
    '@/components/coins/CoinArt': { CoinIcon: host('CoinIcon'), CoinStack: host('CoinStack'), CrownIcon: host('CrownIcon'), Sparkle: host('Sparkle') },
    '@/components/coins/ProfileRichBadge': { ProfileCrown: host('ProfileCrown'), ProfileRichPill: host('ProfileRichPill') },
    '@/components/coins/ProfileSendCoins': { ProfileSendCoins: host('ProfileSendCoins') },
    // 🖼️ The camera roll button next to the message box in a 1-on-1 chat (its own test is roll-button.test.cjs).
    '@/components/chat/RollButton': { RollButton: host('RollButton') },
    '@/components/map/LocationIntro': { LocationIntro: host('LocationIntro') },
    // 🌍 The drawn 3D globe needs Skia: not on this download by default (like an older app), so the friend map shows
    // the whole world its old way. Tests for the globe pass their own.
    '@/components/globe/GlobeViewSafe': { GLOBE_AVAILABLE: false, Globe: host('Globe') },
    '@/components/map/CheckInSpotBar': { CheckInSpotBar: host('CheckInSpotBar') },
    // 📷📷 Picking several photos at once in a chat: the real rules (which ones can go, and the words).
    '@/lib/pickedMedia': loadPure('src/lib/pickedMedia.ts', { './videoLimits': loadPure('src/lib/videoLimits.ts') }),
    // 📸📸 Posts with several photos and videos: the real helpers (they are plain code), a picker that gives
    // nothing unless a test brings its own, and a stand-in for the swipe-through view.
    '@/lib/postItems': loadPure('src/lib/postItems.ts'),
    './postItems': loadPure('src/lib/postItems.ts'),
    '@/lib/newPost': loadPure('src/lib/newPost.ts', { './postItems': loadPure('src/lib/postItems.ts') }),
    '@/lib/pickForPost': { pickMoreForPost: async () => null },
    '@/components/PostCarousel': { PostCarousel: host('PostCarousel') },
    // 🎵 A song on a post: the real helpers (plain code), stand-ins for the "Add a song" row and the song strip,
    // and an app without sound unless a test brings its own.
    '@/lib/songs': loadPure('src/lib/songs.ts', {}, songsOn),
    './songs': loadPure('src/lib/songs.ts', {}, songsOn),
    '@/lib/postSong': loadPure('src/lib/postSong.ts', { react: React }),
    '@/components/AddSong': { AddSong: host('AddSong') },
    '@/components/PostSong': { PostSong: host('PostSong') },
    '@/components/FeedSong': { SongLine: host('SongLine'), SongSound: host('SongSound') },
    '@/lib/voice': { Audio: null },
    // 🔊 Your own sound (src/lib/sounds.ts): an app without the file picker unless a test brings its own; stand-ins
    // for the "Add a sound" row and the small play button; the real in-memory store for the post's sound.
    '@/lib/profileShots': profileShotsStub,
    '@/lib/sounds': soundsStub,
    './sounds': soundsStub,
    '@/lib/postSound': loadPure('src/lib/postSound.ts', { react: React, './sounds': soundsStub }),
    '@/components/AddSound': { AddSound: host('AddSound') },
    '@/components/SoundButton': { SoundButton: host('SoundButton') },
    // Sending pictures out of the app (share sheet, Save to Photos): not possible here unless a test says so.
    '@/lib/shareOut': { CAN_SHARE_FILES: false, saveOut: async () => 'not-possible', shareOut: async () => 'not-possible' },
    // The camera's own pixels for the 4 stretchy face filters: not on this download by default (like App Store
    // build 10, TestFlight 7–9, old APKs and Expo Go), so every screen looks the way it does there. Tests for the
    // new build pass their own frameAccessMock(true).
    '@/lib/frameAccess': frameAccessMock(false),
    // Lives 🔴: not on this download by default (see liveAccessMock), and the server has nothing live.
    '@/lib/liveAccess': liveAccessMock(false),
    '@/lib/lives': livesMock(),
    '@/lib/liveExit': { setLiveExit: () => () => {}, leaveLiveNow: async () => {}, openUnlessLive: (open) => open() },
    '@/lib/livePermissions': { ensureLivePermissions: async () => 'ok', openPhoneSettings() {}, LIVE_PERMISSION_WORDS: 'Peekaboo needs your camera and microphone so friends can see and hear you' },
    '@/components/live/GoLiveSheet': { GoLiveSheet: host('GoLiveSheet') },
    // App icons (a native part only new iPhone downloads have): off by default, like Expo Go.
    '@/lib/appIcons': {
      CAN_CHANGE_APP_ICON: false,
      APP_ICONS: [
        { key: 'classic', name: null, label: 'Classic', plus: false, preview: 1 },
        { key: 'midnight', name: 'Midnight', label: 'Midnight', plus: true, preview: 2 },
      ],
      currentAppIcon: () => 'classic',
      setAppIcon: async () => {},
    },
  };
  for (const name of componentNames) modules[`@/components/${name === 'VideoClip' ? 'VideoClipSafe' : name}`] = { [name]: host(name) };
  // The "Sending…" bubble is the real one (it has no imports but React Native and the theme).
  // (An older revision without it – QA_ORIGINAL=1 – simply doesn't get it.)
  if (!SHARED_REAL.includes(relative)) {
    try {
      pendingBubble = pendingBubble ?? loadScreen('src/components/chat/PendingBubble.tsx').exports;
      modules['@/components/chat/PendingBubble'] = pendingBubble;
    } catch {
      pendingBubble = null;
    }
    try {
      swipeToReply = swipeToReply ?? loadScreen('src/components/SwipeToReply.tsx', {
        'react-native-gesture-handler': gestureStandIn(),
        'react-native-worklets': workletsStandIn(),
      }).exports;
      modules['@/components/SwipeToReply'] = swipeToReply;
    } catch {
      swipeToReply = null;
    }
  }
  Object.assign(modules, overrides);
  // ⭐ A test that brings its own '@/lib/plus' (who has Plus) still gets the two "look these people up" helpers, as
  // do-nothings, unless it gives its own.
  if (modules['@/lib/plus'] && (!modules['@/lib/plus'].usePlusFor || !modules['@/lib/plus'].primePlus)) {
    modules['@/lib/plus'] = { usePlusFor() {}, primePlus() {}, ...modules['@/lib/plus'] };
  }
  // 🔎 The search box over your friends ("Send to…") uses the real filter, also when a test brings its own friends.
  if (modules['@/lib/friends'] && !modules['@/lib/friends'].filterPeople) {
    modules['@/lib/friends'] = { ...modules['@/lib/friends'], filterPeople: realFilterPeople() };
  }
  // 👥 Followers: unless a test brings its own, the real lib/follows.ts on a server without follows yet, talking to
  // this test's '@/lib/friends' (see followsLib).
  if (!('@/lib/follows' in overrides)) modules['@/lib/follows'] = followsLib(modules['@/lib/friends']);
  const source = readSource(relative);
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  const module = { exports: {} };
  const context = vm.createContext({
    module, exports: module.exports, console,
    setTimeout: timers === 'real'
      ? (callback, ms, ...args) => { calls.timers.push(callback); return setTimeout(callback, ms, ...args); }
      : callback => { calls.timers.push(callback); return calls.timers.length; },
    clearTimeout: timers === 'real' ? id => clearTimeout(id) : id => { calls.clearedTimers.add(id); },
    setInterval: (callback, ms) => { const id = Symbol('interval'); calls.intervals.set(id, callback); calls.intervalMs.set(id, ms); return id; }, clearInterval: id => { calls.intervals.delete(id); calls.intervalMs.delete(id); },
    require: id => {
      if (!(id in modules)) throw new Error(`Missing isolated test mock for ${id}`);
      return modules[id];
    },
  });
  vm.runInContext(compiled, context, { filename: relative });
  return { Component: module.exports.default, exports: module.exports, calls, modules, getBinding: name => vm.runInContext(name, context) };
}

async function renderScreen(screen) {
  let tree;
  await renderer.act(async () => { tree = renderer.create(React.createElement(screen.Component)); });
  return tree;
}
async function act(callback) { await renderer.act(async () => { await callback(); }); }
function textOf(node) { return typeof node === 'string' ? node : node.children?.map(textOf).join('') || ''; }
function button(tree, title) { return tree.root.findAllByType('Button').find(node => node.props.title === title || (title instanceof RegExp && title.test(node.props.title))); }
function option(tree, title) { return tree.root.findAllByType('Pressable').find(node => textOf(node).startsWith(title) || node.findAllByType('Text').some(child => textOf(child) === title)); }
async function unmount(tree) { await act(() => tree.unmount()); }

module.exports = { React, renderer, movingStandIn, loadScreen, loadPure, cleanWordsOn, songsOn, plansTabOn, soundsStub, profileShotsStub, followsLib, followsServer, noFollowsServer, realProfileLink, renderScreen, act, textOf, button, option, unmount, readSource, host, frameAccessMock, liveAccessMock, livesMock, outboxStore, reanimatedStandIn, gestureStandIn, workletsStandIn, audienceMock, audienceListMock };

