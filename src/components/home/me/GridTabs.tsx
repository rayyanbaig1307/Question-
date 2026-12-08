import * as Haptics from 'expo-haptics';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, space } from '@/theme';

// ---------------------------------------------------------------------------
// "Posts | Keeps" above the grid on the Me tab. The one you're on is bright, with a line under it.
// A screen reader hears them as tabs, and which one is picked.
// ---------------------------------------------------------------------------

export type GridTab = 'posts' | 'keeps';

const TABS: { key: GridTab; label: string }[] = [
  { key: 'posts', label: 'Posts' },
  { key: 'keeps', label: 'Keeps' },
];

export function GridTabs({ tab, onChange }: { tab: GridTab; onChange: (tab: GridTab) => void }) {
  return (
    <View style={styles.row} accessibilityRole="tablist">
      {TABS.map((item) => {
        const selected = item.key === tab;
        return (
          <Pressable
            key={item.key}
            onPress={() => {
              if (selected) return;
              Haptics.selectionAsync();
              onChange(item.key);
            }}
            style={styles.tab}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            accessibilityLabel={item.label}>
            <Text style={[styles.label, selected && styles.selectedLabel]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
              {item.label}
            </Text>
            <View style={[styles.line, selected && styles.selectedLine]} />
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  // A thin line under the whole row, as wide as the screen.
  row: {
    flexDirection: 'row',
    gap: space.xl,
    paddingHorizontal: space.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  // At least 44 points tall for your finger.
  tab: {
    minHeight: 44,
    justifyContent: 'flex-end',
    gap: space.sm,
  },
  label: {
    color: colors.textMuted,
    fontSize: 16,
    fontWeight: '700',
  },
  selectedLabel: {
    color: colors.text,
    fontWeight: '900',
  },
  // The line under a tab: only the picked one is filled in (the others keep the same room, so nothing moves).
  line: {
    height: 3,
    borderRadius: 2,
  },
  selectedLine: {
    backgroundColor: colors.text,
  },
});
