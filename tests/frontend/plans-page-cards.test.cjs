const test = require('node:test');
const assert = require('node:assert/strict');
const { React, loadScreen, act, unmount, readSource } = require('./harness.cjs');
const { ME, plan, invite, plansWorld, flush, plain, words, pressable, pill, pills, render } = require('./plans-page-helpers.cjs');

// 📅 The Plans tab, part (c) "Today's plans" (the owner, 18 Dec 2026): src/components/home/plans/TodaysPlans.tsx and
// one card, src/components/home/plans/PlanCard.tsx. Both kinds of plan look the same: note (emoji + title), when,
// where, who made it, how many are going, "I'm in" / "Can't". "Can't" on a plan for all friends is kept on the phone
// only (the card folds to "You said can't · Change"); on a plan for picked friends it is saved on the server. Your
// own card shows who's in and Delete / Call off. Every card has ⋯ with Report and Block.
// The real cards and the real lib/todaysPlans.ts (its list, words and answers) on a pretend server.

function cards(world) {
  const card = loadScreen('src/components/home/plans/PlanCard.tsx', world.shared);
  const list = loadScreen('src/components/home/plans/TodaysPlans.tsx', { ...world.shared, './PlanCard': card.exports });
  return { card, list, ...list.exports };
}
async function drawList(world, extra = {}) {
  const parts = cards(world);
  const made = [];
  const props = { me: ME, myProfile: { id: ME, username: ME, display_name: 'Alice', avatar_path: null }, visible: true, onMake: () => made.push(1), onBlocked: () => {}, ...extra };
  const tree = await render(React.createElement(parts.TodaysPlans, props));
  const redraw = () => act(async () => tree.update(React.createElement(parts.TodaysPlans, props)));
  return { tree, parts, made, redraw };
}
const cardTitles = (tree) => tree.root.findAllByType('PlanCard').map((node) => node.props.item.key);

test("Today's plans: mine first, then the others by start time – both kinds in one list, each with its card", async () => {
  const world = plansWorld({
    plans: [plan('p-late', 'sam', { startsIn: 3 * 3600e3 }), plan('p-mine', ME, { startsIn: 2 * 3600e3 })],
    pullUps: [invite('i-soon', 'zoe', { startsIn: 1800e3 })],
  });
  const { tree } = await drawList(world);
  try {
    assert.equal(tree.root.findByType('SectionLabel').props.title, "Today's plans");
    const keys = tree.root.findAll((node) => node.props && node.props.item && node.props.item.key && typeof node.type === 'function').map((node) => node.props.item.key);
    assert.deepEqual([...new Set(keys)], ['plan:p-mine', 'invite:i-soon', 'plan:p-late']);
    assert.ok(pill(tree, '+ Make a plan'));
    // The page's load switch is passed on (nothing loads while the tab is hidden).
    assert.ok(world.calls.loads.some(([what, , load]) => what === 'plans' && load === true));
  } finally { await unmount(tree); }
});

test("Today's plans: none yet – a friendly line; '+ Make a plan' opens the sheet; hidden when the server can make neither", async () => {
  const world = plansWorld();
  const { tree, made, redraw } = await drawList(world);
  try {
    assert.ok(words(tree).includes('No plans yet today. Make one and see who\u2019s in!'));
    await act(() => pill(tree, '+ Make a plan').props.onPress());
    assert.equal(made.length, 1);
    world.state.canAll = false;
    world.state.canPick = false;
    await redraw();
    assert.equal(pill(tree, '+ Make a plan'), undefined);
    assert.ok(words(tree).includes('No plans yet today.'));
    // A server with no plans at all: the part is not drawn.
    world.state.plansAvailable = false;
    world.state.pullUpsAvailable = false;
    await redraw();
    assert.equal(tree.toJSON(), null);
  } finally { await unmount(tree); }
});

test("A friend's plan for all friends: note, time, place, who made it, how many going, I'm in and Can't", async () => {
  const world = plansWorld({ plans: [plan('p1', 'sam', { note: '🍔 Food', place: 'Five Guys', joins: ['zoe', 'kim'] })] });
  const { tree } = await drawList(world);
  try {
    const said = words(tree);
    for (const line of ['🍔', 'Food', 'Today at 9:00 PM · in 1h', '📍 Five Guys', 'Sam', '2 going']) assert.ok(said.includes(line), line);
    assert.deepEqual(pills(tree).filter((node) => node.props.small).map((node) => node.props.title), ["I'm in", "Can't"]);
    // Tapping the card opens the plan's own screen.
    await act(() => pressable(tree, "Sam's plan: 🍔 Food").props.onPress());
    assert.deepEqual(world.calls.routes, [['push', '/plans/p1']]);
  } finally { await unmount(tree); }
});

test("A plan with no place shows no 📍 line, and nobody in yet says 'Be the first one in'", async () => {
  const world = plansWorld({ plans: [plan('p1', 'sam', { note: 'Movie night' })] });
  const { tree } = await drawList(world);
  try {
    const said = words(tree);
    assert.equal(said.some((line) => line.startsWith('📍')), false);
    // A note with no emoji in front gets 📋.
    assert.ok(said.includes('📋'));
    assert.ok(said.includes('Movie night'));
    assert.ok(said.includes('Be the first one in'));
  } finally { await unmount(tree); }
});

test("All friends: I'm in joins on the server; Can't is kept on this phone only and the card folds; Change brings both buttons back", async () => {
  const world = plansWorld({ plans: [plan('p1', 'sam')] });
  const { tree, redraw } = await drawList(world);
  try {
    await act(() => pill(tree, "I'm in").props.onPress());
    await flush();
    assert.deepEqual(world.calls.joins, [[ME, 'p1', true]]);
    await redraw();
    assert.ok(words(tree).includes("✅ You're in"));
    // Can't, after Change: you leave the plan on the server (you were in), then "Can't" is only on the phone.
    await act(() => pressable(tree, "Change your answer on Sam's plan").props.onPress());
    await flush();
    await redraw();
    assert.deepEqual(world.calls.joins, [[ME, 'p1', true], [ME, 'p1', false]]);
    await act(() => pill(tree, "Can't").props.onPress());
    await flush();
    await redraw();
    assert.deepEqual(world.calls.answers, [], 'nothing is sent about a plan for picked friends');
    assert.deepEqual(world.calls.joins.length, 2, "Can't sends nothing more to the server");
    assert.deepEqual([...world.memory.values()], ['["p1"]'], 'kept on this phone');
    const said = words(tree);
    assert.ok(said.includes("You said can't"));
    assert.equal(said.includes('Today at 9:00 PM · in 1h'), false, 'the card is folded');
    assert.equal(pill(tree, "I'm in"), undefined);
    // Change: both buttons again.
    await act(() => pressable(tree, "Change your answer on Sam's plan").props.onPress());
    await flush();
    await redraw();
    assert.ok(pill(tree, "I'm in"));
    assert.ok(pill(tree, "Can't"));
    assert.deepEqual([...world.memory.values()], ['[]']);
  } finally { await unmount(tree); }
});

test("Picked friends: I'm in and Can't are saved on the server (the maker sees them); Change shows both buttons again without sending anything", async () => {
  const world = plansWorld({ pullUps: [invite('i1', 'zoe', { note: '🎮 Chill', place: 'Park' })] });
  const { tree, redraw } = await drawList(world);
  try {
    assert.ok(words(tree).includes('📍 Park'));
    await act(() => pill(tree, "Can't").props.onPress());
    await flush();
    await redraw();
    assert.deepEqual(world.calls.answers, [[ME, 'i1', false]]);
    assert.equal(world.memory.size, 0, 'nothing kept on the phone for this kind');
    assert.ok(words(tree).includes("You said can't"));
    await act(() => pressable(tree, "Change your answer on Zoe's plan").props.onPress());
    await flush();
    assert.deepEqual(world.calls.answers, [[ME, 'i1', false]], 'Change sends nothing');
    assert.ok(pill(tree, "I'm in"));
    await act(() => pill(tree, "I'm in").props.onPress());
    await flush();
    await redraw();
    assert.deepEqual(world.calls.answers, [[ME, 'i1', false], [ME, 'i1', true]]);
    assert.ok(words(tree).includes("✅ You're in"));
    // Tapping the card opens the invite's own screen.
    await act(() => pressable(tree, "Zoe's plan: 🎮 Chill").props.onPress());
    assert.deepEqual(world.calls.routes, [['push', '/pull-up/i1']]);
  } finally { await unmount(tree); }
});

test("A no from the server is shown on the card in plan words, and the buttons stay", async () => {
  const world = plansWorld({ pullUps: [invite('i1', 'zoe')] });
  world.state.answerFails = 'This pull up has ended or was called off.';
  const { tree } = await drawList(world);
  try {
    await act(() => pill(tree, "I'm in").props.onPress());
    await flush();
    assert.ok(words(tree).includes('This plan has ended or was called off.'));
    assert.equal(words(tree).some((line) => /pull up/i.test(line)), false);
    assert.ok(pill(tree, "I'm in"));
  } finally { await unmount(tree); }
});

test('My own plans: who is in, and Delete (all friends) or Call off (picked friends) – asked first, then done', async () => {
  const world = plansWorld({
    plans: [plan('p1', ME, { joins: ['sam', 'zoe'] })],
    pullUps: [invite('i1', ME, { startsIn: 2 * 3600e3, invitees: { kim: 'going', lee: 'waiting' } })],
  });
  const { tree, parts } = await drawList(world);
  try {
    const said = words(tree);
    assert.ok(said.includes('Your plan · all friends'));
    assert.ok(said.includes('Your plan · picked friends'));
    assert.ok(said.includes('Sam and Zoe are in'));
    assert.ok(said.includes('Kim is in'));
    assert.equal(pill(tree, "I'm in"), undefined, 'no answer buttons on your own');
    const end = pills(tree).filter((node) => node.props.title === 'Delete' || node.props.title === 'Call off');
    assert.deepEqual(end.map((node) => node.props.title), ['Delete', 'Call off']);
    // Delete: asked first.
    await act(() => end[0].props.onPress());
    const alerts = parts.card.calls.alerts;
    assert.equal(alerts.at(-1)[0], 'Delete this plan?');
    await act(() => alerts.at(-1)[2].find((button) => button.text === 'Delete').onPress());
    assert.deepEqual(world.calls.deletes, [[ME, 'p1']]);
    assert.deepEqual(world.calls.toasts, ['🗑️ Plan deleted']);
    await act(() => end[1].props.onPress());
    assert.equal(alerts.at(-1)[0], 'Call off this plan?');
    await act(() => alerts.at(-1)[2].find((button) => button.text === 'Call off').onPress());
    assert.deepEqual(world.calls.cancels, [[ME, 'i1']]);
    assert.deepEqual(world.calls.reports, []);
  } finally { await unmount(tree); }
});

test("⋯ on a friend's card: View profile, Report (through the plan's own report) and Block – for both kinds", async () => {
  const world = plansWorld({ plans: [plan('p1', 'sam')], pullUps: [invite('i1', 'zoe')] });
  let blocked = 0;
  const { tree } = await drawList(world, { onBlocked: () => { blocked += 1; } });
  try {
    for (const [who, label] of [['sam', "More about Sam's plan"], ['zoe', "More about Zoe's plan"]]) {
      world.calls.sheets.length = 0;
      await act(() => pressable(tree, label).props.onPress());
      const [sheet] = world.calls.sheets;
      assert.equal(sheet.title, `@${who}`);
      assert.deepEqual(plain(sheet.options.map((option) => option.label)), ['View profile', 'Report', 'Block']);
      await act(() => sheet.options[0].onPress());
      assert.deepEqual(world.calls.routes.at(-1), ['push', `/profile/${who}`]);
      await act(() => sheet.options[1].onPress());
      const report = world.calls.reports.at(-1);
      assert.equal(report.user.id, who);
      await act(() => report.send('spam'));
      await act(() => sheet.options[2].onPress());
      assert.equal(world.calls.blocks.at(-1)[0].id, who);
      world.calls.blocks.at(-1)[1]();
    }
    // Each kind is reported through its own server call (it keeps a copy of the plan).
    assert.deepEqual(plain(world.calls.reportPlan), [[ME, { id: 'p1', user_id: 'sam' }, 'spam']]);
    assert.deepEqual(plain(world.calls.reportPullUp), [[ME, { id: 'i1', sender_id: 'zoe' }, 'spam']]);
    assert.equal(blocked, 2);
  } finally { await unmount(tree); }
});

test('⋯ on my own card: Open plan and Delete – no Report or Block', async () => {
  const world = plansWorld({ plans: [plan('p1', ME)] });
  const { tree } = await drawList(world);
  try {
    await act(() => pressable(tree, 'More about your plan').props.onPress());
    assert.deepEqual(plain(world.calls.sheets[0].options.map((option) => option.label)), ['Open plan', '🗑️ Delete']);
  } finally { await unmount(tree); }
});

test('Cards: no "pull up" words, colours only from the theme, and they count down with the clock', () => {
  for (const file of ['src/components/home/plans/PlanCard.tsx', 'src/components/home/plans/TodaysPlans.tsx']) {
    const source = readSource(file);
    // Words people see (inside quotes) never say "pull up".
    const quoted = [...source.matchAll(/(['"`])((?:(?!\1).)*)\1/g)].map((match) => match[2]).filter((text) => !text.startsWith('@/') && !text.startsWith('/'));
    assert.equal(quoted.some((text) => /pull up/i.test(text)), false, file);
    assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b/, `${file}: no colour codes`);
    assert.match(source, /'use no memo';/, file);
  }
});
