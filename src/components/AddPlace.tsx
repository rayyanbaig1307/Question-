import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { useOverlays } from '@/components/Overlays';
import { findPlacesHere, placeProblem } from '@/lib/geotag';
import { colors, font, radius, space } from '@/theme';

// 📍 "Add location" on the screens where you make or edit a post (optional). Tapping it finds where you are and
// lets you pick the area or the place there (lib/geotag.ts). Once picked it shows the place; tap it to change it,
// or ✕ to take it off.
export function AddPlace({ value, onChange }: { value: string | null; onChange: (place: string | null) => void }) {
  const { showOptions, showToast } = useOverlays();
  const [finding, setFinding] = useState(false);

  async function pick() {
    if (finding) return;
    setFinding(true);
    const found = await findPlacesHere();
    setFinding(false);
    if (found.kind !== 'ready') {
      showToast(placeProblem(found));
      return;
    }
    showOptions({
      title: 'Add location',
      message: 'Shown under your name on this post',
      options: found.places.map((place) => ({ label: place, onPress: () => onChange(place) })),
    });
  }

  return (
    <View style={styles.row}>
      <Pressable
        onPress={pick}
        disabled={finding}
        accessibilityRole="button"
        accessibilityLabel={value ? `Location: ${value}` : 'Add location'}
        accessibilityHint={value ? 'Pick another place' : 'Optional. Shows the area or place under your name'}
        style={({ pressed }) => [styles.main, pressed && styles.pressed]}>
        <View style={styles.icon}>
          {finding ? <ActivityIndicator color={colors.text} /> : <Ionicons name="location-outline" size={20} color={colors.text} />}
        </View>
        <View style={styles.words}>
          <Text style={styles.title} numberOfLines={1}>
            {value ?? 'Add location'}
          </Text>
          <Text style={styles.small}>{finding ? 'Finding where you are…' : value ? 'Tap to change' : 'Optional'}</Text>
        </View>
        {value ? null : <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />}
      </Pressable>
      {value ? (
        <Pressable onPress={() => onChange(null)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Remove the location" style={styles.remove}>
          <Ionicons name="close" size={18} color={colors.textFaint} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: space.sm,
    borderRadius: radius.md,
    backgroundColor: colors.card,
    minHeight: 56,
  },
  main: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  pressed: {
    opacity: 0.7,
  },
  icon: {
    width: 40,
    height: 40,
    borderRadius: radius.sm,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  words: {
    flex: 1,
    gap: 1,
  },
  title: {
    ...font.body,
    fontWeight: '700',
  },
  small: {
    ...font.small,
  },
  remove: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
