import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { gold } from '@/lib/coins';
import { radius, space } from '@/theme';

// Small shared parts of the two boost screens ("Boost this post" and "My boosts"), in the gold coin look
// (a dark page, gold buttons, white words – the same in every theme).

// Text on these screens grows only a little with big phone text sizes, so nothing is pushed off a small phone.
export const BOOST_MAX_GROW = 1.3;

// The bar at the top: a round back button and the title.
export function BoostHeader({ title }: { title: string }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.bar, { paddingTop: insets.top + space.sm }]}>
      <Pressable onPress={() => router.back()} hitSlop={8} style={styles.back} accessibilityRole="button" accessibilityLabel="Back">
        <Ionicons name="chevron-back" size={22} color={gold.text} />
      </Pressable>
      <Text style={styles.title} numberOfLines={1} maxFontSizeMultiplier={BOOST_MAX_GROW} accessibilityRole="header">
        {title}
      </Text>
      <View style={styles.back} />
    </View>
  );
}

// A gold pill button (or a quiet dark one with `quiet`). While `busy` it shows a spinner and can't be pressed.
export function GoldButton({ title, onPress, quiet = false, busy = false, disabled = false, accessibilityLabel }: {
  title: string;
  onPress: () => void;
  quiet?: boolean;
  busy?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  const off = busy || disabled;
  return (
    <Pressable
      onPress={off ? undefined : onPress}
      disabled={off}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityState={{ disabled: off, busy }}
      style={({ pressed }) => [styles.button, quiet ? styles.buttonQuiet : styles.buttonGold, off && styles.buttonOff, pressed && styles.buttonPressed]}>
      {busy ? (
        <ActivityIndicator color={quiet ? gold.text : gold.onGold} />
      ) : (
        <Text style={[styles.buttonText, quiet && styles.buttonTextQuiet]} numberOfLines={2} maxFontSizeMultiplier={BOOST_MAX_GROW}>
          {title}
        </Text>
      )}
    </Pressable>
  );
}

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
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    flex: 1,
    textAlign: 'center',
    color: gold.text,
    fontSize: 18,
    fontWeight: '800',
  },
  button: {
    minHeight: 52,
    alignSelf: 'stretch',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderRadius: radius.pill,
  },
  buttonGold: {
    backgroundColor: gold.gold,
  },
  buttonQuiet: {
    backgroundColor: gold.card,
    borderWidth: 1,
    borderColor: gold.border,
  },
  buttonOff: {
    opacity: 0.5,
  },
  buttonPressed: {
    opacity: 0.8,
  },
  buttonText: {
    color: gold.onGold,
    fontSize: 16,
    fontWeight: '800',
    textAlign: 'center',
  },
  buttonTextQuiet: {
    color: gold.text,
  },
});
