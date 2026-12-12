import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, Text, View } from 'react-native';

import { avatarUrl } from '@/lib/media';
import { colors, gradients } from '@/theme';

type Props = {
  path?: string | null;
  // A photo picked on the phone that isn't uploaded yet.
  localUri?: string | null;
  name?: string | null;
  size?: number;
  ring?: boolean;
};

// Round profile picture. With no photo: the first letter in white on the blue → purple blend (gradients.ocean in
// theme.ts), the same for everyone – like the app before the new look (the owner, 8 Dec 2026: "make the no profile
// icons like this").
export function Avatar({ path, localUri, name, size = 40, ring = false }: Props) {
  const uri = localUri ?? avatarUrl(path);
  // Array.from keeps an emoji whole ("🦋Mia" → 🦋, not half of it).
  const letter = (Array.from(name?.trim() ?? '')[0] ?? '?').toUpperCase();
  const inner = ring ? size - 8 : size;

  const picture = uri ? (
    <Image
      source={{ uri }}
      style={{ width: inner, height: inner, borderRadius: inner / 2 }}
      contentFit="cover"
      transition={150}
    />
  ) : (
    <LinearGradient
      colors={gradients.ocean}
      style={[styles.placeholder, { width: inner, height: inner, borderRadius: inner / 2 }]}>
      <Text style={[styles.letter, { fontSize: inner * 0.42 }]}>{letter}</Text>
    </LinearGradient>
  );

  if (!ring) return picture;

  return (
    <LinearGradient
      colors={gradients.brand}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[styles.ring, { width: size, height: size, borderRadius: size / 2 }]}>
      <View style={[styles.gap, { borderRadius: size / 2 }]}>{picture}</View>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  placeholder: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  letter: {
    color: colors.white,
    fontWeight: '700',
  },
  ring: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  gap: {
    padding: 2,
    backgroundColor: colors.bg,
  },
});
