// 🪙 The limited badge ("Gold Eye #7 of 100"): the card in the coin store
// (src/components/coins/StoreBadgeDrop.tsx) and the gold pill on a profile
// (src/components/coins/ProfileGoldBadge.tsx), with the real src/lib/coins.ts talking to a pretend server.
const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, loadPure, act, textOf, unmount, host } = require('./harness.cjs');

const SMALL_PRINT = 'Coins are only for use inside Peekaboo. They have no cash value and can’t be cashed out.';
const NOT_THERE = { data: null, error: { code: 'PGRST202', message: 'not there yet' }, status: 404 };

// A pretend server and phone. `state` can be changed by a test while the card is open; `calls` keeps every
// question to the server as [name, args].
function world({ me = 'alice', coins = 600, sold = 63, mine = null, active = true, total = 100, here = true, badges = {}, buy } = {}) {
  const state = { me, coins, here, drop: { id: 'gold_eye', name: 'Gold Eye', total, sold, price_coins: 500, active, mine }, badges, buy, dropFails: false };
  const calls = [];
  const supabase = {
    rpc: async (name, args) => {
      calls.push([name, args]);
      if (!state.here) return NOT_THERE;
      if (name === 'my_coins') return { data: state.coins, error: null, status: 200 };
      if (name === 'badge_drop_status') {
        if (state.dropFails) return { data: null, error: { message: 'Network request failed' }, status: 0 };
        return { data: { ...state.drop, left: Math.max(state.drop.total - state.drop.sold, 0) }, error: null, status: 200 };
      }
      if (name === 'badges_of') return { data: args.people.flatMap((person) => state.badges[person] ?? []), error: null, status: 200 };
      if (name === 'buy_badge') {
        if (state.buy) return state.buy(args);
        // The real rule: the next number in order, and the coins go down.
        state.drop.sold += 1;
        state.drop.mine = state.drop.sold;
        state.coins -= state.drop.price_coins;
        state.badges[state.me] = [{ user_id: state.me, drop_id: 'gold_eye', name: 'Gold Eye', number: state.drop.sold, total: state.drop.total }];
        return { data: { drop_id: 'gold_eye', name: 'Gold Eye', number: state.drop.sold, total: state.drop.total, balance: state.coins }, error: null };
      }
      throw new Error(`the test server has no ${name}`);
    },
  };
  const auth = { useMe: () => ({ userId: state.me, profile: null }), runAfterSignOut() {} };
  // The real coin library (src/lib/coins.ts) with the pretend server.
  const coinsLib = loadPure('src/lib/coins.ts', {
    react: React,
    './auth': auth,
    './plus': { CAN_BUY_COINS: false, buyCoinPack: async () => 'cancelled', getCoinPackPrices: async () => ({}) },
    './supabase': { supabase },
  });
  assert.equal(typeof coinsLib.fetchBadgeDrop, 'function', 'the real coin library loaded');
  const shared = { '@/lib/coins': coinsLib, '@/lib/auth': auth };
  const eye = loadScreen('src/components/coins/GoldEyeMark.tsx', shared);
  const pills = loadScreen('src/components/coins/ProfileGoldBadge.tsx', { ...shared, '@/components/coins/GoldEyeMark': eye.exports });
  const store = loadScreen('src/components/coins/StoreBadgeDrop.tsx', {
    ...shared,
    '@/components/coins/GoldEyeMark': eye.exports,
    '@/components/coins/ProfileGoldBadge': pills.exports,
    '@/components/coins/CoinArt': { Sparkle: host('Sparkle') },
  });
  const show = async (Component, props) => {
    let tree;
    await renderer.act(async () => { tree = renderer.create(React.createElement(Component, props)); });
    // One more turn, so answers that started in the first one (your coins) are on screen too.
    await act(async () => {});
    return tree;
  };
  return {
    state, calls, store, pills,
    card: (props = {}) => show(store.exports.StoreBadgeDrop, props),
    pill: (userId) => show(pills.exports.ProfileBadgePills, { userId }),
    // (Copied, so things made inside the app's own world compare like plain ones.)
    asked: (name) => calls.filter(([called]) => called === name).map(([, args]) => JSON.parse(JSON.stringify(args))),
  };
}

const texts = (tree) => tree.root.findAllByType('Text').map(textOf);
const buttons = (tree) => tree.root.findAllByType('Pressable').map((node) => node.props.accessibilityLabel);
const press = (tree, label) => {
  const found = tree.root.findAllByType('Pressable').find((node) => node.props.accessibilityLabel === label);
  assert.ok(found, `a "${label}" button (there are: ${buttons(tree).join(', ') || 'none'})`);
  return found;
};

test('the card says what the badge is, how many are left, the price, and the exact number you would get', async () => {
  const { card, asked } = world();
  const tree = await card();
  try {
    const words = texts(tree);
    for (const line of ['Gold Eye', 'Limited: only 100, ever', '37 of 100 left', '500 coins', 'You’ll get Gold Eye #64 of 100', SMALL_PRINT]) {
      assert.ok(words.includes(line), `"${line}" is on the card (it says: ${words.join(' | ')})`);
    }
    assert.ok(words.some((line) => line.includes('a number or two higher')), 'it says the number may be a little higher');
    assert.deepEqual(buttons(tree), ['Get it · 500 coins']);
    assert.equal(tree.root.findAllByProps({ accessibilityLabel: 'Gold Eye badge' }).length > 0, true, 'the Gold Eye art is there');
    assert.deepEqual(asked('badge_drop_status'), [{ drop_id: 'gold_eye' }]);
    assert.deepEqual(asked('buy_badge'), [], 'nothing is bought by looking');
  } finally { await unmount(tree); }
});

test('"Get it" asks "Are you sure?" first; Cancel buys nothing', async () => {
  const { card, asked } = world();
  const tree = await card();
  try {
    await act(() => press(tree, 'Get it · 500 coins').props.onPress());
    const words = texts(tree);
    assert.ok(words.includes('Are you sure?'));
    assert.ok(words.includes('Buy Gold Eye #64 of 100 for 500 coins? It shows on your profile forever.'));
    assert.deepEqual(buttons(tree), ['Cancel', 'Buy · 500 coins']);
    assert.deepEqual(asked('buy_badge'), [], 'the question alone buys nothing');

    await act(() => press(tree, 'Cancel').props.onPress());
    assert.ok(!texts(tree).includes('Are you sure?'));
    assert.deepEqual(buttons(tree), ['Get it · 500 coins']);
    assert.deepEqual(asked('buy_badge'), []);
  } finally { await unmount(tree); }
});

test('Buy asks the server once – also on a double tap – and then says which number you got', async () => {
  const { card, asked, store, state } = world();
  let answer;
  const real = state.buy;
  state.buy = (args) => new Promise((resolve) => { answer = () => { state.buy = real; state.drop.sold = 64; state.drop.mine = 64; state.coins = 100; resolve({ data: { drop_id: args.drop_id, name: 'Gold Eye', number: 64, total: 100, balance: 100 }, error: null }); }; });
  const tree = await card();
  try {
    await act(() => press(tree, 'Get it · 500 coins').props.onPress());
    const buy = press(tree, 'Buy · 500 coins');
    await act(() => { buy.props.onPress(); buy.props.onPress(); });
    // While the server is thinking: both buttons are switched off, and a third tap does nothing either.
    assert.equal(press(tree, 'Buy · 500 coins').props.disabled, true);
    assert.equal(press(tree, 'Cancel').props.disabled, true);
    await act(() => press(tree, 'Buy · 500 coins').props.onPress());
    assert.deepEqual(asked('buy_badge'), [{ drop_id: 'gold_eye', expected_user_id: 'alice' }]);

    await act(() => answer());
    const words = texts(tree);
    assert.ok(words.includes('You got Gold Eye #64 of 100'), `the celebration (it says: ${words.join(' | ')})`);
    assert.equal(tree.root.findAllByType('Sparkle').length, 1, 'with a sparkle');
    assert.deepEqual(buttons(tree), [], 'nothing more to buy');
    assert.deepEqual(asked('buy_badge').length, 1);
    assert.equal(asked('badge_drop_status').length >= 2, true, 'the card was loaded again after buying');
    assert.equal(store.calls.routes.length, 0);
  } finally { await unmount(tree); }
});

test('someone bought while you were deciding: the question and the celebration show the true number', async () => {
  const { card, state } = world();
  const tree = await card();
  try {
    // Two more were sold before the tap on "Get it": the question is loaded again and says #66.
    state.drop.sold = 65;
    await act(() => press(tree, 'Get it · 500 coins').props.onPress());
    assert.ok(texts(tree).includes('Buy Gold Eye #66 of 100 for 500 coins? It shows on your profile forever.'));
    // One more slips in before the tap on Buy: the server gives #67, and that is what the card says.
    state.drop.sold = 66;
    await act(() => press(tree, 'Buy · 500 coins').props.onPress());
    assert.ok(texts(tree).includes('You got Gold Eye #67 of 100'));
  } finally { await unmount(tree); }
});

test('you already own one: "You own Gold Eye #7 of 100" and no button', async () => {
  const { card } = world({ mine: 7, sold: 80 });
  const tree = await card();
  try {
    assert.ok(texts(tree).includes('You own Gold Eye #7 of 100'));
    assert.deepEqual(buttons(tree), []);
    assert.equal(tree.root.findAllByType('Sparkle').length, 0, 'the sparkle is only for the moment you buy it');
  } finally { await unmount(tree); }
});

test('sold out: "Sold out. Gone forever." and no button', async () => {
  const { card } = world({ sold: 100 });
  const tree = await card();
  try {
    assert.ok(texts(tree).includes('Sold out. Gone forever.'));
    assert.ok(!texts(tree).some((line) => line.startsWith('You’ll get')));
    assert.deepEqual(buttons(tree), []);
  } finally { await unmount(tree); }
});

test('nothing is shown when the badge is not for sale, cannot load, the server has no coins, or nobody is logged in', async () => {
  for (const [why, setup] of [
    ['not for sale', { active: false }],
    ['no coins on this server', { here: false }],
    ['logged out', { me: null }],
  ]) {
    const { card, asked } = world(setup);
    const tree = await card();
    try {
      assert.equal(tree.toJSON(), null, why);
      assert.deepEqual(asked('buy_badge'), []);
    } finally { await unmount(tree); }
  }
  const { card, state } = world();
  state.dropFails = true;
  const tree = await card();
  try { assert.equal(tree.toJSON(), null, 'cannot load'); } finally { await unmount(tree); }
});

test('switched off for sale, but you own one: your badge is still shown', async () => {
  const { card } = world({ active: false, mine: 7 });
  const tree = await card();
  try { assert.ok(texts(tree).includes('You own Gold Eye #7 of 100')); } finally { await unmount(tree); }
});

test('not enough coins: it says how many are missing, and "Get coins" opens the store (or does what the store asks)', async () => {
  const { card, asked, store } = world({ coins: 120 });
  let tree = await card();
  try {
    assert.ok(texts(tree).includes('You need 380 more coins.'));
    assert.deepEqual(buttons(tree), ['Get coins'], 'no buy button without the coins');
    await act(() => press(tree, 'Get coins').props.onPress());
    assert.deepEqual(store.calls.routes, [['dismissTo', '/coins']]);
    assert.deepEqual(asked('buy_badge'), []);
  } finally { await unmount(tree); }

  // The store screen can say what "Get coins" does (scroll to its packs).
  let scrolled = 0;
  tree = await card({ onGetCoins: () => { scrolled += 1; } });
  try {
    await act(() => press(tree, 'Get coins').props.onPress());
    assert.equal(scrolled, 1);
    assert.equal(store.calls.routes.length, 1, 'and then the card opens nothing itself');
  } finally { await unmount(tree); }
});

test('the server says "not enough coins": plain words and "Get coins", and the buy button is back once you have the coins', async () => {
  // This phone thinks there are 600 coins, but they were spent on another phone.
  const { card, asked, state } = world({ coins: 600 });
  const tree = await card();
  try {
    state.buy = async () => { state.coins = 600; return { data: null, error: { code: 'P0001', message: 'not_enough_coins' } }; };
    await act(() => press(tree, 'Get it · 500 coins').props.onPress());
    await act(() => press(tree, 'Buy · 500 coins').props.onPress());
    assert.ok(texts(tree).includes("You don't have enough coins for that."));
    assert.deepEqual(buttons(tree), ['Get coins']);
    assert.equal(asked('buy_badge').length, 1);
    assert.ok(!texts(tree).includes('Are you sure?'));
  } finally { await unmount(tree); }

  // The usual way: the server's true number comes back, and the card says how many are missing.
  const second = world({ coins: 600 });
  const other = await second.card();
  try {
    second.state.buy = async () => { second.state.coins = 100; return { data: null, error: { code: 'P0001', message: 'not_enough_coins' } }; };
    await act(() => press(other, 'Get it · 500 coins').props.onPress());
    await act(() => press(other, 'Buy · 500 coins').props.onPress());
    await act(async () => {});
    assert.ok(texts(other).includes('You need 400 more coins.'));
    assert.deepEqual(buttons(other), ['Get coins']);
  } finally { await unmount(other); }
});

test('a problem shows plain words, and you can try again', async () => {
  const { card, asked, state } = world();
  const tree = await card();
  try {
    state.buy = async () => ({ data: null, error: { message: 'TypeError: Network request failed' } });
    await act(() => press(tree, 'Get it · 500 coins').props.onPress());
    await act(() => press(tree, 'Buy · 500 coins').props.onPress());
    assert.ok(texts(tree).includes('No internet. Try again.'));
    assert.ok(!texts(tree).some((line) => line.includes('TypeError')), 'never the computer words');
    assert.deepEqual(buttons(tree), ['Get it · 500 coins']);
    assert.ok(!texts(tree).some((line) => line.startsWith('You got')));

    // The next try is a new question, a new "Are you sure?", and one more ask.
    state.buy = undefined;
    await act(() => press(tree, 'Get it · 500 coins').props.onPress());
    assert.ok(!texts(tree).includes('No internet. Try again.'), 'the old problem is gone');
    await act(() => press(tree, 'Buy · 500 coins').props.onPress());
    assert.equal(asked('buy_badge').length, 2);
    assert.ok(texts(tree).includes('You got Gold Eye #64 of 100'));
  } finally { await unmount(tree); }
});

test('the last one went a moment before you: the card turns into "Sold out. Gone forever."', async () => {
  const { card, state } = world({ sold: 99 });
  const tree = await card();
  try {
    assert.ok(texts(tree).includes('You’ll get Gold Eye #100 of 100'));
    assert.ok(texts(tree).includes('1 of 100 left'));
    await act(() => press(tree, 'Get it · 500 coins').props.onPress());
    state.buy = async () => { state.drop.sold = 100; return { data: null, error: { code: 'P0001', message: 'sold_out' } }; };
    await act(() => press(tree, 'Buy · 500 coins').props.onPress());
    assert.ok(texts(tree).includes('Sold out. Gone forever.'));
    assert.deepEqual(buttons(tree), []);
  } finally { await unmount(tree); }
});

test('a lost reload after buying never takes the celebration away', async () => {
  const { card, state } = world();
  const tree = await card();
  try {
    await act(() => press(tree, 'Get it · 500 coins').props.onPress());
    state.dropFails = true;
    await act(() => press(tree, 'Buy · 500 coins').props.onPress());
    assert.ok(texts(tree).includes('You got Gold Eye #64 of 100'));
  } finally { await unmount(tree); }
});

test('the answer got lost but the badge was bought: the card says "You own…" and your open profile shows it', async () => {
  const { card, pill, asked, calls, state } = world();
  const mine = await pill('alice');
  const tree = await card();
  try {
    // The server sells #64, but the answer never arrives.
    state.buy = async () => {
      state.drop.sold = 64; state.drop.mine = 64; state.coins = 100;
      state.badges.alice = [{ user_id: 'alice', drop_id: 'gold_eye', name: 'Gold Eye', number: 64, total: 100 }];
      return { data: null, error: { message: 'TypeError: Network request failed' } };
    };
    await act(() => press(tree, 'Get it · 500 coins').props.onPress());
    const balanceAsks = calls.filter(([name]) => name === 'my_coins').length;
    await act(() => press(tree, 'Buy · 500 coins').props.onPress());
    await act(async () => {});
    assert.ok(texts(tree).includes('You own Gold Eye #64 of 100'), `it says: ${texts(tree).join(' | ')}`);
    // Your coins are asked for again too, so every balance on screen shows the coins left (100, not 600).
    assert.equal(calls.filter(([name]) => name === 'my_coins').length, balanceAsks + 1);
    assert.deepEqual(buttons(tree), [], 'no way to pay a second time');
    assert.equal(asked('buy_badge').length, 1);
    assert.deepEqual(texts(mine), ['Gold Eye #64 of 100'], 'the open profile was asked again');
  } finally { await unmount(tree); await unmount(mine); }
});

test('an answer without its numbers (an older server) shows nothing instead of "undefined"', async () => {
  const { card, state } = world();
  delete state.drop.total;
  const tree = await card();
  try { assert.equal(tree.toJSON(), null); } finally { await unmount(tree); }

  // Buying answers without a number: no "You got Gold Eye #undefined" – the reloaded card says what you own.
  const second = world();
  const other = await second.card();
  try {
    second.state.buy = async () => { second.state.drop.sold = 64; second.state.drop.mine = 64; return { data: {}, error: null }; };
    await act(() => press(other, 'Get it · 500 coins').props.onPress());
    await act(() => press(other, 'Buy · 500 coins').props.onPress());
    assert.ok(!texts(other).some((line) => line.includes('undefined')), texts(other).join(' | '));
    assert.ok(texts(other).includes('You own Gold Eye #64 of 100'));
  } finally { await unmount(other); }
});

test('leaving the store while the server is still thinking: no crash, and your profile is still asked again', async () => {
  const { card, pill, asked, state } = world();
  let answer;
  state.buy = () => new Promise((resolve) => {
    answer = () => {
      state.drop.sold = 64; state.drop.mine = 64;
      state.badges.alice = [{ user_id: 'alice', drop_id: 'gold_eye', name: 'Gold Eye', number: 64, total: 100 }];
      resolve({ data: { drop_id: 'gold_eye', name: 'Gold Eye', number: 64, total: 100, balance: 100 }, error: null });
    };
  });
  const mine = await pill('alice');
  const tree = await card();
  const errors = [];
  const realError = console.error;
  console.error = (...args) => { errors.push(args.join(' ')); };
  try {
    await act(() => press(tree, 'Get it · 500 coins').props.onPress());
    // (Not waited for: the server answers only after the card is gone.)
    await act(() => { void press(tree, 'Buy · 500 coins').props.onPress(); });
    await unmount(tree);
    await act(() => answer());
    await act(async () => {});
    assert.deepEqual(errors, [], 'nothing is changed on a card that is gone');
    assert.equal(asked('buy_badge').length, 1);
    assert.deepEqual(texts(mine), ['Gold Eye #64 of 100']);
  } finally { console.error = realError; await unmount(mine); }
});

// ---------------------------------------------------------------------------------------------------------
// The pill on a profile.
// ---------------------------------------------------------------------------------------------------------

const BOBS = { bob: [{ user_id: 'bob', drop_id: 'gold_eye', name: 'Gold Eye', number: 7, total: 100 }] };

test('profile: a gold pill "Gold Eye #7 of 100" with the small eye, and nothing for someone without a badge', async () => {
  const { pill, asked } = world({ badges: BOBS });
  const tree = await pill('bob');
  try {
    assert.deepEqual(texts(tree), ['Gold Eye #7 of 100']);
    const label = tree.root.findAllByProps({ accessibilityLabel: 'Gold Eye #7 of 100. A limited badge.' });
    assert.ok(label.length > 0, 'screen readers hear the badge');
    assert.deepEqual(asked('badges_of'), [{ people: ['bob'] }]);
  } finally { await unmount(tree); }

  const none = await pill('carol');
  try { assert.equal(none.toJSON(), null); } finally { await unmount(none); }
});

test('profile: badges are remembered for 5 minutes, then asked again', async () => {
  const { pill, asked, pills } = world({ badges: BOBS });
  const clock = pills.getBinding('Date');
  const realNow = clock.now;
  let now = 1_000_000;
  clock.now = () => now;
  try {
    let tree = await pill('bob');
    await unmount(tree);
    now += 4 * 60 * 1000;
    tree = await pill('bob');
    assert.deepEqual(texts(tree), ['Gold Eye #7 of 100']);
    await unmount(tree);
    assert.equal(asked('badges_of').length, 1, 'opened again within 5 minutes: not asked again');

    now += 2 * 60 * 1000;
    tree = await pill('bob');
    assert.deepEqual(texts(tree), ['Gold Eye #7 of 100']);
    await unmount(tree);
    assert.equal(asked('badges_of').length, 2, 'after 5 minutes: asked again');
  } finally { clock.now = realNow; }
});

test('profile: nothing, and no crash, on a server without coins', async () => {
  const { pill } = world({ here: false, badges: BOBS });
  const tree = await pill('bob');
  try { assert.equal(tree.toJSON(), null); } finally { await unmount(tree); }
});

test('profile: right after you buy one, your own profile shows it (what was remembered about you is dropped)', async () => {
  const { pill, card, asked } = world();
  const mine = await pill('alice');
  const tree = await card();
  try {
    assert.equal(mine.toJSON(), null, 'no badge yet');
    assert.equal(asked('badges_of').length, 1);
    await act(() => press(tree, 'Get it · 500 coins').props.onPress());
    await act(() => press(tree, 'Buy · 500 coins').props.onPress());
    await act(async () => {});
    assert.deepEqual(texts(mine), ['Gold Eye #64 of 100'], 'the profile that was already open shows it');
    assert.equal(asked('badges_of').length, 2);
  } finally { await unmount(tree); await unmount(mine); }

  // A profile opened afterwards uses the new answer, without asking a third time.
  const later = await pill('alice');
  try {
    assert.deepEqual(texts(later), ['Gold Eye #64 of 100']);
    assert.equal(asked('badges_of').length, 2);
  } finally { await unmount(later); }
});
