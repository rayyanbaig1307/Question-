import { Canvas, Picture, createPicture, type SkPicture } from '@shopify/react-native-skia';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { GestureDetector, usePanGesture, usePinchGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withDecay,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN, scheduleOnUI } from 'react-native-worklets';

import { Avatar } from '@/components/Avatar';
import { BIGGEST, MOST_TILT, clampSize, clampTilt, dragged, facing, gridOnBall, groupNearby, landOnBall, nameShows, onGlobe, placeAt, stars } from '@/lib/globeMath';
import { colors, radius, space } from '@/theme';

import { LABELS, LAND } from './globeData';
import { paintGlobe, paintSpace, type Disposable } from './globePaint';

// ---------------------------------------------------------------------------
// The drawn 3D globe 🌍 on the friend map: a round Earth in space that you spin with a finger and pinch bigger
// or smaller. Country names and your friends' bubbles sit on it and go round with it. Tap a place (or a bubble)
// and the normal map opens right there.
//
// The ball itself is drawn with Skia on the drawing thread (globePaint.ts); the names and bubbles are normal
// views on top, moved by the same numbers. It needs Skia, so never import this file directly: use
// GlobeViewSafe.tsx (it only loads this where Skia is in the app).
// ---------------------------------------------------------------------------

export type GlobePerson = {
  id: string;
  latitude: number;
  longitude: number;
  name: string;
  avatarPath?: string | null;
  me?: boolean;
  // Down now 🟢
  down?: boolean;
};

export type GlobeSpot = { latitude: number; longitude: number };

export type GlobeProps = {
  // Everyone with a spot on the map (you first, if you're on it).
  people: GlobePerson[];
  // The place that faces you when the globe opens.
  start: GlobeSpot;
  // Room taken at the top (the title) and at the bottom (the card): the ball sits in the middle of what is left.
  clearTop: number;
  clearBottom: number;
  // You tapped a place (or pinched all the way in): open the normal map there. `close`: a bubble (zoom right in).
  onGo: (spot: GlobeSpot, close: boolean) => void;
  // The drawing failed: the map shows its normal look instead.
  onBroken: () => void;
};

// Worked out once, the first time the globe is opened.
const LAND_ON_BALL = landOnBall(LAND);
const GRID_ON_BALL = gridOnBall();
const STARS = stars(90);

// One full turn takes this long while the globe spins by itself (until you touch it).
const SPIN_MS = 150_000;
// Pinched this big, the normal map opens at the place facing you.
const DIVE_AT = BIGGEST - 0.1;
// A tap this close to a bubble's middle counts as that bubble.
const BUBBLE_TAP = 30;
// After a pinch, taps are ignored for this long (two fingers lifting can look like a tap).
const PINCH_QUIET_MS = 500;
const NAME_WIDTH = 130;
const BUBBLE_WIDTH = 104;
const FACE = 34;
const RING = FACE + 6;

function nowMs(): number {
  'worklet';
  return Date.now();
}

// Lets go of Skia objects made for one drawing, newest first (the garbage collector is too slow for these).
function freeAll(things: Disposable[]) {
  'worklet';
  for (let i = things.length - 1; i >= 0; i--) {
    try {
      things[i].dispose();
    } catch {
      // Already gone: nothing more to do.
    }
  }
  things.length = 0;
}

function freePicture(picture: SkPicture | null) {
  'worklet';
  if (!picture) return;
  try {
    picture.dispose();
  } catch {
    // Already gone: nothing more to do.
  }
}

type Ball = { cx: number; cy: number; r: number };

// A country's name, on its spot on the ball. It fades out near the edge and is gone round the back.
// (Not under the title at the top or the card at the bottom, when the ball is pinched big: `room` is what is free.)
function CountryName({ name, lat, lng, rank, lat0, lng0, scale, ball, room }: {
  name: string;
  lat: number;
  lng: number;
  rank: number;
  lat0: SharedValue<number>;
  lng0: SharedValue<number>;
  scale: SharedValue<number>;
  ball: SharedValue<Ball>;
  room: SharedValue<{ from: number; to: number }>;
}) {
  const style = useAnimatedStyle(() => {
    const at = onGlobe(lat, lng, lat0.get(), lng0.get());
    const now = ball.get();
    const y = now.cy - at.y * now.r;
    const free = room.get();
    const show = nameShows(rank, scale.get()) && y > free.from && y < free.to ? facing(at.z) : 0;
    return {
      opacity: show * 0.95,
      transform: [{ translateX: now.cx + at.x * now.r - NAME_WIDTH / 2 }, { translateY: y - 8 }],
    };
  });
  return (
    <Animated.Text style={[styles.name, style]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
      {name}
    </Animated.Text>
  );
}

type Group = { latitude: number; longitude: number; people: GlobePerson[] };

// "You", "Sam", "Sam +2".
function groupName(group: Group): string {
  const first = group.people[0].me ? 'You' : group.people[0].name;
  return group.people.length > 1 ? `${first} +${group.people.length - 1}` : first;
}

// A friend's bubble (or one bubble for friends who are close together), on its spot on the ball.
function Bubble({ group, lat0, lng0, ball, onOpen }: {
  group: Group;
  lat0: SharedValue<number>;
  lng0: SharedValue<number>;
  ball: SharedValue<Ball>;
  onOpen: () => void;
}) {
  const { latitude, longitude } = group;
  const style = useAnimatedStyle(() => {
    const at = onGlobe(latitude, longitude, lat0.get(), lng0.get());
    const now = ball.get();
    const show = facing(at.z);
    return {
      opacity: show,
      // Round the back it is moved right off the screen, so a screen reader doesn't land on it.
      transform: [{ translateX: show > 0 ? now.cx + at.x * now.r - BUBBLE_WIDTH / 2 : -9999 }, { translateY: now.cy - at.y * now.r - RING / 2 }],
    };
  });
  const head = group.people[0];
  const more = group.people.length - 1;
  const anyDown = group.people.some((person) => person.down);
  const who = head.me ? 'You' : head.name;
  return (
    <Animated.View
      style={[styles.bubble, style]}
      pointerEvents="none"
      accessible
      accessibilityRole="button"
      accessibilityLabel={more > 0 ? `${who} and ${more} more. Opens the map here.` : `${who}. Opens the map here.`}
      accessibilityActions={[{ name: 'activate' }]}
      onAccessibilityAction={onOpen}
      onAccessibilityTap={onOpen}>
      <View style={[styles.ring, head.me ? styles.ringMe : null, anyDown ? styles.ringDown : null]}>
        <Avatar path={head.avatarPath} name={who} size={FACE} />
        {more > 0 ? (
          <View style={styles.more}>
            <Text style={styles.moreText} allowFontScaling={false}>
              +{more}
            </Text>
          </View>
        ) : null}
      </View>
      <View style={styles.tag}>
        <Text style={styles.tagText} numberOfLines={1} maxFontSizeMultiplier={1.3}>
          {groupName(group)}
        </Text>
      </View>
    </Animated.View>
  );
}

export function GlobeView({ people, start, clearTop, clearBottom, onGo, onBroken }: GlobeProps) {
  const still = useReducedMotion();
  // Always the newest ones, whenever a tap comes.
  const goAction = useRef(onGo);
  const brokenAction = useRef(onBroken);
  useEffect(() => {
    goAction.current = onGo;
    brokenAction.current = onBroken;
  }, [onGo, onBroken]);

  // Friends who are close together share a bubble (you first).
  const groups = useMemo(() => groupNearby(people), [people]);
  const groupsNow = useRef(groups);
  useEffect(() => {
    groupsNow.current = groups;
  }, [groups]);
  // Where the bubbles are, for the taps (they are read off the main thread).
  const bubbleSpots = useSharedValue<GlobeSpot[]>([]);
  useEffect(() => {
    bubbleSpots.set(groups.map((group) => ({ latitude: group.latitude, longitude: group.longitude })));
  }, [groups, bubbleSpots]);

  // (Each of these stays the very same function, so the drawing and the gestures are not set up again and again.)
  const goToSpot = useCallback((latitude: number, longitude: number) => goAction.current({ latitude, longitude }, false), []);
  const goToBubble = useCallback((index: number) => {
    const group = groupsNow.current[index];
    if (group) goAction.current({ latitude: group.latitude, longitude: group.longitude }, true);
  }, []);
  const reportBroken = useCallback(() => brokenAction.current(), []);

  // How big the view is, the place facing you, and how far it is pinched.
  const size = useSharedValue({ width: 0, height: 0 });
  const lat0 = useSharedValue(clampTilt(start.latitude));
  const lng0 = useSharedValue(start.longitude);
  const scale = useSharedValue(1);
  // Opening: the ball grows a little and fades in.
  const shown = useSharedValue(0);
  const top = useSharedValue(clearTop);
  const bottom = useSharedValue(clearBottom);
  const pinchedAt = useSharedValue(0);
  const broken = useSharedValue(false);

  useEffect(() => {
    top.set(withTiming(clearTop, { duration: 250 }));
    bottom.set(withTiming(clearBottom, { duration: 250 }));
  }, [clearTop, clearBottom, top, bottom]);

  useEffect(() => {
    shown.set(withTiming(1, { duration: 450, easing: Easing.out(Easing.cubic) }));
    // It turns slowly by itself until you touch it (not with "Reduce motion" on).
    if (!still) lng0.set(withRepeat(withTiming(lng0.get() + 360, { duration: SPIN_MS, easing: Easing.linear }), -1, false));
    return () => {
      cancelAnimation(lng0);
      cancelAnimation(lat0);
    };
  }, [still, shown, lng0, lat0]);

  // Where the ball is on screen and how big, right now.
  const ball = useDerivedValue<Ball>(() => {
    const { width, height } = size.get();
    const free = Math.max(0, height - top.get() - bottom.get());
    // It fills the free room, but never gets tiny on a small phone with a tall card (it then tucks behind the card).
    const base = Math.max(Math.min(width * 0.46, free * 0.5), Math.min(width * 0.3, 110));
    return { cx: width / 2, cy: top.get() + free / 2, r: base * scale.get() * (0.82 + 0.18 * shown.get()) };
  });

  // The part of the screen between the title and the card (country names only show there).
  const room = useDerivedValue(() => ({ from: top.get() + 6, to: size.get().height - bottom.get() - 8 }));

  const picture = useDerivedValue(() =>
    createPicture((canvas) => {
      const { width, height } = size.get();
      const now = ball.get();
      const lat = lat0.get();
      const lng = lng0.get();
      if (broken.get() || !(width > 0 && height > 0)) return;
      const trash: Disposable[] = [];
      try {
        paintSpace(canvas, width, height, now.cx, now.cy, STARS, lng, trash);
        paintGlobe(canvas, now.cx, now.cy, now.r, lat, lng, LAND_ON_BALL, GRID_ON_BALL, trash);
      } catch (error) {
        // An error on the drawing thread would close the whole app: stop drawing and show the normal map instead.
        broken.set(true);
        console.warn('The globe failed to draw', error);
        scheduleOnRN(reportBroken);
      } finally {
        freeAll(trash);
      }
    }),
  );
  // The drawing made 2 frames ago is let go of (never the newest: the screen may still be reading the one before).
  const spare = useSharedValue<SkPicture | null>(null);
  useAnimatedReaction(
    () => picture.get(),
    (next, prev) => {
      if (next === prev) return;
      const old = spare.get();
      spare.set(prev ?? null);
      if (old && old !== next && old !== prev) freePicture(old);
    },
  );
  useEffect(
    () => () => {
      scheduleOnUI(() => {
        'worklet';
        const old = spare.get();
        spare.set(null);
        freePicture(old);
        const newest = picture.get();
        if (newest !== old) freePicture(newest);
      });
    },
    [spare, picture],
  );

  function stopSpinning() {
    'worklet';
    cancelAnimation(lng0);
    cancelAnimation(lat0);
  }

  // One finger: spin it. Let go while moving and it glides on a little.
  const pan = usePanGesture({
    onBegin: () => {
      'worklet';
      stopSpinning();
    },
    onUpdate: (event) => {
      'worklet';
      const next = dragged(lat0.get(), lng0.get(), event.changeX, event.changeY, ball.get().r);
      lat0.set(next.lat0);
      lng0.set(next.lng0);
    },
    onDeactivate: (event) => {
      'worklet';
      const perPoint = 180 / (Math.PI * Math.max(1, ball.get().r));
      lng0.set(withDecay({ velocity: -event.velocityX * perPoint, deceleration: 0.996 }));
      lat0.set(withDecay({ velocity: event.velocityY * perPoint, deceleration: 0.996, clamp: [-MOST_TILT, MOST_TILT] }));
    },
  });

  // Two fingers: bigger or smaller. Pinched all the way in, the normal map opens at the place facing you.
  const pinch = usePinchGesture({
    onBegin: () => {
      'worklet';
      stopSpinning();
      pinchedAt.set(nowMs());
    },
    onUpdate: (event) => {
      'worklet';
      pinchedAt.set(nowMs());
      scale.set(clampSize(scale.get() * event.scaleChange));
    },
    onDeactivate: () => {
      'worklet';
      pinchedAt.set(nowMs());
      if (scale.get() >= DIVE_AT) scheduleOnRN(goToSpot, lat0.get(), lng0.get());
    },
  });

  // A tap: a bubble opens the map on those friends; anywhere else on the ball opens the map at that place.
  const tap = useTapGesture({
    maxDistance: 12,
    onActivate: (event) => {
      'worklet';
      if (nowMs() - pinchedAt.get() < PINCH_QUIET_MS) return;
      const now = ball.get();
      const spots = bubbleSpots.get();
      let nearest = -1;
      let nearestFar = BUBBLE_TAP;
      for (let i = 0; i < spots.length; i++) {
        const at = onGlobe(spots[i].latitude, spots[i].longitude, lat0.get(), lng0.get());
        if (facing(at.z) <= 0) continue;
        const far = Math.hypot(now.cx + at.x * now.r - event.x, now.cy - at.y * now.r - event.y);
        if (far < nearestFar) {
          nearest = i;
          nearestFar = far;
        }
      }
      if (nearest >= 0) {
        scheduleOnRN(goToBubble, nearest);
        return;
      }
      if (!(now.r > 1)) return;
      const spot = placeAt((event.x - now.cx) / now.r, (now.cy - event.y) / now.r, lat0.get(), lng0.get());
      if (spot) scheduleOnRN(goToSpot, spot.latitude, spot.longitude);
    },
  });

  const gesture = useSimultaneousGestures(pan, pinch, tap);

  const fade = useAnimatedStyle(() => ({ opacity: shown.get() }));
  // Made once: the ball re-draws through `picture` on the drawing thread, never by re-building the canvas.
  const content = useMemo(() => <Picture picture={picture} />, [picture]);

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        style={[StyleSheet.absoluteFill, styles.space, fade]}
        onLayout={(event) => size.set({ width: event.nativeEvent.layout.width, height: event.nativeEvent.layout.height })}>
        <View
          style={StyleSheet.absoluteFill}
          pointerEvents="none"
          accessible
          accessibilityRole="image"
          accessibilityLabel="The whole world as a globe. Drag to spin it. Tap a place to open the map there.">
          <Canvas style={StyleSheet.absoluteFill}>{content}</Canvas>
        </View>
        {/* Country names (just decoration: a screen reader skips them). */}
        <View style={StyleSheet.absoluteFill} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {LABELS.map((label) => (
            <CountryName key={label.name} name={label.name} lat={label.lat} lng={label.lng} rank={label.rank} lat0={lat0} lng0={lng0} scale={scale} ball={ball} room={room} />
          ))}
        </View>
        {/* Friends' bubbles, on top of the names. */}
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          {groups.map((group, index) => (
            <Bubble key={group.people[0].id} group={group} lat0={lat0} lng0={lng0} ball={ball} onOpen={() => goToBubble(index)} />
          ))}
        </View>
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  // Space (the drawing covers it; this is what shows for the blink before the first drawing).
  space: {
    backgroundColor: '#0B0718',
  },
  // Always on the dark ball, so always white (also in Light).
  name: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: NAME_WIDTH,
    textAlign: 'center',
    color: colors.white,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.3,
    textShadowColor: 'rgba(8, 6, 40, 0.85)',
    textShadowOffset: { width: 0, height: 1 },
    textShadowRadius: 3,
  },
  bubble: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: BUBBLE_WIDTH,
    alignItems: 'center',
  },
  ring: {
    width: RING,
    height: RING,
    borderRadius: RING / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.purple,
  },
  ringMe: {
    backgroundColor: colors.pink,
  },
  ringDown: {
    backgroundColor: colors.green,
  },
  more: {
    position: 'absolute',
    top: -6,
    right: -10,
    minWidth: 22,
    height: 20,
    paddingHorizontal: 4,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.pink,
    borderWidth: 2,
    borderColor: '#0B0718',
  },
  moreText: {
    color: colors.white,
    fontSize: 10,
    fontWeight: '800',
  },
  tag: {
    marginTop: 3,
    maxWidth: BUBBLE_WIDTH,
    paddingHorizontal: space.sm,
    paddingVertical: 2,
    borderRadius: radius.pill,
    backgroundColor: colors.overlayStrong,
  },
  tagText: {
    color: colors.white,
    fontSize: 11,
    fontWeight: '800',
  },
});
