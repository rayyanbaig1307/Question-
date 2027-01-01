import { Stack } from 'expo-router';
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { ProfileSetup, useNeedsSetup } from '@/components/ProfileSetup';
import { HeardAbout } from '@/components/HeardAbout';
import { NotificationAsk } from '@/components/NotificationAsk';
import { OutboxToasts, SendingPill } from '@/components/OutboxBanner';
import { PendingInvite } from '@/components/PendingInvite';
import { CouldNotCheck, TermsGate } from '@/components/TermsGate';
import { useAuth } from '@/lib/auth';
import { warmFriends } from '@/lib/friends';
import { useNeedsHeardAbout } from '@/lib/heardAbout';
import { useShareLocationWhileOpen } from '@/lib/location';
import { startNotifications } from '@/lib/notificationAsk';
import { pushRegistered, useNotificationTaps } from '@/lib/notifications';
import { useOnlinePings } from '@/lib/online';
import { restoreOutbox } from '@/lib/outbox';
import { configurePurchases } from '@/lib/plus';
import { usePlusLapse } from '@/lib/plusLapse';
import { cleanLeftoverUploads } from '@/lib/preupload';
import { sendWaitingProfileScreenshots } from '@/lib/profileShots';
import { afterStartup, useStartupDone } from '@/lib/startup';
import { colors } from '@/theme';

// Coming back to the app tops the drop alerts up again if the last time was this long ago (see below).
const TOP_UP_AFTER_MS = 3 * 60 * 60 * 1000;

// Every screen you can reach once you're logged in.
export default function AppLayout() {
  const { userId, profile } = useAuth();
  // ⚡ The things below that nobody is waiting for start about 2 seconds after Home is drawn (lib/startup.ts), so
  // Home's posts, the camera and your sends don't queue behind them when the app opens on a weak signal.
  const later = useStartupDone();
  // If you share your location, keep your spot on the friend map fresh while the app is open.
  useShareLocationWhileOpen(later ? userId : null, profile?.location_sharing ?? false);
  // See who's online 🟢: while the app is open, tell the server "I'm here" every minute, so friends see the green
  // dot (the server ignores it while your "Show when I'm online" switch is off). One timer for the whole app; it
  // stops in the background and when you log out.
  useOnlinePings(later ? userId : null);

  // Notifications: when they're allowed, make sure this week's Peekaboo drop alerts are set (unless switched off)
  // and save this phone's push address – every time the app opens, and again when you come back to the app (you may
  // have just turned them on in the phone's Settings). Nothing is ASKED here any more: the question comes after you've sent
  // something (components/NotificationAsk.tsx). A notification that is tapped opens the right screen straight away.
  useEffect(() => {
    if (!userId || !later) return;
    let startedAt = 0;
    const start = () => {
      startedAt = Date.now();
      startNotifications(userId).catch((error) => console.warn('Could not start notifications', error));
    };
    start();
    // Coming back to the app: again if this phone isn't signed up for pushes yet, or if the last time was hours ago.
    // An app that stays in the phone's memory for days is never "opened" again, so without this its drop alerts
    // (set for 7 days ahead) would quietly run out.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active' && (!pushRegistered() || Date.now() - startedAt >= TOP_UP_AFTER_MS)) start();
    });
    return () => subscription.remove();
  }, [userId, later]);
  useNotificationTaps(true);

  // 📸 A profile screenshot that couldn't be told to the server (no signal at that moment) is sent now, and again
  // whenever you come back to the app (lib/profileShots.ts). Usually there is nothing waiting.
  useEffect(() => {
    if (!userId || !later) return;
    void sendWaitingProfileScreenshots(userId);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void sendWaitingProfileScreenshots(userId);
    });
    return () => subscription.remove();
  }, [userId, later]);

  // Your friends list, soon after you're in, so "Send to…" shows your friends the moment it opens.
  useEffect(() => {
    if (!userId || !later) return;
    warmFriends(userId);
  }, [userId, later]);

  // 📤 Sends from before the app was closed show as "Not sent – tap to try again" (never sent by themselves) – read
  // from the phone straight away. Early uploads nobody used are tidied away a little later (lib/outbox.ts,
  // lib/preupload.ts).
  useEffect(() => {
    if (!userId) return;
    restoreOutbox(userId)
      .then(() => afterStartup())
      .then(() => cleanLeftoverUploads(userId))
      .catch((error) => console.warn('Could not check unsent messages', error));
  }, [userId]);

  // Peekaboo+ ⭐: set up payments for this account and check whether you have Plus.
  useEffect(() => {
    if (userId && later) configurePurchases(userId);
  }, [userId, later]);
  // Peekaboo+ ended: put the free app theme and icon back (every Plus feature locks again by itself).
  usePlusLapse(later);

  // Just made your account with Apple or Google: pick a username first (shown instead of the app).
  // If we couldn't check (no internet?), or your profile isn't loaded yet, say so and offer "Try again" –
  // never the app, and never an empty setup form.
  const [needsSetup, setupDone, setupCheck] = useNeedsSetup();
  // A brand-new account: "How did you hear about Peekaboo?" once, after the name and username (never blocks:
  // a slow or failed check just skips it, and an account older than 3 days isn't checked at all).
  const [needsHeardAbout, heardAboutDone] = useNeedsHeardAbout(
    needsSetup === false ? userId : null,
    profile?.created_at,
  );
  if (needsSetup === null) return null;
  if (setupCheck.failed || (needsSetup && !profile)) {
    return <CouldNotCheck onRetry={setupCheck.retry} checking={setupCheck.checking} />;
  }
  if (needsSetup) return <ProfileSetup onDone={setupDone} />;
  if (needsHeardAbout === null) return null;
  if (needsHeardAbout && userId) return <HeardAbout userId={userId} onDone={heardAboutDone} />;

  return (
    <>
    <Stack
      screenOptions={{
        // Every screen draws its own top bar (ScreenHeader), so they all match the app's style.
        headerShown: false,
        contentStyle: { backgroundColor: colors.bg },
      }}>
      <Stack.Screen name="editor" options={{ animation: 'fade', gestureEnabled: false }} />
      {/* 📓 The journal: its own dark desk, and sideways swipes turn its pages (so no swipe-back here). */}
      <Stack.Screen name="journal/[id]" options={{ animation: 'fade', gestureEnabled: false, contentStyle: { backgroundColor: '#182828' } }} />
      <Stack.Screen name="journal/write" options={{ animation: 'fade', contentStyle: { backgroundColor: '#182828' } }} />
      <Stack.Screen name="post/[id]" options={{ animation: 'fade', contentStyle: { backgroundColor: colors.black } }} />
      <Stack.Screen name="snap/[id]" options={{ animation: 'fade', contentStyle: { backgroundColor: colors.black } }} />
      <Stack.Screen
        name="stories/[user]"
        options={{ animation: 'fade', contentStyle: { backgroundColor: colors.black } }}
      />
      {/* Comments slide up as a sheet over the post (the screen draws its own sheet and animation). */}
      <Stack.Screen
        name="comments/[postId]"
        options={{ presentation: 'transparentModal', animation: 'none', contentStyle: { backgroundColor: 'transparent' } }}
      />
      <Stack.Screen name="camera" options={{ animation: 'slide_from_bottom' }} />
      <Stack.Screen name="map" options={{ animation: 'slide_from_bottom' }} />
      <Stack.Screen name="plus" options={{ animation: 'slide_from_bottom' }} />
      {/* New accounts 👯: Who invited you?, Find your friends, then your invite card. Scan a code slides up like the camera. */}
      <Stack.Screen name="onboarding/invited" />
      <Stack.Screen name="onboarding/friends" />
      <Stack.Screen name="invite-friends" />
      <Stack.Screen name="scan" options={{ animation: 'slide_from_bottom' }} />
      {/* Lives 🔴: going live, and watching a friend's live. No swipe-back, so a swipe can't end a live by accident. */}
      <Stack.Screen
        name="go-live"
        options={{ animation: 'fade', gestureEnabled: false, contentStyle: { backgroundColor: colors.black } }}
      />
      <Stack.Screen
        name="live/[id]"
        options={{ animation: 'fade', gestureEnabled: false, contentStyle: { backgroundColor: colors.black } }}
      />
      {/* Main Character Mode 🌆: fades in, no swipe-back (a sideways swipe there picks the next character). */}
      <Stack.Screen
        name="main-character"
        options={{ animation: 'fade', gestureEnabled: false, contentStyle: { backgroundColor: colors.black } }}
      />
    </Stack>
    {/* 📤 "Sending…" / "Couldn't send · tap" at the top, and the toasts when a send is in. */}
    {userId ? <SendingPill userId={userId} /> : null}
    {userId ? <OutboxToasts userId={userId} /> : null}
    {/* 🔔 "Want to know when they reply?" – asked right after you send something, never on the first launch. */}
    {userId ? <NotificationAsk me={userId} /> : null}
    {/* Everyone must have agreed to the current Terms of Service. */}
    <TermsGate />
    {/* An invite link opened before you were in the app (e.g. before logging in) opens now. */}
    <PendingInvite />
    </>
  );
}
