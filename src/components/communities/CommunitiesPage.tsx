import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { CommunityRow } from '@/components/communities/CommunityRow';
import { EmptyState } from '@/components/EmptyState';
import { useTabBarSpace } from '@/components/home/HomeTabBar';
import { SearchPill } from '@/components/ui/SearchPill';
import {
  COMMUNITY_TOPICS,
  fetchCommunities,
  fetchMyCommunities,
  type Community,
  type CommunityRole,
} from '@/lib/communities';
import { friendlyError } from '@/lib/errors';
import { colors, font, radius, space } from '@/theme';

// ---------------------------------------------------------------------------
// Home → Communities (the owner, 12 Dec 2026). From the top:
//   a search box (name or @handle), a row of topics (All, Gaming, Crypto…),
//   "Your communities" (the ones you're in – only when you aren't searching or picking a topic),
//   then "Discover": the biggest communities (or what matches the search / topic).
// A round + button at the bottom right makes a new one.
// It loads when it is first shown and again each time you come back to it (`visible`).
// ---------------------------------------------------------------------------

type Mine = { community: Community; role: CommunityRole }[];

export function CommunitiesPage({ me, visible }: { me: string; visible: boolean }) {
  const tabSpace = useTabBarSpace();
  const [search, setSearch] = useState('');
  const [topic, setTopic] = useState<string | null>(null);
  const [mine, setMine] = useState<Mine | null>(null);
  const [found, setFound] = useState<Community[] | null>(null);
  // false: this server doesn't have communities yet.
  const [here, setHere] = useState(true);
  const [failed, setFailed] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // Only the newest search's answer is used (typing fast sends several).
  const asked = useRef(0);

  const load = useCallback(async () => {
    const ask = ++asked.current;
    try {
      const [yours, list] = await Promise.all([fetchMyCommunities(me), fetchCommunities({ topic, search })]);
      if (ask !== asked.current) return;
      if (yours === null || list === null) {
        setHere(false);
        return;
      }
      setHere(true);
      setFailed(null);
      setMine(yours);
      setFound(list);
    } catch (error) {
      if (ask === asked.current) setFailed(friendlyError(error));
    }
  }, [me, topic, search]);

  // A short wait after typing, so a search isn't sent for every letter.
  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => void load(), search ? 300 : 0);
    return () => clearTimeout(timer);
  }, [visible, load, search]);

  async function refresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  const open = (community: Community) => router.push(`/communities/${community.id}`);
  const filtering = search.trim().length > 0 || topic !== null;
  const roleOf = new Map((mine ?? []).map((row) => [row.community.id, row.role]));

  if (!here) {
    return (
      <View style={styles.fill}>
        <EmptyState emoji="👥" title="Communities are coming soon" message="Find people who love the same things as you – games, music, making things and more." />
      </View>
    );
  }

  return (
    <View style={styles.fill}>
      <ScrollView
        contentContainerStyle={{ paddingBottom: tabSpace + space.xxl * 2 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} />}>
        <SearchPill value={search} onChangeText={setSearch} placeholder="Search communities" label="Search communities" style={styles.search} />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.topics} keyboardShouldPersistTaps="handled">
          {[{ key: null, label: 'All' }, ...COMMUNITY_TOPICS].map((t) => {
            const on = t.key === topic;
            return (
              <Pressable
                key={t.key ?? 'all'}
                onPress={() => {
                  Haptics.selectionAsync();
                  setTopic(t.key);
                }}
                style={[styles.topic, on && styles.topicOn]}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                accessibilityLabel={t.label}>
                <Text style={[styles.topicText, on && styles.topicTextOn]} maxFontSizeMultiplier={1.3}>
                  {t.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {failed && !found ? <Text style={styles.note}>{failed}</Text> : null}
        {found === null && !failed ? <ActivityIndicator color={colors.accent} style={styles.loading} /> : null}

        {!filtering && mine && mine.length > 0 ? (
          <>
            <Text style={styles.section} accessibilityRole="header">
              Your communities
            </Text>
            {mine.map((row) => (
              <CommunityRow key={row.community.id} community={row.community} role={row.role} onPress={() => open(row.community)} />
            ))}
          </>
        ) : null}

        {found ? (
          <>
            <Text style={styles.section} accessibilityRole="header">
              {filtering ? 'Results' : 'Discover'}
            </Text>
            {found.length === 0 ? (
              <Text style={styles.note}>
                {filtering ? 'No communities match that yet. Make one!' : 'No communities yet. Be the first to make one!'}
              </Text>
            ) : (
              found.map((community) => (
                <CommunityRow key={community.id} community={community} role={roleOf.get(community.id)} onPress={() => open(community)} />
              ))
            )}
          </>
        ) : null}
      </ScrollView>

      {/* + Make a community: a round button in the main color, bottom right (like X's post button). */}
      <Pressable
        onPress={() => router.push('/communities/new')}
        style={({ pressed }) => [styles.create, { bottom: tabSpace + space.lg }, pressed && styles.createPressed]}
        accessibilityRole="button"
        accessibilityLabel="Make a community">
        <Ionicons name="add" size={28} color={colors.onAccent} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
  search: {
    marginHorizontal: space.lg,
    marginTop: space.md,
  },
  topics: {
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  topic: {
    paddingHorizontal: space.md,
    minHeight: 34,
    justifyContent: 'center',
    borderRadius: radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  topicOn: {
    backgroundColor: colors.accent,
    borderColor: colors.accent,
  },
  topicText: {
    fontSize: 14,
    fontWeight: '500',
    color: colors.text,
  },
  topicTextOn: {
    color: colors.onAccent,
    fontWeight: '700',
  },
  section: {
    ...font.heading,
    paddingHorizontal: space.lg,
    paddingTop: space.lg,
    paddingBottom: space.xs,
  },
  note: {
    ...font.small,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  loading: {
    marginTop: space.xl,
  },
  create: {
    position: 'absolute',
    right: space.lg,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: colors.black,
    shadowOpacity: 0.3,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  createPressed: {
    opacity: 0.85,
  },
});
