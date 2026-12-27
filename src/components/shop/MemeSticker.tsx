import { Anton_400Regular } from '@expo-google-fonts/anton/400Regular';
import { useFonts } from 'expo-font';
import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';

import { memeSticker, type MemeMove, type MemeSticker as Meme } from '@/lib/memeStickers';
import { moveAt, roundMs, timesIn } from './moves';
import { useLoop } from './useLoop';

// ---------------------------------------------------------------------------
// A meme sticker 😂 for chats: a big emoji (or word) that moves, meme words at the bottom, and things that float
// or fall off it. Drawn here with text and plain shapes and moved by one clock (useLoop) – no picture files.
// `small` is the size in the sticker picker and the shop; `moving={false}` draws a still one.
// Draws nothing for a sticker this app doesn't know.
// ---------------------------------------------------------------------------

const BIG = 124;
const SMALL = 78;

// The big thing in the middle (or the second emoji on top of it), moving.
function Mover({ move, t, size, style, children }: { move: MemeMove; t: SharedValue<number>; size: number; style?: object; children: ReactNode }) {
  const times = timesIn(move);
  const moving = useAnimatedStyle(() => {
    const at = moveAt(move, (t.get() * times) % 1);
    return { opacity: at.opacity, transform: [{ translateX: at.x * size }, { translateY: at.y * size }, { rotate: `${at.turn}deg` }, { scale: at.scale }] };
  });
  return (
    <Animated.View style={[styles.across, move === 'tip' && styles.tipFoot, style, moving]} pointerEvents="none">
      {children}
    </Animated.View>
  );
}

// One word or sign floating up and fading (the i-th of three).
function Floater({ text, index, size, t }: { text: string; index: number; size: number; t: SharedValue<number> }) {
  const style = useAnimatedStyle(() => {
    const at = (t.get() + index / 3) % 1;
    return { opacity: at < 0.15 ? at / 0.15 : 1 - (at - 0.15) / 0.85, transform: [{ translateY: -at * size * 0.46 }, { scale: 0.7 + 0.5 * at }] };
  });
  return (
    <Animated.View style={[styles.piece, { left: `${[10, 68, 40][index % 3]}%`, bottom: '42%' }, style]} pointerEvents="none">
      <Text style={{ fontSize: size * 0.13, lineHeight: size * 0.17, fontWeight: '900', color: '#FFB020' }} allowFontScaling={false}>
        {text}
      </Text>
    </Animated.View>
  );
}

// One piece of rubbish coming out of the bin.
function Fall({ text, dx, turn, index, count, kind, size, t }: { text: string; dx: number; turn: number; index: number; count: number; kind: 'spill' | 'out'; size: number; t: SharedValue<number> }) {
  const style = useAnimatedStyle(() => {
    if (kind === 'spill') {
      // In step with the bin tipping over (moves.ts 'tip'): out when it lies down, gone before it stands up.
      const at = (t.get() - index * 0.02 + 1) % 1;
      if (at < 0.34 || at > 0.88) return { opacity: 0, transform: [{ translateX: 0 }, { translateY: 0 }, { rotate: '0deg' }, { scale: 0.5 }] };
      const along = (at - 0.34) / 0.54;
      return {
        opacity: at < 0.4 ? (at - 0.34) / 0.06 : at > 0.78 ? (0.88 - at) / 0.1 : 1,
        transform: [{ translateX: size * (0.08 + (dx / 100 - 0.08) * along) }, { translateY: size * (0.04 + 0.22 * along * along) }, { rotate: `${turn * along}deg` }, { scale: 0.5 + 0.5 * Math.min(1, along * 3) }],
      };
    }
    // Thrown up and out, then down.
    const at = (t.get() + index / count) % 1;
    const up = at < 0.35 ? -0.08 - 0.14 * (at / 0.35) : -0.22 + 0.56 * ((at - 0.35) / 0.65) ** 2;
    return {
      opacity: at < 0.12 ? at / 0.12 : at > 0.85 ? (1 - at) / 0.15 : 1,
      transform: [{ translateX: (size * dx * at) / 100 }, { translateY: size * up }, { rotate: `${turn * at}deg` }, { scale: 0.5 + 0.5 * Math.min(1, at / 0.35) }],
    };
  });
  return (
    <Animated.View style={[styles.piece, { left: '42%', top: '30%' }, style]} pointerEvents="none">
      <Text style={{ fontSize: size * 0.15, lineHeight: size * 0.19 }} allowFontScaling={false}>
        {text}
      </Text>
    </Animated.View>
  );
}

// The turning "loading" ring.
function Spinner({ size, t }: { size: number; t: SharedValue<number> }) {
  const style = useAnimatedStyle(() => ({ transform: [{ rotate: `${t.get() * 720}deg` }] }));
  const wide = size * 0.62;
  return <Animated.View style={[styles.spinner, { width: wide, height: wide, borderRadius: wide / 2, borderWidth: size * 0.04, left: (size - wide) / 2, top: size * 0.08 }, style]} pointerEvents="none" />;
}

// The meme words on one line, or on two when they are long ("MAIN" / "CHARACTER").
function captionLines(cap: string): string[] {
  if (cap.length <= 9 || !cap.includes(' ')) return [cap];
  const middle = cap.length / 2;
  let cut = -1;
  for (let at = cap.indexOf(' '); at !== -1; at = cap.indexOf(' ', at + 1)) {
    if (cut === -1 || Math.abs(at - middle) < Math.abs(cut - middle)) cut = at;
  }
  return [cap.slice(0, cut), cap.slice(cut + 1)];
}

// The meme words: white with a black edge (four black copies just behind the white one).
function Caption({ sticker, size, t, family }: { sticker: Meme; size: number; t: SharedValue<number>; family: string | undefined }) {
  const how = sticker.capMove;
  const style = useAnimatedStyle(() => {
    const at = t.get();
    if (how === 'slam') return at < 0.14 ? { opacity: at / 0.14, transform: [{ scale: 2.6 - 1.6 * (at / 0.14) }] } : { opacity: 1, transform: [{ scale: 1 }] };
    if (how === 'flash') return { opacity: (at * 3) % 1 < 0.5 ? 1 : 0.25, transform: [{ scale: 1 }] };
    return { opacity: 1, transform: [{ scale: 1 }] };
  });
  // Long words go on two lines (split at the space nearest the middle), so the letters stay big enough to read.
  const lines = captionLines(sticker.cap);
  const letters = Math.max(...lines.map((line) => line.length));
  const fontSize = (size * (lines.length > 1 ? (letters <= 6 ? 15 : letters <= 9 ? 13 : 11) : letters <= 5 ? 22 : letters <= 7 ? 17 : 14)) / 100;
  const words = lines.join('\n');
  const edge = Math.max(1, size * 0.012);
  const text = { fontFamily: family, fontWeight: family ? ('400' as const) : ('900' as const), fontSize, lineHeight: fontSize * 1.18, letterSpacing: fontSize * 0.02 };
  return (
    <Animated.View style={[styles.caption, style]} pointerEvents="none">
      {[[-edge, 0], [edge, 0], [0, -edge], [0, edge * 1.6]].map(([x, y], index) => (
        <Text key={index} style={[styles.captionText, styles.captionEdge, text, { transform: [{ translateX: x }, { translateY: y }] }]} numberOfLines={lines.length} allowFontScaling={false}>
          {words}
        </Text>
      ))}
      <Text style={[styles.captionText, text]} numberOfLines={lines.length} allowFontScaling={false}>
        {words}
      </Text>
    </Animated.View>
  );
}

export function MemeSticker({ id, small = false, moving = true }: { id: string; small?: boolean; moving?: boolean }) {
  const sticker = memeSticker(id);
  // The meme letters (Anton). Until they have loaded, the phone's own heavy letters are used.
  const [fontsReady] = useFonts({ Anton_400Regular });
  const family = fontsReady ? 'Anton_400Regular' : undefined;
  const t = useLoop(roundMs(sticker?.move ?? 'pulse'), moving && !!sticker, 0.6);
  if (!sticker) return null;
  const size = small ? SMALL : BIG;
  const falls = sticker.falls;
  return (
    <View style={[styles.box, { width: size, height: size }]} accessible accessibilityLabel={`${sticker.name} sticker`}>
      {sticker.spinner ? <Spinner size={size} t={t} /> : null}
      <Mover move={sticker.move} t={t} size={size} style={{ top: size * (sticker.word ? (sticker.small ? 0.16 : 0.06) : 0.1) }}>
        {sticker.word ? (
          <Text
            style={{ fontFamily: family, fontWeight: family ? '400' : '900', fontSize: size * (sticker.small ? 0.36 : 0.58), lineHeight: size * (sticker.small ? 0.46 : 0.7), color: sticker.color, textShadowColor: sticker.move === 'glow' ? sticker.color : '#000000', textShadowRadius: size * (sticker.move === 'glow' ? 0.08 : 0.03) }}
            numberOfLines={1}
            allowFontScaling={false}>
            {sticker.word}
          </Text>
        ) : (
          <Text style={{ fontSize: size * 0.44, lineHeight: size * 0.54 }} allowFontScaling={false}>
            {sticker.emoji}
          </Text>
        )}
      </Mover>
      {sticker.over ? (
        <Mover move={sticker.over.move} t={t} size={size} style={{ top: (size * sticker.over.top) / 100 }}>
          <View style={{ opacity: sticker.over.opacity ?? 1 }}>
            <Text style={{ fontSize: (size * sticker.over.size) / 100, lineHeight: (size * sticker.over.size * 1.2) / 100 }} allowFontScaling={false}>
              {sticker.over.text}
            </Text>
          </View>
        </Mover>
      ) : null}
      {falls ? falls.items.map(([text, dx, turn], index) => <Fall key={index} text={text} dx={dx} turn={turn} index={index} count={falls.items.length} kind={falls.kind} size={size} t={t} />) : null}
      {(sticker.floats ?? []).map((text, index) => (
        <Floater key={index} text={text} index={index} size={size} t={t} />
      ))}
      <Caption sticker={sticker} size={size} t={t} family={family} />
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    overflow: 'hidden',
  },
  across: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  // A bin tips over its foot, not its middle.
  tipFoot: {
    transformOrigin: '50% 85%',
  },
  piece: {
    position: 'absolute',
  },
  spinner: {
    position: 'absolute',
    borderColor: 'rgba(140,140,150,0.3)',
    borderTopColor: '#FF4F9A',
  },
  caption: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: '3%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  captionText: {
    color: '#FFFFFF',
    textAlign: 'center',
    textTransform: 'uppercase',
  },
  captionEdge: {
    position: 'absolute',
    color: '#000000',
  },
});
