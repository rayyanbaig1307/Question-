const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, act, unmount, host, button } = require('./harness.cjs');

// ✏️ Edit a post after it's posted (app/(app)/post-compose.tsx?post=<id>, the owner 14 Dec 2026): the caption and
// the 📍 place. The place is only sent when it changed, so a server without places still saves the caption.

const flush = () => act(() => new Promise((done) => setTimeout(done, 0)));
const MINE = { id: 'p1', user_id: 'alice', caption: 'Old words', place: 'Milton', media_type: 'photo', media_path: 'alice/posts/p1.jpg', poster_path: null };

async function renderEdit(post = MINE) {
  const saved = [];
  const calls = { back: 0 };
  const screen = loadScreen('src/app/(app)/post-compose.tsx', {
    'expo-router': { router: { back: () => { calls.back += 1; }, push() {}, replace() {} }, useLocalSearchParams: () => ({ post: 'p1' }) },
    '@/components/PostPreview': { PostPreview: host('PostPreview') },
    '@/lib/media': { useMediaUrl: () => null },
    '@/lib/posts': { onPostEdited: () => () => {}, fetchPost: async () => post, postFromStory: async () => ({}), updatePostCaption: async (...args) => { saved.push(args); } },
    '@/lib/stories': { fetchStory: async () => null },
  });
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.default)); });
  await flush();
  return { tree, saved, calls, screen };
}

test('opens with the post’s caption and place; changing both saves both', async () => {
  const edit = await renderEdit();
  try {
    assert.equal(edit.tree.root.findByType('TextField').props.value, 'Old words');
    const place = () => edit.tree.root.findByType('AddPlace');
    assert.equal(place().props.value, 'Milton');
    assert.equal(edit.tree.root.findAllByType('AudiencePicker').length, 0, 'who sees it is not changed here');
    await act(() => edit.tree.root.findByType('TextField').props.onChangeText('New words'));
    await act(() => place().props.onChange('Kelso Beach · Milton'));
    await act(async () => { await button(edit.tree, 'Save').props.onPress(); });
    assert.deepEqual(edit.saved, [['p1', 'New words', 'Kelso Beach · Milton']]);
    assert.equal(edit.calls.back, 1);
    assert.deepEqual(edit.screen.calls.toasts.at(-1), ['Post updated ✏️']);
  } finally { await unmount(edit.tree); }
});

test('taking the place off sends null; leaving it alone sends nothing for it', async () => {
  const removed = await renderEdit();
  try {
    await act(() => removed.tree.root.findByType('AddPlace').props.onChange(null));
    await act(async () => { await button(removed.tree, 'Save').props.onPress(); });
    assert.deepEqual(removed.saved, [['p1', 'Old words', null]]);
  } finally { await unmount(removed.tree); }
  const same = await renderEdit({ ...MINE, place: null });
  try {
    await act(async () => { await button(same.tree, 'Save').props.onPress(); });
    assert.deepEqual(same.saved, [['p1', 'Old words', undefined]]);
  } finally { await unmount(same.tree); }
});

test('someone else’s post can’t be edited', async () => {
  const edit = await renderEdit({ ...MINE, user_id: 'bob' });
  try {
    assert.equal(edit.tree.root.findAllByType('AddPlace').length, 0);
    assert.equal(button(edit.tree, 'Save'), undefined);
  } finally { await unmount(edit.tree); }
});
