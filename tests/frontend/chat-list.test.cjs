const test = require('node:test');
const assert = require('node:assert/strict');
const { React, loadScreen, renderScreen, act, unmount, host } = require('./harness.cjs');

test('an old native Clear chat confirmation cannot clear the next account’s chat', async () => {
  let cleared = 0;
  const menus = [], noop = () => {};
  const screen = loadScreen('src/components/home/ChatPage.tsx', {
    '@/components/FriendButton': { FriendButton: host('FriendButton') }, '@/components/PersonRow': { PersonRow: host('PersonRow') },
    '@/components/Overlays': { useOverlays: () => ({ showOptions: menu => menus.push(menu), showToast: noop }) },
    '@/lib/chat': { fetchRecentMessages: async () => [], fetchChatPartners: async () => new Set(['bob']), subscribeToMyMessages: () => noop, clearChat: async () => { cleared++; } },
    '@/lib/friends': { fetchFriends: async () => [{ id: 'bob', username: 'bob', display_name: 'Bob' }] },
    '@/lib/closeFriends': { fetchCloseFriendIds: async () => new Set() },
    '@/lib/friendSettings': { fetchFriendSettings: async () => new Map() },
    '@/lib/groupChat': { fetchGroupChats: async () => new Map(), subscribeToGroupChat: () => noop },
    '@/lib/groups': { fetchGroups: async () => [] },
    '@/lib/invite': { inviteFriends: noop }, '@/lib/time': { timeAgo: () => 'now' },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ confirmBlock: noop }) },
    './HomeTabBar': { useTabBarSpace: () => 60 },
  });
  screen.Component = () => React.createElement(screen.exports.ChatPage, { visible: true, inboxCount: 0, onRefreshInbox: noop });
  const tree = await renderScreen(screen);
  await act(() => tree.root.findAllByType('Pressable').find(node => node.props.onLongPress).props.onLongPress());
  await act(() => menus[0].options.find(item => item.label.includes('Clear chat')).onPress());
  const confirmed = screen.calls.alerts[0][2].find(item => item.text === 'Clear').onPress;
  await unmount(tree); await act(() => confirmed());
  assert.equal(cleared, 0);
});

// ---------------------------------------------------------------------------
// Pinned chats (Peekaboo+): the real src/lib/chatPins.ts, with a pretend file on the phone.
// ---------------------------------------------------------------------------
const { textOf, readSource: readSourceOf } = require('./harness.cjs');

// The Chat page with the REAL group tiles inside it (src/components/home/GroupTiles.tsx; every other test of the
// page gets a stand-in for them). The tiles use the Chat page's own router, pins and colors, so a tap on a tile
// shows up in screen.calls.routes like a tap on a chat row.
function loadChatPage(overrides = {}) {
  let tiles = null;
  const screen = loadScreen('src/components/home/ChatPage.tsx', {
    ...overrides,
    './GroupTiles': { GroupTiles: props => React.createElement(tiles.GroupTiles, props) },
  });
  tiles = loadScreen('src/components/home/GroupTiles.tsx', {
    'expo-router': screen.modules['expo-router'],
    '@/lib/chatPins': screen.modules['@/lib/chatPins'],
    '@/theme': screen.modules['@/theme'],
    'expo-image': { Image: host('Image') },
    '@/lib/media': { avatarUrl: path => (path ? `https://pictures.test/${path}` : null) },
  });
  screen.tiles = tiles;
  tiles = tiles.exports;
  return screen;
}
// The group tiles, left to right (they sit in the one sideways row), and the name under a tile's square.
const groupTiles = tree => tree.root.findAllByType('ScrollView').flatMap(row => row.findAllByType('Pressable'));
const tileName = tile => textOf(tile.findAllByType('Text').at(-1));

function pinsSetup({ plus, file = null }) {
  const disk = { text: file };
  class FakeFile {
    get exists() { return disk.text !== null; }
    textSync() { return disk.text; }
    create() { disk.text = ''; }
    async write(text) { disk.text = text; }
  }
  const pinsModule = loadScreen('src/lib/chatPins.ts', {
    'expo-file-system': { File: FakeFile, Paths: { document: 'documents' } },
    './auth': { useMe: () => ({ userId: 'alice' }) },
    './plus': { usePlus: () => plus },
  });
  const menus = [], noop = () => {};
  const screen = loadChatPage({
    '@/components/FriendButton': { FriendButton: host('FriendButton') }, '@/components/PersonRow': { PersonRow: host('PersonRow') },
    '@/components/Overlays': { useOverlays: () => ({ showOptions: menu => menus.push(menu), showToast: (...args) => screen.calls.toasts.push(args) }) },
    '@/lib/chat': { fetchRecentMessages: async () => [], fetchChatPartners: async () => new Set(['bob', 'carol', 'dave', 'erin']), subscribeToMyMessages: () => noop, clearChat: async () => {} },
    '@/lib/friends': { fetchFriends: async () => ['bob', 'carol', 'dave', 'erin'].map(id => ({ id, username: id, display_name: id.toUpperCase() })) },
    '@/lib/closeFriends': { fetchCloseFriendIds: async () => new Set() },
    '@/lib/friendSettings': { fetchFriendSettings: async () => new Map() },
    '@/lib/groupChat': { fetchGroupChats: async () => new Map(), subscribeToGroupChat: () => noop },
    '@/lib/groups': { fetchGroups: async () => [{ id: 'g1', name: 'Gang', members: [] }, { id: 'g2', name: 'Crew', members: [] }] },
    '@/lib/chatPins': pinsModule.exports,
    '@/lib/invite': { inviteFriends: noop }, '@/lib/time': { timeAgo: () => 'now' },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ confirmBlock: noop }) },
    './HomeTabBar': { useTabBarSpace: () => 60 },
  });
  screen.Component = () => React.createElement(screen.exports.ChatPage, { visible: true, inboxCount: 0, onRefreshInbox: noop });
  return { screen, menus, disk };
}
// The things you can hold down, in the order they are drawn, by name: the group tiles first (left to right), then
// the chat rows (top to bottom).
const holdable = tree => tree.root.findAllByType('Pressable').filter(node => node.props.onLongPress);
// A group tile's name is the words under its square; a chat row's name is its first words.
const nameOf = (tree, node) => (groupTiles(tree).includes(node) ? tileName(node) : textOf(node.findAllByType('Text')[0]));
// A pinned tile or row has a small 📌; it's written here as "NAME 📌".
const rowNames = tree => holdable(tree).map(node => {
  const name = nameOf(tree, node);
  const pinned = node.findAllByType('Text').some(text => textOf(text).trim() === '📌');
  return pinned ? `${name} 📌` : name;
});
async function choose(tree, menus, rowName, label) {
  const row = holdable(tree).find(node => nameOf(tree, node).startsWith(rowName));
  await act(() => row.props.onLongPress());
  const item = menus.at(-1).options.find(option => option.label === label);
  assert.ok(item, `${rowName} menu has ${label}`);
  await act(() => item.onPress());
}

test('without Peekaboo+, Pin to top opens the Peekaboo+ page and pins nothing', async () => {
  const { screen, menus, disk } = pinsSetup({ plus: false });
  const tree = await renderScreen(screen);
  await choose(tree, menus, 'CAROL', '📌 Pin to top');
  await choose(tree, menus, 'Gang', '📌 Pin to top');
  assert.deepEqual(screen.calls.routes, [['push', '/plus'], ['push', '/plus']]);
  assert.equal(disk.text, null);
  assert.deepEqual(rowNames(tree), ['Gang', 'Crew', 'BOB', 'CAROL', 'DAVE', 'ERIN']);
  await unmount(tree);
});

test('Peekaboo+ pins up to 3 chats, shown first in pin order with a 📌, and saved for this account only', async () => {
  const { screen, menus, disk } = pinsSetup({ plus: true, file: JSON.stringify({ someone: ['friend:erin'] }) });
  const tree = await renderScreen(screen);
  assert.deepEqual(rowNames(tree), ['Gang', 'Crew', 'BOB', 'CAROL', 'DAVE', 'ERIN']);
  await choose(tree, menus, 'DAVE', '📌 Pin to top');
  await choose(tree, menus, 'Crew', '📌 Pin to top');
  await choose(tree, menus, 'CAROL', '📌 Pin to top');
  assert.deepEqual(rowNames(tree), ['Crew 📌', 'Gang', 'DAVE 📌', 'CAROL 📌', 'BOB', 'ERIN']);
  // A 4th pin is refused kindly.
  await choose(tree, menus, 'BOB', '📌 Pin to top');
  assert.match(screen.calls.toasts.at(-1)[0], /up to 3 chats/);
  assert.deepEqual(JSON.parse(disk.text), { someone: ['friend:erin'], alice: ['friend:dave', 'group:g2', 'friend:carol'] });
  // Unpinning frees a place.
  await choose(tree, menus, 'DAVE', '📌 Unpin');
  await choose(tree, menus, 'BOB', '📌 Pin to top');
  assert.deepEqual(rowNames(tree), ['Crew 📌', 'Gang', 'CAROL 📌', 'BOB 📌', 'DAVE', 'ERIN']);
  assert.deepEqual(JSON.parse(disk.text).alice, ['group:g2', 'friend:carol', 'friend:bob']);
  assert.deepEqual(screen.calls.routes, []);
  await unmount(tree);
});

test('a pinned chat that is gone does not use up a place', async () => {
  const { screen, menus, disk } = pinsSetup({ plus: true, file: JSON.stringify({ alice: ['friend:gone', 'group:old', 'friend:bob'] }) });
  const tree = await renderScreen(screen);
  await choose(tree, menus, 'DAVE', '📌 Pin to top');
  assert.deepEqual(JSON.parse(disk.text).alice, ['friend:bob', 'friend:dave']);
  assert.deepEqual(rowNames(tree), ['Gang', 'Crew', 'BOB 📌', 'DAVE 📌', 'CAROL', 'ERIN']);
  await unmount(tree);
});

test('a vote on a group dare proof (a message UPDATE) does not reload the Chat list; a new message does', async () => {
  let loads = 0, onChange = null;
  const noop = () => {};
  const screen = loadScreen('src/components/home/ChatPage.tsx', {
    '@/components/FriendButton': { FriendButton: host('FriendButton') }, '@/components/PersonRow': { PersonRow: host('PersonRow') },
    '@/components/Overlays': { useOverlays: () => ({ showOptions: noop, showToast: noop }) },
    '@/lib/chat': { fetchRecentMessages: async () => [], fetchChatPartners: async () => new Set(), subscribeToMyMessages: () => noop, clearChat: async () => {} },
    '@/lib/friends': { fetchFriends: async () => [] },
    '@/lib/closeFriends': { fetchCloseFriendIds: async () => new Set() },
    '@/lib/friendSettings': { fetchFriendSettings: async () => new Map() },
    '@/lib/groupChat': { fetchGroupChats: async () => { loads++; return new Map(); }, subscribeToGroupChat: (_group, listener) => { onChange = listener; return noop; } },
    '@/lib/groups': { fetchGroups: async () => [] },
    '@/lib/invite': { inviteFriends: noop }, '@/lib/time': { timeAgo: () => 'now' },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ confirmBlock: noop }) },
    './HomeTabBar': { useTabBarSpace: () => 60 },
  });
  screen.Component = () => React.createElement(screen.exports.ChatPage, { visible: true, inboxCount: 0, onRefreshInbox: noop });
  const tree = await renderScreen(screen);
  try {
    const before = loads;
    await act(() => onChange({ event: 'UPDATE', message: { id: 'p1', proof_legit: 1, proof_cap: 0 } }));
    assert.equal(loads, before);
    await act(() => onChange({ event: 'INSERT', message: { id: 'm2' } }));
    assert.equal(loads, before + 1);
  } finally { await unmount(tree); }
});

test('each friend\'s picture in the Chat list is a story picture: tap = their story (or the chat), hold = the menu; rings are checked when Chat opens', async () => {
  const menus = [], refreshed = [], noop = () => {};
  const screen = loadScreen('src/components/home/ChatPage.tsx', {
    '@/components/FriendButton': { FriendButton: host('FriendButton') }, '@/components/PersonRow': { PersonRow: host('PersonRow') },
    '@/components/Overlays': { useOverlays: () => ({ showOptions: menu => menus.push(menu), showToast: noop }) },
    '@/lib/chat': { fetchRecentMessages: async () => [], fetchChatPartners: async () => new Set(['bob']), subscribeToMyMessages: () => noop, clearChat: async () => {} },
    '@/lib/friends': { fetchFriends: async () => [{ id: 'bob', username: 'bob', display_name: 'Bob', avatar_path: 'bob/a.jpg' }] },
    '@/lib/closeFriends': { fetchCloseFriendIds: async () => new Set() },
    '@/lib/friendSettings': { fetchFriendSettings: async () => new Map() },
    '@/lib/groupChat': { fetchGroupChats: async () => new Map(), subscribeToGroupChat: () => noop },
    '@/lib/groups': { fetchGroups: async () => [] },
    '@/lib/invite': { inviteFriends: noop }, '@/lib/time': { timeAgo: () => 'now' },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ confirmBlock: noop }) },
    '@/lib/storyRings': { refreshStoryBadges: async (...args) => { refreshed.push(args); }, useStoryBadge: (_me, id) => (id === 'bob' ? { allSeen: false, closeFriends: false } : null) },
    './HomeTabBar': { useTabBarSpace: () => 60 },
  });
  screen.Component = () => React.createElement(screen.exports.ChatPage, { visible: true, inboxCount: 0, onRefreshInbox: noop });
  const tree = await renderScreen(screen);
  try {
    assert.deepEqual(refreshed, [['alice']]);
    const [picture] = tree.root.findAllByType('StoryAvatar');
    assert.equal(picture.props.person.id, 'bob');
    assert.equal(picture.props.size, 52);
    // No story: tapping the picture opens the chat, like the rest of the row (StoryAvatar opens the story itself).
    await act(() => picture.props.onPress());
    assert.deepEqual(screen.calls.routes.at(-1), ['push', '/chat/bob']);
    await act(() => picture.props.onLongPress());
    assert.equal(menus.length, 1, 'holding the picture opens the same menu as holding the row');
    // Screen readers: the row offers "Watch their story" when they have one.
    const row = tree.root.findAllByType('Pressable').find(node => node.props.accessibilityActions);
    assert.deepEqual(JSON.parse(JSON.stringify(row.props.accessibilityActions)), [{ name: 'watchStory', label: 'Watch their story' }]);
    await act(() => row.props.onAccessibilityAction({ nativeEvent: { actionName: 'watchStory' } }));
    assert.deepEqual(JSON.parse(JSON.stringify(screen.calls.routes.at(-1))), ['push', { pathname: '/stories/[user]', params: { user: 'bob' } }]);
  } finally { await unmount(tree); }
});

test('a group Guess Who posted or deleted in any of your groups reloads the group tiles, with its own listener', async () => {
  let loads = 0;
  const listeners = [], stopped = [], noop = () => {};
  const screen = loadChatPage({
    '@/components/FriendButton': { FriendButton: host('FriendButton') }, '@/components/PersonRow': { PersonRow: host('PersonRow') },
    '@/components/Overlays': { useOverlays: () => ({ showOptions: noop, showToast: noop }) },
    '@/lib/chat': { fetchRecentMessages: async () => [], fetchChatPartners: async () => new Set(['carol']), subscribeToMyMessages: () => noop, clearChat: async () => {} },
    '@/lib/friends': { fetchFriends: async () => [{ id: 'carol', username: 'carol', display_name: 'Carol' }] },
    '@/lib/closeFriends': { fetchCloseFriendIds: async () => new Set() },
    '@/lib/friendSettings': { fetchFriendSettings: async () => new Map() },
    '@/lib/groupChat': { fetchGroupChats: async () => { loads++; return new Map([['g1', { group_id: 'g1', unread: 1, last_body: '🕵️ Guess Who – who sent it?', last_at: '2026-11-04T12:00:00Z', last_sender: null, muted: false }]]); }, subscribeToGroupChat: () => noop },
    '@/lib/groupGuess': { subscribeToGroupGuesses: (group, onChange) => { listeners.push({ group, onChange }); return () => stopped.push(group); } },
    '@/lib/groups': { fetchGroups: async () => [{ id: 'g1', name: 'Gang', members: [{ userId: 'bob', profile: { id: 'bob', username: 'bob', display_name: 'Bob' } }] }] },
    '@/lib/invite': { inviteFriends: noop }, '@/lib/time': { timeAgo: () => 'now' },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ confirmBlock: noop }) },
    './HomeTabBar': { useTabBarSpace: () => 60 },
  });
  screen.Component = () => React.createElement(screen.exports.ChatPage, { visible: true, inboxCount: 0, onRefreshInbox: noop });
  const tree = await renderScreen(screen);
  try {
    assert.equal(listeners.length, 1);
    assert.equal(listeners[0].group, null, 'one listener for all your groups');
    // The unguessed Guess Who counts as something new in the group: its tile says so. The tile shows the group's
    // name only – never the words of the last message, and never who sent it.
    const [gang] = groupTiles(tree);
    assert.equal(gang.props.accessibilityLabel, 'Gang, 1 unread');
    const shown = tree.root.findAllByType('Text').map(textOf);
    assert.ok(!shown.some(text => text.includes('🕵️')), JSON.stringify(shown));
    const before = loads;
    await act(() => listeners[0].onChange());
    assert.equal(loads, before + 1);
  } finally { await unmount(tree); }
  assert.deepEqual(stopped, [null]);
});

// ---------------------------------------------------------------------------
// 📷 A photo picked from Photos (a peek saved by its sender from the start) shows as "New Photo", not "New Peek".
// ---------------------------------------------------------------------------
async function rowLabels(messages) {
  const noop = () => {};
  const isChatPhoto = m => m.kind === 'snap' && !!m.saved_at && m.saved_by === m.sender_id && m.saved_at === m.created_at;
  const screen = loadScreen('src/components/home/ChatPage.tsx', {
    '@/components/FriendButton': { FriendButton: host('FriendButton') }, '@/components/PersonRow': { PersonRow: host('PersonRow') },
    '@/components/Overlays': { useOverlays: () => ({ showOptions: noop, showToast: noop }) },
    // You never wrote to Bob: his new peek or photo shows under NEW (its words are the same as under CHATS).
    '@/lib/chat': { fetchRecentMessages: async () => messages, fetchChatPartners: async () => new Set(), subscribeToMyMessages: () => noop, clearChat: async () => {}, isChatPhoto },
    '@/lib/friends': { fetchFriends: async () => [{ id: 'bob', username: 'bob', display_name: 'Bob' }] },
    '@/lib/closeFriends': { fetchCloseFriendIds: async () => new Set() },
    '@/lib/friendSettings': { fetchFriendSettings: async () => new Map() },
    '@/lib/groupChat': { fetchGroupChats: async () => new Map(), subscribeToGroupChat: () => noop },
    '@/lib/groups': { fetchGroups: async () => [] },
    '@/lib/invite': { inviteFriends: noop }, '@/lib/time': { timeAgo: () => 'now' },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ confirmBlock: noop }) },
    './HomeTabBar': { useTabBarSpace: () => 60 },
  });
  screen.Component = () => React.createElement(screen.exports.ChatPage, { visible: true, inboxCount: 0, onRefreshInbox: noop });
  const tree = await renderScreen(screen);
  try {
    return tree.root.findAllByType('Text').map(textOf);
  } finally { await unmount(tree); }
}
const fromBob = changes => ({ id: 'm1', sender_id: 'bob', recipient_id: 'alice', kind: 'snap', body: null, opened_at: null, saved_at: null, saved_by: null, created_at: '2026-11-21T07:00:00Z', ...changes });

test('a new photo from Photos says "New Photo"; a new peek still says "New Peek"', async () => {
  const photo = await rowLabels([fromBob({ saved_at: '2026-11-21T07:00:00Z', saved_by: 'bob' })]);
  assert.ok(photo.includes('New Photo · now'), JSON.stringify(photo));
  const peek = await rowLabels([fromBob()]);
  assert.ok(peek.includes('New Peek · now'), JSON.stringify(peek));
  // A new peek and a new photo together: "New Peek" (the peek will disappear).
  const both = await rowLabels([fromBob({ id: 'm2', saved_at: '2026-11-21T07:00:00Z', saved_by: 'bob' }), fromBob()]);
  assert.ok(both.includes('New Peek · now'), JSON.stringify(both));
});

// ---------------------------------------------------------------------------
// 🎨 The new look (7 Dec 2026): a big "Chat" title with a pencil, a "Search friends" box, your groups as one row of
// square tiles, then your chats – with a pink dot on the right of a chat that has something new.
// The Inbox bell moved to the top of Home; the "new in your Inbox" row stays here.
// ---------------------------------------------------------------------------
// Colors by name, so a test can see WHICH color something uses (Light, Dark and the Peekaboo+ themes each have
// their own values). `avatarTint` is the color picked from a name, for a group without a photo.
const LOOK = {
  colors: { pink: 'PINK', bg: 'BG', card: 'CARD', cardPressed: 'CARD-PRESSED', text: 'TEXT', textMuted: 'MUTED', textFaint: 'FAINT', white: 'WHITE', accent: 'ACCENT', blue: 'BLUE', purple: 'PURPLE', yellow: 'YELLOW' },
  font: { body: {}, small: {}, label: {} },
  radius: { md: 16, lg: 24, pill: 999 },
  space: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
  pageBackground: 'PAGE',
  avatarTint: name => `tint of ${name}`,
  // The blue → purple blend behind a group's letters when it has no photo (the same as people – Avatar.tsx).
  gradients: { brand: ['BRAND-1', 'BRAND-2'], ocean: ['OCEAN-1', 'OCEAN-2'] },
};
const flat = style => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
// The real pin rules (src/lib/chatPins.ts), with these pins saved on the phone for alice, who has Peekaboo+.
function savedPins(pins) {
  class FakeFile {
    get exists() { return true; }
    textSync() { return JSON.stringify({ alice: pins }); }
    create() {}
    async write() {}
  }
  return loadScreen('src/lib/chatPins.ts', {
    'expo-file-system': { File: FakeFile, Paths: { document: 'documents' } },
    './auth': { useMe: () => ({ userId: 'alice' }) },
    './plus': { usePlus: () => true },
  }).exports;
}
const named = id => ({ id, username: id, display_name: id[0].toUpperCase() + id.slice(1) });
// The Chat page with the real tiles. `friends`: your friends' ids. `groups`: your groups. `unread`: unread messages
// per group id. `messages`: your latest messages. `pins`: your pinned chats. `found`: who a search finds.
// `partners`: who the server says you have ever sent something to (my_chat_partners) – everyone in `friends` unless a
// test says otherwise; null = the server doesn't have it yet; 'fails' = the question fails.
// A test can change `world.unread`, `world.found`, `world.messages` and `world.partners` later: the next time the
// page asks, it gets the new answer. `world.messageListeners` are the page's "a message changed" listeners.
function newLook({ friends = ['bob', 'carol'], groups = [], unread = {}, messages = [], pins = [], inboxCount = 0, found = [], partners, groupPhoto } = {}) {
  const menus = [], noop = () => {};
  const world = {
    invited: [], refreshedInbox: 0, searched: [], groupLoads: 0, groupChatLoads: 0, unread, found, messages,
    partners: partners === undefined ? [...friends] : partners, partnerAsks: [], messageListeners: [], toasts: [],
  };
  const screen = loadChatPage({
    '@/theme': LOOK,
    '@/components/FriendButton': { FriendButton: host('FriendButton') }, '@/components/PersonRow': { PersonRow: host('PersonRow') },
    '@/components/Overlays': { useOverlays: () => ({ showOptions: menu => menus.push(menu), showToast: message => world.toasts.push(message) }) },
    '@/lib/chat': {
      fetchRecentMessages: async () => world.messages,
      fetchChatPartners: async (me) => {
        world.partnerAsks.push(me);
        if (world.partners === 'fails') throw new Error('No signal');
        return world.partners === null ? null : new Set(world.partners);
      },
      subscribeToMyMessages: (_name, listener) => { world.messageListeners.push(listener); return noop; },
      clearChat: async () => {},
      isChatPhoto: () => false,
    },
    ...(groupPhoto ? { '@/lib/groupPhoto': groupPhoto } : {}),
    '@/lib/friends': {
      fetchFriends: async () => friends.map(named),
      searchUsers: async (query, me) => { world.searched.push([query, me]); return world.found.map(named); },
      fetchMyFriendLinks: async () => [],
      relationFrom: () => ({ kind: 'none' }),
    },
    '@/lib/closeFriends': { fetchCloseFriendIds: async () => new Set() },
    '@/lib/friendSettings': { fetchFriendSettings: async () => new Map() },
    '@/lib/groupChat': {
      fetchGroupChats: async () => {
        world.groupChatLoads++;
        return new Map(Object.entries(world.unread).map(([id, count]) => [id, { group_id: id, unread: count, last_body: 'see you at 8', last_at: null, last_sender: 'bob', muted: false }]));
      },
      subscribeToGroupChat: () => noop,
    },
    '@/lib/groups': { fetchGroups: async () => { world.groupLoads++; return groups; } },
    '@/lib/chatPins': savedPins(pins),
    '@/lib/invite': { inviteFriends: (...args) => world.invited.push(args) }, '@/lib/time': { timeAgo: () => '3h' },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ confirmBlock: noop }) },
    './HomeTabBar': { useTabBarSpace: () => 60 },
  });
  screen.Component = function ChatPageOnScreen() {
    return React.createElement(screen.exports.ChatPage, { visible: true, inboxCount, onRefreshInbox: () => { world.refreshedInbox++; } });
  };
  return { screen, menus, world };
}
// The chat rows, top to bottom (a chat row is the one a screen reader can "Watch their story" on).
const chatRows = tree => tree.root.findAllByType('Pressable').filter(node => node.props.onAccessibilityAction);
// The big parts of the page in the order they are drawn.
const drawn = tree => tree.root
  .findAll(node => ['TabHeader', 'SearchPill', 'SectionLabel', 'ScrollView', 'EmptyState', 'PersonRow'].includes(node.type)
    || (node.type === 'Pressable' && (node.props.onAccessibilityAction || /Inbox/.test(node.props.accessibilityLabel ?? ''))))
  .map(node => {
    if (node.type === 'SectionLabel') return `label ${node.props.title}`;
    if (node.type === 'ScrollView') return 'tiles';
    if (node.type === 'PersonRow') return `person ${node.props.person.username}`;
    if (node.type !== 'Pressable') return node.type;
    return node.props.onAccessibilityAction ? `row ${textOf(node.findAllByType('Text')[0])}` : 'inbox row';
  });
const typeIn = (tree, text) => act(() => tree.root.findByType('SearchPill').props.onChangeText(text));

const WEEKEND = { id: 'g1', name: 'Weekend crew', members: [] };
const REAL_G = { id: 'g2', name: 'REAL G', photo_path: 'groups/g2.jpg', members: [] };
const ADVENTURE = { id: 'g3', name: 'Adventure', members: [] };

test('the top of Chat: a big "Chat" title and a pencil that puts the cursor in the search box; the bell is gone from here', async () => {
  const { screen } = newLook({ inboxCount: 4 });
  const tree = await renderScreen(screen);
  try {
    const header = tree.root.findByType('TabHeader');
    assert.equal(header.props.title, 'Chat');
    assert.ok(!header.props.logo, 'Chat has a title, not the logo');
    // One round button at the top: the pencil. (The Inbox bell is at the top of Home now.)
    const buttons = header.findAllByType('CircleButton');
    assert.deepEqual(buttons.map(button => [button.props.icon, button.props.label]), [['create-outline', 'New chat']]);
    assert.equal(tree.root.findAll(node => node.type === 'PageHeader').length, 0);
    const search = tree.root.findByType('SearchPill');
    assert.equal(search.props.placeholder, 'Search friends');
    assert.equal(search.props.label, 'Search friends');
    assert.equal(search.props.value, '');
    // The pencil: the search finds every friend, so a "new chat" is finding that friend – the cursor goes into
    // the search box, and no other screen opens.
    let focused = 0;
    search.props.inputRef.current = { focus() { focused++; } };
    await act(() => buttons[0].props.onPress());
    assert.equal(focused, 1);
    assert.deepEqual(screen.calls.routes, []);
    // Before the box is on screen (nothing to put the cursor in) the pencil does nothing, and nothing breaks.
    search.props.inputRef.current = null;
    await act(() => buttons[0].props.onPress());
    assert.equal(focused, 1);
  } finally { await unmount(tree); }
  // The page's code no longer has the old top bar with the bell in it.
  const source = readSourceOf('src/components/home/ChatPage.tsx');
  assert.doesNotMatch(source, /PageHeader|inbox=\{\{/);
});

test('tapping another tab while typing in the search box puts the keyboard away; another screen on top leaves it alone', async () => {
  const noop = () => {};
  // What the home screen tells the page: is Chat the tab that shows, and is the home screen the one on top.
  const now = { onChatTab: true, onTop: true };
  const screen = loadScreen('src/components/home/ChatPage.tsx', {
    'expo-router': { router: { push: noop }, useIsFocused: () => now.onTop },
    '@/components/FriendButton': { FriendButton: host('FriendButton') }, '@/components/PersonRow': { PersonRow: host('PersonRow') },
    '@/components/Overlays': { useOverlays: () => ({ showOptions: noop, showToast: noop }) },
    '@/lib/chat': { fetchRecentMessages: async () => [], fetchChatPartners: async () => new Set(['bob']), subscribeToMyMessages: () => noop, clearChat: async () => {} },
    '@/lib/friends': { fetchFriends: async () => [named('bob')] },
    '@/lib/closeFriends': { fetchCloseFriendIds: async () => new Set() },
    '@/lib/friendSettings': { fetchFriendSettings: async () => new Map() },
    '@/lib/groupChat': { fetchGroupChats: async () => new Map(), subscribeToGroupChat: () => noop },
    '@/lib/groups': { fetchGroups: async () => [] },
    '@/lib/invite': { inviteFriends: noop }, '@/lib/time': { timeAgo: () => 'now' },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ confirmBlock: noop }) },
    './HomeTabBar': { useTabBarSpace: () => 60 },
  });
  screen.Component = function ChatPageOnScreen() {
    return React.createElement(screen.exports.ChatPage, { visible: now.onChatTab && now.onTop, inboxCount: 0, onRefreshInbox: noop });
  };
  const tree = await renderScreen(screen);
  const show = async changes => { Object.assign(now, changes); await act(() => tree.update(React.createElement(screen.Component))); };
  try {
    let putAway = 0;
    tree.root.findByType('SearchPill').props.inputRef.current = { focus() {}, blur() { putAway++; } };
    // A chat or a profile opens on top of the home screen: the phone looks after the keyboard itself.
    await show({ onTop: false });
    await show({ onTop: true });
    assert.equal(putAway, 0);
    // You tap Home (or Friends, the camera, Me): the search box lets go of the keyboard, once.
    await show({ onChatTab: false });
    assert.equal(putAway, 1);
    // Coming back to Chat does nothing more: what you typed is still there, and the pencil brings the keyboard back.
    await show({ onChatTab: true });
    assert.equal(putAway, 1);
  } finally { await unmount(tree); }
});

test('under the search box: GROUPS with "+ New", the row of tiles, then CHATS and the chat rows', async () => {
  const { screen } = newLook({ groups: [WEEKEND, REAL_G] });
  const tree = await renderScreen(screen);
  try {
    assert.deepEqual(drawn(tree), ['TabHeader', 'SearchPill', 'label GROUPS', 'tiles', 'label CHATS', 'row Bob', 'row Carol']);
    const [groupsLabel, chatsLabel] = tree.root.findAllByType('SectionLabel');
    // "+ New" makes a new group; a screen reader hears what it makes.
    assert.equal(groupsLabel.props.action.label, '+ New');
    assert.equal(groupsLabel.props.action.accessibilityLabel, 'New group');
    await act(() => groupsLabel.props.action.onPress());
    assert.deepEqual(screen.calls.routes, [['push', '/groups/new']]);
    assert.equal(chatsLabel.props.action, undefined);
    // The labels and the search box have no space at their sides by themselves: the page gives them the same as
    // the rows under them.
    const styles = screen.getBinding('styles');
    for (const part of [groupsLabel, chatsLabel, tree.root.findByType('SearchPill')]) {
      assert.equal(flat(part.props.style).marginHorizontal, 16);
    }
    assert.equal(styles.row.paddingHorizontal, 16);
    // The list ends above the bar at the bottom.
    assert.equal(flat(tree.root.findByType('FlatList').props.contentContainerStyle).paddingBottom, 60 + 16);
    // The tiles slide sideways, without a scroll bar.
    const row = tree.root.findByType('ScrollView');
    assert.equal(row.props.horizontal, true);
    assert.equal(row.props.showsHorizontalScrollIndicator, false);
    // The pencil puts the cursor in the search box while the box is still empty, so the tiles stay on screen with
    // the keyboard up. The first tap on a tile must open the group, not just put the keyboard away: the tile row
    // and the list around it both let the tap through.
    assert.equal(row.props.keyboardShouldPersistTaps, 'handled');
    assert.equal(tree.root.findByType('FlatList').props.keyboardShouldPersistTaps, 'handled');
  } finally { await unmount(tree); }
});

test('group tiles: pinned first, a photo or the first letters on the group\'s own color, a pink dot when there is something new', async () => {
  const { screen, menus } = newLook({ groups: [WEEKEND, REAL_G, ADVENTURE], unread: { g1: 2, g3: 0 }, pins: ['group:g3'] });
  const tree = await renderScreen(screen);
  try {
    const styles = screen.tiles.getBinding('styles');
    const tiles = groupTiles(tree);
    // Left to right: the pinned group, the others in their order, and "New group" last.
    assert.deepEqual(tiles.map(tileName), ['Adventure', 'Weekend crew', 'REAL G', 'New group']);
    // What a screen reader says: the name and how many unread, in words (the dot, the 📌 and the letters can't be heard).
    assert.deepEqual(tiles.map(tile => tile.props.accessibilityLabel), ['Adventure, pinned', 'Weekend crew, 2 unread', 'REAL G', 'New group']);
    assert.deepEqual(tiles.map(tile => tile.props.accessibilityRole), ['button', 'button', 'button', 'button']);
    assert.deepEqual(tiles.map(tile => tile.props.accessibilityHint), ['Hold for options', 'Hold for options', 'Hold for options', undefined]);
    const [adventure, weekend, realG, add] = tiles;
    const square = tile => tile.findAll(node => (node.type === 'View' || node.type === 'Image' || node.type === 'LinearGradient') && [node.props.style].flat(Infinity).includes(styles.square))[0];
    const dot = tile => tile.findAll(node => node.type === 'View' && node.props.style === styles.dot);
    const letters = tile => tile.findAllByType('Text').filter(text => text.props.style === styles.letters).map(textOf);

    // No photo: the first letter of the first two words, in white, on the blue → purple blend (like people).
    assert.deepEqual(letters(weekend), ['WC']);
    assert.equal(square(weekend).type, 'LinearGradient');
    assert.deepEqual(square(weekend).props.colors, ['OCEAN-1', 'OCEAN-2']);
    assert.deepEqual(letters(adventure), ['A']);
    assert.deepEqual(square(adventure).props.colors, ['OCEAN-1', 'OCEAN-2']);
    assert.equal(styles.letters.color, 'WHITE');
    // A photo: the picture, and no letters.
    assert.equal(square(realG).type, 'Image');
    assert.equal(square(realG).props.source.uri, 'https://pictures.test/groups/g2.jpg');
    assert.deepEqual(letters(realG), []);
    // A rounded square, 56 wide.
    assert.deepEqual([styles.square.width, styles.square.height, styles.square.borderRadius], [56, 56, 16]);

    // The pink dot: only on the group with something new (2 unread). None for 0, none when nothing is known.
    assert.deepEqual([dot(adventure).length, dot(weekend).length, dot(realG).length, dot(add).length], [0, 1, 0, 0]);
    assert.equal(styles.dot.backgroundColor, 'PINK');
    // The 📌: only on the pinned one.
    const pin = tile => tile.findAllByType('Text').filter(text => textOf(text).trim() === '📌').length;
    assert.deepEqual([pin(adventure), pin(weekend), pin(realG)], [1, 0, 0]);

    // The name under the square: one line, and it grows only a little with big text. The tile has no fixed
    // height, so a taller name is never cut.
    for (const tile of tiles) {
      const name = tile.findAllByType('Text').at(-1);
      assert.equal(name.props.numberOfLines, 1);
      assert.equal(name.props.maxFontSizeMultiplier, 1.2);
    }
    assert.equal(styles.tile.height, undefined);
    assert.ok(styles.tile.width >= 56 && styles.squareBox.height >= 44, 'room for a finger');

    // Tap: the group chat. Hold: that group's menu (pin or unpin, open the chat).
    await act(() => weekend.props.onPress());
    assert.deepEqual(screen.calls.routes.at(-1), ['push', '/groups/chat/g1']);
    await act(() => weekend.props.onLongPress());
    assert.equal(menus.at(-1).title, 'Weekend crew');
    assert.deepEqual(Array.from(menus.at(-1).options, option => option.label), ['📌 Pin to top', '💬 Open group chat']);
    await act(() => adventure.props.onLongPress());
    assert.equal(menus.at(-1).title, 'Adventure');
    assert.deepEqual(Array.from(menus.at(-1).options, option => option.label), ['📌 Unpin', '💬 Open group chat']);
    await act(() => menus.at(-1).options[1].onPress());
    assert.deepEqual(screen.calls.routes.at(-1), ['push', '/groups/chat/g3']);
    // The last tile makes a new group.
    assert.equal(add.props.onLongPress, undefined);
    await act(() => add.props.onPress());
    assert.deepEqual(screen.calls.routes.at(-1), ['push', '/groups/new']);
  } finally { await unmount(tree); }
});

test('group tiles: a tile never shows the last message or who sent it – only the group\'s name', async () => {
  const { screen } = newLook({ groups: [WEEKEND], unread: { g1: 120 } });
  const tree = await renderScreen(screen);
  try {
    const [weekend] = groupTiles(tree);
    assert.deepEqual(weekend.findAllByType('Text').map(textOf), ['WC', 'Weekend crew']);
    // The real number is spoken, however big.
    assert.equal(weekend.props.accessibilityLabel, 'Weekend crew, 120 unread');
  } finally { await unmount(tree); }
});

test('group tiles: with no groups yet there is just "New group"; with no friends yet there is no Groups part at all', async () => {
  let setup = newLook({ groups: [] });
  let tree = await renderScreen(setup.screen);
  try {
    assert.deepEqual(groupTiles(tree).map(tile => tile.props.accessibilityLabel), ['New group']);
    assert.deepEqual(drawn(tree), ['TabHeader', 'SearchPill', 'label GROUPS', 'tiles', 'label CHATS', 'row Bob', 'row Carol']);
  } finally { await unmount(tree); }

  // No friends yet (as before the new look): the friendly empty page, and no groups, even if you are in one.
  setup = newLook({ friends: [], groups: [WEEKEND] });
  tree = await renderScreen(setup.screen);
  try {
    assert.deepEqual(drawn(tree), ['TabHeader', 'SearchPill', 'EmptyState']);
    const empty = tree.root.findByType('EmptyState');
    assert.equal(empty.props.title, "It's quiet in here… too quiet");
    const [invite, find] = empty.findAllByType('PillButton');
    assert.deepEqual([invite.props.title, invite.props.tone ?? 'solid'], ['Invite friends', 'solid']);
    assert.deepEqual([find.props.title, find.props.tone], ['Find friends', 'soft']);
    await act(() => invite.props.onPress());
    assert.deepEqual(setup.world.invited, [['alice']]);
    await act(() => find.props.onPress());
    assert.deepEqual(setup.screen.calls.routes, [['push', '/friends']]);
  } finally { await unmount(tree); }
});

test('searching: the groups and the Inbox row step aside; matching chats under CHATS and new people under ADD FRIENDS', async () => {
  const { screen, world } = newLook({ groups: [WEEKEND], inboxCount: 2, found: ['bob', 'bonnie'] });
  const tree = await renderScreen(screen);
  try {
    assert.deepEqual(drawn(tree), ['TabHeader', 'SearchPill', 'inbox row', 'label GROUPS', 'tiles', 'label CHATS', 'row Bob', 'row Carol']);
    await typeIn(tree, '@Bo');
    assert.equal(tree.root.findByType('SearchPill').props.value, '@Bo');
    // Straight away: only the chats whose name matches. The groups are not searched, so their row is hidden.
    assert.deepEqual(drawn(tree), ['TabHeader', 'SearchPill', 'label CHATS', 'row Bob', 'label ADD FRIENDS']);
    assert.deepEqual(world.searched, [], 'it waits a moment before asking the server');
    // A moment later the server is asked (without the @): people who are not friends yet get an Add button.
    await act(async () => { screen.calls.timers.at(-1)(); });
    assert.deepEqual(world.searched, [['Bo', 'alice']]);
    assert.deepEqual(drawn(tree), ['TabHeader', 'SearchPill', 'label CHATS', 'row Bob', 'label ADD FRIENDS', 'person bonnie']);
    const person = tree.root.findByType('PersonRow');
    assert.equal(person.props.right.props.person.username, 'bonnie');
    assert.equal(person.props.right.props.small, true);
    // Nobody at all: no CHATS label, and a friendly line.
    world.found = [];
    await typeIn(tree, 'zzz');
    await act(async () => { screen.calls.timers.at(-1)(); });
    assert.deepEqual(drawn(tree), ['TabHeader', 'SearchPill', 'label ADD FRIENDS']);
    assert.ok(tree.root.findAllByType('Text').some(text => textOf(text) === 'Nobody new called @zzz. Check the spelling, or invite them!'));
    // Emptying the box (the ✕) brings everything back.
    await typeIn(tree, '');
    assert.deepEqual(drawn(tree), ['TabHeader', 'SearchPill', 'inbox row', 'label GROUPS', 'tiles', 'label CHATS', 'row Bob', 'row Carol']);
  } finally { await unmount(tree); }
});

test('a chat with something new gets a pink dot on the right (no arrow any more); the line under the name still says what', async () => {
  const sent = (id, from, to, kind, opened, minute) => ({ id, sender_id: from, recipient_id: to, kind, body: kind === 'snap' ? null : 'hi', opened_at: opened ? '2026-12-07T10:30:00Z' : null, saved_at: null, saved_by: null, created_at: `2026-12-07T10:${minute}:00Z` });
  const { screen } = newLook({
    friends: ['bob', 'carol', 'dave', 'erin'],
    pins: ['friend:dave'],
    messages: [
      sent('m1', 'bob', 'alice', 'snap', false, '20'),   // a new peek from Bob
      sent('m2', 'alice', 'carol', 'snap', true, '15'),  // Carol opened yours
      sent('m3', 'dave', 'alice', 'text', false, '10'),  // a new chat from Dave
    ],
  });
  const tree = await renderScreen(screen);
  try {
    const styles = screen.getBinding('styles');
    const rows = Object.fromEntries(chatRows(tree).map(row => [textOf(row.findAllByType('Text')[0]), row]));
    assert.deepEqual(Object.keys(rows), ['Dave', 'Bob', 'Carol', 'Erin']);
    const dots = row => row.findAll(node => node.type === 'View' && node.props.style === styles.newDot);
    const words = row => row.findAllByType('Text').map(textOf);
    const colorOf = (row, line) => flat(row.findAllByType('Text').find(text => textOf(text) === line).props.style).color;

    // New things: the dot. Nothing new (opened, or never talked): nothing on the right.
    assert.deepEqual([dots(rows.Bob).length, dots(rows.Dave).length, dots(rows.Carol).length, dots(rows.Erin).length], [1, 1, 0, 0]);
    assert.equal(styles.newDot.backgroundColor, 'PINK');
    for (const row of Object.values(rows)) {
      assert.ok(row.findAllByType('Ionicons').every(icon => icon.props.name !== 'chevron-forward'), 'no arrow on the right');
    }
    // The dot is only for the eyes…
    const [dot] = dots(rows.Bob);
    assert.equal(dot.props.accessibilityElementsHidden, true);
    assert.equal(dot.props.importantForAccessibility, 'no-hide-descendants');
    // …the row's own words say it: our status words, unchanged.
    assert.ok(words(rows.Bob).includes('New Peek · 3h'), JSON.stringify(words(rows.Bob)));
    assert.ok(words(rows.Dave).includes('New Chat · 3h'));
    assert.ok(words(rows.Carol).includes('Opened · 3h'));
    assert.ok(words(rows.Erin).includes('Tap to chat'));
    // A new peek is pink in every theme (like its dot); a new chat keeps its blue.
    assert.equal(colorOf(rows.Bob, 'New Peek · 3h'), 'PINK');
    assert.equal(colorOf(rows.Dave, 'New Chat · 3h'), 'BLUE');

    // Screen readers: every row is a button. A row without extras reads its own words (name + status line); a
    // row with extras (here: pinned) says them and still ends with the status line.
    for (const row of Object.values(rows)) assert.equal(row.props.accessibilityRole, 'button');
    for (const row of Object.values(rows)) assert.equal(row.props.accessibilityHint, 'Hold for options');
    assert.equal(rows.Bob.props.accessibilityLabel, undefined);
    assert.equal(rows.Dave.props.accessibilityLabel, 'Dave. Pinned. New Chat · 3h');
  } finally { await unmount(tree); }
});

test('the "new in your Inbox" row stays on Chat: it shows the real count, opens the Inbox, and is gone at 0', async () => {
  const inboxRows = tree => tree.root.findAllByType('Pressable').filter(node => /Inbox/.test(node.props.accessibilityLabel ?? ''));
  let setup = newLook({ groups: [WEEKEND], inboxCount: 3 });
  let tree = await renderScreen(setup.screen);
  try {
    // Above the groups and the chats.
    assert.deepEqual(drawn(tree).slice(0, 4), ['TabHeader', 'SearchPill', 'inbox row', 'label GROUPS']);
    const [row] = inboxRows(tree);
    assert.equal(row.props.accessibilityRole, 'button');
    assert.equal(row.props.accessibilityLabel, '3 new in your Inbox');
    assert.deepEqual(row.findAllByType('Text').map(textOf), ['🔔', '3 new in your Inbox']);
    await act(() => row.props.onPress());
    assert.deepEqual(setup.screen.calls.routes, [['push', '/inbox']]);
    // Pulling the list down asks for the Inbox again (and for the groups).
    const loadsBefore = setup.world.groupLoads;
    await act(() => tree.root.findByType('FlatList').props.refreshControl.props.onRefresh());
    assert.equal(setup.world.refreshedInbox, 1);
    assert.equal(setup.world.groupLoads, loadsBefore + 1);
  } finally { await unmount(tree); }

  // It also shows for someone with no friends yet (a friend request is waiting in the Inbox).
  setup = newLook({ friends: [], inboxCount: 1 });
  tree = await renderScreen(setup.screen);
  try {
    assert.deepEqual(drawn(tree), ['TabHeader', 'SearchPill', 'inbox row', 'EmptyState']);
    assert.equal(inboxRows(tree)[0].props.accessibilityLabel, '1 new in your Inbox');
  } finally { await unmount(tree); }

  // Nothing waiting: no row (never "0 new").
  setup = newLook({ inboxCount: 0 });
  tree = await renderScreen(setup.screen);
  try {
    assert.equal(inboxRows(tree).length, 0);
    assert.ok(!tree.root.findAllByType('Text').some(text => /new in your Inbox/.test(textOf(text))));
  } finally { await unmount(tree); }
});

test('pulling the list down asks for the group chats again: a group with something new gets its pink dot, a read one loses it', async () => {
  const { screen, world } = newLook({ groups: [WEEKEND, ADVENTURE] });
  const tree = await renderScreen(screen);
  try {
    const styles = screen.tiles.getBinding('styles');
    const labels = () => groupTiles(tree).map(tile => tile.props.accessibilityLabel);
    const dots = () => groupTiles(tree).map(tile => tile.findAll(node => node.type === 'View' && node.props.style === styles.dot).length);
    const pullDown = () => act(() => tree.root.findByType('FlatList').props.refreshControl.props.onRefresh());
    assert.deepEqual(labels(), ['Weekend crew', 'Adventure', 'New group']);
    assert.deepEqual(dots(), [0, 0, 0]);
    const loadsBefore = world.groupChatLoads;

    // Two messages came in for Weekend crew. You pull the list down: the page asks again, and the tile shows it.
    world.unread = { g1: 2 };
    await pullDown();
    assert.equal(world.groupChatLoads, loadsBefore + 1);
    assert.deepEqual(labels(), ['Weekend crew, 2 unread', 'Adventure', 'New group']);
    assert.deepEqual(dots(), [1, 0, 0]);

    // You read them in the group chat. Pull down again: the dot is gone.
    world.unread = { g1: 0 };
    await pullDown();
    assert.equal(world.groupChatLoads, loadsBefore + 2);
    assert.deepEqual(labels(), ['Weekend crew', 'Adventure', 'New group']);
    assert.deepEqual(dots(), [0, 0, 0]);
  } finally { await unmount(tree); }
});

test('the letters on a group tile and what a screen reader says for it', () => {
  const { groupLetters, groupTileLabel } = loadScreen('src/components/home/GroupTiles.tsx', {
    'expo-image': { Image: host('Image') }, '@/lib/media': { avatarUrl: () => null },
  }).exports;
  assert.equal(groupLetters('Weekend crew'), 'WC');
  assert.equal(groupLetters('REAL G'), 'RG');
  assert.equal(groupLetters('gang'), 'G');
  // Never more than two letters, and spaces around or between the words don't matter.
  assert.equal(groupLetters('  the   best friends ever '), 'TB');
  // An emoji stays whole.
  assert.equal(groupLetters('🔥 squad'), '🔥S');
  assert.equal(groupLetters(''), '?');
  assert.equal(groupTileLabel('Gang', 0, false), 'Gang');
  assert.equal(groupTileLabel('Gang', 1, false), 'Gang, 1 unread');
  assert.equal(groupTileLabel('Gang', 12, true), 'Gang, 12 unread, pinned');
  assert.equal(groupTileLabel('Gang', 0, true), 'Gang, pinned');
});

// ---------------------------------------------------------------------------
// 💬 Only people you have messaged (the owner, 8 Dec 2026: "I should only have people in my DMs who I have
// messaged"). CHATS lists friends YOU have sent something to (the server's my_chat_partners, plus your newest
// messages); a pinned chat always stays; a friend you never wrote to shows under NEW only while something from them
// is unopened; the search still finds every friend.
// ---------------------------------------------------------------------------
const msg = (id, from, to, kind = 'text', { opened = false, minute = '10' } = {}) => ({
  id, sender_id: from, recipient_id: to, kind, body: kind === 'snap' ? null : 'hi',
  opened_at: opened ? '2026-12-08T10:30:00Z' : null, saved_at: null, saved_by: null, created_at: `2026-12-08T10:${minute}:00Z`,
});
const flushAll = () => act(() => new Promise(resolve => setImmediate(resolve)));

test('CHATS: only friends you have sent something to; a friend you never wrote to is not listed', async () => {
  const { screen, world } = newLook({
    friends: ['bob', 'carol', 'dave', 'erin'],
    // The server knows you wrote to Carol (long ago).
    partners: ['carol'],
    messages: [
      msg('m1', 'alice', 'bob', 'text', { minute: '20' }),     // you just wrote to Bob
      msg('m2', 'erin', 'alice', 'text', { opened: true, minute: '15' }), // Erin wrote to you; you read it, never replied
      msg('m3', 'alice', 'dave', 'screenshot', { minute: '05' }), // a screenshot notice is not you writing to Dave
    ],
  });
  const tree = await renderScreen(screen);
  try {
    assert.deepEqual(drawn(tree), ['TabHeader', 'SearchPill', 'label GROUPS', 'tiles', 'label CHATS', 'row Bob', 'row Carol']);
    // The server is asked for this account.
    assert.deepEqual(world.partnerAsks, ['alice']);
  } finally { await unmount(tree); }
});

test('CHATS: someone you wrote to long ago (beyond your newest 500 messages) still shows, from my_chat_partners', async () => {
  const { screen } = newLook({ friends: ['bob', 'dave'], partners: ['dave'], messages: [] });
  const tree = await renderScreen(screen);
  try {
    assert.deepEqual(drawn(tree), ['TabHeader', 'SearchPill', 'label GROUPS', 'tiles', 'label CHATS', 'row Dave']);
  } finally { await unmount(tree); }
});

test('NEW: an unopened message from a friend you never wrote to shows above CHATS, and goes once you have opened it', async () => {
  const { screen, world } = newLook({ friends: ['bob', 'carol'], partners: ['carol'], messages: [msg('m1', 'bob', 'alice', 'text')] });
  const tree = await renderScreen(screen);
  try {
    assert.deepEqual(drawn(tree), ['TabHeader', 'SearchPill', 'label GROUPS', 'tiles', 'label NEW', 'row Bob', 'label CHATS', 'row Carol']);
    // It is a normal chat row: it says what is new, opens the chat, and can be held for the menu.
    const [bob] = chatRows(tree);
    assert.ok(bob.findAllByType('Text').map(textOf).includes('New Chat · 3h'));
    await act(() => bob.props.onPress());
    assert.deepEqual(screen.calls.routes.at(-1), ['push', '/chat/bob']);
    // You opened it (and didn't reply): the page hears the message changed, asks again, and Bob is gone.
    world.messages = [msg('m1', 'bob', 'alice', 'text', { opened: true })];
    await act(() => world.messageListeners[0]());
    await flushAll();
    assert.deepEqual(drawn(tree), ['TabHeader', 'SearchPill', 'label GROUPS', 'tiles', 'label CHATS', 'row Carol']);
    // You reply: Bob is in your chats for good.
    world.messages = [msg('m2', 'alice', 'bob', 'text', { minute: '40' }), msg('m1', 'bob', 'alice', 'text', { opened: true })];
    await act(() => world.messageListeners[0]());
    await flushAll();
    assert.deepEqual(drawn(tree), ['TabHeader', 'SearchPill', 'label GROUPS', 'tiles', 'label CHATS', 'row Bob', 'row Carol']);
  } finally { await unmount(tree); }
});

test('NEW: any unopened thing counts (a peek, a sticker…), so the number on the Chat tab always has a row to find', async () => {
  const { screen } = newLook({
    friends: ['bob', 'carol'],
    partners: [],
    messages: [msg('m1', 'bob', 'alice', 'sticker', { minute: '20' }), msg('m2', 'carol', 'alice', 'snap', { minute: '10' })],
  });
  const tree = await renderScreen(screen);
  try {
    assert.deepEqual(drawn(tree), ['TabHeader', 'SearchPill', 'label GROUPS', 'tiles', 'label NEW', 'row Bob', 'row Carol', 'label CHATS']);
    // CHATS is empty: the friendly line says how to start one.
    assert.ok(tree.root.findAllByType('Text').some(text => textOf(text) === screen.exports.NO_CHATS_YET));
  } finally { await unmount(tree); }
});

test('a pinned chat (Peekaboo+) always stays, even with nobody you wrote to', async () => {
  const { screen } = newLook({ friends: ['bob', 'carol'], partners: [], pins: ['friend:carol'] });
  const tree = await renderScreen(screen);
  try {
    assert.deepEqual(drawn(tree), ['TabHeader', 'SearchPill', 'label GROUPS', 'tiles', 'label CHATS', 'row Carol']);
  } finally { await unmount(tree); }
});

test('the search finds ANY friend (also one not in your chats), so you can start a chat; ADD FRIENDS is unchanged', async () => {
  const { screen, world } = newLook({ friends: ['bob', 'carol'], partners: ['carol'], found: ['bob', 'bonnie'] });
  const tree = await renderScreen(screen);
  try {
    assert.deepEqual(drawn(tree), ['TabHeader', 'SearchPill', 'label GROUPS', 'tiles', 'label CHATS', 'row Carol']);
    // The pencil puts the cursor in the search box.
    let focused = 0;
    tree.root.findByType('SearchPill').props.inputRef.current = { focus() { focused++; } };
    await act(() => tree.root.findByType('CircleButton').props.onPress());
    assert.equal(focused, 1);
    await typeIn(tree, 'bo');
    await act(async () => { screen.calls.timers.at(-1)(); });
    assert.deepEqual(world.searched, [['bo', 'alice']]);
    // Bob is your friend but not in your chats: the search still finds him (tap = start a chat). Bonnie is not a
    // friend yet: an Add button, as before.
    assert.deepEqual(drawn(tree), ['TabHeader', 'SearchPill', 'label CHATS', 'row Bob', 'label ADD FRIENDS', 'person bonnie']);
    const [bob] = chatRows(tree);
    assert.ok(bob.findAllByType('Text').map(textOf).includes('Tap to chat'));
    await act(() => bob.props.onPress());
    assert.deepEqual(screen.calls.routes.at(-1), ['push', '/chat/bob']);
    // Emptying the box: back to only your chats.
    await typeIn(tree, '');
    assert.deepEqual(drawn(tree), ['TabHeader', 'SearchPill', 'label GROUPS', 'tiles', 'label CHATS', 'row Carol']);
  } finally { await unmount(tree); }
});

test('no chats yet (but you have friends): a friendly line under CHATS, not the "no friends" page', async () => {
  const { screen } = newLook({ friends: ['bob'], partners: [] });
  const tree = await renderScreen(screen);
  try {
    assert.deepEqual(drawn(tree), ['TabHeader', 'SearchPill', 'label GROUPS', 'tiles', 'label CHATS']);
    assert.equal(screen.exports.NO_CHATS_YET, "No chats yet. Tap the pencil at the top, or search a friend's name, to start one.");
    const line = tree.root.findAllByType('Text').find(text => textOf(text) === screen.exports.NO_CHATS_YET);
    assert.ok(line, 'the line is on the page');
    assert.equal(line.props.style, screen.getBinding('styles').noChats);
  } finally { await unmount(tree); }
});

test('before the server has my_chat_partners (or when asking it fails), your newest messages decide', async () => {
  for (const partners of [null, 'fails']) {
    const { screen } = newLook({
      friends: ['bob', 'carol', 'dave'],
      partners,
      messages: [msg('m1', 'alice', 'carol', 'snap', { minute: '20' }), msg('m2', 'dave', 'alice', 'text', { opened: true })],
    });
    const tree = await renderScreen(screen);
    try {
      assert.deepEqual(drawn(tree), ['TabHeader', 'SearchPill', 'label GROUPS', 'tiles', 'label CHATS', 'row Carol'], String(partners));
    } finally { await unmount(tree); }
  }
});

test('who you messaged is asked when the page opens and on pull-down – not on every message; a failed ask keeps the last answer', async () => {
  const { screen, world } = newLook({ friends: ['bob', 'carol', 'dave'], partners: ['dave'], messages: [] });
  const tree = await renderScreen(screen);
  try {
    assert.deepEqual(world.partnerAsks, ['alice']);
    assert.deepEqual(drawn(tree), ['TabHeader', 'SearchPill', 'label GROUPS', 'tiles', 'label CHATS', 'row Dave']);
    // A message comes in (and you just wrote to Carol): the list updates without asking the server again, and Dave
    // (known from the last answer) stays.
    world.messages = [msg('m1', 'alice', 'carol', 'text', { minute: '30' })];
    await act(() => world.messageListeners[0]());
    await flushAll();
    assert.deepEqual(world.partnerAsks, ['alice']);
    assert.deepEqual(drawn(tree), ['TabHeader', 'SearchPill', 'label GROUPS', 'tiles', 'label CHATS', 'row Carol', 'row Dave']);
    // Pull down with no signal for that one question: Dave doesn't vanish (the last good answer is kept).
    world.partners = 'fails';
    await act(() => tree.root.findByType('FlatList').props.refreshControl.props.onRefresh());
    await flushAll();
    assert.deepEqual(world.partnerAsks, ['alice', 'alice']);
    assert.deepEqual(drawn(tree), ['TabHeader', 'SearchPill', 'label GROUPS', 'tiles', 'label CHATS', 'row Carol', 'row Dave']);
    // Pull down again with signal: the new answer counts.
    world.partners = ['bob'];
    world.messages = [];
    await act(() => tree.root.findByType('FlatList').props.refreshControl.props.onRefresh());
    await flushAll();
    assert.deepEqual(drawn(tree), ['TabHeader', 'SearchPill', 'label GROUPS', 'tiles', 'label CHATS', 'row Bob']);
  } finally { await unmount(tree); }
});

test('NEW: a sticker from a friend you never wrote to goes once it is opened (the server now marks stickers read)', async () => {
  const { screen, world } = newLook({ friends: ['bob'], partners: [], messages: [msg('m1', 'bob', 'alice', 'sticker')] });
  const tree = await renderScreen(screen);
  try {
    assert.deepEqual(drawn(tree), ['TabHeader', 'SearchPill', 'label GROUPS', 'tiles', 'label NEW', 'row Bob', 'label CHATS']);
    world.messages = [msg('m1', 'bob', 'alice', 'sticker', { opened: true })];
    await act(() => world.messageListeners[0]());
    await flushAll();
    assert.deepEqual(drawn(tree), ['TabHeader', 'SearchPill', 'label GROUPS', 'tiles', 'label CHATS']);
  } finally { await unmount(tree); }
});

// The real picture options (src/lib/groupPhoto.ts), with a pretend photo picker and server.
function realGroupPhoto({ picked = 'file:///squad.jpg', fail = null } = {}) {
  const world = { saved: [], picks: [], picked, fail };
  const lib = loadScreen('src/lib/groupPhoto.ts', {
    'expo-image-picker': { launchImageLibraryAsync: async options => { world.picks.push(options); return world.picked ? { canceled: false, assets: [{ uri: world.picked }] } : { canceled: true, assets: null }; } },
    './errors': { friendlyError: error => error.message },
    './groupChat': { setGroupPhoto: async (...args) => { if (world.fail) throw new Error(world.fail); world.saved.push(args); } },
  });
  return { exports: lib.exports, calls: lib.calls, world };
}

test('group tiles: hold a group for "📷 Change group photo" (and "Remove group photo" when it has one); the tiles load again', async () => {
  const photo = realGroupPhoto();
  const { screen, menus, world } = newLook({ groups: [WEEKEND, REAL_G], groupPhoto: photo.exports });
  const tree = await renderScreen(screen);
  try {
    const [weekend, realG] = groupTiles(tree);
    await act(() => weekend.props.onLongPress());
    assert.deepEqual(Array.from(menus.at(-1).options, option => option.label), ['📌 Pin to top', '💬 Open group chat', '📷 Change group photo']);
    await act(() => realG.props.onLongPress());
    assert.deepEqual(Array.from(menus.at(-1).options, option => option.label), ['📌 Pin to top', '💬 Open group chat', '📷 Change group photo', 'Remove group photo']);

    // Change: the square picker, saved for this group, a toast, and the tiles are asked for again.
    const loadsBefore = world.groupLoads;
    await act(() => menus.at(-1).options.find(option => option.label === '📷 Change group photo').onPress());
    await flushAll();
    assert.deepEqual(JSON.parse(JSON.stringify(photo.world.picks)), [{ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.9 }]);
    assert.deepEqual(photo.world.saved, [['alice', 'g2', 'file:///squad.jpg']]);
    assert.deepEqual(world.toasts, ['New group photo 📷']);
    assert.equal(world.groupLoads, loadsBefore + 1);

    // Remove.
    await act(() => realG.props.onLongPress());
    const remove = menus.at(-1).options.find(option => option.label === 'Remove group photo');
    assert.equal(remove.destructive, true);
    await act(() => remove.onPress());
    // It goes for everyone, so it asks first; Remove says yes.
    const [askTitle, askWhy, askButtons] = photo.calls.alerts.at(-1);
    assert.deepEqual(JSON.parse(JSON.stringify([askTitle, askWhy, askButtons.map(b => b.text)])), ['Remove group photo?', 'Everyone in the group will stop seeing it.', ['Cancel', 'Remove']]);
    await act(() => askButtons[1].onPress());
    await flushAll();
    assert.deepEqual(photo.world.saved.at(-1), ['alice', 'g2', null]);
    assert.equal(world.toasts.at(-1), 'Group photo removed');

    // You changed your mind in the picker: nothing saved, nothing said.
    photo.world.picked = null;
    await act(() => weekend.props.onLongPress());
    await act(() => menus.at(-1).options.find(option => option.label === '📷 Change group photo').onPress());
    await flushAll();
    assert.equal(photo.world.saved.length, 2);
    assert.equal(world.toasts.length, 2);

    // It didn't save: the group chat's words.
    photo.world.picked = 'file:///again.jpg';
    photo.world.fail = 'No signal';
    await act(() => weekend.props.onLongPress());
    await act(() => menus.at(-1).options.find(option => option.label === '📷 Change group photo').onPress());
    await flushAll();
    assert.deepEqual(photo.calls.alerts.at(-1), ['Could not change the photo', 'No signal']);
    assert.equal(world.toasts.length, 2);
  } finally { await unmount(tree); }
});
