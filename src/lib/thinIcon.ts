import Ionicons from '@expo/vector-icons/Ionicons';

type IconName = keyof typeof Ionicons.glyphMap;

// The look is thin lines (Dec 2026, the owner: "like X"): an icon that has a thin "-outline" version is drawn
// with it. Icons that are already thin, or have no thin version, stay as they are.
export function thinIcon(name: IconName): IconName {
  if (name.endsWith('-outline') || name.endsWith('-sharp')) return name;
  const thin = `${name}-outline`;
  return thin in (Ionicons.glyphMap ?? {}) ? (thin as IconName) : name;
}
