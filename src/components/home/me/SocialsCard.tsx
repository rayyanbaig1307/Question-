import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { PillButton } from '@/components/ui/PillButton';
import { colors, radius, space } from '@/theme';

// ---------------------------------------------------------------------------
// The tip on the Me tab when you have no social links yet: "Add your Snap and Insta so friends can find you".
// "Add" opens Edit profile (where the usernames go). ✕ closes the tip on this phone (the page remembers it –
// lib/meCards.ts).
// ---------------------------------------------------------------------------

export function SocialsCard({ onAdd, onHide }: { onAdd: () => void; onHide: () => void }) {
  return (
    <View style={styles.card}>
      <Text style={styles.text} maxFontSizeMultiplier={1.4}>
        Add your Snap and Insta so friends can find you
      </Text>
      <PillButton title="Add" small onPress={onAdd} accessibilityLabel="Add your Snapchat and Instagram" />
      <Pressable
        onPress={() => {
          Haptics.selectionAsync();
          onHide();
        }}
        hitSlop={10}
        style={({ pressed }) => [styles.close, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel="Hide this tip">
        <Ionicons name="close" size={20} color={colors.textMuted} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
    paddingLeft: space.lg,
    paddingRight: space.md,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
  },
  // The words take the room that is left and wrap onto more lines when needed.
  text: {
    flex: 1,
    minWidth: 0,
    color: colors.text,
    fontSize: 15,
    fontWeight: '700',
    lineHeight: 20,
  },
  // 24 points, plus 10 all around (hitSlop) = 44 for your finger.
  close: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.6,
  },
});
