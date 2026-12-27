import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, Text, View } from 'react-native';

import { AVATARS } from '@/lib/shopCatalog';

// A coin shop avatar 🛍️: a character to wear as your profile picture in place of a photo – an emoji face on a
// round coloured tile, some with a hat on top or a little badge on the corner. Drawn here, no picture files.
// Draws nothing for an avatar this app doesn't know (a newer one).
export function ShopAvatar({ id, size = 56 }: { id: string | null | undefined; size?: number }) {
  const avatar = id && Object.prototype.hasOwnProperty.call(AVATARS, id) ? AVATARS[id] : null;
  if (!avatar) return null;
  return (
    <View style={{ width: size, height: size }} accessible accessibilityRole="image" accessibilityLabel={`${avatar.name} avatar`}>
      <LinearGradient
        colors={[avatar.colors[0], avatar.colors[1]]}
        start={{ x: 0.1, y: 0 }}
        end={{ x: 0.9, y: 1 }}
        style={[styles.disc, { width: size, height: size, borderRadius: size / 2, borderWidth: Math.max(1.5, size * 0.035) }]}>
        {/* Three soft bubbles behind the face. */}
        <View style={[styles.bubble, { left: -size * 0.12, top: size * 0.58, width: size * 0.6, height: size * 0.6, borderRadius: size * 0.3 }]} />
        <View style={[styles.bubble, { left: size * 0.62, top: -size * 0.14, width: size * 0.46, height: size * 0.46, borderRadius: size * 0.23 }]} />
        <View style={[styles.bubble, { left: size * 0.7, top: size * 0.66, width: size * 0.22, height: size * 0.22, borderRadius: size * 0.11 }]} />
        {/* The emoji never grows with the phone's text size: it has to stay inside its tile. */}
        <Text style={{ fontSize: size * 0.54, lineHeight: size * 0.68, marginTop: size * 0.06 }} allowFontScaling={false}>
          {avatar.face}
        </Text>
      </LinearGradient>
      {avatar.hat ? (
        <Text style={[styles.hat, { top: -size * 0.11, fontSize: size * 0.3, lineHeight: size * 0.38 }]} allowFontScaling={false}>
          {avatar.hat}
        </Text>
      ) : null}
      {avatar.badge ? (
        <Text style={[styles.badge, { right: -size * 0.04, bottom: -size * 0.03, fontSize: size * 0.26, lineHeight: size * 0.33 }]} allowFontScaling={false}>
          {avatar.badge}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  disc: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderColor: 'rgba(255,255,255,0.9)',
  },
  bubble: {
    position: 'absolute',
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  hat: {
    position: 'absolute',
    left: 0,
    right: 0,
    textAlign: 'center',
    transform: [{ rotate: '-8deg' }],
  },
  badge: {
    position: 'absolute',
  },
});
