// The iPhone's saved picture of the old Peekaboo start screen (src/lib/launchPicture.ts): thrown away once per
// Glimpse download, only on an iPhone, and never anything else.
import { expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

const DOCS = 'file:///var/mobile/Containers/Data/Application/ABC-123/Documents/';
const SPLASH = 'file:///var/mobile/Containers/Data/Application/ABC-123/Library/SplashBoard';

// A pretend phone: `files` are text files by uri, `folders` the folders that exist.
function phone({ os = 'ios', build = '18', docs = DOCS, folders = [SPLASH], files = {}, deleteFails = false } = {}) {
  const state = { files: { ...files }, folders: new Set(folders), deleted: [] };
  const join = (a, b) => (typeof a === 'string' ? a : a.uri).replace(/\/+$/, '') + '/' + b;
  class File {
    constructor(dir, name) {
      this.uri = join(dir, name);
    }
    get exists() {
      return this.uri in state.files;
    }
    create() {
      state.files[this.uri] = '';
    }
    write(text) {
      state.files[this.uri] = text;
    }
    textSync() {
      return state.files[this.uri];
    }
  }
  class Directory {
    constructor(uri) {
      this.uri = uri;
    }
    get exists() {
      return state.folders.has(this.uri);
    }
    delete() {
      if (deleteFails) throw new Error('not allowed');
      state.folders.delete(this.uri);
      state.deleted.push(this.uri);
    }
  }
  const lib = loadLibrary('launchPicture', {
    mocks: {
      'expo-file-system': { File, Directory, Paths: { document: docs == null ? undefined : { uri: docs } } },
      'react-native': { Platform: { OS: os } },
      '@/lib/appBuild': {
        nativeBuild: () => build,
        isBuildBeforeGlimpse: (b) => Number(b) > 0 && Number(b) < 16,
      },
    },
  });
  return { lib, state };
}

const markOf = (state) => JSON.parse(state.files[DOCS.replace(/\/+$/, '') + '/glimpse-launch-picture.json']);

it('finds the folder next to Documents', () => {
  expect(phone().lib.launchPictureFolder().uri).toBe(SPLASH);
  expect(phone({ docs: DOCS.replace(/\/$/, '') }).lib.launchPictureFolder().uri).toBe(SPLASH);
});

it('touches nothing if the app folders look different', () => {
  expect(phone({ docs: 'file:///somewhere/else/' }).lib.launchPictureFolder()).toBe(null);
  expect(phone({ docs: '/var/mobile/Documents/' }).lib.launchPictureFolder()).toBe(null);
  expect(phone({ docs: null }).lib.launchPictureFolder()).toBe(null);
  const { lib, state } = phone({ docs: 'file:///somewhere/else/' });
  expect(lib.clearOldLaunchPicture()).toBe(false);
  expect(state.deleted).toEqual([]);
});

it('throws the picture away once on a Glimpse download, then never again for that download', () => {
  const { lib, state } = phone();
  expect(lib.clearOldLaunchPicture()).toBe(true);
  expect(state.deleted).toEqual([SPLASH]);
  expect(markOf(state)).toEqual({ build: '18' });
  // The iPhone makes a new (Glimpse) picture; it is left alone from now on.
  state.folders.add(SPLASH);
  expect(lib.clearOldLaunchPicture()).toBe(false);
  expect(state.deleted).toEqual([SPLASH]);
});

it('a newer download clears it once more', () => {
  const marked = { [DOCS.replace(/\/+$/, '') + '/glimpse-launch-picture.json']: JSON.stringify({ build: '18' }) };
  const { lib, state } = phone({ build: '19', files: marked });
  expect(lib.clearOldLaunchPicture()).toBe(true);
  expect(markOf(state)).toEqual({ build: '19' });
});

it('only on an iPhone with a Glimpse download', () => {
  for (const setup of [{ os: 'android' }, { os: 'web' }, { build: null }, { build: '15' }, { build: '10' }]) {
    const { lib, state } = phone(setup);
    expect(lib.clearOldLaunchPicture()).toBe(false);
    expect(state.deleted).toEqual([]);
    expect(Object.keys(state.files)).toEqual([]);
  }
});

it('no saved picture: nothing to delete, but it is remembered', () => {
  const { lib, state } = phone({ folders: [] });
  expect(lib.clearOldLaunchPicture()).toBe(false);
  expect(markOf(state)).toEqual({ build: '18' });
});

it('if the iPhone says no it never throws and does not try at every start', () => {
  const { lib, state } = phone({ deleteFails: true });
  expect(lib.clearOldLaunchPicture()).toBe(false);
  expect(markOf(state)).toEqual({ build: '18' });
});

it('a broken mark file is read as no mark', () => {
  const broken = { [DOCS.replace(/\/+$/, '') + '/glimpse-launch-picture.json']: '{not json' };
  const { lib, state } = phone({ files: broken });
  expect(lib.clearOldLaunchPicture()).toBe(true);
  expect(markOf(state)).toEqual({ build: '18' });
});

it('waits a few seconds after the app opens, and can be called off', async () => {
  const { lib } = phone();
  expect(lib.CLEAR_AFTER_MS).toBeGreaterThanOrEqual(1000);
  const stop = lib.clearOldLaunchPictureSoon();
  expect(typeof stop).toBe('function');
  stop();
});
