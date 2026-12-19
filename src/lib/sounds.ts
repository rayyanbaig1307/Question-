import { requireOptionalNativeModule } from 'expo';
import { randomUUID } from 'expo-crypto';

import { serverFailure } from './errors';
import { uploadSoundFile } from './media';
import { supabase } from './supabase';

// ---------------------------------------------------------------------------
// Your own sound 🔊 (the owner, 15 Dec 2026: "add an option for users to upload their own sound" – by picking a
// file). Music from Apple is switched off (lib/songs.ts); this is the music-free way: pick a sound file from your
// phone and put it on your profile or on a post. It only plays when someone taps play – never by itself.
//
// The file goes to the private "sounds" store on the server (supabase/migrations/20270211000000_own_sounds.sql),
// in your own folder. The server decides who may hear it: whoever may see the post, or your profile's details.
//
// The file picker is a native part: app builds from before it was added don't have it. Then SOUND_PICKER_AVAILABLE
// is false and the "Add a sound" buttons are hidden – sounds other people added still play.
// ---------------------------------------------------------------------------

type Picker = typeof import('expo-document-picker');
const DocumentPicker: Picker | null = requireOptionalNativeModule('ExpoDocumentPicker')
  ? // eslint-disable-next-line @typescript-eslint/no-require-imports
    require('expo-document-picker')
  : null;

export const SOUND_PICKER_AVAILABLE = !!DocumentPicker;

// The biggest file the store takes (5 MB – the server checks it too).
export const MAX_SOUND_BYTES = 5 * 1024 * 1024;
// A sound stops by itself after this long, however long the file is.
export const MAX_SOUND_SECONDS = 30;

// The kinds of sound file that work on both iPhone and Android: [file ending, kind].
const KINDS: Record<string, [string, string]> = {
  mp3: ['mp3', 'audio/mpeg'],
  m4a: ['m4a', 'audio/mp4'],
  aac: ['aac', 'audio/aac'],
  wav: ['wav', 'audio/wav'],
};
const BY_TYPE: Record<string, string> = {
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/m4a': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/wave': 'wav',
};

export const TOO_BIG_SOUND = 'That sound is too big. Pick one under 5 MB.';
export const NOT_A_SOUND = "That file doesn't work here. Pick an MP3, M4A, AAC or WAV sound.";

export type PickedSound = { uri: string; name: string; size: number | null; mimeType: string | null };

// Which kind of sound file is this? By its ending first, then by what the phone says it is. Null: not one we take.
export function soundKind(file: Pick<PickedSound, 'name' | 'mimeType'>): [string, string] | null {
  const ending = /\.([a-z0-9]+)$/i.exec(file.name ?? '')?.[1]?.toLowerCase();
  if (ending && KINDS[ending]) return KINDS[ending];
  const byType = file.mimeType ? BY_TYPE[file.mimeType.toLowerCase()] : undefined;
  return byType ? KINDS[byType] : null;
}

// What's wrong with this file, in words for the person – or null when it's fine.
export function soundProblem(file: PickedSound): string | null {
  if (!soundKind(file)) return NOT_A_SOUND;
  if (typeof file.size === 'number' && file.size > MAX_SOUND_BYTES) return TOO_BIG_SOUND;
  return null;
}

// The name shown for a picked file: without its ending, and not too long.
export function soundLabel(name: string): string {
  const plain = (name ?? '').replace(/\.[a-z0-9]+$/i, '').trim();
  return plain.length > 40 ? `${plain.slice(0, 39)}…` : plain || 'Your sound';
}

// Opens the phone's file picker for one sound file. Null when the person closed it without picking.
export async function pickSound(): Promise<PickedSound | null> {
  if (!DocumentPicker) return null;
  const result = await DocumentPicker.getDocumentAsync({ type: 'audio/*', copyToCacheDirectory: true, multiple: false });
  const file = result.canceled ? null : result.assets?.[0];
  if (!file) return null;
  return { uri: file.uri, name: file.name ?? '', size: typeof file.size === 'number' ? file.size : null, mimeType: file.mimeType ?? null };
}

// Uploads a picked sound into your own folder. Gives back where it was saved.
export async function uploadSound(userId: string, file: PickedSound): Promise<string> {
  const problem = soundProblem(file);
  if (problem) throw new Error(problem);
  const [ending, contentType] = soundKind(file)!;
  const path = `${userId}/${randomUUID()}.${ending}`;
  try {
    await uploadSoundFile(path, file.uri, contentType);
  } catch (error) {
    throw new Error(uploadProblem(error));
  }
  return path;
}

// The store's "no", in plain words.
function uploadProblem(error: unknown): string {
  const text = String((error as { message?: unknown } | null)?.message ?? '');
  if (/exceeded the maximum|too large|payload/i.test(text)) return TOO_BIG_SOUND;
  if (/mime|not supported/i.test(text)) return NOT_A_SOUND;
  if (/row-level security|not allowed|unauthorized/i.test(text)) {
    return "That sound couldn't be saved. You may have too many sounds – remove an old one and try again.";
  }
  return "That sound couldn't be uploaded. Check your internet and try again.";
}

// Deletes sound files of yours. Best effort: a file that is already gone is fine.
export async function deleteSounds(paths: (string | null | undefined)[]): Promise<void> {
  const real = paths.filter((path): path is string => !!path);
  if (real.length === 0) return;
  try {
    await supabase.storage.from('sounds').remove(real);
  } catch {
    // it stays in your folder; deleting your account removes it
  }
}

// The sound on a profile or a post (the file's place in the store), or null.
export function soundOf(row: { sound_path?: string | null } | null | undefined): string | null {
  return row?.sound_path || null;
}

// A link to play a sound, good for a few minutes. Asked for at the moment of the tap, so it is never stale.
// Null: you may not hear it, or it is gone.
export async function soundUrl(path: string): Promise<string | null> {
  const { data, error } = await supabase.storage.from('sounds').createSignedUrl(path, 600);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

// Puts a sound on your profile (or takes it off with null). The old sound's file is deleted.
export async function saveProfileSound(userId: string, path: string | null, oldPath?: string | null): Promise<void> {
  const { error, status } = await supabase.from('profiles').update({ sound_path: path }).eq('id', userId);
  if (error) throw serverFailure(error, status);
  if (oldPath && oldPath !== path) await deleteSounds([oldPath]);
}

// Was this server made before sounds? (The App Store app's server always has them once the migration ran; this is
// for the error text only.)
export function noSoundsHere(error: unknown): boolean {
  return /sound_path/.test(String((error as { message?: unknown } | null)?.message ?? ''));
}
