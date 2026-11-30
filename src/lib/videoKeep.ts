import { Directory, File, Paths } from 'expo-file-system';

// ---------------------------------------------------------------------------
// Videos you've watched are kept on the phone, so watching one again doesn't download it again.
//
// Why: the photo and video store counts every download, and the free plan only allows so much a month. Before
// this, a video was fetched from the store every single time it came on screen (two big videos in the feed used
// up a month's allowance in a day).
//
// - A video is kept by its place in the store (its path), not by its link: the link changes every hour.
// - Kept videos live in the phone's own "cache" folder: the phone may clear it when it needs room, and nothing
//   else on the phone can open it. They are tidied here too, so they never take more than MOST_BYTES.
// - Never used for view-once things (peeks and snaps): those must not stay on the phone.
// - If anything here fails, the video simply plays from the store as before.
// ---------------------------------------------------------------------------

// Kept videos may take this much room; when they take more, the oldest go until they're under TIDY_TO_BYTES.
export const MOST_BYTES = 300 * 1024 * 1024;
export const TIDY_TO_BYTES = 200 * 1024 * 1024;

const FOLDER = 'kept-videos';
// A download that isn't finished yet has this at the end of its name (a half file is never played).
const PART = '.part';

function folder(): Directory {
  return new Directory(Paths.cache, FOLDER);
}

// A file name made from the video's path in the store ("abc/posts/123.mov" → "abc_posts_123.mov").
export function keptName(path: string): string {
  return path.replace(/[^a-zA-Z0-9.]+/g, '_').slice(-160);
}

// The kept copy of this video, if the phone has one (a link the player can open). Nothing if not.
export function keptVideo(path: string | null | undefined): string | null {
  if (!path) return null;
  try {
    const file = new File(folder(), keptName(path));
    return file.exists && (file.size ?? 0) > 0 ? file.uri : null;
  } catch {
    return null;
  }
}

// Downloads that are running now, by path (so the same video is never fetched twice at once).
const keeping = new Map<string, Promise<string | null>>();

// Keeps a copy of this video on the phone (one download). Gives the kept copy's link, or nothing if it didn't work.
export function keepVideo(path: string, url: string): Promise<string | null> {
  const already = keptVideo(path);
  if (already) return Promise.resolve(already);
  const running = keeping.get(path);
  if (running) return running;
  const job = (async () => {
    const name = keptName(path);
    try {
      const dir = folder();
      if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
      const part = new File(dir, name + PART);
      if (part.exists) part.delete();
      await File.downloadFileAsync(url, part);
      const done = new File(dir, name);
      if (done.exists) done.delete();
      part.move(done);
      tidyKeptVideos();
      return keptVideo(path);
    } catch {
      try {
        const part = new File(folder(), name + PART);
        if (part.exists) part.delete();
      } catch {
        // Nothing to clear up.
      }
      return null;
    } finally {
      keeping.delete(path);
    }
  })();
  keeping.set(path, job);
  return job;
}

// Which kept files to delete so they fit in `most` again: the oldest first, until under `tidyTo`.
// (Its own function so the tests can check the rule without a phone.)
export function overTheLimit<T extends { size: number; changed: number }>(files: T[], most = MOST_BYTES, tidyTo = TIDY_TO_BYTES): T[] {
  let total = files.reduce((sum, file) => sum + file.size, 0);
  if (total <= most) return [];
  const going: T[] = [];
  for (const file of [...files].sort((a, b) => a.changed - b.changed)) {
    if (total <= tidyTo) break;
    going.push(file);
    total -= file.size;
  }
  return going;
}

// Deletes the oldest kept videos when together they take too much room (and half-finished downloads left behind).
export function tidyKeptVideos(): void {
  try {
    const dir = folder();
    if (!dir.exists) return;
    const files: { file: File; size: number; changed: number }[] = [];
    for (const item of dir.list()) {
      if (!(item instanceof File)) continue;
      if (item.name.endsWith(PART)) {
        // A download that stopped half-way (the app was closed): gone, unless it's running right now.
        if (keeping.size === 0) item.delete();
        continue;
      }
      files.push({ file: item, size: item.size ?? 0, changed: item.modificationTime ?? 0 });
    }
    for (const old of overTheLimit(files)) old.file.delete();
  } catch {
    // Tidying is never worth a crash: the phone clears this folder itself when it needs room.
  }
}
