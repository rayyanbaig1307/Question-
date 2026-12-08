import * as Haptics from 'expo-haptics';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, space } from '@/theme';

// ---------------------------------------------------------------------------
// One number beside your picture on the Me tab: "21 Posts", "134 Friends", "69 Views".
// `value` null = not loaded (yet): it shows "–", never a made-up 0.
// `spoken` is what a screen reader says ("134 friends"). With `onPress` it is a button (Friends, Views).
// On a small phone or with big text the number and the word get smaller instead of being cut off.
// ---------------------------------------------------------------------------

export function MeStat({ value, word, spoken, onPress, hint }: {
  value: number | null;
  word: string;
  spoken: string;
  onPress?: () => void;
  hint?: string;
}) {
  const inside = (
    <>
      <Text style={styles.number} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} maxFontSizeMultiplier={1.3}>
        {value === null ? '–' : value}
      </Text>
      <Text style={styles.word} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} maxFontSizeMultiplier={1.3}>
        {word}
      </Text>
    </>
  );

  if (!onPress) {
    return (
      <View style={styles.stat} accessible accessibilityLabel={spoken}>
        {inside}
      </View>
    );
  }
  return (
    <Pressable
      onPress={() => {
        Haptics.selectionAsync();
        onPress();
      }}
      style={({ pressed }) => [styles.stat, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={spoken}
      accessibilityHint={hint}>
      {inside}
    </Pressable>
  );
}

// "1 post", "21 posts" – or just "Posts" while there is no number.
export function countWords(value: number | null, one: string, many: string): string {
  if (value === null) return many.charAt(0).toUpperCase() + many.slice(1);
  return `${value} ${value === 1 ? one : many}`;
}

const styles = StyleSheet.create({
  // Each number takes an equal share of the row, and at least 44 points of height for your finger.
  stat: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: space.xs,
  },
  pressed: {
    opacity: 0.6,
  },
  number: {
    color: colors.text,
    fontSize: 22,
    fontWeight: '900',
  },
  word: {
    color: colors.textMuted,
    fontSize: 13,
    fontWeight: '600',
  },
});
