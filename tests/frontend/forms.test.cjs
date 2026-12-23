const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { loadScreen, renderScreen, act, button, textOf, unmount, cleanWordsOn } = require('./harness.cjs');

function loginHarness(fail = false) {
  const requests = [];
  return {
    requests,
    screen: loadScreen('src/app/sign-in.tsx', {
      '@/lib/supabase': { supabase: { auth: { signInWithPassword: async input => { requests.push(['email', input]); return { error: fail ? new Error('Wrong password') : null }; } } } },
      '@/lib/usernameAuth': { logInWithUsername: async (...input) => { requests.push(['username', ...input]); if (fail) throw new Error('Wrong password'); } },
    }),
  };
}
async function fill(tree, label, value) { await act(() => tree.root.findAllByType('TextField').find(node => node.props.label === label).props.onChangeText(value)); }

test('login rejects empty credentials without making a request', async () => {
  const { screen, requests } = loginHarness();
  const tree = await renderScreen(screen);
  try {
    await act(() => button(tree, 'Log in').props.onPress());
    assert.equal(requests.length, 0);
    assert.match(textOf(tree.root), /Type your email or username/);
  } finally { await unmount(tree); }
});

for (const login of ['alice@example.test', 'alice', '@alice']) test(`login routes ${login.includes('@example') ? 'email' : 'username'} credentials correctly: ${login}`, async () => {
  const { screen, requests } = loginHarness();
  const tree = await renderScreen(screen);
  try {
    await fill(tree, 'Email or username', `  ${login}  `);
    await fill(tree, 'Password', 'Example123');
    await act(() => button(tree, 'Log in').props.onPress());
    assert.equal(requests.length, 1);
    assert.equal(requests[0][0], login.includes('@example') ? 'email' : 'username');
    assert.equal(login.includes('@example') ? requests[0][1].email : requests[0][1], login);
    assert.equal(tree.root.findAllByType('TextField').find(node => node.props.label === 'Password').props.secureTextEntry, true);
  } finally { await unmount(tree); }
});

test('wrong credentials show an error and allow retry', async () => {
  const { screen, requests } = loginHarness(true);
  const tree = await renderScreen(screen);
  try {
    await fill(tree, 'Email or username', 'alice');
    await fill(tree, 'Password', 'wrong123');
    await act(() => button(tree, 'Log in').props.onPress());
    assert.match(textOf(tree.root), /Wrong password/);
    assert.equal(button(tree, 'Log in').props.loading, false);
    await act(() => button(tree, 'Log in').props.onPress());
    assert.equal(requests.length, 2);
  } finally { await unmount(tree); }
});

const validators = {
  ...loadScreen('src/lib/profiles.ts', { './supabase': { supabase: {} }, './socialAuth': {}, './cleanWords': cleanWordsOn() }).exports,
  ...cleanWordsOn(),
};

// Sign-up is switched off (26 Nov 2026): new accounts are made only with the Apple or Google button. The sign-up
// screen (only shown in Expo Go and very old downloads, which have no such button) is a message, not a form.
// It uses the very words the server sends to old downloads that still show the old form.
const SERVER_SIGNUP_MESSAGE = readFileSync(resolve(__dirname, '../../supabase/functions/username-auth/index.ts'), 'utf8').match(/const SIGNUP_CLOSED = '([^']+)';/)[1];

function signupScreen(router) {
  const routes = [];
  const screen = loadScreen('src/app/sign-up.tsx', router ? {
    'expo-router': { router: { canGoBack: () => router.canGoBack, ...Object.fromEntries(['back', 'push', 'replace'].map(name => [name, (...args) => routes.push([name, ...args])])) } },
  } : {});
  return { screen, routes: router ? routes : screen.calls.routes };
}

test('sign-up shows how to make an account (the Apple or Google button) and has no form to fill in', async () => {
  const { screen, routes } = signupScreen();
  const tree = await renderScreen(screen);
  try {
    assert.equal(tree.root.findAllByType('TextField').length, 0);
    assert.equal(tree.root.findAllByType('Pressable').filter(node => ['checkbox', 'radio'].includes(node.props.accessibilityRole)).length, 0);
    assert.equal(button(tree, "Let's go!"), undefined);
    const message = tree.root.findByType('EmptyState').props;
    assert.equal(message.title, 'New accounts use Apple or Google');
    assert.ok(message.message.startsWith(SERVER_SIGNUP_MESSAGE), message.message);
    // People who already have an account go to Log in.
    await act(() => button(tree, 'I already have an account').props.onPress());
    assert.deepEqual(routes, [['replace', '/sign-in']]);
  } finally { await unmount(tree); }
});

test('sign-up: the back arrow goes back, or to the welcome screen when the screen was opened from a link', async () => {
  for (const [canGoBack, expected] of [[true, [['back']]], [false, [['replace', '/welcome']]]]) {
    const { screen, routes } = signupScreen({ canGoBack });
    const tree = await renderScreen(screen);
    try {
      await act(() => tree.root.findByType('FormScreen').props.onBack());
      assert.deepEqual(routes, expected, `canGoBack ${canGoBack}`);
    } finally { await unmount(tree); }
  }
});

// The word filter on the edit-profile screen, with the app's real filter. The owner's choice: a display
// name may swear (like a bio); only the @username can't. Slurs are refused everywhere, however they are written.
// (New Apple/Google accounts pick their name on the setup screen: tests/frontend/social-setup.test.cjs.)
const NAME_NOT_ALLOWED = "Let's keep it clean – that word can't be in a username or name.";
const WORD_NOT_ALLOWED = "That word isn't allowed on Peekaboo.";
const SWEARY_NAMES = ['Fuck Off', 'Big Shit', 'ｆｕｃｋ', 'Total Bitch'];
// Numbers for letters, dots, spaces, fancy letters, an invisible character, a Cyrillic look-alike letter, accents.
const DISGUISED_SLURS = ['n1gg3r', 'F.A.G.G.O.T', 'K I K E', 'ｒｅｔａｒｄ', 'ki​ke', 'сhink', 'Wétbáck'];
const SWEARY_USERNAMES = ['f.u.c.k', 'sh1t_head', 'fuckboy'];

function editProfileHarness(extra = {}) {
  const saved = [];
  const screen = loadScreen('src/app/(app)/edit-profile.tsx', {
    'expo-image-picker': {},
    '@/lib/auth': { useMe: () => ({ userId: 'alice', profile: { id: 'alice', username: 'alice', display_name: 'Alice', bio: '', is_private: false, avatar_path: null }, setProfile() {} }) },
    '@/lib/media': { deleteAvatar: async () => {}, resizePhoto: async uri => uri, uploadAvatar: async () => 'alice/avatar.jpg' },
    '@/lib/profiles': { ...validators, isUsernameAvailable: async () => true, updateMyProfile: async (_id, fields) => { saved.push(fields); return { id: 'alice', ...fields }; } },
    '@/lib/cleanWords': validators,
    ...extra,
  });
  return { screen, saved };
}
async function tryEditProfile(changes) {
  const { screen, saved } = editProfileHarness();
  const tree = await renderScreen(screen);
  try {
    for (const [label, value] of Object.entries(changes)) await fill(tree, label, value);
    await act(() => button(tree, 'Save').props.onPress());
    return { saved, alerts: screen.calls.alerts };
  } finally { await unmount(tree); }
}

test('edit profile: a display name with swearing saves', async () => {
  for (const name of SWEARY_NAMES) {
    const { saved, alerts } = await tryEditProfile({ Name: name });
    assert.deepEqual(alerts, [], name);
    assert.equal(saved.length, 1, name);
    assert.equal(saved[0].display_name, name);
    assert.equal(saved[0].username, 'alice');
  }
});

test('edit profile: a slur in the display name or bio, or swearing in the username, is refused and nothing is saved', async () => {
  const cases = [
    ...DISGUISED_SLURS.map(value => [{ Name: value }, WORD_NOT_ALLOWED]),
    ...DISGUISED_SLURS.map(value => [{ Name: 'Fuck Off', Bio: value }, WORD_NOT_ALLOWED]),
    ...SWEARY_USERNAMES.map(value => [{ Name: 'Fuck Off', Username: value }, NAME_NOT_ALLOWED]),
  ];
  for (const [changes, message] of cases) {
    const { saved, alerts } = await tryEditProfile(changes);
    assert.deepEqual(alerts, [['Pick something else', message]], JSON.stringify(changes));
    assert.equal(saved.length, 0, JSON.stringify(changes));
  }
});

// Only the app checks this, not the database: a slur split across the @username and the name is refused too.
test('edit profile: a slur split across the username and the name is refused', async () => {
  for (const [username, name] of [['the_nig', 'Ger Bob'], ['ret', 'Ard'], ['tow', 'Elhead'], ['n_i_g', 'G E R']]) {
    const { saved, alerts } = await tryEditProfile({ Username: username, Name: name });
    assert.deepEqual(alerts, [['Pick something else', WORD_NOT_ALLOWED]], `${username} + ${name}`);
    assert.equal(saved.length, 0, `${username} + ${name}`);
  }
  // The name is still checked on its own too: joined to "al_x", the spaced-out slur "K I K E" would slip through.
  const edited = await tryEditProfile({ Username: 'al_x', Name: 'K I K E' });
  assert.deepEqual([edited.alerts, edited.saved.length], [[['Pick something else', WORD_NOT_ALLOWED]], 0]);
  // Swearing split across them is fine: the name may swear anyway.
  const { saved, alerts } = await tryEditProfile({ Username: 'big_fu', Name: 'Ck Off' });
  assert.deepEqual([alerts, saved.length], [[], 1]);
});

const birthday = loadScreen('src/components/BirthdayForm.tsx', { '@/lib/birthday': { setBirthday() {} } }).exports.checkBirthday;
const today = new Date(2026, 10, 4);
for (const [label, day, month, year, valid] of [
  ['empty', '', '', '', false], ['zero', '0', '1', '2000', false], ['negative', '-1', '1', '2000', false],
  ['huge', '999999999', '1', '2000', false], ['emoji', '👀', '1', '2000', false],
  ['invalid month', '1', '13', '2000', false], ['invalid day', '31', '4', '2000', false],
  ['non-leap February', '29', '2', '2001', false], ['leap February', '29', '2', '2000', true],
  ['future', '5', '11', '2026', false], ['under 13', '5', '11', '2013', false],
  ['exactly 13', '4', '11', '2013', true], ['over 100', '3', '11', '1926', false], ['exactly 100', '4', '11', '1926', true],
]) test(`birthday validates ${label}`, () => assert.equal(birthday(day, month, year, today) === null, valid));

// 📤 A new profile picture starts uploading as soon as it's picked (lib/preupload.ts), so Save only has to save the
// profile. F14.
test('edit profile: picking a photo starts its upload before Save is tapped; Save uses it', async () => {
  const options = [];
  const { screen, saved } = editProfileHarness({
    'expo-image-picker': { launchImageLibraryAsync: async () => ({ canceled: false, assets: [{ uri: 'file:///new-me.jpg' }] }) },
    '@/components/Overlays': { useOverlays: () => ({ showToast() {}, showOptions: value => options.push(value) }) },
  });
  const tree = await renderScreen(screen);
  try {
    await act(() => tree.root.findAllByType('Pressable').find(node => node.props.accessibilityLabel === 'Change profile picture').props.onPress());
    await act(() => options.at(-1).options.find(choice => /camera roll/.test(choice.label)).onPress());
    assert.deepEqual(JSON.parse(JSON.stringify(screen.calls.preupload.prepareAvatar)), [['alice', 'file:///new-me.jpg']]);
    assert.equal(saved.length, 0, 'nothing saved before Save');
    await act(() => button(tree, 'Save').props.onPress());
    assert.equal(saved.length, 1);
    assert.equal(saved[0].avatar_path, 'alice/early-avatar.jpg');
    // The same upload: not started again at Save.
    assert.equal(screen.calls.preupload.prepareAvatar.length, 1);
  } finally { await unmount(tree); }
});

// Review R3: the early upload of a photo picked in a dead spot failed, and every Save after that failed straight
// away ("Can't reach the internet") because it waited on the same failed upload again. Save now tries it again.
test('edit profile: a photo whose early upload failed is uploaded again at Save, and the profile is saved', async () => {
  const options = [];
  const ready = [];
  const failedUpload = Promise.reject(new Error('Network request failed'));
  failedUpload.catch(() => {});
  const { screen, saved } = editProfileHarness({
    'expo-image-picker': { launchImageLibraryAsync: async () => ({ canceled: false, assets: [{ uri: 'file:///dead-spot.jpg' }] }) },
    '@/components/Overlays': { useOverlays: () => ({ showToast() {}, showOptions: value => options.push(value) }) },
    '@/lib/preupload': {
      prepareAvatar: (owner, uri) => ({ owner, uri, path: `${owner}/early-avatar.jpg`, done: failedUpload, state: 'uploading', failed: true }),
      avatarReady: (avatar) => { ready.push(avatar.uri); return Promise.resolve(avatar.path); },
      discardAvatar() {}, markAvatarUsed() {},
    },
  });
  const tree = await renderScreen(screen);
  try {
    await act(() => tree.root.findAllByType('Pressable').find(node => node.props.accessibilityLabel === 'Change profile picture').props.onPress());
    await act(() => options.at(-1).options.find(choice => /camera roll/.test(choice.label)).onPress());
    await act(() => button(tree, 'Save').props.onPress());
    assert.deepEqual(ready, ['file:///dead-spot.jpg']);
    assert.deepEqual(screen.calls.alerts, []);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].avatar_path, 'alice/early-avatar.jpg');
  } finally { await unmount(tree); }
});

test('edit profile: a picked photo that is not saved is thrown away when you leave', async () => {
  const options = [];
  const { screen } = editProfileHarness({
    'expo-image-picker': { launchImageLibraryAsync: async () => ({ canceled: false, assets: [{ uri: 'file:///maybe.jpg' }] }) },
    '@/components/Overlays': { useOverlays: () => ({ showToast() {}, showOptions: value => options.push(value) }) },
  });
  const tree = await renderScreen(screen);
  await act(() => tree.root.findAllByType('Pressable').find(node => node.props.accessibilityLabel === 'Change profile picture').props.onPress());
  await act(() => options.at(-1).options.find(choice => /camera roll/.test(choice.label)).onPress());
  await unmount(tree);
  const thrown = screen.calls.preupload.discardAvatar.map(([avatar]) => avatar?.uri).filter(Boolean);
  assert.deepEqual(thrown, ['file:///maybe.jpg']);
});

// 🔒 Who is private (the owner, 19 Dec 2026): only with NO birthday saved is the switch on Edit profile on and
// locked, with the reason; your own saved choice is sent back unchanged. Under 18 starts private but can choose.
test('edit profile: no birthday – the Private account switch is on and locked, and says why', async () => {
  const { screen, saved } = editProfileHarness({ '@/lib/myBirthday': { useMyBirthday: () => null } });
  const tree = await renderScreen(screen);
  try {
    const toggle = tree.root.findAll(node => node.type === 'Switch' && node.props.accessibilityLabel === 'Private account')[0];
    assert.deepEqual([toggle.props.value, toggle.props.disabled], [true, true]);
    assert.match(textOf(tree.root), /Always on until you add your birthday/);
    await act(() => button(tree, 'Save').props.onPress());
    assert.equal(saved[0].is_private, false, 'the saved choice is kept for when a birthday is added');
  } finally { await unmount(tree); }
});

test('edit profile: under 18 – the switch shows your own choice, is not locked, and you can turn it off', async () => {
  const { screen, saved } = editProfileHarness({
    '@/lib/myBirthday': { useMyBirthday: () => '2012-05-05' },
    // A teen starts private (the server turned the switch on when the birthday was saved).
    '@/lib/auth': { useMe: () => ({ userId: 'alice', profile: { id: 'alice', username: 'alice', display_name: 'Alice', bio: '', is_private: true, avatar_path: null }, setProfile() {} }) },
  });
  const tree = await renderScreen(screen);
  try {
    const toggle = () => tree.root.findAll(node => node.type === 'Switch' && node.props.accessibilityLabel === 'Private account')[0];
    assert.deepEqual([toggle().props.value, !!toggle().props.disabled], [true, false]);
    assert.doesNotMatch(textOf(tree.root), /Always on/);
    // 🔓 Turning it off asks first. "Keep private" leaves it on.
    await act(() => toggle().props.onValueChange(false));
    assert.equal(screen.calls.alerts.length, 1);
    const [title, , buttons] = screen.calls.alerts[0];
    assert.equal(title, 'Make your account public?');
    assert.equal(buttons.map(choice => choice.text).join(' | '), 'Keep private | Make public');
    assert.equal(toggle().props.value, true);
    await act(() => buttons[0].onPress?.());
    assert.equal(toggle().props.value, true, '"Keep private" changes nothing');
    // "Make public" turns it off (saved with the rest on Save).
    await act(() => toggle().props.onValueChange(false));
    await act(() => screen.calls.alerts[1][2][1].onPress());
    assert.equal(toggle().props.value, false);
    await act(() => button(tree, 'Save').props.onPress());
    assert.equal(saved[0].is_private, false, 'the teen chose public, and it is saved');
  } finally { await unmount(tree); }
});

test('edit profile: 18 or over – the Private account switch is your own choice', async () => {
  const { screen, saved } = editProfileHarness({ '@/lib/myBirthday': { useMyBirthday: () => '1999-05-05' } });
  const tree = await renderScreen(screen);
  try {
    const toggle = tree.root.findAll(node => node.type === 'Switch' && node.props.accessibilityLabel === 'Private account')[0];
    assert.deepEqual([toggle.props.value, !!toggle.props.disabled], [false, false]);
    await act(() => toggle.props.onValueChange(true));
    await act(() => button(tree, 'Save').props.onPress());
    assert.equal(saved[0].is_private, true);
    assert.equal(screen.calls.alerts.length, 0, 'no "are you sure?" for an adult');
  } finally { await unmount(tree); }
});

test('edit profile: the birthday is not known yet – turning Private account off asks first', async () => {
  const { screen } = editProfileHarness({
    '@/lib/myBirthday': { useMyBirthday: () => undefined },
    '@/lib/auth': { useMe: () => ({ userId: 'alice', profile: { id: 'alice', username: 'alice', display_name: 'Alice', bio: '', is_private: true, avatar_path: null }, setProfile() {} }) },
  });
  const tree = await renderScreen(screen);
  try {
    const toggle = () => tree.root.findAll(node => node.type === 'Switch' && node.props.accessibilityLabel === 'Private account')[0];
    await act(() => toggle().props.onValueChange(false));
    assert.equal(screen.calls.alerts.length, 1);
    assert.equal(screen.calls.alerts[0][0], 'Make your account public?');
    assert.equal(toggle().props.value, true);
  } finally { await unmount(tree); }
});
