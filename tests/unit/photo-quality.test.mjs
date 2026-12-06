// Photo quality (src/lib/media.ts resizePhoto). The owner, 6 Dec 2026: "the resolution's not coming out good."
// Photos were shrunk to 1080 wide (phone screens are 1170–1320) and saved at quality 80 after an earlier save at 85–90,
// and a photo narrower than 1080 was even stretched UP to 1080. Now: at most 1440 wide, quality 90, never enlarged.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

// A pretend picture tool that remembers what was asked of it.
function setup(sizes) {
  const calls = { resized: [], saved: [] };
  const picture = (width, height, from) => ({
    width, height, from,
    saveAsync: async (options) => { calls.saved.push({ width, height, ...options }); return { uri: `file:///saved-${width}x${height}.jpg` }; },
  });
  const ImageManipulator = {
    manipulate: (source) => {
      const start = typeof source === 'string' ? picture(...sizes[source], source) : source;
      let wanted = null;
      const context = {
        resize: (size) => { wanted = size; calls.resized.push({ from: start.width, to: size.width }); return context; },
        renderAsync: async () => (wanted ? picture(wanted.width, Math.round((start.height * wanted.width) / start.width), start.from) : start),
      };
      return context;
    },
  };
  const lib = loadLibrary('media', {
    supabase: { auth: { onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }) } },
    mocks: { 'expo-image-manipulator': { ImageManipulator, SaveFormat: { JPEG: 'jpeg' } } },
  });
  return { lib, calls };
}

describe('getting a photo ready to upload', () => {
  it('a big photo (from the camera roll) is shrunk to 1440 wide and saved at quality 90', async () => {
    const { lib, calls } = setup({ 'file:///roll.heic': [4032, 3024] });
    expect(lib.PHOTO_WIDTH).toBe(1440);
    expect(lib.PHOTO_QUALITY).toBe(0.9);
    await lib.resizePhoto('file:///roll.heic', lib.PHOTO_WIDTH);
    expect(calls.resized).toEqual([{ from: 4032, to: 1440 }]);
    expect(calls.saved).toEqual([{ width: 1440, height: 1080, compress: 0.9, format: 'jpeg' }]);
  });

  it('a photo the size of the phone\'s screen keeps its own size – it is never stretched bigger', async () => {
    const { lib, calls } = setup({ 'file:///iphone-15.jpg': [1179, 2556], 'file:///small-phone.jpg': [750, 1334], 'file:///exact.jpg': [1440, 2560] });
    for (const uri of ['file:///iphone-15.jpg', 'file:///small-phone.jpg', 'file:///exact.jpg']) await lib.resizePhoto(uri, lib.PHOTO_WIDTH);
    expect(calls.resized).toEqual([]);
    expect(calls.saved.map((save) => [save.width, save.height, save.compress])).toEqual([[1179, 2556, 0.9], [750, 1334, 0.9], [1440, 2560, 0.9]]);
  });

  it('it is always saved as a fresh JPEG (so the camera\'s hidden details, like the place, are left out)', async () => {
    const { lib, calls } = setup({ 'file:///already-small.jpg': [800, 600] });
    const uri = await lib.resizePhoto('file:///already-small.jpg', lib.PHOTO_WIDTH);
    expect(uri).not.toBe('file:///already-small.jpg');
    expect(calls.saved.length).toBe(1);
    expect(calls.saved[0].format).toBe('jpeg');
  });

  it('a profile picture is still 512 at the most, and a video\'s still picture 1080', async () => {
    const { lib, calls } = setup({ 'file:///face.jpg': [3000, 3000] });
    await lib.resizePhoto('file:///face.jpg', 512);
    expect(calls.saved[0].width).toBe(512);
    expect(lib.POSTER_WIDTH).toBe(1080);
  });
});

describe('where the app uses it', () => {
  const read = (path) => readFileSync(path, 'utf8');
  it('every photo that is posted or sent goes out at up to 1440 wide – nothing is cut down to 1080 any more', () => {
    for (const path of ['src/app/(app)/editor.tsx', 'src/lib/outbox.ts', 'src/lib/preupload.ts', 'src/lib/checkIns.ts']) {
      const source = read(path);
      expect(source, path).toMatch(/resizePhoto\(.*PHOTO_WIDTH\)/);
      expect(source, path).not.toMatch(/resizePhoto\(.*, 1080\)/);
    }
    // A group Guess Who stays exactly 1080 × 1440 on purpose (every phone's file is the same size, so the size
    // gives nothing away about who posted it).
    expect(read('src/lib/groupGuess.ts')).toContain('export const GROUP_GUESS_WIDTH = 1080;');
  });
  it('the editor takes its finished picture at full quality, and the camera takes photos at 95', () => {
    const editor = read('src/app/(app)/editor.tsx');
    expect(editor).toContain("const FULL_QUALITY = { format: 'jpg', quality: 1, result: 'tmpfile' } as const;");
    expect(editor).not.toMatch(/quality: 0\.9, result: 'tmpfile'/);
    expect(read('src/components/home/CameraPage.tsx')).toContain('takePictureAsync({ quality: 0.95 })');
  });
});
