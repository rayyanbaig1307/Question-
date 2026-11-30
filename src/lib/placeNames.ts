// ---------------------------------------------------------------------------
// World map 🌍: the names of places. Nothing in here talks to a phone or a server (it's all plain rules), so the
// tests can run every line.
//
// - The big title on the map: "Earth" when zoomed all the way out, then the country, then the city.
// - Which spots a check-in 📍 may offer: "Just the area" always, and the one place name the phone gives – but
//   never a street address, and never a school, daycare, playground or hospital. The server checks the same thing
//   again (private.check_in_place_ok in 20270113000000_check_ins.sql; tests/unit/place-names.test.mjs keeps the
//   two the same).
// ---------------------------------------------------------------------------

// What the phone's own place lookup gives back for a spot (expo-location's reverse geocode).
export type PlaceParts = {
  name?: string | null;
  street?: string | null;
  streetNumber?: string | null;
  district?: string | null;
  city?: string | null;
  subregion?: string | null;
  region?: string | null;
  country?: string | null;
};

export const EARTH = 'Earth';

// How far out the map is zoomed, from how many degrees of latitude fit on the screen.
export type MapLevel = 'earth' | 'country' | 'city';
const EARTH_FROM = 45;
const COUNTRY_FROM = 3;
export function mapLevel(latitudeDelta: number): MapLevel {
  if (!(latitudeDelta < EARTH_FROM)) return 'earth';
  return latitudeDelta >= COUNTRY_FROM ? 'country' : 'city';
}

const clean = (value: string | null | undefined) => (value ?? '').replace(/\s+/g, ' ').trim();

// The city (or the nearest thing to one the phone knows).
export function cityOf(place: PlaceParts | null | undefined): string | null {
  return clean(place?.city) || clean(place?.subregion) || clean(place?.region) || null;
}

// The area a check-in shows: the neighbourhood if the phone knows one, otherwise the city.
export function areaOf(place: PlaceParts | null | undefined): string | null {
  return clean(place?.district) || cityOf(place);
}

// The map's title for this zoom level. Nothing found for it: the last title stays (a failed lookup never blanks it).
export function titleFor(level: MapLevel, place: PlaceParts | null | undefined, last: string): string {
  if (level === 'earth') return EARTH;
  if (!place) return last;
  const country = clean(place.country);
  if (level === 'country') return country || last;
  return cityOf(place) || country || last;
}

// The place lookup is only asked after the map has stopped, and at most once every 1.5 seconds.
export const LOOKUP_GAP_MS = 1500;
// How long to wait before asking (0 = ask now), given when the last lookup was started.
export function lookupWait(lastAskedAt: number, now: number, gap = LOOKUP_GAP_MS): number {
  return Math.max(0, lastAskedAt + gap - now);
}

// ---- Check-in spots ---------------------------------------------------------------------------------------------

// A street address: it starts with a house number (or a unit sign), or has "12 Main St" in it.
const ADDRESS_START = /^\s*[0-9#]/;
const ADDRESS_INSIDE =
  /[0-9]+\s+\S+(\s+\S+)?\s+(st|street|ave|avenue|av|rd|road|blvd|boulevard|dr|drive|ln|lane|ct|court|cres|crescent|way|pl|place|pkwy|parkway|hwy|highway|rue|chemin)([^a-z]|$)/;
const UNIT = /(^|[^a-z])(apt|apartment|unit|suite)\s*#?\s*[0-9]/;
// Places for children, and places where people are unwell.
const NOT_A_SPOT =
  /(^|[^a-zà-ÿ])(school|schools|elementary|kindergarten|preschool|pre-school|daycare|day care|childcare|child care|nursery|playground|play ground|hospital|clinic|medical|emergency|hospice|shelter|école|ecole|garderie|hôpital|hopital|clinique)([^a-zà-ÿ]|$)/;

// May this name be offered as a check-in spot? (The same rule as the server's.)
export function placeOk(name: string | null | undefined): boolean {
  const place = name ?? '';
  if (place.trim() === '') return false;
  const lower = place.toLowerCase();
  return !ADDRESS_START.test(place) && !ADDRESS_INSIDE.test(lower) && !UNIT.test(lower) && !NOT_A_SPOT.test(lower);
}

export const PLACE_MAX = 60;

// One choice in "Change spot". `place` is nothing for "Just the area".
export type Spot = { place: string | null; area: string; city: string | null };

// The words under the shutter and in the lists: "Kelso Beach · Milton", or just "Milton".
export function spotWords(spot: Pick<Spot, 'place' | 'area'>): string {
  return spot.place ? `${spot.place} · ${spot.area}` : spot.area;
}

// The spots a check-in can pick from, best first. Always ends with the area(s) on their own ("Just the area").
// - The phone's own name for the spot, if it's a real place: not an address, not the street, not just the area
//   again, and not a school, daycare, playground or hospital. Never for under-18s.
// - The neighbourhood, then the city.
// Nothing known about where you are: no choices (the screen then says it couldn't find where you are).
export function spotChoices(place: PlaceParts | null | undefined, adult: boolean): Spot[] {
  const city = cityOf(place);
  const area = areaOf(place);
  if (!area) return [];
  const choices: Spot[] = [];
  const name = clean(place?.name);
  const street = clean(place?.street);
  const same = (a: string, b: string | null) => !!b && a.toLowerCase() === b.toLowerCase();
  const isStreet = !!street && name.toLowerCase().includes(street.toLowerCase());
  if (adult && name && name.length <= PLACE_MAX && placeOk(name) && !isStreet && !same(name, area) && !same(name, city)
      && !same(name, clean(place?.region) || null) && !same(name, clean(place?.country) || null)) {
    choices.push({ place: name, area, city });
  }
  choices.push({ place: null, area, city });
  if (city && !same(city, area)) choices.push({ place: null, area: city, city });
  return choices;
}
