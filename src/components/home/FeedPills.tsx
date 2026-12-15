import * as Haptics from 'expo-haptics';
import { StyleSheet, Text, View } from 'react-native';

import { Bouncy } from '@/components/Bouncy';
import { colors, pill, radius, space } from '@/theme';

// ---------------------------------------------------------------------------
// The two pills under Home's logo: Friends | Besties.
//   Friends – the usual feed (the posts of your friends, the people you follow and yours, then everyone else's).
//   Besties – only posts by the friends you pinned as besties 💗.
// The one you're on is filled in like the main button (white in Dark mode, dark in Light mode); the other one
// is a quiet card color. Home only shows these when this server has besties.
// A screen reader reads them as two tabs and says which one is selected.
// ---------------------------------------------------------------------------

export type FeedTab = 'friends' | 'besties';

const TABS: { key: FeedTab; label: string; spoken: string }[] = [
  { key: 'friends', label: 'Friends', spoken: "Friends' posts" },
  { key: 'besties', label: 'Besties', spoken: "Besties' posts" },
];

// A pill is 34 high: this much extra touch room above and below makes it 44 for your finger.
const HIT_SLOP = { top: 5, bottom: 5 };

export function FeedPills({ value, onChange }: { value: FeedTab; onChange: (tab: FeedTab) => void }) {
  return (
    <View style={styles.row} accessibilityRole="tablist">
      {TABS.map((tab) => {
        const selected = tab.key === value;
        return (
          <Bouncy
            key={tab.key}
            style={[styles.pill, selected && styles.pillOn]}
            pressScale={0.94}
            hitSlop={HIT_SLOP}
            onPress={() => {
              if (selected) return;
              Haptics.selectionAsync();
              onChange(tab.key);
            }}
            accessibilityRole="tab"
            // "This is the one you're on", said twice: phones read the first, the web app only the second.
            accessibilityState={{ selected }}
            aria-selected={selected}
            accessibilityLabel={tab.spoken}>
            <Text style={[styles.text, selected && styles.textOn]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
              {tab.label}
            </Text>
          </Bouncy>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  // With very big text the pills go onto a second line instead of being cut off.
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
    paddingHorizontal: space.lg,
    // Room above too, so the pills don't sit on the Friends | Communities line.
    paddingTop: space.md,
    paddingBottom: space.sm,
  },
  pill: {
    minHeight: 34,
    paddingHorizontal: space.lg,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
  },
  pillOn: {
    backgroundColor: pill.bg,
  },
  text: {
    color: colors.textMuted,
    fontSize: 14,
    fontWeight: '600',
  },
  textOn: {
    color: pill.text,
  },
});
