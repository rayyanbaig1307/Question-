// 🗑 The last step before an account is deleted (the owner, 8 Dec 2026: "the user must type in username" and
// "DELETE" in capitals): src/components/DeleteAccountCheck.tsx. "Delete forever" only works once both are right.
const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, act, unmount, host, textOf } = require('./harness.cjs');

async function check({ username = 'alice' } = {}) {
  const calls = { confirmed: 0, cancelled: 0 };
  const screen = loadScreen('src/components/DeleteAccountCheck.tsx', {
    '@/components/Button': { Button: host('Button') },
    '@/components/KeyboardSafeView': { KeyboardSafeView: host('KeyboardSafeView') },
    '@/theme': { colors: { textFaint: '#999', red: '#f00', bg: '#000', card: '#111', text: '#fff' }, font: { heading: {}, small: {} }, keyboardAppearance: 'dark', radius: { md: 16, lg: 22 }, space: { sm: 8, md: 12, lg: 16, xl: 24 } },
  });
  const { DeleteAccountCheck, usernameMatches, deleteWordsMatch } = screen.exports;
  let tree;
  const draw = () => React.createElement(DeleteAccountCheck, {
    visible: true,
    username,
    onCancel: () => { calls.cancelled += 1; },
    onConfirm: () => { calls.confirmed += 1; },
  });
  await act(async () => { tree = renderer.create(draw()); });
  const box = label => tree.root.findAll(node => node.type === 'TextInput' && node.props.accessibilityLabel === label)[0];
  const type = (label, text) => act(async () => { box(label).props.onChangeText(text); });
  const deleteButton = () => tree.root.findAll(node => node.type === 'Button' && node.props.title === 'Delete forever')[0];
  const keepButton = () => tree.root.findAll(node => node.type === 'Button' && node.props.title === 'Keep my account')[0];
  return { tree, calls, type, deleteButton, keepButton, usernameMatches, deleteWordsMatch };
}

const NAME = 'Your username';
const WORD = 'Type DELETE in capital letters';

test('it asks for your username and DELETE in capital letters', async () => {
  const { tree } = await check();
  try {
    const words = tree.root.findAllByType('Text').map(textOf).join(' | ');
    assert.match(words, /Type your username: alice/);
    assert.match(words, /Then type DELETE in capital letters/);
    assert.doesNotMatch(words, /DELETE ACCOUNT/);
  } finally { await unmount(tree); }
});

test('Delete forever stays off until both boxes are right, then deletes', async () => {
  const { tree, calls, type, deleteButton } = await check();
  try {
    assert.equal(deleteButton().props.disabled, true);
    await type(NAME, 'alice');
    assert.equal(deleteButton().props.disabled, true, 'the username alone is not enough');
    await type(WORD, 'DELETE');
    assert.equal(deleteButton().props.disabled, false);
    await act(async () => { deleteButton().props.onPress(); });
    assert.equal(calls.confirmed, 1);
  } finally { await unmount(tree); }
});

test('DELETE must be in capital letters, and a wrong username does not count', async () => {
  const { tree, calls, type, deleteButton } = await check();
  try {
    await type(NAME, 'alice');
    for (const wrong of ['delete', 'Delete', 'DELETE ACCOUNT', 'DELET']) {
      await type(WORD, wrong);
      assert.equal(deleteButton().props.disabled, true, `"${wrong}" must not work`);
      await act(async () => { deleteButton().props.onPress(); });
    }
    await type(WORD, 'DELETE');
    await type(NAME, 'bob');
    assert.equal(deleteButton().props.disabled, true, 'someone else\'s username must not work');
    await act(async () => { deleteButton().props.onPress(); });
    assert.equal(calls.confirmed, 0);
  } finally { await unmount(tree); }
});

test('the username may have an @ in front, capitals or spaces at the ends', async () => {
  const { tree, usernameMatches, deleteWordsMatch } = await check();
  try {
    assert.equal(usernameMatches('@alice', 'alice'), true);
    assert.equal(usernameMatches(' Alice ', 'alice'), true);
    assert.equal(usernameMatches('alic', 'alice'), false);
    assert.equal(usernameMatches('', ''), false, 'no username known: never ready');
    assert.equal(deleteWordsMatch(' DELETE '), true);
    assert.equal(deleteWordsMatch('delete'), false);
  } finally { await unmount(tree); }
});

test('Keep my account closes it without deleting', async () => {
  const { tree, calls, type, keepButton } = await check();
  try {
    await type(NAME, 'alice');
    await type(WORD, 'DELETE');
    await act(async () => { keepButton().props.onPress(); });
    assert.equal(calls.cancelled, 1);
    assert.equal(calls.confirmed, 0);
  } finally { await unmount(tree); }
});
