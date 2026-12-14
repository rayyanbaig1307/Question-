// Bugs found by the QA pass of 6 Dec 2026, and their fixes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, act, textOf, loadScreen, readSource, host } = require('./harness.cjs');

async function render(Component, props = {}) {
  let tree;
  await renderer.act(async () => { tree = renderer.create(React.createElement(Component, props)); });
  return tree;
}

test('a name that starts with an emoji shows the whole emoji as its letter (not half of it)', async () => {
  const screen = loadScreen('src/components/Avatar.tsx', {
    'expo-image': { Image: host('ExpoImage') },
    'expo-linear-gradient': { LinearGradient: host('LinearGradient') },
    '@/lib/media': { avatarUrl: () => null },
    // (7 Dec 2026: the letter sits on a color picked from the name – avatarTint – not on one blend for everyone.)
    '@/theme': { colors: {}, font: {}, radius: {}, space: {}, gradients: { brand: ['#000', '#111'] }, avatarTint: () => '#7C3AED' },
  });
  for (const [name, letter] of [['🦋Mia', '🦋'], ['  sam', 'S'], ['', '?'], [null, '?'], ['👩‍👧 Jo', '👩']]) {
    const tree = await render(screen.exports.Avatar, { name, size: 40 });
    assert.equal(tree.root.findAllByType('Text').map(textOf).join(''), letter, String(name));
    await act(() => tree.unmount());
  }
});

const LEGAL_PAGES = { terms: 'Terms of Service', privacy: 'Privacy Policy', guidelines: 'Guidelines' };
const legalMocks = {
  '@/components/LegalText': { LegalText: host('LegalText') },
  '@/components/ScreenHeader': { ScreenHeader: host('ScreenHeader') },
  '@/lib/legal': { LEGAL_PAGES },
  '@/lib/legalDocs': { LEGAL_DOCS: { terms: '# Terms', privacy: '# Privacy', guidelines: '# Guidelines' } },
};

test('a legal link with a strange page name opens the Terms instead of crashing', async () => {
  for (const doc of ['constructor', '__proto__', 'toString', undefined, ['privacy', 'x']]) {
    const screen = loadScreen('src/app/legal/[doc].tsx', {
      'expo-router': { useFocusEffect: () => {}, useLocalSearchParams: () => ({ doc }) },
      ...legalMocks,
    });
    const tree = await render(screen.Component);
    assert.equal(tree.root.findByType('ScreenHeader').props.title, LEGAL_PAGES.terms, String(doc));
    assert.equal(typeof tree.root.findByType('LegalText').props.markdown, 'string');
    await act(() => tree.unmount());
  }
  const screen = loadScreen('src/app/legal/[doc].tsx', {
    'expo-router': { useFocusEffect: () => {}, useLocalSearchParams: () => ({ doc: 'privacy' }) },
    ...legalMocks,
  });
  const tree = await render(screen.Component);
  assert.equal(tree.root.findByType('ScreenHeader').props.title, LEGAL_PAGES.privacy);
  await act(() => tree.unmount());
});

test('the story viewer waits while another screen covers it, and while you report a story', () => {
  const source = readSource('src/app/(app)/stories/[user].tsx');
  // covered by a profile / the caption screen / Peekaboo+: the timer stops and "finished" closes nothing
  assert.match(source, /const focused = useIsFocused\(\);/);
  assert.match(source, /if \(!finished \|\| !focused\) return;/);
  assert.match(source, /const running = storyId !== undefined && loadedId === storyId && !paused && !viewersOpen && !reporting && focused;/);
  // reporting: this photo waits until you tap it or move on, so the report can't be lost when the story ends
  assert.match(source, /setReportingId\(story\.id\);\s+report\(\{ user: ring\.author, contentType: 'story', contentId: story\.id \}\);/);
  assert.match(source, /const reporting = reportingId !== null && reportingId === storyId;/);
  assert.match(source, /Paused while you report 🚩 Tap to carry on\./);
  // opened from a link with nothing behind it: go Home instead of leaving a black screen
  assert.match(source, /\} else \{\s+\/\/ Opened straight from a link[^\n]*\n\s+router\.replace\('\/'\);/);
});

test('people search: a late answer for older typing is dropped, and a failed search stops the spinner', () => {
  for (const file of ['src/app/(app)/add-friends.tsx', 'src/app/(app)/friends.tsx']) {
    const source = readSource(file);
    assert.match(source, /\.then\(\(people\) => current && setResults\(\{ query: trimmed, people \}\)\)/, file);
    assert.match(source, /if \(current\) setResults\(\{ query: trimmed, people: \[\] \}\);/, file);
    assert.match(source, /return \(\) => \{\s+current = false;\s+clearTimeout\(timer\);/, file);
  }
  const chat = readSource('src/components/home/ChatPage.tsx');
  assert.match(chat, /if \(!current\) return;\s+setFound\(\{ query: trimmed, people \}\);/);
  assert.match(chat, /if \(current\) setFound\(\{ query: trimmed, people: \[\] \}\);/);
});

test('your own profile is asked for again when the first try fails; "load more" keeps a like made meanwhile', () => {
  const auth = readSource('src/lib/auth.tsx');
  assert.match(auth, /const waits = \[2000, 5000, 10000, 20000\];/);
  assert.match(auth, /if \(!cancelled\) timer = setTimeout\(\(\) => load\(attempt \+ 1\), waits\[attempt\] \?\? 30000\);/);
  assert.match(auth, /cancelled = true;\s+if \(timer\) clearTimeout\(timer\);/);
  const home = readSource('src/components/home/HomePage.tsx');
  assert.match(home, /setPosts\(\(current\) => \{\s+const shown = current \?\? posts;/);
  assert.match(readSource('src/app/(app)/song.tsx'), /clearTimeout\(timer\);\s+\/\/[^\n]*\n\s+setSearching\(false\);/);
});
