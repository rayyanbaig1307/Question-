import AsyncStorage from '@react-native-async-storage/async-storage';

import { cleanFilm, cleanTimer, DEFAULT_FILM, type FilmSettings, type TimerSeconds } from './filmCameras';

// ---------------------------------------------------------------------------
// 🎞️ The camera remembers your last film camera and controls on THIS phone (look, shape, exposure, colour, grain,
// date stamp, timer), so the camera opens the way you left it. Nothing goes to the server.
// The flash and the lens are NOT remembered: the camera always opens with the flash off and at the normal 1x lens
// (like flipping the camera does), so a forgotten setting never surprises you.
// Kept in memory too, so the home camera and a chat's camera share it straight away. Any problem with the phone's
// memory is ignored: the worst that happens is that the camera opens on Natural.
// A Peekaboo+ camera that was saved stays saved; the camera page itself switches it off if you don't have Peekaboo+.
// ---------------------------------------------------------------------------

export type SavedCamera = { film: FilmSettings; timer: TimerSeconds };

const KEY = 'peekaboo-film-camera';

let remembered: SavedCamera | null = null;
let loading: Promise<SavedCamera> | null = null;

function clean(value: unknown): SavedCamera {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  return { film: cleanFilm(raw.film), timer: cleanTimer(raw.timer) };
}

// What was saved (the defaults when nothing was).
export function loadCameraSettings(): Promise<SavedCamera> {
  if (remembered) return Promise.resolve(remembered);
  loading ??= (async () => {
    try {
      const saved = await AsyncStorage.getItem(KEY);
      remembered ??= clean(saved ? JSON.parse(saved) : null);
    } catch {
      remembered ??= { film: { ...DEFAULT_FILM }, timer: 0 };
    }
    return remembered;
  })();
  return loading;
}

// Saves the camera as it is now (quietly; a failed save is simply not remembered).
export function saveCameraSettings(next: SavedCamera): void {
  remembered = clean(next);
  AsyncStorage.setItem(KEY, JSON.stringify(remembered)).catch(() => {});
}
