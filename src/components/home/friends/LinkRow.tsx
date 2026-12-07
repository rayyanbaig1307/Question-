import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, font, radius, space } from '@/theme';

// How much the words in the row may grow with the phone's big-text setting.
const BIG_TEXT_LIMIT = 1.4;

// A row on the Friends tab that opens another screen: "My friends" (with how many you have) and "Besties 💗".
// `count`: the real number shown on the right. Leave it out while it isn't known yet: no number is shown then.
// `label`: what a screen reader says ("My friends, 12 friends").
export function LinkRow({ icon, title, count, label, onPress }: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  count?: number;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={() => {
        Haptics.selectionAsync();
        onPress();
      }}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={label}>
      <View style={styles.bubble}>
        <Ionicons name={icon} size={20} color={colors.text} />
      </View>
      <Text style={styles.title} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
        {title}
      </Text>
      {count === undefined ? null : (
        <Text style={styles.count} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          {count}
        </Text>
      )}
      <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 60,
    paddingVertical: space.sm,
    paddingHorizontal: space.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
  },
  pressed: {
    backgroundColor: colors.cardPressed,
  },
  // The round spot behind the icon: the same width as the picture on the invite card above, so they line up.
  bubble: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.cardPressed,
  },
  // The title gets shorter before the number does.
  title: {
    ...font.body,
    fontWeight: '800',
    flex: 1,
    minWidth: 0,
  },
  count: {
    ...font.body,
    fontWeight: '800',
    color: colors.textMuted,
    flexShrink: 0,
  },
});
