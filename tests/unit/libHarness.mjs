import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname, relative } from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';

// The same file is only turned from TypeScript into JavaScript once (some tests load a library many times).
const compiledOnce = new Map();

// Loads actual library code without starting Expo or contacting a service.
// "Give a peek to get a peek" is switched off in the app since 3 Dec 2026 (DROPS_NEED_A_POST in src/lib/drop.ts).
// The old rule is still in the code behind that switch; tests of the old rule load drop.ts with the switch ON
// ({ rewrite: oldDropRule }), so bringing it back later stays safe.
export function oldDropRule(source, path) {
  if (!path.split('\\').join('/').endsWith('src/lib/drop.ts')) return source;
  const off = 'export const DROPS_NEED_A_POST: boolean = false;';
  if (!source.includes(off)) throw new Error('DROPS_NEED_A_POST is not where the tests expect it');
  return source.replace(off, 'export const DROPS_NEED_A_POST: boolean = true;');
}

// The word filter is switched off since 14 Dec 2026 (the owner: "allow all written words"). Tests of the
// filter itself pass `wordFilter: true` to load the app with the switch back on.
export function wordFilterOn(source, path) {
  if (!path.split('\\').join('/').endsWith('src/lib/cleanWords.ts')) return source;
  const off = 'export const WORD_FILTER_ON: boolean = false;';
  if (!source.includes(off)) throw new Error('WORD_FILTER_ON is not where the tests expect it');
  return source.replace(off, 'export const WORD_FILTER_ON: boolean = true;');
}

// `rewrite(source, path)`: change a file's source before it is loaded (see oldDropRule).
// Music is switched off in the app (SONGS_ON = false in src/lib/songs.ts). The song tests check the code behind
// that switch, so libraries load with it back on; pass `songs: false` to load the app as it really is.
export function songsOn(source) {
  return source.replace('export const SONGS_ON: boolean = false;', 'export const SONGS_ON: boolean = true;');
}

export function loadLibrary(name, { supabase = {}, mocks = {}, globals = {}, rewrite: change = null, wordFilter = false, songs = true } = {}) {
  const rewrite = (source, path) => {
    let text = change ? change(source, path) : source;
    if (wordFilter) text = wordFilterOn(text, path);
    if (songs) text = songsOn(text);
    return text;
  };
  const loaded = new Map();
  function load(path) {
    if (loaded.has(path)) return loaded.get(path);
    const original = process.env.QA_ORIGINAL === '1'
      ? execFileSync('git', ['show', `a9e5ddf88e785bd8378b2b7d9dcd7e341df439b1:${relative(process.cwd(), path).split('\\').join('/')}`], { encoding: 'utf8' })
      : readFileSync(path, 'utf8');
    const source = rewrite && process.env.QA_ORIGINAL !== '1' ? rewrite(original, path) : original;
    const cacheKey = `${path}\n${source}`;
    const compiled = compiledOnce.get(cacheKey) ?? ts.transpileModule(source, {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText;
    compiledOnce.set(cacheKey, compiled);
    const output = {};
    loaded.set(path, output);
    vm.runInNewContext(compiled, {
      exports: output,
      require: (id) => {
        if (Object.hasOwn(mocks, id)) return mocks[id];
        if (id === './supabase') return { supabase };
        if (id === 'react') return { useEffect() {}, useState() {}, useCallback() {}, useSyncExternalStore() {} };
        if (id === 'expo') return { requireOptionalNativeModule: () => null };
        if (id === 'expo-crypto') return { randomUUID: () => 'test-file' };
        if (id === 'expo-constants') return { __esModule: true, default: { executionEnvironment: 'store-client' }, ExecutionEnvironment: { StoreClient: 'store-client' } };
        if (id === 'expo-file-system') return { File: class { async arrayBuffer() { return new ArrayBuffer(0); } } };
        if (id === 'expo-image-manipulator') return {};
        if (id === 'react-native') return { TurboModuleRegistry: { get: () => null }, Platform: { OS: 'android' } };
        if (id.startsWith('.')) {
          const base = resolve(dirname(path), id);
          return load(['.ts', '.tsx', '.js'].map((ext) => base + ext).find(existsSync));
        }
        throw new Error(`Unexpected native or external import: ${id}`);
      },
      console, Date, Map, Set, Promise, Math, Number, String, Array, Object, Uint8Array, DataView,
      crypto: webcrypto, setTimeout, clearTimeout, setInterval, clearInterval,
      process: { env: {} },
      fetch: () => { throw new Error('Network access forbidden in unit tests'); },
      ...globals,
    }, { filename: path });
    return output;
  }
  return load(resolve('src/lib', name + '.ts'));
}
