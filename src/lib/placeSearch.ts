import { placeOk } from './placeNames';

// ---------------------------------------------------------------------------
// 📍 Places as you type (the owner, 14 Dec 2026: "when a person types in location, a lot of presets come that are
// close to the location … every single location that starts with that letter").
//
// The search is Photon (photon.komoot.io – free, made by komoot from OpenStreetMap, built for search-as-you-type).
// What leaves the phone: only the letters typed, and – to put close places first – where you are rounded to about
// 10 km (one decimal place). Never your exact spot. Only for people 18 and over (under-18s can't type a place).
// Nothing that can't be shown comes back: no house addresses or streets, no schools, daycares, playgrounds,
// hospitals or clinics (the same rule as check-ins – lib/placeNames.ts – and the server checks a post's place again).
// ---------------------------------------------------------------------------

export type PlaceHit = {
  // What goes on the post: "CN Tower · Toronto", or just "Toronto".
  place: string;
  // The small line under it: "Ontario, Canada".
  detail: string;
};

export type Near = { latitude: number; longitude: number };

const SEARCH_URL = 'https://photon.komoot.io/api/';
const MOST = 15;
const WAIT_MS = 6000;

// Kinds of places never offered (OpenStreetMap's names for them).
const NEVER = new Set([
  'school',
  'kindergarten',
  'childcare',
  'college',
  'playground',
  'hospital',
  'clinic',
  'doctors',
  'dentist',
  'social_facility',
  'shelter',
  'prison',
]);
// Addresses and streets are never offered either.
const NOT_A_PLACE = new Set(['house', 'street']);
const AREA_TYPES = new Set(['city', 'district', 'locality', 'county', 'state', 'country']);

// Where you are, rounded to about 10 km before it leaves the phone.
export function roughly(near: Near): Near {
  return { latitude: Math.round(near.latitude * 10) / 10, longitude: Math.round(near.longitude * 10) / 10 };
}

export function searchUrl(query: string, near: Near | null): string {
  const parts = [`q=${encodeURIComponent(query)}`, `limit=${MOST * 2}`, 'lang=en'];
  if (near) {
    const { latitude, longitude } = roughly(near);
    parts.push(`lat=${latitude}`, `lon=${longitude}`);
  }
  return `${SEARCH_URL}?${parts.join('&')}`;
}

type Props = {
  name?: string;
  type?: string;
  osm_key?: string;
  osm_value?: string;
  city?: string;
  district?: string;
  locality?: string;
  county?: string;
  state?: string;
  country?: string;
};

const clean = (text: unknown) => (typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '');

// Turns Photon's answer into the list shown: safe places only, no repeats, at most 15.
export function placeHits(answer: unknown): PlaceHit[] {
  const features = (answer as { features?: { properties?: Props }[] } | null)?.features;
  if (!Array.isArray(features)) return [];
  const seen = new Set<string>();
  const hits: PlaceHit[] = [];
  for (const feature of features) {
    const props = feature?.properties ?? {};
    const name = clean(props.name);
    if (!name) continue;
    if (NOT_A_PLACE.has(clean(props.type)) || NEVER.has(clean(props.osm_value)) || clean(props.osm_key) === 'highway') continue;
    const town = clean(props.city) || clean(props.locality) || clean(props.district) || clean(props.county);
    const isArea = AREA_TYPES.has(clean(props.type)) || clean(props.osm_key) === 'place' || clean(props.osm_key) === 'boundary';
    const place = !isArea && town && town.toLowerCase() !== name.toLowerCase() ? `${name} · ${town}` : name;
    if (place.length > 80 || !placeOk(name) || !placeOk(town || name) || seen.has(place.toLowerCase())) continue;
    seen.add(place.toLowerCase());
    const where = [isArea ? '' : town, clean(props.state), clean(props.country)].filter(
      (part, index, all) => part && part !== name && all.indexOf(part) === index,
    );
    hits.push({ place, detail: where.join(', ') });
    if (hits.length >= MOST) break;
  }
  return hits;
}

// Places that start with (or contain) what was typed, closest first. Nothing on a problem (no signal etc.).
export async function searchPlaces(query: string, near: Near | null): Promise<PlaceHit[]> {
  const words = query.replace(/\s+/g, ' ').trim();
  if (!words) return [];
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), WAIT_MS);
  try {
    const response = await fetch(searchUrl(words, near), { signal: stop.signal });
    if (!response.ok) return [];
    return placeHits(await response.json());
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}
