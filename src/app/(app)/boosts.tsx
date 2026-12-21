import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BOOST_MAX_GROW, GoldButton } from '@/components/boost/BoostBits';
import { CoinIcon } from '@/components/coins/CoinArt';
import { GoldHeader } from '@/components/coins/GoldHeader';
import { coinsWord, coinText, fetchMyBoosts, gold, useCoinsHere, type Boost } from '@/lib/coins';
import { timeAgo } from '@/lib/time';
import { radius, space } from '@/theme';

// ---------------------------------------------------------------------------
// 🚀 My boosts: every boost you paid for, newest first – how many people have seen the post so far out of how
// many you paid for ("312 of 500 people"), what it cost, and whether it is still running. Tap one to open the post.
// ---------------------------------------------------------------------------

// A boost is finished when the server has ended it, or everyone you paid for has seen it.
const isFinished = (boost: Boost) => boost.endedAt !== null || boost.peopleShown >= boost.peoplePaid;

export default function MyBoostsScreen() {
  const insets = useSafeAreaInsets();
  const coinsHere = useCoinsHere();
  // null = still loading.
  const [boosts, setBoosts] = useState<Boost[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(
    () =>
      fetchMyBoosts().then(
        (found) => {
          setBoosts(found);
          setFailed(false);
        },
        () => setFailed(true),
      ),
    [],
  );
  useEffect(() => {
    if (!coinsHere) return;
    fetchMyBoosts().then(
      (found) => setBoosts(found),
      () => setFailed(true),
    );
  }, [coinsHere]);

  async function refresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  if (!coinsHere) {
    return (
      <View style={styles.page}>
        <GoldHeader title="My boosts" />
        <Text style={styles.note} maxFontSizeMultiplier={BOOST_MAX_GROW}>
          Boosts aren’t available yet.
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.page}>
      <GoldHeader title="My boosts" />
      <FlatList
        data={boosts ?? []}
        keyExtractor={(boost) => boost.id}
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.xl }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={gold.gold} />}
        ListEmptyComponent={
          boosts === null && !failed ? (
            <ActivityIndicator color={gold.gold} style={styles.loading} />
          ) : failed ? (
            <View style={styles.empty}>
              <Text style={styles.note} maxFontSizeMultiplier={BOOST_MAX_GROW}>
                Couldn’t load your boosts. Check your internet and try again.
              </Text>
              <GoldButton title="Try again" onPress={() => void load()} />
            </View>
          ) : (
            <View style={styles.empty}>
              <Text style={styles.emptyEmoji}>🚀</Text>
              <Text style={styles.emptyTitle} maxFontSizeMultiplier={BOOST_MAX_GROW}>
                No boosts yet
              </Text>
              <Text style={styles.note} maxFontSizeMultiplier={BOOST_MAX_GROW}>
                Open one of your posts, tap ⋯ and pick “🚀 Boost” to show it to more people.
              </Text>
            </View>
          )
        }
        renderItem={({ item }) => <BoostRow boost={item} />}
      />
    </View>
  );
}

// One boost: the progress bar, the numbers, the price and whether it is running.
function BoostRow({ boost }: { boost: Boost }) {
  const finished = isFinished(boost);
  const part = boost.peoplePaid > 0 ? Math.min(1, boost.peopleShown / boost.peoplePaid) : 0;
  const progress = `${coinText(boost.peopleShown)} of ${coinText(boost.peoplePaid)} people`;
  const postId = boost.postId;
  return (
    <Pressable
      onPress={postId ? () => router.push(`/post/${postId}`) : undefined}
      disabled={!postId}
      accessibilityRole="button"
      accessibilityLabel={`${progress} have seen it. ${coinsWord(boost.coins)} paid. ${finished ? 'Finished' : 'Running'}.`}
      accessibilityHint={postId ? 'Opens the post' : undefined}
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}>
      <View style={styles.rowTop}>
        <Text style={styles.progressText} maxFontSizeMultiplier={BOOST_MAX_GROW}>
          {progress}
        </Text>
        <Text style={[styles.state, finished ? styles.stateDone : styles.stateRunning]} maxFontSizeMultiplier={BOOST_MAX_GROW}>
          {finished ? 'Finished' : 'Running'}
        </Text>
      </View>
      <View
        style={styles.bar}
        accessibilityRole="progressbar"
        accessibilityValue={{ min: 0, max: boost.peoplePaid, now: boost.peopleShown }}>
        <View style={[styles.barFill, { width: `${Math.round(part * 100)}%` }]} />
      </View>
      <View style={styles.rowBottom}>
        <CoinIcon size={16} />
        <Text style={styles.paid} maxFontSizeMultiplier={BOOST_MAX_GROW}>
          {coinsWord(boost.coins)} paid · {timeAgo(boost.createdAt)}
        </Text>
        {postId ? <Ionicons name="chevron-forward" size={16} color={gold.textMuted} /> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: {
    flex: 1,
    backgroundColor: gold.bg,
  },
  content: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    gap: space.md,
    flexGrow: 1,
  },
  loading: {
    marginTop: space.xxl,
  },
  empty: {
    gap: space.md,
    paddingTop: space.xl,
  },
  emptyEmoji: {
    fontSize: 48,
    textAlign: 'center',
  },
  emptyTitle: {
    color: gold.text,
    fontSize: 20,
    fontWeight: '800',
    textAlign: 'center',
  },
  note: {
    color: gold.textMuted,
    fontSize: 15,
    lineHeight: 21,
    textAlign: 'center',
    paddingHorizontal: space.lg,
  },
  row: {
    gap: space.sm,
    padding: space.lg,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: gold.border,
    backgroundColor: gold.card,
  },
  rowPressed: {
    opacity: 0.8,
  },
  rowTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  progressText: {
    flexShrink: 1,
    color: gold.text,
    fontSize: 17,
    fontWeight: '800',
  },
  state: {
    paddingHorizontal: space.sm,
    paddingVertical: 2,
    borderRadius: radius.pill,
    fontSize: 12,
    fontWeight: '800',
    overflow: 'hidden',
  },
  stateRunning: {
    backgroundColor: gold.gold,
    color: gold.onGold,
  },
  stateDone: {
    backgroundColor: gold.border,
    color: gold.textMuted,
  },
  bar: {
    height: 8,
    borderRadius: 4,
    backgroundColor: gold.border,
    overflow: 'hidden',
  },
  barFill: {
    height: 8,
    borderRadius: 4,
    backgroundColor: gold.gold,
  },
  rowBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  paid: {
    flex: 1,
    color: gold.textMuted,
    fontSize: 13,
  },
});
