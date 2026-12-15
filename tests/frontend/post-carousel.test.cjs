// 📸📸 Swiping through a post with several photos and videos (src/components/PostCarousel.tsx), and the places
// that show it: the feed card, the profile grid and the full-screen post.
const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, loadPure, act, textOf, unmount, host, readSource } = require('./harness.cjs');

const ME = 'alice';
const POST = {
  id: 'p1', user_id: 'bob',
  media_path: 'bob/posts/a.jpg', media_type: 'photo', poster_path: null, overlay_path: null,
  more: [
    { media_path: 'bob/posts/b.mp4', media_type: 'video', poster_path: 'bob/posts/b.jpg', overlay_path: null },
    { media_path: 'bob/posts/c.jpg', media_type: 'photo', poster_path: null, overlay_path: null },
    { media_path: 'bob/posts/d.mp4', media_type: 'video', poster_path: 'bob/posts/d.jpg', overlay_path: 'bob/posts/d.png' },
  ],
};
const link = (path) => `https://files.test/${path}`;
const flat = (style) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));

async function carousel(props = {}, post = POST) {
  const asked = [];
  const scrolled = [];
  const screen = loadScreen('src/components/PostCarousel.tsx', {
    'expo-image': { Image: host('Image') },
    '@/components/Bouncy': { Bouncy: host('Bouncy') },
    '@/components/ZoomableImage': { ZoomableImage: host('ZoomableImage') },
    '@/lib/media': { useMediaUrls: (paths) => { asked.push([...paths]); return Object.fromEntries(paths.map((path) => [path, link(path)])); } },
    '@/theme': { colors: { black: '#000', white: '#fff', card: '#1E1E2A' }, space: { md: 12 } },
  });
  screen.modules['react-native'].ScrollView = React.forwardRef((scrollProps, ref) => {
    React.useImperativeHandle(ref, () => ({ scrollTo: (to) => scrolled.push(to) }));
    return React.createElement('ScrollView', scrollProps, scrollProps.children);
  });
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.PostCarousel, { post, active: true, ...props })); });
  const frame = () => tree.root.findAllByType('View')[0];
  await act(async () => { frame().props.onLayout({ nativeEvent: { layout: { width: 300, height: 400 } } }); });
  const scroller = () => tree.root.findByType('ScrollView');
  const slides = () => scroller().findAllByType('Pressable');
  const swipeTo = (index) => act(async () => { scroller().props.onScroll({ nativeEvent: { contentOffset: { x: index * 300 } } }); });
  const counter = () => tree.root.findAll((node) => node.props.accessibilityRole === 'adjustable' && typeof node.type === 'string')[0];
  const videos = () => tree.root.findAllByType('VideoClip');
  const sound = () => tree.root.findAllByType('Bouncy')[0];
  const dots = () => tree.root.findAll((node) => node.type === 'View' && flat(node.props.style).width === 6);
  return { tree, asked, scrolled, frame, scroller, slides, swipeTo, counter, videos, sound, dots };
}

test('one page each, as wide as the frame; the corner says 1/4 and the first dot is lit', async () => {
  const { tree, slides, counter, dots, scroller, frame, asked } = await carousel({ shape: 0.75 });
  try {
    assert.equal(slides().length, 4);
    for (const slide of slides()) assert.deepEqual(flat(slide.props.style), { width: 300, height: 400 });
    assert.equal(scroller().props.horizontal, true);
    assert.equal(scroller().props.pagingEnabled, true);
    assert.equal(flat(frame().props.style).aspectRatio, 0.75);
    assert.equal(textOf(counter().findByType('Text')), '1/4');
    assert.equal(counter().props.accessibilityLabel, 'Photo 1 of 4');
    assert.deepEqual(dots().map((dot) => flat(dot.props.style).backgroundColor === '#fff'), [true, false, false, false]);
    // Every file's link is asked for through the normal (private) way.
    assert.deepEqual(asked.at(-1), ['bob/posts/a.jpg', 'bob/posts/b.jpg', 'bob/posts/b.mp4', 'bob/posts/c.jpg', 'bob/posts/d.jpg', 'bob/posts/d.mp4', 'bob/posts/d.png']);
  } finally { await unmount(tree); }
});

test('only the one you are on and its neighbours are drawn, and only the video on screen plays', async () => {
  const { tree, slides, swipeTo, videos, counter, dots, sound } = await carousel();
  try {
    // On the first photo: the video next door is drawn but waits; the far ones are empty.
    assert.equal(slides()[0].findAllByType('Image').length, 1);
    assert.deepEqual(videos().map((clip) => [clip.props.uri, clip.props.playing]), [[link('bob/posts/b.mp4'), false]]);
    assert.equal(slides()[2].children.length, 0);
    assert.equal(slides()[3].children.length, 0);
    assert.equal(sound(), undefined, 'no speaker on a photo');

    await swipeTo(1);
    assert.equal(textOf(counter().findByType('Text')), '2/4');
    assert.equal(counter().props.accessibilityLabel, 'Video 2 of 4');
    assert.deepEqual(dots().map((dot) => flat(dot.props.style).backgroundColor === '#fff'), [false, true, false, false]);
    const [clip] = videos();
    assert.deepEqual([clip.props.playing, clip.props.muted, clip.props.posterUri, clip.props.keepAs, clip.props.fetchOnlyWhilePlaying, clip.props.contentFit],
      [true, true, link('bob/posts/b.jpg'), 'bob/posts/b.mp4', true, 'contain']);
    // The speaker turns the sound on and off.
    assert.equal(sound().props.accessibilityLabel, 'Turn sound on');
    await act(async () => { sound().props.onPress(); });
    assert.equal(videos()[0].props.muted, false);
    assert.equal(sound().props.accessibilityLabel, 'Turn sound off');

    // The last one: a video with words on it fills the frame, with its sticker layer.
    await swipeTo(3);
    const last = videos().find((item) => item.props.uri === link('bob/posts/d.mp4'));
    assert.deepEqual([last.props.playing, last.props.contentFit, last.props.overlayUri], [true, 'cover', link('bob/posts/d.png')]);
    assert.equal(videos().some((item) => item.props.uri === link('bob/posts/b.mp4')), false, 'two pages away: not drawn');
  } finally { await unmount(tree); }
});

test('off screen (not active) nothing plays; a tap and a long press are passed on', async () => {
  const taps = [];
  const { tree, slides, swipeTo, videos } = await carousel({ active: false, onPress: () => taps.push('tap'), onLongPress: () => taps.push('hold') });
  try {
    await swipeTo(1);
    assert.deepEqual(videos().map((clip) => clip.props.playing), [false]);
    slides()[1].props.onPress();
    slides()[1].props.onLongPress();
    assert.deepEqual(taps, ['tap', 'hold']);
  } finally { await unmount(tree); }
});

test('in the feed: the first photo fills the frame and reports its shape; a later photo is shown whole on a blurred copy', async () => {
  const shapes = [];
  const { tree, slides, swipeTo } = await carousel({ onFirstShape: (shape) => shapes.push(shape) });
  try {
    const [first] = slides()[0].findAllByType('Image');
    assert.equal(first.props.contentFit, 'cover');
    first.props.onLoad({ source: { width: 800, height: 1000 } });
    assert.deepEqual(shapes, [0.8]);
    await swipeTo(2);
    const [backdrop, whole] = slides()[2].findAllByType('Image');
    assert.deepEqual([backdrop.props.contentFit, backdrop.props.blurRadius > 0], ['cover', true]);
    assert.deepEqual([whole.props.contentFit, whole.props.source.uri], ['contain', link('bob/posts/c.jpg')]);
    whole.props.onLoad({ source: { width: 100, height: 300 } });
    assert.deepEqual(shapes, [0.8], 'only the first one sets the frame');
  } finally { await unmount(tree); }
});

test('full screen: it fills its space, photos zoom (and swiping waits while zoomed), a double tap is passed on', async () => {
  let liked = 0;
  const taps = [];
  const { tree, slides, scroller, frame, swipeTo } = await carousel({ fill: true, onDoubleTap: () => { liked++; }, onPress: () => taps.push('tap') });
  try {
    assert.equal(flat(frame().props.style).aspectRatio, undefined);
    // A photo counts its own taps (so a double tap isn't counted twice); a video's taps are passed on.
    assert.equal(slides()[0].props.onPress, undefined);
    slides()[1].props.onPress();
    assert.deepEqual(taps, ['tap']);
    const zoom = slides()[0].findByType('ZoomableImage');
    assert.equal(zoom.props.uri, link('bob/posts/a.jpg'));
    zoom.props.onDoubleTap();
    assert.equal(liked, 1);
    assert.equal(scroller().props.scrollEnabled, true);
    await act(async () => { zoom.props.onZoomChange(true); });
    assert.equal(scroller().props.scrollEnabled, false);
    await act(async () => { slides()[0].findByType('ZoomableImage').props.onZoomChange(false); });
    assert.equal(scroller().props.scrollEnabled, true);
    // No blurred backdrop on the black full-screen view.
    await swipeTo(2);
    assert.equal(slides()[2].findAllByType('Image').length, 0);
    assert.equal(slides()[2].findAllByType('ZoomableImage').length, 1);
  } finally { await unmount(tree); }
});

test('a screen reader moves through them from the "Photo 1 of 4" handle, and never past either end', async () => {
  const { tree, counter, scrolled } = await carousel();
  try {
    assert.deepEqual([...counter().props.accessibilityActions.map((action) => action.name)], ['increment', 'decrement']);
    const act_ = (name) => act(async () => { counter().props.onAccessibilityAction({ nativeEvent: { actionName: name } }); });
    await act_('decrement');
    assert.equal(counter().props.accessibilityLabel, 'Photo 1 of 4');
    await act_('increment');
    assert.equal(counter().props.accessibilityLabel, 'Video 2 of 4');
    for (let i = 0; i < 5; i++) await act_('increment');
    assert.equal(counter().props.accessibilityLabel, 'Video 4 of 4');
    assert.deepEqual({ ...scrolled.at(-1) }, { x: 900, animated: true });
    // Big text can't blow the little "2/5" up.
    assert.ok(counter().findByType('Text').props.maxFontSizeMultiplier <= 1.3);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// The pure helpers (src/lib/postItems.ts, src/lib/newPost.ts)
// ---------------------------------------------------------------------------
const items = loadPure('src/lib/postItems.ts');
const drafts = loadPure('src/lib/newPost.ts', { './postItems': items });
const plain = (value) => JSON.parse(JSON.stringify(value));

test('reading a post: the first one, then the list – and a broken or missing list is simply a normal post', () => {
  assert.equal(plain(items.postItems(POST)).length, 4);
  assert.deepEqual(plain(items.postItems(POST))[0], { media_path: 'bob/posts/a.jpg', media_type: 'photo', poster_path: null, overlay_path: null });
  assert.equal(items.isMultiPost(POST), true);
  assert.equal(items.postHasVideo(POST), true);
  assert.deepEqual(plain(items.moreFiles(POST)), ['bob/posts/b.mp4', 'bob/posts/b.jpg', 'bob/posts/c.jpg', 'bob/posts/d.mp4', 'bob/posts/d.jpg', 'bob/posts/d.png']);
  for (const more of [undefined, null, [], 'x', {}, [null, 7, { media_path: '' }, { media_path: 'a', media_type: 'gif' }]]) {
    const post = { ...POST, more };
    assert.equal(items.isMultiPost(post), false, JSON.stringify(more));
    assert.equal(plain(items.postItems(post)).length, 1);
    assert.equal(items.postHasVideo(post), false);
    assert.deepEqual(plain(items.moreFiles(post)), []);
  }
  // Never more than 10 in all, whatever arrives.
  const many = { ...POST, more: Array.from({ length: 30 }, (_, i) => ({ media_path: `bob/posts/${i}.jpg`, media_type: 'photo' })) };
  assert.equal(items.postItems(many).length, 10);
  assert.equal(items.placeWords(1, 5), '2/5');
  assert.equal(items.placeWords(9, 3), '3/3');
});

test('the picked photos on their way to New post: taken once, never more than 10, nothing twice, and moving', () => {
  const photo = (n) => ({ kind: 'photo', uri: `file:///${n}.jpg` });
  drafts.startNewPost(Array.from({ length: 14 }, (_, i) => photo(i)));
  assert.equal(drafts.takeNewPost().length, 10);
  assert.equal(drafts.takeNewPost().length, 0, 'an old pick never shows up again');
  const added = drafts.addToPost([photo(1), photo(2)], [photo(2), photo(3), photo(3), photo(4)]);
  assert.deepEqual(plain(added), { items: [photo(1), photo(2), photo(3), photo(4)], leftOut: 0 });
  const full = drafts.addToPost(Array.from({ length: 9 }, (_, i) => photo(i)), [photo(20), photo(21), photo(22)]);
  assert.deepEqual([full.items.length, full.leftOut], [10, 2]);
  assert.deepEqual(plain(drafts.movePostItem([1, 2, 3], 0, 1)), [2, 1, 3]);
  assert.deepEqual(plain(drafts.movePostItem([1, 2, 3], 2, -1)), [1, 3, 2]);
  assert.deepEqual(plain(drafts.movePostItem([1, 2, 3], 0, -1)), [1, 2, 3]);
  assert.deepEqual(plain(drafts.movePostItem([1, 2, 3], 2, 1)), [1, 2, 3]);
});

// ---------------------------------------------------------------------------
// Where a post with several shows up
// ---------------------------------------------------------------------------
test('the feed card, the profile grid and the full-screen post each know a post with several', () => {
  const card = readSource('src/components/FeedCard.tsx');
  assert.match(card, /const multi = !locked && isMultiPost\(post\)/, 'never for a locked drop');
  assert.match(card, /\) : multi \? \(\s*<PostCarousel/);
  assert.match(card, /onPress=\{tapPhoto\}/, 'double tap still likes');
  const grid = readSource('src/components/PostGrid.tsx');
  assert.match(grid, /isMultiPost\(item\) && !locked \? \(\s*<View style=\{styles\.multiBadge\}/);
  const viewer = readSource('src/app/(app)/post/[id].tsx');
  assert.match(viewer, /\) : isMultiPost\(post\) \? \(/);
  assert.match(viewer, /<PostCarousel post=\{post\} fill active quiet=\{videoQuiet\} onPress=\{tapVideo\} onDoubleTap=\{doubleTapLike\} \/>/);
  // In the full-screen post the "locked drop" branch comes first, so a locked drop never shows its files.
  assert.ok(viewer.indexOf(') : locked ? (') < viewer.indexOf(') : isMultiPost(post) ? ('));
  const home = readSource('src/components/home/HomePage.tsx');
  assert.match(home, /postHasVideo\(entry\.item as DiscoverPost \| undefined\)/, 'a post with a video inside can be "the video on screen"');
});

test('"Add stickers & text" on one photo: the finished photo is handed back once and swapped in by its file', () => {
  const photo = (n) => ({ kind: 'photo', uri: `file:///${n}.jpg` });
  assert.equal(drafts.takeEditedPostItem(), null);
  drafts.giveEditedPostItem('file:///2.jpg', photo('2-edited'));
  const change = drafts.takeEditedPostItem();
  assert.equal(drafts.takeEditedPostItem(), null, 'handed back only once');
  // Moved meanwhile: still the right one.
  assert.deepEqual(plain(drafts.swapPostItem([photo(3), photo(2), photo(1)], change)), [photo(3), photo('2-edited'), photo(1)]);
  // Removed meanwhile: nothing changes.
  assert.deepEqual(plain(drafts.swapPostItem([photo(1)], change)), [photo(1)]);
});
