const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, loadPure, renderScreen, act, textOf, button, unmount, host } = require('./harness.cjs');
const { loadProfileScreen } = require('./profile-helpers.cjs');

// 🔗 Social links on your profile (the owner, 6 Dec 2026): Snapchat, Instagram and TikTok usernames you type in Edit
// profile, shown as little buttons under your bio – to your friends only (the server decides who gets them; a
// stranger's phone is sent nothing). A switch in Settings hides them from everyone.
const flush = () => act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
// The real cleaning, checking and links, with the server's answers given by the test.
const realSocials = (extra = {}) => ({
  ...loadPure('src/lib/socials.ts', {
    'react-native': { Linking: { openURL: async () => {} } },
    './cleanWords': { checkClean: (value) => (/fuck/i.test(value) ? "Let's keep it clean – that word can't be in a username or name." : null) },
    './supabase': { supabase: {} },
  }),
  ...extra,
});

// ---------------------------------------------------------------------------
// 1. The buttons themselves
// ---------------------------------------------------------------------------
async function renderPills(socials) {
  const opened = [];
  const screen = loadScreen('src/components/SocialPills.tsx', {
    '@/lib/socials': realSocials({ openSocial: async (url) => { opened.push(url); } }),
  });
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.SocialPills, { socials })); });
  return { tree, opened, screen };
}

test('pills: only the apps that are filled in, each with its icon and "@username"; a tap opens that app on their profile', async () => {
  const pills = await renderPills({ snapchat: 'ray.snap', instagram: null, tiktok: 'ray_tok' });
  try {
    const buttons = pills.tree.root.findAllByType('Pressable');
    assert.deepEqual(buttons.map((node) => [node.findByType('Ionicons').props.name, textOf(node.findByType('Text'))]), [
      ['logo-snapchat', '@ray.snap'],
      ['logo-tiktok', '@ray_tok'],
    ]);
    assert.equal(buttons[0].props.accessibilityLabel, 'Snapchat: ray.snap');
    await act(() => buttons[0].props.onPress());
    await act(() => buttons[1].props.onPress());
    assert.deepEqual(pills.opened, ['https://www.snapchat.com/add/ray.snap', 'https://www.tiktok.com/@ray_tok']);
  } finally { await unmount(pills.tree); }

  const insta = await renderPills({ snapchat: null, instagram: 'ray_b', tiktok: null });
  try {
    await act(() => insta.tree.root.findByType('Pressable').props.onPress());
    assert.deepEqual(insta.opened, ['https://instagram.com/ray_b']);
  } finally { await unmount(insta.tree); }
});

test('pills: nothing filled in, or nothing sent by the server (a stranger): nothing is drawn at all', async () => {
  for (const socials of [null, undefined, { snapchat: null, instagram: null, tiktok: null }]) {
    const pills = await renderPills(socials);
    try { assert.equal(pills.tree.toJSON(), null); } finally { await unmount(pills.tree); }
  }
});

// ---------------------------------------------------------------------------
// 2. The profile page
// ---------------------------------------------------------------------------
const bob = { id: 'bob', username: 'bob', display_name: 'Bob', bio: 'hi there', avatar_path: null, is_private: false };
function profileScreen({ id = 'bob', me = 'alice', sent = null, fails = false } = {}) {
  const asked = [];
  const screen = loadProfileScreen({
    'expo-router': { router: { push() {} }, useFocusEffect: (callback) => React.useEffect(callback, [callback]), useLocalSearchParams: () => ({ id }) },
    '@/components/FriendActions': { FriendActions: host('FriendActions') },
    '@/components/FriendButton': { FriendButton: host('FriendButton') },
    '@/components/HitUpButton': { HitUpButton: host('HitUpButton') },
    '@/components/Overlays': { useOverlays: () => ({ showOptions() {}, showToast() {} }) },
    '@/components/PlusBadge': { PlusBadge: host('PlusBadge') },
    '@/components/PostGrid': { PostGrid: (props) => React.createElement('PostGrid', props, props.header) },
    '@/components/ScreenHeader': { ScreenHeader: host('ScreenHeader'), RoundIconButton: host('RoundIconButton'), BrandIconButton: host('BrandIconButton') },
    '@/components/SongCard': { SongCard: host('SongCard') },
    '@/components/StoryAvatar': { StoryAvatar: host('StoryAvatar') },
    '@/components/ProfilePhotoZoom': { ProfilePhotoZoom: host('ProfilePhotoZoom'), zoomBuzz() {} },
    '@/lib/auth': { useMe: () => ({ userId: me, profile: { id: me, username: me } }) },
    '@/lib/friends': { fetchRelation: async () => ({ kind: 'friends' }) },
    '@/lib/insights': { recordProfileView() {} },
    '@/lib/posts': { fetchUserPosts: async () => [] },
    '@/lib/profiles': { fetchProfile: async () => ({ ...bob, id, username: id }), fetchProfileStats: async () => ({ posts: 0, friends: 1 }) },
    '@/lib/songs': { profileSong: () => null },
    '@/lib/socials': realSocials({ fetchSocials: async (person) => { asked.push(person); if (fails) throw new Error('no signal'); return sent; } }),
    '@/lib/stories': { fetchStoryRing: async () => null },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ report() {}, confirmBlock() {} }) },
  });
  return { screen, asked };
}
const pillsOn = (tree) => tree.root.findAllByType('SocialPills')[0]?.props.socials ?? null;
const words = (tree) => tree.root.findAllByType('Text').map(textOf).join(' | ');

test('profile: a friend sees the links the server sent, under the bio', async () => {
  const setup = profileScreen({ sent: { snapchat: 'bob.snap', instagram: 'bob_b', tiktok: null, shown: true } });
  const tree = await renderScreen(setup.screen);
  try {
    await flush();
    assert.deepEqual(setup.asked, ['bob'], 'asked for the person on screen');
    assert.deepEqual(JSON.parse(JSON.stringify(pillsOn(tree))), { snapchat: 'bob.snap', instagram: 'bob_b', tiktok: null, shown: true });
    assert.doesNotMatch(words(tree), /Hidden from your friends/);
  } finally { await unmount(tree); }
});

test('profile: a stranger (the server sends nothing) sees no links, and a failed load shows none either', async () => {
  for (const options of [{ sent: null }, { fails: true }]) {
    const setup = profileScreen(options);
    const tree = await renderScreen(setup.screen);
    try {
      await flush();
      assert.equal(pillsOn(tree), null);
    } finally { await unmount(tree); }
  }
});

test('profile: on your own profile with the switch off, your links show to you with a note that friends can\'t see them', async () => {
  const setup = profileScreen({ id: 'alice', me: 'alice', sent: { snapchat: 'ali.snap', instagram: null, tiktok: null, shown: false } });
  const tree = await renderScreen(setup.screen);
  try {
    await flush();
    assert.equal(pillsOn(tree).snapchat, 'ali.snap');
    assert.match(words(tree), /🙈 Hidden from your friends/);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// 3. Edit profile
// ---------------------------------------------------------------------------
function editScreen({ mine = { snapchat: null, instagram: 'old_insta', tiktok: null, shown: true } } = {}) {
  const calls = { socials: [], profile: [] };
  const screen = loadScreen('src/app/(app)/edit-profile.tsx', {
    'expo-image-picker': {},
    'expo-router': { router: { back() {} } },
    '@/lib/auth': { useMe: () => ({ userId: 'alice', profile: { id: 'alice', username: 'alice', display_name: 'Alice', bio: '', is_private: false, avatar_path: null }, setProfile() {} }) },
    '@/lib/media': { deleteAvatar: async () => {} },
    '@/lib/profiles': {
      checkUsernameFormat: () => null, cleanUsername: (text) => text, USERNAME_RULES: '', isUsernameAvailable: async () => true,
      updateMyProfile: async (_id, fields) => { calls.profile.push(fields); return { id: 'alice', ...fields }; },
    },
    '@/lib/socials': realSocials({
      socialsAvailable: async () => mine,
      saveMySocials: async (me, socials) => { calls.socials.push([me, { ...socials }]); return { ...socials, shown: true }; },
    }),
  });
  return { screen, calls };
}
const field = (tree, label) => tree.root.findAllByType('TextField').find((node) => node.props.label === label);

test('edit profile: three optional boxes, filled with what is saved; a pasted link or "@" becomes just the username', async () => {
  const setup = editScreen();
  const tree = await renderScreen(setup.screen);
  try {
    await flush();
    assert.deepEqual(['Snapchat', 'Instagram', 'TikTok'].map((label) => field(tree, label).props.value), ['', 'old_insta', '']);
    await act(() => field(tree, 'Snapchat').props.onChangeText('@ray.snap'));
    await act(() => field(tree, 'TikTok').props.onChangeText('https://www.tiktok.com/@ray_tok?lang=en'));
    await act(() => field(tree, 'Instagram').props.onChangeText(''));
    assert.deepEqual(['Snapchat', 'Instagram', 'TikTok'].map((label) => field(tree, label).props.value), ['ray.snap', '', 'ray_tok']);
    await act(() => button(tree, 'Save').props.onPress());
    await flush();
    assert.deepEqual(JSON.parse(JSON.stringify(setup.calls.socials)), [['alice', { snapchat: 'ray.snap', instagram: null, tiktok: 'ray_tok' }]]);
    assert.equal(setup.calls.profile.length, 1);
  } finally { await unmount(tree); }
});

test('edit profile: a username that can\'t be right shows a friendly error under its box, and nothing is saved', async () => {
  const setup = editScreen();
  const tree = await renderScreen(setup.screen);
  try {
    await flush();
    await act(() => field(tree, 'Snapchat').props.onChangeText('ray!snap'));
    await act(() => field(tree, 'TikTok').props.onChangeText('a'.repeat(31)));
    await act(() => button(tree, 'Save').props.onPress());
    await flush();
    assert.match(field(tree, 'Snapchat').props.error, /Just the username/);
    assert.match(field(tree, 'TikTok').props.error, /too long/);
    assert.equal(field(tree, 'Instagram').props.error, null);
    assert.deepEqual(setup.calls.socials, []);
    assert.deepEqual(setup.calls.profile, [], 'the rest of the profile is not saved either');
    // Typing again clears that box's error.
    await act(() => field(tree, 'Snapchat').props.onChangeText('ray.snap'));
    assert.equal(field(tree, 'Snapchat').props.error, null);
  } finally { await unmount(tree); }
});

test('edit profile: links that did not change are not saved again; a server without social links shows no boxes', async () => {
  const same = editScreen();
  let tree = await renderScreen(same.screen);
  try {
    await flush();
    await act(() => button(tree, 'Save').props.onPress());
    await flush();
    assert.deepEqual(same.calls.socials, []);
    assert.equal(same.calls.profile.length, 1);
  } finally { await unmount(tree); }

  const older = editScreen({ mine: null });
  tree = await renderScreen(older.screen);
  try {
    await flush();
    assert.equal(field(tree, 'Snapchat'), undefined);
    await act(() => button(tree, 'Save').props.onPress());
    await flush();
    assert.equal(older.calls.profile.length, 1, 'the profile still saves');
  } finally { await unmount(tree); }
});
