const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { React, renderer, loadScreen, loadPure, act, textOf, unmount, host, readSource } = require('./harness.cjs');

// 🏠 Home's new look (the owner's mockup 3, 7 Dec 2026) – src/components/home/HomePage.tsx:
// - the top: the logo, then 📋 Plans, 🙋 Down now and the 🔔 Inbox bell (it moved here from Chat); the 📋 opens the
//   Plans tab (since 18 Dec 2026);
// - the thin Plans bar between the story circles and the drop card ("3 friends are down · 2 plans today ›"), which
//   opens the Plans tab (src/components/home/PlansBar.tsx – its own tests are at the end of this file);
// - the Friends | Besties pills (src/components/home/FeedPills.tsx), only when this server has besties;
// - the "Today's drop is live" card (src/components/home/DropLiveCard.tsx), only when the drop has gone off and
//   you have not posted yours.
// The post card's new look is in feed-card.test.cjs, the song pill in post-song.test.cjs.

const ME = 'alice';
const flush = () => act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
const plain = (value) => JSON.parse(JSON.stringify(value));
const flat = (style) => [style].flat(Infinity).reduce((all, part) => ({ ...all, ...(part || {}) }), {});
const hoursAgo = (hours) => new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
const feedPost = (id, user, hours, extra = {}) => ({
  id, user_id: user, drop_day: null, media_type: 'photo', media_path: `${user}/posts/${id}.jpg`, poster_path: null, overlay_path: null,
  blur_path: null, created_at: hoursAgo(hours), likeCount: 0, commentCount: 0, likedByMe: false, fromEveryone: false,
  author: { id: user, username: user, display_name: user }, ...extra,
});
// Colors by their name, so a test can tell which one is used.
const namedTheme = {
  colors: new Proxy({}, { get: (_target, name) => String(name) }), pill: { bg: 'pill.bg', text: 'pill.text' },
  font: {}, radius: {}, space: {}, pageBackground: 'pageBackground',
};

// ---------------------------------------------------------------------------
// Home, with the server's answers given by the test
// ---------------------------------------------------------------------------
// `state.besties` / `state.available`: your pins and whether this server has besties (a test can change them).
// `state.bestiePosts`: what the server gives for "the newest posts of these people". `state.bestiesFail`: that
// question fails. `mocks`: other stand-ins for one test, added to (or replacing) the ones below, module by module.
function loadHome({ posts = [], besties = [], available = true, bestiePosts = [], next = null, mocks = {} } = {}) {
  const state = { besties, available, bestiePosts, bestiesFail: false, liked: [] };
  const asked = { discover: [], newest: [] };
  const menus = [];
  const scrolls = [];
  const realBesties = loadPure('src/lib/besties.ts', {
    '@react-native-async-storage/async-storage': { getItem: async () => null, setItem: async () => {} },
    react: React,
    './supabase': { supabase: {} },
  });
  const stands = {
    '@/components/FeedCard': { FeedCard: host('FeedCard') },
    '@/components/Overlays': { useOverlays: () => ({ showToast() {}, showOptions: (menu) => menus.push(menu) }) },
    '@/lib/besties': { ...realBesties, useBesties: () => ({ ids: state.besties, available: state.available }) },
    '@/lib/drop': {
      DROPS_NEED_A_POST: false,
      fetchMyDrops: async () => ({ days: new Set(), windows: [] }), NO_DROPS: { days: new Set(), windows: [] },
      useDropKeyOpen: () => false, useMyDropPosts: () => 0, useWithMyNewDrop: (_me, mine) => mine,
      postMedia: () => ({ still: null, video: null, overlay: null, locked: false, lock: null }),
    },
    '@/lib/feed': {
      fetchDiscover: async (me, cursor) => { asked.discover.push(cursor ?? null); return cursor ? { posts: [], next: null } : { posts, next }; },
      fetchNewestPostsOf: async (me, people, since) => {
        asked.newest.push([me, [...people], since]);
        if (state.bestiesFail) throw new Error('no internet');
        // The Besties pill asks from the very start, and gets the server's answer as it is. Home's "besties
        // first" asks only for the last 7 days: those people's posts since then.
        if (Date.parse(since) === 0) return state.bestiePosts;
        return state.bestiePosts.filter((post) => people.includes(post.user_id) && post.created_at >= since);
      },
      setLiked: async (me, id, on) => { state.liked.push([id, on]); },
    },
    '@/lib/guess': { countUnguessed: async () => 0 },
    '@/lib/invite': { inviteFriends() {} },
    '@/lib/notifications': { onNotificationArrived: () => () => {} },
    '@/lib/peeks': { noteDropSeen() {} },
    '@/lib/media': { useMediaUrls: () => ({}) },
    '@/lib/posts': { onPostEdited: () => () => {}, deletePost: async () => {} },
    '@/lib/stories': { fetchStoryRings: async () => ({ mine: null, friends: [{ author: { id: 'ann' } }] }) },
    '@/lib/storyRings': { setStoryRings() {}, storyRingsTicket: () => 1 },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ report() {}, confirmBlock: (_person, done) => done() }) },
    '@/theme': { colors: {}, font: {}, space: {}, pageBackground: {} },
    './StoryRow': { StoryRow: host('StoryRow') },
  };
  for (const [name, mock] of Object.entries(mocks)) stands[name] = { ...stands[name], ...mock };
  const screen = loadScreen('src/components/home/HomePage.tsx', stands);
  // A list that draws its posts and remembers where it was scrolled to.
  screen.modules['react-native'].FlatList = React.forwardRef(function FlatList(props, ref) {
    React.useImperativeHandle(ref, () => ({ scrollToOffset: (where) => scrolls.push({ ...where }) }));
    return React.createElement('FlatList', props,
      props.ListHeaderComponent,
      props.data?.length
        ? props.data.map((item, index) => React.createElement(React.Fragment, { key: props.keyExtractor(item, index) }, props.renderItem({ item, index })))
        : props.ListEmptyComponent,
      props.ListFooterComponent);
  });
  return { screen, state, asked, menus, scrolls };
}

async function renderHome(setup, props = {}) {
  const page = (more = {}) => React.createElement(setup.screen.exports.HomePage, { visible: true, onCamera() {}, onPlans() {}, ...props, ...more });
  let tree;
  await act(async () => { tree = renderer.create(page()); });
  await flush();
  await flush();
  const redraw = async (more) => { await act(async () => { tree.update(page(more)); }); await flush(); await flush(); };
  return { tree, redraw };
}
const cards = (tree) => tree.root.findAllByType('FeedCard').map((card) => card.props.post.id);
const card = (tree, id) => tree.root.findAllByType('FeedCard').find((node) => node.props.post.id === id);
const words = (tree) => tree.root.findAllByType('Text').map(textOf);
const pills = (tree) => tree.root.findAllByType('FeedPills');
const pickPill = async (tree, name) => { await act(async () => { pills(tree)[0].props.onChange(name); }); await flush(); await flush(); };
// The newest posts of your besties, asked for the Besties pill (from the very start, not only the last 7 days).
const bestieListAsks = (asked) => asked.newest.filter(([, , since]) => Date.parse(since) === 0);

// ---------------------------------------------------------------------------
// 1. The top: logo, Plans, Down now, the Inbox bell
// ---------------------------------------------------------------------------
test('Home\'s top: the logo, then Plans, Down now and the Inbox bell – the bell opens the Inbox', async () => {
  const setup = loadHome();
  const { tree } = await renderHome(setup);
  try {
    const header = tree.root.findByType('TabHeader');
    assert.equal(header.props.logo, true);
    // The round buttons, left to right.
    const order = header.findAll((node) => ['PlansHomeButton', 'DownNowButton', 'CircleButton'].includes(node.type)).map((node) => node.type);
    assert.deepEqual(order, ['PlansHomeButton', 'DownNowButton', 'CircleButton']);
    assert.equal(header.findByType('PlansHomeButton').props.visible, true);
    // The 📋 stays on Home (the owner's list only hid Communities and added the bar), and opens the Plans tab.
    assert.equal(typeof header.findByType('PlansHomeButton').props.onOpen, 'function');
    assert.equal(header.findByType('DownNowButton').props.visible, true);
    const bell = header.findByType('CircleButton');
    assert.equal(bell.props.icon, 'notifications-outline');
    // Nothing new: a plain bell.
    assert.equal(bell.props.label, 'Inbox');
    assert.equal(bell.props.dot, false);
    await act(async () => bell.props.onPress());
    assert.deepEqual(setup.screen.calls.routes, [['push', '/inbox']]);
  } finally { await unmount(tree); }
});

test('the bell gets a dot and says how many are new – in words, for a screen reader', async () => {
  const setup = loadHome();
  const { tree, redraw } = await renderHome(setup, { inboxCount: 3 });
  try {
    const bell = () => tree.root.findByType('CircleButton');
    assert.equal(bell().props.label, 'Inbox, 3 new');
    assert.equal(bell().props.dot, true);
    assert.equal(bell().props.count, undefined, 'a dot, not a number (the mockup)');
    await redraw({ inboxCount: 1 });
    assert.equal(bell().props.label, 'Inbox, 1 new');
    // Everything read: the dot goes.
    await redraw({ inboxCount: 0 });
    assert.equal(bell().props.label, 'Inbox');
    assert.equal(bell().props.dot, false);
  } finally { await unmount(tree); }
});

test('Plans and Down now are told when Home is not the page on screen', async () => {
  const setup = loadHome();
  const { tree } = await renderHome(setup, { visible: false });
  try {
    assert.equal(tree.root.findByType('PlansHomeButton').props.visible, false);
    assert.equal(tree.root.findByType('DownNowButton').props.visible, false);
  } finally { await unmount(tree); }
});

test('Home uses the new top (TabHeader), not the old three-part bar', () => {
  const home = readSource('src/components/home/HomePage.tsx');
  assert.doesNotMatch(home, /PageHeader/);
  assert.match(home, /import \{ TabHeader \} from '@\/components\/ui\/TabHeader';/);
});

// ---------------------------------------------------------------------------
// 2. The pills: Friends | Besties
// ---------------------------------------------------------------------------
test('no pills on a server without besties: Home is the usual feed', async () => {
  const setup = loadHome({ posts: [feedPost('a1', 'ann', 1), feedPost('b1', 'bob', 2)], available: false });
  const { tree } = await renderHome(setup);
  try {
    assert.equal(pills(tree).length, 0);
    assert.deepEqual(cards(tree), ['a1', 'b1']);
    assert.deepEqual(setup.asked.newest, []);
  } finally { await unmount(tree); }
});

test('Friends pill: today\'s feed – friends first, then "More from everyone", and "all caught up" at the end', async () => {
  const setup = loadHome({
    posts: [feedPost('a1', 'ann', 1), feedPost('b1', 'bob', 2), feedPost('z1', 'zed', 3, { fromEveryone: true }), feedPost('z2', 'zoe', 4, { fromEveryone: true })],
    besties: ['bob'],
  });
  const { tree } = await renderHome(setup);
  try {
    assert.equal(pills(tree).length, 1);
    assert.equal(pills(tree)[0].props.value, 'friends');
    // Bob is a bestie: his newest post is first, with the label.
    assert.deepEqual(cards(tree), ['b1', 'a1', 'z1', 'z2']);
    assert.equal(card(tree, 'b1').props.bestie, true);
    assert.equal(words(tree).filter((text) => text === '✨ More from everyone on Peekaboo').length, 1);
    assert.ok(words(tree).includes("You're all caught up 🌱"));
    // The Besties list is not downloaded until you ask for it.
    assert.deepEqual(bestieListAsks(setup.asked), []);
  } finally { await unmount(tree); }
});

test('Besties pill: only your besties\' posts – no "More from everyone", no label, and its own last line', async () => {
  const setup = loadHome({
    posts: [feedPost('a1', 'ann', 1), feedPost('b1', 'bob', 2), feedPost('z1', 'zed', 3, { fromEveryone: true })],
    besties: ['bob', 'dan'],
    // The server's answer – with one post by someone who is not a bestie slipped in, which must never show.
    bestiePosts: [feedPost('b1', 'bob', 2), feedPost('d1', 'dan', 30), feedPost('x1', 'mallory', 31), feedPost('b0', 'bob', 400)],
  });
  const { tree } = await renderHome(setup);
  try {
    await pickPill(tree, 'besties');
    assert.equal(pills(tree)[0].props.value, 'besties');
    assert.deepEqual(cards(tree), ['b1', 'd1', 'b0']);
    // Asked once, for both besties, from the very start (older posts count too).
    assert.deepEqual(bestieListAsks(setup.asked).map(([me, people]) => [me, people]), [[ME, ['bob', 'dan']]]);
    for (const id of cards(tree)) {
      assert.equal(card(tree, id).props.bestie, false, 'no "Bestie" label here: every post is a bestie\'s');
    }
    assert.ok(!words(tree).includes('✨ More from everyone on Peekaboo'));
    assert.ok(!words(tree).includes("You're all caught up 🌱"));
    assert.ok(words(tree).includes("That's the latest from your besties 💗"));
    // The top of Home (stories and the rest) stays.
    assert.equal(tree.root.findAllByType('StoryRow').length, 1);

    // Back to Friends: the feed is as it was (besties first: Bob's newest, then Dan's from yesterday), with the
    // divider – and nothing from the Besties list has leaked into it (not Bob's old post, not the stranger's).
    await pickPill(tree, 'friends');
    assert.deepEqual(cards(tree), ['b1', 'd1', 'a1', 'z1']);
    assert.ok(words(tree).includes('✨ More from everyone on Peekaboo'));
  } finally { await unmount(tree); }
});

test('Besties pill: reaching the end of the list never loads the Friends feed\'s next page', async () => {
  const setup = loadHome({
    posts: [feedPost('a1', 'ann', 1)], next: { phase: 'friends', before: 'x', circle: [ME] },
    besties: ['bob'], bestiePosts: [feedPost('b1', 'bob', 2)],
  });
  const { tree } = await renderHome(setup);
  try {
    await pickPill(tree, 'besties');
    await act(async () => { await tree.root.findByType('FlatList').props.onEndReached(); });
    assert.equal(setup.asked.discover.filter(Boolean).length, 0);
    // On Friends it does (paging still works).
    await pickPill(tree, 'friends');
    await act(async () => { await tree.root.findByType('FlatList').props.onEndReached(); });
    assert.equal(setup.asked.discover.filter(Boolean).length, 1);
  } finally { await unmount(tree); }
});

test('changing pill starts the other list at its top; opening Home scrolls nothing', async () => {
  const setup = loadHome({ posts: [feedPost('a1', 'ann', 1)], besties: ['bob'], bestiePosts: [feedPost('b1', 'bob', 2)] });
  const { tree } = await renderHome(setup);
  try {
    assert.deepEqual(setup.scrolls, []);
    await pickPill(tree, 'besties');
    assert.deepEqual(setup.scrolls, [{ offset: 0, animated: false }]);
    // The pill you're already on: nothing happens.
    await pickPill(tree, 'besties');
    assert.equal(setup.scrolls.length, 1);
  } finally { await unmount(tree); }
});

test('a like on the Besties list shows there straight away, and on the Friends list too', async () => {
  const setup = loadHome({ posts: [feedPost('a1', 'ann', 1), feedPost('b1', 'bob', 2)], besties: ['bob'], bestiePosts: [feedPost('b1', 'bob', 2), feedPost('b0', 'bob', 300)] });
  const { tree } = await renderHome(setup);
  try {
    await pickPill(tree, 'besties');
    await act(async () => { await card(tree, 'b1').props.onLike(true); });
    assert.deepEqual(setup.state.liked, [['b1', true]]);
    assert.equal(card(tree, 'b1').props.post.likedByMe, true);
    assert.equal(card(tree, 'b1').props.post.likeCount, 1);
    assert.equal(card(tree, 'b0').props.post.likedByMe, false);
    await pickPill(tree, 'friends');
    assert.equal(card(tree, 'b1').props.post.likedByMe, true, 'the same post under the Friends pill');
    assert.equal(card(tree, 'b1').props.post.likeCount, 1);
  } finally { await unmount(tree); }
});

test('the "…" menu works on the Besties list, and blocking someone takes their posts off both lists', async () => {
  const setup = loadHome({ posts: [feedPost('a1', 'ann', 1), feedPost('b1', 'bob', 2)], besties: ['bob'], bestiePosts: [feedPost('b1', 'bob', 2)] });
  const { tree } = await renderHome(setup);
  try {
    await pickPill(tree, 'besties');
    await act(async () => { card(tree, 'b1').props.onMenu(); });
    const labels = setup.menus.at(-1).options.map((option) => option.label);
    assert.deepEqual(plain(labels), ['Open full screen', '📦 Save to Keeps', 'Report post', 'Block @bob']);
    // 📦 Saving it to your Keeps asks for exactly this post.
    await act(async () => { setup.menus.at(-1).options[1].onPress(); });
    assert.deepEqual(setup.screen.calls.keeps, [['save', 'b1']]);
    await act(async () => { setup.menus.at(-1).options[3].onPress(); });
    assert.deepEqual(cards(tree), []);
    await pickPill(tree, 'friends');
    assert.deepEqual(cards(tree), ['a1']);
  } finally { await unmount(tree); }
});

test('pull down on the Besties pill loads your besties\' posts again (and the rest of Home)', async () => {
  const setup = loadHome({ posts: [feedPost('a1', 'ann', 1)], besties: ['bob'], bestiePosts: [feedPost('b1', 'bob', 2)] });
  const { tree } = await renderHome(setup);
  try {
    await pickPill(tree, 'besties');
    assert.deepEqual(cards(tree), ['b1']);
    setup.state.bestiePosts = [feedPost('b2', 'bob', 0), feedPost('b1', 'bob', 2)];
    const feedLoads = setup.asked.discover.length;
    await act(async () => { await tree.root.findByType('FlatList').props.refreshControl.props.onRefresh(); });
    assert.deepEqual(cards(tree), ['b2', 'b1']);
    assert.equal(bestieListAsks(setup.asked).length, 2);
    assert.equal(setup.asked.discover.length, feedLoads + 1);
    // On the Friends pill a pull-down leaves the Besties list alone.
    await pickPill(tree, 'friends');
    await act(async () => { await tree.root.findByType('FlatList').props.refreshControl.props.onRefresh(); });
    assert.equal(bestieListAsks(setup.asked).length, 2);
  } finally { await unmount(tree); }
});

test('coming back to Home on the Besties pill loads the list again; pinning someone new does too', async () => {
  const setup = loadHome({ posts: [feedPost('a1', 'ann', 1)], besties: ['bob'], bestiePosts: [feedPost('b1', 'bob', 2)] });
  const { tree, redraw } = await renderHome(setup);
  try {
    await pickPill(tree, 'besties');
    assert.equal(bestieListAsks(setup.asked).length, 1);
    // Away (another tab), and back.
    await redraw({ visible: false });
    assert.equal(bestieListAsks(setup.asked).length, 1, 'nothing is loaded while Home is hidden');
    await redraw({ visible: true });
    assert.equal(bestieListAsks(setup.asked).length, 2);
    // You pin Dan: the list is asked for again, for both.
    setup.state.besties = ['bob', 'dan'];
    setup.state.bestiePosts = [feedPost('d1', 'dan', 1), feedPost('b1', 'bob', 2)];
    await redraw();
    assert.deepEqual(bestieListAsks(setup.asked).at(-1)[1], ['bob', 'dan']);
    assert.deepEqual(cards(tree), ['d1', 'b1']);
    // You unpin Bob: his posts leave the list at once.
    setup.state.besties = ['dan'];
    await redraw();
    assert.deepEqual(cards(tree), ['d1']);
  } finally { await unmount(tree); }
});

test('Besties pill with no besties yet: a friendly message and a button to pick them – nothing is asked', async () => {
  const setup = loadHome({ posts: [feedPost('a1', 'ann', 1)], besties: [] });
  const { tree } = await renderHome(setup);
  try {
    await pickPill(tree, 'besties');
    assert.deepEqual(cards(tree), []);
    const empty = tree.root.findByType('EmptyState');
    assert.equal(empty.props.title, 'No besties yet');
    // The real limit (3), from lib/besties.ts.
    assert.equal(empty.props.message, 'Pin up to 3 friends as your besties and their posts show up here. Only you can see who they are.');
    const pick = empty.findByType('Button');
    assert.equal(pick.props.title, 'Pick my besties');
    await act(async () => pick.props.onPress());
    assert.deepEqual(setup.screen.calls.routes, [['push', '/besties']]);
    assert.deepEqual(setup.asked.newest, []);
    assert.ok(!words(tree).includes("That's the latest from your besties 💗"));
  } finally { await unmount(tree); }
});

test('Besties pill when your besties have not posted: it says so, and a button goes back to Friends', async () => {
  const setup = loadHome({ posts: [feedPost('a1', 'ann', 1)], besties: ['bob'], bestiePosts: [] });
  const { tree } = await renderHome(setup);
  try {
    await pickPill(tree, 'besties');
    const empty = tree.root.findByType('EmptyState');
    assert.equal(empty.props.title, 'Nothing from your besties yet');
    await act(async () => empty.findByType('Button').props.onPress());
    await flush();
    assert.equal(pills(tree)[0].props.value, 'friends');
    assert.deepEqual(cards(tree), ['a1']);
  } finally { await unmount(tree); }
});

test('Besties pill when the posts could not be loaded: it says that (not "nothing yet"), and Try again asks once more', async () => {
  const setup = loadHome({ posts: [feedPost('a1', 'ann', 1)], besties: ['bob'], bestiePosts: [feedPost('b1', 'bob', 2)] });
  setup.state.bestiesFail = true;
  const warn = console.warn;
  console.warn = () => {};
  const { tree } = await renderHome(setup);
  try {
    await pickPill(tree, 'besties');
    const empty = tree.root.findByType('EmptyState');
    assert.equal(empty.props.title, "Couldn't load your besties' posts");
    setup.state.bestiesFail = false;
    await act(async () => empty.findByType('Button').props.onPress());
    await flush();
    assert.deepEqual(cards(tree), ['b1']);
    assert.equal(tree.root.findAllByType('EmptyState').length, 0);
  } finally { console.warn = warn; await unmount(tree); }
});

// A post only the Besties list has gets the same care as the feed's: its picture, the Who peeked report and a
// comment number that catches up. Bob's old post b0 (400 hours old) is only in the Besties list: it is older than
// the 7 days "besties first" looks at, so it never gets into the Friends feed. b1 is in both lists.
function loadBestiesOnly(b0 = {}) {
  const seen = [];
  const statsAsked = [];
  const pictures = [];
  const done = new Set();
  const setup = loadHome({
    posts: [feedPost('a1', 'ann', 1), feedPost('b1', 'bob', 2)],
    besties: ['bob'],
    bestiePosts: [feedPost('b1', 'bob', 2), feedPost('b0', 'bob', 400, b0)],
    mocks: {
      // Each post's picture is its own file, and every file gets a link.
      '@/lib/drop': { postMedia: (post) => ({ still: post.media_path, video: null, overlay: null, locked: false, lock: null }) },
      '@/lib/media': { useMediaUrls: (paths) => { pictures.push(paths); return Object.fromEntries(paths.map((file) => [file, `https://x/${file}`])); } },
      // Who peeked: what Home tells the database.
      '@/lib/peeks': { noteDropSeen: (id, unlocked) => { seen.push([id, unlocked]); } },
      // A comment that finished sending (the outbox), and the real number the server gives for that post.
      '@/lib/feed': { fetchPostStats: async (me, id) => { statsAsked.push([me, id]); return { likeCount: 0, commentCount: 5, likedByMe: false }; } },
      '@/lib/outbox': { onOutboxDone: (listener) => { done.add(listener); return () => done.delete(listener); }, useDropSending: () => null },
    },
  });
  const finish = async (postId) => {
    await act(async () => { done.forEach((listener) => listener({ owner: ME, state: 'sent', what: { kind: 'comment', postId, body: 'hi', parentId: null } })); });
    await flush();
  };
  return { ...setup, seen, statsAsked, pictures, finish };
}

test('Besties pill: a post only that list has still gets its picture', async () => {
  const setup = loadBestiesOnly();
  const { tree } = await renderHome(setup);
  try {
    await pickPill(tree, 'besties');
    assert.deepEqual(cards(tree), ['b1', 'b0']);
    assert.equal(card(tree, 'b0').props.url, 'https://x/bob/posts/b0.jpg', 'not an empty grey box');
    assert.equal(card(tree, 'b1').props.url, 'https://x/bob/posts/b1.jpg');
    // Both lists' pictures are asked for together (each file once), so nothing blinks when you change pill.
    assert.deepEqual([...setup.pictures.at(-1)].sort(), ['ann/posts/a1.jpg', 'bob/posts/b0.jpg', 'bob/posts/b1.jpg']);
    await pickPill(tree, 'friends');
    assert.equal(card(tree, 'a1').props.url, 'https://x/ann/posts/a1.jpg');
  } finally { await unmount(tree); }
});

test('Besties pill: a friend\'s drop only that list has is reported to Who peeked when it is on your screen', async () => {
  const setup = loadBestiesOnly({ drop_day: '2026-12-01' });
  const { tree } = await renderHome(setup);
  try {
    await pickPill(tree, 'besties');
    assert.deepEqual(setup.seen, [], 'nothing until it is on screen');
    const b0 = card(tree, 'b0').props.post;
    await act(async () => { tree.root.findByType('FlatList').props.onViewableItemsChanged({ viewableItems: [{ item: b0 }] }); });
    // Seen, and open to you (not locked) – and nothing else was reported.
    assert.ok(setup.seen.length > 0);
    assert.deepEqual([...new Set(setup.seen.map(([id, unlocked]) => `${id} ${unlocked}`))], ['b0 true']);
  } finally { await unmount(tree); }
});

test('Besties pill: a comment that finishes sending later makes the number go up there (and under Friends too)', async () => {
  const setup = loadBestiesOnly();
  const { tree } = await renderHome(setup);
  try {
    await pickPill(tree, 'besties');
    assert.equal(card(tree, 'b0').props.post.commentCount, 0);
    // A post only the Besties list has.
    await setup.finish('b0');
    assert.deepEqual(setup.statsAsked, [[ME, 'b0']]);
    assert.equal(card(tree, 'b0').props.post.commentCount, 5);
    // A post that is in both lists: the number goes up in both.
    await setup.finish('b1');
    assert.deepEqual(setup.statsAsked.at(-1), [ME, 'b1']);
    assert.equal(card(tree, 'b1').props.post.commentCount, 5);
    await pickPill(tree, 'friends');
    assert.equal(card(tree, 'b1').props.post.commentCount, 5);
    assert.equal(card(tree, 'a1').props.post.commentCount, 0);
  } finally { await unmount(tree); }
});

// The pills themselves (src/components/home/FeedPills.tsx).
function loadPills() {
  return loadScreen('src/components/home/FeedPills.tsx', {
    '@/components/Bouncy': { Bouncy: host('Bouncy') },
    '@/theme': namedTheme,
  });
}

test('the pills are two tabs: the one you are on is marked for screen readers and filled in like the main button', async () => {
  const screen = loadPills();
  const picked = [];
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.FeedPills, { value: 'friends', onChange: (tab) => picked.push(tab) })); });
  try {
    assert.equal(tree.root.findByType('View').props.accessibilityRole, 'tablist');
    const tabs = tree.root.findAllByType('Bouncy');
    assert.deepEqual(tabs.map((tab) => textOf(tab)), ['Friends', 'Besties']);
    assert.deepEqual(tabs.map((tab) => tab.props.accessibilityRole), ['tab', 'tab']);
    assert.deepEqual(tabs.map((tab) => tab.props.accessibilityState.selected), [true, false]);
    assert.deepEqual(tabs.map((tab) => tab.props['aria-selected']), [true, false]);
    // What is said starts with the word you can see.
    assert.deepEqual(tabs.map((tab) => tab.props.accessibilityLabel), ["Friends' posts", "Besties' posts"]);
    // Colors from the theme: the main button's pair for the one you're on, the quiet card color for the other.
    assert.equal(flat(tabs[0].props.style).backgroundColor, 'pill.bg');
    assert.equal(flat(tabs[0].findByType('Text').props.style).color, 'pill.text');
    assert.equal(flat(tabs[1].props.style).backgroundColor, 'card');
    assert.equal(flat(tabs[1].findByType('Text').props.style).color, 'textMuted');
    // A finger gets 44 points: 36 high plus the extra room above and below.
    for (const tab of tabs) {
      assert.ok(flat(tab.props.style).minHeight + tab.props.hitSlop.top + tab.props.hitSlop.bottom >= 44);
      assert.equal(tab.findByType('Text').props.numberOfLines, 1);
      assert.ok(tab.findByType('Text').props.maxFontSizeMultiplier <= 1.3);
    }
    // Tapping the other one picks it; tapping the one you're on does nothing.
    await act(async () => tabs[1].props.onPress());
    await act(async () => tabs[0].props.onPress());
    assert.deepEqual(picked, ['besties']);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// 3. The "Today's drop is live" card
// ---------------------------------------------------------------------------
// The real card with a made-up clock: `drop.status` is where today's drop is at, `drop.done` whether you posted.
// `clock.tick()` is one tick of the card's own clock (only the part that reads the clock is drawn again);
// `clock.reads` counts how often the clock was read.
function loadDropCard(drop) {
  const real = loadPure('src/lib/drop.ts', { react: React, './supabase': { supabase: {} } });
  const asked = [];
  const sendingAskedFor = [];
  const clock = { reads: 0, tick: () => {} };
  const screen = loadScreen('src/components/home/DropLiveCard.tsx', {
    '@/lib/drop': {
      formatClock: real.formatClock,
      useDropStatus: () => {
        const [, redraw] = React.useState(0);
        clock.reads += 1;
        clock.tick = () => redraw((n) => n + 1);
        return drop.status;
      },
      useDropDone: (me, enabled) => { asked.push([me, enabled]); return drop.done; },
    },
    // `drop.sending`: a drop you just sent is still on its way (the name of that send), or nothing.
    '@/lib/outbox': { useDropSending: (owner) => { sendingAskedFor.push(owner); return drop.sending ?? null; } },
    '@/theme': namedTheme,
  });
  return { screen, asked, clock, sendingAskedFor };
}
const NOW = Date.parse('2026-12-07T17:13:18Z');
const liveFor = (ms) => ({ kind: 'live', endsAt: new Date(NOW + ms), now: NOW });
const LATE = { kind: 'late', at: new Date(NOW - 3 * 60 * 60 * 1000), now: NOW };
const WAITING = { kind: 'waiting', at: new Date(NOW + 60 * 60 * 1000), now: NOW };

async function renderDropCard(drop, props = {}) {
  const setup = loadDropCard(drop);
  const element = (more = {}) => React.createElement(setup.screen.exports.DropLiveCard, { me: ME, watch: true, ...props, ...more });
  let tree;
  await act(async () => { tree = renderer.create(element()); });
  const redraw = (more) => act(async () => { tree.update(element(more)); });
  return { tree, redraw, ...setup };
}
const DROP_CAMERA = [['push', { pathname: '/camera', params: { drop: '1' } }]];

test('drop card, during the 2 minutes: "Today\'s drop is live", the time left to be on time, and Post opens the drop camera', async () => {
  const drop = { status: liveFor(102_000), done: false };
  const { tree, screen } = await renderDropCard(drop);
  try {
    assert.deepEqual(words(tree), ["Today's drop is live", '1:42 left to be on time']);
    const post = tree.root.findByType('PillButton');
    assert.equal(post.props.title, 'Post');
    assert.equal(post.props.small, true);
    await act(async () => post.props.onPress());
    assert.deepEqual(plain(screen.calls.routes), DROP_CAMERA);
    // The words can be tapped too: the same place.
    await act(async () => tree.root.findByType('Pressable').props.onPress());
    assert.deepEqual(plain(screen.calls.routes), [...DROP_CAMERA, ...DROP_CAMERA]);
  } finally { await unmount(tree); }
});

test('drop card, after the 2 minutes: the same title, and "You haven\'t posted yours yet"', async () => {
  const { tree, screen } = await renderDropCard({ status: LATE, done: false });
  try {
    assert.deepEqual(words(tree), ["Today's drop is live", "You haven't posted yours yet"]);
    await act(async () => tree.root.findByType('PillButton').props.onPress());
    assert.deepEqual(plain(screen.calls.routes), DROP_CAMERA);
  } finally { await unmount(tree); }
});

test('drop card: nothing at all once you posted, before the drop goes off, or while it is not known yet', async () => {
  for (const [why, drop] of [
    ['posted, drop live', { status: liveFor(60_000), done: true }],
    ['posted, late', { status: LATE, done: true }],
    ['not known yet', { status: LATE, done: null }],
    ['the drop has not gone off', { status: WAITING, done: false }],
  ]) {
    const { tree } = await renderDropCard(drop);
    try {
      assert.equal(tree.toJSON(), null, why);
    } finally { await unmount(tree); }
  }
});

test('drop card: nothing while the drop you just sent is still on its way – it comes back only if that send did not work', async () => {
  // You sent your drop and landed on Home; it is still uploading. Asking "did I post?" now would still say no.
  const drop = { status: LATE, done: false, sending: 'job-1' };
  const { tree, redraw, asked, sendingAskedFor } = await renderDropCard(drop);
  try {
    assert.equal(tree.toJSON(), null, 'no "you haven\'t posted yours yet" right after you posted');
    assert.deepEqual(asked, []);
    assert.equal(sendingAskedFor.at(-1), ME, 'it looks at your own sends');
    // Saved: still nothing.
    drop.sending = null;
    drop.done = true;
    await redraw();
    assert.equal(tree.toJSON(), null);
    // A send that did not go through (nothing on its way any more, and nothing saved): the card is back.
    drop.done = false;
    await redraw();
    assert.deepEqual(words(tree), ["Today's drop is live", "You haven't posted yours yet"]);
  } finally { await unmount(tree); }
});

test('drop card: it only asks and ticks while Home is on screen', async () => {
  const drop = { status: LATE, done: false };
  const { tree, redraw, asked, clock } = await renderDropCard(drop, { watch: false });
  try {
    assert.equal(tree.toJSON(), null);
    assert.deepEqual(asked, [], 'the "did I post?" question waits');
    assert.equal(clock.reads, 0, 'and no clock runs');
    await redraw({ watch: true });
    assert.deepEqual(asked.at(-1), [ME, true]);
    assert.ok(clock.reads > 0);
    assert.ok(words(tree).includes("Today's drop is live"));
    // Another tab: the card goes away, and nothing more is asked or read.
    const before = { asked: asked.length, reads: clock.reads };
    await redraw({ watch: false });
    assert.equal(tree.toJSON(), null);
    assert.deepEqual({ asked: asked.length, reads: clock.reads }, before);
  } finally { await unmount(tree); }
});

test('drop card, the app left open overnight: its own clock brings the new day\'s answer – nothing else has to redraw', async () => {
  // Last night: the drop was over and you had posted it. No card.
  const drop = { status: LATE, done: true };
  const { tree, clock } = await renderDropCard(drop);
  try {
    assert.equal(tree.toJSON(), null);
    // A new day, before the drop: the answer for today is not known yet, then "not posted". Still no card.
    drop.status = WAITING;
    drop.done = null;
    await act(async () => clock.tick());
    drop.done = false;
    await act(async () => clock.tick());
    assert.equal(tree.toJSON(), null);
    // Today's drop goes off. Home itself is not drawn again – only the card's clock ticks – and the card is there.
    drop.status = liveFor(90_000);
    await act(async () => clock.tick());
    assert.deepEqual(words(tree), ["Today's drop is live", '1:30 left to be on time']);
    // You post it: the card goes away.
    drop.done = true;
    await act(async () => clock.tick());
    assert.equal(tree.toJSON(), null);
  } finally { await unmount(tree); }
});

// The same card, built the way the app is: babel-preset-expo with the React Compiler, which remembers what a part
// of the screen worked out for as long as its inputs look the same. (It has kept an old clock answer on screen
// before – see tests/unit/compiler-hooks.test.mjs.) The card must still count down and still notice a new day.
function loadBuiltDropCard(drop) {
  // (Found from this folder – tests/frontend, where harness.cjs is – so it works from anywhere.)
  const file = path.resolve(path.dirname(require.resolve('./harness.cjs')), '../../src/components/home/DropLiveCard.tsx');
  const built = require('@babel/core').transformSync(fs.readFileSync(file, 'utf8'), {
    presets: [['babel-preset-expo', { 'react-compiler': {} }]],
    filename: file,
    babelrc: false,
    configFile: false,
    caller: { name: 'metro', platform: 'ios', bundler: 'metro', supportsReactCompiler: true },
  }).code;
  assert.match(built, /_compilerRuntime/, 'the React Compiler really ran on the card');
  const real = loadPure('src/lib/drop.ts', { react: React, './supabase': { supabase: {} } });
  const routes = [];
  const clock = { tick: () => {} };
  const stand = {
    react: React,
    'react-native': { Pressable: 'Pressable', Text: 'Text', View: 'View', StyleSheet: { create: (styles) => styles } },
    'expo-router': { router: { push: (...args) => routes.push(['push', ...args]) } },
    '@/components/ui/PillButton': { PillButton: 'PillButton' },
    '@/lib/drop': {
      formatClock: real.formatClock,
      useDropStatus: () => {
        const [, redraw] = React.useState(0);
        clock.tick = () => redraw((n) => n + 1);
        return drop.status;
      },
      useDropDone: () => drop.done,
    },
    '@/lib/outbox': { useDropSending: () => drop.sending ?? null },
    '@/theme': namedTheme,
  };
  const module = { exports: {} };
  vm.runInContext(built, vm.createContext({
    module, exports: module.exports, console, process,
    require: (id) => {
      if (id in stand) return stand[id];
      // What the built file needs (React's own parts, the React Compiler's memory, Babel's small helpers).
      if (/^react\/(jsx-runtime|jsx-dev-runtime|compiler-runtime)$/.test(id) || id.startsWith('@babel/runtime/')) return require(id);
      throw new Error(`DropLiveCard.tsx must not import ${id}`);
    },
  }), { filename: 'src/components/home/DropLiveCard.tsx' });
  return { DropLiveCard: module.exports.DropLiveCard, clock, routes };
}

test('drop card built with the React Compiler: it still counts down, notices a new day, and goes once you post', async () => {
  // Last night: over, and posted.
  const drop = { status: LATE, done: true };
  const { DropLiveCard, clock, routes } = loadBuiltDropCard(drop);
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(DropLiveCard, { me: ME, watch: true })); });
  try {
    assert.equal(tree.toJSON(), null);
    // The next day, with Home left open: only the card's own clock ticks. Today's drop goes off, not posted yet.
    drop.status = liveFor(102_000);
    drop.done = false;
    await act(async () => clock.tick());
    assert.deepEqual(words(tree), ["Today's drop is live", '1:42 left to be on time']);
    assert.equal(tree.root.findByType('PillButton').props.accessibilityLabel, "Post today's drop. It is live: less than 2 minutes left to be on time.");
    // It counts down…
    drop.status = liveFor(101_000);
    await act(async () => clock.tick());
    assert.deepEqual(words(tree), ["Today's drop is live", '1:41 left to be on time']);
    drop.status = liveFor(8_000);
    await act(async () => clock.tick());
    assert.deepEqual(words(tree), ["Today's drop is live", '0:08 left to be on time']);
    assert.equal(tree.root.findByType('PillButton').props.accessibilityLabel, "Post today's drop. It is live: less than a minute left to be on time.");
    // …and when the 2 minutes are over it says so.
    drop.status = LATE;
    await act(async () => clock.tick());
    assert.deepEqual(words(tree), ["Today's drop is live", "You haven't posted yours yet"]);
    await act(async () => tree.root.findByType('PillButton').props.onPress());
    assert.deepEqual(plain(routes), DROP_CAMERA);
    // Your drop is on its way, then saved: nothing.
    drop.sending = 'job-1';
    await act(async () => { tree.update(React.createElement(DropLiveCard, { me: ME, watch: true })); });
    await act(async () => clock.tick());
    assert.equal(tree.toJSON(), null);
    drop.sending = null;
    drop.done = true;
    await act(async () => { tree.update(React.createElement(DropLiveCard, { me: ME, watch: true })); });
    await act(async () => clock.tick());
    assert.equal(tree.toJSON(), null);
  } finally { await unmount(tree); }
});

test('drop card for a screen reader: ONE thing to read, and the countdown is not read out every second', async () => {
  const drop = { status: liveFor(102_000), done: false };
  const { tree, redraw } = await renderDropCard(drop);
  try {
    const post = () => tree.root.findByType('PillButton');
    const label = post().props.accessibilityLabel;
    assert.equal(label, "Post today's drop. It is live: less than 2 minutes left to be on time.");
    assert.equal(post().props.accessibilityHint, 'Opens the camera to post your drop');
    assert.doesNotMatch(label, /\d:\d\d/, 'no ticking clock in what is read out');
    // The words beside the button are hidden from screen readers (the button says it all).
    const wordsArea = tree.root.findByType('Pressable');
    assert.equal(wordsArea.props.accessible, false);
    assert.equal(wordsArea.props.accessibilityElementsHidden, true);
    assert.equal(wordsArea.props.importantForAccessibility, 'no-hide-descendants');
    // A second later: the screen shows 1:41, the spoken words are exactly the same.
    drop.status = liveFor(101_000);
    await redraw();
    assert.ok(words(tree).includes('1:41 left to be on time'));
    assert.equal(post().props.accessibilityLabel, label);
    // They change once, when the last minute starts…
    drop.status = liveFor(59_000);
    await redraw();
    assert.equal(post().props.accessibilityLabel, "Post today's drop. It is live: less than a minute left to be on time.");
    // …and once more when the 2 minutes are over.
    drop.status = LATE;
    await redraw();
    assert.equal(post().props.accessibilityLabel, "Post today's drop. It is live, and you haven't posted yours yet.");
  } finally { await unmount(tree); }
});

test('drop card: card color and rounded corners from the theme, and the words wrap instead of being cut off', async () => {
  const { tree } = await renderDropCard({ status: liveFor(102_000), done: false });
  try {
    const box = tree.root.findAllByType('View')[0];
    assert.equal(flat(box.props.style).backgroundColor, 'card');
    for (const text of tree.root.findAllByType('Text')) assert.equal(text.props.numberOfLines, undefined);
    assert.equal(flat(tree.root.findByType('Pressable').props.style({ pressed: false })).flex, 1);
  } finally { await unmount(tree); }
});

test('Home shows the drop card under the stories, tells it when Home is on screen, and never ticks itself', async () => {
  const setup = loadHome({ posts: [feedPost('a1', 'ann', 1)] });
  const { tree, redraw } = await renderHome(setup);
  try {
    const dropCard = () => tree.root.findByType('DropLiveCard');
    assert.deepEqual(plain(dropCard().props), { me: ME, watch: true });
    // In the list's top part, after the story circles and before the posts.
    const order = tree.root.findAll((node) => ['StoryRow', 'PlansBar', 'DropLiveCard', 'FeedCard'].includes(node.type)).map((node) => node.type);
    assert.deepEqual(order, ['StoryRow', 'PlansBar', 'DropLiveCard', 'FeedCard']);
    await redraw({ visible: false });
    assert.equal(dropCard().props.watch, false);
  } finally { await unmount(tree); }
  // The clock that ticks every second lives inside the card: Home (the whole feed) is not drawn again each second.
  const home = readSource('src/components/home/HomePage.tsx');
  assert.doesNotMatch(home, /useDropStatus|useDropDone/);
  assert.equal(setup.screen.calls.intervals.size, 0);
});

test('Home draws the "update the app" card in its top part, under the follow requests, and tells it when Home is on screen', async () => {
  const setup = loadHome({
    posts: [feedPost('a1', 'ann', 1)],
    mocks: {
      './UpdateCard': { UpdateCard: host('UpdateCard') },
      './FriendRequestsBanner': { FriendRequestsBanner: host('FriendRequestsBanner') },
      './FriendSuggestionsCard': { FriendSuggestionsCard: host('FriendSuggestionsCard') },
    },
  });
  const { tree, redraw } = await renderHome(setup);
  try {
    const card = () => tree.root.findByType('UpdateCard');
    // Only `watch`: the card works out by itself whether this phone has an old download.
    assert.deepEqual(plain(card().props), { watch: true });
    const order = tree.root
      .findAll((node) => ['FriendRequestsBanner', 'UpdateCard', 'FriendSuggestionsCard', 'StoryRow', 'FeedCard'].includes(node.type))
      .map((node) => node.type);
    assert.deepEqual(order, ['FriendRequestsBanner', 'UpdateCard', 'FriendSuggestionsCard', 'StoryRow', 'FeedCard']);
    await redraw({ visible: false });
    assert.equal(card().props.watch, false);
  } finally { await unmount(tree); }
});

test('the word "unblur" is nowhere on Home (drops are open to everyone)', () => {
  for (const file of [
    'src/components/home/DropLiveCard.tsx', 'src/components/home/HomePage.tsx', 'src/components/home/FeedPills.tsx',
    'src/components/FeedCard.tsx', 'src/components/PostSong.tsx', 'tests/frontend/feed-card.test.cjs',
  ]) {
    assert.doesNotMatch(readSource(file), /unblur/i, file);
  }
});

// 👥 Friends | Pull up | Communities at the top of Home (the owner, 12 Dec 2026; Pull up added 19 Dec and moved to
// second on 29 Dec 2026, when Home went back to opening on the feed).
test('Friends | Pull up | Communities: Home opens on the feed; the map is second; Communities is only built when first opened, and the feed stays loaded underneath', async () => {
  const setup = loadHome({ posts: [feedPost('p1', 'ann', 1)] });
  const { tree } = await renderHome(setup);
  try {
    const flip = (view) => act(async () => { tree.root.findByType('HomeSwitch').props.onChange(view); });
    assert.equal(tree.root.findByType('HomeSwitch').props.value, 'friends', 'Home opens on the feed');
    assert.equal(tree.root.findByType('FriendMapView').props.active, false, 'the map is not on screen at the start');
    assert.match(readSource('src/components/home/HomeSwitch.tsx'), /key: 'friends'[^]*key: 'journal'[^]*key: 'pullup'[^]*key: 'communities'/);
    // 📓 Journal (the owner, 31 Dec 2026): between Friends and Pull up; your own notebook, only built once opened.
    assert.equal(tree.root.findAllByType('JournalDesk').length, 0, 'the journal is not built before it is opened');
    await flip('journal');
    const desk = tree.root.findByType('JournalDesk');
    assert.equal(desk.props.person, 'alice', 'your own journal');
    assert.equal(desk.props.embedded, true);
    assert.equal(desk.props.active, true);
    assert.equal(tree.root.findByType('FriendMapView').props.active, false);
    // A sideways swipe turns the journal's pages there, so Home's own sideways swipe is off (as on the map).
    assert.equal(tree.root.findAll((node) => node.type === 'ScrollView' && node.props.horizontal && node.props.pagingEnabled)[0].props.scrollEnabled, false);
    await flip('pullup');
    assert.equal(tree.root.findByType('JournalDesk').props.active, false, 'kept, but told it is not on screen');
    assert.equal(tree.root.findByType('FriendMapView').props.active, true, 'the map is on screen');
    assert.equal(tree.root.findByType('FriendMapView').props.embedded, true);
    assert.equal(tree.root.findAllByType('CommunitiesPage').length, 0, 'not built before it is opened');
    await flip('friends');
    assert.equal(tree.root.findByType('FriendMapView').props.active, false, 'the map is told it is off screen');
    await flip('communities');
    const page = tree.root.findByType('CommunitiesPage');
    assert.equal(page.props.visible, true);
    assert.equal(page.props.me, 'alice');
    assert.deepEqual(cards(tree), ['p1'], 'the feed is still there, only hidden');
    await flip('friends');
    assert.equal(tree.root.findByType('CommunitiesPage').props.visible, false, 'kept, but told it is not on screen');
  } finally { await unmount(tree); }
});

// 👥 Communities was hidden on 18 Dec 2026 and shown again on 19 Dec (the owner: Pull up | Friends | Communities).
// With COMMUNITIES_SHOWN off, Home never builds a Communities page and the switch has only Pull up | Friends.
test('Communities switched off: no Communities page even when asked for, and the switch is Pull up | Friends', async () => {
  const setup = loadHome({ posts: [feedPost('p1', 'ann', 1)], mocks: { '@/lib/communities': { COMMUNITIES_SHOWN: false } } });
  const { tree } = await renderHome(setup);
  try {
    await act(async () => { tree.root.findByType('HomeSwitch').props.onChange('communities'); });
    assert.equal(tree.root.findAllByType('CommunitiesPage').length, 0);
    assert.deepEqual(cards(tree), ['p1']);
  } finally { await unmount(tree); }
  // In the app it is on (one line turns it off again), and the switch's words follow it.
  assert.match(readSource('src/lib/communities.ts'), /^export const COMMUNITIES_SHOWN: boolean = true;$/m);
  assert.match(readSource('src/components/home/HomeSwitch.tsx'), /\.\.\.\(COMMUNITIES_SHOWN \? \[\{ key: 'communities'/);
});

// 📅 The thin Plans bar sits between the story circles and the drop card; it and the 📋 open the Plans tab through
// the callback the home screen gives (onPlans). Home itself reads none of the bar's numbers (no ticking feed).
test('Home: the Plans bar sits between the stories and the drop card, is told when Home is on screen, and opens the Plans tab', async () => {
  let opened = 0;
  const setup = loadHome({ posts: [feedPost('a1', 'ann', 1)] });
  const { tree, redraw } = await renderHome(setup, { onPlans: () => { opened++; } });
  try {
    const bar = () => tree.root.findByType('PlansBar');
    assert.equal(bar().props.me, ME);
    assert.equal(bar().props.watch, true);
    const order = tree.root.findAll((node) => ['StoryRow', 'PlansBar', 'DropLiveCard', 'FeedCard'].includes(node.type)).map((node) => node.type);
    assert.deepEqual(order, ['StoryRow', 'PlansBar', 'DropLiveCard', 'FeedCard']);
    await act(async () => { bar().props.onOpen(); });
    assert.equal(opened, 1);
    await act(async () => { tree.root.findByType('PlansHomeButton').props.onOpen(); });
    assert.equal(opened, 2);
    await redraw({ visible: false });
    assert.equal(bar().props.watch, false);
  } finally { await unmount(tree); }
  assert.equal(setup.screen.calls.intervals.size, 0, 'Home itself owns no timer');
  const home = readSource('src/components/home/HomePage.tsx').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(home, /usePlansBar|useTodaysPlans|useDown\b|refreshPlansBar/);
});

test('Home: the Plans bar shows even while the story row is hidden (a new account with nothing yet)', async () => {
  const setup = loadHome({ posts: [], mocks: { '@/lib/stories': { fetchStoryRings: async () => ({ mine: null, friends: [] }) } } });
  const { tree } = await renderHome(setup);
  try {
    assert.equal(tree.root.findAllByType('StoryRow').length, 0);
    assert.equal(tree.root.findAllByType('PlansBar').length, 1);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// The Plans bar itself (src/components/home/PlansBar.tsx)
// ---------------------------------------------------------------------------
function loadPlansBar({ text = null, ready = true } = {}) {
  const state = { text, ready, asked: [], refreshed: [], taps: 0 };
  const screen = loadScreen('src/components/home/PlansBar.tsx', {
    '@/lib/startup': { useStartupDone: () => state.ready },
    '@/lib/todaysPlans': {
      usePlansBar: (me, load) => { state.asked.push([me, load]); return { friendsDown: 0, plansToday: 0, text: state.text }; },
      refreshPlansBar: async (me) => { state.refreshed.push(me); },
    },
    '@/theme': { colors: new Proxy({}, { get: (_target, name) => String(name) }), font: {}, radius: {}, space: {} },
  });
  return { screen, state };
}
async function renderBar(setup, props = {}) {
  const element = (more = {}) => React.createElement(setup.screen.exports.PlansBar, { me: ME, watch: true, onOpen: () => { setup.state.taps++; }, ...props, ...more });
  let tree;
  await act(async () => { tree = renderer.create(element()); });
  return { tree, redraw: (more) => act(async () => { tree.update(element(more)); }) };
}

test('the Plans bar: "3 friends are down · 2 plans today ›" – a tap opens the Plans tab', async () => {
  const setup = loadPlansBar({ text: '3 friends are down · 2 plans today' });
  const { tree } = await renderBar(setup);
  try {
    assert.deepEqual(words(tree), ['3 friends are down · 2 plans today']);
    const button = tree.root.findByType('Pressable');
    assert.equal(button.props.accessibilityRole, 'button');
    assert.equal(button.props.accessibilityLabel, '3 friends are down · 2 plans today');
    assert.equal(tree.root.findByType('Ionicons').props.name, 'chevron-forward');
    await act(async () => button.props.onPress());
    assert.equal(setup.state.taps, 1);
    // No "pull up" anywhere on it.
    assert.doesNotMatch(readSource('src/components/home/PlansBar.tsx'), /pull.?up/i);
  } finally { await unmount(tree); }
});

test('the Plans bar draws nothing at all when nobody is down and there are no plans today', async () => {
  const setup = loadPlansBar({ text: null });
  const { tree } = await renderBar(setup);
  try {
    assert.equal(tree.toJSON(), null);
  } finally { await unmount(tree); }
});

test('the Plans bar loads only while Home is on screen and the app has finished opening, and asks again every minute then', async () => {
  const setup = loadPlansBar({ text: '1 plan today', ready: false });
  const { tree, redraw } = await renderBar(setup);
  try {
    assert.deepEqual(setup.state.asked.at(-1), [ME, false], 'not while the app is still opening');
    assert.equal(setup.screen.calls.intervals.size, 0);
    setup.state.ready = true;
    await redraw();
    assert.deepEqual(setup.state.asked.at(-1), [ME, true]);
    assert.equal(setup.screen.calls.intervals.size, 1);
    assert.deepEqual([...setup.screen.calls.intervalMs.values()], [60_000]);
    const [tick] = setup.screen.calls.intervals.values();
    tick();
    assert.deepEqual(setup.state.refreshed, [ME]);
    // Home leaves the screen: no more asking, and the timer stops.
    await redraw({ watch: false });
    assert.deepEqual(setup.state.asked.at(-1), [ME, false]);
    assert.equal(setup.screen.calls.intervals.size, 0);
  } finally { await unmount(tree); }
});

test('the Plans bar opts out of the React Compiler (its words follow the clock and shared copies)', () => {
  const source = readSource('src/components/home/PlansBar.tsx');
  const start = source.indexOf('export function PlansBar(');
  const firstLine = source.slice(source.indexOf(' {\n', start) + 3).split('\n')[0];
  assert.equal(firstLine.trim(), "'use no memo';");
});
