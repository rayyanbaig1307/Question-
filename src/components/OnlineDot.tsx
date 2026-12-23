import { StyleSheet, View } from 'react-native';

import { colors } from '@/theme';

// See who's online 🟢: the small green dot on a friend's picture while they have Peekaboo open (lib/online.ts).
// Put it inside a View that wraps the picture (the dot sits on its bottom-right edge). `size`: the picture's size.
// `edge`: the color around the dot, the same as what's behind the picture, so the dot looks cut into it.
// Screen readers don't hear the dot itself; the row it's in says "online now" in its label.
export function OnlineDot({ size, edge = colors.bg }: { size: number; edge?: string }) {
  const dot = Math.max(10, Math.round(size * 0.28));
  const border = dot >= 14 ? 3 : 2;
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.dot, { width: dot, height: dot, borderRadius: dot / 2, borderWidth: border, borderColor: edge }]}
    />
  );
}

const styles = StyleSheet.create({
  dot: {
    position: 'absolute',
    right: -1,
    bottom: -1,
    backgroundColor: colors.green,
  },
});
