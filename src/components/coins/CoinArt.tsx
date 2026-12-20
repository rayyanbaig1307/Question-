import { Image } from 'expo-image';
import type { ImageStyle, StyleProp } from 'react-native';

// The gold coin pictures. All made by scripts/make-coin-assets.py – change them there, not by hand.

// The big coin is full of fine detail; the small one is drawn bolder so it still reads when tiny.
const COIN_BIG = require('../../../assets/coins/coin.png');
const COIN_SMALL = require('../../../assets/coins/coin-small.png');
const CROWN = require('../../../assets/coins/crown.png');
const SPARKLE = require('../../../assets/coins/sparkle.png');

// Each stack picture with its shape (width ÷ height), so it never looks squashed.
const STACKS = {
  2: { source: require('../../../assets/coins/coin-stack-2.png'), aspect: 129 / 96 },
  3: { source: require('../../../assets/coins/coin-stack-3.png'), aspect: 162 / 96 },
  4: { source: require('../../../assets/coins/coin-stack-4.png'), aspect: 195 / 96 },
} as const;

const CROWN_ASPECT = 512 / 336;

// Up to this size the bold small coin is used, above it the detailed big one.
const SMALL_COIN_UP_TO = 48;

type Extra = { style?: StyleProp<ImageStyle> };

// One gold dollar coin.
export function CoinIcon({ size = 20, style }: { size?: number } & Extra) {
  return (
    <Image
      source={size <= SMALL_COIN_UP_TO ? COIN_SMALL : COIN_BIG}
      style={[{ width: size, height: size }, style]}
      contentFit="contain"
      accessibilityLabel="Gold coin"
    />
  );
}

// 2, 3 or 4 coins overlapping sideways (for the coin packs).
export function CoinStack({ count, height = 32, style }: { count: 2 | 3 | 4; height?: number } & Extra) {
  const stack = STACKS[count];
  return (
    <Image
      source={stack.source}
      style={[{ height, width: Math.round(height * stack.aspect) }, style]}
      contentFit="contain"
      accessibilityLabel={`${count} gold coins`}
    />
  );
}

// The jewelled gold crown (sits above a profile photo).
export function CrownIcon({ width = 48, style }: { width?: number } & Extra) {
  return (
    <Image
      source={CROWN}
      style={[{ width, height: Math.round(width / CROWN_ASPECT) }, style]}
      contentFit="contain"
      accessibilityLabel="Gold crown"
    />
  );
}

// A soft white-gold sparkle.
export function Sparkle({ size = 24, style }: { size?: number } & Extra) {
  return (
    <Image
      source={SPARKLE}
      style={[{ width: size, height: size }, style]}
      contentFit="contain"
      accessibilityLabel="Sparkle"
    />
  );
}
