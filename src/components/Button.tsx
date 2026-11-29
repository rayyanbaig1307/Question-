import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { ActivityIndicator, StyleSheet, Text, type StyleProp, type ViewStyle } from 'react-native';

import { Bouncy } from '@/components/Bouncy';
import { colors, gradients, radius, space } from '@/theme';

type Variant = 'primary' | 'secondary' | 'pink' | 'danger' | 'plain';

type Props = {
  title: string;
  onPress: () => void;
  variant?: Variant;
  icon?: keyof typeof Ionicons.glyphMap;
  loading?: boolean;
  disabled?: boolean;
  small?: boolean;
  style?: StyleProp<ViewStyle>;
  // What a screen reader says, when the title alone isn't enough (e.g. two "Say hi" buttons: "…to Bob", "…to Cara").
  accessibilityLabel?: string;
};

const backgrounds: Record<Variant, string> = {
  primary: colors.accent,
  secondary: colors.card,
  pink: colors.pink,
  danger: colors.red,
  plain: 'transparent',
};

const textColors: Record<Variant, string> = {
  primary: colors.onAccent,
  secondary: colors.text,
  pink: colors.white,
  danger: colors.white,
  plain: colors.textMuted,
};

// A big, friendly, rounded button that bounces when you tap it.
export function Button({ title, onPress, variant = 'primary', icon, loading, disabled, small, style, accessibilityLabel }: Props) {
  const inactive = disabled || loading;
  const textColor = textColors[variant];

  return (
    <Bouncy
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      disabled={inactive}
      pressScale={0.95}
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onPress();
      }}
      style={[
        styles.base,
        small && styles.small,
        { backgroundColor: backgrounds[variant] },
        inactive && styles.inactive,
        style,
      ]}>
      {variant === 'primary' ? (
        <LinearGradient
          colors={gradients.brand}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      {loading ? (
        <ActivityIndicator color={textColor} />
      ) : (
        <>
          {icon ? <Ionicons name={icon} size={small ? 16 : 20} color={textColor} /> : null}
          <Text style={[styles.text, small && styles.smallText, { color: textColor }]}>{title}</Text>
        </>
      )}
    </Bouncy>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: 54,
    borderRadius: radius.pill,
    paddingHorizontal: space.xl,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    overflow: 'hidden',
  },
  small: {
    minHeight: 38,
    paddingHorizontal: space.lg,
  },
  inactive: {
    opacity: 0.5,
  },
  text: {
    fontSize: 17,
    fontWeight: '800',
  },
  smallText: {
    fontSize: 14,
  },
});
