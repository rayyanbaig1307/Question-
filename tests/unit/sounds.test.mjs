// Your own sound 🔊 (src/lib/sounds.ts): which files are taken, where they are saved, and the post's sound kept
// while you make a post (src/lib/postSound.ts).
import { expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

const ME = '11111111-1111-4111-8111-111111111111';

function load({ picker = true, uploaded = [], removed = [], updates = [] } = {}) {
  const supabase = {
    storage: {
      from: (bucket) => ({
        remove: async (paths) => { removed.push([bucket, paths]); return { error: null }; },
        createSignedUrl: async (path) => ({ data: { signedUrl: `https://files.test/${path}?token=1` }, error: null }),
      }),
    },
    from: (table) => ({
      update: (changes) => ({ eq: async (column, value) => { updates.push([table, changes, column, value]); return { error: null, status: 204 }; } }),
    }),
  };
  const mocks = {
    expo: { requireOptionalNativeModule: (name) => (name === 'ExpoDocumentPicker' && picker ? {} : null) },
    'expo-document-picker': { getDocumentAsync: async () => ({ canceled: false, assets: [{ uri: 'file:///tmp/hello.MP3', name: 'hello.MP3', size: 1000, mimeType: 'audio/mpeg' }] }) },
    'expo-crypto': { randomUUID: () => '22222222-2222-4222-8222-222222222222' },
    './media': { uploadSoundFile: async (path, uri, type) => { uploaded.push([path, uri, type]); } },
  };
  return loadLibrary('sounds', { supabase, mocks });
}

it('takes MP3, M4A, AAC and WAV – by the file ending, or by what the phone says it is', () => {
  const sounds = load();
  expect(sounds.soundKind({ name: 'a.mp3', mimeType: null })).toEqual(['mp3', 'audio/mpeg']);
  expect(sounds.soundKind({ name: 'A.M4A', mimeType: null })).toEqual(['m4a', 'audio/mp4']);
  expect(sounds.soundKind({ name: 'clip', mimeType: 'audio/x-wav' })).toEqual(['wav', 'audio/wav']);
  expect(sounds.soundKind({ name: 'a.aac', mimeType: 'audio/aac' })).toEqual(['aac', 'audio/aac']);
  expect(sounds.soundKind({ name: 'film.mov', mimeType: 'video/quicktime' })).toBe(null);
  expect(sounds.soundKind({ name: 'a.ogg', mimeType: 'audio/ogg' })).toBe(null);
});

it('says kindly what is wrong with a file: not a sound, or over 5 MB', () => {
  const sounds = load();
  expect(sounds.soundProblem({ uri: 'x', name: 'a.pdf', size: 10, mimeType: 'application/pdf' })).toBe(sounds.NOT_A_SOUND);
  expect(sounds.soundProblem({ uri: 'x', name: 'a.mp3', size: sounds.MAX_SOUND_BYTES + 1, mimeType: 'audio/mpeg' })).toBe(sounds.TOO_BIG_SOUND);
  expect(sounds.soundProblem({ uri: 'x', name: 'a.mp3', size: sounds.MAX_SOUND_BYTES, mimeType: 'audio/mpeg' })).toBe(null);
  expect(sounds.soundProblem({ uri: 'x', name: 'a.mp3', size: null, mimeType: null })).toBe(null);
});

it('the name shown: no ending, not too long, never empty', () => {
  const sounds = load();
  expect(sounds.soundLabel('my laugh.mp3')).toBe('my laugh');
  expect(sounds.soundLabel('.mp3')).toBe('Your sound');
  expect(sounds.soundLabel(`${'a'.repeat(60)}.wav`)).toHaveLength(40);
});

it('uploads into your own folder under a brand-new name, and never a file that is not a sound', async () => {
  const uploaded = [];
  const sounds = load({ uploaded });
  const file = await sounds.pickSound();
  expect(await sounds.uploadSound(ME, file)).toBe(`${ME}/22222222-2222-4222-8222-222222222222.mp3`);
  expect(uploaded).toEqual([[`${ME}/22222222-2222-4222-8222-222222222222.mp3`, 'file:///tmp/hello.MP3', 'audio/mpeg']]);
  await expect(sounds.uploadSound(ME, { uri: 'x', name: 'a.exe', size: 5, mimeType: null })).rejects.toThrow(sounds.NOT_A_SOUND);
  expect(uploaded).toHaveLength(1);
});

it('on an app build without the file picker: the switch is off and picking gives nothing', async () => {
  const sounds = load({ picker: false });
  expect(sounds.SOUND_PICKER_AVAILABLE).toBe(false);
  expect(await sounds.pickSound()).toBe(null);
});

it('saving a profile sound writes it on your own profile and deletes the old file', async () => {
  const removed = [];
  const updates = [];
  const sounds = load({ removed, updates });
  await sounds.saveProfileSound(ME, `${ME}/new.mp3`, `${ME}/old.mp3`);
  expect(updates).toEqual([['profiles', { sound_path: `${ME}/new.mp3` }, 'id', ME]]);
  expect(removed).toEqual([['sounds', [`${ME}/old.mp3`]]]);
  await sounds.saveProfileSound(ME, null, `${ME}/new.mp3`);
  expect(updates[1][1]).toEqual({ sound_path: null });
  expect(removed[1]).toEqual(['sounds', [`${ME}/new.mp3`]]);
});

it('soundOf reads the sound of a profile or post; the play link is asked for from the sounds store', async () => {
  const sounds = load();
  expect(sounds.soundOf({ sound_path: `${ME}/a.mp3` })).toBe(`${ME}/a.mp3`);
  expect(sounds.soundOf({ sound_path: null })).toBe(null);
  expect(sounds.soundOf({})).toBe(null);
  expect(sounds.soundOf(null)).toBe(null);
  expect(await sounds.soundUrl(`${ME}/a.mp3`)).toBe(`https://files.test/${ME}/a.mp3?token=1`);
});

it("the post's sound: replaced or dropped → its file is deleted; sent → the file is kept", () => {
  const deleted = [];
  const store = loadLibrary('postSound', { mocks: { './sounds': { deleteSounds: async (paths) => { deleted.push(...paths); } } } });
  store.setPostSound({ path: 'me/1.mp3', name: 'one' });
  store.setPostSound({ path: 'me/2.mp3', name: 'two' });
  expect(deleted).toEqual(['me/1.mp3']);
  store.sentPostSound();
  expect(store.getPostSound()).toBe(null);
  expect(deleted).toEqual(['me/1.mp3']);
  store.setPostSound({ path: 'me/3.mp3', name: 'three' });
  store.dropPostSound();
  expect(deleted).toEqual(['me/1.mp3', 'me/3.mp3']);
  store.dropPostSound();
  expect(deleted).toHaveLength(2);
});
