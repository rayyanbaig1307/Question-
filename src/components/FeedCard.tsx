import { AudienceTag } from '@/components/AudienceTag';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import Animated, {
  FadeOut,
  useAnimatedStyle,
  ZoomIn,
  useSharedValue,
  withDelay,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { Button } from '@/components/Button';
import { Bouncy, usePop } from '@/components/Bouncy';
import { DareBackButton } from '@/components/DareBackButton';
import { DareTag, ForfeitTag } from '@/components/DareBanner';
import { HypeRating } from '@/components/HypeRating';
import { PostCarousel } from '@/components/PostCarousel';
import { PostSong } from '@/components/PostSong';
import { VideoClip } from '@/components/VideoClipSafe';
import { PlusStar } from '@/components/PlusStar';
import { StoryAvatar } from '@/components/StoryAvatar';
import { dropNotYetAt, dropStatus, lateLabel, type DropLock } from '@/lib/drop';
import type { FeedPost } from '@/lib/feed';
import { isMultiPost } from '@/lib/postItems';
import { songOf } from '@/lib/songs';
import { timeAgo } from '@/lib/time';
import { colors, font, radius, space } from '@/theme';

// Each photo's shape (width ÷ height), remembered so cards don't jump when you scroll back.
const shapes = new Map<string, number>();

// The round sound button on a video, and the row of dots under a post with several photos
// (components/PostCarousel.tsx draws the same ones): the song pill on the picture keeps clear of both.
const SOUND_BUTTON = 34;
const DOTS_HEIGHT = 6;

// One post in the feed: who posted it and when ("41m · On time" for a drop), the whole photo (nothing cut off)
// with rounded corners, then the like + comment buttons with their numbers, and the caption. Double-tap the photo
// to like it. A post with a song has a small "♫ Song · Artist" pill on the picture (tap it to hear the song). On
// your own drop, a "peeked" pill on the right shows how many friends looked at it.
export function FeedCard({
  post,
  url,
  videoUrl,
  overlayUrl,
  active = false,
  onScreen = false,
  lock = null,
  onLike,
  onMenu,
  canVote = false,
  canDareBack = false,
  bestie = false,
}: {
  post: FeedPost;
  // The photo's link (for a video: its still picture) – or, while `locked`, the link of its tiny blurry preview.
  url: string | undefined;
  // Videos: the video itself and its text/sticker layer.
  videoUrl?: string;
  overlayUrl?: string;
  // On screen right now (videos only play then).
  active?: boolean;
  // 🎵 This card is on screen right now, video or not (its song stops when it scrolls away).
  onScreen?: boolean;
  // Peek to see: someone's drop you can't see yet – until you've posted your drop ('drop'; it opens every
  // drop until the next day's drop goes off), or until everyone in a Group Peek you share has posted ('group').
  lock?: DropLock;
  onLike: (like: boolean) => void;
  onMenu: () => void;
  // Hype rating on a friend's dare: you can rate it (not your own, not strangers').
  canVote?: boolean;
  // A friend's dare post: show "Dare them back" (sends a dare to your chat with them).
  canDareBack?: boolean;
  // 💗 This is the newest post of one of your pinned besties, put first on Home (lib/besties.ts).
  bestie?: boolean;
}) {
  const lastTap = useRef(0);
  const locked = lock !== null;
  const [shape, setShape] = useState(() => shapes.get(post.media_path) ?? 3 / 4);
  // Remember when this card goes from locked to unlocked, to play the reveal animation once.
  const [wasLocked, setWasLocked] = useState(locked);
  const [justUnlocked, setJustUnlocked] = useState(false);
  const isVideo = post.media_type === 'video';
  // Videos start without sound; tap the speaker to hear them.
  const [muted, setMuted] = useState(true);
  // 🎵 The song picked for this post, if any (not shown on a post you can't see yet).
  const song = locked ? null : songOf(post);
  // Is that song playing right now? (The pill says so – also when it stops by itself, e.g. the post scrolled away.)
  const [songOn, setSongOn] = useState(false);
  function songChanged(playing: boolean) {
    setSongOn(playing);
    // Two sounds at once is a mess: the video goes quiet when the song starts.
    if (playing) setMuted(true);
  }
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();
  // A video with text/stickers is shown in the full-screen shape it was decorated in, so they line up.
  const cardShape = isVideo && post.overlay_path ? screenWidth / screenHeight : shape;
  // 📸📸 Several photos and videos in one post: swipe sideways through them (components/PostCarousel.tsx).
  const multi = !locked && isMultiPost(post);
  if (locked !== wasLocked) {
    setWasLocked(locked);
    if (wasLocked && !locked) setJustUnlocked(true);
  }
  useEffect(() => {
    if (justUnlocked) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  }, [justUnlocked]);
  const heart = useSharedValue(0);
  const likeButton = usePop();
  const author = post.author;
  const name = author ? author.display_name || author.username : 'Someone';
  // A drop: "On time", or how late it was ("Late by 3h"). Nothing for other posts.
  const late = post.drop_day && post.drop_late_seconds !== null ? lateLabel(post.drop_late_seconds) : null;

  function tapPhoto() {
    if (locked) return;
    const now = Date.now();
    if (now - lastTap.current < 300) {
      // Double tap → like + a big heart pops up.
      lastTap.current = 0;
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
      // Pops up, stays a moment, then fades away (about 1.5 seconds in all). Timed steps only, so it always
      // goes away – a bouncy spring could keep it on screen.
      heart.set(
        withSequence(
          withTiming(1.15, { duration: 160 }),
          withTiming(1, { duration: 100 }),
          withDelay(900, withTiming(0, { duration: 250 })),
        ),
      );
      if (!post.likedByMe) {
        likeButton.pop();
        onLike(true);
      }
    } else {
      lastTap.current = now;
    }
  }

  const heartStyle = useAnimatedStyle(() => ({
    opacity: heart.get() > 0.05 ? Math.min(1, heart.get()) : 0,
    transform: [{ scale: heart.get() }],
  }));

  return (
    <View style={styles.card}>
      <View style={styles.header}>
        <Pressable
          style={styles.author}
          onPress={() => author && router.push(`/profile/${author.id}`)}
          accessibilityRole="button"
          accessibilityLabel={`Open ${name}'s profile`}>
          <StoryAvatar person={author} size={40} />
          <View style={styles.authorText}>
            <View style={styles.nameLine}>
              <Text style={styles.name} numberOfLines={1}>
                {name}
              </Text>
              {/* The gold "⭐ Plus" badge, as on their profile (nothing for everyone else). */}
              <PlusStar userId={author?.id} name={name} />
            </View>
            <View style={styles.meta}>
              {/* "41m", and for a drop "41m · On time" (green) or "41m · Late by 3h". */}
              <Text style={styles.time}>
                {timeAgo(post.created_at)}
                {late ? ' · ' : null}
                {late ? <Text style={late.onTime ? styles.onTime : undefined}>{late.text}</Text> : null}
              </Text>
              {/* 💗 One of your pinned besties (only you see this). */}
              {bestie ? <Text style={styles.bestieTag}>💗 Bestie</Text> : null}
              {/* ⭐ / 🔒 Not for all friends: close friends, or only the people the poster ticked. */}
              <AudienceTag audience={post.audience} ownerId={post.user_id} style={styles.closeTag} />
            </View>
          </View>
        </Pressable>
        <Pressable onPress={onMenu} hitSlop={11} accessibilityRole="button" accessibilityLabel="More">
          <Ionicons name="ellipsis-horizontal" size={22} color={colors.textMuted} />
        </Pressable>
      </View>

      {/* The picture. Not one block for a screen reader: it reaches the buttons on the picture (sound, the song,
          Open camera on a locked drop) one by one. Liking has its own ♡ button below. */}
      <Pressable
        onPress={tapPhoto}
        onLongPress={locked ? undefined : () => router.push(`/post/${post.id}`)}
        accessible={false}
        style={styles.photoWrap}>
        {locked ? (
          // Blurry preview + "give a peek to get a peek" until you've posted your own drop.
          <Animated.View exiting={FadeOut.duration(400)} style={[styles.photo, styles.locked, { aspectRatio: shape }]}>
            {url ? (
              <Image
                source={{ uri: url, cacheKey: post.blur_path ?? undefined }}
                style={StyleSheet.absoluteFill}
                contentFit="cover"
                blurRadius={25}
                onLoad={({ source }) => {
                  // The tiny preview has the same shape as the real photo.
                  if (source.width > 0 && source.height > 0 && !shapes.has(post.media_path)) {
                    setShape(source.width / source.height);
                  }
                }}
              />
            ) : null}
            <View style={styles.lockedShade} />
            {lock === 'group' ? (
              <View style={styles.lockedContent}>
                <Text style={styles.lockedEmoji}>👯</Text>
                <Text style={styles.lockedTitle}>Waiting on your group 👀</Text>
                <Text style={styles.lockedText}>{name}&apos;s drop shows once everyone in your group has posted.</Text>
                <Button title="See my groups" icon="people" small onPress={() => router.push('/groups')} />
              </View>
            ) : (
              <View style={styles.lockedContent}>
                <Text style={styles.lockedEmoji}>🙈</Text>
                <Text style={styles.lockedTitle}>Give a peek to get a peek 👀</Text>
                <DropLockAction
                  text={`Post your Peekaboo drop to see ${name}'s.`}
                  waitingText={`Post today's drop when it goes off to see ${name}'s.`}
                  small
                />
              </View>
            )}
          </Animated.View>
        ) : multi ? (
          <PostCarousel
            post={post}
            active={active}
            // The frame has the first one's shape – never taller than a phone screen or flatter than a wide photo.
            shape={Math.min(Math.max(cardShape, 9 / 16), 1.91)}
            onFirstShape={(real) => {
              shapes.set(post.media_path, real);
              setShape(real);
            }}
            onPress={tapPhoto}
            onLongPress={() => router.push(`/post/${post.id}`)}
            // While the song plays, its videos stay silent and their sound button hides (as on the opened post).
            quiet={songOn}
          />
        ) : isVideo && videoUrl ? (
          <Animated.View entering={justUnlocked ? ZoomIn.springify().damping(12) : undefined}>
            <VideoClip
              uri={videoUrl}
              posterUri={url}
              overlayUri={overlayUrl}
              playing={active}
              muted={muted}
              // Only fetched while it's the post on screen, and kept on the phone once watched.
              keepAs={post.media_path}
              fetchOnlyWhilePlaying
              style={[styles.photo, { aspectRatio: cardShape }]}
            />
            <Bouncy
              style={styles.sound}
              pressScale={0.85}
              // 34 wide plus 5 on each side = 44 for your finger.
              hitSlop={5}
              onPress={() => setMuted(!muted)}
              accessibilityRole="button"
              accessibilityLabel={muted ? 'Turn sound on' : 'Turn sound off'}>
              <Ionicons name={muted ? 'volume-mute' : 'volume-high'} size={18} color={colors.white} />
            </Bouncy>
          </Animated.View>
        ) : url ? (
          <Animated.View entering={justUnlocked ? ZoomIn.springify().damping(12) : undefined}>
          <Image
            source={{ uri: url, cacheKey: post.media_path }}
            style={[styles.photo, { aspectRatio: shape }]}
            contentFit="cover"
            transition={200}
            recyclingKey={post.id}
            onLoad={({ source }) => {
              // Once we know the photo's real shape, make the card exactly that shape.
              if (source.width > 0 && source.height > 0) {
                const real = source.width / source.height;
                shapes.set(post.media_path, real);
                setShape(real);
              }
            }}
          />
          </Animated.View>
        ) : (
          <View style={[styles.photo, styles.loading, { aspectRatio: shape }]} />
        )}
        <Animated.View style={[styles.bigHeart, heartStyle]} pointerEvents="none">
          <Ionicons name="heart" size={110} color={colors.pink} />
        </Animated.View>
        {song ? (
          // 🎵 The post's song, bottom left on the picture: tap it to hear it (it stops when the post scrolls away).
          // A video goes quiet for it. It keeps clear of the sound button, and of the dots under several photos.
          <View
            style={[styles.songSpot, (isVideo || multi) && styles.songBesideSound, multi && styles.songAboveDots]}
            pointerEvents="box-none">
            <PostSong chip song={song} active={onScreen} onToggle={songChanged} />
          </View>
        ) : null}
      </Pressable>

      <View style={styles.actions}>
        <View style={styles.action}>
          <Bouncy
            pressScale={0.85}
            hitSlop={HEART_HIT_SLOP}
            onPress={() => {
              if (post.likedByMe) {
                Haptics.selectionAsync();
              } else {
                // A little buzz and a heart pop when you like something.
                Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
                likeButton.pop();
              }
              onLike(!post.likedByMe);
            }}
            accessibilityRole="button"
            accessibilityLabel={post.likedByMe ? 'Unlike' : 'Like'}
            accessibilityValue={{ text: likesLabel(post.likeCount) }}>
            <Animated.View style={likeButton.style}>
              <Ionicons
                name={post.likedByMe ? 'heart' : 'heart-outline'}
                size={28}
                color={post.likedByMe ? colors.pink : colors.text}
              />
            </Animated.View>
          </Bouncy>
          {/* The numbers sit next to their buttons, the same as on the full-screen photo. A tap on the likes number
              shows who liked it. */}
          <Pressable
            onPress={() => router.push(`/likes/${post.id}`)}
            hitSlop={LIKES_HIT_SLOP}
            accessibilityRole="button"
            accessibilityLabel={likesLabel(post.likeCount)}
            accessibilityHint="Shows who liked it">
            <Text style={styles.actionCount} maxFontSizeMultiplier={1.3}>
              {post.likeCount}
            </Text>
          </Pressable>
        </View>
        <Bouncy
          style={styles.action}
          pressScale={0.85}
          hitSlop={8}
          onPress={() => router.push(`/comments/${post.id}`)}
          accessibilityRole="button"
          accessibilityLabel={commentsLabel(post.commentCount)}
          accessibilityHint="Opens the comments">
          <Ionicons name="chatbubble-outline" size={26} color={colors.text} />
          <Text style={styles.actionCount} maxFontSizeMultiplier={1.3}>
            {post.commentCount}
          </Text>
        </Bouncy>
        {post.peek_stats ? (
          // Your own drop: how many people peeked, on the right (only you see this). A tap shows who.
          // Nobody else's posts have this number, so nothing is shown there.
          <Bouncy
            style={styles.peeked}
            pressScale={0.94}
            hitSlop={PEEKED_HIT_SLOP}
            onPress={() => router.push(`/peekers/${post.id}`)}
            accessibilityRole="button"
            accessibilityLabel={peekedLabel(post.peek_stats.revealed)}
            accessibilityHint="Shows who peeked">
            <Ionicons name="eye-outline" size={16} color={colors.pink} />
            <Text style={styles.peekedText} numberOfLines={1} maxFontSizeMultiplier={1.3}>
              {post.peek_stats.revealed} peeked
            </Text>
          </Bouncy>
        ) : null}
      </View>

      {post.dare_day ? <DareTag day={post.dare_day} /> : null}
      {post.dare_day && canDareBack && post.author ? (
        <DareBackButton person={{ id: post.user_id, name: post.author.display_name || post.author.username }} />
      ) : null}
      {post.forfeit_text ? <ForfeitTag text={post.forfeit_text} /> : null}
      {post.dare_hype ? (
        <HypeRating
          // Fresh numbers from the server start it over.
          key={`${post.dare_hype.iconic}-${post.dare_hype.mid}-${post.dare_hype.unhinged}-${post.dare_hype.mine}`}
          postId={post.id}
          hype={post.dare_hype}
          canVote={canVote}
        />
      ) : null}
      {post.caption ? (
        <Text style={styles.caption}>
          <Text style={styles.captionName}>{name} </Text>
          {post.caption}
        </Text>
      ) : null}
    </View>
  );
}

// ♡ and its number are two buttons side by side (the heart likes, the number shows who liked): extra touch room
// around each, but not over the other one.
export const HEART_HIT_SLOP = { top: 8, bottom: 8, left: 8, right: 2 };
export const LIKES_HIT_SLOP = { top: 12, bottom: 12, left: 2, right: 12 };

// The "peeked" pill is 36 high: this much extra touch room above and below makes it 44 for your finger.
const PEEKED_HIT_SLOP = { top: 4, bottom: 4 };

// What a screen reader says for the "peeked" pill on your own drop: "Nobody peeked yet", "1 person peeked" or
// "5 people peeked".
export function peekedLabel(count: number): string {
  if (count <= 0) return 'Nobody peeked yet';
  return count === 1 ? '1 person peeked' : `${count} people peeked`;
}

// What a screen reader says with the ♡ button: "No likes yet", "1 like" or "5 likes".
export function likesLabel(count: number): string {
  if (count <= 0) return 'No likes yet';
  return count === 1 ? '1 like' : `${count} likes`;
}

// What a screen reader says for the 💬 button: "No comments yet", "1 comment" or "5 comments".
export function commentsLabel(count: number): string {
  if (count <= 0) return 'No comments yet';
  return count === 1 ? '1 comment' : `${count} comments`;
}

// The bottom of a "Give a peek to get a peek" card: the camera button, or – before today's drop has gone off
// (from midnight until the notification) – when it goes off. In that time a drop can't be posted (yesterday's is
// over and today's hasn't happened), so the camera button only led to "Your drop didn't post".
// It reads the clock, so the React Compiler must not keep an old answer ('use no memo'), and it redraws by itself when
// today's drop goes off (and again after midnight): a card that said "Today's drop is at 5:13 PM" turns into Open camera
// without leaving Home. (The wait is at most 30 minutes at a time, then it looks again.)
export function DropLockAction({ text, waitingText, small = false }: { text: string; waitingText: string; small?: boolean }) {
  'use no memo';
  const notYetAt = dropNotYetAt();
  const [, redraw] = useState(0);
  useEffect(() => {
    const now = Date.now();
    const status = dropStatus(new Date(now));
    const today = new Date(now);
    const nextChange =
      status.kind === 'waiting'
        ? status.at.getTime()
        : new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1).getTime();
    const timer = setTimeout(() => redraw((n) => n + 1), Math.min(Math.max(nextChange - now, 0) + 1000, 30 * 60_000));
    return () => clearTimeout(timer);
  });
  if (notYetAt) {
    return (
      <>
        <Text style={styles.lockedText}>{waitingText}</Text>
        <Text style={styles.lockedText}>⏰ Today&apos;s drop is at {notYetAt}</Text>
      </>
    );
  }
  return (
    <>
      <Text style={styles.lockedText}>{text}</Text>
      <Button
        title="Open camera"
        icon="camera"
        small={small}
        onPress={() => router.push({ pathname: '/camera', params: { drop: '1' } })}
      />
    </>
  );
}

const styles = StyleSheet.create({
  bestieTag: {
    paddingHorizontal: space.sm,
    paddingVertical: 1,
    borderRadius: radius.pill,
    backgroundColor: colors.pink,
    color: colors.white,
    fontSize: 11,
    fontWeight: '900',
    overflow: 'hidden',
  },
  closeTag: {
    paddingHorizontal: space.sm,
    paddingVertical: 1,
    borderRadius: radius.pill,
    backgroundColor: colors.green,
    color: colors.black,
    fontSize: 11,
    fontWeight: '900',
    overflow: 'hidden',
  },
  // The "18 peeked" pill at the right end of the row under the picture (marginLeft: 'auto' pushes it there).
  peeked: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 36,
    marginLeft: 'auto',
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    backgroundColor: colors.card,
  },
  peekedText: {
    ...font.small,
    color: colors.text,
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  card: {
    gap: space.md,
    paddingBottom: space.xl,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  author: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  authorText: {
    flex: 1,
  },
  nameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  name: {
    ...font.body,
    fontWeight: '800',
    flexShrink: 1,
  },
  // The time and the small labels after it. With big text they go onto a second line instead of being cut off.
  meta: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    columnGap: space.sm,
    rowGap: 2,
  },
  time: {
    ...font.small,
  },
  // "On time" on a drop: green (a darker green in Light mode, so it is easy to read).
  onTime: {
    color: colors.greenText,
    fontWeight: '700',
  },
  photoWrap: {
    borderRadius: radius.lg,
    overflow: 'hidden',
  },
  photo: {
    width: '100%',
  },
  loading: {
    backgroundColor: colors.card,
  },
  sound: {
    position: 'absolute',
    right: space.md,
    bottom: space.md,
    width: SOUND_BUTTON,
    height: SOUND_BUTTON,
    borderRadius: SOUND_BUTTON / 2,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Where the song pill sits: the bottom left corner of the picture. (The pill is only as wide as its words.)
  songSpot: {
    position: 'absolute',
    left: space.md,
    right: space.md,
    bottom: space.md,
  },
  // A video has its sound button in the bottom right corner: the pill stops before it.
  songBesideSound: {
    right: space.md + SOUND_BUTTON + space.sm,
  },
  // Several photos have their dots along the bottom: the pill sits just above them.
  songAboveDots: {
    bottom: space.md + DOTS_HEIGHT + space.sm,
  },
  locked: {
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lockedShade: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(11,11,16,0.35)',
  },
  lockedContent: {
    alignItems: 'center',
    gap: space.sm,
    padding: space.xl,
  },
  lockedEmoji: {
    fontSize: 44,
  },
  lockedTitle: {
    color: colors.white,
    fontSize: 20,
    fontWeight: '900',
    textAlign: 'center',
    textShadowColor: 'rgba(0,0,0,0.5)',
    textShadowRadius: 6,
  },
  lockedText: {
    color: colors.white,
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
    marginBottom: space.sm,
    textShadowColor: 'rgba(0,0,0,0.5)',
    textShadowRadius: 6,
  },
  bigHeart: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // ♡ and 💬 on the left, the "peeked" pill on the right. With very big text or huge numbers the row wraps.
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    columnGap: space.xl,
    rowGap: space.sm,
    minHeight: 36,
  },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  actionCount: {
    ...font.body,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  caption: {
    ...font.body,
    lineHeight: 22,
  },
  captionName: {
    fontWeight: '800',
  },
});
