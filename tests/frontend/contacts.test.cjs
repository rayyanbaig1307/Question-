// 📇 Import contacts (the owner, 8 Dec 2026): the phone's contacts, each with Invite – a text message with your
// username and the App Store link. src/lib/contacts.ts and src/app/(app)/contacts.tsx. Contacts are only read on
// the phone: nothing is sent to the server.
const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, act, unmount, host, textOf, readSource } = require('./harness.cjs');

const plain = (value) => JSON.parse(JSON.stringify(value));
const flush = () => act(async () => { await new Promise((resolve) => setImmediate(resolve)); });

// The phone's contacts library, pretend: `answer` is what the permission pop-up says.
function fakeContacts({ status = 'granted', accessPrivileges = 'all', data = [] } = {}) {
  const calls = { asked: 0, read: [], picker: 0 };
  const module = {
    Fields: { Name: 'name', FirstName: 'firstName', LastName: 'lastName', PhoneNumbers: 'phoneNumbers' },
    requestPermissionsAsync: async () => { calls.asked += 1; return { status, accessPrivileges }; },
    getContactsAsync: async (query) => { calls.read.push(query); return { data }; },
    presentAccessPickerAsync: async () => { calls.picker += 1; return []; },
  };
  return { module, calls };
}

function loadLib({ contacts = fakeContacts(), os = 'ios' } = {}) {
  const lib = loadScreen('src/lib/contacts.ts', {
    expo: { requireOptionalNativeModule: (name) => (name === 'ExpoContacts' && contacts ? {} : null) },
    'expo-contacts/legacy': contacts ? contacts.module : {},
  });
  lib.modules['react-native'].Platform = { OS: os };
  return lib.exports;
}

const ROWS = [
  { id: '1', name: 'Zoe Park', phoneNumbers: [{ number: '+1 (416) 555-0101', label: 'home' }, { number: '+1 416 555 0199', label: 'mobile' }] },
  { id: '2', firstName: 'adam', lastName: 'Lee', phoneNumbers: [{ number: '647-555-0123', label: 'work', isPrimary: true }] },
  { id: '3', name: 'No Number', phoneNumbers: [] },
  { id: '4', name: 'Email Only' },
  { id: '5', name: '', phoneNumbers: [{ number: '905 555 0100' }] },
  { id: '1', name: 'Zoe Park', phoneNumbers: [{ number: '+1 416 555 0199', label: 'mobile' }] },
];

test('contacts: only people with a number, the mobile one first, named, A to Z, each once', () => {
  const { contactRows } = loadLib();
  assert.deepEqual(JSON.parse(JSON.stringify(contactRows(ROWS))), [
    { id: '5', name: '905 555 0100', phone: '905 555 0100' },
    { id: '2', name: 'adam Lee', phone: '647-555-0123' },
    { id: '1', name: 'Zoe Park', phone: '+1 416 555 0199' },
  ]);
});

test('contacts: search by name (capitals do not matter) or by number (spaces and dashes do not matter)', () => {
  const { contactRows, searchContacts } = loadLib();
  const rows = contactRows(ROWS);
  assert.deepEqual(plain(searchContacts(rows, 'ZOE').map((row) => row.id)), ['1']);
  assert.deepEqual(plain(searchContacts(rows, '6475550').map((row) => row.id)), ['2']);
  assert.equal(searchContacts(rows, '  ').length, 3);
  assert.equal(searchContacts(rows, 'nobody').length, 0);
});

test('contacts: the text message link has the number and the words – "&body=" on iPhone, "?body=" on Android', () => {
  const { smsLink } = loadLib();
  assert.equal(smsLink('+1 (416) 555-0199', 'Hi & bye', 'ios'), 'sms:+14165550199&body=Hi%20%26%20bye');
  assert.equal(smsLink('416-555-0199', 'Hi', 'android'), 'sms:4165550199?body=Hi');
});

test('contacts: an app build without the contacts part never loads it, and the button is hidden', () => {
  const lib = loadLib({ contacts: null });
  assert.equal(lib.CONTACTS_AVAILABLE, false);
  assert.equal(loadLib().CONTACTS_AVAILABLE, true);
  // The real module is only required behind the check (its top level throws on such a build).
  const source = readSource('src/lib/contacts.ts');
  assert.match(source, /requireOptionalNativeModule\('ExpoContacts'\)\s*\?[^:]*require\('expo-contacts\/legacy'\)/);
  assert.doesNotMatch(source, /^import .*expo-contacts/m);
});

test('contacts: asking first, then reading names and numbers only; "no" gives denied; shared some = limited', async () => {
  const yes = fakeContacts({ data: ROWS });
  const result = await loadLib({ contacts: yes }).loadContacts();
  assert.equal(yes.calls.asked, 1);
  assert.deepEqual(plain(yes.calls.read), [{ fields: ['name', 'firstName', 'lastName', 'phoneNumbers'] }]);
  assert.equal(result.kind, 'ok');
  assert.equal(result.rows.length, 3);
  assert.equal(result.limited, false);
  const no = fakeContacts({ status: 'denied' });
  assert.deepEqual(JSON.parse(JSON.stringify(await loadLib({ contacts: no }).loadContacts())), { kind: 'denied' });
  assert.deepEqual(no.calls.read, [], 'nothing is read after a no');
  const some = fakeContacts({ accessPrivileges: 'limited', data: ROWS });
  assert.equal((await loadLib({ contacts: some }).loadContacts()).limited, true);
});

test('contacts: nothing about contacts goes to the server', () => {
  for (const file of ['src/lib/contacts.ts', 'src/app/(app)/contacts.tsx']) {
    assert.doesNotMatch(readSource(file), /supabase|fetch\(/, file);
  }
});

// ---------------------------------------------------------------------------
// The screen
// ---------------------------------------------------------------------------
async function screen({ result = { kind: 'ok', rows: [{ id: '1', name: 'Zoe Park', phone: '+1 416 555 0199' }, { id: '2', name: 'Adam Lee', phone: '647-555-0123' }], limited: false } } = {}) {
  const calls = { opened: [], settings: 0, loads: 0, more: 0 };
  const lib = loadLib();
  const page = loadScreen('src/app/(app)/contacts.tsx', {
    'expo-haptics': { selectionAsync() {} },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ bottom: 0 }) },
    '@/components/Avatar': { Avatar: host('Avatar') },
    '@/components/EmptyState': { EmptyState: host('EmptyState') },
    '@/components/ScreenHeader': { ScreenHeader: host('ScreenHeader') },
    '@/components/ui/PillButton': { PillButton: host('PillButton') },
    '@/components/ui/SearchPill': { SearchPill: host('SearchPill') },
    '@/lib/auth': { useMe: () => ({ profile: { username: 'alice' } }) },
    '@/lib/contacts': {
      ...lib,
      loadContacts: async () => { calls.loads += 1; return result; },
      pickMoreContacts: async () => { calls.more += 1; },
    },
    '@/lib/invite': { inviteMessage: (name) => `Add me on Peekaboo 👀 My username is @${name}` },
    '@/theme': { colors: new Proxy({}, { get: (_t, name) => String(name) }), font: { body: {}, small: {} }, radius: { lg: 24 }, space: { sm: 8, md: 12, lg: 16, xl: 24 } },
  });
  const rn = page.modules['react-native'];
  rn.Linking = { openURL: async (url) => { calls.opened.push(url); }, openSettings: async () => { calls.settings += 1; } };
  rn.AppState = { addEventListener: () => ({ remove() {} }) };
  rn.FlatList = function FlatList({ data, renderItem, ListHeaderComponent, ListEmptyComponent, keyExtractor }) {
    return React.createElement('FlatList', null, ListHeaderComponent,
      data.length === 0 ? ListEmptyComponent : data.map((item) => React.createElement(React.Fragment, { key: keyExtractor(item) }, renderItem({ item }))));
  };
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(page.exports.default)); });
  await flush();
  const pills = () => tree.root.findAllByType('PillButton');
  return { tree, calls, pills };
}

test('screen: your contacts A to Z; Invite opens a text to that person with your username and the app link', async () => {
  const { tree, calls, pills } = await screen();
  try {
    assert.equal(tree.root.findByType('ScreenHeader').props.title, 'Invite contacts');
    const words = tree.root.findAllByType('Text').map(textOf);
    assert.ok(words.includes('Zoe Park') && words.includes('+1 416 555 0199'));
    assert.ok(words.some((line) => /Your contacts stay on your phone/.test(line)));
    const zoe = pills().find((node) => node.props.accessibilityLabel === 'Invite Zoe Park');
    assert.equal(zoe.props.title, 'Invite');
    await act(async () => { zoe.props.onPress(); });
    assert.deepEqual(calls.opened, [`sms:+14165550199&body=${encodeURIComponent('Add me on Peekaboo 👀 My username is @alice')}`]);
    // It now says Invited (and can be tapped again).
    const after = pills().find((node) => node.props.accessibilityLabel === 'Invite again Zoe Park');
    assert.equal(after.props.title, 'Invited');
    assert.equal(pills().find((node) => node.props.accessibilityLabel === 'Invite Adam Lee').props.title, 'Invite');
  } finally { await unmount(tree); }
});

test('screen: the search box narrows the list', async () => {
  const { tree } = await screen();
  try {
    await act(async () => { tree.root.findByType('SearchPill').props.onChangeText('adam'); });
    const words = tree.root.findAllByType('Text').map(textOf);
    assert.ok(words.includes('Adam Lee'));
    assert.ok(!words.includes('Zoe Park'));
    await act(async () => { tree.root.findByType('SearchPill').props.onChangeText('xyz'); });
    assert.ok(tree.root.findAllByType('Text').map(textOf).includes('Nobody called "xyz" in your contacts.'));
  } finally { await unmount(tree); }
});

test('screen: you said no – it explains, and Open Settings takes you there', async () => {
  const { tree, calls, pills } = await screen({ result: { kind: 'denied' } });
  try {
    assert.equal(tree.root.findByType('EmptyState').props.title, "Peekaboo can't see your contacts");
    await act(async () => { pills().find((node) => node.props.title === 'Open Settings').props.onPress(); });
    assert.equal(calls.settings, 1);
  } finally { await unmount(tree); }
});

test('screen: shared only some contacts (iPhone) – "Choose more" opens the phone\'s picker, then looks again', async () => {
  const { tree, calls, pills } = await screen({ result: { kind: 'ok', rows: [], limited: true } });
  try {
    assert.ok(tree.root.findAllByType('Text').map(textOf).includes('You shared only some of your contacts.'));
    await act(async () => { await pills().find((node) => node.props.title === 'Choose more').props.onPress(); });
    await flush();
    assert.equal(calls.more, 1);
    assert.equal(calls.loads, 2);
  } finally { await unmount(tree); }
});
