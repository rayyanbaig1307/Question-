// The daily drop alert ("You have 2 minutes to show what you're doing") is set by the phone itself, 7 days ahead
// (src/lib/notifications.ts scheduleDropNotifications). The owner, 5 Dec 2026: "some days I'm getting notifications…
// and some days I'm not getting any." It used to delete every waiting alert and set them all again each time the app
// opened; on an iPhone a delete can land late and take away the alert that was just set again. Now it never deletes
// an alert that is still wanted.
import { describe, expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

const DAY = 24 * 60 * 60 * 1000;

// A pretend phone that keeps a list of waiting alerts, like the real one.
function phone({ status = 'granted', failDay = null } = {}) {
  const waiting = new Map();
  const calls = { set: [], cancelled: [] };
  const Notifications = {
    AndroidImportance: { HIGH: 4 },
    SchedulableTriggerInputTypes: { DATE: 'date' },
    setNotificationHandler() {},
    setNotificationChannelAsync: async () => {},
    getPermissionsAsync: async () => ({ status, canAskAgain: status !== 'denied' }),
    requestPermissionsAsync: async () => ({ status }),
    getAllScheduledNotificationsAsync: async () => [...waiting.values()].map((n) => ({ identifier: n.identifier, content: { data: n.content.data } })),
    cancelScheduledNotificationAsync: async (id) => { calls.cancelled.push(id); waiting.delete(id); },
    scheduleNotificationAsync: async (request) => {
      if (failDay && request.identifier.endsWith(failDay)) throw new Error('could not set');
      calls.set.push(request.identifier);
      waiting.set(request.identifier, request);
    },
  };
  const lib = loadLibrary('notifications', {
    mocks: {
      expo: { requireOptionalNativeModule: (name) => (name === 'ExpoNotificationScheduler' ? {} : null) },
      'expo-notifications': Notifications,
      'expo-router': { router: {}, useFocusEffect() {} },
      react: { useCallback: (fn) => fn, useEffect() {}, useState() {} },
      'react-native': { AppState: { addEventListener: () => ({ remove() {} }) }, Platform: { OS: 'ios' } },
      './liveAccess': { isLiveNow: () => false, liveMaybeAvailable: () => false, liveNowRole: () => null },
      './liveExit': { openUnlessLive: (run) => run() },
    },
  });
  const reset = () => { calls.set = []; calls.cancelled = []; };
  return { lib, waiting, calls, reset };
}

describe('which alerts the phone should have', () => {
  it('one for each of the next 7 days whose drop is still to come, at that day\'s drop time, between 10:00 and 22:00', () => {
    const { lib } = phone();
    const now = Date.now();
    const wanted = lib.wantedDropAlerts(now);
    expect(wanted.length === 6 || wanted.length === 7).toBe(true);
    expect(new Set(wanted.map((alert) => alert.id)).size).toBe(wanted.length);
    for (const alert of wanted) {
      expect(alert.id).toBe(`peekaboo-drop-${alert.day}`);
      expect(alert.at.getTime()).toBeGreaterThan(now);
      expect(alert.at.getTime()).toBeLessThan(now + 7 * DAY);
      expect(alert.at.getHours()).toBeGreaterThanOrEqual(10);
      expect(alert.at.getHours()).toBeLessThan(22);
    }
    // Tomorrow is always there, and each day only once.
    const days = wanted.map((alert) => alert.day);
    expect([...days].sort()).toEqual(days);
  });
});

describe('setting the alerts never takes away one that is still wanted', () => {
  it('the first time: every day is set, each with its words, its day and its time – and nothing is deleted', async () => {
    const { lib, waiting, calls } = phone();
    const wanted = lib.wantedDropAlerts(Date.now());
    await lib.scheduleDropNotifications(true);
    expect(calls.set).toEqual(wanted.map((alert) => alert.id));
    expect(calls.cancelled).toEqual([]);
    const first = waiting.get(wanted[0].id);
    expect(first.content.title).toBe('Peekaboo! 👀');
    expect(first.content.body).toBe("You have 2 minutes to show what you're doing.");
    expect(first.content.data).toEqual({ type: 'drop', day: wanted[0].day, at: wanted[0].at.getTime() });
    expect(first.trigger).toMatchObject({ type: 'date', channelId: 'drops' });
    expect(first.trigger.date.getTime()).toBe(wanted[0].at.getTime());
  });

  it('opening the app again changes nothing: no alert is deleted and none is set again', async () => {
    const { lib, waiting, calls, reset } = phone();
    await lib.scheduleDropNotifications(true);
    const before = [...waiting.keys()];
    reset();
    for (let opens = 0; opens < 5; opens++) await lib.scheduleDropNotifications(true);
    expect(calls).toEqual({ set: [], cancelled: [] });
    expect([...waiting.keys()]).toEqual(before);
  });

  it('a day whose alert has gone missing gets it back – only that day is touched', async () => {
    const { lib, waiting, calls, reset } = phone();
    await lib.scheduleDropNotifications(true);
    const [first, second] = [...waiting.keys()];
    waiting.delete(first);
    reset();
    await lib.scheduleDropNotifications(true);
    expect(calls).toEqual({ set: [first], cancelled: [] });
    expect(waiting.has(first) && waiting.has(second)).toBe(true);
  });

  it('alerts set by an older app version (no time saved with them) are set again once – replaced, never deleted first', async () => {
    const { lib, waiting, calls, reset } = phone();
    const wanted = lib.wantedDropAlerts(Date.now());
    for (const alert of wanted) waiting.set(alert.id, { identifier: alert.id, content: { data: { type: 'drop', day: alert.day } } });
    await lib.scheduleDropNotifications(true);
    expect(calls.cancelled).toEqual([]);
    expect(calls.set).toEqual(wanted.map((alert) => alert.id));
    reset();
    await lib.scheduleDropNotifications(true);
    expect(calls).toEqual({ set: [], cancelled: [] });
  });

  it('an alert waiting for the wrong time is put right, without deleting it first', async () => {
    const { lib, waiting, calls, reset } = phone();
    await lib.scheduleDropNotifications(true);
    const [first] = [...waiting.keys()];
    waiting.get(first).content.data.at -= 60_000;
    reset();
    await lib.scheduleDropNotifications(true);
    expect(calls).toEqual({ set: [first], cancelled: [] });
  });

  it('only leftovers for other days are deleted – never a day that is wanted, and never another app\'s kind of alert', async () => {
    const { lib, waiting, calls } = phone();
    waiting.set('peekaboo-drop-2020-01-01', { identifier: 'peekaboo-drop-2020-01-01', content: { data: { type: 'drop' } } });
    waiting.set('something-else', { identifier: 'something-else', content: { data: {} } });
    const wanted = new Set(lib.wantedDropAlerts(Date.now()).map((alert) => alert.id));
    await lib.scheduleDropNotifications(true);
    expect(calls.cancelled).toEqual(['peekaboo-drop-2020-01-01']);
    expect(calls.cancelled.some((id) => wanted.has(id))).toBe(false);
    expect(waiting.has('something-else')).toBe(true);
    expect(waiting.size).toBe(wanted.size + 1);
  });

  it('one day that can\'t be set doesn\'t stop the other days', async () => {
    const probe = phone();
    const wanted = probe.lib.wantedDropAlerts(Date.now());
    const { lib, calls } = phone({ failDay: wanted[1].day });
    await lib.scheduleDropNotifications(true);
    expect(calls.set).toEqual(wanted.filter((_, index) => index !== 1).map((alert) => alert.id));
  });

  it('drop alerts switched off in Settings: every waiting one is taken away, and none is set', async () => {
    const { lib, waiting, calls, reset } = phone();
    await lib.scheduleDropNotifications(true);
    const all = [...waiting.keys()];
    reset();
    await lib.scheduleDropNotifications(false);
    expect(calls.set).toEqual([]);
    expect([...calls.cancelled].sort()).toEqual([...all].sort());
    expect(waiting.size).toBe(0);
    // Switched back on: they are all there again.
    await lib.scheduleDropNotifications(true);
    expect(waiting.size).toBe(all.length);
  });

  it('notifications not allowed on the phone: nothing is set and nothing is deleted', async () => {
    const { lib, calls } = phone({ status: 'denied' });
    await lib.scheduleDropNotifications(true);
    expect(calls).toEqual({ set: [], cancelled: [] });
  });
});
