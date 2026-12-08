const test = require('node:test');
const assert = require('node:assert/strict');
const { React, loadScreen, loadPure, renderScreen, act, unmount, host, textOf, outboxStore } = require('./harness.cjs');

// Peek streak ⚡ on screen: "⚡ 12" next to a friend's name in the Chat list and at the top of your chat with them,
// "😴 12" on the last-chance day, nothing until the server has it, and a little "well done" at 7, 30, 100 days.
// (The words and the shared copy: tests/unit/peek-streaks.test.mjs. The counting: tests/database/peek-streaks.test.mjs.)
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const plain = value => JSON.parse(JSON.stringify(value));
const person = id => ({ id, username: id, display_name: id[0].toUpperCase() + id.slice(1), avatar_path: null });
const words = loadPure('src/lib/peekStreaks.ts', { react: React, './supabase': { supabase: {} } });
const streak = (friendId, days, more = {}) => ({ friendId, days, sleepy: false, sentToday: false, gotToday: false, ...more });

// A stand-in for lib/peekStreaks.ts: what the server "has", who asked, and a way to say "a streak just reached…".
function streaksMock(list = []) {
  const calls = { watched: [], refreshed: [] };
  let milestone = null;
  return {
    calls,
    reach: (friendId, days) => milestone?.(friendId, days),
    listening: () => milestone !== null,
    module: {
      ...words,
      usePeekStreaks: (me, watch) => { calls.watched.push([me, watch]); return new Map(list.map(one => [one.friendId, one])); },
      refreshPeekStreaks: async (me, force) => { calls.refreshed.push([me, force === true]); },
      onPeekMilestone: listener => { milestone = listener; return () => { if (milestone === listener) milestone = null; }; },
    },
  };
}

// ---- The Chat list ----------------------------------------------------------------------------------------------------
function chatPage(streaks, { focused = true, recent = [] } = {}) {
  const noop = () => {};
  const toasts = [];
  const screen = loadScreen('src/components/home/ChatPage.tsx', {
    'expo-router': { router: { push() {} }, useIsFocused: () => focused },
    '@/components/FriendButton': { FriendButton: host('FriendButton') }, '@/components/GroupFaces': { GroupFaces: host('GroupFaces') }, '@/components/PersonRow': { PersonRow: host('PersonRow') },
    '@/components/Overlays': { useOverlays: () => ({ showOptions: noop, showToast: message => toasts.push(message) }) },
    // You have written to all three (the Chat tab lists only friends you have sent something to).
    '@/lib/chat': { fetchRecentMessages: async () => recent, fetchChatPartners: async () => new Set(['bob', 'cara', 'dan']), subscribeToMyMessages: () => noop, clearChat: async () => {}, isChatPhoto: () => false, canReplay: () => false },
    '@/lib/friends': { fetchFriends: async () => [person('bob'), person('cara'), person('dan')] },
    '@/lib/closeFriends': { fetchCloseFriendIds: async () => new Set() },
    '@/lib/friendSettings': { fetchFriendSettings: async () => new Map() },
    '@/lib/groupChat': { fetchGroupChats: async () => new Map(), subscribeToGroupChat: () => noop },
    '@/lib/groups': { fetchGroups: async () => [] },
    '@/lib/invite': { inviteFriends: noop }, '@/lib/time': { timeAgo: () => 'now' },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ confirmBlock: noop }) },
    '@/lib/peekStreaks': streaks.module,
    './HomeTabBar': { useTabBarSpace: () => 60 }, './PageHeader': { PageHeader: host('PageHeader') },
  });
  screen.Component = () => React.createElement(screen.exports.ChatPage, { visible: true, inboxCount: 0, onRefreshInbox: noop });
  return { screen, toasts };
}
const chatRows = tree => tree.root.findAllByType('Pressable')
  .filter(node => node.props.accessibilityHint === 'Hold for options')
  .map(row => ({ words: row.findAllByType('Text').map(textOf), label: row.props.accessibilityLabel }));

test('Chat list: "⚡ 12" next to a friend with a streak, "😴 5" on the last-chance day, and nothing for anyone else', async () => {
  const streaks = streaksMock([streak('bob', 12), streak('cara', 5, { sleepy: true })]);
  const { screen } = chatPage(streaks);
  const tree = await renderScreen(screen);
  await act(flush);
  try {
    const [bob, cara, dan] = chatRows(tree);
    assert.ok(bob.words.includes('⚡ 12'), JSON.stringify(bob.words));
    assert.ok(cara.words.includes('😴 5'));
    assert.ok(!dan.words.some(text => /⚡|😴/.test(text)));
    // Screen readers hear it with the row (the emoji alone would be read as "high voltage").
    assert.match(bob.label, /^Bob\. Peek streak, 12 days\./);
    assert.match(cara.label, /Peek streak, 5 days\. It ends today unless you both send a peek/);
    assert.equal(dan.label, undefined);
    // It asked for this account, as the page on screen.
    assert.deepEqual(plain(streaks.calls.watched.at(-1)), ['alice', true]);
  } finally { await unmount(tree); }
});

test('Chat list: it shows from the very first day ("⚡ 1"), and a peek that just came in asks the server again straight away', async () => {
  // The owner (1 Dec): "as soon as two people send peeks it's triggered right away".
  const streaks = streaksMock([streak('bob', 1, { sentToday: true, gotToday: true })]);
  const newPeek = { id: 'p9', sender_id: 'bob', recipient_id: 'alice', kind: 'snap', body: null, media_path: 'bob/snaps/a.jpg', media_type: 'photo', created_at: '2026-12-01T12:00:00Z', opened_at: null, saved_at: null, saved_by: null, replayed_at: null };
  const { screen } = chatPage(streaks, { recent: [newPeek] });
  const tree = await renderScreen(screen);
  await act(flush);
  try {
    const [bob] = chatRows(tree);
    assert.ok(bob.words.includes('⚡ 1'), JSON.stringify(bob.words));
    assert.match(bob.label, /Peek streak, 1 day\./);
    assert.deepEqual(plain(streaks.calls.refreshed), [['alice', true]], 'asked again because of the peek, not a minute later');
  } finally { await unmount(tree); }
  // Only texts in the list: no extra asking.
  const quiet = streaksMock([]);
  const texts = chatPage(quiet, { recent: [{ ...newPeek, id: 't1', kind: 'text', body: 'hi', media_path: null }] });
  const tree2 = await renderScreen(texts.screen);
  await act(flush);
  try {
    assert.deepEqual(plain(quiet.calls.refreshed), []);
  } finally { await unmount(tree2); }
});

test('Chat list: before the server has it, nothing changes; pulling down asks again straight away', async () => {
  const streaks = streaksMock([]);
  const { screen } = chatPage(streaks);
  const tree = await renderScreen(screen);
  await act(flush);
  try {
    assert.ok(chatRows(tree).every(row => !row.words.some(text => /⚡|😴/.test(text))));
    await act(async () => { tree.root.findByType('FlatList').props.refreshControl.props.onRefresh(); await flush(); });
    assert.deepEqual(plain(streaks.calls.refreshed), [['alice', true]]);
  } finally { await unmount(tree); }
});

test('Chat list: a streak that just reached 7 days gets a little "well done" – only while this page is on screen', async () => {
  const streaks = streaksMock([streak('bob', 7)]);
  const { screen, toasts } = chatPage(streaks);
  const tree = await renderScreen(screen);
  await act(flush);
  try {
    await act(() => streaks.reach('bob', 7));
    assert.deepEqual(toasts, ['⚡ 7 days! You and Bob are on a peek streak']);
    // Someone who isn't in the list (not a friend any more): nothing.
    await act(() => streaks.reach('zed', 30));
    assert.equal(toasts.length, 1);
  } finally { await unmount(tree); }
  assert.equal(streaks.listening(), false, 'it stops listening when the page goes');
  const hidden = streaksMock([streak('bob', 7)]);
  const away = chatPage(hidden, { focused: false });
  const tree2 = await renderScreen(away.screen);
  await act(flush);
  try {
    assert.equal(hidden.listening(), false, 'a chat is open on top: the chat says it');
  } finally { await unmount(tree2); }
});

// ---- Your chat with them ----------------------------------------------------------------------------------------------
const message = (changes = {}) => ({ id: 'm1', sender_id: 'bob', recipient_id: 'alice', kind: 'text', body: 'hi', created_at: '2026-12-01T12:00:00Z', opened_at: null, saved_at: null, saved_by: null, replayed_at: null, media_path: null, ...changes });
function chatScreen(streaks, { relation = 'friends', messages = [message()] } = {}) {
  const noop = () => {};
  const toasts = [];
  let onChange = noop;
  const screen = loadScreen('src/app/(app)/chat/[id].tsx', {
    '@/lib/outbox': outboxStore(),
    'expo-router': { router: { push: noop }, useFocusEffect: callback => React.useEffect(callback, [callback]), useIsFocused: () => true, useLocalSearchParams: () => ({ id: 'bob' }) },
    'expo-image': { Image: host('ExpoImage') },
    'react-native-reanimated': { default: { View: host('AnimatedView') } },
    '@/components/ScreenHeader': { ScreenHeader: props => React.createElement('ScreenHeader', props, props.titleContent), RoundIconButton: host('RoundIconButton') },
    '@/components/IconButton': { IconButton: host('IconButton') },
    '@/components/DareComposer': { DareComposer: host('DareComposer') },
    '@/components/MessageActions': Object.fromEntries(['MessageActions', 'ReactionChips', 'ReplyQuote'].map(name => [name, host(name)])),
    '@/components/VoiceNote': { MicButton: host('MicButton'), VoiceBubble: host('VoiceBubble') },
    '@/components/Overlays': { useOverlays: () => ({ showToast: text => toasts.push(text), showOptions: noop }) },
    '@/lib/chat': {
      fetchConversation: async () => messages, fetchDareStreak: async () => 0, markChatRead: async () => {}, cleanUpOpenedSnaps() {}, subscribeToMyMessages: () => noop,
      cachedConversation: () => null, rememberConversation: noop, subscribeToChat: (_me, _friend, listener) => { onChange = listener; return noop; },
      hideMessage: async () => {}, deleteMessage: async () => {}, searchConversation: async () => [],
      isChatPhoto: () => false, canReplay: () => false, canSave: () => false, shownInChatPath: () => null, openSnap: async () => {},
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
    '@/lib/peekStreaks': streaks.module,
  });
  return { screen, toasts, change: (...args) => onChange(...args) };
}
const header = tree => tree.root.findByType('ScreenHeader');
const badge = tree => header(tree).findAllByType('Text').find(text => /^(⚡|😴) \d+$/.test(textOf(text)));

test('Chat: "⚡ 12" next to their name at the top, with what it means for screen readers', async () => {
  const streaks = streaksMock([streak('bob', 12)]);
  const { screen } = chatScreen(streaks);
  const tree = await renderScreen(screen);
  await act(flush);
  try {
    assert.equal(textOf(badge(tree)), '⚡ 12');
    assert.equal(badge(tree).props.accessibilityLabel, 'Peek streak, 12 days');
    assert.ok(textOf(header(tree)).startsWith('Bob'), 'after the name');
  } finally { await unmount(tree); }
  const sleepy = chatScreen(streaksMock([streak('bob', 4, { sleepy: true, sentToday: true })]));
  const tree2 = await renderScreen(sleepy.screen);
  await act(flush);
  try {
    assert.equal(textOf(badge(tree2)), '😴 4');
    assert.equal(badge(tree2).props.accessibilityLabel, 'Peek streak, 4 days. It ends today unless they send you a peek');
  } finally { await unmount(tree2); }
});

test('Chat: no streak, or not friends any more – nothing is shown', async () => {
  const none = chatScreen(streaksMock([]));
  let tree = await renderScreen(none.screen);
  await act(flush);
  try {
    assert.equal(badge(tree), undefined);
  } finally { await unmount(tree); }
  const strangers = chatScreen(streaksMock([streak('bob', 12)]), { relation: 'none' });
  tree = await renderScreen(strangers.screen);
  await act(flush);
  try {
    assert.equal(badge(tree), undefined);
  } finally { await unmount(tree); }
});

test('Chat: a peek in the chat asks the server again straight away (so the number is right); a chat with only texts does not', async () => {
  const quiet = streaksMock([]);
  const texts = chatScreen(quiet);
  let tree = await renderScreen(texts.screen);
  await act(flush);
  try {
    assert.deepEqual(plain(quiet.calls.refreshed), []);
  } finally { await unmount(tree); }
  const streaks = streaksMock([streak('bob', 3)]);
  const peeks = chatScreen(streaks, { messages: [message({ id: 'p1', kind: 'snap', body: null, media_path: 'bob/snaps/a.jpg', media_type: 'photo' }), message()] });
  tree = await renderScreen(peeks.screen);
  await act(flush);
  try {
    assert.deepEqual(plain(streaks.calls.refreshed), [['alice', true]]);
  } finally { await unmount(tree); }
});

test('Chat: when your streak with this friend reaches 30 days it says so here – not for another friend\'s streak', async () => {
  const streaks = streaksMock([streak('bob', 30)]);
  const { screen, toasts } = chatScreen(streaks);
  const tree = await renderScreen(screen);
  await act(flush);
  try {
    await act(() => streaks.reach('cara', 7));
    assert.deepEqual(toasts, []);
    await act(() => streaks.reach('bob', 30));
    assert.deepEqual(toasts, ['⚡ 30 days! You and Bob are on a peek streak']);
  } finally { await unmount(tree); }
});
