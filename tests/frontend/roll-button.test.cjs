const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, loadPure, act, unmount, host } = require('./harness.cjs');

// 🖼️ The camera roll button next to the message box in a 1-on-1 chat (src/components/chat/RollButton.tsx).
// The owner (30 Nov): "instead of a camera roll button being on the camera, put it right beside the chat bar".
// What you pick goes to that chat as normal photos (they stay – they're not view-once peeks).
const plain = value => JSON.parse(JSON.stringify(value));

async function renderButton({ picked = null, plus = false, fails = false } = {}) {
  const calls = { pickers: [], pushed: [] };
  const screen = loadScreen('src/components/chat/RollButton.tsx', {
    'expo-image-picker': {
      VideoExportPreset: { H264_960x540: 5 },
      launchImageLibraryAsync: async options => {
        calls.pickers.push(options);
        if (fails) throw new Error('could not get it ready');
        return picked ? { canceled: false, assets: [picked].flat() } : { canceled: true, assets: [] };
      },
    },
    'expo-router': { router: { push: to => calls.pushed.push(to) } },
    '@/components/IconButton': { IconButton: host('IconButton') },
    '@/lib/pickedMedia': loadPure('src/lib/pickedMedia.ts', { './videoLimits': loadPure('src/lib/videoLimits.ts') }),
    '@/lib/videoLimits': loadPure('src/lib/videoLimits.ts'),
    '@/theme': { colors: { card: 'card' } },
  });
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.RollButton, { me: 'alice', friendId: 'bob', plus })); });
  const press = () => act(() => tree.root.findByType('IconButton').props.onPress());
  const sends = () => plain(screen.calls.outbox.sendLater);
  const lastAlert = () => screen.calls.alerts.at(-1);
  const tapAlert = text => act(() => lastAlert()[2].find(choice => choice.text === text).onPress?.());
  return { tree, calls, press, sends, lastAlert, tapAlert, alerts: screen.calls.alerts };
}
const photo = n => ({ uri: `file:///qa-roll-${n}.jpg`, type: 'image' });

test('the button is a plain photos icon (no emoji) with a clear name, and opens Photos for up to 10 photos or videos (videos are made smaller)', async () => {
  const button = await renderButton();
  try {
    const shown = button.tree.root.findByType('IconButton').props;
    assert.equal(shown.icon, 'images-outline');
    assert.equal(shown.emoji, undefined);
    assert.equal(shown.label, 'Send photos from your camera roll');
    await button.press();
    const [asked] = button.calls.pickers;
    assert.deepEqual(plain(asked.mediaTypes), ['images', 'videos']);
    assert.equal(asked.allowsMultipleSelection, true);
    assert.equal(asked.selectionLimit, 10);
    assert.equal(asked.orderedSelection, true);
    assert.equal(asked.videoExportPreset, 5, 'an iPhone shrinks a picked video before it is sent');
    // Nothing picked: nothing happens.
    assert.deepEqual(button.sends(), []);
    assert.deepEqual(button.calls.pushed, []);
    assert.equal(button.alerts.length, 0);
  } finally { await unmount(button.tree); }
});

test('one photo picked: it opens in the editor, which sends it to this chat as a photo that stays (roll=1)', async () => {
  const button = await renderButton({ picked: photo(1) });
  try {
    await button.press();
    assert.deepEqual(plain(button.calls.pushed), [{ pathname: '/editor', params: { uri: 'file:///qa-roll-1.jpg', fit: 'contain', roll: '1', to: 'bob' } }]);
    assert.deepEqual(button.sends(), []);
  } finally { await unmount(button.tree); }
});

test('one video picked: the editor too – unless it is too long, then it says why', async () => {
  const fine = await renderButton({ picked: { uri: 'file:///qa.mp4', type: 'video', duration: 3000, fileSize: 1000 } });
  try {
    await fine.press();
    assert.deepEqual(plain(fine.calls.pushed), [{ pathname: '/editor', params: { uri: 'file:///qa.mp4', fit: 'cover', video: '1', roll: '1', to: 'bob' } }]);
  } finally { await unmount(fine.tree); }
  const long = await renderButton({ picked: { uri: 'file:///qa-long.mp4', type: 'video', duration: 90_000, fileSize: 1000 } });
  try {
    await long.press();
    assert.equal(long.lastAlert()[0], 'Too long');
    assert.deepEqual(long.calls.pushed, []);
  } finally { await unmount(long.tree); }
});

test('three picked: asked once, then all three go to this friend as photos that stay, in the order picked', async () => {
  const button = await renderButton({ picked: [photo(1), photo(2), photo(3)] });
  try {
    await button.press();
    assert.deepEqual(button.lastAlert().slice(0, 2), ['Send 3 photos?', 'They go to this chat and stay there.']);
    assert.deepEqual(button.sends(), [], 'not before you say Send');
    await button.tapAlert('Send');
    const sent = button.sends();
    assert.deepEqual(sent.map(send => [send[0], send[1], send[2]]), [
      ['alice', 'friend:bob', { kind: 'chatPhoto', friendId: 'bob' }],
      ['alice', 'friend:bob', { kind: 'chatPhoto', friendId: 'bob' }],
      ['alice', 'friend:bob', { kind: 'chatPhoto', friendId: 'bob' }],
    ]);
    assert.deepEqual(sent.map(send => send[3].capture.uri), ['file:///qa-roll-1.jpg', 'file:///qa-roll-2.jpg', 'file:///qa-roll-3.jpg']);
    // Each one waits for the one before it.
    assert.deepEqual(sent.map(send => send[3].after ?? null), [null, 'job-1', 'job-2']);
    assert.deepEqual(button.calls.pushed, [], 'you stay in the chat');
  } finally { await unmount(button.tree); }
});

test('Cancel sends nothing; a video that is too long is left out and the question says so', async () => {
  const cancelled = await renderButton({ picked: [photo(1), photo(2)] });
  try {
    await cancelled.press();
    await cancelled.tapAlert('Cancel');
    assert.deepEqual(cancelled.sends(), []);
  } finally { await unmount(cancelled.tree); }
  const mixed = await renderButton({ picked: [photo(1), { uri: 'file:///qa-long.mp4', type: 'video', duration: 90_000, fileSize: 1000 }, photo(2)] });
  try {
    await mixed.press();
    assert.equal(mixed.lastAlert()[0], 'Send 2 photos?');
    assert.match(mixed.lastAlert()[1], /1 video is left out/);
    await mixed.tapAlert('Send');
    assert.equal(mixed.sends().length, 2);
  } finally { await unmount(mixed.tree); }
});

test('if the phone cannot get the pictures ready it says so and sends nothing', async () => {
  const button = await renderButton({ fails: true });
  try {
    await button.press();
    assert.equal(button.lastAlert()[0], "Couldn't get that ready");
    assert.deepEqual(button.sends(), []);
  } finally { await unmount(button.tree); }
});
