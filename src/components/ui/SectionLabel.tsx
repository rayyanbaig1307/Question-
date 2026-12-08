import * as Haptics from 'expo-haptics';
import { Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { colors, space } from '@/theme';

// ---------------------------------------------------------------------------
// The small grey label in CAPITALS above a part of a page ("PEOPLE YOU MAY KNOW", "GROUPS", "CHATS").
// `action` adds a pink word on the right that can be tapped ("+ New").
// A screen reader reads the label as a heading, in normal letters ("Groups", not "G R O U P S").
// It is as wide as the place it is put in: the page adds the space at the sides (or passes `style`).
// ---------------------------------------------------------------------------

export function SectionLabel({ title, action, style }: {
  title: string;
  action?: { label: string; onPress: () => void; accessibilityLabel?: string };
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.row, style]}>
      <Text style={styles.title} accessibilityRole="header" accessibilityLabel={spoken(title)} maxFontSizeMultiplier={1.3}>
        {title}
      </Text>
      {action ? (
        <Pressable
          onPress={() => {
            Haptics.selectionAsync();
            action.onPress();
          }}
          hitSlop={8}
          style={({ pressed }) => [styles.action, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={action.accessibilityLabel ?? action.label}>
          <Text style={styles.actionText} numberOfLines={1} maxFontSizeMultiplier={1.3}>
            {action.label}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

// "PEOPLE YOU MAY KNOW" → "People you may know".
function spoken(title: string): string {
  const words = title.trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 32,
  },
  // Long labels go onto a second line; they are never cut off.
  title: {
    flex: 1,
    color: colors.textMuted,
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },
  // With the extra touch room around it (hitSlop), there are 48 points for your finger.
  action: {
    minHeight: 32,
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.6,
  },
  actionText: {
    color: colors.pink,
    fontSize: 14,
    fontWeight: '800',
  },
});
