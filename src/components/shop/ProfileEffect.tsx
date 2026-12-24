import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';

import { PROFILE_EFFECTS } from '@/lib/shopCatalog';
import { useLoop, wave } from './useLoop';

// ---------------------------------------------------------------------------
// A coin shop profile effect 🛍️: something moving round a profile picture. Wrap the picture in it and say how
// wide the picture is (`size`). With no effect (or one this app doesn't know) it is just the picture, with no
// extra room – so a profile without one looks exactly as before.
//   effect-sparkles  gold sparkles circling
//   effect-hearts    hearts floating up
//   effect-flames    a warm glow that flickers, with little flames
//   effect-rainbow   a rainbow ring that turns
// Nothing here can be tapped: taps go to the picture underneath.
// ---------------------------------------------------------------------------

const ROUND_MS: Record<string, number> = { 'effect-sparkles': 5000, 'effect-hearts': 3200, 'effect-flames': 1100, 'effect-rainbow': 4200 };

// One thing on a circle round the picture (the i-th of `count`), turning with the clock and twinkling.
function Orbiter({ text, index, count, size, t, color }: { text: string; index: number; count: number; size: number; t: SharedValue<number>; color?: string }) {
  const style = useAnimatedStyle(() => {
    const angle = (t.get() + index / count) * Math.PI * 2;
    const radius = size / 2 + size * 0.06;
    return {
      opacity: 0.45 + 0.55 * wave(t.get() * 3, index / count),
      transform: [{ translateX: Math.cos(angle) * radius }, { translateY: Math.sin(angle) * radius }, { scale: 0.7 + 0.5 * wave(t.get() * 3, index / count) }],
    };
  });
  return (
    <Animated.View style={[styles.centred, style]} pointerEvents="none">
      <Text style={{ fontSize: size * 0.16, color }} allowFontScaling={false}>
        {text}
      </Text>
    </Animated.View>
  );
}

// One thing rising from the bottom edge of the picture and fading (the i-th of `count`).
function Riser({ text, index, count, size, t }: { text: string; index: number; count: number; size: number; t: SharedValue<number> }) {
  const style = useAnimatedStyle(() => {
    const at = (t.get() + index / count) % 1;
    // Spread along the bottom, each with its own little sway.
    const startX = (index / (count - 1) - 0.5) * size * 0.9;
    return {
      opacity: at < 0.15 ? at / 0.15 : 1 - (at - 0.15) / 0.85,
      transform: [{ translateX: startX + Math.sin((at + index) * Math.PI * 2) * size * 0.06 }, { translateY: size * 0.45 - at * size * 1.05 }, { scale: 0.6 + 0.6 * at }],
    };
  });
  return (
    <Animated.View style={[styles.centred, style]} pointerEvents="none">
      <Text style={{ fontSize: size * 0.17 }} allowFontScaling={false}>
        {text}
      </Text>
    </Animated.View>
  );
}

export function ProfileEffect({ effect, size, children }: { effect: string | null | undefined; size: number; children: ReactNode }) {
  const known = effect && PROFILE_EFFECTS.includes(effect) ? effect : null;
  const t = useLoop(known ? ROUND_MS[known] : 4000, !!known);
  const glow = useAnimatedStyle(() => ({ opacity: 0.45 + 0.45 * wave(t.get()), transform: [{ scale: 1.04 + 0.08 * wave(t.get(), 0.2) }] }));
  const turn = useAnimatedStyle(() => ({ transform: [{ rotate: `${t.get() * 360}deg` }] }));
  if (!known) return <>{children}</>;
  const ring = size + Math.max(8, size * 0.12);
  return (
    <View style={styles.wrap} accessibilityLabel={undefined}>
      {known === 'effect-flames' ? (
        <Animated.View style={[styles.centred, { width: ring, height: ring, borderRadius: ring / 2, backgroundColor: '#FF6A00' }, glow]} pointerEvents="none" />
      ) : null}
      {known === 'effect-rainbow' ? (
        <Animated.View style={[styles.centred, { width: ring, height: ring, borderRadius: ring / 2, overflow: 'hidden' }, turn]} pointerEvents="none">
          <LinearGradient colors={['#FF4F9A', '#FFC53D', '#22C55E', '#38BDF8', '#9B5CFF', '#FF4F9A']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
        </Animated.View>
      ) : null}
      {children}
      {known === 'effect-sparkles' ? [0, 1, 2, 3, 4, 5].map((i) => <Orbiter key={i} text="✦" color={i % 2 ? '#FFE58A' : '#F5C542'} index={i} count={6} size={size} t={t} />) : null}
      {known === 'effect-hearts' ? [0, 1, 2, 3, 4].map((i) => <Riser key={i} text={i % 2 ? '💖' : '❤️'} index={i} count={5} size={size} t={t} />) : null}
      {known === 'effect-flames' ? [0, 1, 2, 3].map((i) => <Riser key={i} text="🔥" index={i} count={4} size={size} t={t} />) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  centred: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
