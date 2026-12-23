const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { React, renderer, loadScreen, loadPure, realProfileLink, act, textOf, unmount, host, readSource, followsLib, followsServer, songsOn } = require('./harness.cjs');
const { loadProfileScreen } = require('./profile-helpers.cjs');

// 🙋 The Me tab goes back to the old app's profile layout (the owner, 8 Dec 2026: "go back to how the layout for the
// old app was, just for this page only… make sure that the Snapchat, Instagram, TikTok is sitting above the share
// profile"). The Me tab (src/components/home/MePage.tsx) and a profile screen (src/app/(app)/profile/[id].tsx) show
// one and the same page, src/components/profile/ProfilePage.tsx, so they never drift apart.
// Your own profile, top to bottom: @username and the settings gear; your picture, Posts and Friends; your name,
// @username, bio; Snapchat / Instagram / TikTok; "Share profile"; your song; Edit profile / Friends / Keeps;
// 👀 Profile views; your posts.
// The pages are the real ones; the server and the shared buttons are stand-ins.

const ALICE = 'alice'; // the person logged in
const SONG = {
  song_title: 'Tessa', song_artist: 'Steve Jablonsky',
  song_artwork_url: 'https://is1-ssl.mzstatic.com/image/tessa.jpg',
  song_preview_url: 'https://audio-ssl.itunes.apple.com/tessa.m4a',
  song_link_url: 'https://music.apple.com/song/tessa',
};
const person = (id, changes = {}) => ({ id, username: id, display_name: `${id[0].toUpperCase()}${id.slice(1)} A`, bio: null, avatar_path: `${id}/me.jpg`, is_private: false, ...changes });
const alice = (changes = {}) => person(ALICE, { bio: 'Founder of Peekaboo', ...changes });
const post = (id, user = ALICE) => ({ id, user_id: user, media_path: `${user}/posts/${id}.jpg`, media_type: 'photo', poster_path: null, overlay_path: null, blur_path: null, drop_day: null, dare_day: null });
const SNAP = { snapchat: 'ali.snap', instagram: 'ali_gram', tiktok: null, shown: true };
const flush = () => act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
const flat = (style) => [style].flat(Infinity).reduce((all, part) => ({ ...all, ...(part || {}) }), {});
// Theme colors by name ("card", "pink"…) and the real sizes.
const theme = {
  colors: new Proxy({}, { get: (_target, name) => String(name) }),
  font: { heading: { fontSize: 20 }, body: { fontSize: 16 }, small: { fontSize: 13 } },
  radius: { sm: 10, md: 16, lg: 24, pill: 999 },
  space: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
};
// The real cleaning and checking of social links (the note under them uses it), with the server's answer from the test.
const realSocials = (fetchSocials) => ({
  ...loadPure('src/lib/socials.ts', {
    'react-native': { Linking: { openURL: async () => {} } },
    './cleanWords': { checkClean: () => null },
    './profileLink': realProfileLink(),
    './supabase': { supabase: {} },
  }),
  fetchSocials,
});
// A failed load is written to the log by the page; that is expected in a few tests, so it is kept out of the output.
async function quietly(work) {
  const warn = console.warn;
  console.warn = () => {};
  try { await work(); } finally { console.warn = warn; }
}
// An answer the test gives later (to see the page while it waits).
function later() {
  let give;
  const promise = new Promise((resolve) => { give = resolve; });
  return { promise, give };
}

// A pretend server and phone. `state` can be changed by a test while a page is open (what the server has, what fails,
// what waits); `calls` notes what the pages asked for and where they went.
// `server`: a pretend server WITH follows (harness followsServer). Without it, the server has no follows yet.
function world({ profiles = { [ALICE]: alice(SONG), bob: person('bob') }, stats = { posts: 21, friends: 134 }, posts = [post('p1'), post('p2')], relation = { kind: 'none' }, socials = SNAP, story = null, tabSpace = 80, fontScale, server, myBirthday = '1990-01-01', coins = false } = {}) {
  const calls = { routes: [], profile: [], stats: [], posts: [], relation: [], story: [], socials: [], viewed: [], bestiesWatch: [], sheets: [], songCards: [] };
  const state = { profiles, stats, posts, relation, socials, story, focused: true, id: 'bob', fail: new Set(), wait: {} };
  // Each server call: waits when the test asks it to, fails when the test says so, else gives what `state` has.
  const answer = async (name, value) => {
    if (state.wait[name]) await state.wait[name];
    if (state.fail.has(name)) throw new Error('no signal');
    return value();
  };
  const mocks = {
    'expo-router': {
      router: {
        push: (...args) => calls.routes.push(['push', ...args]),
        dismissTo: (...args) => calls.routes.push(['dismissTo', ...args]),
      },
      useLocalSearchParams: () => ({ id: state.id }),
      useIsFocused: () => state.focused,
    },
    '@/theme': theme,
    './HomeTabBar': { useTabBarSpace: () => tabSpace },
    '@/lib/auth': { useMe: () => ({ userId: ALICE, profile: profiles[ALICE] }) },
    // Your own birthday (lib/myBirthday.ts): only asked for on your own profile.
    '@/lib/myBirthday': { useMyBirthday: (me) => { calls.birthdayFor = me; return me ? myBirthday : undefined; } },
    '@/lib/profiles': {
      fetchProfile: (id) => { calls.profile.push(id); return answer('profile', () => state.profiles[id] ?? null); },
      fetchProfileStats: (id) => { calls.stats.push(id); return answer('stats', () => state.stats); },
    },
    '@/lib/posts': { onPostEdited: () => () => {}, fetchUserPosts: (id) => { calls.posts.push(id); return answer('posts', () => state.posts); } },
    '@/lib/friends': { fetchRelation: (me, id) => { calls.relation.push([me, id]); return answer('relation', () => state.relation); } },
    '@/lib/stories': { fetchStoryRing: (viewer, id) => { calls.story.push([viewer, id]); return answer('story', () => state.story); } },
    '@/lib/insights': {
      recordProfileView: (id) => { calls.viewed.push(id); },
    },
    // 📸 lib/profileShots.ts: `state.newShots` new screenshots of your profile; what the page asks is kept.
    '@/lib/profileShots': {
      useProfileScreenshots: (me, person, onTop) => { calls.shotWatch = [me, person, onTop]; },
      useNewProfileScreenshots: (me, active) => { calls.newShotsWatch = [me, active]; return { total: state.newShots ?? 0, fresh: state.newShots ?? 0 }; },
    },
    '@/lib/socials': realSocials((id) => { calls.socials.push(id); return answer('socials', () => state.socials); }),
    '@/lib/besties': {
      TOO_MANY_BESTIES: 'You can pin up to 3 besties – unpin one first',
      pinBestie: async () => {}, unpinBestie: async () => {},
      useBesties: (me, watch = true) => { calls.bestiesWatch.push(watch); return { ids: [], available: true }; },
    },
    '@/lib/songs': loadPure('src/lib/songs.ts', {}, songsOn),
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ report() {}, confirmBlock() {} }) },
    '@/components/Overlays': { useOverlays: () => ({ showOptions: (sheet) => calls.sheets.push(sheet), showToast() {} }) },
    '@/components/FriendActions': { FriendActions: host('FriendActions') },
    '@/components/FollowButton': { FollowButton: host('FollowButton') },
    '@/components/HitUpButton': { HitUpButton: host('HitUpButton') },
    '@/components/PlusBadge': { PlusBadge: host('PlusBadge') },
    // The grid draws the profile on top, then a square per post – or the empty message when there are none.
    '@/components/PostGrid': {
      PostGrid: (props) => React.createElement('PostGrid', props, props.header,
        ...(props.posts.length ? props.posts.map((item) => React.createElement('PostTile', { key: item.id, item })) : [props.empty])),
    },
    // The top bar draws its right-hand button, so a test can press it.
    '@/components/ScreenHeader': {
      ScreenHeader: (props) => React.createElement('ScreenHeader', props, props.right),
      RoundIconButton: host('RoundIconButton'),
      BrandIconButton: host('BrandIconButton'),
    },
    // The song card draws what it is given on its right (the Change button), so a test can press it.
    // It notes when a card appears ('on') and goes ('off'): a card that goes lets go of its player, so its sound stops.
    '@/components/SongCard': {
      SongCard: function SongCard(props) {
        React.useEffect(() => {
          calls.songCards.push('on');
          return () => { calls.songCards.push('off'); };
        }, []);
        return React.createElement('SongCard', props, props.right);
      },
    },
    '@/components/ProfilePhotoZoom': { ProfilePhotoZoom: host('ProfilePhotoZoom'), zoomBuzz() {} },
  };
  if (server) mocks['@/lib/follows'] = followsLib(mocks['@/lib/friends'], server);
  // 🪙 `coins`: this server has gold coins (then your own top bar has the balance chip).
  if (coins) mocks['@/lib/coins'] = { gold: {}, useCoinsHere: () => true, useCoins: () => 1250, refreshCoins: async () => {} };
  if (fontScale) {
    const base = loadScreen('src/components/profile/ProfilePage.tsx', mocks).modules['react-native'];
    mocks['react-native'] = { ...base, useWindowDimensions: () => ({ width: 320, height: 568, fontScale }) };
  }
  const setup = {
    calls, state, onCamera: 0,
    // The Me tab, as the home screen shows it.
    async me(visible = true) {
      const page = loadScreen('src/components/profile/ProfilePage.tsx', mocks);
      const tab = loadScreen('src/components/home/MePage.tsx', { ...mocks, '@/components/profile/ProfilePage': page.exports });
      const element = (shown) => React.createElement(tab.exports.MePage, { visible: shown, onCamera: () => { setup.onCamera += 1; } });
      let tree;
      await act(async () => { tree = renderer.create(element(visible)); });
      await flush();
      // The home screen shows or hides the tab (another tab was tapped, or another screen opened on top).
      tree.show = async (shown) => {
        await act(async () => { tree.update(element(shown)); });
        await flush();
      };
      return tree;
    },
    // A profile screen (profile/[id]) for `id`.
    async profile(id) {
      state.id = id;
      const screen = loadProfileScreen(mocks);
      let tree;
      await act(async () => { tree = renderer.create(React.createElement(screen.Component)); });
      await flush();
      return tree;
    },
    // How many times the pages asked the server for each thing.
    loads() { return { profile: calls.profile.length, stats: calls.stats.length, posts: calls.posts.length, story: calls.story.length, socials: calls.socials.length }; },
  };
  return setup;
}

// A Text inside one of the numbers (they are read out as one, e.g. "21 Posts").
function inNumber(node) {
  for (let at = node.parent; at; at = at.parent) if (at.type === 'View' && at.props.accessible) return true;
  return false;
}
// What is on the page from top to bottom, a few words per part.
function outline(tree) {
  return tree.root.findAll((node) => typeof node.type === 'string').flatMap((node) => {
    const { type, props } = node;
    if (type === 'ScreenHeader') return [`top:${props.title}`];
    if (type === 'BrandIconButton') return [`gear:${props.label}`];
    if (type === 'RoundIconButton') return [`more:${props.label}`];
    if (type === 'StoryAvatar') return ['picture'];
    if (type === 'View' && props.accessible && props.accessibilityLabel) return [`number:${props.accessibilityLabel}`];
    if (type === 'Pressable' && props.accessibilityLabel) return [`tap:${props.accessibilityLabel}`];
    if (type === 'Text' && props.accessibilityRole === 'header') return [`name:${textOf(node)}`];
    if (type === 'Text' && !inNumber(node)) return [`text:${textOf(node)}`];
    if (type === 'PlusBadge') return ['plus'];
    if (type === 'SocialPills') return ['socials'];
    if (type === 'Button') return [`button:${props.title}`];
    if (type === 'SongCard') return [`song:${props.song.title}`];
    if (type === 'FriendActions') return ['friend buttons'];
    if (type === 'FollowButton') return ['follow'];
    if (type === 'HitUpButton') return ['hit up'];
    if (type === 'PostTile') return [`post:${props.item.id}`];
    if (type === 'EmptyState') return [`empty:${props.title}`];
    if (type === 'ActivityIndicator') return ['spinner'];
    return [];
  });
}
const button = (tree, title) => tree.root.findAllByType('Button').find((node) => node.props.title === title);
const press = (node) => act(async () => { await node.props.onPress(); });
// Where pressing a button goes.
async function goes(setup, node) {
  setup.calls.routes.length = 0;
  await press(node);
  return JSON.parse(JSON.stringify(setup.calls.routes));
}
// The nearest View around a part (the row or the box it sits in).
function upToView(node) {
  let at = node.parent;
  while (at && at.type !== 'View') at = at.parent;
  return at;
}

// The old app's own-profile layout, with "Share profile" right under the social links.
const MY_PROFILE = [
  'picture',
  'number:21 Posts',
  // A server without follows yet: both numbers are your friends (lib/follows.ts fetchFollowCounts → null).
  'tap:My followers: 134', 'number:134 Followers',
  'tap:People I follow: 134', 'number:134 Following',
  'name:Alice A',
  'text:@alice', 'plus',
  'text:Founder of Peekaboo',
  'socials',
  'button:Share profile',
  'song:Tessa', 'button:Change',
  'button:Edit profile', 'button:Friends', 'button:Keeps',
  'button:👀 Profile views',
];

// ---------------------------------------------------------------------------
// 1. The Me tab: the old profile layout
// ---------------------------------------------------------------------------

test('Me tab: the old profile layout, top to bottom – Snapchat / Instagram / TikTok sit right above Share profile', async () => {
  const setup = world();
  const tree = await setup.me();
  try {
    assert.deepEqual(outline(tree), ['top:@alice', 'gear:Settings', ...MY_PROFILE, 'post:p1', 'post:p2']);
    const order = outline(tree);
    assert.equal(order.indexOf('button:Share profile'), order.indexOf('socials') + 1, 'Share profile is right under the social links');
    assert.ok(order.indexOf('button:Share profile') < order.indexOf('song:Tessa'), '…and above the song');
    // The social links are yours, from the server.
    assert.equal(tree.root.findByType('SocialPills').props.socials, setup.state.socials);
    // The same buttons as the old profile: small grey ones. Share profile is as wide as the page.
    const share = button(tree, 'Share profile');
    assert.equal(share.props.variant, 'secondary');
    assert.equal(share.props.small, true);
    assert.equal(share.props.icon, 'qr-code-outline');
    assert.equal(flat(share.props.style).flex, undefined, 'not squeezed into a row');
    assert.match(share.props.accessibilityLabel, /^Share profile/);
    // Everything was asked for once, for your own account.
    assert.deepEqual(setup.loads(), { profile: 1, stats: 1, posts: 1, story: 1, socials: 1 });
    assert.deepEqual(setup.calls.profile, [ALICE]);
    assert.deepEqual(setup.calls.story, [[ALICE, ALICE]]);
    assert.deepEqual(setup.calls.relation, [], 'no "are we friends" for yourself');
    assert.deepEqual(setup.calls.viewed, [], 'looking at your own profile is not a profile view');
  } finally { await unmount(tree); }
});

test('Me tab: no back button, the settings gear on the right, and room for the tab bar under the grid', async () => {
  const setup = world({ tabSpace: 80 });
  const tree = await setup.me();
  try {
    const top = tree.root.findByType('ScreenHeader');
    assert.equal(top.props.showBack, false, 'no back button on a tab');
    assert.equal(top.props.title, '@alice');
    assert.equal(top.props.right.props.icon, 'settings-sharp');
    assert.deepEqual(await goes(setup, top.props.right), [['push', '/settings']]);
    // The grid leaves the tab bar's height and a little more at the bottom.
    assert.equal(tree.root.findByType('PostGrid').props.bottomSpace, 80 + 16);
    // No ••• menu, no Add friend or Hit up on your own profile.
    assert.equal(tree.root.findAllByType('RoundIconButton').length, 0);
    assert.equal(tree.root.findAllByType('FollowButton').length, 0);
    assert.equal(tree.root.findAllByType('HitUpButton').length, 0);
    assert.equal(tree.root.findAllByType('FriendActions').length, 0);
  } finally { await unmount(tree); }
});

test('Me tab: Share profile opens your QR invite card; every other button goes where it did on the old profile', async () => {
  const setup = world();
  const tree = await setup.me();
  try {
    assert.deepEqual(await goes(setup, button(tree, 'Share profile')), [['push', '/invite-friends']]);
    assert.deepEqual(await goes(setup, button(tree, 'Change')), [['push', '/song']]);
    assert.deepEqual(await goes(setup, button(tree, 'Edit profile')), [['push', '/edit-profile']]);
    assert.deepEqual(await goes(setup, button(tree, 'Friends')), [['push', '/friends']]);
    assert.deepEqual(await goes(setup, button(tree, 'Keeps')), [['push', '/keeps']]);
    assert.deepEqual(await goes(setup, button(tree, '👀 Profile views')), [['push', '/profile-views']]);
    // The two numbers open your Followers and Following lists (follows/[id].tsx).
    const followers = tree.root.findAll((node) => node.type === 'Pressable' && node.props.accessibilityLabel === 'My followers: 134')[0];
    assert.equal(followers.props.accessibilityRole, 'button');
    assert.deepEqual(await goes(setup, followers), [['push', { pathname: '/follows/[id]', params: { id: ALICE, list: 'followers' } }]]);
    const following = tree.root.findAll((node) => node.type === 'Pressable' && node.props.accessibilityLabel === 'People I follow: 134')[0];
    assert.deepEqual(await goes(setup, following), [['push', { pathname: '/follows/[id]', params: { id: ALICE, list: 'following' } }]]);
    assert.equal(button(tree, 'Change').props.accessibilityLabel, 'Change your profile song');
  } finally { await unmount(tree); }
});

test('Me tab: new screenshots of your profile show on the Profile views button, which still opens Profile views', async () => {
  const setup = world();
  setup.state.newShots = 2;
  const tree = await setup.me();
  try {
    assert.equal(button(tree, '👀 Profile views'), undefined);
    assert.deepEqual(await goes(setup, button(tree, '👀 Profile views · 📸 2 new')), [['push', '/profile-views']]);
    assert.deepEqual(setup.calls.newShotsWatch, [ALICE, true], 'asked for your own profile while the tab shows');
  } finally { await unmount(tree); }
});

test('Me tab: no song yet → "Add a profile song 🎵" in the song\'s place, still under Share profile', async () => {
  const setup = world({ profiles: { [ALICE]: alice() } });
  const tree = await setup.me();
  try {
    const order = outline(tree);
    assert.equal(order.indexOf('button:Add a profile song 🎵'), order.indexOf('button:Share profile') + 1);
    assert.equal(tree.root.findAllByType('SongCard').length, 0);
    assert.deepEqual(await goes(setup, button(tree, 'Add a profile song 🎵')), [['push', '/song']]);
  } finally { await unmount(tree); }
});

test('Me tab: no social links → nothing there, and Share profile comes straight after the bio', async () => {
  const setup = world({ socials: null });
  const tree = await setup.me();
  try {
    assert.equal(tree.root.findByType('SocialPills').props.socials, null);
    const order = outline(tree);
    assert.deepEqual(order.slice(order.indexOf('text:Founder of Peekaboo'), order.indexOf('song:Tessa')), ['text:Founder of Peekaboo', 'socials', 'button:Share profile']);
  } finally { await unmount(tree); }
});

test('Me tab: links hidden from your friends get the note – between the links and Share profile', async () => {
  const setup = world({ socials: { ...SNAP, shown: false } });
  const tree = await setup.me();
  try {
    const order = outline(tree);
    const note = 'text:🙈 Your usernames are hidden from your friends (Settings → Privacy & safety). Your link still shows.';
    assert.deepEqual(order.slice(order.indexOf('socials'), order.indexOf('button:Share profile') + 1), ['socials', note, 'button:Share profile']);
  } finally { await unmount(tree); }
});

test('Me tab: a private account and Peekaboo+ show by your @username, like the old profile', async () => {
  const setup = world({ profiles: { [ALICE]: alice({ is_private: true, display_name: '', bio: '' }) } });
  const tree = await setup.me();
  try {
    const order = outline(tree);
    // No display name: the username stands in. No bio line.
    assert.deepEqual(order.slice(order.indexOf('name:alice'), order.indexOf('socials')), ['name:alice', 'text:@alice', 'plus', 'text:🔒 Private']);
    assert.equal(tree.root.findByType('PlusBadge').props.userId, ALICE);
  } finally { await unmount(tree); }
});

// 🔒 Who is private (the owner, 19 Dec 2026): with NO birthday saved your own profile says 🔒 Private even with your
// switch off. With a birthday saved (under 18 too) your own switch decides: off = no badge, on = 🔒 Private.
test('Me tab: with no birthday your account shows 🔒 Private even with the switch off; with a birthday (teens too) your switch decides', async () => {
  for (const [day, isPrivate, shown] of [
    [null, false, true],
    ['2011-02-02', false, false], // a teen who turned the switch off: public
    ['2011-02-02', true, true], // a teen with the switch on (how they start)
    ['1990-01-01', false, false],
    ['1990-01-01', true, true],
  ]) {
    const setup = world({ profiles: { [ALICE]: alice({ is_private: isPrivate }) }, myBirthday: day });
    const tree = await setup.me();
    try {
      assert.equal(outline(tree).includes('text:🔒 Private'), shown, `${day} ${isPrivate}`);
      assert.equal(setup.calls.birthdayFor, ALICE);
    } finally { await unmount(tree); }
  }
});

test('Me tab: your picture shows your story ring, and a tap (or a hold) shows it big', async () => {
  const setup = world({ story: { stories: [{ id: 's1' }], allSeen: false, closeFriends: true } });
  const tree = await setup.me();
  try {
    const picture = tree.root.findByType('StoryAvatar');
    assert.deepEqual({ ...picture.props.badge }, { allSeen: false, closeFriends: true });
    assert.equal(picture.props.size, 92);
    assert.equal(picture.props.label, 'See your profile picture');
    await act(async () => { picture.props.onLongPress(); });
    assert.equal(tree.root.findByType('ProfilePhotoZoom').props.visible, true);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// 2. Loading: only once the tab is open, again each time you come back, and pull to refresh
// ---------------------------------------------------------------------------

test('Me tab: nothing is loaded until the tab is showing; then it loads again each time you come back (e.g. after posting)', async () => {
  const setup = world();
  const tree = await setup.me(false);
  try {
    assert.deepEqual(setup.loads(), { profile: 0, stats: 0, posts: 0, story: 0, socials: 0 });
    // While it waits: your @username, the gear and a spinner – no back button.
    assert.deepEqual(outline(tree), ['top:@alice', 'gear:Settings', 'spinner']);
    assert.equal(tree.root.findByType('ScreenHeader').props.showBack, false);
    await tree.show(true);
    assert.deepEqual(setup.loads(), { profile: 1, stats: 1, posts: 1, story: 1, socials: 1 });
    // Another tab is tapped: nothing more.
    await tree.show(false);
    assert.deepEqual(setup.loads(), { profile: 1, stats: 1, posts: 1, story: 1, socials: 1 });
    // You post something, then come back: the number and the grid show it.
    setup.state.stats = { posts: 22, friends: 134 };
    setup.state.posts = [post('p3'), post('p1'), post('p2')];
    await tree.show(true);
    assert.deepEqual(setup.loads(), { profile: 2, stats: 2, posts: 2, story: 2, socials: 2 });
    assert.ok(outline(tree).includes('number:22 Posts'));
    assert.deepEqual(outline(tree).filter((line) => line.startsWith('post:')), ['post:p3', 'post:p1', 'post:p2']);
    // Besties are never asked for on your own profile.
    assert.ok(setup.calls.bestiesWatch.every((watch) => watch === false));
  } finally { await unmount(tree); }
});

test('Me tab: pull down to load everything again', async () => {
  const setup = world();
  const tree = await setup.me();
  try {
    const grid = () => tree.root.findByType('PostGrid');
    assert.equal(grid().props.refreshing, false);
    setup.state.posts = [post('p9')];
    await act(async () => { await grid().props.onRefresh(); });
    await flush();
    assert.deepEqual(setup.loads(), { profile: 2, stats: 2, posts: 2, story: 2, socials: 1 });
    assert.equal(grid().props.refreshing, false);
    assert.deepEqual(outline(tree).filter((line) => line.startsWith('post:')), ['post:p9']);
  } finally { await unmount(tree); }
});

test('Me tab: an older answer that comes in late never covers a newer one', async () => {
  const slow = later();
  const setup = world();
  setup.state.wait.stats = slow.promise;
  const tree = await setup.me();
  try {
    // You leave and come back: a second load starts and answers first, with newer numbers.
    setup.state.wait.stats = null;
    setup.state.stats = { posts: 22, friends: 135 };
    await tree.show(false);
    await tree.show(true);
    assert.ok(outline(tree).includes('number:22 Posts'));
    // The first load answers late (it was asked before you posted): it is left out.
    setup.state.stats = { posts: 21, friends: 134 };
    await act(async () => { slow.give(); });
    await flush();
    assert.ok(outline(tree).includes('number:22 Posts'));
  } finally { await unmount(tree); }
});

test('Me tab: no signal on the first load → "Couldn\'t load" with Try again (never "deleted"); a later failure keeps what you saw', async () => {
  const setup = world();
  setup.state.fail.add('profile');
  await quietly(async () => {
    const tree = await setup.me();
    try {
      const empty = tree.root.findByType('EmptyState');
      assert.equal(empty.props.title, "Couldn't load this profile");
      assert.doesNotMatch(JSON.stringify(outline(tree)), /deleted|isn't available/);
      // The signal is back: Try again shows your profile.
      setup.state.fail.clear();
      await press(button(tree, 'Try again'));
      await flush();
      assert.deepEqual(outline(tree).slice(2, 2 + MY_PROFILE.length), MY_PROFILE);
      // It fails again when you come back: what you saw stays.
      setup.state.fail.add('profile');
      await tree.show(false);
      await tree.show(true);
      assert.deepEqual(outline(tree).slice(2, 2 + MY_PROFILE.length), MY_PROFILE);
    } finally { await unmount(tree); }
  });
});

// ---------------------------------------------------------------------------
// 3. The grid, and the song
// ---------------------------------------------------------------------------

test('Me tab: an empty grid says it looks lonely, and "Take a photo" goes to the camera tab', async () => {
  const setup = world({ posts: [] });
  const tree = await setup.me();
  try {
    const empty = tree.root.findByType('EmptyState');
    assert.equal(empty.props.title, 'Your grid is looking a little lonely');
    assert.equal(empty.props.message, 'Take a pic, then pick "Post to my profile" to fill it up.');
    await press(button(tree, 'Take a photo'));
    assert.equal(setup.onCamera, 1);
    assert.deepEqual(setup.calls.routes, [], 'the camera tab, not another screen');
  } finally { await unmount(tree); }
});

test('Me tab: when you leave the tab the song card stays in its place but starts afresh, so a playing preview stops', async () => {
  const setup = world();
  const tree = await setup.me();
  try {
    assert.deepEqual(setup.calls.songCards, ['on']);
    await tree.show(false);
    assert.deepEqual(setup.calls.songCards, ['on', 'off', 'on'], 'no song plays on a hidden tab');
    assert.equal(tree.root.findAllByType('SongCard').length, 1);
    // Back on the tab: the same fresh card.
    await tree.show(true);
    assert.deepEqual(setup.calls.songCards, ['on', 'off', 'on']);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// 4. Profile screens (profile/[id]) – the same page
// ---------------------------------------------------------------------------

test('your own profile opened from elsewhere is the same page – with a back button and the old "Take a photo"', async () => {
  const setup = world({ posts: [] });
  const tree = await setup.profile(ALICE);
  try {
    assert.deepEqual(outline(tree).slice(0, 2 + MY_PROFILE.length), ['top:@alice', 'gear:Settings', ...MY_PROFILE]);
    assert.notEqual(tree.root.findByType('ScreenHeader').props.showBack, false, 'a back button');
    assert.equal(tree.root.findByType('PostGrid').props.bottomSpace, undefined, 'the grid keeps its own space at the bottom');
    assert.deepEqual(await goes(setup, button(tree, 'Share profile')), [['push', '/invite-friends']]);
    assert.deepEqual(await goes(setup, button(tree, 'Take a photo')), [['dismissTo', { pathname: '/', params: { page: 'camera' } }]]);
  } finally { await unmount(tree); }
});

test('someone else\'s profile: no Share profile and none of your own buttons; Follow and Hit up as before', async () => {
  const setup = world({ profiles: { [ALICE]: alice(SONG), bob: person('bob', { bio: 'hi', ...SONG }) }, posts: [post('b1', 'bob')], socials: null });
  const tree = await setup.profile('bob');
  try {
    assert.deepEqual(outline(tree), [
      'top:@bob', 'more:More',
      'picture',
      'number:21 Posts',
      'tap:bob\'s followers: 134', 'number:134 Followers',
      'tap:People bob follows: 134', 'number:134 Following',
      'name:Bob A',
      'text:@bob', 'plus',
      'text:hi',
      'socials',
      'song:Tessa',
      'follow', 'hit up',
      'post:b1',
    ]);
    for (const mine of ['Share profile', 'Change', 'Edit profile', 'Friends', 'Keeps', '👀 Profile views', 'Add a profile song 🎵']) {
      assert.equal(button(tree, mine), undefined, mine);
    }
    assert.notEqual(tree.root.findByType('ScreenHeader').props.showBack, false, 'a back button');
    // Their profile counts as a visit, and you are asked about besties while it is on screen.
    assert.deepEqual(setup.calls.viewed, ['bob']);
    assert.deepEqual(setup.calls.relation, [[ALICE, 'bob']]);
    assert.ok(setup.calls.bestiesWatch.includes(true));
    // Not your friend: their lists can't be opened.
    for (const label of ['bob\'s followers: 134', 'People bob follows: 134']) {
      const number = tree.root.findAll((node) => node.type === 'Pressable' && node.props.accessibilityLabel === label)[0];
      assert.equal(number.props.disabled, true, label);
    }
    // The ••• menu: Report and Block.
    await press(tree.root.findByType('RoundIconButton'));
    assert.deepEqual([...setup.calls.sheets.at(-1).options].map((option) => option.label), ['Report', 'Block']);
  } finally { await unmount(tree); }
});

test('a friend\'s profile: the 👯 Friends badge, the row of small buttons, the bestie menu – and still no Share profile', async () => {
  const setup = world({ relation: { kind: 'friends', linkId: 'link-1' }, socials: { ...SNAP, shown: true } });
  const tree = await setup.profile('bob');
  try {
    const order = outline(tree);
    assert.ok(order.includes('text:👯 Friends'));
    assert.ok(order.includes('friend buttons'));
    assert.equal(button(tree, 'Share profile'), undefined);
    assert.equal(tree.root.findByType('FriendActions').props.linkId, 'link-1');
    await press(tree.root.findByType('RoundIconButton'));
    assert.equal(setup.calls.sheets.at(-1).options[0].label, '💗 Pin as bestie');
    // Their lists open.
    assert.deepEqual(await goes(setup, tree.root.findAll((node) => node.type === 'Pressable' && node.props.accessibilityLabel === 'bob\'s followers: 134')[0]), [['push', { pathname: '/follows/[id]', params: { id: 'bob', list: 'followers' } }]]);
    assert.deepEqual(await goes(setup, tree.root.findAll((node) => node.type === 'Pressable' && node.props.accessibilityLabel === 'People bob follows: 134')[0]), [['push', { pathname: '/follows/[id]', params: { id: 'bob', list: 'following' } }]]);
  } finally { await unmount(tree); }
});

test('a private account you are not friends with: the lock, and no photos', async () => {
  const setup = world({ profiles: { [ALICE]: alice(), bob: person('bob', { is_private: true }) }, posts: [post('b1', 'bob')] });
  const tree = await setup.profile('bob');
  try {
    assert.equal(tree.root.findByType('PostGrid').props.posts.length, 0);
    assert.equal(tree.root.findByType('EmptyState').props.title, 'This account is private');
  } finally { await unmount(tree); }
});

test('a deleted account still says it isn\'t available', async () => {
  const setup = world();
  const tree = await setup.profile('gone');
  try {
    assert.equal(tree.root.findByType('EmptyState').props.title, "This account isn't available");
  } finally { await unmount(tree); }
});

test('profile/[id]: it loads when the screen comes into view, and again when you come back to it', async () => {
  const setup = world();
  setup.state.focused = true;
  const tree = await setup.profile('bob');
  try {
    assert.equal(setup.loads().profile, 1);
    // Another screen opens on top, then you come back.
    setup.state.focused = false;
    await act(async () => { tree.update(React.createElement(tree.root.type)); });
    setup.state.focused = true;
    await act(async () => { tree.update(React.createElement(tree.root.type)); });
    await flush();
    assert.equal(setup.loads().profile, 2);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// 5. Small phones and big text
// ---------------------------------------------------------------------------

test('320-wide phone with big text: Edit profile / Friends / Keeps go onto two lines instead of being cut off; the numbers shrink to fit', async () => {
  for (const fontScale of [1, 1.5]) {
    const setup = world({ fontScale, stats: { posts: 12345, friends: 999 } });
    const tree = await setup.me();
    try {
      const actions = ['Edit profile', 'Friends', 'Keeps'].map((title) => button(tree, title));
      const row = upToView(actions[0]);
      assert.ok(actions.every((node) => upToView(node) === row), 'one row');
      assert.equal(flat(row.props.style).flexDirection, 'row');
      assert.equal(flat(row.props.style).flexWrap, 'wrap');
      for (const node of actions) {
        const style = flat(node.props.style);
        assert.equal(style.flexGrow, 1);
        assert.equal(style.minWidth, 100 * fontScale, `${node.props.title} at ${fontScale}`);
      }
      for (const number of tree.root.findAll((node) => node.type === 'Text' && ['12345', '999'].includes(textOf(node)))) {
        assert.equal(number.props.numberOfLines, 1);
        assert.equal(number.props.adjustsFontSizeToFit, true);
        assert.ok(number.props.maxFontSizeMultiplier <= 1.3);
      }
      // The name and the other words grow with big text, but not without limit.
      for (const node of tree.root.findAllByType('Text')) assert.ok(node.props.maxFontSizeMultiplier <= 1.4, textOf(node));
    } finally { await unmount(tree); }
  }
});

// ---------------------------------------------------------------------------
// 6. The files
// ---------------------------------------------------------------------------

test('Me files: the Me tab and profile/[id] are one page; the new-look Me parts are gone', () => {
  const tab = readSource('src/components/home/MePage.tsx');
  assert.match(tab, /export function MePage\(\{ visible, onCamera \}: \{ visible: boolean; onCamera: \(\) => void \}\)/);
  assert.match(tab, /<ProfilePage id=\{userId\} active=\{visible\} tab=\{\{ bottomSpace, onCamera \}\} \/>/);
  assert.match(tab, /useTabBarSpace\(\)/);
  const route = readSource('src/app/(app)/profile/[id].tsx');
  assert.match(route, /<ProfilePage id=\{id\} active=\{focused\} \/>/);
  const page = readSource('src/components/profile/ProfilePage.tsx');
  assert.doesNotMatch(page, /from '@\/lib\/supabase'/, 'the server is only asked through lib/');
  // One Share profile, only on your own profile.
  assert.equal(page.match(/title="Share profile"/g).length, 1);
  assert.match(page, /\{isMe \? \(\s+<Button\s+title="Share profile"/);
  for (const gone of ['src/components/home/me/MeStat.tsx', 'src/components/home/me/SocialsCard.tsx', 'src/components/home/me/GridTabs.tsx', 'src/components/home/me/KeepTile.tsx', 'src/lib/meCards.ts']) {
    assert.equal(fs.existsSync(path.join(__dirname, '../..', gone)), false, gone);
  }
});

test('the profile screen hands the person and "on screen right now" to the page', async () => {
  const state = { focused: true };
  const screen = loadScreen('src/app/(app)/profile/[id].tsx', {
    'expo-router': { useLocalSearchParams: () => ({ id: 'bob' }), useIsFocused: () => state.focused },
    '@/components/profile/ProfilePage': { ProfilePage: host('ProfilePage') },
  });
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.Component)); });
  try {
    const page = () => tree.root.findByType('ProfilePage').props;
    assert.deepEqual({ id: page().id, active: page().active, tab: page().tab }, { id: 'bob', active: true, tab: undefined });
    state.focused = false;
    await act(async () => { tree.update(React.createElement(screen.Component)); });
    assert.equal(page().active, false);
  } finally { await unmount(tree); }
});

// The profile grid (src/components/PostGrid.tsx): its squares and their badges, and the room at the bottom.
test('PostGrid: its squares, badges and tap are as before; the room at the bottom is 48 unless the Me tab asks for more', async () => {
  const screen = loadScreen('src/components/PostGrid.tsx', {
    'expo-image': { Image: host('ExpoImage') },
    '@/lib/drop': { useMyDrops: () => null, isDropLocked: () => false, visiblePath: (item) => item.media_path },
    '@/lib/media': { useMediaUrls: (paths) => Object.fromEntries(paths.map((item) => [item, `https://example.invalid/${item}`])) },
  });
  const { PostGrid } = screen.exports;
  const posts = [{ ...post('p1'), media_type: 'video', drop_day: '2026-12-07', dare_day: '2026-12-07' }];
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(PostGrid, { posts, header: null, refreshing: false, onRefresh() {} })); });
  try {
    const tile = tree.root.findAll((node) => node.type === 'Pressable' && node.props.accessibilityLabel === 'Open photo');
    assert.equal(tile.length, 1);
    assert.deepEqual(tree.root.findAllByType('Ionicons').map((node) => node.props.name), ['play']);
    assert.ok(textOf(tree.toJSON()).includes('👀'));
    assert.ok(!textOf(tree.toJSON()).includes('🎯'), 'no dare badge any more');
    await act(async () => { tile[0].props.onPress(); });
    assert.deepEqual(screen.calls.routes, [['push', '/post/p1']]);
    assert.equal(flat(tree.root.findByType('FlatList').props.contentContainerStyle).paddingBottom, 48);
    await act(async () => { tree.update(React.createElement(PostGrid, { posts, header: null, refreshing: false, onRefresh() {}, bottomSpace: 96 })); });
    assert.equal(flat(tree.root.findByType('FlatList').props.contentContainerStyle).paddingBottom, 96);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// 5. Followers and Following (8 Dec 2026), on a server that has them
// ---------------------------------------------------------------------------

// A server with follows: the two numbers, the bio and song by the server's rule, and your follow rows with Bob.
function followWorld({ counts = { followers: 1, following: 12 }, about, rows = [], ...rest } = {}) {
  const server = followsServer({
    rpcs: { follow_counts: async () => ({ data: counts }), profile_about: async () => ({ data: about ?? null }) },
    tables: { follows: rows.map(([follower, followee, status = 'accepted']) => ({ follower_id: follower, followee_id: followee, status, created_at: '2026-12-08T10:00:00Z' })) },
  });
  return world({ server, ...rest });
}
const ABOUT_BOB = { bio: 'from the server', song: { title: 'Tessa', artist: 'Steve Jablonsky', artwork_url: SONG.song_artwork_url, preview_url: SONG.song_preview_url, link_url: SONG.song_link_url }, hidden: false };

test('followers and following: the server\'s two numbers – "1 Follower", never "1 Followers"', async () => {
  const setup = followWorld({ about: ABOUT_BOB });
  const tree = await setup.profile('bob');
  try {
    const order = outline(tree);
    assert.ok(order.includes('number:1 Follower'));
    assert.ok(order.includes('number:12 Following'));
    assert.ok(order.includes("tap:bob's followers: 1"));
    assert.ok(order.includes('tap:People bob follows: 12'));
    // The bio and song come from the server's rule (profile_about), not the profile row.
    assert.ok(order.includes('text:from the server'));
    assert.ok(order.includes('song:Tessa'));
    assert.ok(order.includes('follow'));
  } finally { await unmount(tree); }
});

test('a private account you don\'t follow: only the picture, name, @username, the two numbers and Follow', async () => {
  const bob = person('bob', { is_private: true, bio: 'secret bio', ...SONG });
  const setup = followWorld({ profiles: { [ALICE]: alice(), bob }, posts: [post('b1', 'bob')], socials: SNAP, story: { stories: [{ id: 's1' }], allSeen: false, closeFriends: false }, about: { bio: null, song: null, hidden: true } });
  const tree = await setup.profile('bob');
  try {
    assert.deepEqual(outline(tree), [
      'top:@bob', 'more:More',
      'picture',
      "tap:bob's followers: 1", 'number:1 Follower',
      'tap:People bob follows: 12', 'number:12 Following',
      'name:Bob A',
      'text:@bob', 'plus', 'text:🔒 Private',
      'socials',
      'follow',
      'empty:This account is private',
    ]);
    // No posts count, bio, song, links, story ring, grid or Hit up.
    assert.equal(tree.root.findByType('SocialPills').props.socials, null);
    assert.equal(tree.root.findByType('StoryAvatar').props.badge, null);
    assert.equal(tree.root.findByType('PostGrid').props.posts.length, 0);
    assert.equal(tree.root.findAllByType('HitUpButton').length, 0);
    assert.equal(tree.root.findByType('EmptyState').props.message, 'Follow to see their posts and stories.');
    assert.doesNotMatch(JSON.stringify(outline(tree)), /secret bio|Tessa/);
  } finally { await unmount(tree); }
});

test('a private account you asked to follow: "Requested", and the lock says your request is waiting', async () => {
  const setup = followWorld({ profiles: { [ALICE]: alice(), bob: person('bob', { is_private: true }) }, rows: [[ALICE, 'bob', 'pending']], about: { bio: null, song: null, hidden: true } });
  const tree = await setup.profile('bob');
  try {
    assert.equal(tree.root.findByType('FollowButton').props.relation.kind, 'requested');
    assert.equal(tree.root.findByType('EmptyState').props.message, "Your follow request is waiting. Once @bob accepts, you'll see their posts and stories.");
  } finally { await unmount(tree); }
});

test('a private account you follow: everything shows, with Following on the button; someone who follows you says so', async () => {
  const setup = followWorld({ profiles: { [ALICE]: alice(), bob: person('bob', { is_private: true }) }, posts: [post('b1', 'bob')], rows: [[ALICE, 'bob']], about: ABOUT_BOB });
  const tree = await setup.profile('bob');
  try {
    assert.equal(tree.root.findByType('FollowButton').props.relation.kind, 'following');
    assert.ok(outline(tree).includes('text:from the server'));
    assert.ok(outline(tree).includes('number:21 Posts'));
    assert.deepEqual(tree.root.findByType('PostGrid').props.posts.map((item) => item.id), ['b1']);
    assert.equal(tree.root.findAllByType('HitUpButton').length, 1);
  } finally { await unmount(tree); }

  const back = followWorld({ rows: [['bob', ALICE]], about: ABOUT_BOB });
  const second = await back.profile('bob');
  try {
    assert.ok(outline(second).includes('text:Follows you'));
    assert.equal(second.root.findByType('FollowButton').props.relation.kind, 'follows_you');
  } finally { await unmount(second); }
});

test('a private account you follow that also asked to follow you: open (Accept / Decline), not the lock', async () => {
  for (const about of [ABOUT_BOB, null]) {
    // With the server's answer (not hidden), and without one (an older server, or it couldn't say): the same.
    const setup = followWorld({ profiles: { [ALICE]: alice(), bob: person('bob', { is_private: true, bio: 'bio on the row' }) }, posts: [post('b1', 'bob')], rows: [[ALICE, 'bob'], ['bob', ALICE, 'pending']], about });
    const tree = await setup.profile('bob');
    try {
      assert.deepEqual(JSON.parse(JSON.stringify(tree.root.findByType('FollowButton').props.relation)), { kind: 'asked_you', youFollow: 'following' });
      assert.ok(outline(tree).includes('number:21 Posts'), String(about));
      assert.deepEqual(tree.root.findByType('PostGrid').props.posts.map((item) => item.id), ['b1']);
      assert.equal(tree.root.findAllByType('HitUpButton').length, 1);
    } finally { await unmount(tree); }
  }
});

test('a private account you asked to follow, that also asked to follow you: the lock says your request is waiting', async () => {
  const setup = followWorld({ profiles: { [ALICE]: alice(), bob: person('bob', { is_private: true }) }, rows: [[ALICE, 'bob', 'pending'], ['bob', ALICE, 'pending']], about: { bio: null, song: null, hidden: true } });
  const tree = await setup.profile('bob');
  try {
    assert.equal(tree.root.findByType('EmptyState').props.message, "Your follow request is waiting. Once @bob accepts, you'll see their posts and stories.");
  } finally { await unmount(tree); }
});

test('the server says a profile is hidden: locked, even when the app thinks otherwise', async () => {
  const setup = followWorld({ profiles: { [ALICE]: alice(), bob: person('bob', { is_private: false }) }, posts: [post('b1', 'bob')], about: { bio: null, song: null, hidden: true } });
  const tree = await setup.profile('bob');
  try {
    assert.equal(tree.root.findByType('EmptyState').props.title, 'This account is private');
    assert.equal(tree.root.findByType('PostGrid').props.posts.length, 0);
  } finally { await unmount(tree); }
});

test('the three numbers share the room evenly, with a gap, so they never run into each other on a small phone', async () => {
  const setup = followWorld({ fontScale: 1.4, about: ABOUT_BOB });
  const tree = await setup.profile('bob');
  try {
    const stats = tree.root.findAll((node) => node.type === 'View' && flat(node.props.style).flexDirection === 'row' && flat(node.props.style).gap > 0 && node.findAll((child) => child.props.accessibilityLabel === '21 Posts').length > 0);
    assert.ok(stats.length > 0, 'a row with a gap');
    const row = stats.at(-1);
    const shares = row.children.filter((child) => typeof child !== 'string');
    assert.equal(shares.length, 3);
    for (const share of shares) {
      assert.equal(flat(share.props.style).flex, 1);
      assert.equal(flat(share.props.style).minWidth, 0);
    }
  } finally { await unmount(tree); }
});

test('Me tab with gold coins: the balance chip sits before the settings gear, and only on your own profile', async () => {
  const setup = world({ coins: true });
  const tree = await setup.me();
  try {
    const top = tree.root.findByType('ScreenHeader');
    assert.equal(top.props.rightWide, true, 'the top bar gives the chip and the gear the room they need');
    const kinds = top.findAll((node) => node.type === 'CoinChip' || node.type === 'BrandIconButton').map((node) => node.type);
    assert.deepEqual(kinds, ['CoinChip', 'BrandIconButton']);
    // The chip only asks for the balance while the Me tab is the one on screen.
    assert.equal(top.findByType('CoinChip').props.active, true);
    await tree.show(false);
    assert.equal(tree.root.findByType('ScreenHeader').findByType('CoinChip').props.active, false);
    await tree.show(true);
    assert.deepEqual(await goes(setup, tree.root.findByType('ScreenHeader').findByType('BrandIconButton')), [['push', '/settings']]);
  } finally { await unmount(tree); }

  // Someone else's profile: no chip, and the top bar is the usual one.
  const other = await setup.profile('bob');
  try {
    const top = other.root.findByType('ScreenHeader');
    assert.equal(other.root.findAllByType('CoinChip').length, 0);
    assert.ok(!top.props.rightWide);
  } finally { await unmount(other); }
});

test('the coin pills sit in the @username row: no empty row (and no extra gap) under it for people without them', async () => {
  const setup = world();
  const other = await setup.profile('bob');
  try {
    // The nearest View around something.
    const rowOf = (node) => { let up = node.parent; while (up && up.type !== 'View') up = up.parent; return up; };
    const username = other.root.findAll((node) => node.type === 'Text' && textOf(node) === '@bob').at(-1);
    const row = rowOf(username);
    assert.equal(other.root.findAllByType('ProfileBadgePills').length, 0, 'no Gold Eye badge on profiles any more');
    for (const pill of ['ProfileRichPill']) {
      // (assert.ok, not assert.equal: a failed equal would try to print the whole screen.)
      assert.ok(rowOf(other.root.findByType(pill)) === row, `${pill} is in the @username row`);
    }
  } finally { await unmount(other); }
});

test('Me tab without gold coins on the server: the top bar is the gear alone, as before', async () => {
  const setup = world();
  const tree = await setup.me();
  try {
    const top = tree.root.findByType('ScreenHeader');
    assert.equal(tree.root.findAllByType('CoinChip').length, 0);
    assert.ok(!top.props.rightWide);
    assert.equal(top.props.right.props.icon, 'settings-sharp');
  } finally { await unmount(tree); }
});
