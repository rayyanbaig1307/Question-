const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, loadPure, act, textOf, unmount, host, readSource } = require('./harness.cjs');

// A stand-in that remembers its name, so a test can tell which button a row was given.
const part = (name) => Object.assign(host(name), { part: name });

// 👯 "Find your friends" – the first step for a new account (7 Dec 2026): src/app/(app)/onboarding/friends.tsx
// and the wall of bubbles above its title (src/components/onboarding/BubbleWall.tsx).
// On it: "Skip", the bubbles, the title, the people asking to follow you and people you may know (each with a
// Follow button), a search box for a username, "Next", and the promise that your contacts never leave your phone.
// The screen and the wall are the real files; the server and the shared buttons are stand-ins.

const ALICE = 'alice'; // the person logged in
const person = (id, name) => ({ id, username: id, display_name: name ?? id[0].toUpperCase() + id.slice(1), avatar_path: null });
const link = (id, requester, addressee, status) => ({
  id, requester_id: requester, addressee_id: addressee, status, created_at: '2026-12-07T10:00:00Z',
  requester: person(requester), addressee: person(addressee),
});
const suggestion = (id, mutual = 1, reason = 'mutual') => ({ person: person(id), mutual, reason });
const flush = () => act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
const flat = (style) => [style].flat(Infinity).reduce((all, part) => ({ ...all, ...(part || {}) }), {});
// What the screen hands over is made inside the test's sandbox: this turns it into plain values to compare.
const plain = (value) => JSON.parse(JSON.stringify(value));
// The nearest box of this kind around something on the screen.
function around(node, type) {
  let at = node.parent;
  while (at && at.type !== type) at = at.parent;
  return at;
}
// Theme colors by name ("card", "pink"…) and the real sizes, so a test can check spacing.
const theme = {
  colors: new Proxy({}, { get: (_target, name) => String(name) }),
  font: { title: { fontSize: 28 }, body: { fontSize: 16 }, small: { fontSize: 13 } },
  radius: { sm: 10, md: 16, lg: 24, pill: 999 },
  space: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
  avatarTint: (name) => `tint(${name})`,
};
// A failed load is written to the log by the screen; that is expected in a few tests, so it is kept out of the output.
async function quietly(work) {
  const warn = console.warn;
  console.warn = () => {};
  try { await work(); } finally { console.warn = warn; }
}

// The screen with a pretend server and a pretend phone. `state` can be changed by a test while the screen is open.
function loadStep({ me = ALICE, links = [], suggestions = [], found = [], hidden = [], width = 320, height = 568, insets = { top: 0, bottom: 0 } } = {}) {
  const calls = { routes: [], linkLoads: 0, suggestionAsks: [], hiddenAsks: [], searches: [], plus: [], changed: 0, waits: [], listens: [] };
  // `friendChange`: what the screen asked to run when the server says one of your friendships changed (null while
  // it is not listening). A test calls it to play such a change.
  const state = { links, suggestions, found, hidden, focused: true, friendChange: null, linksFail: false, suggestionsFail: false, searchFail: false, searchWait: null };
  const shared = {
    'react-native': {
      ...Object.fromEntries(['View', 'Text', 'ScrollView', 'ActivityIndicator'].map((name) => [name, host(name)])),
      StyleSheet: { create: (value) => value },
      useWindowDimensions: () => ({ width, height }),
    },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ left: 0, right: 0, ...insets }) },
    '@/theme': theme,
  };
  const wall = loadScreen('src/components/onboarding/BubbleWall.tsx', shared);
  const screen = loadScreen('src/app/(app)/onboarding/friends.tsx', {
    ...shared,
    'expo-router': {
      router: Object.fromEntries(['replace', 'push', 'back', 'dismissTo'].map((name) => [name, (...args) => calls.routes.push([name, ...args])])),
      useIsFocused: () => state.focused,
    },
    '@/components/FollowButton': { FollowButton: part('FollowButton') },
    '@/components/PersonRow': { PersonRow: host('PersonRow') },
    // The Friends tab's rows and buttons, used for the people under "Quick Add".
    '@/components/home/friends/PersonLine': { PersonLine: host('PersonLine') },
    '@/components/home/friends/FollowPill': { FollowPill: part('FollowPill') },
    '@/components/onboarding/BubbleWall': wall.exports,
    // Live friend changes (its own test is further down, with a pretend server): who listens, and whether.
    '@/components/onboarding/useFriendChanges': {
      useFriendChanges: (who, active, onChange) => {
        calls.listens.push([who, active]);
        state.friendChange = active ? onChange : null;
      },
    },
    '@/lib/auth': { useMe: () => ({ userId: me, profile: { id: me, username: me, display_name: 'Alice A' } }) },
    // The real helpers (who is who in a friendship); the server's part is pretend.
    '@/lib/friends': {
      ...loadPure('src/lib/friends.ts', { react: React, './supabase': { supabase: {} }, './moments': loadPure('src/lib/moments.ts') }),
      fetchMyFriendLinks: async (who) => {
        calls.linkLoads += 1;
        assert.equal(who, me);
        if (state.linksFail) throw new Error('no signal');
        return state.links;
      },
      searchUsers: async (query, who) => {
        calls.searches.push([query, who]);
        if (state.searchWait) await state.searchWait;
        if (state.searchFail) throw new Error('no signal');
        return typeof state.found === 'function' ? state.found(query) : state.found;
      },
      friendsChanged: () => { calls.changed += 1; },
    },
    '@/lib/friendSuggestions': {
      ...loadPure('src/lib/friendSuggestions.ts', {
        '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => {} },
        './friends': { fetchMyFriendLinks: async () => [] },
        './supabase': { supabase: {} },
      }),
      fetchFriendSuggestions: async (who, howMany) => {
        calls.suggestionAsks.push([who, howMany]);
        if (state.suggestionsFail) throw new Error('no signal');
        return state.suggestions;
      },
    },
    // The people you hid with ✕ on the Friends tab (saved on this phone only).
    '@/lib/hiddenSuggestions': { hiddenSuggestionIds: async (who) => { calls.hiddenAsks.push(who); return new Set(state.hidden); } },
    '@/lib/plus': { usePlusFor: (ids) => { calls.plus = [...ids]; } },
  });
  // The wait before a search is written down (how long), and still only runs when a test says so.
  const inside = screen.getBinding('globalThis');
  const recorded = inside.setTimeout;
  inside.setTimeout = (callback, ms) => { calls.waits.push(ms); return recorded(callback, ms); };
  return { screen, wall, calls, state };
}

async function open(setup) {
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(setup.screen.Component)); });
  await flush();
  const all = (type) => tree.root.findAllByType(type);
  return {
    tree,
    redraw: async () => { await act(async () => { tree.update(React.createElement(setup.screen.Component)); }); await flush(); },
    all,
    pill: (title) => all('PillButton').find((node) => node.props.title === title),
    texts: () => all('Text').map(textOf),
    // The people on the screen: search results (PersonRow + FollowButton) or, when not searching, the people you
    // may know (PersonLine + FollowPill). The two lists are never on screen at the same time.
    rows: () => [...all('PersonRow'), ...all('PersonLine')].map((node) => ({
      kind: node.type,
      who: node.props.person.id,
      note: node.props.note,
      button: node.props.right.props,
      buttonType: node.props.right.type.part,
    })),
    search: () => tree.root.findByType('SearchPill').props,
    labels: () => all('SectionLabel').map((node) => node.props.title),
    // Type in the search box, then let the short wait run out.
    async type(text) {
      await act(() => tree.root.findByType('SearchPill').props.onChangeText(text));
    },
    async waitOver() {
      await act(() => setup.screen.calls.timers.at(-1)());
      await flush();
    },
    close: () => unmount(tree),
  };
}

test('the words on the screen: Skip, the title, a line in our words, the search box, Next and the promise', async () => {
  const setup = loadStep();
  const view = await open(setup);
  try {
    // "Skip" – a small, quiet pill at the top right.
    const skip = view.pill('Skip');
    assert.equal(skip.props.tone, 'soft');
    assert.equal(skip.props.small, true);
    assert.equal(flat(around(skip, 'View').props.style).justifyContent, 'flex-end');

    // The title is a heading for screen readers.
    const title = view.all('Text').find((node) => textOf(node) === 'Find your friends on Peekaboo');
    assert.equal(title.props.accessibilityRole, 'header');
    assert.ok(view.texts().includes("Follow the people you know. When they follow you back, you're friends!"));

    assert.equal(view.search().placeholder, 'Search by username');
    assert.equal(view.search().label, 'Search by username');
    assert.equal(view.search().value, '');

    // "Next" is the main button (the default tone), full size.
    const next = view.pill('Next');
    assert.equal(next.props.tone, undefined);
    assert.equal(next.props.small, undefined);

    // The promise: the lock is only for the eyes, a screen reader hears the words.
    const promise = view.all('Text').find((node) => textOf(node) === '🔒 Your contacts never leave your phone');
    assert.equal(promise.props.accessibilityLabel, 'Your contacts never leave your phone');

    // Only those two buttons – nothing about allowing or picking contacts.
    assert.deepEqual(view.all('PillButton').map((node) => node.props.title), ['Skip', 'Next']);
    const everything = view.texts().join(' ');
    assert.doesNotMatch(everything, /allow contacts|pick contacts|phone number|unblur/i);

    // Big text: every line of words may grow, but only so far; nothing has a fixed height.
    // (The emoji in the bubbles don't grow at all, so they stay inside their bubble.)
    for (const node of view.all('Text')) assert.ok(node.props.maxFontSizeMultiplier <= 1.5 || node.props.allowFontScaling === false, textOf(node));
    // The whole screen scrolls (a small phone, big text), and a tap on a button works while the keyboard is up.
    const scroll = view.all('ScrollView')[0];
    assert.equal(scroll.props.keyboardShouldPersistTaps, 'handled');
    assert.equal(flat(scroll.props.contentContainerStyle).flexGrow, 1);
  } finally { await view.close(); }
});

test('Skip and Next both go on to your invite card, in place of this screen', async () => {
  for (const title of ['Skip', 'Next']) {
    const setup = loadStep({ suggestions: [suggestion('ben')] });
    const view = await open(setup);
    try {
      await act(() => view.pill(title).props.onPress());
      assert.deepEqual(plain(setup.calls.routes), [['replace', { pathname: '/invite-friends', params: { first: '1' } }]], title);
    } finally { await view.close(); }
  }
});

test('the people asking to follow you come first ("Wants to follow you"), then people you may know – each with a small Follow button', async () => {
  const setup = loadStep({
    links: [
      link('l1', 'zoe', ALICE, 'pending'), // Zoe added you
      link('l2', ALICE, 'omar', 'pending'), // you asked Omar
      link('l3', 'kim', ALICE, 'accepted'), // Kim is a friend already
    ],
    // The server also suggests Zoe: she is shown once, as someone who added you.
    suggestions: [suggestion('ben', 3), suggestion('zoe', 1), suggestion('cara', 0, 'invite'), suggestion('dan', 1)],
  });
  const view = await open(setup);
  try {
    assert.deepEqual(setup.calls.suggestionAsks, [[ALICE, undefined]], 'the server picks who you may know');
    assert.deepEqual(view.labels(), ['Quick Add']);
    assert.deepEqual(view.rows().map((row) => [row.who, row.note]), [
      ['zoe', 'Wants to follow you'],
      ['ben', '3 friends in common'],
      ['cara', 'From an invite link'],
      ['dan', '1 friend in common'],
    ]);
    // Zoe gets Accept / ✕ (the button knows from "asked_you"); the others get Follow.
    const [zoe, ben] = view.rows();
    assert.deepEqual(plain(zoe.button.relation), { kind: 'asked_you', youFollow: null, linkId: 'l1' });
    assert.deepEqual(plain(ben.button.relation), { kind: 'none' });
    // The Friends tab's rows (they fit a 320-wide phone: the name gets shorter first), with no ✕ to hide anyone.
    for (const row of view.rows()) {
      assert.equal(row.kind, 'PersonLine');
      assert.equal(row.buttonType, 'FollowPill');
      assert.equal(row.button.person.id, row.who);
      assert.equal(row.button.onHide, undefined);
    }
    // ⭐ One question about Peekaboo+ for everyone on the screen.
    assert.deepEqual(setup.calls.plus, ['zoe', 'ben', 'cara', 'dan']);
  } finally { await view.close(); }
});

test('someone you hid with ✕ on the Friends tab stays hidden here too – in the list and in the bubbles', async () => {
  const setup = loadStep({
    height: 844,
    links: [link('l1', 'zoe', ALICE, 'pending')],
    suggestions: [suggestion('ben'), suggestion('cara'), suggestion('zoe'), suggestion('dan')],
    // Zoe is hidden as a suggestion, but she added you: her request still shows (requests are never hidden).
    hidden: ['cara', 'zoe'],
  });
  const view = await open(setup);
  try {
    assert.deepEqual(setup.calls.hiddenAsks, [ALICE], 'your own list, on this phone');
    assert.deepEqual(view.rows().map((row) => [row.who, row.note]), [
      ['zoe', 'Wants to follow you'],
      ['ben', '1 friend in common'],
      ['dan', '1 friend in common'],
    ]);
    assert.deepEqual(plain(view.tree.root.findByType(setup.wall.exports.BubbleWall).props.people.map((who) => who.id)), ['zoe', 'ben', 'dan']);
    assert.deepEqual(setup.calls.plus, ['zoe', 'ben', 'dan']);
  } finally { await view.close(); }
});

test('after Follow the person stays where they were and the button shows what the server has', async () => {
  const setup = loadStep({ suggestions: [suggestion('ben'), suggestion('cara')] });
  const view = await open(setup);
  try {
    const loadsBefore = setup.calls.linkLoads;
    // The button did its work (the server now has your request) and tells the screen. The button itself keeps the
    // server's answer until the list says something else (components/home/friends/FollowPill.tsx).
    setup.state.links = [link('new', ALICE, 'ben', 'pending')];
    await act(() => view.rows()[0].button.onChanged());
    await flush();
    assert.equal(setup.calls.linkLoads, loadsBefore + 1, 'your follows are loaded again');
    assert.deepEqual(view.rows().map((row) => row.who), ['ben', 'cara'], 'nobody jumps around');
    assert.deepEqual(plain(view.rows()[0].button.relation), { kind: 'requested', linkId: 'new' });
    assert.equal(setup.calls.suggestionAsks.length, 1, 'the list of people is not asked for again');

    // A public grown-up who already follows you: you're friends straight away.
    setup.state.links = [link('new', ALICE, 'ben', 'pending'), link('new2', ALICE, 'cara', 'accepted')];
    await act(() => view.rows()[1].button.onChanged());
    await flush();
    assert.deepEqual(plain(view.rows()[1].button.relation), { kind: 'friends', linkId: 'new2' });
  } finally { await view.close(); }
});

test('nobody to show (no birthday saved, an older server, or nobody yet): a friendly line, and search and Next still work', async () => {
  for (const suggestions of [null, []]) {
    const setup = loadStep({ suggestions });
    const view = await open(setup);
    try {
      assert.deepEqual(view.rows(), []);
      assert.deepEqual(view.labels(), []);
      assert.ok(view.texts().includes("Nobody to show yet. Search for a friend's username, or tap Next to invite your friends."));
      assert.equal(view.all('ActivityIndicator').length, 0, 'no spinner left');
      assert.equal(view.search().placeholder, 'Search by username');
      await act(() => view.pill('Next').props.onPress());
      assert.deepEqual(plain(setup.calls.routes), [['replace', { pathname: '/invite-friends', params: { first: '1' } }]]);
    } finally { await view.close(); }
  }
});

test('a load that fails does not spin forever: the friendly line shows, and Next still works', async () => {
  await quietly(async () => {
    const setup = loadStep({ suggestions: [suggestion('ben')] });
    setup.state.linksFail = true;
    setup.state.suggestionsFail = true;
    const view = await open(setup);
    try {
      assert.equal(view.all('ActivityIndicator').length, 0);
      assert.ok(view.texts().some((text) => text.startsWith('Nobody to show yet.')));
      assert.ok(view.pill('Next'));
    } finally { await view.close(); }
  });
});

test('a spinner shows until both your friends and the people you may know are in', async () => {
  let letGo;
  const setup = loadStep({ suggestions: [suggestion('ben')] });
  const original = setup.screen.modules['@/lib/friendSuggestions'].fetchFriendSuggestions;
  setup.screen.modules['@/lib/friendSuggestions'].fetchFriendSuggestions = async (...args) => {
    await new Promise((resolve) => { letGo = resolve; });
    return original(...args);
  };
  const view = await open(setup);
  try {
    assert.equal(view.all('ActivityIndicator').length, 1);
    assert.deepEqual(view.rows(), []);
    assert.equal(view.texts().some((text) => text.startsWith('Nobody to show yet.')), false, 'not "nobody" while still loading');
    await act(() => letGo());
    await flush();
    assert.equal(view.all('ActivityIndicator').length, 0);
    assert.deepEqual(view.rows().map((row) => row.who), ['ben']);
  } finally { await view.close(); }
});

test('search: a short wait, then usernames from the server, each with the right button', async () => {
  const setup = loadStep({
    links: [link('l1', 'sam', ALICE, 'accepted')],
    suggestions: [suggestion('ben')],
    found: [person('sam'), person('samira')],
  });
  const view = await open(setup);
  try {
    await view.type('@Sam');
    // The top part steps aside while you search, so the people found are right under the box.
    assert.equal(view.all('Text').some((node) => textOf(node) === 'Find your friends on Peekaboo'), false);
    assert.equal(view.all(setup.wall.exports.BubbleWall).length, 0);
    assert.equal(view.search().value, '@Sam');
    // Nothing is asked yet: a spinner, and a 300 ms wait.
    assert.deepEqual(setup.calls.searches, []);
    assert.equal(view.all('ActivityIndicator').length, 1);
    assert.equal(setup.calls.waits.at(-1), 300);

    await view.waitOver();
    assert.deepEqual(setup.calls.searches, [['Sam', ALICE]], 'the @ in front is dropped');
    assert.deepEqual(view.labels(), ['Results']);
    assert.deepEqual(view.rows().map((row) => row.who), ['sam', 'samira']);
    assert.deepEqual(plain(view.rows()[0].button.relation), { kind: 'friends', linkId: 'l1' });
    assert.deepEqual(plain(view.rows()[1].button.relation), { kind: 'none' });
    assert.equal(view.rows()[1].kind, 'PersonRow');
    assert.equal(view.rows()[1].buttonType, 'FollowButton');
    assert.equal(view.rows()[1].button.small, true);
    // ⭐ The people found are asked about too (with the ones the box will show again when it is emptied).
    assert.deepEqual(setup.calls.plus, ['sam', 'samira', 'ben']);
    // Skip and Next are still there while you search.
    assert.ok(view.pill('Skip'));
    assert.ok(view.pill('Next'));

    // Emptying the box brings the top part and the people you may know back.
    await view.type('');
    assert.ok(view.all('Text').some((node) => textOf(node) === 'Find your friends on Peekaboo'));
    assert.deepEqual(view.rows().map((row) => row.who), ['ben']);
  } finally { await view.close(); }
});

test('search: nobody found says so in a friendly way; a search that fails ends the same way', async () => {
  const setup = loadStep({ found: [] });
  const view = await open(setup);
  try {
    await view.type('nobodyhere');
    await view.waitOver();
    assert.ok(view.texts().some((text) => text.replace(/\s+/g, ' ') === "Nobody called @nobodyhere. Check the spelling – or they're not on Peekaboo yet. You can invite them on the next step."));
    assert.equal(view.all('ActivityIndicator').length, 0);
    assert.deepEqual(view.rows(), []);

    await quietly(async () => {
      setup.state.searchFail = true;
      await view.type('other');
      await view.waitOver();
      assert.ok(view.texts().some((text) => text.startsWith('Nobody called @other.')));
      assert.equal(view.all('ActivityIndicator').length, 0, 'no spinner left after a failed search');
    });
  } finally { await view.close(); }
});

test('search: only the answer for what is typed now counts – an older answer that comes late is dropped', async () => {
  let letGo;
  const setup = loadStep({ found: (query) => [person(`${query}_found`)] });
  const view = await open(setup);
  try {
    setup.state.searchWait = new Promise((resolve) => { letGo = resolve; });
    await view.type('ab');
    await act(() => setup.screen.calls.timers.at(-1)());
    // Before the server answered "ab", you typed on.
    setup.state.searchWait = null;
    await view.type('abc');
    await view.waitOver();
    assert.deepEqual(view.rows().map((row) => row.who), ['abc_found']);
    // Now the old answer arrives: it changes nothing.
    await act(() => letGo());
    await flush();
    assert.deepEqual(view.rows().map((row) => row.who), ['abc_found']);
    assert.deepEqual(setup.calls.searches.map(([query]) => query), ['ab', 'abc']);
  } finally { await view.close(); }
});

// A friendship changes on the server while the screen is open (the live update comes in).
async function friendChangeArrives(setup) {
  assert.equal(typeof setup.state.friendChange, 'function', 'the screen is listening');
  await act(() => setup.state.friendChange());
  await flush();
}

test('live: when someone adds you while the screen is open, your friends load again – fresh from the server', async () => {
  const setup = loadStep({ suggestions: [suggestion('ben')] });
  const view = await open(setup);
  try {
    assert.deepEqual(setup.calls.listens.at(-1), [ALICE, true], 'it listens while the screen is showing');
    assert.equal(setup.calls.linkLoads, 1);
    assert.equal(setup.calls.changed, 0);

    // Zoe adds you.
    setup.state.links = [link('l9', 'zoe', ALICE, 'pending')];
    await friendChangeArrives(setup);
    assert.equal(setup.calls.linkLoads, 2);
    assert.equal(setup.calls.changed, 1, 'a load from before the change is not reused');
    assert.deepEqual(view.rows().map((row) => [row.who, row.note]), [['zoe', 'Wants to follow you'], ['ben', '1 friend in common']]);

    // Drawing again with nothing new asks the server nothing.
    await view.redraw();
    assert.equal(setup.calls.linkLoads, 2);
  } finally { await view.close(); }
});

test('live: when someone accepts your request while the screen is open, their button says you are friends – never "Requested"', async () => {
  // You asked Ben (in the list of people you may know) and Sam (found with the search box).
  const setup = loadStep({
    links: [link('l1', ALICE, 'ben', 'pending'), link('l2', ALICE, 'sam', 'pending')],
    suggestions: [suggestion('ben'), suggestion('cara')],
    found: [person('sam')],
  });
  const view = await open(setup);
  try {
    assert.deepEqual(plain(view.rows()[0].button.relation), { kind: 'requested', linkId: 'l1' });

    // Ben says yes. Nobody new is waiting for YOUR answer, but the screen still hears about it and loads again.
    // (Before, "Requested" stayed, and "Cancel request" on it would have removed the new friendship.)
    setup.state.links = [link('l1', ALICE, 'ben', 'accepted'), link('l2', ALICE, 'sam', 'pending')];
    await friendChangeArrives(setup);
    assert.equal(setup.calls.changed, 1, 'a load from before the change is not reused');
    assert.deepEqual(view.rows().map((row) => row.who), ['ben', 'cara'], 'nobody jumps around');
    assert.deepEqual(plain(view.rows()[0].button.relation), { kind: 'friends', linkId: 'l1' });
    assert.deepEqual(plain(view.rows()[1].button.relation), { kind: 'none' });

    // The same while you search: Sam says yes.
    await view.type('sam');
    await view.waitOver();
    assert.deepEqual(plain(view.rows()[0].button.relation), { kind: 'requested', linkId: 'l2' });
    setup.state.links = [link('l1', ALICE, 'ben', 'accepted'), link('l2', ALICE, 'sam', 'accepted')];
    await friendChangeArrives(setup);
    assert.deepEqual(plain(view.rows()[0].button.relation), { kind: 'friends', linkId: 'l2' });

    // Someone says no (or unfriends you): the button goes back to Add.
    setup.state.links = [link('l1', ALICE, 'ben', 'accepted')];
    await friendChangeArrives(setup);
    assert.deepEqual(plain(view.rows()[0].button.relation), { kind: 'none' });
  } finally { await view.close(); }
});

// The real live listener (src/components/onboarding/useFriendChanges.ts) with a pretend server.
function loadListener() {
  const channels = [];
  const supabase = {
    channel(name) {
      const channel = {
        name, listeners: [], subscribed: false, removed: false,
        on(kind, filter, callback) { channel.listeners.push({ kind, filter, callback }); return channel; },
        subscribe() { channel.subscribed = true; return channel; },
      };
      channels.push(channel);
      return channel;
    },
    removeChannel(channel) { channel.removed = true; },
  };
  const hook = loadScreen('src/components/onboarding/useFriendChanges.ts', { '@/lib/supabase': { supabase } }).exports;
  // A tiny screen that only listens.
  const Listening = ({ me, active, onChange }) => { hook.useFriendChanges(me, active, onChange); return null; };
  return { channels, Listening };
}

test('the live listener: every change to your friendships and follows while the screen shows, each with its own channel', async () => {
  const { channels, Listening } = loadListener();
  const heard = [];
  const onChange = () => heard.push('changed');
  let first;
  let second;
  await act(async () => { first = renderer.create(React.createElement(Listening, { me: ALICE, active: false, onChange })); });
  try {
    assert.equal(channels.length, 0, 'nothing while another screen is on top');

    await act(async () => { first.update(React.createElement(Listening, { me: ALICE, active: true, onChange })); });
    // Two channels: friendships, and follows on their own (a server without follows can't break the first).
    assert.equal(channels.length, 2);
    const [channel, follows] = channels;
    assert.match(channel.name, /^onboarding-friends-alice-\d+$/);
    assert.match(follows.name, /^onboarding-follows-alice-\d+$/);
    assert.equal(channel.subscribed, true);
    assert.equal(follows.subscribed, true);
    // Any change (asked, accepted, said no, unfollowed) – the server only sends yours.
    assert.deepEqual(plain(channel.listeners.map(({ kind, filter }) => [kind, filter])), [
      ['postgres_changes', { event: '*', schema: 'public', table: 'friendships' }],
    ]);
    assert.deepEqual(plain(follows.listeners.map(({ kind, filter }) => [kind, filter])), [
      ['postgres_changes', { event: '*', schema: 'public', table: 'follows' }],
    ]);
    channel.listeners[0].callback({ eventType: 'UPDATE' });
    channel.listeners[0].callback({ eventType: 'DELETE' });
    follows.listeners[0].callback({ eventType: 'INSERT' });
    assert.deepEqual(heard, ['changed', 'changed', 'changed']);

    // A second listener at the same time gets channels of its own (two on one name would crash the app).
    await act(async () => { second = renderer.create(React.createElement(Listening, { me: ALICE, active: true, onChange })); });
    assert.equal(channels.length, 4);
    assert.equal(new Set(channels.map((each) => each.name)).size, 4);

    // Another screen on top: it stops listening.
    await act(async () => { first.update(React.createElement(Listening, { me: ALICE, active: false, onChange })); });
    assert.equal(channels[0].removed, true);
    assert.equal(channels[1].removed, true);
    assert.equal(channels[2].removed, false);
    assert.equal(channels[3].removed, false);
  } finally {
    await unmount(first);
    if (second) await unmount(second);
  }
  // Closed: nothing is left listening.
  assert.ok(channels.every((channel) => channel.removed));
});

test('nothing is loaded or listened to while another screen is on top; coming back loads again', async () => {
  const setup = loadStep({ suggestions: [suggestion('ben')] });
  setup.state.focused = false;
  const view = await open(setup);
  try {
    assert.equal(setup.calls.linkLoads, 0);
    assert.deepEqual(setup.calls.suggestionAsks, []);
    assert.deepEqual(setup.calls.listens.at(-1), [ALICE, false]);
    assert.equal(setup.state.friendChange, null, 'not listening');

    setup.state.focused = true;
    await view.redraw();
    assert.equal(setup.calls.linkLoads, 1);
    assert.equal(setup.calls.suggestionAsks.length, 1);
    assert.deepEqual(setup.calls.listens.at(-1), [ALICE, true]);
    assert.deepEqual(view.rows().map((row) => row.who), ['ben']);
  } finally { await view.close(); }
});

// ---------------------------------------------------------------------------
// The wall of bubbles
// ---------------------------------------------------------------------------

// The boxes drawn right inside a box (looking through the stand-in wrappers around each of them).
function inside(node) {
  return node.children.filter((child) => typeof child !== 'string').map((child) => {
    let at = child;
    while (typeof at.type !== 'string') at = at.children[0];
    return at;
  });
}
function wallOf(view, setup) {
  const wall = view.tree.root.findByType(setup.wall.exports.BubbleWall);
  const box = wall.findAllByType('View')[0];
  const rows = inside(box);
  const bubbles = rows.map(inside);
  return { props: wall.props, box, rows, bubbles, faces: wall.findAllByType('Avatar'), emoji: wall.findAllByType('Text').map(textOf) };
}

test('the bubbles are decoration: hidden from screen readers, not tappable, and they fit a 320-wide phone', async () => {
  const setup = loadStep({ width: 320, height: 568 });
  const view = await open(setup);
  try {
    const wall = wallOf(view, setup);
    assert.equal(wall.box.props.accessibilityElementsHidden, true);
    assert.equal(wall.box.props.importantForAccessibility, 'no-hide-descendants');
    assert.equal(wall.box.props.pointerEvents, 'none');

    // A short phone gets 2 rows of 5, so the title and the list start higher up.
    assert.equal(wall.props.rows, 2);
    assert.deepEqual(wall.bubbles.map((row) => row.length), [5, 5]);
    // The wall gets the screen's width without the side margins, and its rows fit inside that.
    assert.equal(wall.props.width, 320 - 16 * 2);
    for (const row of wall.rows) {
      const gap = flat(row.props.style).gap;
      const widths = inside(row).map((bubble) => flat(bubble.props.style).width);
      assert.ok(widths.reduce((sum, wide) => sum + wide, 0) + gap * 4 <= 288, `${widths} + gaps`);
      for (const wide of widths) assert.ok(wide >= 32);
    }
  } finally { await view.close(); }
});

test('a taller phone gets 3 rows of bubbles', async () => {
  const setup = loadStep({ width: 390, height: 844 });
  const view = await open(setup);
  try {
    const wall = wallOf(view, setup);
    assert.equal(wall.props.rows, 3);
    assert.deepEqual(wall.bubbles.map((row) => row.length), [5, 5, 5]);
    // Never bigger than 64, however wide the phone.
    for (const row of wall.bubbles) for (const bubble of row) assert.ok(flat(bubble.props.style).width <= 64 && flat(bubble.props.style).width >= 56);
  } finally { await view.close(); }
});

test('with nobody to show, every bubble is a soft Peekaboo one with an emoji – never a made-up letter', async () => {
  const setup = loadStep({ suggestions: [], height: 844 });
  const view = await open(setup);
  try {
    const wall = wallOf(view, setup);
    assert.equal(wall.faces.length, 0);
    assert.equal(wall.emoji.length, 15);
    for (const mark of wall.emoji) assert.ok(['👀', '💗', '✨', '📸', '🎯'].includes(mark), mark);
    assert.equal(new Set(wall.emoji).size, 5, 'all five are used');
    // No letters or numbers anywhere in the wall: nothing that could look like a real person.
    assert.doesNotMatch(wall.emoji.join(''), /[\p{L}\p{N}]/u);
    // The emoji keep their size with big text, so they stay inside their bubble; the bubbles use the app's own tints.
    for (const node of view.tree.root.findByType(setup.wall.exports.BubbleWall).findAllByType('Text')) {
      assert.equal(node.props.allowFontScaling, false);
      assert.match(flat(around(node, 'View').props.style).backgroundColor, /^tint\(/);
    }
  } finally { await view.close(); }
});

test('real people come first in the wall: the ones who added you, then people you may know – with their own pictures', async () => {
  const setup = loadStep({
    height: 844,
    links: [link('l1', 'zoe', ALICE, 'pending')],
    suggestions: [suggestion('ben'), { person: { ...person('cara', 'Cara C'), avatar_path: 'cara/face.jpg' }, mutual: 2, reason: 'mutual' }],
  });
  const view = await open(setup);
  try {
    const wall = wallOf(view, setup);
    assert.deepEqual(plain(wall.props.people.map((who) => who.id)), ['zoe', 'ben', 'cara']);
    // Three pictures (the letter or the photo is the person's own – drawn by Avatar), twelve emoji bubbles.
    assert.deepEqual(wall.faces.map((face) => [face.props.name, face.props.path]).sort(), [['Ben', null], ['Cara C', 'cara/face.jpg'], ['Zoe', null]]);
    assert.equal(wall.emoji.length, 12);
    // They are spread over the wall, not lined up at the start.
    const places = wall.bubbles.flat().map((bubble, index) => (bubble.type === 'Avatar' ? index : null)).filter((index) => index !== null);
    assert.deepEqual(places, [1, 2, 9]);
  } finally { await view.close(); }
});

test('a full wall: with many people every bubble is a real person, and nobody is shown twice', async () => {
  const many = Array.from({ length: 20 }, (_, index) => suggestion(`friend${index}`));
  const setup = loadStep({ height: 844, suggestions: many });
  const view = await open(setup);
  try {
    const wall = wallOf(view, setup);
    assert.equal(wall.faces.length, 15);
    assert.equal(wall.emoji.length, 0);
    assert.equal(new Set(wall.faces.map((face) => face.props.name)).size, 15);
  } finally { await view.close(); }
});

test('wallOrder: every place is used exactly once, for 2 rows and for 3', () => {
  const { wallOrder } = loadStep().wall.exports;
  for (const places of [10, 15]) {
    assert.deepEqual(plain(wallOrder(places)).sort((a, b) => a - b), Array.from({ length: places }, (_, index) => index));
  }
});

// ---------------------------------------------------------------------------
// Rules the screen must keep
// ---------------------------------------------------------------------------

test('the screen keeps the rules: no contacts, no server calls of its own, friend changes only through the shared button', () => {
  const source = readSource('src/app/(app)/onboarding/friends.tsx');
  // It never talks to the server itself, and never builds its own list of people.
  assert.doesNotMatch(source, /@\/lib\/supabase/);
  // Its live listener only listens: it never changes a friendship or asks for data itself.
  assert.doesNotMatch(readSource('src/components/onboarding/useFriendChanges.ts'), /\.(from|rpc)\(/);
  assert.doesNotMatch(source, /sendFriendRequest|respondToRequest|removeFriendLink/, 'FollowButton does the following');
  assert.match(source, /fetchFriendSuggestions\(userId\)/);
  // No contacts, no phone numbers.
  assert.doesNotMatch(source, /expo-contacts|expo-sms/);
  assert.doesNotMatch(source, /phone number/i);
  // Colours come from the theme.
  assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b/);
  assert.doesNotMatch(readSource('src/components/onboarding/BubbleWall.tsx'), /#[0-9a-fA-F]{3,8}\b/);
});
