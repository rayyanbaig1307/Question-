import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, Text } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';

import type { MemeMove } from '@/lib/memeStickers';
import { MAP_ICONS } from '@/lib/shopCatalog';
import { moveAt, roundMs, timesIn } from './moves';
import { useLoop } from './useLoop';

// A coin shop map icon 🛍️: an emoji on a small round coloured tile with a white edge. On the friend map it sits on
// the corner of the person's bubble; in the shop it is drawn bigger. Draws nothing for an icon this app
// doesn't know (a newer one).
// `moving` (the shop only): the meme icons move there. On the map they stand still – a pin that redraws itself
// all the time makes the map slow.
export function MapIcon({ id, size = 22, moving = false }: { id: string | null | undefined; size?: number; moving?: boolean }) {
  const icon = id && Object.prototype.hasOwnProperty.call(MAP_ICONS, id) ? MAP_ICONS[id] : null;
  const move: MemeMove = icon?.move ?? 'pulse';
  const times = timesIn(move);
  const t = useLoop(roundMs(move), moving && !!icon?.move, 0);
  const moved = useAnimatedStyle(() => {
    const at = moveAt(move, (t.get() * times) % 1);
    return { transform: [{ translateX: at.x * size * 0.5 }, { translateY: at.y * size * 0.5 }, { rotate: `${at.turn}deg` }, { scale: Math.min(at.scale, 1.25) }] };
  });
  if (!icon) return null;
  return (
    <LinearGradient
      colors={[icon.colors[0], icon.colors[1]]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[styles.tile, { width: size, height: size, borderRadius: size / 2, borderWidth: Math.max(1.5, size * 0.08) }]}>
      <Animated.View style={moving && icon.move ? moved : null}>
        {/* The emoji never grows with the phone's text size: it has to stay inside its tile. */}
        <Text style={{ fontSize: size * 0.56, lineHeight: size * 0.72 }} allowFontScaling={false}>
          {icon.emoji}
        </Text>
      </Animated.View>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  tile: {
    alignItems: 'center',
    justifyContent: 'center',
    borderColor: '#FFFFFF',
    overflow: 'hidden',
  },
});
