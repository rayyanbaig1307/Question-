import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  cleanBox,
  cleanFilm,
  countdownNumbers,
  dateStampOn,
  dateStampText,
  DEFAULT_FILM,
  exposureLabel,
  exposureLayers,
  factorForZoom,
  FILM_LOOKS,
  filmIsPlain,
  filmLayers,
  filmLook,
  filmPlacement,
  IOS_ZOOM_ROOM,
  IOS_ZOOM_ROOM_WITH_ULTRA_WIDE,
  lensesHere,
  lensLabel,
  lensSetting,
  nudgeWhiteBalance,
  parseFilm,
  controlsMoved,
  pickLook,
  PLUS_LOOK_IDS,
  PREVIEW_LAYER_MOST,
  PREVIEW_TOTAL_MOST,
  previewLayers,
  shapeBox,
  shapeBoxIn,
  SMALLEST_AREA,
  snapExposure,
  ULTRA_WIDE_LENS,
  whiteBalanceLayers,
  whiteBalanceWords,
  zoomForFactor,
} from '@/lib/filmCameras';

// 🎞️ The film cameras on the Peekaboo camera (src/lib/filmCameras.ts; the owner, 21 Dec 2026: "different filters
// and angles – free for all users, but some of the best ones need Peekaboo+").

const BLENDS = new Set([
  'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light',
  'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity',
]);
const HEX = /^#[0-9A-F]{6}$/i;
const root = fileURLToPath(new URL('../..', import.meta.url));

describe('the cameras', () => {
  it('Natural comes first, every id is unique and every camera has a picture and valid layers', () => {
    expect(FILM_LOOKS[0].id).toBe('natural');
    expect(FILM_LOOKS[0].layers).toEqual([]);
    expect(new Set(FILM_LOOKS.map((look) => look.id)).size).toBe(FILM_LOOKS.length);
    expect(FILM_LOOKS.length).toBe(22);
    const icons = readFileSync(`${root}/src/components/camera/filmPictures.ts`, 'utf8');
    for (const look of FILM_LOOKS) {
      expect(look.name.length, look.id).toBeGreaterThan(0);
      expect(look.icon, look.id).toMatch(/^[a-z0-9]+$/);
      // The picture is listed for the row (the drawing itself is made by scripts/make-camera-icons.py).
      expect(icons, look.id).toContain(`  ${look.icon}: require('../../../assets/cameras/${look.icon}.png'),`);
      if (existsSync(`${root}/assets/cameras`)) expect(existsSync(`${root}/assets/cameras/${look.icon}.png`), look.icon).toBe(true);
      for (const layer of look.layers) {
        expect(layer.color, look.id).toMatch(HEX);
        expect(BLENDS.has(layer.blend), `${look.id} ${layer.blend}`).toBe(true);
        expect(layer.opacity, look.id).toBeGreaterThan(0);
        expect(layer.opacity, look.id).toBeLessThanOrEqual(1);
      }
      for (const amount of [look.grain, look.vignette]) {
        expect(amount).toBeGreaterThanOrEqual(0);
        expect(amount).toBeLessThanOrEqual(1);
      }
      expect(['none', 'instant', 'strip', 'thin']).toContain(look.border);
      if (look.lightLeak) expect(look.lightLeak.color).toMatch(HEX);
    }
  });

  it('the Peekaboo+ cameras are exactly the ones in the brief, and they come after the free ones', () => {
    expect(PLUS_LOOK_IDS).toEqual([
      'cinematic', 'studio67', 'dusk125', 'sunfade', 'infra', 'webcam03', 'oldfilm', 'vivid', 'throwaway', 'pixelo', 'playtime',
    ]);
    expect(FILM_LOOKS.filter((look) => !look.plus).map((look) => look.name)).toEqual([
      'Natural', 'Everyday', 'Classic 400', 'Honey', 'Faded', 'Film Strip', 'Snap Square', 'Plastic Toy', 'Mono', 'Toffee', 'Digi 05',
    ]);
    expect(FILM_LOOKS.filter((look) => look.plus).map((look) => look.name)).toEqual([
      'Big Screen', 'Twin Lens', 'Sundown', 'Summer', 'Flamingo', 'Webcam 03', 'Attic', 'Punchy', 'Throwaway', 'Arcade', 'Crayon',
    ]);
    const firstPlus = FILM_LOOKS.findIndex((look) => look.plus);
    expect(FILM_LOOKS.slice(firstPlus).every((look) => look.plus)).toBe(true);
  });

  it('no real camera or film brand names on the cameras', () => {
    const text = FILM_LOOKS.map((look) => `${look.id} ${look.name}`).join(' ').toLowerCase();
    for (const brand of ['polaroid', 'holga', 'kodak', 'fuji', 'leica', 'portra', 'iphone', 'pixel 3', 'cybershot', 'quicksnap', 'quickcam', 'lomo', 'instax']) {
      expect(text, brand).not.toContain(brand);
    }
  });

  it("none of the other camera app's own names (the owner's 9 screenshots in camera-refs) – we make our own", () => {
    // Every camera name that app shows in the screenshots (some cut short there: "Portra 4…", "QuickSn…", "…vid").
    const theirs = [
      'iPhone', 'Portra 400', 'Gold 200', 'Haze', 'Frame 135', 'Pixel R', 'Daily 35', 'Playcam', 'Cinematic', 'Polaroid',
      'Holga', 'QuickCam', 'Vivid', 'Studio 67', 'Dusk 125', 'Sunfade', 'Noir', 'Cybershot', 'Sepia 80', 'Infra',
      'QuickSnap', 'Old Film', 'Film',
    ];
    const squash = (name) => name.toLowerCase().replace(/[^a-z0-9]/g, '');
    for (const look of FILM_LOOKS) {
      for (const name of theirs) {
        expect(squash(look.name), `${look.name} is their "${name}"`).not.toBe(squash(name));
        // Not their name with a little added either ("Golden 200", "Pixelo"…), except the plain word "Film".
        if (squash(name).length > 4) expect(squash(look.name).includes(squash(name)), `${look.name} ~ ${name}`).toBe(false);
      }
    }
  });

  it('an unknown camera is Natural; the special ones have their extras', () => {
    expect(filmLook('nope').id).toBe('natural');
    expect(filmLook(undefined).id).toBe('natural');
    expect(filmLook('filmstrip').border).toBe('strip');
    expect(filmLook('snapsquare')).toMatchObject({ border: 'instant', shape: '1:1' });
    expect(filmLook('digi05').dateStamp).toBe(true);
    expect(filmLook('throwaway').dateStamp).toBe(true);
    expect(filmLook('cinematic').letterbox).toBe(true);
    expect(filmLook('webcam03').pixel).toBe(true);
    expect(filmLook('oldfilm').scratches).toBe(true);
    expect(filmLook('plastictoy').lightLeak).not.toBeNull();
  });
});

describe('settings', () => {
  it('anything from a route param or the phone is made safe', () => {
    expect(parseFilm(undefined)).toEqual(DEFAULT_FILM);
    expect(parseFilm('not json')).toEqual(DEFAULT_FILM);
    expect(parseFilm(JSON.stringify({ look: 'hacked', shape: '2:1', exposure: 99, wb: { preset: 'custom', x: 5, y: -5 }, grain: 'yes', date: 1 }))).toEqual({
      look: 'natural', shape: 'full', exposure: 2, wb: { preset: 'custom', x: 1, y: -1 }, grain: true, date: null,
    });
    expect(cleanFilm({ look: 'noir', shape: '1:1', exposure: -0.4, wb: { preset: 'auto', x: 0.7 }, grain: false, date: true })).toEqual({
      look: 'noir', shape: '1:1', exposure: -1 / 3, wb: { preset: 'auto', x: 0, y: 0 }, grain: false, date: true,
    });
  });

  it('plain settings send nothing extra to the editor', () => {
    expect(filmIsPlain(DEFAULT_FILM)).toBe(true);
    expect(filmIsPlain({ ...DEFAULT_FILM, grain: false })).toBe(true);
    expect(filmIsPlain({ ...DEFAULT_FILM, look: 'noir' })).toBe(false);
    expect(filmIsPlain({ ...DEFAULT_FILM, shape: '3:4' })).toBe(false);
    expect(filmIsPlain({ ...DEFAULT_FILM, exposure: 1 / 3 })).toBe(false);
    expect(filmIsPlain({ ...DEFAULT_FILM, wb: { preset: 'tungsten', x: -0.55, y: 0 } })).toBe(false);
    expect(filmIsPlain({ ...DEFAULT_FILM, date: true })).toBe(false);
  });

  it('picking a camera brings its shape and its own date setting', () => {
    const picked = pickLook({ ...DEFAULT_FILM, shape: '3:4', date: false }, 'snapsquare');
    expect(picked).toMatchObject({ look: 'snapsquare', shape: '1:1', date: null });
    // A shape that came with the look goes away with it; one you picked yourself stays.
    expect(pickLook(picked, 'noir').shape).toBe('full');
    expect(pickLook(picked, 'natural').shape).toBe('full');
    expect(pickLook({ ...DEFAULT_FILM, look: 'noir', shape: '3:4' }, 'natural').shape).toBe('3:4');
    expect(pickLook({ ...picked, shape: '4:3' }, 'noir').shape).toBe('4:3');
    // The dot on the controls button: only for controls you moved yourself.
    expect(controlsMoved(DEFAULT_FILM, 0)).toBe(false);
    expect(controlsMoved(picked, 0)).toBe(false);
    expect(controlsMoved({ ...DEFAULT_FILM, shape: '1:1' }, 0)).toBe(true);
    expect(controlsMoved({ ...DEFAULT_FILM, exposure: 1 }, 0)).toBe(true);
    expect(controlsMoved({ ...DEFAULT_FILM, grain: false }, 0)).toBe(true);
    expect(controlsMoved(DEFAULT_FILM, 3)).toBe(true);
    expect(dateStampOn(pickLook(DEFAULT_FILM, 'digi05'))).toBe(true);
    expect(dateStampOn({ ...pickLook(DEFAULT_FILM, 'digi05'), date: false })).toBe(false);
    expect(dateStampOn({ ...DEFAULT_FILM, date: true })).toBe(true);
  });
});

describe('exposure and white balance', () => {
  it('exposure snaps to thirds between -2 and +2 and reads like a camera', () => {
    expect(snapExposure(0.3)).toBeCloseTo(1 / 3);
    expect(snapExposure(-5)).toBe(-2);
    expect(snapExposure(Number.NaN)).toBe(0);
    expect(Object.is(snapExposure(-0.1), 0)).toBe(true);
    expect(exposureLabel(0)).toBe('0');
    expect(exposureLabel(1 / 3)).toBe('+1/3');
    expect(exposureLabel(-1)).toBe('-1');
    expect(exposureLabel(5 / 3)).toBe('+1 2/3');
    expect(exposureLabel(-2 / 3)).toBe('-2/3');
  });

  it('lighter is a white wash, darker is black multiplied in, 0 is nothing', () => {
    expect(exposureLayers(0)).toEqual([]);
    const lighter = exposureLayers(1);
    expect(lighter.every((layer) => layer.color === '#FFFFFF')).toBe(true);
    expect(lighter.map((layer) => layer.blend)).toEqual(['soft-light', 'screen']);
    expect(exposureLayers(2)[0].opacity).toBeGreaterThan(lighter[0].opacity);
    const darker = exposureLayers(-2);
    expect(darker).toEqual([{ color: '#000000', blend: 'multiply', opacity: 0.44 }]);
  });

  it('white balance: warmer is orange, cooler is blue, pink and green up and down', () => {
    expect(whiteBalanceLayers({ preset: 'auto', x: 0, y: 0 })).toEqual([]);
    expect(whiteBalanceLayers({ preset: 'custom', x: 1, y: 0 })).toEqual([{ color: '#FF9A3C', blend: 'soft-light', opacity: 0.5 }]);
    expect(whiteBalanceLayers({ preset: 'tungsten', x: -0.5, y: 0 })[0]).toMatchObject({ color: '#3C8CFF', opacity: 0.25 });
    expect(whiteBalanceLayers({ preset: 'custom', x: 0, y: 1 })[0].color).toBe('#FF4FC3');
    expect(whiteBalanceLayers({ preset: 'custom', x: 0, y: -1 })[0].color).toBe('#3CFF7A');
  });

  it('a photo gets the camera layers, then white balance, then exposure', () => {
    const layers = filmLayers({ ...DEFAULT_FILM, look: 'noir', exposure: -1, wb: { preset: 'custom', x: 1, y: 0 } });
    expect(layers.slice(0, 2)).toEqual(filmLook('noir').layers);
    expect(layers[2].color).toBe('#FF9A3C');
    expect(layers[3]).toMatchObject({ color: '#000000', blend: 'multiply' });
  });

  it('the live preview is always a softer copy that can never hide the picture', () => {
    for (const look of FILM_LOOKS) {
      const soft = previewLayers(filmLayers({ ...DEFAULT_FILM, look: look.id, exposure: 2, wb: { preset: 'custom', x: 1, y: 1 } }));
      for (const layer of soft) expect(layer.opacity).toBeLessThanOrEqual(PREVIEW_LAYER_MOST + 1e-9);
      expect(soft.reduce((sum, layer) => sum + layer.opacity, 0)).toBeLessThanOrEqual(PREVIEW_TOTAL_MOST + 1e-9);
    }
    // Black and white's full grey wash is capped.
    expect(previewLayers(filmLook('noir').layers)[0].opacity).toBeLessThan(0.5);
  });
});

describe('shape box', () => {
  it('as wide as the screen and in the middle, the whole screen for Full', () => {
    expect(shapeBox(390, 844, 'full')).toEqual({ left: 0, top: 0, width: 390, height: 844 });
    expect(shapeBox(390, 844, '1:1')).toEqual({ left: 0, top: 227, width: 390, height: 390 });
    expect(shapeBox(390, 844, '3:4')).toEqual({ left: 0, top: 162, width: 390, height: 520 });
    // A 320 × 568 phone is a little wider than 9:16: the box is as tall as the screen.
    const tall = shapeBox(320, 568, '9:16');
    expect(tall.height).toBe(568);
    expect(tall.width).toBeCloseTo(319.5);
    expect(tall.left).toBeCloseTo(0.25);
    const wide = shapeBox(390, 844, '4:3');
    expect(wide.width).toBe(390);
    expect(wide.height).toBeCloseTo(292.5);
    expect(wide.top).toBeCloseTo((844 - 292.5) / 2);
  });

  it('on a screen too wide for it, as tall as the screen', () => {
    const box = shapeBox(1000, 600, '3:4');
    expect(box).toEqual({ left: 275, top: 0, width: 450, height: 600 });
  });
});

describe('the shape guide in the free space, and the photo in the editor', () => {
  it('fits between the buttons at the top and the controls at the bottom, in the middle of that space', () => {
    // A 390 × 844 phone, free from 130 to 418.
    const box = shapeBoxIn(390, 844, '3:4', { top: 130, bottom: 418 });
    expect(box).toEqual({ left: 87, top: 130, width: 216, height: 288 });
    const square = shapeBoxIn(390, 844, '1:1', { top: 130, bottom: 418 });
    expect(square).toEqual({ left: 51, top: 130, width: 288, height: 288 });
    // Wide shapes are as wide as the screen, in the middle of the space.
    const wide = shapeBoxIn(390, 844, '4:3', { top: 130, bottom: 518 });
    expect(wide.width).toBe(390);
    expect(wide.top + wide.height / 2).toBeCloseTo(324);
    // Never under the controls.
    for (const shape of ['3:4', '9:16', '1:1', '4:3']) {
      const b = shapeBoxIn(320, 568, shape, { top: 96, bottom: 200 });
      expect(b.top).toBeGreaterThanOrEqual(96);
      expect(b.top + b.height).toBeLessThanOrEqual(200 + 1e-9);
      expect(b.left).toBeGreaterThanOrEqual(0);
    }
  });

  it('nothing measured, or too little room: the middle of the screen (as before)', () => {
    expect(shapeBoxIn(390, 844, '3:4', null)).toEqual(shapeBox(390, 844, '3:4'));
    expect(shapeBoxIn(390, 844, '3:4', { top: 300, bottom: 300 + SMALLEST_AREA - 1 })).toEqual(shapeBox(390, 844, '3:4'));
    expect(shapeBoxIn(390, 844, 'full', { top: 100, bottom: 400 })).toEqual(shapeBox(390, 844, 'full'));
  });

  it("the editor only takes a box that is the shape's shape and on the screen", () => {
    const good = { left: 87, top: 130, width: 216, height: 288 };
    expect(cleanBox(good, 390, 844, '3:4')).toEqual(good);
    for (const bad of [null, 'x', { ...good, width: 300 }, { ...good, left: 300 }, { ...good, top: NaN }, { ...good, width: 'a' }]) {
      expect(cleanBox(bad, 390, 844, '3:4')).toEqual(shapeBox(390, 844, '3:4'));
    }
  });

  it('the picture that is sent stays screen-shaped; exactly the guide fills the shaped box in its middle', () => {
    const cut = { left: 87, top: 130, width: 216, height: 288 };
    const { box, photo } = filmPlacement(390, 844, '3:4', cut);
    expect(box).toEqual(shapeBox(390, 844, '3:4'));
    const scale = 390 / 216;
    // The guide's corners land on the box's corners.
    expect(photo.left + cut.left * scale).toBeCloseTo(0);
    expect(photo.top + cut.top * scale).toBeCloseTo(0);
    expect(photo.left + (cut.left + cut.width) * scale).toBeCloseTo(box.width);
    expect(photo.top + (cut.top + cut.height) * scale).toBeCloseTo(box.height);
    expect(photo.width / 390).toBeCloseTo(scale);
  });
});

describe('colour pad for screen readers', () => {
  it('steps warmer, cooler, pinker, greener, and says it in words', () => {
    const auto = { preset: 'auto', x: 0, y: 0 };
    expect(whiteBalanceWords(auto)).toBe('No change');
    const warmer = nudgeWhiteBalance(auto, 0.1, 0);
    expect(warmer).toEqual({ preset: 'custom', x: 0.1, y: 0 });
    expect(whiteBalanceWords(warmer)).toBe('A little warmer');
    expect(whiteBalanceWords({ preset: 'custom', x: -0.5, y: 0.9 })).toBe('Cooler and much pinker');
    expect(nudgeWhiteBalance(warmer, -0.1, 0)).toEqual(auto);
    expect(nudgeWhiteBalance({ preset: 'custom', x: 1, y: -1 }, 0.1, -0.1)).toEqual({ preset: 'custom', x: 1, y: -1 });
  });
});

describe('lenses', () => {
  const iphone = { os: 'ios', ultraWide: true };
  const oldIphone = { os: 'ios', ultraWide: false };
  const android = { os: 'android', ultraWide: true };
  const selfie = { os: 'ios', ultraWide: true, facing: 'front' };

  it('28 / 35 / 50mm only on an iPhone back camera; 13mm only with an ultra-wide lens; elsewhere just 24mm', () => {
    expect(lensesHere(iphone, 'back').map((lens) => lens.id)).toEqual(['13', '24', '28', '35', '50']);
    expect(lensesHere(iphone, 'front').map((lens) => lens.id)).toEqual(['24']);
    expect(lensesHere(selfie).map((lens) => lens.id)).toEqual(['24']);
    expect(lensesHere(oldIphone, 'back').map((lens) => lens.id)).toEqual(['24', '28', '35', '50']);
    // Android: the real zoom can't be worked out (it depends on a largest zoom from about 2× to 100×).
    expect(lensesHere(android, 'back').map((lens) => lens.id)).toEqual(['24']);
  });

  it('the selfie camera: no zoom sums at all (normal lens, no guessed label after a pinch)', () => {
    expect(zoomForFactor(2, selfie)).toBe(0);
    expect(lensSetting('50', selfie)).toEqual({ zoom: 0, selectedLens: undefined });
    expect(lensSetting('13', selfie)).toEqual({ zoom: 0, selectedLens: undefined });
    expect(factorForZoom(0.3, selfie)).toBeNull();
    expect(lensLabel(null, 0.3, selfie)).toBeNull();
    expect(lensLabel(null, 0, selfie)).toBe('24mm');
  });

  it('iPhone: zoom is exponential (expo-camera: 1x × room ^ zoom), so the number undoes that', () => {
    for (const factor of [1.2, 1.5, 2]) {
      const zoom = zoomForFactor(factor, iphone);
      expect(Math.pow(IOS_ZOOM_ROOM_WITH_ULTRA_WIDE, zoom)).toBeCloseTo(factor);
      expect(factorForZoom(zoom, iphone)).toBeCloseTo(factor);
      expect(Math.pow(IOS_ZOOM_ROOM, zoomForFactor(factor, oldIphone))).toBeCloseTo(factor);
    }
    expect(lensSetting('24', iphone)).toEqual({ zoom: 0, selectedLens: undefined });
    expect(lensSetting('13', iphone)).toEqual({ zoom: 0, selectedLens: ULTRA_WIDE_LENS });
    expect(lensSetting('13', oldIphone).selectedLens).toBeUndefined();
    expect(lensSetting('50', iphone).zoom).toBeGreaterThan(lensSetting('35', iphone).zoom);
  });

  it('Android: no zoom sums (a guessed largest zoom could do nothing or zoom far too much)', () => {
    expect(zoomForFactor(1, android)).toBe(0);
    expect(zoomForFactor(2, android)).toBe(0);
    expect(factorForZoom(0, android)).toBe(1);
    expect(factorForZoom(0.5, android)).toBeNull();
    expect(lensSetting('13', android)).toEqual({ zoom: 0, selectedLens: undefined });
  });

  it('the small label: the button, or about how many mm after a pinch', () => {
    expect(lensLabel('35', 0.9, iphone)).toBe('35mm');
    expect(lensLabel(null, 0, iphone)).toBe('24mm');
    expect(lensLabel(null, zoomForFactor(2, iphone), iphone)).toBe('48mm');
    expect(lensLabel(null, 0, iphone, true)).toBe('12mm');
    expect(lensLabel(null, 0.25, android)).toBeNull();
    expect(lensLabel(null, 0, android)).toBe('24mm');
  });
});

describe('timer and date stamp', () => {
  it('counts down one number a second', () => {
    expect(countdownNumbers(3)).toEqual([3, 2, 1]);
    expect(countdownNumbers(10)).toHaveLength(10);
    expect(countdownNumbers(0)).toEqual([]);
  });

  it("the date reads like an old camera's: 'YY MM DD", () => {
    expect(dateStampText(new Date(2026, 11, 21))).toBe("'26 12 21");
    expect(dateStampText(new Date(2027, 0, 5))).toBe("'27 01 05");
  });
});
