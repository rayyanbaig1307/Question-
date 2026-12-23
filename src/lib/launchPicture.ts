import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import { isBuildBeforeGlimpse, nativeBuild } from '@/lib/appBuild';

// ---------------------------------------------------------------------------
// The wrong logo for a split second when the app opens (20 Dec 2026, the owner).
//
// An iPhone doesn't draw an app's start screen fresh each time: it keeps a picture of it in the app's own folder
// (Library/SplashBoard) and shows that picture while the app starts. After the update from the first Peekaboo
// download (build 15) to a Glimpse one (16–18) some iPhones kept the old picture, so one logo showed first and then
// faded into the other. The same happens the other way round when a Glimpse download updates to the Peekaboo one
// that came after it (the app is called Peekaboo again since 23 Dec 2026).
//
// So once per download, a little after start-up, we throw that saved picture away. The next time the app opens
// the iPhone draws the start screen again from the download it really has, and keeps that picture instead.
// Nothing of yours is in that folder; it is only the iPhone's own pictures of the app.
// ---------------------------------------------------------------------------

// Remembers, on this phone, for which download the picture was already cleared. (The file's name is from the
// Glimpse days; it stays, so phones that already cleared theirs don't do it twice.)
const MARK_FILE = 'glimpse-launch-picture.json';

// How long after the app opens it happens, so it never slows the start.
export const CLEAR_AFTER_MS = 3000;

// The folder where the iPhone keeps its pictures of the start screen: Library/SplashBoard, next to Documents.
// null if the app's folders don't look as expected (then nothing is touched).
export function launchPictureFolder(): Directory | null {
  const uri = String(Paths.document?.uri ?? '').replace(/\/+$/, '');
  if (!uri.startsWith('file://') || !uri.endsWith('/Documents')) return null;
  return new Directory(`${uri.slice(0, -'Documents'.length)}Library/SplashBoard`);
}

function readMark(): string | null {
  try {
    const file = new File(Paths.document, MARK_FILE);
    if (!file.exists) return null;
    const saved = JSON.parse(file.textSync());
    return saved && typeof saved.build === 'string' ? saved.build : null;
  } catch {
    return null;
  }
}

function writeMark(build: string) {
  try {
    const file = new File(Paths.document, MARK_FILE);
    if (!file.exists) file.create();
    file.write(JSON.stringify({ build }));
  } catch {
    // Not remembered: it is just tried again next time, which does no harm.
  }
}

// Throws away the iPhone's saved picture of the start screen, once per download. Returns true if it did.
// iPhone only, and only on build 16 and newer (build 15 and older never had another start screen before them, so
// a new picture would be the same). Never throws.
export function clearOldLaunchPicture(): boolean {
  try {
    if (Platform.OS !== 'ios') return false;
    const build = nativeBuild();
    // A phone that can't say which download it is: leave it alone. (In Expo Go the Documents folder is deeper
    // inside, so launchPictureFolder below says null and nothing is touched there either.)
    if (build == null || isBuildBeforeGlimpse(build)) return false;
    if (readMark() === build) return false;
    const folder = launchPictureFolder();
    if (!folder) return false;
    let cleared = false;
    try {
      if (folder.exists) {
        folder.delete();
        cleared = true;
      }
    } catch {
      // The iPhone said no: nothing else to do, and no reason to keep trying at every start.
    }
    writeMark(build);
    return cleared;
  } catch {
    return false;
  }
}

// Called once from the root layout (src/app/_layout.tsx).
export function clearOldLaunchPictureSoon(): () => void {
  const timer = setTimeout(() => {
    clearOldLaunchPicture();
  }, CLEAR_AFTER_MS);
  return () => clearTimeout(timer);
}
