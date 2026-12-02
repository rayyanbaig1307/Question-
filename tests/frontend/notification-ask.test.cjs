const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, loadPure, act, textOf, button, unmount, host } = require('./harness.cjs');

// 🔔 "Want to know when they reply? 👀" (src/components/NotificationAsk.tsx): our own question, shown right after
// you send something – never on the first launch. "Not now" must NOT show the phone's popup.
const ME = 'alice';
const flush = () => act(async () => { await new Promise((resolve) => setImmediate(resolve)); });

async function renderAsk({ kind = 'ask', allowed = true, live = false } = {}) {
  const calls = { decided: 0, noted: [], allowed: [], settings: 0 };
  const state = { kind, live };
  const outboxListeners = new Set();
  const moments = loadPure('src/lib/moments.ts');
  const screen = loadScreen('src/components/NotificationAsk.tsx', {
    'react-native': {
      ...Object.fromEntries(['View', 'Text', 'Pressable', 'Modal'].map((name) => [name, host(name)])),
      StyleSheet: { create: (value) => value },
      Linking: { openSettings: async () => { calls.settings++; } },
    },
    '@/components/SafeEdge': { SafeEdge: host('SafeEdge') },
    '@/lib/liveAccess': { isLiveNow: () => state.live },
    '@/lib/moments': moments,
    '@/lib/notificationAsk': {
      ...loadPure('src/lib/notificationAsk.ts', {
        '@react-native-async-storage/async-storage': {}, './notificationPrefs': {}, './notifications': {},
      }),
      whatToAsk: async () => { calls.decided++; return state.kind; },
      noteAsked: async (me) => { calls.noted.push(me); },
      allowNotifications: async (me) => { calls.allowed.push(me); return allowed; },
    },
    '@/lib/outbox': { onOutboxDone: (listener) => { outboxListeners.add(listener); return () => outboxListeners.delete(listener); } },
    '@/theme': { colors: {}, font: {}, radius: {}, space: {} },
  });
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.NotificationAsk, { me: ME })); });
  // The card comes a moment after the send: run the waiting timer.
  const wait = async () => { await act(async () => { for (const timer of screen.calls.timers.splice(0)) timer(); }); await flush(); };
  const sent = (what, owner = ME, jobState = 'sent') => act(() => { for (const listener of outboxListeners) listener({ owner, state: jobState, what }); });
  const shown = () => tree.root.findAllByType('Modal').length === 1;
  const words = () => tree.root.findAllByType('Text').map(textOf).join(' | ');
  return { tree, calls, state, moments, screen, wait, sent, shown, words, toasts: screen.calls.toasts };
}

test('nothing is shown when the app opens – only after you send something', async () => {
  const ask = await renderAsk();
  try {
    await ask.wait();
    assert.equal(ask.shown(), false);
    assert.equal(ask.calls.decided, 0, 'the phone is not even checked until there is a moment');
  } finally { await unmount(ask.tree); }
});

test('after a friend request: "Want to know when they add you back?" – Yes shows the phone\'s popup and says they are on', async () => {
  const ask = await renderAsk();
  try {
    await act(() => ask.moments.noteMoment('friend_request'));
    assert.equal(ask.shown(), false, 'not at once: the "sent" toast goes first');
    await ask.wait();
    assert.equal(ask.shown(), true);
    assert.match(ask.words(), /Want to know when they add you back\? 👀/);
    assert.deepEqual(ask.calls.noted, [ME], 'showing it counts as an ask');
    await act(() => button(ask.tree, 'Yes, tell me').props.onPress());
    await flush();
    assert.deepEqual(ask.calls.allowed, [ME]);
    assert.equal(ask.shown(), false);
    assert.match(ask.toasts.at(-1)[0], /Notifications are on 🔔/);
  } finally { await unmount(ask.tree); }
});

test('"Not now": the phone\'s popup is NOT shown (it is still there for another day), and the card goes away', async () => {
  const ask = await renderAsk();
  try {
    await ask.sent({ kind: 'text', friendId: 'bob', body: 'hi' });
    await ask.wait();
    assert.match(ask.words(), /Want to know when they reply\? 👀/);
    await act(() => button(ask.tree, 'Not now').props.onPress());
    assert.equal(ask.shown(), false);
    assert.deepEqual(ask.calls.allowed, []);
    assert.equal(ask.calls.settings, 0);
    assert.equal(ask.toasts.length, 0);
    // Tapping outside the card is "Not now" too.
    ask.state.kind = 'ask';
    await ask.sent({ kind: 'peek', friendIds: ['bob'] });
    await ask.wait();
    assert.equal(ask.shown(), true);
    await act(() => ask.tree.root.findAllByType('Pressable')[0].props.onPress());
    assert.equal(ask.shown(), false);
    assert.deepEqual(ask.calls.allowed, []);
  } finally { await unmount(ask.tree); }
});

test('Yes but "Don\'t Allow" on the phone\'s popup: the card closes quietly', async () => {
  const ask = await renderAsk({ allowed: false });
  try {
    await ask.sent({ kind: 'dare', friendId: 'bob', body: 'sing' });
    await ask.wait();
    await act(() => button(ask.tree, 'Yes, tell me').props.onPress());
    await flush();
    assert.equal(ask.shown(), false);
    assert.equal(ask.toasts.length, 0);
  } finally { await unmount(ask.tree); }
});

test('someone who already said no to the phone\'s popup gets "Open Settings" instead', async () => {
  const ask = await renderAsk({ kind: 'settings' });
  try {
    await ask.sent({ kind: 'voice', friendId: 'bob' });
    await ask.wait();
    assert.match(ask.words(), /Notifications are off for Peekaboo on this phone/);
    await act(() => button(ask.tree, 'Open Settings').props.onPress());
    assert.equal(ask.calls.settings, 1);
    assert.deepEqual(ask.calls.allowed, [], 'the phone\'s popup can\'t be shown again, so it isn\'t tried');
    assert.equal(ask.shown(), false);
  } finally { await unmount(ask.tree); }
});

test('which sends count: messages, peeks, photos, voice notes, dares, group chats – not posts, stories or comments, not failed sends, not someone else\'s', async () => {
  const ask = await renderAsk({ kind: null });
  try {
    const counts = async (what, owner, jobState) => {
      const before = ask.calls.decided;
      await ask.sent(what, owner, jobState);
      await ask.wait();
      return ask.calls.decided > before;
    };
    for (const kind of ['peek', 'chatPhoto', 'text', 'sticker', 'dare', 'voice', 'groupText', 'groupSticker', 'groupDare', 'groupMedia', 'groupVoice']) {
      assert.equal(await counts({ kind }), true, kind);
    }
    for (const kind of ['story', 'post', 'guess', 'comment', 'publicPhoto', 'groupPoll', 'groupGuess']) {
      assert.equal(await counts({ kind }), false, kind);
    }
    assert.equal(await counts({ kind: 'text' }, ME, 'failed'), false, 'a send that failed');
    assert.equal(await counts({ kind: 'text' }, 'someone-else', 'sent'), false, 'another account');
  } finally { await unmount(ask.tree); }
});

test('already allowed (or asked not long ago): no card. While you are live: no card. And only one card at a time', async () => {
  const quiet = await renderAsk({ kind: null });
  try {
    await act(() => quiet.moments.noteMoment('friend_request'));
    await quiet.wait();
    assert.equal(quiet.shown(), false);
    assert.deepEqual(quiet.calls.noted, []);
  } finally { await unmount(quiet.tree); }

  const live = await renderAsk({ live: true });
  try {
    await act(() => live.moments.noteMoment('dare'));
    await live.wait();
    assert.equal(live.shown(), false);
    assert.deepEqual(live.calls.noted, [], 'and it doesn\'t count as an ask');
    // After the live it can show.
    live.state.live = false;
    await act(() => live.moments.noteMoment('dare'));
    await live.wait();
    assert.equal(live.shown(), true);
  } finally { await unmount(live.tree); }

  const one = await renderAsk();
  try {
    await act(() => one.moments.noteMoment('friend_request'));
    await one.sent({ kind: 'text' });
    await one.wait();
    assert.equal(one.calls.decided, 1);
    assert.equal(one.shown(), true);
    await one.sent({ kind: 'text' });
    await one.wait();
    assert.equal(one.calls.decided, 1, 'nothing new while the card is up');
  } finally { await unmount(one.tree); }
});
