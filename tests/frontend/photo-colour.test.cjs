// 🎨 Changing a photo's own colours (src/lib/photoColour.ts). An iPhone paints a "saturation" sheet as a plain
// sheet, so Mono was a grey wall and Toffee a brown one (the owner, 25 Dec 2026). Here the real code runs with the
// real Skia (its web version, CanvasKit) on a real picture, and the phone's own part is a stand-in.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { React, renderer, act, loadPure } = require('./harness.cjs');

const film = loadPure('src/lib/filmCameras.ts');
const native = { Platform: { OS: 'ios' } };
// Only the list of filters (the part that draws them is cut off).
const { FILTERS } = loadPure('src/components/editor/filters.tsx', { 'react-native': native, '@/lib/filmCameras': film }, (text) => text.slice(0, text.indexOf('export function FilterLayers')));

let skiaLoaded;
function realSkia() {
  // (This web version can't save a JPEG – a phone's can – so it saves a PNG here.)
  skiaLoaded ??= (async () => {
    const kit = await require('canvaskit-wasm/bin/canvaskit.js')({ locateFile: (file) => path.join(path.dirname(require.resolve('canvaskit-wasm/bin/canvaskit.js')), file) });
    const { JsiSkApi } = require('@shopify/react-native-skia/lib/commonjs/skia/web');
    const types = require('@shopify/react-native-skia/lib/commonjs/skia/types');
    return { kit, skia: { Skia: JsiSkApi(kit), BlendMode: types.BlendMode, ImageFormat: { JPEG: types.ImageFormat.PNG } } };
  })();
  return skiaLoaded;
}

// A picture of 4 coloured squares, and a little file store.
const COLOURS = [[220, 40, 40], [40, 180, 60], [40, 70, 210], [240, 220, 190]];
async function phone({ skia: given } = {}) {
  const { kit, skia } = await realSkia();
  const surface = kit.MakeSurface(80, 80);
  COLOURS.forEach(([r, g, b], index) => {
    const paint = new kit.Paint();
    paint.setColor(kit.Color(r, g, b));
    surface.getCanvas().drawRect(kit.XYWHRect((index % 2) * 40, index < 2 ? 0 : 40, 40, 40), paint);
  });
  const files = new Map([['file:///photo.jpg', surface.makeImageSnapshot().encodeToBytes(kit.ImageFormat.PNG, 100)]]);
  class File {
    constructor(...parts) { this.uri = parts.join('/'); }
    async arrayBuffer() { const bytes = files.get(this.uri); return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); }
    async write(bytes) { files.set(this.uri, bytes); }
    delete() { files.delete(this.uri); }
  }
  let ids = 0;
  const module = loadPure('src/lib/photoColour.ts', {
    react: React,
    'react-native': native,
    'expo-crypto': { randomUUID: () => `id${(ids += 1)}` },
    'expo-file-system': { File, Paths: { cache: 'file:///cache' } },
    'expo-image-manipulator': {
      SaveFormat: { JPEG: 'jpeg' },
      ImageManipulator: { manipulate: (uri) => ({ renderAsync: async () => ({ width: 80, saveAsync: async () => ({ uri }) }) }) },
    },
    '@/lib/filmCameras': film,
    '@/lib/media': { loadSkia: () => (given === undefined ? skia : given), PHOTO_WIDTH: 1440 },
    globals: { console, setTimeout },
  }, (text) => `const { console, setTimeout } = require('globals');\n${text}`);
  const pixels = (uri) => {
    const image = kit.MakeImageFromEncoded(files.get(uri));
    return [[20, 20], [60, 20], [20, 60], [60, 60]].map(([x, y]) =>
      [...image.readPixels(x, y, { width: 1, height: 1, colorType: kit.ColorType.RGBA_8888, alphaType: kit.AlphaType.Unpremul, colorSpace: kit.ColorSpace.SRGB })].slice(0, 3));
  };
  return { module, files, pixels };
}
const light = ([r, g, b]) => 0.3 * r + 0.59 * g + 0.11 * b;
const colourful = (rgb) => Math.max(...rgb) - Math.min(...rgb);

test('Mono and Toffee: a real black and white photo – every part keeps its own brightness', async () => {
  for (const id of ['noir', 'sepia80']) {
    const { module, pixels } = await phone();
    const recipe = module.colourRecipe(film.filmLook(id).layers);
    const made = await module.mixIntoPhoto('file:///photo.jpg', JSON.parse(recipe));
    assert.match(made, /^file:\/\/\/cache\/colour-/, id);
    pixels(made).forEach((rgb, index) => {
      assert.ok(colourful(rgb) <= 6, `${id}: no colour left (${rgb})`);
      assert.ok(Math.abs(light(rgb) - light(COLOURS[index])) < 8, `${id}: as bright as before (${rgb} was ${COLOURS[index]})`);
    });
  }
});

test('no camera look or filter ever hides the photo: its parts stay as different in brightness as they were', async () => {
  const all = [...film.FILM_LOOKS, ...FILTERS];
  let mixed = 0;
  for (const look of all) {
    const { module, pixels } = await phone();
    const recipe = module.colourRecipe(look.layers);
    // Nothing that a phone would paint as a plain sheet is ever laid on top.
    assert.ok(film.sheetLayers(look.layers).every((layer) => !['saturation', 'color', 'hue', 'luminosity'].includes(layer.blend)), look.name);
    if (!recipe) continue;
    mixed += 1;
    const got = pixels(await module.mixIntoPhoto('file:///photo.jpg', JSON.parse(recipe))).map(light);
    COLOURS.forEach((was, index) => assert.ok(Math.abs(got[index] - light(was)) < 14, `${look.name}: ${got[index]} was ${light(was)}`));
  }
  assert.ok(mixed >= 10, `${mixed} looks change the photo's colours`);
});

test('no Skia, or Skia fails: the photo is simply shown as it is', async () => {
  const layers = film.filmLook('noir').layers;
  assert.equal(await (await phone({ skia: null })).module.mixIntoPhoto('file:///photo.jpg', layers), null);
  const { skia } = await realSkia();
  const warn = console.warn;
  console.warn = () => {};
  try {
    const broken = { ...skia, Skia: { ...skia.Skia, Image: { MakeImageFromEncoded: () => { throw new Error('no'); } } } };
    assert.equal(await (await phone({ skia: broken })).module.mixIntoPhoto('file:///photo.jpg', layers), null);
  } finally { console.warn = warn; }
});

async function renderHook(setup, recipe) {
  const out = {};
  const Probe = (props) => { Object.assign(out, setup.module.useColouredPhoto(props.uri, props.recipe)); return null; };
  let tree;
  await act(async () => { tree = renderer.create(React.createElement(Probe, { uri: 'file:///photo.jpg', recipe })); });
  const set = (next) => act(async () => { tree.update(React.createElement(Probe, { uri: 'file:///photo.jpg', recipe: next })); });
  const until = async (check) => { for (let i = 0; i < 100 && !check(); i += 1) await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); }); };
  return { out, tree, set, until };
}

test('the editor: sending waits until the changed photo is on screen; copies are kept while open and removed after', async () => {
  const setup = await phone();
  const noir = setup.module.colourRecipe(film.filmLook('noir').layers);
  const hook = await renderHook(setup, noir);
  let sent = false;
  const waiting = hook.out.settled().then(() => { sent = true; });
  await hook.until(() => hook.out.uri !== 'file:///photo.jpg');
  const copy = hook.out.uri;
  assert.match(copy, /colour-/);
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 90)); });
  assert.equal(sent, false, 'made, but not on screen yet');
  await act(() => hook.out.onShown());
  await act(async () => { await waiting; });
  assert.equal(sent, true);
  // The look off: the plain photo at once, and nothing to wait for. On again: the same copy.
  await hook.set('');
  assert.equal(hook.out.uri, 'file:///photo.jpg');
  await hook.out.settled();
  await hook.set(noir);
  assert.equal(hook.out.uri, copy);
  await act(() => hook.tree.unmount());
  assert.equal(setup.files.has(copy), false);
  assert.equal(setup.files.has('file:///photo.jpg'), true, 'never your own photo');
});

test('when it cannot be made, sending still works with the photo as it is', async () => {
  const setup = await phone({ skia: null });
  const hook = await renderHook(setup, setup.module.colourRecipe(film.filmLook('noir').layers));
  await act(async () => { await hook.out.settled(); });
  assert.equal(hook.out.uri, 'file:///photo.jpg');
  await act(() => hook.tree.unmount());
});
