import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, Text } from 'react-native';

import { MAP_ICONS } from '@/lib/shopCatalog';

// A coin shop map icon 🛍️: an emoji on a small round coloured tile with a white edge. On the friend map it sits on
// the corner of the person's bubble; in the shop it is drawn bigger. Draws nothing for an icon this app
// doesn't know (a newer one).
export function MapIcon({ id, size = 22 }: { id: string | null | undefined; size?: number }) {
  const icon = id && Object.prototype.hasOwnProperty.call(MAP_ICONS, id) ? MAP_ICONS[id] : null;
  if (!icon) return null;
  return (
    <LinearGradient
      colors={[icon.colors[0], icon.colors[1]]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 1 }}
      style={[styles.tile, { width: size, height: size, borderRadius: size / 2, borderWidth: Math.max(1.5, size * 0.08) }]}>
      {/* The emoji never grows with the phone's text size: it has to stay inside its tile. */}
      <Text style={{ fontSize: size * 0.56, lineHeight: size * 0.72 }} allowFontScaling={false}>
        {icon.emoji}
      </Text>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  tile: {
    alignItems: 'center',
    justifyContent: 'center',
    borderColor: '#FFFFFF',
  },
});
