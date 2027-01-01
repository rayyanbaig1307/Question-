import { requireOptionalNativeModule } from 'expo';
import { randomUUID } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { TurboModuleRegistry } from 'react-native';

import { forgetR2Pause, r2Links, r2Ready, r2Send, standInNote, type SmallCopy } from './r2';
import { supabase } from './supabase';
import type { MediaFields } from './types';
import { MAX_VIDEO_BYTES, TOO_BIG_VIDEO } from './videoLimits';

// 'mystery' is for Guess Who: those files go in a shared folder, so the file name doesn't give away who posted it.
type MediaFolder = 'posts' | 'stories' | 'snaps' | 'blurs' | 'mystery' | 'voice' | 'keeps' | 'group';

// What you're sending: a photo, or a video (with the text/stickers you added saved as a see-through picture).
export type Capture = { kind: 'photo'; uri: string } | { kind: 'video'; uri: string; overlayUri?: string | null };

// The still-picture maker is a native part of the app. Expo Go has it, but an app built before it was added
// doesn't – then videos simply go without a still picture.
const Thumbnails: typeof import('expo-video-thumbnails') | null = requireOptionalNativeModule('ExpoVideoThumbnails')
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('expo-video-thumbnails')
  : null;

// A still picture from the start of a video (shown in grids, previews and blurred drops).
export async function makePoster(videoUri: string): Promise<string | null> {
  if (!Thumbnails) return null;
  try {
    const { uri } = await Thumbnails.getThumbnailAsync(videoUri, { time: 0, quality: 0.8 });
    return resizePhoto(uri, POSTER_WIDTH);
  } catch {
    return null;
  }
}

// Where each file of a photo or video goes. The outbox (lib/outbox.ts) and the early upload (lib/preupload.ts)
// choose these names BEFORE uploading and write them down, so a try that is repeated (after a lost answer, or
// after the app was closed) uploads to the same names and never leaves a second copy.
export type CapturePaths = { media: string; poster: string | null; overlay: string | null };

export function planCapturePaths(userId: string, folder: UploadFolderName, capture: Capture): CapturePaths {
  if (capture.kind === 'photo') return { media: mediaPath(userId, folder, 'jpg'), poster: null, overlay: null };
  return {
    media: mediaPath(userId, folder, fileType('video', capture.uri)[0]),
    poster: mediaPath(userId, folder, 'jpg'),
    overlay: capture.overlayUri ? mediaPath(userId, folder, 'png') : null,
  };
}

type UploadFolderName = 'posts' | 'stories' | 'snaps' | 'mystery' | 'keeps' | 'group';

// Uploads a photo or video (plus a video's still picture and text/sticker layer) into one of your folders.
// Also returns the local still picture, for making a blurry drop preview.
// A video's still picture is made while the video uploads, then the video, the still picture and the text layer
// all upload at the same time (they used to go one after another).
// `paths`: file names chosen beforehand (see planCapturePaths). Then nothing is deleted if a file fails: the
// next try uploads to the same names, and "already exists" counts as done.
// `poster`: a video's still picture that's already being made (a drop's blurry preview is made from it at the same
// time as the video uploads, instead of after).
export async function uploadCapture(
  userId: string,
  folder: UploadFolderName,
  capture: Capture,
  options: { paths?: CapturePaths; poster?: Promise<string | null> } = {},
): Promise<{ fields: MediaFields; stillUri: string | null }> {
  const chosen = options.paths;
  if (capture.kind === 'photo') {
    const media_path = await uploadMedia(userId, folder, capture.uri, 'jpg', { path: chosen?.media });
    return { fields: { media_path, media_type: 'photo', poster_path: null, overlay_path: null }, stillUri: capture.uri };
  }
  const posterMade = options.poster ?? makePoster(capture.uri);
  const uploaded: string[] = [];
  const save = async (uri: string, type: 'jpg' | 'png' | 'video', path: string | null | undefined) => {
    const saved = await uploadMedia(userId, folder, uri, type, { path: path ?? undefined });
    uploaded.push(saved);
    return saved;
  };
  const [video, poster, overlay] = await Promise.allSettled([
    save(capture.uri, 'video', chosen?.media),
    posterMade.then((posterUri) => (posterUri ? save(posterUri, 'jpg', chosen?.poster) : null)),
    capture.overlayUri ? save(capture.overlayUri, 'png', chosen?.overlay) : Promise.resolve(null),
  ]);
  const failed = [video, poster, overlay].find((result) => result.status === 'rejected');
  if (failed && failed.status === 'rejected') {
    // A video has several files. If one fails, undo the files already saved – unless their names were chosen
    // beforehand: then the next try reuses them.
    if (!chosen) {
      await deleteMedia(uploaded).catch((cleanupError) => console.warn('Could not remove an unfinished upload', cleanupError));
    }
    throw failed.reason;
  }
  const value = <T,>(result: PromiseSettledResult<T>) => (result.status === 'fulfilled' ? result.value : null);
  return {
    fields: { media_path: value(video) as string, media_type: 'video', poster_path: value(poster), overlay_path: value(overlay) },
    stillUri: await posterMade,
  };
}

// All the files that belong to one photo or video (to delete them together).
export function mediaFiles(item: Partial<MediaFields> & { blur_path?: string | null }): string[] {
  return [item.media_path, item.poster_path, item.overlay_path, item.blur_path].filter((path): path is string => !!path);
}

// A tiny (24 px wide) copy of a photo, shown heavily blurred until a drop is unlocked.
export async function makeBlurPreview(uri: string): Promise<string> {
  const rendered = await ImageManipulator.manipulate(uri).resize({ width: 24 }).renderAsync();
  const saved = await rendered.saveAsync({ compress: 0.5, format: SaveFormat.JPEG });
  return saved.uri;
}

// How wide a photo is saved at the most. Phone screens are 1170–1320 pixels wide these days; photos used to be
// shrunk to 1080 and saved at quality 80, so they were stretched to fill the screen and looked soft (the owner,
// 6 Dec 2026: "the resolution's not coming out good"). 1440 is wider than every phone screen.
export const PHOTO_WIDTH = 1440;
// The still picture of a video (shown before it plays, and in grids).
export const POSTER_WIDTH = 1080;
// How good the saved JPEG is (0–1). 0.9 keeps fine detail; the file is about twice the size it was at 0.8.
export const PHOTO_QUALITY = 0.9;

// The small copy of a photo, for grids (three across the screen) and other little previews. It is only made for
// files that go to Cloudflare R2 (lib/r2.ts) and sits next to the photo there. 400 wide covers a grid square on
// every phone; WebP keeps it at about 15–30 KB (a plain JPEG where a phone can't make WebP).
// The photo itself is NOT made smaller here: it stays at PHOTO_WIDTH and PHOTO_QUALITY (the owner's choice, above).
export const SMALL_WIDTH = 400;
export const SMALL_QUALITY = 0.7;

// WebP instead of JPEG for the photo itself (about a third smaller for the same look) – SWITCHED OFF for now.
// Why off: the owner found photos too soft once already (6 Dec 2026, above), a second squeeze of an already
// squeezed photo is exactly that risk, and since R2 doesn't charge for sending files out it saves no money – only
// some room on R2 and a little loading time. To try it: set this to true and check on the `testing` channel that
// a post still looks sharp AND that saving a friend's photo to the camera roll still works (the file name still
// ends in .jpg while the inside is WebP). Only photos that go to R2 are changed; Guess Who photos never are.
export const WEBP_PHOTOS: boolean = false;
export const WEBP_QUALITY = 0.8;

async function asWebp(uri: string): Promise<ArrayBuffer | null> {
  try {
    if (typeof ImageManipulator?.manipulate !== 'function' || !SaveFormat?.WEBP) return null;
    const rendered = await ImageManipulator.manipulate(uri).renderAsync();
    const saved = await rendered.saveAsync({ compress: WEBP_QUALITY, format: SaveFormat.WEBP });
    const bytes = await readBytes(saved.uri);
    return bytes.byteLength > 0 ? bytes : null;
  } catch {
    return null;
  }
}

export async function makeSmallCopy(uri: string): Promise<SmallCopy | null> {
  try {
    if (typeof ImageManipulator?.manipulate !== 'function' || !SaveFormat) return null;
    const original = await ImageManipulator.manipulate(uri).renderAsync();
    const rendered =
      original.width > SMALL_WIDTH ? await ImageManipulator.manipulate(original).resize({ width: SMALL_WIDTH }).renderAsync() : original;
    const webp = !!SaveFormat.WEBP;
    const saved = await rendered.saveAsync({ compress: SMALL_QUALITY, format: webp ? SaveFormat.WEBP : SaveFormat.JPEG });
    const bytes = await readBytes(saved.uri);
    return bytes.byteLength > 0 ? { bytes, contentType: webp ? 'image/webp' : 'image/jpeg' } : null;
  } catch {
    // No small copy: grids simply show the photo itself.
    return null;
  }
}

// Gets a photo ready to upload: a fresh JPEG, at most `maxWidth` wide. A photo that is wider is shrunk (so uploads
// stay quick); one that is already narrower keeps its own size – it is NEVER made bigger (stretching a small picture
// only blurs it and makes the file larger). Saving it fresh also leaves the camera's hidden details (like where it
// was taken) out of the file.
export async function resizePhoto(uri: string, maxWidth: number): Promise<string> {
  const original = await ImageManipulator.manipulate(uri).renderAsync();
  const rendered =
    original.width > maxWidth ? await ImageManipulator.manipulate(original).resize({ width: maxWidth }).renderAsync() : original;
  const saved = await rendered.saveAsync({ compress: PHOTO_QUALITY, format: SaveFormat.JPEG });
  return saved.uri;
}

// Cuts the middle of a photo to the shape width × height and saves it at exactly that size, as a fresh JPEG.
// Used for Guess Who in a group chat. What this promises:
// - Always: the file is a JPEG of exactly width × height, so its size and shape say nothing about the phone.
// - On app downloads that have Skia (a native part of the app): the JPEG is then saved again by Skia, at quality 80,
//   with no extra details in the file (no camera info, no colour profile). Skia is the same code on iPhone and
//   Android, so the same picture gives the same kind of file on both.
// - Without Skia (Expo Go, or an app built before it was added), or if Skia fails: the phone's own JPEG maker
//   saves it. That's our best effort: an iPhone file and an Android file can still look a bit different inside.
export async function fixedSizePhoto(uri: string, width: number, height: number): Promise<string> {
  const original = await ImageManipulator.manipulate(uri).renderAsync();
  const shape = width / height;
  // The biggest box with the right shape that fits inside the photo, right in the middle.
  const cropWidth = Math.min(original.width, Math.round(original.height * shape));
  const cropHeight = Math.min(original.height, Math.round(cropWidth / shape));
  const rendered = await ImageManipulator.manipulate(original)
    .crop({
      originX: Math.floor((original.width - cropWidth) / 2),
      originY: Math.floor((original.height - cropHeight) / 2),
      width: cropWidth,
      height: cropHeight,
    })
    .resize({ width, height })
    .renderAsync();
  const saved = await rendered.saveAsync({ compress: 0.8, format: SaveFormat.JPEG });
  return (await sameJpegOnEveryPhone(saved.uri, width, height)) ?? saved.uri;
}

// Skia, only if this app download has it. Asking first, because the library crashes if it's loaded without its
// native part (the same check as components/globe/GlobeViewSafe.tsx).
export function loadSkia(): typeof import('@shopify/react-native-skia') | null {
  try {
    if (!TurboModuleRegistry.get('RNSkiaModule')) return null;
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('@shopify/react-native-skia') as typeof import('@shopify/react-native-skia');
  } catch {
    return null;
  }
}

// Saves the photo again with Skia: drawn onto a plain width × height picture (no colour profile) and saved as a
// JPEG at quality 80 into a new file. Returns null when Skia isn't there or something goes wrong (then the caller
// keeps the file it has).
async function sameJpegOnEveryPhone(uri: string, width: number, height: number): Promise<string | null> {
  const skia = loadSkia();
  if (!skia) return null;
  try {
    const { ImageFormat, Skia } = skia;
    // Read the bytes ourselves: on Android, Skia's own file reader can wait forever if it can't read the file.
    const photo = Skia.Image.MakeImageFromEncoded(Skia.Data.fromBytes(new Uint8Array(await readBytes(uri))));
    // A picture in the phone's memory (not the graphics chip), so every phone draws it the same way.
    const surface = Skia.Surface.Make(width, height);
    if (!photo || !surface) return null;
    surface
      .getCanvas()
      .drawImageRect(photo, Skia.XYWHRect(0, 0, photo.width(), photo.height()), Skia.XYWHRect(0, 0, width, height), Skia.Paint());
    surface.flush();
    const bytes = surface.makeImageSnapshot().encodeToBytes(ImageFormat.JPEG, 80);
    if (!bytes || bytes.length === 0) return null;
    const file = new File(Paths.cache, `same-jpeg-${randomUUID()}.jpg`);
    await file.write(bytes);
    return file.uri;
  } catch (error) {
    console.warn('Could not save the photo with Skia, so the phone saved it instead', error);
    return null;
  }
}

async function readBytes(uri: string): Promise<ArrayBuffer> {
  return new File(uri).arrayBuffer();
}

// The file ending and kind of a file.
function fileType(type: 'jpg' | 'png' | 'video' | 'audio', localUri: string): [string, string] {
  if (type === 'png') return ['png', 'image/png'];
  if (type === 'audio') return ['m4a', 'audio/mp4'];
  if (type === 'video') return /\.mov$/i.test(localUri) ? ['mov', 'video/quicktime'] : ['mp4', 'video/mp4'];
  return ['jpg', 'image/jpeg'];
}

// A brand-new file name in one of your folders. Guess Who files go in the shared folder, with no user id in the name.
export function mediaPath(userId: string, folder: MediaFolder, extension: string): string {
  return folder === 'mystery' ? `mystery/${randomUUID()}.${extension}` : `${userId}/${folder}/${randomUUID()}.${extension}`;
}

// A voice note's file name, chosen before it's uploaded (see planCapturePaths for why).
export function planVoicePath(userId: string): string {
  return mediaPath(userId, 'voice', 'm4a');
}

// Uploads a photo (JPEG), see-through picture (PNG), video or voice recording to the private "media" bucket.
// Returns where it was saved. `path`: a file name chosen beforehand (then "already exists" means an earlier try of
// ours already saved it, so it counts as done).
export async function uploadMedia(
  userId: string,
  folder: MediaFolder,
  localUri: string,
  type: 'jpg' | 'png' | 'video' | 'audio' = 'jpg',
  options: { path?: string } = {},
): Promise<string> {
  const [extension, contentType] = fileType(type, localUri);
  const path = options.path ?? mediaPath(userId, folder, extension);
  const bytes = await readBytes(localUri);
  // The store takes files up to 30 MB. Say so kindly before uploading, instead of failing halfway.
  if (type === 'video' && bytes.byteLength > MAX_VIDEO_BYTES) throw new Error(TOO_BIG_VIDEO);
  if (await sentToR2(folder, path, localUri, bytes, type, contentType)) return path;
  await uploadWithRetries('media', path, bytes, contentType, !!options.path);
  return path;
}

// ☁️ Cloudflare R2 (lib/r2.ts, docs/R2.md): the real file goes to R2, and the Supabase "media" store gets a file
// under the SAME name – so every rule about who uploaded it and who may see it works exactly as before.
// What Supabase gets: the whole file again while the owner's "keep a copy" switch is on; otherwise a photo's
// small copy (an app from before R2 then still shows the picture, only less sharp), or a few bytes for a video,
// voice note or see-through layer.
// Answers false when the file is NOT on R2 (R2 is off, or something went wrong): then it is uploaded the old way.
// Left alone on purpose: the tiny blurry drop previews ('blurs', about 1 KB), and Guess Who files get no small
// copy (their bytes must not differ from phone to phone – see fixedSizePhoto).
async function sentToR2(
  folder: MediaFolder,
  path: string,
  localUri: string,
  bytes: ArrayBuffer,
  type: 'jpg' | 'png' | 'video' | 'audio',
  contentType: string,
): Promise<boolean> {
  if (folder === 'blurs' || !r2Ready()) return false;
  const small = type === 'jpg' && folder !== 'mystery' ? await makeSmallCopy(localUri) : null;
  if (WEBP_PHOTOS && type === 'jpg' && folder !== 'mystery') {
    const webp = await asWebp(localUri);
    // Only when it really is smaller.
    if (webp && webp.byteLength < bytes.byteLength) {
      bytes = webp;
      contentType = 'image/webp';
    }
  }
  const sent = await r2Send(path, bytes, contentType, small);
  if (!sent) return false;
  if (sent.state === 'done') return true;
  // "Already exists" counts as done here even on the first try: R2 only says "go" for a name that has no file
  // in Supabase yet, so a file that is there now is from this same upload.
  if (sent.keepCopy || (type === 'jpg' && !small)) await uploadWithRetries('media', path, bytes, contentType, true);
  else if (type === 'jpg' && small) await uploadWithRetries('media', path, small.bytes, small.contentType, true);
  else await uploadWithRetries('media', path, standInNote(), contentType, true);
  return true;
}

// 🔊 Uploads a sound file you picked (lib/sounds.ts) to the private "sounds" store, under the name given.
export async function uploadSoundFile(path: string, localUri: string, contentType: string): Promise<void> {
  await uploadWithRetries('sounds', path, await readBytes(localUri), contentType);
}

// 📓 Uploads a photo for your journal (lib/journal.ts) to the private "journal" store. Gives back where it was saved.
export async function uploadJournalPhoto(userId: string, localUri: string): Promise<string> {
  const path = `${userId}/${randomUUID()}.jpg`;
  await uploadWithRetries('journal', path, await readBytes(localUri), 'image/jpeg');
  return path;
}

// Is this video over the store's 30 MB? Checked on the phone before sending, so it's said at once (not after the
// screen has closed). If the size can't be read, it isn't stopped here (the upload checks again).
export function videoTooBig(uri: string): boolean {
  try {
    const size = new File(uri).size;
    return typeof size === 'number' && size > MAX_VIDEO_BYTES;
  } catch {
    return false;
  }
}

// Uploads a profile picture to the public "avatars" bucket. `path`: a name chosen beforehand (see uploadMedia).
export async function uploadAvatar(userId: string, localUri: string, options: { path?: string } = {}): Promise<string> {
  const path = options.path ?? `${userId}/${randomUUID()}.jpg`;
  await uploadWithRetries('avatars', path, await readBytes(localUri), 'image/jpeg', !!options.path);
  return path;
}

// ---------------------------------------------------------------------------
// Uploads try again by themselves after a hiccup.
// Now and then an upload fails for a moment for no reason on your side: the signal drops, or the storage
// server's front door answers "server error" (a 5xx, like the 520 the owner saw on a second photo in a row).
// Then it waits a moment and tries again, up to 2 more times. A clear "no" from the store (400–499: not allowed,
// too big, …) is never tried again – it would only say no again.
// Only the file upload is tried here. Saving the message, post or story afterwards is the outbox's job
// (lib/outbox.ts): it gives each row its id before the first try, so a row is never saved twice either.
// ---------------------------------------------------------------------------
export const UPLOAD_RETRY_WAITS_MS = [700, 1800];

async function uploadWithRetries(
  bucket: 'media' | 'avatars' | 'sounds' | 'journal',
  path: string,
  bytes: ArrayBuffer,
  contentType: string,
  // The name was chosen beforehand and written down (the outbox and early uploads do that).
  chosenName = false,
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    const { error } = await supabase.storage.from(bucket).upload(path, bytes, { contentType });
    if (!error) return;
    // Trying again after a hiccup, the store says the file is already there: the hiccup came AFTER the earlier
    // try had saved it. The file name is brand new and only this upload uses it, so the file is ours and done.
    // A name chosen beforehand counts even on the first try here: an earlier try (maybe before the app was
    // closed) used the same name.
    if ((attempt > 0 || chosenName) && alreadyThere(error)) return;
    // An upload that ran out of its time limit (lib/timedFetch.ts) is not tried again straight away: the limit
    // already allowed for a slow signal, so another go now would most likely run out too (and use more data).
    // The outbox (lib/outbox.ts) tries again a little later instead.
    if (attempt >= UPLOAD_RETRY_WAITS_MS.length || !worthTryingAgain(error) || ranOutOfTime(error)) throw error;
    await new Promise((resolve) => setTimeout(resolve, UPLOAD_RETRY_WAITS_MS[attempt]));
  }
}

type StoreError = { name?: unknown; status?: unknown; statusCode?: unknown; message?: unknown };

// The request was given up after its time limit (the storage library wraps that "AbortError").
function ranOutOfTime(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const original = (error as { originalError?: { name?: unknown } }).originalError;
  return original?.name === 'AbortError' || /aborted/i.test(String((error as StoreError).message ?? ''));
}

// The HTTP number the store answered with (0 when no answer came back at all).
function answerNumber(error: StoreError): number {
  const status = Number(error.status);
  return Number.isFinite(status) ? status : 0;
}

// A hiccup worth another try: no answer at all (no signal, the connection dropped), or a "server error" (500 and
// up, like 502, 503, 504 or 520). Never a 400–499 answer (the store clearly said no).
export function worthTryingAgain(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const failure = error as StoreError;
  const status = answerNumber(failure);
  if (status >= 500) return true;
  if (status >= 400) return false;
  // No answer from the store: the storage library calls that a "StorageUnknownError" (the request itself failed).
  return failure.name === 'StorageUnknownError';
}

// "The resource already exists" (409, sometimes sent inside a 400 answer).
function alreadyThere(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const failure = error as StoreError;
  return answerNumber(failure) === 409 || String(failure.statusCode ?? '') === '409' || /already exists/i.test(String(failure.message ?? ''));
}

export async function deleteMedia(paths: string[]): Promise<void> {
  if (paths.length === 0) return;
  const { error } = await supabase.storage.from('media').remove(paths);
  if (error) throw error;
  paths.forEach((path) => cache.delete(path));
}

export async function deleteAvatar(path: string): Promise<void> {
  const { error } = await supabase.storage.from('avatars').remove([path]);
  if (error) throw error;
}

export function avatarUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  return supabase.storage.from('avatars').getPublicUrl(path).data.publicUrl;
}

// ---------------------------------------------------------------------------
// Private photos are opened with short-lived links ("signed URLs").
// We remember links for a while so we don't ask for the same one twice.
// Since Cloudflare R2 ☁️ (lib/r2.ts): the links come from our own server function, which asks the database the
// same question Supabase Storage asks ("may this login see this file?") and then links to R2 – with a second
// link to a photo's small copy, for grids. When R2 is off the links come from Supabase Storage as before.
// ---------------------------------------------------------------------------
const LINK_LIFETIME_SECONDS = 60 * 60;
const cache = new Map<string, { url: string; small?: string; expiresAt: number }>();
const cacheListeners = new Set<() => void>();
let cacheOwner: string | null = null;
let cacheVersion = 0;

// A signed link carries permission with it. Never reuse one from a previous person's login.
supabase.auth.onAuthStateChange((_event, session) => {
  const owner = session?.user.id ?? null;
  if (owner === cacheOwner) return;
  cacheOwner = owner;
  cacheVersion += 1;
  cache.clear();
  forgetR2Pause();
  cacheListeners.forEach((listener) => listener());
});

function cached(path: string): { url: string; small?: string } | null {
  const hit = cache.get(path);
  // Treat links as stale 5 minutes early so they never expire mid-scroll.
  if (hit && hit.expiresAt - 5 * 60 * 1000 > Date.now()) return hit;
  return null;
}

// `small`: give the link to a photo's small copy where there is one (grids and little previews). A file without
// a small copy (a video, an older photo) gets its normal link.
export type LinkOptions = { small?: boolean };

export async function getMediaUrls(paths: string[], options: LinkOptions = {}): Promise<Record<string, string>> {
  const version = cacheVersion;
  const result: Record<string, string> = {};
  const pick = (hit: { url: string; small?: string }) => (options.small && hit.small ? hit.small : hit.url);
  const missing: string[] = [];
  for (const path of new Set(paths)) {
    const hit = cached(path);
    if (hit) result[path] = pick(hit);
    else missing.push(path);
  }
  if (missing.length > 0) {
    const expiresAt = Date.now() + LINK_LIFETIME_SECONDS * 1000;
    // (Not even a moment's wait when R2 isn't in use: the Supabase request starts at once, as it always did.)
    const fromR2 = r2Ready() ? await r2Links(missing) : null;
    // The request may have started for the person who just logged out.
    if (version !== cacheVersion) return {};
    if (fromR2) {
      for (const path of missing) {
        const url = fromR2.urls[path];
        if (!url) continue;
        const hit = { url, small: fromR2.small[path], expiresAt };
        cache.set(path, hit);
        result[path] = pick(hit);
      }
      return result;
    }
    const { data, error } = await supabase.storage.from('media').createSignedUrls(missing, LINK_LIFETIME_SECONDS);
    // The request may have started for the person who just logged out.
    if (version !== cacheVersion) return {};
    if (error) throw error;
    for (const item of data ?? []) {
      if (item.path && item.signedUrl) {
        cache.set(item.path, { url: item.signedUrl, expiresAt });
        result[item.path] = item.signedUrl;
      }
    }
  }
  return result;
}

// React helper: gives you { [path]: url } for a list of photo paths.
// `options.small`: links to the small copies where there are any (see getMediaUrls).
export function useMediaUrls(paths: string[], options: LinkOptions = {}): Record<string, string> {
  const key = paths.join('|');
  const small = !!options.small;
  const [loaded, setLoaded] = useState<{ version: number; urls: Record<string, string> } | null>(null);
  const version = useSyncExternalStore(
    (listener) => { cacheListeners.add(listener); return () => { cacheListeners.delete(listener); }; },
    () => cacheVersion,
  );

  useEffect(() => {
    const list = key ? key.split('|') : [];
    if (list.length === 0) return;
    let cancelled = false;
    getMediaUrls(list, { small })
      .then((found) => {
        if (cancelled) return;
        // Keep the links we already have for photos still in the list, so photos on screen don't
        // blink out (and videos don't restart) each time a new photo arrives. Links from an older
        // login are never kept: a login change bumps the version.
        setLoaded((prev) => {
          const urls: Record<string, string> = {};
          if (prev && prev.version === version) {
            for (const path of list) if (prev.urls[path]) urls[path] = prev.urls[path];
          }
          return { version, urls: { ...urls, ...found } };
        });
      })
      .catch((error) => console.warn('Could not load photos', error));
    return () => {
      cancelled = true;
    };
  }, [key, version, small]);

  // While a changed list is still loading, keep showing the links we already have (same login only).
  return loaded && loaded.version === version ? loaded.urls : {};
}

export function useMediaUrl(path: string | null | undefined, options: LinkOptions = {}): string | null {
  const urls = useMediaUrls(path ? [path] : [], options);
  return path ? (urls[path] ?? null) : null;
}
