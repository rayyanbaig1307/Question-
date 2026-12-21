import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { shapeBox, type FilmSettings } from '@/lib/filmCameras';

import { FilmLayers } from './FilmLayers';

// 🎞️ On the live camera (plain photo mode): the film camera's look over the picture, the shape you picked as a frame
// (outside it a little darker – the photo is cut to exactly this box in the editor, lib/filmCameras.ts shapeBox),
// and the small lens label ("35mm") above it. Nothing here can be touched: pinch, double-tap and the buttons work
// as before.
// The look here is an approximation (see FilmLayers' `preview`); the photo you take gets the exact look.
export function FilmPreview({ settings, lens }: { settings: FilmSettings; lens: string | null }) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const box = shapeBox(width, height, settings.shape);
  const framed = settings.shape !== 'full';
  // Above the frame, or (whole screen) under the buttons at the top.
  const labelTop = framed ? Math.max(insets.top + 56, box.top - 26) : insets.top + 64;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <View style={[styles.box, box]}>
        <FilmLayers settings={settings} width={box.width} height={box.height} preview />
      </View>
      {framed ? (
        <>
          <View style={[styles.shade, { top: 0, left: 0, right: 0, height: box.top }]} />
          <View style={[styles.shade, { top: box.top + box.height, left: 0, right: 0, bottom: 0 }]} />
          <View style={[styles.shade, { top: box.top, height: box.height, left: 0, width: box.left }]} />
          <View style={[styles.shade, { top: box.top, height: box.height, right: 0, width: box.left }]} />
          <View style={[styles.outline, box]} />
        </>
      ) : null}
      {lens ? (
        <Text style={[styles.lens, { top: labelTop }]} accessibilityLabel={`Lens ${lens}`}>
          {lens}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    position: 'absolute',
    overflow: 'hidden',
  },
  shade: {
    position: 'absolute',
    backgroundColor: 'rgba(0,0,0,0.45)',
  },
  outline: {
    position: 'absolute',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.9)',
    borderRadius: 14,
  },
  lens: {
    position: 'absolute',
    alignSelf: 'center',
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '600',
    textShadowColor: 'rgba(0,0,0,0.7)',
    textShadowRadius: 4,
  },
});
