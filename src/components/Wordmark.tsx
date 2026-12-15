import { Image } from 'expo-image';
import type { ImageStyle, StyleProp } from 'react-native';

import wordmarkNavy from '../../assets/images/wordmark-navy.png';
import wordmarkWhite from '../../assets/images/wordmark-white.png';
import { isDark } from '@/theme';

// The "glimpse" name as a logo. White letters for dark backgrounds, black letters for light ones.
// Made by scripts/make-glimpse-assets.py.
const ASPECT = 872 / 240;

export function Wordmark({ height = 30, onDark = isDark, style }: {
  height?: number;
  // True when it sits on a dark or colourful background (the welcome screen), whatever the theme.
  onDark?: boolean;
  style?: StyleProp<ImageStyle>;
}) {
  return (
    <Image
      source={onDark ? wordmarkWhite : wordmarkNavy}
      style={[{ height, width: Math.round(height * ASPECT) }, style]}
      contentFit="contain"
      accessibilityLabel="Glimpse"
    />
  );
}
