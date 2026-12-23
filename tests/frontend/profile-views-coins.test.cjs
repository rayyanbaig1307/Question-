// 🪙 Profile views + gold coins: without Peekaboo+ you can pay coins to see who viewed you for a few days.
// The gold button "🔒 See who · 50 coins" (price from the server), an "Are you sure?" step before any coins are
// taken, one request even on a double tap, "Get coins" when you don't have enough, plain words for errors, and
// nothing about coins when the server has none or you have Peekaboo+.
// (The Peekaboo+ side of this screen is tested in plus-unlocking.test.cjs.)
const test = require('node:test');
const assert = require('node:assert/strict');
const { React, loadScreen, renderScreen, act, textOf, button, unmount, host } = require('./harness.cjs');

// The real coin words and helpers (src/lib/coins.ts), with a pretend server behind them.
function realCoins(supabase = {}) {
  return loadScreen('src/lib/coins.ts', {
    './auth': { runAfterSignOut() {}, useMe: () => ({ userId: 'me' }) },
    './plus': { buyCoinPack: async () => {}, CAN_BUY_COINS: false, getCoinPackPrices: async () => [] },
    './supabase': { supabase },
  }).exports;
}
const coins = realCoins();

const VIEWER = { profile: { id: 'bob', username: 'bob', display_name: 'Bob' }, lastViewedAt: '2026-11-06T10:00:00Z', visits: 2 };
const UNTIL = '2026-12-27T12:00:00Z';
const HINT = { kind: 'letter', letter: 'L', lastViewedAt: '2026-12-06T10:00:00Z' };

const texts = (tree) => tree.root.findAllByType('Text').map(textOf);
const gold = (tree, label) => tree.root.findAllByType('Pressable').find((node) => node.props.accessibilityLabel === label);
const SEE_WHO = 'See who viewed you for 50 coins';

// `server`: what the pretend server knows – { plus, unlocked, price, sharing }; `unlock`: what paying does.
function open({ server = {}, coinsHere = true, balance = 120, storePlus = false, days = 7, unlock, load } = {}) {
  const state = { plus: false, unlocked: false, price: 50, sharing: true, ...server };
  const calls = { unlock: [], loads: 0, routes: [], toasts: [], days: 0, focus: [], refreshes: [] };
  const fetchMyProfileViews = async () => {
    calls.loads++;
    if (load && load(calls.loads) === null) return null;
    const names = state.plus || state.unlocked;
    return {
      sharing: state.sharing, plus: state.plus, people: state.sharing ? 1 : 0, visits: state.sharing ? 2 : 0,
      viewers: names && state.sharing ? [VIEWER] : [], hints: names || !state.sharing ? [] : [HINT],
      unlocked: state.unlocked, unlockedUntil: state.unlocked ? UNTIL : null, unlockPrice: state.price,
    };
  };
  const screen = loadScreen('src/app/(app)/profile-views.tsx', {
    'expo-router': {
      router: { push: (to) => calls.routes.push(to), back() {} },
      // Remembers what runs when the screen is looked at, so a test can come back to the screen.
      useFocusEffect: (callback) => React.useEffect(() => { calls.focus.push(callback); return callback(); }, [callback]),
    },
    '@/components/HiddenPersonRow': { HiddenPersonRow: host('HiddenPersonRow') },
    '@/components/PersonRow': { PersonRow: host('PersonRow') },
    '@/components/Overlays': { useOverlays: () => ({ showToast: (text) => calls.toasts.push(text) }) },
    '@/lib/auth': { useMe: () => ({ userId: 'me' }) },
    '@/lib/insights': { fetchMyProfileViews, viewHintText: () => 'L•••• viewed you' },
    '@/lib/coins': {
      ...coins,
      useCoinsHere: () => coinsHere,
      useCoins: () => balance,
      fetchWhoViewedDays: async () => { calls.days++; return days; },
      refreshCoins: async (who) => { calls.refreshes.push(who); },
      unlockProfileViews: async (me) => {
        calls.unlock.push(me);
        if (unlock) return unlock(state);
        state.unlocked = true;
        return { until: UNTIL, charged: true };
      },
    },
    '@/lib/notifications': { notificationAccess: async () => 'granted' },
    '@/lib/notificationAsk': { allowNotifications: async () => true },
    '@/lib/plus': { useStorePlus: () => storePlus, useServerPlus: () => state.plus, refreshServerPlus: async () => {} },
    '@/lib/profileShots': {
      useNewProfileScreenshots: () => ({ total: 0, fresh: 0 }),
      markProfileScreenshotsSeen() {},
      refreshProfileScreenshots: async () => {},
    },
    '@/lib/time': { timeAgo: () => '1h' },
  });
  return { screen, calls, state };
}

test('Without Peekaboo+: the gold "See who · 50 coins" button next to the Peekaboo+ offer, with the small print', async () => {
  const { screen, calls } = open();
  const tree = await renderScreen(screen);
  try {
    assert.ok(button(tree, 'Unlock with Plus to see who ⭐'), 'the Peekaboo+ offer is still there');
    const see = gold(tree, SEE_WHO);
    assert.ok(see, 'the gold button');
    assert.equal(textOf(see), '🔒 See who · 50 coins');
    assert.equal(see.props.accessibilityRole, 'button');
    assert.ok(texts(tree).some((text) => text.includes('You have 120 coins.') && text.includes(coins.COINS_SMALL_PRINT)));
    assert.equal(tree.root.findAllByType('PersonRow').length, 0, 'no names yet');
    assert.deepEqual(calls.unlock, [], 'opening the screen spends nothing');
  } finally { await unmount(tree); }
});

test('The price on the button comes from the server', async () => {
  const { screen } = open({ server: { price: 1250 } });
  const tree = await renderScreen(screen);
  try {
    assert.equal(textOf(gold(tree, 'See who viewed you for 1,250 coins')), '🔒 See who · 1,250 coins');
  } finally { await unmount(tree); }
});

test('Tapping asks "Are you sure?" first; Cancel spends nothing', async () => {
  const { screen, calls } = open();
  const tree = await renderScreen(screen);
  try {
    await act(() => gold(tree, SEE_WHO).props.onPress());
    assert.ok(texts(tree).includes('Are you sure?'));
    assert.ok(texts(tree).includes('See who viewed you for 7 days? This costs 50 coins.'));
    assert.deepEqual(calls.unlock, [], 'nothing is paid before saying yes');
    await act(() => gold(tree, 'Cancel').props.onPress());
    assert.ok(!texts(tree).includes('Are you sure?'));
    assert.ok(gold(tree, SEE_WHO), 'back to the gold button');
    assert.deepEqual(calls.unlock, []);
  } finally { await unmount(tree); }
});

test('The question uses the days from the server settings', async () => {
  const { screen } = open({ days: 1 });
  const tree = await renderScreen(screen);
  try {
    await act(() => gold(tree, SEE_WHO).props.onPress());
    assert.ok(texts(tree).includes('See who viewed you for 1 day? This costs 50 coins.'));
  } finally { await unmount(tree); }
});

test('Saying yes pays once (even on a double tap), for this account, and the names show with "unlocked until"', async () => {
  let finish;
  const { screen, calls, state } = open({
    unlock: () => new Promise((resolve) => { finish = () => { state.unlocked = true; resolve({ until: UNTIL, charged: true }); }; }),
  });
  const tree = await renderScreen(screen);
  try {
    await act(() => gold(tree, SEE_WHO).props.onPress());
    const yes = gold(tree, 'Yes, spend 50 coins');
    await act(() => { yes.props.onPress(); yes.props.onPress(); });
    assert.deepEqual(calls.unlock, ['me'], 'one request, with my own id');
    assert.equal(gold(tree, 'Yes, spend 50 coins').props.disabled, true, 'the button is off while it runs');
    assert.equal(gold(tree, 'Cancel').props.disabled, true);
    await act(() => finish());
    assert.equal(tree.root.findAllByType('PersonRow').length, 1, 'the names are loaded');
    assert.ok(texts(tree).some((text) => /^🪙 Names unlocked until .*27/.test(text)), 'says until when');
    assert.equal(gold(tree, SEE_WHO), undefined, 'no coin button while unlocked');
    assert.equal(button(tree, 'Unlock with Plus to see who ⭐'), undefined);
    assert.deepEqual(calls.toasts, ['Names unlocked 👀']);
    assert.deepEqual(calls.unlock, ['me']);
  } finally { await unmount(tree); }
});

test('A double tap on the gold button asks only once', async () => {
  const { screen, calls } = open();
  const tree = await renderScreen(screen);
  try {
    const see = gold(tree, SEE_WHO);
    await act(() => { see.props.onPress(); see.props.onPress(); });
    assert.equal(calls.days, 1);
    assert.deepEqual(calls.unlock, []);
  } finally { await unmount(tree); }
});

test('Not enough coins: says so and offers "Get coins", which opens the coin store', async () => {
  const { screen, calls } = open({ unlock: async () => { throw { message: 'not_enough_coins' }; } });
  const tree = await renderScreen(screen);
  try {
    await act(() => gold(tree, SEE_WHO).props.onPress());
    await act(() => gold(tree, 'Yes, spend 50 coins').props.onPress());
    assert.ok(texts(tree).includes("You don't have enough coins"));
    assert.ok(texts(tree).includes('Seeing who viewed you costs 50 coins.'));
    await act(() => gold(tree, 'Get coins').props.onPress());
    assert.deepEqual(calls.routes, ['/coins']);
    await act(() => gold(tree, 'Not now').props.onPress());
    assert.ok(gold(tree, SEE_WHO));
    assert.equal(tree.root.findAllByType('PersonRow').length, 0);
  } finally { await unmount(tree); }
});

test('An error shows plain words, and you can try again', async () => {
  let fail = true;
  const { screen, calls } = open({
    unlock: async (state) => {
      if (fail) throw { message: 'TypeError: Network request failed' };
      state.unlocked = true;
      return { until: UNTIL, charged: true };
    },
  });
  const tree = await renderScreen(screen);
  try {
    await act(() => gold(tree, SEE_WHO).props.onPress());
    await act(() => gold(tree, 'Yes, spend 50 coins').props.onPress());
    assert.ok(texts(tree).includes('No internet. Try again.'));
    assert.ok(!texts(tree).some((text) => text.includes('TypeError')), 'never the raw error');
    // The coins may have left after all (the answer got lost): your balance is asked for again.
    assert.deepEqual(calls.refreshes, ['me']);
    fail = false;
    await act(() => gold(tree, SEE_WHO).props.onPress());
    assert.ok(!texts(tree).includes('No internet. Try again.'), 'the old error is gone');
    await act(() => gold(tree, 'Yes, spend 50 coins').props.onPress());
    assert.equal(calls.unlock.length, 2);
    assert.equal(tree.root.findAllByType('PersonRow').length, 1);
  } finally { await unmount(tree); }
});

test('A banned account: the server\'s short word not_allowed is shown in plain words, never "try again"', async () => {
  const { screen, calls } = open({ unlock: async () => { throw { code: 'P0001', message: 'not_allowed' }; } });
  const tree = await renderScreen(screen);
  try {
    await act(() => gold(tree, SEE_WHO).props.onPress());
    await act(() => gold(tree, 'Yes, spend 50 coins').props.onPress());
    assert.ok(texts(tree).includes("Coins aren't available on your account right now."));
    assert.ok(!texts(tree).some((text) => text.includes('not_allowed') || text.includes('Please try again')));
    assert.deepEqual(calls.refreshes, [], 'a clear no from the server changed nothing');
  } finally { await unmount(tree); }
});

test('"Show me in Profile views" turned off meanwhile: no coins taken, the "turn it on in Settings" page shows', async () => {
  const { screen, calls } = open({
    unlock: async (state) => { state.sharing = false; throw { message: 'sharing_off' }; },
  });
  const tree = await renderScreen(screen);
  try {
    await act(() => gold(tree, SEE_WHO).props.onPress());
    await act(() => gold(tree, 'Yes, spend 50 coins').props.onPress());
    assert.equal(tree.root.findByType('EmptyState').props.title, 'Profile views are off');
    await act(() => button(tree, 'Open Settings').props.onPress());
    assert.deepEqual(calls.routes, ['/settings']);
    assert.equal(gold(tree, SEE_WHO), undefined);
  } finally { await unmount(tree); }
});

test('Profile views off: the Settings page, and no coin button', async () => {
  const { screen } = open({ server: { sharing: false } });
  const tree = await renderScreen(screen);
  try {
    assert.equal(tree.root.findByType('EmptyState').props.title, 'Profile views are off');
    assert.equal(gold(tree, SEE_WHO), undefined);
  } finally { await unmount(tree); }
});

test('No coin button when the server has no coins, sends no price, or Peekaboo+ is still unlocking', async () => {
  for (const setup of [{ coinsHere: false }, { server: { price: null } }, { storePlus: true }]) {
    const { screen, calls } = open(setup);
    const tree = await renderScreen(screen);
    try {
      assert.equal(tree.root.findAllByType('Pressable').filter((node) => /coin/i.test(node.props.accessibilityLabel ?? '')).length, 0, JSON.stringify(setup));
      assert.ok(!texts(tree).some((text) => /coins/i.test(text)), 'nothing about coins at all');
      assert.equal(tree.root.findAllByType('HiddenPersonRow').length + texts(tree).filter((text) => text === '🙈').length, 1, 'the clues still show');
      assert.deepEqual(calls.unlock, []);
    } finally { await unmount(tree); }
  }
});

test('Peekaboo+ members see the names and nothing about coins', async () => {
  const { screen } = open({ server: { plus: true } });
  const tree = await renderScreen(screen);
  try {
    assert.equal(tree.root.findAllByType('PersonRow').length, 1);
    assert.ok(!texts(tree).some((text) => /coins|unlocked until/i.test(text)));
  } finally { await unmount(tree); }
});

test('Peekaboo+ member with an old coin unlock still running: no "unlocked until" line', async () => {
  const { screen } = open({ server: { plus: true, unlocked: true } });
  const tree = await renderScreen(screen);
  try {
    assert.equal(tree.root.findAllByType('PersonRow').length, 1);
    assert.ok(!texts(tree).some((text) => /unlocked until/i.test(text)));
  } finally { await unmount(tree); }
});

test('Already unlocked when you tap (paid on another phone): the names just show, no question', async () => {
  const { screen, calls, state } = open();
  const tree = await renderScreen(screen);
  try {
    state.unlocked = true;
    await act(() => gold(tree, SEE_WHO).props.onPress());
    assert.ok(!texts(tree).includes('Are you sure?'));
    assert.equal(tree.root.findAllByType('PersonRow').length, 1);
    assert.deepEqual(calls.unlock, []);
  } finally { await unmount(tree); }
});

test('Back from the coin store: "not enough coins" is gone and the gold button is back', async () => {
  const { screen, calls } = open({ unlock: async () => { throw { message: 'not_enough_coins' }; } });
  const tree = await renderScreen(screen);
  try {
    await act(() => gold(tree, SEE_WHO).props.onPress());
    await act(() => gold(tree, 'Yes, spend 50 coins').props.onPress());
    assert.ok(texts(tree).includes("You don't have enough coins"));
    await act(() => gold(tree, 'Get coins').props.onPress());
    // Coming back to the screen.
    await act(() => { calls.focus[0](); });
    assert.ok(!texts(tree).includes("You don't have enough coins"));
    assert.ok(gold(tree, SEE_WHO));
    assert.equal(calls.unlock.length, 1, 'coming back pays nothing');
  } finally { await unmount(tree); }
});

test('The price changed since the screen opened: the question shows the new price', async () => {
  const { screen, calls, state } = open();
  const tree = await renderScreen(screen);
  try {
    state.price = 80;
    await act(() => gold(tree, SEE_WHO).props.onPress());
    assert.ok(texts(tree).includes('See who viewed you for 7 days? This costs 80 coins.'));
    assert.ok(gold(tree, 'Yes, spend 80 coins'));
    assert.deepEqual(calls.unlock, []);
  } finally { await unmount(tree); }
});

test('Paid, but the names cannot be loaded right after: no gold button again, "unlocked until" shows', async () => {
  // Loads: 1 = opening, 2 = tapping the gold button, 3 = right after paying (fails).
  const { screen, calls } = open({ load: (count) => (count === 3 ? null : undefined) });
  const tree = await renderScreen(screen);
  try {
    await act(() => gold(tree, SEE_WHO).props.onPress());
    await act(() => gold(tree, 'Yes, spend 50 coins').props.onPress());
    assert.deepEqual(calls.unlock, ['me']);
    assert.equal(gold(tree, SEE_WHO), undefined, 'nothing asks to pay again');
    assert.ok(texts(tree).some((text) => /^🪙 Names unlocked until /.test(text)));
    assert.deepEqual(calls.toasts, ['Names unlocked 👀 Pull down to refresh']);
  } finally { await unmount(tree); }
});

test('Leaving the screen while paying: nothing breaks and nothing is paid twice', async () => {
  let finish;
  const { screen, calls } = open({ unlock: () => new Promise((resolve) => { finish = () => resolve({ until: UNTIL, charged: true }); }) });
  const tree = await renderScreen(screen);
  await act(() => gold(tree, SEE_WHO).props.onPress());
  await act(() => { gold(tree, 'Yes, spend 50 coins').props.onPress(); });
  await unmount(tree);
  await act(() => finish());
  assert.deepEqual(calls.unlock, ['me']);
  assert.deepEqual(calls.toasts, [], 'no message about a screen that is closed');
});

// --- The data layer -----------------------------------------------------------------------------------------

function insights(answer) {
  const supabase = {
    rpc: async () => ({ data: answer, error: null }),
    from: () => ({ select: () => ({ in: async () => ({ data: [{ id: 'bob', username: 'bob' }], error: null }) }) }),
  };
  return loadScreen('src/lib/insights.ts', {
    './screenshots': { useScreenshotDetector() {}, profileOnTop: () => false },
    './stories': { markStorySeen: async () => {} },
    './supabase': { supabase },
  }).exports;
}

test('fetchMyProfileViews reads the coin unlock; an older server means not unlocked and no price', async () => {
  const fresh = await insights({
    sharing: true, plus: false, people: 1, visits: 2, hints: [],
    viewers: [{ viewer_id: 'bob', visits: 2, last_viewed_at: '2026-12-06T10:00:00Z' }],
    unlocked: true, unlocked_until: UNTIL, unlock_price: 50,
  }).fetchMyProfileViews();
  assert.equal(fresh.unlocked, true);
  assert.equal(fresh.unlockedUntil, UNTIL);
  assert.equal(fresh.unlockPrice, 50);
  assert.equal(fresh.plus, false, '"plus" still means Peekaboo+ only');
  assert.equal(fresh.viewers.length, 1);

  const old = await insights({ sharing: true, plus: false, people: 1, visits: 2, viewers: [], hints: [] }).fetchMyProfileViews();
  assert.equal(old.unlocked, false);
  assert.equal(old.unlockedUntil, null);
  assert.equal(old.unlockPrice, null);
});

test('fetchWhoViewedDays reads the settings table, and says 7 when it cannot', async () => {
  const asked = [];
  const table = (answer) => ({
    from: (name) => ({ select: () => ({ in: async (column, keys) => { asked.push([name, column, [...keys]]); return answer(); } }) }),
  });
  assert.equal(await realCoins(table(() => ({ data: [{ key: 'who_viewed_days', value: 3 }], error: null }))).fetchWhoViewedDays(), 3);
  assert.deepEqual(asked[0], ['coin_settings', 'key', ['who_viewed_days']]);
  assert.equal(await realCoins(table(() => ({ data: [], error: null }))).fetchWhoViewedDays(), 7);
  assert.equal(await realCoins(table(() => ({ data: null, error: { message: 'nope' } }))).fetchWhoViewedDays(), 7);
  assert.equal(await realCoins(table(() => { throw new Error('offline'); })).fetchWhoViewedDays(), 7);
});
