import { StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';

import { coinStickerName, isCoinSticker } from '@/lib/shopCatalog';
import { useLoop, wave } from './useLoop';

// ---------------------------------------------------------------------------
// The coin shop's moving stickers 🛍️ ("Googly moods"): Peekaboo's two googly eyes in twelve moods. Drawn here
// with plain shapes and moved by one clock (useLoop) – no picture files, nothing from another app.
// `small` is the size in the sticker picker and the shop; `moving={false}` draws a still one.
// Draws nothing for a sticker this app doesn't know.
// ---------------------------------------------------------------------------

const INK = '#1E1538';
// The words and signs that float off a sticker, by mood (at most three).
const FLOATERS: Record<string, readonly string[]> = {
  laugh: ['ha', 'ha', 'ha'],
  love: ['❤️', '❤️', '❤️'],
  sleepy: ['z', 'Z', 'z'],
  angry: ['💢'],
  party: ['🎉', '✨', '🎊'],
  wow: ['!', '!'],
  dizzy: ['💫'],
};
// How long one round of each mood takes (milliseconds).
const ROUND_MS: Record<string, number> = {
  laugh: 700, love: 1400, cry: 1100, wow: 1200, sleepy: 2600, angry: 500, party: 900, dizzy: 1300, wink: 1800, shy: 2200, cool: 2400, peek: 2200,
};

const moodOf = (id: string) => id.replace('coin-googly-', '');

// Where the whole sticker is: up/down, sideways, turned and how big.
function bodyOf(mood: string, t: number): { x: number; y: number; turn: number; scale: number } {
  'worklet';
  switch (mood) {
    case 'laugh':
      return { x: 0, y: -0.12 * wave(t), turn: 4 * Math.sin(t * Math.PI * 2), scale: 1 };
    case 'love':
      return { x: 0, y: 0, turn: 0, scale: 1 + 0.08 * wave(t * 2) };
    case 'wow':
      return { x: 0, y: 0, turn: 0, scale: 0.92 + 0.16 * wave(t) };
    case 'angry':
      return { x: 0.05 * Math.sin(t * Math.PI * 4), y: 0, turn: 0, scale: 1 };
    case 'party':
      return { x: 0, y: -0.1 * wave(t), turn: 12 * Math.sin(t * Math.PI * 2), scale: 1 };
    case 'dizzy':
      return { x: 0, y: 0, turn: 7 * Math.sin(t * Math.PI * 2), scale: 1 };
    case 'sleepy':
      return { x: 0, y: 0.05 * wave(t), turn: -6 + 4 * wave(t), scale: 1 };
    case 'shy':
      return { x: 0, y: 0, turn: -5 * wave(t), scale: 1 };
    case 'peek':
      // Down behind the bar, up, a look around, and down again.
      return { x: 0, y: 0.55 * (1 - wave(Math.min(1, t * 1.25))), turn: 0, scale: 1 };
    default:
      return { x: 0, y: 0, turn: 0, scale: 1 };
  }
}

// Where a pupil looks (-1 … 1 each way). `side` is -1 for the left eye, 1 for the right.
function pupilOf(mood: string, t: number, side: number): { x: number; y: number; scale: number } {
  'worklet';
  switch (mood) {
    case 'laugh':
      return { x: 0, y: 0.25, scale: 1 };
    case 'cry':
      return { x: 0.08 * Math.sin(t * Math.PI * 4), y: -0.45, scale: 1 };
    case 'wow':
      return { x: 0, y: 0, scale: 0.6 };
    case 'sleepy':
      return { x: 0, y: 0.55, scale: 1 };
    case 'angry':
      return { x: -side * 0.35, y: 0.1, scale: 0.9 };
    case 'party':
      return { x: 0.5 * Math.sin(t * Math.PI * 2), y: -0.3, scale: 1 };
    case 'dizzy':
      return { x: 0.6 * Math.cos((t + (side > 0 ? 0.5 : 0)) * Math.PI * 2), y: 0.6 * Math.sin((t + (side > 0 ? 0.5 : 0)) * Math.PI * 2), scale: 0.8 };
    case 'wink':
      return { x: 0.3, y: 0, scale: 1 };
    case 'shy':
      return { x: -0.5 + 0.2 * wave(t), y: 0.5, scale: 1 };
    case 'peek':
      return { x: 0.7 * Math.sin(t * Math.PI * 4), y: -0.2, scale: 1 };
    default:
      return { x: 0, y: 0, scale: 1 };
  }
}

// How open an eye is (1 = wide open, near 0 = shut).
function lidOf(mood: string, t: number, side: number): number {
  'worklet';
  switch (mood) {
    case 'laugh':
      return 0.5 + 0.12 * wave(t);
    case 'sleepy':
      return 0.42 - 0.26 * wave(t);
    case 'wink':
      return side > 0 && t > 0.55 && t < 0.8 ? 0.12 : 1;
    case 'angry':
      return 0.78;
    case 'shy':
      return 0.85;
    default:
      return 1;
  }
}

function Eye({ mood, side, size, t }: { mood: string; side: number; size: number; t: SharedValue<number> }) {
  const pupil = size * 0.46;
  const room = (size - pupil) / 2 - size * 0.06;
  const eye = useAnimatedStyle(() => ({ transform: [{ scaleY: lidOf(mood, t.get(), side) }] }));
  const look = useAnimatedStyle(() => {
    const p = pupilOf(mood, t.get(), side);
    return { transform: [{ translateX: p.x * room }, { translateY: p.y * room }, { scale: mood === 'love' ? 1 + 0.25 * wave(t.get() * 2) : p.scale }] };
  });
  return (
    <Animated.View style={[styles.eye, { width: size, height: size, borderRadius: size / 2, borderWidth: Math.max(2, size * 0.07) }, eye]}>
      <Animated.View style={look}>
        {mood === 'love' ? (
          <Text style={{ fontSize: pupil * 0.95, lineHeight: pupil * 1.2 }} allowFontScaling={false}>
            ❤️
          </Text>
        ) : (
          <View style={{ width: pupil, height: pupil, borderRadius: pupil / 2, backgroundColor: '#000000' }}>
            <View style={[styles.shine, { width: pupil * 0.28, height: pupil * 0.28, borderRadius: pupil * 0.14 }]} />
          </View>
        )}
      </Animated.View>
    </Animated.View>
  );
}

// One word or sign floating up and fading (the i-th of a mood's floaters).
function Floater({ text, index, mood, size, t }: { text: string; index: number; mood: string; size: number; t: SharedValue<number> }) {
  const style = useAnimatedStyle(() => {
    // Each floater starts a third of a round after the one before.
    const at = (t.get() + index / 3) % 1;
    return {
      opacity: at < 0.15 ? at / 0.15 : 1 - (at - 0.15) / 0.85,
      transform: [{ translateY: -at * size * 0.9 }, { translateX: Math.sin(at * Math.PI * 2) * size * 0.12 }, { scale: 0.7 + 0.5 * at }],
    };
  });
  const spot = [styles.floatRight, styles.floatLeft, styles.floatMiddle][index % 3];
  return (
    <Animated.View style={[styles.floater, spot, style]} pointerEvents="none">
      <Text
        style={{ fontSize: size * (text.length > 1 && !/\p{Extended_Pictographic}/u.test(text) ? 0.32 : 0.4), fontWeight: '900', color: mood === 'wow' ? '#FF4F9A' : mood === 'sleepy' ? '#7A5CFF' : '#FF8A00' }}
        allowFontScaling={false}>
        {text}
      </Text>
    </Animated.View>
  );
}

// A tear running down from under an eye.
function Tear({ side, size, t }: { side: number; size: number; t: SharedValue<number> }) {
  const style = useAnimatedStyle(() => {
    const at = (t.get() + (side > 0 ? 0.5 : 0)) % 1;
    return { opacity: at < 0.8 ? 1 : (1 - at) / 0.2, transform: [{ translateY: at * size * 0.75 }, { scale: 0.6 + 0.5 * at }] };
  });
  return <Animated.View style={[styles.tear, { width: size * 0.2, height: size * 0.28, borderRadius: size * 0.1, [side > 0 ? 'right' : 'left']: size * 0.38, top: size * 0.85 }, style]} />;
}

export function CoinSticker({ id, small = false, moving = true }: { id: string; small?: boolean; moving?: boolean }) {
  const mood = moodOf(id);
  const t = useLoop(ROUND_MS[mood] ?? 1500, moving && isCoinSticker(id), 0.3);
  const size = small ? 30 : 58;
  const body = useAnimatedStyle(() => {
    const b = bodyOf(mood, t.get());
    return { transform: [{ translateX: b.x * size }, { translateY: b.y * size }, { rotate: `${b.turn}deg` }, { scale: b.scale }] };
  });
  // Cool: the sunglasses slide down onto the eyes, stay, and lift again.
  const shades = useAnimatedStyle(() => {
    const at = t.get();
    const down = at < 0.25 ? at / 0.25 : at > 0.85 ? (1 - at) / 0.15 : 1;
    return { opacity: down, transform: [{ translateY: -(1 - down) * size * 0.9 }] };
  });
  const blush = useAnimatedStyle(() => ({ opacity: 0.35 + 0.5 * wave(t.get()) }));
  if (!isCoinSticker(id)) return null;
  const floaters = FLOATERS[mood] ?? [];
  return (
    <View
      style={{ width: size * 2.6, height: size * 1.9, alignItems: 'center', justifyContent: 'flex-end', paddingBottom: size * 0.2, overflow: mood === 'peek' ? 'hidden' : 'visible' }}
      accessible
      accessibilityLabel={`${coinStickerName(id)} googly eyes sticker`}>
      <Animated.View style={[styles.eyes, { gap: size * 0.08 }, body]}>
        <Eye mood={mood} side={-1} size={size} t={t} />
        <Eye mood={mood} side={1} size={size} t={t} />
        {mood === 'angry' ? (
          <>
            <View style={[styles.brow, { width: size * 0.8, height: size * 0.16, left: size * 0.08, top: size * 0.02, transform: [{ rotate: '18deg' }] }]} />
            <View style={[styles.brow, { width: size * 0.8, height: size * 0.16, right: size * 0.08, top: size * 0.02, transform: [{ rotate: '-18deg' }] }]} />
          </>
        ) : null}
        {mood === 'cool' ? (
          <Animated.View style={[styles.shades, { height: size * 0.62, top: size * 0.16, borderRadius: size * 0.2 }, shades]}>
            <View style={[styles.glint, { width: size * 0.3, height: size * 0.08, left: size * 0.2, top: size * 0.12 }]} />
          </Animated.View>
        ) : null}
        {mood === 'shy' ? (
          <>
            <Animated.View style={[styles.blush, { width: size * 0.4, height: size * 0.22, borderRadius: size * 0.11, left: -size * 0.12, bottom: -size * 0.06 }, blush]} />
            <Animated.View style={[styles.blush, { width: size * 0.4, height: size * 0.22, borderRadius: size * 0.11, right: -size * 0.12, bottom: -size * 0.06 }, blush]} />
          </>
        ) : null}
        {mood === 'cry' ? (
          <>
            <Tear side={-1} size={size} t={t} />
            <Tear side={1} size={size} t={t} />
          </>
        ) : null}
      </Animated.View>
      {/* Peekaboo: the eyes come up from behind this pink bar. */}
      {mood === 'peek' ? <View style={[styles.wall, { height: size * 0.55, borderTopLeftRadius: size * 0.3, borderTopRightRadius: size * 0.3 }]} /> : null}
      {floaters.map((text, index) => (
        <Floater key={index} text={text} index={index} mood={mood} size={size} t={t} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  eyes: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  eye: {
    backgroundColor: '#FFFFFF',
    borderColor: INK,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  shine: {
    position: 'absolute',
    top: '14%',
    right: '16%',
    backgroundColor: '#FFFFFF',
  },
  brow: {
    position: 'absolute',
    backgroundColor: INK,
    borderRadius: 4,
  },
  shades: {
    position: 'absolute',
    left: -4,
    right: -4,
    backgroundColor: '#111111',
  },
  glint: {
    position: 'absolute',
    backgroundColor: 'rgba(255,255,255,0.55)',
    borderRadius: 4,
    transform: [{ rotate: '-20deg' }],
  },
  blush: {
    position: 'absolute',
    backgroundColor: '#FF7DAE',
  },
  tear: {
    position: 'absolute',
    backgroundColor: '#4FC3F7',
  },
  wall: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#FF4F9A',
  },
  floater: {
    position: 'absolute',
  },
  floatRight: {
    right: '4%',
    top: '34%',
  },
  floatLeft: {
    left: '4%',
    top: '38%',
  },
  floatMiddle: {
    alignSelf: 'center',
    top: '30%',
  },
});
