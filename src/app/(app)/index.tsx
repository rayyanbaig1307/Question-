import * as Haptics from 'expo-haptics';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, View } from 'react-native';

import { CameraPage } from '@/components/home/CameraPage';
import { ChatPage } from '@/components/home/ChatPage';
import { HomePage } from '@/components/home/HomePage';
import { HomePager, type HomePagerRef } from '@/components/home/HomePager';
import { HomeTabBar } from '@/components/home/HomeTabBar';
import { useActivity } from '@/lib/activity';
import { useMe } from '@/lib/auth';
import { fetchMyBirthday, markAskedForBirthday, wasAskedForBirthday } from '@/lib/birthday';
import { markAddFriendsStepShown, needsAddFriendsStep } from '@/lib/friendSuggestions';
import { useUnreadCount } from '@/lib/chat';
import { useIncomingRequestCount } from '@/lib/friends';
import { useHitUps } from '@/lib/hitups';
import { useClearNotificationsWhenOpen } from '@/lib/notifications';
import { refreshPullUps, usePullUps } from '@/lib/pullUp';
import { noteHomeDrawn, useStartupDone } from '@/lib/startup';
import { colors, isDark, themeScene } from '@/theme';
import { ThemeScene } from '@/components/ThemeScene';

const CHAT = 0;
const CAMERA = 1;
const HOME = 2;
const PAGES = [CHAT, CAMERA, HOME];
// The page the app opens on: Home (stories and posts), not the camera (the owner, 7 Nov). The camera only switches
// on once you go to it. The page, the swipe animation and the pager must all start here together.
const START_PAGE = HOME;

// Swipe left/right between Chat ← Camera → Home, like Snapchat, or tap the tabs at the bottom.
export default function Home() {
  const { userId, profile } = useMe();
  const pager = useRef<HomePagerRef>(null);
  const [page, setPage] = useState(START_PAGE);
  // True while your finger is swiping (or the page is still gliding into place).
  const [swiping, setSwiping] = useState(false);
  const focused = useIsFocused();
  // ⚡ The badge numbers below start about 2 seconds after Home is drawn (lib/startup.ts), so Home's posts and
  // stories go first when the app opens on a weak signal.
  useEffect(() => {
    noteHomeDrawn();
  }, []);
  const later = useStartupDone();
  const badges = focused && later;
  const unread = useUnreadCount(userId, badges);
  // Hit ups waiting for you (shown at the top of Chat, and counted on the Chat tab).
  const { hitUps, reload: reloadHitUps } = useHitUps(userId, badges);
  // Friend requests waiting for you (shown at the top of Chat too).
  const requestCount = useIncomingRequestCount(userId, badges);
  // Activity (likes, comments, new friends…) lives in the Inbox; new ones count on the bell and the Chat tab.
  const activity = useActivity(userId, badges);
  // Pull ups 📍 friends invited you to that you haven't answered yet (nothing until the server has them).
  const pullUps = usePullUps(userId, badges);
  // Everything waiting in the Inbox 🔔 (the bell at the top of Chat).
  const inboxCount = hitUps.length + requestCount + activity.unseen + pullUps.waiting;
  const { reload: reloadActivity } = activity;
  const refreshInbox = useCallback(() => {
    reloadHitUps();
    reloadActivity();
    void refreshPullUps(userId, true);
  }, [reloadHitUps, reloadActivity, userId]);
  // Opening the app clears Peekaboo's old notifications off the lock screen and the app icon's number.
  useClearNotificationsWhenOpen(focused);
  // Other screens can send you back here with ?page=camera (or chat / home) to land on that page.
  const { page: wantedPage } = useLocalSearchParams<{ page?: string }>();

  // No birthday saved yet → ask once (you can also add it later in Settings). Not while the app is still opening.
  useEffect(() => {
    if (!badges) return;
    let cancelled = false;
    wasAskedForBirthday(userId)
      .then(async (asked) => {
        if (cancelled) return;
        if (!asked && (await fetchMyBirthday(userId)) === null) {
          if (cancelled) return;
          markAskedForBirthday(userId);
          router.push('/birthday');
          return;
        }
        // 👯 After the birthday step (this runs again when you come back from it): a new account with fewer than
        // 3 friends is asked to add some, once (lib/friendSuggestions.ts). It can be skipped.
        if (cancelled || !(await needsAddFriendsStep(userId, profile?.created_at)) || cancelled) return;
        markAddFriendsStepShown(userId);
        router.push({ pathname: '/add-friends', params: { first: '1' } });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [badges, userId, profile?.created_at]);

  // How far you've swiped: 0 = Chat, 1 = Camera, 2 = Home (1.5 = halfway to Home).
  // Tracked on the phone's animation thread, so the pages move smoothly with your finger.
  const [swipe] = useState(() => {
    const position = new Animated.Value(START_PAGE);
    const offset = new Animated.Value(0);
    const progress = Animated.add(position, offset);
    // The page you're leaving shrinks back a little and darkens, the new one grows into place.
    const around = (index: number, outputRange: number[]) =>
      progress.interpolate({ inputRange: [index - 1, index, index + 1], outputRange, extrapolate: 'clamp' });
    const pageStyles = PAGES.map((index) => ({
      page: [styles.page, { transform: [{ scale: around(index, [0.92, 1, 0.92]) }] }],
      dim: [styles.dim, { opacity: around(index, [0.6, 0, 0.6]) }],
    }));
    return {
      pageStyles,
      // The tab bar is see-through over the camera (and over Home in dark mode), solid elsewhere.
      tabBarSolid: progress.interpolate({ inputRange: PAGES, outputRange: [1, 0, isDark ? 0 : 1], extrapolate: 'clamp' }),
      onPageScroll: Animated.event([{ nativeEvent: { position, offset } }], { useNativeDriver: true }),
    };
  });

  const goTo = (index: number) => pager.current?.setPage(index);
  // 🏠 Tapping the Home tab while you're already on Home takes the feed back to the top (the owner, 4 Dec 2026).
  // Each tap raises this number; the Home page scrolls up when it changes.
  const [homeToTop, setHomeToTop] = useState(0);
  const selectTab = (index: number) => {
    if (index === HOME && page === HOME) {
      Haptics.selectionAsync();
      setHomeToTop((taps) => taps + 1);
      return;
    }
    goTo(index);
  };

  useEffect(() => {
    const wanted = wantedPage === 'camera' ? CAMERA : wantedPage === 'home' ? HOME : wantedPage === 'chat' ? CHAT : null;
    if (wanted === null) return;
    pager.current?.setPage(wanted);
    router.setParams({ page: undefined });
    if (wanted === CHAT) reloadHitUps();
  }, [wantedPage, reloadHitUps]);

  // The pager needs real pages only (an empty slot makes it crash).
  const pages = [
    <Animated.View key="chat" style={swipe.pageStyles[CHAT].page}>
      <ChatPage
        visible={focused && page === CHAT}
        inboxCount={inboxCount}
        onRefreshInbox={refreshInbox}
      />
      <Animated.View style={swipe.pageStyles[CHAT].dim} pointerEvents="none" />
    </Animated.View>,
    <Animated.View key="camera" style={swipe.pageStyles[CAMERA].page}>
      <CameraPage active={focused && page === CAMERA} warm={focused && swiping} />
      <Animated.View style={swipe.pageStyles[CAMERA].dim} pointerEvents="none" />
    </Animated.View>,
    <Animated.View key="home" style={swipe.pageStyles[HOME].page}>
      <HomePage visible={focused && page === HOME} onCamera={() => goTo(CAMERA)} toTop={homeToTop} />
      <Animated.View style={swipe.pageStyles[HOME].dim} pointerEvents="none" />
    </Animated.View>,
  ];

  return (
    <View style={styles.fill}>
      {/* ⭐ Peekaboo+ themes: the moving picture behind the Home and Chat pages. */}
      <ThemeScene paused={page === CAMERA && !swiping} />
      <HomePager
        ref={pager}
        style={styles.fill}
        initialPage={START_PAGE}
        onPageScroll={swipe.onPageScroll}
        onPageScrollStateChanged={(event) => setSwiping(event.nativeEvent.pageScrollState !== 'idle')}
        onPageSelected={(event) => {
          if (event.nativeEvent.position !== page) Haptics.selectionAsync();
          setPage(event.nativeEvent.position);
        }}>
        {pages}
      </HomePager>

      <HomeTabBar
        page={page}
        onSelect={selectTab}
        unread={unread + inboxCount}
        solid={swipe.tabBarSolid}
      />
      {/* Light status bar over the camera; elsewhere it follows the app's colors. */}
      {focused ? <StatusBar style={page === CAMERA || isDark ? 'light' : 'dark'} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: colors.black,
  },
  // Each page. See-through on a Peekaboo+ theme, so its moving picture (ThemeScene) shows behind Home and Chat.
  page: {
    flex: 1,
    backgroundColor: themeScene ? 'transparent' : colors.black,
  },
  dim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: colors.black,
  },
});
