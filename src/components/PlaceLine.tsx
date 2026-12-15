import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, Text, View } from 'react-native';

import { colors, font } from '@/theme';

// 📍 A post's place, under the poster's name (like the song line above it). Just words: nothing to tap, and no map
// – only the area or place name the poster picked is ever known.
export function PlaceLine({ place, onDark = false }: { place: string; onDark?: boolean }) {
  return (
    <View style={styles.line} accessible accessibilityLabel={`Location: ${place}`}>
      <Ionicons name="location-outline" size={12} color={onDark ? colors.white : colors.textMuted} />
      <Text style={[styles.words, onDark && styles.onDark]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
        {place}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  line: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    minWidth: 0,
  },
  words: {
    ...font.small,
    flexShrink: 1,
  },
  onDark: {
    color: colors.white,
  },
});
