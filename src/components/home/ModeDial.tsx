import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useEffect, useMemo, useRef } from 'react';
import {
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Image,
  Platform,
  Pressable,
  ScrollView,
  type ScrollViewInstance,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';

import { Bouncy } from '@/components/Bouncy';
import { CAMERA_ICONS } from '@/components/camera/filmPictures';
import { formatClock, lateLabel, type DropStatus } from '@/lib/drop';
import { FACE_LENS_AVAILABLE } from '@/lib/faceLens';
import { FACE_MESH_AVAILABLE } from '@/lib/faceMesh';
import { FILM_LOOKS, NATURAL } from '@/lib/filmCameras';
import { FRAME_ACCESS_AVAILABLE, framesBroken, useWarpLooksOn } from '@/lib/frameAccess';
import { updateChannel } from '@/lib/lensDiagnostics';
import { isLensLook, isWarpLook, LENS_LOOKS, type LensLook, type LensLookInfo } from '@/lib/lensLooks';
import { MAIN_CHARACTER_BUBBLE, MAIN_CHARACTER_PLUS, mainCharacterHere } from '@/lib/mainCharacter/config';
import { colors, radius, space } from '@/theme';

// What the camera is for right now. 'photo' is the plain camera: nothing selected, nothing on screen.
// The lens: 'googly' puts googly eyes on every face the camera sees.
// The face filters (Soft Glow, Golden Hour, Peekaboo Eyes, Brain Buffering, Crybaby, Aura Overload, Heart Eyes, …
// the list is in lib/lensLooks.ts) use MediaPipe face tracking – only on downloads that have it. Soft Glow and
// Golden Hour are free, the rest are Peekaboo+. The 4 stretchy ones (Tiny Face, Gigachin, Big Mouth, Pixel Panic)
// also need the camera's own pixels, so they're only on the newest downloads (lib/frameAccess.ts).
// 'live' 🔴: go live to your friends (only on downloads that can, see LIVE_MODE below).
// 'mainCharacter' 🌆: your face in a comic poster (home camera only, see homeModes below). The row parks on it;
// a tap on the bubble, on its card or on the shutter opens the Main Character screen.
export type CameraMode = 'photo' | 'googly' | 'drop' | 'guess' | 'live' | 'mainCharacter' | LensLook;

type ModeItem = {
  key: Exclude<CameraMode, 'photo'>;
  emoji: string;
  // Never shown on the camera (no words there) – only read out by VoiceOver.
  label: string;
  hint?: string;
  // A Peekaboo+ filter.
  plus?: boolean;
};

// Can this phone show this face filter? The 4 stretchy ones (`needsFrames`) need a download built for them, and
// they hide again if they ever broke on this phone (lib/frameAccess.ts). Everything else: yes.
function lookHere(look: LensLookInfo, warpsOn: boolean): boolean {
  return !look.needsFrames || warpsOn;
}

// The round mode bubbles, in the order they sit on the row. The plain camera is the empty spot before them.
// Guess Who comes first, and the Peekaboo+ filters last (the owner, 6 Nov): stopping on a Plus filter
// without Plus opens the Peekaboo+ screen, so they mustn't sit between you and the everyday modes.
// (Worked out when the app starts. If the stretchy filters break later, the row below leaves them out too.)
export const CAMERA_MODES: ModeItem[] = [
  { key: 'guess', emoji: '🕵️', label: 'Guess Who' },
  { key: 'googly', emoji: '🤪', label: 'Googly' },
  ...(FACE_MESH_AVAILABLE
    ? LENS_LOOKS.filter((look) => lookHere(look, FRAME_ACCESS_AVAILABLE && !framesBroken())).map(
        ({ key, emoji, label, hint, plus }): ModeItem => ({ key, emoji, label, hint, plus }),
      )
    : []),
];

// 🔴 Go live: right after Guess Who on the home camera, only when this download can do lives and the server
// didn't say "never for you" (CameraPage works that out with useLiveBubble and passes `live`). It isn't in
// CAMERA_MODES itself, so nothing about lives runs when the app starts; the row adds it below.
export const LIVE_MODE: ModeItem = { key: 'live', emoji: '🔴', label: 'Go live', hint: 'Go live to your friends' };

// 🌆 Main Character Mode: right after Googly on the home camera, only where this phone can use it (an iPhone
// download with face tracking – on for everyone since 22 Nov, see lib/mainCharacter/config.ts).
// Never in a chat's camera. Like 🔴, it isn't in CAMERA_MODES: homeModes adds it, worked out each time it's
// called (not when the app starts).
export const MAIN_CHARACTER_MODE: ModeItem = { ...MAIN_CHARACTER_BUBBLE, plus: MAIN_CHARACTER_PLUS };

// The home camera's row: CAMERA_MODES with 🔴 after Guess Who when `live` is on, and 🌆 after Googly when
// `mainCharacter` is on.
export function homeModes(
  live: boolean,
  mainCharacter: boolean = mainCharacterHere(Platform.OS, FACE_MESH_AVAILABLE, updateChannel()),
): ModeItem[] {
  if (!live && !mainCharacter) return CAMERA_MODES;
  const list = [...CAMERA_MODES];
  if (live) list.splice(list.findIndex((item) => item.key === 'guess') + 1, 0, LIVE_MODE);
  if (mainCharacter) list.splice(list.findIndex((item) => item.key === 'googly') + 1, 0, MAIN_CHARACTER_MODE);
  return list;
}

// 🎞️ The film looks (lib/filmCameras.ts) are round bubbles on this same row, on the other side of the plain camera
// (the owner, 25 Dec 2026: "make the filters like the rest … circle style"): swipe one way for the film looks, the
// other way for Guess Who, Googly and the face filters. The first free look is right next to the plain camera and
// the Peekaboo+ ones are the furthest away, so they never sit between you and the free ones.
const FILM_BUBBLES = FILM_LOOKS.filter((look) => look.id !== NATURAL).reverse();
const filmSlot = (id: string) => `film:${id}`;

// Every spot on the row is this wide, so the row snaps one spot at a time and the chosen one lands dead centre.
const SLOT_WIDTH = 76;
const BUBBLE = 46;
const BUBBLE_ACTIVE = 54;

// The row of round mode bubbles right above the shutter, like lenses on other camera apps.
// Swipe it sideways (or tap a bubble) to bring a mode over the shutter. Swipe back and the camera is plain again.
// A pink dot on a bubble means there's something waiting for you there (a drop to post).
// The lens bubbles only (no Guess Who) – for the camera inside a chat. Every face filter this phone has
// is there too.
export const LENS_MODES: CameraMode[] = [
  'googly',
  ...LENS_LOOKS.filter((look) => lookHere(look, FRAME_ACCESS_AVAILABLE && !framesBroken())).map((look) => look.key),
];

export function ModeDial({ mode, onChange, dots, lensesOnly = false, withGuess = false, locked = false, live = false, film, onFilm }: {
  mode: CameraMode;
  // Return false to say "not allowed" (e.g. a Peekaboo+ filter without Plus): the row then glides back to the
  // mode you're still in, so it never stays parked on a bubble that isn't on.
  onChange: (mode: CameraMode) => boolean | void;
  dots?: Partial<Record<CameraMode, boolean>>;
  lensesOnly?: boolean;
  // The camera inside a group chat: the lenses plus a Guess Who bubble (the photo goes into that group chat with
  // no name on it). Its Guess Who bubble never opens the Guess Who page – that page is for friends' posts.
  withGuess?: boolean;
  // We're sure you don't have Peekaboo+: the Plus bubbles get a small ⭐ so you know before you pick one.
  locked?: boolean;
  // Show the 🔴 Go live bubble (home camera only; never in a chat's camera).
  live?: boolean;
  // The picked film look's id (Natural = the plain camera). Left out = no film looks on this row (e.g. while today's
  // drop is live). `onFilm` returns false to say "not allowed", like `onChange`.
  film?: string;
  onFilm?: (id: string) => boolean | void;
}) {
  // False once the stretchy filters broke on this phone: their bubbles go away at once.
  const warpsOn = useWarpLooksOn();
  const withLive = live && !lensesOnly;
  const list = useMemo(() => homeModes(withLive), [withLive]);
  const modes = (
    lensesOnly
      ? CAMERA_MODES.filter((item) => LENS_MODES.includes(item.key) || (withGuess && item.key === 'guess'))
      : list
  ).filter((item) => warpsOn || !isWarpLook(item.key));
  const looks = film !== undefined ? FILM_BUBBLES : [];
  const SLOTS: string[] = [...looks.map((look) => filmSlot(look.id)), 'photo', ...modes.map((item) => item.key)];
  // Where the row is now: a film look is the plain photo camera with that look on.
  const current = mode === 'photo' && film !== undefined && film !== NATURAL ? filmSlot(film) : mode;
  // The row stretches across the whole screen, so "the middle" is the middle of the screen – right over the shutter.
  const { width } = useWindowDimensions();
  const scroll = useRef<ScrollViewInstance>(null);
  const index = Math.max(0, SLOTS.indexOf(current));
  const sidePadding = (width - SLOT_WIDTH) / 2;

  // Picked from somewhere else (e.g. a tap on a bubble): glide the row so it's in the middle.
  useEffect(() => {
    scroll.current?.scrollTo({ x: index * SLOT_WIDTH, animated: true });
  }, [index]);

  // The mode you picked wasn't allowed: glide the row back to the mode you're still in.
  function recentre() {
    scroll.current?.scrollTo({ x: index * SLOT_WIDTH, animated: true });
  }

  // Switch to a spot on the row. False = not allowed.
  function choose(next: string): boolean {
    const look = looks.find((entry) => filmSlot(entry.id) === next);
    return (look ? onFilm?.(look.id) : onChange(next as CameraMode)) !== false;
  }

  function pick(next: string) {
    if (next === current) {
      // No words on the camera: tap the chosen bubble again to see what it's about.
      if (next === 'guess' && !withGuess) router.push('/guess');
      // 🌆 Tapped again: open the Main Character screen again.
      if (next === 'mainCharacter') router.push('/main-character');
      return;
    }
    Haptics.selectionAsync();
    if (!choose(next)) {
      recentre();
      return;
    }
    // 🌆 A tap on the bubble opens the Main Character screen straight away. (Only a tap: the row settling on
    // it below never does.)
    if (next === 'mainCharacter') router.push('/main-character');
  }

  // When the row stops moving, whichever spot is closest to the middle wins.
  // Only switches modes – it never opens another screen (the row also comes to rest when nobody tapped a bubble,
  // e.g. after it glides into place by itself, and that must not count as a second tap on Guess Who).
  // Settling on 🌆 only parks the row there.
  function settled(event: NativeSyntheticEvent<NativeScrollEvent>) {
    const at = Math.round(event.nativeEvent.contentOffset.x / SLOT_WIDTH);
    const next = SLOTS[Math.max(0, Math.min(SLOTS.length - 1, at))];
    if (next === current) return;
    Haptics.selectionAsync();
    if (!choose(next)) recentre();
  }

  return (
    <ScrollView
      ref={scroll}
      horizontal
      showsHorizontalScrollIndicator={false}
      // Swiping sideways here only moves this row. (The pages of the home screen are tabs on the bar at the
      // bottom now: there is no sideways swipe between them.)
      nestedScrollEnabled
      snapToInterval={SLOT_WIDTH}
      decelerationRate="fast"
      contentOffset={{ x: index * SLOT_WIDTH, y: 0 }}
      contentContainerStyle={{ paddingHorizontal: sidePadding }}
      onMomentumScrollEnd={settled}
      style={[styles.dial, { width }]}>
      {looks.map((look) => {
        const active = filmSlot(look.id) === current;
        const needsPlus = locked && look.plus;
        return (
          <Pressable
            key={look.id}
            style={styles.slot}
            onPress={() => pick(filmSlot(look.id))}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={`${look.name} camera${needsPlus ? ', needs Peekaboo+' : ''}`}>
            <View style={[styles.bubble, active && styles.bubbleActive]}>
              <Image source={CAMERA_ICONS[look.icon]} style={active ? styles.filmIconActive : styles.filmIcon} resizeMode="contain" />
              {needsPlus ? (
                <View style={styles.plusBadge} testID="plus-badge">
                  <Text style={styles.plusBadgeStar}>⭐</Text>
                </View>
              ) : null}
            </View>
            {/* Only the picked look says its name. */}
            {active ? (
              <Text style={styles.filmName} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.2}>
                {look.name}
              </Text>
            ) : null}
          </Pressable>
        );
      })}
      {/* The empty spot: plain camera, nothing to see */}
      <Pressable style={styles.slot} onPress={() => pick('photo')} accessibilityRole="tab" accessibilityLabel="Plain camera" />
      {modes.map((item) => {
        const active = item.key === mode;
        const needsPlus = locked && !!item.plus;
        return (
          <Pressable
            key={item.key}
            style={styles.slot}
            onPress={() => pick(item.key)}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={`${item.label} mode${needsPlus ? ', needs Peekaboo+' : ''}`}
            accessibilityHint={item.hint}>
            <View style={[styles.bubble, active && styles.bubbleActive]}>
              <Text style={[styles.bubbleEmoji, active && styles.bubbleEmojiActive]}>{item.emoji}</Text>
              {dots?.[item.key] ? <View style={styles.dot} /> : null}
              {/* A Peekaboo+ filter and you don't have Plus: a small gold star. */}
              {needsPlus ? (
                <View style={styles.plusBadge} testID="plus-badge">
                  <Text style={styles.plusBadgeStar}>⭐</Text>
                </View>
              ) : null}
            </View>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

// One line above the row that says what the chosen mode will do: the drop countdown, and so on.
// Nothing is shown on the plain camera, so it stays clean.
export function ModeCaption({ mode, drop }: {
  mode: CameraMode;
  drop: DropStatus;
}) {
  const pulse = usePulse(mode === 'drop' && drop.kind === 'live');
  if (mode === 'photo') return null;

  // 🌆 Main Character: a card that says what it is; a tap opens the screen.
  if (mode === 'mainCharacter') return <MainCharacterCaption />;

  // The face filters explain themselves (no words on the camera), and 🔴 Go live has its own sheet.
  if (isLensLook(mode) || mode === 'live') return null;

  if (mode === 'googly') {
    // The lens explains itself (eyes on faces). Without face tracking, say how to get it.
    if (FACE_LENS_AVAILABLE) return null;
    return (
      <View style={[styles.caption, styles.captionQuiet]}>
        <Text style={styles.captionText} numberOfLines={2}>
          🤪 The googly lens needs the newest Peekaboo – update the app to use it
        </Text>
      </View>
    );
  }

  if (mode === 'guess') {
    return (
      <Bouncy
        style={[styles.caption, styles.captionQuiet]}
        pressScale={0.96}
        onPress={() => router.push('/guess')}
        accessibilityRole="button"
        accessibilityLabel="Guess Who: posted without your name. Opens Guess Who">
        <Text style={styles.captionText} numberOfLines={2}>
          🕵️ Posted without your name · friends guess who it was
        </Text>
      </Bouncy>
    );
  }

  // Drop: waiting for today's drop, live (countdown), or late.
  if (drop.kind === 'waiting') {
    return (
      <View style={[styles.caption, styles.captionQuiet]}>
        <Text style={styles.captionText} numberOfLines={2}>
          👀 Today&apos;s drop hasn&apos;t happened yet · wait for the notification
        </Text>
      </View>
    );
  }
  if (drop.kind === 'live') {
    return (
      <Animated.View style={[styles.caption, pulse]}>
        <LinearGradient colors={[colors.red, colors.accent]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
        <Text style={styles.captionText}>👀 Peekaboo! {formatClock(drop.endsAt.getTime() - drop.now)} left</Text>
        <Text style={styles.captionHint}>Show what you&apos;re doing right now</Text>
      </Animated.View>
    );
  }
  const late = lateLabel(Math.floor((drop.now - drop.at.getTime()) / 1000));
  return (
    <View style={[styles.caption, styles.captionQuiet]}>
      <Text style={styles.captionText}>⏰ {late.text} · post anyway, it still counts</Text>
    </View>
  );
}

// The group chat camera in Guess Who mode: says what happens to the photo.
export function GroupGuessCaption() {
  return (
    <View style={[styles.caption, styles.captionQuiet]}>
      <Text style={styles.captionText} numberOfLines={2}>
        🕵️ No name on it · the group guesses who sent it
      </Text>
    </View>
  );
}

// 🌆 The card above the row while the home camera is parked on Main Character. A tap opens the screen (so do a
// tap on the bubble and the shutter).
export function MainCharacterCaption() {
  return (
    <Bouncy
      style={[styles.caption, styles.captionQuiet]}
      pressScale={0.96}
      onPress={() => router.push('/main-character')}
      accessibilityRole="button"
      accessibilityLabel={`${MAIN_CHARACTER_BUBBLE.label}: your face in a comic poster. Opens Main Character Mode`}>
      <Text style={styles.captionText} numberOfLines={2}>
        {MAIN_CHARACTER_BUBBLE.emoji} {MAIN_CHARACTER_BUBBLE.label} · your face in a comic poster
      </Text>
      <Text style={styles.captionHint}>Tap to start</Text>
    </Bouncy>
  );
}

// A gentle heartbeat while the drop is live.
function usePulse(on: boolean) {
  const scale = useSharedValue(1);
  useEffect(() => {
    scale.set(on ? withRepeat(withSequence(withTiming(1.03, { duration: 500 }), withTiming(1, { duration: 500 })), -1) : 1);
  }, [on, scale]);
  return useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
}

const styles = StyleSheet.create({
  dial: {
    flexGrow: 0,
    // The camera's bottom area has side padding; pull the row back out so it's as wide as the screen.
    marginHorizontal: -space.lg,
  },
  slot: {
    width: SLOT_WIDTH,
    height: BUBBLE_ACTIVE + 20,
    alignItems: 'center',
    justifyContent: 'flex-start',
    gap: 4,
  },
  bubble: {
    width: BUBBLE,
    height: BUBBLE,
    borderRadius: BUBBLE / 2,
    // The small bubbles sit a little lower, so all the bubbles share the same middle line.
    marginTop: (BUBBLE_ACTIVE - BUBBLE) / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.45)',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.55)',
  },
  bubbleActive: {
    width: BUBBLE_ACTIVE,
    height: BUBBLE_ACTIVE,
    borderRadius: BUBBLE_ACTIVE / 2,
    marginTop: 0,
    backgroundColor: 'rgba(255,255,255,0.2)',
    borderWidth: 3,
    borderColor: colors.white,
  },
  bubbleEmoji: {
    fontSize: 21,
  },
  bubbleEmojiActive: {
    fontSize: 25,
  },
  filmIcon: {
    width: 30,
    height: 28,
  },
  filmIconActive: {
    width: 36,
    height: 33,
  },
  filmName: {
    color: colors.white,
    fontSize: 11,
    fontWeight: '700',
    textShadowColor: 'rgba(0,0,0,0.7)',
    textShadowRadius: 4,
  },
  dot: {
    position: 'absolute',
    top: -2,
    right: -2,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: colors.pink,
    borderWidth: 2,
    borderColor: colors.white,
  },
  // The ⭐ on a Peekaboo+ filter when you don't have Plus.
  plusBadge: {
    position: 'absolute',
    top: -3,
    right: -3,
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#FFD84D',
    alignItems: 'center',
    justifyContent: 'center',
  },
  plusBadgeStar: {
    fontSize: 9,
    lineHeight: 12,
  },
  caption: {
    alignSelf: 'center',
    maxWidth: '88%',
    alignItems: 'center',
    gap: 2,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.lg,
    overflow: 'hidden',
  },
  captionQuiet: {
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  captionText: {
    color: colors.white,
    fontSize: 14,
    fontWeight: '800',
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  captionHint: {
    color: 'rgba(255,255,255,0.85)',
    fontSize: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
});
