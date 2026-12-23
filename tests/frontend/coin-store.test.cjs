// 🪙 Gold coins: the balance chip (src/components/coins/CoinChip.tsx), the coin store
// (src/app/(app)/coins/index.tsx) and the coin history (src/app/(app)/coins/history.tsx).
// The words and numbers come from the real src/lib/coins.ts; the server and the App Store are pretend ones.
// (Buying a pack has no "are you sure?" step of its own on purpose: Apple's own sheet is that step.)
const test = require('node:test');
const assert = require('node:assert/strict');
const { React, loadScreen, loadPure, renderScreen, act, textOf, unmount, host, readSource } = require('./harness.cjs');

const WAITING = "Waiting for a parent to approve. Your coins arrive as soon as it's approved.";
const GOLD = '#F5C542';

const PACKS = [
  { productId: 'coins_100', coins: 100, bonus: 0, price: '$0.99', priceUsd: 0.99 },
  { productId: 'coins_550', coins: 550, bonus: 50, price: '$4.99', priceUsd: 4.99 },
  { productId: 'coins_1200', coins: 1200, bonus: 200, price: '$9.99', priceUsd: 9.99 },
  { productId: 'coins_2600', coins: 2600, bonus: 600, price: '$19.99', priceUsd: 19.99 },
];

// The real words and number helpers of lib/coins.ts, with a pretend server around them.
// `buy`: what Apple's sheet answers. `packs`: what the store has. `history`: one page of rows per question.
function world({ here = true, balance = 1250, canBuy = true, packs = async () => PACKS, buy = async () => 'bought', history = async () => [], names = {} } = {}) {
  const state = { here, balance, buys: [], refreshes: [], packQuestions: 0, historyQuestions: [], nameQuestions: [] };
  const real = loadPure('src/lib/coins.ts', {
    react: React,
    './auth': { runAfterSignOut() {}, useMe: () => ({ userId: 'alice' }) },
    './plus': { CAN_BUY_COINS: canBuy, buyCoinPack: async () => 'cancelled', getCoinPackPrices: async () => new Map() },
    './supabase': { supabase: {} },
  });
  const coins = {
    ...real,
    CAN_BUY_COINS: canBuy,
    useCoinsHere: () => state.here,
    useCoins: () => state.balance,
    refreshCoins: async (userId) => { state.refreshes.push(userId); },
    fetchCoinPacks: async () => { state.packQuestions += 1; return packs(); },
    buyCoins: async (me, productId) => { state.buys.push([me, productId]); return buy(); },
    fetchCoinHistory: async (beforeId) => { state.historyQuestions.push(beforeId); return history(beforeId); },
    fetchCoinNames: async (people) => { state.nameQuestions.push([...people]); return new Map(Object.entries(names).filter(([id]) => people.includes(id))); },
  };
  const shared = {
    '@/lib/coins': coins,
    '@/lib/plus': { COINS_WAITING_FOR_PARENT: WAITING },
    '@/components/Bouncy': { Bouncy: host('Bouncy') },
  };
  return { state, shared };
}

const texts = (tree) => tree.root.findAllByType('Text').map(textOf);
const toasts = (screen) => screen.calls.toasts.map((args) => args[0]);
const flat = (style) => Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
// Lets the promises a screen started on its own (loading, looking up names) finish.
const settle = () => act(async () => { await new Promise((resolve) => setImmediate(resolve)); });

// ---------------------------------------------------------------------------
// The top bar of every coin screen (src/components/coins/GoldHeader.tsx)
// ---------------------------------------------------------------------------

function goldHeader() {
  const screen = loadScreen('src/components/coins/GoldHeader.tsx', {
    '@/lib/coins': { gold: {} },
    '@/components/Bouncy': { Bouncy: host('Bouncy') },
    'expo-status-bar': { StatusBar: host('StatusBar') },
  });
  const render = async (props = {}) => {
    let tree;
    await act(() => { tree = require('./harness.cjs').renderer.create(React.createElement(screen.exports.GoldHeader, props)); });
    return tree;
  };
  return { screen, render };
}

test('the gold top bar: Go back, the title as a heading, and white clock and battery on the dark page', async () => {
  const { screen, render } = goldHeader();
  const tree = await render({ title: 'Coin history' });
  try {
    assert.equal(tree.root.findByType('StatusBar').props.style, 'light');
    const title = tree.root.findByType('Text');
    assert.equal(textOf(title), 'Coin history');
    assert.equal(title.props.accessibilityRole, 'header');
    const back = tree.root.findByType('Bouncy');
    assert.equal(back.props.accessibilityLabel, 'Go back');
    assert.equal(back.props.accessibilityRole, 'button');
    assert.ok(!back.props.disabled);
    await act(() => back.props.onPress());
    assert.deepEqual(screen.calls.routes, [['back']]);
  } finally { await unmount(tree); }

  // No title: nothing for a screen reader to stop on.
  const bare = await render();
  try { assert.equal(bare.root.findAllByType('Text').length, 0); } finally { await unmount(bare); }
});

test('the gold top bar: a screen can put something at the right end, say what Back does, and switch Back off', async () => {
  const { screen, render } = goldHeader();
  const steps = [];
  const tree = await render({ title: 'Send coins', right: React.createElement('LastWeek'), onBack: () => steps.push('step back'), backOff: false });
  try {
    assert.equal(tree.root.findAllByType('LastWeek').length, 1);
    await act(() => tree.root.findByType('Bouncy').props.onPress());
    assert.deepEqual(steps, ['step back']);
    assert.deepEqual(screen.calls.routes, [], 'the screen decides; the bar does not also go back');
  } finally { await unmount(tree); }

  const off = await render({ title: 'Send coins', backOff: true });
  try {
    const back = off.root.findByType('Bouncy');
    assert.equal(back.props.disabled, true);
    assert.equal(back.props.accessibilityState.disabled, true);
  } finally { await unmount(off); }
});

// ---------------------------------------------------------------------------
// The balance chip
// ---------------------------------------------------------------------------

function chip(options) {
  const { state, shared } = world(options);
  const screen = loadScreen('src/components/coins/CoinChip.tsx', { ...shared, './CoinArt': { CoinIcon: host('CoinIcon') } });
  const render = async (props = {}) => {
    let tree;
    await act(() => { tree = require('./harness.cjs').renderer.create(React.createElement(screen.exports.CoinChip, props)); });
    return tree;
  };
  return { state, screen, render };
}

test('the chip shows your coins, says them to a screen reader, and opens the coin store', async () => {
  const { screen, render } = chip({ balance: 1250 });
  // A usual phone: the whole number.
  screen.modules['react-native'].useWindowDimensions = () => ({ width: 390, height: 844 });
  const tree = await render();
  try {
    const pill = tree.root.findByType('Bouncy');
    assert.equal(textOf(tree.root.findByType('Text')), '1,250');
    assert.equal(pill.props.accessibilityRole, 'button');
    assert.equal(pill.props.accessibilityLabel, '1,250 coins. Open the coin store');
    assert.equal(tree.root.findAllByType('CoinIcon').length, 1);
    await act(() => pill.props.onPress());
    assert.deepEqual(screen.calls.routes, [['push', '/coins']]);
  } finally { await unmount(tree); }
});

test('the chip shows "…" while loading, and a minus balance as it is', async () => {
  let fixture = chip({ balance: null });
  let tree = await fixture.render();
  try {
    assert.equal(textOf(tree.root.findByType('Text')), '…');
    assert.equal(tree.root.findByType('Bouncy').props.accessibilityLabel, 'Your coins. Open the coin store');
  } finally { await unmount(tree); }

  fixture = chip({ balance: -50 });
  tree = await fixture.render();
  try {
    assert.equal(textOf(tree.root.findByType('Text')), '-50');
    assert.equal(tree.root.findByType('Bouncy').props.accessibilityLabel, '-50 coins. Open the coin store');
  } finally { await unmount(tree); }
});

test('the chip stays small: a big balance is shortened, and sooner on a 320-wide phone', async () => {
  for (const [width, balance, shown] of [
    [390, 9999, '9,999'],
    [390, 12400, '12.4k'],
    [320, 999, '999'],
    [320, 1250, '1.2k'],
    [320, 3000000, '3M'],
  ]) {
    const { screen, render } = chip({ balance });
    screen.modules['react-native'].useWindowDimensions = () => ({ width, height: 700 });
    const tree = await render();
    try {
      assert.equal(textOf(tree.root.findByType('Text')), shown, `${balance} on a ${width}-wide phone`);
      // The screen reader still hears the whole number.
      assert.ok(tree.root.findByType('Bouncy').props.accessibilityLabel.startsWith(`${balance.toLocaleString('en-US')} coins`));
      // Big text can't make it much wider.
      assert.ok(tree.root.findByType('Text').props.maxFontSizeMultiplier <= 1.2);
    } finally { await unmount(tree); }
  }
});

test('the chip is hidden when this server has no coins', async () => {
  const { render } = chip({ here: false });
  const tree = await render();
  try {
    assert.equal(tree.toJSON(), null);
  } finally { await unmount(tree); }
});

test('the chip asks for the balance when its page is on screen and when you come back to the app', async () => {
  const { state, screen, render } = chip();
  const tree = await render({ active: true });
  try {
    assert.deepEqual(state.refreshes, ['alice']);
    await act(() => { for (const listener of screen.calls.appState) listener('background'); });
    assert.equal(state.refreshes.length, 1, 'leaving the app asks nothing');
    await act(() => { for (const listener of screen.calls.appState) listener('active'); });
    assert.equal(state.refreshes.length, 2);
    // The page goes off screen: it stops listening.
    await act(() => tree.update(React.createElement(screen.exports.CoinChip, { active: false })));
    assert.equal(screen.calls.appState.size, 0);
    assert.equal(state.refreshes.length, 2);
    // …and asks again when the page comes back.
    await act(() => tree.update(React.createElement(screen.exports.CoinChip, { active: true })));
    assert.equal(state.refreshes.length, 3);
  } finally { await unmount(tree); }
  assert.equal(screen.calls.appState.size, 0);
});

test('Home, Friends, Chat and Me have the chip at the top, before their round buttons', () => {
  for (const [file, nextButton] of [
    ['src/components/home/HomePage.tsx', '<PlansHomeButton'],
    ['src/components/home/FriendsPage.tsx', '<CircleButton icon="qr-code-outline"'],
    ['src/components/home/ChatPage.tsx', '<CircleButton icon="create-outline"'],
    ['src/components/profile/ProfilePage.tsx', '<BrandIconButton icon="settings-sharp"'],
  ]) {
    const source = readSource(file);
    const at = source.indexOf('<CoinChip active={');
    assert.ok(at > 0, `${file} shows the chip`);
    const button = source.indexOf(nextButton, at);
    assert.ok(button > at && button - at < 400, `${file}: the chip comes right before the buttons`);
  }
});

// ---------------------------------------------------------------------------
// The coin store
// ---------------------------------------------------------------------------

function store(options) {
  const { state, shared } = world(options);
  const screen = loadScreen('src/app/(app)/coins/index.tsx', shared);
  return { state, screen };
}
const cards = (tree) => tree.root.findAllByType('Bouncy').filter((node) => / coins/.test(node.props.accessibilityLabel ?? '') && /Buy|Coming soon/.test(node.props.accessibilityLabel));
const pressable = (tree, label) => tree.root.findAll((node) => node.props.accessibilityLabel === label || (node.type === 'Text' && node.props.onPress && textOf(node) === label))[0];

test('the store shows what coins are, your balance and the four packs with their App Store prices', async () => {
  const { state, screen } = store();
  const tree = await renderScreen(screen);
  try {
    const all = texts(tree);
    assert.ok(all.includes('Gold coins'));
    assert.equal(flat(tree.root.findAllByType('Text').find((node) => textOf(node) === 'Gold coins').props.style).color, GOLD);
    assert.ok(all.some((text) => text.includes('Buy them with real money and spend them inside Peekaboo') && text.includes('Coins never turn back into cash.')));
    assert.ok(all.includes('Your coins') && all.includes('1,250'));
    assert.ok(tree.root.findAllByType('Sparkle').length >= 2);

    assert.deepEqual(cards(tree).map((card) => card.props.accessibilityLabel), [
      'Starter: 100 coins, $0.99. Buy',
      'Popular: 550 coins, 50 bonus coins inside, $4.99. Buy',
      'Big: 1,200 coins, 200 bonus coins inside, $9.99. Buy',
      'Best value: 2,600 coins, 600 bonus coins inside, $19.99. Buy',
    ]);
    for (const word of ['Starter', 'Popular', 'Big', 'Best value', '550', '2,600', '+50 bonus', '+600 bonus', '$0.99', '$19.99']) assert.ok(all.includes(word), word);
    assert.ok(!all.includes('+0 bonus'), 'no bonus pill on a pack without a bonus');
    // Only the Popular card has the gold border.
    assert.deepEqual(cards(tree).map((card) => flat(card.props.style).borderColor === GOLD), [false, true, false, false]);
    // The picture grows with the pack: one coin, then stacks of 2, 3 and 4.
    assert.deepEqual(tree.root.findAllByType('CoinStack').map((node) => node.props.count), [2, 3, 4]);
    assert.ok(cards(tree).every((card) => card.props.disabled === false && card.props.accessibilityRole === 'button'));
    assert.ok(!all.includes('Coins are coming soon to this phone.'));

    // Under the packs: the badge place, the three rows, the small print and the rules.
    assert.equal(tree.root.findAllByType('StoreBadgeDrop').length, 1);
    assert.ok(all.includes("Coins are only for use inside Peekaboo. They have no cash value and can’t be cashed out."));
    assert.equal(state.packQuestions, 1);
    assert.deepEqual(state.refreshes, ['alice'], 'the balance is asked for when the store opens');
    assert.deepEqual(state.buys, []);
  } finally { await unmount(tree); }
});

test('tapping a pack buys THAT pack once, also on a double tap, and says the coins are on the way', async () => {
  let answer;
  const { state, screen } = store({ buy: () => new Promise((resolve) => { answer = resolve; }) });
  const tree = await renderScreen(screen);
  try {
    // Two quick taps on Big, and one on Starter while Apple's sheet is open.
    await act(() => { cards(tree)[2].props.onPress(); cards(tree)[2].props.onPress(); cards(tree)[0].props.onPress(); });
    assert.deepEqual(state.buys, [['alice', 'coins_1200']]);
    assert.ok(cards(tree).every((card) => card.props.disabled === true), 'no pack can be tapped while one is being bought');
    assert.deepEqual(toasts(screen), []);

    await act(() => answer('bought'));
    assert.deepEqual(toasts(screen), ['Coins on the way!']);
    assert.ok(cards(tree).every((card) => card.props.disabled === false));
    assert.deepEqual(state.buys, [['alice', 'coins_1200']]);

    // A new tap is a new purchase.
    await act(() => { cards(tree)[1].props.onPress(); });
    await act(() => answer('bought'));
    assert.deepEqual(state.buys, [['alice', 'coins_1200'], ['alice', 'coins_550']]);
  } finally { await unmount(tree); }
});

test('closing Apple\'s sheet says nothing; Ask to Buy says it waits for a parent', async () => {
  let fixture = store({ buy: async () => 'cancelled' });
  let tree = await renderScreen(fixture.screen);
  try {
    await act(() => cards(tree)[0].props.onPress());
    assert.deepEqual(toasts(fixture.screen), []);
    assert.ok(!texts(tree).includes(WAITING));
  } finally { await unmount(tree); }

  fixture = store({ buy: async () => 'pending' });
  tree = await renderScreen(fixture.screen);
  try {
    await act(() => cards(tree)[0].props.onPress());
    assert.ok(texts(tree).includes(WAITING), 'the waiting note stays on the screen');
    assert.deepEqual(toasts(fixture.screen), [], 'and nothing says the coins are on the way');
  } finally { await unmount(tree); }
});

test('a store problem shows its plain message, and the packs can be tapped again', async () => {
  const { state, screen } = store({ buy: async () => { throw new Error('Purchases are turned off on this iPhone (Screen Time).'); } });
  const tree = await renderScreen(screen);
  try {
    await act(() => cards(tree)[3].props.onPress());
    assert.deepEqual(toasts(screen), ['Purchases are turned off on this iPhone (Screen Time).']);
    assert.ok(cards(tree).every((card) => card.props.disabled === false));
    assert.equal(state.buys.length, 1);
  } finally { await unmount(tree); }
});

test('Ask to Buy that comes back as a store problem still shows the waiting note, not a toast; a problem without words gets plain ones', async () => {
  let fixture = store({ buy: async () => { throw new Error(WAITING); } });
  let tree = await renderScreen(fixture.screen);
  try {
    await act(() => cards(tree)[0].props.onPress());
    assert.ok(texts(tree).includes(WAITING));
    assert.deepEqual(toasts(fixture.screen), []);
  } finally { await unmount(tree); }

  fixture = store({ buy: async () => { throw undefined; } });
  tree = await renderScreen(fixture.screen);
  try {
    await act(() => cards(tree)[0].props.onPress());
    assert.deepEqual(toasts(fixture.screen), ["That didn't work. Please try again."]);
  } finally { await unmount(tree); }
});

test('leaving the store while Apple\'s sheet is still open breaks nothing', async () => {
  let answer;
  const { state, screen } = store({ buy: () => new Promise((resolve) => { answer = resolve; }) });
  const tree = await renderScreen(screen);
  await act(() => { cards(tree)[1].props.onPress(); });
  await unmount(tree);
  await act(async () => { answer('bought'); });
  assert.deepEqual(state.buys, [['alice', 'coins_550']]);
  assert.deepEqual(toasts(screen), ['Coins on the way!'], 'the toast is the app\'s own, so it still shows');
});

test('a long price in another money is made smaller, never cut off; no packs at all still says "coming soon"', async () => {
  let fixture = store({ packs: async () => PACKS.map((pack) => ({ ...pack, price: 'R$ 109,90' })) });
  let tree = await renderScreen(fixture.screen);
  try {
    const prices = tree.root.findAllByType('Text').filter((node) => textOf(node) === 'R$ 109,90');
    assert.equal(prices.length, 4);
    for (const price of prices) {
      assert.equal(price.props.numberOfLines, 1);
      assert.equal(price.props.adjustsFontSizeToFit, true);
      assert.ok(price.props.minimumFontScale <= 0.7);
      assert.equal(flat(price.props.style).flex, 1, 'the price takes the room beside "coins"');
    }
  } finally { await unmount(tree); }

  fixture = store({ packs: async () => [] });
  tree = await renderScreen(fixture.screen);
  try {
    assert.equal(cards(tree).length, 0);
    assert.ok(texts(tree).includes('Coins are coming soon to this phone.'));
  } finally { await unmount(tree); }
});

test('packs the App Store doesn\'t know yet are shown but can\'t be bought: "Coins are coming soon to this phone."', async () => {
  const { state, screen } = store({ packs: async () => PACKS.map((pack) => ({ ...pack, price: null })) });
  const tree = await renderScreen(screen);
  try {
    assert.equal(cards(tree).length, 4);
    assert.ok(cards(tree).every((card) => card.props.disabled === true && card.props.accessibilityState.disabled === true));
    assert.equal(cards(tree)[1].props.accessibilityLabel, 'Popular: 550 coins, 50 bonus coins inside, Coming soon');
    assert.equal(texts(tree).filter((text) => text === 'Coins are coming soon to this phone.').length, 1, 'one calm line');
    assert.ok(!texts(tree).some((text) => text.startsWith('$')));
    assert.deepEqual(state.buys, []);
  } finally { await unmount(tree); }
});

test('a phone that can\'t buy (Android, Expo Go, an older download) shows the packs, not buyable, with the same line', async () => {
  const { screen } = store({ canBuy: false });
  const tree = await renderScreen(screen);
  try {
    assert.equal(cards(tree).length, 4);
    assert.ok(cards(tree).every((card) => card.props.disabled === true));
    assert.ok(texts(tree).includes('Coins are coming soon to this phone.'));
    assert.ok(!texts(tree).includes('Paid through Apple'));
  } finally { await unmount(tree); }
});

test('the packs show a spinner while loading, and "Couldn\'t load · Retry" asks again', async () => {
  let works = false;
  const { state, screen } = store({ packs: async () => { if (!works) throw new Error('no signal'); return PACKS; } });
  const tree = await renderScreen(screen);
  try {
    assert.equal(cards(tree).length, 0);
    const retry = pressable(tree, "Couldn't load the coin packs. Retry");
    assert.equal(textOf(retry), "Couldn't load · Retry");
    works = true;
    await act(() => retry.props.onPress());
    assert.equal(state.packQuestions, 2);
    assert.equal(cards(tree).length, 4);
  } finally { await unmount(tree); }

  // Still loading: a spinner, no cards, no "coming soon" yet.
  const waiting = store({ packs: () => new Promise(() => {}) });
  const waitingTree = await renderScreen(waiting.screen);
  try {
    assert.equal(waitingTree.root.findAllByType('ActivityIndicator').length, 1);
    assert.ok(!texts(waitingTree).includes('Coins are coming soon to this phone.'));
  } finally { await unmount(waitingTree); }
});

test('the rows open the rich list, your boosts and the coin history; the links open the Terms and the Privacy Policy', async () => {
  const { screen } = store();
  const tree = await renderScreen(screen);
  try {
    for (const label of ['👑 Rich list', '🚀 My boosts', 'Coin history']) {
      const row = pressable(tree, label);
      assert.equal(row.props.accessibilityRole, 'button', label);
      await act(() => row.props.onPress());
    }
    await act(() => pressable(tree, 'Terms of Use').props.onPress());
    await act(() => pressable(tree, 'Privacy Policy').props.onPress());
    assert.deepEqual(JSON.parse(JSON.stringify(screen.calls.routes)), [
      ['push', '/rich-list'],
      ['push', '/boosts'],
      ['push', '/coins/history'],
      ['push', { pathname: '/legal/[doc]', params: { doc: 'terms' } }],
      ['push', { pathname: '/legal/[doc]', params: { doc: 'privacy' } }],
    ]);
  } finally { await unmount(tree); }
});

test('"Get coins" on the badge card rolls the store back up to the coin packs (it never opens a second store)', async () => {
  const { screen } = store();
  const rolled = [];
  let tree;
  await act(() => {
    tree = require('./harness.cjs').renderer.create(React.createElement(screen.Component), {
      createNodeMock: (element) => (element.type === 'ScrollView' ? { scrollTo: (where) => rolled.push(where) } : null),
    });
  });
  try {
    // The phone says where the "Coin packs" heading sits on the page.
    const packsTop = tree.root.findAll((node) => node.type === 'View' && typeof node.props.onLayout === 'function'
      && node.findAllByType('Text').some((text) => textOf(text) === 'Coin packs'))[0];
    await act(() => packsTop.props.onLayout({ nativeEvent: { layout: { x: 0, y: 420, width: 320, height: 28 } } }));
    const getCoins = tree.root.findByType('StoreBadgeDrop').props.onGetCoins;
    assert.equal(typeof getCoins, 'function', 'the store tells the badge card what "Get coins" does');
    await act(() => getCoins());
    assert.equal(rolled.length, 1);
    assert.equal(rolled[0].animated, true);
    assert.equal(rolled[0].y, 408, 'the packs heading ends up at the top of the page, with a little room above it');
    assert.deepEqual(screen.calls.routes, [], 'no other screen is opened');
  } finally { await unmount(tree); }
});

test('a server without coins: the store sells nothing and asks nothing', async () => {
  const { state, screen } = store({ here: false });
  const tree = await renderScreen(screen);
  try {
    assert.equal(cards(tree).length, 0);
    assert.ok(texts(tree).some((text) => text.includes("Coins aren't here yet")));
    assert.equal(state.packQuestions, 0);
    assert.deepEqual(state.buys, []);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// The coin history
// ---------------------------------------------------------------------------

function historyScreen(options) {
  const { state, shared } = world(options);
  const screen = loadScreen('src/app/(app)/coins/history.tsx', shared);
  return { state, screen };
}
const historyRows = (tree) => tree.root.findAllByType('View').filter((node) => node.props.accessible && / coins?$/.test(node.props.accessibilityLabel ?? ''));
const row = (id, kind, amount, extra = {}) => ({ id, kind, amount, reason: null, createdAt: '2025-12-03T12:00:00Z', otherUser: null, ...extra });

test('the history says each row in plain words, with the day and a signed amount', async () => {
  const { state, screen } = historyScreen({
    names: { maya: 'maya', sam: 'sam' },
    history: async () => [
      row(9, 'purchase', 550, { createdAt: new Date().toISOString() }),
      row(8, 'gift_sent', -100, { otherUser: 'maya' }),
      row(7, 'gift_received', 25, { otherUser: 'sam' }),
      row(6, 'gift_sent', -5, { otherUser: null }),
      row(5, 'gift_received', 5, { otherUser: 'gone' }),
      row(4, 'spend', -50, { reason: 'who_viewed' }),
      row(3, 'spend', -1200, { reason: 'boost' }),
      row(2, 'refund', -550),
      row(1, 'gift_undone', -100, { reason: 'refunded' }),
    ],
  });
  const tree = await renderScreen(screen);
  await settle();
  try {
    assert.deepEqual(historyRows(tree).map((node) => node.props.accessibilityLabel), [
      'Bought 550 coins, Today, plus 550 coins',
      'Sent to maya, 3 Dec 2025, minus 100 coins',
      'From sam, 3 Dec 2025, plus 25 coins',
      'Sent to someone, 3 Dec 2025, minus 5 coins',
      'From someone, 3 Dec 2025, plus 5 coins',
      'Saw who viewed you, 3 Dec 2025, minus 50 coins',
      'Boosted a post, 3 Dec 2025, minus 1,200 coins',
      'Refund from the App Store, 3 Dec 2025, minus 550 coins',
      'A gift was undone because the purchase was refunded, 3 Dec 2025, minus 100 coins',
    ]);
    const amounts = historyRows(tree).map((node) => node.findAllByType('Text').at(-1));
    assert.deepEqual(amounts.map(textOf), ['+550', '-100', '+25', '-5', '+5', '-50', '-1,200', '-550', '-100']);
    // Coins in and coins out don't look the same.
    const colour = (node) => flat(node.props.style).color;
    assert.equal(colour(amounts[0]), colour(amounts[2]));
    assert.equal(colour(amounts[1]), colour(amounts[5]));
    assert.notEqual(colour(amounts[0]), colour(amounts[1]));
    // Names are looked up once, only for the people in the rows.
    assert.deepEqual(state.nameQuestions, [['maya', 'sam', 'gone']]);
    assert.deepEqual(state.historyQuestions, [undefined]);
  } finally { await unmount(tree); }
});

test('the history loads the next page from the last row, one at a time, and stops after the last page', async () => {
  const page = (from, count) => Array.from({ length: count }, (_, index) => row(from - index, 'reward', 1));
  const { state, screen } = historyScreen({ history: async (beforeId) => (beforeId === undefined ? page(100, 30) : page(70, 4)) });
  const tree = await renderScreen(screen);
  await settle();
  try {
    assert.equal(historyRows(tree).length, 30);
    const list = () => tree.root.findByType('FlatList');
    // Reaching the end twice in a row asks once.
    await act(() => { list().props.onEndReached(); list().props.onEndReached(); });
    await settle();
    assert.deepEqual(state.historyQuestions, [undefined, 71]);
    assert.equal(historyRows(tree).length, 34);
    // That page was short, so it was the last one.
    await act(() => list().props.onEndReached());
    await settle();
    assert.equal(state.historyQuestions.length, 2);
  } finally { await unmount(tree); }
});

test('the history says "1 coin", puts commas in big amounts, and a failed later page asks again only on Retry', async () => {
  let works = true;
  const page = (from, count) => Array.from({ length: count }, (_, index) => row(from - index, 'reward', 1));
  const { state, screen } = historyScreen({
    history: async (beforeId) => {
      if (beforeId === undefined) return page(100, 30);
      if (!works) throw new Error('no signal');
      return [row(70, 'purchase', 12400)];
    },
  });
  const tree = await renderScreen(screen);
  await settle();
  try {
    assert.equal(historyRows(tree)[0].props.accessibilityLabel, 'Free coins, 3 Dec 2025, plus 1 coin');
    const list = () => tree.root.findByType('FlatList');
    works = false;
    await act(() => list().props.onEndReached());
    await settle();
    assert.equal(historyRows(tree).length, 30, 'the rows that were there stay');
    const retry = pressable(tree, "Couldn't load your coin history. Retry");
    assert.ok(retry, 'Retry under the rows');
    // Scrolling to the end again does not ask over and over.
    await act(() => list().props.onEndReached());
    await settle();
    assert.deepEqual(state.historyQuestions, [undefined, 71]);
    works = true;
    await act(() => retry.props.onPress());
    await settle();
    assert.deepEqual(state.historyQuestions, [undefined, 71, 71]);
    assert.equal(historyRows(tree).at(-1).props.accessibilityLabel, 'Bought 12,400 coins, 3 Dec 2025, plus 12,400 coins');
  } finally { await unmount(tree); }
});

test('no history yet: a friendly empty page', async () => {
  const { screen } = historyScreen();
  const tree = await renderScreen(screen);
  await settle();
  try {
    assert.equal(historyRows(tree).length, 0);
    assert.ok(texts(tree).includes('No coins yet'));
  } finally { await unmount(tree); }
});

test('the history that can\'t load offers Retry; a server without coins is not asked at all', async () => {
  let works = false;
  const { state, screen } = historyScreen({ history: async () => { if (!works) throw new Error('no signal'); return [row(1, 'reward', 10)]; } });
  const tree = await renderScreen(screen);
  await settle();
  try {
    const retry = pressable(tree, "Couldn't load your coin history. Retry");
    assert.ok(retry);
    works = true;
    await act(() => retry.props.onPress());
    await settle();
    assert.equal(historyRows(tree).length, 1);
    assert.equal(state.historyQuestions.length, 2);
  } finally { await unmount(tree); }

  const off = historyScreen({ here: false });
  const offTree = await renderScreen(off.screen);
  await settle();
  try {
    assert.deepEqual(off.state.historyQuestions, []);
    assert.ok(texts(offTree).some((text) => text.includes("Coins aren't here yet")));
  } finally { await unmount(offTree); }
});
