import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';

import { Bouncy } from '@/components/Bouncy';
import { colors } from '@/theme';

type Props = {
  icon: keyof typeof Ionicons.glyphMap;
  onPress: () => void;
  size?: number;
  color?: string;
  background?: string;
  label: string;
  style?: StyleProp<ViewStyle>;
  disabled?: boolean;
  // Holding it down keeps pressing it (about 8 times a second) until you let go, like the − and + of a time picker.
  repeat?: boolean;
};

// How often a held-down button presses again.
export const REPEAT_MS = 120;

type Holding = { current: ReturnType<typeof setInterval> | null };
function stopHolding(holding: Holding) {
  if (holding.current !== null) clearInterval(holding.current);
  holding.current = null;
}

// A round button with just an icon (used over the camera and photos).
export function IconButton({
  icon,
  onPress,
  size = 44,
  color,
  background = colors.overlay,
  label,
  style,
  disabled = false,
  repeat = false,
}: Props) {
  // On a plain card-colored button the icon uses the text color (so it shows in light mode too);
  // on dark see-through or colored buttons it's white.
  const iconColor = color ?? (background === colors.card || background === colors.surface ? colors.text : colors.white);

  // Holding it down (`repeat`): each press uses the newest onPress, so it always steps on from what's on screen now.
  const latest = useRef(onPress);
  const holding = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => {
    latest.current = onPress;
  });
  // Stops when it can't be pressed any more, and when it goes off screen.
  useEffect(() => {
    if (disabled) stopHolding(holding);
  }, [disabled]);
  useEffect(() => () => stopHolding(holding), []);

  function press() {
    Haptics.selectionAsync();
    latest.current();
  }

  return (
    <Bouncy
      accessibilityRole="button"
      pressScale={0.85}
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={8}
      onPress={() => {
        if (disabled) return;
        press();
      }}
      onLongPress={
        repeat
          ? () => {
              if (disabled) return;
              stopHolding(holding);
              press();
              holding.current = setInterval(press, REPEAT_MS);
            }
          : undefined
      }
      onPressOut={repeat ? () => stopHolding(holding) : undefined}
      style={[styles.base, { width: size, height: size, borderRadius: size / 2, backgroundColor: background }, style]}>
      <Ionicons name={icon} size={size * 0.5} color={iconColor} />
    </Bouncy>
  );
}

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
