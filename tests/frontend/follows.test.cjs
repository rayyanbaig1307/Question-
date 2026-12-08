const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, act, unmount, button, followsLib, followsServer, noFollowsServer } = require('./harness.cjs');

// 👥 Followers and Following (the owner, 8 Dec 2026). The app part: src/lib/follows.ts (the only place that talks to
// the follow functions of supabase/migrations/20270201000000_follows.sql), the Follow button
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
  assert.deepEqual(relation([row('bob', ALICE)], [link('r1', 'bob', ALICE, 'pending')]), { kind: 'follows_you', wantsFriends: true });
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

function listScreen({ id = ALICE, list, pages = {}, state = { follows: true, links: [], rows: [], requests: [], waiting: [] } } = {}) {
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
    '@/lib/profiles': { fetchProfile: async (who) => person(who) },
    '@/lib/plus': { usePlusFor() {} },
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
    const more = tree.root.findAll((node) => node.type === 'Pressable' && /remove follower$/.test(node.props.accessibilityLabel ?? ''));
    assert.deepEqual(more.map((node) => node.props.accessibilityLabel), ['More for @bob: remove follower', 'More for @cara: remove follower']);

    // Remove a friend: it says the friendship ends too; nothing happens until you choose.
    await act(() => more[0].props.onPress());
    let sheet = setup.calls.sheets.at(-1);
    assert.equal(sheet.title, 'Remove @bob?');
    assert.match(sheet.message, /^They won't be told\. You follow each other, so you stop being friends too/);
    assert.deepEqual(setup.calls.removed, []);
    // Remove someone who only follows you.
    await act(() => more[1].props.onPress());
    sheet = setup.calls.sheets.at(-1);
    assert.equal(sheet.message, "They won't be told. They won't see your posts and stories for followers any more.");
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
