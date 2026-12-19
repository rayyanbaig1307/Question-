const test = require('node:test');
const assert = require('node:assert/strict');
const { React, loadScreen, act, unmount, readSource } = require('./harness.cjs');
const { ME, person, plansWorld, plain, words, pressable, render } = require('./plans-page-helpers.cjs');

// 📅 The Plans tab, parts (a) and (b) (the owner, 18 Dec 2026):
//   (a) "I'm down" – src/components/home/plans/DownToggle.tsx: one big switch, off by itself after 3 hours, with the
//       time left. Hidden when the server can't do it. No location anywhere.
//   (b) "Who's down" – src/components/home/plans/WhoIsDown.tsx: a sideways row of friends' faces; a tap opens a menu
//       with Message, Invite to a plan, View profile, Report and Block. Hidden when nobody is down.
// The real files; the server is the pretend one in plans-page-helpers.cjs.

function toggle(world) {
  return loadScreen('src/components/home/plans/DownToggle.tsx', world.shared);
}

test("I'm down: off – the switch says what it does and that it turns off by itself after 3 hours", async () => {
  const world = plansWorld();
  const { DownToggle } = toggle(world).exports;
  const tree = await render(React.createElement(DownToggle, { me: ME, visible: true }));
  try {
    const button = pressable(tree, "I'm down");
    assert.equal(button.props.accessibilityRole, 'switch');
    assert.deepEqual(plain(button.props.accessibilityState), { checked: false });
    assert.match(button.props.accessibilityHint, /Turns off by itself after 3 hours/);
    assert.ok(words(tree).includes("I'm down"));
    assert.ok(words(tree).includes("Tell friends you're free. Turns off by itself after 3 hours."));
    // It loads only because the page is on screen.
    assert.deepEqual(world.calls.loads.filter(([what]) => what === 'down').at(-1), ['down', ME, true]);
  } finally { await unmount(tree); }
});

test("I'm down: a tap turns it on through setDown (3 hours), then it shows the time left; a second tap turns it off", async () => {
  const world = plansWorld();
  const screen = toggle(world);
  const { DownToggle } = screen.exports;
  const tree = await render(React.createElement(DownToggle, { me: ME, visible: true }));
  try {
    await act(() => pressable(tree, "I'm down").props.onPress());
    assert.deepEqual(world.calls.setDown, [[ME, true]]);
    await act(async () => tree.update(React.createElement(DownToggle, { me: ME, visible: true })));
    assert.deepEqual(plain(pressable(tree, "I'm down").props.accessibilityState), { checked: true });
    assert.ok(words(tree).includes("You're down"));
    assert.ok(words(tree).includes('2h 59m left · tap to turn off'));
    await act(() => pressable(tree, "I'm down").props.onPress());
    assert.deepEqual(world.calls.setDown, [[ME, true], [ME, false]]);
  } finally { await unmount(tree); }
});

test("I'm down: the server's no is shown in words under the switch; 'not on this server' just hides it", async () => {
  const world = plansWorld();
  world.state.setDownFails = new Error("You've turned on Down now a lot this hour – try again a bit later.");
  const { DownToggle } = toggle(world).exports;
  const tree = await render(React.createElement(DownToggle, { me: ME, visible: true }));
  try {
    await act(() => pressable(tree, "I'm down").props.onPress());
    const alert = tree.root.findAll((node) => node.type === 'Text' && node.props.accessibilityRole === 'alert');
    assert.equal(alert.length, 1);
    assert.ok(words(tree).includes("You've turned on Down now a lot this hour – try again a bit later."));
    // Not on this server: no words – the switch hides itself (canTurnOn goes false).
    world.state.setDownFails = Object.assign(new Error("I'm down isn't available right now."), { notAvailable: true });
    await act(() => pressable(tree, "I'm down").props.onPress());
    assert.equal(words(tree).some((line) => /isn't available/.test(line)), false);
    world.state.canTurnOn = false;
    await act(async () => tree.update(React.createElement(DownToggle, { me: ME, visible: true })));
    assert.equal(pressable(tree, "I'm down"), undefined);
  } finally { await unmount(tree); }
});

test("I'm down: hidden on a server without it – but if yours is on, you can still turn it off", async () => {
  for (const [setup, shown] of [[{ downAvailable: false }, false], [{ canTurnOn: false }, false], [{ canTurnOn: false, mine: '2026-12-18T23:00:00Z' }, true]]) {
    const world = plansWorld(setup);
    const { DownToggle } = toggle(world).exports;
    const tree = await render(React.createElement(DownToggle, { me: ME, visible: true }));
    try {
      assert.equal(pressable(tree, "I'm down") !== undefined, shown, JSON.stringify(setup));
    } finally { await unmount(tree); }
  }
});

test("I'm down: no location anywhere – the file reads, asks for and sends no location", () => {
  for (const file of ['src/components/home/plans/DownToggle.tsx', 'src/components/home/plans/WhoIsDown.tsx']) {
    const source = readSource(file);
    const imports = source.split('\n').filter((line) => line.startsWith('import ')).join('\n');
    assert.doesNotMatch(imports, /location|worldMap|expo-location/i, file);
    // The old 1-hour calls are not used on the Plans tab.
    assert.doesNotMatch(source, /setDownNow|useDownNow|listenForDownNow/, file);
  }
  // It counts down with the clock, so the React Compiler must leave it alone.
  assert.match(readSource('src/components/home/plans/DownToggle.tsx'), /export function DownToggle\([^)]*\) \{\n  'use no memo';/);
});

// ---------------------------------------------------------------------------
// Who's down
// ---------------------------------------------------------------------------

function whoIsDown(world, { friends = [person('sam'), person('zoe'), person('kim')], onInvite = () => {}, onBlocked = () => {} } = {}) {
  const screen = loadScreen('src/components/home/plans/WhoIsDown.tsx', world.shared);
  const { WhoIsDown } = screen.exports;
  return render(React.createElement(WhoIsDown, { me: ME, visible: true, friends, onInvite, onBlocked }));
}

test("Who's down: nobody down – nothing at all; a friend who is down but not in your list is not shown", async () => {
  for (const down of [{}, { stranger: '2026-12-18T23:00:00Z' }]) {
    const world = plansWorld({ down });
    const tree = await whoIsDown(world);
    try {
      assert.equal(tree.toJSON(), null);
    } finally { await unmount(tree); }
  }
});

test("Who's down: a row of faces, the most time left first, each with how long is left", async () => {
  const world = plansWorld({ down: { sam: '2026-12-18T20:00:00Z', zoe: '2026-12-18T22:00:00Z' } });
  const tree = await whoIsDown(world);
  try {
    assert.equal(tree.root.findByType('SectionLabel').props.title, "Who's down");
    assert.equal(tree.root.findByType('ScrollView').props.horizontal, true);
    const faces = tree.root.findAllByType('Pressable').map((node) => node.props.accessibilityLabel);
    assert.deepEqual(faces, ['Zoe is down, 3h left', 'Sam is down, 3h left']);
    assert.equal(tree.root.findAllByType('Avatar').length, 2);
  } finally { await unmount(tree); }
});

test("Who's down: a tap opens Message, Invite to a plan, View profile, Report and Block – each does its job", async () => {
  const world = plansWorld({ down: { sam: '2026-12-18T22:00:00Z' } });
  const invited = [];
  let blockedAgain = 0;
  const tree = await whoIsDown(world, { onInvite: (friend) => invited.push(friend.id), onBlocked: () => { blockedAgain += 1; } });
  try {
    await act(() => pressable(tree, 'Sam is down, 3h left').props.onPress());
    const [sheet] = world.calls.sheets;
    assert.equal(sheet.title, 'Sam is down');
    assert.deepEqual(plain(sheet.options.map((option) => option.label)), ['💬 Message', '📋 Invite to a plan', 'View profile', 'Report', 'Block']);
    assert.equal(sheet.options.find((option) => option.label === 'Block').destructive, true);
    // No "pull up" words on anything opened from the Plans tab.
    assert.equal(sheet.options.some((option) => /pull up/i.test(option.label)), false);
    const run = (label) => act(() => sheet.options.find((option) => option.label === label).onPress());
    await run('💬 Message');
    await run('View profile');
    assert.deepEqual(world.calls.routes, [['push', '/chat/sam'], ['push', '/profile/sam']]);
    await run('📋 Invite to a plan');
    assert.deepEqual(invited, ['sam']);
    // Report and Block are the app's own (lib/useSafetyActions.ts), about Sam.
    await run('Report');
    assert.equal(world.calls.reports.length, 1);
    assert.equal(world.calls.reports[0].user.id, 'sam');
    assert.equal(world.calls.reports[0].contentType, 'user');
    await run('Block');
    assert.equal(world.calls.blocks[0][0].id, 'sam');
    // After a block the page loads again.
    world.calls.blocks[0][1]();
    assert.equal(blockedAgain, 1);
  } finally { await unmount(tree); }
});
