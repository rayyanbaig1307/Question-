import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useMemo } from 'react';
import { PixelRatio, StyleSheet, View } from 'react-native';

import logoEyes from '../../assets/images/logo-eyes.png';
import { QR_DOT, QR_EYE, qrDrawing, qrMatrix } from '@/lib/qr';
import { gradients, radius } from '@/theme';

// ---------------------------------------------------------------------------
// A QR code drawn the Peekaboo way: round dots, three rounded corner "eyes", and the Peekaboo eyes on
// pink → purple in the middle.
//
// It is drawn with plain boxes only (no drawing library), so it works in every app build.
//
// The dark and the white here are fixed on purpose and do NOT follow the theme: a code must always be
// dark on white, or cameras can't read it. So the dots look the same in Dark, Light and the Peekaboo+
// themes. Only the small logo tile in the middle uses the theme's own brand colours (pink → purple).
// ---------------------------------------------------------------------------

const DARK = '#111118';
const WHITE = '#FFFFFF';

export function QrCode({ text, size, logo = true, label = 'Your Peekaboo code' }: {
  // The words inside the code.
  text: string;
  // How wide (and high) the white box is. The white border around the code is part of it.
  size: number;
  // The Peekaboo eyes in the middle (on by default).
  logo?: boolean;
  // What a screen reader says for the whole code.
  label?: string;
}) {
  // Built once per text and size: a code is a few hundred dots.
  const parts = useMemo(() => {
    const drawing = qrDrawing(qrMatrix(text), size, { logo, pixelRatio: PixelRatio.get() });
    const { cell, inset, count, hole } = drawing;
    const dot = cell * QR_DOT;
    const edge = (dot - cell) / 2;
    const dotShape = { width: dot, height: dot, borderRadius: dot / 2 };

    const dots = drawing.dots.map(([row, col]) => (
      <View key={`${row}-${col}`} style={[styles.dark, dotShape, { top: row * cell - edge, left: col * cell - edge }]} />
    ));

    // A corner eye: a thick rounded ring with a rounded square inside it.
    const eyes = drawing.eyes.map(([row, col]) => (
      <View key={`eye-${row}-${col}`} style={[styles.eye, { top: row * cell, left: col * cell, width: QR_EYE * cell, height: QR_EYE * cell }]}>
        <View style={[styles.ring, { borderWidth: cell, borderRadius: cell * 2 }]} />
        <View style={[styles.dark, { top: cell * 2, left: cell * 2, width: cell * 3, height: cell * 3, borderRadius: cell * 0.9 }]} />
      </View>
    ));

    // The logo sits in the empty square in the middle, with half a square of white all around it.
    const tile = hole ? (hole.count - 1) * cell : 0;
    const tileAt = hole ? (hole.start + 0.5) * cell : 0;
    const middle = hole ? (
      <LinearGradient
        colors={gradients.brand}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[styles.tile, { top: tileAt, left: tileAt, width: tile, height: tile, borderRadius: tile * 0.28 }]}>
        <Image source={logoEyes} style={{ width: tile * 0.72, height: tile * 0.72 }} contentFit="contain" />
      </LinearGradient>
    ) : null;

    return { inset, wide: count * cell, dots, eyes, middle };
  }, [text, size, logo]);

  return (
    // One thing for a screen reader: "Your Peekaboo code, image". The dots inside are not read out.
    <View style={[styles.box, { width: size, height: size }]} accessible accessibilityRole="image" accessibilityLabel={label}>
      <View
        style={{ position: 'absolute', top: parts.inset, left: parts.inset, width: parts.wide, height: parts.wide }}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants">
        {parts.dots}
        {parts.eyes}
        {parts.middle}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    backgroundColor: WHITE,
    borderRadius: radius.sm,
    overflow: 'hidden',
  },
  dark: {
    position: 'absolute',
    backgroundColor: DARK,
  },
  eye: {
    position: 'absolute',
  },
  ring: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderColor: DARK,
  },
  tile: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
});
