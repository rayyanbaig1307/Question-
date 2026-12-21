import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Bouncy } from '@/components/Bouncy';
import { gold } from '@/lib/coins';
import { space } from '@/theme';

// The bar at the top of every coin screen (the store, the history, Send coins, the rich list, the boosts): a
// round back button and (if given) a title, in the gold look – dark with white words in every theme (also the
// phone's clock and battery). It leaves room for the phone's status bar by itself.
// `right`: something small for the right end (the rich list's "Last week" switch).
// `onBack`: what the back button does when plain "go back" isn't right (Send coins steps back first).
// `backOff`: the back button can't be pressed right now (while coins are being sent).
export function GoldHeader({ title, right, onBack, backOff = false }: { title?: string; right?: ReactNode; onBack?: () => void; backOff?: boolean }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.bar, { paddingTop: insets.top + space.sm }]}>
      {/* The page is dark in every theme, so the clock and battery at the very top are white. */}
      <StatusBar style="light" />
      <Bouncy
        accessibilityRole="button"
        accessibilityLabel="Go back"
        accessibilityState={{ disabled: backOff }}
        disabled={backOff}
        pressScale={0.85}
        hitSlop={10}
        onPress={() => {
          Haptics.selectionAsync();
          if (onBack) onBack();
          else router.back();
        }}
        style={styles.back}>
        <Ionicons name="chevron-back" size={24} color={gold.text} />
      </Bouncy>
      {title ? (
        <Text style={styles.title} numberOfLines={1} accessibilityRole="header" maxFontSizeMultiplier={1.3}>
          {title}
        </Text>
      ) : (
        // No title: nothing for a screen reader to stop on, just the room.
        <View style={styles.room} />
      )}
      {/* The right end: what the screen gave, or an empty place that keeps the title in the middle. */}
      {right ?? <View style={styles.side} />}
    </View>
  );
}

const SIZE = 40;

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
    backgroundColor: gold.bg,
  },
  back: {
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: gold.border,
    backgroundColor: gold.card,
  },
  title: {
    flex: 1,
    minWidth: 0,
    textAlign: 'center',
    color: gold.text,
    fontSize: 18,
    fontWeight: '700',
  },
  room: {
    flex: 1,
  },
  side: {
    width: SIZE,
  },
});
