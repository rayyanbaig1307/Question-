import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { ActivityIndicator, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';

import { Bouncy } from '@/components/Bouncy';
import { colors, pill, radius, space } from '@/theme';
import { thinIcon } from '@/lib/thinIcon';

// ---------------------------------------------------------------------------
// The rounded button of the new look.
//   tone "solid" – the main button on a screen (Post, Add, Next): white with dark words in
//                  Dark mode, dark with light words in Light mode.
//   tone "soft"  – a quieter button in the card color.
//   tone "pink"  – pink with white words (Accept).
// `small` makes a shorter one for inside a row or a card. The words stay on one line: with big text they
// grow a little, and shrink before they would be cut off. It squishes when pressed, with a light tap you
// can feel.
// ---------------------------------------------------------------------------

export type PillTone = 'solid' | 'soft' | 'pink';

type Props = {
  title: string;
  onPress: () => void;
  tone?: PillTone;
  small?: boolean;
  icon?: keyof typeof Ionicons.glyphMap;
  // Shows a spinner in place of the words, and can't be pressed meanwhile.
  loading?: boolean;
  disabled?: boolean;
  // What a screen reader says, when the title alone isn't enough ("Add @sam").
  accessibilityLabel?: string;
  accessibilityHint?: string;
  style?: StyleProp<ViewStyle>;
};

const backgrounds: Record<PillTone, string> = {
  solid: pill.bg,
  soft: colors.card,
  pink: colors.pink,
};

const textColors: Record<PillTone, string> = {
  solid: pill.text,
  soft: colors.text,
  pink: colors.white,
};

// A small one is 36 high: this much extra touch room above and below makes it 44 for your finger.
const SMALL_HIT_SLOP = { top: 4, bottom: 4 };

export function PillButton({
  title,
  onPress,
  tone = 'solid',
  small = false,
  icon,
  loading = false,
  disabled = false,
  accessibilityLabel,
  accessibilityHint,
  style,
}: Props) {
  const inactive = disabled || loading;
  const textColor = textColors[tone];

  return (
    <Bouncy
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? title}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy: loading }}
      disabled={inactive}
      pressScale={0.95}
      hitSlop={small ? SMALL_HIT_SLOP : undefined}
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onPress();
      }}
      style={[styles.base, small && styles.small, { backgroundColor: backgrounds[tone] }, inactive && styles.inactive, style]}>
      {loading ? (
        <ActivityIndicator color={textColor} />
      ) : (
        <>
          {icon ? <Ionicons name={thinIcon(icon)} size={small ? 16 : 20} color={textColor} /> : null}
          <Text
            style={[styles.text, small && styles.smallText, { color: textColor }]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.8}
            maxFontSizeMultiplier={1.3}>
            {title}
          </Text>
        </>
      )}
    </Bouncy>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: 48,
    borderRadius: radius.pill,
    paddingHorizontal: space.xl,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
  },
  small: {
    minHeight: 36,
    paddingHorizontal: space.lg,
  },
  inactive: {
    opacity: 0.5,
  },
  // flexShrink lets the words get smaller (instead of pushing out of the button) when there's little room.
  text: {
    flexShrink: 1,
    fontSize: 16,
    fontWeight: '800',
  },
  smallText: {
    fontSize: 14,
  },
});
