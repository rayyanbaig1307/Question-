const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, renderScreen, act, unmount, host, outboxStore, textOf, readSource } = require('./harness.cjs');

// See who's online 🟢 on the screens: the green dot in the Chat list and My friends, a small grey "5m" / "3h" / "1d"
// next to the name in the Chat list (up to 2 days), "Online now" / "Active 5m ago" / "Active 3h ago" / "Active 1d
// ago" under the name in a one-on-one chat, the "Show when I'm online" switch in Settings, and the one "I'm here"
// timer in the (app) layout. The words and the timers themselves are tested in tests/unit/online-client.test.mjs,
// and the server's rules in tests/database/online.test.mjs.

const ONLINE = { online: true, label: 'Online now', ago: null, spoken: 'Online now' };
const AWAY = { online: false, label: 'Active 5m ago', ago: '5m', spoken: 'Active 5 minutes ago' };
const HOURS = { online: false, label: 'Active 3h ago', ago: '3h', spoken: 'Active 3 hours ago' };
const DAY = { online: false, label: 'Active 1d ago', ago: '1d', spoken: 'Active 1 day ago' };

// A stand-in for src/lib/online.ts: `presence` is what useFriendsOnline gives back. `calls` records how screens use it
// (`hook`: [me, watch]; `options`: what else the screen said – `only` this friend, `draw` while on screen).
function onlineMock(presence = {}, { show = null, save } = {}) {
  const calls = { hook: [], options: [], watched: [], stops: 0, pings: [], saves: [], refreshed: [] };
  return {
    calls,
    useFriendsOnline: (me, watch = false, options = {}) => { calls.hook.push([me, watch]); calls.options.push(options); return new Map(Object.entries(presence)); },
    watchFriendsOnline: (me) => { calls.watched.push(me); return () => { calls.stops++; }; },
    refreshFriendsOnline: async (me, force) => { calls.refreshed.push([me, force]); },
    useOnlinePings: (me) => { calls.pings.push(me); },
    fetchShowOnline: async () => show,
    setShowOnline: async (me, on) => { calls.saves.push([me, on]); if (save) await save(on); return on; },
  };
}

// ---------------------------------------------------------------------------
// The dot itself, and a person's row
// ---------------------------------------------------------------------------
test('OnlineDot: a small green dot on the bottom-right of the picture, which taps and screen readers pass through', async () => {
  const { OnlineDot } = loadScreen('src/components/OnlineDot.tsx', { '@/theme': { colors: { green: 'GREEN', bg: 'BG', card: 'CARD' } } }).exports;
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(OnlineDot, { size: 52 })); });
  try {
    const dot = tree.root.findByType('View');
    const style = Object.assign({}, ...dot.props.style);
    assert.equal(dot.props.pointerEvents, 'none');
    assert.equal(dot.props.accessibilityElementsHidden, true);
    assert.equal(dot.props.importantForAccessibility, 'no-hide-descendants');
    assert.equal(style.backgroundColor, 'GREEN');
    assert.equal(style.borderColor, 'BG', 'cut into the page behind the picture');
    assert.equal(style.position, 'absolute');
    assert.ok(style.width >= 10 && style.width <= 52 / 3, `a small dot (${style.width})`);
  } finally { await unmount(tree); }
  await act(async () => { tree = renderer.create(React.createElement(OnlineDot, { size: 48, edge: 'CARD' })); });
  try { assert.equal(Object.assign({}, ...tree.root.findByType('View').props.style).borderColor, 'CARD'); } finally { await unmount(tree); }
});

test('PersonRow: `online` puts the dot on the picture and says "Online now" to screen readers; without it, nothing changes', async () => {
  const { PersonRow } = loadScreen('src/components/PersonRow.tsx', { '@/components/PlusBadge': { PlusBadge: host('PlusBadge') } }).exports;
  const bob = { id: 'bob', username: 'bob', display_name: 'Bob' };
  const label = (tree) => tree.root.findAllByType('Pressable')[0].props.accessibilityLabel;
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(PersonRow, { person: bob, online: true })); });
  try {
    assert.equal(tree.root.findAllByType('OnlineDot').length, 1);
    assert.equal(tree.root.findByType('OnlineDot').props.size, 48);
    assert.equal(label(tree), 'Open @bob. Online now');
  } finally { await unmount(tree); }
  await act(async () => { tree = renderer.create(React.createElement(PersonRow, { person: bob, online: true, status: '🟢 Down now · 45m left' })); });
  try { assert.equal(label(tree), 'Open @bob. Online now. Down now · 45m left'); } finally { await unmount(tree); }
  for (const props of [{}, { online: false }, { status: '🟢 Down now · 45m left' }]) {
    await act(async () => { tree = renderer.create(React.createElement(PersonRow, { person: bob, ...props })); });
    try {
      assert.equal(tree.root.findAllByType('OnlineDot').length, 0);
      assert.equal(label(tree), props.status ? 'Open @bob. Down now · 45m left' : 'Open @bob', 'the same words as before');
    } finally { await unmount(tree); }
  }
});

// ---------------------------------------------------------------------------
// My friends
// ---------------------------------------------------------------------------
const ALICE = 'alice'; // the person logged in (tests/frontend/harness.cjs)
const person = (id) => ({ id, username: id, display_name: id[0].toUpperCase() + id.slice(1) });
const link = (id, requester, addressee, status) => ({ id, requester_id: requester, addressee_id: addressee, status, requester: person(requester), addressee: person(addressee) });

function friendsScreen(online) {
  return loadScreen('src/app/(app)/friends.tsx', {
    'expo-router': { router: { push() {} }, useFocusEffect: (callback) => React.useEffect(callback, [callback]) },
    '@/components/FriendButton': { FriendButton: host('FriendButton') },
    '@/components/PersonRow': { PersonRow: host('PersonRow') },
    '@/lib/friends': {
      fetchMyFriendLinks: async () => [
        link('l1', ALICE, 'cara', 'accepted'),
        link('l2', 'bob', ALICE, 'accepted'),
        link('l3', ALICE, 'dan', 'accepted'),
        link('l4', 'eve', ALICE, 'pending'), // a request to you
        link('l5', ALICE, 'fay', 'pending'), // your request
      ],
      otherPerson: (l, me) => (l.requester_id === me ? l.addressee : l.requester),
      relationFrom: () => ({ kind: 'friends' }),
      searchUsers: async () => [],
      friendsChanged() {},
    },
    '@/lib/invite': { inviteFriends() {} },
    '@/lib/online': online,
    '@/lib/supabase': { supabase: { channel: () => ({ on() { return this; }, subscribe() { return this; } }), removeChannel() {} } },
  });
}

test('My friends: a green dot only on friends who are online now – never on "Active 5m ago", requests or strangers', async () => {
  // Eve and Fay are "online" here too, but only accepted friends may get a dot (the server only sends friends anyway).
  // Dan was on 3 hours ago: My friends stays as it was (only the Chat list says how long ago).
  const online = onlineMock({ bob: ONLINE, cara: AWAY, dan: HOURS, eve: ONLINE, fay: ONLINE });
  const tree = await renderScreen(friendsScreen(online));
  try {
    const rows = tree.root.findAllByType('PersonRow').map((row) => [row.props.person.id, row.props.online]);
    assert.deepEqual(rows, [['eve', false], ['cara', false], ['bob', true], ['dan', false], ['fay', false]]);
    assert.ok(!textOf(tree.toJSON()).match(/\b(5m|3h)\b|Active/), 'no "how long ago" here');
    // It asks the server while the screen is open (from its focus effect), and only reads in the hook.
    assert.deepEqual(online.calls.watched, [ALICE]);
    assert.ok(online.calls.hook.every(([me, watch]) => me === ALICE && watch === false));
    assert.equal(online.calls.stops, 0);
  } finally { await unmount(tree); }
  assert.equal(online.calls.stops, 1, 'leaving the screen stops asking');
});

test('My friends: before the server has it, no row gets a dot', async () => {
  const tree = await renderScreen(friendsScreen(onlineMock()));
  try {
    assert.ok(tree.root.findAllByType('PersonRow').every((row) => row.props.online === false));
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// The Chat list
// ---------------------------------------------------------------------------
// Light and Dark have their own textMuted; the stand-in theme gives it a name so the test can see it is used.
const THEME = { colors: { textMuted: 'MUTED', textFaint: 'FAINT' }, font: { body: { fontSize: 16 }, small: { fontSize: 13, fontWeight: '500', color: 'MUTED' }, label: {} }, radius: {}, space: {} };
function chatPage(online, { focused = true, groups = [] } = {}) {
  const noop = () => {};
  const screen = loadScreen('src/components/home/ChatPage.tsx', {
    '@/theme': THEME,
    'expo-router': { router: { push() {} }, useIsFocused: () => focused },
    '@/components/FriendButton': { FriendButton: host('FriendButton') }, '@/components/GroupFaces': { GroupFaces: host('GroupFaces') }, '@/components/PersonRow': { PersonRow: host('PersonRow') },
    '@/components/Overlays': { useOverlays: () => ({ showOptions: noop, showToast: noop }) },
    // You have written to all three (the Chat tab lists only friends you have sent something to).
    '@/lib/chat': { fetchRecentMessages: async () => [], fetchChatPartners: async () => new Set(['bob', 'cara', 'dan']), subscribeToMyMessages: () => noop, clearChat: async () => {} },
    '@/lib/friends': { fetchFriends: async () => [person('bob'), person('cara'), person('dan')] },
    '@/lib/closeFriends': { fetchCloseFriendIds: async () => new Set() },
    '@/lib/friendSettings': { fetchFriendSettings: async () => new Map() },
    '@/lib/groupChat': { fetchGroupChats: async () => new Map(), subscribeToGroupChat: () => noop },
    '@/lib/groups': { fetchGroups: async () => groups, counting: (g) => g.members, stillToPost: () => [] },
    '@/lib/invite': { inviteFriends: noop }, '@/lib/time': { timeAgo: () => 'now' },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ confirmBlock: noop }) },
    '@/lib/online': online,
    './HomeTabBar': { useTabBarSpace: () => 60 }, './PageHeader': { PageHeader: host('PageHeader') },
  });
  return (visible) => {
    screen.Component = () => React.createElement(screen.exports.ChatPage, { visible, inboxCount: 0, onRefreshInbox: noop });
    return screen;
  };
}
// Each chat row (the Pressable that opens a chat) and whether its picture has the dot.
// `ago`: the small grey "5m" / "3h" / "1d" bits of text in the row.
const chatRows = (tree) => tree.root.findAllByType('Pressable')
  .filter((node) => node.props.accessibilityHint === 'Hold for options')
  .map((row) => ({
    name: textOf(row.findAllByType('Text')[0]),
    dot: row.findAllByType('OnlineDot').length,
    label: row.props.accessibilityLabel,
    ago: row.findAllByType('Text').filter((text) => /^\d+[mhd]$/.test(textOf(text))).map(textOf),
    node: row,
  }));

test('Chat list: a green dot on the picture of a friend who is online now, and the row says so to screen readers', async () => {
  const online = onlineMock({ bob: ONLINE, cara: AWAY });
  const tree = await renderScreen(chatPage(online)(true));
  try {
    const rows = chatRows(tree);
    const bob = rows.find((row) => row.name === 'Bob');
    const cara = rows.find((row) => row.name === 'Cara');
    const dan = rows.find((row) => row.name === 'Dan');
    assert.deepEqual([bob.dot, cara.dot, dan.dot], [1, 0, 0], 'only "Online now" gets the dot (the list stays clean)');
    assert.match(bob.label, /^Bob\. Online now\. /);
    assert.deepEqual(bob.ago, [], 'online now: the dot, no "how long ago"');
    assert.match(cara.label, /^Cara\. Active 5 minutes ago\. /);
    assert.equal(dan.label, undefined, 'the other rows read their words as before');
    assert.equal(tree.root.findByType('OnlineDot').props.size, 52);
    // It asks while the Chat page is the one on screen.
    assert.deepEqual(online.calls.hook.at(-1), [ALICE, true]);
  } finally { await unmount(tree); }
});

test('Chat list: a small grey "5m", "3h" or "1d" next to the name of a friend who was on in the last 2 days', async () => {
  for (const [presence, ago, said] of [[AWAY, '5m', 'Active 5 minutes ago'], [HOURS, '3h', 'Active 3 hours ago'], [DAY, '1d', 'Active 1 day ago']]) {
    const screen = chatPage(onlineMock({ bob: ONLINE, cara: presence }))(true);
    const tree = await renderScreen(screen);
    try {
      const rows = chatRows(tree);
      const bob = rows.find((row) => row.name === 'Bob');
      const cara = rows.find((row) => row.name === 'Cara');
      const dan = rows.find((row) => row.name === 'Dan');
      assert.deepEqual([bob.ago, cara.ago, dan.ago], [[], [ago], []], ago);
      assert.equal(cara.dot, 0);
      // Screen readers hear the whole words ("Active 3 hours ago"), never "3h" (or "5m", which can be read as meters).
      assert.match(cara.label, new RegExp(`^Cara\\. ${said}\\. `));
      assert.ok(!cara.label.includes(ago));
      // Quiet: the small grey words of the theme (Light and Dark each have their own), and it never wraps.
      const styles = screen.getBinding('styles');
      const label = cara.node.findAllByType('Text').find((text) => textOf(text) === ago);
      assert.equal(label.props.style, styles.ago);
      assert.equal(styles.ago.color, 'MUTED');
      assert.ok(styles.ago.fontSize <= 13, 'no bigger than the line under the name');
      assert.equal(label.props.numberOfLines, 1);
      // A small grey dot before it (the green dot, gone grey), so it doesn't read like the last message's time on the
      // line below ("Opened · 3h"). The dot and the "3h" are one piece, which screen readers skip (the row says it).
      const box = cara.node.findAll((node) => node.type === 'View' && node.props.style === styles.agoBox)[0];
      assert.ok(box, 'the dot and the "3h" are one piece');
      assert.equal(textOf(box), ago);
      const dot = box.findAll((node) => node.type === 'View' && node.props.style === styles.agoDot)[0];
      assert.ok(dot, 'the small grey dot');
      assert.equal(dot.props.style, styles.agoDot);
      assert.equal(styles.agoDot.backgroundColor, 'FAINT');
      assert.ok(styles.agoDot.width <= 8 && styles.agoDot.width === styles.agoDot.height, 'a small round dot');
      assert.equal(box.props.accessibilityElementsHidden, true);
      assert.equal(box.props.importantForAccessibility, 'no-hide-descendants');
    } finally { await unmount(tree); }
  }
});

test('Chat list: at 320 wide or with big text the name gives way ("…"); the "3h" never shrinks and grows only a little', async () => {
  const online = onlineMock({ cara: HOURS });
  const screen = chatPage(online)(true);
  screen.modules['@/lib/chatPins'].useChatPins = () => ({ pins: ['friend:cara'], plus: true, toggle: async () => 'ok' });
  screen.modules['@/lib/friendSettings'].fetchFriendSettings = async () => new Map([['cara', { mute_messages: true }]]);
  screen.modules['@/lib/birthdays'].useFriendsBirthdays = () => new Set(['cara']);
  const tree = await renderScreen(screen);
  await act(async () => {});
  try {
    const styles = screen.getBinding('styles');
    const flat = (style) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
    const cara = chatRows(tree).find((row) => row.name === 'Cara');
    // The name's line, left to right: the name, (the ⭐ Plus pill – nothing here, Cara has no Plus), 🎂, "● 3h", 📌,
    // the muted bell.
    const nameLine = cara.node.findAll((node) => node.type === 'View' && node.props.style === styles.nameRow)[0];
    const star = screen.modules['@/components/PlusStar'].PlusStar;
    assert.equal(nameLine.children[1].type, star, 'the Plus pill comes right after the name');
    assert.equal(nameLine.children[1].props.userId, 'cara');
    const shown = nameLine.children.filter((child) => child.type !== star);
    const parts = shown.map((child) => (child.props.name ? `icon:${child.props.name}` : textOf(child)));
    assert.deepEqual(parts, ['Cara', '🎂', '3h', '📌', 'icon:notifications-off']);
    const [name, cake, agoBox, pin] = shown;
    assert.equal(name.props.numberOfLines, 1);
    assert.equal(flat(name.props.style).flexShrink, 1, 'the name ends in "…"');
    assert.equal(flat(agoBox.props.style).flexShrink, 0, 'the "● 3h" is never cut');
    const ago = agoBox.findAllByType('Text')[0];
    assert.equal(ago.props.numberOfLines, 1);
    // The "3h", the 🎂 and the 📌 grow only a little with big text, so the name gives way first and the 📌 and the
    // bell are never pushed off the row.
    for (const [what, node] of [['3h', ago], ['🎂', cake], ['📌', pin]]) {
      const most = node.props.maxFontSizeMultiplier;
      assert.ok(most >= 1.2 && most <= 1.5, `${what}: ${most}`);
    }
    assert.equal(name.props.maxFontSizeMultiplier, undefined, 'the name grows with the phone (and gives way)');
    // The row still says everything to screen readers.
    assert.match(cara.label, /^Cara\. Active 3 hours ago\. Birthday today\. Pinned\. Muted\. /);
  } finally { await unmount(tree); }
});

test('Chat list: the group tiles show nothing of it, even with a friend in the group who was on 3 hours ago', async () => {
  const groups = [{ id: 'g1', name: 'Gang', members: [{ userId: 'cara', profile: person('cara') }] }];
  const tree = await renderScreen(chatPage(onlineMock({ bob: ONLINE, cara: HOURS }), { groups })(true));
  await act(async () => {});
  try {
    // The groups are a row of tiles now (GroupTiles – a stand-in here; the tiles' own tests are in chat-list.test.cjs).
    // The tiles are never told who is online: they get the groups, their unread counts, the pins and the menu.
    const tiles = tree.root.findByType('GroupTiles');
    assert.deepEqual(Array.from(tiles.props.groups, (group) => group.name), ['Gang'], 'the group tile is there');
    assert.deepEqual(Object.keys(tiles.props).filter((name) => name !== 'children').sort(), ['chats', 'groups', 'onMenu', 'pins']);
    // Only the three friends' rows can have a dot or a "3h".
    assert.deepEqual(chatRows(tree).map((row) => row.name), ['Bob', 'Cara', 'Dan']);
  } finally { await unmount(tree); }
  // And the tiles' own code knows nothing of it.
  assert.doesNotMatch(readSource('src/components/home/GroupTiles.tsx'), /lib\/online|OnlineDot|Online now|Active /);
});

test('Chat list: a row with a label still says it is pinned or muted (the 📌 and the bell can\'t be heard)', async () => {
  const online = onlineMock({ bob: ONLINE, cara: ONLINE });
  const screen = chatPage(online)(true);
  screen.modules['@/lib/chatPins'].useChatPins = () => ({ pins: ['friend:bob', 'friend:dan'], plus: true, toggle: async () => 'ok' });
  screen.modules['@/lib/friendSettings'].fetchFriendSettings = async () => new Map([['cara', { mute_messages: true }]]);
  const tree = await renderScreen(screen);
  await act(async () => {});
  try {
    const rows = chatRows(tree);
    assert.match(rows.find((row) => row.name === 'Bob').label, /^Bob\. Online now\. Pinned\. /);
    assert.match(rows.find((row) => row.name === 'Cara').label, /^Cara\. Online now\. Muted\. /);
    assert.match(rows.find((row) => row.name === 'Dan').label, /^Dan\. Pinned\. /);
  } finally { await unmount(tree); }
});

test('Chat list: pulling down asks who is online again straight away', async () => {
  const online = onlineMock({ bob: ONLINE });
  const tree = await renderScreen(chatPage(online)(true));
  try {
    assert.deepEqual(online.calls.refreshed, []);
    await act(() => tree.root.findByType('FlatList').props.refreshControl.props.onRefresh());
    assert.deepEqual(online.calls.refreshed, [[ALICE, true]]);
  } finally { await unmount(tree); }
});

test('Chat list: it only asks the server – and draws the times again as they count up – while the Chat page is on screen and Home is the screen in front', async () => {
  const hidden = onlineMock();
  let tree = await renderScreen(chatPage(hidden)(false));
  try {
    assert.ok(hidden.calls.hook.every(([, watch]) => watch === false), 'another page of Home is showing');
    assert.ok(hidden.calls.options.every((options) => options.draw === false), 'not drawn again behind the Camera');
  } finally { await unmount(tree); }
  const covered = onlineMock();
  tree = await renderScreen(chatPage(covered, { focused: false })(true));
  try {
    assert.ok(covered.calls.hook.every(([, watch]) => watch === false), 'a chat or Settings is open on top');
    assert.ok(covered.calls.options.every((options) => options.draw === false));
  } finally { await unmount(tree); }
  const shown = onlineMock();
  tree = await renderScreen(chatPage(shown)(true));
  try {
    assert.deepEqual(shown.calls.hook.at(-1), [ALICE, true]);
    assert.equal(shown.calls.options.at(-1).draw, true);
    assert.equal(shown.calls.options.at(-1).only, undefined, 'the whole list');
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// A one-on-one chat
// ---------------------------------------------------------------------------
function chatScreen(online, { relation = 'friends', streak = 0, typing = false } = {}) {
  const noop = () => {};
  return loadScreen('src/app/(app)/chat/[id].tsx', {
    '@/lib/outbox': outboxStore(),
    'expo-router': { router: { push: noop }, useFocusEffect: (callback) => React.useEffect(callback, [callback]), useIsFocused: () => true, useLocalSearchParams: () => ({ id: 'bob' }) },
    'expo-image': { Image: host('ExpoImage') },
    'react-native-reanimated': { default: { View: host('AnimatedView') } },
    // The top bar shows what it's given (its title) so the test can read it.
    '@/components/ScreenHeader': { ScreenHeader: (props) => React.createElement('ScreenHeader', props, props.titleContent), RoundIconButton: host('RoundIconButton') },
    '@/components/IconButton': { IconButton: host('IconButton') },
    '@/components/DareComposer': { DareComposer: host('DareComposer') },
    '@/components/MessageActions': Object.fromEntries(['MessageActions', 'ReactionChips', 'ReplyQuote'].map((name) => [name, host(name)])),
    '@/components/VoiceNote': { MicButton: host('MicButton'), VoiceBubble: host('VoiceBubble') },
    '@/components/Overlays': { useOverlays: () => ({ showToast: noop, showOptions: noop }) },
    '@/lib/chat': {
      fetchConversation: async () => [], fetchDareStreak: async () => streak, markChatRead: async () => {}, cleanUpOpenedSnaps() {}, subscribeToMyMessages: () => noop,
      cachedConversation: () => null, rememberConversation: noop, subscribeToChat: () => noop,
      hideMessage: async () => {}, deleteMessage: async () => {}, searchConversation: async () => [],
      isChatPhoto: () => false, canReplay: () => false, canSave: () => false,
      shownInChatPath: () => null, openSnap: async () => {},
    },
    '@/lib/media': { useMediaUrl: () => null, useMediaUrls: () => ({}) },
    '@/lib/friends': { fetchRelation: async () => ({ kind: relation }) },
    '@/lib/profiles': { fetchProfile: async () => ({ id: 'bob', username: 'bob', display_name: 'Bob' }) },
    '@/lib/screenshots': { useScreenshotNotice() {} },
    '@/lib/reactions': { fetchReactions: async () => new Map(), subscribeToReactions: () => noop, toggleReaction: async () => {} },
    '@/lib/time': { timeAgo: () => 'now' },
    '@/lib/typing': { useTyping: () => ({ friendTyping: typing, onTextChange: noop, clearFriendTyping: noop }) },
    '@/lib/voice': { Audio: null },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ report() {} }) },
    '@/lib/plus': { usePlus: () => false },
    '@/lib/online': online,
  });
}
const headerText = (tree) => textOf(tree.root.findByType('ScreenHeader'));
// The innermost bits of text in the top bar, with their style.
const headerParts = (tree) => tree.root.findByType('ScreenHeader').findAllByType('Text')
  .filter((node) => node.findAllByType('Text').length === 1)
  .map((node) => [textOf(node), node.props.style]);

test('Chat: "Online now" under the name of a friend who has Peekaboo open, in green', async () => {
  const online = onlineMock({ bob: ONLINE });
  const screen = chatScreen(online);
  const tree = await renderScreen(screen);
  await act(async () => {});
  try {
    assert.equal(headerText(tree), 'BobOnline now');
    const styles = screen.getBinding('styles');
    const word = headerParts(tree).find(([text]) => text === 'Online now');
    assert.ok([word[1]].flat().includes(styles.headerOnline));
    // Asked while this chat is on screen, between friends; only Bob's words draw the chat again.
    assert.deepEqual(online.calls.hook.at(-1), [ALICE, true]);
    assert.deepEqual({ ...online.calls.options.at(-1) }, { only: 'bob', draw: true });
  } finally { await unmount(tree); }
});

test('Chat: "Active 5m ago", "Active 3h ago" or "Active 1d ago" (grey) when they were on in the last 2 days, and nothing after that', async () => {
  for (const [presence, words, said] of [[AWAY, 'Active 5m ago', 'Active 5 minutes ago'], [HOURS, 'Active 3h ago', 'Active 3 hours ago'], [DAY, 'Active 1d ago', 'Active 1 day ago']]) {
    const screen = chatScreen(onlineMock({ bob: presence }));
    const tree = await renderScreen(screen);
    await act(async () => {});
    try {
      assert.equal(headerText(tree), `Bob${words}`);
      const word = headerParts(tree).find(([text]) => text === words);
      assert.ok([word[1]].flat().includes(screen.getBinding('styles').headerActive), 'grey, not green');
      // Screen readers hear whole words.
      const text = tree.root.findByType('ScreenHeader').findAllByType('Text').find((node) => textOf(node) === words);
      assert.equal(text.props.accessibilityLabel, said);
    } finally { await unmount(tree); }
  }
  // With the dare streak on the same line.
  let tree = await renderScreen(chatScreen(onlineMock({ bob: DAY }), { streak: 3 }));
  await act(async () => {});
  try { assert.equal(headerText(tree), 'BobActive 1d ago· 🔥 3', 'just "· 🔥 3" next to it'); } finally { await unmount(tree); }
  tree = await renderScreen(chatScreen(onlineMock({})));
  await act(async () => {});
  try { assert.equal(headerText(tree), 'Bob', 'nothing under the name'); } finally { await unmount(tree); }
});

test('Chat: the dare streak shares the line, and "typing…" still wins', async () => {
  let tree = await renderScreen(chatScreen(onlineMock({ bob: ONLINE }), { streak: 3 }));
  await act(async () => {});
  try { assert.equal(headerText(tree), 'BobOnline now· 🔥 3'); } finally { await unmount(tree); }
  tree = await renderScreen(chatScreen(onlineMock({ bob: ONLINE }), { streak: 3, typing: true }));
  await act(async () => {});
  try { assert.equal(headerText(tree), 'Bobtyping…'); } finally { await unmount(tree); }
  tree = await renderScreen(chatScreen(onlineMock({}), { streak: 3 }));
  await act(async () => {});
  try { assert.equal(headerText(tree), 'Bob🔥 3 dare streak', 'as before'); } finally { await unmount(tree); }
});

test('Chat: on a small phone a long name or "Active 23h ago · 🔥 12" ends in "…" – never under the ••• button, and the streak\'s number is never cut', async () => {
  const screen = chatScreen(onlineMock({ bob: AWAY }), { streak: 12 });
  const tree = await renderScreen(screen);
  await act(async () => {});
  try {
    const flat = (style) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
    const styles = screen.getBinding('styles');
    const header = tree.root.findByType('ScreenHeader');
    // The picture + words: never wider than the middle of the top bar, and it can get narrower.
    const title = header.findAllByType('Pressable')[0];
    assert.equal(flat(title.props.style).maxWidth, '100%');
    assert.equal(flat(title.props.style).flexShrink, 1);
    // The name and the status line next to the picture can get narrower too (so the words are cut with "…")…
    const words = title.findAll((node) => node.type === 'View' && textOf(node) === 'BobActive 5m ago· 🔥 12')[0];
    assert.ok(words);
    assert.equal(flat(words.props.style).flexShrink, 1);
    assert.equal(flat(words.props.style).minWidth, 0);
    // …and in the name's line, the name gives way (the 🎂 after it stays).
    const name = header.findAllByType('Text').find((text) => text.props.numberOfLines === 1 && textOf(text) === 'Bob');
    assert.equal(flat(name.props.style).flexShrink, 1);
    // The status line: "· 🔥 12" never shrinks, so a cut can't make it look like "🔥 1" – when it doesn't fit (big text
    // on a small phone) it moves to the next line, and only "Active 5m ago" on its own can end in "…". There are no
    // words after it that a cut could turn into "🔥 12 d…" ("12 days"?).
    const line = header.findAll((node) => node.type === 'View' && node.props.style === styles.headerStatus)[0];
    assert.ok(line, 'the status line');
    assert.equal(flat(line.props.style).flexDirection, 'row');
    assert.equal(flat(line.props.style).flexWrap, 'wrap');
    assert.equal(flat(line.props.style).minWidth, 0);
    const [presence, number] = line.children;
    assert.deepEqual(line.children.map(textOf), ['Active 5m ago', '· 🔥 12']);
    assert.equal(flat(presence.props.style).flexShrink, 1);
    assert.equal(flat(presence.props.style).minWidth, 0);
    assert.equal(flat(number.props.style).flexShrink, 0, 'the number is never cut');
    for (const text of [presence, number]) assert.equal(text.props.numberOfLines, 1);
    // Screen readers hear what the 🔥 means.
    assert.equal(number.props.accessibilityLabel, '12 dare streak');
    // The cut "…" of "Active 5m ago" is grey like its words (not the streak's orange).
    assert.equal(flat(presence.props.style).color, flat(styles.headerActive).color);
  } finally { await unmount(tree); }
  // Without a streak, just the words.
  const plain = await renderScreen(chatScreen(onlineMock({ bob: HOURS })));
  await act(async () => {});
  try {
    assert.equal(headerText(plain), 'BobActive 3h ago');
  } finally { await unmount(plain); }
  // The streak on its own still says "dare streak" (and is cut with "…" too, as before).
  const alone = await renderScreen(chatScreen(onlineMock({}), { streak: 12 }));
  await act(async () => {});
  try {
    const streak = alone.root.findByType('ScreenHeader').findAllByType('Text').find((text) => textOf(text) === '🔥 12 dare streak');
    assert.equal(streak.props.numberOfLines, 1);
  } finally { await unmount(alone); }
});

test('Chat: not friends (any more) – nothing is shown and nothing is asked', async () => {
  const online = onlineMock({ bob: ONLINE });
  const tree = await renderScreen(chatScreen(online, { relation: 'none' }));
  await act(async () => {});
  try {
    assert.equal(headerText(tree), 'Bob');
    assert.deepEqual(online.calls.hook.at(-1), [ALICE, false]);
  } finally { await unmount(tree); }
});

test('Group chats show nothing of it', () => {
  assert.doesNotMatch(readSource('src/app/(app)/groups/chat/[id].tsx'), /lib\/online|OnlineDot|Online now/);
});

// ---------------------------------------------------------------------------
// Settings → Privacy & safety → "Show when I'm online"
// ---------------------------------------------------------------------------
function settingsScreen(online) {
  const toasts = [];
  const screen = loadScreen('src/app/(app)/settings.tsx', {
    expo: { reloadAppAsync: async () => {}, requireOptionalNativeModule: () => null },
    'expo-constants': { __esModule: true, default: { expoConfig: {}, executionEnvironment: 'standalone' }, ExecutionEnvironment: { Bare: 'bare', Standalone: 'standalone', StoreClient: 'storeClient' } },
    'expo-router': { router: { push() {} }, useFocusEffect: (callback) => React.useEffect(callback, [callback]) },
    '@/components/BirthdayForm': { formatBirthday: (value) => value },
    '@/components/DeleteAccountCheck': { DeleteAccountCheck: () => null },
    '@/components/Overlays': { useOverlays: () => ({ showToast: (...args) => toasts.push(args), showOptions() {} }) },
    '@/lib/auth': { useMe: () => ({ userId: 'alice', profile: { id: 'alice', username: 'alice', display_name: 'Alice', is_private: false, location_sharing: false, hit_ups_from: 'everyone' }, setProfile() {}, signOut: async () => {}, currentUserId: () => 'alice', refreshProfile: async () => ({}) }) },
    '@/lib/birthday': { fetchMyBirthday: async () => null },
    '@/lib/invite': { inviteFriends() {} },
    '@/lib/legal': { contactEmail: () => null },
    '@/lib/legalDocs': { LEGAL_DOCS: { terms: '' } },
    '@/lib/location': { setLocationSharing: async () => ({}) },
    '@/lib/notificationPrefs': { ALL_ON: {}, fetchNotificationPrefs: async () => ({ messages: true, drops: true }), saveNotificationPrefs: async () => {} },
    '@/lib/notifications': { scheduleDropNotifications: async () => {} },
    '@/lib/profiles': { deleteMyAccount: async () => {}, updateMyProfile: async () => ({}) },
    '@/lib/plus': { usePlus: () => false, useStorePlus: () => false, MANAGE_SUBSCRIPTION_URL: '', openManageSubscription: async () => {} },
    '@/lib/online': online,
  });
  screen.modules['react-native'].Linking = { openURL: async () => {} };
  return { screen, toasts };
}
const TITLE = "Show when I'm online";
// "on your picture": the online dot is the small dot on a friend's picture – not the 🟢 in "🟢 Down now · 45m left".
// Since 30 Nov it also says friends see how long ago you were on (the Privacy Policy promises to tell you in the app).
const HELP = "Friends see a green dot on your picture when you're on Peekaboo, and how long ago you were on (up to 2 days). Turn it off and you won't see theirs either.";
// The switch in the row with that title (the nearest switch above the title in the screen's tree).
const onlineSwitch = (tree) => {
  let node = tree.root.findAllByType('Text').find((text) => textOf(text) === TITLE);
  while (node && node.findAllByType('Switch').length === 0) node = node.parent;
  return node ? node.findByType('Switch') : null;
};

test('Settings: the switch is in Privacy & safety, on by default, with its help line in plain words', async () => {
  const { screen } = settingsScreen(onlineMock({}, { show: true }));
  const tree = await renderScreen(screen);
  await act(async () => {});
  try {
    const text = textOf(tree.toJSON());
    assert.ok(text.includes(TITLE));
    assert.ok(text.includes(HELP));
    assert.ok(text.indexOf('Privacy & safety') < text.indexOf(TITLE) && text.indexOf(TITLE) < text.indexOf('Notifications'), 'under Privacy & safety');
    assert.equal(onlineSwitch(tree).props.value, true);
  } finally { await unmount(tree); }
});

test('Settings: before the server has it (or with no signal), the switch is not shown at all', async () => {
  const { screen } = settingsScreen(onlineMock({}, { show: null }));
  const tree = await renderScreen(screen);
  await act(async () => {});
  try {
    assert.ok(!textOf(tree.toJSON()).includes(TITLE));
    assert.equal(onlineSwitch(tree), null);
  } finally { await unmount(tree); }
});

test('Settings: turning it off saves it for this account straight away and says what it means', async () => {
  const online = onlineMock({}, { show: true });
  const { screen, toasts } = settingsScreen(online);
  const tree = await renderScreen(screen);
  await act(async () => {});
  try {
    await act(() => onlineSwitch(tree).props.onValueChange(false));
    assert.deepEqual(online.calls.saves, [['alice', false]]);
    assert.equal(onlineSwitch(tree).props.value, false);
    assert.deepEqual(toasts.at(-1), ["🙈 You're hidden – and you won't see who's online"]);
    await act(() => onlineSwitch(tree).props.onValueChange(true));
    assert.deepEqual(online.calls.saves, [['alice', false], ['alice', true]]);
    assert.deepEqual(toasts.at(-1), ["🟢 Friends can see when you're online"]);
  } finally { await unmount(tree); }
});

test('Settings: a save that fails puts the switch back and says why', async () => {
  const online = onlineMock({}, { show: true, save: async () => { throw new Error('Your login has changed - please try again'); } });
  const { screen } = settingsScreen(online);
  const tree = await renderScreen(screen);
  await act(async () => {});
  try {
    await act(() => onlineSwitch(tree).props.onValueChange(false));
    assert.equal(onlineSwitch(tree).props.value, true);
    assert.deepEqual(screen.calls.alerts.at(-1), ['Could not save', 'Your login has changed - please try again']);
  } finally { await unmount(tree); }
});

test('Settings: flicking it twice quickly shows the last choice, even if the first answer comes in last', async () => {
  let releaseFirst;
  const first = new Promise((resolve) => { releaseFirst = resolve; });
  let n = 0;
  const online = onlineMock({}, { show: true, save: async () => { if (++n === 1) { await first; throw new Error('slow and failed'); } } });
  const { screen } = settingsScreen(online);
  const tree = await renderScreen(screen);
  await act(async () => {});
  try {
    let a;
    await act(async () => { a = onlineSwitch(tree).props.onValueChange(false); });
    await act(() => onlineSwitch(tree).props.onValueChange(true));
    releaseFirst();
    await act(() => a);
    assert.equal(onlineSwitch(tree).props.value, true);
    assert.equal(screen.calls.alerts.length, 0, 'the older failed save says nothing');
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// The (app) layout: one "I'm here" timer for the whole app
// ---------------------------------------------------------------------------
test('The (app) layout starts the one "I\'m here" timer for the logged-in account', async () => {
  const online = onlineMock();
  const screen = loadScreen('src/app/(app)/_layout.tsx', {
    'expo-router': { Stack: Object.assign(host('Stack'), { Screen: host('StackScreen') }) },
    '@/components/ProfileSetup': { useNeedsSetup: () => [false, () => {}, { failed: false, checking: false, retry() {} }], ProfileSetup: host('ProfileSetup') },
    '@/components/TermsGate': { TermsGate: host('TermsGate'), CouldNotCheck: host('CouldNotCheck') },
    '@/components/PendingInvite': { PendingInvite: host('PendingInvite') },
    '@/lib/auth': { useAuth: () => ({ userId: 'alice', profile: { id: 'alice', username: 'alice' } }) },
    '@/lib/communityDares': { syncCommunityDares: async () => {} },
    '@/lib/location': { useShareLocationWhileOpen() {} },
    '@/lib/notificationPrefs': { fetchNotificationPrefs: async () => ({ drops: true }) },
    '@/lib/notifications': { registerForPush() {}, scheduleDropNotifications: async () => {}, useNotificationTaps() {} },
    '@/lib/online': online,
  });
  const tree = await renderScreen(screen);
  try {
    assert.ok(online.calls.pings.length > 0);
    assert.ok(online.calls.pings.every((me) => me === 'alice'));
  } finally { await unmount(tree); }
  // Only the layout starts it: no screen has a timer of its own.
  for (const file of ['src/components/home/ChatPage.tsx', 'src/app/(app)/friends.tsx', 'src/app/(app)/chat/[id].tsx', 'src/app/(app)/settings.tsx']) {
    assert.doesNotMatch(readSource(file), /useOnlinePings|startOnlinePings|sayIAmHere|i_am_here/, file);
  }
  // And screens never call the server for it themselves.
  for (const file of ['src/components/home/ChatPage.tsx', 'src/app/(app)/friends.tsx', 'src/app/(app)/chat/[id].tsx', 'src/app/(app)/settings.tsx']) {
    assert.doesNotMatch(readSource(file), /friends_online|set_show_online|my_show_online/, file);
  }
});

// ---------------------------------------------------------------------------
// The one-time card: "🟢 New: friends can see when you're on Peekaboo"
// ---------------------------------------------------------------------------
function noticeCard({ needed = 'first', save } = {}) {
  const toasts = [];
  const marked = [];
  const asked = [];
  const saves = [];
  const showing = [];
  const online = { ...onlineMock(), setShowOnline: async (me, show) => { saves.push([me, show]); if (save) await save(show); return show; } };
  const screen = loadScreen('src/components/home/OnlineNoticeCard.tsx', {
    '@/lib/online': online,
    '@/lib/onlineNotice': { needsOnlineNotice: async (me) => { asked.push(me); return needed; }, markOnlineNoticeSeen: (me) => marked.push(me) },
    '@/components/Overlays': { useOverlays: () => ({ showToast: (...args) => toasts.push(args) }) },
  });
  let props = { me: ALICE, watch: true, onShowing: (up) => showing.push(up) };
  screen.Component = () => React.createElement(screen.exports.OnlineNoticeCard, props);
  return { screen, toasts, marked, asked, saves, showing, setProps: (next) => { props = { ...props, ...next }; } };
}
const NOTICE = "🟢 New: friends can see when you're on Peekaboo";
// For someone who tapped "Got it" on the first card (29 Nov, only the green dot): once more, about what's new.
const NOTICE_AGAIN = '🟢 New: friends can see how long ago you were on';
const NOTICE_WORDS = 'Your friends see a green dot on your picture while you have Peekaboo open, and how long ago you were on (like "Active 3h ago") for up to 2 days.';

test('Notice card: once the server has it and your switch is on, it says so once, with "Got it" and "Turn it off"', async () => {
  const card = noticeCard();
  const tree = await renderScreen(card.screen);
  await act(async () => {});
  try {
    const text = textOf(tree.toJSON());
    assert.ok(text.startsWith(NOTICE), text);
    assert.ok(text.includes(NOTICE_WORDS), text);
    assert.ok(text.includes("Settings → Privacy & safety – then you won't see theirs either."));
    assert.deepEqual(card.asked, [ALICE]);
    assert.equal(card.showing.at(-1), true, 'the Chat page knows (it keeps the birthday card for later)');
    await act(() => tree.root.findAllByType('Button').find((b) => b.props.title === 'Got it').props.onPress());
    assert.equal(tree.toJSON(), null);
    assert.deepEqual(card.marked, [ALICE], 'remembered, so it never shows again');
    assert.deepEqual(card.saves, [], '"Got it" keeps it on');
    assert.equal(card.showing.at(-1), false);
  } finally { await unmount(tree); }
});

test('Notice card: "Turn it off" turns the switch off for this account, says so, and goes; a failed save keeps it', async () => {
  const card = noticeCard();
  const tree = await renderScreen(card.screen);
  await act(async () => {});
  try {
    await act(() => tree.root.findAllByType('Button').find((b) => b.props.title === 'Turn it off').props.onPress());
    assert.deepEqual(card.saves, [[ALICE, false]]);
    assert.deepEqual(card.marked, [ALICE]);
    assert.equal(tree.toJSON(), null);
    assert.deepEqual(card.toasts.at(-1), ["🙈 You're hidden – and you won't see who's online"]);
  } finally { await unmount(tree); }
  const failing = noticeCard({ save: async () => { throw new Error('No connection'); } });
  const again = await renderScreen(failing.screen);
  await act(async () => {});
  try {
    await act(() => again.root.findAllByType('Button').find((b) => b.props.title === 'Turn it off').props.onPress());
    assert.ok(textOf(again.toJSON()).startsWith(NOTICE), 'still there, to try again');
    assert.deepEqual(failing.marked, []);
    assert.equal(failing.screen.calls.alerts.at(-1)[0], 'Could not save');
  } finally { await unmount(again); }
});

test('Notice card: someone who saw the first card (only the green dot) sees it once more, about "how long ago"', async () => {
  const card = noticeCard({ needed: 'again' });
  const tree = await renderScreen(card.screen);
  await act(async () => {});
  try {
    const text = textOf(tree.toJSON());
    assert.ok(text.startsWith(NOTICE_AGAIN), text);
    assert.ok(text.includes(NOTICE_WORDS), text);
    await act(() => tree.root.findAllByType('Button').find((b) => b.props.title === 'Got it').props.onPress());
    assert.equal(tree.toJSON(), null);
    assert.deepEqual(card.marked, [ALICE]);
  } finally { await unmount(tree); }
});

test('Notice card: nothing when there is nothing to tell, and it only asks while the Chat page is on screen', async () => {
  const none = noticeCard({ needed: null });
  let tree = await renderScreen(none.screen);
  await act(async () => {});
  try { assert.equal(tree.toJSON(), null); } finally { await unmount(tree); }
  const hidden = noticeCard();
  hidden.setProps({ watch: false });
  tree = await renderScreen(hidden.screen);
  await act(async () => {});
  try {
    assert.equal(tree.toJSON(), null);
    assert.deepEqual(hidden.asked, []);
  } finally { await unmount(tree); }
});

test('Chat page: the notice card sits above the chats, and the birthday card waits while it is up', async () => {
  const online = onlineMock();
  const screen = chatPage(online)(true);
  let up = null;
  const standIn = (props) => {
    const { onShowing } = props;
    React.useEffect(() => { if (up !== null) onShowing(up); }, [onShowing]);
    return React.createElement('OnlineNoticeCard', { me: props.me, watch: props.watch });
  };
  screen.modules['@/components/home/OnlineNoticeCard'].OnlineNoticeCard = standIn;
  up = true;
  let tree = await renderScreen(screen);
  await act(async () => {});
  try {
    const card = tree.root.findByType('OnlineNoticeCard');
    assert.deepEqual([card.props.me, card.props.watch], [ALICE, true]);
    assert.equal(tree.root.findAllByType('BirthdayAskCard').length, 0, 'one card at a time');
  } finally { await unmount(tree); }
  up = false;
  const second = chatPage(onlineMock())(true);
  second.modules['@/components/home/OnlineNoticeCard'].OnlineNoticeCard = standIn;
  tree = await renderScreen(second);
  await act(async () => {});
  try { assert.equal(tree.root.findAllByType('BirthdayAskCard').length, 1); } finally { await unmount(tree); }
});
