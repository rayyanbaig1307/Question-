import * as Haptics from 'expo-haptics';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, Platform, StyleSheet, View } from 'react-native';

import { CameraPage } from '@/components/home/CameraPage';
import { ChatPage } from '@/components/home/ChatPage';
import { HomePage } from '@/components/home/HomePage';
import { HomeTabBar } from '@/components/home/HomeTabBar';
import { FriendsPage } from '@/components/home/FriendsPage';
import { MePage } from '@/components/home/MePage';
import { PlansPage } from '@/components/home/PlansPage';
import { useActivity } from '@/lib/activity';
import { useMe } from '@/lib/auth';
import { fetchMyBirthday, markAskedForBirthday, wasAskedForBirthday } from '@/lib/birthday';
import { markAddFriendsStepShown, needsAddFriendsStep } from '@/lib/friendSuggestions';
import { useUnreadCount } from '@/lib/chat';
import { useIncomingRequestCount } from '@/lib/friends';
import { useHitUps } from '@/lib/hitups';
import { openPlansTab } from '@/components/Plans';
import { CAMERA, CHAT, HOME, ME, PLANS, PLANS_TAB_SHOWN, START_PAGE, tabFromName } from '@/lib/homeTabs';
import { useClearNotificationsWhenOpen } from '@/lib/notifications';
import { refreshProfileScreenshots, useNewProfileScreenshots } from '@/lib/profileShots';
import { refreshPullUps, usePullUps } from '@/lib/pullUp';
import { noteHomeDrawn, useStartupDone } from '@/lib/startup';
import { colors, isDark, themeScene } from '@/theme';
import { ThemeScene } from '@/components/ThemeScene';

// The home screen: five pages – Home · Plans (Friends while the Plans tab is off) · Camera · Chat · Me – and the bar at the bottom to move between
// them (no swiping). Only the page you're on is drawn; the others wait, hidden, exactly as you left them.
export default function Home() {
  const { userId, profile } = useMe();
  // The page that is showing. The app opens on Home (lib/homeTabs.ts), so the camera is off until you go to it.
  const [page, setPage] = useState(START_PAGE);
  // Plans and Me are only built the first time you open them. After that they stay, like the other pages.
  const [plansOpened, setPlansOpened] = useState(false);
  const [meOpened, setMeOpened] = useState(false);
  if (page === PLANS && !plansOpened) setPlansOpened(true);
  if (page === ME && !meOpened) setMeOpened(true);
  const focused = useIsFocused();
  // ⚡ The badge numbers below start about 2 seconds after Home is drawn (lib/startup.ts), so Home's posts and
  // stories go first when the app opens on a weak signal.
  useEffect(() => {
    noteHomeDrawn();
  }, []);
  const later = useStartupDone();
  const badges = focused && later;
  // Unread chats and unopened peeks: the number on the Chat tab.
  const unread = useUnreadCount(userId, badges);
  // Hit ups waiting for you (they are in the Inbox).
  const { hitUps, reload: reloadHitUps } = useHitUps(userId, badges);
  // Follow requests waiting for you: part of the number on the Plans tab (they are in the Inbox too).
  const requestCount = useIncomingRequestCount(userId, badges);
  // Activity (likes, comments, new friends…) lives in the Inbox; new ones count on the bell.
  const activity = useActivity(userId, badges);
  // Plans friends invited you to that you haven't answered yet (nothing until the server has them): the other part
  // of the number on the Plans tab. They are in the Inbox too.
  const pullUps = usePullUps(userId, badges);
  const inviteCount = pullUps.waiting;
  // Everything waiting in the Inbox 🔔. Home and Chat are both given this number: for the bell, and for Chat's
  // "new in your Inbox" row.
  // 📸 New screenshots of your profile count as one more thing on the bell (they have a row in the Inbox).
  const newShots = useNewProfileScreenshots(userId, badges).fresh;
  const inboxCount = hitUps.length + requestCount + activity.unseen + inviteCount + (newShots > 0 ? 1 : 0);
  // The Home tab gets a small dot when something other than follow requests and plan invites waits there (those two
  // are already the number on the Plans tab, so nothing lights two tabs). While the second tab is Friends
  // (PLANS_TAB_SHOWN off), it counts only follow requests, so plan invites light the Home dot.
  const tabTwoCount = requestCount + (PLANS_TAB_SHOWN ? inviteCount : 0);
  const homeDot = inboxCount - tabTwoCount > 0;
  const { reload: reloadActivity } = activity;
  const refreshInbox = useCallback(() => {
    reloadHitUps();
    reloadActivity();
    void refreshPullUps(userId, true);
    void refreshProfileScreenshots(userId);
  }, [reloadHitUps, reloadActivity, userId]);
  // Opening the app clears Peekaboo's old notifications off the lock screen and the app icon's number.
  useClearNotificationsWhenOpen(focused);
  // Other screens can send you back here with ?page=camera (or home / plans / chat / me) to land on that page.
  // The old name ?page=friends still opens Plans.
  const { page: pageParam } = useLocalSearchParams<{ page?: string }>();
  const wantedName = typeof pageParam === 'string' ? pageParam : undefined;
  const wanted = tabFromName(wantedName);
  // A new ?page= arrived: show that page straight away (each name is used once).
  const [usedName, setUsedName] = useState<string | undefined>(undefined);
  if (wantedName !== usedName) {
    setUsedName(wantedName);
    if (wanted !== null) setPage(wanted);
  }
  // …then take it off the address again, so the same name works the next time too.
  useEffect(() => {
    if (wanted === null) return;
    router.setParams({ page: undefined });
    if (wanted === CHAT) reloadHitUps();
  }, [wanted, reloadHitUps]);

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
        // The new sign-up steps: "Who invited you?" (/onboarding/invited – it steps aside by itself when there is
        // nothing to ask), "Find your friends" (/onboarding/friends), then "Invite your friends"
        // (/invite-friends?first=1), then back here. All can be skipped.
        router.push('/onboarding/invited');
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [badges, userId, profile?.created_at]);

  // A little tap you can feel each time the page really changes – from a tab, the back button, or another
  // screen sending you here. Nothing when you're already there.
  const feltPage = useRef(START_PAGE);
  useEffect(() => {
    if (page === feltPage.current) return;
    feltPage.current = page;
    Haptics.selectionAsync();
  }, [page]);
  const toCamera = useCallback(() => setPage(CAMERA), []);
  // 📅 Home's clipboard button (and the thin "3 friends are down · 2 plans today" bar) open the Plans tab – or, while
  // that tab is switched off (PLANS_TAB_SHOWN), the Plans screen.
  const toPlans = useCallback(() => (PLANS_TAB_SHOWN ? setPage(PLANS) : openPlansTab({ fromHome: true })), []);

  // 🏠 Tapping the Home tab while you're already on Home takes the feed back to the top (the owner, 4 Dec 2026).
  // Each tap raises this number; the Home page scrolls up when it changes.
  const [homeToTop, setHomeToTop] = useState(0);
  const selectTab = (index: number) => {
    if (index === HOME && page === HOME) {
      Haptics.selectionAsync();
      setHomeToTop((taps) => taps + 1);
      return;
    }
    setPage(index);
  };

  // Android's back button: on another page it goes to Home first (and the app stays open). On Home it does what
  // it always does. Only while the home screen is the one showing. (iPhones and the web have no such button.)
  useEffect(() => {
    if (Platform.OS !== 'android' || !focused || page === HOME) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setPage(HOME);
      return true;
    });
    return () => subscription.remove();
  }, [focused, page]);

  return (
    <View style={styles.fill}>
      {/* ⭐ Peekaboo+ themes: the moving picture behind the pages. Still while the camera covers it. */}
      <ThemeScene paused={page === CAMERA} />
      {/* Every page fills the screen. The ones you're not on are hidden, not removed, so lists keep their place. */}
      <View style={[styles.page, page !== HOME && styles.hidden]}>
        <HomePage visible={focused && page === HOME} onCamera={toCamera} onPlans={toPlans} toTop={homeToTop} inboxCount={inboxCount} />
      </View>
      {plansOpened ? (
        <View style={[styles.page, page !== PLANS && styles.hidden]}>
          {/* The Plans tab, or – while it is switched off (lib/homeTabs.ts) – the Friends tab, exactly as before. */}
          {PLANS_TAB_SHOWN ? <PlansPage visible={focused && page === PLANS} /> : <FriendsPage visible={focused && page === PLANS} />}
        </View>
      ) : null}
      {/* The camera only runs while its page is showing: it switches off the moment you leave. */}
      <View style={[styles.cameraPage, page !== CAMERA && styles.hidden]}>
        <CameraPage active={focused && page === CAMERA} />
      </View>
      <View style={[styles.page, page !== CHAT && styles.hidden]}>
        <ChatPage visible={focused && page === CHAT} inboxCount={inboxCount} onRefreshInbox={refreshInbox} />
      </View>
      {meOpened ? (
        <View style={[styles.page, page !== ME && styles.hidden]}>
          <MePage visible={focused && page === ME} onCamera={toCamera} />
        </View>
      ) : null}

      <HomeTabBar page={page} onSelect={selectTab} unread={unread} requests={requestCount} invites={PLANS_TAB_SHOWN ? inviteCount : 0} homeDot={homeDot} />
      {/* Light status bar over the camera; elsewhere it follows the app's colors. */}
      {focused ? <StatusBar style={page === CAMERA || isDark ? 'light' : 'dark'} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // Behind everything: black under a Peekaboo+ theme's moving picture, the app's background otherwise.
  fill: {
    flex: 1,
    backgroundColor: themeScene ? colors.black : colors.bg,
  },
  // Each page. See-through on a Peekaboo+ theme, so its moving picture (ThemeScene) shows behind it.
  page: {
    flex: 1,
    backgroundColor: themeScene ? 'transparent' : colors.bg,
  },
  // The camera's page is always black behind the picture.
  cameraPage: {
    flex: 1,
    backgroundColor: colors.black,
  },
  hidden: {
    display: 'none',
  },
});
