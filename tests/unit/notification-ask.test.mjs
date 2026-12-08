// 🔔 Asking for notifications at a good moment (the owner, 2 Dec 2026): never on the first launch, only after you
// sent something, with our own question first – and the push address is saved whenever they're allowed.
// src/lib/notifications.ts, src/lib/notificationAsk.ts, src/lib/moments.ts.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-02T12:00:00Z');

// A pretend phone: `status` is what it says about notifications, `answer` what the person taps on its popup.
function phone({ status = 'undetermined', canAskAgain = true, answer = 'granted', os = 'ios', expoGo = false } = {}) {
  const calls = { asked: 0, tokens: 0, rpc: [], scheduled: [], channels: [], handler: 0 };
  const state = { status, canAskAgain };
  const Notifications = {
    AndroidImportance: { HIGH: 4 },
    SchedulableTriggerInputTypes: { DATE: 'date' },
    setNotificationHandler: () => { calls.handler++; },
    setNotificationChannelAsync: async (name) => { calls.channels.push(name); },
    getPermissionsAsync: async () => ({ status: state.status, canAskAgain: state.canAskAgain }),
    requestPermissionsAsync: async () => { calls.asked++; state.status = answer; state.canAskAgain = false; return { status: answer }; },
    getExpoPushTokenAsync: async () => { calls.tokens++; return { data: 'ExponentPushToken[qa]' }; },
    getAllScheduledNotificationsAsync: async () => [],
    cancelScheduledNotificationAsync: async () => {},
    scheduleNotificationAsync: async (what) => { calls.scheduled.push(what.identifier); },
    dismissAllNotificationsAsync: async () => {}, setBadgeCountAsync: async () => {},
  };
  const supabase = { rpc: (name, args) => { calls.rpc.push([name, args]); return Promise.resolve({ error: null }); } };
  const mocks = {
    expo: { requireOptionalNativeModule: (name) => (name === 'ExpoNotificationScheduler' ? {} : null) },
    'expo-notifications': Notifications,
    'expo-constants': { __esModule: true, default: { executionEnvironment: expoGo ? 'store-client' : 'standalone', expoConfig: { extra: { eas: { projectId: 'qa' } } } }, ExecutionEnvironment: { StoreClient: 'store-client' } },
    'expo-router': { router: {}, useFocusEffect() {} },
    react: { useCallback: (fn) => fn, useEffect() {} },
    'react-native': { AppState: { addEventListener: () => ({ remove() {} }) }, Platform: { OS: os } },
    './drop': { dropAt: (day) => new Date(Date.now() + DAY), localDay: (date) => date.toISOString().slice(0, 10) },
    './liveAccess': { isLiveNow: () => false, liveMaybeAvailable: () => false, liveNowRole: () => null },
    './liveExit': { openUnlessLive: (run) => run() },
  };
  const lib = loadLibrary('notifications', { supabase, mocks });
  return { lib, calls, state, supabase, mocks };
}

describe('the notifications library never asks by itself', () => {
  it('a phone that was never asked: signing up for pushes and setting drop alerts do nothing – and show no popup', async () => {
    const { lib, calls } = phone();
    expect(await lib.notificationAccess()).toBe('ask');
    await lib.registerForPush();
    await lib.scheduleDropNotifications(true);
    expect(calls.asked).toBe(0);
    expect(calls.tokens).toBe(0);
    expect(calls.rpc).toEqual([]);
    expect(calls.scheduled).toEqual([]);
    expect(lib.pushRegistered()).toBe(false);
    // The banner rules are still set up (so a notification that does arrive later behaves).
    expect(calls.handler).toBe(1);
  });

  it('allowed: the push address is saved to the database every time, with the phone type and time zone', async () => {
    const { lib, calls } = phone({ status: 'granted' });
    expect(await lib.notificationAccess()).toBe('granted');
    await lib.registerForPush();
    expect(calls.asked).toBe(0);
    expect(calls.rpc[0][0]).toBe('register_push_token');
    expect(calls.rpc[0][1]).toMatchObject({ push_token: 'ExponentPushToken[qa]', phone: 'ios' });
    expect(typeof calls.rpc[0][1].utc_offset).toBe('number');
    expect(lib.pushRegistered()).toBe(true);
    // Again on the next app open: saved again (not skipped because it was done before).
    await lib.registerForPush();
    expect(calls.rpc.filter(([name]) => name === 'register_push_token').length).toBe(2);
    // Logging out takes this phone off the list.
    await lib.unregisterPush();
    expect(calls.rpc.at(-1)).toEqual(['unregister_push_token', { push_token: 'ExponentPushToken[qa]' }]);
    expect(lib.pushRegistered()).toBe(false);
  });

  it('said no to the phone\'s popup: it is "blocked" (only the phone\'s Settings can change it), and nothing is asked', async () => {
    const { lib, calls } = phone({ status: 'denied', canAskAgain: false });
    expect(await lib.notificationAccess()).toBe('blocked');
    await lib.registerForPush();
    await lib.scheduleDropNotifications(true, { ask: true });
    expect(calls.asked).toBe(0);
    expect(calls.rpc).toEqual([]);
  });

  it('the phone\'s popup only comes when asked for: askSystemForNotifications, or a switch in Settings', async () => {
    const yes = phone();
    expect(await yes.lib.askSystemForNotifications()).toBe(true);
    expect(yes.calls.asked).toBe(1);
    const no = phone({ answer: 'denied' });
    expect(await no.lib.askSystemForNotifications()).toBe(false);
    expect(await no.lib.notificationAccess()).toBe('blocked');
    // Drop alerts switched ON in Settings ({ ask: true }) may show it; switching them OFF never does.
    const settings = phone();
    await settings.lib.scheduleDropNotifications(false, { ask: true });
    expect(settings.calls.asked).toBe(0);
    await settings.lib.scheduleDropNotifications(true, { ask: true });
    expect(settings.calls.asked).toBe(1);
    expect(settings.calls.scheduled.length).toBeGreaterThan(0);
  });

  it('an app build without notifications: "none", and nothing happens', async () => {
    const lib = loadLibrary('notifications', {
      mocks: {
        expo: { requireOptionalNativeModule: () => null },
        'expo-router': { router: {}, useFocusEffect() {} },
        react: { useCallback: (fn) => fn, useEffect() {} },
        'react-native': { AppState: { addEventListener: () => ({ remove() {} }) }, Platform: { OS: 'ios' } },
        './drop': { dropAt: () => 0, localDay: () => '2026-11-07' },
      },
    });
    expect(await lib.notificationAccess()).toBe('none');
    expect(await lib.askSystemForNotifications()).toBe(false);
    await lib.prepareNotifications();
    await lib.registerForPush();
  });
});

// lib/notificationAsk.ts on top of a pretend lib/notifications.ts.
function asker({ access = 'ask', systemAnswer = true, drops = true, prefsFail = false } = {}) {
  const memory = new Map();
  const calls = { system: 0, registered: 0, scheduled: [], prepared: 0 };
  const state = { access };
  const lib = loadLibrary('notificationAsk', {
    mocks: {
      '@react-native-async-storage/async-storage': {
        getItem: async (key) => memory.get(key) ?? null,
        setItem: async (key, value) => { memory.set(key, value); },
      },
      './notifications': {
        notificationAccess: async () => state.access,
        askSystemForNotifications: async () => { calls.system++; state.access = systemAnswer ? 'granted' : 'blocked'; return systemAnswer; },
        prepareNotifications: async () => { calls.prepared++; },
        registerForPush: async () => { calls.registered++; },
        scheduleDropNotifications: async (on) => { calls.scheduled.push(on); },
      },
      './notificationPrefs': { fetchNotificationPrefs: async () => { if (prefsFail) throw new Error('no signal'); return { drops }; } },
    },
  });
  return { lib, calls, state, memory };
}

describe('when our own question is shown', () => {
  it('never asked on this phone: the question that leads to the phone\'s popup', async () => {
    const { lib } = asker({ access: 'ask' });
    expect(await lib.whatToAsk('me', NOW)).toBe('ask');
  });
  it('already said no to the phone\'s popup: the question that leads to the phone\'s Settings', async () => {
    const { lib } = asker({ access: 'blocked' });
    expect(await lib.whatToAsk('me', NOW)).toBe('settings');
  });
  it('already allowed, or an app build without notifications: nothing', async () => {
    expect(await asker({ access: 'granted' }).lib.whatToAsk('me', NOW)).toBe(null);
    expect(await asker({ access: 'none' }).lib.whatToAsk('me', NOW)).toBe(null);
    expect(await asker().lib.whatToAsk('', NOW)).toBe(null);
  });
  it('it never nags: after an ask it waits 3 days, then 7, then 14, then 30 – per account', async () => {
    const { lib } = asker({ access: 'ask' });
    expect(lib.ASK_GAPS_DAYS).toEqual([3, 7, 14, 30]);
    let now = NOW;
    await lib.noteAsked('me', now);
    expect(await lib.whatToAsk('me', now + 2 * DAY)).toBe(null);
    expect(await lib.whatToAsk('me', now + 3 * DAY)).toBe('ask');
    // Another account on the same phone has its own count.
    expect(await lib.whatToAsk('other', now + DAY)).toBe('ask');
    for (const gap of [7, 14, 30, 30]) {
      now += 40 * DAY;
      await lib.noteAsked('me', now);
      expect(await lib.whatToAsk('me', now + (gap - 1) * DAY)).toBe(null);
      expect(await lib.whatToAsk('me', now + gap * DAY)).toBe('ask');
    }
    // A phone clock that jumped far back doesn't lock the question away.
    expect(lib.mayAskAgain({ times: 1, last: NOW }, NOW - 5 * DAY)).toBe(true);
    expect(lib.mayAskAgain(null, NOW)).toBe(true);
  });
  it('the words fit the moment', () => {
    const { lib } = asker();
    expect(lib.askWords('message', 'ask')).toMatchObject({ title: 'Want to know when they reply? 👀', yes: 'Yes, tell me', no: 'Not now' });
    expect(lib.askWords('dare', 'ask').title).toBe('Want to know when they reply? 👀');
    expect(lib.askWords('friend_request', 'ask').title).toBe('Want to know when they follow you back? 👀');
    expect(lib.askWords('message', 'settings')).toMatchObject({ yes: 'Open Settings', no: 'Not now' });
    expect(lib.askWords('message', 'settings').body).toMatch(/phone's Settings/);
  });
});

describe('what happens after the answer', () => {
  it('"Yes, tell me" and allowed on the phone\'s popup: drop alerts are set and the push address is saved at once', async () => {
    const { lib, calls } = asker({ access: 'ask', systemAnswer: true, drops: true });
    expect(await lib.allowNotifications('me')).toBe(true);
    expect(calls).toMatchObject({ system: 1, registered: 1, scheduled: [true] });
  });
  it('"Yes, tell me" but "Don\'t Allow" on the phone\'s popup: nothing is saved', async () => {
    const { lib, calls } = asker({ access: 'ask', systemAnswer: false });
    expect(await lib.allowNotifications('me')).toBe(false);
    expect(calls).toMatchObject({ system: 1, registered: 0, scheduled: [] });
  });
  it('every app open: allowed → the push address is saved (drop alerts follow your setting); not allowed → nothing, and no popup', async () => {
    const on = asker({ access: 'granted', drops: false });
    expect(await on.lib.startNotifications('me')).toBe(true);
    expect(on.calls).toMatchObject({ system: 0, registered: 1, scheduled: [false], prepared: 1 });
    // The settings couldn't be loaded: drop alerts stay on, and the address is still saved.
    const offline = asker({ access: 'granted', prefsFail: true });
    expect(await offline.lib.startNotifications('me')).toBe(true);
    expect(offline.calls).toMatchObject({ registered: 1, scheduled: [true] });
    for (const access of ['ask', 'blocked', 'none']) {
      const off = asker({ access });
      expect(await off.lib.startNotifications('me')).toBe(false);
      expect(off.calls).toMatchObject({ system: 0, registered: 0, scheduled: [], prepared: 1 });
    }
  });
  it('a switch turned on in Settings: asks the phone if it never was, and says when they are blocked', async () => {
    const fresh = asker({ access: 'ask', systemAnswer: true });
    expect(await fresh.lib.wantNotifications('me')).toBe('granted');
    expect(fresh.calls).toMatchObject({ system: 1, registered: 1 });
    const refused = asker({ access: 'ask', systemAnswer: false });
    expect(await refused.lib.wantNotifications('me')).toBe('blocked');
    expect(refused.calls.registered).toBe(0);
    const blocked = asker({ access: 'blocked' });
    expect(await blocked.lib.wantNotifications('me')).toBe('blocked');
    expect(blocked.calls.system).toBe(0);
    const already = asker({ access: 'granted' });
    expect(await already.lib.wantNotifications('me')).toBe('granted');
    expect(already.calls).toMatchObject({ system: 0, registered: 1 });
    expect(await asker({ access: 'none' }).lib.wantNotifications('me')).toBe('none');
  });
});

describe('meaningful moments', () => {
  it('listeners hear each moment, a broken listener never stops a send, and stopping works', () => {
    const lib = loadLibrary('moments');
    const heard = [];
    const stop = lib.onMoment((moment) => heard.push(moment));
    lib.onMoment(() => { throw new Error('broken'); });
    lib.noteMoment('friend_request');
    lib.noteMoment('dare');
    stop();
    lib.noteMoment('message');
    expect(heard).toEqual(['friend_request', 'dare']);
  });
  it('sending a friend request and sending a dare are moments; nothing in the app asks on the first launch', () => {
    const read = (path) => readFileSync(path, 'utf8');
    expect(read('src/lib/friends.ts')).toMatch(/noteMoment\('friend_request'\);\n  return data === 'accepted'/);
    expect(read('src/lib/chat.ts')).toMatch(/noteMoment\('dare'\);/);
    // moments.ts stays free of imports (friends.ts and chat.ts must not pull the notification code in).
    expect(read('src/lib/moments.ts')).not.toMatch(/^import /m);
    // The phone's popup is only reached through askSystemForNotifications.
    const notifications = read('src/lib/notifications.ts');
    expect(notifications.match(/requestPermissionsAsync/g).length).toBe(1);
    expect(notifications).toMatch(/export async function askSystemForNotifications[\s\S]*?requestPermissionsAsync/);
    const layout = read('src/app/(app)/_layout.tsx');
    expect(layout).not.toMatch(/registerForPush|scheduleDropNotifications|askSystemForNotifications|allowNotifications/);
    expect(layout).toContain('startNotifications(userId)');
    expect(layout).toContain('<NotificationAsk me={userId} />');
  });
});
