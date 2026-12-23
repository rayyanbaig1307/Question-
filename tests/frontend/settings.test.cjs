const test = require('node:test');
const assert = require('node:assert/strict');
const { React, loadScreen, renderScreen, act, option, unmount, textOf, host } = require('./harness.cjs');

// `app`: what the app download itself says about its version (expo-application's native part), or null when it
// isn't there; `environment`: 'storeClient' in Expo Go, 'standalone' in a real download; `configVersion`: the
// version in the app settings an update carries.
// `birthday`: your saved birthday – an adult's unless a test says otherwise (null = none saved, and only then is the
// Private account switch locked on).
function settingsHarness({ birthday = '1990-01-01', delayWrite = false, delayLocation = false, signOut = async () => {}, deleteAccount, refreshProfile, storePlus = false, plus = storePlus, app = null, environment = 'standalone', configVersion } = {}) {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  // `signedIn` is who the phone is logged in as right now (it can change while a request is still running).
  const state = { profile: { id: 'alice', username: 'alice', display_name: 'Alice', is_private: true, location_sharing: false, hit_ups_from: 'everyone' }, options: [], writes: 0, deleted: [], signedIn: 'alice', refreshes: 0, routes: [], prefetched: [], shared: [] };
  const saved = { ...state.profile };
  const screen = loadScreen('src/app/(app)/settings.tsx', {
    expo: { reloadAppAsync: async () => {}, requireOptionalNativeModule: name => (name === 'ExpoApplication' ? app : null) },
    'expo-constants': { __esModule: true, default: { expoConfig: { version: configVersion }, executionEnvironment: environment }, ExecutionEnvironment: { Bare: 'bare', Standalone: 'standalone', StoreClient: 'storeClient' } },
    'expo-router': { router: { push(route) { state.routes.push(route); } }, useFocusEffect: callback => React.useEffect(callback, [callback]) },
    '@/components/BirthdayForm': { formatBirthday: value => value },
    '@/components/DeleteAccountCheck': { DeleteAccountCheck: host('DeleteAccountCheck') },
    '@/components/Overlays': { useOverlays: () => ({ showToast() {}, showOptions: value => state.options.push(value) }) },
    '@/lib/auth': { useMe: () => { const [profile, set] = React.useState(state.profile); return { userId: 'alice', profile, setProfile: value => { state.profile = value; set(value); }, signOut, currentUserId: () => state.signedIn, refreshProfile: refreshProfile ? () => refreshProfile(state, saved) : async () => { state.refreshes++; return { ...saved }; } }; } },
    '@/lib/birthday': { fetchMyBirthday: async () => birthday },
    // "Invite friends" opens the share sheet straight away. Settings no longer loads an invite code early.
    '@/lib/invite': { inviteFriends: async username => { state.shared.push(username); }, prefetchInviteCode: me => state.prefetched.push(me) },
    '@/lib/legal': { contactEmail: () => null }, '@/lib/legalDocs': { LEGAL_DOCS: { terms: '' } },
    '@/lib/location': { setLocationSharing: async (_id, share) => { if (share && delayLocation) await pending; return { ...saved, location_sharing: share }; } },
    '@/lib/notificationPrefs': { ALL_ON: {}, fetchNotificationPrefs: async () => ({ messages: true, drops: true }), saveNotificationPrefs: async () => {} },
    '@/lib/notifications': { scheduleDropNotifications: async () => {} },
    '@/lib/profiles': { deleteMyAccount: async (...args) => { state.deleted.push(args); if (deleteAccount) await deleteAccount(); }, updateMyProfile: async (_id, changes) => { if (++state.writes === 1 && delayWrite) await pending; Object.assign(saved, changes); return { ...saved }; } },
    // Peekaboo+: `storePlus` = the App Store says you're paying; `plus` = you have Plus (the App Store or the
    // server). Delete account then warns about Apple billing.
    '@/lib/plus': {
      usePlus: () => plus, useStorePlus: () => storePlus,
      MANAGE_SUBSCRIPTION_URL: 'https://apps.apple.com/account/subscriptions',
      openManageSubscription: async () => { state.managed++; },
    },
  });
  // Links the screen opens, and how often Apple's subscriptions sheet was opened.
  state.opened = [];
  state.managed = 0;
  screen.modules['react-native'].Linking = { openURL: async url => { state.opened.push(url); } };
  return { screen, state, saved, release };
}

test('"Invite friends" opens the share sheet straight away (no invite page, no code), and Settings loads no invite code', async () => {
  const fixture = settingsHarness();
  const tree = await renderScreen(fixture.screen);
  try {
    assert.deepEqual(fixture.state.prefetched, [], 'nothing to load: invites are just your username now');
    assert.match(textOf(tree.root), /Send your username and the App Store link/);
    assert.doesNotMatch(textOf(tree.root), /code/i);
    await act(() => option(tree, 'Invite friends').props.onPress());
    assert.deepEqual(fixture.state.shared, ['alice']);
    assert.deepEqual(fixture.state.routes, []);
  } finally { await unmount(tree); }
});

test('the last private-account choice wins even if the first save is delayed', async () => {
  const fixture = settingsHarness({ delayWrite: true });
  const tree = await renderScreen(fixture.screen);
  try {
    const toggle = tree.root.findAllByType('Switch')[0].props.onValueChange;
    let a, b;
    await act(async () => { a = toggle(false); b = toggle(true); await Promise.resolve(); });
    fixture.release();
    await act(() => Promise.all([a, b]));
    assert.equal(fixture.saved.is_private, true, 'an older make-public response must not undo the later private choice');
    assert.equal(fixture.state.profile.is_private, true);
  } finally { fixture.release(); await unmount(tree); }
});

test('the last hit-up audience choice wins when saves complete out of order', async () => {
  const fixture = settingsHarness({ delayWrite: true });
  const tree = await renderScreen(fixture.screen);
  try {
    await act(() => option(tree, 'Who can hit me up').props.onPress());
    let a, b;
    await act(async () => {
      a = fixture.state.options[0].options.find(item => item.label.startsWith('Friends of friends')).onPress();
      b = fixture.state.options[0].options.find(item => item.label.startsWith('Nobody')).onPress();
      await Promise.resolve();
    });
    fixture.release();
    await act(() => Promise.all([a, b]));
    assert.equal(fixture.saved.hit_ups_from, 'nobody');
    assert.equal(fixture.state.profile.hit_ups_from, 'nobody');
  } finally { fixture.release(); await unmount(tree); }
});

test('Settings ignores an old show-location response after the user chooses Hide', async () => {
  const fixture = settingsHarness({ delayLocation: true });
  const tree = await renderScreen(fixture.screen);
  try {
    const toggle = tree.root.findAllByType('Switch')[1].props.onValueChange;
    let a;
    await act(async () => { a = toggle(false); await Promise.resolve(); });
    await act(() => toggle(true));
    fixture.release();
    await act(() => a);
    assert.equal(fixture.state.profile.location_sharing, false);
  } finally { fixture.release(); await unmount(tree); }
});

test('a failed confirmed logout in Settings is explained without an unhandled rejection', async () => {
  const fixture = settingsHarness({ signOut: async () => { throw new Error('Simulated logout timeout'); } });
  const tree = await renderScreen(fixture.screen);
  try {
    await act(() => option(tree, 'Log out').props.onPress());
    const confirm = fixture.screen.calls.alerts[0][2].find(item => item.text === 'Log out');
    await act(() => confirm.onPress());
    assert.equal(fixture.screen.calls.alerts[1][0], 'Could not log out');
  } finally { await unmount(tree); }
});

// The last step: the box where you type your username and DELETE (components/DeleteAccountCheck.tsx).
const typeCheck = tree => tree.root.findAllByType('DeleteAccountCheck')[0];

async function deleteCallback(tree, screen) {
  await act(() => option(tree, 'Delete account').props.onPress());
  assert.equal(typeCheck(tree).props.visible, false, 'not before the first warning');
  await act(() => screen.calls.alerts[0][2].find(item => item.text === 'Delete').onPress());
  assert.equal(typeCheck(tree).props.visible, true, 'Delete opens the type-to-delete box');
  assert.equal(typeCheck(tree).props.username, 'alice');
  assert.equal(screen.calls.alerts.length, 1, 'no second pop-up: the box takes its place');
  return typeCheck(tree).props.onConfirm;
}

test('Delete account: Delete opens the type-to-delete box; Keep my account closes it and deletes nothing', async () => {
  const fixture = settingsHarness();
  const tree = await renderScreen(fixture.screen);
  try {
    await deleteCallback(tree, fixture.screen);
    await act(() => typeCheck(tree).props.onCancel());
    assert.equal(typeCheck(tree).props.visible, false);
    assert.equal(fixture.state.deleted.length, 0);
  } finally { await unmount(tree); }
});

test('an old native delete confirmation cannot delete a later signed-in account', async () => {
  const fixture = settingsHarness();
  const tree = await renderScreen(fixture.screen);
  const confirmed = await deleteCallback(tree, fixture.screen);
  await unmount(tree);
  await act(() => confirmed());
  assert.equal(fixture.state.deleted.length, 0, 'a native Alert can outlive Settings, so its callback must be cancelled');
});

// Like the real signOut(expectedUserId) in src/lib/auth.tsx: it refuses to log out anyone but the named account.
function boundSignOut(fixture, log) {
  return async (expected) => {
    log.push(expected);
    if (!expected || expected !== fixture.state.signedIn) throw new Error('The signed-in account changed. Open Settings and try again.');
    fixture.state.signedIn = null;
  };
}

test('an old deletion response cannot log out a later account', async () => {
  let release;
  const calls = [];
  const pending = new Promise(resolve => { release = resolve; });
  const fixture = settingsHarness({ deleteAccount: () => pending, signOut: (...args) => fixture.signOut(...args) });
  fixture.signOut = boundSignOut(fixture, calls);
  const tree = await renderScreen(fixture.screen);
  const confirmed = await deleteCallback(tree, fixture.screen);
  let deleting;
  await act(async () => { deleting = confirmed(); await Promise.resolve(); });
  await unmount(tree);
  // Alice's account is being deleted; meanwhile Bob logs in on this phone.
  fixture.state.signedIn = 'bob';
  release(); await act(() => deleting);
  assert.equal(fixture.state.signedIn, 'bob', 'Bob must stay logged in');
  assert.ok(calls.every(account => account === 'alice'), 'any logout after the deletion must name the deleted account only');
  assert.deepEqual(fixture.state.deleted[0], ['alice'], 'the deletion request must explicitly name the account that approved it');
});

test('a finished deletion still logs this phone out if you left Settings while it ran', async () => {
  let release;
  const calls = [];
  const pending = new Promise(resolve => { release = resolve; });
  const fixture = settingsHarness({ deleteAccount: () => pending, signOut: (...args) => fixture.signOut(...args) });
  fixture.signOut = boundSignOut(fixture, calls);
  const tree = await renderScreen(fixture.screen);
  const confirmed = await deleteCallback(tree, fixture.screen);
  let deleting;
  await act(async () => { deleting = confirmed(); await Promise.resolve(); });
  await unmount(tree); // the user goes back while the deletion is still running
  release(); await act(() => deleting);
  assert.deepEqual(calls, ['alice']);
  assert.equal(fixture.state.signedIn, null, 'the deleted account must not stay logged in on the phone');
});

test('a queued private-account choice is still saved after you leave Settings', async () => {
  const fixture = settingsHarness({ delayWrite: true });
  const tree = await renderScreen(fixture.screen);
  const toggle = tree.root.findAllByType('Switch')[0].props.onValueChange;
  let a, b;
  await act(async () => { a = toggle(false); b = toggle(true); await Promise.resolve(); });
  await unmount(tree); // Back pressed before the first save finished
  fixture.release();
  await act(() => Promise.allSettled([a, b]));
  assert.equal(fixture.state.writes, 2, 'both choices must be sent, in order');
  assert.equal(fixture.saved.is_private, true, 'the last choice (Private) must win');
  assert.equal(fixture.screen.calls.alerts.length, 0);
});

test('a queued hit-up choice is still saved after you leave Settings', async () => {
  const fixture = settingsHarness({ delayWrite: true });
  const tree = await renderScreen(fixture.screen);
  await act(() => option(tree, 'Who can hit me up').props.onPress());
  let a, b;
  await act(async () => {
    a = fixture.state.options[0].options.find(item => item.label.startsWith('Friends of friends')).onPress();
    b = fixture.state.options[0].options.find(item => item.label.startsWith('Nobody')).onPress();
    await Promise.resolve();
  });
  await unmount(tree);
  fixture.release();
  await act(() => Promise.allSettled([a, b]));
  assert.equal(fixture.saved.hit_ups_from, 'nobody');
});

test('a queued privacy choice is not sent once another account is logged in', async () => {
  const fixture = settingsHarness({ delayWrite: true });
  const tree = await renderScreen(fixture.screen);
  const toggle = tree.root.findAllByType('Switch')[0].props.onValueChange;
  let a, b;
  await act(async () => { a = toggle(false); b = toggle(true); await Promise.resolve(); });
  await unmount(tree);
  fixture.state.signedIn = 'bob';
  fixture.release();
  await act(() => Promise.allSettled([a, b]));
  assert.equal(fixture.state.writes, 1, 'the second choice belongs to Alice, so it must not be sent while Bob is logged in');
});

test('an old native logout confirmation cannot log out a later account', async () => {
  let loggedOut = 0;
  const fixture = settingsHarness({ signOut: async () => { loggedOut++; } });
  const tree = await renderScreen(fixture.screen);
  await act(() => option(tree, 'Log out').props.onPress());
  const confirmed = fixture.screen.calls.alerts[0][2].find(item => item.text === 'Log out').onPress;
  await unmount(tree); await act(() => confirmed());
  assert.equal(loggedOut, 0);
});

// Like the real refreshProfile in src/lib/auth.tsx: it reads the saved profile, and puts what it read into the
// app's copy of your profile (`state.appCopy`) when the answer arrives. The first read is slow (bad signal).
function slowFirstRefresh() {
  let release;
  const slow = new Promise(resolve => { release = resolve; });
  const refreshProfile = async (state, saved) => {
    const number = ++state.refreshes;
    const read = { ...saved };
    if (number === 1) await slow;
    state.appCopy = read;
    return read;
  };
  return { refreshProfile, release: () => release() };
}

test('after leaving Settings, an old profile refresh cannot put back an older privacy choice', async () => {
  const refresh = slowFirstRefresh();
  const fixture = settingsHarness({ delayWrite: true, refreshProfile: refresh.refreshProfile });
  const tree = await renderScreen(fixture.screen);
  const toggle = tree.root.findAllByType('Switch')[0].props.onValueChange;
  let a, b;
  await act(async () => { a = toggle(false); b = toggle(true); await Promise.resolve(); });
  await unmount(tree); // Back pressed before the first save finished
  fixture.release(); // the first save (Public) arrives…
  await act(async () => { for (let i = 0; i < 50; i++) await Promise.resolve(); });
  refresh.release(); // …and only now the slow refresh that read "Public" comes back
  await act(() => Promise.allSettled([a, b]));
  assert.equal(fixture.saved.is_private, true, 'the last choice (Private) is saved');
  assert.equal(fixture.state.appCopy?.is_private, true, "the app's copy of the profile must show the last choice too");
  assert.equal(fixture.screen.calls.alerts.length, 0);
});

test('Settings rows that only hold a switch are not marked as disabled (screen readers would say so)', async () => {
  const fixture = settingsHarness();
  const tree = await renderScreen(fixture.screen);
  try {
    const switches = tree.root.findAllByType('Switch');
    assert.ok(switches.length >= 7, 'every switch row is on the page');
    for (const row of tree.root.findAllByType('Pressable')) {
      assert.notEqual(row.props.disabled, true, `a disabled row: ${row.findAllByType('Text').map(text => text.props.children).join(' / ')}`);
    }
    // Every switch still works on its own.
    for (const item of switches) assert.equal(typeof item.props.onValueChange, 'function');
  } finally { await unmount(tree); }
});

const BILLING = 'If you pay for Peekaboo+, Apple keeps billing you until you cancel it. Please cancel it first.';

test('Delete account warns a Peekaboo+ subscriber that Apple keeps billing, and opens Apple\'s subscriptions', async () => {
  const fixture = settingsHarness({ storePlus: true });
  const tree = await renderScreen(fixture.screen);
  try {
    await act(() => option(tree, 'Delete account').props.onPress());
    const [title, message, buttons] = fixture.screen.calls.alerts[0];
    assert.equal(title, 'Delete your account?');
    assert.ok(message.endsWith(`\n\n${BILLING}`), message);
    assert.deepEqual(Array.from(buttons, item => item.text), ['Manage subscription', 'Cancel', 'Delete']);
    await act(() => buttons.find(item => item.text === 'Manage subscription').onPress());
    assert.equal(fixture.state.managed, 1, 'Manage subscription opens Apple\'s subscriptions');
    assert.equal(fixture.state.deleted.length, 0, 'opening Apple\'s subscriptions never deletes anything');
    assert.equal(fixture.screen.calls.alerts.length, 1, 'no second warning until Delete is tapped');
    // Delete still works after the warning.
    await act(() => buttons.find(item => item.text === 'Delete').onPress());
    await act(() => typeCheck(tree).props.onConfirm());
    assert.deepEqual(fixture.state.deleted, [['alice']]);
  } finally { await unmount(tree); }
});

test('Delete account also warns when only the server knows about your Peekaboo+ (bought on another phone)', async () => {
  const fixture = settingsHarness({ storePlus: false, plus: true });
  const tree = await renderScreen(fixture.screen);
  try {
    await act(() => option(tree, 'Delete account').props.onPress());
    const [, message, buttons] = fixture.screen.calls.alerts[0];
    assert.ok(message.endsWith(`\n\n${BILLING}`), message);
    assert.deepEqual(Array.from(buttons, item => item.text), ['Manage subscription', 'Cancel', 'Delete']);
  } finally { await unmount(tree); }
});

test('Delete account says nothing about billing without Peekaboo+', async () => {
  const fixture = settingsHarness({ storePlus: false });
  const tree = await renderScreen(fixture.screen);
  try {
    await act(() => option(tree, 'Delete account').props.onPress());
    const [, message, buttons] = fixture.screen.calls.alerts[0];
    assert.doesNotMatch(message, /billing/);
    assert.deepEqual(Array.from(buttons, item => item.text), ['Cancel', 'Delete']);
  } finally { await unmount(tree); }
});

// The version at the bottom of Settings. An update sent over the air carries the newest app settings (1.1.0), and
// it also reaches older downloads (App Store build 10 is 1.0.0): Settings must show the download's own version
// and build number, so the owner can tell an old download from the new one.
test('Settings shows the version of the download itself, not the one an update carries', async () => {
  const footer = tree => tree.root.findAllByType('Text').map(textOf).find(text => text.includes('made with'));
  const cases = [
    [{ app: { nativeApplicationVersion: '1.0.0', nativeBuildVersion: '10' }, configVersion: '1.1.0' }, 'Peekaboo 1.0.0 (10) · made with 💛'],
    [{ app: { nativeApplicationVersion: '1.1.0', nativeBuildVersion: '11' }, configVersion: '1.1.0' }, 'Peekaboo 1.1.0 (11) · made with 💛'],
    [{ app: { nativeApplicationVersion: '1.0.0', nativeBuildVersion: null }, configVersion: '1.1.0' }, 'Peekaboo 1.0.0 · made with 💛'],
    // No native part to ask (very old download): the update's version, as before.
    [{ app: null, configVersion: '1.1.0' }, 'Peekaboo 1.1.0 · made with 💛'],
    // Expo Go answers with its own version, not Peekaboo's: the update's version.
    [{ app: { nativeApplicationVersion: '58.0.2', nativeBuildVersion: '400' }, environment: 'storeClient', configVersion: '1.1.0' }, 'Peekaboo 1.1.0 · made with 💛'],
  ];
  for (const [options, expected] of cases) {
    const fixture = settingsHarness(options);
    const tree = await renderScreen(fixture.screen);
    try {
      assert.equal(footer(tree), expected);
    } finally { await unmount(tree); }
  }
});

// ---------------------------------------------------------------------------
// 🌫️ Rough area: "Only my rough area", next to "Hide me on the map" (src/lib/worldMap.ts).
// ---------------------------------------------------------------------------
function roughHarness(settings, { save } = {}) {
  const fixture = settingsHarness();
  const calls = { saved: [] };
  let shown = settings;
  let redraw = () => {};
  // (The screen already holds this stand-in, so its parts are swapped, not the whole thing.)
  Object.assign(fixture.screen.modules['@/lib/worldMap'], {
    useLocationSettings: () => { const [, set] = React.useState(0); redraw = () => set(n => n + 1); return { settings: shown, setSettings: next => { shown = next; redraw(); }, reload() {} }; },
    setRoughArea: async (...args) => { calls.saved.push(args); if (save) return save(...args); return args[1]; },
  });
  return { ...fixture, calls, now: () => shown };
}
const roughSwitch = tree => tree.root.findAllByType('Switch').find(node => node.props.accessibilityLabel === 'Only my rough area');

test('Settings: no rough-area switch until the server has it', async () => {
  const { screen } = roughHarness(null);
  const tree = await renderScreen(screen);
  try { assert.equal(roughSwitch(tree), undefined); } finally { await unmount(tree); }
});

test('Settings: an adult switches rough area on and off; a save that fails puts it back', async () => {
  let fail = false;
  const { screen, calls, now } = roughHarness({ roughArea: false, canChoose: true }, { save: async (_me, rough) => { if (fail) throw new Error('offline'); return rough; } });
  const tree = await renderScreen(screen);
  try {
    assert.equal(roughSwitch(tree).props.value, false);
    assert.ok(textOf(tree.toJSON()).includes('Off: friends see your exact spot'));
    assert.ok(textOf(tree.toJSON()).indexOf('Hide me on the map') < textOf(tree.toJSON()).indexOf('Only my rough area'), 'right after the hide switch');
    await act(() => roughSwitch(tree).props.onValueChange(true));
    assert.deepEqual(JSON.parse(JSON.stringify(calls.saved)), [['alice', true, false]]);
    assert.equal(roughSwitch(tree).props.value, true);
    assert.ok(textOf(tree.toJSON()).includes('On: friends see a soft area about 2 km wide, not your exact spot'));
    fail = true;
    await act(() => roughSwitch(tree).props.onValueChange(false));
    assert.equal(now().roughArea, true, 'put back');
    assert.equal(screen.calls.alerts.at(-1)[0], 'Could not save');
  } finally { await unmount(tree); }
});

test('Settings: under 18 the switch is on and can\'t be changed, and it says why', async () => {
  const { screen } = roughHarness({ roughArea: true, canChoose: false });
  const tree = await renderScreen(screen);
  try {
    assert.deepEqual([roughSwitch(tree).props.value, roughSwitch(tree).props.disabled], [true, true]);
    assert.ok(textOf(tree.toJSON()).includes("That's how it is for everyone under 18."));
  } finally { await unmount(tree); }
});

// The owner (1 Dec): "allow users to change their date of birth if they made a mistake when first signing up".
// The owner (16 Dec): "Make birthday button just have birthday on it" – only the word, with or without a date saved.
test('Birthday row: just the word "Birthday"; with a date saved it opens the change screen, with none "add your birthday"', async () => {
  const saved = settingsHarness();
  Object.assign(saved.screen.modules['@/lib/birthday'], { fetchMyBirthday: async () => '2005-03-04' });
  let tree = await renderScreen(saved.screen);
  await act(() => new Promise(resolve => setTimeout(resolve, 0)));
  try {
    assert.equal(textOf(option(tree, 'Birthday')), 'Birthday');
    await act(() => option(tree, 'Birthday').props.onPress());
    assert.deepEqual(JSON.parse(JSON.stringify(saved.state.routes)), [{ pathname: '/birthday', params: { change: '1' } }]);
  } finally { await unmount(tree); }
  const none = settingsHarness({ birthday: null });
  tree = await renderScreen(none.screen);
  await act(() => new Promise(resolve => setTimeout(resolve, 0)));
  try {
    assert.equal(textOf(option(tree, 'Birthday')), 'Birthday');
    await act(() => option(tree, 'Birthday').props.onPress());
    assert.deepEqual(none.state.routes, ['/birthday']);
  } finally { await unmount(tree); }
});

test('there is no "Scratch to reveal drops" switch any more', async () => {
  const fixture = settingsHarness();
  const tree = await renderScreen(fixture.screen);
  try {
    assert.doesNotMatch(textOf(tree.root), /scratch/i);
    assert.match(textOf(tree.root), /Group Peek/);
  } finally { await unmount(tree); }
});


// 🔔 The owner (2 Dec): most people never allowed notifications. Switching one ON in Settings now asks the phone if
// it never was asked, and says so when they are turned off for Peekaboo in the phone's Settings.
test('turning a notification switch on asks the phone when needed, and says when notifications are blocked on the phone', async () => {
  for (const [access, alerted] of [['granted', false], ['blocked', true], ['none', false]]) {
    const fixture = settingsHarness();
    const wanted = [];
    const dropAlerts = [];
    Object.assign(fixture.screen.modules['@/lib/notificationAsk'], { wantNotifications: async (me) => { wanted.push(me); return access; } });
    Object.assign(fixture.screen.modules['@/lib/notifications'], { scheduleDropNotifications: async (...args) => { dropAlerts.push(args); } });
    const tree = await renderScreen(fixture.screen);
    await act(() => new Promise(resolve => setTimeout(resolve, 0)));
    try {
      // The switch in the "Follow requests and new followers" row.
      const switches = () => [tree.root.findAll(node => node.props.title === 'Follow requests and new followers' && node.props.right)[0].findByType('Switch')];
      // Switching one OFF never asks the phone anything.
      await act(() => switches()[0].props.onValueChange(false));
      await act(() => new Promise(resolve => setTimeout(resolve, 0)));
      assert.deepEqual(wanted, [], access);
      assert.equal(fixture.screen.calls.alerts.length, 0, access);
      // Switching it ON does.
      await act(() => switches()[0].props.onValueChange(true));
      await act(() => new Promise(resolve => setTimeout(resolve, 0)));
      assert.deepEqual(wanted, ['alice'], access);
      assert.equal(fixture.screen.calls.alerts.length, alerted ? 1 : 0, access);
      assert.deepEqual(dropAlerts, [], 'this switch is not the drop alerts one');
      if (alerted) {
        const [title, body, buttons] = fixture.screen.calls.alerts[0];
        assert.equal(title, 'Notifications are off on this phone');
        assert.match(body, /phone's Settings/);
        assert.equal(buttons.map(choice => choice.text).join(' | '), 'Not now | Open Settings');
      }
    } finally { await unmount(tree); }
  }
});

// 🔒 Who is private (the owner, 19 Dec 2026; 20270216000000_teens_private_by_default.sql): only with NO birthday
// saved is the switch locked on. Under 18 starts with the switch on (the server does that), and can turn it off.
const privateRow = tree => tree.root.findAll(node => node.props && node.props.title === 'Private account')[0];
const privateSwitch = tree => tree.root.findAll(node => node.type === 'Switch' && node.props.accessibilityLabel === 'Private account')[0];

test('Settings: no birthday saved – the Private account switch is on, locked, and says why (the saved choice is kept)', async () => {
  const fixture = settingsHarness({ birthday: null });
  fixture.state.profile.is_private = false;
  fixture.saved.is_private = false;
  const tree = await renderScreen(fixture.screen);
  await act(() => new Promise(resolve => setTimeout(resolve, 0)));
  try {
    assert.deepEqual([privateSwitch(tree).props.value, privateSwitch(tree).props.disabled], [true, true]);
    assert.match(privateRow(tree).props.subtitle, /^Always on until you add your birthday/);
    // Even if the switch were pressed, nothing is saved.
    await act(() => privateSwitch(tree).props.onValueChange(false));
    assert.equal(fixture.state.writes, 0);
    assert.equal(fixture.saved.is_private, false, 'the saved choice is not changed');
  } finally { await unmount(tree); }
});

test('Settings: under 18 – the switch is not locked: it shows your own choice and you can turn it off (go public)', async () => {
  // A teen starts private (the server turned the switch on when the birthday was saved).
  const fixture = settingsHarness({ birthday: '2011-06-01' });
  fixture.state.profile.is_private = true;
  fixture.saved.is_private = true;
  const tree = await renderScreen(fixture.screen);
  await act(() => new Promise(resolve => setTimeout(resolve, 0)));
  try {
    assert.deepEqual([privateSwitch(tree).props.value, !!privateSwitch(tree).props.disabled], [true, false]);
    assert.doesNotMatch(privateRow(tree).props.subtitle, /Always on/);
    assert.doesNotMatch(textOf(tree.root), /Always on for everyone under 18/);
    // 🔓 Turning it off asks first ("Make your account public?"). "Keep private" changes nothing.
    await act(() => privateSwitch(tree).props.onValueChange(false));
    await act(() => new Promise(resolve => setTimeout(resolve, 0)));
    assert.equal(fixture.screen.calls.alerts.length, 1);
    const [title, body, buttons] = fixture.screen.calls.alerts[0];
    assert.equal(title, 'Make your account public?');
    assert.match(body, /^Anyone on Peekaboo will be able to see the posts you share with everyone/);
    assert.match(body, /People still need your OK to follow you/);
    assert.equal(buttons.map(choice => choice.text).join(' | '), 'Keep private | Make public');
    assert.equal(buttons[0].style, 'cancel');
    assert.equal(fixture.state.writes, 0, 'nothing saved before an answer');
    assert.equal(privateSwitch(tree).props.value, true, 'the switch stays on while asking');
    await act(() => buttons[0].onPress?.());
    assert.equal(fixture.state.writes, 0, '"Keep private" saves nothing');
    assert.equal(fixture.saved.is_private, true);
    // "Make public" saves it.
    await act(() => privateSwitch(tree).props.onValueChange(false));
    await act(() => fixture.screen.calls.alerts[1][2][1].onPress());
    await act(() => new Promise(resolve => setTimeout(resolve, 0)));
    assert.equal(fixture.saved.is_private, false, 'the teen chose public, and it is saved');
    assert.equal(privateSwitch(tree).props.value, false);
  } finally { await unmount(tree); }
});

test('Settings: under 18 with the switch already off – it shows off, not locked on', async () => {
  const fixture = settingsHarness({ birthday: '2011-06-01' });
  fixture.state.profile.is_private = false;
  fixture.saved.is_private = false;
  const tree = await renderScreen(fixture.screen);
  await act(() => new Promise(resolve => setTimeout(resolve, 0)));
  try {
    assert.deepEqual([privateSwitch(tree).props.value, !!privateSwitch(tree).props.disabled], [false, false]);
    assert.match(privateRow(tree).props.subtitle, /^New followers need your OK/);
    await act(() => privateSwitch(tree).props.onValueChange(true));
    assert.equal(fixture.saved.is_private, true, 'and they can turn it back on');
  } finally { await unmount(tree); }
});

test('Settings: 18 or over – the Private account switch is your own choice, as before', async () => {
  const fixture = settingsHarness({ birthday: '2000-01-01' });
  fixture.state.profile.is_private = false;
  fixture.saved.is_private = false;
  const tree = await renderScreen(fixture.screen);
  await act(() => new Promise(resolve => setTimeout(resolve, 0)));
  try {
    assert.deepEqual([privateSwitch(tree).props.value, !!privateSwitch(tree).props.disabled], [false, false]);
    assert.match(privateRow(tree).props.subtitle, /^New followers need your OK/);
    await act(() => privateSwitch(tree).props.onValueChange(true));
    assert.equal(fixture.saved.is_private, true);
    // Turning it off again: no "are you sure?" for an adult.
    await act(() => privateSwitch(tree).props.onValueChange(false));
    await act(() => new Promise(resolve => setTimeout(resolve, 0)));
    assert.equal(fixture.saved.is_private, false);
    assert.equal(fixture.screen.calls.alerts.length, 0);
  } finally { await unmount(tree); }
});

test('Settings: the birthday could not be loaded – turning Private account off still asks first (a teen is never made public without it)', async () => {
  const fixture = settingsHarness();
  Object.assign(fixture.screen.modules['@/lib/birthday'], { fetchMyBirthday: async () => { throw new Error('no signal'); } });
  fixture.state.profile.is_private = true;
  fixture.saved.is_private = true;
  const tree = await renderScreen(fixture.screen);
  await act(() => new Promise(resolve => setTimeout(resolve, 0)));
  try {
    await act(() => privateSwitch(tree).props.onValueChange(false));
    assert.equal(fixture.screen.calls.alerts.length, 1);
    assert.equal(fixture.screen.calls.alerts[0][0], 'Make your account public?');
    assert.equal(fixture.state.writes, 0, 'nothing saved before an answer');
  } finally { await unmount(tree); }
});
