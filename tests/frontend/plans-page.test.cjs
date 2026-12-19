const test = require('node:test');
const assert = require('node:assert/strict');
const { React, loadScreen, act, unmount, readSource, host } = require('./harness.cjs');
const { ME, person, plansWorld, flush, plain, words, pressable, render } = require('./plans-page-helpers.cjs');

// 📅 The Plans tab's page (the owner, 18 Dec 2026): src/components/home/PlansPage.tsx. One scroll, top to bottom:
// the title "Plans" with Find people and Scan a code, then (a) I'm down, (b) Who's down, (c) Today's plans with
// "+ Make a plan", (e) the small map, and (f) everything the Friends tab had (src/components/home/friends/
// FriendsSection.tsx – follow requests first, My friends, Import contacts, Invite friends, Quick Add). The (d) sheet
// opens from (b) and (c). People search results take the page's place, as on the old Friends tab.
// The page and the friends part are real; the plan parts are stand-ins here (their own tests: plans-page-*.test.cjs).

const link = (id, requester, addressee, status) => ({
  id, requester_id: requester, addressee_id: addressee, status, created_at: '2026-12-07T10:00:00Z', requester: person(requester), addressee: person(addressee),
});

function page({ links = [], suggestions = [], found = [], contacts = true, spots = [], spotsFail = false, friendsList = [person('sam'), person('zoe')] } = {}) {
  const world = plansWorld();
  const calls = { channels: [], closed: [], linkLoads: 0, friendLoads: 0, spotLoads: 0, searches: [], invited: [] };
  const supabase = {
    channel(name) {
      calls.channels.push(name);
      const channel = { name, on() { return channel; }, subscribe() { return channel; } };
      return channel;
    },
    removeChannel(channel) { calls.closed.push(channel.name); },
  };
  const friendsLib = {
    fetchMyFriendLinks: async () => { calls.linkLoads += 1; return links; },
    searchUsers: async (query) => { calls.searches.push(query); return found; },
    friendsChanged() {},
    fetchFriends: async () => { calls.friendLoads += 1; return friendsList; },
    cachedFriends: () => null,
    sendFriendRequest: async () => 'pending',
    respondToRequest: async () => {},
    removeFriendLink: async () => {},
  };
  const shared = {
    ...world.shared,
    '@/lib/friends': friendsLib,
    '@/lib/friendSuggestions': {
      fetchFriendSuggestions: async () => suggestions,
      suggestionWhy: (suggestion) => `${suggestion.mutual} in common`,
    },
    '@/lib/hiddenSuggestions': { hiddenSuggestionIds: async () => [], hideSuggestion: async () => {} },
    '@/lib/invite': { inviteFriends: (username) => calls.invited.push(username) },
    '@/lib/contacts': { CONTACTS_AVAILABLE: contacts },
    '@/lib/supabase': { supabase },
    '@/lib/plus': { usePlusFor() {} },
    '@/components/PersonRow': { PersonRow: host('PersonRow') },
    '@/lib/location': { fetchMapLocations: async () => { calls.spotLoads += 1; if (spotsFail) throw new Error('no signal'); return spots; } },
  };
  const personLine = loadScreen('src/components/home/friends/PersonLine.tsx', shared);
  const followPill = loadScreen('src/components/home/friends/FollowPill.tsx', { ...shared, './PersonLine': personLine.exports });
  const section = loadScreen('src/components/home/friends/FriendsSection.tsx', {
    ...shared,
    './PersonLine': personLine.exports,
    './FollowPill': followPill.exports,
    './InviteFriendsCard': loadScreen('src/components/home/friends/InviteFriendsCard.tsx', shared).exports,
    './ImportContactsCard': loadScreen('src/components/home/friends/ImportContactsCard.tsx', shared).exports,
  });
  const screen = loadScreen('src/components/home/PlansPage.tsx', {
    ...shared,
    './friends/FriendsSection': section.exports,
    './plans/DownToggle': { DownToggle: host('DownToggle') },
    './plans/WhoIsDown': { WhoIsDown: host('WhoIsDown') },
    './plans/TodaysPlans': { TodaysPlans: host('TodaysPlans') },
    './plans/MapPreviewCard': { MapPreviewCard: host('MapPreviewCard') },
    './plans/MakePlanSheet': { MakePlanSheet: host('MakePlanSheet') },
  });
  const { PlansPage } = screen.exports;
  return {
    world, calls, section, screen,
    draw: (visible = true) => render(React.createElement(PlansPage, { visible })),
    show: (tree, visible) => act(async () => tree.update(React.createElement(PlansPage, { visible }))),
  };
}

// What is on the page from top to bottom, a few words per part.
function outline(tree) {
  const parts = ['DownToggle', 'WhoIsDown', 'TodaysPlans', 'MapPreviewCard'];
  return tree.root.findAll((node) => typeof node.type === 'string').flatMap(({ type, props }) => {
    if (type === 'TabHeader') return [`title:${props.title}`];
    if (type === 'CircleButton') return [`round:${props.label}`];
    if (type === 'SearchPill') return [`search:${props.placeholder}`];
    if (parts.includes(type)) return [type];
    if (type === 'SectionLabel') return [`label:${props.title}`];
    if (type === 'PillButton') return [`pill:${props.title}`];
    if (type === 'PersonRow') return [`found:${props.person.id}`];
    if (type === 'Pressable' && props.accessibilityLabel) return [`tap:${props.accessibilityLabel}`];
    return [];
  });
}

test('The page takes exactly the props the Friends page took ({ visible }), and the home screen shows it in the second tab', () => {
  const source = readSource('src/components/home/PlansPage.tsx');
  assert.match(source, /export function PlansPage\(\{ visible, asScreen = false \}: \{ visible: boolean; asScreen\?: boolean \}\)/);
  assert.match(readSource('src/components/home/FriendsPage.tsx'), /export function FriendsPage\(\{ visible \}: \{ visible: boolean \}\)/);
});

test('Plans: the title with Find people and Scan, then I\'m down, Who\'s down, Today\'s plans, the map – and the Friends tab\'s part at the bottom, follow requests first', async () => {
  const made = page({
    links: [link('r1', 'dan', ME, 'pending'), link('f1', ME, 'zoe', 'accepted')],
    suggestions: [{ person: person('bob'), mutual: 2, reason: 'mutual' }],
  });
  const tree = await made.draw();
  try {
    assert.deepEqual(outline(tree), [
      'title:Plans', 'round:Find people', 'round:Scan a code',
      'DownToggle', 'WhoIsDown', 'TodaysPlans', 'MapPreviewCard',
      'label:Follow requests', 'tap:Open @dan. Wants to follow you', 'pill:Accept', "tap:Decline @dan's follow request",
      'tap:My friends', 'tap:Import contacts', 'tap:Invite friends',
      'label:Quick Add', 'tap:Open @bob. 2 in common', 'pill:Follow', 'tap:Hide @bob',
    ]);
    // No search box until Find people is tapped.
    assert.equal(tree.root.findAllByType('SearchPill').length, 0);
    // Each part is told whether the page is on screen.
    for (const part of ['DownToggle', 'WhoIsDown', 'TodaysPlans', 'MapPreviewCard']) {
      assert.equal(tree.root.findByType(part).props.visible, true, part);
      assert.equal(tree.root.findByType(part).props.me, ME, part);
    }
    // The map card gets everyone on the map, and the friends list goes to Who's down.
    assert.deepEqual(plain(tree.root.findByType('MapPreviewCard').props.spots), []);
    assert.deepEqual(plain(tree.root.findByType('WhoIsDown').props.friends.map((friend) => friend.id)), ['sam', 'zoe']);
    // The words on the page are about plans and friends – never "pull up".
    assert.equal(words(tree).some((line) => /pull up/i.test(line)), false);
  } finally { await unmount(tree); }
});

test('Plans: Scan a code and My friends each open their screen; Invite friends opens the share sheet', async () => {
  const made = page();
  const tree = await made.draw();
  try {
    await act(() => tree.root.findAllByType('CircleButton').find((node) => node.props.label === 'Scan a code').props.onPress());
    await act(() => pressable(tree, 'My friends').props.onPress());
    await act(() => pressable(tree, 'Import contacts').props.onPress());
    assert.deepEqual(made.world.calls.routes, [['push', '/scan'], ['push', '/friends'], ['push', '/contacts']]);
    await act(() => pressable(tree, 'Invite friends').props.onPress());
    assert.deepEqual(made.calls.invited, [ME]);
  } finally { await unmount(tree); }
});

test('Plans: Find people shows the search box; what it finds takes the page\'s place; closing it brings the page back', async () => {
  const made = page({ found: [person('bonnie')] });
  const tree = await made.draw();
  try {
    await act(() => tree.root.findAllByType('CircleButton').find((node) => node.props.label === 'Find people').props.onPress());
    const box = tree.root.findByType('SearchPill');
    assert.equal(box.props.placeholder, 'Find people or friends');
    assert.equal(box.props.autoFocus, true);
    await act(() => box.props.onChangeText('bon'));
    // The search waits a moment after you stop typing (the friends part's own timer).
    await act(async () => made.section.calls.timers.at(-1)());
    await flush();
    assert.deepEqual(made.calls.searches, ['bon']);
    assert.deepEqual(outline(tree).slice(3), ['search:Find people or friends', 'label:Results', 'found:bonnie']);
    // The plan parts are gone while the results show.
    assert.equal(tree.root.findAllByType('DownToggle').length, 0);
    await act(() => tree.root.findAllByType('CircleButton').find((node) => node.props.label === 'Close search').props.onPress());
    assert.equal(tree.root.findAllByType('SearchPill').length, 0);
    assert.equal(tree.root.findAllByType('DownToggle').length, 1);
  } finally { await unmount(tree); }
});

test('Plans: "Invite to a plan" and "+ Make a plan" open the Make a plan sheet – with that friend picked, or nobody', async () => {
  const made = page();
  const tree = await made.draw();
  try {
    assert.equal(tree.root.findAllByType('MakePlanSheet').length, 0, 'the sheet is made the first time it opens');
    await act(() => tree.root.findByType('WhoIsDown').props.onInvite(person('sam')));
    let sheet = tree.root.findByType('MakePlanSheet');
    assert.equal(sheet.props.visible, true);
    assert.equal(sheet.props.friend.id, 'sam');
    // What this server can make comes from the plans list (both yes in this pretend world).
    assert.deepEqual([sheet.props.canAll, sheet.props.canPick], [true, true]);
    await act(() => sheet.props.onClose());
    sheet = tree.root.findByType('MakePlanSheet');
    assert.equal(sheet.props.visible, false, 'closed, but kept (what you typed stays)');
    await act(() => tree.root.findByType('TodaysPlans').props.onMake());
    sheet = tree.root.findByType('MakePlanSheet');
    assert.equal(sheet.props.visible, true);
    assert.equal(sheet.props.friend, null);
    // After a send the page shows the toast (the sheet has closed by then).
    await act(() => sheet.props.onSent('📋 Plan made – your friends can see it'));
    assert.deepEqual(made.world.calls.toasts, ['📋 Plan made – your friends can see it']);
  } finally { await unmount(tree); }
});

test('Plans: nothing is loaded or listened to while the page is hidden; on screen it listens live for I\'m down and both kinds of plan', async () => {
  const made = page();
  const tree = await made.draw(false);
  try {
    assert.deepEqual(made.world.calls.listen, []);
    assert.deepEqual([made.calls.linkLoads, made.calls.friendLoads, made.calls.spotLoads], [0, 0, 0]);
    assert.deepEqual(made.calls.channels, []);
    assert.equal(tree.root.findByType('DownToggle').props.visible, false);
    await made.show(tree, true);
    await flush();
    assert.deepEqual(made.world.calls.listen.map(([what]) => what), ['down', 'plans', 'pullUps']);
    assert.deepEqual([made.calls.linkLoads, made.calls.friendLoads, made.calls.spotLoads], [1, 1, 1]);
    // The friends part keeps its own channel names.
    assert.ok(made.calls.channels.every((name) => name.startsWith('friends-page-')));
    await made.show(tree, false);
    assert.deepEqual(made.world.calls.stops, ['down', 'plans', 'pullUps']);
  } finally { await unmount(tree); }
});

test('Plans: pulling down loads everything again – friends, the map, I\'m down and both kinds of plan', async () => {
  const made = page();
  const tree = await made.draw();
  try {
    const refresh = tree.root.findByType('ScrollView').props.refreshControl;
    await act(() => refresh.props.onRefresh());
    await flush();
    assert.deepEqual([made.calls.linkLoads, made.calls.friendLoads, made.calls.spotLoads], [2, 2, 2]);
    assert.deepEqual(made.world.calls.refresh.map(([what, , force]) => [what, force]), [['down', true], ['plans', true], ['pullUps', true]]);
    assert.equal(tree.root.findByType('ScrollView').props.refreshControl.props.refreshing, false);
  } finally { await unmount(tree); }
});

test('Plans: the map failing to load is passed on as "failed" (never as nobody on the map)', async () => {
  const made = page({ spotsFail: true });
  const warn = console.warn;
  console.warn = () => {};
  const tree = await made.draw();
  try {
    const card = tree.root.findByType('MapPreviewCard');
    assert.equal(card.props.spots, null);
    assert.equal(card.props.failed, true);
  } finally { await unmount(tree); console.warn = warn; }
});

test('Plans page: colours only from the theme, and the old 1-hour "Down now" calls are not used', () => {
  for (const file of ['src/components/home/PlansPage.tsx', 'src/components/home/friends/FriendsSection.tsx', 'src/components/home/plans/WhoIsDown.tsx', 'src/components/home/plans/DownToggle.tsx']) {
    const source = readSource(file);
    assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b/, file);
    assert.doesNotMatch(source, /useDownNow|setDownNow|listenForDownNow|refreshDownNow/, file);
  }
});
