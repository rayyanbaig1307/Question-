import type { ImageSourcePropType } from 'react-native';

// The pictures the film cameras use, in one place (so the tests can stand them in with one module).
// - CAMERA_ICONS: the little drawn camera of each look in the row (assets/cameras/<id>.png, drawn by
//   scripts/make-camera-icons.py – our own drawings, no logos). The ids are the ones in lib/filmCameras.ts.
// - The see-through pictures laid over a photo (assets/film/*.png, made by scripts/make-film-textures.py).

export const CAMERA_ICONS: Record<string, ImageSourcePropType> = {
  natural: require('../../../assets/cameras/natural.png'),
  daily35: require('../../../assets/cameras/daily35.png'),
  classic400: require('../../../assets/cameras/classic400.png'),
  golden200: require('../../../assets/cameras/golden200.png'),
  haze: require('../../../assets/cameras/haze.png'),
  filmstrip: require('../../../assets/cameras/filmstrip.png'),
  snapsquare: require('../../../assets/cameras/snapsquare.png'),
  plastictoy: require('../../../assets/cameras/plastictoy.png'),
  noir: require('../../../assets/cameras/noir.png'),
  sepia80: require('../../../assets/cameras/sepia80.png'),
  digi05: require('../../../assets/cameras/digi05.png'),
  cinematic: require('../../../assets/cameras/cinematic.png'),
  studio67: require('../../../assets/cameras/studio67.png'),
  dusk125: require('../../../assets/cameras/dusk125.png'),
  sunfade: require('../../../assets/cameras/sunfade.png'),
  infra: require('../../../assets/cameras/infra.png'),
  webcam03: require('../../../assets/cameras/webcam03.png'),
  oldfilm: require('../../../assets/cameras/oldfilm.png'),
  vivid: require('../../../assets/cameras/vivid.png'),
  throwaway: require('../../../assets/cameras/throwaway.png'),
  pixelo: require('../../../assets/cameras/pixelo.png'),
  playtime: require('../../../assets/cameras/playtime.png'),
};

// Film grain (repeats across the photo).
export const GRAIN: ImageSourcePropType = require('../../../assets/film/grain.png');
// Dark edges and corners (stretched over the photo).
export const VIGNETTE: ImageSourcePropType = require('../../../assets/film/vignette.png');
// Old-film scratches and dust (repeats).
export const SCRATCHES: ImageSourcePropType = require('../../../assets/film/scratches.png');
// A faint grid that makes the photo look chunky (repeats).
export const PIXEL_GRID: ImageSourcePropType = require('../../../assets/film/pixel-grid.png');
