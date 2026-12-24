// 🚀 Boosts (gold coins): pay coins so more PEOPLE see one of your posts.
// - "Boost this post" (src/app/(app)/boost/[postId].tsx): pick how many people, the "Are you sure?" step, one
//   request per confirmed boost (a double tap can't pay twice), plain words for every problem.
// - "My boosts" (src/app/(app)/boosts.tsx): the list with "312 of 500 people".
// - The "🚀 Boost" line in the ⋯ menu of your own posts (Home and the full-screen post).
// - Sponsored posts in Home (src/components/home/HomePage.tsx): every 5th spot, asked for only when you have
//   scrolled right up to that spot (asking counts as a view), one at a time, once per spot.
// The "where do they go" rules on their own are in tests/unit/sponsored-slots.test.mjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { React, renderer, loadScreen, loadPure, renderScreen, act, textOf, unmount, host, readSource } = require('./harness.cjs');

const ME = 'alice';
const flush = () => act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
const later = () => { let settle; let fail; const promise = new Promise((resolve, reject) => { settle = resolve; fail = reject; }); return { promise, settle, fail }; };
const words = (tree) => tree.root.findAllByType('Text').map(textOf);
const all = (tree) => words(tree).join(' | ');
// A pressable by its spoken name.
const pressable = (tree, label) => tree.root.findAllByType('Pressable').find((node) => (label instanceof RegExp ? label.test(node.props.accessibilityLabel ?? '') : node.props.accessibilityLabel === label));
const press = async (tree, label) => { const node = pressable(tree, label); assert.ok(node, `no button "${label}"`); await act(async () => { await node.props.onPress?.(); }); await flush(); };

// The real plain helpers of src/lib/coins.ts (words, prices, error texts); the server and your balance are the test's.
function realCoins() {
  return loadPure('src/lib/coins.ts', {
    react: React,
    './auth': { runAfterSignOut() {}, useMe: () => ({ userId: ME }) },
    './plus': { CAN_BUY_COINS: false, buyCoinPack: async () => 'cancelled', getCoinPackPrices: async () => new Map() },
    './supabase': { supabase: {} },
  });
}
const bits = () => loadScreen('src/components/boost/BoostBits.tsx', { '@/lib/coins': realCoins() }).exports;
const coinArt = { CoinIcon: host('CoinIcon'), CoinStack: host('CoinStack'), CrownIcon: host('CrownIcon'), Sparkle: host('Sparkle') };

// ---------------------------------------------------------------------------
// 1. Boost this post
// ---------------------------------------------------------------------------
const myPost = (extra = {}) => ({ id: 'post-1', user_id: ME, media_type: 'photo', media_path: 'alice/posts/post-1.jpg', poster_path: null, caption: 'Beach day', audience: 'everyone', ...extra });

// `boost`: what the server does with a boost. `balance`: your coins. `here`: this server has coins.
function boostScreen({ post = myPost(), balance = 5000, here = true, prices = { per100: 10, min: 100, max: 100000 }, boost = async () => ({}) } = {}) {
  const real = realCoins();
  const state = { balance, here, boosts: [], priceAsks: 0, postAsks: [], refreshes: [], prices };
  let nextId = 0;
  const screen = loadScreen('src/app/(app)/boost/[postId].tsx', {
    'expo-image': { Image: host('ExpoImage') },
    '@/components/boost/BoostBits': bits(),
    '@/components/coins/CoinArt': coinArt,
    '@/lib/coins': {
      ...real,
      useCoins: () => state.balance,
      useCoinsHere: () => state.here,
      newCoinId: () => `boost-id-${++nextId}`,
      fetchBoostPrices: async () => { state.priceAsks += 1; return state.prices; },
      refreshCoins: async (who) => { state.refreshes.push(who); },
      boostPost: (...args) => { state.boosts.push(args); return boost(...args); },
    },
    '@/lib/media': { useMediaUrl: (path) => (path ? `https://files.test/${path}` : null) },
    '@/lib/posts': { fetchPost: async (id) => { state.postAsks.push(id); return post; } },
  });
  screen.modules['expo-router'].useLocalSearchParams = () => ({ postId: 'post-1' });
  return { screen, state };
}
async function openBoost(setup) {
  const tree = await renderScreen(setup.screen);
  await flush();
  return tree;
}
const serverSays = (word) => async () => { throw Object.assign(new Error(word), { code: 'P0001' }); };

test('Boost this post: your post, your coins, the three choices with prices worked out from the server, and the plain words', async () => {
  const setup = boostScreen({ balance: 1234 });
  const tree = await openBoost(setup);
  try {
    assert.deepEqual(setup.state.postAsks, ['post-1']);
    assert.equal(tree.root.findByType('ExpoImage').props.source.uri, 'https://files.test/alice/posts/post-1.jpg');
    assert.match(all(tree), /Beach day/);
    assert.ok(tree.root.findAll((node) => node.props.accessibilityLabel === 'You have 1,234 coins').length > 0);
    const choices = tree.root.findAllByType('Pressable').filter((node) => node.props.accessibilityRole === 'radio').map((node) => node.props.accessibilityLabel);
    assert.deepEqual(choices, ['500 people for 50 coins', '2,000 people for 200 coins', '10,000 people for 1,000 coins', 'Custom: pick your own number of people']);
    assert.ok(words(tree).includes('Your post is shown to people who don’t follow you yet, with a small Sponsored tag. It stops when 500 people have seen it. Coins aren’t given back if you delete the post.'));
    assert.ok(words(tree).includes(realCoins().COINS_SMALL_PRINT));
    assert.ok(pressable(tree, 'Boost to 500 people for 50 coins'));
    // Nothing was paid by opening the screen.
    assert.deepEqual(setup.state.boosts, []);
  } finally { await unmount(tree); }
});

test('the prices follow the server\'s settings (never typed into the app)', async () => {
  const setup = boostScreen({ prices: { per100: 25, min: 100, max: 5000 } });
  const tree = await openBoost(setup);
  try {
    const choices = tree.root.findAllByType('Pressable').filter((node) => node.props.accessibilityRole === 'radio').map((node) => node.props.accessibilityLabel);
    // 10,000 is more than this server allows, so it isn't offered.
    assert.deepEqual(choices, ['500 people for 125 coins', '2,000 people for 500 coins', 'Custom: pick your own number of people']);
  } finally { await unmount(tree); }
});

test('"Are you sure?" comes first; Cancel pays nothing; Yes asks the server once with the post, the people and one id', async () => {
  const setup = boostScreen();
  const tree = await openBoost(setup);
  try {
    await press(tree, '2,000 people for 200 coins');
    await press(tree, 'Boost to 2,000 people for 200 coins');
    assert.ok(words(tree).includes('Are you sure?'));
    assert.ok(words(tree).includes('Boost to 2,000 people for 200 coins?'));
    assert.deepEqual(setup.state.boosts, [], 'nothing is paid before you say yes');
    await press(tree, 'Cancel');
    assert.ok(!words(tree).includes('Are you sure?'));
    assert.deepEqual(setup.state.boosts, []);

    await press(tree, 'Boost to 2,000 people for 200 coins');
    await press(tree, 'Yes, boost for 200 coins');
    assert.equal(setup.state.boosts.length, 1);
    const [me, postId, people, boostId] = setup.state.boosts[0];
    assert.deepEqual([me, postId, people], [ME, 'post-1', 2000]);
    assert.match(boostId, /^boost-id-\d+$/);
    // Done: says so, with a way to My boosts.
    assert.match(all(tree), /Your post is boosted!/);
    assert.match(all(tree), /shown to 2,000 people/);
    await press(tree, 'See my boosts');
    assert.deepEqual(setup.screen.calls.routes.at(-1), ['replace', '/boosts']);
  } finally { await unmount(tree); }
});

test('picking a different number while "Are you sure?" is open closes it: you are asked again for the new number, with a new id', async () => {
  const setup = boostScreen();
  const tree = await openBoost(setup);
  try {
    await press(tree, 'Boost to 500 people for 50 coins');
    assert.ok(words(tree).includes('Boost to 500 people for 50 coins?'));
    await press(tree, '2,000 people for 200 coins');
    assert.ok(!words(tree).includes('Are you sure?'), 'the old question is gone');
    assert.deepEqual(setup.state.boosts, []);
    await press(tree, 'Boost to 2,000 people for 200 coins');
    assert.ok(words(tree).includes('Boost to 2,000 people for 200 coins?'));
    await press(tree, 'Yes, boost for 200 coins');
    assert.deepEqual(setup.state.boosts.map(([, , people, id]) => [people, id]), [[2000, 'boost-id-2']]);
  } finally { await unmount(tree); }
});

test('a double tap on Yes is one boost, and the buttons are off while it runs', async () => {
  const wait = later();
  const setup = boostScreen({ boost: () => wait.promise });
  const tree = await openBoost(setup);
  try {
    await press(tree, 'Boost to 500 people for 50 coins');
    const yes = pressable(tree, 'Yes, boost for 50 coins').props.onPress;
    await act(async () => { yes(); yes(); });
    assert.equal(setup.state.boosts.length, 1);
    // While it runs: Yes shows a spinner and can't be pressed, and neither can Cancel or the choices.
    const busy = tree.root.findAllByType('Pressable').find((node) => node.props.accessibilityState?.busy);
    assert.equal(busy.props.disabled, true);
    assert.equal(busy.props.onPress, undefined);
    assert.equal(pressable(tree, 'Cancel').props.disabled, true);
    assert.equal(pressable(tree, '2,000 people for 200 coins').props.disabled, true);
    await act(async () => { wait.settle({}); });
    await flush();
    assert.equal(setup.state.boosts.length, 1);
    assert.match(all(tree), /Your post is boosted!/);
  } finally { await unmount(tree); }
});

test('"Try again" after a problem uses the SAME id; a new boost gets a new one', async () => {
  let tries = 0;
  const setup = boostScreen({ boost: async () => { tries += 1; if (tries === 1) throw new Error('Network request failed'); return {}; } });
  const tree = await openBoost(setup);
  try {
    await press(tree, 'Boost to 500 people for 50 coins');
    await press(tree, 'Yes, boost for 50 coins');
    assert.ok(words(tree).includes('No internet. Try again.'));
    assert.ok(words(tree).includes('Are you sure?'), 'the step stays open');
    await press(tree, 'Try again');
    assert.equal(setup.state.boosts.length, 2);
    assert.equal(setup.state.boosts[0][3], setup.state.boosts[1][3]);
    assert.match(all(tree), /Your post is boosted!/);
  } finally { await unmount(tree); }
  // Cancel and ask again: that is a new boost, with a new id.
  const second = boostScreen({ boost: serverSays('already_boosted') });
  const tree2 = await openBoost(second);
  try {
    await press(tree2, 'Boost to 500 people for 50 coins');
    await press(tree2, 'Yes, boost for 50 coins');
    await press(tree2, 'Cancel');
    await press(tree2, 'Boost to 500 people for 50 coins');
    await press(tree2, 'Try again').catch(() => {});
    await press(tree2, 'Yes, boost for 50 coins').catch(() => {});
    assert.equal(second.state.boosts.length, 2);
    assert.notEqual(second.state.boosts[0][3], second.state.boosts[1][3]);
  } finally { await unmount(tree2); }
});

test('the price changed while you were deciding: nothing is taken, the new price is shown, and Yes sends the new price', async () => {
  let tries = 0;
  const setup = boostScreen({
    boost: async (_me, _post, _people, _id, coins) => {
      tries += 1;
      if (coins !== 100) throw Object.assign(new Error('price_changed'), { code: 'P0001' });
      return {};
    },
  });
  const tree = await openBoost(setup);
  try {
    await press(tree, 'Boost to 500 people for 50 coins');
    // The owner makes boosts 20 coins for every 100 people.
    setup.state.prices = { per100: 20, min: 100, max: 100000 };
    await press(tree, 'Yes, boost for 50 coins');
    assert.equal(setup.state.boosts[0][4], 50, 'the price that was shown is sent');
    assert.ok(words(tree).includes('The price just changed. It is now 100 coins.'));
    assert.ok(words(tree).includes('Boost to 500 people for 100 coins?'));
    assert.doesNotMatch(all(tree), /price_changed/);
    await press(tree, 'Yes, boost for 100 coins');
    assert.equal(tries, 2);
    assert.equal(setup.state.boosts[1][4], 100);
    assert.equal(setup.state.boosts[0][3], setup.state.boosts[1][3], 'the same boost id (nothing was taken the first time)');
    assert.match(all(tree), /Your post is boosted!/);
  } finally { await unmount(tree); }
});

test('after any problem (also a lost answer) the balance is asked for again, so it shows whether the coins left', async () => {
  const setup = boostScreen({ boost: async () => { throw new Error('Network request failed'); } });
  const tree = await openBoost(setup);
  try {
    await press(tree, 'Boost to 500 people for 50 coins');
    assert.deepEqual(setup.state.refreshes, []);
    await press(tree, 'Yes, boost for 50 coins');
    assert.ok(words(tree).includes('No internet. Try again.'));
    assert.deepEqual(setup.state.refreshes, [ME]);
  } finally { await unmount(tree); }
});

// (The harness only records timers: the test runs the "wait" and each tick itself.)
test('Custom: holding plus or minus keeps going, faster the longer you hold, and stops at the ends', async () => {
  const setup = boostScreen({ prices: { per100: 10, min: 100, max: 100000 } });
  const tree = await openBoost(setup);
  const calls = setup.screen.calls;
  const number = () => Number(words(tree).findLast((word) => /^[0-9,]+ people$/.test(word)).replace(/[^0-9]/g, ''));
  // Finger down on a button; `ticks` = how many 80 ms ticks pass before the finger lifts (null = lifted before the wait ended).
  const hold = async (label, ticks) => {
    await act(async () => { pressable(tree, label).props.onPressIn(); });
    if (ticks !== null) {
      await act(async () => { calls.timers.at(-1)(); });
      assert.deepEqual([...calls.intervalMs.values()], [80]);
      for (let i = 0; i < ticks; i++) await act(async () => { for (const tick of [...calls.intervals.values()]) tick(); });
    }
    const node = pressable(tree, label);
    await act(async () => { node.props.onPressOut(); if (!node.props.disabled) node.props.onPress(); });
    assert.equal(calls.intervals.size, 0, 'letting go stops the repeating');
  };
  try {
    await press(tree, 'Custom: pick your own number of people');
    const start = number();
    // A quick tap (let go before the wait is over) is still one step.
    await hold('100 more people', null);
    assert.equal(number(), start + 100);
    // A short hold goes up in hundreds, and letting go adds nothing more.
    await hold('100 more people', 5);
    assert.equal(number(), start + 600);
    // A long hold (4 seconds) goes much faster: hundreds, then 500s, then 1,000s.
    await hold('100 more people', 50);
    const afterLong = number();
    assert.ok(afterLong - (start + 600) > 20000, `long hold: ${afterLong - (start + 600)}`);
    assert.equal(afterLong % 100, 0);
    // Holding on stops at the most; holding minus stops at the least.
    await hold('100 more people', 300);
    assert.equal(number(), 100000);
    assert.equal(pressable(tree, '100 more people').props.disabled, true);
    await hold('100 fewer people', 400);
    assert.equal(number(), 100);
    // The next quick tap still works (the hold left nothing behind).
    await hold('100 more people', null);
    assert.equal(number(), 200);
  } finally { await unmount(tree); }
});

test('Custom: your own number in steps of 100, never below the least or above the most', async () => {
  const setup = boostScreen({ prices: { per100: 10, min: 300, max: 700 } });
  const tree = await openBoost(setup);
  try {
    await press(tree, 'Custom: pick your own number of people');
    assert.ok(words(tree).includes('500 people'));
    await press(tree, '100 more people');
    await press(tree, '100 more people');
    assert.ok(words(tree).includes('700 people'));
    // At the most: the plus button is off.
    assert.equal(pressable(tree, '100 more people').props.disabled, true);
    assert.ok(pressable(tree, 'Boost to 700 people for 70 coins'));
    for (let i = 0; i < 4; i++) await press(tree, '100 fewer people');
    assert.ok(words(tree).includes('300 people'));
    assert.equal(pressable(tree, '100 fewer people').props.disabled, true);
    assert.match(all(tree), /It stops when 300 people have seen it/);
    await press(tree, 'Boost to 300 people for 30 coins');
    await press(tree, 'Yes, boost for 30 coins');
    assert.deepEqual(setup.state.boosts[0].slice(0, 3), [ME, 'post-1', 300]);
  } finally { await unmount(tree); }
});

test('not enough coins: it says how many are missing and offers "Get coins" (the store) instead of the boost button', async () => {
  const setup = boostScreen({ balance: 20 });
  const tree = await openBoost(setup);
  try {
    assert.ok(words(tree).includes('You need 30 coins more for this boost.'));
    assert.equal(pressable(tree, /^Boost to/), undefined);
    await press(tree, 'Get coins');
    assert.deepEqual(setup.screen.calls.routes.at(-1), ['push', '/coins']);
    assert.deepEqual(setup.state.boosts, []);
  } finally { await unmount(tree); }
});

test('the server says "not enough coins" (the balance on the phone was old): plain words and "Get coins"', async () => {
  const setup = boostScreen({ balance: null, boost: serverSays('not_enough_coins') });
  const tree = await openBoost(setup);
  try {
    await press(tree, 'Boost to 500 people for 50 coins');
    await press(tree, 'Yes, boost for 50 coins');
    assert.ok(words(tree).includes('You don’t have enough coins for this boost.'));
    assert.equal(pressable(tree, 'Try again'), undefined);
    await press(tree, 'Get coins');
    assert.deepEqual(setup.screen.calls.routes.at(-1), ['push', '/coins']);
    assert.equal(setup.state.boosts.length, 1);
  } finally { await unmount(tree); }
});

test('a post that isn\'t public, or is already boosted: plain words that say what to change', async () => {
  for (const [word, expected] of [
    ['post_not_public', /Only posts shared with Everyone, on an account that isn’t private, can be boosted\. To fix it: turn off "Private account" in Settings/],
    ['already_boosted', /This post is already being boosted\. You can boost it again when that boost has finished\./],
    ['something_odd', /That didn't work\. Please try again\./],
  ]) {
    const setup = boostScreen({ boost: serverSays(word) });
    const tree = await openBoost(setup);
    try {
      await press(tree, 'Boost to 500 people for 50 coins');
      await press(tree, 'Yes, boost for 50 coins');
      assert.match(all(tree), expected);
      assert.doesNotMatch(all(tree), new RegExp(word), 'never the server\'s own word');
      assert.doesNotMatch(all(tree), /Your post is boosted!/);
    } finally { await unmount(tree); }
  }
});

test('a post that is not for Everyone, or not yours, can\'t be boosted: it says why and offers no boost button', async () => {
  for (const [post, expected] of [
    [myPost({ audience: 'close_friends' }), /isn’t shared with Everyone/],
    [myPost({ user_id: 'bob' }), /You can only boost your own posts\./],
  ]) {
    const setup = boostScreen({ post });
    const tree = await openBoost(setup);
    try {
      assert.match(all(tree), expected);
      assert.equal(pressable(tree, /^Boost to/), undefined);
      assert.equal(tree.root.findAllByType('Pressable').filter((node) => node.props.accessibilityRole === 'radio').length, 0);
    } finally { await unmount(tree); }
  }
});

test('a server without coins: the boost screen asks nothing and offers nothing', async () => {
  const setup = boostScreen({ here: false });
  const tree = await openBoost(setup);
  try {
    assert.match(all(tree), /Boosts aren’t available yet\./);
    assert.deepEqual(setup.state.postAsks, []);
    assert.equal(setup.state.priceAsks, 0);
    assert.equal(pressable(tree, /^Boost to/), undefined);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// 2. My boosts
// ---------------------------------------------------------------------------
function boostsScreen({ boosts = async () => [], here = true } = {}) {
  const state = { asks: 0 };
  const screen = loadScreen('src/app/(app)/boosts.tsx', {
    '@/components/boost/BoostBits': bits(),
    '@/components/coins/CoinArt': coinArt,
    '@/lib/coins': { ...realCoins(), useCoinsHere: () => here, fetchMyBoosts: () => { state.asks += 1; return boosts(); } },
    '@/lib/time': { timeAgo: () => '2h' },
  });
  return { screen, state };
}
const boostRow = (extra = {}) => ({ id: 'b1', postId: 'post-1', peoplePaid: 500, peopleShown: 312, coins: 50, createdAt: '2026-12-20T10:00:00Z', endedAt: null, ...extra });

test('My boosts: "312 of 500 people", the coins paid, Running or Finished, and a tap opens the post', async () => {
  const setup = boostsScreen({ boosts: async () => [boostRow(), boostRow({ id: 'b2', postId: 'post-2', peoplePaid: 2000, peopleShown: 2000, coins: 200, endedAt: '2026-12-19T10:00:00Z' })] });
  const tree = await renderScreen(setup.screen);
  try {
    await flush();
    const text = all(tree);
    assert.match(text, /312 of 500 people \| Running/);
    assert.match(text, /50 coins paid · 2h/);
    assert.match(text, /2,000 of 2,000 people \| Finished/);
    const bars = tree.root.findAll((node) => node.type === 'View' && node.props.accessibilityRole === 'progressbar');
    assert.deepEqual(JSON.parse(JSON.stringify(bars.map((bar) => bar.props.accessibilityValue))), [{ min: 0, max: 500, now: 312 }, { min: 0, max: 2000, now: 2000 }]);
    // The gold part of the bar is as wide as the share of people reached.
    assert.deepEqual(bars.map((bar) => bar.findAllByType('View')[1].props.style[1].width), ['62%', '100%']);
    await press(tree, /^312 of 500 people have seen it\. 50 coins paid\. Running\.$/);
    assert.deepEqual(setup.screen.calls.routes.at(-1), ['push', '/post/post-1']);
  } finally { await unmount(tree); }
});

test('My boosts: none yet says how to boost; a failed load says so in plain words and can be tried again', async () => {
  const none = boostsScreen();
  const tree = await renderScreen(none.screen);
  try {
    await flush();
    assert.match(all(tree), /No boosts yet/);
  } finally { await unmount(tree); }

  let fail = true;
  const broken = boostsScreen({ boosts: async () => { if (fail) throw new Error('boom'); return [boostRow()]; } });
  const tree2 = await renderScreen(broken.screen);
  try {
    await flush();
    assert.match(all(tree2), /Couldn’t load your boosts\. Check your internet and try again\./);
    fail = false;
    await press(tree2, 'Try again');
    assert.match(all(tree2), /312 of 500 people/);
  } finally { await unmount(tree2); }
});

test('My boosts on a server without coins: nothing is asked', async () => {
  const setup = boostsScreen({ here: false });
  const tree = await renderScreen(setup.screen);
  try {
    await flush();
    assert.equal(setup.state.asks, 0);
    assert.match(all(tree), /Boosts aren’t available yet\./);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// 3. Home: the "🚀 Boost" line on your own posts, and the sponsored posts
// ---------------------------------------------------------------------------
const feedPost = (id, user = 'ray', extra = {}) => ({
  id, user_id: user, drop_day: null, media_type: 'photo', media_path: `${user}/posts/${id}.jpg`, created_at: '2026-12-20T10:00:00Z',
  likeCount: 0, commentCount: 0, likedByMe: false, fromEveryone: false, author: { id: user, username: user }, ...extra,
});
const feedPosts = (count, from = 1) => Array.from({ length: count }, (_, index) => feedPost(`p${from + index}`));

// `sponsored`: what the server answers each time it is asked for a sponsored post (a post id, null, or a promise).
// `pages`: the feed, page by page.
function loadHome({ pages = [feedPosts(10)], here = true, sponsored = () => null, byIdFails = 0 } = {}) {
  const asked = { sponsored: [], byId: [], discover: 0, balance: 0 };
  const menus = [];
  const screen = loadScreen('src/components/home/HomePage.tsx', {
    '@/components/FeedCard': { FeedCard: host('FeedCard') },
    '@/components/Overlays': { useOverlays: () => ({ showToast() {}, showOptions: (menu) => menus.push(menu) }) },
    '@/lib/coins': {
      useCoinsHere: () => here,
      // (Home asks for your balance: that is how the app learns whether this server has coins at all.)
      useCoins: () => { asked.balance += 1; return null; },
      fetchNextSponsored: async (onScreen) => {
        asked.sponsored.push([...onScreen]);
        const postId = await sponsored(asked.sponsored.length);
        return postId ? { boostId: `boost-of-${postId}`, postId } : null;
      },
    },
    '@/lib/drop': {
      fetchMyDrops: async () => ({ days: new Set(), windows: [] }), NO_DROPS: { days: new Set(), windows: [] },
      useDropKeyOpen: () => false, useMyDropPosts: () => 0, useWithMyNewDrop: (_me, mine) => mine,
      postMedia: () => ({ still: null, video: null, overlay: null, locked: false, lock: null }),
    },
    '@/lib/feed': {
      fetchDiscover: async (_me, cursor) => {
        const page = cursor ?? 0;
        asked.discover += 1;
        return { posts: pages[page] ?? [], next: page + 1 < pages.length ? page + 1 : null };
      },
      // A sponsored post is loaded like any other post (author, likes).
      fetchFeedPostById: async (me, id) => {
        asked.byId.push([me, id]);
        // `byIdFails`: the first so-many loads fail (a bad connection).
        if (asked.byId.length <= byIdFails) throw new Error('no internet');
        return feedPost(id, 'stranger', { fromEveryone: true, likeCount: 7 });
      },
      setLiked: async () => {},
    },
    '@/lib/guess': { countUnguessed: async () => 0 },
    '@/lib/invite': { inviteFriends() {} },
    '@/lib/notifications': { onNotificationArrived: () => () => {} },
    '@/lib/peeks': { noteDropSeen() {} },
    '@/lib/media': { useMediaUrls: () => ({}) },
    '@/lib/posts': { onPostEdited: () => () => {}, deletePost: async () => {} },
    '@/lib/stories': { fetchStoryRings: async () => ({ mine: null, friends: [] }) },
    '@/lib/storyRings': { setStoryRings() {}, storyRingsTicket: () => 1 },
    '@/lib/useSafetyActions': { useSafetyActions: () => ({ report() {}, confirmBlock() {} }) },
    '@/theme': { colors: {}, font: {}, space: {}, pageBackground: {} },
    './HomeTabBar': { useTabBarSpace: () => 0 },
    './StoryRow': { StoryRow: host('StoryRow') },
  });
  return { screen, asked, menus };
}
async function renderHome(setup) {
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(setup.screen.exports.HomePage, { visible: true, onCamera() {} })); });
  await flush();
  await flush();
  // Home opens on the Pull up map: go to the Friends feed (sponsored posts are only asked for while it is showing).
  await act(async () => { tree.root.findByType('HomeSwitch').props.onChange('friends'); });
  await flush();
  return tree;
}
const cards = (tree) => tree.root.findAllByType('FeedCard').map((card) => card.props.post.id);
const sponsoredCards = (tree) => tree.root.findAllByType('FeedCard').filter((card) => card.props.sponsored).map((card) => card.props.post.id);
const feedList = (tree) => tree.root.findByType('FlatList');
// The person scrolls: the posts at places `from`…`to` of the list (0 = the first) are on screen now.
async function scrollTo(tree, from, to = from) {
  const data = feedList(tree).props.data;
  const viewableItems = data.slice(from, to + 1).map((item, offset) => ({ item, index: from + offset, isViewable: true, key: item.id }));
  await act(async () => { feedList(tree).props.onViewableItemsChanged({ viewableItems, changed: viewableItems }); });
  await flush();
  await flush();
}

test('Home: a sponsored post is only asked for when you reach its spot – not when Home opens, not while you are above it', async () => {
  const setup = loadHome({ sponsored: (ask) => `s${ask}` });
  const tree = await renderHome(setup);
  try {
    assert.deepEqual(cards(tree), ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9', 'p10']);
    assert.deepEqual(setup.asked.sponsored, [], 'opening Home asks for nothing (asking counts as a view)');
    await scrollTo(tree, 0, 1);
    await scrollTo(tree, 1, 2);
    assert.deepEqual(setup.asked.sponsored, [], 'still above the 4th post');

    // The 4th post is on screen: the 5th spot is next.
    await scrollTo(tree, 2, 3);
    assert.equal(setup.asked.sponsored.length, 1);
    // The server is told every post already in the list, so it never gives one of them.
    assert.deepEqual(setup.asked.sponsored[0], ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9', 'p10']);
    // It is loaded like any other post, and sits in spot 5 with the Sponsored tag.
    assert.deepEqual(setup.asked.byId, [[ME, 's1']]);
    assert.deepEqual(cards(tree), ['p1', 'p2', 'p3', 'p4', 's1', 'p5', 'p6', 'p7', 'p8', 'p9', 'p10']);
    assert.deepEqual(sponsoredCards(tree), ['s1']);
    assert.equal(tree.root.findAllByType('FeedCard')[4].props.post.likeCount, 7);

    // Looking at the same posts again, or scrolling back up, asks for nothing more.
    await scrollTo(tree, 2, 3);
    await scrollTo(tree, 3, 4);
    await scrollTo(tree, 0, 1);
    await scrollTo(tree, 6, 7);
    assert.equal(setup.asked.sponsored.length, 1, 'once per spot');

    // The post just before spot 10 (p8, place 8) is on screen: the second one.
    await scrollTo(tree, 7, 8);
    assert.equal(setup.asked.sponsored.length, 2);
    assert.ok(setup.asked.sponsored[1].includes('s1'), 'the first sponsored post is on screen too, so it is never given twice');
    assert.deepEqual(cards(tree), ['p1', 'p2', 'p3', 'p4', 's1', 'p5', 'p6', 'p7', 'p8', 's2', 'p9', 'p10']);
    assert.deepEqual(sponsoredCards(tree), ['s1', 's2']);
    // Only 10 normal posts: there is no third spot yet, however far you scroll.
    await scrollTo(tree, 10, 11);
    assert.equal(setup.asked.sponsored.length, 2);
  } finally { await unmount(tree); }
});

test('Home: only one question at a time, even when you scroll fast past several spots', async () => {
  const first = later();
  const setup = loadHome({ pages: [feedPosts(20)], sponsored: (ask) => (ask === 1 ? first.promise : `s${ask}`) });
  const tree = await renderHome(setup);
  try {
    await scrollTo(tree, 2, 3);
    await scrollTo(tree, 8, 9);
    await scrollTo(tree, 14, 15);
    assert.equal(setup.asked.sponsored.length, 1, 'the first answer has not come yet');
    await act(async () => { first.settle('s1'); });
    await flush();
    await flush();
    // You were already past spots 5, 10 and 15: nothing is put in above you (that would push what you are looking
    // at down). Those spots are left out, and s1 goes in the next spot below you – without asking the server again.
    assert.equal(setup.asked.sponsored.length, 1);
    assert.deepEqual(sponsoredCards(tree), ['s1']);
    assert.equal(cards(tree).indexOf('p15'), 14, 'what you are looking at did not move');
    assert.equal(cards(tree).indexOf('p16'), 15);
    assert.equal(cards(tree).indexOf('s1'), 16);
    // The next spot is after p20: asked only when you get there, and put in below you.
    await scrollTo(tree, 18, 19);
    assert.equal(setup.asked.sponsored.length, 1);
    await scrollTo(tree, 19, 20);
    assert.equal(setup.asked.sponsored.length, 2);
    assert.ok(setup.asked.sponsored[1].includes('s1'), 's1 is on screen, so it is never given twice');
    assert.deepEqual(sponsoredCards(tree), ['s1', 's2']);
    assert.equal(cards(tree).indexOf('s2'), 21);
  } finally { await unmount(tree); }
});

test('Home: an answer that comes after you scrolled past its spot is not put in above you, so the feed does not jump', async () => {
  const first = later();
  const setup = loadHome({ sponsored: (ask) => (ask === 1 ? first.promise : `s${ask}`) });
  const tree = await renderHome(setup);
  try {
    // At p4 the 5th spot is asked for; while the answer is on its way you scroll on to p7 and p8.
    await scrollTo(tree, 2, 3);
    await scrollTo(tree, 6, 7);
    assert.equal(cards(tree).indexOf('p7'), 6);
    await act(async () => { first.settle('s1'); });
    await flush();
    await flush();
    assert.equal(cards(tree).indexOf('p7'), 6, 'p7 stays where it was');
    assert.equal(cards(tree).indexOf('p8'), 7);
    // s1 shows in the next spot, after p8 (just below you), and the server was asked only once.
    assert.deepEqual(cards(tree), ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 's1', 'p9', 'p10']);
    assert.equal(setup.asked.sponsored.length, 1);
  } finally { await unmount(tree); }
});

test('Home: nothing comes back → the spot is skipped (no gap) and not asked for again', async () => {
  const setup = loadHome({ pages: [feedPosts(12)], sponsored: (ask) => (ask === 1 ? null : `s${ask}`) });
  const tree = await renderHome(setup);
  try {
    await scrollTo(tree, 2, 3);
    assert.equal(setup.asked.sponsored.length, 1);
    assert.deepEqual(cards(tree), feedPosts(12).map((post) => post.id));
    await scrollTo(tree, 3, 4);
    await scrollTo(tree, 2, 3);
    await scrollTo(tree, 5, 6);
    assert.equal(setup.asked.sponsored.length, 1, 'the empty spot is not asked for again');
    // The next spot comes after 8 normal posts.
    await scrollTo(tree, 6, 7);
    assert.equal(setup.asked.sponsored.length, 2);
    assert.deepEqual(cards(tree), ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 's2', 'p9', 'p10', 'p11', 'p12']);
  } finally { await unmount(tree); }
});

test('Home: a failed question is a skipped spot too – the feed stays as it is', async () => {
  const setup = loadHome({ sponsored: async () => { throw new Error('no internet'); } });
  const tree = await renderHome(setup);
  try {
    await scrollTo(tree, 2, 3);
    await scrollTo(tree, 3, 4);
    assert.equal(setup.asked.sponsored.length, 1);
    assert.deepEqual(sponsoredCards(tree), []);
    assert.equal(cards(tree).length, 10);
  } finally { await unmount(tree); }
});

// The server counts you the moment it answers. So an answer must not be thrown away when the post can still be shown.
test('Home: the post could not be loaded the first time → it is tried once more (the server already counted the view)', async () => {
  const setup = loadHome({ sponsored: (ask) => `s${ask}`, byIdFails: 1 });
  const tree = await renderHome(setup);
  try {
    await scrollTo(tree, 2, 3);
    await flush();
    assert.equal(setup.asked.sponsored.length, 1, 'the server is asked once only');
    assert.deepEqual(setup.asked.byId, [[ME, 's1'], [ME, 's1']]);
    assert.deepEqual(sponsoredCards(tree), ['s1']);
  } finally { await unmount(tree); }

  // Twice in a row: given up, the spot is skipped and not asked for again.
  const bad = loadHome({ sponsored: (ask) => `s${ask}`, byIdFails: 2 });
  const tree2 = await renderHome(bad);
  try {
    await scrollTo(tree2, 2, 3);
    await flush();
    await scrollTo(tree2, 3, 4);
    assert.equal(bad.asked.sponsored.length, 1);
    assert.equal(bad.asked.byId.length, 2);
    assert.deepEqual(sponsoredCards(tree2), []);
  } finally { await unmount(tree2); }
});

test('Home: an answer that arrives after a pull-down is kept for the next spot you reach, without asking the server again', async () => {
  const first = later();
  const setup = loadHome({ sponsored: (ask) => (ask === 1 ? first.promise : `s${ask}`) });
  const tree = await renderHome(setup);
  try {
    await scrollTo(tree, 2, 3);
    assert.equal(setup.asked.sponsored.length, 1);
    // Pull down while the answer is on its way, then the answer comes.
    await act(async () => { await feedList(tree).props.refreshControl.props.onRefresh(); });
    await flush();
    await act(async () => { first.settle('s1'); });
    await flush();
    await flush();
    assert.deepEqual(sponsoredCards(tree), [], 'not shown before you reach the spot again');
    assert.equal(setup.asked.sponsored.length, 1);
    // Back at the 4th post: the post the server already counted is shown – no second question for this spot.
    await scrollTo(tree, 2, 3);
    assert.deepEqual(cards(tree).slice(0, 5), ['p1', 'p2', 'p3', 'p4', 's1']);
    assert.deepEqual(sponsoredCards(tree), ['s1']);
    assert.equal(setup.asked.sponsored.length, 1);
    // The spot after that is a new question.
    await scrollTo(tree, 7, 8);
    assert.equal(setup.asked.sponsored.length, 2);
    assert.deepEqual(sponsoredCards(tree), ['s1', 's2']);
  } finally { await unmount(tree); }
});

test('Home asks for your balance, so a server without coins is found out (and "🚀 Boost" and sponsored posts stay away)', async () => {
  const setup = loadHome();
  const tree = await renderHome(setup);
  try {
    assert.ok(setup.asked.balance > 0);
  } finally { await unmount(tree); }
  assert.match(readSource('src/app/(app)/post/[id].tsx'), /const coinsHere = useCoinsHere\(\);\n[^\n]*\n\s*useCoins\(\);/);
});

test('Home on a server without coins: no sponsored post is ever asked for', async () => {
  const setup = loadHome({ here: false, sponsored: (ask) => `s${ask}` });
  const tree = await renderHome(setup);
  try {
    await scrollTo(tree, 2, 3);
    await scrollTo(tree, 8, 9);
    assert.deepEqual(setup.asked.sponsored, []);
    assert.deepEqual(sponsoredCards(tree), []);
  } finally { await unmount(tree); }
});

test('Home: load-more and pull-to-refresh keep working with sponsored posts in the list', async () => {
  const setup = loadHome({ pages: [feedPosts(6), feedPosts(6, 7)], sponsored: (ask) => `s${ask}` });
  const tree = await renderHome(setup);
  try {
    await scrollTo(tree, 2, 3);
    assert.deepEqual(cards(tree), ['p1', 'p2', 'p3', 'p4', 's1', 'p5', 'p6']);
    // The end of the list: the next page is added below; the sponsored post keeps its spot.
    await act(async () => { await feedList(tree).props.onEndReached(); });
    await flush();
    assert.deepEqual(cards(tree), ['p1', 'p2', 'p3', 'p4', 's1', 'p5', 'p6', 'p7', 'p8', 'p9', 'p10', 'p11', 'p12']);
    assert.equal(setup.asked.sponsored.length, 1, 'more posts arriving asks for nothing: you have not scrolled there');

    // Pull down: the feed loads again and the sponsored spots start over (asked again only when you reach them).
    const before = setup.asked.discover;
    await act(async () => { await feedList(tree).props.refreshControl.props.onRefresh(); });
    await flush();
    assert.equal(setup.asked.discover, before + 1);
    assert.deepEqual(sponsoredCards(tree), []);
    assert.equal(setup.asked.sponsored.length, 1);
    await scrollTo(tree, 2, 3);
    assert.equal(setup.asked.sponsored.length, 2);
    assert.deepEqual(sponsoredCards(tree), ['s2']);
  } finally { await unmount(tree); }
});

test('Home: "🚀 Boost" is in the ⋯ menu of your own post for Everyone – not for a close-friends post, someone else\'s post, or without coins', async () => {
  const mine = [feedPost('mine', ME, { audience: 'everyone' }), feedPost('old', ME), feedPost('close', ME, { audience: 'close_friends' }), feedPost('theirs', 'ray')];
  const labels = (menu) => menu.options.map((option) => option.label);
  const setup = loadHome({ pages: [mine] });
  const tree = await renderHome(setup);
  try {
    const menuOf = async (id) => {
      await act(async () => { tree.root.findAllByType('FeedCard').find((card) => card.props.post.id === id).props.onMenu(); });
      return setup.menus.at(-1);
    };
    const menu = await menuOf('mine');
    assert.ok(labels(menu).includes('🚀 Boost'));
    await act(async () => { menu.options.find((option) => option.label === '🚀 Boost').onPress(); });
    assert.deepEqual(setup.screen.calls.routes.at(-1), ['push', '/boost/mine']);
    // (A post from before audiences existed is for Everyone.)
    assert.ok(labels(await menuOf('old')).includes('🚀 Boost'));
    assert.ok(!labels(await menuOf('close')).includes('🚀 Boost'));
    assert.ok(!labels(await menuOf('theirs')).includes('🚀 Boost'));
  } finally { await unmount(tree); }

  const off = loadHome({ pages: [mine], here: false });
  const tree2 = await renderHome(off);
  try {
    await act(async () => { tree2.root.findAllByType('FeedCard')[0].props.onMenu(); });
    assert.ok(!labels(off.menus.at(-1)).includes('🚀 Boost'));
  } finally { await unmount(tree2); }
});

test('the full-screen post offers "🚀 Boost" on your own post for Everyone, only where the server has coins', () => {
  const source = readSource('src/app/(app)/post/[id].tsx');
  assert.match(source, /coinsHere && \(post\.audience \?\? 'everyone'\) === 'everyone'\s*\? \[\{ label: '🚀 Boost', onPress: \(\) => router\.push\(`\/boost\/\$\{post\.id\}`\) \}\]/);
  assert.match(source, /const coinsHere = useCoinsHere\(\);/);
});
