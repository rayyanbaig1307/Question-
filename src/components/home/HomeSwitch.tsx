import * as Haptics from 'expo-haptics';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { COMMUNITIES_SHOWN } from '@/lib/communities';
import { colors, space } from '@/theme';

// ---------------------------------------------------------------------------
// The words at the top of Home: Friends | Journal | Pull up | Communities (the owner, 12 Dec 2026; Pull up – the friend
// map – came first on 19 Dec and went second on 29 Dec, when Home went back to opening on the feed; Journal 📓 – your
// own notebook – went in between Friends and Pull up on 31 Dec: "friends, the notebook tab, pull up, communities"). Like X: plain words, the one
// you're on is bold with a short line under it, the other is grey. A thin line runs under both.
// A screen reader reads them as tabs and says which one is selected.
// Communities is only there while COMMUNITIES_SHOWN in lib/communities.ts is true (hidden 18 Dec, back 19 Dec 2026);
// when it is off the switch is Friends | Journal | Pull up.
// ---------------------------------------------------------------------------

export type HomeView = 'pullup' | 'friends' | 'journal' | 'communities';

export const VIEWS: { key: HomeView; label: string }[] = [
  { key: 'friends', label: 'Friends' },
  { key: 'journal', label: 'Journal' },
  { key: 'pullup', label: 'Pull up' },
  ...(COMMUNITIES_SHOWN ? [{ key: 'communities' as const, label: 'Communities' }] : []),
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
            <Text style={[styles.text, selected && styles.textOn]} numberOfLines={1} maxFontSizeMultiplier={1.3} adjustsFontSizeToFit minimumFontScale={0.8}>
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
    paddingHorizontal: 2,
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
    width: 48,
    borderRadius: 2,
    backgroundColor: 'transparent',
  },
  lineOn: {
    backgroundColor: colors.accent,
  },
});
