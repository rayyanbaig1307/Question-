// 🎵 A song on a post (the owner, 7 Dec 2026): the "Add a song" row when making a post, the song search in its
// "for this post" way, and the song on a post (src/components/FeedSong.tsx, on Home and on the opened post) – which plays by itself,
// stops when you leave, and stays quiet when the phone is on silent. The older strip and pill
// (src/components/PostSong.tsx) are tested too; they aren't shown anywhere now.
const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, loadPure, act, textOf, unmount, host, readSource, button, songsOn } = require('./harness.cjs');

const plain = (value) => JSON.parse(JSON.stringify(value));
const SONG = {
  id: 42,
  title: 'Dancing Queen',
  artist: 'ABBA',
  artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/a/300x300bb.jpg',
  previewUrl: 'https://audio-ssl.itunes.apple.com/itunes-assets/preview.m4a',
  linkUrl: 'https://music.apple.com/us/album/dancing-queen/1?i=2',
};
const OTHER = { ...SONG, id: 43, title: 'Waterloo', previewUrl: 'https://audio-ssl.itunes.apple.com/itunes-assets/waterloo.m4a' };

// A stand-in for the phone's sound: one player, and a list of everything that was asked of it.
function fakeSound() {
  const log = [];
  const listeners = new Set();
  const tell = () => listeners.forEach((listener) => listener());
  const player = {
    loop: false,
    playing: false,
    play() { player.playing = true; log.push('play'); tell(); },
    pause() { player.playing = false; log.push('pause'); tell(); },
    replace(source) { log.push(`load ${source.uri}`); },
  };
  const subscribe = (listener) => { listeners.add(listener); return () => listeners.delete(listener); };
  const Audio = {
    useAudioPlayer: () => player,
    useAudioPlayerStatus: () => ({ playing: React.useSyncExternalStore(subscribe, () => player.playing) }),
    setAudioModeAsync: async (mode) => { log.push(mode.playsInSilentMode ? 'out loud' : 'quiet on silent'); },
  };
  return { Audio, player, log };
}

async function strip(props = {}, { sound = fakeSound() } = {}) {
  const opened = [];
  const others = [];
  const screen = loadScreen('src/components/PostSong.tsx', {
    'expo-image': { Image: host('Image') },
    '@/components/Bouncy': { Bouncy: host('Bouncy') },
    '@/components/SongCard': { onlyThisPlays: (player) => others.push(player) },
    '@/lib/voice': { Audio: sound ? sound.Audio : null },
    '@/theme': {
      colors: { white: '#fff', pink: '#FF4F9A', card: '#1E1E2A', surface: '#15151E', text: '#111', overlayStrong: 'rgba(0,0,0,0.7)' },
      font: { small: { fontSize: 13 } }, radius: { md: 16, pill: 999 }, space: { sm: 8, md: 12 },
    },
  });
  screen.modules['react-native'].Linking = { openURL: async (url) => { opened.push(url); } };
  const Component = screen.exports.PostSong;
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(Component, { song: SONG, ...props })); });
  const redraw = (next) => act(async () => { tree.update(React.createElement(Component, { song: SONG, ...props, ...next })); });
  const playButton = () => tree.root.findAllByType('Bouncy')[0];
  const link = () => tree.root.findAll((node) => node.type === 'Pressable' && node.props.accessibilityRole === 'link')[0];
  return { tree, screen, sound, opened, others, redraw, playButton, link };
}

test('the strip shows the song\'s name and artist, and tapping them opens the full song on Apple Music', async () => {
  const { tree, link, opened } = await strip();
  try {
    const words = tree.root.findAllByType('Text').map(textOf).join(' | ');
    assert.match(words, /🎵 Dancing Queen/);
    assert.match(words, /ABBA · Full song ↗/);
    assert.equal(link().props.accessibilityLabel, 'Song: Dancing Queen by ABBA');
    assert.equal(link().props.accessibilityHint, 'Opens the full song on Apple Music');
    await act(async () => { link().props.onPress(); });
    assert.deepEqual(opened, [SONG.linkUrl]);
  } finally { await unmount(tree); }
});

test('an app build without sound still shows the song, just without the play button', async () => {
  const { tree, playButton, link } = await strip({ autoPlay: true }, { sound: null });
  try {
    assert.equal(playButton(), undefined);
    assert.ok(link());
  } finally { await unmount(tree); }
});

test('opened post: the song starts by itself, quiet when the phone is on silent, and goes round again', async () => {
  const toggles = [];
  const { tree, sound, others, playButton } = await strip({ autoPlay: true, active: true, onToggle: (on) => toggles.push(on) });
  try {
    assert.deepEqual(sound.log, ['quiet on silent', `load ${SONG.previewUrl}`, 'play']);
    assert.equal(sound.player.loop, true);
    assert.equal(others.length, 1, 'any other song that was playing is stopped first');
    assert.deepEqual(toggles, [true]);
    assert.equal(playButton().props.accessibilityLabel, 'Pause the song');
  } finally { await unmount(tree); }
});

test('opened post: leaving the screen stops the song; coming back starts it again (without loading it twice)', async () => {
  const { tree, sound, redraw } = await strip({ autoPlay: true, active: true });
  try {
    await redraw({ active: false });
    assert.equal(sound.player.playing, false);
    assert.equal(sound.log.at(-1), 'pause');
    await redraw({ active: true });
    assert.equal(sound.player.playing, true);
    assert.equal(sound.log.filter((entry) => entry.startsWith('load')).length, 1);
  } finally { await unmount(tree); }
});

test('opened post: closing the screen stops the song', async () => {
  const { tree, sound } = await strip({ autoPlay: true, active: true });
  await unmount(tree);
  assert.equal(sound.player.playing, false);
  assert.equal(sound.log.at(-1), 'pause');
});

test('a post that is not on screen does not start its song', async () => {
  const { tree, sound } = await strip({ autoPlay: true, active: false });
  try {
    assert.deepEqual(sound.log, []);
  } finally { await unmount(tree); }
});

test('⏸ stops it and ▶ plays it again – a tap you make yourself plays out loud', async () => {
  const toggles = [];
  const { tree, sound, playButton } = await strip({ autoPlay: true, active: true, onToggle: (on) => toggles.push(on) });
  try {
    await act(async () => { playButton().props.onPress(); });
    assert.equal(sound.player.playing, false);
    assert.equal(playButton().props.accessibilityLabel, 'Play the song (a 30-second preview)');
    await act(async () => { playButton().props.onPress(); });
    assert.equal(sound.player.playing, true);
    assert.equal(sound.log.at(-2), 'out loud');
    assert.deepEqual(toggles, [true, false, true]);
  } finally { await unmount(tree); }
});

// On Home the song is the small pill on the picture (`chip`, new look 7 Dec 2026). It plays the same way the
// strip's ▶ did there.
test('Home: the song never starts by itself; a tap on the pill plays it, and it stops when the post scrolls away', async () => {
  const { tree, sound, playButton, redraw } = await strip({ chip: true, active: true });
  try {
    assert.deepEqual(sound.log, [], 'nothing plays on Home until you tap');
    await act(async () => { playButton().props.onPress(); });
    assert.deepEqual(sound.log, ['out loud', `load ${SONG.previewUrl}`, 'play']);
    await redraw({ active: false });
    assert.equal(sound.player.playing, false);
  } finally { await unmount(tree); }
});

test('Home: the pill is one button – "Dancing Queen · ABBA" on one line; tap to play, tap again to stop', async () => {
  const toggles = [];
  const { tree, sound, others, link, playButton } = await strip({ chip: true, active: true, onToggle: (on) => toggles.push(on) });
  try {
    const flat = (style) => [style].flat(Infinity).reduce((all, part) => ({ ...all, ...(part || {}) }), {});
    // One thing to tap: no cover picture, no Apple Music link, no second button.
    assert.equal(tree.root.findAllByType('Bouncy').length, 1);
    assert.equal(tree.root.findAllByType('Image').length, 0);
    assert.equal(link(), undefined);
    assert.deepEqual(tree.root.findAllByType('Text').map(textOf), ['Dancing Queen · ABBA']);
    const words = tree.root.findByType('Text');
    // A long name is cut with "…" instead of pushing the pill off the picture; big text grows it only a little.
    assert.equal(words.props.numberOfLines, 1);
    assert.equal(flat(words.props.style).flexShrink, 1);
    assert.ok(words.props.maxFontSizeMultiplier <= 1.3);
    assert.equal(flat(playButton().props.style).maxWidth, '100%');
    // White words on the dark see-through color from the theme: readable on any photo, in every theme.
    assert.equal(flat(playButton().props.style).backgroundColor, 'rgba(0,0,0,0.7)');
    assert.equal(flat(words.props.style).color, '#fff');
    // 32 high plus 6 above and below = 44 for a finger.
    assert.ok(flat(playButton().props.style).minHeight + playButton().props.hitSlop.top + playButton().props.hitSlop.bottom >= 44);
    // For a screen reader: a button that says what a tap does, and which song.
    assert.equal(playButton().props.accessibilityRole, 'button');
    assert.equal(playButton().props.accessibilityLabel, 'Play song: Dancing Queen by ABBA');
    assert.equal(playButton().props.accessibilityHint, 'Plays a 30-second preview');
    assert.equal(tree.root.findByType('Ionicons').props.name, 'musical-notes');

    await act(async () => { playButton().props.onPress(); });
    assert.equal(sound.player.playing, true);
    assert.equal(others.length, 1, 'any other song that was playing is stopped first');
    assert.equal(playButton().props.accessibilityLabel, 'Pause song: Dancing Queen by ABBA');
    assert.equal(playButton().props.accessibilityHint, undefined);
    assert.equal(tree.root.findByType('Ionicons').props.name, 'pause');

    await act(async () => { playButton().props.onPress(); });
    assert.equal(sound.player.playing, false);
    assert.equal(playButton().props.accessibilityLabel, 'Play song: Dancing Queen by ABBA');
    assert.deepEqual(toggles, [true, false]);
  } finally { await unmount(tree); }
});

test('Home: closing Home (or the card going away) stops the pill\'s song', async () => {
  const { tree, sound, playButton } = await strip({ chip: true, active: true });
  await act(async () => { playButton().props.onPress(); });
  assert.equal(sound.player.playing, true);
  await unmount(tree);
  assert.equal(sound.player.playing, false);
});

test('Home, an app build without sound: the pill shows the song as plain words – nothing to tap', async () => {
  const { tree, playButton } = await strip({ chip: true, active: true }, { sound: null });
  try {
    assert.equal(playButton(), undefined);
    assert.deepEqual(tree.root.findAllByType('Text').map(textOf), ['Dancing Queen · ABBA']);
    const pill = tree.root.findByType('View');
    assert.equal(pill.props.accessible, true);
    assert.equal(pill.props.accessibilityRole, 'text');
    assert.equal(pill.props.accessibilityLabel, 'Song: Dancing Queen by ABBA');
    assert.equal(tree.root.findByType('Ionicons').props.name, 'musical-notes');
  } finally { await unmount(tree); }
});

test('Home: a song tapped on a post that is mostly off the screen stops by itself after a moment', async () => {
  const toggles = [];
  const { tree, sound, playButton, screen } = await strip({ chip: true, active: false, onToggle: (on) => toggles.push(on) });
  try {
    await act(async () => { playButton().props.onPress(); });
    assert.equal(sound.player.playing, true);
    assert.equal(screen.calls.timers.length, 1);
    await act(async () => { screen.calls.timers[0](); });
    assert.equal(sound.player.playing, false);
    // The card hears that it stopped.
    assert.deepEqual(toggles, [true, false]);
  } finally { await unmount(tree); }
});

// The card needs to know when the song stops even without a tap: a post with several videos keeps them silent
// only while its song really plays (FeedCard → PostCarousel `quiet`).
test('Home: the card is told when the pill\'s song stops without a tap – scrolled away, or another song started', async () => {
  const toggles = [];
  const { tree, sound, playButton, redraw } = await strip({ chip: true, active: true, onToggle: (on) => toggles.push(on) });
  try {
    await act(async () => { playButton().props.onPress(); });
    assert.deepEqual(toggles, [true], 'told once – not again when the player says it has started');
    // The post scrolls away: the song stops, and the card hears it.
    await redraw({ active: false });
    assert.equal(sound.player.playing, false);
    assert.deepEqual(toggles, [true, false]);
    // Back on screen, nothing is said until you tap.
    await redraw({ active: true });
    assert.deepEqual(toggles, [true, false]);
    await act(async () => { playButton().props.onPress(); });
    // Another song starts somewhere else and stops this one (SongCard's onlyThisPlays pauses it).
    await act(async () => { sound.player.pause(); });
    assert.deepEqual(toggles, [true, false, true, false]);
    assert.equal(playButton().props.accessibilityLabel, 'Play song: Dancing Queen by ABBA');
  } finally { await unmount(tree); }
});

test('Home: a tapped song that never got going counts as stopped once the post scrolls away', async () => {
  const toggles = [];
  const sound = fakeSound();
  // The phone never starts it (no signal, say).
  sound.player.play = () => { sound.log.push('play'); };
  const { tree, playButton, redraw } = await strip({ chip: true, active: true, onToggle: (on) => toggles.push(on) }, { sound });
  try {
    await act(async () => { playButton().props.onPress(); });
    assert.deepEqual(toggles, [true]);
    await redraw({ active: false });
    assert.deepEqual(toggles, [true, false]);
  } finally { await unmount(tree); }
});

test('opened post: leaving the screen is not reported as ⏸ (the strip only tells about taps and starting by itself)', async () => {
  const toggles = [];
  const { tree, sound, redraw } = await strip({ autoPlay: true, active: true, onToggle: (on) => toggles.push(on) });
  try {
    await redraw({ active: false });
    assert.equal(sound.player.playing, false);
    assert.deepEqual(toggles, [true], 'post/[id].tsx keeps its video quiet as before');
  } finally { await unmount(tree); }
});

test('a different song on the same strip is loaded fresh', async () => {
  const { tree, sound, redraw } = await strip({ autoPlay: true, active: true });
  try {
    await redraw({ song: OTHER });
    assert.deepEqual(sound.log.filter((entry) => entry.startsWith('load')), [`load ${SONG.previewUrl}`, `load ${OTHER.previewUrl}`]);
    assert.equal(sound.player.playing, true);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// "Add a song" on the screens where you make a post (src/components/AddSong.tsx)
// ---------------------------------------------------------------------------
async function addSong() {
  const routes = [];
  const screen = loadScreen('src/components/AddSong.tsx', {
    'expo-image': { Image: host('Image') },
    'expo-router': { useFocusEffect: () => {}, router: { push: (to) => routes.push(to) } },
    '@/theme': { colors: { pink: '#FF4F9A', textFaint: '#777', card: '#1E1E2A', surface: '#15151E' }, font: { body: {}, small: {} }, radius: { sm: 8, md: 16 }, space: { sm: 8, md: 12 } },
  });
  const store = screen.modules['@/lib/postSong'];
  store.setPostSong(null);
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.AddSong)); });
  const rows = () => tree.root.findAllByType('Pressable');
  return { tree, store, routes, rows };
}

test('"Add a song" is optional and opens the song search for this post', async () => {
  const { tree, rows, routes } = await addSong();
  try {
    assert.equal(rows().length, 1);
    assert.equal(rows()[0].props.accessibilityLabel, 'Add a song');
    assert.match(tree.root.findAllByType('Text').map(textOf).join(' | '), /Add a song \| Optional/);
    await act(async () => { rows()[0].props.onPress(); });
    assert.deepEqual(plain(routes), [{ pathname: '/song', params: { for: 'post' } }]);
  } finally { await unmount(tree); }
});

test('once a song is picked the row shows it; tap it to change it, ✕ takes it off', async () => {
  const { tree, rows, routes, store } = await addSong();
  try {
    await act(async () => { store.setPostSong(SONG); });
    assert.match(tree.root.findAllByType('Text').map(textOf).join(' | '), /🎵 Dancing Queen \| ABBA/);
    assert.equal(rows()[0].props.accessibilityLabel, 'Song: Dancing Queen by ABBA');
    await act(async () => { rows()[0].props.onPress(); });
    assert.equal(routes.length, 1);
    const remove = rows().find((row) => row.props.accessibilityLabel === 'Remove the song');
    await act(async () => { remove.props.onPress(); });
    assert.equal(store.getPostSong(), null);
    assert.equal(rows()[0].props.accessibilityLabel, 'Add a song');
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// The song search (src/app/(app)/song.tsx), opened for a post
// ---------------------------------------------------------------------------
async function picker(params) {
  const calls = { saved: [], routes: [], toasts: [] };
  const screen = loadScreen('src/app/(app)/song.tsx', {
    'expo-router': { useFocusEffect: () => {}, router: { back: () => calls.routes.push('back') }, useLocalSearchParams: () => params },
    '@/components/Overlays': { useOverlays: () => ({ showToast: (text) => calls.toasts.push(text) }) },
    '@/components/SongCard': { SongCard: host('SongCard') },
    '@/lib/profiles': { updateMyProfile: async (userId, fields) => { calls.saved.push(plain(fields)); return { id: userId, ...fields }; } },
    '@/lib/auth': { useMe: () => ({ userId: 'alice', profile: { id: 'alice' }, setProfile: () => {} }) },
    // The real song helpers, with a search that answers straight away (no internet here).
    '@/lib/songs': { ...loadPure('src/lib/songs.ts', {}, songsOn), searchSongs: async () => [SONG, OTHER] },
    '@/theme': { colors: {}, font: {}, radius: {}, space: {}, keyboardAppearance: 'dark' },
  });
  return { screen, calls };
}

test('song search for a post: Pick remembers the song for this post only – the profile is not touched', async () => {
  const { screen, calls } = await picker({ for: 'post' });
  screen.modules['@/lib/postSong'].setPostSong(null);
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.default)); });
  try {
    assert.equal(tree.root.findByType('ScreenHeader').props.title, 'Song for your post 🎵');
    await act(async () => { tree.root.findByType('TextInput').props.onChangeText('abba'); });
    await act(async () => { await screen.calls.timers.at(-1)(); });
    const cards = tree.root.findAllByType('SongCard');
    assert.equal(cards.length, 2);
    await act(async () => { cards[1].props.right.props.onPress(); });
    assert.equal(plain(screen.modules['@/lib/postSong'].getPostSong()).title, 'Waterloo');
    assert.deepEqual(calls.saved, [], 'nothing is saved on the profile');
    assert.deepEqual(calls.routes, ['back']);
    assert.deepEqual(calls.toasts, []);
  } finally { await unmount(tree); }
});

test('song search for a post: the picked song shows on top as "On this post", and Remove takes it off', async () => {
  const { screen, calls } = await picker({ for: 'post' });
  screen.modules['@/lib/postSong'].setPostSong(SONG);
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.default)); });
  try {
    assert.ok(tree.root.findAllByType('Text').some((node) => textOf(node) === 'On this post'));
    await act(async () => { button(tree, 'Remove song').props.onPress(); });
    assert.equal(screen.modules['@/lib/postSong'].getPostSong(), null);
    assert.deepEqual(calls.saved, []);
  } finally { await unmount(tree); }
});

test('song search the usual way (no "for"): still the profile song – saved on the profile, the post song untouched', async () => {
  const { screen, calls } = await picker({});
  screen.modules['@/lib/postSong'].setPostSong(null);
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.default)); });
  try {
    assert.equal(tree.root.findByType('ScreenHeader').props.title, 'Profile song 🎵');
    await act(async () => { tree.root.findByType('TextInput').props.onChangeText('abba'); });
    await act(async () => { await screen.calls.timers.at(-1)(); });
    await act(async () => { await tree.root.findAllByType('SongCard')[0].props.right.props.onPress(); });
    assert.equal(calls.saved.length, 1);
    assert.equal(calls.saved[0].song_title, 'Dancing Queen');
    assert.equal(screen.modules['@/lib/postSong'].getPostSong(), null);
  } finally { await unmount(tree); }
});

test('picking several photos on the home camera starts a fresh post, without a song left over', () => {
  const camera = readSource('src/components/home/CameraPage.tsx');
  assert.match(camera, /setPostSong\(null\);\s*startNewPost\(ready\);/);
});

// ---------------------------------------------------------------------------
// Where the song is shown
// ---------------------------------------------------------------------------
// 🎵 Home (the owner, 7 Dec: "I want the sound to play like how it does on Instagram"): the song sits under the
// name, plays by itself while the post is on screen, and a speaker on the photo turns it off and on.
async function feedSong({ active = true, focused = true } = {}) {
  const sound = fakeSound();
  const opened = [];
  const others = [];
  const focus = { now: focused };
  const store = loadPure('src/lib/feedSound.ts', { react: React });
  const screen = loadScreen('src/components/FeedSong.tsx', {
    'expo-router': { useFocusEffect: () => {}, useIsFocused: () => focus.now },
    '@/components/Bouncy': { Bouncy: host('Bouncy') },
    '@/components/PostSong': loadScreen('src/components/PostSong.tsx', {
      'expo-image': { Image: host('Image') },
      '@/components/Bouncy': { Bouncy: host('Bouncy') },
      '@/components/SongCard': { onlyThisPlays: (player) => others.push(player) },
      '@/lib/voice': { Audio: sound.Audio },
      '@/theme': { colors: {}, font: { small: {} }, radius: {}, space: {} },
    }).exports,
    '@/lib/feedSound': store,
    '@/lib/voice': { Audio: sound.Audio },
    '@/theme': { colors: { white: '#fff', text: '#111' }, font: { small: { fontSize: 13 } }, space: { xs: 4, md: 12 } },
  });
  screen.modules['react-native'].Linking = { openURL: async (url) => { opened.push(url); } };
  const { SongSound, SongLine } = screen.exports;
  let tree;
  const draw = (props) => React.createElement(React.Fragment, null,
    React.createElement(SongLine, { song: SONG }),
    React.createElement(SongSound, { url: SONG.previewUrl, active, ...props }));
  await act(async () => { tree = renderer.create(draw({})); });
  const redraw = (next) => act(async () => { tree.update(draw(next)); });
  const speaker = () => tree.root.findAllByType('Bouncy')[0];
  const link = () => tree.root.findAll((node) => node.type === 'Pressable' && node.props.accessibilityRole === 'link')[0];
  return { tree, sound, opened, focus, store, redraw, speaker, link };
}

test('Home: the song line shows "Song · Artist" and opens the full song on Apple Music', async () => {
  const { tree, link, opened } = await feedSong();
  try {
    assert.match(tree.root.findAllByType('Text').map(textOf).join(' | '), /Dancing Queen · ABBA/);
    assert.equal(link().props.accessibilityLabel, 'Song: Dancing Queen by ABBA');
    await act(async () => { link().props.onPress(); });
    assert.deepEqual(opened, [SONG.linkUrl]);
  } finally { await unmount(tree); }
});

test('Home: the song plays by itself while the post is on screen (quiet on silent, round again) and stops when it scrolls away', async () => {
  const { tree, sound, redraw } = await feedSong();
  try {
    assert.deepEqual(sound.log, ['quiet on silent', `load ${SONG.previewUrl}`, 'play']);
    assert.equal(sound.player.loop, true);
    await redraw({ active: false });
    assert.equal(sound.player.playing, false);
    await redraw({ active: true });
    assert.equal(sound.player.playing, true);
    assert.equal(sound.log.filter((entry) => entry.startsWith('load')).length, 1, 'not loaded twice');
  } finally { await unmount(tree); }
});

test('Home: a post that is not the one on screen, or with another screen open on top, stays silent', async () => {
  const away = await feedSong({ active: false });
  try { assert.deepEqual(away.sound.log, []); } finally { await unmount(away.tree); }
  const covered = await feedSong({ focused: false });
  try { assert.deepEqual(covered.sound.log, []); } finally { await unmount(covered.tree); }
});

test('Home: the speaker turns the song off and on again – and a tap you make yourself plays out loud', async () => {
  const { tree, sound, speaker, store } = await feedSong();
  try {
    assert.equal(speaker().props.accessibilityLabel, 'Turn the song off');
    await act(async () => { speaker().props.onPress(); });
    assert.equal(sound.player.playing, false);
    assert.equal(store.getFeedSound(), false, 'off for every post on Home');
    assert.equal(speaker().props.accessibilityLabel, 'Turn the song on');
    await act(async () => { speaker().props.onPress(); });
    assert.equal(sound.player.playing, true);
    assert.equal(sound.log.at(-2), 'out loud');
  } finally { await unmount(tree); }
});

test('the feed card shows the song under the name, plays it by itself, and never on a post you cannot see yet', () => {
  const card = readSource('src/components/FeedCard.tsx');
  assert.match(card, /const song = locked \? null : songOf\(post\);/);
  assert.match(card, /\{song \? <SongLine song=\{song\} \/> : null\}/);
  // In the header (before the photo), and the speaker inside the photo.
  assert.ok(card.indexOf('<SongLine') < card.indexOf('style={styles.photoWrap}'));
  assert.ok(card.indexOf('<SongSound url={song.previewUrl} active={songOn} />') > card.indexOf('style={styles.photoWrap}'));
  // The song has the sound: the post's own video is silent and has no speaker of its own.
  assert.match(card, /const songSound = !!song && !!Audio;/);
  assert.match(card, /muted=\{muted \|\| songSound\}/);
  assert.match(card, /quiet=\{songSound\}/);
  const home = readSource('src/components/home/HomePage.tsx');
  assert.match(home, /songOn=\{feedShown && songInView === item\.id\}/, "only while the Friends feed is the page on screen");
});

test('the opened post shows the song under the name too, plays it while you are on the screen, and its own video stays silent', () => {
  const viewer = readSource('src/app/(app)/post/[id].tsx');
  assert.match(viewer, /const song = post && !locked \? songOf\(post\) : null;/);
  assert.match(viewer, /\{song \? <SongLine song=\{song\} onDark \/> : null\}/);
  assert.match(viewer, /<SongSound url=\{song\.previewUrl\} active=\{focused\} \/>/);
  // No big strip at the bottom any more.
  assert.doesNotMatch(viewer, /<PostSong/);
  assert.match(viewer, /const videoQuiet = !!song && !!Audio;/);
  assert.match(viewer, /muted=\{videoQuiet\}/);
  assert.match(viewer, /<PostCarousel post=\{post\} fill active quiet=\{videoQuiet\}/);
  const carousel = readSource('src/components/PostCarousel.tsx');
  assert.match(carousel, /muted=\{muted \|\| quiet\}/);
  assert.match(carousel, /\{onVideo && !quiet \? \(/);
});
