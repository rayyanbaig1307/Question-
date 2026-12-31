import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { Bouncy } from '@/components/Bouncy';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { PostGrid } from '@/components/PostGrid';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useMe } from '@/lib/auth';
import { fetchKeeps, fetchKeptPosts, type Keep, type KeptPost } from '@/lib/keeps';
import { useMediaUrls } from '@/lib/media';
import { colors, font, pill, radius, space } from '@/theme';

type KeepsTab = 'kept' | 'saved';

const TABS: { key: KeepsTab; label: string; spoken: string }[] = [
  { key: 'kept', label: 'Kept', spoken: 'Photos and videos you kept from the editor' },
  { key: 'saved', label: 'Saved posts', spoken: 'Posts you saved' },
];

// A pill is 36 high: this much extra touch room above and below makes it 44 for your finger.
const HIT_SLOP = { top: 4, bottom: 4 };

// Keeps 📦 – only you can see it. Two pills on top:
//   Kept – everything you saved from the editor (a copy of your own photo or video).
//   Saved posts – posts you saved with "📦 Save to Keeps" in a post's ⋯ menu (lib/keeps.ts: a bookmark, not a copy).
export default function Keeps() {
  const { userId } = useMe();
  const { width } = useWindowDimensions();
  const [tab, setTab] = useState<KeepsTab>('kept');
  const [keeps, setKeeps] = useState<Keep[] | null>(null);
  const [saved, setSaved] = useState<KeptPost[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const urls = useMediaUrls((keeps ?? []).map((keep) => keep.poster_path ?? keep.media_path), { small: true });

  const loadSaved = useCallback(
    () =>
      fetchKeptPosts(userId)
        .then(setSaved)
        // An older server without saved posts: an empty list, not an error.
        .catch(() => setSaved((current) => current ?? [])),
    [userId],
  );

  useFocusEffect(
    useCallback(() => {
      fetchKeeps(userId)
        .then(setKeeps)
        .catch(() => setKeeps((current) => current ?? []));
      loadSaved();
    }, [userId, loadSaved]),
  );

  const size = (width - space.lg * 2 - 4) / 3;

  const pills = (
    <View style={styles.pills} accessibilityRole="tablist">
      {TABS.map((item) => {
        const selected = item.key === tab;
        return (
          <Bouncy
            key={item.key}
            style={[styles.pill, selected && styles.pillOn]}
            pressScale={0.94}
            hitSlop={HIT_SLOP}
            onPress={() => {
              if (selected) return;
              Haptics.selectionAsync();
              setTab(item.key);
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            aria-selected={selected}
            accessibilityLabel={item.spoken}>
            <Text style={[styles.pillText, selected && styles.pillTextOn]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
              {item.label}
            </Text>
          </Bouncy>
        );
      })}
    </View>
  );

  return (
    <View style={styles.fill}>
      <ScreenHeader title="Keeps 📦" />
      {pills}
      {tab === 'saved' ? (
        saved === null ? (
          <ActivityIndicator color={colors.accent} style={styles.loading} />
        ) : (
          <PostGrid
            posts={saved.map((row) => row.post)}
            header={
              saved.length > 0 ? (
                <Text style={[styles.hint, styles.savedHint]}>Only you can see what you saved. Nobody is told.</Text>
              ) : (
                <View />
              )
            }
            empty={
              <EmptyState
                emoji="📦"
                title="No saved posts yet"
                message="On any post, tap ••• and then “Save to Keeps”. If the post is deleted, it’s gone from here too."
              />
            }
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              loadSaved().finally(() => setRefreshing(false));
            }}
          />
        )
      ) : keeps === null ? (
        <ActivityIndicator color={colors.accent} style={styles.loading} />
      ) : (
        <FlatList
          data={keeps}
          numColumns={3}
          keyExtractor={(keep) => keep.id}
          contentContainerStyle={styles.grid}
          columnWrapperStyle={styles.row}
          ListHeaderComponent={
            keeps.length > 0 ? <Text style={styles.hint}>Only you can see these. Tap one to save it to Photos or post it.</Text> : undefined
          }
          ListEmptyComponent={
            <EmptyState
              emoji="📦"
              title="Nothing kept yet"
              message="In the editor, tap the ⬇️ button to keep a photo or video with all its stickers and filters.">
              <Button title="Open camera" icon="camera" onPress={() => router.dismissTo({ pathname: '/', params: { page: 'camera' } })} />
            </EmptyState>
          }
          renderItem={({ item }) => (
            <Pressable onPress={() => router.push(`/keeps/${item.id}`)} accessibilityLabel="Open this keep">
              <Image source={{ uri: urls[item.poster_path ?? item.media_path] }} style={{ width: size, height: size * 1.4 }} contentFit="cover" />
              {item.media_type === 'video' ? <Ionicons name="videocam" size={16} color={colors.white} style={styles.videoMark} /> : null}
            </Pressable>
          )}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  loading: {
    marginTop: space.xxl,
  },
  // With very big text the pills go onto a second line instead of being cut off.
  pills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingBottom: space.md,
  },
  pill: {
    minHeight: 36,
    paddingHorizontal: space.lg,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
  },
  pillOn: {
    backgroundColor: pill.bg,
  },
  pillText: {
    color: colors.textMuted,
    fontSize: 15,
    fontWeight: '700',
  },
  pillTextOn: {
    color: pill.text,
  },
  grid: {
    paddingHorizontal: space.lg,
    paddingBottom: space.xxl,
    gap: 2,
  },
  row: {
    gap: 2,
  },
  hint: {
    ...font.small,
    paddingBottom: space.sm,
  },
  savedHint: {
    paddingHorizontal: space.lg,
  },
  videoMark: {
    position: 'absolute',
    top: 6,
    right: 6,
    textShadowColor: 'rgba(0,0,0,0.6)',
    textShadowRadius: 4,
  },
});
