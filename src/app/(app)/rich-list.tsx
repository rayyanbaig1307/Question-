import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar } from '@/components/Avatar';
import { CrownIcon } from '@/components/coins/CoinArt';
import { useMe } from '@/lib/auth';
import {
  coinErrorText,
  coinText,
  fetchCoinPeople,
  fetchRichList,
  gold,
  resetsInText,
  useCoins,
  useCoinsHere,
  type CoinPerson,
  type RichList,
  type RichRow,
  type RichScope,
} from '@/lib/coins';
import { COMMUNITIES_SHOWN, fetchCommunity, fetchMyCommunities } from '@/lib/communities';

// Really big phone text only grows the words here a little, so the podium and rows keep their shape.
const BIG_TEXT_LIMIT = 1.3;

type Board = { list: RichList; people: Map<string, CoinPerson> };
type Group = { id: string; name: string };

// The name shown for someone on the board (their @username, like the rest of the app's lists).
const nameOf = (person: CoinPerson | undefined) => person?.username ?? 'Someone';

// Plain words for a board that couldn't be loaded.
function boardProblem(error: unknown): string {
  const message = typeof error === 'object' && error !== null && 'message' in error ? String((error as { message: unknown }).message) : '';
  if (/can't see this community/i.test(message)) return "You can't see this community's rich list.";
  return coinErrorText(error);
}

// The communities you can pick from: the ones you are in, plus the one whose page you came from.
async function myGroups(me: string, cameFrom: string | null): Promise<Group[]> {
  const mine = ((await fetchMyCommunities(me)) ?? []).map(({ community }) => ({ id: community.id, name: community.name }));
  // Opened from a community's page that you haven't joined: it is still offered here.
  if (cameFrom && !mine.some((group) => group.id === cameFrom)) {
    const { community } = await fetchCommunity(cameFrom, me);
    if (community) mine.unshift({ id: community.id, name: community.name });
  }
  return mine;
}

// The rich list 👑: who gave away the most coins this week – for everyone, or inside one of your communities.
// It starts over every Monday. "Last week" shows the finished board of the week before.
export default function RichListScreen() {
  const params = useLocalSearchParams<{ community?: string }>();
  const startCommunity = typeof params.community === 'string' && params.community ? params.community : null;
  const { userId } = useMe();
  const coinsHere = useCoinsHere();
  // Asking for your balance is also how the app finds out that a server has no coins at all (then `coinsHere`
  // turns false). Asked here too, in case this screen is the first coin thing opened.
  useCoins();
  const insets = useSafeAreaInsets();

  const [scope, setScope] = useState<RichScope>(startCommunity && COMMUNITIES_SHOWN ? 'community' : 'everyone');
  const [lastWeek, setLastWeek] = useState(false);
  // The communities to pick from: undefined = not asked yet, null = couldn't load.
  const [groups, setGroups] = useState<Group[] | null | undefined>(undefined);
  const [picked, setPicked] = useState<string | null>(startCommunity);
  // The board on screen: undefined = loading.
  const [board, setBoard] = useState<Board | undefined>(undefined);
  const [problem, setProblem] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // The time, refreshed every minute, for "resets in 3d 4h".
  const [now, setNow] = useState(() => Date.now());
  // Only the newest question's answer is used (switching tabs quickly sends several).
  const asked = useRef(0);
  // The week end we already fetched a fresh board for (so a phone with a wrong clock doesn't ask every minute).
  const rolledFor = useRef<number | null>(null);
  // After the screen is closed, a late answer is thrown away.
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  // Your communities, asked for the first time the Community tab is opened (and again after Retry).
  useEffect(() => {
    if (!coinsHere || scope !== 'community' || groups !== undefined) return;
    let stopped = false;
    myGroups(userId, startCommunity).then(
      (mine) => {
        if (stopped) return;
        setGroups(mine);
        setPicked((current) => (current && mine.some((group) => group.id === current) ? current : (mine[0]?.id ?? null)));
      },
      () => {
        if (!stopped) setGroups(null);
      },
    );
    return () => {
      stopped = true;
    };
  }, [coinsHere, scope, groups, userId, startCommunity]);

  // In the Community tab there is nothing to ask until a community is picked.
  const ready = coinsHere && (scope === 'everyone' || (!!picked && !!groups?.some((group) => group.id === picked)));

  const load = useCallback(async () => {
    if (!ready) return;
    const ask = ++asked.current;
    try {
      const list = await fetchRichList(scope, scope === 'community' ? picked : null, lastWeek);
      // Another board was asked for meanwhile, or the screen was closed: no need for the names.
      if (ask !== asked.current || !open.current) return;
      const people = await fetchCoinPeople(list.top.map((row) => row.userId));
      if (ask !== asked.current || !open.current) return;
      setBoard({ list, people });
      setProblem(null);
    } catch (error) {
      if (ask !== asked.current || !open.current) return;
      setBoard(undefined);
      setProblem(boardProblem(error));
    }
  }, [ready, scope, picked, lastWeek]);

  // Loads when the screen opens, when you switch board, and each time you come back (after sending coins).
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  // Every minute: the new time, and when the week has just ended while you were looking, the fresh board.
  // (A server answer without a readable week end – an older server – simply shows no countdown.)
  const weekEndTime = board && !lastWeek ? new Date(board.list.weekEnd).getTime() : NaN;
  const weekEnd = Number.isFinite(weekEndTime) ? weekEndTime : null;
  useEffect(() => {
    const tick = setInterval(() => {
      const time = Date.now();
      setNow(time);
      if (weekEnd !== null && time >= weekEnd && rolledFor.current !== weekEnd) {
        rolledFor.current = weekEnd;
        void load();
      }
    }, 60 * 1000);
    return () => clearInterval(tick);
  }, [weekEnd, load]);

  // Switching board: the old one goes away at once, so numbers from another board are never shown.
  function show(change: () => void) {
    Haptics.selectionAsync();
    asked.current++;
    setBoard(undefined);
    setProblem(null);
    change();
  }

  const back = (
    <Pressable onPress={() => router.back()} style={styles.back} hitSlop={10} accessibilityRole="button" accessibilityLabel="Go back">
      <Ionicons name="chevron-back" size={22} color={gold.text} />
    </Pressable>
  );

  // This server has no coins: nothing to show (the ways in are hidden too).
  if (!coinsHere) {
    return (
      <View style={[styles.fill, { paddingTop: insets.top + 8 }]}>
        <View style={styles.top}>{back}</View>
        <Text style={styles.note} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          The rich list isn’t here yet.
        </Text>
      </View>
    );
  }

  const top = board?.list.top ?? [];
  const podium = [2, 1, 3].map((rank) => top.find((row) => row.rank === rank) ?? null);
  const rows = top.filter((row) => row.rank > 3);
  const me = board?.list.me;
  const noCommunities = scope === 'community' && groups !== undefined && groups !== null && groups.length === 0;

  const openPerson = (id: string) => router.push(`/profile/${id}`);

  function podiumSpot(row: RichRow | null, place: number) {
    const first = place === 1;
    const person = row ? board?.people.get(row.userId) : undefined;
    const size = first ? 76 : 64;
    const shownName = row && row.userId === userId ? 'You' : nameOf(person);
    const inside = (
      <>
        {first ? <CrownIcon width={44} style={styles.crown} /> : null}
        <View style={[styles.ring, { width: size + 6, height: size + 6, borderRadius: (size + 6) / 2 }, first ? styles.ringFirst : place === 2 ? styles.ringSecond : styles.ringThird]}>
          {row ? <Avatar path={person?.avatar_path} name={nameOf(person)} size={size} /> : null}
        </View>
        <Text style={[styles.podiumName, first && styles.goldWords]} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          {row ? shownName : ' '}
        </Text>
        <View style={[styles.step, first ? styles.stepFirst : place === 2 ? styles.stepSecond : styles.stepThird]}>
          <Text style={[styles.stepNumber, first ? styles.goldWords : place === 3 ? styles.bronzeWords : null]} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
            {place}
          </Text>
          <Text style={styles.stepCoins} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
            {row ? coinText(row.given) : '–'}
          </Text>
        </View>
      </>
    );
    if (!row) {
      return (
        <View key={place} style={[styles.spot, styles.spotEmpty]}>
          {inside}
        </View>
      );
    }
    return (
      <Pressable
        key={place}
        style={({ pressed }) => [styles.spot, pressed && styles.pressed]}
        onPress={() => openPerson(row.userId)}
        accessibilityRole="button"
        accessibilityLabel={`Number ${place}: ${shownName}, ${coinText(row.given)} coins given. Open profile`}>
        {inside}
      </Pressable>
    );
  }

  return (
    <View style={[styles.fill, { paddingTop: insets.top + 8 }]}>
      <View style={styles.top}>
        {back}
        <Pressable
          onPress={() => show(() => setLastWeek((on) => !on))}
          style={[styles.small, lastWeek && styles.smallOn]}
          hitSlop={8}
          accessibilityRole="switch"
          accessibilityState={{ checked: lastWeek }}
          accessibilityLabel="Show last week's board">
          <Text style={[styles.smallWords, lastWeek && styles.smallWordsOn]} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
            Last week
          </Text>
        </Pressable>
      </View>

      <ScrollView
        contentContainerStyle={styles.page}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={async () => {
              setRefreshing(true);
              await load();
              if (open.current) setRefreshing(false);
            }}
            tintColor={gold.gold}
          />
        }>
        <Text style={styles.title} accessibilityRole="header" maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          Rich list
        </Text>
        <Text style={styles.under} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          {lastWeek
            ? 'Most coins given last week · final board'
            : `Most coins given this week${board && weekEnd !== null ? ` · ${resetsInText(board.list.weekEnd, now)}` : ''}`}
        </Text>
        {lastWeek ? (
          <Text style={styles.badgeLine} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
            {scope === 'everyone'
              ? 'Last week’s top 10 wear their badge this week'
              : 'Last week’s top 10 of Everyone wear their badge this week'}
          </Text>
        ) : null}

        {COMMUNITIES_SHOWN ? (
          <View style={styles.switch} accessibilityRole="tablist">
            {/* A "My school" tab goes here once the app has schools (the server refuses 'school' boards for now). */}
            {(['everyone', 'community'] as const).map((key) => {
              const on = key === scope;
              return (
                <Pressable
                  key={key}
                  style={[styles.tab, on && styles.tabOn]}
                  onPress={() => (on ? undefined : show(() => setScope(key)))}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: on }}>
                  <Text style={[styles.tabWords, on && styles.tabWordsOn]} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
                    {key === 'everyone' ? 'Everyone' : 'Community'}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {scope === 'community' && groups && groups.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.groups}>
            {groups.map((group) => {
              const on = group.id === picked;
              return (
                <Pressable
                  key={group.id}
                  style={[styles.group, on && styles.groupOn]}
                  onPress={() => (on ? undefined : show(() => setPicked(group.id)))}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  accessibilityLabel={`Rich list of ${group.name}`}>
                  <Text style={[styles.groupWords, on && styles.goldWords]} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
                    {group.name}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}

        {noCommunities ? (
          <View style={styles.message}>
            <Text style={styles.messageTitle} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
              You’re not in a community yet
            </Text>
            <Text style={styles.note} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
              Join one on Home, under Communities, and see who gives the most coins in it.
            </Text>
            <Pressable style={styles.outline} onPress={() => router.dismissTo({ pathname: '/', params: { page: 'home' } })} accessibilityRole="button">
              <Text style={styles.outlineWords} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
                Go to Communities
              </Text>
            </Pressable>
          </View>
        ) : scope === 'community' && groups === null ? (
          <View style={styles.message}>
            <Text style={styles.note} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
              Couldn’t load your communities.
            </Text>
            <Pressable style={styles.outline} onPress={() => setGroups(undefined)} accessibilityRole="button">
              <Text style={styles.outlineWords} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
                Retry
              </Text>
            </Pressable>
          </View>
        ) : problem ? (
          <View style={styles.message}>
            <Text style={styles.note} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
              {problem}
            </Text>
            <Pressable style={styles.outline} onPress={() => { setProblem(null); void load(); }} accessibilityRole="button">
              <Text style={styles.outlineWords} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
                Retry
              </Text>
            </Pressable>
          </View>
        ) : !board ? (
          <ActivityIndicator color={gold.gold} style={styles.loading} />
        ) : top.length === 0 ? (
          <View style={styles.message}>
            <Text style={styles.messageTitle} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
              {lastWeek ? 'Nobody gave coins last week' : 'Nobody has given coins yet this week – be the first'}
            </Text>
          </View>
        ) : (
          <>
            <View style={styles.podium}>{podium.map((row, index) => podiumSpot(row, [2, 1, 3][index]))}</View>
            <View style={styles.rows}>
              {rows.map((row) => {
                const person = board.people.get(row.userId);
                const mine = row.userId === userId;
                return (
                  <Pressable
                    key={row.userId}
                    style={({ pressed }) => [styles.row, mine && styles.rowMine, pressed && styles.pressed]}
                    onPress={() => openPerson(row.userId)}
                    accessibilityRole="button"
                    accessibilityLabel={`Number ${row.rank}: ${mine ? 'You' : nameOf(person)}, ${coinText(row.given)} coins given. Open profile`}>
                    <Text style={styles.rowRank} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
                      {row.rank}
                    </Text>
                    <Avatar path={person?.avatar_path} name={nameOf(person)} size={40} />
                    <Text style={styles.rowName} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
                      {mine ? 'You' : nameOf(person)}
                    </Text>
                    <Text style={styles.rowCoins} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
                      {coinText(row.given)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </>
        )}

        <Text style={styles.rule} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          Coins a friend sends straight back to you don’t count.
        </Text>
      </ScrollView>

      <View style={[styles.foot, { paddingBottom: insets.bottom + 12 }]}>
        {me ? (
          <View style={styles.you} accessible accessibilityLabel={me.rank ? `You are number ${me.rank} with ${coinText(me.given)} coins given` : undefined}>
            {me.rank ? (
              <>
                <Text style={styles.youRank} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
                  #{me.rank}
                </Text>
                <Text style={styles.youName} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
                  You
                </Text>
                <Text style={styles.youGiven} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
                  {coinText(me.given)} given
                </Text>
              </>
            ) : (
              <Text style={styles.youNothing} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
                {lastWeek ? 'You didn’t give any coins last week' : 'You haven’t given any coins this week'}
              </Text>
            )}
          </View>
        ) : null}
        <Pressable
          style={({ pressed }) => [styles.climb, pressed && styles.pressed]}
          onPress={() => router.push('/friends')}
          accessibilityRole="button"
          accessibilityHint="Opens your friends. Open a friend's profile to send coins.">
          <Text style={styles.climbWords} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
            Send coins to climb
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: gold.bg,
  },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 4,
  },
  back: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: gold.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  small: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: gold.border,
    backgroundColor: gold.card,
  },
  smallOn: {
    borderColor: gold.gold,
    backgroundColor: gold.cardGold,
  },
  smallWords: {
    fontSize: 13,
    fontWeight: '600',
    color: gold.textMuted,
  },
  smallWordsOn: {
    color: gold.gold,
  },
  page: {
    paddingHorizontal: 16,
    paddingBottom: 24,
  },
  title: {
    fontSize: 34,
    fontWeight: '800',
    color: gold.gold,
  },
  under: {
    marginTop: 4,
    fontSize: 14,
    color: gold.textMuted,
  },
  badgeLine: {
    marginTop: 4,
    fontSize: 13,
    color: gold.goldLight,
  },
  switch: {
    marginTop: 16,
    flexDirection: 'row',
    padding: 4,
    borderRadius: 999,
    backgroundColor: gold.card,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 10,
    borderRadius: 999,
  },
  tabOn: {
    backgroundColor: gold.gold,
  },
  tabWords: {
    fontSize: 15,
    fontWeight: '700',
    color: gold.textMuted,
  },
  tabWordsOn: {
    color: gold.onGold,
  },
  groups: {
    gap: 8,
    paddingTop: 12,
  },
  group: {
    maxWidth: 200,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: gold.border,
    backgroundColor: gold.card,
  },
  groupOn: {
    borderColor: gold.gold,
    backgroundColor: gold.cardGold,
  },
  groupWords: {
    fontSize: 14,
    fontWeight: '600',
    color: gold.text,
  },
  loading: {
    marginTop: 48,
  },
  message: {
    marginTop: 40,
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
  },
  messageTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: gold.text,
    textAlign: 'center',
  },
  note: {
    fontSize: 14,
    lineHeight: 20,
    color: gold.textMuted,
    textAlign: 'center',
  },
  outline: {
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: gold.gold,
  },
  outlineWords: {
    fontSize: 15,
    fontWeight: '700',
    color: gold.gold,
  },
  podium: {
    marginTop: 44,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
  },
  spot: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
  },
  spotEmpty: {
    opacity: 0.4,
  },
  crown: {
    marginBottom: -4,
    zIndex: 1,
  },
  ring: {
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  ringFirst: {
    borderColor: gold.gold,
  },
  ringSecond: {
    borderColor: '#D6D9E0',
  },
  ringThird: {
    borderColor: '#D97706',
  },
  podiumName: {
    marginTop: 6,
    marginBottom: 6,
    maxWidth: '100%',
    fontSize: 14,
    fontWeight: '700',
    color: gold.text,
  },
  step: {
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    backgroundColor: gold.card,
    paddingHorizontal: 4,
  },
  stepFirst: {
    height: 104,
    backgroundColor: gold.cardGold,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: gold.gold,
  },
  stepSecond: {
    height: 84,
  },
  stepThird: {
    height: 68,
  },
  stepNumber: {
    fontSize: 26,
    fontWeight: '800',
    color: '#D6D9E0',
  },
  stepCoins: {
    fontSize: 13,
    color: gold.text,
  },
  goldWords: {
    color: gold.gold,
  },
  bronzeWords: {
    color: '#D97706',
  },
  rows: {
    marginTop: 12,
    gap: 8,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: gold.border,
    backgroundColor: gold.card,
  },
  rowMine: {
    borderColor: gold.gold,
  },
  rowRank: {
    minWidth: 24,
    fontSize: 16,
    fontWeight: '700',
    color: gold.textMuted,
  },
  rowName: {
    flex: 1,
    minWidth: 0,
    fontSize: 16,
    color: gold.text,
  },
  rowCoins: {
    fontSize: 16,
    fontWeight: '700',
    color: gold.gold,
  },
  rule: {
    marginTop: 20,
    fontSize: 12,
    lineHeight: 17,
    color: gold.textMuted,
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.8,
  },
  foot: {
    paddingHorizontal: 16,
    paddingTop: 10,
    gap: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: gold.border,
    backgroundColor: gold.bg,
  },
  you: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: gold.goldDeep,
    backgroundColor: gold.cardGold,
  },
  youRank: {
    fontSize: 17,
    fontWeight: '800',
    color: gold.gold,
  },
  youName: {
    flex: 1,
    fontSize: 17,
    fontWeight: '700',
    color: gold.text,
  },
  youGiven: {
    fontSize: 15,
    color: gold.textMuted,
  },
  youNothing: {
    flex: 1,
    fontSize: 15,
    color: gold.textMuted,
    textAlign: 'center',
  },
  climb: {
    alignItems: 'center',
    paddingVertical: 16,
    borderRadius: 999,
    backgroundColor: gold.gold,
  },
  climbWords: {
    fontSize: 17,
    fontWeight: '800',
    color: gold.onGold,
  },
});
