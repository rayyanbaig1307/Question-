// ---------------------------------------------------------------------------
// The sums behind the drawn 3D globe 🌍 (components/globe). Nothing here draws: it only works out where things are.
// Every function is plain arithmetic and marked 'worklet', so the globe's drawing thread can run it – and so can the
// tests (tests/unit/globe-math.test.mjs).
//
// The globe is a ball seen from far away. `lat0`/`lng0` is the place facing you (the middle of the ball). A spot on
// the ball lands on a flat round disc: x to the right, y UP, both from -1 to 1 (1 = the ball's edge). `z` says how
// much it faces you: above 0 it's on the front, below 0 it's round the back.
// ---------------------------------------------------------------------------

const RAD = Math.PI / 180;

// The place that faces you can tilt this far up or down (never right over a pole: the ball would seem to flip).
export const MOST_TILT = 75;
// How much bigger or smaller the ball can be pinched.
export const SMALLEST = 0.75;
export const BIGGEST = 2.6;

export function clampTilt(lat: number): number {
  'worklet';
  return Math.max(-MOST_TILT, Math.min(MOST_TILT, lat));
}

export function clampSize(scale: number): number {
  'worklet';
  return Math.max(SMALLEST, Math.min(BIGGEST, scale));
}

// A longitude back between -180 and 180 (the ball can be spun round and round).
export function wrapLng(lng: number): number {
  'worklet';
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

// Where a place is on the disc when `lat0`/`lng0` faces you.
export function onGlobe(lat: number, lng: number, lat0: number, lng0: number): { x: number; y: number; z: number } {
  'worklet';
  const cosLat = Math.cos(lat * RAD);
  const x = cosLat * Math.sin((lng - lng0) * RAD);
  const y1 = Math.sin(lat * RAD);
  const z1 = cosLat * Math.cos((lng - lng0) * RAD);
  const sinTilt = Math.sin(lat0 * RAD);
  const cosTilt = Math.cos(lat0 * RAD);
  return { x, y: y1 * cosTilt - z1 * sinTilt, z: y1 * sinTilt + z1 * cosTilt };
}

// The other way round: which place is under a spot on the disc (x right, y up, -1…1)? Nothing (null) off the ball.
export function placeAt(x: number, y: number, lat0: number, lng0: number): { latitude: number; longitude: number } | null {
  'worklet';
  const inside = 1 - x * x - y * y;
  if (!(inside >= 0)) return null;
  const z = Math.sqrt(inside);
  const sinTilt = Math.sin(lat0 * RAD);
  const cosTilt = Math.cos(lat0 * RAD);
  const y1 = y * cosTilt + z * sinTilt;
  const z1 = -y * sinTilt + z * cosTilt;
  return {
    latitude: Math.asin(Math.max(-1, Math.min(1, y1))) / RAD,
    longitude: wrapLng(lng0 + Math.atan2(x, z1) / RAD),
  };
}

// Dragging the ball: a finger that moves `dx`/`dy` points on a ball `radius` points big turns it so the spot under
// the finger follows it. Gives the new place facing you.
export function dragged(lat0: number, lng0: number, dx: number, dy: number, radius: number): { lat0: number; lng0: number } {
  'worklet';
  const perPoint = 1 / (Math.max(1, radius) * RAD);
  return { lat0: clampTilt(lat0 + dy * perPoint), lng0: lng0 - dx * perPoint };
}

// The land's outlines as points on the ball (x, y, z for each point, one after the other), worked out once.
// `rings`: lng, lat, lng, lat, … in tenths of a degree (components/globe/globeData.ts).
// Every outline is made to go the same way round (anticlockwise on a map, so the land is on its left):
// outlineOnDisc counts on that.
export function landOnBall(rings: number[][]): number[][] {
  return rings.map((ring) => {
    // Which way round it goes on a flat map (twice its area; below 0 = clockwise). An outline that crosses the line
    // in the Pacific where +180° meets -180° is put back in one piece first (its longitudes then go past 180).
    const count = Math.floor(ring.length / 2);
    const across: number[] = [];
    let shift = 0;
    for (let i = 0; i < count; i++) {
      if (i > 0) {
        const step = ring[i * 2] - ring[(i - 1) * 2];
        if (step > 1800) shift -= 3600;
        if (step < -1800) shift += 3600;
      }
      across.push(ring[i * 2] + shift);
    }
    let twice = 0;
    for (let i = 0; i < count; i++) {
      const next = (i + 1) % count;
      twice += across[i] * ring[next * 2 + 1] - across[next] * ring[i * 2 + 1];
    }
    const points: number[] = [];
    for (let step = 0; step < count; step++) {
      const i = twice < 0 ? count - 1 - step : step;
      const lng = (ring[i * 2] / 10) * RAD;
      const lat = (ring[i * 2 + 1] / 10) * RAD;
      points.push(Math.cos(lat) * Math.sin(lng), Math.sin(lat), Math.cos(lat) * Math.cos(lng));
    }
    return points;
  });
}

// The short way round from one angle to another (between -half a turn and +half a turn).
function shortTurn(from: number, to: number): number {
  'worklet';
  let turn = to - from;
  while (turn > Math.PI) turn -= 2 * Math.PI;
  while (turn < -Math.PI) turn += 2 * Math.PI;
  return turn;
}

// The ball's edge is drawn in steps of about 5°.
const EDGE_STEP = 0.09;

// One outline of land as it shows on the disc right now: x, y, x, y, … (y up, 1 = the ball's edge), to be filled in
// as one closed shape (the normal "winding" way).
// The part round the back is cut off where the outline goes over the ball's edge, and the outline then follows
// the edge to where it comes back to the front – so land that is half round the back ends neatly at the edge.
// Nothing (an empty list) when all of it is round the back.
//
// Which way round the edge? The same way the hidden part of the outline goes round the middle of the ball. That
// is right unless the land covers the spot exactly behind the middle of the ball (the far side of the Earth from
// where you look): then the shape would come out inside-out (sea filled in, land left empty). That case is
// noticed – the whole outline then goes once round the ball's middle the "wrong" way – and one full lap of the
// edge is added, which turns it the right way out again.
//
// `points`: x, y, z for each point, going anticlockwise (landOnBall). `sinTurn`/`cosTurn`: of lng0.
// `sinTilt`/`cosTilt`: of lat0 (worked out once per drawing, not per point).
// `into`/`scratch` (optional): two lists to use again and again, so drawing every frame doesn't make new ones.
export function outlineOnDisc(points: number[], sinTurn: number, cosTurn: number, sinTilt: number, cosTilt: number, into?: number[], scratch?: number[]): number[] {
  'worklet';
  const count = Math.floor(points.length / 3);
  const out: number[] = into ?? [];
  out.length = 0;
  if (count < 3) return out;
  // Every point turned to how the ball faces now, and the first one that is on the front.
  const spun: number[] = scratch ?? [];
  let first = -1;
  for (let i = 0; i < count; i++) {
    const X = points[i * 3];
    const Y = points[i * 3 + 1];
    const Z = points[i * 3 + 2];
    const z1 = X * sinTurn + Z * cosTurn;
    spun[i * 3] = X * cosTurn - Z * sinTurn;
    spun[i * 3 + 1] = Y * cosTilt - z1 * sinTilt;
    const z = Y * sinTilt + z1 * cosTilt;
    spun[i * 3 + 2] = z;
    if (first < 0 && z >= 0) first = i;
  }
  if (first < 0) return out;

  out.push(spun[first * 3], spun[first * 3 + 1]);
  let wasFront = true;
  // The angle (seen from the ball's middle) the outline is at now, and how far round the middle it has gone in
  // all. While it is round the back: the angle where it left the front, and how far round it has gone since.
  let nowAt = Math.atan2(spun[first * 3 + 1], spun[first * 3]);
  let allTurned = 0;
  let leftAt = 0;
  let turned = 0;
  // Where in `out` the first spot on the edge is (a full lap of the edge starts there, if one is needed).
  let lapAt = -1;
  let lapAngle = 0;
  for (let k = 1; k <= count; k++) {
    const i = ((first + k) % count) * 3;
    const p = ((first + k - 1) % count) * 3;
    const x = spun[i];
    const y = spun[i + 1];
    const z = spun[i + 2];
    const front = z >= 0;
    if (front !== wasFront) {
      // Over the edge between the last point and this one: the spot on the edge where it happens.
      const pz = spun[p + 2];
      const part = pz === z ? 0 : pz / (pz - z);
      const ex = spun[p] + (x - spun[p]) * part;
      const ey = spun[p + 1] + (y - spun[p + 1]) * part;
      const crossing = Math.hypot(ex, ey) > 1e-6 ? Math.atan2(ey, ex) : nowAt;
      const step = shortTurn(nowAt, crossing);
      allTurned += step;
      nowAt = crossing;
      if (wasFront) {
        out.push(Math.cos(crossing), Math.sin(crossing));
        if (lapAt < 0) {
          lapAt = out.length;
          lapAngle = crossing;
        }
        leftAt = crossing;
        turned = 0;
      } else {
        turned += step;
        const steps = Math.floor(Math.abs(turned) / EDGE_STEP);
        for (let s = 1; s <= steps; s++) {
          const angle = leftAt + (turned * s) / (steps + 1);
          out.push(Math.cos(angle), Math.sin(angle));
        }
        out.push(Math.cos(crossing), Math.sin(crossing));
      }
    }
    if (Math.hypot(x, y) > 1e-6) {
      const angle = Math.atan2(y, x);
      const step = shortTurn(nowAt, angle);
      allTurned += step;
      // Round the back: only follow which way it goes round the edge.
      if (!front) turned += step;
      nowAt = angle;
    }
    if (front) out.push(x, y);
    wasFront = front;
  }
  // Once round the ball's middle clockwise: the land covers the far side of the ball. One full lap of the edge
  // (anticlockwise, from the first spot on the edge and back to it) puts the shape the right way out.
  if (lapAt >= 0 && allTurned < -Math.PI) {
    const laps = Math.ceil((2 * Math.PI) / EDGE_STEP);
    const lap: number[] = [];
    for (let s = 1; s <= laps; s++) {
      const angle = lapAngle + (2 * Math.PI * s) / laps;
      lap.push(Math.cos(angle), Math.sin(angle));
    }
    out.splice(lapAt, 0, ...lap);
  }
  return out;
}

// The thin grid lines on the ball (every 30°), as points on the ball: x, y, z, … – one list per line.
export function gridOnBall(): number[][] {
  const lines: number[][] = [];
  const spot = (lat: number, lng: number) => [Math.cos(lat * RAD) * Math.sin(lng * RAD), Math.sin(lat * RAD), Math.cos(lat * RAD) * Math.cos(lng * RAD)];
  // Lines from pole to pole…
  for (let lng = -180; lng < 180; lng += 30) {
    const line: number[] = [];
    for (let lat = -90; lat <= 90; lat += 6) line.push(...spot(lat, lng));
    lines.push(line);
  }
  // …and rings round the ball.
  for (let lat = -60; lat <= 60; lat += 30) {
    const line: number[] = [];
    for (let lng = -180; lng <= 180; lng += 6) line.push(...spot(lat, lng));
    lines.push(line);
  }
  return lines;
}

// One grid line as it shows on the disc: x, y, front (1 or 0) for each point. (Only the front is drawn.)
export function lineOnDisc(points: number[], sinTurn: number, cosTurn: number, sinTilt: number, cosTilt: number, into?: number[]): number[] {
  'worklet';
  const out: number[] = into ?? [];
  out.length = 0;
  for (let i = 0; i + 2 < points.length; i += 3) {
    const X = points[i];
    const Y = points[i + 1];
    const Z = points[i + 2];
    const z1 = X * sinTurn + Z * cosTurn;
    out.push(X * cosTurn - Z * sinTurn, Y * cosTilt - z1 * sinTilt, Y * sinTilt + z1 * cosTilt >= 0 ? 1 : 0);
  }
  return out;
}

// People who are close together share one bubble on the ball (a whole city is only a few points wide there).
// Greedy: each person joins the first bubble within `within` degrees, or starts a new one. The order is kept, so
// put the most important person (you) first.
export function groupNearby<T extends { latitude: number; longitude: number }>(people: T[], within = 7): { latitude: number; longitude: number; people: T[] }[] {
  const groups: { latitude: number; longitude: number; people: T[] }[] = [];
  for (const person of people) {
    const near = groups.find((group) => {
      const up = Math.abs(group.latitude - person.latitude);
      const across = Math.abs(wrapLng(group.longitude - person.longitude)) * Math.cos(person.latitude * RAD);
      return up <= within && across <= within;
    });
    if (near) near.people.push(person);
    else groups.push({ latitude: person.latitude, longitude: person.longitude, people: [person] });
  }
  return groups;
}

// Which country names show: fewer when the ball is small, all of them once it is pinched bigger.
// `rank`: 0 = the biggest country.
export function nameShows(rank: number, scale: number): boolean {
  'worklet';
  return rank < (scale >= 1.7 ? 60 : scale >= 1.25 ? 40 : 22);
}

// How see-through something on the ball is: gone round the back, fading in near the edge, solid facing you.
export function facing(z: number): number {
  'worklet';
  return Math.max(0, Math.min(1, (z - 0.12) / 0.2));
}

// The stars behind the ball: the same ones every time (made from a fixed recipe, not from chance).
// Each star: x and y from 0 to 1 across the screen, and its size.
export function stars(count: number): { x: number; y: number; size: number }[] {
  const made: { x: number; y: number; size: number }[] = [];
  let seed = 20261130;
  const next = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  for (let i = 0; i < count; i++) made.push({ x: next(), y: next(), size: 0.5 + next() * 1.3 });
  return made;
}
