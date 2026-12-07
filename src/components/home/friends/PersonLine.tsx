import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { PlusStar } from '@/components/PlusStar';
import { StoryAvatar } from '@/components/StoryAvatar';
import type { Profile } from '@/lib/types';
import { colors, font, space } from '@/theme';

// How much the words in a row may grow with the phone's big-text setting.
const BIG_TEXT_LIMIT = 1.4;

// One person under "People you may know" on the Friends tab: picture, name, a short grey line under it
// ("Added you", "3 friends in common") and the buttons on the right (`right`).
// Tapping the person opens their profile. The picture shows their story ring (tap → their story).
// On a small phone the name gets shorter first ("Bentley Gr…"): the buttons are never cut off.
export function PersonLine({ person, note, right }: { person: Profile; note: string; right?: ReactNode }) {
  const name = person.display_name || person.username;
  return (
    <View style={styles.row}>
      <Pressable
        style={({ pressed }) => [styles.person, pressed && styles.pressed]}
        onPress={() => router.push(`/profile/${person.id}`)}
        accessibilityRole="button"
        accessibilityLabel={`Open @${person.username}. ${note}`}>
        <StoryAvatar person={person} size={48} />
        <View style={styles.names}>
          <View style={styles.nameLine}>
            <Text style={styles.name} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
              {name}
            </Text>
            <PlusStar userId={person.id} name={name} />
          </View>
          <Text style={styles.note} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
            {note}
          </Text>
        </View>
      </Pressable>
      {right ? <View style={styles.right}>{right}</View> : null}
    </View>
  );
}

// The small ✕ at the end of a row ("Decline @sam", "Hide @sam"). `label` is what a screen reader says.
export function RowClose({ label, onPress, disabled = false }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable
      onPress={() => {
        Haptics.selectionAsync();
        onPress();
      }}
      disabled={disabled}
      // 32 wide plus 6 all around: 44 points for your finger.
      hitSlop={6}
      style={({ pressed }) => [styles.close, (pressed || disabled) && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}>
      <Ionicons name="close" size={20} color={colors.textMuted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 56,
  },
  // The person takes the room that is left over, and gets narrower before the buttons do.
  person: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.xs,
  },
  pressed: {
    opacity: 0.6,
  },
  names: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  nameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  name: {
    ...font.body,
    fontWeight: '800',
    flexShrink: 1,
  },
  note: {
    ...font.small,
  },
  right: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  close: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
