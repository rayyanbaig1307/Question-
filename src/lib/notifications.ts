import Constants, { ExecutionEnvironment } from 'expo-constants';
import { requireOptionalNativeModule } from 'expo';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect } from 'react';
import { AppState, Platform } from 'react-native';

import { dropAt, localDay } from './drop';
import { isLiveNow, liveMaybeAvailable, liveNowRole, type LiveRole } from './liveAccess';
import { openUnlessLive } from './liveExit';
import { supabase } from './supabase';

// Notifications are a native part of the app. Expo Go has them, but an app built before they were added
// doesn't – so only load them when they're there (otherwise notifications are simply skipped).
const Notifications: typeof import('expo-notifications') | null = requireOptionalNativeModule('ExpoNotificationScheduler')
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('expo-notifications')
  : null;

// Clears Peekaboo's notifications off the lock screen / notification list, and the red number on the app icon.
// Done whenever you open the app (like Instagram and Snapchat), so old ones never pile up.
export function clearDeliveredNotifications() {
  if (!Notifications) return;
  Notifications.dismissAllNotificationsAsync().catch(() => {});
  Notifications.setBadgeCountAsync(0).catch(() => {});
}

export function useClearNotificationsWhenOpen(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    clearDeliveredNotifications();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') clearDeliveredNotifications();
    });
    return () => subscription.remove();
  }, [enabled]);
}

// ---------------------------------------------------------------------------
// The chat that's on screen right now ("friend:<id>" or "group:<id>"), so its own messages don't also pop up
// as a banner on top of it.
// ---------------------------------------------------------------------------

let openChat: string | null = null;

// Which chat a notification is about, or null (likes, drops, friend requests…).
export function chatOfNotification(data: unknown): string | null {
  const info = (data ?? {}) as { type?: unknown; from?: unknown; group?: unknown };
  if (info.type === 'message' && typeof info.from === 'string') return `friend:${info.from}`;
  // Group chat messages come as 'group_chat' ('group' is a group peek or "added you to a group" – not the chat).
  if (info.type === 'group_chat' && typeof info.group === 'string') return `group:${info.group}`;
  return null;
}

export function isForOpenChat(data: unknown): boolean {
  const chat = chatOfNotification(data);
  return chat !== null && chat === openChat;
}

// For a chat screen: while it's on screen, its own messages don't pop up as notifications.
export function useOpenChat(chat: string | null) {
  useFocusEffect(
    useCallback(() => {
      if (!chat) return;
      openChat = chat;
      return () => {
        if (openChat === chat) openChat = null;
      };
    }, [chat]),
  );
}

// Lives 🔴: while you're hosting or on stage, nothing pops up over the live (no banner, no sound) – the
// notifications still wait for you in the Inbox. A "… is live" notification never pops up while you're in a
// live (hosting, on stage or watching).
export function quietDuringLive(data: unknown, role: LiveRole | null): boolean {
  if (role === 'host' || role === 'cohost') return true;
  return role !== null && (data as { type?: unknown } | null | undefined)?.type === 'live';
}

const DROP_DAYS_AHEAD = 7;
const DROP_ID = 'peekaboo-drop-';

// Show notifications even while Peekaboo is open, and set up Android's notification channels. Asks for nothing.
// Returns false on an app build without notifications.
let setUpDone = false;
async function setUp(): Promise<boolean> {
  if (!Notifications) return false;
  if (setUpDone) return true;
  Notifications.setNotificationHandler({
    // While Peekaboo is open: a quick banner, but it isn't kept in the phone's notification list
    // (you're already in the app, so it would only pile up there).
    // Nothing at all for a message from the chat you're looking at right now (you can already see it).
    // While you're in a live, see quietDuringLive.
    handleNotification: async (notification) => {
      const data = notification.request.content.data;
      const quiet = isForOpenChat(data) || quietDuringLive(data, liveNowRole());
      return {
        shouldShowBanner: !quiet,
        shouldShowList: false,
        shouldPlaySound: !quiet,
        shouldSetBadge: false,
      };
    },
  });
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('drops', {
      name: 'Peekaboo drops',
      importance: Notifications.AndroidImportance.HIGH,
    });
    await Notifications.setNotificationChannelAsync('default', {
      name: 'Messages, friends, likes and comments',
      importance: Notifications.AndroidImportance.HIGH,
    });
  }
  setUpDone = true;
  return true;
}

// Where this phone stands on notifications for Peekaboo:
// - 'granted': allowed.
// - 'ask': never asked yet (the phone's own popup can still be shown).
// - 'blocked': the person said no to the phone's popup – only the phone's Settings can turn them on now.
// - 'none': this app build has no notifications.
export type NotificationAccess = 'granted' | 'ask' | 'blocked' | 'none';

export async function notificationAccess(): Promise<NotificationAccess> {
  if (!Notifications) return 'none';
  try {
    const permission = await Notifications.getPermissionsAsync();
    if (permission.status === 'granted') return 'granted';
    return permission.canAskAgain === false ? 'blocked' : 'ask';
  } catch {
    return 'none';
  }
}

// Shows the PHONE's own "Allow notifications?" popup. It can only ever be shown once (on iPhone), so the app never
// shows it on the first launch any more (the owner, 2 Dec 2026: most people said no there): it comes after our own
// friendly question, and only when the person said yes to that (lib/notificationAsk.ts). True if they allowed it.
export async function askSystemForNotifications(): Promise<boolean> {
  if (!(await setUp()) || !Notifications) return false;
  try {
    return (await Notifications.requestPermissionsAsync()).status === 'granted';
  } catch {
    return false;
  }
}

// Sets notifications up and says whether they're allowed. `ask`: show the phone's popup if it was never shown
// (only when the person just asked for notifications themselves, like a switch in Settings).
async function getReady(ask = false): Promise<boolean> {
  if (!(await setUp())) return false;
  const access = await notificationAccess();
  if (access === 'granted') return true;
  return ask && access === 'ask' ? askSystemForNotifications() : false;
}

// For the app's start: get the banner rules and Android's channels ready, without asking for anything.
export async function prepareNotifications(): Promise<void> {
  await setUp().catch(() => false);
}

// ---------------------------------------------------------------------------
// Push notifications (messages, friend requests, likes, comments) are sent by the database through Expo's
// push service. For that, each phone tells the database its "push address".
// ---------------------------------------------------------------------------
let myPushToken: string | null = null;

// Is this phone signed up for pushes since the app opened? (So coming back from the phone's Settings can sign up.)
export function pushRegistered(): boolean {
  return myPushToken !== null;
}

// Tells the database this phone's push address. Only when notifications are allowed – it never asks. It runs every
// time the app opens and right after someone allows notifications, so the address is always saved.
export async function registerForPush(): Promise<void> {
  if (!(await getReady()) || !Notifications) return;
  try {
    const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
    const { data: token } = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined);
    // Expo Go (the testing app) shows its own logo on notifications, not Peekaboo's. So pushes only go to the
    // real Peekaboo app – and if this Expo Go was signed up for pushes before, it's taken off the list.
    if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient) {
      await supabase.rpc('unregister_push_token', { push_token: token });
      return;
    }
    const phone = Platform.OS === 'ios' ? 'ios' : 'android';
    // The phone's time zone, so the server can send the drop alert at your local drop time if you haven't
    // opened Peekaboo for a while (see supabase/migrations/20261208000000_drop_reminders.sql).
    let { error } = await supabase.rpc('register_push_token', {
      push_token: token,
      phone,
      utc_offset: -new Date().getTimezoneOffset(),
    });
    // A server without the time-zone part yet: sign up for pushes the old way.
    if (error) ({ error } = await supabase.rpc('register_push_token', { push_token: token, phone }));
    if (error) throw error;
    myPushToken = token;
    // Lives 🔴: can this phone open a live? Only then does the server send it "… is live" notifications
    // (older downloads can't open a live). Always sent, so switching lives off by an update also stops them.
    supabase
      .rpc('set_push_capability', { push_token: token, live_ok: liveMaybeAvailable() })
      .then(({ error: capabilityError }) => {
        if (capabilityError) console.warn('Could not save whether this phone can open lives', capabilityError);
      }, () => {});
    // Plans 📋: this phone can open a plan, so the server may send it "… invited you: …" (phones without this app
    // update never say so, and get none). A server from before Plans doesn't have this yet and just answers with an
    // error, which is fine – nothing to say then. (src/lib/plans.ts isn't loaded here, so the two files never need
    // each other in a loop.)
    supabase.rpc('set_plans_push_ok', { push_token: token, plans_ok: true }).then(() => {}, () => {});
    // Followers 👋: this phone can open "… started following you" and "… wants to follow you" (phones without this
    // app update never say so, and get none of those). A server from before followers answers with an error: fine.
    supabase.rpc('set_follows_push_ok', { push_token: token, follows_ok: true }).then(() => {}, () => {});
  } catch (error) {
    // Expected in Expo Go on Android, and in Android builds until Firebase is set up – everything else still works.
    console.warn('Push notifications are not available on this phone yet', error);
  }
}

// Logging out: stop sending your notifications to this phone.
export async function unregisterPush(): Promise<void> {
  if (!myPushToken) return;
  await supabase.rpc('unregister_push_token', { push_token: myPushToken });
  myPushToken = null;
}

// ---------------------------------------------------------------------------
// The daily Peekaboo drop alert is set by the phone itself: every phone works out the same times, so everyone
// is pinged together. Runs each time the app opens, to keep the next week topped up.
// ---------------------------------------------------------------------------
// The drop alerts that should be waiting on this phone: one for each of the next 7 days whose drop is still to come
// (today's too, until it has gone off). `id` is the same for a day every time, so setting it again replaces it.
export function wantedDropAlerts(now: number): { id: string; day: string; at: Date }[] {
  const wanted: { id: string; day: string; at: Date }[] = [];
  for (let i = 0; i < DROP_DAYS_AHEAD; i++) {
    const day = localDay(new Date(now + i * 24 * 60 * 60 * 1000));
    const at = dropAt(day);
    if (at.getTime() > now) wanted.push({ id: DROP_ID + day, day, at });
  }
  return wanted;
}

// Makes sure the phone has its drop alerts for the next 7 days. Runs each time the app opens and when you come
// back to it.
//
// It never takes away an alert that is still wanted (the owner, 5 Dec 2026: "some days I'm not getting any
// notifications"). It used to delete every waiting alert first and then set them all again. On an iPhone a delete
// can land a moment late – after the same day's alert was set again – and then that day had no alert at all, today's
// first. Now:
// * an alert that is already waiting for the right time is left alone;
// * a missing one (or one for the wrong time) is set – setting a day again replaces it, nothing is deleted first;
// * only leftovers for other days are deleted, and everything when drop alerts are switched off in Settings.
// `ask`: the person just switched drop alerts on themselves (Settings), so the phone's popup may be shown.
export async function scheduleDropNotifications(enabled: boolean, options: { ask?: boolean } = {}): Promise<void> {
  if (!(await getReady(options.ask === true && enabled)) || !Notifications) return;
  const notifications = Notifications;
  const waiting = (await notifications.getAllScheduledNotificationsAsync()).filter((notification) =>
    notification.identifier.startsWith(DROP_ID),
  );
  const cancel = (identifier: string) => notifications.cancelScheduledNotificationAsync(identifier).catch(() => {});
  if (!enabled) {
    // Switched off in Settings: none are left.
    await Promise.all(waiting.map((notification) => cancel(notification.identifier)));
    return;
  }

  const wanted = wantedDropAlerts(Date.now());
  const wantedIds = new Set(wanted.map((alert) => alert.id));
  await Promise.all(
    waiting.filter((notification) => !wantedIds.has(notification.identifier)).map((notification) => cancel(notification.identifier)),
  );
  // When each waiting alert goes off (saved with it when it was set; alerts from an older app version have none,
  // so they are set again once).
  const waitingFor = new Map(
    waiting.map((notification) => [notification.identifier, (notification.content.data as { at?: unknown } | null | undefined)?.at]),
  );
  for (const alert of wanted) {
    if (waitingFor.get(alert.id) === alert.at.getTime()) continue;
    try {
      await notifications.scheduleNotificationAsync({
        identifier: alert.id,
        content: {
          title: 'Peekaboo! 👀',
          body: "You have 2 minutes to show what you're doing.",
          data: { type: 'drop', day: alert.day, at: alert.at.getTime() },
          sound: true,
        },
        trigger: { type: notifications.SchedulableTriggerInputTypes.DATE, date: alert.at, channelId: 'drops' },
      });
    } catch (error) {
      // One day that couldn't be set must not stop the others.
      console.warn('Could not set the drop alert for', alert.day, error);
    }
  }
}

// Tapping a notification opens the right screen (also when the tap is what started the app).
// While you're hosting or on stage, you're asked first ("End your live to open this?", lib/liveExit.ts).
export function openFor(data: Record<string, unknown> | undefined) {
  if (data?.type === 'live') {
    // "🔴 Sam is live": open the live – only on a phone that can show lives, and not while you're in one.
    if (liveMaybeAvailable() && !isLiveNow() && typeof data.live === 'string') {
      router.push({ pathname: '/live/[id]', params: { id: data.live } });
    }
    return;
  }
  openUnlessLive(() => openScreenFor(data));
}

function openScreenFor(data: Record<string, unknown> | undefined) {
  switch (data?.type) {
    case 'drop':
      router.push({ pathname: '/camera', params: { drop: '1' } });
      break;
    case 'message':
      if (typeof data.from === 'string') router.push(`/chat/${data.from}`);
      break;
    case 'friends':
      router.push('/friends');
      break;
    case 'follows':
      // "👋 Sam started following you", "Sam wants to follow you" (Accept / Decline are on their profile) and
      // "Sam accepted your follow request": open their profile.
      if (typeof data.from === 'string') router.push(`/profile/${data.from}`);
      else router.push('/friends');
      break;
    case 'post':
      if (typeof data.post === 'string') router.push(`/post/${data.post}`);
      break;
    case 'story':
      // "📸 Someone screenshotted your story": open your profile (tap your picture to see the story and who).
      if (typeof data.user === 'string') router.push(`/profile/${data.user}`);
      break;
    case 'profile_screenshots':
      // "📸 Someone screenshotted your profile": open the list (how many; who with Peekaboo+).
      router.push({ pathname: '/screenshots/[id]', params: { id: 'profile' } });
      break;
    case 'comments':
      if (typeof data.post === 'string') router.push(`/comments/${data.post}`);
      break;
    case 'group':
      if (typeof data.group === 'string') router.push(`/groups/${data.group}`);
      break;
    case 'group_chat':
      if (typeof data.group === 'string') router.push(`/groups/chat/${data.group}`);
      break;
    case 'dare':
      // Dares are gone from the app (Dec 2026). A dare alert from a friend on an older app just opens Home.
      router.dismissTo({ pathname: '/', params: { page: 'home' } });
      break;
    case 'hitups':
      // Hit ups are at the top of Chat.
      router.dismissTo({ pathname: '/', params: { page: 'chat' } });
      break;
    case 'pull_up':
      // A plan for picked friends (saved as a pull up): "Sam invited you: 🍔 Food at 7", "Sam is in for 🍔 Food",
      // "❌ Sam called off the pull up" – and the older app's "📍 Sam invited you to pull up": open that plan.
      if (typeof data.pull_up === 'string') router.push(`/pull-up/${data.pull_up}`);
      break;
    case 'plan':
      // A plan for all friends: "Sam invited you: 🍔 Food at 7" (to friends), and "Sam is in for 🍔 Food" (to the
      // person who made it): open the plan.
      if (typeof data.plan === 'string') router.push(`/plans/${data.plan}`);
      break;
  }
}

// Calls `onArrive` when a notification of this type comes in while Peekaboo is open.
export function onNotificationArrived(type: string, onArrive: () => void): () => void {
  if (!Notifications) return () => {};
  const subscription = Notifications.addNotificationReceivedListener((notification) => {
    if ((notification.request.content.data as Record<string, unknown> | undefined)?.type === type) onArrive();
  });
  return () => subscription.remove();
}

export function useNotificationTaps(enabled: boolean) {
  useEffect(() => {
    if (!enabled || !Notifications) return;
    const handled = new Set<string>();
    const open = (response: import('expo-notifications').NotificationResponse | null) => {
      if (!response) return;
      const id = response.notification.request.identifier;
      if (handled.has(id)) return;
      handled.add(id);
      openFor(response.notification.request.content.data as Record<string, unknown> | undefined);
    };
    Notifications.getLastNotificationResponseAsync().then((response) => {
      open(response);
      // Don't reopen the same screen next time the app starts.
      if (response) Notifications.clearLastNotificationResponse();
    });
    const subscription = Notifications.addNotificationResponseReceivedListener(open);
    return () => subscription.remove();
  }, [enabled]);
}
