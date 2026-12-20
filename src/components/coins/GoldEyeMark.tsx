import { View, type StyleProp, type ViewStyle } from 'react-native';

import { gold } from '@/lib/coins';

// The Gold Eye badge mark: one open eye and one winking eye, in gold – the same idea as the app's own
// googly-eye icon. Drawn with plain shapes (no picture file), so it stays sharp at any size.
// `size` is the height; the mark is about twice as wide. `medal` puts it inside a round gold-ringed medal
// (for the store card) – then `size` is the medal's width and height.
export function GoldEyeMark({ size = 14, medal = false, style }: { size?: number; medal?: boolean; style?: StyleProp<ViewStyle> }) {
  if (medal) {
    return (
      <View
        style={[
          {
            width: size,
            height: size,
            borderRadius: size / 2,
            borderWidth: Math.max(2, Math.round(size / 18)),
            borderColor: gold.gold,
            backgroundColor: gold.cardGold,
            alignItems: 'center',
            justifyContent: 'center',
          },
          style,
        ]}
        accessible
        accessibilityRole="image"
        accessibilityLabel="Gold Eye badge"
      >
        <Eyes height={Math.round(size * 0.3)} />
      </View>
    );
  }
  return (
    <View style={style} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Eyes height={size} />
    </View>
  );
}

// The two eyes side by side: the open one on the left, the wink on the right.
function Eyes({ height }: { height: number }) {
  const eyeWidth = Math.round(height * 1.25);
  const pupil = Math.max(2, Math.round(height * 0.55));
  const shine = Math.max(1, Math.round(pupil * 0.32));
  const line = Math.max(1.5, Math.round(height * 0.16));
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: Math.max(2, Math.round(height * 0.3)) }}>
      {/* The open eye: a gold oval with a dark middle and a tiny shine. */}
      <View
        style={{
          width: eyeWidth,
          height,
          borderRadius: height / 2,
          backgroundColor: gold.gold,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <View style={{ width: pupil, height: pupil, borderRadius: pupil / 2, backgroundColor: gold.onGold }}>
          <View
            style={{
              position: 'absolute',
              top: Math.max(0.5, pupil * 0.14),
              right: Math.max(0.5, pupil * 0.14),
              width: shine,
              height: shine,
              borderRadius: shine / 2,
              backgroundColor: gold.goldLight,
            }}
          />
        </View>
      </View>
      {/* The wink: a small gold smile-shaped line. */}
      <View
        style={{
          width: eyeWidth,
          height: Math.round(height * 0.5),
          borderWidth: line,
          borderTopWidth: 0,
          borderColor: gold.gold,
          borderBottomLeftRadius: eyeWidth,
          borderBottomRightRadius: eyeWidth,
        }}
      />
    </View>
  );
}
