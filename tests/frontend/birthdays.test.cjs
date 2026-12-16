const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, renderScreen, act, unmount, host, outboxStore, textOf, button, readSource } = require('./harness.cjs');

// Friends' birthdays 🎂 on the screens: the one-time "Let your friends know when it's your birthday?" card and the
// "🎂 Birthdays today" row on the Chat page, the 🎂 in the Chat list, My friends and the chat's top bar, "Say happy
// birthday 🎉" typing "Happy birthday! 🎂" in the box (not sending it), and the switch in Settings. The shared copy
// and the dates are tested in tests/unit/birthdays-client.test.mjs, and the server's rules in
// tests/database/birthdays.test.mjs.

const ALICE = 'alice'; // the person logged in (tests/frontend/harness.cjs)
const person = (id) => ({ id, username: id, display_name: id[0].toUpperCase() + id.slice(1), avatar_path: null });

// A stand-in for src/lib/birthdays.ts: `today` is the friends useFriendsBirthdays gives back, `status` what
// useBirthdaySharing / fetchBirthdaySharing give back. `calls` records how screens use it.
function birthdaysMock({ today = [], status = null, save } = {}) {
  const calls = { hook: [], sharingHook: [], refreshed: [], saves: [] };
  return {
    calls,
    HAPPY_BIRTHDAY_TEXT: 'Happy birthday! 🎂',
    SAY_HAPPY_BIRTHDAY: 'birthday',
    localDay: () => '2026-11-29',
    useLocalDay: () => '2026-11-29',
    useFriendsBirthdays: (me, watch = true) => { calls.hook.push([me, watch]); return new Set(today); },
    refreshFriendsBirthdays: async (me, day, force) => { calls.refreshed.push([me, day, force]); },
    useBirthdaySharing: (me, watch = true) => { calls.sharingHook.push([me, watch]); return status; },
    refreshBirthdaySharing: async () => {},
    fetchBirthdaySharing: async () => status,
    setBirthdaySharing: async (me, on) => { calls.saves.push([me, on]); if (save) await save(on); return on; },
  };
}

// ---------------------------------------------------------------------------
// The one-time card
// ---------------------------------------------------------------------------
function askCard(birthdays) {
  const toasts = [];
  const screen = loadScreen('src/components/home/BirthdayCards.tsx', {
    '@/lib/birthdays': birthdays,
    '@/components/Overlays': { useOverlays: () => ({ showToast: (...args) => toasts.push(args) }) },
  });
  screen.Component = () => React.createElement(screen.exports.BirthdayAskCard, { me: ALICE, watch: true });
  return { screen, toasts };
}
const NOT_ASKED = { sharing: false, asked: false, hasBirthday: true };
const QUESTION = "🎂 Let your friends know when it's your birthday?";
const HELP = 'On your birthday, your friends see 🎂 next to your name. They never see the year or your age.';

test('Card: only for people who saved a birthday and haven\'t answered yet (and only once the server has it)', async () => {
  for (const status of [null, { ...NOT_ASKED, asked: true }, { ...NOT_ASKED, asked: true, sharing: true }, { ...NOT_ASKED, hasBirthday: false }]) {
    const tree = await renderScreen(askCard(birthdaysMock({ status })).screen);
    try { assert.equal(tree.toJSON(), null, JSON.stringify(status)); } finally { await unmount(tree); }
  }
  const birthdays = birthdaysMock({ status: NOT_ASKED });
  const tree = await renderScreen(askCard(birthdays).screen);
  try {
    const text = textOf(tree.toJSON());
    assert.ok(text.includes(QUESTION), text);
    assert.ok(text.includes(HELP));
    assert.ok(button(tree, 'Yes, show it'));
    assert.ok(button(tree, 'No thanks'));
    assert.deepEqual(birthdays.calls.sharingHook.at(-1), [ALICE, true]);
  } finally { await unmount(tree); }
});

test('Card: "Yes, show it" turns it on for this account, hides the card at once and says what it means', async () => {
  const birthdays = birthdaysMock({ status: NOT_ASKED });
  const { screen, toasts } = askCard(birthdays);
  const tree = await renderScreen(screen);
  try {
    await act(() => button(tree, 'Yes, show it').props.onPress());
    assert.deepEqual(birthdays.calls.saves, [[ALICE, true]]);
    assert.equal(tree.toJSON(), null);
    assert.deepEqual(toasts.at(-1), ['🎂 Done! On your birthday, your friends see 🎂 next to your name']);
  } finally { await unmount(tree); }
});

test('Card: "No thanks" and ✕ both keep it off (remembered, so it never asks again)', async () => {
  for (const how of ['No thanks', '✕']) {
    const birthdays = birthdaysMock({ status: NOT_ASKED });
    const { screen, toasts } = askCard(birthdays);
    const tree = await renderScreen(screen);
    try {
      const close = tree.root.findAllByType('Pressable').find((node) => node.props.accessibilityLabel === 'No thanks, keep my birthday hidden');
      assert.ok(close, 'the ✕ has words for screen readers');
      await act(() => (how === 'No thanks' ? button(tree, 'No thanks').props.onPress() : close.props.onPress()));
      assert.deepEqual(birthdays.calls.saves, [[ALICE, false]], how);
      assert.equal(tree.toJSON(), null);
      assert.deepEqual(toasts.at(-1), ['No problem – your birthday stays hidden. You can change this in Settings.']);
    } finally { await unmount(tree); }
  }
});

test('Card: a "Yes" that can\'t be saved comes back and says why; a quick double tap saves once', async () => {
  const birthdays = birthdaysMock({ status: NOT_ASKED, save: async () => { throw new Error('No signal'); } });
  const { screen } = askCard(birthdays);
  const tree = await renderScreen(screen);
  try {
    await act(async () => {
      const yes = button(tree, 'Yes, show it').props.onPress;
      void yes();
      void yes();
    });
    assert.deepEqual(birthdays.calls.saves, [[ALICE, true]]);
    assert.ok(textOf(tree.toJSON()).includes(QUESTION), 'the card is back');
    assert.deepEqual(screen.calls.alerts.at(-1), ['Could not save', 'No signal']);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// "🎂 Birthdays today"
// ---------------------------------------------------------------------------
function todayRow(people) {
  const screen = loadScreen('src/components/home/BirthdayCards.tsx');
  screen.Component = () => React.createElement(screen.exports.BirthdaysToday, { people });
  return screen;
}

test('Birthdays today: nothing on a day without birthdays', async () => {
  const tree = await renderScreen(todayRow([]));
  try { assert.equal(tree.toJSON(), null); } finally { await unmount(tree); }
});

test('Birthdays today: one short line per friend – picture, name and 🎂, and "🎉 Say hi" opens the chat with the words typed', async () => {
  const screen = todayRow([person('bob'), person('cara')]);
  const tree = await renderScreen(screen);
  try {
    const text = textOf(tree.toJSON());
    assert.ok(text.startsWith('🎂 Birthdays today'), text);
    assert.ok(text.includes('Bob🎂') && text.includes('Cara🎂'), text);
    // The 🎂 is its own bit of text, so a long name is cut off before it.
    const names = tree.root.findAllByType('Text').filter((node) => node.props.numberOfLines === 1).map(textOf);
    assert.deepEqual(names, ['Bob', 'Cara']);
    assert.equal(tree.root.findAllByType('Avatar').length, 2);
    // A short button with the 🎉 first, on the same line as the name (so 3 birthdays don't fill a small phone, and big
    // text never leaves the 🎉 alone on a line of its own).
    const say = tree.root.findAllByType('Button').filter((node) => node.props.title === '🎉 Say hi');
    assert.equal(say.length, 2);
    const lines = tree.root.findAll((node) => node.type === 'View' && node.props.style?.flexDirection === 'row' && node.findAllByType('Button').length === 1);
    assert.deepEqual(lines.map((line) => textOf(line).includes('Bob🎂') || textOf(line).includes('Cara🎂')), [true, true], 'each button sits on its name\'s line');
    // With very big text on a small phone the name keeps room for a few letters (at least 100 points) and the button
    // moves under it instead.
    assert.equal(lines[0].props.style.flexWrap, 'wrap');
    const nameLine = lines[0].findAll((node) => node.type === 'View' && node.props.style?.minWidth === 100);
    assert.equal(nameLine.length, 1);
    assert.equal(textOf(nameLine[0]), 'Bob🎂');
    assert.equal(tree.root.findAllByType('Avatar')[0].props.size, 36);
    // Each button says who it's for to screen readers (two "Say hi"s sound different).
    assert.deepEqual(say.map((node) => node.props.accessibilityLabel), ['Say happy birthday to Bob', 'Say happy birthday to Cara']);
    await act(() => say[1].props.onPress());
    assert.deepEqual(JSON.parse(JSON.stringify(screen.calls.routes.at(-1))), ['push', { pathname: '/chat/[id]', params: { id: 'cara', say: 'birthday' } }]);
    // The picture opens their profile, and says whose birthday it is.
    const picture = tree.root.findAllByType('Pressable').find((node) => node.props.accessibilityLabel === 'Bob. Birthday today. Open profile');
    await act(() => picture.props.onPress());
    assert.deepEqual(screen.calls.routes.at(-1), ['push', '/profile/bob']);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// The Chat page
// ---------------------------------------------------------------------------
function chatPage(birthdays, { focused = true } = {}) {
  const noop = () => {};
  const screen = loadScreen('src/components/home/ChatPage.tsx', {
    'expo-router': { router: { push() {} }, useIsFocused: () => focused },
    '@/components/FollowButton': { FollowButton: host('FollowButton') }, '@/components/GroupFaces': { GroupFaces: host('GroupFaces') }, '@/components/PersonRow': { PersonRow: host('PersonRow') },
    '@/components/Overlays': { useOverlays: () => ({ showOptions: noop, showToast: noop }) },
    // You have written to all three (the Chat tab lists only friends you have sent something to).
    '@/lib/chat': { fetchRecentMessages: async () => [], fetchChatPartners: async () => new Set(['bob', 'cara', 'dan']), subscribeToMyMessages: () => noop, clearChat: async () => {} },
    '@/lib/friends': { fetchFriends: async () => [person('bob'), person('cara'), person('dan')] },
    '@/lib/closeFriends': { fetchCloseFriendIds: async () => new Set() },
    '@/lib/friendSettings': { fetchFriendSettings: async () => new Map() },
    '@/lib/groupChat': { fetchGroupChats: async () => new Map(), subscribeToGroupChat: () => noop },
    '@/lib/groups': { fetchGroups: async () => [] },
    '@/lib/invite': { inviteFriends: noop }, '@/lib/time': { timeAgo: () => 'now' },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ confirmBlock: noop }) },
    '@/lib/birthdays': birthdays,
    './HomeTabBar': { useTabBarSpace: () => 60 }, './PageHeader': { PageHeader: host('PageHeader') },
  });
  return (visible) => {
    screen.Component = () => React.createElement(screen.exports.ChatPage, { visible, inboxCount: 0, onRefreshInbox: noop });
    return screen;
  };
}
// The parts of the page from top to bottom (a chat row is the Pressable that opens a chat).
const order = (node, found = []) => {
  if (!node || typeof node === 'string') return found;
  if (Array.isArray(node)) { node.forEach((child) => order(child, found)); return found; }
  found.push(node.props?.accessibilityHint === 'Hold for options' ? 'chat row' : node.type);
  order(node.children, found);
  return found;
};
const chatRows = (tree) => tree.root.findAllByType('Pressable')
  .filter((node) => node.props.accessibilityHint === 'Hold for options')
  .map((row) => ({
    name: textOf(row.findAllByType('Text')[0]),
    cake: row.findAllByType('Text').some((text) => textOf(text) === '🎂'),
    label: row.props.accessibilityLabel,
  }));

test('Chat page: "🎂 Birthdays today" and the card sit above the chats; a 🎂 by the name of friends with a birthday', async () => {
  const birthdays = birthdaysMock({ today: ['cara', 'zed'] });
  const tree = await renderScreen(chatPage(birthdays)(true));
  try {
    // Only friends in your list are shown (zed isn't one).
    const row = tree.root.findByType('BirthdaysToday');
    assert.deepEqual(row.props.people.map((p) => p.id), ['cara']);
    const card = tree.root.findByType('BirthdayAskCard');
    assert.deepEqual([card.props.me, card.props.watch], [ALICE, true]);
    // Birthdays today first, then the card, then the chats.
    const kinds = order(tree.toJSON());
    const firstChat = kinds.indexOf('chat row');
    assert.ok(kinds.indexOf('BirthdaysToday') > -1 && firstChat > -1, JSON.stringify(kinds));
    assert.ok(kinds.indexOf('BirthdaysToday') < kinds.indexOf('BirthdayAskCard'), JSON.stringify(kinds));
    assert.ok(kinds.indexOf('BirthdayAskCard') < firstChat, JSON.stringify(kinds));
    const rows = chatRows(tree);
    const cara = rows.find((r) => r.name === 'Cara');
    const bob = rows.find((r) => r.name === 'Bob');
    assert.equal(cara.cake, true);
    assert.match(cara.label, /^Cara\. Birthday today\. /);
    assert.equal(bob.cake, false);
    assert.equal(bob.label, undefined, 'other rows read their words as before');
    assert.deepEqual(birthdays.calls.hook.at(-1), [ALICE, true]);
  } finally { await unmount(tree); }
});

test('Chat page: it only asks while the Chat page is on screen; pulling down asks again straight away', async () => {
  const hidden = birthdaysMock();
  let tree = await renderScreen(chatPage(hidden)(false));
  try { assert.ok(hidden.calls.hook.every(([, watch]) => watch === false), 'another page of Home is showing'); } finally { await unmount(tree); }
  const covered = birthdaysMock();
  tree = await renderScreen(chatPage(covered, { focused: false })(true));
  try {
    assert.ok(covered.calls.hook.every(([, watch]) => watch === false), 'a chat or Settings is open on top');
    assert.equal(tree.root.findByType('BirthdayAskCard').props.watch, false);
  } finally { await unmount(tree); }
  const shown = birthdaysMock({ today: ['bob'] });
  tree = await renderScreen(chatPage(shown)(true));
  try {
    assert.deepEqual(shown.calls.refreshed, []);
    await act(() => tree.root.findByType('FlatList').props.refreshControl.props.onRefresh());
    assert.deepEqual(shown.calls.refreshed, [[ALICE, '2026-11-29', true]]);
  } finally { await unmount(tree); }
});

test('Chat page: before the server has it, nothing changes (no 🎂, an empty Birthdays today)', async () => {
  const tree = await renderScreen(chatPage(birthdaysMock())(true));
  try {
    assert.deepEqual(tree.root.findByType('BirthdaysToday').props.people, []);
    assert.ok(chatRows(tree).every((row) => !row.cake && row.label === undefined));
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// A person's row and My friends
// ---------------------------------------------------------------------------
test('PersonRow: `birthday` puts a 🎂 by the name and says "Birthday today" to screen readers', async () => {
  const { PersonRow } = loadScreen('src/components/PersonRow.tsx', { '@/components/PlusBadge': { PlusBadge: host('PlusBadge') } }).exports;
  const bob = person('bob');
  const label = (tree) => tree.root.findAllByType('Pressable')[0].props.accessibilityLabel;
  const cakes = (tree) => tree.root.findAllByType('Text').filter((text) => textOf(text) === '🎂').length;
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(PersonRow, { person: bob, birthday: true, online: true })); });
  try {
    assert.equal(cakes(tree), 1);
    assert.equal(label(tree), 'Open @bob. Online now. Birthday today');
  } finally { await unmount(tree); }
  await act(async () => { tree = renderer.create(React.createElement(PersonRow, { person: bob })); });
  try {
    assert.equal(cakes(tree), 0);
    assert.equal(label(tree), 'Open @bob', 'the same words as before');
  } finally { await unmount(tree); }
});

const link = (id, requester, addressee, status) => ({ id, requester_id: requester, addressee_id: addressee, status, requester: person(requester), addressee: person(addressee) });
function friendsScreen(birthdays) {
  return loadScreen('src/app/(app)/friends.tsx', {
    'expo-router': { router: { push() {} }, useFocusEffect: (callback) => React.useEffect(callback, [callback]) },
    '@/components/FollowButton': { FollowButton: host('FollowButton') },
    '@/components/PersonRow': { PersonRow: host('PersonRow') },
    '@/lib/friends': {
      fetchMyFriendLinks: async () => [
        link('l1', ALICE, 'cara', 'accepted'),
        link('l2', 'bob', ALICE, 'accepted'),
        link('l4', 'eve', ALICE, 'pending'), // a request to you
        link('l5', ALICE, 'fay', 'pending'), // your request
      ],
      otherPerson: (l, me) => (l.requester_id === me ? l.addressee : l.requester),
      relationFrom: () => ({ kind: 'friends' }),
      searchUsers: async () => [],
      friendsChanged() {},
    },
    '@/lib/invite': { inviteFriends() {} },
    '@/lib/birthdays': birthdays,
    '@/lib/supabase': { supabase: { channel: () => ({ on() { return this; }, subscribe() { return this; } }), removeChannel() {} } },
  });
}

test('My friends: a 🎂 only on accepted friends with a birthday today – never on requests', async () => {
  const birthdays = birthdaysMock({ today: ['bob', 'eve', 'fay'] });
  const tree = await renderScreen(friendsScreen(birthdays));
  await act(async () => {});
  try {
    const rows = tree.root.findAllByType('PersonRow').map((row) => [row.props.person.id, row.props.birthday]);
    assert.deepEqual(rows.map(([id, cake]) => [id, cake === true]), [['eve', false], ['cara', false], ['bob', true], ['fay', false]]);
    // Asked while the screen is open (set by its focus effect).
    assert.deepEqual(birthdays.calls.hook.at(-1), [ALICE, true]);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// A one-on-one chat
// ---------------------------------------------------------------------------
function chatScreen(birthdays, { relation = 'friends', say } = {}) {
  const noop = () => {};
  const outbox = outboxStore();
  const screen = loadScreen('src/app/(app)/chat/[id].tsx', {
    '@/lib/outbox': outbox,
    'expo-router': { router: { push: noop }, useFocusEffect: (callback) => React.useEffect(callback, [callback]), useIsFocused: () => true, useLocalSearchParams: () => ({ id: 'bob', ...(say ? { say } : {}) }) },
    'expo-image': { Image: host('ExpoImage') },
    'react-native-reanimated': { default: { View: host('AnimatedView') } },
    '@/components/ScreenHeader': { ScreenHeader: (props) => React.createElement('ScreenHeader', props, props.titleContent), RoundIconButton: host('RoundIconButton') },
    '@/components/IconButton': { IconButton: host('IconButton') },
    '@/components/DareComposer': { DareComposer: host('DareComposer') },
    '@/components/MessageActions': Object.fromEntries(['MessageActions', 'ReactionChips', 'ReplyQuote'].map((name) => [name, host(name)])),
    '@/components/VoiceNote': { MicButton: host('MicButton'), VoiceBubble: host('VoiceBubble') },
    '@/components/Overlays': { useOverlays: () => ({ showToast: noop, showOptions: noop }) },
    '@/lib/chat': {
      fetchConversation: async () => [], fetchDareStreak: async () => 0, markChatRead: async () => {}, cleanUpOpenedSnaps() {}, subscribeToMyMessages: () => noop,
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
    '@/lib/typing': { useTyping: () => ({ friendTyping: false, onTextChange: noop, clearFriendTyping: noop }) },
    '@/lib/voice': { Audio: null },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ report() {} }) },
    '@/lib/plus': { usePlus: () => false },
    '@/lib/birthdays': birthdays,
  });
  return { screen, outbox };
}
const headerText = (tree) => textOf(tree.root.findByType('ScreenHeader'));
const messageBox = (tree) => tree.root.findAllByType('TextInput').find((node) => node.props.placeholder === 'Send a chat');

test('Chat: a 🎂 next to their name in the top bar on their birthday (friends only)', async () => {
  let { screen } = chatScreen(birthdaysMock({ today: ['bob'] }));
  let tree = await renderScreen(screen);
  await act(async () => {});
  try {
    assert.equal(headerText(tree), 'Bob🎂');
    const cake = tree.root.findByType('ScreenHeader').findAllByType('Text').find((node) => textOf(node) === '🎂');
    assert.equal(cake.props.accessibilityLabel, 'Birthday today');
  } finally { await unmount(tree); }
  ({ screen } = chatScreen(birthdaysMock({ today: [] })));
  tree = await renderScreen(screen);
  await act(async () => {});
  try { assert.equal(headerText(tree), 'Bob'); } finally { await unmount(tree); }
  // Not friends (any more): nothing shown, nothing asked.
  const notFriends = birthdaysMock({ today: ['bob'] });
  ({ screen } = chatScreen(notFriends, { relation: 'none' }));
  tree = await renderScreen(screen);
  await act(async () => {});
  try {
    assert.equal(headerText(tree), 'Bob');
    assert.deepEqual(notFriends.calls.hook.at(-1), [ALICE, false]);
  } finally { await unmount(tree); }
});

test('Chat: "Say happy birthday 🎉" types "Happy birthday! 🎂" in the box – and nothing is sent until you tap send', async () => {
  const { screen, outbox } = chatScreen(birthdaysMock({ today: ['bob'] }), { say: 'birthday' });
  const tree = await renderScreen(screen);
  await act(async () => {});
  try {
    assert.equal(messageBox(tree).props.value, 'Happy birthday! 🎂');
    assert.deepEqual(outbox.calls.sendLater, []);
    // You can change it or clear it, and it isn't typed in again.
    await act(() => messageBox(tree).props.onChangeText(''));
    await act(async () => {});
    assert.equal(messageBox(tree).props.value, '');
  } finally { await unmount(tree); }
  // Opened any other way: the box is empty, as before.
  const plain = chatScreen(birthdaysMock({ today: ['bob'] }));
  const other = await renderScreen(plain.screen);
  await act(async () => {});
  try { assert.equal(messageBox(other).props.value, ''); } finally { await unmount(other); }
  // Something else in `say` types nothing.
  const odd = chatScreen(birthdaysMock(), { say: 'hello there' });
  const third = await renderScreen(odd.screen);
  await act(async () => {});
  try { assert.equal(messageBox(third).props.value, ''); } finally { await unmount(third); }
});

// ---------------------------------------------------------------------------
// Settings → Privacy & safety → "🎂 Let friends know when it's my birthday"
// ---------------------------------------------------------------------------
function settingsScreen(birthdays, { birthday = '2005-03-14' } = {}) {
  const toasts = [];
  const screen = loadScreen('src/app/(app)/settings.tsx', {
    expo: { reloadAppAsync: async () => {}, requireOptionalNativeModule: () => null },
    'expo-constants': { __esModule: true, default: { expoConfig: {}, executionEnvironment: 'standalone' }, ExecutionEnvironment: { Bare: 'bare', Standalone: 'standalone', StoreClient: 'storeClient' } },
    'expo-router': { router: { push() {} }, useFocusEffect: (callback) => React.useEffect(callback, [callback]) },
    '@/components/BirthdayForm': { formatBirthday: (value) => value },
    '@/components/DeleteAccountCheck': { DeleteAccountCheck: () => null },
    '@/components/Overlays': { useOverlays: () => ({ showToast: (...args) => toasts.push(args), showOptions() {} }) },
    '@/lib/auth': { useMe: () => ({ userId: 'alice', profile: { id: 'alice', username: 'alice', display_name: 'Alice', is_private: false, location_sharing: false, hit_ups_from: 'everyone' }, setProfile() {}, signOut: async () => {}, currentUserId: () => 'alice', refreshProfile: async () => ({}) }) },
    '@/lib/birthday': { fetchMyBirthday: async () => birthday },
    '@/lib/invite': { inviteFriends() {} },
    '@/lib/legal': { contactEmail: () => null },
    '@/lib/legalDocs': { LEGAL_DOCS: { terms: '' } },
    '@/lib/location': { setLocationSharing: async () => ({}) },
    '@/lib/notificationPrefs': { ALL_ON: {}, fetchNotificationPrefs: async () => ({ messages: true, drops: true }), saveNotificationPrefs: async () => {} },
    '@/lib/notifications': { scheduleDropNotifications: async () => {} },
    '@/lib/profiles': { deleteMyAccount: async () => {}, updateMyProfile: async () => ({}) },
    '@/lib/plus': { usePlus: () => false, useStorePlus: () => false, MANAGE_SUBSCRIPTION_URL: '', openManageSubscription: async () => {} },
    '@/lib/birthdays': birthdays,
  });
  screen.modules['react-native'].Linking = { openURL: async () => {} };
  return { screen, toasts };
}
// No 🎂 in the title: the row already has its (gift) icon, like every other row in Privacy & safety.
const TITLE = "Let friends know when it's my birthday";
const birthdaySwitch = (tree) => {
  let node = tree.root.findAllByType('Text').find((text) => textOf(text) === TITLE);
  while (node && node.findAllByType('Switch').length === 0) node = node.parent;
  return node ? node.findByType('Switch') : null;
};

test('Settings: the switch is in Privacy & safety, OFF unless you turned it on, with its help line', async () => {
  const { screen } = settingsScreen(birthdaysMock({ status: { sharing: false, asked: false, hasBirthday: true } }));
  const tree = await renderScreen(screen);
  await act(async () => {});
  try {
    const text = textOf(tree.toJSON());
    assert.ok(text.includes(TITLE));
    assert.ok(text.includes(HELP));
    assert.ok(!text.includes('Add your birthday first'));
    assert.ok(text.indexOf('Privacy & safety') < text.indexOf(TITLE) && text.indexOf(TITLE) < text.indexOf('Notifications'), 'under Privacy & safety');
    assert.equal(birthdaySwitch(tree).props.value, false);
    // The Birthday row is just the word (the owner, 17 Dec 2026): no date on it.
    assert.ok(!text.includes('2005-03-14'));
  } finally { await unmount(tree); }
});

test('Settings: before the server has it (or with no signal), the switch is not shown at all', async () => {
  const { screen } = settingsScreen(birthdaysMock({ status: null }));
  const tree = await renderScreen(screen);
  await act(async () => {});
  try {
    assert.ok(!textOf(tree.toJSON()).includes(TITLE));
    assert.equal(birthdaySwitch(tree), null);
  } finally { await unmount(tree); }
});

test('Settings: turning it on saves it for this account straight away; a save that fails puts it back', async () => {
  const birthdays = birthdaysMock({ status: { sharing: false, asked: true, hasBirthday: true } });
  const { screen, toasts } = settingsScreen(birthdays);
  const tree = await renderScreen(screen);
  await act(async () => {});
  try {
    await act(() => birthdaySwitch(tree).props.onValueChange(true));
    assert.deepEqual(birthdays.calls.saves, [[ALICE, true]]);
    assert.equal(birthdaySwitch(tree).props.value, true);
    assert.deepEqual(toasts.at(-1), ['🎂 On your birthday, your friends see 🎂 next to your name']);
    assert.ok(!textOf(tree.toJSON()).includes('2005-03-14'), 'the Birthday row is just the word (the owner, 17 Dec)');
    await act(() => birthdaySwitch(tree).props.onValueChange(false));
    assert.deepEqual(toasts.at(-1), ['🙈 Your birthday stays hidden']);
  } finally { await unmount(tree); }
  const failing = birthdaysMock({ status: { sharing: false, asked: true, hasBirthday: true }, save: async () => { throw new Error('Your login has changed - please try again'); } });
  const second = settingsScreen(failing);
  const again = await renderScreen(second.screen);
  await act(async () => {});
  try {
    await act(() => birthdaySwitch(again).props.onValueChange(true));
    assert.equal(birthdaySwitch(again).props.value, false);
    assert.deepEqual(second.screen.calls.alerts.at(-1), ['Could not save', 'Your login has changed - please try again']);
  } finally { await unmount(again); }
});

test('Settings: with no birthday saved yet, the help line says to add it first, and turning it on asks for the birthday instead', async () => {
  const birthdays = birthdaysMock({ status: { sharing: false, asked: false, hasBirthday: false } });
  const { screen, toasts } = settingsScreen(birthdays, { birthday: null });
  screen.modules['expo-router'].router.push = (...args) => screen.calls.routes.push(['push', ...args]);
  const tree = await renderScreen(screen);
  await act(async () => {});
  try {
    const text = textOf(tree.toJSON());
    assert.ok(text.includes(`${HELP} Add your birthday first (Account → Birthday).`));
    assert.ok(!text.includes('Add your birthday – only you see the date'), 'the Birthday row is just the word');
    await act(() => birthdaySwitch(tree).props.onValueChange(true));
    // Nothing saved, the switch stays off, no "friends see 🎂" toast – it asks you to add your birthday.
    assert.deepEqual(birthdays.calls.saves, []);
    assert.equal(birthdaySwitch(tree).props.value, false);
    assert.deepEqual(toasts, []);
    const [title, message, buttons] = screen.calls.alerts.at(-1);
    assert.equal(title, 'Add your birthday first 🎂');
    assert.equal(message, 'Then, on your birthday, your friends see 🎂 next to your name.');
    assert.deepEqual(Array.from(buttons, (b) => b.text), ['Not now', 'Add birthday']);
    buttons[1].onPress();
    assert.deepEqual(screen.calls.routes.at(-1), ['push', '/birthday']);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// Screens never call the server for it themselves, and groups show nothing of it
// ---------------------------------------------------------------------------
test('Screens use lib/birthdays.ts only; group chats show nothing of it', () => {
  for (const file of ['src/components/home/ChatPage.tsx', 'src/components/home/BirthdayCards.tsx', 'src/app/(app)/friends.tsx', 'src/app/(app)/chat/[id].tsx', 'src/app/(app)/settings.tsx']) {
    assert.doesNotMatch(readSource(file), /friends_birthdays_today|birthday_sharing_status|set_birthday_sharing/, file);
  }
  assert.doesNotMatch(readSource('src/app/(app)/groups/chat/[id].tsx'), /lib\/birthdays|Birthday today/);
});
