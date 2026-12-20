// The rich list 👑: the weekly board (src/app/(app)/rich-list.tsx), the crown and the pill on a profile
// (src/components/coins/ProfileRichBadge.tsx) and the "👑 Rich list" row on a community's page.
// The server's own rules (who counts, ties, blocks) are tested with the database tests.
const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, renderScreen, act, textOf, unmount, host } = require('./harness.cjs');

const ME = 'me';
const WEEK_END = '2026-12-21T00:00:00.000Z';
const plain = (value) => JSON.parse(JSON.stringify(value));
const flush = () => act(() => new Promise((done) => setImmediate(done)));
const texts = (tree) => tree.root.findAllByType('Text').map(textOf);
const pressable = (tree, find) => tree.root.findAllByType('Pressable').find(typeof find === 'string' ? (node) => textOf(node) === find : find);
const labelled = (tree, start) => pressable(tree, (node) => (node.props.accessibilityLabel ?? '').startsWith(start));

const people = ['maya', 'jay', 'nina', 'leo', 'ava_m'];
const fullBoard = {
  weekStart: '2026-12-14T00:00:00.000Z',
  weekEnd: WEEK_END,
  top: [
    { userId: 'maya', rank: 1, given: 12400 },
    { userId: 'jay', rank: 2, given: 8900 },
    { userId: 'nina', rank: 3, given: 6150 },
    { userId: 'leo', rank: 4, given: 4800 },
    { userId: 'ava_m', rank: 5, given: 3950 },
  ],
  me: { rank: 14, given: 320 },
};

// The same words as the real helpers in src/lib/coins.ts.
const coinWords = {
  gold: {},
  coinText: (count) => Number(count).toLocaleString('en-US'),
  coinErrorText: (error) => (/network/i.test(error?.message ?? '') ? 'No internet. Try again.' : "That didn't work. Please try again."),
  resetsInText: (weekEnd, now) => {
    const minutes = Math.max(0, Math.floor((new Date(weekEnd).getTime() - now) / 60000));
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    if (days > 0) return `resets in ${days}d ${hours}h`;
    if (hours > 0) return `resets in ${hours}h ${minutes % 60}m`;
    return `resets in ${minutes}m`;
  },
};

// The board screen. `board`: what the server answers (a function gets the question). `mine`: your communities.
function richList({ board = fullBoard, mine = [], here = true, community, communitiesFail = () => false, now = '2026-12-17T20:00:00.000Z' } = {}) {
  const asked = { boards: [], people: [], communities: 0, balance: 0 };
  const screen = loadScreen('src/app/(app)/rich-list.tsx', {
    'expo-router': {
      router: Object.fromEntries(['back', 'push', 'replace', 'dismissTo'].map((name) => [name, (...args) => asked.routes.push([name, ...args])])),
      useLocalSearchParams: () => (community ? { community } : {}),
      useFocusEffect: (callback) => React.useEffect(callback, [callback]),
    },
    '@/components/coins/CoinArt': { CrownIcon: host('CrownIcon') },
    '@/lib/auth': { useMe: () => ({ userId: ME, profile: { id: ME, username: ME } }) },
    '@/lib/coins': {
      ...coinWords,
      useCoinsHere: () => here,
      useCoins: () => { asked.balance += 1; return 0; },
      fetchRichList: async (scope, picked, lastWeek) => {
        asked.boards.push([scope, picked ?? null, !!lastWeek]);
        const answer = typeof board === 'function' ? board(scope, picked, lastWeek) : board;
        if (answer instanceof Error) throw answer;
        return answer;
      },
      fetchCoinPeople: async (ids) => {
        asked.people.push([...ids]);
        return new Map(ids.filter((id) => people.includes(id) || id === ME).map((id) => [id, { id, username: id, display_name: id, avatar_path: null }]));
      },
    },
    '@/lib/communities': {
      COMMUNITIES_SHOWN: true,
      fetchMyCommunities: async () => { asked.communities += 1; if (communitiesFail()) throw new Error('Network request failed'); return mine.map((community) => ({ community, role: 'member' })); },
      fetchCommunity: async (id) => ({ community: { id, name: `Community ${id}` }, role: null }),
    },
  });
  asked.routes = [];
  // The clock of the screen's own world.
  screen.getBinding('Date').now = () => new Date(now).getTime();
  return { screen, asked };
}

async function open(options) {
  const setup = richList(options);
  const tree = await renderScreen(setup.screen);
  await flush();
  return { ...setup, tree };
}

test('the board: gold title, when it resets, the podium with the crown on number 1, rows from 4, and your own place', async () => {
  const { tree, asked } = await open();
  try {
    const shown = texts(tree);
    assert.ok(shown.includes('Rich list'));
    assert.ok(shown.includes('Most coins given this week · resets in 3d 4h'));
    assert.deepEqual(asked.boards, [['everyone', null, false]], 'asked once, for everyone, this week');
    assert.deepEqual(asked.people, [['maya', 'jay', 'nina', 'leo', 'ava_m']]);
    // The podium: 2 · 1 · 3, with one crown.
    assert.equal(tree.root.findAllByType('CrownIcon').length, 1);
    assert.ok(labelled(tree, 'Number 1: maya, 12,400 coins given'));
    assert.ok(labelled(tree, 'Number 2: jay, 8,900 coins given'));
    assert.ok(labelled(tree, 'Number 3: nina, 6,150 coins given'));
    assert.ok(labelled(tree, 'Number 4: leo, 4,800 coins given'));
    assert.ok(shown.includes('12,400') && shown.includes('4,800'));
    // You, pinned at the bottom.
    assert.ok(shown.includes('#14') && shown.includes('You') && shown.includes('320 given'));
    assert.ok(shown.includes('Coins a friend sends straight back to you don’t count.'));
    // No school tab yet.
    assert.deepEqual(tree.root.findAll((node) => node.props.accessibilityRole === 'tab' && node.type === 'Pressable').map(textOf), ['Everyone', 'Community']);
  } finally { await unmount(tree); }
});

test('a row or a podium place opens that person; "Send coins to climb" opens your friends', async () => {
  const { tree, asked } = await open();
  try {
    await act(() => labelled(tree, 'Number 4: leo').props.onPress());
    await act(() => labelled(tree, 'Number 1: maya').props.onPress());
    await act(() => pressable(tree, 'Send coins to climb').props.onPress());
    assert.deepEqual(asked.routes, [['push', '/profile/leo'], ['push', '/profile/maya'], ['push', '/friends']]);
  } finally { await unmount(tree); }
});

test('the time left is worked out again every minute', async () => {
  const { tree, screen } = await open({ now: '2026-12-20T22:30:00.000Z' });
  try {
    assert.ok(texts(tree).includes('Most coins given this week · resets in 1h 30m'));
    assert.deepEqual([...screen.calls.intervalMs.values()], [60000]);
    screen.getBinding('Date').now = () => new Date('2026-12-20T22:31:00.000Z').getTime();
    await act(() => [...screen.calls.intervals.values()][0]());
    assert.ok(texts(tree).includes('Most coins given this week · resets in 1h 29m'));
  } finally { await unmount(tree); }
});

test('nobody gave yet: "be the first"; and you gave nothing: the card says so', async () => {
  const { tree } = await open({ board: { ...fullBoard, top: [], me: { rank: null, given: 0 } } });
  try {
    const shown = texts(tree);
    assert.ok(shown.includes('Nobody has given coins yet this week – be the first'));
    assert.ok(shown.includes('You haven’t given any coins this week'));
    assert.ok(pressable(tree, 'Send coins to climb'));
  } finally { await unmount(tree); }
});

test('you on the board: your row and podium place say "You"', async () => {
  const board = { ...fullBoard, top: [{ userId: ME, rank: 1, given: 900 }, { userId: 'jay', rank: 2, given: 100 }], me: { rank: 1, given: 900 } };
  const { tree } = await open({ board });
  try {
    assert.ok(texts(tree).includes('#1') && texts(tree).includes('900 given'));
    assert.equal(textOf(labelled(tree, 'Number 1:').findAllByType('Text')[0]), 'You');
    assert.ok(labelled(tree, 'Number 1: You, 900 coins given'), 'a screen reader hears "You" too');
    // Number 3 is an empty place that can't be tapped.
    assert.equal(labelled(tree, 'Number 3'), undefined);
  } finally { await unmount(tree); }
});

test('Community: lists the communities you are in, shows the first one, and a tap on another shows that one', async () => {
  const { tree, asked } = await open({ mine: [{ id: 'c1', name: 'Dark Souls' }, { id: 'c2', name: 'Making ads' }] });
  try {
    assert.equal(asked.communities, 0, 'your communities are only asked for when the tab is opened');
    await act(() => pressable(tree, 'Community').props.onPress());
    await flush();
    assert.equal(asked.communities, 1);
    assert.deepEqual(asked.boards.at(-1), ['community', 'c1', false]);
    assert.equal(labelled(tree, 'Rich list of Dark Souls').props.accessibilityState.selected, true);
    await act(() => labelled(tree, 'Rich list of Making ads').props.onPress());
    await flush();
    assert.deepEqual(asked.boards, [['everyone', null, false], ['community', 'c1', false], ['community', 'c2', false]]);
    // Back to Everyone.
    await act(() => pressable(tree, 'Everyone').props.onPress());
    await flush();
    assert.deepEqual(asked.boards.at(-1), ['everyone', null, false]);
    assert.equal(asked.communities, 1, 'the list is kept');
  } finally { await unmount(tree); }
});

test('Community with no communities: a friendly note and a way to Communities, and no board is asked for', async () => {
  const { tree, asked } = await open();
  try {
    await act(() => pressable(tree, 'Community').props.onPress());
    await flush();
    assert.ok(texts(tree).includes('You’re not in a community yet'));
    assert.deepEqual(asked.boards, [['everyone', null, false]]);
    await act(() => pressable(tree, 'Go to Communities').props.onPress());
    assert.deepEqual(plain(asked.routes), [['dismissTo', { pathname: '/', params: { page: 'home' } }]]);
  } finally { await unmount(tree); }
});

test('opened from a community\'s page (?community=…): that community is picked, also when you have not joined it', async () => {
  const { tree, asked } = await open({ community: 'c9', mine: [{ id: 'c1', name: 'Dark Souls' }] });
  try {
    assert.deepEqual(asked.boards, [['community', 'c9', false]]);
    assert.equal(labelled(tree, 'Rich list of Community c9').props.accessibilityState.selected, true);
    assert.ok(labelled(tree, 'Rich list of Dark Souls'));
  } finally { await unmount(tree); }
});

test('"Last week" shows last week\'s final board with the badge line, and switches back', async () => {
  const { tree, asked } = await open();
  try {
    const toggle = () => labelled(tree, "Show last week's board");
    assert.equal(toggle().props.accessibilityState.checked, false);
    await act(() => toggle().props.onPress());
    await flush();
    assert.deepEqual(asked.boards.at(-1), ['everyone', null, true]);
    assert.equal(toggle().props.accessibilityState.checked, true);
    const shown = texts(tree);
    assert.ok(shown.includes('Last week’s top 10 wear their badge this week'));
    assert.ok(shown.includes('Most coins given last week · final board'));
    assert.ok(!shown.some((text) => text.includes('resets in')));
    await act(() => toggle().props.onPress());
    await flush();
    assert.deepEqual(asked.boards.at(-1), ['everyone', null, false]);
    assert.ok(!texts(tree).includes('Last week’s top 10 wear their badge this week'));
  } finally { await unmount(tree); }
});

test('it could not load: plain words and Retry, which asks again', async () => {
  let fails = true;
  const { tree, asked } = await open({ board: () => (fails ? new Error('Network request failed') : fullBoard) });
  try {
    assert.ok(texts(tree).includes('No internet. Try again.'));
    assert.equal(labelled(tree, 'Number 1'), undefined);
    fails = false;
    await act(() => pressable(tree, 'Retry').props.onPress());
    await flush();
    assert.equal(asked.boards.length, 2);
    assert.ok(labelled(tree, 'Number 1: maya'));
    assert.ok(!texts(tree).includes('No internet. Try again.'));
  } finally { await unmount(tree); }
});

test('while it loads there is a spinner and no numbers from another board', async () => {
  let answer;
  const { tree } = await open({ board: () => new Promise((done) => { answer = done; }) });
  try {
    assert.equal(tree.root.findAllByType('ActivityIndicator').length, 1);
    assert.ok(texts(tree).includes('Most coins given this week'));
    await act(async () => { answer(fullBoard); });
    await flush();
    assert.equal(tree.root.findAllByType('ActivityIndicator').length, 0);
  } finally { await unmount(tree); }
});

test('a server without coins: nothing is asked and no board or button is drawn', async () => {
  const { tree, asked } = await open({ here: false });
  try {
    assert.deepEqual(asked.boards, []);
    assert.equal(asked.communities, 0);
    assert.equal(pressable(tree, 'Send coins to climb'), undefined);
    assert.ok(texts(tree).includes('The rich list isn’t here yet.'));
  } finally { await unmount(tree); }
});

test('the week ends while you look: the fresh board is asked for once, not every minute', async () => {
  const { tree, screen, asked } = await open({ now: '2026-12-20T23:59:30.000Z' });
  try {
    assert.equal(asked.boards.length, 1);
    const tick = () => act(() => [...screen.calls.intervals.values()][0]());
    screen.getBinding('Date').now = () => new Date('2026-12-21T00:00:30.000Z').getTime();
    await tick();
    await flush();
    assert.equal(asked.boards.length, 2, 'the new week\'s board');
    // The server still answers with the same week end (a phone whose clock runs fast): no more questions.
    screen.getBinding('Date').now = () => new Date('2026-12-21T00:01:30.000Z').getTime();
    await tick();
    await flush();
    assert.equal(asked.boards.length, 2);
  } finally { await unmount(tree); }
});

test('an answer without a week end (an older server): the board shows, with no broken countdown', async () => {
  const { tree } = await open({ board: { ...fullBoard, weekEnd: undefined } });
  try {
    const shown = texts(tree);
    assert.ok(shown.includes('Most coins given this week'));
    assert.ok(!shown.some((text) => /NaN|resets in/.test(text)));
    assert.ok(labelled(tree, 'Number 1: maya'));
  } finally { await unmount(tree); }
});

test('switching quickly: only the newest board is shown, a slow older answer is thrown away', async () => {
  const waiting = [];
  const { tree, asked } = await open({ board: () => new Promise((done) => { waiting.push(done); }) });
  try {
    await act(() => labelled(tree, "Show last week's board").props.onPress());
    await flush();
    assert.deepEqual(asked.boards, [['everyone', null, false], ['everyone', null, true]]);
    const lastWeeks = { ...fullBoard, top: [{ userId: 'leo', rank: 1, given: 77 }], me: { rank: null, given: 0 } };
    await act(async () => { waiting[1](lastWeeks); });
    await flush();
    await act(async () => { waiting[0](fullBoard); });
    await flush();
    assert.ok(labelled(tree, 'Number 1: leo, 77 coins given'));
    assert.deepEqual(asked.people, [['leo']], 'no names are asked for the board that was left');
    assert.equal(labelled(tree, 'Number 1: maya'), undefined);
    assert.ok(texts(tree).includes('You didn’t give any coins last week'));
  } finally { await unmount(tree); }
});

test('an answer that arrives after the screen was closed changes nothing', async () => {
  let answer;
  const { tree, asked } = await open({ board: () => new Promise((done) => { answer = done; }) });
  await unmount(tree);
  await act(async () => { answer(fullBoard); });
  await flush();
  assert.deepEqual(asked.people, [], 'the names are not even asked for');
  assert.equal(tree.toJSON(), null);
});

test('your communities could not load: plain words and Retry; a community you can\'t see says so', async () => {
  let fails = true;
  const refused = Object.assign(new Error("You can't see this community"), { code: '42501' });
  const { tree, asked } = await open({
    mine: [{ id: 'c1', name: 'Dark Souls' }],
    communitiesFail: () => fails,
    board: (scope) => (scope === 'community' ? refused : fullBoard),
  });
  try {
    await act(() => pressable(tree, 'Community').props.onPress());
    await flush();
    assert.ok(texts(tree).includes('Couldn’t load your communities.'));
    assert.equal(asked.boards.length, 1, 'no board is asked for without a community');
    fails = false;
    await act(() => pressable(tree, 'Retry').props.onPress());
    await flush();
    assert.equal(asked.communities, 2);
    assert.deepEqual(asked.boards.at(-1), ['community', 'c1', false]);
    assert.ok(texts(tree).includes("You can't see this community's rich list."));
  } finally { await unmount(tree); }
});

test('the screen asks for your balance, which is how a server without coins is found out', async () => {
  const { tree, asked } = await open();
  try { assert.ok(asked.balance >= 1); } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// The crown and the pill on a profile
// ---------------------------------------------------------------------------
function badges({ winners = {}, here = true } = {}) {
  const asked = [];
  const routes = [];
  const screen = loadScreen('src/components/coins/ProfileRichBadge.tsx', {
    'expo-router': { router: { push: (to) => routes.push(to) } },
    '@/components/coins/CoinArt': { CrownIcon: host('CrownIcon') },
    '@/lib/coins': {
      gold: {},
      useCoinsHere: () => here,
      fetchRichBadges: async (ids) => {
        asked.push([...ids]);
        return new Map(ids.filter((id) => winners[id]).map((id) => [id, { rank: winners[id], given: 100 }]));
      },
    },
  });
  const { ProfileCrown, ProfileRichPill } = screen.exports;
  // Both pieces, as a profile draws them.
  const profile = (userId) => React.createElement(React.Fragment, null,
    React.createElement(ProfileCrown, { userId, avatarSize: 92 }),
    React.createElement(ProfileRichPill, { userId }));
  async function show(userId) {
    let tree;
    await act(async () => { tree = renderer.create(profile(userId)); });
    await flush();
    return tree;
  }
  return { screen, asked, routes, show };
}

test('profile of last week\'s number 1: the crown over the photo and "👑 #1 last week" – from ONE question', async () => {
  const { asked, routes, show } = badges({ winners: { maya: 1 } });
  const tree = await show('maya');
  try {
    assert.deepEqual(asked, [['maya']], 'the crown and the pill share one question');
    const crown = tree.root.findByType('CrownIcon');
    const holder = tree.root.findAllByType('View')[0];
    assert.equal(holder.props.pointerEvents, 'none', 'the crown never takes a tap away from the photo');
    assert.equal(holder.props.style.position, 'absolute');
    assert.ok(holder.props.style.top < 0, 'it sits above the top of the photo');
    assert.equal(holder.props.style.left, Math.round((92 - crown.props.width) / 2), 'in the middle');
    const pill = tree.root.findByType('Pressable');
    assert.equal(textOf(pill), '👑 #1 last week');
    assert.equal(pill.props.accessibilityRole, 'button');
    await act(() => pill.props.onPress());
    assert.deepEqual(routes, ['/rich-list']);
  } finally { await unmount(tree); }
});

test('numbers 2 to 10: "Top 10 last week · #4" and no crown; everyone else: nothing at all', async () => {
  const { show } = badges({ winners: { leo: 4, tom: 10, far: 11 } });
  const leo = await show('leo');
  try {
    assert.equal(leo.root.findAllByType('CrownIcon').length, 0);
    assert.equal(textOf(leo.root.findByType('Pressable')), 'Top 10 last week · #4');
  } finally { await unmount(leo); }
  const tom = await show('tom');
  try { assert.equal(textOf(tom.root.findByType('Pressable')), 'Top 10 last week · #10'); } finally { await unmount(tom); }
  for (const nobody of ['sam', 'far']) {
    const tree = await show(nobody);
    try { assert.equal(tree.toJSON(), null, nobody); } finally { await unmount(tree); }
  }
});

test('the answer is kept for 5 minutes (also across screens), then asked again', async () => {
  const { screen, asked, show } = badges({ winners: { maya: 1 } });
  let time = 1_000_000;
  screen.getBinding('Date').now = () => time;
  await unmount(await show('maya'));
  time += 4 * 60 * 1000;
  const again = await show('maya');
  try {
    assert.equal(asked.length, 1, 'opening the profile again asks nothing');
    assert.equal(again.root.findAllByType('CrownIcon').length, 1);
  } finally { await unmount(again); }
  await unmount(await show('sam'));
  assert.deepEqual(asked, [['maya'], ['sam']], 'each person has their own answer');
  time += 2 * 60 * 1000;
  await unmount(await show('maya'));
  assert.deepEqual(asked, [['maya'], ['sam'], ['maya']]);
  // Tests can start afresh.
  screen.exports.forgetRichBadges();
  await unmount(await show('sam'));
  assert.equal(asked.length, 4);
});

test('a server without coins: no question and nothing drawn', async () => {
  const { asked, show } = badges({ winners: { maya: 1 }, here: false });
  const tree = await show('maya');
  try {
    assert.deepEqual(asked, []);
    assert.equal(tree.toJSON(), null);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// The way in from a community's page
// ---------------------------------------------------------------------------
async function communityPage(here) {
  const routes = [];
  const screen = loadScreen('src/app/(app)/communities/[id].tsx', {
    'expo-router': {
      router: Object.fromEntries(['back', 'push', 'replace', 'dismissTo'].map((name) => [name, (...args) => routes.push([name, ...args])])),
      useLocalSearchParams: () => ({ id: 'c1' }),
      useFocusEffect: (callback) => React.useEffect(callback, [callback]),
    },
    'expo-image-picker': {},
    '@/components/communities/CommunityPicture': { CommunityPicture: host('CommunityPicture') },
    '@/components/communities/CommunityPostCard': { CommunityPostCard: host('CommunityPostCard') },
    '@/components/communities/usePostActions': { usePostActions: () => ({}) },
    '@/components/Overlays': { useOverlays: () => ({ showOptions() {}, showToast() {} }) },
    '@/components/ScreenHeader': { ScreenHeader: host('ScreenHeader'), RoundIconButton: host('RoundIconButton') },
    '@/components/ui/PillButton': { PillButton: host('PillButton') },
    '@/lib/auth': { useMe: () => ({ userId: ME, profile: { id: ME, username: ME } }) },
    '@/lib/coins': { useCoinsHere: () => here },
    '@/lib/communities': {
      COMMUNITIES_SHOWN: true,
      fetchCommunity: async () => ({ community: { id: 'c1', handle: 'dark_souls', name: 'Dark Souls', description: '', topic: 'gaming', member_count: 12, photo_path: null }, role: 'member' }),
      fetchCommunityPosts: async () => [],
      fetchMyCommunityLikes: async () => new Set(),
      topicLabel: () => 'Gaming',
    },
    '@/lib/errors': { friendlyError: (error) => error.message },
  });
  const tree = await renderScreen(screen);
  await flush();
  return { tree, routes };
}

test('a community\'s page has a "👑 Rich list" row that opens the board with that community picked', async () => {
  const { tree, routes } = await communityPage(true);
  try {
    assert.ok(texts(tree).includes('Dark Souls'));
    const row = labelled(tree, 'Rich list of this community');
    assert.equal(textOf(row), '👑 Rich list');
    await act(() => row.props.onPress());
    assert.deepEqual(plain(routes), [['push', { pathname: '/rich-list', params: { community: 'c1' } }]]);
  } finally { await unmount(tree); }
});

test('a community\'s page on a server without coins has no rich list row', async () => {
  const { tree } = await communityPage(false);
  try {
    assert.ok(texts(tree).includes('Dark Souls'));
    assert.equal(labelled(tree, 'Rich list of this community'), undefined);
  } finally { await unmount(tree); }
});
