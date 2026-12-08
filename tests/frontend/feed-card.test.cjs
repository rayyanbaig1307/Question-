const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, loadPure, act, textOf, unmount, host, readSource } = require('./harness.cjs');

// 🖼 The post card on Home (src/components/FeedCard.tsx), new look (the owner's mockup 3, 7 Dec 2026):
// - the time line: "41m", and on a drop "41m · On time" (green) or "41m · Late by 3h";
// - the song as a small pill ON the picture, bottom left (the pill itself: post-song.test.cjs);
// - under the picture ♡ and 💬 with their numbers (comment-count.test.cjs) and, on the right, only on your own
//   drop, the "18 peeked" pill that opens Who peeked.

// Colors by their name and the real sizes, so a test can tell which color is used and where things sit.
const theme = {
  colors: new Proxy({}, { get: (_target, name) => String(name) }),
  font: { body: {}, small: {} },
  radius: { sm: 10, md: 16, lg: 24, pill: 999 },
  space: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 },
};
const flat = (style) => [style].flat(Infinity).reduce((all, part) => ({ ...all, ...(part || {}) }), {});
// The box (View) a thing sits in.
const boxOf = (node) => { let at = node.parent; while (at && at.type !== 'View') at = at.parent; return at; };

function loadCard() {
  const animated = new Proxy(() => {}, { get: () => animated, apply: () => animated });
  const drop = loadPure('src/lib/drop.ts', { react: React, './supabase': { supabase: {} } });
  return loadScreen('src/components/FeedCard.tsx', {
    'react-native-reanimated': {
      __esModule: true,
      default: { View: host('AnimatedView') },
      FadeOut: animated, ZoomIn: animated,
      useSharedValue: () => ({ get: () => 0, set() {} }),
      useAnimatedStyle: () => ({}),
      withDelay: () => 0, withSequence: () => 0, withTiming: () => 0,
    },
    'expo-image': { Image: host('ExpoImage') },
    '@/components/Bouncy': { Bouncy: host('Bouncy'), usePop: () => ({ pop() {}, style: {} }) },
    '@/components/DareBackButton': { DareBackButton: host('DareBackButton') },
    '@/components/DareBanner': { DareTag: host('DareTag'), ForfeitTag: host('ForfeitTag') },
    '@/components/HypeRating': { HypeRating: host('HypeRating') },
    '@/components/VideoClipSafe': { VideoClip: host('VideoClip') },
    // The real "On time" / "Late by…" words.
    '@/lib/drop': { lateLabel: drop.lateLabel, dropStatus: () => ({ kind: 'late', at: new Date(0), now: 0 }), dropNotYetAt: () => null },
    '@/lib/time': { timeAgo: () => '41m' },
    '@/theme': theme,
  });
}

const post = (extra = {}) => ({
  id: 'p1', user_id: 'maya', drop_day: null, drop_late_seconds: null, media_type: 'photo', media_path: 'maya/posts/p1.jpg',
  poster_path: null, overlay_path: null, created_at: '2026-12-07T10:00:00Z', caption: null, likeCount: 24, commentCount: 6,
  likedByMe: false, fromEveryone: false, author: { id: 'maya', username: 'maya', display_name: 'Maya' }, ...extra,
});
const SONG = {
  song_title: 'Espresso', song_artist: 'Sabrina Carpenter',
  song_artwork_url: 'https://is1-ssl.mzstatic.com/image/thumb/a/300x300bb.jpg',
  song_preview_url: 'https://audio-ssl.itunes.apple.com/preview.m4a',
  song_link_url: 'https://music.apple.com/us/album/espresso/1',
};

async function renderCard(screen, shown, props = {}) {
  let tree;
  await act(async () => {
    tree = renderer.create(React.createElement(screen.exports.FeedCard, { post: shown, url: 'https://x/p.jpg', onLike() {}, onMenu() {}, ...props }));
  });
  return tree;
}
const words = (tree) => tree.root.findAllByType('Text').map(textOf);
// The picture: the one thing you can press and hold to open the post.
const picture = (tree) => tree.root.findAll((node) => node.type === 'Pressable' && 'onLongPress' in node.props)[0];
const peekedPill = (tree) => tree.root.findAllByType('Bouncy').find((node) => /peeked/.test(node.props.accessibilityLabel ?? ''));

// ---------------------------------------------------------------------------
// The time line
// ---------------------------------------------------------------------------
test('a drop posted on time says "41m · On time", with "On time" in the theme\'s green for text', async () => {
  const screen = loadCard();
  const tree = await renderCard(screen, post({ drop_day: '2026-12-07', drop_late_seconds: 45 }));
  try {
    const line = tree.root.findAllByType('Text').find((node) => textOf(node) === '41m · On time');
    assert.ok(line, JSON.stringify(words(tree)));
    const onTime = line.findAllByType('Text').find((node) => node !== line && textOf(node) === 'On time');
    assert.equal(flat(onTime.props.style).color, 'greenText');
    // The old "👀 On time" badge is gone (the words are said once).
    assert.equal(tree.root.findAllByType('DropBadge').length, 0);
    assert.ok(!words(tree).some((text) => text.includes('👀')), JSON.stringify(words(tree)));
  } finally { await unmount(tree); }
});

test('a late drop says how late, in the usual quiet color (never green)', async () => {
  const screen = loadCard();
  for (const [seconds, text] of [[3 * 3600 + 5, '41m · Late by 3h'], [400, '41m · Late by 6m']]) {
    const tree = await renderCard(screen, post({ drop_day: '2026-12-07', drop_late_seconds: seconds }));
    try {
      const line = tree.root.findAllByType('Text').find((node) => textOf(node) === text);
      assert.ok(line, JSON.stringify(words(tree)));
      const late = line.findAllByType('Text').find((node) => node !== line && /^Late by/.test(textOf(node)));
      assert.equal(flat(late.props.style).color, undefined);
    } finally { await unmount(tree); }
  }
});

test('a post that is not a drop (or a drop whose time is not known) shows the time only', async () => {
  const screen = loadCard();
  for (const shown of [post(), post({ drop_day: '2026-12-07', drop_late_seconds: null })]) {
    const tree = await renderCard(screen, shown);
    try {
      assert.ok(words(tree).includes('41m'), JSON.stringify(words(tree)));
      assert.ok(!words(tree).some((text) => /On time|Late by/.test(text)));
    } finally { await unmount(tree); }
  }
});

test('the picture has rounded corners, and the small labels wrap onto a second line with big text', async () => {
  const screen = loadCard();
  const tree = await renderCard(screen, post({ audience: 'close_friends' }), { bestie: true });
  try {
    const frame = flat(picture(tree).props.style);
    assert.equal(frame.borderRadius, theme.radius.lg);
    assert.equal(frame.overflow, 'hidden');
    // "41m", "💗 Bestie" and "⭐ Close friends" sit in one row that may wrap.
    const bestie = tree.root.findAllByType('Text').find((node) => textOf(node) === '💗 Bestie');
    assert.equal(flat(boxOf(bestie).props.style).flexWrap, 'wrap');
    assert.ok(words(tree).includes('⭐ Close friends'));
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// For a screen reader, and for fingers
// ---------------------------------------------------------------------------
test('the name and the "…" are buttons; the picture is not one block, so the buttons on it can be reached', async () => {
  const screen = loadCard();
  let menus = 0;
  const tree = await renderCard(screen, post(), { onMenu: () => { menus += 1; } });
  try {
    const author = tree.root.findAll((node) => node.type === 'Pressable' && node.props.accessibilityLabel === "Open Maya's profile")[0];
    assert.equal(author.props.accessibilityRole, 'button');
    await act(async () => author.props.onPress());
    assert.deepEqual(screen.calls.routes.at(-1), ['push', '/profile/maya']);
    const more = tree.root.findAll((node) => node.type === 'Pressable' && node.props.accessibilityLabel === 'More')[0];
    assert.equal(more.props.accessibilityRole, 'button');
    // 22 wide and high, plus 11 all round = 44 for a finger.
    assert.ok(22 + 2 * more.props.hitSlop >= 44);
    await act(async () => more.props.onPress());
    assert.equal(menus, 1);
    assert.equal(picture(tree).props.accessible, false);
    // Hold the picture: the post opens, as before.
    await act(async () => picture(tree).props.onLongPress());
    assert.deepEqual(screen.calls.routes.at(-1), ['push', '/post/p1']);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// The song pill on the picture
// ---------------------------------------------------------------------------
test('a post with a song: one small pill on the picture (bottom left), and no strip under it any more', async () => {
  const screen = loadCard();
  const tree = await renderCard(screen, post(SONG), { onScreen: true });
  try {
    const songs = tree.root.findAllByType('PostSong');
    assert.equal(songs.length, 1);
    assert.equal(songs[0].props.chip, true);
    assert.equal(songs[0].props.song.title, 'Espresso');
    assert.equal(songs[0].props.song.artist, 'Sabrina Carpenter');
    assert.equal(songs[0].props.active, true);
    assert.equal(songs[0].props.autoPlay, undefined, 'on Home a song never starts by itself');
    // It is inside the picture…
    assert.equal(picture(tree).findAllByType('PostSong').length, 1);
    // …in its bottom left corner, a little in from the edges.
    const spot = boxOf(songs[0]);
    assert.deepEqual(flat(spot.props.style), { position: 'absolute', left: 12, right: 12, bottom: 12 });
    // Taps beside the pill still reach the picture (double-tap to like).
    assert.equal(spot.props.pointerEvents, 'box-none');
  } finally { await unmount(tree); }
});

test('the song stops when the card leaves the screen (the pill is told)', async () => {
  const screen = loadCard();
  const tree = await renderCard(screen, post(SONG), { onScreen: false });
  try {
    assert.equal(tree.root.findByType('PostSong').props.active, false);
  } finally { await unmount(tree); }
});

test('no song, or a post you cannot see yet: no pill', async () => {
  const screen = loadCard();
  for (const [shown, props] of [[post(), {}], [post({ ...SONG, drop_day: '2026-12-07' }), { lock: 'drop' }], [post({ ...SONG, drop_day: '2026-12-07' }), { lock: 'group' }]]) {
    const tree = await renderCard(screen, shown, props);
    try {
      assert.equal(tree.root.findAllByType('PostSong').length, 0);
    } finally { await unmount(tree); }
  }
});

test('on a video the pill stops before the sound button, and playing the song turns the video\'s sound off', async () => {
  const screen = loadCard();
  const tree = await renderCard(screen, post({ ...SONG, media_type: 'video', poster_path: 'maya/posts/p1.poster.jpg' }), { videoUrl: 'https://x/p.mp4', active: true, onScreen: true });
  try {
    const video = () => tree.root.findByType('VideoClip');
    const sound = () => tree.root.findAllByType('Bouncy').find((node) => /^Turn sound/.test(node.props.accessibilityLabel ?? ''));
    const song = () => tree.root.findByType('PostSong');
    // The pill ends 8 before the 34-wide sound button, which sits 12 from the right edge.
    assert.equal(flat(boxOf(song()).props.style).right, 12 + 34 + 8);
    assert.equal(flat(sound().props.style).right, 12);
    assert.equal(flat(sound().props.style).width, 34);
    // The sound button is a button for a screen reader, and 34 wide plus 5 on each side = 44 for a finger.
    assert.equal(sound().props.accessibilityRole, 'button');
    assert.ok(34 + 2 * sound().props.hitSlop >= 44);
    assert.equal(flat(boxOf(song()).props.style).bottom, 12);
    // You turn the video's sound on…
    await act(async () => sound().props.onPress());
    assert.equal(video().props.muted, false);
    // …then tap the song: the video goes quiet (two sounds at once is a mess).
    await act(async () => song().props.onToggle(true));
    assert.equal(video().props.muted, true);
    assert.equal(sound().props.accessibilityLabel, 'Turn sound on');
    // Pausing the song does not turn the video's sound back on by itself.
    await act(async () => song().props.onToggle(false));
    assert.equal(video().props.muted, true);
  } finally { await unmount(tree); }
});

test('on a post with several photos the pill sits above the dots, clear of the sound button', async () => {
  const screen = loadCard();
  const more = [{ media_path: 'maya/posts/p1-2.jpg', media_type: 'photo', poster_path: null, overlay_path: null }];
  const tree = await renderCard(screen, post({ ...SONG, more }), { onScreen: true });
  try {
    assert.equal(tree.root.findAllByType('PostCarousel').length, 1);
    const spot = flat(boxOf(tree.root.findByType('PostSong')).props.style);
    // The dots are 6 high, 12 from the bottom: the pill starts 8 above them.
    assert.equal(spot.bottom, 12 + 6 + 8);
    assert.equal(spot.right, 12 + 34 + 8);
    assert.equal(spot.left, 12);
  } finally { await unmount(tree); }
  // The sizes are the carousel's own (it draws the dots and the sound button).
  const carousel = readSource('src/components/PostCarousel.tsx');
  assert.match(carousel, /dots: \{\s*position: 'absolute',\s*left: 0,\s*right: 0,\s*bottom: space\.md,/);
  assert.match(carousel, /dot: \{\s*width: 6,\s*height: 6,/);
  assert.match(carousel, /sound: \{\s*position: 'absolute',\s*right: space\.md,\s*bottom: space\.md,\s*width: 34,\s*height: 34,/);
});

test('several photos and videos: while the song plays the videos stay silent, and they get their sound back when it stops', async () => {
  const screen = loadCard();
  const more = [{ media_path: 'maya/posts/p1-2.mp4', media_type: 'video', poster_path: 'maya/posts/p1-2.poster.jpg', overlay_path: null }];
  const tree = await renderCard(screen, post({ ...SONG, more }), { active: true, onScreen: true });
  try {
    const carousel = () => tree.root.findByType('PostCarousel');
    const song = () => tree.root.findByType('PostSong');
    assert.equal(carousel().props.quiet, false, 'no song playing: the videos are as you left them');
    // You tap the song: the carousel's videos go quiet (it also hides their sound button – PostCarousel.tsx).
    await act(async () => song().props.onToggle(true));
    assert.equal(carousel().props.quiet, true);
    // The song stops – with a tap, or by itself when the post scrolls away or another song starts (the pill
    // tells the card either way: post-song.test.cjs).
    await act(async () => song().props.onToggle(false));
    assert.equal(carousel().props.quiet, false);
  } finally { await unmount(tree); }
  const carousel = readSource('src/components/PostCarousel.tsx');
  assert.match(carousel, /muted=\{muted \|\| quiet\}/);
});

// ---------------------------------------------------------------------------
// The "peeked" pill (only on your own drop)
// ---------------------------------------------------------------------------
test('your own drop: "18 peeked" on the right of the row, and a tap shows who peeked', async () => {
  const screen = loadCard();
  const tree = await renderCard(screen, post({ drop_day: '2026-12-07', drop_late_seconds: 30, peek_stats: { revealed: 18, passed: 4 } }));
  try {
    const pill = peekedPill(tree);
    assert.ok(pill);
    assert.equal(textOf(pill), '18 peeked');
    assert.equal(pill.props.accessibilityRole, 'button');
    assert.equal(pill.props.accessibilityLabel, '18 people peeked');
    assert.equal(pill.props.accessibilityHint, 'Shows who peeked');
    await act(async () => pill.props.onPress());
    assert.deepEqual(screen.calls.routes.at(-1), ['push', '/peekers/p1']);
    // After ♡ and 💬, pushed to the right end of the same row.
    const row = tree.root.findAllByType('Bouncy').map((node) => node.props.accessibilityLabel);
    assert.deepEqual(row, ['Like', '6 comments', '18 people peeked']);
    assert.equal(flat(pill.props.style).marginLeft, 'auto');
    assert.equal(flat(boxOf(pill).props.style).flexWrap, 'wrap', 'with big text the pill goes onto its own line');
    // Colors from the theme; 36 high plus 4 above and below = 44 for a finger.
    assert.equal(flat(pill.props.style).backgroundColor, 'card');
    assert.ok(flat(pill.props.style).minHeight + pill.props.hitSlop.top + pill.props.hitSlop.bottom >= 44);
    // Only the real number of people who peeked: the "scrolled past" number is not on Home's card.
    assert.ok(!words(tree).some((text) => /scrolled past/.test(text)), JSON.stringify(words(tree)));
  } finally { await unmount(tree); }
});

test('the real number, 0 and 1 too', async () => {
  const screen = loadCard();
  for (const [count, shown, said] of [[0, '0 peeked', 'Nobody peeked yet'], [1, '1 peeked', '1 person peeked'], [240, '240 peeked', '240 people peeked']]) {
    const tree = await renderCard(screen, post({ drop_day: '2026-12-07', peek_stats: { revealed: count, passed: 0 } }));
    try {
      assert.equal(textOf(peekedPill(tree)), shown);
      assert.equal(peekedPill(tree).props.accessibilityLabel, said);
    } finally { await unmount(tree); }
  }
  const { peekedLabel } = screen.exports;
  assert.equal(peekedLabel(0), 'Nobody peeked yet');
  assert.equal(peekedLabel(1), '1 person peeked');
  assert.equal(peekedLabel(2), '2 people peeked');
});

test('someone else\'s post, or your own post that is not a drop: no "peeked" pill (the server gives no number)', async () => {
  const screen = loadCard();
  for (const shown of [post(), post({ drop_day: '2026-12-07', drop_late_seconds: 30 }), post({ peek_stats: null })]) {
    const tree = await renderCard(screen, shown);
    try {
      assert.equal(peekedPill(tree), undefined);
      assert.ok(!words(tree).some((text) => /peeked/.test(text)));
    } finally { await unmount(tree); }
  }
});
