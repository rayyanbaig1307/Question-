const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, loadPure, renderScreen, act, textOf, button, unmount } = require('./harness.cjs');

// 😈 "Dare Sam!" at the top of Home (src/components/home/FirstDareCard.tsx): one tap sends your first dare to your
// newest friend. The owner, 2 Dec 2026: "pre-fill a fun suggested dare so it takes one tap".
const ME = 'alice';
const SAM = { id: 'sam', username: 'sam', display_name: 'Sam' };
const flush = () => act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
const realIdeas = () => loadPure('src/lib/firstDare.ts', {
  '@react-native-async-storage/async-storage': {}, './friends': {}, './supabase': { supabase: {} },
});

async function renderCard({ friend = SAM, watch = true, startupDone = true, sendFails = false, blockedWord = null } = {}) {
  const calls = { sent: [], done: [], hidden: [], pushed: [], checked: 0 };
  const ideas = realIdeas();
  const screen = loadScreen('src/components/home/FirstDareCard.tsx', {
    'expo-router': { router: { push: (to) => calls.pushed.push(to) } },
    '@/lib/chat': { sendDareTo: async (...args) => { if (sendFails) throw new Error('No signal'); calls.sent.push(args); } },
    '@/lib/cleanWords': { checkClean: () => blockedWord },
    '@/lib/dareSafety': { checkDare: () => null },
    '@/lib/firstDare': {
      ...ideas,
      firstDareFriend: async () => { calls.checked++; return friend; },
      markFirstDareDone: (me) => calls.done.push(me),
      hideFirstDare: (me) => calls.hidden.push(me),
    },
    '@/lib/startup': { useStartupDone: () => startupDone },
  });
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.FirstDareCard, { me: ME, watch })); });
  await flush();
  const said = () => tree.root.findAllByType('Text').map(textOf).join(' | ');
  const dare = () => /“(.+)”/.exec(said())?.[1] ?? null;
  return { tree, calls, ideas, said, dare, screen };
}

test('with a friend and no dare sent yet: "Dare Sam!", a dare already filled in, and ONE tap sends it to Sam', async () => {
  const card = await renderCard();
  try {
    assert.match(card.said(), /😈 Dare Sam!/);
    const filledIn = card.dare();
    assert.ok(card.ideas.FIRST_DARE_IDEAS.includes(filledIn), 'one of the ready-made dares');
    await act(() => button(card.tree, 'Send dare 😈').props.onPress());
    await flush();
    assert.deepEqual(JSON.parse(JSON.stringify(card.calls.sent)), [[ME, ['sam'], filledIn]]);
    assert.deepEqual(card.calls.done, [ME], 'the card never comes back');
    assert.match(card.screen.calls.toasts.at(-1)[0], /Dare sent to Sam 😈/);
    assert.equal(card.tree.toJSON(), null);
  } finally { await unmount(card.tree); }
});

test('"Another idea" swaps the dare, and that one is what gets sent', async () => {
  const card = await renderCard();
  try {
    const first = card.dare();
    await act(() => button(card.tree, 'Another idea').props.onPress());
    const second = card.dare();
    assert.notEqual(second, first);
    assert.ok(card.ideas.FIRST_DARE_IDEAS.includes(second));
    await act(() => button(card.tree, 'Send dare 😈').props.onPress());
    await flush();
    assert.equal(card.calls.sent[0][2], second);
  } finally { await unmount(card.tree); }
});

test('"Write my own" opens Dare a friend with Sam picked and the dare filled in; "Not now" hides the card for a week', async () => {
  const card = await renderCard();
  try {
    const filledIn = card.dare();
    await act(() => button(card.tree, 'Write my own').props.onPress());
    assert.deepEqual(JSON.parse(JSON.stringify(card.calls.pushed)), [{ pathname: '/dare-friend', params: { to: 'sam', text: filledIn } }]);
    assert.deepEqual(card.calls.sent, []);
    await act(() => button(card.tree, 'Not now').props.onPress());
    assert.deepEqual(card.calls.hidden, [ME]);
    assert.equal(card.tree.toJSON(), null);
    assert.deepEqual(card.calls.done, [], 'not marked as done: it may come back next week');
  } finally { await unmount(card.tree); }
});

test('a dare that could not be sent says why and stays on screen to try again; a dare that fails the checks is never sent', async () => {
  const offline = await renderCard({ sendFails: true });
  try {
    await act(() => button(offline.tree, 'Send dare 😈').props.onPress());
    await flush();
    assert.equal(offline.screen.calls.alerts[0][0], 'Dare not sent');
    assert.match(offline.said(), /😈 Dare Sam!/);
    assert.deepEqual(offline.calls.done, []);
  } finally { await unmount(offline.tree); }

  const blocked = await renderCard({ blockedWord: "That word isn't allowed" });
  try {
    await act(() => button(blocked.tree, 'Send dare 😈').props.onPress());
    await flush();
    assert.deepEqual(blocked.calls.sent, []);
    assert.equal(blocked.screen.calls.alerts[0][1], "That word isn't allowed");
  } finally { await unmount(blocked.tree); }
});

test('no card with no friend to dare (or a dare already sent), and nothing is checked until Home is on screen', async () => {
  const none = await renderCard({ friend: null });
  try { assert.equal(none.tree.toJSON(), null); } finally { await unmount(none.tree); }
  for (const waiting of [{ watch: false }, { startupDone: false }]) {
    const later = await renderCard(waiting);
    try {
      assert.equal(later.tree.toJSON(), null);
      assert.equal(later.calls.checked, 0);
    } finally { await unmount(later.tree); }
  }
});

test('Dare a friend opens with the dare from the card filled in and the friend picked – and it can still be changed', async () => {
  const sent = [];
  const screen = loadScreen('src/app/(app)/dare-friend.tsx', {
    'expo-router': { router: { back() {} }, useLocalSearchParams: () => ({ to: 'sam', text: 'Show me your shoes right now 👟' }) },
    '@/lib/chat': { sendDareTo: async (...args) => { sent.push(args); } },
    '@/lib/dareSafety': { checkDare: () => null },
    '@/lib/friends': { fetchFriends: async () => [SAM, { id: 'bo', username: 'bo', display_name: 'Bo' }] },
    '@/lib/invite': { inviteFriends() {} },
    '@/theme': { colors: {}, font: {}, radius: {}, space: {}, keyboardAppearance: 'dark' },
  });
  const tree = await renderScreen(screen);
  try {
    await flush();
    const box = () => tree.root.findAllByType('TextInput')[0];
    assert.equal(box().props.value, 'Show me your shoes right now 👟');
    await act(() => button(tree, 'Send dare 😈').props.onPress());
    await flush();
    assert.deepEqual(JSON.parse(JSON.stringify(sent)), [['alice', ['sam'], 'Show me your shoes right now 👟']]);
    await act(() => box().props.onChangeText('Do a cartwheel'));
    assert.equal(box().props.value, 'Do a cartwheel');
  } finally { await unmount(tree); }
});
