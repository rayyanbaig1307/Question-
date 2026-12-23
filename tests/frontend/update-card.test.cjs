const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, act, textOf, button, readSource } = require('./harness.cjs');

// 👀 The "Peekaboo is back – update the app" card at the top of Home (src/components/home/UpdateCard.tsx).
// The icon and the name on the home screen only come with the App Store download, so people still on a Glimpse
// download (the app is called Peekaboo again since 23 Dec 2026) are asked to update – once the Peekaboo download
// is in the App Store (lib/updateNudge.ts).

const STORE = 'https://apps.apple.com/app/id6829561855';

// `old`: this phone still has an old App Store download. `resting`: "Not now" was tapped lately.
// `opens`: does the App Store open? `answers`: 'at once', or 'held' – the phone's answer to "is the card put away?"
// then waits until the test lets it go (`release`).
function card({ old = true, resting = false, opens = true, answers = 'at once' } = {}) {
  const opened = [];
  const rested = [];
  const asked = [];
  const held = [];
  // What this phone remembers: "Not now" is kept, as on a real phone.
  const memory = { resting };
  const screen = loadScreen('src/components/home/UpdateCard.tsx', {
    '@/lib/invite': { APP_STORE_LINK: STORE },
    '@/lib/updateNudge': {
      NEEDS_STORE_UPDATE: old,
      updateCardHidden: () => {
        asked.push('hidden?');
        if (answers === 'at once') return Promise.resolve(memory.resting);
        return new Promise((resolve) => held.push(resolve));
      },
      restUpdateCard: async () => { rested.push('rest'); memory.resting = true; },
      openStore: async (link) => { opened.push(link); if (!opens) throw new Error('blocked'); },
    },
  });
  // Lets every held answer go, each with `value` (what the phone remembered when it was ASKED).
  const release = (value) => act(async () => { held.splice(0).forEach((resolve) => resolve(value)); });
  return { screen, opened, rested, asked, memory, release };
}

async function render(screen, props = { watch: true }) {
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.UpdateCard, props)); });
  return tree;
}

const words = (tree) => { const json = tree.toJSON(); return json ? textOf(json) : ''; };

test('a Glimpse App Store download: the card says Peekaboo is back and how to get it', async () => {
  const { screen } = card();
  const tree = await render(screen);
  try {
    assert.match(words(tree), /Peekaboo is back/);
    assert.match(words(tree), /Update the app to get the pink icon and the name Peekaboo on your home screen/);
    assert.ok(button(tree, 'Update'));
    assert.ok(button(tree, 'Not now'));
  } finally { await act(() => tree.unmount()); }
});

test('a download that already has the Peekaboo icon: nothing at all, and the phone is not even asked', async () => {
  const { screen, asked } = card({ old: false });
  const tree = await render(screen);
  try {
    assert.equal(tree.toJSON(), null);
    assert.deepEqual(asked, []);
  } finally { await act(() => tree.unmount()); }
});

test('"Update" opens Peekaboo in the App Store', async () => {
  const { screen, opened } = card();
  const tree = await render(screen);
  try {
    await act(() => button(tree, 'Update').props.onPress());
    assert.deepEqual(opened, [STORE]);
    assert.deepEqual(screen.calls.alerts, []);
    // Still there: they may come back without having updated.
    assert.ok(button(tree, 'Update'));
  } finally { await act(() => tree.unmount()); }
});

test("the App Store can't be opened: the card says what to do by hand", async () => {
  const { screen } = card({ opens: false });
  const tree = await render(screen);
  try {
    await act(() => button(tree, 'Update').props.onPress());
    assert.equal(screen.calls.alerts.length, 1);
    const [title, message] = screen.calls.alerts[0];
    assert.equal(title, 'Could not open the App Store');
    assert.match(message, /search for Peekaboo and tap Update/);
  } finally { await act(() => tree.unmount()); }
});

test('"Not now" puts the card away at once and remembers it', async () => {
  const { screen, rested } = card();
  const tree = await render(screen);
  try {
    await act(() => button(tree, 'Not now').props.onPress());
    assert.equal(tree.toJSON(), null);
    assert.deepEqual(rested, ['rest']);
  } finally { await act(() => tree.unmount()); }
});

test('"Not now" was tapped lately: the card stays away', async () => {
  const { screen } = card({ resting: true });
  const tree = await render(screen);
  try { assert.equal(tree.toJSON(), null); } finally { await act(() => tree.unmount()); }
});

test('nothing while Home is not on screen; it is there as soon as Home is', async () => {
  const { screen, asked } = card();
  const element = (watch) => React.createElement(screen.exports.UpdateCard, { watch });
  const tree = await render(screen, { watch: false });
  try {
    assert.equal(tree.toJSON(), null);
    assert.deepEqual(asked, []);
    // Home comes on screen: now it shows.
    await act(async () => { tree.update(element(true)); });
    assert.match(words(tree), /Peekaboo is back/);
    assert.equal(asked.length, 1);
  } finally { await act(() => tree.unmount()); }
});

test("it doesn't wait for Home's start-up work: it only reads this phone's own memory", () => {
  const source = readSource('src/components/home/UpdateCard.tsx');
  assert.doesNotMatch(source, /useStartupDone|lib\/startup/);
});

test('nothing is drawn until the phone has said whether the card is put away (no flash)', async () => {
  const { screen, release } = card({ answers: 'held' });
  const tree = await render(screen);
  try {
    assert.equal(tree.toJSON(), null);
    await release(false);
    assert.match(words(tree), /Peekaboo is back/);
  } finally { await act(() => tree.unmount()); }
});

test('"Not now" stays put: an answer that was already on its way can\'t bring the card back', async () => {
  const { screen, rested, release } = card({ answers: 'held' });
  const element = (watch) => React.createElement(screen.exports.UpdateCard, { watch });
  const tree = await render(screen);
  try {
    await release(false);
    assert.ok(button(tree, 'Not now'));
    // Home goes away and comes back: the phone is asked again, and that answer is still on its way…
    await act(async () => { tree.update(element(false)); });
    await act(async () => { tree.update(element(true)); });
    // …when "Not now" is tapped.
    await act(() => button(tree, 'Not now').props.onPress());
    assert.equal(tree.toJSON(), null);
    assert.deepEqual(rested, ['rest']);
    // The late answer says "not put away" (true when it was asked). The card stays away.
    await release(false);
    assert.equal(tree.toJSON(), null);
  } finally { await act(() => tree.unmount()); }
});

test('"Not now", then leaving Home and coming back: still away', async () => {
  const { screen, asked } = card();
  const element = (watch) => React.createElement(screen.exports.UpdateCard, { watch });
  const tree = await render(screen);
  try {
    await act(() => button(tree, 'Not now').props.onPress());
    await act(async () => { tree.update(element(false)); });
    await act(async () => { tree.update(element(true)); });
    assert.equal(tree.toJSON(), null);
    assert.equal(asked.length, 2);
  } finally { await act(() => tree.unmount()); }
});

test('the three days are over: the card is back the next time Home is on screen', async () => {
  const { screen, memory } = card({ resting: true });
  const element = (watch) => React.createElement(screen.exports.UpdateCard, { watch });
  const tree = await render(screen);
  try {
    assert.equal(tree.toJSON(), null);
    memory.resting = false;
    await act(async () => { tree.update(element(false)); });
    await act(async () => { tree.update(element(true)); });
    assert.match(words(tree), /Peekaboo is back/);
  } finally { await act(() => tree.unmount()); }
});

test('for a screen reader: each button says what it does', async () => {
  const { screen } = card();
  const tree = await render(screen);
  try {
    assert.equal(button(tree, 'Update').props.accessibilityLabel, 'Update Peekaboo in the App Store');
    assert.equal(button(tree, 'Not now').props.accessibilityLabel, 'Not now. Hide this for 3 days');
  } finally { await act(() => tree.unmount()); }
});
