import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import type { Keep } from '@/lib/keeps';
import { colors } from '@/theme';

// ---------------------------------------------------------------------------
// One square in the Keeps grid on the Me tab: a photo or video you kept from the editor (only you see these).
// Tap it to open it (save it to Photos, post it, or delete it). A video has a small camera in its corner.
// `uri`: the picture's link once it has loaded.
// ---------------------------------------------------------------------------

export function KeepTile({ keep, size, uri }: { keep: Keep; size: number; uri: string | undefined }) {
  const video = keep.media_type === 'video';
  return (
    <Pressable
      onPress={() => router.push(`/keeps/${keep.id}`)}
      style={({ pressed }) => [{ width: size, height: size }, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={video ? 'Open this kept video' : 'Open this kept photo'}>
      {uri ? (
        <Image source={{ uri }} style={styles.image} contentFit="cover" transition={200} recyclingKey={keep.id} />
      ) : (
        <View style={[styles.image, styles.loading]} />
      )}
      {video ? (
        <View style={styles.videoMark} pointerEvents="none">
          <Ionicons name="videocam" size={14} color={colors.white} />
        </View>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  image: {
    flex: 1,
  },
  loading: {
    backgroundColor: colors.card,
  },
  pressed: {
    opacity: 0.8,
  },
  videoMark: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: colors.overlayStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
