// Makes src/components/globe/globeData.ts: the shapes of the land and the names of the bigger countries, for
// the drawn 3D globe on the friend map.
//
// The shapes come from Natural Earth (public domain), as packed by the "world-atlas" npm package (ISC licence).
// That package is NOT part of the app: download it once and point this script at its two files:
//   npm pack world-atlas@2.0.2 && tar xzf world-atlas-2.0.2.tgz
//   node scripts/make-globe-data.mjs package/land-110m.json package/countries-110m.json
import { readFileSync, writeFileSync } from 'node:fs';

const [, , landFile, countriesFile] = process.argv;
if (!landFile || !countriesFile) {
  console.error('Use: node scripts/make-globe-data.mjs <land-110m.json> <countries-110m.json>');
  process.exit(1);
}

// Unpacks one "TopoJSON" file into rings of [longitude, latitude] points (each ring is one outline).
function ringsOf(topology, object) {
  const { scale, translate } = topology.transform;
  const arcs = topology.arcs.map((arc) => {
    let x = 0;
    let y = 0;
    return arc.map(([dx, dy]) => {
      x += dx;
      y += dy;
      return [x * scale[0] + translate[0], y * scale[1] + translate[1]];
    });
  });
  const ring = (indexes) => {
    const points = [];
    for (const index of indexes) {
      const arc = index < 0 ? [...arcs[~index]].reverse() : arcs[index];
      // Each piece starts where the one before ended: skip that shared point.
      points.push(...(points.length ? arc.slice(1) : arc));
    }
    return points;
  };
  const polygons = (geometry) =>
    geometry.type === 'Polygon' ? [geometry.arcs.map(ring)] : geometry.type === 'MultiPolygon' ? geometry.arcs.map((polygon) => polygon.map(ring)) : [];
  return (object.type === 'GeometryCollection' ? object.geometries : [object]).map((geometry) => ({ properties: geometry.properties ?? {}, polygons: polygons(geometry) }));
}

// An outline that crosses the line in the Pacific where +180° meets -180° jumps from one side of the map to the
// other. This puts it back in one piece (its longitudes may then go past 180), so its size and middle come out right.
function inOnePiece(points) {
  let shift = 0;
  return points.map(([lng, lat], i) => {
    if (i > 0) {
      const step = lng - points[i - 1][0];
      if (step > 180) shift -= 360;
      if (step < -180) shift += 360;
    }
    return [lng + shift, lat];
  });
}

// How big an outline is, in "square degrees" (good enough to tell big from small).
function area(outline) {
  const points = inOnePiece(outline);
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2;
}

// ---- The land: only the outer outline of each piece (lakes are left out), tiny islands dropped ---------------------
const land = JSON.parse(readFileSync(landFile, 'utf8'));
const outlines = ringsOf(land, land.objects.land)
  .flatMap((piece) => piece.polygons.map((polygon) => polygon[0]))
  .filter((points) => points.length >= 4 && area(points) > 0.6)
  .sort((a, b) => area(b) - area(a));
// One long list of numbers per outline: lng, lat, lng, lat, … in tenths of a degree (whole numbers are short to
// write down and quick to read).
// (Antarctica's outline ends in a straight line along the bottom of the flat map, a little short of the pole: those
// points are put on the pole itself, so the ice has no hole in the middle on a round Earth.)
const LAND = outlines.map((points) => points.flatMap(([lng, lat]) => [Math.round(lng * 10), lat < -85 ? -900 : Math.round(lat * 10)]));

// ---- Country names: the 60 biggest countries, each with the middle of its biggest piece -----------------------------
const countries = JSON.parse(readFileSync(countriesFile, 'utf8'));
const SHORT = { 'United States of America': 'United States', 'Dem. Rep. Congo': 'DR Congo', 'Central African Rep.': 'Central African Republic', 'S. Sudan': 'South Sudan' };
const middle = (outline) => {
  // The middle of the outline (weighted by area), so the name sits inside the country.
  const points = inOnePiece(outline);
  let cx = 0;
  let cy = 0;
  let twice = 0;
  for (let i = 0; i < points.length; i++) {
    const [x1, y1] = points[i];
    const [x2, y2] = points[(i + 1) % points.length];
    const cross = x1 * y2 - x2 * y1;
    twice += cross;
    cx += (x1 + x2) * cross;
    cy += (y1 + y2) * cross;
  }
  // (Back between -180 and 180.)
  return [((cx / (3 * twice) + 540) % 360) - 180, cy / (3 * twice)];
};
const NAMES_APART = 7; // degrees
const tooClose = ([lng1, lat1], [lng2, lat2]) => {
  const across = Math.abs(((lng1 - lng2 + 540) % 360) - 180) * Math.cos((((lat1 + lat2) / 2) * Math.PI) / 180);
  return Math.hypot(across, lat1 - lat2) < NAMES_APART;
};
const LABELS = ringsOf(countries, countries.objects.countries)
  .map((country) => {
    const biggest = country.polygons.map((polygon) => polygon[0]).sort((a, b) => area(b) - area(a))[0];
    const total = country.polygons.reduce((sum, polygon) => sum + area(polygon[0]), 0);
    return biggest ? { name: SHORT[country.properties.name] ?? country.properties.name, at: middle(biggest), size: total } : null;
  })
  .filter((label) => label && label.name && label.name !== 'Antarctica' && Number.isFinite(label.at[0]))
  .sort((a, b) => b.size - a.size)
  // A name right next to a bigger country's name is left out (on the ball the two would sit on top of each other).
  .filter((label, index, all) => !all.slice(0, index).some((bigger) => tooClose(bigger.at, label.at)))
  .slice(0, 60)
  .map((label, index) => ({ name: label.name, lat: Math.round(label.at[1] * 10) / 10, lng: Math.round(label.at[0] * 10) / 10, rank: index }));

const points = LAND.reduce((sum, ring) => sum + ring.length / 2, 0);
const text = `// MADE BY scripts/make-globe-data.mjs – don't change this file by hand.
// The shapes of the land and the names of the bigger countries, for the drawn 3D globe (components/globe).
// Shapes: Natural Earth (public domain), 1:110m.

// One list per piece of land, biggest first: lng, lat, lng, lat, … in tenths of a degree. ${LAND.length} pieces, ${points} points.
export const LAND: number[][] = ${JSON.stringify(LAND)};

// The 60 biggest countries (biggest first; none right next to a bigger one's name), each with a spot inside it for its name.
export const LABELS: { name: string; lat: number; lng: number; rank: number }[] = ${JSON.stringify(LABELS)};
`;
writeFileSync(new URL('../src/components/globe/globeData.ts', import.meta.url), text);
console.log(`Wrote globeData.ts: ${LAND.length} pieces of land, ${points} points, ${LABELS.length} names, ${(text.length / 1024).toFixed(0)} KB`);
