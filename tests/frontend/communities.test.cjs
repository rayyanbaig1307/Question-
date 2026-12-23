const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, act, unmount, host, textOf, readSource } = require('./harness.cjs');

// 👥 Communities (the owner, 12 Dec 2026): Home → Communities (components/communities/CommunitiesPage.tsx) and
// writing a post (app/(app)/communities/compose.tsx). The server keeps the rules; these check what people see.

const TOPICS = [{ key: 'gaming', label: 'Gaming' }, { key: 'crypto', label: 'Crypto' }];
const souls = { id: 'c1', handle: 'dark_souls', name: 'Dark Souls', description: '', topic: 'gaming', member_count: 12 };
const ads = { id: 'c2', handle: 'making_ads', name: 'Making ads', description: '', topic: 'creators', member_count: 3 };
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const plain = (value) => JSON.parse(JSON.stringify(value));
const words = (tree) => tree.root.findAllByType('Text').map(textOf);

async function renderPage({ mine = [], found = [souls, ads], here = true, fails = false } = {}) {
  const asked = [];
  const screen = loadScreen('src/components/communities/CommunitiesPage.tsx', {
    '@/components/communities/CommunityRow': { CommunityRow: host('CommunityRow') },
    '@/lib/communities': {
      COMMUNITY_TOPICS: TOPICS,
      fetchMyCommunities: async () => (here ? mine : null),
      fetchCommunities: async (options) => {
        asked.push(options);
        if (fails) throw new Error('No signal');
        return here ? found : null;
      },
    },
  }, { timers: 'real' });
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.CommunitiesPage, { me: 'alice', visible: true })); });
  await act(() => wait(5));
  return { tree, asked, calls: screen.calls };
}

test('shows your communities, then the biggest ones to discover; tapping one opens it', async () => {
  const page = await renderPage({ mine: [{ community: ads, role: 'owner' }] });
  try {
    const shown = words(page.tree);
    assert.ok(shown.includes('Your communities'));
    assert.ok(shown.includes('Discover'));
    const rows = page.tree.root.findAllByType('CommunityRow');
    assert.deepEqual(rows.map((row) => row.props.community.id), ['c2', 'c1', 'c2']);
    assert.equal(rows[0].props.role, 'owner');
    assert.equal(rows[2].props.role, 'owner', 'a community you are in shows your role in Discover too');
    await act(() => rows[1].props.onPress());
    assert.deepEqual(page.calls.routes.at(-1), ['push', '/communities/c1']);
  } finally { await unmount(page.tree); }
});

test('picking a topic asks the server for that topic and hides "Your communities"', async () => {
  const page = await renderPage({ mine: [{ community: ads, role: 'member' }] });
  try {
    const gaming = page.tree.root.findAllByType('Pressable').find((node) => node.props.accessibilityLabel === 'Gaming');
    await act(() => gaming.props.onPress());
    await act(() => wait(5));
    assert.deepEqual(plain(page.asked.at(-1)), { topic: 'gaming', search: '' });
    const shown = words(page.tree);
    assert.ok(!shown.includes('Your communities'));
    assert.ok(shown.includes('Results'));
  } finally { await unmount(page.tree); }
});

test('searching waits for you to stop typing, then asks once', async () => {
  const page = await renderPage();
  try {
    const before = page.asked.length;
    const box = page.tree.root.findByType('SearchPill');
    await act(() => box.props.onChangeText('d'));
    await act(() => page.tree.root.findByType('SearchPill').props.onChangeText('dark'));
    await act(() => wait(100));
    assert.equal(page.asked.length, before, 'nothing is sent while typing');
    await act(() => wait(350));
    assert.deepEqual(plain(page.asked.slice(before)), [{ topic: null, search: 'dark' }]);
  } finally { await unmount(page.tree); }
});

test('nothing found, and a server without communities yet, both say so in plain words', async () => {
  const empty = await renderPage({ found: [] });
  try {
    assert.ok(words(empty.tree).includes('No communities yet. Be the first to make one!'));
  } finally { await unmount(empty.tree); }
  const notYet = await renderPage({ here: false });
  try {
    assert.equal(notYet.tree.root.findByType('EmptyState').props.title, 'Communities are coming soon');
  } finally { await unmount(notYet.tree); }
});

test('the round + makes a new community', async () => {
  const page = await renderPage();
  try {
    const plus = page.tree.root.findAllByType('Pressable').find((node) => node.props.accessibilityLabel === 'Make a community');
    await act(() => plus.props.onPress());
    assert.deepEqual(page.calls.routes.at(-1), ['push', '/communities/new']);
  } finally { await unmount(page.tree); }
});

// ✍️ Writing a post.
async function renderCompose({ params = { community: 'c1' }, problem = null, fails = false, adult = true } = {}) {
  const sent = [];
  const screen = loadScreen('src/app/(app)/communities/compose.tsx', {
    'expo-router': {
      router: { back: () => sent.push(['back']), push() {}, replace() {} },
      useLocalSearchParams: () => params,
    },
    'expo-image': { Image: host('Image') },
    'expo-image-picker': {
      launchImageLibraryAsync: async () => ({ canceled: false, assets: [{ uri: 'file:///gym.jpg' }] }),
      requestCameraPermissionsAsync: async () => ({ granted: true }),
      launchCameraAsync: async () => ({ canceled: false, assets: [{ uri: 'file:///selfie.jpg' }] }),
    },
    '@/lib/communities': {
      // Communities are hidden in the app (since 18 Dec 2026); this checks the screen as it is when switched on.
      COMMUNITIES_SHOWN: true,
      POST_MAX: 280,
      canPostCommunityPhotos: async () => adult,
      checkCommunityText: () => problem,
      postInCommunity: async (...args) => {
        if (fails) throw new Error('Slow down a little');
        sent.push(['post', ...args]);
        return 'p1';
      },
    },
    '@/theme': { colors: {}, font: {}, space: {}, keyboardAppearance: 'dark' },
  });
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.default)); });
  const type = (text) => act(() => tree.root.findByType('TextInput').props.onChangeText(text));
  // The Post button is drawn in the header's `right` (the header here is a stand-in that keeps what it was given).
  const button = () => tree.root.findByType('ScreenHeader').props.right.props;
  const post = () => act(async () => { await button().onPress(); });
  return { tree, sent, type, post, button, calls: screen.calls };
}

test('Post is off until you write something, then posts and goes back', async () => {
  const screen = await renderCompose();
  try {
    assert.equal(screen.button().disabled, true);
    await screen.type('  Anyone beaten the last boss?  ');
    assert.equal(screen.button().disabled, false);
    await screen.post();
    assert.deepEqual(screen.sent, [['post', 'alice', 'c1', '  Anyone beaten the last boss?  ', null, null], ['back']]);
    assert.deepEqual(screen.calls.toasts.at(-1), ['Posted']);
  } finally { await unmount(screen.tree); }
});

test('a reply goes under its post, and too long a post can’t be sent', async () => {
  const screen = await renderCompose({ params: { community: 'c1', reply: 'p0' } });
  try {
    assert.equal(screen.tree.root.findByType('ScreenHeader').props.title, 'Reply');
    await screen.type('x'.repeat(281));
    assert.equal(screen.button().disabled, true);
    assert.ok(words(screen.tree).includes('-1'));
    await screen.type('Same, took me ages');
    await screen.post();
    assert.deepEqual(screen.sent[0], ['post', 'alice', 'c1', 'Same, took me ages', 'p0', null]);
  } finally { await unmount(screen.tree); }
});

test('words that aren’t allowed, or a refusal from the server, are shown and nothing is sent', async () => {
  const blocked = await renderCompose({ problem: 'That isn’t allowed.' });
  try {
    await blocked.type('something bad');
    await blocked.post();
    assert.deepEqual(blocked.sent, []);
    assert.ok(words(blocked.tree).includes('That isn’t allowed.'));
  } finally { await unmount(blocked.tree); }
  const refused = await renderCompose({ fails: true });
  try {
    await refused.type('hello');
    await refused.post();
    assert.deepEqual(refused.sent, []);
    assert.ok(words(refused.tree).includes('Slow down a little'));
    assert.equal(refused.button().loading, false, 'you can try again');
  } finally { await unmount(refused.tree); }
});

test('Peekaboo’s own words: "What’s new with you?" and "Write a reply…" (with who you answer)', async () => {
  const post = await renderCompose();
  try {
    assert.equal(post.tree.root.findByType('TextInput').props.placeholder, 'What’s new with you?');
  } finally { await unmount(post.tree); }
  const reply = await renderCompose({ params: { community: 'c1', reply: 'r1', to: 'sam' } });
  try {
    assert.equal(reply.tree.root.findByType('TextInput').props.placeholder, 'Write a reply…');
    assert.ok(words(reply.tree).join(' ').includes('Replying to @sam'));
  } finally { await unmount(reply.tree); }
});

test('18 and over: a photo from Photos or the camera, with or without words; under 18: no photo buttons', async () => {
  const screen = await renderCompose();
  try {
    const photoButton = (label) => screen.tree.root.findAll((node) => node.props.accessibilityLabel === label && node.props.onPress)[0];
    await act(async () => { await photoButton('Add a photo from Photos').props.onPress(); });
    assert.equal(screen.button().disabled, false, 'a photo alone can be posted');
    await act(async () => { await photoButton('Take a photo').props.onPress(); });
    await screen.post();
    assert.deepEqual(screen.sent[0], ['post', 'alice', 'c1', '', null, 'file:///selfie.jpg']);
  } finally { await unmount(screen.tree); }
  const teen = await renderCompose({ adult: false });
  try {
    assert.equal(teen.tree.root.findAll((node) => node.props.accessibilityLabel === 'Take a photo').length, 0);
  } finally { await unmount(teen.tree); }
});

test('a photo shows whole at its own exact shape, and tapping it opens it full screen', async () => {
  const screen = loadScreen('src/components/communities/CommunityPhoto.tsx', {
    'expo-image': { Image: host('Image') },
    '@/components/ZoomableImage': { ZoomableImage: host('ZoomableImage') },
    'react-native-gesture-handler': { GestureHandlerRootView: host('GestureHandlerRootView') },
  });
  const { photoShape, CommunityPhoto } = screen.exports;
  // Always the photo's own exact shape – no filled-in edges (the owner, 14 Dec 2026).
  assert.equal(photoShape(1000, 500), 2);
  assert.equal(photoShape(3000, 1000), 3);
  assert.equal(photoShape(1080, 1920), 1080 / 1920);
  assert.equal(photoShape(undefined, undefined), 4 / 3);
  // Full width, unless too tall: then 4:5-of-the-width tall and narrower, still at its own shape.
  const { photoBox } = screen.exports;
  assert.deepEqual({ ...photoBox(4 / 3, 300) }, { width: 300, height: 225 });
  assert.deepEqual({ ...photoBox(0.8, 300) }, { width: 300, height: 375 });
  const tall = photoBox(0.75, 300);
  assert.equal(tall.height, 375);
  assert.equal(tall.width, 281.25);
  assert.equal(tall.width / tall.height, 0.75, 'the box is the photo\'s own shape');
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(CommunityPhoto, { uri: 'https://x/p.jpg', width: 1080, height: 1350, label: 'Sam’s photo' })); });
  try {
    // The box is the photo's own shape, so the photo fills it exactly: no filled-in edges, nothing cut off.
    const space = tree.root.findAll((n) => n.type === 'View' && n.props.onLayout)[0];
    await act(async () => { space.props.onLayout({ nativeEvent: { layout: { width: 300, height: 0 } } }); });
    const frame = tree.root.findAll((n) => n.type === 'View' && n.props.style && [n.props.style].flat().some((st) => st && st.height === 375))[0];
    assert.ok(frame, 'a 4:5 photo is 300 wide and 375 tall');
    assert.equal([frame.props.style].flat().find((st) => st && st.height).width, 300);
    const viewers = () => tree.root.findAllByType('ZoomableImage');
    assert.equal(viewers().length, 0);
    await act(async () => { tree.root.findAll((n) => n.props.accessibilityRole === 'imagebutton')[0].props.onPress(); });
    assert.equal(viewers()[0].props.uri, 'https://x/p.jpg');
    await act(async () => { tree.root.findAll((n) => n.props.accessibilityLabel === 'Close the photo')[0].props.onPress(); });
    assert.equal(viewers().length, 0);
  } finally { await unmount(tree); }
});

test('long words and a photo scroll; swiping down or the ⌄ button puts the keyboard away', async () => {
  const screen = await renderCompose();
  try {
    const scroll = screen.tree.root.findByType('ScrollView');
    assert.match(scroll.props.keyboardDismissMode, /interactive|on-drag/);
    assert.equal(screen.tree.root.findByType('TextInput').props.scrollEnabled, false);
    const away = () => screen.tree.root.findAll((n) => n.props.accessibilityLabel === 'Put the keyboard away' && n.props.onPress);
    assert.equal(away().length, 0, 'no button while the keyboard is down');
    await act(async () => { screen.calls.keyboardListeners.get('keyboardDidShow')(); });
    const before = screen.calls.keyboardDismissed;
    await act(async () => { away()[0].props.onPress(); });
    assert.equal(screen.calls.keyboardDismissed, before + 1);
    await act(async () => { screen.calls.keyboardListeners.get('keyboardDidHide')(); });
    assert.equal(away().length, 0);
  } finally { await unmount(screen.tree); }
});

// 👥 Hidden 18 Dec 2026 (the owner: "hide the Communities top tab"), shown again 19 Dec. If COMMUNITIES_SHOWN is ever off, nothing in
// the app opens a community, and an old link to any communities screen goes back to Home and draws nothing.
test('Communities switched off: every communities screen goes back to Home and draws nothing', async () => {
  const screens = [
    'src/app/(app)/communities/[id].tsx',
    'src/app/(app)/communities/new.tsx',
    'src/app/(app)/communities/compose.tsx',
    'src/app/(app)/communities/add/[id].tsx',
    'src/app/(app)/communities/members/[id].tsx',
    'src/app/(app)/communities/post/[id].tsx',
  ];
  for (const file of screens) {
    const routes = [];
    const screen = loadScreen(file, {
      'expo-router': {
        router: Object.fromEntries(['back', 'push', 'replace', 'dismissTo'].map((name) => [name, (...args) => routes.push([name, ...args])])),
        useLocalSearchParams: () => ({ id: 'c1' }),
        useFocusEffect: () => {},
      },
      '@/lib/communities': { COMMUNITIES_SHOWN: false },
      // Only loaded, never used while switched off.
      'expo-image': { Image: host('Image') },
      'expo-image-picker': {},
      '@/components/communities/CommunityRow': { CommunityRow: host('CommunityRow') },
      '@/components/ui/PillButton': { PillButton: host('PillButton') },
      '@/components/communities/CommunityPicture': { CommunityPicture: host('CommunityPicture') },
      '@/components/communities/CommunityPostCard': { CommunityPostCard: host('CommunityPostCard') },
      '@/components/communities/usePostActions': { usePostActions: () => ({}) },
    });
    let tree;
    await act(async () => { tree = renderer.create(React.createElement(screen.exports.default)); });
    try {
      assert.equal(tree.toJSON(), null, file);
      assert.deepEqual(routes, [['dismissTo', '/']], file);
    } finally { await unmount(tree); }
  }
  // In the app it is on again since 19 Dec 2026 (the owner: Pull up | Friends | Communities on Home).
  assert.match(readSource('src/lib/communities.ts'), /^export const COMMUNITIES_SHOWN: boolean = true;$/m);
});
