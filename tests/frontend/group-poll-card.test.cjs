const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const ts = require('typescript');
const { React, renderer, loadScreen, act, unmount, textOf, readSource } = require('./harness.cjs');

// 📊 The poll card in a group chat on its own (src/components/groups/GroupPollCard.tsx), with the app's real poll
// helpers (src/lib/groupPolls.ts). Votes are anonymous: the card only ever shows totals and a ✓ on your own vote.
function realPollHelpers() {
  const compiled = ts.transpileModule(readSource('src/lib/groupPolls.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} };
  const stubs = { './supabase': { supabase: {} }, './errors': { serverFailure: (error) => Object.assign(new Error(error.message), error) }, './cleanWords': { checkClean: () => null } };
  vm.runInNewContext(compiled, { module, exports: module.exports, require: (id) => stubs[id] });
  return module.exports;
}
const { GroupPollCard } = loadScreen('src/components/groups/GroupPollCard.tsx', { '@/lib/groupPolls': realPollHelpers() }).exports;

const poll = (changes = {}) => ({ question: 'Where should we eat?', options: ['Pizza', 'Tacos', 'Sushi'], counts: [0, 0, 0], closedAt: null, ...changes });
async function renderCard(props = {}) {
  const calls = { votes: [], holds: 0 };
  let tree;
  await act(async () => {
    tree = renderer.create(React.createElement(GroupPollCard, { poll: poll(), myChoice: null, busy: null, onVote: (index) => calls.votes.push(index), ...props }));
  });
  return { tree, calls };
}
const texts = (tree) => tree.root.findAllByType('Text').map(textOf);
const rows = (tree) => tree.root.findAllByType('Pressable');
const flat = (style) => Object.assign({}, ...[].concat(typeof style === 'function' ? style({ pressed: false }) : style).filter(Boolean));

test('the question, every option with its count, and "No votes yet" when nobody has voted', async () => {
  const { tree } = await renderCard();
  try {
    const shown = texts(tree);
    for (const words of ['📊 POLL', 'Where should we eat?', 'Pizza', 'Tacos', 'Sushi', 'No votes yet – tap to vote']) assert.ok(shown.includes(words), `${words}: ${JSON.stringify(shown)}`);
    assert.equal(shown.filter((text) => text === '0').length, 3);
    assert.deepEqual(rows(tree).map((row) => row.props.accessibilityLabel), ['Pizza: 0 votes. Tap to vote', 'Tacos: 0 votes. Tap to vote', 'Sushi: 0 votes. Tap to vote']);
    // Nobody voted: every bar is empty.
    assert.deepEqual(tree.root.findAll((node) => node.type === 'View' && flat(node.props.style).position === 'absolute').map((node) => flat(node.props.style).width), ['0%', '0%', '0%']);
  } finally { await unmount(tree); }
});

test('the bars show each option\'s share, and the footer says how many votes and what a tap does', async () => {
  const { tree } = await renderCard({ poll: poll({ counts: [2, 1, 0] }) });
  try {
    const bars = tree.root.findAll((node) => node.type === 'View' && flat(node.props.style).position === 'absolute').map((node) => flat(node.props.style).width);
    assert.deepEqual(bars, ['67%', '33%', '0%']);
    assert.ok(texts(tree).includes('3 votes · Tap to vote'));
    assert.equal(rows(tree)[1].props.accessibilityLabel, 'Tacos: 1 vote. Tap to vote');
  } finally { await unmount(tree); }
});

test('your vote has a ✓, is marked as selected, and says a tap takes it back', async () => {
  const { tree, calls } = await renderCard({ poll: poll({ counts: [0, 1, 0] }), myChoice: 1 });
  try {
    const [pizza, tacos] = rows(tree);
    assert.equal(tacos.props.accessibilityState.selected, true);
    assert.equal(pizza.props.accessibilityState.selected, false);
    assert.equal(tacos.props.accessibilityLabel, 'Tacos: 1 vote – your vote. Tap to take it back');
    assert.equal(tacos.findAllByType('Ionicons').filter((icon) => icon.props.name === 'checkmark-circle').length, 1);
    assert.equal(pizza.findAllByType('Ionicons').length, 0);
    assert.ok(texts(tree).includes('1 vote · Tap your vote again to take it back'));
    // Tapping gives the option's place in the list (the chat works out whether it's a vote or taking it back).
    await act(() => tacos.props.onPress());
    await act(() => rows(tree)[2].props.onPress());
    assert.deepEqual(calls.votes, [1, 2]);
  } finally { await unmount(tree); }
});

test('while a vote is on its way the options wait, with a spinner on that option', async () => {
  const { tree } = await renderCard({ busy: 2 });
  try {
    assert.ok(rows(tree).every((row) => row.props.disabled === true && row.props.accessibilityState.disabled === true));
    const spinners = tree.root.findAllByType('ActivityIndicator');
    assert.equal(spinners.length, 1);
    assert.ok(rows(tree)[2].findAllByType('ActivityIndicator').length === 1);
  } finally { await unmount(tree); }
});

test('a closed poll says so, can\'t be tapped, and the winner stands out (both on a tie)', async () => {
  const { tree } = await renderCard({ poll: poll({ counts: [3, 3, 1], closedAt: '2026-11-27T20:00:00Z' }) });
  try {
    const shown = texts(tree);
    assert.ok(shown.includes('📊 POLL · CLOSED'));
    assert.ok(shown.includes('Closed · 7 votes'));
    assert.ok(rows(tree).every((row) => row.props.disabled === true));
    assert.deepEqual(rows(tree).map((row) => row.props.accessibilityLabel), ['Pizza: 3 votes', 'Tacos: 3 votes', 'Sushi: 1 vote']);
    const strong = rows(tree).map((row) => flat(row.findAllByType('Text')[0].props.style).fontWeight === '800');
    assert.deepEqual(strong, [true, true, false]);
  } finally { await unmount(tree); }
  // Closed with no votes: nothing stands out.
  const empty = await renderCard({ poll: poll({ closedAt: '2026-11-27T20:00:00Z' }) });
  try {
    assert.ok(texts(empty.tree).includes('Closed · 0 votes'));
    assert.ok(rows(empty.tree).every((row) => flat(row.findAllByType('Text')[0].props.style).fontWeight !== '800'));
  } finally { await unmount(empty.tree); }
});

test('it never shows who voted: only numbers, no names or pictures', async () => {
  const { tree } = await renderCard({ poll: poll({ counts: [2, 1, 0] }), myChoice: 0 });
  try {
    assert.equal(tree.root.findAllByType('Avatar').length, 0);
    assert.ok(!texts(tree).some((text) => /\bby\b|voted for/i.test(text)), JSON.stringify(texts(tree)));
  } finally { await unmount(tree); }
});

test('holding: no option has its own long press unless the chat gives one (then holding opens the menu, not a vote)', async () => {
  const { tree } = await renderCard();
  try {
    assert.ok(rows(tree).every((row) => row.props.onLongPress === undefined));
  } finally { await unmount(tree); }
  let holds = 0;
  const held = await renderCard({ onHold: () => { holds++; } });
  try {
    await act(() => rows(held.tree)[0].props.onLongPress());
    assert.equal(holds, 1);
    assert.deepEqual(held.calls.votes, []);
  } finally { await unmount(held.tree); }
});
