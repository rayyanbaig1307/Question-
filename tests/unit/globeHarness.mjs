import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

// Loads the drawn globe's own code (src/lib/globeMath.ts, src/components/globe/globePaint.ts and globeData.ts)
// for the tests, and draws it for real with Skia's web version (CanvasKit). Also used to make the preview picture
// (scripts/make-globe-preview.mjs).

const require = createRequire(import.meta.url);
const root = resolve(import.meta.dirname, '../..');

function compile(path, mods, cache) {
  const full = resolve(root, path);
  if (cache.has(full)) return cache.get(full).exports;
  const code = ts.transpileModule(readFileSync(full, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const module = { exports: {} };
  cache.set(full, module);
  vm.runInNewContext(code, {
    module, exports: module.exports, Math, Number, Array, console,
    require: (id) => {
      if (id in mods) return mods[id];
      if (id.startsWith('@/')) return compile(`src/${id.slice(2)}.ts`, mods, cache);
      if (id.startsWith('.')) return compile(`${join(dirname(full), id)}.ts`, mods, cache);
      throw new Error(`${path} loads ${id}`);
    },
  });
  return module.exports;
}

// The globe's files, with `skiaModule` standing in for the app's Skia.
export function loadGlobe(skiaModule = {}) {
  const cache = new Map();
  const mods = { '@shopify/react-native-skia': skiaModule };
  return {
    math: compile('src/lib/globeMath.ts', mods, cache),
    data: compile('src/components/globe/globeData.ts', mods, cache),
    paint: compile('src/components/globe/globePaint.ts', mods, cache),
  };
}

export async function loadCanvasKit() {
  const ckPath = require.resolve('canvaskit-wasm/bin/canvaskit.js');
  return require(ckPath)({ locateFile: (file) => resolve(dirname(ckPath), file) });
}

// The app's Skia calls, done by CanvasKit ("dispose" is CanvasKit's "delete"). `made` counts what is made and
// let go of.
export function realSkia(CK, made = { count: 0, freed: 0 }) {
  const disposable = (thing) => {
    made.count += 1;
    thing.dispose = () => {
      made.freed += 1;
      thing.delete();
    };
    return thing;
  };
  const Skia = {
    Paint: () => disposable(new CK.Paint()),
    Color: (c) => CK.parseColorString(c),
    XYWHRect: (x, y, w, h) => CK.XYWHRect(x, y, w, h),
    Shader: {
      // (Lists made inside the loaded code are another kind of Array to CanvasKit: copied into normal ones here.)
      MakeRadialGradient: (centre, radius, colors, stops, mode) => disposable(CK.Shader.MakeRadialGradient([centre.x, centre.y], radius, Array.from(colors), Array.from(stops), mode)),
    },
    PathBuilder: {
      Make: () => {
        const builder = new CK.PathBuilder();
        return {
          moveTo: (x, y) => builder.moveTo(x, y),
          lineTo: (x, y) => builder.lineTo(x, y),
          close: () => builder.close(),
          detach: () => {
            const path = disposable(builder.detach());
            builder.delete();
            return path;
          },
        };
      },
    },
  };
  return { Skia, PaintStyle: CK.PaintStyle, TileMode: CK.TileMode };
}

// Draws space and the ball on a width × height picture. Gives the surface back (the caller deletes it).
export function drawGlobe(CK, lib, { width, height, cx, cy, r, lat0, lng0, turn = lng0, stars = 90 }) {
  const surface = CK.MakeSurface(width, height);
  const canvas = surface.getCanvas();
  canvas.clear(CK.TRANSPARENT);
  const trash = [];
  try {
    lib.paint.paintSpace(canvas, width, height, cx, cy, lib.math.stars(stars), turn, trash);
    lib.paint.paintGlobe(canvas, cx, cy, r, lat0, lng0, lib.math.landOnBall(lib.data.LAND), lib.math.gridOnBall(), trash);
  } finally {
    for (const thing of trash.reverse()) thing.dispose();
  }
  surface.flush();
  return surface;
}
