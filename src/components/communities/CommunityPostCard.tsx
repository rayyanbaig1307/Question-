import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/Avatar';
import type { CommunityPost } from '@/lib/communities';
import { avatarUrl } from '@/lib/media';
import { timeAgo } from '@/lib/time';
import { colors, font, space } from '@/theme';

// One community post, like a post on X: the picture, "Name @username · 3h", the words, then thin reply and like
// buttons with their numbers, and ••• for Delete or Report. A thin line under it separates it from the next one.
// `onOpen`: tapping the post opens it with its replies (left out for the post at the top of its page).
// `onReply`: the reply button writes a reply to this post (or reply); without it, the button opens the post.
// 📷 A photo on the post shows under the words.
export function CommunityPostCard({ post, liked, onOpen, onReply, onLike, onMenu, onPerson }: {
  post: CommunityPost;
  liked: boolean;
  onOpen?: () => void;
  onReply?: () => void;
  onLike: (liked: boolean) => void;
  onMenu: () => void;
  onPerson: () => void;
}) {
  const name = post.author?.display_name || post.author?.username || 'Someone';
  return (
    <Pressable
      onPress={onOpen}
      disabled={!onOpen}
      style={({ pressed }) => [styles.card, pressed && onOpen ? styles.pressed : null]}
      accessibilityLabel={`${name}: ${post.body}${post.photo_path ? ' (photo)' : ''}`}>
      <Pressable onPress={onPerson} accessibilityRole="button" accessibilityLabel={`Open ${name}'s profile`} hitSlop={6}>
        <Avatar path={post.author?.avatar_path ?? null} name={name} size={40} />
      </Pressable>
      <View style={styles.main}>
        <View style={styles.top}>
          <Text style={styles.name} numberOfLines={1}>
            {name}
          </Text>
          <Text style={styles.meta} numberOfLines={1}>
            {post.author ? `@${post.author.username}` : ''} · {timeAgo(post.created_at)}
          </Text>
          <Pressable onPress={onMenu} hitSlop={10} accessibilityRole="button" accessibilityLabel="More" style={styles.more}>
            <Ionicons name="ellipsis-horizontal" size={16} color={colors.textMuted} />
          </Pressable>
        </View>
        {post.hidden ? <Text style={styles.hidden}>Hidden after reports – only you can see it</Text> : null}
        {post.body ? <Text style={styles.body}>{post.body}</Text> : null}
        {post.photo_path ? (
          <Image
            source={{ uri: avatarUrl(post.photo_path) ?? undefined }}
            style={styles.photo}
            contentFit="cover"
            transition={150}
            accessibilityLabel={`${name}'s photo`}
          />
        ) : null}
        <View style={styles.actions}>
          {onReply || onOpen ? (
            <Pressable
              onPress={onReply ?? onOpen}
              style={styles.action}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={`${post.reply_count} ${post.reply_count === 1 ? 'reply' : 'replies'}`}>
              <Ionicons name="chatbubble-outline" size={17} color={colors.textMuted} />
              <Text style={styles.count}>{post.reply_count > 0 ? post.reply_count : ''}</Text>
            </Pressable>
          ) : null}
          <Pressable
            onPress={() => onLike(!liked)}
            style={styles.action}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityState={{ selected: liked }}
            accessibilityLabel={liked ? `Unlike, ${post.like_count} likes` : `Like, ${post.like_count} likes`}>
            <Ionicons name={liked ? 'heart' : 'heart-outline'} size={17} color={liked ? colors.pink : colors.textMuted} />
            <Text style={[styles.count, liked && styles.countLiked]}>{post.like_count > 0 ? post.like_count : ''}</Text>
          </Pressable>
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  pressed: {
    backgroundColor: colors.cardPressed,
  },
  main: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  name: {
    ...font.body,
    fontWeight: '700',
    flexShrink: 1,
  },
  meta: {
    ...font.body,
    color: colors.textMuted,
    flexShrink: 1,
  },
  more: {
    marginLeft: 'auto',
    paddingLeft: space.sm,
  },
  hidden: {
    ...font.small,
    fontStyle: 'italic',
  },
  body: {
    ...font.body,
    lineHeight: 21,
  },
  photo: {
    width: '100%',
    aspectRatio: 4 / 3,
    borderRadius: 16,
    marginTop: space.xs,
    backgroundColor: colors.card,
  },
  actions: {
    flexDirection: 'row',
    gap: space.xxl,
    marginTop: space.xs,
  },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 28,
  },
  count: {
    ...font.small,
    minWidth: 12,
  },
  countLiked: {
    color: colors.pink,
  },
});
