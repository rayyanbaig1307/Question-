const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, act, unmount, button, followsLib, followsServer, noFollowsServer, readSource, loadPure } = require('./harness.cjs');

// 👥 Followers and Following (the owner, 8 Dec 2026). The app part: src/lib/follows.ts (the only place that talks to
// the follow functions of supabase/migrations/20270202000000_follows.sql), the Follow button
// (src/components/FollowButton.tsx) and the Followers | Following lists (src/app/(app)/follows/[id].tsx).
// lib/follows.ts is the real file, run on a pretend server: one WITH follows (followsServer) and one from before
// them (noFollowsServer – then every call does the old friend thing instead). People are invented.

const ALICE = 'alice'; // the person logged in
const person = (id, changes = {}) => ({ id, username: id, display_name: id[0].toUpperCase() + id.slice(1), avatar_path: null, ...changes });
const row = (follower, followee, status = 'accepted') => ({ follower_id: follower, followee_id: followee, status, created_at: '2026-12-08T10:00:00Z' });
const link = (id, requester, addressee, status) => ({ id, requester_id: requester, addressee_id: addressee, status, created_at: '2026-12-07T10:00:00Z', requester: person(requester), addressee: person(addressee) });
const flush = () => act(async () => { await new Promise((resolve) => setImmediate(resolve)); });

// ---------------------------------------------------------------------------
// 1. lib/follows.ts: who is what to you
// ---------------------------------------------------------------------------

test('followRelationFrom: every way two people can be linked, with follows on the server', () => {
  const { followRelationFrom } = followsLib();
  const relation = (rows, links = []) => followRelationFrom(rows, links, true, ALICE, 'bob');
  assert.deepEqual(relation([]), { kind: 'none' });
  assert.deepEqual(relation([row(ALICE, 'bob', 'pending')]), { kind: 'requested' });
  assert.deepEqual(relation([row(ALICE, 'bob')]), { kind: 'following' });
  assert.deepEqual(relation([row('bob', ALICE)]), { kind: 'follows_you' });
  // Follow back = friends.
  assert.deepEqual(relation([row(ALICE, 'bob'), row('bob', ALICE)]), { kind: 'friends' });
  // The friendship row alone says friends too (the server keeps the two in step).
  assert.deepEqual(relation([], [link('f1', ALICE, 'bob', 'accepted')]), { kind: 'friends' });
  // They asked you: Accept / Decline, and the button knows whether you already follow them.
  assert.deepEqual(relation([row('bob', ALICE, 'pending')]), { kind: 'asked_you', youFollow: null });
  assert.deepEqual(relation([row('bob', ALICE, 'pending'), row(ALICE, 'bob')]), { kind: 'asked_you', youFollow: 'following' });
  assert.deepEqual(relation([row('bob', ALICE, 'pending'), row(ALICE, 'bob', 'pending')]), { kind: 'asked_you', youFollow: 'requested' });
  // They follow you and sent a friend request from the older app: following back makes you friends.
  assert.deepEqual(relation([row('bob', ALICE)], [link('r1', 'bob', ALICE, 'pending')]), { kind: 'follows_you', wantsFriends: true, linkId: 'r1', youAsked: false });
  // The same while your own request to follow them waits (their older app can't show it): "Follow back" says yes to
  // their friend request, so nobody is stuck on "Requested".
  assert.deepEqual(relation([row('bob', ALICE), row(ALICE, 'bob', 'pending')], [link('r1', 'bob', ALICE, 'pending')]), { kind: 'follows_you', wantsFriends: true, linkId: 'r1', youAsked: true });
  // Rows about other people don't count.
  assert.deepEqual(relation([row(ALICE, 'cara'), row('cara', ALICE)]), { kind: 'none' });
});

test('followRelationFrom: a server without follows maps the old friend rows (with their ids, for the old way)', () => {
  const { followRelationFrom } = followsLib();
  const relation = (links) => followRelationFrom([], links, false, ALICE, 'bob');
  assert.deepEqual(relation([]), { kind: 'none' });
  assert.deepEqual(relation([link('f1', 'bob', ALICE, 'accepted')]), { kind: 'friends', linkId: 'f1' });
  assert.deepEqual(relation([link('s1', ALICE, 'bob', 'pending')]), { kind: 'requested', linkId: 's1' });
  assert.deepEqual(relation([link('r1', 'bob', ALICE, 'pending')]), { kind: 'asked_you', youFollow: null, linkId: 'r1' });
});

test('noFollowsHere: only "not there yet" and "switched off" mean the old way; any other error is a real one', () => {
  const { noFollowsHere } = followsLib();
  assert.equal(noFollowsHere({ message: 'x' }, 404), true);
  for (const code of ['PGRST202', 'PGRST205', '42883', '42P01', '42501']) assert.equal(noFollowsHere({ code }, 400), true, code);
  for (const code of ['P0001', '23505', 'PGRST301']) assert.equal(noFollowsHere({ code }, 400), false, code);
  assert.equal(noFollowsHere(null, 500), false);
});

// ---------------------------------------------------------------------------
// 2. lib/follows.ts: doing things
// ---------------------------------------------------------------------------

test('followPerson: asks the server with your own id, and passes on its answer – anything odd counts as a request', async () => {
  let reply = 'following';
  let changed = 0;
  const server = followsServer({ rpcs: { follow: async () => ({ data: reply }) } });
  const { followPerson } = followsLib({ friendsChanged: () => { changed += 1; } }, server);
  assert.equal(await followPerson(ALICE, 'bob'), 'following');
  assert.deepEqual(server.calls, [['follow', { target: 'bob', expected_user_id: ALICE }]]);
  assert.equal(changed, 2, 'loads before and after it are told something changed');
  reply = 'friends';
  assert.equal(await followPerson(ALICE, 'bob'), 'friends');
  for (reply of ['requested', null, 'pending', 'accepted']) assert.equal(await followPerson(ALICE, 'bob'), 'requested', String(reply));
});

test('followPerson: a real error from the server is passed on; a server without follows sends the old friend request', async () => {
  const refused = followsServer({ rpcs: { follow: async () => ({ data: null, error: { code: 'P0001', message: 'You cannot follow this person' }, status: 400 }) } });
  await assert.rejects(followsLib({}, refused).followPerson(ALICE, 'bob'), { message: 'You cannot follow this person' });

  const sent = [];
  const old = (answer) => followsLib({ sendFriendRequest: async (id) => { sent.push(id); return answer; } }, noFollowsServer());
  assert.equal(await old('pending').followPerson(ALICE, 'bob'), 'requested');
  assert.equal(await old('accepted').followPerson(ALICE, 'cara'), 'friends');
  assert.deepEqual(sent, ['bob', 'cara']);
});

test('answerFollowRequest, unfollowPerson and removeFollower: the right server function, or the old friend row', async () => {
  let answer = 'friends';
  const server = followsServer({ rpcs: { answer_follow_request: async () => ({ data: answer }) } });
  const lib = followsLib({}, server);
  assert.equal(await lib.answerFollowRequest(ALICE, 'bob', true), 'friends');
  answer = 'accepted';
  assert.equal(await lib.answerFollowRequest(ALICE, 'bob', true), 'accepted');
  assert.equal(await lib.answerFollowRequest(ALICE, 'bob', false), 'declined');
  await lib.unfollowPerson(ALICE, 'bob');
  await lib.removeFollower(ALICE, 'cara');
  assert.deepEqual(server.calls, [
    ['answer_follow_request', { follower: 'bob', accept: true, expected_user_id: ALICE }],
    ['answer_follow_request', { follower: 'bob', accept: true, expected_user_id: ALICE }],
    ['answer_follow_request', { follower: 'bob', accept: false, expected_user_id: ALICE }],
    ['unfollow', { target: 'bob', expected_user_id: ALICE }],
    ['remove_follower', { follower: 'cara', expected_user_id: ALICE }],
  ]);

  // Without follows: the old request is answered by its id; an old row is removed by its id.
  const done = [];
  const old = followsLib({
    respondToRequest: async (id, yes) => { done.push(['answer', id, yes]); },
    removeFriendLink: async (id) => { done.push(['remove', id]); },
  }, noFollowsServer());
  assert.equal(await old.answerFollowRequest(ALICE, 'bob', true, { kind: 'asked_you', youFollow: null, linkId: 'r1' }), 'friends');
  assert.equal(await old.answerFollowRequest(ALICE, 'bob', false, { kind: 'asked_you', youFollow: null, linkId: 'r2' }), 'declined');
  await assert.rejects(old.answerFollowRequest(ALICE, 'bob', true, { kind: 'none' }), /That request is gone/);
  await old.unfollowPerson(ALICE, 'bob', { kind: 'friends', linkId: 'f1' });
  await old.removeFollower(ALICE, 'cara', { kind: 'friends', linkId: 'f2' });
  assert.deepEqual(done, [['answer', 'r1', true], ['answer', 'r2', false], ['remove', 'f1'], ['remove', 'f2']]);
});

// ---------------------------------------------------------------------------
// 3. lib/follows.ts: loading
// ---------------------------------------------------------------------------

test('fetchFollowState: your follows both ways, the people asking you and the people you asked', async () => {
  const follows = (steps) => {
    const pending = steps.some(([name, column, value]) => name === 'eq' && column === 'status' && value === 'pending');
    if (steps.some(([name, column]) => name === 'eq' && column === 'follower_id')) {
      // Yours: Bob (accepted) and Dan (waiting), with their profiles.
      return [{ ...row(ALICE, 'bob'), person: person('bob') }, { ...row(ALICE, 'dan', 'pending'), person: person('dan') }];
    }
    if (pending) return [{ ...row('eve', ALICE, 'pending'), person: person('eve') }];
    return [row('bob', ALICE), row('cara', ALICE), row('eve', ALICE, 'pending')];
  };
  const server = followsServer({ tables: { follows } });
  const lib = followsLib({ fetchMyFriendLinks: async () => [link('f1', ALICE, 'bob', 'accepted')] }, server);
  const state = await lib.fetchFollowState(ALICE);
  assert.equal(state.follows, true);
  assert.deepEqual(state.requests.map((request) => request.person.id), ['eve']);
  assert.deepEqual(state.waiting.map((request) => request.person.id), ['dan']);
  assert.ok(state.rows.every((each) => !('person' in each)), 'the rows are kept without profiles');
  assert.deepEqual(lib.relationIn(state, ALICE, 'bob'), { kind: 'friends' });
  assert.deepEqual(lib.relationIn(state, ALICE, 'cara'), { kind: 'follows_you' });
  assert.deepEqual(lib.relationIn(state, ALICE, 'dan'), { kind: 'requested' });
  assert.deepEqual(lib.relationIn(state, ALICE, 'eve'), { kind: 'asked_you', youFollow: null });
  assert.equal(lib.followedCount(state, ALICE), 2);
  assert.deepEqual(lib.friendsIn(state, ALICE).map((friend) => friend.id), ['bob']);
  // The profile embeds name their foreign key (two run between follows and profiles).
  const selects = server.queries.map(([, steps]) => steps.find(([name]) => name === 'select')[1]);
  assert.ok(selects.some((text) => text.includes('profiles!follows_followee_id_fkey')));
  assert.ok(selects.some((text) => text.includes('profiles!follows_follower_id_fkey')));
});

test('fetchFollowState: a server without follows gives your old friend rows, with friend requests as the requests', async () => {
  const links = [link('f1', ALICE, 'bob', 'accepted'), link('r1', 'eve', ALICE, 'pending'), link('s1', ALICE, 'dan', 'pending')];
  const lib = followsLib({ fetchMyFriendLinks: async () => links }, noFollowsServer());
  const state = await lib.fetchFollowState(ALICE);
  assert.equal(state.follows, false);
  assert.deepEqual(state.rows, []);
  assert.deepEqual(state.requests.map((request) => request.person.id), ['eve']);
  assert.deepEqual(state.waiting.map((request) => request.person.id), ['dan']);
  assert.equal(lib.followedCount(state, ALICE), 2, 'your friends and the requests you sent');
});

test('fetchCircleIds: you, your friends and the people you follow – each once; who you follow failing never empties the feed', async () => {
  const server = followsServer({ tables: { follows: [{ followee_id: 'bob' }, { followee_id: 'gus' }] } });
  const lib = followsLib({ fetchFriendIds: async () => ['bob', 'cara'] }, server);
  assert.deepEqual(await lib.fetchCircleIds(ALICE), { circle: [ALICE, 'bob', 'cara', 'gus'], friends: ['bob', 'cara'] });
  const old = followsLib({ fetchFriendIds: async () => ['bob'] }, noFollowsServer());
  assert.deepEqual(await old.fetchCircleIds(ALICE), { circle: [ALICE, 'bob'], friends: ['bob'] });
});

test('fetchFollowCounts and fetchProfileAbout: the server\'s numbers and words, or "can\'t say" on an older server', async () => {
  const about = { bio: 'hi there', song: { title: 'Tessa', artist: 'Steve', artwork_url: 'https://a/b.jpg', preview_url: 'https://a/b.m4a', link_url: 'https://music.apple.com/x' }, hidden: false };
  let counts = { followers: 1, following: '12' };
  let answer = about;
  const lib = followsLib({}, followsServer({ rpcs: { follow_counts: async () => ({ data: counts }), profile_about: async () => ({ data: answer }) } }));
  assert.deepEqual(await lib.fetchFollowCounts('bob'), { followers: 1, following: 12 });
  counts = null;
  assert.equal(await lib.fetchFollowCounts('bob'), null, 'blocked: no numbers');
  assert.deepEqual(await lib.fetchProfileAbout('bob'), {
    bio: 'hi there',
    song: { song_title: 'Tessa', song_artist: 'Steve', song_artwork_url: 'https://a/b.jpg', song_preview_url: 'https://a/b.m4a', song_link_url: 'https://music.apple.com/x' },
    hidden: false,
  });
  answer = { bio: null, song: null, hidden: true };
  assert.deepEqual(await lib.fetchProfileAbout('bob'), { bio: '', song: null, hidden: true });
  answer = null;
  assert.equal(await lib.fetchProfileAbout('bob'), null);

  const old = followsLib({}, noFollowsServer());
  assert.equal(await old.fetchFollowCounts('bob'), null);
  assert.equal(await old.fetchProfileAbout('bob'), undefined, 'undefined: use the profile itself');
});

test('fetchFollowList: one page with profiles, in the server\'s order; the next page starts exactly where it stopped', async () => {
  const listed = Array.from({ length: 50 }, (_, at) => ({ id: `p${String(at).padStart(2, '0')}`, since: `2026-12-08T10:00:${String(59 - at).padStart(2, '0')}.123Z`, you_follow: at === 0 ? 'following' : at === 1 ? 'requested' : null }));
  let page = listed;
  const server = followsServer({
    rpcs: { followers_of: async () => ({ data: page }), following_of: async () => ({ data: null }) },
    // The profiles come back in any order; one has gone (deleted) and is left out.
    tables: { profiles: listed.slice(1).reverse().map((each) => person(each.id)) },
  });
  const lib = followsLib({}, server);
  const first = await lib.fetchFollowList('bob', 'followers');
  assert.equal(first.people.length, 49);
  assert.deepEqual(first.people.slice(0, 2).map((each) => [each.person.id, each.youFollow]), [['p01', 'requested'], ['p02', null]]);
  assert.deepEqual(first.next, { beforeAt: listed[49].since, beforeId: 'p49' });
  assert.deepEqual(server.calls[0], ['followers_of', { person: 'bob', how_many: 50, before_at: null, before_id: null }]);

  page = listed.slice(0, 3);
  const second = await lib.fetchFollowList('bob', 'followers', first.next);
  assert.deepEqual(server.calls[1], ['followers_of', { person: 'bob', how_many: 50, before_at: listed[49].since, before_id: 'p49' }]);
  assert.equal(second.next, null, 'a short page is the last one');

  // Not allowed to see it: null.
  assert.equal(await lib.fetchFollowList('bob', 'following'), null);
  page = [];
  assert.deepEqual(await lib.fetchFollowList('bob', 'followers'), { people: [], next: null });

  // Without follows: their friends, in both lists.
  const old = followsLib({ fetchFriendsOf: async () => [person('zoe')] }, noFollowsServer());
  assert.deepEqual(await old.fetchFollowList('bob', 'following'), { people: [{ person: person('zoe'), since: '', youFollow: null }], next: null });
  assert.deepEqual(await old.fetchFollowList('bob', 'following', { beforeAt: 'x', beforeId: 'y' }), { people: [], next: null });
});

test('the words: toasts after Follow, "Follower" for one, and what unfollowing a friend means', () => {
  const lib = followsLib();
  assert.equal(lib.followToast('requested', 'bob'), 'Follow request sent 💌');
  assert.equal(lib.followToast('following', 'bob'), "You're following @bob");
  assert.equal(lib.followToast('friends', 'bob'), 'You and @bob are friends now! 🎉');
  assert.deepEqual([0, 1, 2].map(lib.followersWord), ['Followers', 'Follower', 'Followers']);
  assert.match(lib.UNFOLLOW_FRIEND_WORDS, /you stop being friends/);
  assert.match(lib.UNFOLLOW_FRIEND_WORDS, /They can still follow you/);
});

// ---------------------------------------------------------------------------
// 4. The Follow button
// ---------------------------------------------------------------------------

function followButton(relation, { rpcs = {}, friends = {}, small } = {}) {
  const sheets = [];
  const toasts = [];
  const server = followsServer({ rpcs });
  const screen = loadScreen('src/components/FollowButton.tsx', {
    '@/components/Overlays': { useOverlays: () => ({ showToast: (text) => toasts.push(text), showOptions: (sheet) => sheets.push(sheet) }) },
    '@/lib/follows': followsLib(friends, server),
  });
  let changed = 0;
  screen.Component = () => React.createElement(screen.exports.FollowButton, { person: person('bob'), relation, onChanged: () => { changed += 1; }, small });
  return { screen, server, sheets, toasts, changed: () => changed };
}
async function draw(setup) {
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(setup.screen.Component)); });
  return tree;
}
const titles = (tree) => tree.root.findAllByType('Button').map((node) => node.props.title);

test('A small Follow button (in a row next to a name) fits: one line, text grows at most 1.3 times, it may get narrower', async () => {
  const kinds = [{ kind: 'none' }, { kind: 'follows_you', wantsFriends: true, linkId: 'r1' }, { kind: 'requested' }, { kind: 'following' }, { kind: 'friends' }, { kind: 'asked_you', youFollow: null }];
  for (const relation of kinds) {
    for (const small of [true, false]) {
      const tree = await draw(followButton(relation, { small }));
      try {
        const fits = tree.root.findAllByType('Button').map((node) => node.props.fit === true);
        assert.ok(fits.length > 0);
        assert.deepEqual(fits, fits.map(() => small), `${relation.kind} small=${small}`);
      } finally { await unmount(tree); }
    }
  }
  // The real Button: `fit` puts the title on one line with a cap on big text, and lets the button shrink.
  const real = loadScreen('src/components/Button.tsx', { '@/components/Bouncy': { Bouncy: (props) => React.createElement('Bouncy', props, props.children) } });
  for (const fit of [true, false]) {
    let tree;
    await act(async () => { tree = renderer.create(React.createElement(real.exports.Button, { title: 'Follow back', onPress() {}, small: true, fit })); });
    try {
      const text = tree.root.findAllByType('Text')[0];
      assert.equal(text.props.numberOfLines, fit ? 1 : undefined);
      assert.equal(text.props.maxFontSizeMultiplier, fit ? 1.3 : undefined);
      const shrinks = [tree.root.findByType('Bouncy').props.style].flat(Infinity).some((part) => part && part.flexShrink === 1);
      assert.equal(shrinks, fit);
    } finally { await unmount(tree); }
  }
});

test('Follow button: what it says for each relation, and to a screen reader', async () => {
  const cases = [
    [{ kind: 'none' }, ['Follow'], ['Follow @bob']],
    [{ kind: 'follows_you' }, ['Follow back'], ['Follow @bob back']],
    [{ kind: 'requested' }, ['Requested'], ['Requested to follow @bob. Tap to cancel']],
    [{ kind: 'following' }, ['Following'], ['Following @bob. Tap for options']],
    [{ kind: 'friends' }, ['Friends'], ['Friends with @bob. Tap for options']],
    [{ kind: 'asked_you', youFollow: null }, ['Accept', 'Decline'], ["Accept @bob's follow request", "Decline @bob's follow request"]],
  ];
  for (const [relation, words, labels] of cases) {
    const tree = await draw(followButton(relation));
    try {
      assert.deepEqual(titles(tree), words, relation.kind);
      assert.deepEqual(tree.root.findAllByType('Button').map((node) => node.props.accessibilityLabel), labels, relation.kind);
    } finally { await unmount(tree); }
  }
});

test('Follow button: Follow shows what the server answered – Requested, Following or Friends – and says so', async () => {
  for (const [answer, title, toast] of [
    ['requested', 'Requested', 'Follow request sent 💌'],
    ['following', 'Following', "You're following @bob"],
    ['friends', 'Friends', 'You and @bob are friends now! 🎉'],
  ]) {
    const setup = followButton({ kind: 'none' }, { rpcs: { follow: async () => ({ data: answer }) } });
    const tree = await draw(setup);
    try {
      await act(() => button(tree, 'Follow').props.onPress());
      assert.deepEqual(titles(tree), [title], answer);
      assert.deepEqual(setup.toasts, [toast]);
      assert.equal(setup.changed(), 1);
    } finally { await unmount(tree); }
  }
});

test('Follow button: Requested asks before canceling; Following and Friends ask before Unfollow – Friends says it ends the friendship', async () => {
  const cases = [
    [{ kind: 'requested' }, 'Requested', 'Cancel your follow request to @bob?', 'Cancel request', 'Request canceled', false],
    [{ kind: 'following' }, 'Following', '@bob', 'Unfollow', 'Unfollowed @bob', false],
    [{ kind: 'friends' }, 'Friends', '@bob', 'Unfollow', "Unfollowed @bob. You're not friends any more.", true],
  ];
  for (const [relation, title, sheetTitle, option, toast, warns] of cases) {
    const setup = followButton(relation);
    const tree = await draw(setup);
    try {
      await act(() => button(tree, title).props.onPress());
      assert.equal(setup.server.calls.length, 0, 'nothing happens until you choose');
      const [sheet] = setup.sheets;
      assert.equal(sheet.title, sheetTitle);
      assert.equal(sheet.message !== undefined && /stop being friends/.test(sheet.message), warns, title);
      assert.deepEqual(JSON.parse(JSON.stringify(sheet.options.map((choice) => [choice.label, choice.destructive]))), [[option, true]]);
      await act(() => sheet.options[0].onPress());
      assert.deepEqual(setup.server.calls, [['unfollow', { target: 'bob', expected_user_id: ALICE }]]);
      assert.deepEqual(setup.toasts, [toast]);
    } finally { await unmount(tree); }
  }
});

test('Follow button: Accept says who follows you now (or that you are friends); Decline says so; a failure says why', async () => {
  for (const [answer, toast] of [['accepted', '@bob follows you now'], ['friends', 'You and @bob are friends now! 🎉']]) {
    const setup = followButton({ kind: 'asked_you', youFollow: null }, { rpcs: { answer_follow_request: async () => ({ data: answer }) } });
    const tree = await draw(setup);
    try {
      await act(() => button(tree, 'Accept').props.onPress());
      assert.deepEqual(setup.toasts, [toast]);
    } finally { await unmount(tree); }
  }
  const setup = followButton({ kind: 'asked_you', youFollow: null }, { small: true, rpcs: { answer_follow_request: async () => ({ data: 'declined' }) } });
  const tree = await draw(setup);
  try {
    assert.deepEqual(titles(tree), ['Accept', '✕']);
    await act(() => button(tree, '✕').props.onPress());
    assert.deepEqual(setup.server.calls, [['answer_follow_request', { follower: 'bob', accept: false, expected_user_id: ALICE }]]);
    assert.deepEqual(setup.toasts, ['Request declined']);
  } finally { await unmount(tree); }

  const failing = followButton({ kind: 'none' }, { rpcs: { follow: async () => ({ data: null, error: { code: 'P0001', message: 'Slow down a little' }, status: 400 }) } });
  const failed = await draw(failing);
  try {
    await act(() => button(failed, 'Follow').props.onPress());
    assert.deepEqual(failing.screen.calls.alerts.at(-1).slice(0, 2), ['Oops', 'Slow down a little']);
    assert.deepEqual(titles(failed), ['Follow'], 'still Follow');
    assert.equal(failing.changed(), 0);
  } finally { await unmount(failed); }
});

// ---------------------------------------------------------------------------
// 5. Followers | Following (follows/[id].tsx)
// ---------------------------------------------------------------------------

function listScreen({ id = ALICE, list, pages = {}, state = { follows: true, links: [], rows: [], requests: [], waiting: [] }, profiles = {}, birthday = '1990-01-01' } = {}) {
  const calls = { lists: [], removed: [], sheets: [], toasts: [], loads: 0 };
  const screen = loadScreen('src/app/(app)/follows/[id].tsx', {
    'expo-router': {
      router: { push() {} },
      useLocalSearchParams: () => ({ id, list }),
      // Runs once, like a screen coming into view.
      useFocusEffect: (effect) => React.useEffect(() => effect(), [effect]),
    },
    '@/components/Bouncy': { Bouncy: (props) => React.createElement('Bouncy', props, props.children) },
    '@/components/PersonRow': { PersonRow: (props) => React.createElement('PersonRow', props, props.right) },
    '@/components/Overlays': { useOverlays: () => ({ showToast: (text) => calls.toasts.push(text), showOptions: (sheet) => calls.sheets.push(sheet) }) },
    '@/lib/follows': {
      ...followsLib(),
      fetchFollowList: async (who, which, after) => {
        calls.lists.push([who, which, after ?? null]);
        const found = pages[which];
        return typeof found === 'function' ? found(after) : found;
      },
      fetchFollowState: async () => { calls.loads += 1; return state; },
      removeFollower: async (me, follower) => { calls.removed.push([me, follower]); },
    },
    '@/lib/profiles': { fetchProfile: async (who) => person(who, profiles[who]) },
    '@/lib/plus': { usePlusFor() {} },
    // Your birthday (for what "Remove follower" says): an adult unless the test says otherwise.
    '@/lib/birthday': { fetchMyBirthday: async () => { calls.birthdays = (calls.birthdays ?? 0) + 1; return birthday; } },
    '@/lib/invite': { isAdultBirthday: (day) => !!day && day <= '2008-12-08' },
  });
  return { screen, calls };
}
async function openList(setup) {
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(setup.screen.Component)); });
  await flush();
  return tree;
}
const listed = (tree) => tree.root.findAllByType('PersonRow').map((node) => node.props.person.id);
const tabs = (tree) => tree.root.findAllByType('Bouncy').map((node) => [node.props.accessibilityLabel, node.props.accessibilityState.selected]);

test('Followers | Following: two tabs, each person with a Follow button; on your own followers list "•••" offers Remove', async () => {
  const entry = (who, youFollow = null) => ({ person: person(who), since: '2026-12-08T10:00:00.000Z', youFollow });
  const state = { follows: true, links: [], rows: [row('bob', ALICE), row(ALICE, 'bob'), row('cara', ALICE)], requests: [], waiting: [] };
  const setup = listScreen({ list: 'followers', state, pages: { followers: { people: [entry('bob', 'following'), entry('cara')], next: null }, following: { people: [entry('bob', 'following')], next: null } } });
  const tree = await openList(setup);
  try {
    assert.equal(tree.root.findAll((node) => node.type === 'View' && node.props.accessibilityRole === 'tablist').length, 1);
    assert.deepEqual(tabs(tree), [['Followers', true], ['Following', false]]);
    assert.deepEqual(listed(tree), ['bob', 'cara']);
    // Each row's button knows the relation from your own follows.
    assert.deepEqual(tree.root.findAllByType('FollowButton').map((node) => node.props.relation.kind), ['friends', 'follows_you']);
    // The button side takes at most a bit over half the row, so the name keeps room on a small phone or with big text.
    const rightSide = tree.root.findAllByType('PersonRow')[0].props.right;
    assert.deepEqual([rightSide.props.style].flat().reduce((all, part) => ({ ...all, ...part }), {}).maxWidth, '55%');
    assert.ok(tree.root.findAllByType('FollowButton').every((node) => node.props.small === true));
    const more = tree.root.findAll((node) => node.type === 'Pressable' && /remove follower$/.test(node.props.accessibilityLabel ?? ''));
    assert.deepEqual(more.map((node) => node.props.accessibilityLabel), ['More for @bob: remove follower', 'More for @cara: remove follower']);

    // Remove a friend: it says the friendship ends too; nothing happens until you choose.
    await act(() => more[0].props.onPress());
    let sheet = setup.calls.sheets.at(-1);
    assert.equal(sheet.title, 'Remove @bob?');
    // A public adult account: it says what really happens – they can follow again, and you'd be friends again.
    assert.equal(sheet.message, "They won't be told. You stop being friends now: no more chats or peeks. Your account is public, so they can follow you again – and if you still follow them, you'll be friends again. To stop them for good, block them.");
    assert.deepEqual(setup.calls.removed, []);
    // Remove someone who only follows you.
    await act(() => more[1].props.onPress());
    sheet = setup.calls.sheets.at(-1);
    // Your account is public (and you're an adult): they can follow you again at once – it never promises more.
    assert.equal(sheet.message, "They won't be told. Your account is public, so they can follow you again. To stop them for good, block them.");
    assert.deepEqual(JSON.parse(JSON.stringify(sheet.options.map((choice) => [choice.label, choice.destructive]))), [['Remove follower', true]]);
    await act(() => sheet.options[0].onPress());
    await flush();
    assert.deepEqual(setup.calls.removed, [[ALICE, 'cara']]);
    assert.deepEqual(setup.calls.toasts, ['Removed @cara from your followers']);

    // The Following tab: no Remove there.
    await act(() => tree.root.findAllByType('Bouncy')[1].props.onPress());
    await flush();
    assert.deepEqual(tabs(tree), [['Followers', false], ['Following', true]]);
    assert.deepEqual(listed(tree), ['bob']);
    assert.equal(tree.root.findAll((node) => node.type === 'Pressable' && /remove follower$/.test(node.props.accessibilityLabel ?? '')).length, 0);
  } finally { await unmount(tree); }
});

test('Remove follower on a PRIVATE account: they won\'t see your posts and stories any more', async () => {
  const entry = (who) => ({ person: person(who), since: '2026-12-08T10:00:00.000Z', youFollow: null });
  const state = { follows: true, links: [], rows: [row('cara', ALICE)], requests: [], waiting: [] };
  const setup = listScreen({ list: 'followers', state, profiles: { [ALICE]: { is_private: true } }, pages: { followers: { people: [entry('cara')], next: null } } });
  const tree = await openList(setup);
  try {
    const more = tree.root.findAll((node) => node.type === 'Pressable' && /remove follower$/.test(node.props.accessibilityLabel ?? ''));
    await act(() => more[0].props.onPress());
    assert.equal(setup.calls.sheets.at(-1).message, "They won't be told. They won't see your posts and stories any more. You won't get a new follow request from them for 7 days, and they can only follow you again if you say yes.");
  } finally { await unmount(tree); }
});

test('Remove follower: the words never promise more than the server does (public adult, under 18, private, friends)', async () => {
  // The words on their own (follows/[id].tsx).
  const { removeFollowerWords } = listScreen().screen.exports;
  assert.equal(removeFollowerWords(false, false, false), "They won't be told. Your account is public, so they can follow you again. To stop them for good, block them.");
  assert.match(removeFollowerWords(true, false, false), /^They won't be told\. You stop being friends now: no more chats or peeks\. .*if you still follow them, you'll be friends again\. To stop them for good, block them\.$/);
  // Under 18 (or no birthday) on a public account: their yes is needed again, and "Everyone" posts stay public.
  assert.equal(removeFollowerWords(false, false, true), "They won't be told. They won't see your stories any more. Your account is public, so anyone can still see your posts for Everyone. You won't get a new follow request from them for 7 days, and they can only follow you again if you say yes.");
  assert.equal(removeFollowerWords(true, true, true), "They won't be told. You stop being friends now: no more chats or peeks. They won't see your posts and stories any more. You won't get a new follow request from them for 7 days, and they can only follow you again if you say yes.");
  for (const friends of [true, false]) {
    for (const [mePrivate, needsYes] of [[false, false], [false, true], [true, true]]) {
      const words = removeFollowerWords(friends, mePrivate, needsYes);
      // A public adult never hears "only with your yes"; anyone who needs a yes never hears "block them".
      assert.equal(/say yes/.test(words), needsYes, words);
      assert.equal(/block them/.test(words), !needsYes, words);
      assert.equal(/stop being friends/.test(words), friends, words);
      assert.ok(words.length < 320, 'short');
    }
  }
  // On the screen: a public account under 18 (or with no birthday) gets the "your yes" words.
  for (const birthday of ['2012-05-01', null]) {
    const entry = (who) => ({ person: person(who), since: '2026-12-08T10:00:00.000Z', youFollow: null });
    const setup = listScreen({ list: 'followers', birthday, state: { follows: true, links: [], rows: [row('cara', ALICE)], requests: [], waiting: [] }, pages: { followers: { people: [entry('cara')], next: null } } });
    const tree = await openList(setup);
    try {
      assert.equal(setup.calls.birthdays, 1, 'your own list asks for your birthday once');
      const more = tree.root.findAll((node) => node.type === 'Pressable' && /remove follower$/.test(node.props.accessibilityLabel ?? ''));
      await act(() => more[0].props.onPress());
      assert.match(setup.calls.sheets.at(-1).message, /they can only follow you again if you say yes\.$/, String(birthday));
    } finally { await unmount(tree); }
  }
  // Someone else's list never asks for your birthday.
  const other = listScreen({ id: 'bob', list: 'followers', pages: { followers: { people: [], next: null } } });
  const tree = await openList(other);
  try { assert.equal(other.calls.birthdays, undefined); } finally { await unmount(tree); }
});

test('Followers | Following: a row with two buttons (Accept + Decline, Follow back + Decline) puts them on their own line, full size', async () => {
  const entry = (who, youFollow = null) => ({ person: person(who), since: '2026-12-08T10:00:00.000Z', youFollow });
  const state = {
    follows: true,
    links: [link('r1', 'bob', ALICE, 'pending')],
    // bob follows you and sent an old friend request; dan asks to follow you (and you follow dan); cara just follows you.
    rows: [row('bob', ALICE), row('dan', ALICE, 'pending'), row(ALICE, 'dan'), row('cara', ALICE)],
    requests: [],
    waiting: [],
  };
  const setup = listScreen({
    list: 'followers',
    state,
    pages: { followers: { people: [entry('bob'), entry('cara')], next: null }, following: { people: [entry('dan', 'following')], next: null } },
  });
  const tree = await openList(setup);
  const rowOf = (who) => tree.root.findAllByType('PersonRow').find((node) => node.props.person.id === who);
  const merged = (node) => [node.props.style].flat(Infinity).reduce((all, part) => ({ ...all, ...part }), {});
  try {
    const buttons = tree.root.findAllByType('FollowButton');
    assert.deepEqual(buttons.map((node) => [node.props.person.id, node.props.relation.kind, node.props.small === true]), [['bob', 'follows_you', false], ['cara', 'follows_you', true]]);
    // bob: not squeezed next to the name (that side is at most 55% of the row) – under it, with the full words.
    assert.equal(rowOf('bob').findAllByType('FollowButton').length, 0);
    // (The nearest real view around a part: the stand-ins wrap each one.)
    const viewAround = (node) => { let up = node.parent; while (up && typeof up.type !== 'string') up = up.parent; return up; };
    const under = viewAround(buttons[0]);
    assert.equal(under.type, 'View');
    assert.ok('paddingBottom' in merged(under) && !('maxWidth' in merged(under)), 'its own line, as wide as the row');
    // The "•••" for Remove stays next to the name, and the two parts make one card.
    assert.equal(rowOf('bob').findAll((node) => node.type === 'Pressable' && node.props.accessibilityLabel === 'More for @bob: remove follower').length, 1);
    const card = viewAround(under);
    assert.ok('borderRadius' in merged(card) && 'backgroundColor' in merged(card));
    assert.ok(card.findAllByType('PersonRow').some((node) => node.props.person.id === 'bob'));
    // cara (one button): next to the name, small, as before.
    assert.equal(rowOf('cara').findAllByType('FollowButton').length, 1);
    // The Following tab: dan asks to follow you (Accept + Decline): under the name too.
    await act(() => tree.root.findAllByType('Bouncy')[1].props.onPress());
    await flush();
    const dan = tree.root.findAllByType('FollowButton');
    assert.deepEqual(dan.map((node) => [node.props.relation.kind, node.props.small === true]), [['asked_you', false]]);
    assert.equal(rowOf('dan').findAllByType('FollowButton').length, 0);
  } finally { await unmount(tree); }
  // The rule itself.
  const { twoFollowButtons } = followsLib();
  assert.equal(twoFollowButtons({ kind: 'asked_you', youFollow: null }), true);
  assert.equal(twoFollowButtons({ kind: 'follows_you', wantsFriends: true, linkId: 'r1' }), true);
  for (const relation of [{ kind: 'follows_you' }, { kind: 'none' }, { kind: 'requested' }, { kind: 'following' }, { kind: 'friends' }]) {
    assert.equal(twoFollowButtons(relation), false, relation.kind);
  }
});

test('Followers | Following: someone else\'s lists have no Remove; you never get a button for yourself; not allowed says why', async () => {
  const entry = (who) => ({ person: person(who), since: '2026-12-08T10:00:00.000Z', youFollow: null });
  const setup = listScreen({ id: 'bob', list: 'following', pages: { following: { people: [entry(ALICE), entry('dan')], next: null }, followers: null } });
  const tree = await openList(setup);
  try {
    assert.deepEqual(tabs(tree), [['Followers', false], ['Following', true]]);
    assert.deepEqual(listed(tree), [ALICE, 'dan']);
    assert.equal(tree.root.findAllByType('FollowButton').length, 1, 'not on your own row');
    assert.equal(tree.root.findAll((node) => node.type === 'Pressable' && /remove follower$/.test(node.props.accessibilityLabel ?? '')).length, 0);
    await act(() => tree.root.findAllByType('Bouncy')[0].props.onPress());
    await flush();
    const empty = tree.root.findByType('EmptyState');
    assert.deepEqual([empty.props.title, empty.props.message], ['Only friends can see this', 'Follow @bob and follow each other to see who they know.']);
  } finally { await unmount(tree); }
});

test('Followers | Following: empty lists say so in plain words; the next page loads near the end, with no one twice', async () => {
  const empty = listScreen({ list: 'followers', pages: { followers: { people: [], next: null } } });
  let tree = await openList(empty);
  try {
    const shown = tree.root.findByType('EmptyState');
    assert.deepEqual([shown.props.title, shown.props.message], ['No followers yet', 'When people follow you, they show up here.']);
  } finally { await unmount(tree); }

  const entry = (who) => ({ person: person(who), since: '2026-12-08T10:00:00.000Z', youFollow: null });
  const cursor = { beforeAt: '2026-12-08T10:00:00.000Z', beforeId: 'cara' };
  const paged = listScreen({
    id: 'bob',
    pages: { followers: (after) => (after ? { people: [entry('cara'), entry('dan')], next: null } : { people: [entry('bob2'), entry('cara')], next: cursor }) },
  });
  tree = await openList(paged);
  try {
    assert.deepEqual(listed(tree), ['bob2', 'cara']);
    await act(() => tree.root.findByType('FlatList').props.onEndReached());
    await flush();
    assert.deepEqual(paged.calls.lists.at(-1), ['bob', 'followers', cursor], 'the cursor goes back exactly as it came');
    assert.deepEqual(listed(tree), ['bob2', 'cara', 'dan']);
    // The last page: no more asking.
    await act(() => tree.root.findByType('FlatList').props.onEndReached());
    await flush();
    assert.equal(paged.calls.lists.length, 2);
  } finally { await unmount(tree); }
});

test('Followers | Following: a list that can\'t load says so, never a made-up empty list', async () => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    const setup = listScreen({ pages: { followers: () => { throw new Error('no signal'); } } });
    const tree = await openList(setup);
    try {
      assert.equal(tree.root.findByType('EmptyState').props.title, "Couldn't load this list");
      assert.equal(tree.root.findAllByType('FlatList').length, 0);
    } finally { await unmount(tree); }
  } finally { console.warn = warn; }
});

test('the Follow button words never tell why a follow is a request (that would tell someone\'s age)', () => {
  const lib = followsLib();
  const words = [lib.followToast('requested', 'bob'), lib.followToast('following', 'bob'), lib.followToast('friends', 'bob')].join(' ');
  assert.doesNotMatch(words, /18|age|under|teen|private/i);
});

// ---------------------------------------------------------------------------
// 6. Fixes from the app review (8 Dec 2026)
// ---------------------------------------------------------------------------

test('youFollowThem / youAskedThem: you follow them also while they ask to follow you', () => {
  const { youFollowThem, youAskedThem } = followsLib();
  const cases = [
    [{ kind: 'none' }, false, false],
    [{ kind: 'requested' }, false, true],
    [{ kind: 'following' }, true, false],
    [{ kind: 'follows_you' }, false, false],
    [{ kind: 'friends' }, true, false],
    [{ kind: 'asked_you', youFollow: null }, false, false],
    [{ kind: 'asked_you', youFollow: 'following' }, true, false],
    [{ kind: 'asked_you', youFollow: 'requested' }, false, true],
  ];
  for (const [relation, follows, asked] of cases) {
    assert.equal(youFollowThem(relation), follows, JSON.stringify(relation));
    assert.equal(youAskedThem(relation), asked, JSON.stringify(relation));
  }
});

test('kindAfterAnswer / kindAfterUnfollow: what a button shows straight after the tap', () => {
  const { kindAfterAnswer, kindAfterUnfollow } = followsLib();
  const asked = (youFollow) => ({ kind: 'asked_you', youFollow });
  assert.equal(kindAfterAnswer(asked(null), 'accepted'), 'follows_you');
  assert.equal(kindAfterAnswer(asked('requested'), 'accepted'), 'requested');
  assert.equal(kindAfterAnswer(asked('following'), 'friends'), 'friends');
  assert.equal(kindAfterAnswer(asked(null), 'declined'), 'none');
  assert.equal(kindAfterAnswer(asked('following'), 'declined'), 'following');
  assert.equal(kindAfterAnswer(asked('requested'), 'declined'), 'requested');
  // Without follows on the server (an old friend request): yes = friends, no = nothing.
  assert.equal(kindAfterAnswer({ kind: 'asked_you', youFollow: null, linkId: 'r1' }, 'friends'), 'friends');
  assert.equal(kindAfterUnfollow({ kind: 'friends' }), 'follows_you', 'a friend still follows you');
  assert.equal(kindAfterUnfollow({ kind: 'friends', linkId: 'f1' }), 'none', 'the old way ends the whole friendship');
  assert.equal(kindAfterUnfollow({ kind: 'following' }), 'none');
  assert.equal(kindAfterUnfollow({ kind: 'requested' }), 'none');
});

test('friendAsksIn: people who follow you and sent an old friend request – not a request still waiting, not without follows', () => {
  const { friendAsksIn } = followsLib();
  const state = {
    follows: true,
    links: [link('r1', 'bob', ALICE, 'pending'), link('r2', 'eve', ALICE, 'pending'), link('s1', ALICE, 'dan', 'pending'), link('f1', 'cara', ALICE, 'accepted')],
    rows: [row('bob', ALICE), row('eve', ALICE, 'pending'), row(ALICE, 'dan', 'pending'), row('cara', ALICE), row(ALICE, 'cara')],
    requests: [],
    waiting: [],
  };
  assert.deepEqual(friendAsksIn(state, ALICE).map((ask) => ask.person.id), ['bob']);
  // Also when you asked to follow them and they haven't answered (shown, so the bell's number matches).
  const waiting = { ...state, links: [...state.links, link('r3', 'gus', ALICE, 'pending')], rows: [...state.rows, row('gus', ALICE), row(ALICE, 'gus', 'pending')] };
  assert.deepEqual(friendAsksIn(waiting, ALICE).map((ask) => ask.person.id), ['bob', 'gus']);
  assert.deepEqual(friendAsksIn({ ...state, follows: false }, ALICE), []);
  assert.deepEqual(friendAsksIn(null, ALICE), []);
});

test('relationInList: the list says whether you follow them (and on your own followers list that they follow you)', () => {
  const { relationInList } = followsLib();
  const entry = (who, youFollow) => ({ person: person(who), since: '2026-12-08T10:00:00.000Z', youFollow });
  // Your own follows didn't include them (too many to load): the list's word counts.
  const empty = { follows: true, links: [], rows: [], requests: [], waiting: [] };
  assert.deepEqual(relationInList(empty, ALICE, entry('bob', 'following'), true), { kind: 'friends' });
  assert.deepEqual(relationInList(empty, ALICE, entry('bob', null), true), { kind: 'follows_you' });
  assert.deepEqual(relationInList(empty, ALICE, entry('bob', 'requested'), true), { kind: 'requested' });
  assert.deepEqual(relationInList(empty, ALICE, entry('bob', 'following'), false), { kind: 'following' });
  assert.deepEqual(relationInList(empty, ALICE, entry('bob', null), false), { kind: 'none' });
  // What your own follows know is kept (they asked you).
  const asking = { ...empty, rows: [row('bob', ALICE, 'pending')] };
  assert.deepEqual(relationInList(asking, ALICE, entry('bob', 'following'), false), { kind: 'asked_you', youFollow: 'following' });
  // No follows on the server: the old friend rows.
  const old = { follows: false, links: [link('f1', ALICE, 'bob', 'accepted')], rows: [], requests: [], waiting: [] };
  assert.deepEqual(relationInList(old, ALICE, entry('bob', null), true), { kind: 'friends', linkId: 'f1' });
});

test('fetchFollowState: each way is cut off at a known number (newest first), and the people asking you are always in', async () => {
  const follows = (steps) => {
    const pending = steps.some(([name, column, value]) => name === 'eq' && column === 'status' && value === 'pending');
    if (steps.some(([name, column]) => name === 'eq' && column === 'follower_id')) return [];
    // Eve's request is older than the followers that were loaded.
    if (pending) return [{ ...row('eve', ALICE, 'pending'), person: person('eve') }];
    return [row('bob', ALICE)];
  };
  const server = followsServer({ tables: { follows } });
  const lib = followsLib({}, server);
  const state = await lib.fetchFollowState(ALICE);
  assert.deepEqual(lib.relationIn(state, ALICE, 'eve'), { kind: 'asked_you', youFollow: null });
  assert.deepEqual(lib.relationIn(state, ALICE, 'bob'), { kind: 'follows_you' });
  const limits = server.queries.map(([, steps]) => steps.find(([name]) => name === 'limit')?.[1]);
  assert.deepEqual(limits, [lib.FOLLOW_STATE_MOST, lib.FOLLOW_STATE_MOST, 100]);
  assert.equal(lib.FOLLOW_STATE_MOST, 1000);
});

test('fetchCircleIds: at most 150 people – you and all your friends first, then the people you followed most recently', async () => {
  const followed = Array.from({ length: 200 }, (_, n) => `p${n}`);
  const server = followsServer({ tables: { follows: (steps) => followed.slice(0, steps.find(([name]) => name === 'limit')[1]).map((id) => ({ followee_id: id })) } });
  const lib = followsLib({ fetchFriendIds: async () => ['bob', 'p0'] }, server);
  const { circle, friends } = await lib.fetchCircleIds(ALICE);
  assert.equal(circle.length, 150);
  assert.deepEqual(circle.slice(0, 4), [ALICE, 'bob', 'p0', 'p1']);
  assert.equal(new Set(circle).size, 150);
  assert.deepEqual(friends, ['bob', 'p0']);
  const steps = server.queries[0][1];
  assert.deepEqual(steps.find(([name]) => name === 'order'), ['order', 'created_at', { ascending: false }]);
});

test('Follow button: Accept and Decline show what they did at once, so they can\'t be tapped twice while the screen loads', async () => {
  for (const [relation, answer, button1, after] of [
    [{ kind: 'asked_you', youFollow: null }, 'accepted', 'Accept', ['Follow back']],
    [{ kind: 'asked_you', youFollow: 'following' }, 'friends', 'Accept', ['Friends']],
    [{ kind: 'asked_you', youFollow: null }, 'declined', 'Decline', ['Follow']],
    [{ kind: 'asked_you', youFollow: 'requested' }, 'declined', 'Decline', ['Requested']],
  ]) {
    const setup = followButton(relation, { rpcs: { answer_follow_request: async () => ({ data: answer }) } });
    const tree = await draw(setup);
    try {
      await act(() => button(tree, button1).props.onPress());
      // The screen hasn't loaded again yet (the relation passed in is still the old one).
      assert.deepEqual(titles(tree), after, `${relation.youFollow} ${answer}`);
      assert.equal(setup.changed(), 1);
    } finally { await unmount(tree); }
  }
});

test('Follow button: Unfollow shows what it did at once – a friend still follows you, so "Follow back"', async () => {
  for (const [relation, title, after] of [
    [{ kind: 'friends' }, 'Friends', ['Follow back']],
    [{ kind: 'following' }, 'Following', ['Follow']],
    [{ kind: 'requested' }, 'Requested', ['Follow']],
  ]) {
    const setup = followButton(relation);
    const tree = await draw(setup);
    try {
      await act(() => button(tree, title).props.onPress());
      await act(() => setup.sheets[0].options[0].onPress());
      assert.deepEqual(titles(tree), after, title);
    } finally { await unmount(tree); }
  }
});

test('Follow button: someone who follows you and sent an old friend request gets "Follow back" and "Decline" – Decline stops their follow too', async () => {
  const declined = [];
  const relation = { kind: 'follows_you', wantsFriends: true, linkId: 'r1' };
  const setup = followButton(relation, { friends: { respondToRequest: async (linkId, accept) => { declined.push([linkId, accept]); } } });
  const tree = await draw(setup);
  try {
    assert.deepEqual(titles(tree), ['Follow back', 'Decline']);
    assert.deepEqual(tree.root.findAllByType('Button').map((node) => node.props.accessibilityLabel), ['Follow @bob back', "Decline @bob's friend request"]);
    await act(() => button(tree, 'Decline').props.onPress());
    assert.deepEqual(declined, [['r1', false]]);
    // In the older app "no" means "stop everything": the server stops their follow too, and the words say so.
    assert.deepEqual(setup.toasts, ["Request declined. @bob doesn't follow you any more."]);
    assert.deepEqual(titles(tree), ['Follow'], 'no second Decline; they don\'t follow you now');
  } finally { await unmount(tree); }
  // The small one: a ✕.
  const small = await draw(followButton(relation, { small: true }));
  try { assert.deepEqual(titles(small), ['Follow back', '✕']); } finally { await unmount(small); }
  // Without the old request: only Follow back.
  const plain = await draw(followButton({ kind: 'follows_you' }));
  try { assert.deepEqual(titles(plain), ['Follow back']); } finally { await unmount(plain); }
});

test('Followers | Following: no buttons until your own follows are loaded; an older load never replaces a newer one', async () => {
  const entry = (who, youFollow = null) => ({ person: person(who), since: '2026-12-08T10:00:00.000Z', youFollow });
  // Each load of your follows waits until the test lets it go.
  const gates = [];
  const older = { follows: true, links: [], rows: [], requests: [], waiting: [] };
  const newer = { follows: true, links: [link('f1', ALICE, 'bob', 'accepted')], rows: [row('bob', ALICE), row(ALICE, 'bob')], requests: [], waiting: [] };
  const screen = loadScreen('src/app/(app)/follows/[id].tsx', {
    'expo-router': { router: { push() {} }, useLocalSearchParams: () => ({ id: ALICE, list: 'followers' }), useFocusEffect: (effect) => React.useEffect(() => effect(), [effect]) },
    '@/components/Bouncy': { Bouncy: (props) => React.createElement('Bouncy', props, props.children) },
    '@/components/PersonRow': { PersonRow: (props) => React.createElement('PersonRow', props, props.right) },
    '@/components/Overlays': { useOverlays: () => ({ showToast() {}, showOptions() {} }) },
    '@/lib/follows': {
      ...followsLib(),
      fetchFollowList: async (_who, which) => ({ people: [entry('bob', which === 'following' ? 'following' : null)], next: null }),
      fetchFollowState: () => new Promise((resolve) => gates.push(resolve)),
      removeFollower: async () => {},
    },
    '@/lib/profiles': { fetchProfile: async (who) => person(who) },
    '@/lib/plus': { usePlusFor() {} },
    '@/lib/birthday': { fetchMyBirthday: async () => '1990-01-01' },
    '@/lib/invite': { isAdultBirthday: () => true },
  });
  const tree = await openList({ screen });
  const more = () => tree.root.findAll((node) => node.type === 'Pressable' && /remove follower$/.test(node.props.accessibilityLabel ?? ''));
  try {
    assert.deepEqual(listed(tree), ['bob']);
    assert.equal(tree.root.findAllByType('FollowButton').length, 0, 'no button before your follows are known');
    assert.equal(more().length, 0, 'no Remove either (it must know whether it ends a friendship)');
    // The Following tab: a second load of your follows starts while the first is still out.
    await act(() => tree.root.findAllByType('Bouncy')[1].props.onPress());
    await flush();
    assert.equal(gates.length, 2);
    // The newer one comes back first, then the older one, late.
    await act(async () => { gates[1](newer); await new Promise((resolve) => setImmediate(resolve)); });
    await act(async () => { gates[0](older); await new Promise((resolve) => setImmediate(resolve)); });
    assert.deepEqual(tree.root.findAllByType('FollowButton').map((node) => node.props.relation.kind), ['friends'], 'the newer load stays');
  } finally { await unmount(tree); }
});

test('the story viewer only offers reactions on a friend\'s story (they land in your chat, and only friends can chat)', () => {
  const source = readSource('src/app/(app)/stories/[user].tsx');
  assert.match(source, /fetchFriendIds\(userId\)/);
  assert.match(source, /const canReact = friendOf\?\.user === user && friendOf\.friend;/);
  assert.match(source, /\) : canReact \? \(\s+<SafeEdge edge="bottom" style=\{styles\.bottom\} pointerEvents="box-none">\s+<View style=\{styles\.reactions\}>/);
});

test('/friends and the Inbox list people who follow you and sent an old friend request with the follow requests', () => {
  for (const file of ['src/app/(app)/friends.tsx', 'src/app/(app)/inbox.tsx', 'src/components/home/FriendsPage.tsx']) {
    assert.match(readSource(file), /friendAsksIn\(follow, userId\)/, file);
  }
});

test('Settings: the Private account words match followers (new followers need your OK; existing ones stay)', () => {
  const source = readSource('src/app/(app)/settings.tsx');
  assert.match(source, /subtitle="New followers need your OK\. Only your friends and followers see your posts and stories\. People who already follow you stay – you can remove them under Followers on your profile\."/);
  assert.doesNotMatch(source, /Only friends see your posts/);
  assert.match(source, /title="Follow requests and new followers" right=\{notifySwitch\('friend_requests'\)\}/);
});

test('the live request number asks again for new or changed follows, but a removed follow only when it was one of yours', async () => {
  let asked = 0;
  const handlers = {};
  const server = followsServer({
    tables: {
      follows: () => { asked += 1; return [{ id: 'f-eve', follower_id: 'eve' }]; },
      friendships: [],
    },
  });
  server.channel = (name) => {
    const channel = { on: (_kind, filter, handler) => { handlers[`${name}:${filter.table}`] = handler; return channel; }, subscribe: () => channel };
    return channel;
  };
  const friends = loadPure('src/lib/friends.ts', { react: React, './supabase': { supabase: server }, './moments': loadPure('src/lib/moments.ts') });
  // The pure check.
  assert.equal(friends.followsChangeConcernsYou({ eventType: 'INSERT', new: {} }, new Set()), true);
  assert.equal(friends.followsChangeConcernsYou({ eventType: 'UPDATE', new: {} }, new Set()), true);
  assert.equal(friends.followsChangeConcernsYou({ eventType: 'DELETE', old: { id: 'someone-else' } }, new Set(['f-eve'])), false);
  assert.equal(friends.followsChangeConcernsYou({ eventType: 'DELETE', old: { id: 'f-eve' } }, new Set(['f-eve'])), true);
  assert.equal(friends.followsChangeConcernsYou({ eventType: 'DELETE', old: {} }, new Set()), true, 'no id: ask again to be safe');
  // The hook on Home.
  let shown = null;
  const Probe = () => { shown = friends.useIncomingRequestCount(ALICE, true); return null; };
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(Probe)); });
  try {
    assert.equal(shown, 1);
    assert.equal(asked, 1);
    const onFollows = Object.entries(handlers).find(([key]) => key.endsWith(':follows'))[1];
    // Someone else's unfollow anywhere in the app: nothing asked.
    await act(async () => { onFollows({ eventType: 'DELETE', old: { id: 'not-yours' } }); });
    assert.equal(asked, 1);
    // A request to you taken back (or answered): asked again.
    await act(async () => { onFollows({ eventType: 'DELETE', old: { id: 'f-eve' } }); });
    assert.equal(asked, 2);
    // A new request (only yours reach you): asked again.
    await act(async () => { onFollows({ eventType: 'INSERT', new: { id: 'f-sam' } }); });
    assert.equal(asked, 3);
  } finally { await unmount(tree); }
});

test('the request number counts the people the Inbox shows: people asking to follow you, and people who follow you with an old friend request – each once', async () => {
  // Your follows on a pretend server, answered by what each query asks for.
  const follows = [
    { id: 'f1', follower_id: 'eve', followee_id: ALICE, status: 'pending' },
    { id: 'f2', follower_id: 'sam', followee_id: ALICE, status: 'pending' },
    // tom follows you and sent an old friend request; you asked to follow tom (still waiting): shown as "Follow back".
    { id: 'f3', follower_id: 'tom', followee_id: ALICE, status: 'accepted' },
    { id: 'f4', follower_id: ALICE, followee_id: 'tom', status: 'pending' },
    // uma sent an old friend request but doesn't follow you (any more): the Inbox doesn't show her, so no number.
    // ivy follows you and you follow her, with an old request left over: friends, not a request.
    { id: 'f5', follower_id: 'ivy', followee_id: ALICE, status: 'accepted' },
    { id: 'f6', follower_id: ALICE, followee_id: 'ivy', status: 'accepted' },
  ];
  const matches = (steps) => follows.filter((one) => steps.every(([name, column, value]) => (
    name === 'eq' ? one[column] === value : name === 'in' ? value.includes(one[column]) : true)));
  const server = followsServer({
    tables: {
      follows: matches,
      friendships: [{ requester_id: 'sam' }, { requester_id: 'tom' }, { requester_id: 'uma' }, { requester_id: 'ivy' }],
    },
  });
  const friends = loadPure('src/lib/friends.ts', { react: React, './supabase': { supabase: server }, './moments': loadPure('src/lib/moments.ts') });
  assert.equal(await friends.countIncomingRequests(ALICE), 3, 'eve, sam and tom');
  // The first two questions are cut off at 100; the follow-up only asks about the people with an old request.
  for (const [, steps] of server.queries.slice(0, 2)) assert.ok(steps.some(([name, value]) => name === 'limit' && value === 100));
  const asked = server.queries.slice(2).map(([, steps]) => steps.find(([name]) => name === 'in'));
  assert.deepEqual(asked, [['in', 'follower_id', ['tom', 'uma', 'ivy']], ['in', 'followee_id', ['tom', 'uma', 'ivy']]]);
  // Nobody with an old request beyond the people asking: no follow-up question.
  const plain = followsServer({ tables: { follows: [{ id: 'f1', follower_id: 'eve' }], friendships: [{ requester_id: 'eve' }] } });
  const plainFriends = loadPure('src/lib/friends.ts', { react: React, './supabase': { supabase: plain }, './moments': loadPure('src/lib/moments.ts') });
  assert.equal(await plainFriends.countIncomingRequests(ALICE), 1);
  assert.equal(plain.queries.length, 2);
  // A server without follows: the friend requests waiting (counted by the server).
  const old = noFollowsServer();
  const oldFriends = loadPure('src/lib/friends.ts', { react: React, './supabase': { supabase: old }, './moments': loadPure('src/lib/moments.ts') });
  assert.equal(await oldFriends.countIncomingRequests(ALICE), 0);
});

test('the live request number: a follow removed while a load is on its way asks again only if that load still holds it; an older answer never replaces a newer one; strangers never start a load', async () => {
  // Each load waits until the test lets it go, with the rows it should answer.
  const loads = [];
  const handlers = {};
  const server = {
    from: (table) => {
      const chain = new Proxy(function () {}, {
        get: (_target, name) => {
          if (name !== 'then') return () => chain;
          if (table === 'friendships') return (ok) => Promise.resolve({ data: [], error: null, status: 200 }).then(ok);
          return (ok, fail) => new Promise((resolve) => loads.push(resolve)).then((rows) => ({ data: rows, error: null, status: 200 })).then(ok, fail);
        },
      });
      return chain;
    },
    channel: (name) => {
      const channel = { on: (_kind, filter, handler) => { handlers[`${name}:${filter.table}`] = handler; return channel; }, subscribe: () => channel };
      return channel;
    },
    removeChannel() {},
  };
  const friends = loadPure('src/lib/friends.ts', { react: React, './supabase': { supabase: server }, './moments': loadPure('src/lib/moments.ts') });
  // The pure check: a removed follow you didn't load never counts by itself.
  assert.equal(friends.followsChangeConcernsYou({ eventType: 'DELETE', old: { id: 'someone-else' } }, new Set()), false);
  let shown = null;
  const Probe = () => { shown = friends.useIncomingRequestCount(ALICE, true); return null; };
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(Probe)); });
  const settle = (index, rows) => act(async () => { loads[index](rows); await new Promise((resolve) => setImmediate(resolve)); });
  try {
    const onFollows = Object.entries(handlers).find(([key]) => key.endsWith(':follows'))[1];
    assert.equal(loads.length, 1, 'the first load is on its way');
    // eve's request comes in, and she takes it back before the first load answers. Strangers' follows are removed
    // too. None of them starts a load by itself.
    await act(async () => { onFollows({ eventType: 'DELETE', old: { id: 'f-eve' } }); });
    await act(async () => { onFollows({ eventType: 'DELETE', old: { id: 'stranger-1' } }); });
    assert.equal(loads.length, 1, 'nothing new asked yet');
    // The first load answers, still with eve (it read her row before it went): shown, then asked again.
    await settle(0, [{ id: 'f-eve', follower_id: 'eve' }]);
    assert.equal(shown, 1);
    assert.equal(loads.length, 2, 'asked again because the answer holds a removed follow');
    // The second load answers without eve.
    await settle(1, []);
    assert.equal(shown, 0);
    // An older answer never replaces a newer one: two loads, the newer answers first.
    await act(async () => { onFollows({ eventType: 'INSERT', new: { id: 'f-amy' } }); });
    await act(async () => { onFollows({ eventType: 'INSERT', new: { id: 'f-amy2' } }); });
    assert.equal(loads.length, 4);
    await settle(3, []);
    assert.equal(shown, 0);
    await settle(2, [{ id: 'f-amy', follower_id: 'amy' }]);
    assert.equal(shown, 0, 'the older answer is left out');
    // A stranger's removed follow while a load is on its way, and the load doesn't hold it: nothing more asked.
    await act(async () => { onFollows({ eventType: 'INSERT', new: { id: 'f-x' } }); });
    await act(async () => { onFollows({ eventType: 'DELETE', old: { id: 'stranger-2' } }); });
    assert.equal(loads.length, 5);
    await settle(4, []);
    assert.equal(loads.length, 5, 'no chain of loads from strangers');
    // Nothing on its way now: someone else's removed follow asks nothing.
    await act(async () => { onFollows({ eventType: 'DELETE', old: { id: 'not-yours' } }); });
    assert.equal(loads.length, 5);
    // A new request: asked again and shown.
    await act(async () => { onFollows({ eventType: 'INSERT', new: { id: 'f-sam' } }); });
    await settle(5, [{ id: 'f-sam', follower_id: 'sam' }]);
    assert.equal(shown, 1);
  } finally { await unmount(tree); }
});
