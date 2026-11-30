// The drawn 3D globe 🌍 on the friend map: the sums (src/lib/globeMath.ts), the shapes and names
// (src/components/globe/globeData.ts) and the drawing itself (src/components/globe/globePaint.ts), drawn for real
// with Skia's web version (CanvasKit). No phone, no server, no people.
import { beforeAll, describe, expect, it } from 'vitest';
import { drawGlobe, loadCanvasKit, loadGlobe, realSkia } from './globeHarness.mjs';

const plain = (value) => JSON.parse(JSON.stringify(value));
const RAD = Math.PI / 180;
const turnOf = (lat0, lng0) => [Math.sin(lng0 * RAD), Math.cos(lng0 * RAD), Math.sin(lat0 * RAD), Math.cos(lat0 * RAD)];
// A ring of points round a place (on the ball), `wide` degrees across.
const ringRound = (math, lat, lng, wide, steps = 24) => {
  const ring = [];
  for (let s = 0; s < steps; s++) {
    const a = (s / steps) * 2 * Math.PI;
    ring.push(Math.round((lng + (wide / 2) * Math.cos(a) / Math.max(0.2, Math.cos(lat * RAD))) * 10), Math.round((lat + (wide / 2) * Math.sin(a)) * 10));
  }
  return math.landOnBall([ring])[0];
};

describe('where things are on the ball', () => {
  const { math } = loadGlobe();
  const close = (a, b) => expect(Math.abs(a - b)).toBeLessThan(1e-9);

  it('the place facing you is the middle; a quarter turn east is the right edge; the far side is round the back', () => {
    const middle = math.onGlobe(43.5, -79.9, 43.5, -79.9);
    close(middle.x, 0); close(middle.y, 0); close(middle.z, 1);
    const east = math.onGlobe(0, 90, 0, 0);
    close(east.x, 1); close(east.y, 0); close(east.z, 0);
    const pole = math.onGlobe(90, 0, 0, 0);
    close(pole.x, 0); close(pole.y, 1); close(pole.z, 0);
    close(math.onGlobe(0, 180, 0, 0).z, -1);
    // Tilted to look from the north: the pole comes towards you.
    expect(math.onGlobe(90, 0, 60, 0).z).toBeGreaterThan(0.8);
  });

  it('a tap finds the place under it (the other way round), and nothing off the ball', () => {
    for (const [lat0, lng0] of [[0, 0], [43.5, -79.9], [-60, 170], [75, -179]]) {
      for (const [lat, lng] of [[lat0, lng0], [lat0 + 10, lng0 + 20], [lat0 - 14, lng0 - 35]]) {
        const at = math.onGlobe(lat, lng, lat0, lng0);
        expect(at.z).toBeGreaterThan(0);
        const back = math.placeAt(at.x, at.y, lat0, lng0);
        expect(Math.abs(back.latitude - lat)).toBeLessThan(1e-6);
        expect(Math.abs(math.wrapLng(back.longitude - lng))).toBeLessThan(1e-6);
      }
    }
    expect(math.placeAt(0.9, 0.9, 0, 0)).toBe(null);
    expect(math.placeAt(NaN, 0, 0, 0)).toBe(null);
    const edge = math.placeAt(1, 0, 0, 0);
    expect(Math.abs(edge.longitude - 90)).toBeLessThan(1e-6);
  });

  it('spinning: the spot under your finger follows it, the tilt stops before the poles, longitudes wrap', () => {
    // A finger moving right by a quarter of the way round a 100-point ball turns it 90° the other way.
    const turned = math.dragged(0, 0, (Math.PI / 2) * 100, 0, 100);
    expect(Math.abs(turned.lng0 + 90)).toBeLessThan(1e-9);
    expect(turned.lat0).toBe(0);
    // A finger moving down shows more of the north – but never right over the pole.
    expect(math.dragged(0, 0, 0, 50, 100).lat0).toBeGreaterThan(20);
    expect(math.dragged(70, 0, 0, 500, 100).lat0).toBe(math.MOST_TILT);
    expect(math.dragged(-70, 0, 0, -500, 100).lat0).toBe(-math.MOST_TILT);
    expect(math.wrapLng(190)).toBe(-170);
    expect(math.wrapLng(-190)).toBe(170);
    expect(math.wrapLng(725)).toBe(5);
    expect([math.clampSize(0.1), math.clampSize(1.3), math.clampSize(99)]).toEqual([math.SMALLEST, 1.3, math.BIGGEST]);
  });

  it('things fade out near the edge and are gone round the back; more country names show when the ball is bigger', () => {
    expect(math.facing(1)).toBe(1);
    expect(math.facing(0.05)).toBe(0);
    expect(math.facing(-0.5)).toBe(0);
    expect(math.facing(0.22)).toBeGreaterThan(0);
    expect(math.facing(0.22)).toBeLessThan(1);
    expect([math.nameShows(0, 1), math.nameShows(21, 1), math.nameShows(22, 1), math.nameShows(39, 1.3), math.nameShows(40, 1.3), math.nameShows(59, 2)]).toEqual([true, true, false, true, false, true]);
  });

  it('friends who are close together share one bubble (also across the date line); far apart they do not', () => {
    const people = [
      { id: 'me', latitude: 43.5, longitude: -79.9 }, { id: 'toronto', latitude: 43.7, longitude: -79.4 }, { id: 'montreal', latitude: 45.5, longitude: -73.6 },
      { id: 'paris', latitude: 48.8, longitude: 2.3 }, { id: 'fiji', latitude: -17.8, longitude: 179.5 }, { id: 'samoa', latitude: -14.3, longitude: -176.2 },
    ];
    const groups = math.groupNearby(people);
    expect(plain(groups.map((group) => group.people.map((one) => one.id)))).toEqual([['me', 'toronto', 'montreal'], ['paris'], ['fiji', 'samoa']]);
    // The bubble sits on the first person (you).
    expect([groups[0].latitude, groups[0].longitude]).toEqual([43.5, -79.9]);
    expect(plain(math.groupNearby([]))).toEqual([]);
  });

  it('the stars are the same every time and all on the screen', () => {
    const first = math.stars(90);
    expect(plain(math.stars(90))).toEqual(plain(first));
    expect(first.length).toBe(90);
    for (const star of first) {
      expect(star.x >= 0 && star.x < 1 && star.y >= 0 && star.y < 1 && star.size > 0 && star.size < 2).toBe(true);
    }
  });
});

describe('land at the edge of the ball', () => {
  const { math, data } = loadGlobe();
  const far = (out, i) => Math.hypot(out[i], out[i + 1]);

  it('land facing you keeps its shape; land round the back is not drawn', () => {
    const island = ringRound(math, 10, 20, 12);
    const front = math.outlineOnDisc(island, ...turnOf(10, 20));
    expect(front.length).toBe((24 + 1) * 2); // every point, and back to the first
    expect([front.at(-2), front.at(-1)]).toEqual([front[0], front[1]]);
    for (let i = 0; i < front.length; i += 2) expect(far(front, i)).toBeLessThan(0.2);
    expect(math.outlineOnDisc(island, ...turnOf(-10, -160))).toEqual([]);
    expect(math.outlineOnDisc([0, 0, 1, 0, 1, 0], ...turnOf(0, 0))).toEqual([]); // not a shape
  });

  it('land half round the back is cut off at the edge and follows the edge (never outside the ball)', () => {
    // A big island right on the right-hand edge.
    const island = ringRound(math, 0, 90, 40);
    const out = math.outlineOnDisc(island, ...turnOf(0, 0));
    let onEdge = 0;
    for (let i = 0; i < out.length; i += 2) {
      expect(far(out, i)).toBeLessThan(1 + 1e-9);
      expect(out[i]).toBeGreaterThan(0.9); // all of it at the right
      if (far(out, i) > 1 - 1e-9) onEdge += 1;
    }
    expect(onEdge).toBeGreaterThanOrEqual(2 + 3); // where it leaves, where it comes back, and steps along the edge between
    // Using the same two lists again gives the same answer (the drawing does this for every outline).
    const into = [9, 9, 9];
    const scratch = [];
    expect(math.outlineOnDisc(island, ...turnOf(0, 0), into, scratch)).toBe(into);
    expect(plain(into)).toEqual(plain(out));
  });

  it('a piece that goes right round the pole (Antarctica) shows as the bottom of the ball when seen from the side', () => {
    const land = math.landOnBall(data.LAND);
    // Antarctica: the piece that reaches the south pole.
    const antarctica = land[data.LAND.findIndex((ring) => ring.some((value, i) => i % 2 === 1 && value <= -899))];
    const out = math.outlineOnDisc(antarctica, ...turnOf(0, 30));
    expect(out.length).toBeGreaterThan(20);
    for (let i = 0; i < out.length; i += 2) expect(out[i + 1]).toBeLessThan(-0.85);
    // From above the north pole it is all round the back.
    expect(math.outlineOnDisc(antarctica, ...turnOf(75, 30))).toEqual([]);
  });

  it('every piece of land, from every side: only real numbers, never outside the ball', () => {
    const land = math.landOnBall(data.LAND);
    const into = [];
    const scratch = [];
    let drawn = 0;
    for (const lat0 of [-75, -30, 0, 43.5, 75]) {
      for (let lng0 = -180; lng0 < 180; lng0 += 45) {
        for (const piece of land) {
          math.outlineOnDisc(piece, ...turnOf(lat0, lng0), into, scratch);
          drawn += into.length;
          for (let i = 0; i < into.length; i += 2) {
            if (!(Math.hypot(into[i], into[i + 1]) < 1 + 1e-6)) throw new Error(`outside the ball at ${lat0}, ${lng0}`);
          }
        }
      }
    }
    expect(drawn).toBeGreaterThan(100_000);
  });

  it('the grid: lines from pole to pole and rings round the ball, only the front is marked for drawing', () => {
    const grid = math.gridOnBall();
    expect(grid.length).toBe(12 + 5);
    const line = math.lineOnDisc(grid[0], ...turnOf(0, 0)); // the line at 180°: all round the back
    for (let i = 2; i < line.length; i += 3) {
      const atPole = Math.abs(line[i - 1]) > 0.999;
      if (!atPole) expect(line[i]).toBe(0);
    }
    const facing = math.lineOnDisc(grid[6], ...turnOf(0, 0)); // the line at 0°: all on the front
    for (let i = 2; i < facing.length; i += 3) expect(facing[i]).toBe(1);
  });
});

describe('the shapes and names', () => {
  const { data } = loadGlobe();

  it('land: a hundred-odd pieces, biggest first, all on Earth', () => {
    expect(data.LAND.length).toBeGreaterThan(90);
    expect(data.LAND[0].length).toBeGreaterThan(data.LAND.at(-1).length);
    for (const ring of data.LAND) {
      expect(ring.length % 2).toBe(0);
      expect(ring.length).toBeGreaterThanOrEqual(8);
      for (let i = 0; i < ring.length; i += 2) {
        expect(Number.isInteger(ring[i]) && Math.abs(ring[i]) <= 1800 && Number.isInteger(ring[i + 1]) && Math.abs(ring[i + 1]) <= 900).toBe(true);
      }
    }
    // Small enough to send in an update (the whole file).
    expect(JSON.stringify(data.LAND).length).toBeLessThan(60_000);
  });

  it('names: the 60 biggest countries, each once, in plain short words', () => {
    expect(data.LABELS.length).toBe(60);
    expect(new Set(data.LABELS.map((label) => label.name)).size).toBe(60);
    expect(plain(data.LABELS.map((label) => label.rank))).toEqual([...Array(60).keys()]);
    const names = data.LABELS.map((label) => label.name);
    for (const name of ['Russia', 'Canada', 'United States', 'China', 'Brazil', 'Australia']) expect(names.slice(0, 8)).toContain(name);
    for (const name of ['India', 'Mexico', 'France', 'Japan', 'Pakistan', 'Nigeria']) expect(names).toContain(name);
    expect(names).not.toContain('Antarctica');
    for (const label of data.LABELS) {
      expect(label.name.length).toBeLessThanOrEqual(24);
      expect(Math.abs(label.lat) <= 90 && Math.abs(label.lng) <= 180).toBe(true);
    }
  });
});

describe('the drawing, for real (CanvasKit)', () => {
  let CK;
  beforeAll(async () => { CK = await loadCanvasKit(); }, 60_000);

  // Draws a 300 × 400 picture with the ball (120 big) in the middle; gives a way to read a pixel.
  function picture(lib, lat0, lng0, r = 120) {
    const surface = drawGlobe(CK, lib, { width: 300, height: 400, cx: 150, cy: 200, r, lat0, lng0 });
    const snap = surface.makeImageSnapshot();
    const pixels = snap.readPixels(0, 0, { width: 300, height: 400, alphaType: CK.AlphaType.Unpremul, colorType: CK.ColorType.RGBA_8888, colorSpace: CK.ColorSpace.SRGB });
    snap.delete();
    surface.delete();
    return (x, y) => Array.from(pixels.slice((Math.round(y) * 300 + Math.round(x)) * 4, (Math.round(y) * 300 + Math.round(x)) * 4 + 4));
  }
  const isLand = ([r, g, b]) => g > r && g > b;
  const isSea = ([r, g, b]) => b > g && b > r;

  it('sea is blue, land is green, space is dark, and the glow round the ball is Peekaboo pink', () => {
    const made = { count: 0, freed: 0 };
    const lib = loadGlobe(realSkia(CK, made));
    // Facing the middle of the Pacific: sea in the middle.
    const pacific = picture(lib, -5, -140);
    expect(isSea(pacific(150, 200))).toBe(true);
    // Facing the Sahara: land in the middle, and sea where the Atlantic is (to the left, a little down).
    const sahara = picture(lib, 22, 10);
    expect(isLand(sahara(150, 200))).toBe(true);
    const atlantic = lib.math.onGlobe(-10, -20, 22, 10);
    expect(isSea(sahara(150 + atlantic.x * 120, 200 - atlantic.y * 120))).toBe(true);
    // Far from the ball: dark space. Just outside its edge: the pink glow.
    const corner = sahara(4, 396);
    expect(corner[0] + corner[1] + corner[2]).toBeLessThan(120);
    const glow = sahara(150 + 126, 200);
    expect(glow[0]).toBeGreaterThan(glow[1] + 60);
    expect(glow[0]).toBeGreaterThan(100);
    // Everything Skia made for the drawings was let go of.
    expect(made.count).toBeGreaterThan(20);
    expect(made.freed).toBe(made.count);
  });

  it('every country name sits on its own land, and friends land where the map says (the names and the drawing agree)', () => {
    const lib = loadGlobe(realSkia(CK));
    // Facing each of the 25 biggest countries' name spots: land in the middle.
    for (const label of lib.data.LABELS.slice(0, 25)) {
      const look = picture(lib, lib.math.clampTilt(label.lat), label.lng);
      const at = lib.math.onGlobe(label.lat, label.lng, lib.math.clampTilt(label.lat), label.lng);
      if (!isLand(look(150 + at.x * 120, 200 - at.y * 120))) throw new Error(`${label.name}'s name is not on land`);
    }
    // Known places from one view: Toronto and Madrid on land, the middle of the Atlantic not.
    const look = picture(lib, 40, -40);
    const pixelAt = (lat, lng) => {
      const at = lib.math.onGlobe(lat, lng, 40, -40);
      return look(150 + at.x * 120, 200 - at.y * 120);
    };
    expect(isLand(pixelAt(44.5, -79.5))).toBe(true);
    expect(isLand(pixelAt(40.4, -3.7))).toBe(true);
    expect(isSea(pixelAt(40, -40))).toBe(true);
  }, 120_000);

  it('from every side of the Earth, land is drawn where land is and sea where sea is (checked against the flat map)', () => {
    const lib = loadGlobe(realSkia(CK));
    // The flat map's own answer: is this place inside one of the outlines? (They are plain shapes on a flat map,
    // once an outline that crosses the date line is put back in one piece: its longitudes then go past 180.)
    const flat = lib.data.LAND.map((ring) => {
      let shift = 0;
      return ring.map((value, i) => {
        if (i % 2 === 1) return value / 10;
        if (i > 0 && value - ring[i - 2] > 1800) shift -= 3600;
        if (i > 0 && value - ring[i - 2] < -1800) shift += 3600;
        return (value + shift) / 10;
      });
    });
    const inside = (ring, lat, lng) => {
      let yes = false;
      for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
        const [x1, y1, x2, y2] = [ring[i], ring[i + 1], ring[j], ring[j + 1]];
        if ((y1 > lat) !== (y2 > lat) && lng < ((x2 - x1) * (lat - y1)) / (y2 - y1) + x1) yes = !yes;
      }
      return yes;
    };
    const onLand = (lat, lng) => flat.some((ring) => inside(ring, lat, lng) || inside(ring, lat, lng + 360) || inside(ring, lat, lng - 360));
    let checked = 0;
    let wrong = 0;
    for (const lat0 of [-75, -40, 0, 40, 75]) {
      for (let lng0 = -180; lng0 < 180; lng0 += 30) {
        const look = picture(lib, lat0, lng0);
        let here = 0;
        let wrongHere = 0;
        for (let px = -100; px <= 100; px += 20) {
          for (let py = -100; py <= 100; py += 20) {
            if (Math.hypot(px, py) > 105) continue;
            const place = lib.math.placeAt(px / 120, -py / 120, lat0, lng0);
            const pixel = look(150 + px, 200 + py);
            // (Skip anything that is neither clearly land nor sea: a coast line.)
            if (!place || (!isLand(pixel) && !isSea(pixel))) continue;
            here += 1;
            if (isLand(pixel) !== onLand(place.latitude, place.longitude)) wrongHere += 1;
          }
        }
        // A shape drawn inside-out would get most of a view wrong. A few spots right on a coast may differ.
        if (wrongHere > here * 0.12) throw new Error(`looking at ${lat0}, ${lng0}: ${wrongHere} of ${here} spots are wrong`);
        checked += here;
        wrong += wrongHere;
      }
    }
    expect(checked).toBeGreaterThan(3000);
    expect(wrong).toBeLessThan(checked * 0.04);
  }, 120_000);

  it('the stars slide as the ball turns, and after one full turn every star is back in its place', () => {
    const lib = loadGlobe(realSkia(CK));
    const sky = (turn) => {
      const surface = drawGlobe(CK, lib, { width: 300, height: 400, cx: 150, cy: 200, r: 0, lat0: 0, lng0: 0, turn });
      const snap = surface.makeImageSnapshot();
      const pixels = snap.readPixels(0, 0, { width: 300, height: 400, alphaType: CK.AlphaType.Unpremul, colorType: CK.ColorType.RGBA_8888, colorSpace: CK.ColorSpace.SRGB });
      snap.delete();
      surface.delete();
      return Array.from(pixels);
    };
    const start = sky(10);
    expect(sky(370)).toEqual(start);
    expect(sky(-350)).toEqual(start);
    expect(sky(40)).not.toEqual(start);
  });

  it('a ball too small to see draws nothing and lets go of nothing it did not make', () => {
    const made = { count: 0, freed: 0 };
    const lib = loadGlobe(realSkia(CK, made));
    const look = picture(lib, 0, 0, 0);
    expect(made.freed).toBe(made.count);
    const middle = look(150, 200);
    expect(middle[0] + middle[1] + middle[2]).toBeLessThan(200); // just space
  });
});

describe('the globe needs Skia, so it is only loaded through its guard', () => {
  it('no file loads GlobeView or its drawing directly – only GlobeViewSafe (which checks Skia is in the app first)', async () => {
    const { readdirSync, readFileSync, statSync } = await import('node:fs');
    const { join } = await import('node:path');
    const files = [];
    const walk = (dir) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(name)) files.push(path);
      }
    };
    walk('src');
    const loads = (file, what) => new RegExp(`from '[^']*${what}'|require\\('[^']*${what}'\\)`).test(readFileSync(file, 'utf8'));
    const users = (what) => files.filter((file) => loads(file, what)).map((file) => file.split('\\').join('/')).sort();
    // The real globe: only the guard file (a `require` behind the Skia check; its other mentions are types only).
    expect(users('/GlobeView')).toEqual(['src/components/globe/GlobeViewSafe.tsx', 'src/components/globe/GlobeViewSafe.web.tsx']);
    const safe = readFileSync('src/components/globe/GlobeViewSafe.tsx', 'utf8');
    expect(safe).toMatch(/DRAWN_GLOBE_ON && TurboModuleRegistry\.get\('RNSkiaModule'\)\s*\?[^:]*require\('\.\/GlobeView'\)\.GlobeView\s*:\s*null/);
    // The owner picked Apple's own 3D map (30 Nov), so our drawn globe is switched off for now.
    expect(safe).toMatch(/const DRAWN_GLOBE_ON: boolean = false;/);
    expect(safe).not.toMatch(/^import \{[^}]*\} from '\.\/GlobeView'/m);
    expect(safe).toMatch(/^import type \{[^}]*\} from '\.\/GlobeView'/m);
    expect(readFileSync('src/components/globe/GlobeViewSafe.web.tsx', 'utf8')).not.toMatch(/require\(/);
    // The drawing (it imports Skia at the top): only the real globe.
    expect(users('/globePaint')).toEqual(['src/components/globe/GlobeView.tsx']);
    // The friend map uses the guard.
    expect(users('/GlobeViewSafe')).toEqual(['src/app/(app)/map.tsx']);
  });
});
