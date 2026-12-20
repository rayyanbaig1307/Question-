const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, loadPure, act, textOf, unmount, host, readSource } = require('./harness.cjs');

// 🖼 The post card on Home (src/components/FeedCard.tsx), new look (the owner's mockup 3, 7 Dec 2026):
// - the time line: "41m", and on a drop "41m · On time" (green) or "41m · Late by 3h";
// - the song as "♫ Song · Artist" under the name, playing by itself, with a speaker on the picture (the owner,
//   7 Dec: "like how it does on Instagram"; the parts themselves: post-song.test.cjs);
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

// `sound`: an app build that can play sound (it has expo-audio).
function loadCard({ sound = true } = {}) {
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
    '@/lib/voice': { Audio: sound ? {} : null },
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
// The song: under the name, plays by itself, a speaker on the picture
// ---------------------------------------------------------------------------
test('a post with a song: "Song · Artist" under the name, and the speaker on the picture', async () => {
  const screen = loadCard();
  const tree = await renderCard(screen, post(SONG), { songOn: true });
  try {
    const lines = tree.root.findAllByType('SongLine');
    assert.equal(lines.length, 1);
    assert.equal(lines[0].props.song.title, 'Espresso');
    assert.equal(lines[0].props.song.artist, 'Sabrina Carpenter');
    // The line is in the header, not on the picture…
    assert.equal(picture(tree).findAllByType('SongLine').length, 0);
    // …and the speaker (which also plays the song) is on the picture.
    const speakers = picture(tree).findAllByType('SongSound');
    assert.equal(speakers.length, 1);
    assert.equal(speakers[0].props.url, SONG.song_preview_url);
    assert.equal(speakers[0].props.active, true);
    // The old pill and strip are gone.
    assert.equal(tree.root.findAllByType('PostSong').length, 0);
  } finally { await unmount(tree); }
});

test('only the post whose song is on plays it', async () => {
  const screen = loadCard();
  const tree = await renderCard(screen, post(SONG), { songOn: false });
  try {
    assert.equal(tree.root.findByType('SongSound').props.active, false);
  } finally { await unmount(tree); }
});

test('no song, or a post you cannot see yet: no song line and no speaker', async () => {
  const screen = loadCard();
  for (const [shown, props] of [[post(), {}], [post({ ...SONG, drop_day: '2026-12-07' }), { lock: 'drop' }], [post({ ...SONG, drop_day: '2026-12-07' }), { lock: 'group' }]]) {
    const tree = await renderCard(screen, shown, props);
    try {
      assert.equal(tree.root.findAllByType('SongLine').length, 0);
      assert.equal(tree.root.findAllByType('SongSound').length, 0);
    } finally { await unmount(tree); }
  }
});

test('an app build without sound: the song line shows, but no speaker', async () => {
  const screen = loadCard({ sound: false });
  const tree = await renderCard(screen, post(SONG), { songOn: true });
  try {
    assert.equal(tree.root.findAllByType('SongLine').length, 1);
    assert.equal(tree.root.findAllByType('SongSound').length, 0);
  } finally { await unmount(tree); }
});

test('a video with a song: the video stays silent and its own sound button gives way to the song\'s speaker', async () => {
  const screen = loadCard();
  const tree = await renderCard(screen, post({ ...SONG, media_type: 'video', poster_path: 'maya/posts/p1.poster.jpg' }), { videoUrl: 'https://x/p.mp4', active: true, songOn: true });
  try {
    assert.equal(tree.root.findByType('VideoClip').props.muted, true);
    assert.equal(tree.root.findAllByType('Bouncy').filter((node) => /^Turn sound/.test(node.props.accessibilityLabel ?? '')).length, 0);
    assert.equal(tree.root.findAllByType('SongSound').length, 1);
  } finally { await unmount(tree); }
});

test('a video without a song keeps its own sound button (a button, 44 for a finger)', async () => {
  const screen = loadCard();
  const tree = await renderCard(screen, post({ media_type: 'video', poster_path: 'maya/posts/p1.poster.jpg' }), { videoUrl: 'https://x/p.mp4', active: true });
  try {
    const sound = () => tree.root.findAllByType('Bouncy').find((node) => /^Turn sound/.test(node.props.accessibilityLabel ?? ''));
    assert.equal(sound().props.accessibilityRole, 'button');
    assert.ok(34 + 2 * sound().props.hitSlop >= 44);
    await act(async () => sound().props.onPress());
    assert.equal(tree.root.findByType('VideoClip').props.muted, false);
  } finally { await unmount(tree); }
});

test('several photos and videos with a song: the videos stay silent', async () => {
  const screen = loadCard();
  const more = [{ media_path: 'maya/posts/p1-2.mp4', media_type: 'video', poster_path: 'maya/posts/p1-2.poster.jpg', overlay_path: null }];
  const tree = await renderCard(screen, post({ ...SONG, more }), { active: true, songOn: true });
  try {
    assert.equal(tree.root.findByType('PostCarousel').props.quiet, true);
  } finally { await unmount(tree); }
  const none = await renderCard(screen, post({ more }), { active: true });
  try {
    assert.equal(none.root.findByType('PostCarousel').props.quiet, false);
  } finally { await unmount(none); }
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

// 🚀 Boosts (gold coins): a post someone paid coins for shows a small, quiet "Sponsored" tag by the poster's name.
test('a sponsored post shows a small "Sponsored" tag; any other post shows none', async () => {
  const screen = loadCard();
  const tree = await renderCard(screen, post(), { sponsored: true });
  try {
    const tag = tree.root.findAllByType('Text').find((node) => textOf(node) === 'Sponsored');
    assert.ok(tag, 'the tag is there');
    assert.ok(flat(tag.props.style).fontSize <= 11, 'small');
  } finally { await unmount(tree); }
  const plain = await renderCard(screen, post());
  try {
    assert.ok(!words(plain).includes('Sponsored'));
  } finally { await unmount(plain); }
});
