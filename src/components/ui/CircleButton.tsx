import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { StyleSheet, Text, View } from 'react-native';

import { Bouncy } from '@/components/Bouncy';
import { colors, pill } from '@/theme';
import { thinIcon } from '@/lib/thinIcon';

// ---------------------------------------------------------------------------
// A round button with just an icon: the bell, the pencil, the gear, add a friend, scan, share.
//   tone "soft"  – card color (the usual one, at the top of a page)
//   tone "solid" – like the main button (white in Dark mode, dark in Light mode)
//   tone "pink"  – pink with a white icon
// `dot` puts a small pink dot on its corner (something new is waiting). `count` shows a small pink number
// there instead (99+ above 99). The dot and the number are only for the eyes: say the news in `label`
// ("Inbox, 3 new"), which is what a screen reader reads.
// ---------------------------------------------------------------------------

export type CircleTone = 'soft' | 'solid' | 'pink';

type Props = {
  icon: keyof typeof Ionicons.glyphMap;
  // What a screen reader says ("Settings").
  label: string;
  onPress: () => void;
  dot?: boolean;
  count?: number;
  size?: number;
  tone?: CircleTone;
  disabled?: boolean;
};

const backgrounds: Record<CircleTone, string> = {
  soft: colors.card,
  solid: pill.bg,
  pink: colors.pink,
};

const iconColors: Record<CircleTone, string> = {
  soft: colors.text,
  solid: pill.text,
  pink: colors.white,
};

export function CircleButton({ icon, label, onPress, dot = false, count = 0, size = 40, tone = 'soft', disabled = false }: Props) {
  // Extra touch room around a small button, so there are always at least 44 points for your finger.
  const hitSlop = Math.max(4, Math.ceil((44 - size) / 2));
  const showCount = count > 0;

  return (
    <Bouncy
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      pressScale={0.85}
      hitSlop={hitSlop}
      onPress={() => {
        Haptics.selectionAsync();
        onPress();
      }}
      style={[
        styles.base,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: backgrounds[tone] },
        disabled && styles.inactive,
      ]}>
      <Ionicons name={thinIcon(icon)} size={Math.round(size * 0.5)} color={iconColors[tone]} />
      {showCount ? (
        <View style={styles.count} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Text style={styles.countText} maxFontSizeMultiplier={1.2}>
            {count > 99 ? '99+' : count}
          </Text>
        </View>
      ) : dot ? (
        <View style={styles.dot} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
      ) : null}
    </Bouncy>
  );
}

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  inactive: {
    opacity: 0.5,
  },
  // The thin edge in the page color keeps the dot and the number apart from the button under them.
  dot: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: colors.pink,
    borderWidth: 2,
    borderColor: colors.bg,
  },
  count: {
    position: 'absolute',
    top: -4,
    right: -6,
    minWidth: 20,
    minHeight: 20,
    borderRadius: 10,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.pink,
    borderWidth: 2,
    borderColor: colors.bg,
  },
  countText: {
    color: colors.white,
    fontSize: 11,
    fontWeight: '700',
  },
});
