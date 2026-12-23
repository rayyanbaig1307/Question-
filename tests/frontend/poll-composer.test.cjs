const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const ts = require('typescript');
const { React, renderer, loadScreen, act, unmount, textOf, host, readSource } = require('./harness.cjs');

// 📊 The "Make a poll" sheet (src/components/PollComposer.tsx), with the app's real poll rules (src/lib/groupPolls.ts).
// The word filter is a stand-in here (the real one: tests/unit/banned-words.test.mjs): it says no to "badword".
const WORD_NOT_ALLOWED = "That word isn't allowed on Peekaboo.";
function realPollHelpers() {
  const compiled = ts.transpileModule(readSource('src/lib/groupPolls.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} };
  const stubs = {
    './supabase': { supabase: {} },
    './errors': { serverFailure: (error) => Object.assign(new Error(error.message), error) },
    './cleanWords': { checkClean: (text) => (/badword/i.test(text) ? WORD_NOT_ALLOWED : null) },
  };
  vm.runInNewContext(compiled, { module, exports: module.exports, require: (id) => stubs[id] });
  return module.exports;
}
const loaded = loadScreen('src/components/PollComposer.tsx', {
  '@/lib/groupPolls': realPollHelpers(),
  '@/components/IconButton': { IconButton: host('IconButton') },
});
const { PollComposer } = loaded.exports;

async function renderSheet(onSend = async () => true) {
  const calls = { sent: [], closed: 0 };
  let tree;
  await act(async () => {
    tree = renderer.create(React.createElement(PollComposer, {
      visible: true,
      onClose: () => { calls.closed++; },
      onSend: async (question, options) => { calls.sent.push([question, [...options]]); return onSend(question, options); },
    }));
  });
  return { tree, calls };
}
const inputs = (tree) => tree.root.findAllByType('TextInput');
const question = (tree) => inputs(tree)[0];
const options = (tree) => inputs(tree).slice(1);
const sendButton = (tree) => tree.root.findAllByType('Button').find((node) => node.props.title === 'Send poll');
const addRow = (tree) => tree.root.findAllByType('Pressable').find((node) => node.props.accessibilityLabel === 'Add option');
const alerts = (tree) => tree.root.findAll((node) => node.props.accessibilityRole === 'alert' && typeof node.type === 'string').map(textOf);
const type = (input, text) => act(() => input.props.onChangeText(text));

test('it starts with a question and two options; Send poll stays grey until the question and 2 options are filled', async () => {
  const { tree, calls } = await renderSheet();
  try {
    const shown = tree.root.findAllByType('Text').map(textOf);
    assert.ok(shown.includes('📊 Make a poll'));
    assert.ok(shown.includes('One vote each (you can change it). Everyone sees the totals live – nobody sees who voted for what.'));
    assert.equal(question(tree).props.placeholder, 'Ask the group something…');
    assert.deepEqual(options(tree).map((input) => input.props.placeholder), ['Option 1', 'Option 2']);
    assert.equal(sendButton(tree).props.disabled, true);
    await type(question(tree), 'Where should we eat?');
    assert.equal(sendButton(tree).props.disabled, true);
    await type(options(tree)[0], 'Pizza');
    assert.equal(sendButton(tree).props.disabled, true);
    await type(options(tree)[1], '   ');
    assert.equal(sendButton(tree).props.disabled, true, 'only spaces is not an option');
    await type(options(tree)[1], 'Tacos');
    assert.equal(sendButton(tree).props.disabled, false);
    assert.deepEqual(calls.sent, []);
  } finally { await unmount(tree); }
});

test('the boxes stop at 120 and 40 characters, and the question shows its count', async () => {
  const { tree } = await renderSheet();
  try {
    assert.equal(question(tree).props.maxLength, 120);
    assert.ok(options(tree).every((input) => input.props.maxLength === 40));
    await type(question(tree), 'Movie?');
    assert.ok(tree.root.findAllByType('Text').map(textOf).includes('6/120'));
  } finally { await unmount(tree); }
});

test('"Add option" goes up to 4 options, options 3 and 4 can be removed, and empty extra options are left out', async () => {
  const { tree, calls } = await renderSheet();
  try {
    assert.equal(tree.root.findAllByType('IconButton').length, 0, 'the first two options can not be removed');
    await act(() => addRow(tree).props.onPress());
    await act(() => addRow(tree).props.onPress());
    assert.deepEqual(options(tree).map((input) => input.props.placeholder), ['Option 1', 'Option 2', 'Option 3', 'Option 4']);
    assert.equal(addRow(tree), undefined, 'no more than 4');
    assert.deepEqual(tree.root.findAllByType('IconButton').map((node) => node.props.label), ['Remove option 3', 'Remove option 4']);
    await type(question(tree), '  Where   should we eat? ');
    await type(options(tree)[0], 'Pizza');
    await type(options(tree)[1], 'Tacos');
    await type(options(tree)[2], 'Sushi');
    await type(options(tree)[3], 'Burgers');
    // Remove option 3 (Sushi): Burgers moves up and becomes option 3.
    await act(() => tree.root.findAllByType('IconButton').find((node) => node.props.label === 'Remove option 3').props.onPress());
    assert.deepEqual(options(tree).map((input) => input.props.value), ['Pizza', 'Tacos', 'Burgers']);
    assert.deepEqual(options(tree).map((input) => input.props.placeholder), ['Option 1', 'Option 2', 'Option 3']);
    assert.ok(addRow(tree), 'room for one more again');
    await act(() => addRow(tree).props.onPress());
    // Option 4 left empty, and the middle one emptied: both left out. The words are tidied.
    await type(options(tree)[1], '  ');
    await type(options(tree)[2], '  Tacos   tonight ');
    await act(() => sendButton(tree).props.onPress());
    assert.deepEqual(calls.sent, [['Where should we eat?', ['Pizza', 'Tacos tonight']]]);
  } finally { await unmount(tree); }
});

test('two options the same (any capitals, any spaces) say so and nothing is sent; typing clears it', async () => {
  const { tree, calls } = await renderSheet();
  try {
    await type(question(tree), 'Where should we eat?');
    await type(options(tree)[0], 'Pizza');
    await type(options(tree)[1], ' pizza ');
    await act(() => sendButton(tree).props.onPress());
    assert.deepEqual(calls.sent, []);
    assert.deepEqual(alerts(tree), ['Two options are the same – change one.']);
    await type(options(tree)[1], 'Tacos');
    assert.deepEqual(alerts(tree), []);
  } finally { await unmount(tree); }
});

test('the problem line sits outside the part that scrolls, just above Send poll, and the keyboard goes away', async () => {
  const { tree } = await renderSheet();
  try {
    // Enough to fill a small phone: the question and four options.
    await type(question(tree), 'Where should we eat?');
    await act(() => addRow(tree).props.onPress());
    await act(() => addRow(tree).props.onPress());
    for (const [n, text] of ['Pizza', 'Tacos', 'Sushi', 'pizza'].entries()) await type(options(tree)[n], text);
    const before = loaded.calls.keyboardDismissed;
    await act(() => sendButton(tree).props.onPress());
    assert.deepEqual(alerts(tree), ['Two options are the same – change one.']);
    assert.equal(loaded.calls.keyboardDismissed, before + 1, 'the keyboard is put away');
    // Not inside the scrolling part (it could be scrolled out of sight there)…
    const scroll = tree.root.findByType('ScrollView');
    assert.equal(scroll.findAll((node) => node.props.accessibilityRole === 'alert').length, 0);
    // …but right next to the button, in the sheet itself.
    let sheet = scroll.parent;
    while (sheet.type !== 'View') sheet = sheet.parent;
    const drawn = (node) => (typeof node.type === 'string' ? node : drawn(node.children.find((child) => typeof child !== 'string')));
    const order = sheet.children.filter((node) => typeof node !== 'string').map(drawn).map((node) =>
      (node.type === 'ScrollView' ? 'scroll' : node.props.accessibilityRole === 'alert' ? 'problem' : node.props.title === 'Send poll' ? 'send' : node.type));
    assert.deepEqual(order, ['scroll', 'problem', 'send']);
    // A fine poll doesn't put the keyboard away (nothing to read).
    await type(options(tree)[3], 'Burgers');
    assert.deepEqual(alerts(tree), []);
  } finally { await unmount(tree); }
});

test('a word that isn\'t allowed (in the question or an option) is shown and nothing is sent', async () => {
  for (const [ask, first] of [['badword?', 'Pizza'], ['Where should we eat?', 'badword']]) {
    const { tree, calls } = await renderSheet();
    try {
      await type(question(tree), ask);
      await type(options(tree)[0], first);
      await type(options(tree)[1], 'Tacos');
      await act(() => sendButton(tree).props.onPress());
      assert.deepEqual(calls.sent, []);
      assert.deepEqual(alerts(tree), [WORD_NOT_ALLOWED]);
    } finally { await unmount(tree); }
  }
});

test('a fast double tap sends once; after it is sent the sheet empties and closes', async () => {
  let release;
  const waiting = new Promise((resolve) => { release = resolve; });
  const { tree, calls } = await renderSheet(() => waiting);
  try {
    await type(question(tree), 'Movie tonight?');
    await type(options(tree)[0], 'Yes');
    await type(options(tree)[1], 'No');
    const press = sendButton(tree).props.onPress;
    await act(async () => { press(); press(); });
    assert.equal(calls.sent.length, 1);
    assert.equal(sendButton(tree).props.loading, true);
    await act(async () => { release(true); await waiting; });
    assert.equal(calls.closed, 1);
    assert.equal(question(tree).props.value, '');
    assert.deepEqual(options(tree).map((input) => input.props.value), ['', '']);
    assert.equal(sendButton(tree).props.loading, false);
  } finally { await unmount(tree); }
});

test('closing without sending (or a send that did not go) keeps what you typed', async () => {
  const { tree, calls } = await renderSheet(async () => false);
  try {
    await type(question(tree), 'Movie tonight?');
    await type(options(tree)[0], 'Yes');
    await type(options(tree)[1], 'No');
    await act(() => sendButton(tree).props.onPress());
    assert.equal(calls.closed, 0);
    assert.equal(question(tree).props.value, 'Movie tonight?');
    // The dark backdrop closes it, and the words stay for next time.
    await act(() => tree.root.findAllByType('Pressable').find((node) => node.props.accessibilityLabel === 'Close').props.onPress());
    assert.equal(calls.closed, 1);
    assert.equal(question(tree).props.value, 'Movie tonight?');
    assert.deepEqual(options(tree).map((input) => input.props.value), ['Yes', 'No']);
  } finally { await unmount(tree); }
});

test('typing a poll: Return in the question goes to Option 1, "Next" goes down the options, the last says Done, and Add option puts the cursor in the new box', async () => {
  // Each text box knows when the cursor is put in it.
  const focused = [];
  let tree;
  await act(async () => {
    tree = renderer.create(
      React.createElement(PollComposer, { visible: true, onClose() {}, onSend: async () => true }),
      { createNodeMock: (element) => ({ focus: () => focused.push(element.props.placeholder) }) },
    );
  });
  try {
    // The question: no new line (it would only turn into a space) – Return goes on to Option 1.
    assert.equal(question(tree).props.returnKeyType, 'next');
    assert.equal(question(tree).props.submitBehavior, 'submit');
    await act(() => question(tree).props.onSubmitEditing());
    assert.deepEqual(focused, ['Option 1']);
    // Option 1 → Option 2 with the keyboard staying up; the last one says "Done" and puts the keyboard away.
    assert.deepEqual(options(tree).map((input) => [input.props.returnKeyType, input.props.submitBehavior]), [['next', 'submit'], ['done', 'blurAndSubmit']]);
    await act(() => options(tree)[0].props.onSubmitEditing());
    assert.deepEqual(focused, ['Option 1', 'Option 2']);
    // Add option: the new box gets the cursor, and it's now the last one (so Option 2 says "Next").
    await act(() => addRow(tree).props.onPress());
    assert.deepEqual(focused, ['Option 1', 'Option 2', 'Option 3']);
    assert.deepEqual(options(tree).map((input) => input.props.returnKeyType), ['next', 'next', 'done']);
    // Typing never moves the cursor by itself.
    await type(options(tree)[2], 'Sushi');
    assert.equal(focused.length, 3);
  } finally { await unmount(tree); }
});
