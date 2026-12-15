import { Image } from 'expo-image';
import { StyleSheet, Text, View } from 'react-native';

import { avatarUrl } from '@/lib/media';
import { colors } from '@/theme';

// A community's picture in a rounded square: its own photo (set by the owner or a mod), or else the first letter
// of its name. `localUri`: a picture just picked on this phone, shown while it saves.
export function CommunityPicture({
  name,
  path,
  localUri,
  size,
}: {
  name: string;
  path?: string | null;
  localUri?: string | null;
  size: number;
}) {
  const uri = localUri ?? avatarUrl(path);
  const box = { width: size, height: size, borderRadius: Math.round(size / 4) };
  if (uri) {
    return <Image source={{ uri }} style={[styles.square, box]} contentFit="cover" transition={150} accessibilityLabel={`${name}'s picture`} />;
  }
  return (
    <View style={[styles.square, box]}>
      <Text style={[styles.letter, { fontSize: Math.round(size * 0.42) }]} allowFontScaling={false}>
        {(Array.from(name.trim())[0] ?? '?').toUpperCase()}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  square: {
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  letter: {
    fontWeight: '700',
    color: colors.text,
  },
});
