import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Pressable, Text, View } from 'react-native';

import { J } from './paper';

type Props = {
  // Is your heart on it?
  on: boolean;
  // How many hearts in all (the number shows from 1).
  count: number;
  // The size of the heart.
  size: number;
  // The handwriting the number is in.
  family: string;
  // Left out = only a picture (nothing happens on a tap).
  onPress?: () => void;
  // What it belongs to, for a screen reader ("the post by Maya").
  what?: string;
};

// A small pencil heart ♡ in the margin: a like. When you tap it, it is "drawn in" – the filled heart appears from
// left to right with a little wobble, like a quick pencil stroke. Kept small on purpose, so a page full of them
// doesn't get messy. People who asked their phone for less movement just see it appear.
export function PencilHeart({ on, count, size, family, onPress, what = 'this' }: Props) {
  const [drawn] = useState(() => new Animated.Value(on ? 1 : 0));
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    if (!on) return drawn.setValue(0);
    let live = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .catch(() => false)
      .then((calm) => {
        if (!live) return;
        if (calm) return drawn.setValue(1);
        drawn.setValue(0);
        Animated.timing(drawn, { toValue: 1, duration: 420, useNativeDriver: false }).start();
      });
    return () => {
      live = false;
    };
  }, [on, drawn]);

  const letter = { fontSize: size, lineHeight: size * 1.25, color: J.accent };
  const heart = (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: size * 0.2, transform: [{ rotate: '-8deg' }] }}>
      <View style={{ width: size * 1.05, height: size * 1.25 }}>
        <Text style={[letter, { opacity: 0.55 }]} allowFontScaling={false}>
          ♡
        </Text>
        <Animated.View style={{ position: 'absolute', left: 0, top: 0, height: size * 1.25, overflow: 'hidden', width: drawn.interpolate({ inputRange: [0, 1], outputRange: [0, size * 1.05] }) }}>
          <Text style={[letter, { width: size * 1.05 }]} allowFontScaling={false}>
            ♥
          </Text>
        </Animated.View>
      </View>
      {count > 0 ? (
        <Text style={{ fontFamily: family, fontSize: size * 0.8, color: J.accent }} allowFontScaling={false}>
          {count}
        </Text>
      ) : null}
    </View>
  );
  if (!onPress) return heart;
  return (
    <Pressable
      onPress={onPress}
      hitSlop={14}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      accessibilityLabel={on ? `Take your heart off ${what}` : `Leave a heart on ${what}`}
      accessibilityValue={{ text: count === 1 ? '1 heart' : `${count} hearts` }}>
      {heart}
    </Pressable>
  );
}
