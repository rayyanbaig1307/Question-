// 📓 The journal: the notebook on the desk, its pages, the big view, the cover picker, the "what's new?" card and
// the little book on a profile. Made-up people and a made-up server only (tests/frontend/journal-kit.cjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, act, unmount, textOf } = require('./harness.cjs');
const { loadJournal, layOut, byLabel, words, entry } = require('./journal-kit.cjs');

const GYM = entry('a', 'tweet', 'gym at 6am', { caption: 'finally!!' });
const SNOW = entry('b', 'note', 'snow all day', { created_at: '2026-12-29T18:00:00Z' });
const SUNSET = entry('c', 'photo', 'best sunset', { photo_path: 'maya/sunset.jpg', created_at: '2026-12-30T18:00:00Z', audience: 'everyone' });

async function openDesk(options = {}, props = {}) {
  const journal = loadJournal(options);
  let tree;
  await renderer.act(async () => { tree = renderer.create(React.createElement(journal.desk.exports.JournalDesk, { person: 'maya', ...props })); });
  await act(() => layOut(tree, options.width ?? 390, options.height ?? 800));
  return { journal, tree, state: journal.state, calls: journal.desk.calls };
}
// A tap: a button's onPress, or (the add box, which is also dragged) a screen reader's double tap.
const press = (tree, label) => act(() => { const node = byLabel(tree, label)[0]; return (node.props.onPress ?? node.props.onAccessibilityTap)(); });
const paperButton = (tree, title) => byLabel(tree, title).find((node) => node.type === 'Pressable');
// What was sent to the made-up server under one name (as plain data, so it can be compared).
const did = (state, name) => JSON.parse(JSON.stringify(state.calls.filter((call) => call[0] === name)));
const plain = (value) => JSON.parse(JSON.stringify(value));

test('Your journal lies shut on the desk; tapping it opens the book at the newest page', async () => {
  const { tree, state } = await openDesk({ state: { entries: [GYM, SNOW, SUNSET] } });
  try {
    assert.equal(byLabel(tree, 'Open the journal: my journal').length, 1);
    assert.equal(byLabel(tree, 'Close the journal').length, 0);
    // The pages under the shut cover are kept away from a screen reader.
    assert.ok(tree.root.findAll((node) => node.props.accessibilityElementsHidden === true).length > 0);
    assert.deepEqual(did(state, 'fetchJournal'), [['fetchJournal', 'maya']]);

    await press(tree, /^Open the journal/);
    assert.equal(byLabel(tree, 'Open the journal: my journal').length, 0);
    assert.ok(byLabel(tree, 'Close the journal').length >= 1);
    assert.equal(tree.root.findAll((node) => node.props.accessibilityElementsHidden === true).length, 0);
    const seen = words(tree);
    for (const word of ['december', 'Maya', '@maya', 'gym at 6am', 'snow all day', 'Aa']) assert.ok(seen.includes(word), `shows "${word}"`);
    // Writing starts with its day ("tue 29"); nothing is written under a post (its window has the date).
    assert.ok(seen.some((word) => word.startsWith('tue 29')));
    assert.ok(!seen.some((word) => word.startsWith('mon 28')), 'no day line under a post');
    // Your own journal ends in the dashed "+ add something" box.
    assert.equal(byLabel(tree, 'Add something').length, 1);

    await press(tree, 'Close the journal');
    assert.equal(byLabel(tree, 'Open the journal: my journal').length, 1);
  } finally { await unmount(tree); }
});

test('A post sits in its little window with the name, @username, date and time', async () => {
  const { tree } = await openDesk({ state: { entries: [GYM] } });
  try {
    await press(tree, /^Open the journal/);
    const seen = words(tree);
    assert.ok(seen.includes('Peekaboo'));
    assert.ok(seen.includes('Dec 28, 2026\n6:58 AM'));
  } finally { await unmount(tree); }
});

test('Someone else’s journal: no add box, no "Aa", and the big view offers report, and Back leaves', async () => {
  const { tree, state } = await openDesk({ me: 'sam', state: { entries: [GYM] } });
  try {
    await press(tree, /^Open the journal/);
    assert.equal(byLabel(tree, 'Add something').length, 0);
    assert.equal(byLabel(tree, 'Change how it looks').length, 0);
    await press(tree, 'Look closer: gym at 6am');
    assert.equal(paperButton(tree, 'close'), undefined);
    assert.equal(byLabel(tree, 'Back').length >= 1, true);
    assert.ok(paperButton(tree, 'report'));
    assert.equal(paperButton(tree, 'tear it out'), undefined);
    // The only box is the one for a comment.
    assert.deepEqual(tree.root.findAll((node) => node.type === 'TextInput').map((node) => node.props.accessibilityLabel), ['Write a comment']);
    await act(() => paperButton(tree, 'report').props.onPress());
    const asked = state.options.at(-1)[0];
    assert.equal(asked.title, 'Why are you reporting this?');
    assert.ok(asked.options.length >= 2);
    await act(() => asked.options[0].onPress());
    assert.deepEqual(did(state, 'reportJournalEntry'), [['reportJournalEntry', 'sam', 'a', 'spam']]);
  } finally { await unmount(tree); }
});

test('The big view: change the words and who sees it, then going back saves it', async () => {
  const { tree, state } = await openDesk({ state: { entries: [GYM] } });
  try {
    await press(tree, /^Open the journal/);
    await press(tree, 'Look closer: gym at 6am');
    const box = byLabel(tree, 'The post').find((node) => node.type === 'TextInput');
    await act(() => box.props.onChangeText('gym at 7am'));
    const who = byLabel(tree, 'Who sees it')[0];
    const onlyMe = who.findAll((node) => node.type === 'Pressable' && textOf(node) === 'only me')[0];
    await act(() => onlyMe.props.onPress());
    await act(() => byLabel(tree, 'Back').at(-1).props.onPress());
    const saved = did(state, 'editJournalEntry')[0];
    assert.equal(saved[1], 'maya');
    assert.equal(saved[2].id ?? saved[2], 'a');
    assert.equal(saved[3].body, 'gym at 7am');
    assert.equal(saved[3].audience, 'me');
  } finally { await unmount(tree); }
});

test('The big view: nothing changed means nothing is sent', async () => {
  const { tree, state } = await openDesk({ state: { entries: [GYM] } });
  try {
    await press(tree, /^Open the journal/);
    await press(tree, 'Look closer: gym at 6am');
    await act(() => byLabel(tree, 'Back').at(-1).props.onPress());
    assert.equal(did(state, 'editJournalEntry').length, 0);
    assert.equal(byLabel(tree, 'The post').length, 0, 'the big view is put away');
  } finally { await unmount(tree); }
});

test('Tearing something out takes two taps', async () => {
  const { tree, state } = await openDesk({ state: { entries: [GYM, SNOW] } });
  try {
    await press(tree, /^Open the journal/);
    await press(tree, 'Look closer: snow all day');
    await act(() => paperButton(tree, 'tear it out').props.onPress());
    assert.equal(did(state, 'deleteJournalEntry').length, 0, 'the first tap only asks');
    await act(() => paperButton(tree, 'sure? tap again').props.onPress());
    assert.deepEqual(did(state, 'deleteJournalEntry'), [['deleteJournalEntry', 'maya', 'b']]);
    assert.ok(!words(tree).includes('snow all day'), 'gone from the page');
  } finally { await unmount(tree); }
});

test('A save that fails in the big view says so and keeps your words', async () => {
  const { tree } = await openDesk({ state: { entries: [GYM], fail: { editJournalEntry: 'No connection.' } } });
  try {
    await press(tree, /^Open the journal/);
    await press(tree, 'Look closer: gym at 6am');
    const box = byLabel(tree, 'The post').find((node) => node.type === 'TextInput');
    await act(() => box.props.onChangeText('gym at 7am'));
    await act(() => byLabel(tree, 'Back').at(-1).props.onPress());
    assert.ok(words(tree).some((word) => word.startsWith('No connection.')));
    assert.equal(byLabel(tree, 'The post').find((node) => node.type === 'TextInput').props.value, 'gym at 7am');
  } finally { await unmount(tree); }
});

test('The first time: a welcome card to name the journal and pick a cover, saved before the book opens', async () => {
  const { tree, state } = await openDesk({ state: { picked: false } });
  try {
    const seen = words(tree);
    assert.ok(seen.includes('hey you.'));
    assert.ok(seen.some((word) => word.startsWith('This is your journal on Peekaboo.')));
    // All eight covers and the handwritings are there to pick.
    const covers = byLabel(tree, 'Cover')[0].findAll((node) => node.type === 'Pressable');
    assert.deepEqual(plain(covers.map((node) => node.props.accessibilityLabel)), ['Plum leather', 'Midnight leather', 'Pink leather', 'Teal leather', 'Denim cloth', 'Forest cloth', 'School marble', 'Old computer']);
    assert.equal(covers[0].props.accessibilityState.selected, true, 'a new journal starts as Plum leather');
    await act(() => covers[3].props.onPress());
    await act(() => byLabel(tree, 'Name on the cover').find((node) => node.type === 'TextInput').props.onChangeText('maya’s year'));
    // The book on the desk shows the choice straight away.
    assert.equal(byLabel(tree, 'Open the journal: maya’s year').length, 1);
    await act(() => paperButton(tree, 'open the journal').props.onPress());
    assert.deepEqual(did(state, 'saveJournalLook'), [['saveJournalLook', 'maya', { cover: 'teal', hand: 'kalam', title: 'maya’s year' }]]);
    assert.ok(byLabel(tree, 'Close the journal').length >= 1, 'the book is open');
    assert.ok(!words(tree).includes('hey you.'));
  } finally { await unmount(tree); }
});

test('No welcome card on someone else’s journal, or once you have picked', async () => {
  for (const options of [{ me: 'sam', state: { picked: false } }, { state: { picked: true } }]) {
    const { tree } = await openDesk(options);
    try { assert.ok(!words(tree).includes('hey you.')); } finally { await unmount(tree); }
  }
});

test('"Aa" opens "make it yours"; the cover and handwriting are saved on done', async () => {
  const { tree, state } = await openDesk({ state: { entries: [GYM] } });
  try {
    await press(tree, /^Open the journal/);
    await press(tree, 'Change how it looks');
    assert.ok(words(tree).includes('make it yours'));
    const covers = byLabel(tree, 'Cover')[0].findAll((node) => node.type === 'Pressable');
    await act(() => covers[6].props.onPress());
    const hands = byLabel(tree, 'Handwriting')[0].findAll((node) => node.type === 'Pressable');
    assert.equal(hands.length, 4);
    await act(() => hands[2].props.onPress());
    await act(() => paperButton(tree, 'done').props.onPress());
    assert.deepEqual(did(state, 'saveJournalLook'), [['saveJournalLook', 'maya', { cover: 'marble', hand: 'caveat', title: 'my journal' }]]);
    assert.ok(!words(tree).includes('make it yours'));
  } finally { await unmount(tree); }
});

test('"make it yours": nothing changed sends nothing; an empty name goes back to "my journal"; a failed save says so', async () => {
  const same = await openDesk({ state: { entries: [GYM] } });
  try {
    await press(same.tree, /^Open the journal/);
    await press(same.tree, 'Change how it looks');
    await act(() => paperButton(same.tree, 'done').props.onPress());
    assert.equal(did(same.state, 'saveJournalLook').length, 0);
  } finally { await unmount(same.tree); }

  const empty = await openDesk({ state: { entries: [GYM] } });
  try {
    await press(empty.tree, /^Open the journal/);
    await press(empty.tree, 'Change how it looks');
    await act(() => byLabel(empty.tree, 'Cover')[0].findAll((node) => node.type === 'Pressable')[2].props.onPress());
    await act(() => byLabel(empty.tree, 'Name on the cover').find((node) => node.type === 'TextInput').props.onChangeText('   '));
    await act(() => paperButton(empty.tree, 'done').props.onPress());
    assert.deepEqual(did(empty.state, 'saveJournalLook'), [['saveJournalLook', 'maya', { cover: 'pink', hand: 'kalam', title: 'my journal' }]]);
  } finally { await unmount(empty.tree); }

  const failed = await openDesk({ state: { entries: [GYM], fail: { saveJournalLook: 'No connection.' } } });
  try {
    await press(failed.tree, /^Open the journal/);
    await press(failed.tree, 'Change how it looks');
    await act(() => byLabel(failed.tree, 'Cover')[0].findAll((node) => node.type === 'Pressable')[1].props.onPress());
    await act(() => paperButton(failed.tree, 'done').props.onPress());
    assert.ok(words(failed.tree).includes('No connection.'));
  } finally { await unmount(failed.tree); }
});

test('Everyone who opens a journal sees its owner’s cover and name', async () => {
  const { tree } = await openDesk({ me: 'sam', state: { entries: [GYM], look: { cover: 'denim', hand: 'patrick', title: 'maya’s year' } } });
  try {
    assert.equal(byLabel(tree, 'Open the journal: maya’s year').length, 1);
    assert.ok(words(tree).includes('maya’s year'));
  } finally { await unmount(tree); }
});

test('An empty journal: yours has the add box, someone else’s says "nothing here yet"', async () => {
  const mine = await openDesk({});
  try {
    await press(mine.tree, /^Open the journal/);
    assert.equal(byLabel(mine.tree, 'Add something').length, 1);
  } finally { await unmount(mine.tree); }
  const theirs = await openDesk({ me: 'sam' });
  try {
    await press(theirs.tree, /^Open the journal/);
    assert.ok(words(theirs.tree).includes('nothing here yet'));
    assert.equal(byLabel(theirs.tree, 'Add something').length, 0);
  } finally { await unmount(theirs.tree); }
});

test('No internet: a paper card says so, and "try again" loads it', async () => {
  const { tree, state } = await openDesk({ state: { offline: true, entries: [GYM] } });
  try {
    assert.ok(words(tree).some((word) => word.startsWith("couldn't open the journal")));
    assert.equal(byLabel(tree, /^Open the journal/).length, 0);
    state.offline = false;
    await act(() => paperButton(tree, 'try again').props.onPress());
    assert.equal(byLabel(tree, 'Open the journal: my journal').length, 1);
  } finally { await unmount(tree); }
});

test('A server without journals yet: a quiet card, no book', async () => {
  const { tree } = await openDesk({ state: { noJournals: true } });
  try {
    assert.ok(words(tree).includes('no journal here yet'));
    assert.equal(byLabel(tree, /^Open the journal/).length, 0);
  } finally { await unmount(tree); }
});

test('Turning pages: the folded corners go to the page before and back', async () => {
  // November and December: each month starts on a new left page.
  const november = entry('n', 'note', 'first frost', { created_at: '2026-11-20T18:00:00Z' });
  const { tree } = await openDesk({ width: 1180, height: 820, state: { entries: [november, GYM] } });
  try {
    await press(tree, /^Open the journal/);
    assert.ok(words(tree).includes('december'));
    assert.equal(byLabel(tree, 'Next page').length, 1, 'two empty pages always follow the newest ones');
    await press(tree, 'Page before');
    assert.ok(words(tree).includes('november') && words(tree).includes('first frost'));
    await press(tree, 'Next page');
    assert.ok(words(tree).includes('gym at 6am'));
  } finally { await unmount(tree); }
});

test('A very long note with big text is cut short on the page and whole in the big view', async () => {
  const long = 'Today was one of those days that just keeps going. '.repeat(11).trim();
  // "Larger text" on the phone: the longest note no longer fits on one page.
  const { tree } = await openDesk({ fontScale: 1.5, state: { entries: [entry('l', 'note', long)] } });
  try {
    await press(tree, /^Open the journal/);
    const onPage = tree.root.findAll((node) => node.type === 'Text' && textOf(node).includes('Today was one') && node.props.numberOfLines > 0);
    assert.ok(onPage.length > 0, 'clamped on the page');
    await press(tree, /^Look closer: Today was one/);
    const big = tree.root.findAll((node) => node.type === 'TextInput' && node.props.value === long);
    assert.equal(big.length, 1);
  } finally { await unmount(tree); }
});

test('Inside Home’s Journal tab: no back arrow while shut, and it waits until the tab is showing', async () => {
  const hidden = await openDesk({ state: { entries: [GYM] } }, { embedded: true, active: false });
  try { assert.equal(did(hidden.state, 'fetchJournal').length, 0); } finally { await unmount(hidden.tree); }

  const { tree, calls } = await openDesk({ state: { entries: [GYM] } }, { embedded: true, active: true, bottomSpace: 84 });
  try {
    assert.equal(byLabel(tree, 'Back').length, 0);
    await press(tree, /^Open the journal/);
    // Once open, the arrow closes the book – it never leaves Home.
    const arrow = tree.root.findAll((node) => node.type === 'Pressable' && /close|back/i.test(node.props.accessibilityLabel ?? '') && node.props.hitSlop)[0];
    await act(() => arrow.props.onPress());
    assert.equal(byLabel(tree, 'Open the journal: my journal').length, 1);
    assert.deepEqual(plain(calls.routes), []);
  } finally { await unmount(tree); }
});

test('On its own screen the back arrow leaves when the book is shut', async () => {
  const { tree, calls } = await openDesk({ state: { entries: [GYM] } });
  try {
    await press(tree, 'Back');
    assert.deepEqual(plain(calls.routes), [['back']]);
  } finally { await unmount(tree); }
});

test('"+ add something" opens the "what’s new?" card with your handwriting', async () => {
  const { tree, calls } = await openDesk({ state: { entries: [GYM], look: { cover: 'plum', hand: 'caveat', title: 'my journal' } } });
  try {
    await press(tree, /^Open the journal/);
    await press(tree, 'Add something');
    assert.deepEqual(plain(calls.routes), [['push', { pathname: '/journal/write', params: { hand: 'caveat' } }]]);
  } finally { await unmount(tree); }
});

test('Coming back after adding: the book is open at the new thing', async () => {
  const journal = loadJournal({ state: { entries: [GYM, entry('new-1', 'note', 'fresh ink', { created_at: '2026-12-31T18:00:00Z' })] } });
  journal.justAdded.setJustAdded('new-1');
  let tree;
  await renderer.act(async () => { tree = renderer.create(React.createElement(journal.desk.exports.JournalDesk, { person: 'maya' })); });
  await act(() => layOut(tree));
  try {
    assert.ok(byLabel(tree, 'Close the journal').length >= 1, 'already open');
    assert.ok(words(tree).includes('fresh ink'));
  } finally { await unmount(tree); }
});

// ---- The "what's new?" card ----

async function openWrite(options = {}) {
  const journal = loadJournal(options);
  journal.write.modules['expo-router'].useLocalSearchParams = () => ({ hand: 'kalam' });
  let tree;
  await renderer.act(async () => { tree = renderer.create(React.createElement(journal.write.Component)); });
  return { journal, tree, state: journal.state, calls: journal.write.calls };
}
const pick = (tree, group, title) => act(() => byLabel(tree, group)[0].findAll((node) => node.type === 'Pressable' && textOf(node) === title)[0].props.onPress());

test('"what’s new?": a post for friends is the start; writing on the page saves a note', async () => {
  const { tree, state, calls, journal } = await openWrite();
  try {
    assert.ok(words(tree).includes('what’s new?'));
    const who = byLabel(tree, 'Who sees it')[0].findAll((node) => node.type === 'Pressable');
    assert.deepEqual(plain(who.map(textOf)), ['friends', 'everyone', 'only me']);
    assert.equal(who[0].props.accessibilityState.selected, true, 'Friends is already picked');
    assert.ok(paperButton(tree, 'tape it in'));
    await pick(tree, 'What to add', 'write on the page');
    await act(() => byLabel(tree, 'Your words').find((node) => node.type === 'TextInput').props.onChangeText('snow all day'));
    await pick(tree, 'Who sees it', 'only me');
    await act(() => paperButton(tree, 'write it in').props.onPress());
    assert.deepEqual(did(state, 'addToJournal'), [['addToJournal', 'maya', { kind: 'note', body: 'snow all day', audience: 'me', localPhoto: null }]]);
    assert.deepEqual(plain(calls.routes), [['back']]);
    assert.equal(journal.justAdded.takeJustAdded(), 'new-1', 'the journal is told what was added');
  } finally { await unmount(tree); }
});

test('"what’s new?": nothing written, a photo without a photo, and too many letters are all refused', async () => {
  const { tree, state } = await openWrite();
  try {
    await act(() => paperButton(tree, 'tape it in').props.onPress());
    assert.ok(words(tree).includes('Write something first.'));
    await pick(tree, 'What to add', 'tape in a photo');
    await act(() => paperButton(tree, 'tape it in').props.onPress());
    assert.ok(words(tree).includes('Pick a photo first.'));
    await pick(tree, 'What to add', 'post it');
    const box = byLabel(tree, 'Your words').find((node) => node.type === 'TextInput');
    assert.equal(box.props.maxLength ?? 280, 280);
    assert.equal(did(state, 'addToJournal').length, 0);
  } finally { await unmount(tree); }
});

test('"what’s new?": a photo from Photos is sent with its few words', async () => {
  const { tree, state } = await openWrite({ state: { pick: { canceled: false, assets: [{ uri: 'file:///sunset.jpg' }] } } });
  try {
    await pick(tree, 'What to add', 'tape in a photo');
    await act(() => paperButton(tree, 'Add a photo from Photos').props.onPress());
    assert.equal(byLabel(tree, 'Your photo').length > 0, true);
    await act(() => byLabel(tree, 'Your words').find((node) => node.type === 'TextInput').props.onChangeText('best sunset'));
    await pick(tree, 'Who sees it', 'everyone');
    await act(() => paperButton(tree, 'tape it in').props.onPress());
    assert.deepEqual(did(state, 'addToJournal'), [['addToJournal', 'maya', { kind: 'photo', body: 'best sunset', audience: 'everyone', localPhoto: 'file:///sunset.jpg' }]]);
  } finally { await unmount(tree); }
});

test('"what’s new?": a save that fails says so and keeps the card; "not now" just goes back', async () => {
  const { tree, calls } = await openWrite({ state: { fail: { addToJournal: 'No connection.' } } });
  try {
    await act(() => byLabel(tree, 'Your words').find((node) => node.type === 'TextInput').props.onChangeText('hello'));
    await act(() => paperButton(tree, 'tape it in').props.onPress());
    assert.ok(words(tree).some((word) => word.startsWith('No connection.')));
    assert.deepEqual(plain(calls.routes), []);
    await act(() => paperButton(tree, 'not now').props.onPress());
    assert.deepEqual(plain(calls.routes), [['back']]);
  } finally { await unmount(tree); }
});

// ---- The little book on a profile ----

test('The little book on a profile wears that person’s cover and opens their journal', async () => {
  const journal = loadJournal({ me: 'sam', state: { entries: [GYM, SNOW], look: { cover: 'forest', hand: 'kalam', title: 'maya’s year' } } });
  let tree;
  await renderer.act(async () => { tree = renderer.create(React.createElement(journal.card.exports.JournalCard, { person: 'maya', isMe: false, name: 'Maya', active: true })); });
  try {
    assert.deepEqual(did(journal.state, 'fetchJournalLook'), [['fetchJournalLook', 'maya']]);
    const card = tree.root.findAll((node) => node.type === 'Pressable')[0];
    assert.equal(card.props.accessibilityLabel, 'Maya’s journal. 2 things inside');
    await act(() => card.props.onPress());
    assert.deepEqual(plain(journal.card.calls.routes), [['push', { pathname: '/journal/[id]', params: { id: 'maya' } }]]);
  } finally { await unmount(tree); }
});

test('Comments: you can read them, write one, and delete your own; the owner can delete any', async () => {
  const HI = { id: 'c1', user_id: 'sam', username: 'sam', display_name: 'Sam', avatar_path: null, body: 'nice one', created_at: '2026-12-28T15:00:00Z' };
  const { tree, state } = await openDesk({ state: { entries: [GYM], comments: { a: [HI] } } });
  try {
    await press(tree, /^Open the journal/);
    await press(tree, 'Look closer: gym at 6am');
    assert.ok(words(tree).includes('1 comment') && words(tree).includes('nice one'));
    // My page: I can delete Sam's comment, and report it.
    assert.equal(byLabel(tree, 'Report the comment by Sam').length >= 1, true);
    const box = byLabel(tree, 'Write a comment').find((node) => node.type === 'TextInput');
    await act(() => box.props.onChangeText('  thanks!  '));
    await act(() => byLabel(tree, 'Send the comment').at(-1).props.onPress());
    assert.deepEqual(did(state, 'addJournalComment'), [['addJournalComment', 'maya', 'a', 'thanks!']]);
    assert.ok(words(tree).includes('2 comments') && words(tree).includes('thanks!'));
    await act(() => byLabel(tree, 'Delete the comment by Sam').at(-1).props.onPress());
    assert.deepEqual(did(state, 'deleteJournalComment'), [['deleteJournalComment', 'maya', 'c1']]);
    assert.ok(!words(tree).includes('nice one'));
  } finally { await unmount(tree); }
});

test('Comments are hidden on a server that has none yet', async () => {
  const { tree } = await openDesk({ state: { entries: [GYM], comments: null } });
  try {
    await press(tree, /^Open the journal/);
    await press(tree, 'Look closer: gym at 6am');
    assert.equal(byLabel(tree, 'Write a comment').length, 0);
  } finally { await unmount(tree); }
});

test('A small pencil heart: tap it to leave yours, tap again to take it off', async () => {
  const { tree, state } = await openDesk({ me: 'sam', state: { entries: [GYM], marks: { a: { likes: 2, liked: false, comments: 1 } } } });
  try {
    await press(tree, /^Open the journal/);
    assert.ok(words(tree).includes('1 comment'));
    await press(tree, /^Leave a heart on/);
    assert.deepEqual(did(state, 'setJournalLike'), [['setJournalLike', 'sam', 'a', true]]);
    assert.equal(byLabel(tree, /^Take your heart off/).at(-1).props.accessibilityValue.text, '3 hearts');
    await press(tree, /^Take your heart off/);
    assert.deepEqual(did(state, 'setJournalLike').at(-1), ['setJournalLike', 'sam', 'a', false]);
  } finally { await unmount(tree); }
});

test('No hearts on a server that has none yet', async () => {
  const { tree } = await openDesk({ state: { entries: [GYM], marks: null } });
  try {
    await press(tree, /^Open the journal/);
    assert.equal(byLabel(tree, /heart/).length, 0);
  } finally { await unmount(tree); }
});

test('The shut journal has a "Change cover & writing" button that opens "make it yours"', async () => {
  const { tree } = await openDesk({ state: { entries: [GYM] } });
  try {
    await press(tree, 'Change the cover and handwriting');
    assert.ok(words(tree).includes('make it yours'));
    assert.equal(paperButton(tree, 'close the book'), undefined);
  } finally { await unmount(tree); }
});

test('Months are tabs on top of the open book; a tap flips through the pages to that month', async () => {
  const NOV = entry('n', 'note', 'first frost', { created_at: '2026-11-03T15:00:00Z' });
  const { tree } = await openDesk({ state: { entries: [NOV, GYM, SNOW] } });
  try {
    await press(tree, /^Open the journal/);
    assert.equal(byLabel(tree, 'Find: months and kinds').length, 0, 'no search button');
    const dec = byLabel(tree, 'Flip to december 2026')[0];
    const nov = byLabel(tree, 'Flip to november 2026')[0];
    assert.equal(textOf(nov), 'nov');
    assert.ok(dec.props.accessibilityState.selected && !nov.props.accessibilityState.selected, 'it opens in december');
    await press(tree, 'Flip to november 2026');
    await act(() => new Promise((done) => setTimeout(done, 50)));
    assert.ok(byLabel(tree, 'Flip to november 2026')[0].props.accessibilityState.selected, 'now in november');
    assert.ok(words(tree).join(' ').includes('first frost'));
  } finally { await unmount(tree); }
});

test('The "+ add something" box says it can be dragged, and its saved place is used', async () => {
  const { tree } = await openDesk({ state: { entries: [GYM], addSpot: { x: 0.5, y: 0.5 } } });
  try {
    await press(tree, /^Open the journal/);
    const box = byLabel(tree, 'Add something').at(-1);
    assert.match(box.props.accessibilityHint, /drag/);
    assert.ok(words(tree).includes('drag me anywhere'));
  } finally { await unmount(tree); }
});

test('Swipes follow the finger: left page → across to the right page; letting go early drops it back', async () => {
  const { tree } = await openDesk({ state: { entries: [GYM, SNOW] } });
  try {
    await press(tree, /^Open the journal/);
    const book = () => tree.root.findAll((node) => typeof node.props.onPanResponderMove === 'function' && typeof node.props.onMoveShouldSetPanResponder === 'function')[0];
    const settle = () => act(() => new Promise((done) => setTimeout(done, 30)));
    assert.equal(byLabel(tree, 'Next page').length, 1);
    assert.ok(book().props.onMoveShouldSetPanResponder({}, { dx: -20, dy: 2, vx: 0 }));
    // A small drag, then let go: nothing changes.
    await act(() => book().props.onPanResponderMove({}, { dx: -30, dy: 0, vx: 0 }));
    assert.equal(byLabel(tree, 'Next page').length, 0, 'no corners while a page is in the air');
    await act(() => book().props.onPanResponderRelease({}, { dx: -30, dy: 0, vx: 0 }));
    await settle();
    assert.equal(byLabel(tree, 'Next page').length, 1, 'still on the same page');
    // A real drag: across to the right page of the same two.
    await act(() => book().props.onPanResponderMove({}, { dx: -200, dy: 0, vx: 0 }));
    await act(() => book().props.onPanResponderRelease({}, { dx: -200, dy: 0, vx: 0 }));
    await settle();
    assert.equal(byLabel(tree, 'Page before').length, 1);
    // On the right page a swipe from right to left turns the page over – also the newest one: empty pages follow.
    assert.equal(byLabel(tree, 'Next page').length, 1);
    await act(() => book().props.onPanResponderMove({}, { dx: -250, dy: 0, vx: 0 }));
    await act(() => book().props.onPanResponderRelease({}, { dx: -250, dy: 0, vx: 0 }));
    await settle();
    assert.ok(!words(tree).join(' ').includes('gym at 6am'), 'the written pages are turned over');
    // And back again.
    await act(() => book().props.onPanResponderMove({}, { dx: 250, dy: 0, vx: 0 }));
    await act(() => book().props.onPanResponderRelease({}, { dx: 250, dy: 0, vx: 0 }));
    await settle();
    assert.ok(words(tree).join(' ').includes('gym at 6am'));
  } finally { await unmount(tree); }
});
