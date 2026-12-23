import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useOverlays } from '@/components/Overlays';
import { ScreenHeader } from '@/components/ScreenHeader';
import { CircleButton } from '@/components/ui/CircleButton';
import { SearchPill } from '@/components/ui/SearchPill';
import { TabHeader } from '@/components/ui/TabHeader';
import { useMe } from '@/lib/auth';
import { listenForDown, refreshDown, useDown } from '@/lib/downNow';
import { cachedFriends, fetchFriends } from '@/lib/friends';
import { fetchMapLocations, type FriendLocation } from '@/lib/location';
import { listenForPlans, refreshPlans } from '@/lib/plans';
import { listenForPullUps, refreshPullUps } from '@/lib/pullUp';
import { useTodaysPlans } from '@/lib/todaysPlans';
import type { Profile } from '@/lib/types';
import { colors, pageBackground, space } from '@/theme';
import { FriendsSearchResults, FriendsSection, useFriendsSection } from './friends/FriendsSection';
import { useTabBarSpace } from './HomeTabBar';
import { DownToggle } from './plans/DownToggle';
import { MakePlanSheet } from './plans/MakePlanSheet';
import { MapPreviewCard } from './plans/MapPreviewCard';
import { TodaysPlans } from './plans/TodaysPlans';
import { WhoIsDown } from './plans/WhoIsDown';

// 📅 The Plans tab (the owner, 18 Dec 2026 – it took the Friends tab's place in the bar). One page that scrolls, top
// to bottom:
//   the title "Plans", with a search button (find people – what it finds takes the page's place, as on the old
//   Friends tab) and "Scan a code"
//   (a) "I'm down" – one big switch, off by itself after 3 hours. No location.
//   (b) "Who's down" – friends who are down right now (tap: Message, Invite to a plan, View profile, Report, Block)
//   (c) "Today's plans" – yours first, then friends' plans and the plans you're invited to, with "+ Make a plan"
//   (d) the "Make a plan" sheet (all friends, or friends you pick)
//   (e) a small map of your city with the friends who share their spot (tap: the Friend Map)
//   (f) everything the Friends tab had: follow requests, My friends, Import contacts, Invite friends, Quick Add
// `visible`: the home screen is showing and this is the page you're on. Nothing is loaded or listened to while it
// isn't (the page is kept, hidden, when you go to another tab).
// `asScreen`: shown as a screen of its own (/plans, while the Plans tab is switched off – PLANS_TAB_SHOWN in
// lib/homeTabs.ts): a back button instead of the search and "Scan a code", and no friends part at the bottom (the
// Friends tab has it). Nothing of the friends part is loaded then.
export function PlansPage({ visible, asScreen = false }: { visible: boolean; asScreen?: boolean }) {
  const { userId, profile } = useMe();
  const tabSpace = useTabBarSpace();
  const insets = useSafeAreaInsets();
  const bottomSpace = asScreen ? insets.bottom : tabSpace;
  const { showToast } = useOverlays();

  // 🔎 The people search: the button shows the box; what it finds takes the page's place.
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const friendsPart = useFriendsSection(visible && !asScreen, searching ? query : '');

  // Your friends (for Who's down and for picking friends on the sheet): the list from earlier straight away, then a
  // fresh one each time the page comes on screen. null until there is one.
  const [friends, setFriends] = useState<Profile[] | null>(() => cachedFriends(userId));
  // Everyone on your map (the small map, and friends to suggest on the sheet). null while loading.
  const [spots, setSpots] = useState<FriendLocation[] | null>(null);
  const [spotsFailed, setSpotsFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // The "Make a plan" sheet: made the first time it opens, then kept (closed, it keeps what you typed – and a send
  // whose answer got lost stays the same send). `friend`: picked from the start ("Invite to a plan").
  const [sheet, setSheet] = useState<{ open: boolean; friend: Profile | null } | null>(null);
  const openSheet = (friend: Profile | null) => setSheet({ open: true, friend });

  // Only the newest load of each kind counts.
  const friendsAsk = useRef(0);
  const loadFriends = useCallback(() => {
    const ticket = ++friendsAsk.current;
    return fetchFriends(userId)
      .then((list) => {
        if (ticket === friendsAsk.current) setFriends(list);
      })
      .catch((error) => console.warn('Could not load friends', error));
  }, [userId]);
  const spotsAsk = useRef(0);
  const loadSpots = useCallback(() => {
    const ticket = ++spotsAsk.current;
    return fetchMapLocations()
      .then((found) => {
        if (ticket !== spotsAsk.current) return;
        setSpots(found);
        setSpotsFailed(false);
      })
      .catch((error) => {
        console.warn('Could not load the map', error);
        // What was on screen stays; with nothing yet, the map card says it couldn't load.
        if (ticket === spotsAsk.current) setSpotsFailed(true);
      });
  }, []);

  // Each time the page comes on screen: load, and listen live for friends who turn "I'm down" on or off, and for
  // plans (made, joined, called off) – only while it's showing.
  useEffect(() => {
    if (!visible || !userId) return;
    void loadFriends();
    void loadSpots();
    const stops = [listenForDown(userId), listenForPlans(userId), listenForPullUps(userId)];
    return () => stops.forEach((stop) => stop());
  }, [visible, userId, loadFriends, loadSpots]);

  const pullToRefresh = async () => {
    setRefreshing(true);
    await Promise.all([
      asScreen ? null : friendsPart.refresh(),
      loadFriends(),
      loadSpots(),
      refreshDown(userId, true),
      refreshPlans(userId, true),
      refreshPullUps(userId, true),
    ]);
    setRefreshing(false);
  };

  // Someone was blocked from this page: everything they were in is asked for again.
  const blocked = () => {
    void Promise.all([asScreen ? null : friendsPart.refresh(), loadFriends(), loadSpots(), refreshDown(userId, true), refreshPlans(userId, true), refreshPullUps(userId, true)]);
  };

  const toggleSearch = () => {
    if (searching) setQuery('');
    setSearching(!searching);
  };

  const onMapIds = (spots ?? []).filter((spot) => spot.user_id !== userId).map((spot) => spot.user_id);

  return (
    <View style={styles.fill}>
      {asScreen ? (
        <ScreenHeader title="Plans" />
      ) : (
        <TabHeader
          title="Plans"
          right={
            <View style={styles.headerButtons}>
              <CircleButton icon={searching ? 'close' : 'search'} label={searching ? 'Close search' : 'Find people'} onPress={toggleSearch} />
              <CircleButton icon="qr-code-outline" label="Scan a code" onPress={() => router.push('/scan')} />
            </View>
          }
        />
      )}
      {searching ? (
        <SearchPill
          value={query}
          onChangeText={setQuery}
          placeholder="Find people or friends"
          label="Find people or friends"
          autoFocus
          style={styles.search}
        />
      ) : null}
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: bottomSpace + space.lg }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pullToRefresh} tintColor={colors.accent} />}>
        {friendsPart.trimmed ? (
          <FriendsSearchResults friends={friendsPart} />
        ) : (
          <>
            <DownToggle me={userId} visible={visible} />
            <WhoIsDown
              me={userId}
              visible={visible}
              friends={friends}
              onInvite={(friend) => openSheet(friend)}
              onBlocked={blocked}
            />
            <TodaysPlans
              me={userId}
              myProfile={profile}
              visible={visible}
              onMake={() => openSheet(null)}
              onBlocked={blocked}
            />
            <MapPreviewCard me={userId} visible={visible} spots={spots} failed={spotsFailed} />
            {asScreen ? null : <FriendsSection friends={friendsPart} />}
          </>
        )}
      </ScrollView>
      {sheet ? (
        <SheetWithDown
          me={userId}
          sheet={sheet}
          friends={friends}
          onMap={onMapIds}
          onClose={() => setSheet((current) => (current ? { ...current, open: false } : current))}
          onSent={(words) => showToast(words)}
        />
      ) : null}
    </View>
  );
}

// The sheet, with who is down right now (suggested first when picking friends) and what this server can make. Its
// own small part, because both change with the clock and the server ('use no memo'). Nothing more is loaded here.
function SheetWithDown({ me, sheet, friends, onMap, onClose, onSent }: {
  me: string;
  sheet: { open: boolean; friend: Profile | null };
  friends: Profile[] | null;
  onMap: string[];
  onClose: () => void;
  onSent: (words: string) => void;
}) {
  'use no memo';
  const down = useDown(me, false);
  const today = useTodaysPlans(me, false);
  const downIds = new Set(down.friends.keys());
  return (
    <MakePlanSheet
      me={me}
      visible={sheet.open}
      friend={sheet.friend}
      friends={friends}
      downIds={downIds}
      onMap={onMap}
      canAll={today.canMakeForAll}
      canPick={today.canMakeForPicked}
      onClose={onClose}
      onSent={onSent}
    />
  );
}

const styles = StyleSheet.create({
  // See-through on a Peekaboo+ theme with a moving picture behind (theme.ts pageBackground).
  fill: {
    flex: 1,
    backgroundColor: pageBackground,
  },
  headerButtons: {
    flexDirection: 'row',
    gap: space.sm,
  },
  search: {
    marginHorizontal: space.lg,
    marginBottom: space.md,
  },
  content: {
    paddingHorizontal: space.lg,
    gap: space.lg,
  },
});
