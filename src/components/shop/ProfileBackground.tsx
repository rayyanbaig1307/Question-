import { LinearGradient } from 'expo-linear-gradient';
import { Image, StyleSheet, View } from 'react-native';

import { BACKGROUNDS } from '@/lib/shopCatalog';
import { colors } from '@/theme';

// ---------------------------------------------------------------------------
// A coin shop profile background 🛍️ (28 Dec 2026): a picture behind a whole profile (graffiti walls, wolves, space). The pictures were
// made for Peekaboo (none is a photo from the internet) and live in assets/shop/backgrounds. Which ones there
// are, and their names, is in lib/shopCatalog.ts (BACKGROUNDS) – keep the two lists the same.
// ---------------------------------------------------------------------------

const PICTURES: Record<string, number> = {
  'bg-red-wall': require('../../../assets/shop/backgrounds/red-wall.jpg'),
  'bg-neon': require('../../../assets/shop/backgrounds/neon.jpg'),
  'bg-subway': require('../../../assets/shop/backgrounds/subway.jpg'),
  'bg-posters': require('../../../assets/shop/backgrounds/posters.jpg'),
  'bg-gold': require('../../../assets/shop/backgrounds/gold.jpg'),
  'bg-shutter': require('../../../assets/shop/backgrounds/shutter.jpg'),
  'bg-wolf-forest': require('../../../assets/shop/backgrounds/wolf-forest.jpg'),
  'bg-wolf-moon': require('../../../assets/shop/backgrounds/wolf-moon.jpg'),
  'bg-black-hole': require('../../../assets/shop/backgrounds/black-hole.jpg'),
  'bg-wormhole': require('../../../assets/shop/backgrounds/wormhole.jpg'),
};

// Can this app show the background?
export function hasBackground(id: string | null | undefined): id is string {
  return !!id && Object.prototype.hasOwnProperty.call(BACKGROUNDS, id) && Object.prototype.hasOwnProperty.call(PICTURES, id);
}

// The page colour, see-through ('#0B0B10' + 0.6 → 'rgba(11,11,16,0.6)').
function seeThrough(hex: string, alpha: number): string {
  const full = hex.length === 4 ? `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}` : hex;
  const part = (at: number) => parseInt(full.slice(at, at + 2), 16) || 0;
  return `rgba(${part(1)},${part(3)},${part(5)},${alpha})`;
}

// The picture filling the space behind a profile, with the page colour laid thinly over it so the words on
// top stay easy to read (clearer at the top, where the picture shows best). Nothing here can be tapped.
export function ProfileBackground({ id }: { id: string | null | undefined }) {
  if (!hasBackground(id)) return null;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Image source={PICTURES[id]} style={styles.picture} resizeMode="cover" />
      <LinearGradient colors={[seeThrough(colors.bg, 0.45), seeThrough(colors.bg, 0.62), seeThrough(colors.bg, 0.8)]} style={StyleSheet.absoluteFill} />
    </View>
  );
}

// The small picture of a background on its card in the shop.
export function BackgroundTile({ id, width, height }: { id: string; width: number; height: number }) {
  if (!hasBackground(id)) return null;
  return <Image source={PICTURES[id]} style={{ width, height, borderRadius: 12 }} resizeMode="cover" />;
}

const styles = StyleSheet.create({
  picture: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: '100%',
    height: '100%',
  },
});
