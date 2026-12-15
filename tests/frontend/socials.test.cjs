const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, loadPure, realProfileLink, renderScreen, act, textOf, button, unmount, host } = require('./harness.cjs');
const { loadProfileScreen } = require('./profile-helpers.cjs');

// 🔗 Social links on your profile (the owner, 6 Dec 2026): Snapchat, Instagram and TikTok usernames you type in Edit
// profile, shown as little buttons under your bio – to your friends only (the server decides who gets them; a
// stranger's phone is sent nothing). A switch in Settings hides them from everyone.
const flush = () => act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
// The word check: only this one swear word is refused here.
const checkClean = (value) => (/fuck/i.test(value) ? "Let's keep it clean – that word can't be in a username or name." : null);
// The real cleaning, checking and links, with the server's answers given by the test.
const realSocials = (extra = {}) => ({
  ...loadPure('src/lib/socials.ts', {
    'react-native': { Linking: { openURL: async () => {} } },
    './cleanWords': { checkClean },
    './profileLink': realProfileLink(checkClean),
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
  const mocks = {
    'expo-router': { router: { push() {} }, useFocusEffect: (callback) => React.useEffect(callback, [callback]), useLocalSearchParams: () => ({ id }) },
    '@/components/FriendActions': { FriendActions: host('FriendActions') },
    '@/components/FollowButton': { FollowButton: host('FollowButton') },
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
    '@/lib/insights': { recordProfileView() {}, fetchProfileScreenshots: async () => null, useProfileScreenshots() {} },
    '@/lib/posts': { onPostEdited: () => () => {}, fetchUserPosts: async () => [] },
    '@/lib/profiles': { fetchProfile: async () => ({ ...bob, id, username: id }), fetchProfileStats: async () => ({ posts: 0, friends: 1 }) },
    '@/lib/songs': { profileSong: () => null },
    '@/lib/socials': realSocials({ fetchSocials: async (person) => { asked.push(person); if (fails) throw new Error('no signal'); return sent; } }),
    '@/lib/stories': { fetchStoryRing: async () => null },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ report() {}, confirmBlock() {} }) },
  };
  const screen = loadProfileScreen(mocks);
  return { screen, asked, mocks };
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
    assert.doesNotMatch(words(tree), /hidden from your friends/);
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
    assert.match(words(tree), /🙈 Your usernames are hidden from your friends \(Settings → Privacy & safety\)\. Your link still shows\./);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// 3. Edit profile
// ---------------------------------------------------------------------------
function editScreen({ mine = { snapchat: null, instagram: 'old_insta', tiktok: null, shown: true } } = {}) {
  const calls = { socials: [], profile: [], link: [] };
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
    '@/lib/profileLink': { ...realProfileLink(checkClean), saveMyLink: async (me, link) => { calls.link.push([me, link]); return link; } },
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

// ---------------------------------------------------------------------------
// 4. 🔗 One link on your profile (the owner, 8 Dec 2026): a button next to the social links, so it sits above
// "Share profile". A tap first asks "Open this link?" and says which website it goes to.
// ---------------------------------------------------------------------------
async function renderLinkPills(socials) {
  const opened = [];
  const screen = loadScreen('src/components/SocialPills.tsx', {
    '@/lib/socials': realSocials(),
    '@/lib/profileLink': { ...realProfileLink(checkClean), openProfileLink: async (url) => { opened.push(url); } },
  });
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.SocialPills, { socials })); });
  return { tree, opened, screen };
}
const linkButton = (tree) => tree.root.findAllByType('Pressable').find((node) => /^Link: /.test(node.props.accessibilityLabel ?? ''));

test('link: one button after the social links, with a 🔗 icon and the short form; screen readers hear "Link: …"', async () => {
  const pills = await renderLinkPills({ snapchat: 'ray.snap', instagram: null, tiktok: null, link: 'https://www.example.com/shop/' });
  try {
    const buttons = pills.tree.root.findAllByType('Pressable');
    assert.deepEqual(buttons.map((node) => [node.findByType('Ionicons').props.name, textOf(node.findByType('Text'))]), [
      ['logo-snapchat', '@ray.snap'],
      ['link', 'example.com/shop'],
    ]);
    const link = linkButton(pills.tree);
    assert.equal(link.props.accessibilityRole, 'link');
    assert.equal(link.props.accessibilityLabel, 'Link: example.com/shop');
    assert.equal(link.findByType('Text').props.numberOfLines, 1);
    assert.equal(link.findByType('Text').props.maxFontSizeMultiplier, 1.4);
  } finally { await unmount(pills.tree); }

  // A long link is cut with "…" on the button, but screen readers hear all of it.
  const long = await renderLinkPills({ snapchat: null, instagram: null, tiktok: null, link: 'https://shop.example.com/collections/summer-2027/hoodies' });
  try {
    assert.equal(textOf(linkButton(long.tree).findByType('Text')), 'shop.example.com/collections/su…');
    assert.equal(linkButton(long.tree).props.accessibilityLabel, 'Link: shop.example.com/collections/summer-2027/hoodies');
  } finally { await unmount(long.tree); }
});

test('link: a tap first asks "Open this link?" with the website in words; only "Open" opens it', async () => {
  const pills = await renderLinkPills({ snapchat: null, instagram: null, tiktok: null, link: 'https://www.example.com/shop?x=1' });
  try {
    await act(() => linkButton(pills.tree).props.onPress());
    assert.deepEqual(pills.opened, [], 'nothing opens before you say yes');
    const [title, message, choices] = pills.screen.calls.alerts.at(-1);
    assert.equal(title, 'Open this link?');
    assert.equal(message, "You're leaving Glimpse to open www.example.com");
    assert.deepEqual(JSON.parse(JSON.stringify(choices.map((choice) => [choice.text, choice.style ?? null]))), [['Cancel', 'cancel'], ['Open', null]]);
    await act(async () => { choices[0].onPress?.(); });
    assert.deepEqual(pills.opened, []);
    await act(async () => { choices[1].onPress(); });
    assert.deepEqual(pills.opened, ['https://www.example.com/shop?x=1']);
  } finally { await unmount(pills.tree); }
});

test('link: none, or one the app may not open (not https, a number address…): no link button', async () => {
  for (const link of [null, undefined, '', 'http://example.com', 'javascript:alert(1)', 'https://1.2.3.4', 'https://localhost']) {
    const pills = await renderLinkPills({ snapchat: null, instagram: null, tiktok: null, link });
    try { assert.equal(pills.tree.toJSON(), null, String(link)); } finally { await unmount(pills.tree); }
  }
  // With social links but no link: only the social buttons.
  const socialsOnly = await renderLinkPills({ snapchat: 'ray.snap', instagram: null, tiktok: null, link: null });
  try {
    assert.equal(linkButton(socialsOnly.tree), undefined);
    assert.equal(socialsOnly.tree.root.findAllByType('Pressable').length, 1);
  } finally { await unmount(socialsOnly.tree); }
});

test('link on the profile: with the real buttons, the link sits with the social links, above "Share profile"', async () => {
  const realPills = loadScreen('src/components/SocialPills.tsx', { '@/lib/socials': realSocials(), '@/lib/profileLink': realProfileLink(checkClean) });
  const setup = profileScreen({ id: 'alice', me: 'alice', sent: { snapchat: 'ali.snap', instagram: null, tiktok: null, link: 'https://example.com/shop', shown: true } });
  const page = loadProfileScreen({ ...setup.mocks, '@/components/SocialPills': realPills.exports });
  const tree = await renderScreen(page);
  try {
    await flush();
    const all = tree.root.findAll(() => true);
    const link = all.findIndex((node) => node.type === 'Pressable' && node.props.accessibilityLabel === 'Link: example.com/shop');
    const share = all.findIndex((node) => node.props.title === 'Share profile');
    assert.ok(link > -1, 'the link button is there');
    assert.ok(share > -1, 'Share profile is there');
    assert.ok(link < share, 'the link is above Share profile');
    assert.doesNotMatch(words(tree), /hidden from your friends/);
  } finally { await unmount(tree); }
});

test('link on your own profile: it is public, so the switch being off does NOT add the "hidden from your friends" note', async () => {
  const setup = profileScreen({ id: 'alice', me: 'alice', sent: { snapchat: null, instagram: null, tiktok: null, link: 'https://example.com/shop', shown: false } });
  const tree = await renderScreen(setup.screen);
  try {
    await flush();
    assert.equal(pillsOn(tree).link, 'https://example.com/shop');
    assert.doesNotMatch(words(tree), /hidden from your friends/);
  } finally { await unmount(tree); }
  // Someone else's profile (a stranger too – the server sends a link to anyone) never shows the note.
  const friendSetup = profileScreen({ sent: { snapchat: null, instagram: null, tiktok: null, link: 'https://example.com/shop', shown: true } });
  const friendTree = await renderScreen(friendSetup.screen);
  try {
    await flush();
    assert.equal(pillsOn(friendTree).link, 'https://example.com/shop');
    assert.doesNotMatch(words(friendTree), /hidden from your friends/);
  } finally { await unmount(friendTree); }
});

const linkEditScreen = (mine) => editScreen({ mine });

test('edit profile: one "Link" box under the apps, filled with what is saved; "MySite.com/Shop" is saved as https://mysite.com/Shop', async () => {
  const setup = linkEditScreen({ snapchat: null, instagram: null, tiktok: null, link: 'https://old.example.com', shown: true });
  const tree = await renderScreen(setup.screen);
  try {
    await flush();
    const box = field(tree, 'Link');
    assert.equal(box.props.value, 'https://old.example.com');
    assert.equal(box.props.placeholder, 'yoursite.com');
    assert.equal(box.props.autoCapitalize, 'none');
    assert.equal(box.props.keyboardType, 'url');
    const labels = tree.root.findAllByType('TextField').map((node) => node.props.label);
    assert.ok(labels.indexOf('Link') > labels.indexOf('TikTok'), 'under the apps');
    await act(() => field(tree, 'Link').props.onChangeText('  MySite.com/Shop '));
    await act(() => button(tree, 'Save').props.onPress());
    await flush();
    assert.deepEqual(setup.calls.link, [['alice', 'https://mysite.com/Shop']]);
    assert.deepEqual(setup.calls.socials, [], 'the usernames did not change, so they are not saved');
  } finally { await unmount(tree); }
});

test('edit profile: a link that can\'t be right shows the friendly error under its box, and nothing is saved', async () => {
  const setup = linkEditScreen({ snapchat: null, instagram: null, tiktok: null, link: null, shown: true });
  const tree = await renderScreen(setup.screen);
  try {
    await flush();
    for (const bad of ['localhost:3000', 'https://1.2.3.4', 'https://user:pass@example.com', 'my site.com']) {
      await act(() => field(tree, 'Link').props.onChangeText(bad));
      await act(() => button(tree, 'Save').props.onPress());
      await flush();
      assert.match(field(tree, 'Link').props.error, /That link doesn't look right/, bad);
    }
    await act(() => field(tree, 'Link').props.onChangeText(`example.com/${'a'.repeat(190)}`));
    await act(() => button(tree, 'Save').props.onPress());
    await flush();
    assert.match(field(tree, 'Link').props.error, /too long/);
    await act(() => field(tree, 'Link').props.onChangeText('example.com/fuck'));
    await act(() => button(tree, 'Save').props.onPress());
    await flush();
    assert.match(field(tree, 'Link').props.error, /keep it clean/);
    assert.deepEqual(setup.calls.link, []);
    assert.deepEqual(setup.calls.profile, [], 'the rest of the profile is not saved either');
    // Typing again clears the error.
    await act(() => field(tree, 'Link').props.onChangeText('example.com'));
    assert.equal(field(tree, 'Link').props.error, null);
  } finally { await unmount(tree); }
});

test('edit profile: an empty box takes the link off; an unchanged one is not saved again', async () => {
  const removing = linkEditScreen({ snapchat: null, instagram: null, tiktok: null, link: 'https://example.com', shown: true });
  let tree = await renderScreen(removing.screen);
  try {
    await flush();
    await act(() => field(tree, 'Link').props.onChangeText('   '));
    await act(() => button(tree, 'Save').props.onPress());
    await flush();
    assert.deepEqual(removing.calls.link, [['alice', null]]);
  } finally { await unmount(tree); }

  const same = linkEditScreen({ snapchat: null, instagram: null, tiktok: null, link: 'https://example.com', shown: true });
  tree = await renderScreen(same.screen);
  try {
    await flush();
    await act(() => button(tree, 'Save').props.onPress());
    await flush();
    assert.deepEqual(same.calls.link, []);
    assert.equal(same.calls.profile.length, 1);
  } finally { await unmount(tree); }
});

test('edit profile: a server without profile links yet (no "link" sent) shows no Link box, and the rest still saves', async () => {
  const older = linkEditScreen({ snapchat: 'ray.snap', instagram: null, tiktok: null, shown: true });
  const tree = await renderScreen(older.screen);
  try {
    await flush();
    assert.notEqual(field(tree, 'Snapchat'), undefined);
    assert.equal(field(tree, 'Link'), undefined);
    await act(() => button(tree, 'Save').props.onPress());
    await flush();
    assert.deepEqual(older.calls.link, []);
    assert.equal(older.calls.profile.length, 1);
  } finally { await unmount(tree); }
});
