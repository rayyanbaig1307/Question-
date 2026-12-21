// ---------------------------------------------------------------------------
// 🎞️ Film cameras on the Glimpse camera (the owner, 21 Dec 2026: "different filters and angles – free for all
// users, but some of the best ones need Glimpse+").
//
// This file is plain data and small sums only: no React, no camera, no imports at all, so the tests can load it
// as it is (tests/unit/film-cameras.test.mjs, tests/frontend/harness.cjs).
//
// What is here:
// - FILM_LOOKS: the camera "looks" in the row above the shutter. Each look is a few see-through colour layers laid
//   over the photo (like the editor's own colour filters, components/editor/filters.tsx), plus picture layers:
//   grain, a dark edge (vignette), a light leak, a border, an orange date stamp, black bars, a chunky-pixel grid.
//   All names are our own – no real camera or film brands.
// - The free controls: shape, exposure (lighter / darker), white balance (warmer / cooler), lens (zoom), timer.
// - Helpers: the layers for a look + exposure + white balance, the shape box, lens -> camera zoom, the date stamp.
//
// How a look gets onto the photo: the camera hands these settings to the editor (route param `film`, read back
// with parseFilm), the editor lays the same layers over the photo, and its usual flatten (view-shot) bakes them
// into the picture that is sent. The live camera shows a softer copy of the colour layers (previewLayers) – that is
// only an approximation; the saved photo is the real thing.
// ---------------------------------------------------------------------------

// How a colour layer mixes with the photo under it (the same names React Native's mixBlendMode takes).
export type FilmBlend =
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'hard-light'
  | 'soft-light'
  | 'difference'
  | 'exclusion'
  | 'hue'
  | 'saturation'
  | 'color'
  | 'luminosity';

export type FilmLayer = { color: string; blend: FilmBlend; opacity: number };

// 'instant': a thick white edge, thicker at the bottom (like an instant photo). 'strip': black film-strip edges with
// holes. 'thin': a thin white edge.
export type FilmBorder = 'none' | 'instant' | 'strip' | 'thin';

// The shape of the photo. 'full' is the whole screen (how Glimpse photos always were).
export type FilmShape = 'full' | '3:4' | '9:16' | '1:1' | '4:3';

// Where the glow of a light leak comes in from.
export type LeakCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';

export type FilmLook = {
  id: string;
  name: string;
  // A Glimpse+ camera.
  plus: boolean;
  layers: FilmLayer[];
  // 0 = none, 1 = a lot.
  grain: number;
  vignette: number;
  lightLeak: { color: string; corner: LeakCorner; opacity: number } | null;
  border: FilmBorder;
  // The orange date in the corner is on by default with this camera (you can still switch it in "⋯").
  dateStamp: boolean;
  // Thin black bars at the top and bottom (a film look).
  letterbox: boolean;
  // A low-resolution look: chunky pixels.
  pixel: boolean;
  // Thin scratches, like old film.
  scratches: boolean;
  // Picking this camera also picks this shape (you can change it after).
  shape: FilmShape | null;
  // The picture in the row: assets/cameras/<icon>.png (components/camera/cameraIcons.ts).
  icon: string;
};

type LookInput = Partial<FilmLook> & Pick<FilmLook, 'id' | 'name'>;

function look(input: LookInput): FilmLook {
  return {
    plus: false,
    layers: [],
    grain: 0,
    vignette: 0,
    lightLeak: null,
    border: 'none',
    dateStamp: false,
    letterbox: false,
    pixel: false,
    scratches: false,
    shape: null,
    icon: input.id,
    ...input,
  };
}

// The camera row, in order. "Natural" (no look) comes first and is picked at the start. The Glimpse+ ones are last,
// so they never sit between you and the free ones (like the mode dial's Plus filters).
export const FILM_LOOKS: FilmLook[] = [
  look({ id: 'natural', name: 'Natural' }),
  // Clean everyday film.
  look({
    id: 'daily35',
    name: 'Daily 35',
    layers: [
      { color: '#FFF1DC', blend: 'soft-light', opacity: 0.3 },
      { color: '#808080', blend: 'saturation', opacity: 0.1 },
    ],
    grain: 0.25,
    vignette: 0.15,
  }),
  // Warm, soft film that is kind to skin.
  look({
    id: 'classic400',
    name: 'Classic 400',
    layers: [
      { color: '#FFC9A3', blend: 'soft-light', opacity: 0.45 },
      { color: '#FFFFFF', blend: 'screen', opacity: 0.06 },
      { color: '#808080', blend: 'saturation', opacity: 0.15 },
    ],
    grain: 0.3,
    vignette: 0.2,
  }),
  // Warm and golden.
  look({
    id: 'golden200',
    name: 'Golden 200',
    layers: [
      { color: '#FFB347', blend: 'soft-light', opacity: 0.55 },
      { color: '#FFD86B', blend: 'multiply', opacity: 0.12 },
    ],
    grain: 0.3,
    vignette: 0.25,
  }),
  // Faded, with soft grey blacks.
  look({
    id: 'haze',
    name: 'Haze',
    layers: [
      { color: '#808080', blend: 'saturation', opacity: 0.35 },
      { color: '#4F5D6B', blend: 'lighten', opacity: 0.3 },
      { color: '#FFF4E0', blend: 'screen', opacity: 0.12 },
    ],
    grain: 0.2,
  }),
  // Film-strip edges with holes.
  look({
    id: 'filmstrip',
    name: 'Film Strip',
    layers: [{ color: '#FFE2B8', blend: 'soft-light', opacity: 0.3 }],
    grain: 0.35,
    vignette: 0.2,
    border: 'strip',
  }),
  // An instant photo: white edge, square.
  look({
    id: 'snapsquare',
    name: 'Snap Square',
    layers: [
      { color: '#F6E7C8', blend: 'soft-light', opacity: 0.35 },
      { color: '#3D5A80', blend: 'lighten', opacity: 0.12 },
      { color: '#808080', blend: 'saturation', opacity: 0.15 },
    ],
    grain: 0.2,
    vignette: 0.2,
    border: 'instant',
    shape: '1:1',
  }),
  // A cheap plastic toy camera: dark corners and a light leak.
  look({
    id: 'plastictoy',
    name: 'Plastic Toy',
    layers: [
      { color: '#FF9F45', blend: 'soft-light', opacity: 0.35 },
      { color: '#000000', blend: 'overlay', opacity: 0.1 },
    ],
    grain: 0.35,
    vignette: 0.85,
    lightLeak: { color: '#FF5A2C', corner: 'top-right', opacity: 0.55 },
  }),
  // Black and white.
  look({
    id: 'noir',
    name: 'Noir',
    layers: [
      { color: '#808080', blend: 'saturation', opacity: 1 },
      { color: '#000000', blend: 'soft-light', opacity: 0.3 },
    ],
    grain: 0.4,
    vignette: 0.35,
  }),
  // Old brown photo.
  look({
    id: 'sepia80',
    name: 'Sepia 80',
    layers: [
      { color: '#808080', blend: 'saturation', opacity: 1 },
      { color: '#C08552', blend: 'multiply', opacity: 0.45 },
      { color: '#FFF3D6', blend: 'screen', opacity: 0.12 },
    ],
    grain: 0.35,
    vignette: 0.3,
  }),
  // A 2000s pocket digital camera: cool, sharp, orange date.
  look({
    id: 'digi05',
    name: 'Digi 05',
    layers: [
      { color: '#7FB8FF', blend: 'soft-light', opacity: 0.3 },
      { color: '#808080', blend: 'overlay', opacity: 0.12 },
    ],
    grain: 0.05,
    dateStamp: true,
  }),

  // ⭐ Glimpse+ (the best ones).
  // Teal and orange, with thin black bars.
  look({
    id: 'cinematic',
    name: 'Cinematic',
    plus: true,
    layers: [
      { color: '#00897B', blend: 'soft-light', opacity: 0.38 },
      { color: '#FF8A3D', blend: 'soft-light', opacity: 0.28 },
      { color: '#0B2A33', blend: 'lighten', opacity: 0.12 },
    ],
    grain: 0.15,
    vignette: 0.3,
    letterbox: true,
  }),
  // Rich, square medium format.
  look({
    id: 'studio67',
    name: 'Studio 67',
    plus: true,
    layers: [
      { color: '#FFD9B0', blend: 'soft-light', opacity: 0.3 },
      { color: '#000000', blend: 'soft-light', opacity: 0.18 },
    ],
    grain: 0.2,
    vignette: 0.25,
    border: 'thin',
    shape: '1:1',
  }),
  // Purple and orange evening.
  look({
    id: 'dusk125',
    name: 'Dusk 125',
    plus: true,
    layers: [
      { color: '#7B3FE4', blend: 'soft-light', opacity: 0.4 },
      { color: '#FF7A3D', blend: 'soft-light', opacity: 0.35 },
    ],
    grain: 0.3,
    vignette: 0.35,
  }),
  // Washed-out summer.
  look({
    id: 'sunfade',
    name: 'Sunfade',
    plus: true,
    layers: [
      { color: '#808080', blend: 'saturation', opacity: 0.3 },
      { color: '#FFE6A8', blend: 'screen', opacity: 0.18 },
      { color: '#FF9E6B', blend: 'soft-light', opacity: 0.3 },
    ],
    grain: 0.2,
    lightLeak: { color: '#FFD27A', corner: 'top-left', opacity: 0.45 },
  }),
  // Pretend infrared: pinks and reds.
  look({
    id: 'infra',
    name: 'Infra',
    plus: true,
    layers: [
      { color: '#FF3F8E', blend: 'color', opacity: 0.45 },
      { color: '#FF0050', blend: 'soft-light', opacity: 0.35 },
      { color: '#FFFFFF', blend: 'screen', opacity: 0.06 },
    ],
    grain: 0.2,
    vignette: 0.2,
  }),
  // A chunky, low-resolution 2000s webcam.
  look({
    id: 'webcam03',
    name: 'Webcam 03',
    plus: true,
    layers: [
      { color: '#9FB8FF', blend: 'soft-light', opacity: 0.3 },
      { color: '#00FF66', blend: 'soft-light', opacity: 0.08 },
      { color: '#808080', blend: 'saturation', opacity: 0.25 },
    ],
    grain: 0.3,
    vignette: 0.3,
    pixel: true,
  }),
  // Strong grain, scratches, warm.
  look({
    id: 'oldfilm',
    name: 'Old Film',
    plus: true,
    layers: [
      { color: '#808080', blend: 'saturation', opacity: 0.5 },
      { color: '#C99A5B', blend: 'multiply', opacity: 0.35 },
      { color: '#FFF0D0', blend: 'screen', opacity: 0.1 },
    ],
    grain: 0.8,
    vignette: 0.55,
    scratches: true,
  }),
  // Punchy colour.
  look({
    id: 'vivid',
    name: 'Vivid',
    plus: true,
    layers: [
      { color: '#FF0000', blend: 'saturation', opacity: 0.25 },
      { color: '#808080', blend: 'overlay', opacity: 0.18 },
      { color: '#FF3D7F', blend: 'soft-light', opacity: 0.12 },
    ],
    vignette: 0.1,
  }),
  // A throwaway flash camera: harsh, warm, with the date.
  look({
    id: 'throwaway',
    name: 'Throwaway',
    plus: true,
    layers: [
      { color: '#FFB870', blend: 'soft-light', opacity: 0.45 },
      { color: '#FFFFFF', blend: 'overlay', opacity: 0.15 },
    ],
    grain: 0.4,
    vignette: 0.45,
    dateStamp: true,
  }),
  // Retro digital.
  look({
    id: 'pixelo',
    name: 'Pixelo',
    plus: true,
    layers: [
      { color: '#00E5FF', blend: 'soft-light', opacity: 0.22 },
      { color: '#FF3DCB', blend: 'soft-light', opacity: 0.16 },
    ],
    grain: 0.1,
    pixel: true,
  }),
  // Bright toy colours.
  look({
    id: 'playtime',
    name: 'Playtime',
    plus: true,
    layers: [
      { color: '#FF0000', blend: 'saturation', opacity: 0.3 },
      { color: '#FFE14D', blend: 'soft-light', opacity: 0.3 },
      { color: '#FFFFFF', blend: 'screen', opacity: 0.08 },
    ],
    vignette: 0.2,
  }),
];

export const NATURAL = 'natural';

// The Glimpse+ cameras' ids.
export const PLUS_LOOK_IDS: string[] = FILM_LOOKS.filter((entry) => entry.plus).map((entry) => entry.id);

// A camera by its id. Anything unknown is Natural (route params and saved settings can hold anything).
export function filmLook(id: string | null | undefined): FilmLook {
  return FILM_LOOKS.find((entry) => entry.id === id) ?? FILM_LOOKS[0];
}

export function isPlusLook(id: string | null | undefined): boolean {
  return filmLook(id).plus;
}

// ---------------------------------------------------------------------------
// The settings the camera hands to the editor (and remembers on the phone).
// ---------------------------------------------------------------------------

// White balance. expo-camera has no real white balance control, so this is a colour shift laid over the photo, not
// a camera setting. x: cooler (-1, blue) … warmer (+1, orange). y: greener (-1) … pinker (+1).
export type WbPreset = 'auto' | 'daylight' | 'cloudy' | 'tungsten' | 'custom';
export type WhiteBalance = { preset: WbPreset; x: number; y: number };

export const WB_PRESETS: { id: Exclude<WbPreset, 'custom'>; label: string; x: number; y: number }[] = [
  { id: 'auto', label: 'Auto', x: 0, y: 0 },
  { id: 'daylight', label: 'Daylight', x: 0.15, y: 0 },
  { id: 'cloudy', label: 'Cloudy', x: 0.35, y: 0.05 },
  // Indoor bulbs are orange, so this setting makes the photo bluer.
  { id: 'tungsten', label: 'Indoor light', x: -0.55, y: 0 },
];

export type FilmSettings = {
  look: string;
  shape: FilmShape;
  // -2 … +2 in steps of 1/3 (like a camera's exposure dial).
  exposure: number;
  wb: WhiteBalance;
  // Grain on or off (each camera has its own amount).
  grain: boolean;
  // The orange date: null = what the camera does by default (FilmLook.dateStamp).
  date: boolean | null;
};

export const DEFAULT_FILM: FilmSettings = {
  look: NATURAL,
  shape: 'full',
  exposure: 0,
  wb: { preset: 'auto', x: 0, y: 0 },
  grain: true,
  date: null,
};

export const SHAPES: FilmShape[] = ['full', '3:4', '9:16', '1:1', '4:3'];

export const EXPOSURE_MIN = -2;
export const EXPOSURE_MAX = 2;
export const EXPOSURE_STEP = 1 / 3;

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

// Rounds to the nearest 1/3 step and keeps it between -2 and +2.
export function snapExposure(value: number): number {
  if (!isNumber(value)) return 0;
  const steps = Math.round(clamp(value, EXPOSURE_MIN, EXPOSURE_MAX) / EXPOSURE_STEP);
  // (No "-0".)
  return steps === 0 ? 0 : steps * EXPOSURE_STEP;
}

// How the exposure reads on screen: "0", "+1/3", "-1", "+1 2/3".
export function exposureLabel(value: number): string {
  const steps = Math.round(snapExposure(value) / EXPOSURE_STEP);
  if (steps === 0) return '0';
  const sign = steps > 0 ? '+' : '-';
  const whole = Math.floor(Math.abs(steps) / 3);
  const thirds = Math.abs(steps) % 3;
  const part = thirds === 0 ? '' : `${thirds}/3`;
  return `${sign}${whole > 0 ? whole : ''}${whole > 0 && part ? ' ' : ''}${part}`;
}

// Settings from anywhere (a route param, the phone's memory) made safe: unknown cameras become Natural, numbers are
// kept in range, anything missing gets its default. Never throws.
export function cleanFilm(value: unknown): FilmSettings {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const wbRaw = raw.wb && typeof raw.wb === 'object' ? (raw.wb as Record<string, unknown>) : {};
  const presetIds: WbPreset[] = ['auto', 'daylight', 'cloudy', 'tungsten', 'custom'];
  const preset = presetIds.includes(wbRaw.preset as WbPreset) ? (wbRaw.preset as WbPreset) : 'auto';
  return {
    look: filmLook(typeof raw.look === 'string' ? raw.look : null).id,
    shape: SHAPES.includes(raw.shape as FilmShape) ? (raw.shape as FilmShape) : 'full',
    exposure: snapExposure(isNumber(raw.exposure) ? raw.exposure : 0),
    wb: {
      preset,
      x: preset === 'auto' ? 0 : clamp(isNumber(wbRaw.x) ? wbRaw.x : 0, -1, 1),
      y: preset === 'auto' ? 0 : clamp(isNumber(wbRaw.y) ? wbRaw.y : 0, -1, 1),
    },
    grain: raw.grain !== false,
    date: typeof raw.date === 'boolean' ? raw.date : null,
  };
}

// The editor's `film` route param back into settings (a bad or missing one is "no look").
export function parseFilm(json: string | null | undefined): FilmSettings {
  if (!json) return { ...DEFAULT_FILM };
  try {
    return cleanFilm(JSON.parse(json));
  } catch {
    return { ...DEFAULT_FILM };
  }
}

// Nothing picked at all: the photo goes to the editor exactly as before (no `film` param).
export function filmIsPlain(settings: FilmSettings): boolean {
  const clean = cleanFilm(settings);
  return (
    clean.look === NATURAL &&
    clean.shape === 'full' &&
    clean.exposure === 0 &&
    clean.wb.x === 0 &&
    clean.wb.y === 0 &&
    clean.date !== true
  );
}

// Is the date stamp on for these settings?
export function dateStampOn(settings: FilmSettings): boolean {
  return settings.date ?? filmLook(settings.look).dateStamp;
}

// Picking a camera: its own shape comes with it (if it has one), and the date goes back to the camera's default.
export function pickLook(settings: FilmSettings, id: string): FilmSettings {
  const next = filmLook(id);
  return { ...settings, look: next.id, date: null, shape: next.shape ?? settings.shape };
}

// ---------------------------------------------------------------------------
// The colour layers.
// ---------------------------------------------------------------------------

// Lighter or darker. Lighter: a soft white wash (soft-light lifts the mid-tones, a little screen lifts the rest).
// Darker: black multiplied in (multiply with black at opacity o makes everything (1 - o) as bright).
export function exposureLayers(exposure: number): FilmLayer[] {
  const ev = snapExposure(exposure);
  if (ev === 0) return [];
  if (ev > 0) {
    return [
      { color: '#FFFFFF', blend: 'soft-light', opacity: Math.min(1, ev * 0.3) },
      { color: '#FFFFFF', blend: 'screen', opacity: ev * 0.08 },
    ];
  }
  return [{ color: '#000000', blend: 'multiply', opacity: Math.min(0.6, -ev * 0.22) }];
}

// Warmer / cooler and greener / pinker, as soft colour washes.
export function whiteBalanceLayers(wb: WhiteBalance): FilmLayer[] {
  const x = clamp(isNumber(wb.x) ? wb.x : 0, -1, 1);
  const y = clamp(isNumber(wb.y) ? wb.y : 0, -1, 1);
  const layers: FilmLayer[] = [];
  if (x !== 0) layers.push({ color: x > 0 ? '#FF9A3C' : '#3C8CFF', blend: 'soft-light', opacity: Math.abs(x) * 0.5 });
  if (y !== 0) layers.push({ color: y > 0 ? '#FF4FC3' : '#3CFF7A', blend: 'soft-light', opacity: Math.abs(y) * 0.35 });
  return layers;
}

// Every colour layer of a photo: the camera's own, then white balance, then exposure.
export function filmLayers(settings: FilmSettings): FilmLayer[] {
  return [...filmLook(settings.look).layers, ...whiteBalanceLayers(settings.wb), ...exposureLayers(settings.exposure)];
}

// The live camera's copy of the layers. Nobody has checked that every phone mixes blend modes over the live camera
// picture; where it doesn't, a layer is just a see-through coloured sheet (a grey "black and white" layer at full
// strength would make the preview a grey wall). So each layer is capped, and all of them together too: the preview
// can never be hidden. It is only a hint – the photo you take gets the full look.
export const PREVIEW_LAYER_MOST = 0.35;
export const PREVIEW_TOTAL_MOST = 0.55;
export function previewLayers(layers: FilmLayer[]): FilmLayer[] {
  const capped = layers.map((layer) => ({ ...layer, opacity: Math.min(layer.opacity, PREVIEW_LAYER_MOST) }));
  const total = capped.reduce((sum, layer) => sum + layer.opacity, 0);
  const k = total > PREVIEW_TOTAL_MOST ? PREVIEW_TOTAL_MOST / total : 1;
  return capped.map((layer) => ({ ...layer, opacity: layer.opacity * k }));
}

// ---------------------------------------------------------------------------
// The shape box.
// ---------------------------------------------------------------------------

// Width ÷ height of a shape (null for the whole screen).
export function shapeRatio(shape: FilmShape): number | null {
  switch (shape) {
    case '3:4':
      return 3 / 4;
    case '9:16':
      return 9 / 16;
    case '1:1':
      return 1;
    case '4:3':
      return 4 / 3;
    default:
      return null;
  }
}

export type Box = { left: number; top: number; width: number; height: number };

// The box of a shape on a screen: as wide as the screen, in the middle (on a screen too wide for that, as tall as
// the screen instead). The camera draws its guide here and the editor cuts the photo to exactly this box, so what
// you saw in the guide is what is posted.
export function shapeBox(screenWidth: number, screenHeight: number, shape: FilmShape): Box {
  const ratio = shapeRatio(shape);
  if (ratio === null || screenWidth <= 0 || screenHeight <= 0) return { left: 0, top: 0, width: screenWidth, height: screenHeight };
  const width = Math.min(screenWidth, screenHeight * ratio);
  const height = width / ratio;
  return { left: (screenWidth - width) / 2, top: (screenHeight - height) / 2, width, height };
}

// How a shape reads on its button.
export function shapeLabel(shape: FilmShape): string {
  return shape === 'full' ? 'Full' : shape;
}

// ---------------------------------------------------------------------------
// Lenses (zoom).
// ---------------------------------------------------------------------------
//
// The buttons are named like lenses on a film camera (24mm is the phone's normal "1x" lens). expo-camera takes a
// zoom number from 0 to 1 and turns it into a real zoom differently on each phone system (read in
// node_modules/expo-camera):
// - iPhone (ios/Current/CameraSessionManager.swift updateZoom): real zoom = 1x × (most ÷ 1x) ^ zoom – it grows
//   exponentially, and "most" (the camera format's videoMaxZoomFactor) is different on every iPhone and is not
//   told to the app. We assume about 62× room on iPhones with an ultra-wide lens (their usual 123.75 ÷ 2) and 16×
//   on the others. So 28 / 35 / 50mm are APPROXIMATE: close on most iPhones, a little off on some.
// - Android (android/.../ExpoCameraView.kt setCameraZoom): real zoom = zoom × the camera's largest zoom ratio
//   (never below 1x). That ratio isn't told to the app either; we assume 8× (common). Again approximate.
// - 13mm (.5x) is the ultra-wide lens itself, picked with the camera's `selectedLens` (iPhone only – Android's
//   zoom here can't go below 1x). It only shows when the phone says it has an ultra-wide back lens.

export type LensId = '13' | '24' | '28' | '35' | '50';
export type LensInfo = { id: LensId; mm: number; factor: number; label: string; ultraWide: boolean };

export const LENSES: LensInfo[] = [
  { id: '13', mm: 13, factor: 0.5, label: '.5x', ultraWide: true },
  { id: '24', mm: 24, factor: 1, label: '1x', ultraWide: false },
  { id: '28', mm: 28, factor: 1.2, label: '1.2x', ultraWide: false },
  { id: '35', mm: 35, factor: 1.5, label: '1.5x', ultraWide: false },
  { id: '50', mm: 50, factor: 2, label: '2x', ultraWide: false },
];

export const ULTRA_WIDE_LENS = 'AVCaptureDeviceTypeBuiltInUltraWideCamera';
export const IOS_ZOOM_ROOM_WITH_ULTRA_WIDE = 123.75 / 2;
export const IOS_ZOOM_ROOM = 16;
export const ANDROID_MOST_ZOOM = 8;

export type Phone = { os: string; ultraWide: boolean };

export function lensInfo(id: LensId | null | undefined): LensInfo {
  return LENSES.find((lens) => lens.id === id) ?? LENSES[1];
}

// The lenses to offer: 13mm only on an iPhone that has an ultra-wide back lens, and never on the selfie camera.
export function lensesHere(phone: Phone, facing: 'front' | 'back'): LensInfo[] {
  const ultra = phone.os === 'ios' && phone.ultraWide && facing === 'back';
  return LENSES.filter((lens) => !lens.ultraWide || ultra);
}

// The camera's zoom number (0–1) for a real zoom of `factor` (1 = normal) on this phone.
export function zoomForFactor(factor: number, phone: Phone): number {
  if (!isNumber(factor) || factor <= 1) return 0;
  if (phone.os === 'ios') {
    const room = phone.ultraWide ? IOS_ZOOM_ROOM_WITH_ULTRA_WIDE : IOS_ZOOM_ROOM;
    return clamp(Math.log(factor) / Math.log(room), 0, 1);
  }
  return clamp(factor / ANDROID_MOST_ZOOM, 0, 1);
}

// The other way: the real zoom (about) for a zoom number. `onUltraWide`: the ultra-wide lens is picked (its 1 is .5x).
export function factorForZoom(zoom: number, phone: Phone, onUltraWide = false): number {
  const z = clamp(isNumber(zoom) ? zoom : 0, 0, 1);
  let factor: number;
  if (phone.os === 'ios') {
    factor = Math.pow(phone.ultraWide ? IOS_ZOOM_ROOM_WITH_ULTRA_WIDE : IOS_ZOOM_ROOM, z);
  } else {
    factor = Math.max(1, z * ANDROID_MOST_ZOOM);
  }
  return onUltraWide ? factor * 0.5 : factor;
}

// What the camera is told for a lens button: the zoom number and which lens to use (undefined = the normal one).
export function lensSetting(id: LensId, phone: Phone): { zoom: number; selectedLens: string | undefined } {
  const lens = lensInfo(id);
  if (lens.ultraWide) return { zoom: 0, selectedLens: phone.os === 'ios' && phone.ultraWide ? ULTRA_WIDE_LENS : undefined };
  return { zoom: zoomForFactor(lens.factor, phone), selectedLens: undefined };
}

// The small "35mm" label: the button's own number, or after a pinch, about how many mm it is now.
export function lensLabel(id: LensId | null, zoom: number, phone: Phone, onUltraWide = false): string {
  if (id) return `${lensInfo(id).mm}mm`;
  return `${Math.round(factorForZoom(zoom, phone, onUltraWide) * 24)}mm`;
}

// ---------------------------------------------------------------------------
// Timer and date stamp.
// ---------------------------------------------------------------------------

export type TimerSeconds = 0 | 3 | 10;
export const TIMERS: TimerSeconds[] = [0, 3, 10];

export function cleanTimer(value: unknown): TimerSeconds {
  return value === 3 || value === 10 ? value : 0;
}

// The numbers a countdown shows, one a second: 3 → [3, 2, 1].
export function countdownNumbers(seconds: number): number[] {
  const n = Math.max(0, Math.floor(isNumber(seconds) ? seconds : 0));
  return Array.from({ length: n }, (_, index) => n - index);
}

// The orange date of an old camera: '26 12 21 (year, month, day).
export function dateStampText(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0');
  return `'${two(date.getFullYear() % 100)} ${two(date.getMonth() + 1)} ${two(date.getDate())}`;
}

export const DATE_STAMP_COLOR = '#FF8A1E';
