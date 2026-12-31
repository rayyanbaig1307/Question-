import Constants, { ExecutionEnvironment } from 'expo-constants';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { Linking, NativeModules, Platform, TurboModuleRegistry } from 'react-native';

import { runAfterSignOut, useMe } from './auth';
import { supabase } from './supabase';

// ---------------------------------------------------------------------------
// Peekaboo+ ⭐ – who has it, and buying it.
//
// Someone has Peekaboo+ when any of these is true:
//  1. they are one of the testers below (the owner, so every Plus feature can be tried for free),
//  2. the App Store says they're paying (RevenueCat tells the app on the phone), or
//  3. the server says so: public.plus_members has their row and it hasn't run out yet. The RevenueCat
//     webhook (supabase/functions/revenuecat-webhook) keeps that table up to date.
//
// Paying works on iPhone only for now (Peekaboo isn't on Google Play yet). Without the RevenueCat key, in
// Expo Go, on Android or on an older download, the Plus screen just says "Peekaboo+ is coming soon".
// ---------------------------------------------------------------------------

// Accounts that always have Plus in the app, for testing. Empty on purpose: the owner (@coolname) asked to be
// taken off (6 Nov 2026) so he can test buying the subscription like everyone else. An App Store reviewer must
// also see the real paywall, so keep this empty for release builds.
const TESTERS = new Set<string>([]);

// Names used in App Store Connect and RevenueCat.
const ENTITLEMENT = 'plus';
const OFFERING = 'default';

// RevenueCat's "public" iPhone key (it starts with "appl_"). It's not a secret – it's built into every copy
// of the app. Until it's set, Peekaboo+ shows "coming soon".
const REVENUECAT_IOS_KEY = process.env.EXPO_PUBLIC_REVENUECAT_IOS_KEY ?? '';

const inExpoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;

// Asking first, because the payments library crashes if it's loaded without its native part (Expo Go and
// older downloads don't have it).
const Purchases: typeof import('react-native-purchases').default | null =
  Platform.OS === 'ios' &&
  !inExpoGo &&
  REVENUECAT_IOS_KEY &&
  (NativeModules.RNPurchases || TurboModuleRegistry.get('RNPurchases'))
    ? // eslint-disable-next-line @typescript-eslint/no-require-imports
      require('react-native-purchases').default
    : null;

type CustomerInfo = import('react-native-purchases').CustomerInfo;
type PurchasesPackage = import('react-native-purchases').PurchasesPackage;

// True when buying Peekaboo+ is possible on this phone.
export const CAN_BUY_PLUS = Purchases !== null;

// ---------------------------------------------------------------------------
// Your own Plus (kept in one place, so every screen updates together).
// ---------------------------------------------------------------------------

type MyPlus = {
  userId: string | null;
  // The App Store says you're paying right now.
  store: boolean;
  // When your Plus runs out according to the server (milliseconds), or null for "no row".
  serverUntil: number | null;
  // True once the App Store (through RevenueCat) and the server have really answered for this account (not just
  // "no answer yet" or "no internet"). Only then can we be sure someone doesn't have Plus (see plusSurelyOff).
  storeKnown: boolean;
  serverKnown: boolean;
};

const NOBODY: MyPlus = { userId: null, store: false, serverUntil: null, storeKnown: false, serverKnown: false };
let mine: MyPlus = NOBODY;
const watchers = new Set<() => void>();

function setMine(change: Partial<MyPlus>) {
  mine = { ...mine, ...change };
  watchers.forEach((watcher) => watcher());
}

function watchMine(watcher: () => void) {
  watchers.add(watcher);
  return () => {
    watchers.delete(watcher);
  };
}

const storeHasPlus = (info: CustomerInfo) => !!info.entitlements.active[ENTITLEMENT]?.isActive;
const serverHasPlus = (plus: MyPlus) => plus.serverUntil !== null && plus.serverUntil > Date.now();

// Reads your own row in public.plus_members. Any problem (no internet, or the table isn't set up yet)
// simply counts as "no row".
async function loadMyServerPlus(userId: string) {
  let until: number | null = null;
  let answered = false;
  try {
    const { data, error } = await supabase
      .from('plus_members')
      .select('expires_at')
      .eq('user_id', userId)
      .maybeSingle();
    answered = !error;
    if (!error && data?.expires_at) until = new Date(data.expires_at).getTime();
  } catch {
    // counts as no row
  }
  // No answer (no internet): keep what we knew, never turn it into "no Plus".
  if (!answered && mine.userId === userId && mine.serverKnown) return;
  if (mine.userId === userId) {
    setMine({ serverUntil: until, serverKnown: mine.serverKnown || answered });
    lockWhenItRunsOut(until);
  }
  remember(userId, until !== null && until > Date.now());
}

// Plus that runs out while the app stays open: at that moment every screen checks again (and locks).
let runsOutTimer: ReturnType<typeof setTimeout> | null = null;
function lockWhenItRunsOut(until: number | null) {
  if (runsOutTimer) clearTimeout(runsOutTimer);
  runsOutTimer = null;
  if (until === null || until <= Date.now()) return;
  // (A timer can wait at most about 24 days; a longer wait is simply checked again at the next app start.)
  const wait = Math.min(until - Date.now() + 1000, 2_000_000_000);
  runsOutTimer = setTimeout(() => setMine({}), wait);
}

// Right after buying (or restoring), the App Store knows at once, but the server only hears it from RevenueCat a
// few seconds later. So we ask the server again after about 2, 5 and 10 seconds. That way the server features
// (who viewed your profile, Peek-a-Save, …) switch on without closing the app.
const SERVER_CHECKS_MS = [2_000, 5_000, 10_000];
let serverChecks: ReturnType<typeof setTimeout>[] = [];

function checkServerSoon(userId: string) {
  serverChecks.forEach((check) => clearTimeout(check));
  serverChecks = SERVER_CHECKS_MS.map((ms) =>
    setTimeout(() => {
      if (mine.userId === userId && !serverHasPlus(mine)) loadMyServerPlus(userId);
    }, ms),
  );
}

// ---------------------------------------------------------------------------
// Which RevenueCat account the phone is using. It must always be the Peekaboo account that is logged in
// (the Supabase user id), so a purchase is credited to the right person and the webhook knows who paid.
// ---------------------------------------------------------------------------

// The Peekaboo account RevenueCat is known to be using right now (null = not sure, or nobody).
// Only set once configure/logIn has really worked, so a failed switch is tried again next time.
let configuredFor: string | null = null;
// True once this copy of the app's code has set RevenueCat up. It starts as false again after an app update
// reloads the app, even though RevenueCat itself may still be set up from before (see switchStoreAccount).
let configured = false;
let listening = false;

// Account changes, buying and restoring wait in one line, so they never mix (for example, a purchase can't
// start halfway through switching to another account).
let line: Promise<unknown> = Promise.resolve();
function inLine<T>(job: () => Promise<T>): Promise<T> {
  const run = line.then(job);
  line = run.catch(() => {});
  return run;
}

// Uses the App Store's answer only when it's about the person who is logged in. When it says Plus has just
// switched on (bought, a parent said yes, renewed) and the server doesn't know yet, ask the server again soon.
function showStoreInfo(info: CustomerInfo) {
  const userId = configuredFor;
  if (userId === null || userId !== mine.userId) return;
  const store = storeHasPlus(info);
  const switchedOn = store && !mine.store;
  setMine({ store, storeKnown: true });
  if (switchedOn && !serverHasPlus(mine)) checkServerSoon(userId);
}

// Makes RevenueCat use this Peekaboo account (sets it up the first time, logs in again after a switch).
// Throws if that didn't work. Call it only inside inLine().
async function switchStoreAccount(userId: string): Promise<void> {
  if (!Purchases) return;
  if (!configured) {
    // Set it up once every time the app's code starts, also after an app update reloads the app. RevenueCat may
    // still be set up from before the reload, but its line back to the old code is gone, so it would never tell
    // the new code about changes (bought, renewed, ran out…). Setting it up again fixes that: RevenueCat only
    // writes a warning and uses the new set-up. It also puts RevenueCat straight onto this account.
    Purchases.configure({ apiKey: REVENUECAT_IOS_KEY, appUserID: userId });
    configured = true;
    configuredFor = userId;
    return;
  }
  if ((await Purchases.getAppUserID()) !== userId) {
    // Someone else was using RevenueCat on this phone (another account, or nobody after a logout).
    configuredFor = null;
    const { customerInfo } = await Purchases.logIn(userId);
    configuredFor = userId;
    showStoreInfo(customerInfo);
    return;
  }
  configuredFor = userId;
}

// Call once you're logged in (src/app/(app)/_layout.tsx does). Sets up payments for this account and checks
// whether you have Plus. Never throws.
export async function configurePurchases(userId: string): Promise<void> {
  if (mine.userId !== userId) setMine({ ...NOBODY, userId });
  loadMyServerPlus(userId);
  if (!Purchases) return;
  const store = Purchases;
  try {
    await inLine(async () => {
      await switchStoreAccount(userId);
      if (!listening) {
        // RevenueCat sends new info whenever something changes (bought, renewed, ran out…).
        store.addCustomerInfoUpdateListener(showStoreInfo);
        listening = true;
      }
      showStoreInfo(await store.getCustomerInfo());
    });
  } catch (error) {
    console.warn('Could not set up Peekaboo+ payments', error);
  }
}

// When someone logs out, RevenueCat stops using their account on this phone. Never throws.
export function logOutPurchases(userId: string): Promise<void> {
  if (mine.userId === userId) setMine(NOBODY);
  serverChecks.forEach((check) => clearTimeout(check));
  serverChecks = [];
  const store = Purchases;
  if (!store) return Promise.resolve();
  return inLine(async () => {
    configuredFor = null;
    try {
      // RevenueCat can't log out when it isn't using an account. And when this copy of the app never set it up,
      // there's nothing to do: the next person to log in sets it up again with their own account.
      if (!configured || (await store.isAnonymous())) return;
      await store.logOut();
    } catch (error) {
      console.warn('Could not log out of Peekaboo+ payments', error);
    }
  });
}

// src/lib/auth.tsx runs this after every logout on this phone.
runAfterSignOut((userId) => {
  logOutPurchases(userId);
});

// ---------------------------------------------------------------------------
// Who has Plus.
// ---------------------------------------------------------------------------

// Whether someone has Plus, using only what's known right away (testers, and your own Plus once it's loaded).
export function hasPlus(userId: string | null | undefined): boolean {
  if (!userId) return false;
  if (TESTERS.has(userId)) return true;
  if (userId === mine.userId) return mine.store || serverHasPlus(mine);
  return rememberedPlus(userId);
}

// True only when we're SURE the person using the app doesn't have Peekaboo+: the server answered "no" and (on an
// iPhone that can buy) the App Store answered "no" too. "Not sure yet" or "no internet" is never "surely off", so
// nobody loses their theme or icon because of a slow connection. (lib/plusLapse.ts uses this.)
export function plusSurelyOff(): boolean {
  const userId = mine.userId;
  if (!userId || TESTERS.has(userId)) return false;
  if (!mine.serverKnown || serverHasPlus(mine)) return false;
  if (Purchases) return mine.storeKnown && !mine.store;
  return true;
}

// Call `listener` whenever your own Plus changes. Returns the way to stop.
export const watchMyPlus = watchMine;

// True when the person using the app has Peekaboo+.
export function usePlus(): boolean {
  // 'use no memo': the React Compiler would otherwise remember the answer per account and never ask again, because
  // it can't see that the answer depends on a shared value that changes (screens already open kept the old answer
  // until the app restarted). tests/unit/compiler-hooks.test.mjs checks this.
  'use no memo';
  const { userId } = useMe();
  // Re-draws when your Plus changes (the snapshot is the little "mine" object, replaced on every change).
  useSyncExternalStore(watchMine, () => mine);
  return hasPlus(userId);
}

// 'yes' = you have Peekaboo+, 'no' = we're sure you don't, 'checking' = not sure yet.
export type PlusAnswer = 'yes' | 'no' | 'checking';

// Like usePlus(), but also says "not sure yet" (just after the app starts, or no internet), so a Plus
// filter isn't refused to someone whose Plus simply hasn't loaded yet.
export function usePlusAnswer(): PlusAnswer {
  // 'use no memo': same reason as usePlus() above (the answer changes without React seeing it).
  'use no memo';
  const { userId } = useMe();
  useSyncExternalStore(watchMine, () => mine);
  if (hasPlus(userId)) return 'yes';
  return plusSurelyOff() ? 'no' : 'checking';
}

// True when the App Store says you're paying for Peekaboo+ right now (so Apple keeps billing you until you
// cancel – Delete account warns about that).
export function useStorePlus(): boolean {
  const { userId } = useMe();
  const now = useSyncExternalStore(watchMine, () => mine);
  return now.userId === userId && now.store;
}

// True when the server already knows you have Peekaboo+ (the server features check this). Right after
// buying it can still be false for a few seconds.
export function useServerPlus(): boolean {
  const { userId } = useMe();
  const now = useSyncExternalStore(watchMine, () => mine);
  return now.userId === userId && serverHasPlus(now);
}

// Asks the server again whether you have Peekaboo+. The screens whose Plus parts the server decides (who
// viewed your profile, Peek-a-Save, …) call this when you pull down to refresh, or when they open while the
// App Store already says Plus but the server doesn't yet. Several screens asking at once share one question.
// Never throws.
let serverRead: { userId: string; done: Promise<void> } | null = null;
export function refreshServerPlus(): Promise<void> {
  const userId = mine.userId;
  if (!userId) return Promise.resolve();
  if (serverRead?.userId === userId) return serverRead.done;
  const done = loadMyServerPlus(userId).finally(() => {
    if (serverRead?.done === done) serverRead = null;
  });
  serverRead = { userId, done };
  return done;
}

// ---------------------------------------------------------------------------
// Buying, restoring and the price.
// ---------------------------------------------------------------------------

// The monthly package from the "default" offering in RevenueCat. Only the monthly one, so "/month" on the
// Plus screen is always true. Null when there isn't one.
async function monthlyPackage(): Promise<PurchasesPackage | null> {
  if (!Purchases) return null;
  const offerings = await Purchases.getOfferings();
  const offering = offerings.all[OFFERING] ?? offerings.current;
  return offering?.monthly ?? null;
}

// The three ways to pay for Peekaboo+ (30 Dec 2026, the owner: "create a yearly and then create a weekly").
// Each is one package of the same "default" offering in RevenueCat: Weekly, Monthly and Annual.
export type PlusPlan = 'weekly' | 'monthly' | 'yearly';
export type PlusPlanPrice = { plan: PlusPlan; price: string };

async function planPackage(plan: PlusPlan): Promise<PurchasesPackage | null> {
  if (plan === 'monthly') return monthlyPackage();
  if (!Purchases) return null;
  const offerings = await Purchases.getOfferings();
  const offering = offerings.all[OFFERING] ?? offerings.current;
  return (plan === 'weekly' ? offering?.weekly : offering?.annual) ?? null;
}

// The plans the App Store sells here, shortest first, each with its price in the person's own money.
// Empty when nothing can be bought here. A plan Apple hasn't got yet is simply left out, so the screen
// shows only the monthly one until the others exist.
export async function getPlusPlans(): Promise<PlusPlanPrice[]> {
  try {
    await line;
    const plans: PlusPlanPrice[] = [];
    for (const plan of ['weekly', 'monthly', 'yearly'] as const) {
      const price = (await planPackage(plan))?.product.priceString;
      if (price) plans.push({ plan, price });
    }
    return plans;
  } catch (error) {
    console.warn('Could not load the Peekaboo+ plans', error);
    return [];
  }
}

// The price in the person's own money, e.g. "$6.99" or "CA$9.99". Null when it can't be bought here
// (the Plus screen then shows "Couldn't load the price · Retry").
export async function getPlusPrice(): Promise<string | null> {
  try {
    // Wait for payments to be set up first (it starts when you log in).
    await line;
    return (await monthlyPackage())?.product.priceString ?? null;
  } catch (error) {
    console.warn('Could not load the Peekaboo+ price', error);
    return null;
  }
}

// Errors with messages we write ourselves (they're already in plain words). Marked with `plain`, so they're
// shown as they are.
function plainError(message: string): Error {
  return Object.assign(new Error(message), { plain: true });
}
const isPlainError = (error: unknown): error is Error => (error as { plain?: unknown } | null)?.plain === true;

const NOT_FOR_SALE = "Peekaboo+ isn't for sale right now. Please try again later.";
const STORE_TROUBLE = "The App Store couldn't complete this. Try again in a minute.";
// Shown when a parent has to say yes first (Ask to Buy).
export const WAITING_FOR_PARENT = "Waiting for a parent to approve. You'll get Peekaboo+ as soon as it's approved.";

// RevenueCat's error number ("1", "20", …), or null when it isn't a RevenueCat error.
function storeErrorCode(error: unknown): string | null {
  const code = (error as { code?: unknown } | null)?.code;
  return code !== undefined && code !== null && /^\d+$/.test(String(code)) ? String(code) : null;
}

// Turns an App Store / RevenueCat problem into plain words.
function storeErrorText(error: unknown): string {
  if (isPlainError(error)) return error.message;
  const code = storeErrorCode(error);
  if (!Purchases || code === null) return STORE_TROUBLE;
  const CODE = Purchases.PURCHASES_ERROR_CODE;
  switch (code) {
    case CODE.PRODUCT_ALREADY_PURCHASED_ERROR:
      return 'You already have Peekaboo+ – tap Restore purchases.';
    case CODE.RECEIPT_ALREADY_IN_USE_ERROR:
    case CODE.RECEIPT_IN_USE_BY_OTHER_SUBSCRIBER_ERROR:
    case CODE.PURCHASE_BELONGS_TO_OTHER_USER:
      return "This Apple Account's Peekaboo+ is on another Peekaboo account.";
    case CODE.PURCHASE_NOT_ALLOWED_ERROR:
      return 'Purchases are turned off on this iPhone (Screen Time).';
    case CODE.NETWORK_ERROR:
    case CODE.OFFLINE_CONNECTION_ERROR:
      return 'No internet – try again.';
    case CODE.PAYMENT_PENDING_ERROR:
      return WAITING_FOR_PARENT;
    case CODE.OPERATION_ALREADY_IN_PROGRESS_ERROR:
      return 'The App Store is still busy with your last tap. Wait a moment, then try again.';
    // Store problems, set-up problems and anything else.
    default:
      return STORE_TROUBLE;
  }
}

// What happened when you tapped Subscribe:
// - 'bought': paid, and Peekaboo+ is switched on;
// - 'cancelled': you closed Apple's sheet (nothing to say);
// - 'pending': waiting for a parent to say yes (Ask to Buy) – Plus switches on by itself once they do;
// - 'not-active': Apple took it, but Peekaboo+ didn't switch on (yet).
// Any other problem throws an error with a plain message.
export type BuyResult = 'bought' | 'cancelled' | 'pending' | 'not-active';

// Opens Apple's "Subscribe" sheet for the picked plan (the monthly one when none is named).
export async function buyPlus(plan: PlusPlan = 'monthly'): Promise<BuyResult> {
  const store = Purchases;
  if (!store) throw plainError('Peekaboo+ is coming soon.');
  const userId = mine.userId;
  if (!userId) throw plainError('Log in first to get Peekaboo+.');
  const CODE = store.PURCHASES_ERROR_CODE;
  let result: BuyResult;
  try {
    result = await inLine(async () => {
      // Make sure the purchase goes to the account that is logged in.
      await switchStoreAccount(userId);
      const pack = await planPackage(plan);
      if (!pack) throw plainError(NOT_FOR_SALE);
      const { customerInfo } = await store.purchasePackage(pack);
      showStoreInfo(customerInfo);
      return storeHasPlus(customerInfo) ? 'bought' : 'not-active';
    });
  } catch (error) {
    const code = storeErrorCode(error);
    if (code === CODE.PURCHASE_CANCELLED_ERROR) return 'cancelled';
    if (code === CODE.PAYMENT_PENDING_ERROR) return 'pending';
    if (!isPlainError(error)) console.warn('Peekaboo+ purchase failed', error);
    throw plainError(storeErrorText(error));
  }
  if (mine.userId === userId) {
    loadMyServerPlus(userId);
    checkServerSoon(userId);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Gold coin packs 🪙 (lib/coins.ts uses these). A pack is a one-off App Store purchase, bought through the same
// RevenueCat set-up as Peekaboo+ so it always goes to the Peekaboo account that is logged in. The coins themselves
// are added by the server once the App Store has confirmed the payment (the RevenueCat webhook) – buying here
// never changes a balance on the phone.
// ---------------------------------------------------------------------------

// True when coin packs can be bought on this phone (iPhone with the payments part, like Peekaboo+).
export const CAN_BUY_COINS = Purchases !== null;

type StoreProduct = import('react-native-purchases').PurchasesStoreProduct;

// The App Store's own products for these ids. Only call inside inLine().
async function coinProducts(productIds: readonly string[]): Promise<StoreProduct[]> {
  if (!Purchases || productIds.length === 0) return [];
  return Purchases.getProducts([...productIds], Purchases.PRODUCT_CATEGORY.NON_SUBSCRIPTION);
}

// The price of each pack in the person's own money ("$0.99", "CA$1.29"), by product id. A pack the App Store
// doesn't know (not set up yet, or not approved) is simply missing. Never throws.
export async function getCoinPackPrices(productIds: readonly string[]): Promise<Map<string, string>> {
  const prices = new Map<string, string>();
  try {
    await line;
    for (const product of await coinProducts(productIds)) prices.set(product.identifier, product.priceString);
  } catch (error) {
    console.warn('Could not load the coin pack prices', error);
  }
  return prices;
}

// What happened when you tapped a pack: 'bought' (paid – the coins arrive in a moment), 'cancelled' (you closed
// Apple's sheet) or 'pending' (waiting for a parent to say yes – the coins arrive by themselves once they do).
// Any other problem throws an error with a plain message.
export type BuyCoinsResult = 'bought' | 'cancelled' | 'pending';

export const COINS_WAITING_FOR_PARENT = "Waiting for a parent to approve. Your coins arrive as soon as it's approved.";
const COINS_NOT_FOR_SALE = "This coin pack isn't for sale right now. Please try again later.";

// Opens Apple's "Buy" sheet for one coin pack.
export async function buyCoinPack(productId: string): Promise<BuyCoinsResult> {
  const store = Purchases;
  if (!store) throw plainError('Coins are coming soon.');
  const userId = mine.userId;
  if (!userId) throw plainError('Log in first to buy coins.');
  const CODE = store.PURCHASES_ERROR_CODE;
  try {
    await inLine(async () => {
      // Make sure the purchase goes to the account that is logged in (the server gives the coins to that one).
      await switchStoreAccount(userId);
      const [product] = await coinProducts([productId]);
      if (!product) throw plainError(COINS_NOT_FOR_SALE);
      await store.purchaseStoreProduct(product);
    });
    return 'bought';
  } catch (error) {
    const code = storeErrorCode(error);
    if (code === CODE.PURCHASE_CANCELLED_ERROR) return 'cancelled';
    if (code === CODE.PAYMENT_PENDING_ERROR) return 'pending';
    if (!isPlainError(error)) console.warn('Coin pack purchase failed', error);
    if (code === CODE.PRODUCT_ALREADY_PURCHASED_ERROR) throw plainError(STORE_TROUBLE);
    const text = storeErrorText(error);
    throw plainError(text === WAITING_FOR_PARENT ? COINS_WAITING_FOR_PARENT : text.replace(/Peekaboo\+/g, 'coins'));
  }
}

// What "Restore purchases" found: 'restored' (you have Plus now), 'not-found', or 'cancelled' (you closed
// Apple's sign-in).
export type RestoreResult = 'restored' | 'not-found' | 'cancelled';

// "Restore purchases": asks the App Store again for anything you already paid for (new phone, reinstall).
// Any problem throws an error with a plain message.
export async function restorePurchases(): Promise<RestoreResult> {
  const userId = mine.userId;
  if (!userId) return 'not-found';
  const server = loadMyServerPlus(userId);
  const store = Purchases;
  if (store) {
    try {
      await inLine(async () => {
        await switchStoreAccount(userId);
        showStoreInfo(await store.restorePurchases());
      });
    } catch (error) {
      await server;
      if (storeErrorCode(error) === store.PURCHASES_ERROR_CODE.PURCHASE_CANCELLED_ERROR) return 'cancelled';
      console.warn('Could not restore Peekaboo+', error);
      throw plainError(storeErrorText(error));
    }
  }
  await server;
  if (mine.userId === userId && mine.store && !serverHasPlus(mine)) checkServerSoon(userId);
  return hasPlus(userId) ? 'restored' : 'not-found';
}

// Where people cancel or change their subscription (Apple's own page).
export const MANAGE_SUBSCRIPTION_URL = 'https://apps.apple.com/account/subscriptions';

// "Manage subscription": on an iPhone that can buy Peekaboo+, this opens Apple's own subscriptions sheet right
// inside the app (it also works for test purchases, which Apple's web page doesn't show). Everywhere else, or if
// the sheet can't open, it opens Apple's subscriptions page instead. Never throws.
export async function openManageSubscription(): Promise<void> {
  const store = Purchases;
  if (store) {
    try {
      await store.showManageSubscriptions();
      return;
    } catch (error) {
      console.warn("Could not open Apple's subscriptions sheet", error);
    }
  }
  await Linking.openURL(MANAGE_SUBSCRIPTION_URL).catch(() => {});
}

// ---------------------------------------------------------------------------
// Other people's ⭐ badge: read from public.plus_members, kept for a few minutes. Lots of rows asking at
// once (a list of people) are put together into one question to the server.
// ---------------------------------------------------------------------------

const CACHE_MINUTES = 10;
// `until`: the moment their Plus runs out (ms). The ⭐ goes away at that moment, on every screen, without waiting
// for the next question to the server.
const cache = new Map<string, { plus: boolean; at: number; until: number | null }>();
const cacheWatchers = new Map<string, Set<() => void>>();
let waiting = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;
// One timer per person whose Plus ends soon, to take their ⭐ away right then.
const endTimers = new Map<string, ReturnType<typeof setTimeout>>();
// The longest wait a timer is set for (longer waits are simply asked again – the answer is only kept 10 minutes).
const SOON_MS = 60 * 60 * 1000;

function tellWatchers(userId: string) {
  cacheWatchers.get(userId)?.forEach((watcher) => watcher());
}

function remember(userId: string, plus: boolean, until: number | null = null) {
  cache.set(userId, { plus, at: Date.now(), until });
  const old = endTimers.get(userId);
  if (old) clearTimeout(old);
  endTimers.delete(userId);
  const left = plus && until !== null ? until - Date.now() : null;
  if (left !== null && left > 0 && left <= SOON_MS) {
    endTimers.set(
      userId,
      setTimeout(() => {
        endTimers.delete(userId);
        tellWatchers(userId);
      }, left + 50),
    );
  }
  tellWatchers(userId);
}

// Does what we remember say this person has Plus right now? (Not once it has run out.)
function rememberedPlus(userId: string): boolean {
  const known = cache.get(userId);
  if (!known?.plus) return false;
  return known.until === null || known.until > Date.now();
}

async function askServer(ids: string[]) {
  const found = new Map<string, number | null>();
  try {
    const { data, error } = await supabase
      .from('plus_members')
      .select('user_id, expires_at')
      .in('user_id', ids)
      .gt('expires_at', new Date().toISOString());
    if (!error) {
      (data ?? []).forEach((row: { user_id: string; expires_at?: string | null }) => {
        const until = typeof row.expires_at === 'string' ? Date.parse(row.expires_at) : NaN;
        found.set(row.user_id, Number.isFinite(until) ? until : null);
      });
    }
  } catch {
    // counts as "no Plus"
  }
  ids.forEach((id) => remember(id, found.has(id), found.get(id) ?? null));
}

// Is what we know about this person fresh enough (asked in the last 10 minutes)?
function fresh(userId: string): boolean {
  const known = cache.get(userId);
  return !!known && Date.now() - known.at < CACHE_MINUTES * 60_000;
}

// Marks these people as being looked up (so they aren't asked twice) and asks the server about all of them at once.
function askAbout(ids: string[]) {
  ids.forEach((id) => {
    const known = cache.get(id);
    cache.set(id, { plus: known?.plus ?? false, at: Date.now(), until: known?.until ?? null });
  });
  askServer(ids);
}

function lookUp(userId: string) {
  if (fresh(userId)) return;
  waiting.add(userId);
  if (timer) return;
  timer = setTimeout(() => {
    const ids = [...waiting];
    waiting = new Set();
    timer = null;
    // (A screen that handed its whole list over in the meantime has already asked about them.)
    if (ids.length > 0) askAbout(ids);
  }, 50);
}

// For a screen that just loaded a list of people (a feed, comments, a chat list, friends, the map): asks about all of
// them in ONE question to the server, straight away – so the ⭐ next to each name doesn't cost a question per name.
// People already known (asked in the last 10 minutes), you yourself and empty ids are left out; nothing is asked when
// nobody is left.
export function primePlus(userIds: readonly (string | null | undefined)[]): void {
  const ids = [...new Set(userIds)].filter(
    (id): id is string => typeof id === 'string' && id !== '' && id !== mine.userId && !TESTERS.has(id) && !fresh(id),
  );
  if (ids.length === 0) return;
  ids.forEach((id) => waiting.delete(id));
  askAbout(ids);
}

// For a screen: "these are the people on me right now". Whenever the list changes, everyone new on it is looked up
// in one question (see primePlus). Give it the ids the screen already has from its own data – nothing extra is loaded
// per name.
export function usePlusFor(userIds: readonly (string | null | undefined)[]): void {
  const key = [...new Set(userIds.filter((id): id is string => typeof id === 'string' && id !== ''))].sort().join(',');
  useEffect(() => {
    if (key) primePlus(key.split(','));
  }, [key]);
}

// True when this person has Peekaboo+ (for the ⭐ badge next to their name).
export function usePersonPlus(userId: string | null | undefined): boolean {
  // 'use no memo': the React Compiler would otherwise remember the answer per person and never ask again, because
  // it can't see that the answer depends on a shared value that changes (screens already open kept the old answer
  // until the app restarted). tests/unit/compiler-hooks.test.mjs checks this.
  'use no memo';
  const me = usePlus();
  const { userId: myId } = useMe();
  const [, redraw] = useState(0);
  const isMe = !!userId && userId === myId;

  useEffect(() => {
    if (!userId || isMe || TESTERS.has(userId)) return;
    const watcher = () => redraw((n) => n + 1);
    let set = cacheWatchers.get(userId);
    if (!set) cacheWatchers.set(userId, (set = new Set()));
    set.add(watcher);
    lookUp(userId);
    return () => {
      set.delete(watcher);
    };
  }, [userId, isMe]);

  if (isMe) return me;
  return hasPlus(userId);
}
