import { LinearGradient } from 'expo-linear-gradient';
import { Image, Platform, StyleSheet, Text, View } from 'react-native';

import {
  DATE_STAMP_COLOR,
  dateStampOn,
  dateStampText,
  filmLayers,
  filmLook,
  liveLayers,
  previewLayers,
  sheetLayers,
  type FilmSettings,
  type LeakCorner,
} from '@/lib/filmCameras';

import { GRAIN, PIXEL_GRID, SCRATCHES, VIGNETTE } from './filmPictures';

// 🎞️ Everything a film camera lays over a photo, filling a box of `width` × `height` (lib/filmCameras.ts says what
// each camera has): the colour layers (see-through colours mixed in with blend modes, like the editor's filters),
// grain, dark edges, a light leak, scratches, a chunky-pixel grid, thin black bars, a border and the orange date.
//
// The editor draws this over the photo, and its flatten (view-shot) bakes it into the picture that is sent. The live
// camera draws it too, with `preview`: softer colour layers (previewLayers – blend modes over the live camera
// picture aren't checked on every phone, so the preview must never get hidden), and no date or grain movement.
// The preview is only a hint; the saved photo is the real look.
export function FilmLayers({ settings, width, height, preview = false, date }: {
  settings: FilmSettings;
  width: number;
  height: number;
  preview?: boolean;
  // The day on the date stamp (today when left out).
  date?: Date;
}) {
  const look = filmLook(settings.look);
  const all = filmLayers(settings);
  // On a phone, the layers that change the photo's own colours are not drawn here: they are already in the photo
  // (lib/photoColour.ts).
  const phone = Platform.OS !== 'web';
  const layers = preview ? previewLayers(phone ? liveLayers(all) : all) : phone ? sheetLayers(all) : all;
  const side = Math.max(1, Math.min(width, height));
  // Black bars (Cinematic): 8% of the height each.
  const bar = look.letterbox ? Math.round(height * 0.08) : 0;
  // The instant photo's white edge: thin on three sides, thick at the bottom.
  const edge = look.border === 'instant' ? Math.round(side * 0.045) : look.border === 'thin' ? Math.max(2, Math.round(side * 0.018)) : 0;
  const instantBottom = look.border === 'instant' ? Math.round(side * 0.2) : edge;
  const strip = look.border === 'strip' ? Math.round(width * 0.085) : 0;
  const grain = settings.grain ? look.grain : 0;
  return (
    <View style={styles.box} pointerEvents="none" testID="film-layers">
      {layers.map((layer, index) => (
        <View
          key={`c${index}`}
          style={[StyleSheet.absoluteFill, { backgroundColor: layer.color, opacity: layer.opacity, mixBlendMode: layer.blend }]}
        />
      ))}
      {look.lightLeak ? <LightLeak color={look.lightLeak.color} corner={look.lightLeak.corner} opacity={look.lightLeak.opacity * (preview ? 0.6 : 1)} /> : null}
      {look.vignette > 0 ? (
        <Image source={VIGNETTE} style={[StyleSheet.absoluteFill, styles.stretch, { opacity: Math.min(1, look.vignette) }]} resizeMode="stretch" />
      ) : null}
      {grain > 0 ? (
        <Image source={GRAIN} style={[StyleSheet.absoluteFill, styles.stretch, { opacity: Math.min(0.9, grain * 0.6) }]} resizeMode="repeat" />
      ) : null}
      {look.scratches ? <Image source={SCRATCHES} style={[StyleSheet.absoluteFill, styles.stretch]} resizeMode="repeat" /> : null}
      {look.pixel ? <Image source={PIXEL_GRID} style={[StyleSheet.absoluteFill, styles.stretch, styles.pixels]} resizeMode="repeat" /> : null}
      {bar > 0 ? (
        <>
          <View style={[styles.bar, { top: 0, height: bar }]} />
          <View style={[styles.bar, { bottom: 0, height: bar }]} />
        </>
      ) : null}
      {edge > 0 ? (
        <>
          <View style={[styles.white, { top: 0, left: 0, right: 0, height: edge }]} />
          <View style={[styles.white, { bottom: 0, left: 0, right: 0, height: instantBottom }]} />
          <View style={[styles.white, { top: 0, bottom: 0, left: 0, width: edge }]} />
          <View style={[styles.white, { top: 0, bottom: 0, right: 0, width: edge }]} />
        </>
      ) : null}
      {strip > 0 ? <FilmStripEdges width={strip} height={height} /> : null}
      {dateStampOn(settings) ? (
        <Text
          style={[
            styles.date,
            {
              fontSize: Math.max(10, Math.round(side * 0.045)),
              right: Math.max(edge, strip) + Math.round(side * 0.05),
              bottom: Math.max(instantBottom, bar) + Math.round(side * 0.04),
            },
          ]}
          allowFontScaling={false}>
          {dateStampText(date ?? new Date())}
        </Text>
      ) : null}
    </View>
  );
}

// A soft glow of light coming in from one corner (light leaking into an old camera).
function LightLeak({ color, corner, opacity }: { color: string; corner: LeakCorner; opacity: number }) {
  const fromLeft = corner.endsWith('left');
  const fromTop = corner.startsWith('top');
  return (
    <LinearGradient
      colors={[color, 'transparent']}
      start={{ x: fromLeft ? 0 : 1, y: fromTop ? 0 : 1 }}
      end={{ x: fromLeft ? 0.65 : 0.35, y: fromTop ? 0.55 : 0.45 }}
      style={[StyleSheet.absoluteFill, { opacity, mixBlendMode: 'screen' }]}
    />
  );
}

// Black film edges with little holes down both sides.
function FilmStripEdges({ width, height }: { width: number; height: number }) {
  const hole = Math.max(4, Math.round(width * 0.42));
  const gap = Math.round(hole * 0.9);
  const count = Math.max(1, Math.floor(height / (hole + gap)));
  const holes = Array.from({ length: count }, (_, index) => index);
  const side = (left: boolean) => (
    <View style={[styles.strip, { width, [left ? 'left' : 'right']: 0 }]}>
      {holes.map((index) => (
        <View key={index} style={[styles.hole, { width: hole, height: Math.round(hole * 0.75), marginVertical: gap / 2 }]} />
      ))}
    </View>
  );
  return (
    <>
      {side(true)}
      {side(false)}
    </>
  );
}

const styles = StyleSheet.create({
  box: {
    ...StyleSheet.absoluteFill,
    overflow: 'hidden',
  },
  stretch: {
    width: '100%',
    height: '100%',
  },
  pixels: {
    opacity: 0.55,
  },
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    backgroundColor: '#000000',
  },
  white: {
    position: 'absolute',
    backgroundColor: '#FBFAF6',
  },
  strip: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    backgroundColor: '#0D0D0D',
    alignItems: 'center',
    justifyContent: 'space-evenly',
    overflow: 'hidden',
  },
  hole: {
    borderRadius: 2,
    backgroundColor: '#E9E4D8',
  },
  date: {
    position: 'absolute',
    color: DATE_STAMP_COLOR,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    fontWeight: '700',
    letterSpacing: 1,
    textShadowColor: 'rgba(255, 120, 20, 0.85)',
    textShadowRadius: 4,
  },
});
