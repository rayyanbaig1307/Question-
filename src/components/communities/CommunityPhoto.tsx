import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useState } from 'react';
import { Modal, Pressable, StyleSheet } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ZoomableImage } from '@/components/ZoomableImage';
import { colors, space } from '@/theme';

// The shape a photo is shown in: its own shape, but never taller than 4:5 or wider than 2:1 (then the whole photo
// still shows, with dark edges – nothing is cut off).
const TALLEST = 4 / 5;
const WIDEST = 2;
export function photoShape(width: number | undefined, height: number | undefined): number {
  if (!width || !height) return 4 / 3;
  return Math.min(WIDEST, Math.max(TALLEST, width / height));
}

// 📷 A photo in a community post (or one being written): the whole photo at its own shape. Tap it to see it full
// screen (pinch or double-tap to zoom, ✕ or tap outside to close). `width`/`height`: known size, when there is one.
export function CommunityPhoto({ uri, width, height, label }: { uri: string; width?: number; height?: number; label: string }) {
  const [measured, setMeasured] = useState<{ width: number; height: number } | null>(null);
  const [open, setOpen] = useState(false);
  const insets = useSafeAreaInsets();
  const shape = photoShape(width ?? measured?.width, height ?? measured?.height);

  return (
    <>
      <Pressable onPress={() => setOpen(true)} accessibilityRole="imagebutton" accessibilityLabel={`${label}. Tap to see it full size`}>
        <Image
          source={{ uri }}
          style={[styles.photo, { aspectRatio: shape }]}
          contentFit="contain"
          transition={150}
          onLoad={(event) => {
            if (!width && event.source?.width && event.source?.height) {
              setMeasured({ width: event.source.width, height: event.source.height });
            }
          }}
        />
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)} statusBarTranslucent>
        <GestureHandlerRootView style={styles.viewer}>
          <ZoomableImage uri={uri} style={styles.full} contentFit="contain" />
          <Pressable
            onPress={() => setOpen(false)}
            hitSlop={12}
            style={[styles.close, { top: insets.top + space.md }]}
            accessibilityRole="button"
            accessibilityLabel="Close the photo">
            <Ionicons name="close" size={24} color={colors.white} />
          </Pressable>
        </GestureHandlerRootView>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  photo: {
    width: '100%',
    borderRadius: 16,
    marginTop: space.xs,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  viewer: {
    flex: 1,
    backgroundColor: colors.black,
  },
  full: {
    flex: 1,
  },
  close: {
    position: 'absolute',
    right: space.lg,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
