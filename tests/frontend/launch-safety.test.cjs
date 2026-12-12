// Launch safety in the app (supabase/migrations/20261220000000_launch_safety.sql):
// - Following someone under 18 (or a private account) gives 'requested' from the server: the app says "Follow
//   request sent" and shows "Requested", never "Following" or "Friends". (Before follows: 'pending'.)
// - Community dare ideas only run after the Peekaboo team checked them: the Dare ideas screen says so.
const test = require('node:test');
const assert = require('node:assert/strict');
const { React, loadScreen, renderScreen, act, button, textOf, unmount, host, followsLib, followsServer, noFollowsServer } = require('./harness.cjs');

// ---------------------------------------------------------------------------
// Adding a friend
// ---------------------------------------------------------------------------

function friendsLib(answer) {
  const calls = [];
  const screen = loadScreen('src/lib/friends.ts', {
    './supabase': { supabase: { rpc: async (name, args) => { calls.push([name, args]); return answer(); } } },
  });
  return { lib: screen.exports, calls };
}

test('sendFriendRequest passes on the server answer, and anything but "accepted" counts as a request', async () => {
  let reply = { data: 'pending', error: null };
  const { lib, calls } = friendsLib(() => reply);
  assert.equal(await lib.sendFriendRequest('teen'), 'pending');
  // (The library runs in its own sandbox, so compare the plain values.)
  assert.deepEqual(JSON.parse(JSON.stringify(calls)), [['send_friend_request', { target: 'teen' }]]);
  reply = { data: 'accepted', error: null };
  assert.equal(await lib.sendFriendRequest('adult'), 'accepted');
  reply = { data: null, error: null };
  assert.equal(await lib.sendFriendRequest('odd'), 'pending');
  reply = { data: null, error: new Error('You cannot add this user') };
  await assert.rejects(lib.sendFriendRequest('blocked'), /cannot add/);
});

// The Follow button with the real lib/follows.ts. `answer` is what the server's follow() says, or `oldServer` for a
// server without follows (then the old send_friend_request answers 'pending' or 'accepted').
function followButton({ answer, oldServer }) {
  const calls = { sent: [], toasts: [], reloads: 0 };
  const server = followsServer({ rpcs: { follow: async (args) => { calls.sent.push(args.target); return { data: answer }; } } });
  const follows = followsLib(
    { sendFriendRequest: async (id) => { calls.sent.push(id); return oldServer; } },
    oldServer ? noFollowsServer() : server,
  );
  const screen = loadScreen('src/components/FollowButton.tsx', {
    '@/components/Overlays': { useOverlays: () => ({ showToast: (text) => calls.toasts.push(text), showOptions: () => {} }) },
    '@/lib/follows': follows,
  });
  const { FollowButton } = screen.exports;
  // Like the profile screen: after a tap it loads the relation again from the server. Here the next load still
  // says "none", like during the 7-day wait after a no, when the server saved nothing: the button keeps the answer.
  screen.Component = function Profile() {
    const [relation] = React.useState({ kind: 'none' });
    return React.createElement(FollowButton, { person: { id: 'teen', username: 'teen' }, relation, onChanged: () => { calls.reloads++; } });
  };
  return { screen, calls };
}

test('Following someone under 18 or a private account (server says "requested") shows "Follow request sent" and then "Requested"', async () => {
  const { screen, calls } = followButton({ answer: 'requested' });
  const tree = await renderScreen(screen);
  try {
    await act(() => button(tree, 'Follow').props.onPress());
    assert.deepEqual(calls.sent, ['teen']);
    assert.deepEqual(calls.toasts, ['Follow request sent 💌']);
    assert.equal(calls.reloads, 1);
    assert.ok(button(tree, 'Requested'), 'the button says Requested');
    assert.equal(button(tree, 'Following'), undefined);
    assert.equal(button(tree, 'Friends'), undefined);
    assert.equal(button(tree, 'Follow'), undefined);
  } finally { await unmount(tree); }
});

test('An unexpected answer from the server counts as a request, never "Following"', async () => {
  const { screen, calls } = followButton({ answer: 'something new' });
  const tree = await renderScreen(screen);
  try {
    await act(() => button(tree, 'Follow').props.onPress());
    assert.deepEqual(calls.toasts, ['Follow request sent 💌']);
    assert.ok(button(tree, 'Requested'));
  } finally { await unmount(tree); }
});

test('Following an adult with a public account (server says "following") counts at once', async () => {
  const { screen, calls } = followButton({ answer: 'following' });
  const tree = await renderScreen(screen);
  try {
    await act(() => button(tree, 'Follow').props.onPress());
    assert.deepEqual(calls.toasts, ["You're following @teen"]);
    assert.ok(button(tree, 'Following'));
    assert.equal(button(tree, 'Requested'), undefined);
  } finally { await unmount(tree); }
});

test('Following back (server says "friends") makes you friends', async () => {
  const { screen, calls } = followButton({ answer: 'friends' });
  const tree = await renderScreen(screen);
  try {
    await act(() => button(tree, 'Follow').props.onPress());
    assert.deepEqual(calls.toasts, ['You and @teen are friends now! 🎉']);
    assert.ok(button(tree, 'Friends'));
  } finally { await unmount(tree); }
});

test('A server without follows yet: Follow sends the old friend request, and "pending" still shows Requested', async () => {
  const pending = followButton({ oldServer: 'pending' });
  let tree = await renderScreen(pending.screen);
  try {
    await act(() => button(tree, 'Follow').props.onPress());
    assert.deepEqual(pending.calls.sent, ['teen']);
    assert.deepEqual(pending.calls.toasts, ['Follow request sent 💌']);
    assert.ok(button(tree, 'Requested'));
  } finally { await unmount(tree); }
  const accepted = followButton({ oldServer: 'accepted' });
  tree = await renderScreen(accepted.screen);
  try {
    await act(() => button(tree, 'Follow').props.onPress());
    assert.deepEqual(accepted.calls.toasts, ['You and @teen are friends now! 🎉']);
    assert.ok(button(tree, 'Friends'));
  } finally { await unmount(tree); }
});

