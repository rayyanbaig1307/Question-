const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, renderScreen, act, unmount, host, textOf } = require('./harness.cjs');

// Change your date of birth (the owner, 1 Dec 2026: "allow users to change their date of birth if they made a
// mistake when first signing up"). Settings → Birthday opens the same Day / Month / Year boxes, filled in with the
// date that is saved; saving changes it. (The server's rules: tests/database/change-birthday.test.mjs.)
const flush = () => new Promise(resolve => setTimeout(resolve, 0));
const plain = value => JSON.parse(JSON.stringify(value));

// ---- The boxes ------------------------------------------------------------------------------------------------------
async function renderForm(props, { fails = null } = {}) {
  const calls = { changed: [], first: [], saved: 0 };
  const screen = loadScreen('src/components/BirthdayForm.tsx', {
    '@/lib/birthday': {
      setBirthday: async day => { calls.first.push(day); },
      changeBirthday: async (me, day) => { if (fails) throw new Error(fails); calls.changed.push([me, day]); return { adult: true }; },
    },
  });
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(screen.exports.BirthdayForm, { onSaved: () => { calls.saved += 1; }, ...props })); });
  const box = label => tree.root.findAllByType('TextInput').find(node => node.props.accessibilityLabel === `Birthday ${label}`);
  const button = () => tree.root.findAllByType('Button')[0];
  const lastAlert = () => screen.calls.alerts.at(-1);
  const tapAlert = text => act(async () => { await lastAlert()[2].find(choice => choice.text === text).onPress?.(); await flush(); });
  return { tree, calls, box, button, lastAlert, tapAlert, type: (label, value) => act(() => box(label).props.onChangeText(value)) };
}

test('changing: the boxes start with the saved date, and saving the very same date is not offered', async () => {
  const form = await renderForm({ change: { me: 'alice', current: '2005-03-04' } });
  try {
    assert.deepEqual(['day', 'month', 'year'].map(label => form.box(label).props.value), ['4', '3', '2005']);
    assert.equal(form.button().props.title, 'Save my date of birth');
    assert.equal(form.button().props.disabled, true);
    assert.ok(textOf(form.tree.root).includes('That is the date you have saved now.'));
  } finally { await unmount(form.tree); }
});

test('changing: a new date asks once ("Change it to …?"), then changes it for this account and says so', async () => {
  const form = await renderForm({ change: { me: 'alice', current: '2005-03-04' } });
  try {
    await form.type('year', '1999');
    assert.equal(form.button().props.disabled, false);
    await act(() => form.button().props.onPress());
    assert.equal(form.lastAlert()[0], 'Change it to 4 March 1999?');
    assert.match(form.lastAlert()[1], /real date of birth/);
    assert.match(form.lastAlert()[1], /18 and over/);
    assert.deepEqual(form.calls.changed, [], 'not before you say so');
    await form.tapAlert('Change it');
    assert.deepEqual(plain(form.calls.changed), [['alice', '1999-03-04']]);
    assert.deepEqual(form.calls.first, [], 'never the first-time save');
    assert.equal(form.calls.saved, 1);
  } finally { await unmount(form.tree); }
  // Cancel changes nothing.
  const cancelled = await renderForm({ change: { me: 'alice', current: '2005-03-04' } });
  try {
    await cancelled.type('year', '1999');
    await act(() => cancelled.button().props.onPress());
    await cancelled.tapAlert('Cancel');
    assert.deepEqual(cancelled.calls.changed, []);
    assert.equal(cancelled.calls.saved, 0);
  } finally { await unmount(cancelled.tree); }
});

test('changing: the same checks as the first time (13 or older, a real date), and a refusal from the server is shown', async () => {
  const form = await renderForm({ change: { me: 'alice', current: '2005-03-04' } });
  try {
    await form.type('year', String(new Date().getFullYear() - 5));
    assert.equal(form.button().props.disabled, true);
    assert.match(textOf(form.tree.root), /13 or older/);
    await form.type('year', '1999');
    await form.type('day', '31');
    await form.type('month', '2');
    assert.equal(form.button().props.disabled, true);
  } finally { await unmount(form.tree); }
  const refused = await renderForm({ change: { me: 'alice', current: '2005-03-04' } }, { fails: "Changing your date of birth isn't possible right now. Please try again later." });
  try {
    await refused.type('year', '1999');
    await act(() => refused.button().props.onPress());
    await refused.tapAlert('Change it');
    assert.equal(refused.lastAlert()[0], 'Could not change your date of birth');
    assert.equal(refused.calls.saved, 0);
  } finally { await unmount(refused.tree); }
});

test('the first time: empty boxes, and it now says a mistake can be fixed later (not "you can\'t change it")', async () => {
  const form = await renderForm({});
  try {
    assert.deepEqual(['day', 'month', 'year'].map(label => form.box(label).props.value), ['', '', '']);
    assert.equal(form.button().props.title, 'Save my birthday');
    await form.type('day', '4');
    await form.type('month', '3');
    await form.type('year', '1999');
    await act(() => form.button().props.onPress());
    assert.equal(form.lastAlert()[0], 'Is 4 March 1999 right?');
    assert.equal(form.lastAlert()[1], 'If you made a mistake, you can change it later in Settings → Birthday.');
    await form.tapAlert("Yes, that's right");
    assert.deepEqual(form.calls.first, ['1999-03-04']);
    assert.deepEqual(form.calls.changed, []);
  } finally { await unmount(form.tree); }
});

// ---- The screen -----------------------------------------------------------------------------------------------------
function birthdayScreen({ change, saved = '2005-03-04' } = {}) {
  const calls = { toasts: [], back: 0, asked: [] };
  const screen = loadScreen('src/app/(app)/birthday.tsx', {
    'expo-router': { router: { back: () => { calls.back += 1; } }, useLocalSearchParams: () => (change ? { change } : {}) },
    '@/components/BirthdayForm': { BirthdayForm: host('BirthdayForm') },
    '@/components/FormScreen': { FormScreen: host('FormScreen') },
    '@/components/Button': { Button: host('Button') },
    '@/components/Overlays': { useOverlays: () => ({ showToast: text => calls.toasts.push(text) }) },
    '@/lib/birthday': { fetchMyBirthday: async me => { calls.asked.push(me); return saved; } },
  });
  return { screen, calls };
}

test('Settings → Birthday with a date saved: "Change your date of birth", the boxes get the saved date, and saving goes back with a note', async () => {
  const { screen, calls } = birthdayScreen({ change: '1' });
  const tree = await renderScreen(screen);
  await act(flush);
  try {
    assert.equal(tree.root.findByType('FormScreen').props.title, 'Change your date of birth 🎂');
    assert.match(tree.root.findByType('FormScreen').props.subtitle, /Typed it wrong when you signed up\? Fix it here\./);
    assert.deepEqual(calls.asked, ['alice']);
    const form = tree.root.findByType('BirthdayForm');
    assert.deepEqual(plain(form.props.change), { me: 'alice', current: '2005-03-04' });
    await act(() => form.props.onSaved());
    assert.deepEqual(calls.toasts, ['Date of birth changed 🎂']);
    assert.equal(calls.back, 1);
  } finally { await unmount(tree); }
});

test('without a saved date (or opened to add one) it is the "When\'s your birthday?" screen, as before', async () => {
  for (const options of [{}, { change: '1', saved: null }]) {
    const { screen, calls } = birthdayScreen(options);
    const tree = await renderScreen(screen);
    await act(flush);
    try {
      assert.equal(tree.root.findByType('FormScreen').props.title, "When's your birthday? 🎂");
      assert.equal(tree.root.findByType('BirthdayForm').props.change, undefined);
      await act(() => tree.root.findByType('BirthdayForm').props.onSaved());
      assert.deepEqual(calls.toasts, ['Birthday saved 🎂']);
    } finally { await unmount(tree); }
  }
});
