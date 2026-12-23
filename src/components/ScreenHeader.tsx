import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Bouncy } from '@/components/Bouncy';
import { colors, font, gradients, space } from '@/theme';
import { thinIcon } from '@/lib/thinIcon';

// The bar at the top of a screen: a round back button, a title, and an optional button on the right.
// It is drawn by the app itself (not the phone), so it always matches the app's colors.
// `background`: the bar's colour, when it isn't the usual one (the Me tab passes theme.ts pageBackground, so a
// Peekaboo+ theme's moving picture shows through like on the other tabs).
// `rightWide`: the right side holds more than one round button (the coin chip + the gear on your own profile), so
// it takes the room it needs and the title gets what is left (with no back button, the empty left side gives its
// room to the title too).
export function ScreenHeader({ title, titleContent, right, onBack, showBack = true, background, rightWide = false }: {
  title?: string;
  // Something richer than plain text in the middle (e.g. a picture + name).
  titleContent?: ReactNode;
  right?: ReactNode;
  onBack?: () => void;
  showBack?: boolean;
  background?: string;
  rightWide?: boolean;
}) {
  const insets = useSafeAreaInsets();

  return (
    <View style={[styles.bar, { paddingTop: insets.top + space.sm }, background ? { backgroundColor: background } : null]}>
      <View style={[styles.side, rightWide && !showBack ? styles.none : null]}>
        {showBack ? <BackButton onPress={onBack ?? (() => router.back())} /> : null}
      </View>
      <View style={styles.middle}>
        {titleContent ?? (
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
        )}
      </View>
      <View style={[styles.side, styles.right, rightWide ? styles.wide : null]}>{right}</View>
    </View>
  );
}

export function BackButton({ onPress }: { onPress: () => void }) {
  return <RoundIconButton icon="chevron-back" label="Go back" onPress={onPress} />;
}

// A small dark round button with an icon (back, •••, …).
export function RoundIconButton({ icon, label, onPress }: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
}) {
  return (
    <Bouncy
      accessibilityRole="button"
      pressScale={0.85}
      accessibilityLabel={label}
      hitSlop={10}
      onPress={() => {
        Haptics.selectionAsync();
        onPress();
      }}
      style={[styles.round, styles.back]}>
      <Ionicons name={thinIcon(icon)} size={icon === 'chevron-back' ? 24 : 20} color={colors.text} />
    </Bouncy>
  );
}

// A small round button filled with the pink → purple brand colors.
export function BrandIconButton({ icon, label, onPress }: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
}) {
  return (
    <Bouncy
      accessibilityRole="button"
      pressScale={0.85}
      accessibilityLabel={label}
      hitSlop={10}
      onPress={() => {
        Haptics.selectionAsync();
        onPress();
      }}
      style={styles.round}>
      <LinearGradient colors={gradients.brand} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.gradient}>
        <Ionicons name={thinIcon(icon)} size={20} color={colors.onAccent} />
      </LinearGradient>
    </Bouncy>
  );
}

const SIZE = 40;

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
    backgroundColor: colors.bg,
  },
  side: {
    width: 56,
  },
  right: {
    alignItems: 'flex-end',
  },
  none: {
    width: 0,
  },
  wide: {
    width: undefined,
    minWidth: 56,
    marginLeft: space.sm,
  },
  middle: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
  },
  title: {
    ...font.heading,
    fontSize: 18,
  },
  round: {
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    overflow: 'hidden',
  },
  back: {
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gradient: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
