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

// ---------------------------------------------------------------------------
// Community dare ideas
// ---------------------------------------------------------------------------

const author = (name) => ({ id: name, username: name, display_name: '', avatar_path: null });
const IDEAS = [
  { id: 'i1', user_id: 'bob', text: 'Wear a silly hat all day', votes: 4, hidden: false, used_on: null, approved_at: '2026-11-04T09:00:00Z', created_at: '2026-11-03', author: author('bob'), mine: false },
  { id: 'i2', user_id: 'cara', text: 'Sing in the shower loudly', votes: 7, hidden: false, used_on: null, approved_at: null, created_at: '2026-11-03', author: author('cara'), mine: true },
  { id: 'i3', user_id: 'dan', text: 'Talk like a pirate all day', votes: 1, hidden: false, used_on: null, approved_at: '2026-11-04T09:00:00Z', created_at: '2026-11-03', author: author('dan'), mine: false },
  // A server without the approval column yet: no approved_at at all.
  { id: 'i4', user_id: 'eve', text: 'Dance in the kitchen for a minute', votes: 3, hidden: false, used_on: null, created_at: '2026-11-03', author: author('eve'), mine: false },
];

function dareIdeas() {
  return loadScreen('src/app/(app)/dare-ideas.tsx', {
    '@/components/Bouncy': { Bouncy: host('Bouncy') },
    '@/components/Overlays': { useOverlays: () => ({ showToast: () => {}, showOptions: () => {} }) },
    '@/lib/communityDares': {
      deleteIdea: async () => {}, fetchIdeas: async () => IDEAS, IDEA_MAX: 120, IDEA_MIN: 10, MIN_VOTES: 3,
      reportIdea: async () => {}, submitIdea: async () => {}, voteIdea: async () => {},
    },
    '@/lib/safety': { REPORT_REASONS: [] },
  });
}

test('Dare ideas: only checked ideas say "ready to run"; the rest with enough votes wait for the check', async () => {
  const tree = await renderScreen(dareIdeas());
  try {
    await act(async () => {});
    const texts = tree.root.findAllByType('Text').map(textOf);
    const line = (name) => texts.find((t) => t.startsWith(`@${name}`));
    assert.equal(line('bob'), '@bob · 🔥 ready to run');
    assert.equal(line('cara'), '@cara · 👀 waiting for our check');
    assert.equal(line('dan'), '@dan');
    assert.equal(line('eve'), '@eve · 👀 waiting for our check');
    const card = texts.find((t) => t.startsWith('Suggest one.'));
    assert.match(card, /checked by the Peekaboo team/);
    assert.doesNotMatch(texts.join('\n'), /becomes the next day's dare/);
  } finally { await unmount(tree); }
});
