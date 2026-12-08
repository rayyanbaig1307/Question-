const test = require('node:test');
const assert = require('node:assert/strict');
const { React, loadScreen, renderScreen, act, textOf, button, option, unmount, host, audienceMock } = require('./harness.cjs');

// 👀 Choose who sees a post (the owner, 6 Dec 2026): "Who sees this?" on Send to… – Friends and followers, Close friends or
// Specific people – remembers your last choice, and a post that isn't for all friends says so on the post.
// The server's side (who can really load it) is tested in tests/database/post-audience-people.test.mjs.
const plain = (value) => JSON.parse(JSON.stringify(value));
const flush = () => act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
const person = (id, name) => ({ id, username: id, display_name: name, avatar_path: null });
const FRIENDS = [person('sam', 'Sam'), person('alex', 'Alex'), person('kim', 'Kim')];
const router = (routes = []) => ({ dismissTo: (...args) => routes.push(['dismissTo', ...args]), push: (...args) => routes.push(['push', ...args]), back: () => routes.push(['back']) });

// ---------------------------------------------------------------------------
// 1. The picker
// ---------------------------------------------------------------------------
function loadPicker() {
  return loadScreen('src/components/AudiencePicker.tsx', {
    '@/lib/audience': audienceMock(),
    '@/lib/closeFriends': { fetchCloseFriendIds: async () => new Set(['sam', 'kim']) },
    '@/components/Avatar': { Avatar: host('Avatar') },
    '@/components/Button': { Button: host('Button') },
  });
}
async function renderPicker(props) {
  const screen = loadPicker();
  const changes = [];
  const Picker = screen.exports.AudiencePicker;
  let tree;
  await act(async () => {
    tree = require('./harness.cjs').renderer.create(
      React.createElement(Picker, { me: 'alice', value: { kind: 'everyone' }, friends: FRIENDS, peopleAvailable: true, onChange: (choice) => changes.push(plain(choice)), ...props }),
    );
  });
  return { tree, changes };
}
const row = (tree) => tree.root.findAllByType('Pressable').find((node) => /^Who sees this\?/.test(node.props.accessibilityLabel ?? ''));
const choice = (tree, title) => tree.root.findAllByType('Pressable').find((node) => node.props.accessibilityRole === 'radio' && (node.props.accessibilityLabel ?? '').startsWith(title));
const friendBox = (tree, name) => tree.root.findAllByType('Pressable').find((node) => node.props.accessibilityRole === 'checkbox' && node.props.accessibilityLabel === name);

test('the row always says who will see it, for screen readers too', async () => {
  for (const [value, label, extra] of [
    [{ kind: 'everyone' }, 'Friends and followers', {}],
    [{ kind: 'everyone' }, 'Everyone', { publicAccount: true }],
    [{ kind: 'close_friends' }, '⭐ Close friends', {}],
    [{ kind: 'people', people: ['sam'] }, '🔒 Sam', {}],
    [{ kind: 'people', people: ['sam', 'alex'] }, '🔒 Sam and Alex', {}],
    [{ kind: 'people', people: ['sam', 'alex', 'kim'] }, '🔒 3 people', {}],
  ]) {
    const { tree } = await renderPicker({ value, ...extra });
    try {
      assert.equal(row(tree).props.accessibilityLabel, `Who sees this? ${label}`);
      assert.equal(row(tree).props.accessibilityRole, 'button');
      assert.ok(textOf(row(tree)).includes(label));
    } finally { await unmount(tree); }
  }
});

test('the sheet has the three answers; picking one and Done hands it over', async () => {
  const { tree, changes } = await renderPicker({});
  try {
    assert.equal(choice(tree, 'Friends and followers'), undefined, 'the sheet is closed until the row is tapped');
    await act(async () => { row(tree).props.onPress(); });
    await flush();
    for (const title of ['Friends and followers', 'Close friends', 'Specific people']) assert.ok(choice(tree, title), title);
    assert.equal(choice(tree, 'Friends and followers').props.accessibilityState.selected, true);
    // Since followers (8 Dec 2026): a private account's "everyone" is its friends and the people it lets follow it.
    assert.match(choice(tree, 'Friends and followers').props.accessibilityLabel, /Your friends and the people who follow you/);
    // Close friends says how many are on your list.
    assert.match(choice(tree, 'Close friends').props.accessibilityLabel, /2 people on your list/);
    await act(async () => { choice(tree, 'Close friends').props.onPress(); });
    assert.equal(choice(tree, 'Close friends').props.accessibilityState.selected, true);
    assert.deepEqual(changes, [], 'nothing changes until Done');
    await act(async () => { button(tree, 'Done').props.onPress(); });
    assert.deepEqual(changes, [{ kind: 'close_friends' }]);
    assert.equal(choice(tree, 'Friends and followers'), undefined, 'the sheet closed');
  } finally { await unmount(tree); }
});

test('Specific people: tick friends (search works), at least one is needed, and only the ticked ones are handed over', async () => {
  const { tree, changes } = await renderPicker({});
  try {
    await act(async () => { row(tree).props.onPress(); });
    assert.equal(friendBox(tree, 'Sam'), undefined, 'no friend list until Specific people is chosen');
    await act(async () => { choice(tree, 'Specific people').props.onPress(); });
    for (const name of ['Sam', 'Alex', 'Kim']) assert.ok(friendBox(tree, name), name);
    // Nobody ticked yet: Done does nothing and says why.
    assert.equal(button(tree, 'Done').props.disabled, true);
    assert.ok(tree.root.findAllByType('Text').some((node) => textOf(node) === 'Tick at least one friend.'));
    await act(async () => { button(tree, 'Done').props.onPress(); });
    assert.deepEqual(changes, []);

    await act(async () => { friendBox(tree, 'Sam').props.onPress(); });
    await act(async () => { friendBox(tree, 'Kim').props.onPress(); });
    assert.equal(friendBox(tree, 'Sam').props.accessibilityState.checked, true);
    assert.equal(friendBox(tree, 'Alex').props.accessibilityState.checked, false);
    assert.match(choice(tree, 'Specific people').props.accessibilityLabel, /2 friends ticked – only they see it/);
    // Searching keeps the ticks.
    const search = tree.root.findAllByType('TextInput').find((node) => node.props.accessibilityLabel === 'Search friends');
    await act(async () => { search.props.onChangeText('ale'); });
    assert.ok(friendBox(tree, 'Alex'));
    assert.equal(friendBox(tree, 'Sam'), undefined);
    await act(async () => { search.props.onChangeText(''); });
    // Untick one, then Done.
    await act(async () => { friendBox(tree, 'Kim').props.onPress(); });
    assert.equal(button(tree, 'Done').props.disabled, false);
    await act(async () => { button(tree, 'Done').props.onPress(); });
    assert.deepEqual(changes, [{ kind: 'people', people: ['sam'] }]);
  } finally { await unmount(tree); }
});

test('a server that can\'t share with specific people yet: that answer isn\'t there; the other two still are', async () => {
  const { tree } = await renderPicker({ peopleAvailable: false });
  try {
    await act(async () => { row(tree).props.onPress(); });
    assert.ok(choice(tree, 'Friends and followers'));
    assert.ok(choice(tree, 'Close friends'));
    assert.equal(choice(tree, 'Specific people'), undefined);
  } finally { await unmount(tree); }
});

test('a public account is told the truth: the first answer is Everyone', async () => {
  const { tree } = await renderPicker({ publicAccount: true });
  try {
    await act(async () => { row(tree).props.onPress(); });
    assert.match(choice(tree, 'Everyone').props.accessibilityLabel, /Your account is public: anyone can see your posts\. Stories go to your friends and followers\./);
    assert.equal(choice(tree, 'Friends and followers'), undefined);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// 2. Send to…
// ---------------------------------------------------------------------------
function loadShare({ last = { kind: 'everyone' }, available = true, params = {}, friends = FRIENDS } = {}) {
  const remembered = [];
  const noted = [];
  const screen = loadScreen('src/app/(app)/share.tsx', {
    'expo-router': { router: router(), useLocalSearchParams: () => ({ uri: 'file:///qa-photo.jpg', ...params }) },
    '@/lib/friends': { fetchFriends: async () => friends, cachedFriends: () => friends, warmFriends() {} },
    '@/lib/audience': audienceMock({
      loadLastAudience: async () => last,
      audiencePeopleAvailable: async () => available,
      rememberAudience: (me, picked) => remembered.push([me, plain(picked)]),
      noteMyAudience: (audience, people) => noted.push([audience, plain(people ?? null)]),
    }),
  });
  return { screen, remembered, noted };
}
const picker = (tree) => tree.root.findByType('AudiencePicker');
async function send(tree, screen) {
  await act(() => button(tree, /^Send to/).props.onPress());
  const preview = tree.root.findAllByType('StoryPreview')[0];
  if (preview?.props.visible && !screen.calls.outbox.queueShare.length) await act(() => preview.props.onShare());
  while (screen.calls.timers.length && !screen.calls.outbox.queueShare.length) await act(() => screen.calls.timers.shift()());
  // "My Profile" shows how the post will look first: Post sends it.
  if (!screen.calls.outbox.queueShare.length && button(tree, 'Post')) await act(() => button(tree, 'Post').props.onPress());
  return screen.calls.outbox.queueShare.at(-1)?.[1];
}

test('Send to…: the picker starts on what you picked last time', async () => {
  for (const [last, shown] of [
    [{ kind: 'everyone' }, { kind: 'everyone' }],
    [{ kind: 'close_friends' }, { kind: 'close_friends' }],
    [{ kind: 'people', people: ['sam', 'kim'] }, { kind: 'people', people: ['sam', 'kim'] }],
    // Someone ticked last time who isn't a friend any more comes off; nobody left → Friends and followers.
    [{ kind: 'people', people: ['sam', 'gone'] }, { kind: 'people', people: ['sam'] }],
    [{ kind: 'people', people: ['gone'] }, { kind: 'everyone' }],
  ]) {
    const { screen } = loadShare({ last });
    const tree = await renderScreen(screen);
    try {
      await flush();
      assert.deepEqual(plain(picker(tree).props.value), shown);
      assert.equal(picker(tree).props.peopleAvailable, true);
      assert.equal(picker(tree).props.me, 'alice');
    } finally { await unmount(tree); }
  }
});

test('Send to…: before the database has it, a remembered "Specific people" is Friends and followers and that answer isn\'t offered', async () => {
  const { screen } = loadShare({ last: { kind: 'people', people: ['sam'] }, available: false });
  const tree = await renderScreen(screen);
  try {
    await flush();
    assert.deepEqual(plain(picker(tree).props.value), { kind: 'everyone' });
    assert.equal(picker(tree).props.peopleAvailable, false);
  } finally { await unmount(tree); }
});

test('Send to…: a story + post for specific people goes out with its list and the ticked friends – and is remembered', async () => {
  const { screen, remembered, noted } = loadShare();
  const tree = await renderScreen(screen);
  try {
    await flush();
    await act(() => option(tree, 'My Profile').props.onPress());
    await act(() => picker(tree).props.onChange({ kind: 'people', people: ['sam', 'alex'] }));
    // The story preview says who it is for before it goes.
    assert.equal(tree.root.findByType('StoryPreview').props.peopleTag, '🔒 Sam and Alex');
    assert.equal(tree.root.findByType('StoryPreview').props.audience, 'everyone');
    const plan = plain(await send(tree, screen));
    assert.equal(plan.story, true);
    assert.equal(plan.profile, true);
    assert.match(plan.audience, /^list:[0-9a-f-]{36}$/);
    assert.deepEqual(plan.audiencePeople, ['sam', 'alex']);
    assert.deepEqual(plan.friendIds, [], 'ticking who SEES a post does not also send them a peek');
    assert.deepEqual(remembered, [['alice', { kind: 'people', people: ['sam', 'alex'] }]]);
    assert.deepEqual(noted, [[plan.audience, ['sam', 'alex']]]);
  } finally { await unmount(tree); }
});

test('Send to…: Friends and followers and Close friends go out the old way, with no list', async () => {
  for (const [picked, audience] of [[{ kind: 'everyone' }, 'everyone'], [{ kind: 'close_friends' }, 'close_friends']]) {
    const { screen, remembered } = loadShare({ last: { kind: 'people', people: ['sam'] } });
    const tree = await renderScreen(screen);
    try {
      await flush();
      await act(() => picker(tree).props.onChange(picked));
      const plan = plain(await send(tree, screen));
      assert.equal(plan.audience, audience);
      assert.equal('audiencePeople' in plan, false);
      assert.deepEqual(remembered, [['alice', picked]]);
    } finally { await unmount(tree); }
  }
});

test('Send to…: what you change on the screen is not overwritten when the remembered choice arrives late', async () => {
  let arrive;
  const screen = loadScreen('src/app/(app)/share.tsx', {
    'expo-router': { router: router(), useLocalSearchParams: () => ({ uri: 'file:///qa-photo.jpg' }) },
    '@/lib/friends': { fetchFriends: async () => FRIENDS, cachedFriends: () => FRIENDS, warmFriends() {} },
    '@/lib/audience': audienceMock({ loadLastAudience: () => new Promise((resolve) => { arrive = resolve; }), audiencePeopleAvailable: async () => true }),
  });
  const tree = await renderScreen(screen);
  try {
    await act(() => picker(tree).props.onChange({ kind: 'close_friends' }));
    await act(async () => { arrive({ kind: 'people', people: ['sam'] }); });
    await flush();
    assert.deepEqual(plain(picker(tree).props.value), { kind: 'close_friends' });
    assert.equal(picker(tree).props.peopleAvailable, true);
  } finally { await unmount(tree); }
});

test('Send to…: a peek to a friend only (no story, no post) has no "Who sees this?" and changes nothing that is remembered', async () => {
  const { screen, remembered } = loadShare({ last: { kind: 'people', people: ['sam'] }, params: { to: 'kim' } });
  const tree = await renderScreen(screen);
  try {
    await flush();
    assert.equal(tree.root.findAllByType('AudiencePicker').length, 0);
    const plan = plain(await send(tree, screen));
    assert.deepEqual(plan.friendIds, ['kim']);
    assert.equal(plan.audience, 'everyone');
    assert.equal('audiencePeople' in plan, false);
    assert.deepEqual(remembered, []);
  } finally { await unmount(tree); }
});

test('Send to…: a dare, drop or forfeit for specific people keeps that audience on the post', async () => {
  for (const mode of ['dare', 'drop', 'forfeit']) {
    const { screen } = loadShare({ params: { [mode]: mode === 'forfeit' ? 'qa-forfeit' : '1' } });
    const tree = await renderScreen(screen);
    try {
      await flush();
      await act(() => picker(tree).props.onChange({ kind: 'people', people: ['kim'] }));
      const plan = plain(await send(tree, screen));
      assert.ok(plan.post, mode);
      assert.match(plan.audience, /^list:/);
      assert.deepEqual(plan.audiencePeople, ['kim']);
    } finally { await unmount(tree); }
  }
});

// ---------------------------------------------------------------------------
// 3. The label on a post and a story
// ---------------------------------------------------------------------------
const LIST = '0a1b2c3d-1111-4222-8333-444455556666';
function loadTag({ info = null, me = 'alice' } = {}) {
  return loadScreen('src/components/AudienceTag.tsx', {
    '@/lib/audience': audienceMock({ useAudienceInfo: () => info }),
    '@/lib/auth': { useMe: () => ({ userId: me }) },
    '@/lib/friends': { cachedFriends: () => FRIENDS },
  });
}
async function tagText(props, setup) {
  const Tag = loadTag(setup).exports.AudienceTag;
  let tree;
  await act(async () => { tree = require('./harness.cjs').renderer.create(React.createElement(Tag, props)); });
  try { return tree.toJSON() ? textOf(tree.root.findByType('Text')) : null; } finally { await unmount(tree); }
}

test('the label: nothing on an ordinary post; "Close friends"; "Just you"; and the poster sees who', async () => {
  assert.equal(await tagText({ audience: 'everyone', ownerId: 'bob' }), null);
  assert.equal(await tagText({ audience: undefined, ownerId: 'bob' }), null);
  assert.equal(await tagText({ audience: 'close_friends', ownerId: 'bob' }), '⭐ Close friends');
  // Someone looking at a friend's post.
  assert.equal(await tagText({ audience: `list:${LIST}`, ownerId: 'bob' }, { info: { size: 1, mine: false } }), '🔒 Just you');
  assert.equal(await tagText({ audience: `list:${LIST}`, ownerId: 'bob' }, { info: { size: 4, mine: false } }), '🔒 Only some friends');
  assert.equal(await tagText({ audience: `list:${LIST}`, ownerId: 'bob' }, { info: null }), '🔒 Only some friends');
  // Your own post: who you shared it with.
  assert.equal(await tagText({ audience: `list:${LIST}`, ownerId: 'alice' }, { info: { size: 1, mine: true, people: ['sam'] } }), '🔒 Only Sam');
  assert.equal(await tagText({ audience: `list:${LIST}`, ownerId: 'alice' }, { info: { size: 3, mine: true, people: ['sam', 'alex', 'kim'] } }), '🔒 Only 3 people');
});

test('the feed card, the story viewer and a post hand their audience to the label', () => {
  const { readSource } = require('./harness.cjs');
  assert.match(readSource('src/components/FeedCard.tsx'), /<AudienceTag audience=\{post\.audience\} ownerId=\{post\.user_id\} style=\{styles\.closeTag\} \/>/);
  assert.match(readSource('src/app/(app)/stories/[user].tsx'), /<AudienceTag audience=\{story\.audience\} ownerId=\{story\.user_id\} style=\{styles\.closeTag\} \/>/);
  // Nothing in the app decides who can SEE a post: that is the server's job.
  for (const file of ['src/components/FeedCard.tsx', 'src/components/home/HomePage.tsx', 'src/lib/feed.ts']) {
    assert.doesNotMatch(readSource(file), /audience_people|audienceList\(/, file);
  }
});

// ---------------------------------------------------------------------------
// 4. A story that becomes a post
// ---------------------------------------------------------------------------
test('story → post: the same picker, and the post is saved with the list and the ticked friends', async () => {
  const saved = [];
  const story = { id: 's1', user_id: 'alice', media_type: 'photo', media_path: 'alice/stories/s1.jpg', poster_path: null, overlay_path: null, audience: 'close_friends' };
  const screen = loadScreen('src/app/(app)/post-compose.tsx', {
    'expo-router': { router: router(), useLocalSearchParams: () => ({ story: 's1' }) },
    '@/components/Overlays': { useOverlays: () => ({ showToast() {} }) },
    '@/components/PostPreview': { PostPreview: host('PostPreview') },
    '@/lib/audience': audienceMock({ audiencePeopleAvailable: async () => true }),
    '@/lib/friends': { fetchFriends: async () => FRIENDS, cachedFriends: () => FRIENDS },
    '@/lib/media': { useMediaUrl: () => null },
    '@/lib/posts': { fetchPost: async () => null, updatePostCaption: async () => {}, postFromStory: async (...args) => { saved.push(plain(args)); return { id: 'p1' }; } },
    '@/lib/stories': { fetchStory: async () => story },
  });
  const tree = await renderScreen(screen);
  try {
    await flush();
    // A close-friends story starts as a close-friends post.
    assert.deepEqual(plain(picker(tree).props.value), { kind: 'close_friends' });
    assert.equal(picker(tree).props.peopleAvailable, true);
    await act(() => picker(tree).props.onChange({ kind: 'people', people: ['kim'] }));
    await act(async () => { await button(tree, 'Post to my profile').props.onPress(); });
    assert.equal(saved.length, 1);
    const [me, , caption, audience, people] = saved[0];
    assert.equal(me, 'alice');
    assert.equal(caption, '');
    assert.match(audience, /^list:[0-9a-f-]{36}$/);
    assert.deepEqual(people, ['kim']);
  } finally { await unmount(tree); }
});
