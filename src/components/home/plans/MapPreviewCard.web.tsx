import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { PillButton } from '@/components/ui/PillButton';
import type { FriendLocation } from '@/lib/location';
import { colors, font, radius, space } from '@/theme';
import { friendSpots, onMapWords } from './mapPreview';

// How much the words may grow with the phone's big-text setting.
const BIG_TEXT_LIMIT = 1.4;

// 🗺️ The map card on the Plans tab, for the web version of the app. A browser has no phone map (loading
// react-native-maps there crashes the app – see src/app/(app)/map.web.tsx), so this is the same card without the
// picture: how many friends are on the map, and a tap opens the Friend Map. Nobody sharing: "No friends on the map
// yet." and Invite friends. The same props as MapPreviewCard.tsx.
export function MapPreviewCard({ me, spots, failed }: {
  me: string;
  visible: boolean;
  spots: readonly FriendLocation[] | null;
  failed: boolean;
}) {
  const friends = friendSpots(spots, me);
  if (spots === null && !failed) return null;
  if (friends.length === 0 && !failed) {
    return (
      <View style={styles.card}>
        <Text style={styles.title} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          🗺️ No friends on the map yet.
        </Text>
        <PillButton title="Invite friends" tone="soft" small icon="paper-plane" onPress={() => router.push('/invite-friends')} />
      </View>
    );
  }
  return (
    <Pressable
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      onPress={() => router.push('/map')}
      accessibilityRole="button"
      accessibilityLabel="Open the Friend Map">
      <Text style={styles.title} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
        🗺️ {failed ? 'Friend Map' : onMapWords(friends.length)}
      </Text>
      <Text style={styles.note} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
        Open ›
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: space.lg,
    gap: space.md,
    alignItems: 'flex-start',
    borderRadius: radius.md,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  pressed: {
    opacity: 0.8,
  },
  title: {
    ...font.body,
    fontWeight: '700',
  },
  note: {
    ...font.small,
  },
});
