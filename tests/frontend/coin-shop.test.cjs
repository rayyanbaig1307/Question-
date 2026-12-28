// 🛍️ The coin shop screen (src/app/(app)/coins/shop.tsx) and where its things show: the sticker picker in chats.
// The server is the test's own: a small shop, your coins, and what you own and wear.
const test = require('node:test');
const assert = require('node:assert/strict');
const { React, loadScreen, loadPure, renderScreen, act, textOf, unmount, host } = require('./harness.cjs');

const ME = 'alice';
const flush = () => act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
const words = (tree) => tree.root.findAllByType('Text').map(textOf);
const all = (tree) => words(tree).join(' | ');
const pressable = (tree, label) => tree.root.findAllByType('Pressable').find((node) => (label instanceof RegExp ? label.test(node.props.accessibilityLabel ?? '') : node.props.accessibilityLabel === label));
const press = async (tree, label) => { const node = pressable(tree, label); assert.ok(node, `no button "${label}"`); assert.notEqual(node.props.disabled, true, `"${label}" is off`); await act(async () => { await node.props.onPress?.(); }); await flush(); };

const catalog = () => loadPure('src/lib/shopCatalog.ts');
function realCoins() {
  return loadPure('src/lib/coins.ts', {
    react: React,
    './auth': { runAfterSignOut() {}, useMe: () => ({ userId: ME }) },
    './plus': { CAN_BUY_COINS: false, buyCoinPack: async () => 'cancelled', getCoinPackPrices: async () => new Map() },
    './supabase': { supabase: {} },
  });
}
// The real words of the shop (error texts), with the test's own server.
function realShopWords() {
  return loadPure('src/lib/shop.ts', {
    react: React,
    './auth': { runAfterSignOut() {}, useMe: () => ({ userId: ME }) },
    './coins': { refreshCoins: async () => {} },
    './shopCatalog': catalog(),
    './supabase': { supabase: {} },
  });
}
const ITEMS = [
  { id: 'map-crown', kind: 'map_icon', name: 'Crown', price: 50, active: true },
  { id: 'map-flame', kind: 'map_icon', name: 'Flame', price: 50, active: true },
  { id: 'rage-ur-trash', kind: 'sticker', name: 'Ur trash', price: 25, active: true },
  { id: 'avatar-king-frog', kind: 'avatar', name: 'King frog', price: 250, active: true },
  { id: 'bg-neon', kind: 'background', name: 'Neon wildstyle', price: 500, active: true },
  { id: 'effect-hearts', kind: 'profile_effect', name: 'Floating hearts', price: 200, active: true },
];

function shopScreen({ balance = 500, owned = [], mapIcon = null, profileEffect = null, avatar = null, here = true, buy = async () => {} } = {}) {
  const real = realShopWords();
  const state = { balance, owned: new Set(owned), mapIcon, profileEffect, avatar, here, buys: [], wears: [], loads: 0 };
  const mine = () => ({ owned: new Set(state.owned), mapIcon: state.mapIcon, profileEffect: state.profileEffect, avatar: state.avatar, background: null });
  const coins = realCoins();
  const screen = loadScreen('src/app/(app)/coins/shop.tsx', {
    '@/components/boost/BoostBits': loadScreen('src/components/boost/BoostBits.tsx', { '@/lib/coins': coins }).exports,
    '@/components/coins/CoinArt': { CoinIcon: host('CoinIcon') },
    '@/lib/coins': { ...coins, useCoins: () => state.balance },
    '@/lib/shop': {
      ...real,
      fetchShop: async () => { state.loads += 1; return state.here ? { items: ITEMS, mine: mine() } : null; },
      buyShopItem: async (me, item) => { state.buys.push([me, item.id, item.price]); await buy(item); state.owned.add(item.id); state.balance -= item.price; },
      wearShopItem: async (me, kind, id) => { state.wears.push([me, kind, id]); if (kind === 'map_icon') state.mapIcon = id; else if (kind === 'avatar') state.avatar = id; else state.profileEffect = id; },
    },
  });
  return { screen, state };
}
const open = async (setup) => { const tree = await renderScreen(setup.screen); await flush(); return tree; };

test('the shop: five parts with their things and prices, your coins, and nothing to buy until you pick something', async () => {
  const setup = shopScreen();
  const tree = await open(setup);
  try {
    const text = all(tree);
    for (const part of ['Map icons', 'Ragebait stickers', 'Avatars', 'Profile effects', 'Profile backgrounds', 'Neon wildstyle', 'Crown', 'Flame', 'Ur trash', 'King frog', 'Floating hearts', '500']) assert.ok(text.includes(part), part);
    // The Googly moods pack is gone: there is no pack part any more.
    assert.ok(!words(tree).includes('Moving stickers'));
    assert.ok(pressable(tree, 'Crown, 50 coins'));
    assert.ok(pressable(tree, 'Ur trash, 25 coins'));
    assert.ok(pressable(tree, 'King frog, 250 coins'));
    assert.ok(pressable(tree, 'Neon wildstyle, 500 coins'));
    assert.deepEqual(tree.root.findAllByType('BackgroundTile').map((node) => node.props.id), ['bg-neon']);
    assert.ok(pressable(tree, 'Floating hearts, 200 coins'));
    // Each sticker and avatar is drawn on its own card; the map icons move in the shop.
    assert.deepEqual(tree.root.findAllByType('MemeSticker').map((node) => node.props.id), ['rage-ur-trash']);
    assert.deepEqual(tree.root.findAllByType('ShopAvatar').map((node) => node.props.id), ['avatar-king-frog']);
    assert.ok(tree.root.findAllByType('MapIcon').every((node) => node.props.moving === true));
    assert.equal(tree.root.findAllByType('MapIcon').length, 2);
    assert.equal(pressable(tree, /^Buy /), undefined);
    assert.match(text, /no cash value/);
  } finally { await unmount(tree); }
});

test('buying: pick, "Buy … for 50 coins", then "Are you sure?" – Cancel pays nothing, Yes asks the server once with the price shown', async () => {
  const setup = shopScreen();
  const tree = await open(setup);
  try {
    await press(tree, 'Crown, 50 coins');
    await press(tree, 'Buy Crown for 50 coins');
    assert.match(all(tree), /Buy Crown for 50 coins\? Coins aren’t given back\.|Buy Crown for 50 coins\? Coins aren't given back\./);
    await press(tree, 'Cancel');
    assert.deepEqual(setup.state.buys, []);
    await press(tree, 'Buy Crown for 50 coins');
    await press(tree, 'Yes, buy for 50 coins');
    assert.deepEqual(setup.state.buys, [[ME, 'map-crown', 50]]);
    assert.deepEqual(setup.screen.calls.toasts.at(-1), ['Crown is yours!']);
    // It is yours now: the card says so and the bar offers to wear it.
    assert.ok(pressable(tree, 'Crown, yours'));
    await press(tree, 'Wear Crown');
    assert.deepEqual(setup.state.wears, [[ME, 'map_icon', 'map-crown']]);
    assert.ok(pressable(tree, 'Crown, you are wearing it'));
    await press(tree, 'Take off Crown');
    assert.deepEqual(setup.state.wears.at(-1), [ME, 'map_icon', null]);
  } finally { await unmount(tree); }
});

test('a double tap on Yes is one buy', async () => {
  let let_go;
  const setup = shopScreen({ buy: () => new Promise((resolve) => { let_go = resolve; }) });
  const tree = await open(setup);
  try {
    await press(tree, 'Flame, 50 coins');
    await press(tree, 'Buy Flame for 50 coins');
    const yes = pressable(tree, 'Yes, buy for 50 coins');
    await act(async () => { yes.props.onPress(); yes.props.onPress(); });
    assert.equal(setup.state.buys.length, 1);
    await act(async () => { let_go(); });
    await flush();
    assert.equal(setup.state.buys.length, 1);
  } finally { await unmount(tree); }
});

test('not enough coins: it says how many are missing and offers "Get coins" (the coin store) instead of Buy', async () => {
  const setup = shopScreen({ balance: 120 });
  const tree = await open(setup);
  try {
    await press(tree, 'Floating hearts, 200 coins');
    assert.match(all(tree), /You need 80 coins more for Floating hearts\./);
    assert.equal(pressable(tree, /^Buy /), undefined);
    await press(tree, 'Get coins');
    assert.deepEqual(setup.screen.calls.routes.at(-1), ['push', '/coins']);
  } finally { await unmount(tree); }
});

test('the server says no (the price changed): plain words, nothing is yours, and the shop is loaded again', async () => {
  const setup = shopScreen({ buy: async () => { throw new Error('price_changed'); } });
  const tree = await open(setup);
  try {
    const before = setup.state.loads;
    await press(tree, 'Crown, 50 coins');
    await press(tree, 'Buy Crown for 50 coins');
    await press(tree, 'Yes, buy for 50 coins');
    assert.ok(words(tree).includes('The price has changed. Have a look at the new price.'));
    assert.ok(setup.state.loads > before);
  } finally { await unmount(tree); }
});

test('things you own: a sticker says where to use it; an effect you wear can be taken off; an avatar can be worn', async () => {
  const setup = shopScreen({ owned: ['rage-ur-trash', 'effect-hearts', 'avatar-king-frog'], profileEffect: 'effect-hearts' });
  const tree = await open(setup);
  try {
    await press(tree, 'Ur trash, yours');
    assert.match(all(tree), /Ur trash is yours\. Open a chat and tap the sticker button to send it\./);
    assert.equal(pressable(tree, /^Wear /), undefined);
    await press(tree, 'Floating hearts, you are wearing it');
    await press(tree, 'Take off Floating hearts');
    assert.deepEqual(setup.state.wears, [[ME, 'profile_effect', null]]);
    await press(tree, 'King frog, yours');
    await press(tree, 'Wear King frog');
    assert.deepEqual(setup.state.wears.at(-1), [ME, 'avatar', 'avatar-king-frog']);
    assert.ok(pressable(tree, 'King frog, you are wearing it'));
    await press(tree, 'Take off King frog');
    assert.deepEqual(setup.state.wears.at(-1), [ME, 'avatar', null]);
  } finally { await unmount(tree); }
});

test("a server without the shop: it says it couldn't be loaded and sells nothing", async () => {
  const setup = shopScreen({ here: false });
  const tree = await open(setup);
  try {
    assert.ok(words(tree).some((word) => /couldn.t be loaded/.test(word)));
    assert.equal(pressable(tree, /coins$/), undefined);
    await press(tree, 'Try again');
    assert.equal(setup.state.loads, 2);
  } finally { await unmount(tree); }
});

// ---------------------------------------------------------------------------
// The sticker picker.
// ---------------------------------------------------------------------------
function picker({ owned = [] } = {}) {
  return loadScreen('src/components/editor/StickerPicker.tsx', {
    '@/lib/shop': { ...catalog(), useMyShop: () => ({ owned: new Set(owned), mapIcon: null, profileEffect: null, avatar: null }) },
    '@/lib/plus': { usePlus: () => false },
    '@/components/SafeEdge': { SafeEdge: (props) => React.createElement('SafeEdge', props, props.children) },
    './PlusStickers': { PLUS_PACKS: [], plusStickerLabel: (id) => id },
    './SpecialSticker': { SPECIAL_STICKERS: ['googly-eyes'], SpecialSticker: host('SpecialSticker') },
    './stickers': { EMOJI_STICKERS: ['😀'], WORD_STICKERS: ['LOL'] },
  });
}
const drawPicker = async (screen, props) => {
  const picked = [];
  let closed = 0;
  const tree = await renderScreen({ ...screen, Component: () => React.createElement(screen.exports.StickerPicker, { visible: true, onClose: () => { closed += 1; }, onPickEmoji() {}, onPickWord() {}, onPickSpecial: (id) => picked.push(id), ...props }) });
  return { tree, picked, closed: () => closed };
};

const shownStickers = (tree) => tree.root.findAllByType('MemeSticker').map((node) => node.props.id);

test('sticker picker in a chat: the meme stickers are free for everyone, one pack of 12 at a time, and no googly pack', async () => {
  const { tree, picked } = await drawPicker(picker(), { coinStickers: true });
  try {
    assert.equal(tree.root.findAllByType('CoinSticker').length, 0);
    assert.equal(shownStickers(tree).length, 12);
    assert.ok(shownStickers(tree).every((id) => id.startsWith('meme-')));
    await press(tree, 'Sus moving sticker');
    assert.deepEqual(picked, ['meme-sus']);
    // Another pack: its twelve take the place of the first.
    await press(tree, 'Chaos stickers');
    assert.equal(shownStickers(tree).length, 12);
    await press(tree, 'Ghosted moving sticker');
    assert.deepEqual(picked, ['meme-sus', 'meme-ghosted']);
  } finally { await unmount(tree); }
});

test('sticker picker in a chat: a ragebait sticker you have not bought opens the shop; one you own is sent', async () => {
  const mine = picker({ owned: ['rage-ur-trash'] });
  const { tree, picked, closed } = await drawPicker(mine, { coinStickers: true });
  try {
    await press(tree, 'Ragebait 😈 stickers');
    assert.equal(shownStickers(tree).length, 24);
    assert.ok(all(tree).includes('You buy these one at a time in the coin shop 🪙'));
    await press(tree, 'Ur trash moving sticker');
    assert.deepEqual(picked, ['rage-ur-trash']);
    await press(tree, 'Cope moving sticker, from the coin shop');
    assert.deepEqual(picked, ['rage-ur-trash']);
    assert.equal(closed(), 1);
    assert.deepEqual(mine.calls.routes.at(-1), ['push', '/coins/shop']);
  } finally { await unmount(tree); }
});

test('sticker picker on a photo (the editor): no moving stickers – they are for chats', async () => {
  const { tree } = await drawPicker(picker({ owned: ['rage-ur-trash'] }), {});
  try {
    assert.equal(tree.root.findAllByType('CoinSticker').length, 0);
    assert.equal(tree.root.findAllByType('MemeSticker').length, 0);
  } finally { await unmount(tree); }
});
