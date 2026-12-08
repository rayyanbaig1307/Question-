import { Image } from 'expo-image';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router, useFocusEffect, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withSequence, withTiming } from 'react-native-reanimated';
import { StatusBar } from 'expo-status-bar';

import { Button } from '@/components/Button';
import { PostCarousel } from '@/components/PostCarousel';
import { SongLine, SongSound } from '@/components/FeedSong';
import { VideoClip } from '@/components/VideoClipSafe';
import { ZoomableImage } from '@/components/ZoomableImage';
import { Bouncy, usePop } from '@/components/Bouncy';
import { DareBackButton } from '@/components/DareBackButton';
import { DareTag, ForfeitTag } from '@/components/DareBanner';
import { HypeRating } from '@/components/HypeRating';
import { DropBadge } from '@/components/DropPill';
import { commentsLabel, DropLockAction, HEART_HIT_SLOP, LIKES_HIT_SLOP, likesLabel } from '@/components/FeedCard';
import { EmptyState } from '@/components/EmptyState';
import { IconButton } from '@/components/IconButton';
import { useOverlays } from '@/components/Overlays';
import { PlusStar } from '@/components/PlusStar';
import { SafeEdge } from '@/components/SafeEdge';
import { StoryAvatar } from '@/components/StoryAvatar';
import { useMe } from '@/lib/auth';
import { friendlyError } from '@/lib/errors';
import { fetchPostStats, setLiked, type PostStats } from '@/lib/feed';
import { fetchRelation } from '@/lib/friends';
import { fetchPostScreenshots, useContentScreenshots } from '@/lib/insights';
import { postMedia, useMyDrops } from '@/lib/drop';
import { isPostKept } from '@/lib/keeps';
import { useMediaUrls } from '@/lib/media';
import { isMultiPost } from '@/lib/postItems';
import { onOutboxDone } from '@/lib/outbox';
import { noteDropSeen } from '@/lib/peeks';
import { deletePost, fetchPost } from '@/lib/posts';
import { songOf } from '@/lib/songs';
import { Audio } from '@/lib/voice';
import { timeAgo } from '@/lib/time';
import type { PostWithAuthor } from '@/lib/types';
import { useKeepPost } from '@/lib/useKeepPost';
import { useSafetyActions } from '@/lib/useSafetyActions';
import { colors, font, space } from '@/theme';

// One post: the photo or video, with the likes, comments and caption in a panel underneath.
export default function PostViewer() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { userId } = useMe();
  const { showOptions, showToast } = useOverlays();
  // 📦 Is this post in your Keeps? (asked once the post is open; the ⋯ menu offers to save or remove it)
  const keepOption = useKeepPost();
  const [kept, setKept] = useState(false);
  useEffect(() => {
    let current = true;
    if (userId && id) isPostKept(userId, id).then((answer) => current && setKept(answer));
    return () => {
      current = false;
    };
  }, [userId, id]);
  const { report } = useSafetyActions();
  const [post, setPost] = useState<PostWithAuthor | null | undefined>(undefined);
  const [stats, setStats] = useState<PostStats | null>(null);
  // Someone else's drop stays blurry until you've posted your drop ("give a peek to get a peek").
  const myDrops = useMyDrops(userId, post);
  const files = post ? postMedia(post, userId, myDrops) : null;
  const locked = files?.locked ?? false;
  const urls = useMediaUrls([files?.still, files?.video, files?.overlay].filter((path): path is string => !!path));
  const uri = files?.still ? urls[files.still] : undefined;
  const videoUri = files?.video ? urls[files.video] : undefined;
  const likeButton = usePop();
  // The big heart that pops up over the post when you double-tap it.
  const heart = useSharedValue(0);
  const heartStyle = useAnimatedStyle(() => ({
    opacity: heart.get() > 0.05 ? Math.min(1, heart.get()) : 0,
    transform: [{ scale: heart.get() }],
  }));
  // The last tap on a video (a second one soon after is a double tap).
  const lastTap = useRef(0);
  // Long captions show 3 lines; tap to see it all.
  const [captionOpen, setCaptionOpen] = useState(false);
  // 🎵 The post's song plays while you're on this screen (it stops when you leave, or when you tap the speaker).
  const focused = useIsFocused();
  const song = post && !locked ? songOf(post) : null;
  // The song has the sound: the post's own video stays silent (two sounds at once is a mess).
  const videoQuiet = !!song && !!Audio;

  // Who Peeked: opening a friend's drop full screen counts as seeing it (if it's unlocked for you).
  const friendsDrop = !!post && post.drop_day !== null && post.user_id !== userId;
  useEffect(() => {
    if (friendsDrop && myDrops !== null) noteDropSeen(id, !locked);
  }, [friendsDrop, myDrops, locked, id]);

  // Loaded again when you come back to it (e.g. after editing the caption).
  useFocusEffect(
    useCallback(() => {
      fetchPost(id)
        .then(setPost)
        .catch(() => setPost(null));
    }, [id]),
  );

  // Hype rating: only the poster's friends can rate a dare.
  const [isFriend, setIsFriend] = useState(false);
  const posterId = post?.user_id ?? null;
  const hasVerdict = !!post?.dare_hype;
  useEffect(() => {
    if (!posterId || posterId === userId || !hasVerdict) return;
    fetchRelation(userId, posterId)
      .then((relation) => setIsFriend(relation.kind === 'friends'))
      .catch(() => {});
  }, [posterId, userId, hasVerdict]);

  // Likes and comment count – refreshed when you come back from the comments. While this screen is on top, a comment
  // you wrote that finished sending after you closed the comments (a slow signal) makes the 💬 number catch up too.
  // Only the newest ask counts, so an older answer never puts an older number back.
  const statsAsk = useRef(0);
  useFocusEffect(
    useCallback(() => {
      const ask = ++statsAsk.current;
      fetchPostStats(userId, id)
        .then((fresh) => {
          if (ask === statsAsk.current) setStats(fresh);
        })
        .catch(() => {});
      return onOutboxDone((job) => {
        if (job.owner !== userId || job.state !== 'sent' || job.what.kind !== 'comment' || job.what.postId !== id) return;
        const again = ++statsAsk.current;
        fetchPostStats(userId, id)
          .then((fresh) => {
            if (!fresh || again !== statsAsk.current) return;
            // Only the comment number: a like you just tapped stays as it is.
            setStats((shown) => (shown ? { ...shown, commentCount: fresh.commentCount } : fresh));
          })
          .catch(() => {});
      });
    }, [id, userId]),
  );

  async function toggleLike() {
    if (!stats) return;
    const liked = !stats.likedByMe;
    const before = stats;
    if (liked) {
      // A little buzz and a heart pop when you like something.
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      likeButton.pop();
    } else {
      Haptics.selectionAsync();
    }
    setStats({ ...stats, likedByMe: liked, likeCount: Math.max(0, stats.likeCount + (liked ? 1 : -1)) });
    try {
      await setLiked(userId, id, liked);
    } catch {
      // Undo the like only (the comment number may have changed meanwhile).
      setStats((shown) => (shown ? { ...shown, likedByMe: before.likedByMe, likeCount: before.likeCount } : shown));
    }
  }

  // ❤️ Double-tap the post to like it (like on Home): a big heart pops up. Liked already: it stays liked (the heart
  // button under the post takes it back).
  function doubleTapLike() {
    if (!post || locked) return;
    // Pops up, stays a moment, then fades away (timed steps only, so it always goes away).
    heart.set(withSequence(withTiming(1.15, { duration: 160 }), withTiming(1, { duration: 100 }), withDelay(900, withTiming(0, { duration: 250 }))));
    if (stats && !stats.likedByMe) void toggleLike();
    else Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
  }
  // A video has no zoom, so its taps are counted here.
  function tapVideo() {
    const now = Date.now();
    if (now - lastTap.current < 300) {
      lastTap.current = 0;
      doubleTapLike();
    } else {
      lastTap.current = now;
    }
  }

  const isMine = post?.user_id === userId;
  const author = post?.author;

  // 📸 A screenshot of someone else's post is recorded (they get a push; Peekaboo+ shows them who).
  useContentScreenshots('post', post?.id, !!post && !isMine && !locked);

  // On your own post: how many screenshots (tap to see who, with Peekaboo+).
  const [screenshots, setScreenshots] = useState(0);
  useFocusEffect(
    useCallback(() => {
      if (!isMine) return;
      let current = true;
      fetchPostScreenshots(id).then((found) => {
        if (current && found) setScreenshots(found.screenshots);
      });
      return () => {
        current = false;
      };
    }, [id, isMine]),
  );

  function openMenu() {
    if (!post || !author) return;
    if (isMine) {
      showOptions({
        options: [
          keepOption(post.id, kept, setKept),
          {
            label: 'Edit caption',
            onPress: () => router.push({ pathname: '/post-compose', params: { post: post.id } }),
          },
          {
            label: 'Delete post',
            destructive: true,
            onPress: () =>
              Alert.alert('Delete this post?', 'It will be gone from your profile for good.', [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Delete',
                  style: 'destructive',
                  onPress: async () => {
                    try {
                      await deletePost(post);
                      showToast('Post deleted 🗑️');
                      router.back();
                    } catch (error) {
                      Alert.alert('Could not delete', friendlyError(error));
                    }
                  },
                },
              ]),
          },
        ],
      });
    } else {
      showOptions({
        options: [
          keepOption(post.id, kept, setKept),
          {
            label: 'Report post',
            onPress: () => report({ user: author, contentType: 'post', contentId: post.id }),
          },
        ],
      });
    }
  }

  const authorName = author ? author.display_name || author.username : '';

  return (
    <View style={styles.fill}>
      <StatusBar style="light" />

      {/* Top bar: close, who posted it, and ••• */}
      <SafeEdge edge="top" style={styles.top}>
        <IconButton icon="close" label="Close" onPress={() => router.back()} />
        {author ? (
          <Pressable style={styles.author} onPress={() => router.push(`/profile/${author.id}`)}>
            <StoryAvatar person={author} size={36} />
            <View style={styles.authorText}>
              <View style={styles.authorNameLine}>
                <Text style={[styles.authorName, styles.authorNameText]} numberOfLines={1}>
                  {authorName}
                </Text>
                <PlusStar userId={author.id} name={authorName} />
              </View>
              {/* 🎵 The post's song, right under the name (as on Home). */}
              {song ? <SongLine song={song} onDark /> : null}
              <Text style={styles.authorMeta} numberOfLines={1}>
                @{author.username} · {post ? timeAgo(post.created_at) : ''}
              </Text>
              {post?.drop_day && post.drop_late_seconds !== null ? (
                <DropBadge lateSeconds={post.drop_late_seconds} />
              ) : null}
            </View>
          </Pressable>
        ) : (
          <View style={styles.author} />
        )}
        {post ? <IconButton icon="ellipsis-horizontal" label="More" onPress={openMenu} /> : null}
      </SafeEdge>

      {/* The photo or video, fitted in the space between the top bar and the panel. */}
      <View style={styles.media}>
        {post === undefined ? (
          <ActivityIndicator style={styles.fill} color={colors.accent} size="large" />
        ) : post === null ? (
          <View style={[styles.fill, styles.center]}>
            <EmptyState emoji="💨" title="This post is gone" message="It was deleted, or you can't see it anymore." />
          </View>
        ) : locked ? (
          <View style={[styles.fill, styles.center]}>
            {uri ? <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" blurRadius={30} /> : null}
            <View style={styles.lockedShade} />
            {files?.lock === 'group' ? (
              <>
                <Text style={styles.lockedEmoji}>👯</Text>
                <Text style={styles.lockedTitle}>Waiting on your group 👀</Text>
                <Text style={styles.lockedText}>This drop shows once everyone in your group has posted.</Text>
                <Button title="See my groups" icon="people" onPress={() => router.push('/groups')} />
              </>
            ) : (
              <>
                <Text style={styles.lockedEmoji}>🙈</Text>
                <Text style={styles.lockedTitle}>Give a peek to get a peek 👀</Text>
                <DropLockAction
                  text="Post your Peekaboo drop to see this one."
                  waitingText="Post today's drop when it goes off to see this one."
                />
              </>
            )}
          </View>
        ) : isMultiPost(post) ? (
          // 📸📸 Several photos and videos: swipe sideways. Photos zoom with a pinch; a double tap likes the post.
          <PostCarousel post={post} fill active quiet={videoQuiet} onPress={tapVideo} onDoubleTap={doubleTapLike} />
        ) : videoUri ? (
          <Pressable style={StyleSheet.absoluteFill} onPress={tapVideo} accessible={false}>
            <VideoClip
              uri={videoUri}
              posterUri={uri}
              overlayUri={files?.overlay ? urls[files.overlay] : undefined}
              contentFit={post.overlay_path ? 'cover' : 'contain'}
              playing
              muted={videoQuiet}
              // Kept on the phone once watched (the same copy the feed uses).
              keepAs={files?.video}
              style={StyleSheet.absoluteFill}
            />
          </Pressable>
        ) : uri ? (
          // Pinch to zoom in; double-tap to like it.
          <ZoomableImage uri={uri} cacheKey={post.media_path} style={StyleSheet.absoluteFill} onDoubleTap={doubleTapLike} />
        ) : (
          <ActivityIndicator style={styles.fill} color={colors.accent} size="large" />
        )}
        {song && videoQuiet ? (
          // 🔊 The song plays by itself; the speaker in the corner turns it off and on.
          <SongSound url={song.previewUrl} active={focused} />
        ) : null}
        <Animated.View style={[styles.bigHeart, heartStyle]} pointerEvents="none">
          <Ionicons name="heart" size={110} color={colors.pink} />
        </Animated.View>
      </View>

      {/* Under the photo, in its own panel: ❤️ and 💬, dare tags, then the caption (like Instagram). */}
      {post ? (
        <SafeEdge edge="bottom" style={styles.panel}>
          {stats ? (
            <View style={styles.actions}>
              <View style={styles.action}>
                <Bouncy
                  pressScale={0.85}
                  onPress={toggleLike}
                  hitSlop={HEART_HIT_SLOP}
                  accessibilityLabel={stats.likedByMe ? 'Unlike' : 'Like'}>
                  <Animated.View style={likeButton.style}>
                    <Ionicons
                      name={stats.likedByMe ? 'heart' : 'heart-outline'}
                      size={28}
                      color={stats.likedByMe ? colors.pink : colors.white}
                    />
                  </Animated.View>
                </Bouncy>
                {/* A tap on the number shows who liked it. */}
                <Pressable
                  onPress={() => router.push(`/likes/${post.id}`)}
                  hitSlop={LIKES_HIT_SLOP}
                  accessibilityRole="button"
                  accessibilityLabel={likesLabel(stats.likeCount)}
                  accessibilityHint="Shows who liked it">
                  <Text style={styles.count}>{stats.likeCount}</Text>
                </Pressable>
              </View>
              <Pressable
                style={styles.action}
                onPress={() => router.push(`/comments/${post.id}`)}
                accessibilityRole="button"
                accessibilityLabel={commentsLabel(stats.commentCount)}
                accessibilityHint="Opens the comments">
                <Ionicons name="chatbubble-outline" size={26} color={colors.white} />
                <Text style={styles.count}>{stats.commentCount}</Text>
              </Pressable>
            </View>
          ) : null}
          {post.dare_day ? <DareTag day={post.dare_day} /> : null}
          {post.dare_day && isFriend && post.user_id !== userId && post.author ? (
            <DareBackButton person={{ id: post.user_id, name: post.author.display_name || post.author.username }} />
          ) : null}
          {post.forfeit_text ? <ForfeitTag text={post.forfeit_text} /> : null}
          {post.dare_hype ? (
            <HypeRating
              key={`${isFriend}`}
              postId={post.id}
              hype={post.dare_hype}
              canVote={isFriend && post.user_id !== userId}
              onDark
            />
          ) : null}
          {post.caption ? (
            <Text
              style={styles.caption}
              numberOfLines={captionOpen ? undefined : 3}
              onPress={() => setCaptionOpen((open) => !open)}>
              <Text style={styles.captionName}>{authorName} </Text>
              {post.caption}
            </Text>
          ) : null}
          {post.peek_stats ? (
            <Pressable
              style={styles.peeked}
              onPress={() => router.push(`/peekers/${post.id}`)}
              accessibilityLabel="See who peeked">
              <Text style={styles.peekedText}>
                👀 {post.peek_stats.revealed} peeked · {post.peek_stats.passed} scrolled past ›
              </Text>
            </Pressable>
          ) : null}
          {isMine && screenshots > 0 ? (
            <Pressable
              style={styles.peeked}
              onPress={() => router.push(`/screenshots/${post.id}`)}
              accessibilityLabel="See who took screenshots">
              <Text style={styles.peekedText}>
                📸 {screenshots} {screenshots === 1 ? 'screenshot' : 'screenshots'} ›
              </Text>
            </Pressable>
          ) : null}
        </SafeEdge>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bigHeart: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  peeked: {
    alignSelf: 'flex-start',
    paddingHorizontal: space.md,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(0,0,0,0.5)',
    borderWidth: 1,
    borderColor: colors.purple,
  },
  peekedText: {
    color: colors.white,
    fontWeight: '800',
    fontSize: 13,
  },
  lockedShade: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(11,11,16,0.4)',
  },
  lockedEmoji: {
    fontSize: 56,
  },
  lockedTitle: {
    color: colors.white,
    fontSize: 22,
    fontWeight: '900',
    textAlign: 'center',
    marginTop: space.sm,
  },
  lockedText: {
    color: colors.white,
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
    marginBottom: space.lg,
  },
  fill: {
    flex: 1,
    backgroundColor: colors.black,
  },
  center: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
  },
  authorText: {
    flex: 1,
  },
  media: {
    flex: 1,
    overflow: 'hidden',
  },
  author: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  authorNameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  authorNameText: {
    flexShrink: 1,
  },
  authorName: {
    ...font.body,
    color: colors.white,
    fontWeight: '800',
  },
  authorMeta: {
    ...font.small,
    color: 'rgba(255,255,255,0.8)',
  },
  panel: {
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.md,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    backgroundColor: '#17171f',
  },
  actions: {
    flexDirection: 'row',
    gap: space.xl,
  },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  count: {
    ...font.body,
    color: colors.white,
    fontWeight: '800',
  },
  caption: {
    ...font.body,
    color: colors.white,
    fontSize: 16,
    lineHeight: 22,
  },
  captionName: {
    fontWeight: '900',
  },
});
