import * as Haptics from 'expo-haptics';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, space } from '@/theme';

// ---------------------------------------------------------------------------
// The two words at the top of Home: Friends | Communities (the owner, 12 Dec 2026). Like X: plain words, the one
// you're on is bold with a short line under it, the other is grey. A thin line runs under both.
// A screen reader reads them as two tabs and says which one is selected.
// Hidden since 18 Dec 2026 (the owner, with the Plans tab): Home only draws this while COMMUNITIES_SHOWN in
// lib/communities.ts is true. Nothing here changed, so that one switch brings it back.
// ---------------------------------------------------------------------------

export type HomeView = 'friends' | 'communities';

const VIEWS: { key: HomeView; label: string }[] = [
  { key: 'friends', label: 'Friends' },
  { key: 'communities', label: 'Communities' },
];

export function HomeSwitch({ value, onChange }: { value: HomeView; onChange: (view: HomeView) => void }) {
  return (
    <View style={styles.row} accessibilityRole="tablist">
      {VIEWS.map((view) => {
        const selected = view.key === value;
        return (
          <Pressable
            key={view.key}
            style={styles.tab}
            onPress={() => {
              if (selected) return;
              Haptics.selectionAsync();
              onChange(view.key);
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            aria-selected={selected}
            accessibilityLabel={view.label}>
            <Text style={[styles.text, selected && styles.textOn]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
              {view.label}
            </Text>
            <View style={[styles.line, selected && styles.lineOn]} />
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    paddingTop: space.md,
    minHeight: 48,
    justifyContent: 'space-between',
  },
  text: {
    fontSize: 15,
    fontWeight: '500',
    color: colors.textMuted,
  },
  textOn: {
    fontWeight: '700',
    color: colors.text,
  },
  line: {
    marginTop: space.md,
    height: 4,
    width: 56,
    borderRadius: 2,
    backgroundColor: 'transparent',
  },
  lineOn: {
    backgroundColor: colors.blue,
  },
});
