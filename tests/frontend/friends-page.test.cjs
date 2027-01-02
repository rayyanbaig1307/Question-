const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, loadPure, act, textOf, unmount, host, readSource } = require('./harness.cjs');

// 👯 The Friends tab of the new look (7 Dec 2026): src/components/home/FriendsPage.tsx and its small parts in
// src/components/home/friends/. From the top: the title and "Scan a code", the search box, the invite card (no
// "My friends" or "Besties" rows since 8 Dec – the owner), then "Follow requests" (Accept / ✕, and after a yes on
// this visit "Follow back"), then "Quick Add" (called "People you may know" until 8 Dec 2026): the server's
// suggestions (Follow / ✕ to hide one on this phone): friends of your friends, then everyone your age you don't
// follow yet ("On Peekaboo"). All 50 the server gives are shown. The follows library (lib/follows.ts) is the real
// one, on a server without follows yet, so it runs on the old friend functions below.
// The page and its parts are the real files; the server, the phone's memory and the shared buttons are stand-ins.

const ALICE = 'alice'; // the person logged in
const person = (id, name) => ({ id, username: id, display_name: name ?? id[0].toUpperCase() + id.slice(1), avatar_path: null });
const link = (id, requester, addressee, status) => ({
  id, requester_id: requester, addressee_id: addressee, status, created_at: '2026-12-07T10:00:00Z',
  requester: person(requester), addressee: person(addressee),
});
const suggestion = (id, mutual = 1, reason = 'mutual') => ({ person: person(id), mutual, reason });
const flush = () => act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
const flat = (style) => [style].flat(Infinity).reduce((all, part) => ({ ...all, ...(part || {}) }), {});
// Theme colors by name ("card", "pink"…) and the real sizes, so a test can check spacing.
const theme = {
  colors: new Proxy({}, { get: (_target, name) => String(name) }),
  font: { body: { fontSize: 16 }, small: { fontSize: 13 } },
  radius: { sm: 10, md: 16, lg: 24, pill: 999 },
  space: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
  pageBackground: 'PAGE',
};
// The files this test is about.
const FILES = [
  'src/components/home/FriendsPage.tsx',
  'src/components/home/friends/PersonLine.tsx',
  'src/components/home/friends/FollowPill.tsx',
  'src/components/home/friends/InviteFriendsCard.tsx',
  'src/components/home/friends/ImportContactsCard.tsx',
  'src/components/home/friends/InviteRewardNote.tsx',
];
// A failed load is written to the log by the page; that is expected in a few tests, so it is kept out of the output.
async function quietly(work) {
  const warn = console.warn;
  console.warn = () => {};
  try { await work(); } finally { console.warn = warn; }
}

// The Friends page with a pretend server. `memory` is the phone's memory (give two pages the same one to see what
// is remembered). `state` can be changed by a test while the page is open (what the server has, what fails).
// `contacts`: an app build that can read the phone's contacts (then "Import contacts" shows).
function loadPage({ me = ALICE, links = [], suggestions = [], found = [], besties = false, memory = new Map(), answer = 'pending', tabSpace = 80, contacts = false, reward = null } = {}) {
  const calls = {
    routes: [], toasts: [], sheets: [], invited: [], linkLoads: 0, suggestionAsks: [], order: [], searches: [], sent: [], answered: [], removed: [],
    changed: 0, besties: [], bestieRefreshes: [], plus: [], channels: [], closed: [],
  };
  const state = { links, suggestions, found, answer, linksFail: false, suggestionsFail: false, searchFail: false, addFails: false, linksWait: null, reward, rewardFails: false, rewardAsks: 0 };
  const open = [];
  const supabase = {
    channel(name) {
      const channel = { name, listeners: [], on(kind, filter, callback) { this.listeners.push({ kind, filter, callback }); return this; }, subscribe() { this.subscribed = true; return this; } };
      open.push(channel);
      calls.channels.push(name);
      return channel;
    },
    removeChannel(channel) { calls.closed.push(channel.name); open.splice(open.indexOf(channel), 1); },
  };
  const storage = {
    getItem: async (key) => memory.get(key) ?? null,
    setItem: async (key, value) => { memory.set(key, value); },
  };
  const shared = {
    'expo-router': { router: { push: (...args) => calls.routes.push(['push', ...args]) } },
    '@/components/Overlays': { useOverlays: () => ({ showToast: (text) => calls.toasts.push(text), showOptions: (sheet) => calls.sheets.push(sheet) }) },
    '@/components/FollowButton': { FollowButton: host('FollowButton') },
    '@/components/PersonRow': { PersonRow: host('PersonRow') },
    '@/lib/auth': { useMe: () => ({ userId: me, profile: { id: me, username: me, display_name: 'Alice A', avatar_path: `${me}/me.jpg` } }) },
    // The real helpers (who is who in a friendship, the search over your own friends); the server's part is pretend.
    '@/lib/friends': {
      ...loadPure('src/lib/friends.ts', { react: React, './supabase': { supabase: {} }, './moments': loadPure('src/lib/moments.ts') }),
      fetchMyFriendLinks: async (who) => {
        calls.linkLoads += 1;
        assert.equal(who, me);
        if (state.linksWait) await state.linksWait;
        if (state.linksFail) throw new Error('no signal');
        return state.links;
      },
      searchUsers: async (query, who) => {
        calls.searches.push([query, who]);
        if (state.searchFail) throw new Error('no signal');
        return typeof state.found === 'function' ? state.found(query) : state.found;
      },
      // The server saves what it answers: a request ('pending') or a friendship ('accepted').
      sendFriendRequest: async (id) => {
        calls.sent.push(id);
        if (state.addFails) throw new Error('You cannot add this user');
        state.links = [link(`new-${id}`, me, id, state.answer), ...state.links];
        return state.answer;
      },
      respondToRequest: async (linkId, accept) => {
        calls.answered.push([linkId, accept]);
        state.links = accept ? state.links.map((row) => (row.id === linkId ? { ...row, status: 'accepted' } : row)) : state.links.filter((row) => row.id !== linkId);
      },
      removeFriendLink: async (linkId) => {
        calls.removed.push(linkId);
        state.links = state.links.filter((row) => row.id !== linkId);
      },
      friendsChanged: () => { calls.changed += 1; },
    },
    '@/lib/friendSuggestions': {
      ...loadPure('src/lib/friendSuggestions.ts', {
        '@react-native-async-storage/async-storage': storage,
        './friends': { fetchMyFriendLinks: async () => [] },
        './supabase': { supabase: {} },
      }),
      shuffleSuggestions: async (who) => { (calls.shuffles ??= []).push(who); calls.order.push('shuffle'); },
      fetchFriendSuggestions: async (who, howMany) => {
        calls.order.push('load');
        calls.suggestionAsks.push([who, howMany]);
        if (state.suggestionsFail) throw new Error('no signal');
        return state.suggestions;
      },
    },
    // The real "hide a suggestion" file, on the pretend phone memory.
    '@/lib/hiddenSuggestions': loadPure('src/lib/hiddenSuggestions.ts', { '@react-native-async-storage/async-storage': storage }),
    // 🎁 The one-time invite note: the real "seen it" file on the pretend phone memory, a pretend server.
    '@/lib/inviteNote': loadPure('src/lib/inviteNote.ts', { '@react-native-async-storage/async-storage': storage }),
    '@/lib/inviteReward': {
      fetchInviteReward: async () => {
        state.rewardAsks += 1;
        if (state.rewardFails) throw new Error('no signal');
        return state.reward;
      },
    },
    '@/lib/invite': { inviteFriends: (username) => { calls.invited.push(username); } },
    '@/lib/contacts': { CONTACTS_AVAILABLE: contacts },
    '@/lib/supabase': { supabase },
    '@/lib/besties': {
      useBesties: (who, watch) => { calls.besties.push([who, watch]); return { ids: [], available: besties }; },
      refreshBesties: async (who, force) => { calls.bestieRefreshes.push([who, force]); },
    },
    '@/lib/plus': { usePlusFor: (ids) => { calls.plus = [...ids]; } },
    '@/theme': theme,
    './HomeTabBar': { useTabBarSpace: () => tabSpace },
  };
  const personLine = loadScreen('src/components/home/friends/PersonLine.tsx', shared);
  const followPill = loadScreen('src/components/home/friends/FollowPill.tsx', { ...shared, './PersonLine': personLine.exports });
  const inviteCard = loadScreen('src/components/home/friends/InviteFriendsCard.tsx', shared);
  const contactsCard = loadScreen('src/components/home/friends/ImportContactsCard.tsx', shared);
  const inviteNote = loadScreen('src/components/home/friends/InviteRewardNote.tsx', shared);
  const screen = loadScreen('src/components/home/FriendsPage.tsx', {
    ...shared,
    './friends/PersonLine': personLine.exports,
    './friends/FollowPill': followPill.exports,
    './friends/InviteFriendsCard': inviteCard.exports,
    './friends/ImportContactsCard': contactsCard.exports,
    './friends/InviteRewardNote': inviteNote.exports,
  });
  const { FriendsPage } = screen.exports;
  return {
    screen, calls, state, memory, followPill,
    // A live update from the server: a row changed. `table` picks the channel (friendships or follows); without
    // it, every open channel hears it.
    fire: (table) => open.forEach((channel) => channel.listeners
      .filter((listener) => !table || listener.filter.table === table)
      .forEach((listener) => listener.callback({ eventType: 'INSERT' }))),
    open: () => open.map((channel) => channel.name),
    listeners: () => open.flatMap((channel) => channel.listeners.map((listener) => [listener.kind, listener.filter])),
    async render(visible = true) {
      let tree;
      await act(async () => { tree = renderer.create(React.createElement(FriendsPage, { visible })); });
      await flush();
      return tree;
    },
    // The home screen shows or hides the page (another tab was tapped).
    async show(tree, visible) {
      await act(async () => { tree.update(React.createElement(FriendsPage, { visible })); });
      await flush();
    },
  };
}

// What is on the page from top to bottom, a few words per part.
function outline(tree) {
  return tree.root.findAll((node) => typeof node.type === 'string').flatMap(({ type, props }) => {
    if (type === 'TabHeader') return [`title:${props.title}`];
    if (type === 'CircleButton') return [`round:${props.label}`];
    if (type === 'SearchPill') return [`search:${props.placeholder}`];
    if (type === 'SectionLabel') return [`label:${props.title}`];
    if (type === 'PillButton') return [`pill:${props.title}`];
    if (type === 'PersonRow') return [`found:${props.person.id}:${props.right.props.relation.kind}`];
    if (type === 'EmptyState') return [`empty:${props.title}`];
    if (type === 'ActivityIndicator') return ['spinner'];
    if (type === 'Pressable' && props.accessibilityLabel) return [`tap:${props.accessibilityLabel}`];
    return [];
  });
}
const pills = (tree) => tree.root.findAllByType('PillButton');
const pill = (tree, title, label) => pills(tree).find((node) => node.props.title === title && (!label || node.props.accessibilityLabel === label));
const tap = (tree, label) => tree.root.findAllByType('Pressable').find((node) => node.props.accessibilityLabel === label);
const said = (tree) => tree.root.findAllByType('Text').map(textOf);
const typeInSearch = (tree, text) => act(() => tree.root.findByType('SearchPill').props.onChangeText(text));
// Everything on the page under the search box.
const body = (tree) => outline(tree).slice(3);
// The whole row a person is in (the person on the left and the buttons on the right).
function rowAround(node) {
  let at = node.parent;
  while (at && at.type !== 'View') at = at.parent;
  return at;
}

// ---------------------------------------------------------------------------
// 1. What is on the page, and in which order
// ---------------------------------------------------------------------------

test('Friends: title and Scan, the search box, the invite card, then follow requests before the suggestions – no My friends or Besties rows', async () => {
  const page = loadPage({
    besties: true,
    links: [link('f1', ALICE, 'zoe', 'accepted'), link('f2', 'yan', ALICE, 'accepted'), link('r1', 'dan', ALICE, 'pending'), link('s1', ALICE, 'wes', 'pending'), link('r2', 'eve', ALICE, 'pending')],
    suggestions: [suggestion('bob', 3), suggestion('cara', 0, 'invite'), suggestion('finn', 0), suggestion('gus', 0, 'new')],
  });
  const tree = await page.render();
  try {
    assert.deepEqual(outline(tree), [
      'title:Friends', 'round:Scan a code', 'search:Find people or friends',
      'tap:Invite friends',
      // First the people asking to follow you…
      'label:Follow requests',
      'tap:Open @dan. Wants to follow you', 'pill:Accept', "tap:Decline @dan's follow request",
      'tap:Open @eve. Wants to follow you', 'pill:Accept', "tap:Decline @eve's follow request",
      // …then the server's suggestions under Quick Add, in the server's order, with the server's reason. Someone your age you
      // haven't added yet (Quick Add's 'new') is "On Peekaboo".
      'label:Quick Add',
      'tap:Open @bob. 3 friends in common', 'pill:Follow', 'tap:Hide @bob',
      'tap:Open @cara. From an invite link', 'pill:Follow', 'tap:Hide @cara',
      'tap:Open @finn. You may know them', 'pill:Follow', 'tap:Hide @finn',
      'tap:Open @gus. On Peekaboo', 'pill:Follow', 'tap:Hide @gus',
    ]);
    // Two sections: Follow requests, then Quick Add – the old name is gone from the page.
    assert.equal(tree.root.findAllByType('SectionLabel').map((node) => node.props.title).join(), 'Follow requests,Quick Add');
    assert.equal(said(tree).some((line) => /may know/i.test(line) && line !== 'You may know them'), false);
    // The request you sent (wes) is not on this page.
    assert.equal(outline(tree).some((line) => line.includes('wes')), false);
    // The words a person sees.
    const words = said(tree);
    for (const line of ['Invite friends to Peekaboo', '@alice', 'Dan', 'Wants to follow you', 'Bob', '3 friends in common', 'Gus', 'On Peekaboo']) {
      assert.ok(words.includes(line), `"${line}" is on the page`);
    }
    // The owner took these two rows off (8 Dec), even when the server has besties.
    assert.equal(words.some((line) => /my friends|bestie/i.test(line)), false);
    assert.deepEqual(page.calls.routes, []);
    // Accept is the pink button, Follow the main one, both the small size.
    assert.deepEqual(pills(tree).map((node) => [node.props.title, node.props.tone ?? 'solid', node.props.small]), [
      ['Accept', 'pink', true], ['Accept', 'pink', true], ['Follow', 'solid', true], ['Follow', 'solid', true], ['Follow', 'solid', true], ['Follow', 'solid', true],
    ]);
    // ⭐ One question for everyone on the page about Peekaboo+.
    assert.deepEqual(page.calls.plus, ['dan', 'eve', 'bob', 'cara', 'finn', 'gus']);
    // The suggestions come from the server only (asked once, for this account).
    assert.deepEqual(page.calls.suggestionAsks, [[ALICE, 100]]);
    assert.equal(page.calls.linkLoads, 1);
  } finally { await unmount(tree); }
});

test('Friends: someone asking to follow you is shown once (as a request), and a request without a profile is skipped', async () => {
  const noProfile = { ...link('r9', 'ghost', ALICE, 'pending'), requester: null };
  const page = loadPage({ links: [link('r1', 'dan', ALICE, 'pending'), noProfile], suggestions: [suggestion('dan', 2), suggestion('bob', 1)] });
  const tree = await page.render();
  try {
    assert.deepEqual(body(tree), [
      'tap:Invite friends', 'label:Follow requests',
      'tap:Open @dan. Wants to follow you', 'pill:Accept', "tap:Decline @dan's follow request",
      'label:Quick Add',
      'tap:Open @bob. 1 friend in common', 'pill:Follow', 'tap:Hide @bob',
    ]);
  } finally { await unmount(tree); }
});

test('Friends: no My friends or Besties rows; no Down now, Pull up or Plans rows', async () => {
  const page = loadPage({ links: [link('f1', ALICE, 'zoe', 'accepted')], suggestions: [suggestion('bob')] });
  const tree = await page.render();
  try {
    assert.deepEqual(body(tree).slice(0, 2), ['tap:Invite friends', 'label:Quick Add']);
    assert.equal(said(tree).some((line) => /bestie/i.test(line)), false);
  } finally { await unmount(tree); }
  for (const file of FILES) {
    const source = readSource(file);
    // None of those parts of the app are used here…
    const imports = source.split('\n').filter((line) => line.startsWith('import ')).join('\n');
    assert.doesNotMatch(imports, /downNow|pullUp|plans|besties/i, file);
    // …and these words are nowhere in the files.
    // (Contacts are only read on the phone to invite people – never matched by phone number: lib/contacts.ts.)
    assert.doesNotMatch(source, /phone number|unblur/i, file);
  }
});

test('Friends: nobody asked to follow you and nobody to suggest – a short friendly line and "Invite friends"', async () => {
  // `null`: this server has no suggestions (yet). That is not an error.
  for (const suggestions of [[], null]) {
    const page = loadPage({ links: [link('f1', ALICE, 'zoe', 'accepted')], suggestions });
    const tree = await page.render();
    try {
      assert.deepEqual(body(tree), ['tap:Invite friends', 'pill:Invite friends']);
      assert.ok(said(tree).includes('Nobody new to follow right now. Search for a username above, or invite your friends.'));
      assert.deepEqual(page.followPill.calls.alerts, []);
      await act(() => pill(tree, 'Invite friends').props.onPress());
      assert.deepEqual(page.calls.invited, [ALICE]);
    } finally { await unmount(tree); }
  }
});

// ---------------------------------------------------------------------------
// 2. The invite card and the rows
// ---------------------------------------------------------------------------

test('Friends: the invite card opens your invite card screen (QR code, ways to send it, the 5 friends reward)', async () => {
  const page = loadPage();
  const tree = await page.render();
  try {
    const card = tap(tree, 'Invite friends');
    assert.equal(card.props.accessibilityRole, 'button');
    assert.equal(card.props.accessibilityHint, 'Opens your invite card and ways to send it');
    // Your own picture is on it.
    const picture = card.findByType('Avatar');
    assert.deepEqual([picture.props.path, picture.props.name], ['alice/me.jpg', 'Alice A']);
    assert.deepEqual(card.findAllByType('Text').map(textOf), ['Invite friends to Peekaboo', '@alice']);
    await act(() => card.props.onPress());
    assert.deepEqual(page.calls.routes, [['push', '/invite-friends']]);
    assert.deepEqual(page.calls.invited, [], 'the share sheet does not open by itself');
  } finally { await unmount(tree); }
});

// 📇 Import contacts (the owner, 8 Dec 2026: "add the button above the current invite friends to peekaboo button").
test('Friends: "Import contacts" sits just above the invite card and opens the contacts screen', async () => {
  const page = loadPage({ contacts: true, links: [link('f1', ALICE, 'zoe', 'accepted')], suggestions: [suggestion('bob')] });
  const tree = await page.render();
  try {
    assert.deepEqual(body(tree).slice(0, 3), ['tap:Import contacts', 'tap:Invite friends', 'label:Quick Add']);
    const card = tap(tree, 'Import contacts');
    assert.equal(card.props.accessibilityRole, 'button');
    assert.equal(card.props.accessibilityHint, "Shows your phone's contacts so you can invite them");
    assert.ok(said(tree).includes('Invite friends from your phone'));
    await act(() => card.props.onPress());
    assert.deepEqual(page.calls.routes, [['push', '/contacts']]);
    assert.deepEqual(page.calls.invited, [], 'it does not open the share sheet');
  } finally { await unmount(tree); }
});

test('Friends: an app build that cannot read contacts shows no "Import contacts"', async () => {
  const page = loadPage({ contacts: false, links: [link('f1', ALICE, 'zoe', 'accepted')], suggestions: [suggestion('bob')] });
  const tree = await page.render();
  try {
    assert.equal(tap(tree, 'Import contacts'), undefined);
    assert.equal(body(tree)[0], 'tap:Invite friends');
  } finally { await unmount(tree); }
});

test('Friends: Scan a code and a person each open their screen', async () => {
  const page = loadPage({ besties: true, links: [link('r1', 'dan', ALICE, 'pending')], suggestions: [suggestion('bob')] });
  const tree = await page.render();
  try {
    const scan = tree.root.findByType('CircleButton');
    assert.equal(scan.props.icon, 'qr-code-outline');
    await act(() => scan.props.onPress());
    await act(() => tap(tree, 'Open @dan. Wants to follow you').props.onPress());
    await act(() => tap(tree, 'Open @bob. 1 friend in common').props.onPress());
    assert.deepEqual(page.calls.routes, [['push', '/scan'], ['push', '/profile/dan'], ['push', '/profile/bob']]);
  } finally { await unmount(tree); }
});

test('Friends: a load that fails never crashes or shows a made-up number, and keeps what was on screen', async () => {
  await quietly(async () => {
    // The very first load fails: no "0 friends", no error box – the suggestions still show.
    const page = loadPage({ links: [link('f1', ALICE, 'zoe', 'accepted')], suggestions: [suggestion('bob')] });
    page.state.linksFail = true;
    const tree = await page.render();
    try {
      assert.deepEqual(body(tree), ['tap:Invite friends', 'label:Quick Add', 'tap:Open @bob. 1 friend in common', 'pill:Follow', 'tap:Hide @bob']);
      // Pulling down tries again; now it works.
      page.state.linksFail = false;
      await act(() => tree.root.findByType('ScrollView').props.refreshControl.props.onRefresh());
      await flush();
      assert.equal(page.calls.linkLoads, 2);
      // Later both loads fail: everything stays as it was.
      page.state.linksFail = true;
      page.state.suggestionsFail = true;
      const before = outline(tree);
      await act(() => tree.root.findByType('ScrollView').props.refreshControl.props.onRefresh());
      await flush();
      assert.deepEqual(outline(tree), before);
      assert.equal(tree.root.findByType('ScrollView').props.refreshControl.props.refreshing, false);
    } finally { await unmount(tree); }

    // Suggestions fail the first time: the page shows the rest (here: the empty words), no spinner forever.
    const other = loadPage();
    other.state.suggestionsFail = true;
    const second = await other.render();
    try {
      assert.deepEqual(body(second), ['tap:Invite friends', 'pill:Invite friends']);
    } finally { await unmount(second); }
  });
});

// ---------------------------------------------------------------------------
// 3. People who added you: Accept and ✕
// ---------------------------------------------------------------------------

test('Friends: Accept says yes to that request, shows the toast, and the page loads your follows again', async () => {
  const page = loadPage({ links: [link('r1', 'dan', ALICE, 'pending'), link('r2', 'eve', ALICE, 'pending')] });
  const tree = await page.render();
  try {
    assert.equal(pill(tree, 'Accept', "Accept @dan's follow request").props.tone, 'pink');
    await act(() => pill(tree, 'Accept', "Accept @dan's follow request").props.onPress());
    await flush();
    assert.deepEqual(page.calls.answered, [['r1', true]]);
    assert.deepEqual(page.calls.toasts, ['You and @dan are friends now! 🎉']);
    assert.equal(page.calls.linkLoads, 2, 'loaded again after the change');
    assert.ok(page.calls.changed >= 1, 'the reload is a fresh one');
    // Dan is a friend now: Eve still waits, and Dan stays under Follow requests for this visit with what changed.
    assert.deepEqual(body(tree), [
      'tap:Invite friends', 'label:Follow requests',
      'tap:Open @eve. Wants to follow you', 'pill:Accept', "tap:Decline @eve's follow request",
      "tap:Open @dan. You're friends now", 'pill:Friends',
    ]);
    assert.deepEqual([page.calls.sent, page.calls.removed], [[], []]);
  } finally { await unmount(tree); }
});

test('Friends: ✕ on a request declines it (and only that)', async () => {
  const page = loadPage({ links: [link('r1', 'dan', ALICE, 'pending'), link('r2', 'eve', ALICE, 'pending')] });
  const tree = await page.render();
  try {
    const decline = tap(tree, "Decline @eve's follow request");
    assert.equal(decline.props.accessibilityRole, 'button');
    await act(() => decline.props.onPress());
    await flush();
    assert.deepEqual(page.calls.answered, [['r2', false]]);
    assert.deepEqual(page.calls.toasts, ['Request declined']);
    assert.deepEqual(body(tree), ['tap:Invite friends', 'label:Follow requests', 'tap:Open @dan. Wants to follow you', 'pill:Accept', "tap:Decline @dan's follow request"]);
    // Declining is not hiding: nothing is saved on the phone.
    assert.equal(page.memory.size, 0);
  } finally { await unmount(tree); }
});

test('Friends: when the server says no, you get its words in a box and the request stays', async () => {
  const page = loadPage({ links: [link('r1', 'dan', ALICE, 'pending')] });
  // The server refuses (for example the request was taken back a second ago).
  page.screen.modules['@/lib/friends'].respondToRequest = async () => { throw new Error('This request is gone'); };
  const tree = await page.render();
  try {
    await act(() => pill(tree, 'Accept').props.onPress());
    await flush();
    assert.deepEqual(page.followPill.calls.alerts, [['Oops', 'This request is gone']]);
    assert.deepEqual(page.calls.toasts, []);
    assert.ok(pill(tree, 'Accept'), 'the button is back, not stuck on a spinner');
    assert.equal(pill(tree, 'Accept').props.loading, false);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// 4. Suggestions: Add shows what the server answered
// ---------------------------------------------------------------------------

test('Friends: Follow → the server answers "requested" → the button says Requested, the row stays, and it can be canceled', async () => {
  const page = loadPage({ suggestions: [suggestion('bob', 2), suggestion('cara', 1)], answer: 'pending' });
  const tree = await page.render();
  try {
    await act(() => pill(tree, 'Follow', 'Follow @bob').props.onPress());
    await flush();
    assert.deepEqual(page.calls.sent, ['bob']);
    assert.deepEqual(page.calls.toasts, ['Follow request sent 💌']);
    // Bob stays where he was, with "Requested" (never "Friends"), and without the ✕ to hide him.
    assert.deepEqual(body(tree).slice(1), [
      'label:Quick Add',
      'tap:Open @bob. 2 friends in common', 'pill:Requested',
      'tap:Open @cara. 1 friend in common', 'pill:Follow', 'tap:Hide @cara',
    ]);
    assert.equal(pill(tree, 'Requested').props.tone, 'soft');
    assert.equal(pill(tree, 'Requested').props.accessibilityLabel, 'Requested to follow @bob');
    // The suggestions were not asked for again (that would take Bob off the list under your finger).
    assert.equal(page.calls.suggestionAsks.length, 1);

    // Tapping Requested offers to cancel it – the same words as everywhere else in the app.
    await act(() => pill(tree, 'Requested').props.onPress());
    assert.equal(page.calls.sheets.length, 1);
    assert.equal(page.calls.sheets[0].title, 'Cancel your follow request to @bob?');
    assert.deepEqual(Array.from(page.calls.sheets[0].options, (option) => [option.label, option.destructive]), [['Cancel request', true]]);
    await act(() => page.calls.sheets[0].options[0].onPress());
    await flush();
    assert.deepEqual(page.calls.removed, ['new-bob']);
    assert.deepEqual(page.calls.toasts, ['Follow request sent 💌', 'Request canceled']);
    assert.ok(pill(tree, 'Follow', 'Follow @bob'), 'Follow is back');
  } finally { await unmount(tree); }
});

test('Friends: Follow → you follow each other now → the button says Friends, and Unfollow ends it', async () => {
  const page = loadPage({ suggestions: [suggestion('bob', 2)], answer: 'accepted' });
  const tree = await page.render();
  try {
    await act(() => pill(tree, 'Follow').props.onPress());
    await flush();
    assert.deepEqual(page.calls.toasts, ['You and @bob are friends now! 🎉']);
    assert.deepEqual(body(tree), ['tap:Invite friends', 'label:Quick Add', 'tap:Open @bob. 2 friends in common', 'pill:Friends']);
    assert.equal(pill(tree, 'Friends').props.accessibilityLabel, 'Friends with @bob');
    // Tapping Friends offers Unfollow, and says that ends the friendship.
    await act(() => pill(tree, 'Friends').props.onPress());
    assert.equal(page.calls.sheets[0].title, '@bob');
    assert.match(page.calls.sheets[0].message, /you stop being friends/);
    assert.deepEqual(Array.from(page.calls.sheets[0].options, (option) => [option.label, option.destructive]), [['Unfollow', true]]);
    await act(() => page.calls.sheets[0].options[0].onPress());
    await flush();
    assert.deepEqual(page.calls.removed, ['new-bob']);
    assert.deepEqual(page.calls.toasts, ['You and @bob are friends now! 🎉', "Unfollowed @bob. You're not friends any more."]);
  } finally { await unmount(tree); }
});

test('Friends: the button shows the server\'s answer even when loading your follows again fails, and can be undone at once', async () => {
  await quietly(async () => {
    for (const [answer, title, option, toast] of [
      ['pending', 'Requested', 'Cancel request', 'Request canceled'],
      ['accepted', 'Friends', 'Unfollow', "Unfollowed @bob. You're not friends any more."],
    ]) {
      const page = loadPage({ suggestions: [suggestion('bob')], answer });
      const tree = await page.render();
      try {
        page.state.linksFail = true;
        await act(() => pill(tree, 'Follow').props.onPress());
        await flush();
        // The page could not load the new list, but the follow did go out: never "Follow" again.
        assert.deepEqual(pills(tree).map((node) => node.props.title), [title], answer);
        assert.equal(tap(tree, 'Hide @bob'), undefined);
        // Undoing it only needs to know who: the tap opens the sheet straight away.
        await act(() => pill(tree, title).props.onPress());
        assert.equal(page.calls.sheets.length, 1);
        assert.deepEqual(Array.from(page.calls.sheets[0].options, (choice) => choice.label), [option]);
        await act(() => page.calls.sheets[0].options[0].onPress());
        await flush();
        assert.equal(page.calls.toasts.at(-1), toast);
        assert.ok(pill(tree, 'Follow', 'Follow @bob'), 'Follow is back');
      } finally { await unmount(tree); }
    }
  });
});

test('Friends: after Follow, the button keeps the server\'s answer while lists still say nothing changed; a list that says more takes over', async () => {
  // While a list still has nothing between you (the server saved nothing – the week after someone said no – or
  // the list is from before), the button keeps what the server answered. Once a list says something, it decides.
  const ways = {
    'a live update': async (page) => { await act(async () => page.fire()); },
    'coming back to the page': async (page, tree) => { await page.show(tree, false); await page.show(tree, true); },
  };
  for (const [answer, title] of [['pending', 'Requested'], ['accepted', 'Friends']]) {
    for (const [way, newerList] of Object.entries(ways)) {
      const page = loadPage({ suggestions: [suggestion('bob', 2)], answer });
      const tree = await page.render();
      try {
        // The server answers, but saves nothing.
        page.screen.modules['@/lib/friends'].sendFriendRequest = async (id) => { page.calls.sent.push(id); return answer; };
        await act(() => pill(tree, 'Follow').props.onPress());
        await flush();
        await newerList(page, tree);
        await flush();
        assert.deepEqual(pills(tree).map((node) => node.props.title), [title], `${answer}, ${way}`);
        assert.equal(tap(tree, 'Hide @bob'), undefined, `${answer}, ${way}`);
        // Bob follows you back somewhere else: the next list says you're friends, and the button follows it.
        page.state.links = [link('f-bob', 'bob', ALICE, 'accepted')];
        await newerList(page, tree);
        await flush();
        assert.deepEqual(body(tree).slice(-2), ['tap:Open @bob. 2 friends in common', 'pill:Friends'], `${answer}, ${way}`);
        assert.deepEqual(page.calls.sheets, [], `${answer}, ${way}`);
      } finally { await unmount(tree); }
    }
  }
});

test('Friends: a list asked for before your Follow that comes in after it does not turn the button back into Follow', async () => {
  const page = loadPage({ suggestions: [suggestion('bob')], answer: 'pending' });
  const tree = await page.render();
  try {
    // From now on each load waits until the test lets it answer.
    const answers = [];
    page.screen.modules['@/lib/friends'].fetchMyFriendLinks = () => new Promise((resolve) => { answers.push(resolve); });
    // A live update starts a load (one for each of the two channels), and while they are on their way you tap
    // Follow (the page asks again right after).
    await act(async () => page.fire());
    await act(() => pill(tree, 'Follow').props.onPress());
    await flush();
    assert.equal(answers.length, 3);
    // The older lists come in now: Bob's request is not in them. The button keeps the server's answer.
    await act(async () => { answers[0]([]); answers[1]([]); });
    await flush();
    assert.deepEqual(pills(tree).map((node) => node.props.title), ['Requested']);
    // Then the newer list, with the request in it: the same button, and it can be canceled.
    await act(async () => answers[2](page.state.links));
    await flush();
    assert.deepEqual(pills(tree).map((node) => node.props.title), ['Requested']);
    await act(() => pill(tree, 'Requested').props.onPress());
    assert.equal(page.calls.sheets.length, 1);
  } finally { await unmount(tree); }
});

test('Friends: when Add is refused you get the server\'s words, and the button stays Add', async () => {
  const page = loadPage({ suggestions: [suggestion('bob')] });
  page.state.addFails = true;
  const tree = await page.render();
  try {
    await act(() => pill(tree, 'Follow').props.onPress());
    await flush();
    assert.deepEqual(page.followPill.calls.alerts, [['Oops', 'You cannot add this user']]);
    assert.deepEqual(page.calls.toasts, []);
    assert.deepEqual(body(tree).slice(-3), ['tap:Open @bob. 1 friend in common', 'pill:Follow', 'tap:Hide @bob']);
    assert.equal(pill(tree, 'Follow').props.loading, false);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// 5. ✕ on a suggestion: hidden on this phone, for this account
// ---------------------------------------------------------------------------

test('Friends: ✕ on a suggestion takes that person off the list at once, and nothing is sent to the server', async () => {
  const page = loadPage({ suggestions: [suggestion('bob', 2), suggestion('cara', 1)] });
  const tree = await page.render();
  try {
    await act(() => tap(tree, 'Hide @bob').props.onPress());
    await flush();
    assert.deepEqual(body(tree).slice(1), ['label:Quick Add', 'tap:Open @cara. 1 friend in common', 'pill:Follow', 'tap:Hide @cara']);
    assert.deepEqual([page.calls.sent, page.calls.answered, page.calls.removed], [[], [], []]);
    assert.equal(page.calls.linkLoads, 1, 'nothing is loaded again for it');
    assert.deepEqual([...page.memory], [['peekaboo-hidden-suggestions:alice', '["bob"]']]);
    // Hiding the last one leaves the friendly empty words.
    await act(() => tap(tree, 'Hide @cara').props.onPress());
    await flush();
    assert.deepEqual(body(tree), ['tap:Invite friends', 'pill:Invite friends']);
    assert.deepEqual(JSON.parse(page.memory.get('peekaboo-hidden-suggestions:alice')), ['bob', 'cara']);
  } finally { await unmount(tree); }
});

test('Friends: a hidden person stays hidden the next time (and after a reload), but only for this account', async () => {
  const memory = new Map();
  const suggestions = [suggestion('bob', 2), suggestion('cara', 1)];
  const first = loadPage({ suggestions, memory });
  let tree = await first.render();
  try {
    await act(() => tap(tree, 'Hide @bob').props.onPress());
    await flush();
    // Leaving the page and coming back asks the server again – it still suggests Bob, the phone still hides him.
    await first.show(tree, false);
    await first.show(tree, true);
    assert.equal(first.calls.suggestionAsks.length, 2);
    assert.deepEqual(body(tree).slice(2), ['tap:Open @cara. 1 friend in common', 'pill:Follow', 'tap:Hide @cara']);
  } finally { await unmount(tree); }

  // The app is opened again later (the same phone memory).
  const later = loadPage({ suggestions, memory });
  tree = await later.render();
  try {
    assert.deepEqual(body(tree).slice(2), ['tap:Open @cara. 1 friend in common', 'pill:Follow', 'tap:Hide @cara']);
  } finally { await unmount(tree); }

  // Another account on the same phone still sees Bob.
  const other = loadPage({ me: 'zed', suggestions, memory });
  tree = await other.render();
  try {
    assert.deepEqual(body(tree).slice(2), ['tap:Open @bob. 2 friends in common', 'pill:Follow', 'tap:Hide @bob', 'tap:Open @cara. 1 friend in common', 'pill:Follow', 'tap:Hide @cara']);
  } finally { await unmount(tree); }
});

test('Friends: Quick Add asks the server for 100 people and shows 50, in the server\'s order; hiding one lets the next move up', async () => {
  // 2 friends of friends, then 58 people your age you haven't added yet (the server's 'new', newest first).
  const many = [
    suggestion('friend01', 2), suggestion('friend02', 1),
    ...Array.from({ length: 58 }, (_, n) => suggestion(`friend${String(n + 3).padStart(2, '0')}`, 0, 'new')),
  ];
  const page = loadPage({ suggestions: many });
  const tree = await page.render();
  try {
    assert.deepEqual(page.calls.suggestionAsks, [[ALICE, 100]]);
    const shown = () => outline(tree).filter((line) => line.startsWith('tap:Open @')).map((line) => line.slice(10, 18));
    assert.equal(shown().length, 50, '50 are on the page');
    assert.deepEqual(shown().slice(0, 3), ['friend01', 'friend02', 'friend03']);
    assert.equal(shown()[49], 'friend50');
    assert.deepEqual(body(tree).slice(1, 5), ['label:Quick Add', 'tap:Open @friend01. 2 friends in common', 'pill:Follow', 'tap:Hide @friend01']);
    assert.ok(tap(tree, 'Open @friend50. On Peekaboo'), 'the new people say "On Peekaboo"');
    assert.equal(pills(tree).filter((node) => node.props.title === 'Follow').length, 50, 'each with its own Add button');
    // ✕ takes one off; the next one the server gave moves up, so there are still 50.
    await act(() => tap(tree, 'Hide @friend03').props.onPress());
    assert.equal(shown().length, 50);
    assert.equal(shown().includes('friend03'), false);
    assert.equal(shown()[49], 'friend51');
  } finally { await unmount(tree); }
});

test('Friends: Quick Add leaves out people asking to follow you (they are shown once, as a request) and the ones you hid before', async () => {
  const memory = new Map([['peekaboo-hidden-suggestions:alice', '["cara"]']]);
  const page = loadPage({
    memory,
    links: [link('r1', 'dan', ALICE, 'pending')],
    suggestions: [suggestion('dan', 0, 'new'), suggestion('cara', 0, 'new'), suggestion('gus', 0, 'new')],
  });
  const tree = await page.render();
  try {
    assert.deepEqual(body(tree).slice(1), [
      'label:Follow requests',
      'tap:Open @dan. Wants to follow you', 'pill:Accept', "tap:Decline @dan's follow request",
      'label:Quick Add',
      'tap:Open @gus. On Peekaboo', 'pill:Follow', 'tap:Hide @gus',
    ]);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// 6. Search
// ---------------------------------------------------------------------------

test('Friends: typing shows your own friends that match at once, then new people a moment later', async () => {
  const page = loadPage({
    links: [link('f1', ALICE, 'bonnie', 'accepted'), link('f2', 'zoe', ALICE, 'accepted'), link('s1', ALICE, 'boris', 'pending'), link('r1', 'bodhi', ALICE, 'pending')],
    suggestions: [suggestion('cara')],
    // The server finds usernames that start with what you typed – your friend Bonnie is one of them.
    found: [person('bob'), person('bodhi'), person('bonnie'), person('boris')],
  });
  const tree = await page.render();
  try {
    await typeInSearch(tree, 'bo');
    // Straight away: the friend that matches, and a spinner while the server looks. The rest of the page makes room.
    assert.deepEqual(body(tree), ['label:Results', 'found:bonnie:friends', 'spinner']);
    assert.deepEqual(page.calls.searches, [], 'the server is only asked a moment after you stop typing');
    assert.equal(page.screen.calls.timers.length, 1);
    assert.match(readSource('src/components/home/FriendsPage.tsx'), /\}, 300\);/);

    await act(async () => page.screen.calls.timers[0]());
    await flush();
    assert.deepEqual(page.calls.searches, [['bo', ALICE]]);
    // Your friend first (and only once), then the others with the right button each.
    assert.deepEqual(body(tree), ['label:Results', 'found:bonnie:friends', 'found:bob:none', 'found:bodhi:asked_you', 'found:boris:requested']);
    for (const row of tree.root.findAllByType('PersonRow')) {
      const button = row.props.right;
      assert.equal(button.props.small, true);
      assert.deepEqual(button.props.person, row.props.person);
    }
    // ⭐ The people found are part of the page's one Peekaboo+ question.
    for (const id of ['bonnie', 'bob', 'bodhi', 'boris']) assert.ok(page.calls.plus.includes(id), id);

    // A change made from a result (Follow, Accept…) loads your follows again.
    const loads = page.calls.linkLoads;
    await act(() => tree.root.findAllByType('PersonRow')[1].props.right.props.onChanged());
    await flush();
    assert.equal(page.calls.linkLoads, loads + 1);

    // Emptying the box brings the page back.
    await typeInSearch(tree, '');
    assert.deepEqual(body(tree).slice(0, 2), ['tap:Invite friends', 'label:Follow requests']);
  } finally { await unmount(tree); }
});

test('Friends: your friends are found by name too, capitals and a leading @ do not matter', async () => {
  const page = loadPage({ links: [{ ...link('f1', ALICE, 'mj', 'accepted'), addressee: person('mj', 'Zoë Jones') }], found: [] });
  const tree = await page.render();
  try {
    await typeInSearch(tree, 'zoe');
    assert.deepEqual(body(tree), ['label:Results', 'found:mj:friends', 'spinner']);
    await typeInSearch(tree, '  @MJ ');
    assert.deepEqual(body(tree), ['label:Results', 'found:mj:friends', 'spinner']);
    await act(async () => page.screen.calls.timers.at(-1)());
    await flush();
    assert.deepEqual(page.calls.searches, [['MJ', ALICE]]);
    assert.deepEqual(body(tree), ['label:Results', 'found:mj:friends']);
  } finally { await unmount(tree); }
});

test('Friends: only the answer for what is typed now counts', async () => {
  const page = loadPage({ found: (query) => [person(`${query}_person`)] });
  const tree = await page.render();
  try {
    await typeInSearch(tree, 'bo');
    await typeInSearch(tree, 'bob');
    // The first wait was stopped when you typed on.
    assert.deepEqual([...page.screen.calls.clearedTimers], [1]);
    // Even if the first search had gone out and answered late, its people would not show.
    await act(async () => page.screen.calls.timers[0]());
    await flush();
    assert.deepEqual(body(tree), ['spinner']);
    await act(async () => page.screen.calls.timers[1]());
    await flush();
    assert.deepEqual(body(tree), ['label:Results', 'found:bob_person:none']);
  } finally { await unmount(tree); }
});

test('Friends: nobody found – the friendly words and an Invite button; a search that fails looks the same', async () => {
  await quietly(async () => {
    for (const fails of [false, true]) {
      const page = loadPage({ links: [link('f1', ALICE, 'zoe', 'accepted')], found: [] });
      page.state.searchFail = fails;
      const tree = await page.render();
      try {
        await typeInSearch(tree, '@nobodyhere');
        assert.deepEqual(body(tree), ['spinner']);
        await act(async () => page.screen.calls.timers[0]());
        await flush();
        assert.deepEqual(body(tree), ['empty:Nobody called @nobodyhere…', 'pill:Invite friends']);
        const empty = tree.root.findByType('EmptyState');
        assert.equal(empty.props.emoji, '🕵️');
        assert.equal(empty.props.message, "Check the spelling – or maybe they're not on Peekaboo yet. Send them an invite!");
        await act(() => pill(tree, 'Invite friends').props.onPress());
        assert.deepEqual(page.calls.invited, [ALICE]);
      } finally { await unmount(tree); }
    }
  });
});

// ---------------------------------------------------------------------------
// 7. Only while the page is showing; live updates; pull down
// ---------------------------------------------------------------------------

test('Friends: nothing is loaded or listened to while the page is not showing', async () => {
  const page = loadPage({ besties: true, links: [link('r1', 'dan', ALICE, 'pending')], suggestions: [suggestion('bob')] });
  const tree = await page.render(false);
  try {
    assert.equal(page.calls.linkLoads, 0);
    assert.deepEqual(page.calls.suggestionAsks, []);
    assert.deepEqual(page.calls.channels, []);
    // Typing (it can't happen, but still): no search goes out.
    await typeInSearch(tree, 'bo');
    assert.equal(page.screen.calls.timers.length, 0);
    await typeInSearch(tree, '');

    // You tap the Friends tab: now it loads and listens.
    await page.show(tree, true);
    assert.equal(page.calls.linkLoads, 1);
    assert.deepEqual(page.calls.suggestionAsks, [[ALICE, 100]]);
    // Two channels: friendships, and follows on their own (a server without follows can't break the first).
    assert.deepEqual(page.open(), ['friends-page-alice-1', 'friends-page-follows-alice-1']);
    assert.deepEqual(JSON.parse(JSON.stringify(page.listeners())), [
      ['postgres_changes', { event: '*', schema: 'public', table: 'friendships' }],
      ['postgres_changes', { event: '*', schema: 'public', table: 'follows' }],
    ]);
    assert.ok(tap(tree, 'Open @dan. Wants to follow you'));

    // You go to another tab: the listener is taken away, and what was on the page stays for when you come back.
    await page.show(tree, false);
    assert.deepEqual(page.open(), []);
    assert.deepEqual(page.calls.closed, ['friends-page-alice-1', 'friends-page-follows-alice-1']);
    assert.ok(tap(tree, 'Open @dan. Wants to follow you'));
    const loads = page.calls.linkLoads;
    page.fire();
    await flush();
    assert.equal(page.calls.linkLoads, loads, 'no reload while hidden');

    // Back again: everything is asked for again, on a channel with a NEW name (two on one name break realtime).
    await page.show(tree, true);
    assert.equal(page.calls.linkLoads, 2);
    assert.equal(page.calls.suggestionAsks.length, 2);
    assert.deepEqual(page.open(), ['friends-page-alice-2', 'friends-page-follows-alice-2']);
  } finally { await unmount(tree); }
  assert.deepEqual(page.open(), [], 'cleaned up when the page goes away');
});

test('Friends: someone asks to follow you while you are on the page – they show up without you doing anything', async () => {
  const page = loadPage({ suggestions: [suggestion('bob')] });
  const tree = await page.render();
  try {
    assert.equal(tap(tree, 'Open @dan. Wants to follow you'), undefined);
    page.state.links = [link('r1', 'dan', ALICE, 'pending')];
    const before = page.calls.changed;
    await act(async () => page.fire('friendships'));
    await flush();
    assert.equal(page.calls.changed, before + 1, 'the reload asks the server again, not a load from before the change');
    assert.equal(page.calls.linkLoads, 2);
    assert.deepEqual(body(tree).slice(1), ['label:Follow requests', 'tap:Open @dan. Wants to follow you', 'pill:Accept', "tap:Decline @dan's follow request", 'label:Quick Add', 'tap:Open @bob. 1 friend in common', 'pill:Follow', 'tap:Hide @bob']);
    // The follows channel does the same.
    await act(async () => page.fire('follows'));
    await flush();
    assert.equal(page.calls.linkLoads, 3);
  } finally { await unmount(tree); }
});

test('Friends: someone you may know asks to follow you while you are here – once you answer, they do not come back as a suggestion', async () => {
  for (const yes of [true, false]) {
    const page = loadPage({ suggestions: [suggestion('dan', 2), suggestion('bob')] });
    const tree = await page.render();
    try {
      page.state.links = [link('r1', 'dan', ALICE, 'pending')];
      await act(async () => page.fire());
      await flush();
      // Dan is shown once, as someone asking to follow you.
      const rest = ['label:Quick Add', 'tap:Open @bob. 1 friend in common', 'pill:Follow', 'tap:Hide @bob'];
      assert.deepEqual(body(tree).slice(1), ['label:Follow requests', 'tap:Open @dan. Wants to follow you', 'pill:Accept', "tap:Decline @dan's follow request", ...rest]);
      if (yes) await act(() => pill(tree, 'Accept', "Accept @dan's follow request").props.onPress());
      else await act(() => tap(tree, "Decline @dan's follow request").props.onPress());
      await flush();
      assert.deepEqual(page.calls.answered, [['r1', yes]]);
      // After a yes he stays under Follow requests for this visit with what changed (on this old server, a yes
      // makes you friends). After a no his row is gone. Either way he does not show up again under Quick Add.
      const after = yes ? ['label:Follow requests', "tap:Open @dan. You're friends now", 'pill:Friends', ...rest] : rest;
      assert.deepEqual(body(tree).slice(1), after, yes ? 'accepted' : 'declined');
      await act(async () => page.fire());
      await flush();
      assert.deepEqual(body(tree).slice(1), after, 'still after a live update');
      // The next time the server's list is asked for, it decides again (as everywhere else in the app).
      page.state.suggestions = [suggestion('dan', 2), suggestion('bob')];
      await act(() => tree.root.findByType('ScrollView').props.refreshControl.props.onRefresh());
      await flush();
      // After a no, the new list is shown as the server sends it. After a yes he is still under Follow requests for
      // this visit, so he is not shown twice.
      assert.equal(tap(tree, 'Open @dan. 2 friends in common') !== undefined, !yes, 'the new list is shown as the server sends it');
      if (yes) assert.ok(tap(tree, "Open @dan. You're friends now"));
    } finally { await unmount(tree); }
  }
});

test('Friends: answering someone you may know from the search results also keeps them out of the suggestions', async () => {
  const page = loadPage({ links: [link('r1', 'dan', ALICE, 'pending')], suggestions: [suggestion('dan', 2), suggestion('bob')], found: [person('dan')] });
  const tree = await page.render();
  try {
    await typeInSearch(tree, 'dan');
    await act(async () => page.screen.calls.timers[0]());
    await flush();
    assert.deepEqual(body(tree), ['label:Results', 'found:dan:asked_you']);
    // You say no from the result's own button (it calls the page back once it is done).
    page.state.links = [];
    await act(() => tree.root.findByType('PersonRow').props.right.props.onChanged());
    await flush();
    await typeInSearch(tree, '');
    assert.deepEqual(body(tree).slice(1), ['label:Quick Add', 'tap:Open @bob. 1 friend in common', 'pill:Follow', 'tap:Hide @bob']);
  } finally { await unmount(tree); }
});

test('Friends: an older load that answers late never replaces the newer one', async () => {
  const page = loadPage();
  const answers = [];
  page.screen.modules['@/lib/friends'].fetchMyFriendLinks = () => new Promise((resolve) => { answers.push(resolve); });
  const tree = await page.render();
  try {
    await act(async () => page.fire('friendships'));
    assert.equal(answers.length, 2);
    await act(async () => answers[1]([link('r1', 'dan', ALICE, 'pending')]));
    await act(async () => answers[0]([]));
    await flush();
    assert.ok(body(tree).includes('tap:Open @dan. Wants to follow you'));
  } finally { await unmount(tree); }
});

test('Friends: pulling down loads your friends and the suggestions again', async () => {
  const page = loadPage({ suggestions: [suggestion('bob')] });
  const tree = await page.render();
  try {
    const control = () => tree.root.findByType('ScrollView').props.refreshControl;
    assert.equal(control().props.refreshing, false);
    page.state.links = [link('f1', ALICE, 'zoe', 'accepted')];
    page.state.suggestions = [suggestion('cara', 4)];
    // The server takes a moment: the spinner at the top turns while it does, and stops when the answer is in.
    let answer;
    page.state.linksWait = new Promise((resolve) => { answer = resolve; });
    let done;
    await act(async () => { done = control().props.onRefresh(); });
    assert.equal(control().props.refreshing, true);
    await act(async () => { answer(); await done; });
    assert.equal(control().props.refreshing, false);
    assert.equal(page.calls.linkLoads, 2);
    assert.equal(page.calls.suggestionAsks.length, 2);
    assert.deepEqual(body(tree), ['tap:Invite friends', 'label:Quick Add', 'tap:Open @cara. 4 friends in common', 'pill:Follow', 'tap:Hide @cara']);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// 8. Small phones, big text, screen readers, colors
// ---------------------------------------------------------------------------

test('Friends: on a small phone the name gets shorter first – the buttons are never cut, and rows can grow with big text', async () => {
  const page = loadPage({
    links: [{ ...link('r1', 'dan', ALICE, 'pending'), requester: person('dan', 'Bentley Griffin The Third Of Somewhere') }],
    suggestions: [suggestion('bob')],
  });
  const tree = await page.render();
  try {
    const row = tap(tree, 'Open @dan. Wants to follow you');
    // The person takes the room that is left and may shrink to nothing; the buttons beside it never shrink.
    assert.deepEqual([flat(row.props.style({ pressed: false })).flex, flat(row.props.style({ pressed: false })).minWidth], [1, 0]);
    const line = rowAround(row);
    const buttons = line.findAllByType('View').find((node) => node !== line && flat(node.props.style).flexShrink === 0);
    assert.ok(buttons.findAllByType('PillButton').length === 1 && buttons.findAllByType('Pressable').length === 1, 'Accept and ✕ sit in the part that never shrinks');
    // Name and reason: one line each ("Bentley Gr…"), and they don't grow without end with big text.
    const [name, note] = row.findAllByType('Text');
    assert.equal(textOf(name), 'Bentley Griffin The Third Of Somewhere');
    for (const text of [name, note]) {
      assert.equal(text.props.numberOfLines, 1);
      assert.ok(text.props.maxFontSizeMultiplier <= 1.5);
    }
    assert.equal(flat(name.props.style).flexShrink, 1);
    // No row, card or button in these files has a fixed height that could cut words off (round spots aside).
    const rowStyle = flat(line.props.style);
    assert.equal(rowStyle.height, undefined);
    assert.ok(rowStyle.minHeight >= 44);
    for (const label of ['Invite friends']) {
      const card = flat(tap(tree, label).props.style({ pressed: false }));
      assert.equal(card.height, undefined, label);
      assert.ok(card.minHeight >= 44, label);
    }
    // The ✕ is small to look at but 44 points to touch.
    for (const label of ["Decline @dan's follow request", 'Hide @bob']) {
      const close = tap(tree, label);
      const size = flat(close.props.style({ pressed: false }));
      assert.ok(size.width + 2 * close.props.hitSlop >= 44 && size.height + 2 * close.props.hitSlop >= 44, label);
    }
    // Side margins on the page, and room for the tab bar under the last row.
    const list = flat(tree.root.findByType('ScrollView').props.contentContainerStyle);
    assert.deepEqual([list.paddingHorizontal, list.paddingBottom], [16, 80 + 16]);
    assert.equal(flat(tree.root.findByType('SearchPill').props.style).marginHorizontal, 16);
    assert.equal(tree.root.findByType('ScrollView').props.keyboardShouldPersistTaps, 'handled');
  } finally { await unmount(tree); }
});

test('Friends: a screen reader hears what each thing is and who it is about', async () => {
  const page = loadPage({ besties: true, links: [link('f1', ALICE, 'zoe', 'accepted'), link('r1', 'dan', ALICE, 'pending')], suggestions: [suggestion('bob')] });
  const tree = await page.render();
  try {
    assert.equal(tree.root.findByType('SearchPill').props.label, 'Find people or friends');
    assert.equal(tree.root.findByType('CircleButton').props.label, 'Scan a code');
    for (const label of ['Invite friends', 'Open @dan. Wants to follow you', "Decline @dan's follow request", 'Open @bob. 1 friend in common', 'Hide @bob']) {
      assert.equal(tap(tree, label).props.accessibilityRole, 'button', label);
    }
    assert.deepEqual(pills(tree).map((node) => node.props.accessibilityLabel), ["Accept @dan's follow request", 'Follow @bob']);
    // Icons that only decorate are hidden from the screen reader (the row or card says it all).
    const share = tap(tree, 'Invite friends').findByType('Ionicons');
    assert.equal(share.props.name, 'share-outline');
    assert.equal(share.props.accessibilityElementsHidden, true);
    assert.equal(share.props.importantForAccessibility, 'no');
  } finally { await unmount(tree); }
});

test('Friends: every color comes from the theme, and the page is see-through on a Peekaboo+ moving background', async () => {
  for (const file of FILES) {
    assert.doesNotMatch(readSource(file), /#[0-9a-fA-F]{3,8}\b|rgba?\(/, `${file} has no colors of its own`);
  }
  const page = loadPage({ links: [link('r1', 'dan', ALICE, 'pending')] });
  const tree = await page.render();
  try {
    assert.equal(flat(tree.root.findAllByType('View')[0].props.style).backgroundColor, 'PAGE');
    assert.equal(flat(tap(tree, 'Invite friends').props.style({ pressed: false })).backgroundColor, 'card');
    assert.equal(flat(tap(tree, 'Invite friends').props.style({ pressed: true })).backgroundColor, 'cardPressed');
    assert.equal(tap(tree, "Decline @dan's follow request").findByType('Ionicons').props.color, 'textMuted');
  } finally { await unmount(tree); }
});

test('Friends: the page goes through the follow functions only – it never writes follows or friendships itself', () => {
  const page = readSource('src/components/home/FriendsPage.tsx');
  // The server is only touched for the two live channels (as the My friends screen does).
  assert.deepEqual([...page.matchAll(/supabase\s*\.\s*(\w+)/g)].map((match) => match[1]), ['channel', 'channel', 'removeChannel', 'removeChannel']);
  for (const file of FILES.slice(1)) assert.doesNotMatch(readSource(file), /supabase/, file);
  assert.match(page, /fetchFriendSuggestions\(userId, QUICK_ADD_ASKED\)/);
  assert.match(page, /export function FriendsPage\(\{ visible \}: \{ visible: boolean \}\)/);
});

// ---------------------------------------------------------------------------
// 9. The small Follow button: its ✕ has a name for screen readers
// ---------------------------------------------------------------------------

test('FollowButton: the small ✕ says "Decline @name\'s follow request" to a screen reader; the big one says Decline', async () => {
  const answered = [];
  const screen = loadScreen('src/components/FollowButton.tsx', {
    '@/components/Overlays': { useOverlays: () => ({ showToast() {}, showOptions() {} }) },
    '@/lib/friends': { respondToRequest: async (...args) => { answered.push(args); } },
  });
  const { FollowButton } = screen.exports;
  const draw = async (small) => {
    let tree;
    await act(async () => {
      tree = renderer.create(React.createElement(FollowButton, { person: { id: 'dan', username: 'dan' }, relation: { kind: 'asked_you', youFollow: null, linkId: 'r1' }, onChanged() {}, small }));
    });
    return tree;
  };
  let tree = await draw(true);
  try {
    const [accept, decline] = tree.root.findAllByType('Button');
    assert.deepEqual([accept.props.title, decline.props.title], ['Accept', '✕']);
    assert.equal(decline.props.accessibilityLabel, "Decline @dan's follow request");
    assert.equal(accept.props.accessibilityLabel, "Accept @dan's follow request");
    await act(() => decline.props.onPress());
    // A server without follows yet: the old request is answered.
    assert.deepEqual(answered, [['r1', false]]);
  } finally { await unmount(tree); }
  tree = await draw(false);
  try {
    const decline = tree.root.findAllByType('Button')[1];
    assert.deepEqual([decline.props.title, decline.props.accessibilityLabel], ['Decline', "Decline @dan's follow request"]);
  } finally { await unmount(tree); }
});

test('Friends: someone who follows you and sent a friend request from the older app gets "Follow back" and a ✕ that says no (they stop following you too)', async () => {
  const page = loadPage();
  const { FollowPill } = page.followPill.exports;
  let changed = 0;
  const relation = { kind: 'follows_you', wantsFriends: true, linkId: 'r9' };
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(FollowPill, { person: person('sam'), relation, onChanged: () => { changed += 1; } })); });
  try {
    assert.ok(pill(tree, 'Follow back', 'Follow @sam back'));
    const no = tap(tree, "Decline @sam's friend request");
    assert.ok(no, 'a ✕ to say no');
    await act(() => no.props.onPress());
    await flush();
    assert.deepEqual(page.calls.answered, [['r9', false]], 'only the old friend request is turned down');
    // In the older app "no" means "stop everything": the server stops their follow too, and the words say so.
    assert.deepEqual(page.calls.toasts, ["Request declined. @sam doesn't follow you any more."]);
    assert.equal(changed, 1);
    // No second ✕ while the page loads again; they don't follow you now, so it is a plain Follow.
    assert.equal(tap(tree, "Decline @sam's friend request"), undefined);
    assert.ok(pill(tree, 'Follow'));
    assert.equal(pill(tree, 'Follow back'), undefined);
  } finally { await unmount(tree); }
});

test('Friends: pulling down asks for a new shuffle first, then loads Quick Add again', async () => {
  const page = loadPage({ suggestions: [suggestion('bob')] });
  const tree = await page.render();
  try {
    const asked = page.calls.order.length;
    await act(() => tree.root.findByType('ScrollView').props.refreshControl.props.onRefresh());
    await flush();
    assert.deepEqual(page.calls.order.slice(asked), ['shuffle', 'load']);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// 🎁 The one-time note: "Invite 5 friends, get Peekaboo+ free" (the owner, 2 Jan 2027)
// ---------------------------------------------------------------------------
const REWARD = { friends: 0, need: 5, months: 3, rewards: 0, giftUntil: null, canSay: false };
const NOTE = 'Invite 5 friends and get 3 months of Peekaboo+ free';

test('The first time you open the Friends tab the invite note shows, above everything else', async () => {
  const page = loadPage({ reward: REWARD });
  const tree = await page.render();
  assert.equal(body(tree)[0], `tap:${NOTE}`);
  assert.ok(said(tree).includes('Invite 5 friends, get Peekaboo+ free'));
  assert.ok(said(tree).includes('3 months free for every 5 friends who join. Tap to invite.'));
});

test('The note never comes a second time: not after leaving the tab, and not after opening the app again', async () => {
  const memory = new Map();
  const first = loadPage({ reward: REWARD, memory });
  const tree = await first.render();
  assert.ok(tap(tree, NOTE));
  // The app is closed and opened again (the same phone memory).
  const again = loadPage({ reward: REWARD, memory });
  const later = await again.render();
  assert.equal(tap(later, NOTE), undefined);
  assert.equal(again.state.rewardAsks, 0, 'the server is not even asked once the note was seen');
});

test('A tap on the note opens your invite card and the note goes away', async () => {
  const page = loadPage({ reward: REWARD });
  const tree = await page.render();
  await act(async () => { tap(tree, NOTE).props.onPress(); });
  assert.deepEqual(page.calls.routes.at(-1), ['push', '/invite-friends']);
  assert.equal(tap(tree, NOTE), undefined);
});

test('The ✕ puts the note away without opening anything', async () => {
  const page = loadPage({ reward: REWARD });
  const tree = await page.render();
  await act(async () => { tap(tree, 'Close this note').props.onPress(); });
  assert.equal(tap(tree, NOTE), undefined);
  assert.deepEqual(page.calls.routes, []);
});

test('While the Friends tab is not the page you are on, nothing is asked and nothing is used up', async () => {
  const memory = new Map();
  const page = loadPage({ reward: REWARD, memory });
  const tree = await page.render(false);
  assert.equal(page.state.rewardAsks, 0);
  assert.equal(memory.size, 0);
  await page.show(tree, true);
  assert.ok(tap(tree, NOTE));
});

test('A server without the invite reward shows no note', async () => {
  const memory = new Map();
  const page = loadPage({ reward: null, memory });
  const tree = await page.render();
  assert.equal(tap(tree, NOTE), undefined);
  assert.equal(memory.size, 0);
});

test('No signal: no note now, and it is not used up – it comes the next time the app is opened', async () => {
  const memory = new Map();
  const page = loadPage({ reward: REWARD, memory });
  page.state.rewardFails = true;
  const tree = await page.render();
  assert.equal(tap(tree, NOTE), undefined);
  const next = loadPage({ reward: REWARD, memory });
  assert.ok(tap(await next.render(), NOTE));
});

test('A phone that cannot remember shows no note at all, rather than again and again', async () => {
  const page = loadPage({ reward: REWARD });
  const broken = loadPure('src/lib/inviteNote.ts', {
    '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => { throw new Error('full'); } },
  });
  assert.equal(await broken.markInviteNoteSeen(ALICE), false);
  const unreadable = loadPure('src/lib/inviteNote.ts', {
    '@react-native-async-storage/async-storage': { getItem: async () => { throw new Error('broken'); }, setItem: async () => {} },
  });
  assert.equal(await unreadable.inviteNoteSeen(ALICE), true);
  assert.ok(page);
});

test('The note is kept per account: a second account on the same phone gets its own', async () => {
  const memory = new Map();
  await loadPage({ reward: REWARD, memory }).render();
  const other = loadPage({ me: 'bob', reward: REWARD, memory });
  assert.ok(tap(await other.render(), NOTE));
});

test('The note is not shown while you are searching', async () => {
  const page = loadPage({ reward: REWARD });
  const tree = await page.render();
  await typeInSearch(tree, 'zed');
  assert.equal(tap(tree, NOTE), undefined);
});
