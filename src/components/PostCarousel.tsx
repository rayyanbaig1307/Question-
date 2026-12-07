import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, type AccessibilityActionEvent, type ScrollViewInstance, type StyleProp, type ViewStyle } from 'react-native';

import { Bouncy } from '@/components/Bouncy';
import { VideoClip } from '@/components/VideoClipSafe';
import { ZoomableImage } from '@/components/ZoomableImage';
import { useMediaUrls } from '@/lib/media';
import { itemFiles, placeWords, postItems } from '@/lib/postItems';
import type { MediaFields } from '@/lib/types';
import { colors, space } from '@/theme';

// 📸📸 A post with several photos and videos: swipe sideways through them. Dots at the bottom show where you
// are, and "2/5" sits in the corner. Only the video you're looking at plays.
//
// Two looks:
// - in the feed (default): the frame has the shape you give it (`shape`, the first photo's shape); a photo of a
//   different shape is shown whole, on a soft blurred copy of itself;
// - `fill` (the full-screen post): it fills the space it's given, on black, and photos can be pinched to zoom.
export function PostCarousel({
  post,
  active,
  shape = 3 / 4,
  fill = false,
  quiet = false,
  onFirstShape,
  onPress,
  onLongPress,
  onDoubleTap,
  onIndex,
  style,
}: {
  post: MediaFields & { id: string; more?: unknown };
  // On screen right now (a video only plays then).
  active: boolean;
  // Feed look: the frame's width ÷ height.
  shape?: number;
  fill?: boolean;
  // 🎵 The post's song is playing: the videos stay silent and the speaker button is hidden.
  quiet?: boolean;
  // Told the first photo's real shape once it has loaded (the feed makes the card that shape).
  onFirstShape?: (shape: number) => void;
  onPress?: () => void;
  onLongPress?: () => void;
  // Full-screen look: a double tap on a photo (it likes the post).
  onDoubleTap?: () => void;
  // Told which one you're on (0 = the first).
  onIndex?: (index: number) => void;
  style?: StyleProp<ViewStyle>;
}) {
  const items = useMemo(() => postItems(post), [post]);
  const files = useMemo(() => items.map(itemFiles), [items]);
  const [index, setIndex] = useState(0);
  const [size, setSize] = useState({ width: 0, height: 0 });
  // Videos start without sound; tap the speaker to hear them.
  const [muted, setMuted] = useState(true);
  // A zoomed-in photo is dragged around, so swiping to the next one waits until it's back to normal.
  const [zoomed, setZoomed] = useState(false);
  const scroller = useRef<ScrollViewInstance>(null);
  const urls = useMediaUrls(
    files.flatMap((file) => [file.still, file.video, file.overlay]).filter((path): path is string => !!path),
  );
  const total = items.length;
  const current = Math.min(index, total - 1);
  const onVideo = items[current]?.media_type === 'video';

  function show(next: number) {
    const target = Math.min(Math.max(next, 0), total - 1);
    if (target === index) return;
    setIndex(target);
    setZoomed(false);
    onIndex?.(target);
  }

  // Screen readers: swipe up / down on "Photo 2 of 5" to go to the next / previous one.
  function onAccessibilityAction(event: AccessibilityActionEvent) {
    const next = event.nativeEvent.actionName === 'increment' ? current + 1 : event.nativeEvent.actionName === 'decrement' ? current - 1 : current;
    const target = Math.min(Math.max(next, 0), total - 1);
    scroller.current?.scrollTo({ x: target * size.width, animated: true });
    show(target);
  }

  return (
    <View
      style={[styles.frame, fill ? StyleSheet.absoluteFill : { aspectRatio: shape }, style]}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        if (width !== size.width || height !== size.height) setSize({ width, height });
      }}>
      {size.width > 0 ? (
        <ScrollView
          ref={scroller}
          horizontal
          pagingEnabled
          nestedScrollEnabled
          bounces={false}
          overScrollMode="never"
          showsHorizontalScrollIndicator={false}
          scrollEnabled={!zoomed}
          scrollEventThrottle={16}
          onScroll={(event) => show(Math.round(event.nativeEvent.contentOffset.x / size.width))}
          style={StyleSheet.absoluteFill}>
          {items.map((item, place) => {
            const file = files[place];
            const still = file.still ? urls[file.still] : undefined;
            const video = file.video ? urls[file.video] : undefined;
            // Only the one you're on and its neighbours are drawn (the rest wait, so nothing is fetched early).
            const near = Math.abs(place - current) <= 1;
            return (
              <Pressable
                key={item.media_path}
                style={{ width: size.width, height: size.height }}
                // A full-screen photo counts its own taps (a double tap likes the post), so they aren't counted twice.
                onPress={fill && item.media_type === 'photo' ? undefined : onPress}
                onLongPress={onLongPress}
                accessible={false}>
                {!near ? null : item.media_type === 'video' && video ? (
                  <>
                    {!fill && still ? <Image source={{ uri: still }} style={StyleSheet.absoluteFill} contentFit="cover" blurRadius={30} /> : null}
                    <VideoClip
                      uri={video}
                      posterUri={still}
                      overlayUri={file.overlay ? urls[file.overlay] : undefined}
                      contentFit={item.overlay_path ? 'cover' : 'contain'}
                      playing={active && place === current}
                      muted={muted || quiet}
                      // Only fetched while it's the one on screen, and kept on the phone once watched.
                      keepAs={file.video}
                      fetchOnlyWhilePlaying
                      style={StyleSheet.absoluteFill}
                    />
                  </>
                ) : still && fill && item.media_type === 'photo' ? (
                  // Pinch to zoom in; double-tap to like.
                  <ZoomableImage
                    uri={still}
                    cacheKey={item.media_path}
                    style={StyleSheet.absoluteFill}
                    onDoubleTap={onDoubleTap}
                    onZoomChange={(value) => place === current && setZoomed(value)}
                  />
                ) : still ? (
                  <>
                    {/* A soft, blurred copy fills the frame behind a photo of a different shape. */}
                    {fill || place === 0 ? null : (
                      <Image source={{ uri: still, cacheKey: item.media_path }} style={StyleSheet.absoluteFill} contentFit="cover" blurRadius={30} />
                    )}
                    <Image
                      source={{ uri: still, cacheKey: item.media_type === 'photo' ? item.media_path : undefined }}
                      style={StyleSheet.absoluteFill}
                      contentFit={place === 0 && !fill ? 'cover' : 'contain'}
                      transition={200}
                      recyclingKey={item.media_path}
                      onLoad={({ source }) => {
                        if (place === 0 && item.media_type === 'photo' && source.width > 0 && source.height > 0) {
                          onFirstShape?.(source.width / source.height);
                        }
                      }}
                    />
                  </>
                ) : (
                  <View style={[StyleSheet.absoluteFill, !fill && styles.loading]} />
                )}
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}

      {/* "2/5" in the corner. For a screen reader this is the handle: swipe up or down to change photo. */}
      <View
        style={styles.count}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={`${onVideo ? 'Video' : 'Photo'} ${current + 1} of ${total}`}
        accessibilityHint="Swipe up or down to see the others"
        accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
        onAccessibilityAction={onAccessibilityAction}>
        <Text style={styles.countText} maxFontSizeMultiplier={1.3}>
          {placeWords(current, total)}
        </Text>
      </View>

      <View style={styles.dots} pointerEvents="none">
        {items.map((item, place) => (
          <View key={item.media_path} style={[styles.dot, place === current && styles.dotOn]} />
        ))}
      </View>

      {onVideo && !quiet ? (
        <Bouncy
          style={styles.sound}
          pressScale={0.85}
          onPress={() => setMuted(!muted)}
          accessibilityLabel={muted ? 'Turn sound on' : 'Turn sound off'}>
          <Ionicons name={muted ? 'volume-mute' : 'volume-high'} size={18} color={colors.white} />
        </Bouncy>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    width: '100%',
    overflow: 'hidden',
    backgroundColor: colors.black,
  },
  loading: {
    backgroundColor: colors.card,
  },
  count: {
    position: 'absolute',
    top: space.md,
    right: space.md,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  countText: {
    color: colors.white,
    fontSize: 12,
    fontWeight: '700',
  },
  dots: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: space.md,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 5,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255,255,255,0.45)',
  },
  dotOn: {
    backgroundColor: colors.white,
  },
  sound: {
    position: 'absolute',
    right: space.md,
    bottom: space.md,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
