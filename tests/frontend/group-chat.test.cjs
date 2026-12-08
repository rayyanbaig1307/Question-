const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const ts = require('typescript');
const { React, renderer, loadScreen, renderScreen, act, button, unmount, host, textOf, readSource, outboxStore } = require('./harness.cjs');

const message = (changes = {}) => ({ id: 'message1', group_id: 'squad', sender_id: 'bob', kind: 'text', body: 'Hello group 👋', media_path: null, poster_path: null, overlay_path: null, media_type: null, created_at: '2026-11-04T12:00:00Z', ...changes });
// The app's real "does this proof count?" rule from src/lib/groupChat.ts (the rest of that file is mocked below).
function realProofRules() {
  const compiled = ts.transpileModule(readSource('src/lib/groupChat.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(compiled, { module, exports: module.exports, require: id => ({ './media': {}, './supabase': { supabase: {} } })[id] });
  const real = module.exports;
  return {
    proofOutcome: real.proofOutcome, proofCounts: real.proofCounts, canVoteOnProof: real.canVoteOnProof,
    // 👀 The real snap rules too (how a snap looks for you, who may save / unsave it).
    groupSnapLook: real.groupSnapLook, canSaveGroupSnap: real.canSaveGroupSnap, canUnsaveGroupSnap: real.canUnsaveGroupSnap,
    groupSnapLive: real.groupSnapLive, GROUP_SNAP_LIFETIME_MS: real.GROUP_SNAP_LIFETIME_MS,
    // Snaps opened on this phone but not shown yet ("Tap to view").
    groupSnapUnshown: real.groupSnapUnshown, noteGroupSnapUnshown: real.noteGroupSnapUnshown,
  };
}
// 📊 The app's real poll helpers from src/lib/groupPolls.ts (pollOf, pollPreview, pollCountsOf…). The parts that
// talk to the server are mocked in the fixture below.
function realPollRules() {
  const compiled = ts.transpileModule(readSource('src/lib/groupPolls.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} };
  const stubs = {
    './supabase': { supabase: {} },
    './errors': { serverFailure: (error) => Object.assign(new Error(error.message), error) },
    './cleanWords': { checkClean: () => null },
  };
  vm.runInNewContext(compiled, { module, exports: module.exports, require: id => stubs[id] });
  return module.exports;
}
// joinedAt: when the person on screen (alice) joined the group – by default before every message here.
// guesses: what fetchGroupGuesses returns (null = a server without group Guess Who); fetchGuesses(n) instead
// answers the n-th load. card: a GroupGuessCard to use instead of the stand-in (e.g. the real one).
// snapOpens: what fetchGroupSnapOpens returns (snap id → opens), or a function of the n-th load. saveSnap: what
// setGroupSnapSaved answers. reads: when each member last read the chat (member id → time). unshown: snaps alice
// opened on this phone that didn't load (snap ids).
// 📊 pollVotes: what fetchMyPollVotes answers (your votes; null = a server without polls), or a function of the n-th
// load. pollVote / pollClose: what voteGroupPoll / closeGroupPoll answer. pollsKnown: the last answer on this phone
// about polls (pollsLastKnown: null = not asked yet).
function fixture({ pollVotes = null, pollVote, pollClose, pollsKnown = null, messages = [message()], send, search, missing = false, members = ['alice', 'bob'], myVotes = new Map(), vote, fetchVotes, fetchMessages, pinned = null, joinedAt = async () => '2026-11-01T00:00:00Z', plus = false, guesses = null, fetchGuesses, guessAnswer = async () => 'bob', card, snapOpens = new Map(), saveSnap = async () => true, reads = new Map(), unshown = [] } = {}) {
  const rules = realProofRules();
  for (const id of unshown) rules.noteGroupSnapUnshown('alice', id, 'first');
  const calls = { pushed: [], reports: [], pinned: [], deleted: [], options: [], reacted: [], stopped: 0, toasts: [], votes: [], voteFetches: [], joinFetches: [], loads: 0, onChange: null,
    reads: 0, guessFetches: [], guessListeners: [], guessStops: 0, guessed: [], mysteryReports: [], blocked: [], deletedGuesses: [], haptics: [], refocus: null, exitMenus: [],
    opensFetches: [], snapSaves: [], mediaPaths: [], alerts: [], pollFetches: [], pollVoteCalls: [], pollCloses: [] };
  const group = { id: 'squad', name: 'Squad', pinned_message_id: pinned, members: members.map(userId => ({ userId, profile: { id: userId, username: userId, display_name: userId } })) };
  const noop = () => {};
  const stop = () => { calls.stopped++; };
  const focusEffects = new Set();
  // 📤 Texts, stickers, dares and voice notes go through the outbox now (lib/outbox.ts): a working stand-in.
  const store = outboxStore();
  calls.store = store;
  const screen = loadScreen('src/app/(app)/groups/chat/[id].tsx', {
    '@/lib/outbox': store,
    // calls.refocus(): leave the chat and come back to it (the screen stays open underneath, like on a phone). Every
    // focus effect of the screen runs again.
    'expo-router': { router: { push: to => calls.pushed.push(to) }, useFocusEffect: callback => require('./harness.cjs').React.useEffect(() => {
      let cleanup = callback();
      const again = () => { cleanup?.(); cleanup = callback(); };
      focusEffects.add(again);
      calls.refocus = () => [...focusEffects].forEach(run => run());
      return () => { focusEffects.delete(again); cleanup?.(); };
    }, [callback]), useLocalSearchParams: () => ({ id: 'squad' }) },
    // Which "buzz" the phone gives (success or warning after a guess).
    'expo-haptics': { notificationAsync: async type => { calls.haptics.push(type); }, impactAsync: async () => {}, selectionAsync: async () => {}, NotificationFeedbackType: { Success: 'success', Warning: 'warning', Error: 'error' }, ImpactFeedbackStyle: { Light: 'light', Medium: 'medium', Heavy: 'heavy' } },
    '@/lib/plus': { usePlus: () => plus },
    'expo-image-picker': { launchImageLibraryAsync: async () => ({ canceled: true }) },
    'expo-image': { Image: host('ExpoImage') },
    '@/components/ScreenHeader': { ScreenHeader: host('ScreenHeader'), RoundIconButton: host('RoundIconButton') },
    '@/components/IconButton': { IconButton: host('IconButton') },
    '@/components/GroupFaces': { GroupFaces: host('GroupFaces') },
    '@/components/DareComposer': { DareComposer: host('DareComposer') },
    '@/components/MessageActions': Object.fromEntries(['MessageActions', 'ReactionChips', 'ReplyQuote'].map(name => [name, host(name)])),
    '@/components/VoiceNote': { MicButton: host('MicButton'), VoiceBubble: host('VoiceBubble') },
    '@/components/SafeEdge': { SafeEdge: host('SafeEdge') },
    '@/components/ZoomableImage': { ZoomableImage: host('ZoomableImage') },
    '@/components/Overlays': { useOverlays: () => ({ showToast: value => calls.toasts.push(value), showOptions: value => calls.options.push(value) }) },
    '@/lib/groupChat': {
      ...rules,
      fetchGroupMessages: async () => { calls.loads++; return fetchMessages ? fetchMessages(calls.loads) : messages; }, fetchGroupReads: async () => new Map(reads), fetchGroupChats: async () => new Map(), markGroupChatRead: async () => { calls.reads++; },
      subscribeToGroupChat: (_group, onChange) => { calls.onChange = onChange; return stop; }, subscribeToGroup: () => stop,
      fetchMyProofVotes: async (...args) => { calls.voteFetches.push(args); return fetchVotes ? fetchVotes(...args) : new Map(myVotes); },
      fetchMyGroupJoin: async (...args) => { calls.joinFetches.push(args); return joinedAt(...args); },
      voteGroupProof: async (...args) => { calls.votes.push(args); if (vote) return vote(...args); return { legit: 1, cap: 0, mine: args[2] }; },
      sendGroupSticker: async (...args) => { calls.stickers.push(args); return message({ id: 'sticker1', sender_id: 'alice', kind: 'sticker', sticker: args[1], body: `Sticker: ${args[1]}` }); },
      sendGroupMessage: async (...args) => { calls.sent.push(args); if (send) await send(...args); return message({ id: 'sent', sender_id: 'alice', body: args[1] }); },
      deleteGroupMessage: async value => { calls.deleted.push(value.id); },
      pinGroupMessage: async (...args) => { calls.pinned.push(args); }, searchGroupMessages: async (_group, query) => search ? search(query) : [],
      fetchGroupSnapOpens: async ids => { calls.opensFetches.push([...ids]); return typeof snapOpens === 'function' ? snapOpens(calls.opensFetches.length) : snapOpens; },
      setGroupSnapSaved: async (...args) => { calls.snapSaves.push(args); return saveSnap(...args); },
    },
    '@/lib/groups': { fetchGroup: async () => missing ? null : group },
    // 📊 Polls: the real helpers, and the server calls recorded.
    '@/lib/groupPolls': {
      ...realPollRules(),
      pollsLastKnown: () => pollsKnown,
      fetchMyPollVotes: async (...args) => {
        calls.pollFetches.push(JSON.parse(JSON.stringify(args)));
        const answer = typeof pollVotes === 'function' ? await pollVotes(calls.pollFetches.length, ...args) : pollVotes;
        return answer instanceof Map ? new Map(answer) : answer;
      },
      voteGroupPoll: async (...args) => { calls.pollVoteCalls.push(args); if (pollVote) return pollVote(...args); return { counts: args[2] === null ? [0, 0] : args[2] === 0 ? [1, 0] : [0, 1], mine: args[2], closedAt: null }; },
      closeGroupPoll: async (...args) => { calls.pollCloses.push(args); if (pollClose) return pollClose(...args); return '2026-11-04T12:10:00Z'; },
    },
    // 🕵️ Group Guess Who: the list, its live listener, and the Guess Who calls the chat uses.
    '@/lib/groupGuess': {
      fetchGroupGuesses: async (...args) => { calls.guessFetches.push(args); return fetchGuesses ? fetchGuesses(calls.guessFetches.length) : guesses; },
      subscribeToGroupGuesses: (group, onChange) => { calls.guessListeners.push({ group, onChange }); return () => { calls.guessStops++; }; },
    },
    '@/lib/guess': {
      guessMystery: async (...args) => { calls.guessed.push(args); return guessAnswer(...args); },
      reportMystery: async (...args) => { calls.mysteryReports.push(args); },
      blockMysteryPoster: async id => { calls.blocked.push(id); },
      deleteMystery: async post => { calls.deletedGuesses.push(post.id); },
    },
    '@/lib/safety': { REPORT_REASONS: [{ code: 'spam', label: 'Spam 🗑️' }, { code: 'other', label: 'Something else 🤔' }] },
    ...(card ? { '@/components/groups/GroupGuessCard': { GroupGuessCard: card } } : {}),
    // 🚪 Leave / 🗑️ Delete: a stand-in that notes what it was given (the real one: tests/frontend/group-delete.test.cjs).
    '@/components/groups/leaveOrDelete': { leaveOrDeleteOptions: (g, me) => { calls.exitMenus.push([g.id, me]); return [{ label: '🚪 Leave group', onPress() {} }, { label: '🗑️ Delete group', onPress() {} }]; } },
    // Every path the chat asks a link for (a snap's must never be here unless it's saved).
    '@/lib/media': { useMediaUrls: paths => { calls.mediaPaths.push(...paths); return Object.fromEntries(paths.map(path => [path, `file:///qa/${path}`])); } },
    '@/lib/reactions': { fetchReactions: async () => new Map(), subscribeToReactions: () => stop, toggleReaction: async (...args) => calls.reacted.push(args) },
    '@/lib/time': { timeAgo: () => 'now' },
    '@/lib/typing': { useGroupTyping: () => ({ typing: [], onTextChange: noop, clearTyping: noop }) },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ report: value => calls.reports.push(value) }) },
    '@/lib/voice': { Audio: null },
  });
  // What the chat handed to the outbox, in the old shapes: [group, body, replyTo] and [group, sticker].
  Object.defineProperty(calls, 'sent', { get: () => store.calls.sendLater.filter(([, , what]) => what.kind === 'groupText').map(([, , what]) => [what.groupId, what.body, what.replyTo ?? undefined]) });
  Object.defineProperty(calls, 'stickers', { get: () => store.calls.sendLater.filter(([, , what]) => what.kind === 'groupSticker').map(([, , what]) => [what.groupId, what.sticker]) });
  return { screen, calls };
}
function messageMenu(tree) { return tree.root.findAllByType('Pressable').find(node => node.props.onLongPress).props.onLongPress(); }
function sendButton(tree) { return tree.root.findAllByType('IconButton').find(node => node.props.label === 'Send'); }

test('a group video can be opened and played with its sound', async () => {
  const { screen } = fixture({ messages: [message({ kind: 'video', media_type: 'video', media_path: 'bob/group/video.mp4' })] });
  const tree = await renderScreen(screen);
  try {
    const media = tree.root.findAllByType('Pressable').find(node => node.props.onLongPress);
    assert.equal(typeof media.props.onPress, 'function', 'a paused video needs a playback action');
    await act(() => media.props.onPress());
    // One tap waits a moment first (a second tap would be a ❤️ instead): the wait is the screen's newest timer.
    assert.equal(tree.root.findAllByType('VideoClip').filter(node => node.props.playing).length, 0);
    await act(() => screen.calls.timers.at(-1)());
    assert.ok(tree.root.findAllByType('VideoClip').some(node => node.props.playing && node.props.muted === false));
    await act(() => button(tree, 'Close media').props.onPress());
    assert.equal(tree.root.findAllByType('VideoClip').filter(node => node.props.playing).length, 0);
  } finally { await unmount(tree); }
});

test('reporting a group message preserves the offending message ID', async () => {
  const { screen, calls } = fixture();
  const tree = await renderScreen(screen);
  try {
    await act(() => messageMenu(tree));
    await act(() => tree.root.findByType('MessageActions').props.actions.find(action => action.label === 'Report').onPress());
    assert.equal(calls.reports[0].contentType, 'group_message');
    assert.equal(calls.reports[0].contentId, 'message1');
    assert.equal(calls.reports[0].user.id, 'bob');
  } finally { await unmount(tree); }
});

// 📋 The owner (1 Dec): "users can copy messages and paste them in other places" – only in DMs and group chats.
test('📋 hold a group message → Copy (right under Reply) copies its words and says "Copied"', async () => {
  const { screen, calls } = fixture();
  const tree = await renderScreen(screen);
  try {
    await act(() => messageMenu(tree));
    const actions = tree.root.findByType('MessageActions').props.actions;
    assert.deepEqual([...actions.map(action => action.label)].slice(0, 2), ['↩ Reply', '📋 Copy']);
    await act(() => actions.find(action => action.label === '📋 Copy').onPress());
    assert.deepEqual(screen.calls.copied, ['Hello group 👋']);
    assert.ok(JSON.stringify(calls.toasts ?? screen.calls.toasts).includes('Copied'));
  } finally { await unmount(tree); }
});

test('rapid group Send presses create only one message', async () => {
  const { screen, calls } = fixture({ send: () => new Promise(() => {}) });
  const tree = await renderScreen(screen);
  try {
    await act(() => tree.root.findByType('TextInput').props.onChangeText('hello'));
    const press = sendButton(tree).props.onPress;
    await act(async () => { press(); press(); });
    assert.equal(calls.sent.length, 1);
  } finally { await unmount(tree); }
});

// F11: a group text shows at once and the box empties before the server answers.
test('a group text shows at once and the box empties before the server answers', async () => {
  const { screen, calls } = fixture({ send: () => new Promise(() => {}) });
  const tree = await renderScreen(screen);
  try {
    await act(() => tree.root.findByType('TextInput').props.onChangeText('hi all'));
    const press = sendButton(tree).props.onPress;
    await act(async () => { press(); press(); });
    assert.equal(tree.root.findByType('TextInput').props.value, '');
    assert.equal(sendButton(tree).props.disabled, undefined, 'Send is never greyed out while sending');
    const bubble = tree.root.findByType(screen.modules['@/components/chat/PendingBubble'].PendingBubble);
    const words = bubble.findAllByType('Text').map(textOf);
    assert.ok(words.includes('hi all') && words.includes('Sending…'), JSON.stringify(words));
    assert.equal(calls.store.calls.sendLater.length, 1);
    assert.deepEqual(plain(calls.store.calls.sendLater[0].slice(0, 3)), ['alice', 'group:squad', { kind: 'groupText', groupId: 'squad', body: 'hi all', replyTo: null }]);
    // In: the real message takes the bubble's place.
    const [job] = calls.store.jobs();
    await act(() => calls.store.finish(job.key, [message({ id: job.rowIds[0], sender_id: 'alice', body: 'hi all', created_at: '2026-11-04T12:05:00Z' })]));
    assert.equal(tree.root.findAllByType(screen.modules['@/components/chat/PendingBubble'].PendingBubble).length, 0);
    assert.ok(texts(tree).includes('hi all'));
  } finally { await unmount(tree); }
});

test('a group reaction shows before the server answers', async () => {
  const { screen, calls } = fixture();
  screen.modules['@/lib/reactions'].toggleReaction = (...args) => { calls.reacted.push(args); return new Promise(() => {}); };
  const tree = await renderScreen(screen);
  try {
    await act(() => messageMenu(tree));
    await act(() => { tree.root.findByType('MessageActions').props.onReact('😂'); });
    const chips = tree.root.findAllByType('ReactionChips')[0].props.reactions;
    assert.deepEqual(plain(chips), [{ message_id: 'message1', user_id: 'alice', emoji: '😂' }]);
    assert.equal(calls.loads, 1, 'no full reload after a reaction');
  } finally { await unmount(tree); }
});

test('the next draft survives while a group message is being sent', async () => {
  const { screen } = fixture({ send: () => new Promise(() => {}) });
  const tree = await renderScreen(screen);
  try {
    await act(() => tree.root.findByType('TextInput').props.onChangeText('first message'));
    await act(() => sendButton(tree).props.onPress());
    await act(() => tree.root.findByType('TextInput').props.onChangeText('my next message'));
    assert.equal(tree.root.findByType('TextInput').props.value, 'my next message');
  } finally { await unmount(tree); }
});

test('group reply attaches the selected message ID', async () => {
  const { screen, calls } = fixture();
  const tree = await renderScreen(screen);
  try {
    await act(() => messageMenu(tree));
    await act(() => tree.root.findByType('MessageActions').props.actions.find(action => action.label === '↩ Reply').onPress());
    await act(() => tree.root.findByType('TextInput').props.onChangeText('reply 👋'));
    await act(() => sendButton(tree).props.onPress());
    assert.deepEqual(plain(calls.sent[0]), ['squad', 'reply 👋', 'message1']);
  } finally { await unmount(tree); }
});

test('group pin and own-message delete point to the selected message', async () => {
  const { screen, calls } = fixture({ messages: [message({ sender_id: 'alice' })] });
  const tree = await renderScreen(screen);
  try {
    await act(() => messageMenu(tree));
    await act(() => tree.root.findByType('MessageActions').props.actions.find(action => action.label === '📌 Pin to the top').onPress());
    assert.deepEqual(calls.pinned[0], ['squad', 'message1']);
    await act(() => tree.root.findByType('MessageActions').props.actions.find(action => action.label === 'Delete for everyone').onPress());
    assert.deepEqual(calls.deleted, ['message1']);
  } finally { await unmount(tree); }
});

test('a removed group hides the composer and every message', async () => {
  const { screen } = fixture({ missing: true });
  const tree = await renderScreen(screen);
  try {
    assert.equal(tree.root.findAllByType('TextInput').length, 0);
    assert.equal(tree.root.findByType('EmptyState').props.title, 'This group is gone');
  } finally { await unmount(tree); }
});

test('the group chat ••• menu has Leave group and Delete group at the end', async () => {
  const { screen, calls } = fixture();
  const tree = await renderScreen(screen);
  try {
    const more = tree.root.findByType('ScreenHeader').props.right;
    assert.equal(more.props.label, 'Group chat options');
    await act(() => more.props.onPress());
    const labels = [...calls.options.at(-1).options.map(option => option.label)];
    assert.deepEqual([...labels.slice(-2)], ['🚪 Leave group', '🗑️ Delete group']);
    assert.ok(labels.indexOf('🔕 Mute group chat') < labels.indexOf('🚪 Leave group'));
    assert.deepEqual(calls.exitMenus, [['squad', 'alice']]);
  } finally { await unmount(tree); }
});

test('leaving a group chat removes every subscription and polling timer', async () => {
  const { screen, calls } = fixture();
  const tree = await renderScreen(screen);
  assert.equal(screen.calls.intervals.size, 1);
  await unmount(tree);
  assert.equal(screen.calls.intervals.size, 0);
  assert.equal(calls.stopped, 3);
});

test('an older group search response cannot erase newer matching results', async () => {
  let release;
  const delayed = new Promise(resolve => { release = resolve; });
  const { screen, calls } = fixture({ search: query => query === 'old' ? delayed : [message({ id: 'fresh', body: 'fresh match' })] });
  const tree = await renderScreen(screen);
  try {
    await act(() => tree.root.findByType('ScreenHeader').props.right.props.onPress());
    await act(() => calls.options[0].options.find(item => item.label.includes('Search')).onPress());
    const input = () => tree.root.findAllByType('TextInput').find(node => node.props.placeholder === 'Search this chat');
    let old;
    await act(async () => { old = input().props.onChangeText('old'); await Promise.resolve(); });
    await act(() => input().props.onChangeText('fresh'));
    release([message({ id: 'old', body: 'old match' })]);
    await act(() => old);
    assert.equal(tree.root.findByType('FlatList').props.data[0]?.body, 'fresh match');
  } finally { release([]); await unmount(tree); }
});

// ---------------------------------------------------------------------------
// Group dares: the group votes Legit 🔥 or Cap 🧢 on each proof.
// ---------------------------------------------------------------------------
const dare = (changes = {}) => message({ id: 'dare1', sender_id: 'carol', kind: 'dare', body: 'Do ten jumps', ...changes });
const proof = (id, sender, votes = {}) => message({ id, sender_id: sender, kind: 'proof', body: null, dare_id: 'dare1', media_path: `${sender}/group/${id}.jpg`, media_type: 'photo', proof_legit: 0, proof_cap: 0, proof_legacy: false, ...votes });
const texts = tree => tree.root.findAllByType('Text').map(textOf);
const voteButton = (tree, label) => tree.root.findAllByType('Pressable').filter(node => node.props.accessibilityLabel === label);
const voteButtons = tree => tree.root.findAllByType('Pressable').filter(node => /^(Vote (legit|cap)|You said)/.test(node.props.accessibilityLabel ?? ''));

test('a proof is labelled by what the group decided so far', async () => {
  const { screen } = fixture({ members: ['alice', 'bob', 'carol'], messages: [
    proof('waiting', 'bob'),
    proof('counts', 'bob', { proof_legit: 2, proof_cap: 1 }),
    proof('tie', 'bob', { proof_legit: 1, proof_cap: 1 }),
    proof('capped', 'bob', { proof_cap: 2 }),
    proof('old', 'bob', { proof_legacy: true }),
    proof('oldVoted', 'bob', { proof_legacy: true, proof_cap: 1 }),
    proof('mine', 'alice'),
    dare(),
  ] });
  const tree = await renderScreen(screen);
  try {
    const shown = texts(tree);
    for (const label of ['⏳ Legit or cap? Vote!', '✅ Legit – it counts', '⚖️ Tie – not decided', "🧢 Cap – doesn't count", '✅ Did the dare', '⏳ Waiting for votes']) {
      assert.ok(shown.includes(label), `missing "${label}" in ${JSON.stringify(shown)}`);
    }
    // An old proof that someone voted cap on follows the normal rule.
    assert.equal(shown.filter(text => text === "🧢 Cap – doesn't count").length, 2);
    // Totals, without saying who voted what.
    assert.ok(shown.includes('🔥 2 · 🧢 1'));
    assert.ok(shown.includes('🔥 1 · 🧢 1'));
    assert.ok(!shown.some(text => text.includes('Did the dare') && text !== '✅ Did the dare'));
  } finally { await unmount(tree); }
});

test('Legit and Cap buttons show for everyone except the poster, and your own vote is highlighted', async () => {
  const { screen, calls } = fixture({ members: ['alice', 'bob', 'carol'], myVotes: new Map([['theirs', true]]), messages: [
    proof('theirs', 'bob', { proof_legit: 2 }), proof('mine', 'alice', { proof_cap: 1 }), dare(),
  ] });
  const tree = await renderScreen(screen);
  try {
    // Your own votes are fetched once, for the proofs on screen.
    assert.deepEqual(calls.voteFetches, [['alice', ['theirs', 'mine']]]);
    // Two buttons, on bob's proof only (none on your own proof).
    assert.equal(voteButtons(tree).length, 2);
    const chosen = voteButton(tree, 'You said legit. Tap to take your vote back')[0];
    assert.equal(chosen.props.accessibilityState.selected, true);
    assert.equal(voteButton(tree, 'Vote cap')[0].props.accessibilityState.selected, false);
    assert.equal(voteButton(tree, 'Vote legit').length, 0);
    // The poster still sees the totals on their own proof.
    assert.ok(texts(tree).includes('🔥 0 · 🧢 1'));
  } finally { await unmount(tree); }
});

test('no Legit or Cap buttons on proofs posted before you joined the group, only on newer ones', async () => {
  const { screen, calls } = fixture({ members: ['alice', 'bob', 'carol'], joinedAt: async () => '2026-11-04T12:00:00Z', messages: [
    proof('before', 'bob', { created_at: '2026-11-04T11:59:59.999Z', proof_legit: 1 }),
    proof('same', 'carol', { created_at: '2026-11-04T12:00:00Z' }),
    proof('after', 'carol', { created_at: '2026-11-04T12:30:00Z' }),
    dare(),
  ] });
  const tree = await renderScreen(screen);
  try {
    assert.deepEqual(calls.joinFetches, [['squad', 'alice']]);
    // Buttons on the proof posted the moment you joined and on the newer one; none on the older one.
    assert.equal(voteButtons(tree).length, 4);
    const shown = texts(tree);
    assert.equal(shown.filter(text => text === "You joined after this was posted, so you can't vote on it").length, 1);
    // The older proof's totals still show, and its label doesn't ask you to vote.
    assert.ok(shown.includes('🔥 1 · 🧢 0'));
    assert.equal(shown.filter(text => text === '⏳ Legit or cap? Vote!').length, 2);
    assert.ok(shown.includes('✅ Legit – it counts'), 'the older proof still shows what the group decided');
    assert.ok(!shown.includes('⏳ Waiting for votes'));
  } finally { await unmount(tree); }
});

test('a proof from before you joined that has no votes yet says it is waiting for votes, not "Vote!"', async () => {
  const { screen } = fixture({ joinedAt: async () => '2026-11-05T00:00:00Z', messages: [proof('old', 'bob'), dare()] });
  const tree = await renderScreen(screen);
  try {
    const shown = texts(tree);
    assert.equal(voteButtons(tree).length, 0);
    assert.ok(shown.includes('⏳ Waiting for votes'), JSON.stringify(shown));
    assert.ok(!shown.includes('⏳ Legit or cap? Vote!'));
    assert.ok(shown.includes("You joined after this was posted, so you can't vote on it"));
  } finally { await unmount(tree); }
});

test('removed and added back while the chat stays open: the join time is read again, so the buttons go', async () => {
  // alice had joined before bob's proof. While her chat is open she is removed and added back (a later join).
  let joined = '2026-11-01T00:00:00Z';
  const { screen, calls } = fixture({ joinedAt: async () => joined, messages: [proof('p1', 'bob'), dare()] });
  const tree = await renderScreen(screen);
  try {
    assert.equal(voteButtons(tree).length, 2);
    joined = '2026-11-05T09:00:00Z';
    // The next live change reloads the chat, and with it the join time.
    await act(async () => { calls.onChange({ event: 'INSERT', message: { id: 'new' } }); await new Promise(r => setTimeout(r, 0)); });
    assert.equal(calls.joinFetches.length, 2);
    assert.equal(voteButtons(tree).length, 0);
    assert.ok(texts(tree).includes("You joined after this was posted, so you can't vote on it"));
    assert.ok(texts(tree).includes('⏳ Waiting for votes'));
  } finally { await unmount(tree); }
});

test('a refused vote reads the join time again, so buttons that can never work go away', async () => {
  let joined = '2026-11-01T00:00:00Z';
  const { screen, calls } = fixture({ joinedAt: async () => joined, messages: [proof('p1', 'bob'), dare()],
    vote: () => { joined = '2026-11-05T09:00:00Z'; throw Object.assign(new Error('Only people who were in the group when this proof was posted can vote'), { code: 'P0001' }); } });
  const tree = await renderScreen(screen);
  try {
    await act(async () => { await voteButton(tree, 'Vote legit')[0].props.onPress(); await new Promise(r => setTimeout(r, 0)); });
    assert.match(calls.toasts.at(-1), /^Vote not saved – /);
    assert.equal(calls.joinFetches.length, 2);
    assert.equal(voteButtons(tree).length, 0);
    assert.ok(texts(tree).includes("You joined after this was posted, so you can't vote on it"));
  } finally { await unmount(tree); }
});

test('an older join-time answer that arrives after a newer one is dropped', async () => {
  const answers = [];
  const { screen, calls } = fixture({ joinedAt: () => new Promise(resolve => answers.push(resolve)), messages: [proof('p1', 'bob'), dare()] });
  const tree = await renderScreen(screen);
  try {
    await act(async () => { calls.onChange({ event: 'INSERT', message: { id: 'new' } }); await new Promise(r => setTimeout(r, 0)); });
    assert.equal(answers.length, 2);
    // The newer answer (you joined after the proof) comes first; the older one (before it) comes late.
    await act(async () => { answers[1]('2026-11-05T09:00:00Z'); await new Promise(r => setTimeout(r, 0)); });
    await act(async () => { answers[0]('2026-11-01T00:00:00Z'); await new Promise(r => setTimeout(r, 0)); });
    assert.equal(voteButtons(tree).length, 0);
  } finally { await unmount(tree); }
});

test('if your join time can\'t be loaded, the buttons still show and the server decides', async () => {
  const { screen, calls } = fixture({ joinedAt: async () => { throw new Error('offline'); }, messages: [proof('p1', 'bob'), dare()],
    vote: () => { throw Object.assign(new Error('Only people who were in the group when this proof was posted can vote'), { code: 'P0001' }); } });
  const tree = await renderScreen(screen);
  try {
    assert.equal(voteButtons(tree).length, 2);
    await act(() => voteButton(tree, 'Vote legit')[0].props.onPress());
    assert.equal(calls.votes.length, 1);
    assert.match(calls.toasts.at(-1), /^Vote not saved – /);
    assert.equal(voteButton(tree, 'Vote legit').length, 1, 'nothing is highlighted after a refused vote');
  } finally { await unmount(tree); }
});

test('tapping your vote again takes it back, tapping the other one changes it, with a toast each time', async () => {
  let server = { legit: 2, cap: 0, mine: true };
  const { screen, calls } = fixture({ myVotes: new Map([['p1', true]]), messages: [proof('p1', 'bob', { proof_legit: 2 }), dare()],
    vote: (_me, _id, legit) => { server = { legit: legit === true ? 2 : 1, cap: legit === false ? 1 : 0, mine: legit }; return server; } });
  const tree = await renderScreen(screen);
  try {
    await act(() => voteButton(tree, 'You said legit. Tap to take your vote back')[0].props.onPress());
    assert.deepEqual(calls.votes[0], ['alice', 'p1', null]);
    assert.equal(calls.toasts.at(-1), 'Vote taken back');
    assert.ok(texts(tree).includes('🔥 1 · 🧢 0'));
    assert.equal(voteButton(tree, 'Vote legit').length, 1, 'nothing is highlighted after taking the vote back');
    await act(() => voteButton(tree, 'Vote cap')[0].props.onPress());
    assert.deepEqual(calls.votes[1], ['alice', 'p1', false]);
    assert.equal(calls.toasts.at(-1), 'You called cap 🧢');
    assert.equal(voteButton(tree, 'You said cap. Tap to take your vote back').length, 1);
    assert.ok(texts(tree).includes('🔥 1 · 🧢 1'));
    await act(() => voteButton(tree, 'Vote legit')[0].props.onPress());
    assert.deepEqual(calls.votes[2], ['alice', 'p1', true]);
    assert.equal(calls.toasts.at(-1), 'You said legit 🔥');
  } finally { await unmount(tree); }
});

test('a second tap while a vote is being sent does nothing', async () => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const { screen, calls } = fixture({ messages: [proof('p1', 'bob'), dare()], vote: () => pending });
  const tree = await renderScreen(screen);
  try {
    const legit = voteButton(tree, 'Vote legit')[0].props.onPress;
    await act(async () => { legit(); legit(); await Promise.resolve(); });
    assert.equal(voteButton(tree, 'Vote cap')[0].props.disabled, true, 'the buttons wait while the vote is sent');
    await act(async () => { voteButton(tree, 'Vote cap')[0].props.onPress(); await Promise.resolve(); });
    assert.equal(calls.votes.length, 1);
    release({ legit: 1, cap: 0, mine: true });
    await act(() => pending);
    assert.equal(voteButton(tree, 'Vote cap')[0].props.disabled, false);
  } finally { release({ legit: 1, cap: 0, mine: true }); await unmount(tree); }
});

test('a vote the server refuses shows a toast (an alert would not show on the web) and changes nothing', async () => {
  const { screen, calls } = fixture({ messages: [proof('p1', 'bob', { proof_legit: 1 }), dare()], vote: async () => { throw new Error('Only people in this group can vote'); } });
  const tree = await renderScreen(screen);
  try {
    await act(() => voteButton(tree, 'Vote cap')[0].props.onPress());
    assert.equal(calls.toasts.at(-1), 'Vote not saved – Only people in this group can vote');
    assert.equal(screen.calls.alerts.length, 0);
    assert.ok(texts(tree).includes('🔥 1 · 🧢 0'));
    assert.equal(voteButton(tree, 'Vote cap').length, 1, 'no vote is highlighted');
    assert.equal(voteButton(tree, 'Vote cap')[0].props.disabled, false, 'you can try again');
  } finally { await unmount(tree); }
});

test('the dare card counts only proofs that count, and "Do it" comes back while none of yours counts', async () => {
  const members = ['alice', 'bob', 'carol'];
  const card = tree => texts(tree).find(text => /did it|Nobody has done it|Everyone did it/.test(text));
  const doIt = tree => tree.root.findAllByType('Pressable').filter(node => node.props.accessibilityLabel === 'Do it and post proof');
  const render = async list => { const { screen } = fixture({ members, messages: [...list, dare()] }); return renderScreen(screen); };
  // bob's proof counts, carol's was called cap, yours is waiting.
  let tree = await render([proof('a', 'alice'), proof('b', 'bob', { proof_legit: 2 }), proof('c', 'carol', { proof_cap: 2 })]);
  try {
    assert.equal(card(tree), '1 of 3 did it: bob');
    assert.equal(doIt(tree).length, 1);
    assert.ok(texts(tree).includes('⏳ Your proof is waiting for votes'));
    assert.ok(!texts(tree).includes('✅ You did it'));
  } finally { await unmount(tree); }
  // Your newest proof was called cap (an older one is a tie): post new proof.
  tree = await render([proof('a2', 'alice', { proof_cap: 1 }), proof('a1', 'alice', { proof_legit: 1, proof_cap: 1 })]);
  try {
    assert.equal(card(tree), 'Nobody has done it yet');
    assert.equal(doIt(tree).length, 1);
    assert.ok(texts(tree).includes('🧢 The group said cap – post new proof?'));
  } finally { await unmount(tree); }
  // One of your proofs counts: done, even if a newer one was called cap.
  tree = await render([proof('a2', 'alice', { proof_cap: 1 }), proof('a1', 'alice', { proof_legit: 1 }), proof('b', 'bob', { proof_legacy: true })]);
  try {
    assert.equal(card(tree), '2 of 3 did it: you, bob');
    assert.equal(doIt(tree).length, 0);
    assert.ok(texts(tree).includes('✅ You did it'));
  } finally { await unmount(tree); }
  // Everyone's proof counts.
  tree = await render([proof('a', 'alice', { proof_legit: 1 }), proof('b', 'bob', { proof_legit: 2, proof_cap: 1 }), proof('c', 'carol', { proof_legit: 1 })]);
  try {
    assert.equal(card(tree), '🔥 Everyone did it!');
  } finally { await unmount(tree); }
  // A tie for everyone: nobody has done it.
  tree = await render([proof('a', 'alice', { proof_legit: 1, proof_cap: 1 }), proof('b', 'bob', { proof_legit: 1, proof_cap: 1 })]);
  try {
    assert.equal(card(tree), 'Nobody has done it yet');
    assert.ok(texts(tree).includes("⚖️ Your proof is a tie so far – it doesn't count yet"));
  } finally { await unmount(tree); }
});

test('a live vote from someone else changes only the totals, without loading the whole chat again', async () => {
  const { screen, calls } = fixture({ members: ['alice', 'bob', 'carol'], messages: [proof('p1', 'bob'), dare()] });
  const tree = await renderScreen(screen);
  try {
    const loadsBefore = calls.loads;
    await act(() => calls.onChange({ event: 'UPDATE', message: { id: 'p1', proof_legit: 2, proof_cap: 1 } }));
    assert.equal(calls.loads, loadsBefore);
    assert.ok(texts(tree).includes('🔥 2 · 🧢 1'));
    assert.ok(texts(tree).includes('✅ Legit – it counts'));
    assert.equal(texts(tree).find(text => text.includes('did it')), '1 of 3 did it: bob');
    // A new message still loads the chat.
    await act(() => calls.onChange({ event: 'INSERT', message: { id: 'new' } }));
    assert.equal(calls.loads, loadsBefore + 1);
  } finally { await unmount(tree); }
});

test('a proof without vote totals (a server without votes yet) counts at once and has no vote buttons; one with totals has them', async () => {
  const old = message({ id: 'p1', sender_id: 'bob', kind: 'proof', body: null, dare_id: 'dare1', media_path: 'bob/group/p1.jpg', media_type: 'photo' });
  const { screen } = fixture({ members: ['alice', 'bob', 'carol'], messages: [proof('p2', 'carol'), old, dare()] });
  const tree = await renderScreen(screen);
  try {
    assert.ok(texts(tree).includes('✅ Did the dare'));
    assert.ok(texts(tree).includes('⏳ Legit or cap? Vote!'));
    // Two buttons: on carol's proof only.
    assert.equal(voteButtons(tree).length, 2);
    assert.equal(texts(tree).find(text => text.includes('did it')), '1 of 3 did it: bob');
  } finally { await unmount(tree); }
});

test('the person who sent the dare gets Legit and Cap on the others\' proofs, but not on their own proof', async () => {
  const { screen, calls } = fixture({ members: ['alice', 'bob', 'carol'], messages: [proof('bobs', 'bob'), proof('alices', 'alice'), dare({ sender_id: 'alice' })] });
  const tree = await renderScreen(screen);
  try {
    assert.equal(voteButtons(tree).length, 2);
    await act(() => voteButton(tree, 'Vote legit')[0].props.onPress());
    assert.deepEqual(calls.votes, [['alice', 'bobs', true]]);
    assert.ok(texts(tree).includes('⏳ Waiting for votes'));
  } finally { await unmount(tree); }
});

test('an old proof counts until someone votes, and the others can still vote on it', async () => {
  const { screen, calls } = fixture({ members: ['alice', 'bob', 'carol'], messages: [proof('old', 'bob', { proof_legacy: true }), dare()],
    vote: (_me, _id, legit) => (legit === null ? { legit: 0, cap: 0, mine: null, legacy: false } : { legit: 0, cap: 1, mine: false, legacy: false }) });
  const tree = await renderScreen(screen);
  try {
    assert.ok(texts(tree).includes('✅ Did the dare'));
    assert.equal(texts(tree).find(text => text.includes('did it')), '1 of 3 did it: bob');
    await act(() => voteButton(tree, 'Vote cap')[0].props.onPress());
    assert.deepEqual(calls.votes, [['alice', 'old', false]]);
    assert.ok(texts(tree).includes("🧢 Cap – doesn't count"));
    assert.ok(texts(tree).includes('Nobody has done it yet'));
    // Taking the vote back: once anyone has voted, it is no longer an old proof, so it waits for votes.
    await act(() => voteButton(tree, 'You said cap. Tap to take your vote back')[0].props.onPress());
    assert.ok(texts(tree).includes('⏳ Legit or cap? Vote!'));
    assert.ok(!texts(tree).includes('✅ Did the dare'));
    assert.ok(texts(tree).includes('Nobody has done it yet'));
  } finally { await unmount(tree); }
});

test('an older "your votes" answer that arrives after you voted does not undo your vote', async () => {
  const answers = [];
  const { screen, calls } = fixture({ messages: [proof('p1', 'bob'), dare()], fetchVotes: () => new Promise(resolve => answers.push(resolve)) });
  const tree = await renderScreen(screen);
  try {
    await act(async () => { answers[0](new Map()); });
    // A new message arrives: the chat loads again, and that "your votes" answer is still on its way.
    await act(async () => { calls.onChange({ event: 'INSERT', message: { id: 'new' } }); await new Promise(r => setTimeout(r, 0)); });
    assert.equal(answers.length, 2);
    await act(() => voteButton(tree, 'Vote legit')[0].props.onPress());
    assert.equal(voteButton(tree, 'You said legit. Tap to take your vote back').length, 1);
    await act(async () => { answers[1](new Map()); });
    assert.equal(voteButton(tree, 'You said legit. Tap to take your vote back').length, 1);
  } finally { answers.forEach(resolve => resolve(new Map())); await unmount(tree); }
});

test('an older "your votes" answer cannot replace a newer one', async () => {
  const answers = [];
  const { screen, calls } = fixture({ messages: [proof('p1', 'bob'), dare()], fetchVotes: () => new Promise(resolve => answers.push(resolve)) });
  const tree = await renderScreen(screen);
  try {
    await act(async () => { calls.onChange({ event: 'INSERT', message: { id: 'new' } }); await new Promise(r => setTimeout(r, 0)); });
    assert.equal(answers.length, 2);
    await act(async () => { answers[1](new Map([['p1', true]])); });
    await act(async () => { answers[0](new Map()); });
    assert.equal(voteButton(tree, 'You said legit. Tap to take your vote back').length, 1);
  } finally { answers.forEach(resolve => resolve(new Map())); await unmount(tree); }
});

test('if your votes can\'t be loaded, the screen keeps the ones it shows', async () => {
  let fail = false;
  const { screen, calls } = fixture({ messages: [proof('p1', 'bob'), dare()], myVotes: new Map([['p1', true]]),
    fetchVotes: async () => { if (fail) throw new Error('Network request failed'); return new Map([['p1', true]]); } });
  const tree = await renderScreen(screen);
  try {
    assert.equal(voteButton(tree, 'You said legit. Tap to take your vote back').length, 1);
    fail = true;
    await act(async () => { calls.onChange({ event: 'INSERT', message: { id: 'new' } }); await new Promise(r => setTimeout(r, 0)); });
    assert.equal(calls.voteFetches.length, 2);
    assert.equal(voteButton(tree, 'You said legit. Tap to take your vote back').length, 1);
  } finally { await unmount(tree); }
});

test('a reply to a proof and a pinned proof say "📸 Dare proof", never that the dare is done', async () => {
  const { screen } = fixture({ pinned: 'p1', messages: [message({ id: 'r1', sender_id: 'carol', body: 'no way', reply_to: 'p1' }), proof('p1', 'bob'), dare()] });
  const tree = await renderScreen(screen);
  try {
    assert.equal(tree.root.findByType('ReplyQuote').props.text, '📸 Dare proof');
    assert.ok(texts(tree).some(text => text.endsWith('📸 Dare proof')), JSON.stringify(texts(tree)));
    assert.ok(!texts(tree).some(text => text.includes('Did the dare')));
  } finally { await unmount(tree); }
});

test('a vote answer that arrives after a newer live update does not put old totals back', async () => {
  let release;
  const { screen, calls } = fixture({ members: ['alice', 'bob', 'carol', 'dave'], messages: [proof('p1', 'bob'), dare()], vote: () => new Promise(resolve => { release = resolve; }) });
  const tree = await renderScreen(screen);
  try {
    await act(async () => { voteButton(tree, 'Vote legit')[0].props.onPress(); await Promise.resolve(); });
    // Your vote, then dave's, arrive live before the answer to your vote.
    await act(() => calls.onChange({ event: 'UPDATE', message: { id: 'p1', proof_legit: 1, proof_cap: 0 } }));
    await act(() => calls.onChange({ event: 'UPDATE', message: { id: 'p1', proof_legit: 1, proof_cap: 1 } }));
    await act(async () => { release({ legit: 1, cap: 0, mine: true }); });
    assert.ok(texts(tree).includes('🔥 1 · 🧢 1'));
    assert.ok(texts(tree).includes('⚖️ Tie – not decided'));
    assert.equal(voteButton(tree, 'You said legit. Tap to take your vote back').length, 1);
    assert.equal(texts(tree).find(text => /did it|Nobody has done it/.test(text)), 'Nobody has done it yet');
  } finally { release?.({ legit: 1, cap: 0, mine: true }); await unmount(tree); }
});

test('a chat reload that set off before a live vote update does not put the old totals back', async () => {
  let release;
  const first = [proof('p1', 'bob'), dare()];
  const { screen, calls } = fixture({ members: ['alice', 'bob', 'carol'],
    fetchMessages: n => (n === 1 ? first : new Promise(resolve => { release = resolve; })) });
  const tree = await renderScreen(screen);
  try {
    // A new message arrives (the chat loads again), then a live vote before that load comes back.
    await act(async () => { calls.onChange({ event: 'INSERT', message: { id: 'new' } }); await Promise.resolve(); });
    await act(() => calls.onChange({ event: 'UPDATE', message: { id: 'p1', proof_legit: 2, proof_cap: 1 } }));
    await act(async () => { release([message({ id: 'new', sender_id: 'carol', body: 'look at this' }), ...first]); });
    assert.ok(texts(tree).includes('look at this'));
    assert.ok(texts(tree).includes('🔥 2 · 🧢 1'));
    assert.ok(texts(tree).includes('✅ Legit – it counts'));
  } finally { release?.(first); await unmount(tree); }
});

test('a chat reload brings in vote totals that changed while nothing was shown live', async () => {
  let list = [proof('p1', 'bob'), dare()];
  const { screen, calls } = fixture({ members: ['alice', 'bob', 'carol'], fetchMessages: () => list });
  const tree = await renderScreen(screen);
  try {
    list = [message({ id: 'new', sender_id: 'carol', body: 'hi' }), proof('p1', 'bob', { proof_cap: 2 }), dare()];
    await act(async () => { calls.onChange({ event: 'INSERT', message: { id: 'new' } }); await new Promise(r => setTimeout(r, 0)); });
    assert.ok(texts(tree).includes('🔥 0 · 🧢 2'));
    assert.ok(texts(tree).includes("🧢 Cap – doesn't count"));
  } finally { await unmount(tree); }
});

test('a chat reload that set off before your vote was answered does not put the old totals back', async () => {
  let release;
  const first = [proof('p1', 'bob'), dare()];
  const saved = new Map();   // your votes as the server has them
  const { screen, calls } = fixture({ members: ['alice', 'bob', 'carol'],
    fetchMessages: n => (n === 1 ? first : new Promise(resolve => { release = resolve; })),
    fetchVotes: async () => new Map(saved),
    vote: (_me, id, legit) => { saved.set(id, legit); return { legit: 1, cap: 0, mine: legit }; } });
  const tree = await renderScreen(screen);
  try {
    await act(async () => { calls.onChange({ event: 'INSERT', message: { id: 'new' } }); await Promise.resolve(); });
    await act(() => voteButton(tree, 'Vote legit')[0].props.onPress());
    await act(async () => { release([message({ id: 'new', sender_id: 'carol', body: 'look at this' }), ...first]); });
    assert.ok(texts(tree).includes('look at this'));
    assert.ok(texts(tree).includes('🔥 1 · 🧢 0'));
    assert.equal(voteButton(tree, 'You said legit. Tap to take your vote back').length, 1);
  } finally { release?.(first); await unmount(tree); }
});

// 🏷️ Stickers in group chats: free ones send, Peekaboo+ ones only with Peekaboo+.
for (const [plus, id, sends] of [[false, 'caught', true], [false, 'plus-bff', false], [true, 'plus-bff', true]]) {
  test(`group sticker ${id} ${plus ? 'with' : 'without'} Peekaboo+: ${sends ? 'sent' : 'not sent, Peekaboo+ opens'}`, async () => {
    const { screen, calls } = fixture({ plus });
    const tree = await renderScreen(screen);
    await act(async () => tree.root.findAllByType('IconButton').find(node => node.props.label === 'Send a sticker').props.onPress());
    await act(async () => tree.root.findByType('StickerPicker').props.onPickSpecial(id));
    assert.deepEqual(plain(calls.stickers.map(args => args.slice(0, 2))), sends ? [['squad', id]] : []);
    assert.deepEqual(calls.pushed, sends ? [] : ['/plus']);
    if (sends) assert.deepEqual(tree.root.findAllByType('ChatSticker').map(node => node.props.id), [id]);
    await unmount(tree);
  });
}

// ---------------------------------------------------------------------------
// 🕵️ Guess Who in a group chat: a photo with no name on it; the group guesses who sent it. It is not a message,
// so the chat never shows a sender, avatar, reply, pin or reaction for it.
// ---------------------------------------------------------------------------
const { guessPost, guessPeople, loadGuessCard } = require('./group-guess-helpers.cjs');
const feed = (...posts) => ({ posts, people: guessPeople() });
const guessCards = tree => tree.root.findAllByType('GroupGuessCard');
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
// (The screen runs in its own sandbox, so compare plain copies of its arrays.)
const plain = value => JSON.parse(JSON.stringify(value));
const keysOf = tree => { const list = tree.root.findByType('FlatList'); return plain(list.props.data.map(list.props.keyExtractor)); };

test('group Guess Whos sit between the messages by time, with their own keys, and end a run of messages', async () => {
  // The Guess Who has the same id as a message on purpose: their keys must still differ.
  const { screen } = fixture({
    messages: [message({ id: 'm3', body: 'later', created_at: '2026-11-04T13:00:00Z' }), message({ id: 'm1', body: 'earlier', created_at: '2026-11-04T12:00:00Z' })],
    guesses: feed(guessPost({ id: 'm1', created_at: '2026-11-04T12:30:00Z' })),
  });
  const tree = await renderScreen(screen);
  try {
    assert.deepEqual(keysOf(tree), ['m3', 'guess:m1', 'm1']);
    // bob's two messages are split by the Guess Who, so his name shows above both of them.
    assert.equal(texts(tree).filter(text => text === 'bob').length, 2);
    assert.equal(guessCards(tree).length, 1);
  } finally { await unmount(tree); }
});

test('without a Guess Who in between, a run of messages shows the name once (the run rule is unchanged)', async () => {
  const { screen } = fixture({
    messages: [message({ id: 'm3', body: 'later', created_at: '2026-11-04T13:00:00Z' }), message({ id: 'm1', body: 'earlier', created_at: '2026-11-04T12:00:00Z' })],
    guesses: feed(),
  });
  const tree = await renderScreen(screen);
  try {
    assert.equal(texts(tree).filter(text => text === 'bob').length, 1);
  } finally { await unmount(tree); }
});

test('a group Guess Who card is given no sender: no name, no avatar, no profile, never on your side', async () => {
  const { screen } = fixture({ members: ['alice', 'bob', 'carol', 'dave'], guesses: feed(guessPost()) });
  const tree = await renderScreen(screen);
  try {
    const [card] = guessCards(tree);
    const props = Object.keys(card.props).filter(key => key !== 'children').sort();
    assert.deepEqual(props, ['animate', 'busy', 'mediaUrl', 'now', 'onGuess', 'onMenu', 'onOpen', 'overlayUrl', 'people', 'post', 'posterUrl']);
    assert.equal(card.props.post.poster, null);
    // The card is not inside a message row, so no avatar or name is drawn next to it.
    let parent = card.parent;
    while (parent) { assert.notEqual(parent.type, 'StoryAvatar'); parent = parent.parent; }
    assert.equal(tree.root.findAllByType('StoryAvatar').length, 1, 'only bob\'s text message has an avatar');
    // Its photo link comes from the shared Guess Who folder.
    assert.equal(card.props.mediaUrl, 'file:///qa/mystery/g1.jpg');
  } finally { await unmount(tree); }
});

test('with the real card, nothing in the chat names who sent a Guess Who before you guess', async () => {
  // bob sent it. His profile is loaded (he is one of the people to pick from), but nothing points at him.
  const { screen } = fixture({ messages: [], members: ['alice', 'bob', 'carol', 'dave'], guesses: feed(guessPost()), card: loadGuessCard() });
  const tree = await renderScreen(screen);
  try {
    const shown = texts(tree);
    assert.ok(shown.includes('🕵️ Who sent this?'));
    for (const name of ['BOB', 'CAROL', 'DAVE']) assert.equal(shown.filter(text => text === name).length, 1, `${name} is only a choice`);
    assert.ok(!shown.some(text => /It was|Your Guess Who|guessed ·/.test(text)));
    assert.deepEqual(tree.root.findAllByType('Avatar').map(node => node.props.name), ['BOB', 'CAROL', 'DAVE']);
    assert.equal(tree.root.findAllByType('EmptyState').length, 0, 'a chat with only a Guess Who is not empty');
  } finally { await unmount(tree); }
});

test('guessing calls guessMystery with your pick, shows only you who it was, and loads the counts', async () => {
  let answer = feed(guessPost());
  const { screen, calls } = fixture({ messages: [], members: ['alice', 'bob', 'carol', 'dave'], card: loadGuessCard(),
    fetchGuesses: () => answer, guessAnswer: async () => 'bob' });
  const tree = await renderScreen(screen);
  try {
    const before = calls.guessFetches.length;
    answer = feed(guessPost({ my_guess: 'carol', poster: 'bob', guess_count: 2, right_count: 1 }));
    const carol = tree.root.findAllByType('Bouncy').find(node => node.props.accessibilityLabel === 'Guess CAROL');
    await act(async () => { await carol.props.onPress(); await flush(); });
    assert.deepEqual(calls.guessed, [['g1', 'carol']]);
    const shown = texts(tree);
    assert.ok(shown.includes('Nope! It was BOB 🙈'), JSON.stringify(shown));
    assert.ok(shown.includes('You guessed CAROL'));
    assert.ok(shown.includes('👀 2 of 3 guessed · 1 got it'));
    assert.equal(calls.guessFetches.length, before + 1, 'the Guess Whos are loaded again for the counts');
    assert.equal(tree.root.findAllByType('Bouncy').length, 0, 'one try only');
  } finally { await unmount(tree); }
});

test('a refused guess says why and keeps the choices', async () => {
  const { screen, calls } = fixture({ messages: [], card: loadGuessCard(), guesses: feed(guessPost()),
    guessAnswer: async () => { throw new Error('Pick someone from the group'); } });
  const tree = await renderScreen(screen);
  try {
    await act(() => tree.root.findAllByType('Bouncy')[0].props.onPress());
    assert.equal(calls.guessed.length, 1);
    assert.deepEqual(screen.calls.alerts.at(-1), ['Could not guess', 'Pick someone from the group']);
    assert.equal(tree.root.findAllByType('Bouncy').length, 3);
  } finally { await unmount(tree); }
});

test('the Guess Who menu: before guessing only Report; after guessing Report and Block; yours only Delete', async () => {
  const { screen, calls } = fixture({ messages: [], guesses: feed(
    guessPost({ id: 'open' }),
    guessPost({ id: 'done', my_guess: 'carol', poster: 'bob', guess_count: 1, right_count: 0 }),
    guessPost({ id: 'yours', mine: true, options: null, poster: 'alice', guess_count: 0, right_count: 0 }),
  ) });
  const tree = await renderScreen(screen);
  try {
    const card = id => guessCards(tree).find(node => node.props.post.id === id);
    const labels = () => plain(calls.options.at(-1).options.map(option => option.label));
    await act(() => card('open').props.onMenu());
    assert.deepEqual(labels(), ['Report']);
    await act(() => card('done').props.onMenu());
    assert.deepEqual(labels(), ['Report', 'Block whoever posted this']);
    await act(() => card('yours').props.onMenu());
    assert.deepEqual(labels(), ['Delete']);
    // Never the message menu (reply, pin, reactions, see profile).
    assert.equal(tree.root.findByType('MessageActions').props.visible, false);
  } finally { await unmount(tree); }
});

test('reporting a group Guess Who is anonymous: it uses reportMystery, never a report about a person', async () => {
  const { screen, calls } = fixture({ messages: [], guesses: feed(guessPost()) });
  const tree = await renderScreen(screen);
  try {
    await act(() => guessCards(tree)[0].props.onMenu());
    await act(() => calls.options.at(-1).options.find(option => option.label === 'Report').onPress());
    // The reasons open once the first menu has closed.
    await act(() => screen.calls.timers.at(-1)());
    assert.match(calls.options.at(-1).message, /won't know it was you/);
    await act(() => calls.options.at(-1).options.find(option => option.label === 'Spam 🗑️').onPress());
    assert.deepEqual(calls.mysteryReports, [['g1', 'spam']]);
    assert.deepEqual(calls.reports, [], 'no report naming a person');
  } finally { await unmount(tree); }
});

test('after guessing you can block whoever posted it; the card goes and the chat reloads', async () => {
  let answer = feed(guessPost({ my_guess: 'bob', poster: 'bob', guess_count: 1, right_count: 1 }));
  const { screen, calls } = fixture({ messages: [], fetchGuesses: () => answer });
  const tree = await renderScreen(screen);
  try {
    const loads = calls.loads;
    await act(() => guessCards(tree)[0].props.onMenu());
    await act(() => calls.options.at(-1).options.find(option => option.label === 'Block whoever posted this').onPress());
    const [title, warning, buttons] = screen.calls.alerts.at(-1);
    assert.equal(title, 'Block whoever posted this?');
    assert.match(warning, /Blocked accounts list/);
    // Once you've blocked them the server doesn't show it to you any more.
    answer = feed();
    await act(async () => { await buttons.find(button => button.text === 'Block').onPress(); await flush(); });
    assert.deepEqual(calls.blocked, ['g1']);
    assert.equal(guessCards(tree).length, 0);
    assert.equal(calls.loads, loads + 1);
  } finally { await unmount(tree); }
});

test('your own group Guess Who can be deleted for everyone', async () => {
  const { screen, calls } = fixture({ messages: [], guesses: feed(guessPost({ mine: true, options: null, poster: 'alice', guess_count: 2, right_count: 1 })) });
  const tree = await renderScreen(screen);
  try {
    await act(() => guessCards(tree)[0].props.onMenu());
    await act(() => calls.options.at(-1).options.find(option => option.label === 'Delete').onPress());
    const [title, warning, buttons] = screen.calls.alerts.at(-1);
    assert.equal(title, 'Delete this Guess Who?');
    assert.equal(warning, 'It will be gone for everyone.');
    await act(() => buttons.find(button => button.text === 'Delete').onPress());
    assert.deepEqual(calls.deletedGuesses, ['g1']);
    assert.equal(guessCards(tree).length, 0);
    assert.deepEqual(calls.toasts.at(-1), 'Deleted 🗑️');
  } finally { await unmount(tree); }
});

test('a server without group Guess Who (fetch gives null): the chat works exactly as before', async () => {
  const { screen, calls } = fixture({ messages: [], guesses: null });
  const tree = await renderScreen(screen);
  try {
    assert.equal(calls.guessFetches.length, 1);
    assert.equal(guessCards(tree).length, 0);
    assert.equal(tree.root.findByType('EmptyState').props.title, 'Say hi to the group!');
  } finally { await unmount(tree); }
  const withMessages = fixture({ guesses: null });
  const tree2 = await renderScreen(withMessages.screen);
  try {
    assert.deepEqual(keysOf(tree2), ['message1']);
    assert.ok(texts(tree2).includes('Hello group 👋'));
  } finally { await unmount(tree2); }
});

test('a Guess Who ping or the 15-second check loads only the Guess Whos: never the chat, never "read"', async () => {
  const { screen, calls } = fixture({ guesses: feed() });
  const tree = await renderScreen(screen);
  try {
    assert.equal(calls.guessListeners.length, 1);
    assert.equal(calls.guessListeners[0].group, 'squad');
    const loads = calls.loads, reads = calls.reads, fetches = calls.guessFetches.length;
    assert.ok(reads >= 1, 'opening the chat marks it read');
    await act(async () => { calls.guessListeners[0].onChange(); await flush(); });
    assert.equal(calls.guessFetches.length, fetches + 1);
    const [poll] = screen.calls.intervals.values();
    await act(async () => { poll(); await flush(); });
    assert.equal(calls.guessFetches.length, fetches + 2);
    assert.equal(calls.loads, loads, 'the messages are not loaded again');
    assert.equal(calls.reads, reads, 'the chat is not marked as read');
  } finally { await unmount(tree); }
});

test('a new Guess Who from the ping shows up; a failed load keeps the ones on screen', async () => {
  let answer = feed();
  const { screen, calls } = fixture({ fetchGuesses: () => { if (answer instanceof Error) throw answer; return answer; } });
  const tree = await renderScreen(screen);
  try {
    assert.equal(guessCards(tree).length, 0);
    answer = feed(guessPost());
    await act(async () => { calls.guessListeners[0].onChange(); await flush(); });
    assert.equal(guessCards(tree).length, 1);
    answer = new Error('Network request failed');
    const warn = console.warn;
    console.warn = () => {};
    try { await act(async () => { calls.guessListeners[0].onChange(); await flush(); }); } finally { console.warn = warn; }
    assert.equal(guessCards(tree).length, 1);
  } finally { await unmount(tree); }
});

test('an older Guess Who answer that arrives after a newer one is dropped', async () => {
  const answers = [];
  const { screen, calls } = fixture({ fetchGuesses: () => new Promise(resolve => answers.push(resolve)) });
  const tree = await renderScreen(screen);
  try {
    await act(async () => { calls.guessListeners[0].onChange(); await flush(); });
    assert.equal(answers.length, 2);
    await act(async () => { answers[1](feed()); await flush(); });
    await act(async () => { answers[0](feed(guessPost({ id: 'deleted' }))); await flush(); });
    assert.equal(guessCards(tree).length, 0);
  } finally { answers.forEach(resolve => resolve(null)); await unmount(tree); }
});

test('a Guess Who that has ended is hidden, and one that ends while the chat is open goes at the next check', async () => {
  const { screen } = fixture({ guesses: feed(
    guessPost({ id: 'over', expires_at: new Date(Date.now() - 1000).toISOString() }),
    guessPost({ id: 'soon', expires_at: new Date(Date.now() + 1500).toISOString() }),
  ) });
  const tree = await renderScreen(screen);
  try {
    assert.deepEqual(plain(guessCards(tree).map(card => card.props.post.id)), ['soon']);
    await new Promise(resolve => setTimeout(resolve, 1600));
    const [poll] = screen.calls.intervals.values();
    await act(async () => { poll(); await flush(); });
    assert.equal(guessCards(tree).length, 0);
  } finally { await unmount(tree); }
});

test('tapping a Guess Who photo opens it full screen', async () => {
  const { screen } = fixture({ guesses: feed(guessPost()) });
  const tree = await renderScreen(screen);
  try {
    await act(() => guessCards(tree)[0].props.onOpen());
    assert.equal(tree.root.findByType('ZoomableImage').props.uri, 'file:///qa/mystery/g1.jpg');
  } finally { await unmount(tree); }
});

test('leaving the chat also stops the Guess Who listener', async () => {
  const { screen, calls } = fixture({ guesses: feed() });
  const tree = await renderScreen(screen);
  await unmount(tree);
  assert.equal(calls.guessStops, 1);
  assert.equal(screen.calls.intervals.size, 0);
});

// ---------------------------------------------------------------------------
// Review fixes: the camera only offers a Guess Who where it can work; a refused guess or an ended Guess Who never
// leaves a dead card; and the answer on the card is always the guess the server saved – never just the name tapped.
// ---------------------------------------------------------------------------
test('the chat camera offers a Guess Who only with 3 or more people and a server that has it (never for a dare proof)', async () => {
  const cameraParams = async options => {
    const { screen, calls } = fixture({ messages: [dare()], ...options });
    const tree = await renderScreen(screen);
    try {
      await act(() => tree.root.findAllByType('IconButton').find(node => node.props.label === 'Send a photo or video').props.onPress());
      await act(() => tree.root.findAllByType('Pressable').find(node => node.props.accessibilityLabel === 'Do it and post proof').props.onPress());
      assert.deepEqual(plain(calls.pushed.map(to => to.pathname)), ['/camera', '/camera']);
      return plain(calls.pushed.map(to => to.params));
    } finally { await unmount(tree); }
  };
  assert.deepEqual(await cameraParams({ members: ['alice', 'bob', 'carol'], guesses: feed() }),
    [{ group: 'squad', groupGuessOk: '1' }, { group: 'squad', groupDare: 'dare1' }]);
  // 2 people: the other person would know who sent it, so the server would refuse it.
  assert.deepEqual(await cameraParams({ members: ['alice', 'bob'], guesses: feed() }),
    [{ group: 'squad' }, { group: 'squad', groupDare: 'dare1' }]);
  // A server without group Guess Who (the list comes back null).
  assert.deepEqual(await cameraParams({ members: ['alice', 'bob', 'carol', 'dave'], guesses: null }),
    [{ group: 'squad' }, { group: 'squad', groupDare: 'dare1' }]);
});

test('a refused guess loads the Guess Whos again at once: one that is gone leaves the chat', async () => {
  let answer = feed(guessPost());
  const { screen, calls } = fixture({ messages: [], card: loadGuessCard(), fetchGuesses: () => answer,
    guessAnswer: async () => { throw new Error('This Guess Who is gone'); } });
  const tree = await renderScreen(screen);
  try {
    const before = calls.guessFetches.length;
    answer = feed();
    await act(async () => { await tree.root.findAllByType('Bouncy')[0].props.onPress(); await flush(); });
    assert.deepEqual(screen.calls.alerts.at(-1), ['Could not guess', 'This Guess Who is gone']);
    assert.equal(calls.guessFetches.length, before + 1, 'loaded again straight away');
    assert.equal(tree.root.findAllByType('Bouncy').length, 0, 'no choices left on a Guess Who that is gone');
    assert.ok(!texts(tree).includes('🕵️ Who sent this?'));
    assert.deepEqual(calls.haptics, [], 'no success or warning buzz for a guess that was not saved');
  } finally { await unmount(tree); }
});

// A Guess Who that ends a moment after the test starts. Long enough for a slow computer to draw the chat first
// (300 ms was too short on busy machines, and the card had already ended before the first check).
const ENDS_SOON_MS = 1500;

test('a Guess Who that ended is hidden at once after a refused guess, even if loading again fails', async () => {
  let answer = feed(guessPost({ expires_at: new Date(Date.now() + ENDS_SOON_MS).toISOString() }));
  const { screen } = fixture({ messages: [], card: loadGuessCard(), fetchGuesses: () => { if (answer instanceof Error) throw answer; return answer; },
    guessAnswer: async () => { throw new Error('This Guess Who is gone'); } });
  const warn = console.warn;
  console.warn = () => {};
  const tree = await renderScreen(screen);
  try {
    assert.equal(tree.root.findAllByType('Bouncy').length, 3);
    await new Promise(resolve => setTimeout(resolve, ENDS_SOON_MS + 100));
    answer = new Error('Network request failed');
    await act(async () => { await tree.root.findAllByType('Bouncy')[0].props.onPress(); await flush(); });
    assert.equal(tree.root.findAllByType('Bouncy').length, 0, 'the ended card is gone, not left with "1m left"');
  } finally { console.warn = warn; await unmount(tree); }
});

test('coming back to the chat hides Guess Whos that ended while you were away, even if loading again fails', async () => {
  let answer = feed(guessPost({ expires_at: new Date(Date.now() + ENDS_SOON_MS).toISOString() }));
  const { screen, calls } = fixture({ card: loadGuessCard(), fetchGuesses: () => { if (answer instanceof Error) throw answer; return answer; } });
  const warn = console.warn;
  console.warn = () => {};
  const tree = await renderScreen(screen);
  try {
    assert.ok(texts(tree).includes('🕵️ Who sent this?'));
    await new Promise(resolve => setTimeout(resolve, ENDS_SOON_MS + 100));
    answer = new Error('Network request failed');
    await act(async () => { calls.refocus(); await flush(); });
    assert.ok(!texts(tree).includes('🕵️ Who sent this?'), 'ended while you were away');
    assert.ok(texts(tree).includes('Hello group 👋'), 'the messages are still there');
  } finally { console.warn = warn; await unmount(tree); }
});

test('the answer shown is the guess the server saved, not the name tapped (e.g. you already guessed on another phone)', async () => {
  // The server keeps your first guess (carol). Tapping BOB now is saved as nothing new, but the server still
  // answers who sent it (bob).
  let answer = feed(guessPost());
  const { screen, calls } = fixture({ messages: [], members: ['alice', 'bob', 'carol', 'dave'], card: loadGuessCard(),
    fetchGuesses: () => answer, guessAnswer: async () => 'bob' });
  const tree = await renderScreen(screen);
  let release;
  try {
    answer = new Promise(resolve => { release = resolve; }).then(() => feed(guessPost({ my_guess: 'carol', poster: 'bob', guess_count: 1, right_count: 0 })));
    const bob = tree.root.findAllByType('Bouncy').find(node => node.props.accessibilityLabel === 'Guess BOB');
    await act(async () => { await Promise.race([bob.props.onPress(), flush()]); await flush(); });
    // While the saved answer is on its way: no answer from the tap, no buzz, and the choices are busy.
    assert.ok(!texts(tree).some(text => /It was/.test(text)), JSON.stringify(texts(tree)));
    assert.deepEqual(calls.haptics, []);
    assert.ok(tree.root.findAllByType('Bouncy').every(node => node.props.disabled), 'busy: the choices wait');
    // A second tap while it's busy sends nothing.
    const carol = tree.root.findAllByType('Bouncy').find(node => node.props.accessibilityLabel === 'Guess CAROL');
    await act(async () => { await carol.props.onPress(); await flush(); });
    assert.equal(calls.guessed.length, 1);
    await act(async () => { release(); await flush(); await flush(); });
    const shown = texts(tree);
    assert.ok(shown.includes('Nope! It was BOB 🙈'), JSON.stringify(shown));
    assert.ok(shown.includes('You guessed CAROL'));
    assert.ok(!shown.includes('You got it! It was BOB 🎯'));
    assert.deepEqual(calls.haptics, ['warning'], 'the buzz matches the saved guess');
  } finally { release?.(); await unmount(tree); }
});

test('a right guess gets the success buzz once the saved answer is back', async () => {
  let answer = feed(guessPost());
  const { screen, calls } = fixture({ messages: [], members: ['alice', 'bob', 'carol', 'dave'], card: loadGuessCard(),
    fetchGuesses: () => answer, guessAnswer: async () => 'bob' });
  const tree = await renderScreen(screen);
  try {
    answer = feed(guessPost({ my_guess: 'bob', poster: 'bob', guess_count: 1, right_count: 1 }));
    const bob = tree.root.findAllByType('Bouncy').find(node => node.props.accessibilityLabel === 'Guess BOB');
    await act(async () => { await bob.props.onPress(); await flush(); });
    assert.ok(texts(tree).includes('You got it! It was BOB 🎯'));
    assert.deepEqual(calls.haptics, ['success']);
  } finally { await unmount(tree); }
});

test('the Guess Who bubble is offered even while the Guess Whos are still loading (only a server that says it has no group Guess Who hides it)', async () => {
  // The list never arrives (slow network): the camera still gets the Guess Who bubble in a group of 3.
  const { screen, calls } = fixture({ messages: [], members: ['alice', 'bob', 'carol'], fetchGuesses: () => new Promise(() => {}) });
  const tree = await renderScreen(screen);
  try {
    await act(() => tree.root.findAllByType('IconButton').find(node => node.props.label === 'Send a photo or video').props.onPress());
    assert.deepEqual(plain(calls.pushed.map(to => to.params)), [{ group: 'squad', groupGuessOk: '1' }]);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// 👀 Group snaps (the owner, 21 Nov): a picture from the group chat's camera is a snap. It shows as a pill to tap –
// never the picture itself (the server only lets you download it for a few minutes after you open it, in the snap
// viewer) – until someone saves it in the chat; then it's a normal photo for everyone.
// ---------------------------------------------------------------------------
const ago = ms => new Date(Date.now() - ms).toISOString();
const snap = (id, sender, changes = {}) => message({ id, sender_id: sender, kind: 'snap', body: null, media_type: 'photo', media_path: `${sender}/snaps/${id}.jpg`, saved_at: null, saved_by: null, created_at: ago(60_000), ...changes });
const opened = (id, user, replayed = false) => ({ message_id: id, user_id: user, opened_at: ago(30_000), replayed_at: replayed ? ago(20_000) : null });
const snapPill = (tree, label) => tree.root.findAllByType('Pressable').find(node => node.props.onLongPress && node.props.accessibilityLabel === label);

test('a new snap from someone is a "New snap · tap to view" pill: no picture, no link, and a tap opens the snap viewer', async () => {
  const { screen, calls } = fixture({ messages: [snap('s1', 'bob')] });
  const tree = await renderScreen(screen);
  try {
    assert.ok(texts(tree).includes('New snap · tap to view'), JSON.stringify(texts(tree)));
    assert.equal(tree.root.findAllByType('ExpoImage').length, 0, 'the picture is never in the chat');
    assert.equal(tree.root.findAllByType('VideoClip').length, 0);
    assert.ok(!calls.mediaPaths.includes('bob/snaps/s1.jpg'), 'no link is asked for (it would be kept for an hour)');
    await act(() => snapPill(tree, 'New snap · tap to view').props.onPress());
    assert.deepEqual(calls.pushed, ['/snap/s1?group=1']);
    assert.deepEqual(calls.opensFetches.at(-1), ['s1'], 'who opened it is loaded');
  } finally { await unmount(tree); }
});

test('after opening: "Tap to replay" (one replay), then "Snap opened" (nothing to tap)', async () => {
  const { screen, calls } = fixture({ messages: [snap('s1', 'bob'), snap('s2', 'bob', { created_at: ago(120_000) })], snapOpens: new Map([['s1', [opened('s1', 'alice')]], ['s2', [opened('s2', 'alice', true)]]]) });
  const tree = await renderScreen(screen);
  try {
    assert.ok(texts(tree).includes('Tap to replay'));
    assert.ok(texts(tree).includes('Snap opened'));
    await act(() => snapPill(tree, 'Tap to replay').props.onPress());
    assert.deepEqual(calls.pushed, ['/snap/s1?group=1']);
    assert.equal(snapPill(tree, 'Snap opened').props.onPress, undefined);
  } finally { await unmount(tree); }
});

test('a snap over a day old that you never opened has expired; one sent before you joined says so', async () => {
  const { screen } = fixture({ messages: [snap('old', 'bob', { created_at: ago(25 * 60 * 60 * 1000) })] });
  const tree = await renderScreen(screen);
  try {
    assert.ok(texts(tree).includes('Snap expired'));
    assert.equal(snapPill(tree, 'Snap expired').props.onPress, undefined);
  } finally { await unmount(tree); }
  // Sent 3 hours ago, but you were added 1 hour ago: you can't open it (the server says no too).
  const late = fixture({ messages: [snap('s3', 'bob', { created_at: ago(3 * 60 * 60 * 1000) })], joinedAt: async () => ago(60 * 60 * 1000) });
  const tree2 = await renderScreen(late.screen);
  try {
    assert.ok(texts(tree2).includes('Sent before you joined'));
    assert.equal(snapPill(tree2, 'Sent before you joined').props.onPress, undefined);
  } finally { await unmount(tree2); }
});

test('your own snap: "You sent a snap · ✓ Delivered", then who opened it, then "everyone"', async () => {
  const mine = snap('m1', 'alice');
  const delivered = fixture({ messages: [mine], members: ['alice', 'bob', 'cara'] });
  const tree = await renderScreen(delivered.screen);
  try {
    assert.ok(texts(tree).includes('You sent a snap'));
    assert.ok(texts(tree).some(text => text.endsWith(' · ✓ Delivered')), JSON.stringify(texts(tree)));
    assert.equal(snapPill(tree, 'You sent a snap').props.onPress, undefined, 'you do not open your own snap again');
  } finally { await unmount(tree); }

  const some = fixture({ messages: [mine], members: ['alice', 'bob', 'cara'], snapOpens: new Map([['m1', [opened('m1', 'bob')]]]) });
  const tree2 = await renderScreen(some.screen);
  try {
    assert.ok(texts(tree2).some(text => text.endsWith(' · 👁 Opened by bob')), JSON.stringify(texts(tree2)));
  } finally { await unmount(tree2); }

  const all = fixture({ messages: [mine], members: ['alice', 'bob', 'cara'], snapOpens: new Map([['m1', [opened('m1', 'bob'), opened('m1', 'cara')]]]) });
  const tree3 = await renderScreen(all.screen);
  try {
    assert.ok(texts(tree3).some(text => text.endsWith(' · 👁 Opened by everyone')), JSON.stringify(texts(tree3)));
  } finally { await unmount(tree3); }
});

test('who opened your snap is checked again every 15 seconds', async () => {
  let opens = new Map();
  const { screen, calls } = fixture({ messages: [snap('m1', 'alice')], snapOpens: () => opens });
  const tree = await renderScreen(screen);
  try {
    const before = calls.opensFetches.length;
    opens = new Map([['m1', [opened('m1', 'bob')]]]);
    await act(async () => { [...screen.calls.intervals.values()].forEach(tick => tick()); await new Promise(r => setTimeout(r, 0)); });
    assert.ok(calls.opensFetches.length > before);
    assert.ok(texts(tree).some(text => text.endsWith(' · 👁 Opened by everyone')), JSON.stringify(texts(tree)));
  } finally { await unmount(tree); }
});

test('a saved snap is a normal photo in the chat for everyone, with who saved it', async () => {
  const { screen, calls } = fixture({ messages: [snap('s1', 'bob', { saved_at: ago(10_000), saved_by: 'bob' })] });
  const tree = await renderScreen(screen);
  try {
    assert.ok(calls.mediaPaths.includes('bob/snaps/s1.jpg'));
    assert.equal(tree.root.findAllByType('ExpoImage').length, 1);
    assert.ok(texts(tree).includes('📌 Saved by bob'), JSON.stringify(texts(tree)));
    const photo = tree.root.findAllByType('Pressable').find(node => node.props.onLongPress && node.props.accessibilityLabel === 'Open photo');
    await act(() => photo.props.onPress());
    // (One tap waits a moment first: a second tap would be a ❤️ instead.)
    await act(() => screen.calls.timers.at(-1)());
    assert.equal(tree.root.findAllByType('ZoomableImage').length, 1, 'opens full screen like any photo');
    assert.deepEqual(calls.pushed, [], 'not through the snap viewer');
  } finally { await unmount(tree); }
});

test('hold a snap you opened → Save in chat 📌 (it becomes a photo); hold one you saved → Unsave; a new one has no Save', async () => {
  const { screen, calls } = fixture({ messages: [snap('s1', 'bob'), snap('s2', 'bob', { created_at: ago(90_000) })], snapOpens: new Map([['s1', [opened('s1', 'alice')]]]) });
  const tree = await renderScreen(screen);
  try {
    const labels = () => [...tree.root.findByType('MessageActions').props.actions.map(action => action.label)];
    await act(() => snapPill(tree, 'Tap to replay').props.onLongPress());
    assert.ok(labels().includes('Save in chat 📌'));
    await act(() => tree.root.findByType('MessageActions').props.actions.find(action => action.label === 'Save in chat 📌').onPress());
    assert.deepEqual(JSON.parse(JSON.stringify(calls.snapSaves)), [['s1', true]]);
    assert.equal(calls.toasts.at(-1), 'Saved in chat 📌 Everyone in the group can open it again');
    assert.ok(texts(tree).includes('📌 Saved by you'), 'it shows as a photo now');
    await act(() => snapPill(tree, 'New snap · tap to view').props.onLongPress());
    assert.ok(!labels().includes('Save in chat 📌'), 'open it before you can save it');
    const photo = tree.root.findAllByType('Pressable').find(node => node.props.onLongPress && node.props.accessibilityLabel === 'Open photo');
    await act(() => photo.props.onLongPress());
    assert.ok(labels().includes('Unsave'));
  } finally { await unmount(tree); }
});

test('a save the server refuses says why and changes nothing', async () => {
  const { screen, calls } = fixture({ messages: [snap('s1', 'bob')], snapOpens: new Map([['s1', [opened('s1', 'alice')]]]), saveSnap: async () => false });
  const tree = await renderScreen(screen);
  try {
    await act(() => snapPill(tree, 'Tap to replay').props.onLongPress());
    await act(() => tree.root.findByType('MessageActions').props.actions.find(action => action.label === 'Save in chat 📌').onPress());
    assert.equal(screen.calls.alerts.at(-1)[0], "Can't save this one");
    assert.ok(texts(tree).includes('Tap to replay'));
    assert.ok(!calls.mediaPaths.includes('bob/snaps/s1.jpg'));
  } finally { await unmount(tree); }
});

test('someone else saving a snap (a live update) turns it into a photo; unsaving turns it back', async () => {
  const { screen, calls } = fixture({ messages: [snap('s1', 'bob')], snapOpens: new Map([['s1', [opened('s1', 'alice')]]]) });
  const tree = await renderScreen(screen);
  try {
    await act(async () => { calls.onChange({ event: 'UPDATE', message: { id: 's1', saved_at: ago(1000), saved_by: 'bob' } }); });
    assert.ok(texts(tree).includes('📌 Saved by bob'));
    await act(async () => { calls.onChange({ event: 'UPDATE', message: { id: 's1', saved_at: null, saved_by: null } }); });
    assert.ok(texts(tree).includes('Tap to replay'));
  } finally { await unmount(tree); }
});

test('a reply to a snap and a pinned snap say "👀 Snap"', async () => {
  const { screen } = fixture({ messages: [message({ id: 'r1', reply_to: 's1' }), snap('s1', 'bob')], pinned: 's1' });
  const tree = await renderScreen(screen);
  try {
    assert.equal(tree.root.findByType('ReplyQuote').props.text, '👀 Snap');
    assert.ok(texts(tree).some(text => text.endsWith('👀 Snap')));
  } finally { await unmount(tree); }
});

test('normal photos, videos and proofs still show in the chat as before', async () => {
  const { screen, calls } = fixture({ messages: [message({ id: 'p1', kind: 'photo', media_type: 'photo', media_path: 'bob/group/p1.jpg' }), message({ id: 'v1', kind: 'proof', dare_id: 'd1', media_type: 'photo', media_path: 'bob/group/v1.jpg' })] });
  const tree = await renderScreen(screen);
  try {
    assert.ok(calls.mediaPaths.includes('bob/group/p1.jpg'));
    assert.ok(calls.mediaPaths.includes('bob/group/v1.jpg'));
    assert.equal(tree.root.findAllByType('ExpoImage').length, 2);
  } finally { await unmount(tree); }
});

test('your newest message is a snap nobody opened yet: it says ✓ Delivered, never "Seen by" as well', async () => {
  const mine = snap('m1', 'alice', { created_at: ago(60_000) });
  // Bob read the chat after the snap arrived, but didn't tap it.
  const { screen } = fixture({ messages: [mine], members: ['alice', 'bob', 'cara'], reads: new Map([['bob', ago(1_000)]]) });
  const tree = await renderScreen(screen);
  try {
    const all = texts(tree).join('\n');
    assert.match(all, /✓ Delivered/);
    assert.doesNotMatch(all, /Seen by/);
  } finally { await unmount(tree); }
  // A normal message still says who saw it.
  const text = fixture({ messages: [message({ id: 't1', sender_id: 'alice', created_at: ago(60_000) })], members: ['alice', 'bob', 'cara'], reads: new Map([['bob', ago(1_000)]]) });
  const tree2 = await renderScreen(text.screen);
  try {
    assert.match(texts(tree2).join('\n'), /👁 Seen by bob/);
  } finally { await unmount(tree2); }
});

test('your snap says who took a screenshot of it, like a one-on-one peek', async () => {
  const mine = snap('m1', 'alice');
  const shot = { ...opened('m1', 'bob'), screenshot_at: ago(10_000) };
  const { screen } = fixture({ messages: [mine], members: ['alice', 'bob', 'cara'], snapOpens: new Map([['m1', [shot, opened('m1', 'cara')]]]) });
  const tree = await renderScreen(screen);
  try {
    assert.ok(texts(tree).some(text => text.endsWith(' · 👁 Opened by everyone · 📸 Screenshot by bob')), JSON.stringify(texts(tree)));
  } finally { await unmount(tree); }
});

test('a snap you opened on this phone that didn\'t load says "Tap to view" (not "Tap to replay"), and a tap opens it', async () => {
  const { screen, calls } = fixture({ messages: [snap('s1', 'bob')], snapOpens: new Map([['s1', [opened('s1', 'alice')]]]), unshown: ['s1'] });
  const tree = await renderScreen(screen);
  try {
    assert.ok(texts(tree).includes('Tap to view'), JSON.stringify(texts(tree)));
    assert.ok(!texts(tree).includes('Tap to replay'));
    await act(() => snapPill(tree, 'Tap to view').props.onPress());
    assert.deepEqual(calls.pushed, ['/snap/s1?group=1']);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// 📊 Quick polls: anyone in the group makes one, everyone taps to vote and sees the totals live.
// ---------------------------------------------------------------------------
const POLL_TEXT = '📊 Poll: Where should we eat?\n• Pizza\n• Tacos\nReopen or update Peekaboo to vote';
const pollMessage = (changes = {}) => message({ id: 'poll1', sender_id: 'bob', kind: 'text', body: POLL_TEXT, poll_question: 'Where should we eat?', poll_options: ['Pizza', 'Tacos'], poll_counts: [0, 0], poll_closed_at: null, ...changes });
const pollCard = tree => tree.root.findAllByType('GroupPollCard')[0];
const iconLabels = tree => tree.root.findAllByType('IconButton').map(node => node.props.label);
const later = () => { let resolve; let reject; const promise = new Promise((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; };

test('polls: 📊 shows only once the server says it has polls, before 🚩 and 😊 (so they never move), and steps aside while typing', async () => {
  const none = fixture();
  const plain1 = await renderScreen(none.screen);
  try {
    assert.ok(!iconLabels(plain1).includes('Make a poll'), 'a server without polls: no button');
    // It still asked once (with no polls in the chat) to find out.
    assert.deepEqual(none.calls.pollFetches, [['alice', []]]);
    assert.equal(plain1.root.findByType('TextInput').props.placeholder, 'Message…');
  } finally { await unmount(plain1); }
  const broken = fixture({ pollVotes: () => { throw new Error('no signal'); } });
  const tree0 = await renderScreen(broken.screen);
  try {
    assert.ok(!iconLabels(tree0).includes('Make a poll'), 'no answer yet: no button');
  } finally { await unmount(tree0); }
  const { screen } = fixture({ pollVotes: new Map() });
  const tree = await renderScreen(screen);
  try {
    const labels = iconLabels(tree);
    assert.ok(labels.includes('Make a poll'));
    assert.ok(labels.indexOf('Make a poll') < labels.indexOf('Dare the group') && labels.indexOf('Dare the group') < labels.indexOf('Send a sticker'), JSON.stringify(labels));
    await act(() => tree.root.findByType('TextInput').props.onChangeText('hi'));
    assert.ok(!iconLabels(tree).includes('Make a poll'));
  } finally { await unmount(tree); }
});

test('polls: on a narrow screen the 📊 🚩 😊 buttons are a little smaller, so "Message…" stays on one line', async () => {
  // The test phone is 320 points wide (tests/frontend/harness.cjs), like an iPhone SE with bigger text.
  const { screen } = fixture({ pollVotes: new Map() });
  const tree = await renderScreen(screen);
  try {
    const inBox = tree.root.findAllByType('IconButton').filter(node => ['Make a poll', 'Dare the group', 'Send a sticker'].includes(node.props.label));
    assert.deepEqual(inBox.map(node => node.props.size), [30, 30, 30]);
    const styles = screen.getBinding('styles');
    const field = tree.root.findAll(node => node.type === 'View' && [].concat(node.props.style).includes(styles.field))[0];
    assert.ok([].concat(field.props.style).includes(styles.fieldCompact), 'less room on the left');
  } finally { await unmount(tree); }
  // Wider phones keep the 34-point buttons.
  assert.match(readSource('src/app/(app)/groups/chat/[id].tsx'), /const compact = useWindowDimensions\(\)\.width < 360;/);
  assert.match(readSource('src/app/(app)/groups/chat/[id].tsx'), /size=\{compact \? 30 : 34\}/);
});

test('polls: an empty group chat mentions 📊 polls (only once the server has them)', async () => {
  const withPolls = fixture({ messages: [], pollVotes: new Map() });
  const tree = await renderScreen(withPolls.screen);
  try {
    assert.equal(tree.root.findByType('EmptyState').props.message, 'Text, send a photo 📷 or a voice note 🎤, make a poll 📊, or dare everyone 🚩.');
  } finally { await unmount(tree); }
  const without = fixture({ messages: [] });
  const tree2 = await renderScreen(without.screen);
  try {
    assert.equal(tree2.root.findByType('EmptyState').props.message, 'Text, send a photo 📷, a voice note 🎤, or dare everyone 🚩.');
  } finally { await unmount(tree2); }
});

test('polls: the sheet sends through the outbox, at once, with a success buzz and a toast', async () => {
  const { screen, calls } = fixture({ pollVotes: new Map() });
  const tree = await renderScreen(screen);
  try {
    assert.equal(tree.root.findAllByType('PollComposer')[0].props.visible, false);
    await act(() => tree.root.findAllByType('IconButton').find(node => node.props.label === 'Make a poll').props.onPress());
    const sheet = tree.root.findAllByType('PollComposer')[0];
    assert.equal(sheet.props.visible, true);
    let ok;
    await act(async () => { ok = await sheet.props.onSend('Where should we eat?', ['Pizza', 'Tacos']); });
    assert.equal(ok, true);
    assert.deepEqual(plain(calls.store.calls.sendLater.map(call => call.slice(0, 3))), [['alice', 'group:squad', { kind: 'groupPoll', groupId: 'squad', question: 'Where should we eat?', options: ['Pizza', 'Tacos'] }]]);
    assert.ok(calls.haptics.includes('success'));
    assert.ok(calls.toasts.includes('Poll sent to the group 📊'));
    // "Sending…" straight away.
    const bubble = tree.root.findByType(screen.modules['@/components/chat/PendingBubble'].PendingBubble);
    assert.ok(bubble.findAllByType('Text').map(textOf).includes('📊 Where should we eat?'));
    await act(() => tree.root.findAllByType('PollComposer')[0].props.onClose());
    assert.equal(tree.root.findAllByType('PollComposer')[0].props.visible, false);
  } finally { await unmount(tree); }
});

test('polls: a poll row is drawn as a poll card (never its text for older apps); a normal text stays a text', async () => {
  const { screen, calls } = fixture({ messages: [pollMessage({ poll_counts: [2, 1] }), message({ id: 't1', body: 'just text' })], pollVotes: new Map([['poll1', 1]]) });
  const tree = await renderScreen(screen);
  try {
    assert.deepEqual(calls.pollFetches, [['alice', ['poll1']]]);
    const cards = tree.root.findAllByType('GroupPollCard');
    assert.equal(cards.length, 1);
    assert.deepEqual(plain(cards[0].props.poll), { question: 'Where should we eat?', options: ['Pizza', 'Tacos'], counts: [2, 1], closedAt: null });
    assert.equal(cards[0].props.myChoice, 1);
    assert.equal(cards[0].props.busy, null);
    const shown = texts(tree);
    assert.ok(!shown.includes(POLL_TEXT), 'the text for older apps is not shown');
    assert.ok(shown.includes('just text'));
    // Holding the card (or an option on it) opens the message menu.
    assert.equal(typeof cards[0].props.onHold, 'function');
  } finally { await unmount(tree); }
  // A server without polls: the same message has no poll parts, so it is just its text.
  const old = fixture({ messages: [message({ id: 'poll1', body: POLL_TEXT })] });
  const tree2 = await renderScreen(old.screen);
  try {
    assert.equal(tree2.root.findAllByType('GroupPollCard').length, 0);
    assert.ok(texts(tree2).includes(POLL_TEXT));
  } finally { await unmount(tree2); }
});

test('polls: tapping votes, tapping your vote again takes it back, a second tap waits, and a "no" says why', async () => {
  let answer = null;
  // The vote the server has (a refused vote checks it again).
  let saved = null;
  const { screen, calls } = fixture({
    messages: [pollMessage()],
    pollVotes: () => new Map(saved === null ? [] : [['poll1', saved]]),
    pollVote: async (...args) => {
      const result = await (answer ? answer.promise : { counts: args[2] === null ? [0, 0] : [0, 1], mine: args[2], closedAt: null });
      saved = result.mine;
      return result;
    },
  });
  const tree = await renderScreen(screen);
  try {
    await act(() => pollCard(tree).props.onVote(1));
    assert.deepEqual(calls.pollVoteCalls, [['alice', 'poll1', 1]]);
    assert.equal(pollCard(tree).props.myChoice, 1);
    assert.deepEqual(plain(pollCard(tree).props.poll.counts), [0, 1]);
    assert.equal(calls.loads, 1, 'no reload after a vote');
    // Your own vote again: taken back.
    await act(() => pollCard(tree).props.onVote(1));
    assert.deepEqual(calls.pollVoteCalls.at(-1), ['alice', 'poll1', null]);
    assert.equal(pollCard(tree).props.myChoice, null);
    // A second tap while the first is on its way does nothing (the card shows it's busy).
    answer = later();
    await act(async () => { pollCard(tree).props.onVote(0); });
    assert.equal(pollCard(tree).props.busy, 0);
    await act(async () => { pollCard(tree).props.onVote(1); });
    assert.equal(calls.pollVoteCalls.length, 3);
    await act(async () => { answer.resolve({ counts: [1, 0], mine: 0, closedAt: null }); await answer.promise; });
    assert.equal(pollCard(tree).props.busy, null);
    assert.equal(pollCard(tree).props.myChoice, 0);
    // A "no" from the server (here: too many changes): a toast, nothing changes, no reload.
    answer = later();
    const fetchesBefore = calls.pollFetches.length;
    await act(async () => { pollCard(tree).props.onVote(1); });
    await act(async () => { answer.reject(new Error('Slow down – try again in a few minutes.')); await answer.promise.catch(() => {}); });
    assert.ok(calls.toasts.includes('Vote not saved – Slow down – try again in a few minutes.'), JSON.stringify(calls.toasts));
    assert.equal(pollCard(tree).props.myChoice, 0);
    assert.equal(pollCard(tree).props.busy, null);
    assert.equal(calls.loads, 1);
    // It checked which vote you really have on that poll (only yours, only that poll), without loading the chat.
    assert.deepEqual(calls.pollFetches.slice(fetchesBefore), [['alice', ['poll1']]]);
  } finally { await unmount(tree); }
});

test('polls: a vote refused because the poll is closed or gone (a missed live update) loads the chat again', async () => {
  for (const words of ['This poll is closed', 'This poll is gone', 'Only people in this group can vote']) {
    const { screen, calls } = fixture({
      messages: [pollMessage()], pollVotes: new Map(),
      pollVote: async () => { throw Object.assign(new Error(words), { code: 'P0001' }); },
      // The second load brings the poll as it really is now.
      fetchMessages: n => [pollMessage(n > 1 && words === 'This poll is closed' ? { poll_closed_at: '2026-11-04T12:20:00Z' } : {})],
    });
    const tree = await renderScreen(screen);
    try {
      assert.equal(calls.loads, 1);
      await act(async () => { await pollCard(tree).props.onVote(0); });
      assert.ok(calls.toasts.includes(`Vote not saved – ${words}`), JSON.stringify(calls.toasts));
      assert.equal(calls.loads, 2, `${words}: the chat loads again`);
      if (words === 'This poll is closed') assert.equal(pollCard(tree).props.poll.closedAt, '2026-11-04T12:20:00Z', 'the card shows it closed');
    } finally { await unmount(tree); }
  }
});

test('polls: an answer about your votes that set off before your vote is dropped (it would take your ✓ away)', async () => {
  const slow = later();
  const { screen, calls } = fixture({ messages: [pollMessage()], pollVotes: n => (n === 1 ? slow.promise : new Map()) });
  const tree = await renderScreen(screen);
  try {
    // The first "your votes" answer is still on its way when you vote.
    await act(() => pollCard(tree).props.onVote(0));
    assert.equal(pollCard(tree).props.myChoice, 0);
    // Then the old answer (from before the vote: no votes) lands. It is dropped.
    await act(async () => { slow.resolve(new Map()); await slow.promise; });
    assert.equal(pollCard(tree).props.myChoice, 0);
    assert.equal(calls.pollFetches.length, 1);
    // So tapping Pizza again really takes the vote back.
    await act(() => pollCard(tree).props.onVote(0));
    assert.deepEqual(calls.pollVoteCalls.at(-1), ['alice', 'poll1', null]);
  } finally { await unmount(tree); }
});

test('polls: a reload already on its way when you close your poll can\'t show it open again', async () => {
  let held = null;
  const { screen, calls } = fixture({
    messages: [pollMessage({ sender_id: 'alice' })], pollVotes: new Map(),
    fetchMessages: n => (n === 2 ? held.promise : [pollMessage({ sender_id: 'alice' })]),
  });
  const tree = await renderScreen(screen);
  try {
    // Something else changed in the chat: a reload sets off (and is slow).
    held = later();
    await act(async () => { calls.onChange({ event: 'INSERT', message: { id: 'new' } }); await Promise.resolve(); });
    assert.equal(calls.loads, 2);
    // Meanwhile you close the poll.
    await act(() => messageMenu(tree));
    await act(() => tree.root.findByType('MessageActions').props.actions.find(action => action.label === '📊 Close poll').onPress());
    await act(async () => { screen.calls.alerts.at(-1)[2][1].onPress(); await Promise.resolve(); });
    assert.equal(pollCard(tree).props.poll.closedAt, '2026-11-04T12:10:00Z');
    // The reload lands with the poll as it was before you closed it: it stays closed on screen.
    await act(async () => { held.resolve([pollMessage({ sender_id: 'alice', poll_closed_at: null })]); await held.promise; });
    assert.equal(pollCard(tree).props.poll.closedAt, '2026-11-04T12:10:00Z');
  } finally { await unmount(tree); }
});

test('polls: the 📊 button is there from the first moment when this phone already knows the server has polls', async () => {
  // The "your votes" answer never comes in this test: only what the phone remembers counts.
  const known = fixture({ pollsKnown: true, pollVotes: () => new Promise(() => {}) });
  const tree = await renderScreen(known.screen);
  try {
    assert.ok(iconLabels(tree).includes('Make a poll'));
  } finally { await unmount(tree); }
  // Known to have no polls (or never asked): hidden until the server says so.
  for (const pollsKnown of [false, null]) {
    const other = fixture({ pollsKnown, pollVotes: () => new Promise(() => {}) });
    const tree2 = await renderScreen(other.screen);
    try {
      assert.ok(!iconLabels(tree2).includes('Make a poll'), String(pollsKnown));
    } finally { await unmount(tree2); }
  }
  // Remembered "yes", but the server now says no polls (switched off): the button goes.
  const off = fixture({ pollsKnown: true, pollVotes: null });
  const tree3 = await renderScreen(off.screen);
  try {
    assert.ok(!iconLabels(tree3).includes('Make a poll'));
  } finally { await unmount(tree3); }
});

test('polls: screen readers reach each option on its own (the bubble around a poll is not one big button)', async () => {
  const { screen } = fixture({ messages: [pollMessage(), message({ id: 't1', body: 'just text' })], pollVotes: new Map() });
  const tree = await renderScreen(screen);
  try {
    const bubbles = tree.root.findAllByType('Pressable').filter(node => node.props.onLongPress);
    const around = (type) => bubbles.find(node => node.findAllByType(type).length > 0 && (type !== 'Text' || node.findAllByType('GroupPollCard').length === 0));
    assert.equal(around('GroupPollCard').props.accessible, false);
    // Other bubbles are as before.
    assert.equal(around('Text').props.accessible, undefined);
  } finally { await unmount(tree); }
});

test('polls: totals go live with no reload, and an older answer never covers a newer live update', async () => {
  let vote = null;
  let second = null;
  const { screen, calls } = fixture({
    messages: [pollMessage()], pollVotes: new Map(),
    pollVote: () => vote.promise,
    fetchMessages: n => (n === 2 ? second.promise : [pollMessage()]),
  });
  const tree = await renderScreen(screen);
  try {
    await act(() => calls.onChange({ event: 'UPDATE', message: { id: 'poll1', kind: 'text', poll_counts: [2, 1], poll_closed_at: null } }));
    assert.deepEqual(plain(pollCard(tree).props.poll.counts), [2, 1]);
    assert.equal(calls.loads, 1, 'a live vote changes the card without loading the chat again');
    // Your vote's answer set off before a newer live update: the live one stays.
    vote = later();
    await act(async () => { pollCard(tree).props.onVote(0); });
    await act(() => calls.onChange({ event: 'UPDATE', message: { id: 'poll1', poll_counts: [5, 0], poll_closed_at: null } }));
    await act(async () => { vote.resolve({ counts: [3, 1], mine: 0, closedAt: null }); await vote.promise; });
    assert.deepEqual(plain(pollCard(tree).props.poll.counts), [5, 0]);
    assert.equal(pollCard(tree).props.myChoice, 0);
    // A reload that set off before a live update brings back older totals: the live ones stay.
    second = later();
    await act(async () => { calls.onChange({ event: 'INSERT', message: { id: 'new' } }); await Promise.resolve(); });
    await act(() => calls.onChange({ event: 'UPDATE', message: { id: 'poll1', poll_counts: [6, 2], poll_closed_at: '2026-11-04T12:30:00Z' } }));
    await act(async () => { second.resolve([pollMessage({ poll_counts: [0, 0] })]); await second.promise; });
    assert.deepEqual(plain(pollCard(tree).props.poll.counts), [6, 2]);
    assert.equal(pollCard(tree).props.poll.closedAt, '2026-11-04T12:30:00Z');
  } finally { await unmount(tree); }
});

// The same account in the same group chat on an iPad and a phone: a vote moved on the phone comes to the iPad as a live
// update with the new totals. The iPad then checks your own vote on that poll (only yours), so its ✓ moves too – an old
// ✓ would make the next tap there take back the vote you really have.
test('polls: a live update checks your own vote on that poll (once for a burst), so a vote moved on your other phone moves the ✓ here', async () => {
  let server = new Map([['poll1', 1]]);
  const { screen, calls } = fixture({ messages: [pollMessage({ poll_counts: [0, 1] })], pollVotes: () => new Map(server) });
  const tree = await renderScreen(screen);
  try {
    await act(async () => {});
    assert.equal(pollCard(tree).props.myChoice, 1, 'Tacos, from when the chat loaded');
    const fetchesBefore = calls.pollFetches.length;
    const timersBefore = screen.calls.timers.length;
    // On the phone: Tacos → Pizza. Two live updates come in close together.
    server = new Map([['poll1', 0]]);
    await act(() => calls.onChange({ event: 'UPDATE', message: { id: 'poll1', kind: 'text', poll_counts: [1, 0], poll_closed_at: null } }));
    await act(() => calls.onChange({ event: 'UPDATE', message: { id: 'poll1', kind: 'text', poll_counts: [1, 0], poll_closed_at: null } }));
    assert.equal(calls.loads, 1, 'no reload of the chat');
    assert.equal(screen.calls.timers.length, timersBefore + 1, 'one check for the burst, a moment later');
    await act(async () => { screen.calls.timers.at(-1)(); });
    assert.deepEqual(calls.pollFetches.slice(fetchesBefore), [['alice', ['poll1']]]);
    assert.equal(pollCard(tree).props.myChoice, 0, 'the ✓ is on Pizza now');
    // So tapping Tacos moves the vote there (it doesn't take back the Pizza vote).
    await act(() => pollCard(tree).props.onVote(1));
    assert.deepEqual(calls.pollVoteCalls.at(-1), ['alice', 'poll1', 1]);
    // A proof's vote update (every message's live update has an empty poll_counts) doesn't ask about polls.
    const fetches = calls.pollFetches.length;
    const timers = screen.calls.timers.length;
    await act(() => calls.onChange({ event: 'UPDATE', message: { id: 'message1', proof_legit: 1, proof_cap: 0, poll_counts: null, poll_closed_at: null } }));
    assert.equal(screen.calls.timers.length, timers);
    assert.equal(calls.pollFetches.length, fetches);
  } finally { await unmount(tree); }
});

// The phone was locked with the chat open: live updates that came meanwhile are lost (the connection closes in the
// background and missed updates aren't sent again). Coming back to the app loads the chat again, with the poll totals.
test('polls: coming back to the app with the chat open loads it again, so totals and a poll closed meanwhile are right', async () => {
  const { screen, calls } = fixture({
    messages: [pollMessage()], pollVotes: new Map(),
    fetchMessages: n => [pollMessage(n > 1 ? { poll_counts: [1, 4], poll_closed_at: '2026-11-04T12:20:00Z' } : {})],
  });
  const tree = await renderScreen(screen);
  try {
    await act(async () => {});
    assert.equal(calls.loads, 1);
    const fetches = calls.pollFetches.length;
    // Locked, then back in the app.
    for (const listener of [...screen.calls.appState]) await act(async () => { listener('background'); });
    assert.equal(calls.loads, 1, 'nothing while it is in the background');
    for (const listener of [...screen.calls.appState]) await act(async () => { listener('active'); });
    assert.equal(calls.loads, 2);
    assert.deepEqual(plain(pollCard(tree).props.poll.counts), [1, 4]);
    assert.equal(pollCard(tree).props.poll.closedAt, '2026-11-04T12:20:00Z');
    assert.equal(calls.pollFetches.length, fetches + 1, 'your votes are loaded again too');
  } finally { await unmount(tree); }
  // Leaving the chat stops listening.
  assert.equal(screen.calls.appState.size, 0);
});

test('polls: your own open poll can be closed from its menu (after a check); not someone else\'s, not a closed one', async () => {
  const { screen, calls } = fixture({ messages: [pollMessage({ sender_id: 'alice' })], pollVotes: new Map() });
  const tree = await renderScreen(screen);
  try {
    await act(() => messageMenu(tree));
    const labels = tree.root.findByType('MessageActions').props.actions.map(action => action.label);
    assert.ok(labels.indexOf('📊 Close poll') !== -1 && labels.indexOf('📊 Close poll') < labels.indexOf('Delete for everyone'), JSON.stringify(labels));
    await act(() => tree.root.findByType('MessageActions').props.actions.find(action => action.label === '📊 Close poll').onPress());
    const [title, words, buttons] = screen.calls.alerts.at(-1);
    assert.equal(title, 'Close this poll?');
    assert.equal(words, 'Nobody can vote after this. The results stay in the chat.');
    assert.deepEqual(plain(buttons.map(b => b.text)), ['Cancel', 'Close poll']);
    assert.deepEqual(calls.pollCloses, [], 'nothing happens before the check');
    await act(async () => { buttons[1].onPress(); await Promise.resolve(); });
    assert.deepEqual(calls.pollCloses, [['alice', 'poll1']]);
    assert.ok(calls.toasts.includes('Poll closed 📊'));
    assert.ok(calls.haptics.includes('success'));
    assert.equal(pollCard(tree).props.poll.closedAt, '2026-11-04T12:10:00Z');
    // Closed now: no Close in the menu any more.
    await act(() => messageMenu(tree));
    assert.ok(!tree.root.findByType('MessageActions').props.actions.some(action => action.label === '📊 Close poll'));
  } finally { await unmount(tree); }
  // Someone else's poll: Report, never Close.
  const theirs = fixture({ messages: [pollMessage()], pollVotes: new Map() });
  const tree2 = await renderScreen(theirs.screen);
  try {
    await act(() => messageMenu(tree2));
    const labels = tree2.root.findByType('MessageActions').props.actions.map(action => action.label);
    assert.ok(!labels.includes('📊 Close poll'));
    assert.ok(labels.includes('Report'));
  } finally { await unmount(tree2); }
  // A "no" from the server says why.
  const refused = fixture({ messages: [pollMessage({ sender_id: 'alice' })], pollVotes: new Map(), pollClose: async () => { throw new Error('This poll is gone'); } });
  const tree3 = await renderScreen(refused.screen);
  try {
    await act(() => messageMenu(tree3));
    await act(() => tree3.root.findByType('MessageActions').props.actions.find(action => action.label === '📊 Close poll').onPress());
    await act(async () => { refused.screen.calls.alerts.at(-1)[2][1].onPress(); await Promise.resolve(); });
    assert.ok(refused.calls.toasts.includes("Couldn't close the poll – This poll is gone"), JSON.stringify(refused.calls.toasts));
    assert.equal(pollCard(tree3).props.poll.closedAt, null);
  } finally { await unmount(tree3); }
});

test('polls: a reply quote, the pinned banner and a search result say "📊 <question>"', async () => {
  const reply = message({ id: 'r1', sender_id: 'alice', body: 'pizza!', reply_to: 'poll1', created_at: '2026-11-04T12:05:00Z' });
  const { screen, calls } = fixture({ messages: [reply, pollMessage()], pinned: 'poll1', pollVotes: new Map(), search: () => [pollMessage()] });
  const tree = await renderScreen(screen);
  try {
    assert.equal(tree.root.findByType('ReplyQuote').props.text, '📊 Where should we eat?');
    const banner = tree.root.findAllByType('Pressable').find(node => node.props.accessibilityLabel === 'Go to the pinned message');
    assert.equal(textOf(banner), '📌bob: 📊 Where should we eat?');
    await act(() => tree.root.findByType('ScreenHeader').props.right.props.onPress());
    await act(() => calls.options[0].options.find(item => item.label.includes('Search')).onPress());
    const input = tree.root.findAllByType('TextInput').find(node => node.props.placeholder === 'Search this chat');
    await act(() => input.props.onChangeText('eat'));
    assert.ok(texts(tree).includes('📊 Where should we eat?'), JSON.stringify(texts(tree)));
    assert.ok(!texts(tree).includes(POLL_TEXT));
  } finally { await unmount(tree); }
});

test('polls: with polls on, the group ••• menu still ends with Leave group and Delete group', async () => {
  const { screen, calls } = fixture({ pollVotes: new Map() });
  const tree = await renderScreen(screen);
  try {
    await act(() => tree.root.findByType('ScreenHeader').props.right.props.onPress());
    const labels = calls.options.at(-1).options.map(option => option.label);
    assert.deepEqual(plain(labels.slice(-2)), ['🚪 Leave group', '🗑️ Delete group']);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// ❤️ Double-tap a message to heart it, and tap someone's name (or picture) to open their profile.
// ---------------------------------------------------------------------------
const bubble = tree => tree.root.findAllByType('Pressable').find(node => node.props.onLongPress);
const reactingFixture = (options) => {
  const made = fixture(options);
  made.screen.modules['@/lib/reactions'].toggleReaction = async (...args) => { made.calls.reacted.push(args); };
  return made;
};

test('two quick taps on a group message heart it; one tap does not', async () => {
  const { screen, calls } = reactingFixture();
  const tree = await renderScreen(screen);
  try {
    await act(() => bubble(tree).props.onPress());
    assert.deepEqual(calls.reacted, [], 'one tap is not a heart');
    await act(() => bubble(tree).props.onPress());
    assert.deepEqual(plain(calls.reacted), [['alice', 'message1', '❤️', null, true]]);
    assert.deepEqual(plain(tree.root.findAllByType('ReactionChips')[0].props.reactions), [{ message_id: 'message1', user_id: 'alice', emoji: '❤️' }]);
    assert.equal(calls.loads, 1, 'no full reload after a heart');
  } finally { await unmount(tree); }
});

test('once a message has your heart, one tap takes it back; hearting it again needs a double tap', async () => {
  const { screen, calls } = reactingFixture();
  const tree = await renderScreen(screen);
  try {
    await act(() => bubble(tree).props.onPress());
    await act(() => bubble(tree).props.onPress());
    assert.equal(tree.root.findAllByType('ReactionChips')[0].props.reactions.length, 1, 'hearted');
    // One tap: the heart is gone (the server is told to take ❤️ back: your reaction was ❤️).
    await act(() => bubble(tree).props.onPress());
    assert.deepEqual(plain(calls.reacted.at(-1)), ['alice', 'message1', '❤️', '❤️', true]);
    assert.equal(tree.root.findAllByType('ReactionChips')[0].props.reactions.length, 0);
    // One more tap straight after is only a first tap (no heart yet) …
    await act(() => bubble(tree).props.onPress());
    assert.equal(calls.reacted.length, 2);
    // … and the next one makes it a double tap: hearted again.
    await act(() => bubble(tree).props.onPress());
    assert.equal(calls.reacted.length, 3);
    assert.equal(tree.root.findAllByType('ReactionChips')[0].props.reactions.length, 1);
  } finally { await unmount(tree); }
});

test('a hearted photo still opens on one tap (its heart under it takes the heart back)', async () => {
  const { screen, calls } = reactingFixture({ messages: [message({ kind: 'photo', body: null, media_type: 'photo', media_path: 'bob/group/photo.jpg' })] });
  screen.modules['@/lib/reactions'].fetchReactions = async () => new Map([['message1', [{ message_id: 'message1', user_id: 'alice', emoji: '❤️' }]]]);
  const tree = await renderScreen(screen);
  try {
    await act(() => bubble(tree).props.onPress());
    await act(() => screen.calls.timers.at(-1)());
    assert.ok(button(tree, 'Close media'), 'the photo is open');
    assert.deepEqual(calls.reacted, [], 'the heart stays');
    await act(() => tree.root.findAllByType('ReactionChips')[0].props.onToggle('❤️'));
    assert.deepEqual(plain(calls.reacted), [['alice', 'message1', '❤️', '❤️', true]]);
  } finally { await unmount(tree); }
});

test('a double tap changes your other reaction to a heart', async () => {
  const { screen, calls } = reactingFixture();
  screen.modules['@/lib/reactions'].fetchReactions = async () => new Map([['message1', [{ message_id: 'message1', user_id: 'alice', emoji: '😂' }, { message_id: 'message1', user_id: 'bob', emoji: '🔥' }]]]);
  const tree = await renderScreen(screen);
  try {
    await act(() => bubble(tree).props.onPress());
    await act(() => bubble(tree).props.onPress());
    assert.deepEqual(plain(calls.reacted), [['alice', 'message1', '❤️', '😂', true]]);
    assert.deepEqual(plain(tree.root.findAllByType('ReactionChips')[0].props.reactions.map(r => [r.user_id, r.emoji])), [['bob', '🔥'], ['alice', '❤️']]);
  } finally { await unmount(tree); }
});

test('taps on two different messages are not a double tap', async () => {
  const { screen, calls } = reactingFixture({ messages: [message({ id: 'm2', sender_id: 'alice', body: 'mine' }), message()] });
  const tree = await renderScreen(screen);
  try {
    const bubbles = tree.root.findAllByType('Pressable').filter(node => node.props.onLongPress);
    await act(() => bubbles[0].props.onPress());
    await act(() => bubbles[1].props.onPress());
    assert.deepEqual(calls.reacted, []);
  } finally { await unmount(tree); }
});

test('a double tap on a photo hearts it and does not open it; a single tap still opens it', async () => {
  const { screen, calls } = reactingFixture({ messages: [message({ kind: 'photo', body: null, media_type: 'photo', media_path: 'bob/group/photo.jpg' })] });
  const tree = await renderScreen(screen);
  try {
    await act(() => bubble(tree).props.onPress());
    const wait = screen.calls.timers.length;
    await act(() => bubble(tree).props.onPress());
    assert.equal(calls.reacted.length, 1);
    assert.ok(screen.calls.clearedTimers.has(wait), 'the photo no longer opens after the second tap');
    assert.equal(button(tree, 'Close media'), undefined);
    // Later: one tap, and the wait runs out.
    await act(() => bubble(tree).props.onPress());
    await act(() => screen.calls.timers.at(-1)());
    assert.ok(button(tree, 'Close media'), 'the photo is open');
  } finally { await unmount(tree); }
});

test('a snap pill is as before: a new one opens on the first tap, a used-up one does nothing (no heart either)', async () => {
  const { screen, calls } = reactingFixture({ messages: [snap('s1', 'bob'), snap('s2', 'bob', { created_at: ago(120_000) })], snapOpens: new Map([['s2', [opened('s2', 'alice', true)]]]) });
  const tree = await renderScreen(screen);
  try {
    await act(() => snapPill(tree, 'New snap · tap to view').props.onPress());
    assert.deepEqual(plain(calls.pushed), ['/snap/s1?group=1']);
    assert.equal(snapPill(tree, 'Snap opened').props.onPress, undefined);
    assert.deepEqual(calls.reacted, []);
  } finally { await unmount(tree); }
});

test('tapping someone\'s name in a group chat opens their profile; so does their picture', async () => {
  const { screen, calls } = fixture();
  const tree = await renderScreen(screen);
  try {
    const name = tree.root.findAllByType('Pressable').find(node => node.props.accessibilityLabel === "bob's profile");
    assert.ok(name, 'the name above their message is a link');
    assert.equal(textOf(name), 'bob');
    await act(() => name.props.onPress());
    assert.deepEqual(plain(calls.pushed), ['/profile/bob']);
    // The picture next to it: their story if there is one (StoryAvatar does that itself), otherwise their profile.
    await act(() => tree.root.findAllByType('StoryAvatar').find(node => node.props.person?.id === 'bob').props.onPress());
    assert.deepEqual(plain(calls.pushed), ['/profile/bob', '/profile/bob']);
  } finally { await unmount(tree); }
});

test('someone who is not in the group any more: their name is plain words, not a link', async () => {
  const { screen } = fixture({ messages: [message({ sender_id: 'gone' })] });
  const tree = await renderScreen(screen);
  try {
    assert.ok(texts(tree).includes('Someone'));
    assert.equal(tree.root.findAllByType('Pressable').filter(node => /profile$/.test(node.props.accessibilityLabel ?? '')).length, 0);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// ↩ Swipe a message to reply, and a reply's bubble is only as wide as its words.
// ---------------------------------------------------------------------------
test('the owner\'s bug: a short reply under a long quote is not stretched to the quote\'s width; dare cards and polls still fill their space', async () => {
  const quoted = message({ id: 'long', body: 'Bro make it when u reply to messages u can just swipe on the message not hold', created_at: '2026-11-04T11:00:00Z' });
  const { screen } = fixture({ messages: [
    message({ id: 'dare1', sender_id: 'bob', kind: 'dare', body: 'Do ten jumps', created_at: '2026-11-04T13:00:00Z' }),
    message({ id: 'reply', sender_id: 'alice', body: 'Doing that now', reply_to: 'long', created_at: '2026-11-04T12:00:00Z' }),
    quoted,
  ] });
  const tree = await renderScreen(screen);
  try {
    const bubbles = tree.root.findAllByType('Pressable').filter(node => node.props.onLongPress);
    const [dareBubble, replyBubble, quotedBubble] = bubbles;
    assert.equal(tree.root.findAllByType('ReplyQuote').length, 1, 'the reply shows its quote');
    assert.equal(replyBubble.props.style, undefined, 'a text bubble takes its own width');
    assert.equal(quotedBubble.props.style, undefined);
    assert.equal(plain(dareBubble.props.style).alignSelf, 'stretch', 'a dare card fills its space');
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// ↩ Swipe a message to the right to reply (the real src/components/SwipeToReply.tsx; the finger is played by calling
// its gesture's callbacks, see tests/frontend/swipe-to-reply.test.cjs).
// ---------------------------------------------------------------------------
// Draws the chat with a message box that counts how often the keyboard was put up in it.
async function renderWithKeyboard(screen) {
  const keyboard = { focused: 0 };
  let tree;
  await renderer.act(async () => {
    tree = renderer.create(React.createElement(screen.Component), {
      createNodeMock: (element) => (element.type === 'TextInput' ? { focus: () => { keyboard.focused += 1; } } : null),
    });
  });
  return { tree, keyboard };
}
const swipeRows = (tree, screen) => tree.root.findAllByType(screen.modules['@/components/SwipeToReply'].SwipeToReply);
// Drags row number `index` (newest first) `dx` points to the right (a negative dx: to the left) and lets go.
async function swipe(tree, screen, index, dx) {
  const gesture = swipeRows(tree, screen)[index].findByType('GestureDetector').props.gesture;
  await act(() => {
    gesture.onUpdate({ translationX: dx, translationY: 0, velocityX: 0, velocityY: 0 });
    gesture.onDeactivate({ translationX: dx, translationY: 0, velocityX: 0, velocityY: 0, canceled: false });
    gesture.onFinalize({ canceled: false });
  });
}
const replyBar = tree => texts(tree).find(text => text.startsWith('↩ Replying to'));

test('↩ group: swiping a message to the right replies to it, puts the keyboard up, and the reply goes with the text', async () => {
  const { screen, calls } = fixture();
  const { tree, keyboard } = await renderWithKeyboard(screen);
  try {
    assert.equal(replyBar(tree), undefined);
    await swipe(tree, screen, 0, 80);
    assert.equal(replyBar(tree), '↩ Replying to bob');
    assert.equal(keyboard.focused, 1, 'the keyboard comes up in the message box');
    await act(() => tree.root.findByType('TextInput').props.onChangeText('swiped 👋'));
    await act(() => sendButton(tree).props.onPress());
    assert.deepEqual(plain(calls.sent[0]), ['squad', 'swiped 👋', 'message1']);
  } finally { await unmount(tree); }
});

test('↩ group: a short swipe, or a swipe to the left, does not reply', async () => {
  const { screen } = fixture();
  const { tree, keyboard } = await renderWithKeyboard(screen);
  try {
    await swipe(tree, screen, 0, 45);
    assert.equal(replyBar(tree), undefined, 'short of the reply point');
    await swipe(tree, screen, 0, -120);
    assert.equal(replyBar(tree), undefined, 'to the left');
    assert.equal(keyboard.focused, 0);
  } finally { await unmount(tree); }
});

test('↩ group: your own messages and polls swipe too; a Guess Who is not a message, so it does not', async () => {
  const { screen } = fixture({
    pollVotes: new Map(),
    messages: [
      message({ id: 'mine1', sender_id: 'alice', body: 'on my way', created_at: '2026-11-04T12:10:00Z' }),
      pollMessage({ created_at: '2026-11-04T12:05:00Z' }),
      message(),
    ],
    guesses: feed(guessPost({ created_at: '2026-11-04T12:07:00Z' })),
  });
  const { tree } = await renderWithKeyboard(screen);
  try {
    // 4 rows in the chat (3 messages and the Guess Who), only the 3 messages can be swiped.
    assert.equal(swipeRows(tree, screen).length, 3);
    assert.equal(guessCards(tree).length, 1);
    for (const card of guessCards(tree)) {
      let parent = card.parent;
      while (parent) { assert.notEqual(parent.type, screen.modules['@/components/SwipeToReply'].SwipeToReply); parent = parent.parent; }
    }
    await swipe(tree, screen, 0, 90);
    assert.equal(replyBar(tree), '↩ Replying to yourself');
    await swipe(tree, screen, 1, 90);
    assert.equal(replyBar(tree), '↩ Replying to bob');
    assert.ok(texts(tree).includes('📊 Where should we eat?'), 'the reply bar shows the poll');
  } finally { await unmount(tree); }
});

test('↩ group: a poll puts its "Reply" action on the question (its bubble is not one stop for screen readers)', async () => {
  const { screen } = fixture({ messages: [pollMessage()], pollVotes: new Map() });
  const { tree, keyboard } = await renderWithKeyboard(screen);
  await act(async () => { await flush(); });
  try {
    const card = pollCard(tree);
    assert.ok(card, 'the poll card is there');
    // The bubble around the card can't be reached, so it has no action of its own…
    let around = card.parent;
    while (around && !(around.type === 'Pressable' && around.props.onLongPress)) around = around.parent;
    assert.equal(around.props.accessible, false);
    assert.equal(around.props.accessibilityActions, undefined);
    // …the card gets it, for its question.
    assert.equal(typeof card.props.onReply, 'function');
    await act(() => card.props.onReply());
    assert.equal(replyBar(tree), '↩ Replying to bob');
    assert.equal(keyboard.focused, 1);
  } finally { await unmount(tree); }
});

test('↩ group: screen readers get a "Reply" action on the bubble, and the hold menu still has "↩ Reply"', async () => {
  const { screen } = fixture();
  const { tree, keyboard } = await renderWithKeyboard(screen);
  try {
    const bubble = tree.root.findAllByType('Pressable').find(node => node.props.onLongPress);
    assert.deepEqual(plain(bubble.props.accessibilityActions), [{ name: 'reply', label: 'Reply' }]);
    await act(() => bubble.props.onAccessibilityAction({ nativeEvent: { actionName: 'reply' } }));
    assert.equal(replyBar(tree), '↩ Replying to bob');
    assert.equal(keyboard.focused, 1);
    await act(() => messageMenu(tree));
    assert.ok(tree.root.findByType('MessageActions').props.actions.some(action => action.label === '↩ Reply'));
  } finally { await unmount(tree); }
});
