import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, font, radius, space } from '@/theme';

// How much the words on the card may grow with the phone's big-text setting.
const BIG_TEXT_LIMIT = 1.4;

// 📇 The card just above "Invite friends to Peekaboo" on the Friends tab: "Import contacts". Tapping it opens the
// Invite contacts screen (src/app/(app)/contacts.tsx). Only shown on app builds that can read contacts
// (lib/contacts.ts – CONTACTS_AVAILABLE).
export function ImportContactsCard({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      onPress={() => {
        Haptics.selectionAsync();
        onPress();
      }}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel="Import contacts"
      accessibilityHint="Shows your phone's contacts so you can invite them">
      <View style={styles.icon}>
        <Ionicons name="book" size={22} color={colors.text} />
      </View>
      <View style={styles.words}>
        <Text style={styles.title} numberOfLines={2} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          Import contacts
        </Text>
        <Text style={styles.note} numberOfLines={2} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          Invite friends from your phone
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={22} color={colors.text} accessibilityElementsHidden importantForAccessibility="no" />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 68,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
  },
  pressed: {
    backgroundColor: colors.cardPressed,
  },
  icon: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.cardPressed,
  },
  words: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    ...font.body,
    fontWeight: '800',
  },
  note: {
    ...font.small,
  },
});
