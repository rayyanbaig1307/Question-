const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, loadPure, act, textOf, unmount, host, readSource } = require('./harness.cjs');

// 🙋 The Me tab of the new look (7 Dec 2026): src/components/home/MePage.tsx and its small parts in
// src/components/home/me/. From the top: "Me" with Add friends and Settings, your picture and your numbers (Posts,
// Friends, and Views when you share them), your name with the Plus badge, @username, bio, "Share profile" and Edit,
// your social links (or a tip to add them), your profile song, then Posts | Keeps and the grid.
// The page, its parts and the "hide this tip" file are the real ones; the server and the shared buttons are stand-ins.

const ALICE = 'alice'; // the person logged in
const SONG = {
  song_title: 'Tessa', song_artist: 'Steve Jablonsky',
  song_artwork_url: 'https://is1-ssl.mzstatic.com/image/tessa.jpg',
  song_preview_url: 'https://audio-ssl.itunes.apple.com/tessa.m4a',
  song_link_url: 'https://music.apple.com/song/tessa',
};
const me = (changes = {}) => ({ id: ALICE, username: 'alice', display_name: 'Alice A', bio: 'Founder of Peekaboo', avatar_path: 'alice/me.jpg', is_private: false, ...changes });
const post = (id, changes = {}) => ({ id, user_id: ALICE, media_path: `alice/posts/${id}.jpg`, media_type: 'photo', poster_path: null, overlay_path: null, blur_path: null, drop_day: null, dare_day: null, ...changes });
const keep = (id, changes = {}) => ({ id, user_id: ALICE, media_path: `alice/keeps/${id}.jpg`, media_type: 'photo', poster_path: null, overlay_path: null, created_at: '2026-12-07T10:00:00Z', ...changes });
const views = (changes = {}) => ({ sharing: true, plus: false, people: 12, visits: 69, viewers: [], hints: [], ...changes });
const NO_SOCIALS = { snapchat: null, instagram: null, tiktok: null, shown: true };
const flush = () => act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
const flat = (style) => [style].flat(Infinity).reduce((all, part) => ({ ...all, ...(part || {}) }), {});
// Theme colors by name ("card", "pink"…) and the real sizes.
const theme = {
  colors: new Proxy({}, { get: (_target, name) => String(name) }),
  font: { title: { fontSize: 28 }, body: { fontSize: 16 }, small: { fontSize: 13 } },
  radius: { sm: 10, md: 16, lg: 24, pill: 999 },
  space: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
  pageBackground: 'PAGE',
};
// The files this test is about.
const FILES = [
  'src/components/home/MePage.tsx',
  'src/components/home/me/MeStat.tsx',
  'src/components/home/me/SocialsCard.tsx',
  'src/components/home/me/GridTabs.tsx',
  'src/components/home/me/KeepTile.tsx',
  'src/lib/meCards.ts',
];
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

// The Me page with a pretend server. `memory` is the phone's memory (give two pages the same one to see what is
// remembered). `state` can be changed by a test while the page is open (what the server has, what fails, what waits).
function loadPage({ who = ALICE, profile = me(), stats = { posts: 21, friends: 134 }, profileViews = views(), posts = [], keeps = [], story = null, socials = NO_SOCIALS, memory = new Map(), tabSpace = 80 } = {}) {
  const calls = { routes: [], stats: [], views: 0, posts: [], keeps: [], story: [], socials: [], refreshProfile: 0, zoom: 0, warnings: [], paths: [], songCards: [] };
  const state = { profile, stats, views: profileViews, posts, keeps, story, socials, fail: new Set(), wait: {} };
  // Each server call: waits when the test asks it to, fails when the test says so, else gives what `state` has.
  const answer = async (name, value) => {
    if (state.wait[name]) await state.wait[name];
    if (state.fail.has(name)) throw new Error('no signal');
    return value();
  };
  const storage = {
    getItem: async (key) => memory.get(key) ?? null,
    setItem: async (key, value) => { memory.set(key, value); },
  };
  const shared = {
    'expo-router': { router: { push: (...args) => calls.routes.push(['push', ...args]) } },
    'expo-image': { Image: host('ExpoImage') },
    '@/theme': theme,
    './HomeTabBar': { useTabBarSpace: () => tabSpace },
    '@/lib/auth': {
      useMe: () => ({ userId: who, profile: state.profile, refreshProfile: async () => { calls.refreshProfile += 1; return state.profile; } }),
    },
    '@/lib/profiles': { fetchProfileStats: (id) => { calls.stats.push(id); return answer('stats', () => state.stats); } },
    // Like the real one: never throws, null when it can't be loaded.
    '@/lib/insights': { fetchMyProfileViews: () => { calls.views += 1; return answer('views', () => state.views).catch(() => null); } },
    '@/lib/posts': { fetchUserPosts: (id) => { calls.posts.push(id); return answer('posts', () => state.posts); } },
    '@/lib/keeps': { fetchKeeps: (id) => { calls.keeps.push(id); return answer('keeps', () => state.keeps); } },
    '@/lib/stories': { fetchStoryRing: (viewer, id) => { calls.story.push([viewer, id]); return answer('story', () => state.story); } },
    '@/lib/socials': {
      ...loadPure('src/lib/socials.ts', {
        'react-native': { Linking: { openURL: async () => {} } },
        './cleanWords': { checkClean: () => null },
        './supabase': { supabase: {} },
      }),
      socialsAvailable: (id) => { calls.socials.push(id); return answer('socials', () => state.socials); },
    },
    // The real "hide this tip" file, on the pretend phone memory.
    '@/lib/meCards': loadPure('src/lib/meCards.ts', { '@react-native-async-storage/async-storage': storage }),
    '@/lib/songs': loadPure('src/lib/songs.ts'),
    // Your own posts are never locked; the page asks with "your drops: not needed" (null).
    '@/lib/drop': {
      visiblePath: (item, viewer, mine) => { calls.paths.push([item.id, viewer, mine]); return item.media_type === 'video' ? item.poster_path : item.media_path; },
      isDropLocked: (item, viewer) => item.user_id !== viewer,
    },
    '@/lib/media': { useMediaUrls: (paths) => Object.fromEntries(paths.map((path) => [path, `https://example.invalid/${path}`])) },
    '@/components/PostGrid': { PostTile: host('PostTile') },
    '@/components/PlusBadge': { PlusBadge: host('PlusBadge') },
    '@/components/ProfilePhotoZoom': { ProfilePhotoZoom: host('ProfilePhotoZoom'), zoomBuzz: () => { calls.zoom += 1; } },
    '@/components/SocialPills': { SocialPills: host('SocialPills') },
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
    '@/components/StoryAvatar': { StoryAvatar: host('StoryAvatar') },
    '@/components/EmptyState': { EmptyState: host('EmptyState') },
  };
  const stat = loadScreen('src/components/home/me/MeStat.tsx', shared);
  const card = loadScreen('src/components/home/me/SocialsCard.tsx', shared);
  const tabs = loadScreen('src/components/home/me/GridTabs.tsx', shared);
  const keepTile = loadScreen('src/components/home/me/KeepTile.tsx', shared);
  const screen = loadScreen('src/components/home/MePage.tsx', {
    ...shared,
    './me/MeStat': stat.exports,
    './me/SocialsCard': card.exports,
    './me/GridTabs': tabs.exports,
    './me/KeepTile': keepTile.exports,
  });
  const { MePage } = screen.exports;
  const page = {
    screen, calls, state, memory,
    onCamera: 0,
    element(visible) { return React.createElement(MePage, { visible, onCamera: () => { page.onCamera += 1; } }); },
    async render(visible = true) {
      let tree;
      await act(async () => { tree = renderer.create(page.element(visible)); });
      await flush();
      return tree;
    },
    // The home screen shows or hides the page (another tab was tapped, or another screen opened on top).
    async show(tree, visible) {
      await act(async () => { tree.update(page.element(visible)); });
      await flush();
    },
    // How many times the page asked the server for each thing.
    loads() { return { stats: calls.stats.length, views: calls.views, posts: calls.posts.length, keeps: calls.keeps.length, story: calls.story.length, socials: calls.socials.length }; },
  };
  return page;
}

// What is on the page from top to bottom, a few words per part.
function outline(tree) {
  return tree.root.findAll((node) => typeof node.type === 'string').flatMap(({ type, props }) => {
    if (type === 'TabHeader') return [`title:${props.title}`];
    if (type === 'CircleButton') return [`round:${props.label}`];
    if (type === 'StoryAvatar') return [`picture:${props.size}`];
    if (type === 'PlusBadge') return [`plus:${props.userId}`];
    if (type === 'SocialPills') return ['socials'];
    if (type === 'SongCard') return [`song:${props.song.title}`];
    if (type === 'PillButton') return [`pill:${props.title}`];
    if (type === 'PostTile') return [`post:${props.item.id}`];
    if (type === 'EmptyState') return [`empty:${props.title}`];
    if (type === 'ActivityIndicator') return ['spinner'];
    if (type === 'View' && props.accessibilityRole === 'tablist') return ['tabs'];
    if (type === 'View' && props.accessible && props.accessibilityLabel) return [`number:${props.accessibilityLabel}`];
    if (type === 'Pressable' && props.accessibilityLabel) return [`tap:${props.accessibilityLabel}`];
    return [];
  });
}
const tap = (tree, label) => tree.root.findAllByType('Pressable').find((node) => node.props.accessibilityLabel === label);
const round = (tree, label) => tree.root.findAllByType('CircleButton').find((node) => node.props.label === label);
const pill = (tree, title) => tree.root.findAllByType('PillButton').find((node) => node.props.title === title);
const said = (tree) => tree.root.findAllByType('Text').map(textOf);
// The number and the word of one stat ("21", "Posts"), found by what a screen reader says.
function statShown(tree, spoken) {
  const node = tree.root.findAll((item) => typeof item.type === 'string' && item.props.accessibilityLabel === spoken)[0];
  return node ? node.findAllByType('Text').map(textOf) : null;
}
const press = (node) => act(async () => { await node.props.onPress(); });
// The nearest View around a part (the row or the box it sits in).
function upToView(node) {
  let at = node.parent;
  while (at && at.type !== 'View') at = at.parent;
  return at;
}

// ---------------------------------------------------------------------------
// 1. What is on the page, and in which order
// ---------------------------------------------------------------------------

test('Me: Add friends and Settings, your picture and numbers, name with the Plus badge, Share profile and Edit, the socials tip, your song, Posts | Keeps and your posts', async () => {
  const page = loadPage({ profile: me(SONG), posts: [post('p1'), post('p2'), post('p3'), post('p4')] });
  const tree = await page.render();
  try {
    assert.deepEqual(outline(tree), [
      'title:Me', 'round:Add friends', 'round:Settings',
      'picture:92',
      'number:21 posts', 'tap:134 friends', 'tap:69 profile views in the last 30 days',
      'plus:alice',
      'pill:Share profile', 'round:Edit profile',
      'socials',
      'pill:Add', 'tap:Hide this tip',
      'song:Tessa', 'pill:Change',
      'tabs', 'tap:Posts', 'tap:Keeps',
      'post:p1', 'post:p2', 'post:p3', 'post:p4',
    ]);
    const words = said(tree);
    for (const line of ['21', 'Posts', '134', 'Friends', '69', 'Views', 'Alice A', '@alice', 'Founder of Peekaboo', 'Add your Snap and Insta so friends can find you']) {
      assert.ok(words.includes(line), `"${line}" is on the page`);
    }
    // No "Peeked" tab: there is no such list.
    assert.equal(words.some((line) => /peeked/i.test(line)), false);
    // Everything was asked for once, for this account (your story ring too); keeps wait for their tab.
    assert.deepEqual(page.loads(), { stats: 1, views: 1, posts: 1, keeps: 0, story: 1, socials: 1 });
    assert.deepEqual(page.calls.stats, [ALICE]);
    assert.deepEqual(page.calls.story, [[ALICE, ALICE]]);
    // The page fills the screen on the page background, and leaves room for the tab bar under the grid.
    assert.equal(flat(tree.root.findByType('View').props.style).backgroundColor, 'PAGE');
    const list = tree.root.findByType('FlatList');
    assert.equal(list.props.numColumns, 3);
    assert.equal(flat(list.props.contentContainerStyle).paddingBottom, 80 + 16);
  } finally { await unmount(tree); }
});

test('Me: the display name, or the username when there is none; a private account says so; no bio line without a bio', async () => {
  const page = loadPage({ profile: me({ display_name: '', bio: '', is_private: true }) });
  const tree = await page.render();
  try {
    const words = said(tree);
    assert.ok(words.includes('alice'), 'the username stands in for the name');
    assert.ok(words.includes('@alice · 🔒 Private'));
    assert.equal(words.includes('Founder of Peekaboo'), false);
    // The name is a heading, on at most two lines, and grows only a little with big text.
    const name = tree.root.findAllByType('Text').find((node) => textOf(node) === 'alice');
    assert.equal(name.props.accessibilityRole, 'header');
    assert.equal(name.props.numberOfLines, 2);
    assert.equal(name.props.maxFontSizeMultiplier, 1.3);
  } finally { await unmount(tree); }
});

test('Me: while your profile is still loading there is a spinner (and the top buttons), never a crash', async () => {
  const page = loadPage({ profile: null });
  const tree = await page.render();
  try {
    assert.deepEqual(outline(tree), ['title:Me', 'round:Add friends', 'round:Settings', 'spinner']);
    // It arrives: the page draws itself.
    page.state.profile = me();
    await page.show(tree, true);
    assert.ok(said(tree).includes('Alice A'));
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// 2. The numbers
// ---------------------------------------------------------------------------

test('Me numbers: "–" while loading (never a made-up 0), then the real ones; Views only once it answered', async () => {
  const stats = later();
  const seen = later();
  const page = loadPage();
  page.state.wait.stats = stats.promise;
  page.state.wait.views = seen.promise;
  const tree = await page.render();
  try {
    assert.deepEqual(statShown(tree, 'Posts'), ['–', 'Posts']);
    assert.deepEqual(statShown(tree, 'Friends'), ['–', 'Friends']);
    assert.equal(said(tree).includes('0'), false, 'no 0 while loading');
    assert.equal(said(tree).includes('Views'), false, 'no Views until it answered');
    await act(async () => { stats.give(); });
    await flush();
    assert.deepEqual(statShown(tree, '21 posts'), ['21', 'Posts']);
    assert.deepEqual(statShown(tree, '134 friends'), ['134', 'Friends']);
    await act(async () => { seen.give(); });
    await flush();
    assert.deepEqual(statShown(tree, '69 profile views in the last 30 days'), ['69', 'Views']);
  } finally { await unmount(tree); }
});

test('Me numbers: one of each is shown and said as one ("1 Post", "1 Friend", "1 View"); zero is a real zero', async () => {
  let page = loadPage({ stats: { posts: 1, friends: 1 }, profileViews: views({ visits: 1, people: 1 }) });
  let tree = await page.render();
  try {
    assert.deepEqual(statShown(tree, '1 post'), ['1', 'Post']);
    assert.deepEqual(statShown(tree, '1 friend'), ['1', 'Friend']);
    assert.deepEqual(statShown(tree, '1 profile view in the last 30 days'), ['1', 'View']);
  } finally { await unmount(tree); }
  page = loadPage({ stats: { posts: 0, friends: 0 }, profileViews: views({ visits: 0, people: 0 }) });
  tree = await page.render();
  try {
    assert.deepEqual(statShown(tree, '0 posts'), ['0', 'Posts']);
    assert.deepEqual(statShown(tree, '0 friends'), ['0', 'Friends']);
    assert.deepEqual(statShown(tree, '0 profile views in the last 30 days'), ['0', 'Views']);
  } finally { await unmount(tree); }
});

test('Me numbers: no Views when you don\'t share your profile views, or when they can\'t be loaded', async () => {
  for (const profileViews of [views({ sharing: false, visits: 0, people: 0 }), null]) {
    const page = loadPage({ profileViews });
    const tree = await page.render();
    try {
      assert.equal(said(tree).includes('Views'), false, JSON.stringify(profileViews));
      assert.equal(tree.root.findAll((node) => /views/.test(node.props.accessibilityLabel ?? '')).length, 0);
      assert.deepEqual(statShown(tree, '21 posts'), ['21', 'Posts']);
    } finally { await unmount(tree); }
  }
});

test('Me numbers: a load that fails shows "–" (not 0), and a later failure keeps the numbers already shown', async () => {
  const page = loadPage();
  page.state.fail.add('stats');
  page.state.fail.add('views');
  await quietly(async () => {
    const tree = await page.render();
    try {
      assert.deepEqual(statShown(tree, 'Posts'), ['–', 'Posts']);
      assert.equal(said(tree).includes('Views'), false);
      // It works the next time…
      page.state.fail.clear();
      await page.show(tree, false);
      await page.show(tree, true);
      assert.deepEqual(statShown(tree, '21 posts'), ['21', 'Posts']);
      assert.deepEqual(statShown(tree, '69 profile views in the last 30 days'), ['69', 'Views']);
      // …and fails again: what you saw stays.
      page.state.fail.add('stats');
      page.state.fail.add('views');
      await page.show(tree, false);
      await page.show(tree, true);
      assert.deepEqual(statShown(tree, '21 posts'), ['21', 'Posts']);
      assert.deepEqual(statShown(tree, '69 profile views in the last 30 days'), ['69', 'Views']);
    } finally { await unmount(tree); }
  });
});

test('Me numbers: an older answer that comes in late never covers a newer one', async () => {
  const slow = later();
  const page = loadPage();
  page.state.wait.stats = slow.promise;
  const tree = await page.render();
  try {
    // You leave and come back: a second load starts and answers first, with newer numbers.
    page.state.wait.stats = null;
    page.state.stats = { posts: 22, friends: 135 };
    await page.show(tree, false);
    await page.show(tree, true);
    assert.deepEqual(statShown(tree, '22 posts'), ['22', 'Posts']);
    // The first load answers late (it was asked before you posted): it is left out.
    page.state.stats = { posts: 21, friends: 134 };
    await act(async () => { slow.give(); });
    await flush();
    assert.deepEqual(statShown(tree, '22 posts'), ['22', 'Posts']);
  } finally { await unmount(tree); }
});

test('Me numbers: they fit beside the picture on a 320-wide phone with big text (smaller, never cut off)', async () => {
  const page = loadPage({ stats: { posts: 12345, friends: 999 } });
  const tree = await page.render();
  try {
    const numbers = tree.root.findAll((node) => node.type === 'Text' && ['12345', '999', '69'].includes(textOf(node)));
    assert.equal(numbers.length, 3);
    for (const number of numbers) {
      assert.equal(number.props.numberOfLines, 1);
      assert.equal(number.props.adjustsFontSizeToFit, true);
      assert.ok(number.props.maxFontSizeMultiplier <= 1.3);
    }
    for (const word of ['Posts', 'Friends', 'Views']) {
      const node = tree.root.findAll((item) => item.type === 'Text' && textOf(item) === word)[0];
      assert.equal(node.props.numberOfLines, 1, word);
      assert.equal(node.props.adjustsFontSizeToFit, true, word);
    }
    // Each number takes an equal share and may get narrow; the picture is 92.
    const stat = tree.root.findAll((node) => typeof node.type === 'string' && node.props.accessibilityLabel === '12345 posts')[0];
    assert.equal(flat(stat.props.style).flex, 1);
    assert.equal(flat(stat.props.style).minWidth, 0);
    assert.ok(flat(stat.props.style).minHeight >= 44);
    assert.equal(tree.root.findByType('StoryAvatar').props.size, 92);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// 3. Where every button goes
// ---------------------------------------------------------------------------

test('Me buttons: Add friends, Settings, Friends, Views, Share profile, Edit profile, the tip\'s Add, and Change song', async () => {
  const page = loadPage({ profile: me(SONG) });
  const tree = await page.render();
  try {
    const goes = async (node) => {
      page.calls.routes.length = 0;
      await press(node);
      return page.calls.routes;
    };
    assert.deepEqual(await goes(round(tree, 'Add friends')), [['push', '/add-friends']]);
    assert.deepEqual(await goes(round(tree, 'Settings')), [['push', '/settings']]);
    assert.deepEqual(await goes(tap(tree, '134 friends')), [['push', '/friends']]);
    assert.deepEqual(await goes(tap(tree, '69 profile views in the last 30 days')), [['push', '/profile-views']]);
    assert.deepEqual(await goes(pill(tree, 'Share profile')), [['push', '/invite-friends']]);
    assert.deepEqual(await goes(round(tree, 'Edit profile')), [['push', '/edit-profile']]);
    assert.deepEqual(await goes(pill(tree, 'Add')), [['push', '/edit-profile']]);
    assert.deepEqual(await goes(pill(tree, 'Change')), [['push', '/song']]);
    // The Posts number is not a button (your posts are right below).
    assert.equal(!!tap(tree, '21 posts'), false);
    // Buttons say what they do to a screen reader.
    assert.equal(tap(tree, '134 friends').props.accessibilityRole, 'button');
    assert.equal(tap(tree, '134 friends').props.accessibilityHint, 'Opens your friends');
    assert.equal(pill(tree, 'Change').props.accessibilityLabel, 'Change your profile song');
    assert.equal(pill(tree, 'Add').props.accessibilityLabel, 'Add your Snapchat and Instagram');
  } finally { await unmount(tree); }
});

test('Me buttons: Share profile and the round Edit button share one row (Edit as tall as the button, the pill takes the rest)', async () => {
  const page = loadPage();
  const tree = await page.render();
  try {
    const share = pill(tree, 'Share profile');
    const edit = round(tree, 'Edit profile');
    assert.ok(upToView(share) === upToView(edit), 'one row');
    assert.equal(flat(upToView(share).props.style).flexDirection, 'row');
    assert.equal(flat(share.props.style).flex, 1);
    assert.equal(edit.props.size, 48);
    assert.equal(edit.props.icon, 'create-outline');
    assert.equal(share.props.tone ?? 'solid', 'solid');
    // The two round buttons at the top use the icons of the mockup.
    assert.equal(round(tree, 'Add friends').props.icon, 'person-add-outline');
    assert.equal(round(tree, 'Settings').props.icon, 'settings-outline');
  } finally { await unmount(tree); }
});

test('Me picture: your story ring when you have one up, else a tap (or a hold) shows your picture big', async () => {
  const page = loadPage({ story: { stories: [{ id: 's1' }], allSeen: false, closeFriends: true } });
  const tree = await page.render();
  try {
    const picture = tree.root.findByType('StoryAvatar');
    assert.deepEqual({ ...picture.props.badge }, { allSeen: false, closeFriends: true });
    assert.equal(picture.props.person.id, ALICE);
    assert.equal(picture.props.label, 'See your profile picture');
    assert.equal(tree.root.findByType('ProfilePhotoZoom').props.visible, false);
    await act(async () => { picture.props.onLongPress(); });
    assert.equal(tree.root.findByType('ProfilePhotoZoom').props.visible, true);
    assert.equal(page.calls.zoom, 1, 'a little buzz');
    await act(async () => { tree.root.findByType('ProfilePhotoZoom').props.onClose(); });
    assert.equal(tree.root.findByType('ProfilePhotoZoom').props.visible, false);
  } finally { await unmount(tree); }
  // No story up: no ring.
  const plain = loadPage({ story: { stories: [], allSeen: false, closeFriends: false } });
  const tree2 = await plain.render();
  try {
    assert.equal(tree2.root.findByType('StoryAvatar').props.badge, null);
  } finally { await unmount(tree2); }
});

// ---------------------------------------------------------------------------
// 4. The Plus badge
// ---------------------------------------------------------------------------

test('Me Plus badge: only through PlusBadge (the real Peekaboo+ check), for you', async () => {
  const page = loadPage();
  const tree = await page.render();
  try {
    const badges = tree.root.findAllByType('PlusBadge');
    assert.equal(badges.length, 1);
    assert.equal(badges[0].props.userId, ALICE);
    // It sits right after your name.
    const name = tree.root.findAllByType('Text').find((node) => textOf(node) === 'Alice A');
    assert.ok(upToView(badges[0]) === upToView(name), 'right after your name');
  } finally { await unmount(tree); }
  const source = readSource('src/components/home/MePage.tsx');
  assert.match(source, /<PlusBadge userId=\{userId\} \/>/);
  assert.doesNotMatch(source, /@\/lib\/plus'|usePlus|PlusPill|⭐ Plus/, 'no Plus check of its own');
});

// ---------------------------------------------------------------------------
// 5. Social links and the "Add your Snap and Insta" tip
// ---------------------------------------------------------------------------

test('Me socials: your links when you have some (no tip), with the "Hidden from your friends" note when they are hidden', async () => {
  const mine = { snapchat: 'ray.snap', instagram: null, tiktok: null, shown: true };
  let page = loadPage({ socials: mine });
  let tree = await page.render();
  try {
    assert.equal(tree.root.findByType('SocialPills').props.socials, mine);
    assert.equal(said(tree).includes('Add your Snap and Insta so friends can find you'), false);
    assert.equal(said(tree).some((line) => line.startsWith('🙈')), false);
  } finally { await unmount(tree); }
  page = loadPage({ socials: { ...mine, shown: false } });
  tree = await page.render();
  try {
    assert.ok(said(tree).includes('🙈 Hidden from your friends (Settings → Privacy & safety)'));
    assert.equal(said(tree).includes('Add your Snap and Insta so friends can find you'), false);
  } finally { await unmount(tree); }
});

test('Me socials: no tip when the server has no social links (or they could not be loaded)', async () => {
  for (const fail of [false, true]) {
    const page = loadPage({ socials: null });
    if (fail) page.state.fail.add('socials');
    await quietly(async () => {
      const tree = await page.render();
      try {
        assert.equal(said(tree).includes('Add your Snap and Insta so friends can find you'), false);
        assert.equal(!!tap(tree, 'Hide this tip'), false);
      } finally { await unmount(tree); }
    });
  }
});

test('Me socials: ✕ hides the tip, and it stays hidden on this phone for you only', async () => {
  const memory = new Map();
  let page = loadPage({ memory });
  let tree = await page.render();
  try {
    const card = tap(tree, 'Hide this tip');
    assert.equal(card.props.accessibilityRole, 'button');
    await press(card);
    await flush();
    assert.equal(said(tree).includes('Add your Snap and Insta so friends can find you'), false);
    assert.equal(memory.get('peekaboo-me-card-hidden:socials:alice'), '1');
  } finally { await unmount(tree); }
  // The page opens again: the tip stays away.
  page = loadPage({ memory });
  tree = await page.render();
  try {
    assert.equal(!!tap(tree, 'Hide this tip'), false);
  } finally { await unmount(tree); }
  // Another account on the same phone still gets its own tip.
  page = loadPage({ memory, who: 'zed', profile: me({ id: 'zed', username: 'zed' }) });
  tree = await page.render();
  try {
    assert.equal(!!tap(tree, 'Hide this tip'), true);
  } finally { await unmount(tree); }
});

test('Me socials: the tip waits until the phone said whether you closed it (no flash)', async () => {
  for (const closed of [true, false]) {
    // The phone's memory answers only when the test says so.
    const phone = later();
    const memory = { get: () => phone.promise.then(() => (closed ? '1' : null)), set() {} };
    const page = loadPage({ memory });
    const tree = await page.render();
    try {
      // Your links (none) are loaded, the phone hasn't answered yet: no tip.
      assert.equal(page.calls.socials.length, 1);
      assert.equal(!!tap(tree, 'Hide this tip'), false);
      await act(async () => { phone.give(); });
      await flush();
      assert.equal(!!tap(tree, 'Hide this tip'), !closed, `closed before: ${closed}`);
    } finally { await unmount(tree); }
  }
});

// ---------------------------------------------------------------------------
// 6. The profile song
// ---------------------------------------------------------------------------

test('Me song: your song with Change, or "Add a profile song 🎵" when there is none', async () => {
  let page = loadPage({ profile: me(SONG) });
  let tree = await page.render();
  try {
    const card = tree.root.findByType('SongCard');
    assert.equal(card.props.song.title, 'Tessa');
    assert.equal(card.props.song.artist, 'Steve Jablonsky');
    assert.equal(!!pill(tree, 'Add a profile song 🎵'), false);
  } finally { await unmount(tree); }
  page = loadPage();
  tree = await page.render();
  try {
    assert.equal(tree.root.findAllByType('SongCard').length, 0);
    await press(pill(tree, 'Add a profile song 🎵'));
    assert.deepEqual(page.calls.routes, [['push', '/song']]);
  } finally { await unmount(tree); }
});

test('Me song: when the page is hidden the card stays in its place but starts afresh, so a playing preview stops', async () => {
  const page = loadPage({ profile: me(SONG) });
  const tree = await page.render();
  try {
    assert.deepEqual(page.calls.songCards, ['on']);
    // Another screen opens on top (or another tab is tapped): the old card goes (its sound stops), a new one is there.
    await page.show(tree, false);
    assert.deepEqual(page.calls.songCards, ['on', 'off', 'on'], 'no song plays on a hidden page');
    assert.equal(tree.root.findAllByType('SongCard').length, 1, 'the card is still there (no empty box)');
    assert.equal(tree.root.findByType('SongCard').props.song.title, 'Tessa');
    assert.ok(pill(tree, 'Change'));
    // Back on the page: the same fresh card, nothing swapped again.
    await page.show(tree, true);
    assert.deepEqual(page.calls.songCards, ['on', 'off', 'on']);
    assert.equal(tree.root.findAllByType('SongCard').length, 1);
    // Every time you leave, it starts afresh again.
    await page.show(tree, false);
    assert.deepEqual(page.calls.songCards, ['on', 'off', 'on', 'off', 'on']);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// 7. Posts | Keeps
// ---------------------------------------------------------------------------

test('Me tabs: Posts first; Keeps loads your keeps and shows them; the tab is kept while you are away', async () => {
  const page = loadPage({
    posts: [post('p1'), post('v1', { media_type: 'video', poster_path: 'alice/posts/v1-poster.jpg' })],
    keeps: [keep('k1'), keep('k2', { media_type: 'video', poster_path: 'alice/keeps/k2-poster.jpg' })],
  });
  const tree = await page.render();
  try {
    const tabs = () => tree.root.findAll((node) => node.type === 'Pressable' && node.props.accessibilityRole === 'tab');
    assert.deepEqual(tabs().map((node) => [node.props.accessibilityLabel, node.props.accessibilityState.selected]), [['Posts', true], ['Keeps', false]]);
    assert.equal(upToView(tabs()[0]).props.accessibilityRole, 'tablist');
    // The posts' squares: the photo (or a video's still picture), never locked.
    const tiles = tree.root.findAllByType('PostTile');
    assert.deepEqual(tiles.map((node) => [node.props.item.id, node.props.uri, node.props.locked, node.props.size]), [
      ['p1', 'https://example.invalid/alice/posts/p1.jpg', false, (320 - 4) / 3],
      ['v1', 'https://example.invalid/alice/posts/v1-poster.jpg', false, (320 - 4) / 3],
    ]);
    assert.ok(page.calls.paths.every(([, viewer, mine]) => viewer === ALICE && mine === null));
    assert.equal(page.calls.keeps.length, 0, 'keeps are not loaded until you open their tab');

    await press(tabs()[1]);
    await flush();
    assert.deepEqual(tabs().map((node) => node.props.accessibilityState.selected), [false, true]);
    assert.deepEqual(page.calls.keeps, [ALICE]);
    assert.equal(tree.root.findAllByType('PostTile').length, 0);
    assert.deepEqual(outline(tree).filter((line) => line.startsWith('tap:Open')), ['tap:Open this kept photo', 'tap:Open this kept video']);
    assert.ok(said(tree).includes('Only you can see these. Tap one to save it to Photos or post it.'));
    const images = tree.root.findAllByType('ExpoImage').map((node) => node.props.source.uri);
    assert.deepEqual(images, ['https://example.invalid/alice/keeps/k1.jpg', 'https://example.invalid/alice/keeps/k2-poster.jpg']);
    // Tap a keep: it opens.
    await press(tap(tree, 'Open this kept video'));
    assert.deepEqual(page.calls.routes.at(-1), ['push', '/keeps/k2']);

    // You go to another tab and come back: still on Keeps, and they are loaded again.
    await page.show(tree, false);
    await page.show(tree, true);
    assert.deepEqual(tabs().map((node) => node.props.accessibilityState.selected), [false, true]);
    assert.equal(page.calls.keeps.length, 2);

    // Back to Posts.
    await press(tabs()[0]);
    assert.deepEqual(tree.root.findAllByType('PostTile').map((node) => node.props.item.id), ['p1', 'v1']);
  } finally { await unmount(tree); }
});

test('Me grid: a spinner while loading, then the empty grid with "Take a photo" (to the camera tab)', async () => {
  const wait = later();
  const page = loadPage({ posts: [] });
  page.state.wait.posts = wait.promise;
  const tree = await page.render();
  try {
    assert.deepEqual(outline(tree).slice(-1), ['spinner']);
    assert.equal(tree.root.findAllByType('EmptyState').length, 0);
    await act(async () => { wait.give(); });
    await flush();
    const empty = tree.root.findByType('EmptyState');
    assert.equal(empty.props.title, 'Your grid is looking a little lonely');
    assert.equal(empty.props.message, 'Take a pic, then pick "Post to my profile" to fill it up.');
    await press(pill(tree, 'Take a photo'));
    assert.equal(page.onCamera, 1);
    assert.deepEqual(page.calls.routes, [], 'the camera tab, not another screen');
  } finally { await unmount(tree); }
});

test('Me grid: no keeps → a friendly line; keeps that fail to load → "Pull down to try again"', async () => {
  const page = loadPage({ keeps: [] });
  const tree = await page.render();
  try {
    await press(tap(tree, 'Keeps'));
    await flush();
    const empty = tree.root.findByType('EmptyState');
    assert.equal(empty.props.title, 'Nothing kept yet');
    assert.match(empty.props.message, /Only you can see your keeps/);
  } finally { await unmount(tree); }
  const broken = loadPage();
  broken.state.fail.add('keeps');
  broken.state.fail.add('posts');
  await quietly(async () => {
    const tree2 = await broken.render();
    try {
      assert.ok(said(tree2).includes("Couldn't load your posts. Pull down to try again."));
      await press(tap(tree2, 'Keeps'));
      await flush();
      assert.ok(said(tree2).includes("Couldn't load your keeps. Pull down to try again."));
      assert.equal(tree2.root.findAllByType('EmptyState').length, 0, 'never "nothing here" when it just did not load');
    } finally { await unmount(tree2); }
  });
});

// ---------------------------------------------------------------------------
// 8. Loading only while you are on the page; pull to refresh
// ---------------------------------------------------------------------------

test('Me loading: nothing is asked while the page is hidden; each visit loads it again', async () => {
  const page = loadPage();
  const tree = await page.render(false);
  try {
    assert.deepEqual(page.loads(), { stats: 0, views: 0, posts: 0, keeps: 0, story: 0, socials: 0 });
    await page.show(tree, true);
    assert.deepEqual(page.loads(), { stats: 1, views: 1, posts: 1, keeps: 0, story: 1, socials: 1 });
    // Another tab is tapped: nothing more.
    await page.show(tree, false);
    assert.deepEqual(page.loads(), { stats: 1, views: 1, posts: 1, keeps: 0, story: 1, socials: 1 });
    // Back on Me (e.g. after Edit profile): loaded again.
    await page.show(tree, true);
    assert.deepEqual(page.loads(), { stats: 2, views: 2, posts: 2, keeps: 0, story: 2, socials: 2 });
  } finally { await unmount(tree); }
});

test('Me pull to refresh: everything again, your profile too (and your keeps when their tab is open)', async () => {
  const page = loadPage({ posts: [post('p1')] });
  const tree = await page.render();
  try {
    const refresh = () => tree.root.findByType('FlatList').props.refreshControl;
    assert.equal(refresh().props.refreshing, false);
    page.state.posts = [post('p2'), post('p1')];
    await act(async () => { await refresh().props.onRefresh(); });
    await flush();
    assert.deepEqual(page.loads(), { stats: 2, views: 2, posts: 2, keeps: 0, story: 2, socials: 2 });
    assert.equal(page.calls.refreshProfile, 1);
    assert.equal(refresh().props.refreshing, false);
    assert.deepEqual(tree.root.findAllByType('PostTile').map((node) => node.props.item.id), ['p2', 'p1']);
    await press(tap(tree, 'Keeps'));
    await flush();
    await act(async () => { await refresh().props.onRefresh(); });
    assert.equal(page.calls.keeps.length, 2);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// 9. The parts on their own, and the rules for the files
// ---------------------------------------------------------------------------

test('Me parts: the tabs and the tip\'s ✕ have room for a finger; the tip\'s words wrap instead of being cut off', async () => {
  const page = loadPage();
  const tree = await page.render();
  try {
    for (const tab of tree.root.findAll((node) => node.type === 'Pressable' && node.props.accessibilityRole === 'tab')) {
      assert.ok(flat(tab.props.style).minHeight >= 44);
    }
    const close = tap(tree, 'Hide this tip');
    const box = flat(typeof close.props.style === 'function' ? close.props.style({ pressed: false }) : close.props.style);
    assert.ok(box.width + 2 * close.props.hitSlop >= 44);
    const words = tree.root.findAll((node) => node.type === 'Text' && textOf(node) === 'Add your Snap and Insta so friends can find you')[0];
    assert.equal(words.props.numberOfLines, undefined);
    assert.equal(flat(words.props.style).flex, 1);
  } finally { await unmount(tree); }
});

test('Me files: plain parts only – no server calls of their own, no made-up numbers, no "Peeked" tab', () => {
  for (const file of FILES) {
    const source = readSource(file);
    assert.doesNotMatch(source, /from '@\/lib\/supabase'|from '\.\/supabase'/, file);
    assert.doesNotMatch(source, /unblur|contacts|phone number/i, file);
  }
  const page = readSource('src/components/home/MePage.tsx');
  assert.doesNotMatch(page, /Peeked/);
  assert.match(page, /export function MePage\(\{ visible, onCamera \}: \{ visible: boolean; onCamera: \(\) => void \}\)/);
  // The tiles of the posts grid are the same ones as on a profile.
  assert.match(page, /import \{ PostTile \} from '@\/components\/PostGrid'/);
});

// The profile grid (src/components/PostGrid.tsx) draws its squares with PostTile, which the Me tab uses too.
test('PostGrid: its squares are PostTile, with the same badges and the same tap as before', async () => {
  const screen = loadScreen('src/components/PostGrid.tsx', {
    'expo-image': { Image: host('ExpoImage') },
    '@/lib/drop': { useMyDrops: () => null, isDropLocked: () => false, visiblePath: (item) => item.media_path },
    '@/lib/media': { useMediaUrls: (paths) => Object.fromEntries(paths.map((path) => [path, `https://example.invalid/${path}`])) },
  });
  const { PostGrid, PostTile } = screen.exports;
  assert.equal(typeof PostTile, 'function');
  const posts = [post('p1', { media_type: 'video', drop_day: '2026-12-07', dare_day: '2026-12-07' })];
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(PostGrid, { posts, header: null, refreshing: false, onRefresh() {} })); });
  try {
    const tile = tree.root.findAll((node) => node.type === 'Pressable' && node.props.accessibilityLabel === 'Open photo');
    assert.equal(tile.length, 1);
    assert.deepEqual(tree.root.findAllByType('Ionicons').map((node) => node.props.name), ['play']);
    assert.ok(textOf(tree.toJSON()).includes('👀'));
    assert.ok(textOf(tree.toJSON()).includes('🎯'));
    await act(async () => { tile[0].props.onPress(); });
    assert.deepEqual(screen.calls.routes, [['push', '/post/p1']]);
  } finally { await unmount(tree); }
});
