import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { useState, type ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ZoomableImage } from '@/components/ZoomableImage';
import { colors, space } from '@/theme';

// A photo is always shown at its own exact shape (width ÷ height) – no filled-in edges, nothing cut off
// (the owner, 14 Dec 2026). 4:3 until the size is known.
export function photoShape(width: number | undefined, height: number | undefined): number {
  if (!width || !height) return 4 / 3;
  return width / height;
}

// How tall a photo may be, as a share of the space's width (4:5 at full width). A taller photo keeps this height
// and gets narrower instead, so it still shows whole at its own shape.
const TALLEST = 5 / 4;

// The photo's box in a space `room` wide: full width, unless that would be too tall.
export function photoBox(shape: number, room: number): { width: number; height: number } {
  const height = room / shape;
  const most = room * TALLEST;
  if (height <= most) return { width: room, height };
  return { width: most * shape, height: most };
}

// 📷 A photo in a community post (or one being written): the whole photo at its own shape. Tap it to see it full
// screen (pinch or double-tap to zoom, ✕ to close). `width`/`height`: known size, when there is one.
// `children`: drawn on top of the photo (e.g. the ✕ that removes it while writing).
export function CommunityPhoto({
  uri,
  width,
  height,
  label,
  children,
}: {
  uri: string;
  width?: number;
  height?: number;
  label: string;
  children?: ReactNode;
}) {
  const [measured, setMeasured] = useState<{ width: number; height: number } | null>(null);
  const [room, setRoom] = useState(0);
  const [open, setOpen] = useState(false);
  const insets = useSafeAreaInsets();
  const shape = photoShape(width ?? measured?.width, height ?? measured?.height);
  const box = room > 0 ? photoBox(shape, room) : null;

  return (
    <>
      <View style={styles.room} onLayout={(event) => setRoom(event.nativeEvent.layout.width)}>
        <View style={[styles.frame, box ?? { width: '100%', aspectRatio: shape }]}>
          <Pressable style={styles.tap} onPress={() => setOpen(true)} accessibilityRole="imagebutton" accessibilityLabel={`${label}. Tap to see it full size`}>
            <Image
              source={{ uri }}
              style={styles.photo}
              contentFit="cover"
              transition={150}
              onLoad={(event) => {
                if (!width && event.source?.width && event.source?.height) {
                  setMeasured({ width: event.source.width, height: event.source.height });
                }
              }}
            />
          </Pressable>
          {children}
        </View>
      </View>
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
  room: {
    width: '100%',
    marginTop: space.xs,
  },
  frame: {
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  tap: {
    flex: 1,
  },
  photo: {
    width: '100%',
    height: '100%',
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
