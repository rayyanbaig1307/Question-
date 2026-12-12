import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CommunityPostCard } from '@/components/communities/CommunityPostCard';
import { usePostActions } from '@/components/communities/usePostActions';
import { EmptyState } from '@/components/EmptyState';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useMe } from '@/lib/auth';
import {
  fetchCommunity,
  fetchCommunityThread,
  fetchMyCommunityLikes,
  type CommunityPost,
  type CommunityRole,
} from '@/lib/communities';
import { friendlyError } from '@/lib/errors';
import { colors, font, space } from '@/theme';

// One community post with its replies under it (oldest first), and a "Post your reply" bar at the bottom for
// members. Deleting the post itself goes back.
export default function CommunityThread() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { userId } = useMe();
  const insets = useSafeAreaInsets();
  const [post, setPost] = useState<CommunityPost | null | undefined>(undefined);
  const [replies, setReplies] = useState<CommunityPost[]>([]);
  const [role, setRole] = useState<CommunityRole | null>(null);
  const [liked, setLikedSet] = useState<Set<string>>(new Set());
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const thread = await fetchCommunityThread(id);
      setPost(thread.post);
      setReplies(thread.replies);
      if (thread.post) {
        const [found, likes] = await Promise.all([
          fetchCommunity(thread.post.community_id, userId),
          fetchMyCommunityLikes(userId, [thread.post.id, ...thread.replies.map((r) => r.id)]),
        ]);
        setRole(found.role);
        setLikedSet(likes);
      }
    } catch (error) {
      setProblem(friendlyError(error));
    }
  }, [id, userId]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const update = (postId: string, change: (p: CommunityPost) => CommunityPost) => {
    setPost((current) => (current && current.id === postId ? change(current) : current));
    setReplies((current) => current.map((r) => (r.id === postId ? change(r) : r)));
  };
  const actions = usePostActions({
    me: userId,
    role,
    update,
    removed: (postId) => {
      if (postId === id) {
        router.back();
        return;
      }
      setReplies((current) => current.filter((r) => r.id !== postId));
      update(id, (p) => ({ ...p, reply_count: Math.max(0, p.reply_count - 1) }));
    },
    setLiked: (postId, on) =>
      setLikedSet((current) => {
        const next = new Set(current);
        if (on) next.add(postId);
        else next.delete(postId);
        return next;
      }),
  });

  const card = (item: CommunityPost) => (
    <CommunityPostCard
      post={item}
      liked={liked.has(item.id)}
      onLike={(on) => actions.like(item, on)}
      onMenu={() => actions.menu(item)}
      onPerson={() => actions.person(item)}
    />
  );

  return (
    <View style={styles.fill}>
      <ScreenHeader title="Post" />
      {post === undefined ? (
        problem ? (
          <Text style={styles.note}>{problem}</Text>
        ) : (
          <ActivityIndicator color={colors.accent} style={styles.loading} />
        )
      ) : post === null ? (
        <EmptyState emoji="💨" title="This post is gone" message="It was deleted, or you can’t see it." />
      ) : (
        <>
          <FlatList
            data={replies}
            keyExtractor={(r) => r.id}
            ListHeaderComponent={
              <View>
                <Pressable onPress={() => router.push(`/communities/${post.community_id}`)} style={styles.back} accessibilityRole="link">
                  <Ionicons name="people-outline" size={14} color={colors.textMuted} />
                  <Text style={styles.backText}>Open the community</Text>
                </Pressable>
                {card(post)}
              </View>
            }
            ListEmptyComponent={<Text style={styles.note}>No replies yet.</Text>}
            contentContainerStyle={{ paddingBottom: space.xxl * 2 }}
            renderItem={({ item }) => card(item)}
          />
          {role ? (
            <Pressable
              onPress={() => router.push({ pathname: '/communities/compose', params: { community: post.community_id, reply: post.id } })}
              style={[styles.replyBar, { paddingBottom: insets.bottom + space.md }]}
              accessibilityRole="button"
              accessibilityLabel="Post your reply">
              <Text style={styles.replyText}>Post your reply</Text>
            </Pressable>
          ) : (
            <Text style={[styles.note, { paddingBottom: insets.bottom + space.md }]}>Join the community to reply.</Text>
          )}
        </>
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
    marginTop: space.xl,
  },
  back: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
  },
  backText: {
    ...font.small,
  },
  note: {
    ...font.small,
    textAlign: 'center',
    padding: space.lg,
  },
  replyBar: {
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
  },
  replyText: {
    ...font.body,
    color: colors.textMuted,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    borderRadius: 999,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    overflow: 'hidden',
  },
});
