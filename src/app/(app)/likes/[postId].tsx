import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/Avatar';
import { EmptyState } from '@/components/EmptyState';
import { PlusStar } from '@/components/PlusStar';
import { ScreenHeader } from '@/components/ScreenHeader';
import { fetchLikers, type Liker } from '@/lib/feed';
import { usePlusFor } from '@/lib/plus';
import { timeAgo } from '@/lib/time';
import { colors, font, radius, space } from '@/theme';

// ❤️ Who liked a post: tap the number next to the heart. Newest likes first; tap someone to open their profile.
export default function Likes() {
  const { postId } = useLocalSearchParams<{ postId: string }>();
  const [likers, setLikers] = useState<Liker[] | null>(null);
  const [failed, setFailed] = useState(false);
  // ⭐ Who has Peekaboo+ among them: one question for all of them (lib/plus.ts).
  usePlusFor((likers ?? []).map((liker) => liker.user_id));

  useFocusEffect(
    useCallback(() => {
      fetchLikers(postId)
        .then((rows) => {
          setLikers(rows);
          setFailed(false);
        })
        .catch(() => {
          setFailed(true);
          setLikers((current) => current ?? []);
        });
    }, [postId]),
  );

  return (
    <View style={styles.fill}>
      <ScreenHeader title="Liked by" />
      {likers === null ? (
        <ActivityIndicator style={styles.loading} color={colors.accent} />
      ) : (
        <FlatList
          data={likers}
          keyExtractor={(liker) => liker.user_id}
          contentContainerStyle={styles.content}
          ListEmptyComponent={
            failed ? (
              <EmptyState emoji="📶" title="Couldn't load the likes" message="Check your signal and open this again." />
            ) : (
              <EmptyState emoji="🤍" title="No likes yet" message="When someone likes this post, they'll show up here." />
            )
          }
          renderItem={({ item }) => {
            const name = item.user.display_name || item.user.username;
            return (
              <Pressable
                style={styles.row}
                onPress={() => router.push(`/profile/${item.user_id}`)}
                accessibilityRole="button"
                accessibilityLabel={`${name}, liked ${timeAgo(item.created_at)}`}
                accessibilityHint="Opens their profile">
                <Avatar path={item.user.avatar_path} name={name} size={44} />
                <View style={styles.names}>
                  <View style={styles.nameLine}>
                    <Text style={[styles.name, styles.nameText]} numberOfLines={1}>
                      {name}
                    </Text>
                    {/* The gold "⭐ Plus" pill, as everywhere a name shows. */}
                    <PlusStar userId={item.user_id} name={name} />
                  </View>
                  <Text style={styles.when} numberOfLines={1}>
                    @{item.user.username} · {timeAgo(item.created_at)}
                  </Text>
                </View>
                <Text style={styles.emoji}>❤️</Text>
              </Pressable>
            );
          }}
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
  content: {
    padding: space.lg,
    gap: space.sm,
    flexGrow: 1,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.card,
    padding: space.md,
    borderRadius: radius.md,
  },
  names: {
    flex: 1,
  },
  nameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  nameText: {
    flexShrink: 1,
  },
  name: {
    ...font.body,
    fontWeight: '800',
  },
  when: {
    ...font.small,
  },
  emoji: {
    fontSize: 20,
  },
});
