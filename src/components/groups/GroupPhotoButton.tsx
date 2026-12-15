import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { groupLetters } from '@/components/home/GroupTiles';
import { avatarUrl } from '@/lib/media';
import { colors, font, gradients, space } from '@/theme';

// How much the words under the picture may grow with the phone's big-text setting.
const BIG_TEXT_LIMIT = 1.4;

// 📷 A group's round picture that you tap to change it (lib/groupPhoto.ts): the photo, or the group's first letters
// on the color picked from its name (like its tile on Chat), or a camera when there is nothing yet. A small camera
// on the corner says it can be changed, and the words under it say what a tap does.
export function GroupPhotoButton({ name, photoPath, localUri, caption, label, onPress, size = 88, disabled }: {
  // The group's name (for the letters). Empty: a camera instead.
  name: string;
  // The saved picture (profile-pictures storage), or a picture just chosen on this phone (shown first).
  photoPath?: string | null;
  localUri?: string | null;
  // The words under the picture ("Add a group photo", "Change photo").
  caption: string;
  // What a screen reader says for the button.
  label: string;
  onPress: () => void;
  size?: number;
  disabled?: boolean;
}) {
  const uri = localUri || avatarUrl(photoPath);
  const round = { width: size, height: size, borderRadius: size / 2 };
  const letters = name.trim() ? groupLetters(name) : null;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [styles.box, pressed && styles.pressed]}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}>
      <View style={round}>
        {uri ? (
          <Image source={{ uri }} style={[styles.picture, round]} contentFit="cover" transition={150} />
        ) : letters ? (
          <LinearGradient colors={gradients.ocean} style={[styles.picture, round]}>
            <Text style={styles.letters} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.2}>
              {letters}
            </Text>
          </LinearGradient>
        ) : (
          <View style={[styles.picture, styles.empty, round]}>
            <Ionicons name="camera" size={size * 0.36} color={colors.textMuted} />
          </View>
        )}
        {/* The small camera on the corner (only for the eyes: the button's label says it). */}
        <View style={styles.badge} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Ionicons name="camera" size={14} color={colors.white} />
        </View>
      </View>
      <Text style={styles.caption} numberOfLines={2} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
        {caption}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  box: {
    alignSelf: 'center',
    alignItems: 'center',
    gap: space.xs,
    padding: space.xs,
  },
  pressed: {
    opacity: 0.6,
  },
  picture: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  empty: {
    backgroundColor: colors.card,
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: colors.border,
  },
  // White letters on the blue → purple blend, the same as people without a photo (components/Avatar.tsx).
  letters: {
    color: colors.white,
    fontSize: 28,
    fontWeight: '700',
    paddingHorizontal: space.sm,
  },
  // The small camera on the bottom right, with a thin edge in the page color.
  badge: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.pink,
    borderWidth: 2,
    borderColor: colors.bg,
  },
  caption: {
    ...font.small,
    fontWeight: '800',
    color: colors.accent,
    textAlign: 'center',
  },
});
