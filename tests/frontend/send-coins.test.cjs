// 🪙 Sending coins to a friend: the Send coins screen (src/app/(app)/send-coins/[id].tsx) and the "Send coins"
// button on a friend's profile (src/components/coins/ProfileSendCoins.tsx). The server is a stand-in: these
// checks are about what the app shows and what it asks the server, never about real coins.
const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, loadPure, renderScreen, act, textOf, unmount, host } = require('./harness.cjs');

const MAYA = { id: 'maya-id', username: 'maya', display_name: '', avatar_path: null };
const SMALL_PRINT_START = 'Coins are only for use inside Peekaboo';

// The real words and helpers of lib/coins.ts (error texts, ids, "1,250"), with a stand-in server.
function coinsLib({ balance, here, send, ids, asked, refresh }) {
  const real = loadPure('src/lib/coins.ts', {
    react: React,
    './auth': { runAfterSignOut() {}, useMe: () => ({ userId: 'alice' }) },
    './plus': { CAN_BUY_COINS: true, buyCoinPack: async () => 'cancelled', getCoinPackPrices: async () => new Map() },
    './supabase': { supabase: {} },
  });
  return {
    ...real,
    useCoins: () => balance(),
    useCoinsHere: () => here,
    refreshCoins: async () => { asked.push('balance'); if (refresh) await refresh(); },
    newCoinId: () => { const id = real.newCoinId(); ids.push(id); return id; },
    sendCoins: send,
  };
}

// `send(me, to, coins, giftId)` is the stand-in for the server; every call is kept in state.sent.
function sendScreen({ balance = 1250, here = true, person = MAYA, send = async () => true, id = 'maya-id', canGoBack = true, refresh, lib } = {}) {
  const state = { balance, sent: [], ids: [], lookedUp: [], asked: [] };
  const screen = loadScreen('src/app/(app)/send-coins/[id].tsx', {
    'expo-router': {
      router: {
        ...Object.fromEntries(['back', 'push', 'replace'].map((name) => [name, (...args) => screen.calls.routes.push([name, ...args])])),
        canGoBack: () => canGoBack,
      },
      useLocalSearchParams: () => ({ id }),
    },
    '@/components/Bouncy': { Bouncy: host('Bouncy') },
    '@/components/coins/CoinArt': { CoinIcon: host('CoinIcon') },
    // The real top bar of the coin screens (its Go back button is checked here too).
    '@/components/coins/GoldHeader': loadScreen('src/components/coins/GoldHeader.tsx', {
      '@/lib/coins': { gold: {} },
      '@/components/Bouncy': { Bouncy: host('Bouncy') },
      'expo-status-bar': { StatusBar: host('StatusBar') },
    }).exports,
    '@/lib/coinAmount': loadPure('src/lib/coinAmount.ts'),
    '@/lib/coins': lib ?? coinsLib({
      balance: () => state.balance,
      here,
      ids: state.ids,
      asked: state.asked,
      refresh: refresh ? () => refresh(state) : undefined,
      send: async (...args) => { state.sent.push(args); return send(...args); },
    }),
    '@/lib/profiles': { fetchProfile: async (who) => { state.lookedUp.push(who); if (person instanceof Error) throw person; return person; } },
  });
  return { screen, state };
}

const texts = (tree) => tree.root.findAllByType('Text').map(textOf);
const allText = (tree) => texts(tree).join(' | ');
const buttons = (tree) => tree.root.findAllByType('Bouncy');
const byLabel = (tree, label) => buttons(tree).find((node) => (label instanceof RegExp ? label.test(node.props.accessibilityLabel) : node.props.accessibilityLabel === label));
// The big gold button is the one that shows these words.
const byTitle = (tree, title) => buttons(tree).find((node) => textOf(node) === title);
const press = (tree, node) => act(() => node.props.onPress());
async function typeDigits(tree, digits) {
  for (const digit of String(digits)) await press(tree, byLabel(tree, digit));
}
const amountShown = (tree) => tree.root.findAll((node) => typeof node.props.accessibilityLabel === 'string' && /^(Amount: |No amount yet)/.test(node.props.accessibilityLabel))[0].props.accessibilityLabel;

test('it shows who you send to, your balance, the number pad, the quick picks and the small print', async () => {
  const { screen, state } = sendScreen();
  const tree = await renderScreen(screen);
  try {
    assert.deepEqual(state.lookedUp, ['maya-id']);
    assert.ok(texts(tree).includes('To maya'));
    assert.ok(texts(tree).includes('You have 1,250'));
    assert.equal(tree.root.findAllByType('Avatar')[0].props.name, 'maya');
    for (const label of ['10 coins', '50 coins', '100 coins', '500 coins', 'All your coins', '0', '5', '9', 'Delete the last number', 'Go back']) {
      assert.ok(byLabel(tree, label), `there is a "${label}" button`);
    }
    assert.ok(buttons(tree).every((node) => node.props.accessibilityRole === 'button' && node.props.accessibilityLabel));
    assert.ok(texts(tree).some((text) => text.startsWith(SMALL_PRINT_START)));
    // Nothing picked yet: Send can't be pressed.
    assert.equal(byTitle(tree, 'Send').props.disabled, true);
    assert.equal(amountShown(tree), 'No amount yet');
  } finally { await unmount(tree); }
});

test('the number pad types whole numbers only: no leading zero, and the last number can be rubbed out', async () => {
  const { screen } = sendScreen();
  const tree = await renderScreen(screen);
  try {
    await typeDigits(tree, '0');
    assert.equal(amountShown(tree), 'No amount yet');
    assert.equal(byTitle(tree, 'Send').props.disabled, true);
    await typeDigits(tree, '120');
    assert.equal(amountShown(tree), 'Amount: 120 coins');
    assert.equal(byTitle(tree, 'Send').props.disabled, false);
    await press(tree, byLabel(tree, 'Delete the last number'));
    assert.equal(amountShown(tree), 'Amount: 12 coins');
    await press(tree, byLabel(tree, 'Delete the last number'));
    await press(tree, byLabel(tree, 'Delete the last number'));
    assert.equal(amountShown(tree), 'No amount yet');
    assert.equal(byTitle(tree, 'Send').props.disabled, true);
  } finally { await unmount(tree); }
});

test('the quick picks and "All" fill in the amount', async () => {
  const { screen } = sendScreen({ balance: 1250 });
  const tree = await renderScreen(screen);
  try {
    await press(tree, byLabel(tree, '50 coins'));
    assert.equal(amountShown(tree), 'Amount: 50 coins');
    await press(tree, byLabel(tree, 'All your coins'));
    assert.equal(amountShown(tree), 'Amount: 1,250 coins');
    assert.equal(byTitle(tree, 'Send').props.disabled, false);
  } finally { await unmount(tree); }
});

test('"All" can\'t be pressed with no coins, or while the balance is still loading', async () => {
  for (const balance of [0, null, -40]) {
    const { screen } = sendScreen({ balance });
    const tree = await renderScreen(screen);
    try {
      assert.equal(byLabel(tree, 'All your coins').props.disabled, true, `balance ${balance}`);
    } finally { await unmount(tree); }
  }
});

test('"Are you sure?" comes first: nothing is sent until Send is tapped there, and Cancel sends nothing', async () => {
  const { screen, state } = sendScreen();
  const tree = await renderScreen(screen);
  try {
    await press(tree, byLabel(tree, '100 coins'));
    await press(tree, byTitle(tree, 'Send'));
    assert.deepEqual(state.sent, [], 'the first Send only opens the question');
    assert.ok(texts(tree).includes('Send 100 coins to maya?'));
    assert.ok(texts(tree).includes('Coins can’t be taken back once sent. Coins have no cash value.'));
    assert.ok(texts(tree).some((text) => text.startsWith(SMALL_PRINT_START)));
    assert.ok(byLabel(tree, 'Cancel'));
    await press(tree, byLabel(tree, 'Cancel'));
    assert.deepEqual(state.sent, []);
    assert.ok(texts(tree).includes('To maya'), 'back on the amount step');
    assert.equal(amountShown(tree), 'Amount: 100 coins');
  } finally { await unmount(tree); }
});

test('confirming sends once with the right things, says "Sent! 🪙" and goes back', async () => {
  const { screen, state } = sendScreen();
  const tree = await renderScreen(screen);
  try {
    await typeDigits(tree, '100');
    await press(tree, byTitle(tree, 'Send'));
    assert.equal(state.ids.length, 1, 'one id, made when the question opens');
    await press(tree, byLabel(tree, 'Send 100 coins to maya'));
    assert.deepEqual(state.sent, [['alice', 'maya-id', 100, state.ids[0]]]);
    assert.match(state.ids[0], /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.ok(texts(tree).includes('Sent! 🪙'));
    assert.deepEqual(screen.calls.routes, []);
    // The screen closes by itself a moment later.
    await act(() => screen.calls.timers.at(-1)());
    assert.deepEqual(screen.calls.routes, [['back']]);
  } finally { await unmount(tree); }
});

test('"1 coin" is worded right', async () => {
  const { screen } = sendScreen();
  const tree = await renderScreen(screen);
  try {
    await typeDigits(tree, '1');
    await press(tree, byTitle(tree, 'Send'));
    assert.ok(texts(tree).includes('Send 1 coin to maya?'));
  } finally { await unmount(tree); }
});

test('a double tap on the confirm button starts only one request, and the buttons are off while it runs', async () => {
  let finish;
  const { screen, state } = sendScreen({ send: () => new Promise((resolve) => { finish = resolve; }) });
  const tree = await renderScreen(screen);
  try {
    await press(tree, byLabel(tree, '50 coins'));
    await press(tree, byTitle(tree, 'Send'));
    const confirm = byLabel(tree, 'Send 50 coins to maya');
    // Two taps before the screen has drawn again.
    await act(() => { confirm.props.onPress(); confirm.props.onPress(); });
    assert.equal(state.sent.length, 1);
    assert.equal(byLabel(tree, 'Send 50 coins to maya').props.disabled, true);
    assert.equal(byLabel(tree, 'Cancel').props.disabled, true);
    assert.equal(byLabel(tree, 'Go back').props.disabled, true);
    // A third tap while it's still running.
    await press(tree, byLabel(tree, 'Send 50 coins to maya'));
    assert.equal(state.sent.length, 1);
    await act(() => finish(true));
    assert.ok(texts(tree).includes('Sent! 🪙'));
    assert.equal(state.sent.length, 1);
  } finally { await unmount(tree); }
});

test('"already went through" (false) counts as sent', async () => {
  const { screen } = sendScreen({ send: async () => false });
  const tree = await renderScreen(screen);
  try {
    await press(tree, byLabel(tree, '10 coins'));
    await press(tree, byTitle(tree, 'Send'));
    await press(tree, byLabel(tree, 'Send 10 coins to maya'));
    assert.ok(texts(tree).includes('Sent! 🪙'));
  } finally { await unmount(tree); }
});

test('trying again after a problem uses the same id; a second send gets a new one', async () => {
  let fail = true;
  const { screen, state } = sendScreen({ send: async () => { if (fail) throw new Error('Network request failed'); return true; } });
  const tree = await renderScreen(screen);
  try {
    await press(tree, byLabel(tree, '100 coins'));
    await press(tree, byTitle(tree, 'Send'));
    await press(tree, byLabel(tree, 'Send 100 coins to maya'));
    assert.ok(texts(tree).includes('No internet. Try again.'));
    assert.ok(!texts(tree).includes('Sent! 🪙'));
    // Try again right there.
    await press(tree, byLabel(tree, 'Try again: send 100 coins to maya'));
    // Cancel, and ask for the very same amount again: still the same send.
    await press(tree, byLabel(tree, 'Cancel'));
    await press(tree, byTitle(tree, 'Send'));
    fail = false;
    await press(tree, byLabel(tree, 'Send 100 coins to maya'));
    assert.equal(state.sent.length, 3);
    assert.equal(new Set(state.sent.map((args) => args[3])).size, 1, 'all three tries carry one id');
    assert.ok(texts(tree).includes('Sent! 🪙'));
  } finally { await unmount(tree); }

  // A new send (the screen opened again) gets its own id.
  const again = sendScreen();
  const tree2 = await renderScreen(again.screen);
  try {
    await press(tree2, byLabel(tree2, '100 coins'));
    await press(tree2, byTitle(tree2, 'Send'));
    await press(tree2, byLabel(tree2, 'Send 100 coins to maya'));
    assert.equal(again.state.sent.length, 1);
    assert.notEqual(again.state.sent[0][3], state.sent[0][3]);
  } finally { await unmount(tree2); }
});

test('cancelling without trying, or changing the amount after a problem, makes a new id', async () => {
  let fail = true;
  const { screen, state } = sendScreen({ send: async () => { if (fail) throw new Error('boom'); return true; } });
  const tree = await renderScreen(screen);
  try {
    // Opened and cancelled, never tried: the next question is a new send.
    await press(tree, byLabel(tree, '10 coins'));
    await press(tree, byTitle(tree, 'Send'));
    await press(tree, byLabel(tree, 'Cancel'));
    await press(tree, byTitle(tree, 'Send'));
    assert.equal(state.ids.length, 2);
    assert.notEqual(state.ids[0], state.ids[1]);
    // It fails, and then a different amount is picked: a new send again.
    await press(tree, byLabel(tree, 'Send 10 coins to maya'));
    assert.ok(texts(tree).includes("That didn't work. Please try again."));
    await press(tree, byLabel(tree, 'Cancel'));
    await press(tree, byLabel(tree, '50 coins'));
    await press(tree, byTitle(tree, 'Send'));
    fail = false;
    await press(tree, byLabel(tree, 'Send 50 coins to maya'));
    assert.deepEqual(state.sent.map((args) => [args[2], args[3]]), [[10, state.ids[1]], [50, state.ids[2]]]);
    assert.equal(new Set(state.ids).size, 3);
  } finally { await unmount(tree); }
});

test('more than you have: Send explains and becomes "Get coins", which opens the store and sends nothing', async () => {
  const { screen, state } = sendScreen({ balance: 40 });
  const tree = await renderScreen(screen);
  try {
    await press(tree, byLabel(tree, '50 coins'));
    assert.ok(texts(tree).includes("That's more than you have (40 coins)."));
    assert.equal(byTitle(tree, 'Send'), undefined);
    const getCoins = byTitle(tree, 'Get coins');
    assert.equal(getCoins.props.accessibilityLabel, 'Not enough coins. Get coins');
    await press(tree, getCoins);
    assert.deepEqual(screen.calls.routes, [['push', '/coins']]);
    assert.deepEqual(state.sent, []);
    assert.deepEqual(state.ids, []);
    // "All" is exactly what you have, so it can be sent.
    await press(tree, byLabel(tree, 'All your coins'));
    assert.equal(amountShown(tree), 'Amount: 40 coins');
    assert.equal(byTitle(tree, 'Send').props.disabled, false);
  } finally { await unmount(tree); }
});

test('the server says not enough coins: plain words and "Get coins" instead of trying again', async () => {
  const { screen, state } = sendScreen({ send: async () => { throw { code: 'P0001', message: 'not_enough_coins' }; } });
  const tree = await renderScreen(screen);
  try {
    await press(tree, byLabel(tree, '500 coins'));
    await press(tree, byTitle(tree, 'Send'));
    await press(tree, byLabel(tree, 'Send 500 coins to maya'));
    assert.ok(texts(tree).includes("You don't have enough coins for that."));
    assert.equal(byTitle(tree, 'Try again'), undefined);
    await press(tree, byTitle(tree, 'Get coins'));
    assert.deepEqual(screen.calls.routes, [['push', '/coins']]);
    assert.equal(state.sent.length, 1);
    assert.deepEqual(state.asked, ['balance'], 'the real balance is asked for');
  } finally { await unmount(tree); }
});

test('after getting more coins the same send can be tried again, with the same id', async () => {
  let fail = true;
  const { screen, state } = sendScreen({ balance: 500, send: async () => { if (fail) throw { code: 'P0001', message: 'not_enough_coins' }; return true; } });
  const tree = await renderScreen(screen);
  try {
    await press(tree, byLabel(tree, '500 coins'));
    await press(tree, byTitle(tree, 'Send'));
    await press(tree, byLabel(tree, 'Send 500 coins to maya'));
    assert.ok(byTitle(tree, 'Get coins'));
    // Coins were bought: the balance went up, and the screen is drawn again.
    state.balance = 1100;
    fail = false;
    await act(() => tree.update(React.createElement(screen.Component)));
    assert.equal(byTitle(tree, 'Get coins'), undefined);
    await press(tree, byLabel(tree, 'Try again: send 500 coins to maya'));
    assert.equal(state.sent.length, 2);
    assert.equal(state.sent[0][3], state.sent[1][3]);
    assert.ok(texts(tree).includes('Sent! 🪙'));
  } finally { await unmount(tree); }
});

test('coins that can\'t be sent (from test purchases, or just bought and on hold): plain words, OK, and no "Try again" or "Get coins"', async () => {
  for (const [word, plain] of [
    ['test_coins_stay', "Coins from test purchases can't be sent."],
    ['coins_on_hold', "Coins you just bought can't be sent yet. Please try again later."],
  ]) {
    const { screen, state } = sendScreen({ send: async () => { throw { code: 'P0001', message: word }; } });
    const tree = await renderScreen(screen);
    try {
      await press(tree, byLabel(tree, '100 coins'));
      await press(tree, byTitle(tree, 'Send'));
      await press(tree, byLabel(tree, 'Send 100 coins to maya'));
      assert.ok(texts(tree).includes(plain), plain);
      assert.ok(!allText(tree).includes(word), 'never the server\'s short word');
      assert.ok(!allText(tree).includes("That didn't work"), 'not the "something went wrong" words');
      // You HAVE the coins, so the store is not the answer, and tapping again right away changes nothing.
      assert.equal(byTitle(tree, 'Try again'), undefined);
      assert.equal(byTitle(tree, 'Get coins'), undefined);
      assert.equal(byTitle(tree, 'Send'), undefined);
      assert.equal(byLabel(tree, 'Cancel'), undefined);
      assert.deepEqual(state.asked, [], 'the balance was right, so it is not asked for again');
      // OK goes back to the amount, where a smaller amount can be picked. Nothing was sent twice.
      await press(tree, byLabel(tree, 'OK'));
      assert.ok(texts(tree).includes('To maya'), 'back on the amount step');
      assert.equal(state.sent.length, 1);
      assert.deepEqual(screen.calls.routes, []);
    } finally { await unmount(tree); }
  }
});

test('someone who isn\'t a friend: the server\'s no is shown in plain words, never its short word', async () => {
  for (const [word, plain] of [
    ['not_friends', 'You can only send coins to people you follow who follow you back.'],
    ['blocked', "You can't send coins to this person."],
    ['not_yourself', "You can't send coins to yourself."],
  ]) {
    const { screen, state } = sendScreen({ send: async () => { throw { code: 'P0001', message: word }; } });
    const tree = await renderScreen(screen);
    try {
      await press(tree, byLabel(tree, '10 coins'));
      await press(tree, byTitle(tree, 'Send'));
      await press(tree, byLabel(tree, 'Send 10 coins to maya'));
      assert.ok(texts(tree).includes(plain), plain);
      assert.ok(!allText(tree).includes(word));
      assert.ok(!texts(tree).includes('Sent! 🪙'));
      assert.deepEqual(screen.calls.routes, []);
      // Trying again can't change this answer: no "Try again", only a way out that sends nothing.
      assert.equal(byTitle(tree, 'Try again'), undefined);
      assert.equal(byTitle(tree, 'Send'), undefined);
      assert.equal(byLabel(tree, 'Cancel'), undefined);
      await press(tree, byLabel(tree, 'OK'));
      assert.ok(texts(tree).includes('To maya'), 'back on the amount step');
      assert.equal(state.sent.length, 1);
    } finally { await unmount(tree); }
  }
});

test('an amount that was tried keeps its id, even after looking at another amount in between', async () => {
  let fail = true;
  const { screen, state } = sendScreen({ send: async () => { if (fail) throw new Error('Network request failed'); return true; } });
  const tree = await renderScreen(screen);
  try {
    // 100 is tried and the answer gets lost (it may have gone through).
    await press(tree, byLabel(tree, '100 coins'));
    await press(tree, byTitle(tree, 'Send'));
    await press(tree, byLabel(tree, 'Send 100 coins to maya'));
    await press(tree, byLabel(tree, 'Cancel'));
    // A look at 50, without sending it.
    await press(tree, byLabel(tree, '50 coins'));
    await press(tree, byTitle(tree, 'Send'));
    await press(tree, byLabel(tree, 'Cancel'));
    // Back to 100: it must be the same send as before.
    await press(tree, byLabel(tree, '100 coins'));
    await press(tree, byTitle(tree, 'Send'));
    fail = false;
    await press(tree, byLabel(tree, 'Send 100 coins to maya'));
    assert.equal(state.sent.length, 2);
    assert.equal(state.sent[0][3], state.sent[1][3]);
    assert.deepEqual(state.sent.map((args) => args[2]), [100, 100]);
  } finally { await unmount(tree); }
});

test('the answer got lost, you left and opened Send coins again: the same send keeps its id, so the coins go only once', async () => {
  // The real lib/coins.ts (it keeps the id of a send whose answer never came), with a stand-in server that sends
  // each id once – and loses the answer of the very first try.
  const server = { balance: 1250, done: new Set(), calls: [], loseNext: true };
  const refreshes = [];
  const real = loadPure('src/lib/coins.ts', {
    react: React,
    './auth': { runAfterSignOut() {}, useMe: () => ({ userId: 'alice' }) },
    './plus': { CAN_BUY_COINS: true, buyCoinPack: async () => 'cancelled', getCoinPackPrices: async () => new Map() },
    './supabase': {
      supabase: {
        rpc: async (name, args) => {
          assert.equal(name, 'send_coins');
          server.calls.push(args.gift_id);
          let sent = false;
          if (!server.done.has(args.gift_id)) { server.done.add(args.gift_id); server.balance -= args.coins; sent = true; }
          if (server.loseNext) { server.loseNext = false; throw new TypeError('Network request failed'); }
          return { data: { balance: server.balance, sent }, error: null };
        },
      },
    },
  });
  const lib = { ...real, useCoins: () => 1250, useCoinsHere: () => true, refreshCoins: async (who) => { refreshes.push(who); } };

  const first = sendScreen({ lib });
  const tree = await renderScreen(first.screen);
  try {
    await press(tree, byLabel(tree, '100 coins'));
    await press(tree, byTitle(tree, 'Send'));
    await press(tree, byLabel(tree, 'Send 100 coins to maya'));
    assert.ok(texts(tree).includes('No internet. Try again.'));
    // The balance is asked for again, so the screen can show that the coins already left.
    assert.deepEqual(refreshes, ['alice']);
  } finally { await unmount(tree); }

  // Opened again (from Maya's profile), the same 100 coins.
  const second = sendScreen({ lib });
  const tree2 = await renderScreen(second.screen);
  try {
    await press(tree2, byLabel(tree2, '100 coins'));
    await press(tree2, byTitle(tree2, 'Send'));
    await press(tree2, byLabel(tree2, 'Send 100 coins to maya'));
    assert.ok(texts(tree2).includes('Sent! 🪙'));
    assert.equal(server.calls.length, 2);
    assert.equal(server.calls[0], server.calls[1], 'the same id both times');
    assert.equal(server.balance, 1150, 'sent once, not twice');
  } finally { await unmount(tree2); }

  // Once it is known to be done, a new send of the same amount is a new send (a new id).
  const third = sendScreen({ lib });
  const tree3 = await renderScreen(third.screen);
  try {
    await press(tree3, byLabel(tree3, '100 coins'));
    await press(tree3, byTitle(tree3, 'Send'));
    await press(tree3, byLabel(tree3, 'Send 100 coins to maya'));
    assert.equal(server.calls.length, 3);
    assert.notEqual(server.calls[2], server.calls[0]);
    assert.equal(server.balance, 1050);
  } finally { await unmount(tree3); }
});

test('the balance on screen was too high: once the real one is known, buying up to the old number brings "Try again" back', async () => {
  // The screen thinks 100, the server knows 0.
  const { screen, state } = sendScreen({
    balance: 100,
    send: async () => { throw { code: 'P0001', message: 'not_enough_coins' }; },
    refresh: (state) => { state.balance = 0; },
  });
  const tree = await renderScreen(screen);
  try {
    await press(tree, byLabel(tree, '50 coins'));
    await press(tree, byTitle(tree, 'Send'));
    await press(tree, byLabel(tree, 'Send 50 coins to maya'));
    await act(() => tree.update(React.createElement(screen.Component)));
    assert.ok(byTitle(tree, 'Get coins'));
    assert.equal(byTitle(tree, 'Try again'), undefined);
    // 100 coins are bought: the same number the screen wrongly showed before.
    state.balance = 100;
    await act(() => tree.update(React.createElement(screen.Component)));
    assert.equal(byTitle(tree, 'Get coins'), undefined);
    assert.ok(byLabel(tree, 'Try again: send 50 coins to maya'));
  } finally { await unmount(tree); }
});

test('opened straight from a link (nothing to go back to): closing goes home instead', async () => {
  const { screen } = sendScreen({ canGoBack: false });
  const tree = await renderScreen(screen);
  try {
    await press(tree, byLabel(tree, '10 coins'));
    await press(tree, byTitle(tree, 'Send'));
    await press(tree, byLabel(tree, 'Send 10 coins to maya'));
    await act(() => screen.calls.timers.at(-1)());
    assert.deepEqual(screen.calls.routes, [['replace', '/']]);
  } finally { await unmount(tree); }
});

test('leaving while the request is still running: nothing is drawn or closed afterwards', async () => {
  let finish;
  const { screen, state } = sendScreen({ send: () => new Promise((resolve) => { finish = resolve; }) });
  const tree = await renderScreen(screen);
  await press(tree, byLabel(tree, '10 coins'));
  await press(tree, byTitle(tree, 'Send'));
  await press(tree, byLabel(tree, 'Send 10 coins to maya'));
  const timersBefore = screen.calls.timers.length;
  await unmount(tree);
  await act(() => finish(true));
  assert.equal(state.sent.length, 1);
  assert.equal(screen.calls.timers.length, timersBefore, 'no "close by itself" timer after leaving');
  assert.deepEqual(screen.calls.routes, []);
});

test('while the balance is still loading the amount can still be confirmed (the server checks it)', async () => {
  const { screen, state } = sendScreen({ balance: null });
  const tree = await renderScreen(screen);
  try {
    assert.ok(texts(tree).includes('…'));
    await press(tree, byLabel(tree, '10 coins'));
    await press(tree, byTitle(tree, 'Send'));
    await press(tree, byLabel(tree, 'Send 10 coins to maya'));
    assert.equal(state.sent.length, 1);
  } finally { await unmount(tree); }
});

test('a person who can\'t be found: no amount, no Send, and "Try again" looks again', async () => {
  for (const person of [null, new Error('Network request failed')]) {
    const { screen, state } = sendScreen({ person });
    const tree = await renderScreen(screen);
    try {
      assert.ok(texts(tree).includes("Couldn't find this person"));
      assert.equal(byTitle(tree, 'Send'), undefined);
      await press(tree, byLabel(tree, 'Try again'));
      assert.equal(state.lookedUp.length, 2);
      assert.deepEqual(state.sent, []);
    } finally { await unmount(tree); }
  }
});

test('a server without coins: the screen only says so, nothing can be sent', async () => {
  const { screen, state } = sendScreen({ here: false });
  const tree = await renderScreen(screen);
  try {
    assert.ok(texts(tree).includes("Coins aren't here yet"));
    assert.equal(byTitle(tree, 'Send'), undefined);
    assert.equal(byLabel(tree, '10 coins'), undefined);
    assert.ok(byLabel(tree, 'Go back'));
    assert.deepEqual(state.sent, []);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// The button on a friend's profile.
// ---------------------------------------------------------------------------

function profileButton(here) {
  const part = loadScreen('src/components/coins/ProfileSendCoins.tsx', {
    '@/components/Bouncy': { Bouncy: host('Bouncy') },
    '@/components/coins/CoinArt': { CoinIcon: host('CoinIcon') },
    '@/lib/coins': { gold: {}, useCoinsHere: () => here, useCoins: () => { part.calls.askedBalance = (part.calls.askedBalance ?? 0) + 1; return null; } },
  });
  return part;
}
async function renderButton(part, person) {
  let tree;
  await renderer.act(async () => { tree = renderer.create(React.createElement(part.exports.ProfileSendCoins, { person })); });
  return tree;
}

test('profile: "Send coins" opens the Send coins screen for that person, and sends nothing itself', async () => {
  const part = profileButton(true);
  const tree = await renderButton(part, { ...MAYA, display_name: 'Maya B' });
  try {
    const button = tree.root.findByType('Bouncy');
    assert.equal(textOf(button), 'Send coins');
    assert.equal(button.props.accessibilityRole, 'button');
    assert.equal(button.props.accessibilityLabel, 'Send coins to Maya B');
    await act(() => button.props.onPress());
    assert.deepEqual(part.calls.routes, [['push', '/send-coins/maya-id']]);
  } finally { await unmount(tree); }
});

test('profile: no "Send coins" button on a server without coins', async () => {
  const part = profileButton(false);
  const tree = await renderButton(part, MAYA);
  try {
    assert.equal(tree.toJSON(), null);
    // The button asks for the balance: that is how the app finds out the server has no coins.
    assert.ok(part.calls.askedBalance >= 1);
  } finally { await unmount(tree); }
});
