import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native';

import { gold } from '@/lib/coins';
import { radius, space } from '@/theme';

// Small shared parts of the two boost screens ("Boost this post" and "My boosts"), in the gold coin look
// (a dark page, gold buttons, white words – the same in every theme). The bar at the top of both screens is the
// one every coin screen has: components/coins/GoldHeader.tsx.

// Text on these screens grows only a little with big phone text sizes, so nothing is pushed off a small phone.
export const BOOST_MAX_GROW = 1.3;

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
