import { useEffect } from 'react';
import { cancelAnimation, Easing, useReducedMotion, useSharedValue, withRepeat, withTiming, type SharedValue } from 'react-native-reanimated';

// A number that runs from 0 to 1 over `ms` milliseconds, again and again – the clock behind the coin shop's
// moving stickers and profile effects. It stands still (at `rest`) when the phone asks for less motion, or
// when `moving` is false.
export function useLoop(ms: number, moving = true, rest = 0): SharedValue<number> {
  const still = useReducedMotion() || !moving;
  const t = useSharedValue(rest);
  useEffect(() => {
    if (still) {
      t.set(rest);
      return;
    }
    t.set(0);
    t.set(withRepeat(withTiming(1, { duration: ms, easing: Easing.linear }), -1, false));
    return () => cancelAnimation(t);
  }, [ms, rest, still, t]);
  return t;
}

// A smooth wave from 0 up to 1 and back to 0 as `t` goes from 0 to 1 (`shift` moves where it starts).
export function wave(t: number, shift = 0): number {
  'worklet';
  return 0.5 - 0.5 * Math.cos((t + shift) * Math.PI * 2);
}
