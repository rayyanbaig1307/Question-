const test = require('node:test');
const assert = require('node:assert/strict');
const { React, loadScreen, loadPure, act, unmount, readSource } = require('./harness.cjs');
const { ME, person, flush, words, pressable, pill, render } = require('./plans-page-helpers.cjs');

// 📅 The Plans tab, part (d) "Make a plan" (the owner, 18 Dec 2026): src/components/home/plans/MakePlanSheet.tsx.
// What (text up to 100 + quick picks), When (Now / In 1 hour / Tonight / Pick a time), Where (optional, up to 60),
// Who (All friends | Pick friends – up to 12, with search). All friends → make_plan; picked → invite_to_plan. A send
// for picked friends NEVER becomes one for all friends. Errors show inside the sheet.
// The real sheet and the real lib/plans.ts + lib/pullUp.ts, on a pretend server that records every call.

// The real plans and invites libraries, on a pretend server. `answers[name]` is what each server function says.
function libs(answers = {}) {
  const rpcs = [];
  let ids = 0;
  const supabase = {
    rpc: async (name, args) => {
      rpcs.push([name, JSON.parse(JSON.stringify(args))]);
      const answer = answers[name];
      if (typeof answer === 'function') return answer(args);
      return answer ?? { data: name === 'invite_to_plan' ? args.friend_ids.length : '2026-12-19T00:00:00Z', error: null, status: 200 };
    },
    from: () => {
      const chain = new Proxy(function () {}, { get: (_t, name) => (name === 'then' ? (ok) => Promise.resolve({ data: [], error: null, status: 200 }).then(ok) : () => chain) });
      return chain;
    },
    channel() { const channel = { on: () => channel, subscribe: () => channel }; return channel; },
    removeChannel() {},
  };
  const common = {
    'expo-crypto': { randomUUID: () => `id-${++ids}` },
    react: React,
    'react-native': { AppState: { addEventListener: () => ({ remove() {} }) } },
    './errors': { isClearRefusal: (error, status) => !!error && ((typeof error.code === 'string' && error.code !== '') || (status >= 400 && status < 500)) },
    './notifications': { onNotificationArrived: () => () => {} },
    './safety': { reportContent: async () => {} },
    './supabase': { supabase },
  };
  const pullUp = loadPure('src/lib/pullUp.ts', { ...common, './drop': loadPure('src/lib/drop.ts', {}, (text) => text.replace(/^import .*$/gm, '')) });
  const plans = loadPure('src/lib/plans.ts', { ...common, './pullUp': pullUp });
  return { pullUp, plans, rpcs };
}

const FRIENDS = ['sam', 'zoe', 'kim', 'lee', 'max', 'ned', 'ola', 'pat', 'quin', 'ray', 'sol', 'tim', 'uma', 'vic'].map((id) => person(id));

function sheet({ answers, friend = null, friends = FRIENDS.slice(0, 4), canAll = true, canPick = true, downIds = new Set(), onMap = [] } = {}) {
  const server = libs(answers);
  const calls = { closed: 0, sent: [] };
  const screen = loadScreen('src/components/home/plans/MakePlanSheet.tsx', {
    '@/lib/plans': server.plans,
    '@/lib/pullUp': server.pullUp,
    '@/lib/errors': { friendlyError: (error) => error?.message || String(error) },
    '@/components/ui/SearchPill': { SearchPill: (props) => React.createElement('SearchPill', props) },
  });
  const { MakePlanSheet } = screen.exports;
  const props = { me: ME, visible: true, friend, friends, downIds, onMap, canAll, canPick, onClose: () => { calls.closed += 1; }, onSent: (text) => calls.sent.push(text) };
  return {
    screen, server, calls, props,
    draw: () => render(React.createElement(MakePlanSheet, props)),
    redraw: (tree, more) => act(async () => tree.update(React.createElement(MakePlanSheet, { ...props, ...more }))),
  };
}
const type = (tree, label, text) => act(() => tree.root.findAll((node) => node.type === 'TextInput' && node.props.accessibilityLabel === label)[0].props.onChangeText(text));
const choose = (tree, label) => act(() => pressable(tree, label).props.onPress());
const send = async (tree) => {
  const button = [pill(tree, 'Share with all friends'), pill(tree, 'Send invite')].find(Boolean);
  await act(() => button.props.onPress());
  await flush();
};
const problem = (tree) => tree.root.findAll((node) => node.type === 'Text' && node.props.accessibilityRole === 'alert').map((node) => node.props.children).join('');

test('Make a plan: What, When, Where and Who – quick picks, the four times, an optional place and the two choices of who', async () => {
  const made = sheet();
  const tree = await made.draw();
  try {
    assert.ok(words(tree).includes('📋 Make a plan'));
    // The six quick picks.
    for (const quick of ['🍔 Food', '🏋️ Gym', '🎮 Chill', '📚 Study', '🎉 Party', '🚗 Drive']) assert.ok(pressable(tree, quick), quick);
    // When: Now, In 1 hour, (Tonight before 8:30 PM), Pick a time.
    const whens = ['Now', 'In 1 hour', 'Pick a time'].map((label) => pressable(tree, label));
    assert.ok(whens.every(Boolean));
    assert.ok(pressable(tree, 'All friends'));
    assert.ok(pressable(tree, 'Pick friends'));
    // The limits are on the boxes themselves.
    const inputs = tree.root.findAll((node) => node.type === 'TextInput');
    assert.deepEqual(inputs.map((node) => [node.props.accessibilityLabel, node.props.maxLength]), [["What's the plan?", 100], ['Where? (optional)', 60]]);
    // Nothing typed yet: Send can't be pressed.
    assert.equal(pill(tree, 'Share with all friends').props.disabled, true);
    // A quick pick writes its note.
    await choose(tree, '🍔 Food');
    assert.equal(tree.root.findAll((node) => node.type === 'TextInput')[0].props.value, '🍔 Food');
  } finally { await unmount(tree); }
});

test('All friends → make_plan with the note, the place and the time; then the sheet closes and the toast comes after', async () => {
  const made = sheet();
  const tree = await made.draw();
  try {
    await choose(tree, '🍔 Food');
    await type(tree, 'Where? (optional)', '  Five Guys ');
    await choose(tree, 'In 1 hour');
    const before = Date.now();
    await send(tree);
    assert.equal(made.server.rpcs.length, 1);
    const [name, args] = made.server.rpcs[0];
    assert.equal(name, 'make_plan');
    assert.equal(args.note_text, '🍔 Food');
    assert.equal(args.place_text, 'Five Guys');
    assert.equal(args.expected_user_id, ME);
    const start = Date.parse(args.starts);
    assert.ok(start >= before + 59 * 60e3 && start <= Date.now() + 61 * 60e3, 'in about an hour');
    assert.equal(made.server.rpcs.some(([fn]) => fn === 'invite_to_plan'), false);
    assert.equal(made.calls.closed, 1);
    assert.deepEqual(made.calls.sent, ['📋 Plan made – your friends can see it']);
  } finally { await unmount(tree); }
});

test('"Now" sends no time (the server uses its own clock); no place sends empty text', async () => {
  const made = sheet();
  const tree = await made.draw();
  try {
    await type(tree, "What's the plan?", 'Movie night');
    await send(tree);
    assert.deepEqual(made.server.rpcs.map(([name, args]) => [name, args.starts, args.place_text]), [['make_plan', null, '']]);
  } finally { await unmount(tree); }
});

test('Pick friends → invite_to_plan with only the friends you ticked; up to 12', async () => {
  const made = sheet({ friends: FRIENDS });
  const tree = await made.draw();
  try {
    await type(tree, "What's the plan?", '🎮 Chill');
    await choose(tree, 'Pick friends');
    // Nobody ticked yet: Send can't be pressed.
    assert.equal(pill(tree, 'Send invite').props.disabled, true);
    // 14 friends: "See all friends" shows everyone, with a search box.
    await act(() => pill(tree, 'See all friends (14)').props.onPress());
    assert.ok(tree.root.findByType('SearchPill'));
    for (const friend of FRIENDS.slice(0, 12)) await choose(tree, `Invite ${friend.display_name}`);
    // The 13th is refused, in words, inside the sheet.
    await choose(tree, 'Invite Uma');
    assert.equal(problem(tree), 'You can invite up to 12 friends at a time.');
    assert.equal(pressable(tree, 'Invite Uma').props.accessibilityState.checked, false);
    await send(tree);
    const [name, args] = made.server.rpcs[0];
    assert.equal(name, 'invite_to_plan');
    assert.deepEqual(args.friend_ids, FRIENDS.slice(0, 12).map((friend) => friend.id));
    assert.equal(args.note_text, '🎮 Chill');
    assert.deepEqual(made.calls.sent, ['📋 Invite sent to 12 friends']);
  } finally { await unmount(tree); }
});

test('A picked-friends send that fails is shown in the sheet and is NEVER sent to all friends', async () => {
  for (const failure of [
    { data: null, error: { code: 'P0001', message: 'None of the friends you picked can get a pull up from you right now.' }, status: 400 },
    { data: null, error: { code: 'PGRST202', message: 'no function' }, status: 404 },
  ]) {
    const made = sheet({ answers: { invite_to_plan: failure } });
    const tree = await made.draw();
    try {
      await type(tree, "What's the plan?", '🎮 Chill');
      await choose(tree, 'Pick friends');
      await choose(tree, 'Invite Sam');
      await send(tree);
      await send(tree);
      assert.deepEqual(made.server.rpcs.map(([name]) => name), ['invite_to_plan', 'invite_to_plan'], 'tried again the same way, never make_plan');
      assert.equal(made.server.rpcs[0][1].invite_id, made.server.rpcs[1][1].invite_id, 'the same invite, so it can never go out twice');
      assert.equal(made.calls.closed, 0, 'the sheet stays open');
      assert.notEqual(problem(tree), '');
      assert.doesNotMatch(problem(tree), /pull up/i);
      // "Pick friends" is still the choice.
      assert.equal(pressable(tree, 'Pick friends').props.accessibilityState.selected, true);
    } finally { await unmount(tree); }
  }
});

test('Opened from Who\'s down with a friend: Pick friends with them ticked; when picking is not on this server it says so – it never switches to All friends', async () => {
  const sam = FRIENDS[0];
  const made = sheet({ friend: sam, canPick: false });
  const tree = await made.draw();
  try {
    assert.equal(pressable(tree, 'Pick friends'), undefined, 'not offered on this server');
    assert.equal(pressable(tree, 'All friends').props.accessibilityState.selected, false);
    assert.ok(words(tree).includes("Picking friends isn't available right now."));
    await type(tree, "What's the plan?", '🍔 Food');
    assert.equal(pill(tree, 'Send invite').props.disabled, true);
    await send(tree);
    assert.deepEqual(made.server.rpcs, []);
  } finally { await unmount(tree); }
  // With picking on the server: Sam is ticked from the start.
  const ok = sheet({ friend: sam });
  const tree2 = await ok.draw();
  try {
    assert.equal(pressable(tree2, 'Pick friends').props.accessibilityState.selected, true);
    assert.equal(pressable(tree2, 'Invite Sam').props.accessibilityState.checked, true);
    assert.ok(words(tree2).some((line) => line.startsWith('Inviting Sam')));
  } finally { await unmount(tree2); }
});

test('A server without plans for all friends offers only Pick friends (and picks it)', async () => {
  const made = sheet({ canAll: false });
  const tree = await made.draw();
  try {
    assert.equal(pressable(tree, 'All friends'), undefined);
    assert.equal(pressable(tree, 'Pick friends').props.accessibilityState.selected, true);
  } finally { await unmount(tree); }
});

test("The server's no for all friends (an address, a full board) is shown inside the sheet", async () => {
  const made = sheet({ answers: { make_plan: { data: null, error: { code: 'P0001', message: 'Name a spot, not an address.' }, status: 400 } } });
  const tree = await made.draw();
  try {
    await choose(tree, '🎉 Party');
    await type(tree, 'Where? (optional)', '12 Oak Street');
    await send(tree);
    assert.equal(problem(tree), 'Name a spot, not an address.');
    assert.equal(made.calls.closed, 0);
    assert.deepEqual(made.calls.sent, []);
  } finally { await unmount(tree); }
});

test('A lost answer: "We couldn\'t tell if it was sent", everything is locked, and Send sends the same plan again', async () => {
  let tries = 0;
  const made = sheet({ answers: { make_plan: () => { tries += 1; if (tries === 1) throw new Error('Network request failed'); return { data: '2026-12-19T00:00:00Z', error: null, status: 200 }; } } });
  const tree = await made.draw();
  try {
    await choose(tree, '🍔 Food');
    await send(tree);
    assert.equal(problem(tree), "We couldn't tell if it was sent. Tap Send again – it won't be sent twice.");
    assert.equal(pressable(tree, 'Pick friends').props.disabled, true, 'who it is for can no longer change');
    assert.equal(tree.root.findAll((node) => node.type === 'TextInput')[0].props.editable, false);
    await send(tree);
    const plans = made.server.rpcs.filter(([name]) => name === 'make_plan');
    assert.equal(plans.length, 2);
    assert.equal(plans[0][1].plan, plans[1][1].plan, 'the same plan id both times');
    assert.equal(made.calls.closed, 1);
  } finally { await unmount(tree); }
});

test('Pick a time: Today / Tomorrow and − / + in 15-minute steps; a time more than 24 hours ahead is refused before sending', async () => {
  const made = sheet();
  const tree = await made.draw();
  try {
    await choose(tree, '📚 Study');
    await choose(tree, 'Pick a time');
    assert.ok(pressable(tree, 'Today'));
    assert.ok(pressable(tree, 'Tomorrow'));
    assert.ok(pill(tree, '−'));
    const clock = () => tree.root.findAll((node) => node.type === 'Text' && /\d:\d\d/.test(String(node.props.children)))[0]?.props.children;
    const first = clock();
    await act(() => pill(tree, '+').props.onPress());
    assert.notEqual(clock(), first);
    // Tomorrow at the picked time (about 2 hours from now on the clock) is more than 24 hours away.
    await choose(tree, 'Tomorrow');
    assert.ok(words(tree).includes('Pick a time in the next 24 hours.'));
    assert.equal(pill(tree, 'Share with all friends').props.disabled, true);
    await send(tree);
    assert.deepEqual(made.server.rpcs, [], 'nothing is sent');
  } finally { await unmount(tree); }
});

test('The sheet: a see-through Modal with the keyboard-safe view, its words in plain English and no "pull up"', () => {
  const source = readSource('src/components/home/plans/MakePlanSheet.tsx');
  assert.match(source, /<Modal visible=\{visible\} transparent animationType="slide"/);
  assert.match(source, /<KeyboardSafeView/);
  assert.match(source, /'use no memo';/);
  const quoted = [...source.matchAll(/(['"`])((?:(?!\1).)*)\1/g)].map((match) => match[2]).filter((text) => !text.startsWith('@/'));
  assert.equal(quoted.some((text) => /pull up/i.test(text)), false);
  assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b/, 'colours only from the theme');
  // The picked path never calls makePlan.
  const pickedPath = source.slice(source.indexOf("} else {\n        // Only ever the friends you picked"), source.indexOf('startOver();\n      onClose();'));
  assert.doesNotMatch(pickedPath, /makePlan/);
});
