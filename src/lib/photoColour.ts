import { randomUUID } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';

import { changesPhoto, type FilmLayer } from '@/lib/filmCameras';
import { loadSkia, PHOTO_WIDTH } from '@/lib/media';

// 🎨 Taking the colour out of a photo (black and white, faded, extra colourful, all one tint).
// Phones can't do this by laying a coloured sheet over the photo: an iPhone paints the sheet as it is, so Mono was a
// grey wall and Toffee a brown one (the owner, 25 Dec 2026). So these layers (`changesPhoto` in lib/filmCameras.ts)
// are mixed into the photo itself here, with Skia, and the editor shows and sends that copy. All the other layers
// are still laid on top. In a web browser the sheets do work, so nothing here runs there.

// A fresh copy of the photo with the layers mixed in. Null when it can't be made (no Skia in this app download, or
// something went wrong): then the photo is shown as it is – in colour, but never hidden.
export async function mixIntoPhoto(uri: string, layers: FilmLayer[]): Promise<string | null> {
  const skia = loadSkia();
  if (!skia) return null;
  try {
    const { BlendMode, ImageFormat, Skia } = skia;
    const modes = { hue: BlendMode.Hue, saturation: BlendMode.Saturation, color: BlendMode.Color, luminosity: BlendMode.Luminosity };
    // The phone reads the photo first: that turns it the right way up, and makes it no bigger than what is sent.
    const original = await ImageManipulator.manipulate(uri).renderAsync();
    const upright =
      original.width > PHOTO_WIDTH ? await ImageManipulator.manipulate(original).resize({ width: PHOTO_WIDTH }).renderAsync() : original;
    const plain = await upright.saveAsync({ compress: 0.95, format: SaveFormat.JPEG });
    const photo = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(new Uint8Array(await new File(plain.uri).arrayBuffer())));
    if (!photo) return null;
    const surface = Skia.Surface.Make(photo.width(), photo.height());
    if (!surface) return null;
    const canvas = surface.getCanvas();
    canvas.drawImage(photo, 0, 0);
    for (const layer of layers) {
      const mode = modes[layer.blend as keyof typeof modes];
      if (mode === undefined) continue;
      const paint = Skia.Paint();
      paint.setColor(Skia.Color(layer.color));
      paint.setAlphaf(layer.opacity);
      paint.setBlendMode(mode);
      canvas.drawPaint(paint);
    }
    surface.flush();
    const bytes = surface.makeImageSnapshot().encodeToBytes(ImageFormat.JPEG, 95);
    if (!bytes || bytes.length === 0) return null;
    const file = new File(Paths.cache, `colour-${randomUUID()}.jpg`);
    await file.write(bytes);
    return file.uri;
  } catch (error) {
    console.warn('Could not change the colours of the photo', error);
    return null;
  }
}

// The layers that must be mixed into the photo, as text ('' when there are none, and always in a web browser).
export function colourRecipe(layers: { color: string; blend: string; opacity: number }[]): string {
  if (Platform.OS === 'web') return '';
  const wanted = layers.filter((layer) => changesPhoto(layer.blend) && layer.opacity > 0);
  return wanted.length > 0 ? JSON.stringify(wanted) : '';
}

// How long sending waits for the changed photo to be on screen, at the most.
const SHOW_WAIT_MS = 4000;

// The photo to show in the editor: the changed copy as soon as it's ready, the photo itself until then (and when
// there is nothing to change). `onShown`: give it to the picture's onLoad. `settled()`: wait for it before taking the
// picture that is sent, so a quick tap on Send never sends the photo without its look.
// `recipe` says what to change (see `colourRecipe`; '' = nothing).
export function useColouredPhoto(uri: string, recipe: string): { uri: string; onShown: () => void; settled: () => Promise<void> } {
  const key = recipe ? `${uri}|${recipe}` : '';
  // Every copy made so far, so swiping back to a filter shows it at once.
  const [copies, setCopies] = useState<Record<string, string>>({});
  const started = useRef(new Set<string>());
  const files = useRef<string[]>([]);
  const gone = useRef(false);

  useEffect(() => {
    if (!key || started.current.has(key)) return;
    started.current.add(key);
    mixIntoPhoto(uri, JSON.parse(recipe) as FilmLayer[]).then((made) => {
      if (gone.current) {
        if (made) remove(made);
        return;
      }
      if (made) files.current.push(made);
      setCopies((current) => ({ ...current, [key]: made ?? uri }));
    });
  }, [key, recipe, uri]);

  useEffect(() => {
    gone.current = false;
    const mine = files;
    return () => {
      gone.current = true;
      for (const file of mine.current) remove(file);
      mine.current = [];
    };
  }, []);

  const ready = !key || copies[key] !== undefined;
  const shown = (key ? copies[key] : undefined) ?? uri;
  // What sending checks: is the right picture made, and is it the one on screen?
  const now = useRef({ ready, shown, loaded: uri });
  useEffect(() => {
    now.current.ready = ready;
    now.current.shown = shown;
  }, [ready, shown]);
  const onShown = useCallback(() => {
    now.current.loaded = shown;
  }, [shown]);
  const settled = useCallback(async () => {
    const until = Date.now() + SHOW_WAIT_MS;
    // The plain photo never holds sending up.
    const done = () => now.current.ready && (now.current.shown === uri || now.current.loaded === now.current.shown);
    while (!done() && Date.now() < until) await new Promise((resolve) => setTimeout(resolve, 40));
  }, [uri]);
  return useMemo(() => ({ uri: shown, onShown, settled }), [shown, onShown, settled]);
}

function remove(uri: string) {
  try {
    new File(uri).delete();
  } catch {
    // Only a temporary copy: the phone clears it by itself later.
  }
}
