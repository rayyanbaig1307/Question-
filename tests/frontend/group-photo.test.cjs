const test = require('node:test');
const assert = require('node:assert/strict');
const { React, loadScreen, renderScreen, act, button, unmount, host, textOf, readSource } = require('./harness.cjs');

// 📷 A group's own picture (the owner, 8 Dec 2026: "give the ability for group chats to have their own profile
// pictures"). It used to be only in the group chat's ••• menu. Now also: hold a group on Chat (chat-list.test.cjs),
// "Add a group photo" when you make or edit a group, and a tap on the picture on the group's info screen.
// The server (set_group_photo) lets ANY member change it, so every member is offered it.

const flushAll = () => act(() => new Promise(resolve => setImmediate(resolve)));
// Menu lines by their words (the lists come from the screen's own world, so they are copied into this one first).
const labels = options => Array.from(options, option => option.label);

// The real src/lib/groupPhoto.ts, with a pretend photo picker and server.
function realGroupPhoto({ picked = 'file:///squad.jpg', fail = null } = {}) {
  const world = { saved: [], picks: [], picked, fail };
  const lib = loadScreen('src/lib/groupPhoto.ts', {
    'expo-image-picker': { launchImageLibraryAsync: async options => { world.picks.push(options); return world.picked ? { canceled: false, assets: [{ uri: world.picked }] } : { canceled: true, assets: null }; } },
    './errors': { friendlyError: error => error.message },
    './groupChat': { setGroupPhoto: async (...args) => { if (world.fail) throw new Error(world.fail); world.saved.push(args); } },
  });
  return { exports: lib.exports, calls: lib.calls, world };
}

// ---------------------------------------------------------------------------
// The helper itself
// ---------------------------------------------------------------------------
test('the picture options: "📷 Change group photo" always, "Remove group photo" only when there is one – the group chat\'s words', async () => {
  const { exports: lib, world, calls } = realGroupPhoto();
  const handlers = { showToast: (message) => calls.toasts.push([message]) };
  assert.deepEqual(labels(lib.groupPhotoOptions('alice', { id: 'g1', photo_path: null }, handlers)), ['📷 Change group photo']);
  assert.deepEqual(labels(lib.groupPhotoOptions('alice', { id: 'g1', photo_path: 'alice/a.jpg' }, handlers)), ['📷 Change group photo', 'Remove group photo']);
  // The same words as the group chat's own menu.
  const groupChat = readSource('src/app/(app)/groups/chat/[id].tsx');
  for (const words of [lib.GROUP_PHOTO_WORDS.change, lib.GROUP_PHOTO_WORDS.remove, lib.GROUP_PHOTO_WORDS.changed, lib.GROUP_PHOTO_WORDS.removed, lib.GROUP_PHOTO_WORDS.failed]) {
    assert.ok(groupChat.includes(words), words);
  }
  // The same square picker as the group chat.
  assert.equal(await lib.pickGroupPhoto(), 'file:///squad.jpg');
  assert.deepEqual(JSON.parse(JSON.stringify(world.picks)), [{ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.9 }]);
  world.picked = null;
  assert.equal(await lib.pickGroupPhoto(), null);
});

test('changing the picture: saved, a toast and a reload; a closed screen says nothing; a problem shows the reason', async () => {
  const { exports: lib, world, calls } = realGroupPhoto();
  const toasts = [];
  let reloads = 0;
  let here = true;
  const handlers = { showToast: (message) => toasts.push(message), onChanged: () => reloads++, stillHere: () => here };
  assert.equal(await lib.changeGroupPhoto('alice', 'g1', handlers), true);
  assert.deepEqual(world.saved, [['alice', 'g1', 'file:///squad.jpg']]);
  assert.deepEqual([toasts, reloads], [['New group photo 📷'], 1]);
  assert.equal(await lib.changeGroupPhoto('alice', 'g1', { ...handlers, remove: true }), true);
  assert.deepEqual(world.saved.at(-1), ['alice', 'g1', null]);
  assert.deepEqual([toasts.at(-1), reloads], ['Group photo removed', 2]);
  // The screen closed while you were picking: nothing is uploaded or said.
  here = false;
  assert.equal(await lib.changeGroupPhoto('alice', 'g1', handlers), false);
  assert.equal(world.saved.length, 2);
  here = true;
  world.fail = 'You\'re not in this group';
  assert.equal(await lib.changeGroupPhoto('alice', 'g1', handlers), false);
  assert.deepEqual(calls.alerts.at(-1), ['Could not change the photo', 'You\'re not in this group']);
  assert.deepEqual([toasts.length, reloads], [2, 2]);
  // Only the person's own upload can be the picture, and any member may set it: the server's rule is unchanged.
  const sql = readSource('supabase/migrations/20261212000000_chat_extras.sql');
  assert.match(sql, /create or replace function public\.set_group_photo\(grp uuid, photo text\)[\s\S]*?if not private\.is_group_member\(grp, auth\.uid\(\)\) then/);
});

// ---------------------------------------------------------------------------
// Making (or editing) a group: groups/new.tsx
// ---------------------------------------------------------------------------
function newGroup({ params = {}, photoPath = null, saveFails = null } = {}) {
  const words = realGroupPhoto().exports.GROUP_PHOTO_WORDS;
  const world = { routes: [], created: [], saved: [], picks: 0, pick: 'file:///squad.jpg', saveFails, menus: [], toasts: [] };
  const screen = loadScreen('src/app/(app)/groups/new.tsx', {
    'expo-router': {
      router: Object.fromEntries(['back', 'push', 'replace', 'dismissTo'].map(name => [name, (...args) => world.routes.push([name, ...args])])),
      useLocalSearchParams: () => params,
    },
    '@/components/Overlays': { useOverlays: () => ({ showOptions: menu => world.menus.push(menu), showToast: message => world.toasts.push(message) }) },
    '@/lib/friends': { fetchFriends: async () => [{ id: 'bob', username: 'bob', display_name: 'Bob', avatar_path: null }] },
    '@/lib/invite': { inviteFriends() {} },
    '@/lib/groups': {
      createGroup: async (...args) => { world.created.push(args); return 'g1'; },
      addToGroup: async () => {},
      renameGroup: async () => {},
      fetchGroup: async () => ({ id: 'squad', name: 'Squad', photo_path: photoPath, members: [{ userId: 'alice' }] }),
    },
    '@/lib/groupPhoto': {
      GROUP_PHOTO_WORDS: words,
      pickGroupPhoto: async () => { world.picks++; return world.pick; },
      saveGroupPhoto: async (...args) => { if (world.saveFails) throw new Error(world.saveFails); world.saved.push(args); },
    },
  });
  return { screen, world, words };
}
const photoButton = tree => tree.root.findByType('GroupPhotoButton');
const pickBob = tree => tree.root.findAllByType('Pressable').find(node => node.props.accessibilityRole === 'checkbox').props.onPress();

test('new group: a round "Add a group photo" button at the top; the photo is saved right after the group is made', async () => {
  const { screen, world } = newGroup();
  const tree = await renderScreen(screen);
  try {
    // At the top, above the name.
    const header = tree.root.findAll(node => node.type === 'View' && node.props.style === screen.getBinding('styles').header)[0];
    assert.deepEqual(header.findAll(node => node.type === 'GroupPhotoButton' || node.type === 'TextField').map(node => node.type), ['GroupPhotoButton', 'TextField']);
    let photo = photoButton(tree);
    assert.deepEqual([photo.props.caption, photo.props.label, photo.props.localUri, photo.props.photoPath], ['Add a group photo', 'Add a group photo', null, null]);
    await act(() => photo.props.onPress());
    assert.equal(world.picks, 1);
    photo = photoButton(tree);
    assert.deepEqual([photo.props.caption, photo.props.label, photo.props.localUri], ['Change photo', 'Change the group photo', 'file:///squad.jpg']);
    // The letters follow the name you type (for when there is no photo).
    await act(() => tree.root.findByType('TextField').props.onChangeText('Squad'));
    assert.equal(photoButton(tree).props.name, 'Squad');
    await act(() => pickBob(tree));
    await act(() => button(tree, /Make group with 1 friend/).props.onPress());
    assert.deepEqual(JSON.parse(JSON.stringify(world.created)), [['Squad', ['bob']]]);
    assert.deepEqual(world.saved, [['alice', 'g1', 'file:///squad.jpg']]);
    assert.deepEqual(world.routes, [['replace', '/groups/chat/g1']]);
    assert.deepEqual(world.toasts, []);
  } finally { await unmount(tree); }
});

test('new group: the photo is optional; a photo that does not save still makes the group, and a message says so', async () => {
  let { screen, world } = newGroup();
  let tree = await renderScreen(screen);
  try {
    await act(() => tree.root.findByType('TextField').props.onChangeText('Squad'));
    await act(() => pickBob(tree));
    await act(() => button(tree, /Make group with 1 friend/).props.onPress());
    assert.deepEqual(world.saved, []);
    assert.deepEqual(world.routes, [['replace', '/groups/chat/g1']]);
  } finally { await unmount(tree); }

  ({ screen, world } = newGroup({ saveFails: 'No signal' }));
  tree = await renderScreen(screen);
  try {
    await act(() => photoButton(tree).props.onPress());
    await act(() => tree.root.findByType('TextField').props.onChangeText('Squad'));
    await act(() => pickBob(tree));
    await act(() => button(tree, /Make group with 1 friend/).props.onPress());
    assert.equal(world.created.length, 1);
    assert.deepEqual(world.toasts, ["Your group is made, but its photo didn't save. Hold the group on Chat to try again."]);
    assert.deepEqual(world.routes, [['replace', '/groups/chat/g1']]);
    assert.deepEqual(screen.calls.alerts, []);
  } finally { await unmount(tree); }
});

test('new group: with a photo chosen, tapping it again offers another one or taking it away', async () => {
  const { screen, world } = newGroup();
  const tree = await renderScreen(screen);
  try {
    await act(() => photoButton(tree).props.onPress());
    await act(() => photoButton(tree).props.onPress());
    assert.deepEqual(labels(world.menus.at(-1).options), ['📷 Change group photo', 'Remove group photo']);
    await act(() => world.menus.at(-1).options[1].onPress());
    assert.deepEqual([photoButton(tree).props.localUri, photoButton(tree).props.caption], [null, 'Add a group photo']);
  } finally { await unmount(tree); }
});

test('editing a group: its photo shows; changing or removing it is saved with Save', async () => {
  const { screen, world } = newGroup({ params: { group: 'squad' }, photoPath: 'alice/groups/squad.jpg' });
  const tree = await renderScreen(screen);
  try {
    assert.deepEqual([photoButton(tree).props.photoPath, photoButton(tree).props.caption], ['alice/groups/squad.jpg', 'Change photo']);
    // Nothing changed yet: Save is off.
    assert.equal(button(tree, 'Save').props.disabled, true);
    await act(() => photoButton(tree).props.onPress());
    await act(() => world.menus.at(-1).options.find(option => option.label === 'Remove group photo').onPress());
    assert.deepEqual([photoButton(tree).props.photoPath, photoButton(tree).props.caption], [null, 'Add a group photo']);
    assert.equal(button(tree, 'Save').props.disabled, false);
    await act(() => button(tree, 'Save').props.onPress());
    assert.deepEqual(world.saved, [['alice', 'squad', null]]);
    assert.deepEqual(world.toasts, ['Group photo removed']);
    assert.deepEqual(world.routes, [['back']]);
  } finally { await unmount(tree); }
});

test('editing a group: a new photo that does not save says why and stays, so you can try again', async () => {
  const { screen, world } = newGroup({ params: { group: 'squad' }, saveFails: 'No signal' });
  const tree = await renderScreen(screen);
  try {
    await act(() => photoButton(tree).props.onPress());
    await act(() => button(tree, 'Save').props.onPress());
    assert.deepEqual(screen.calls.alerts.at(-1), ['Could not change the photo', 'No signal']);
    assert.deepEqual(world.routes, []);
    world.saveFails = null;
    await act(() => button(tree, 'Save').props.onPress());
    assert.deepEqual(world.saved, [['alice', 'squad', 'file:///squad.jpg']]);
    assert.deepEqual(world.toasts, ['New group photo 📷']);
    assert.deepEqual(world.routes, [['back']]);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// The group's info screen: groups/[id].tsx
// ---------------------------------------------------------------------------
function groupInfo({ photoPath = null, photo = realGroupPhoto() } = {}) {
  const world = { loads: 0, menus: [], toasts: [], photoPath };
  const screen = loadScreen('src/app/(app)/groups/[id].tsx', {
    'expo-router': {
      router: { push() {}, back() {} },
      useLocalSearchParams: () => ({ id: 'g1' }),
      useFocusEffect: (callback) => React.useEffect(callback, [callback]),
    },
    'expo-image': { Image: host('Image') },
    'expo-linear-gradient': { LinearGradient: host('LinearGradient') },
    '@/components/Overlays': { useOverlays: () => ({ showOptions: menu => world.menus.push(menu), showToast: message => world.toasts.push(message) }) },
    '@/components/ScreenHeader': { ScreenHeader: host('ScreenHeader'), RoundIconButton: host('RoundIconButton') },
    '@/lib/drop': { DROPS_NEED_A_POST: false, postMedia: () => ({ still: null, locked: false }), useDropStatus: () => ({ kind: 'open' }), useMyDrops: () => [] },
    '@/lib/groups': {
      fetchGroup: async () => { world.loads++; return { id: 'g1', name: 'Weekend crew', created_by: 'bob', photo_path: world.photoPath, members: [{ userId: 'alice', posted: false }] }; },
      fetchGroupDrops: async () => [],
      counting: (group) => group.members,
      stillToPost: (group) => group.members,
      waitingText: () => 'Waiting for you',
      memberName: () => 'You',
      nudge: async () => {},
      removeFromGroup: async () => {},
    },
    '@/lib/media': { useMediaUrls: () => ({}) },
    '@/lib/groupPhoto': photo.exports,
    '@/theme': { colors: {}, font: {}, radius: {}, space: {}, gradients: { brand: ['PINK', 'PURPLE'] } },
  });
  return { screen, world, photo };
}

test('group info: the group\'s picture is at the top; a tap with no picture opens the square picker, saves it and loads the group again', async () => {
  const { screen, world, photo } = groupInfo();
  const tree = await renderScreen(screen);
  try {
    const button = photoButton(tree);
    assert.deepEqual([button.props.name, button.props.photoPath, button.props.caption, button.props.label], ['Weekend crew', null, 'Add a group photo', 'Add a group photo']);
    const loadsBefore = world.loads;
    await act(() => button.props.onPress());
    await flushAll();
    assert.deepEqual(photo.world.saved, [['alice', 'g1', 'file:///squad.jpg']]);
    assert.deepEqual(world.toasts, ['New group photo 📷']);
    assert.equal(world.loads, loadsBefore + 1);
  } finally { await unmount(tree); }
});

test('group info: with a picture, a tap offers "📷 Change group photo" and "Remove group photo" (any member may)', async () => {
  // Alice didn't make the group (Bob did): she is a member, so she may change it.
  const { screen, world, photo } = groupInfo({ photoPath: 'bob/g1.jpg' });
  const tree = await renderScreen(screen);
  try {
    const button = photoButton(tree);
    assert.deepEqual([button.props.photoPath, button.props.caption, button.props.label], ['bob/g1.jpg', 'Change photo', 'Change the group photo']);
    await act(() => button.props.onPress());
    assert.equal(world.menus.at(-1).title, 'Weekend crew');
    assert.deepEqual(labels(world.menus.at(-1).options), ['📷 Change group photo', 'Remove group photo']);
    world.photoPath = null;
    await act(() => world.menus.at(-1).options[1].onPress());
    // Asked first ("Remove group photo?"): Cancel changes nothing, Remove takes it off.
    assert.deepEqual(photo.saved ?? photo.world.saved, []);
    const buttons = photo.calls.alerts.at(-1)[2];
    await act(() => buttons[0].onPress?.());
    assert.deepEqual(photo.world.saved, []);
    await act(() => buttons[1].onPress());
    await flushAll();
    assert.deepEqual(photo.world.saved, [['alice', 'g1', null]]);
    assert.deepEqual(world.toasts, ['Group photo removed']);
    assert.equal(photoButton(tree).props.photoPath, null);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// The round picture button
// ---------------------------------------------------------------------------
test('the round picture button: the photo, else the letters on the group\'s color, else a camera; always a button with words', async () => {
  const COLORS = { white: 'WHITE', pink: 'PINK', bg: 'BG', card: 'CARD', border: 'BORDER', textMuted: 'MUTED', accent: 'ACCENT' };
  const { GroupPhotoButton } = loadScreen('src/components/groups/GroupPhotoButton.tsx', {
    'expo-image': { Image: host('Image') },
    '@/lib/media': { avatarUrl: path => (path ? `https://pictures.test/${path}` : null) },
    '@/components/home/GroupTiles': { groupLetters: name => name.split(' ').map(word => word[0].toUpperCase()).join('').slice(0, 2) },
    '@/theme': { colors: COLORS, font: { small: {} }, space: { xs: 4, sm: 8 }, gradients: { ocean: ['OCEAN-1', 'OCEAN-2'] } },
  }).exports;
  const draw = async props => {
    const screen = { Component: () => React.createElement(GroupPhotoButton, { caption: 'Add a group photo', label: 'Add a group photo', onPress() {}, ...props }) };
    return renderScreen(screen);
  };
  let tree = await draw({ name: '' });
  try {
    const pressable = tree.root.findByType('Pressable');
    assert.deepEqual([pressable.props.accessibilityRole, pressable.props.accessibilityLabel], ['button', 'Add a group photo']);
    assert.equal(tree.root.findAllByType('Image').length, 0);
    assert.ok(tree.root.findAllByType('Ionicons').some(icon => icon.props.name === 'camera'));
    const caption = tree.root.findAllByType('Text').at(-1);
    assert.equal(textOf(caption), 'Add a group photo');
    assert.equal(caption.props.maxFontSizeMultiplier, 1.4);
  } finally { await unmount(tree); }
  tree = await draw({ name: 'Weekend crew' });
  try {
    assert.ok(tree.root.findAllByType('Text').some(text => textOf(text) === 'WC'));
    // The letters on the blue → purple blend, like people without a photo.
    assert.deepEqual(tree.root.findAllByType('LinearGradient').map(node => node.props.colors), [['OCEAN-1', 'OCEAN-2']]);
  } finally { await unmount(tree); }
  tree = await draw({ name: 'Weekend crew', photoPath: 'bob/g1.jpg' });
  try {
    assert.equal(tree.root.findByType('Image').props.source.uri, 'https://pictures.test/bob/g1.jpg');
  } finally { await unmount(tree); }
  // A picture just chosen on this phone shows first.
  tree = await draw({ name: 'Weekend crew', photoPath: 'bob/g1.jpg', localUri: 'file:///new.jpg' });
  try {
    assert.equal(tree.root.findByType('Image').props.source.uri, 'file:///new.jpg');
  } finally { await unmount(tree); }
  // Colors come from the theme (Light and Dark), never written in the file.
  const source = readSource('src/components/groups/GroupPhotoButton.tsx');
  assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b|rgba?\(/);
});
