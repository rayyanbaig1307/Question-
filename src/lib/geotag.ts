import { findHere } from './checkIns';
import { checkClean } from './cleanWords';
import { placeOk, spotWords } from './placeNames';
import type { Near } from './placeSearch';
import { fetchLocationSettings } from './worldMap';

// ---------------------------------------------------------------------------
// Geotags 📍 (the owner, 14 Dec 2026): a place on a post (shown under your name) or on a peek (as a sticker).
//
// The places come from the same safe list as check-ins (lib/placeNames.ts): the area always ("Milton"), and for
// adults the one place name the phone knows ("Kelso Beach · Milton") – never a street address, a school, a daycare,
// a playground or a hospital. Under 18 (or no birthday saved): only the area.
// Where the phone is is only read when you tap "Add location", and only the words are kept – never the spot.
// The server checks a post's place again (supabase/migrations/20270207000000_post_places.sql).
// ---------------------------------------------------------------------------

export const PLACE_MOST = 80;

export type PlaceSearch =
  | { kind: 'ready'; places: string[]; adult: boolean; near: Near }
  // Peekaboo may not use the location (the phone said no).
  | { kind: 'no-permission' }
  // The phone couldn't say where it is, or knows no name for it.
  | { kind: 'not-found'; near?: Near };

// The places you can pick from where you are now. Asks for the phone's location permission if it wasn't answered.
export async function findPlacesHere(): Promise<PlaceSearch> {
  try {
    const adult = (await fetchLocationSettings().catch(() => null))?.canChoose === true;
    const here = await findHere(adult, true);
    if (!here || here === 'ask-first') return { kind: 'no-permission' };
    const places = placeChoices(here.choices.map(spotWords), adult);
    const near = { latitude: here.latitude, longitude: here.longitude };
    return places.length > 0 ? { kind: 'ready', places, adult, near } : { kind: 'not-found', near };
  } catch {
    return { kind: 'not-found' };
  }
}

// Tidies the list: one line each, no repeats, not too long; only areas for under-18s (the server's rule too).
export function placeChoices(words: string[], adult: boolean): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const word of words) {
    const place = word.replace(/\s+/g, ' ').trim();
    if (!place || place.length > PLACE_MOST || seen.has(place)) continue;
    if (!adult && place.includes('·')) continue;
    seen.add(place);
    out.push(place);
  }
  return out;
}

// The words shown when no place could be found.
export function placeProblem(search: Exclude<PlaceSearch, { kind: 'ready' }>): string {
  return search.kind === 'no-permission'
    ? 'Peekaboo can’t see where you are. You can allow it in your phone’s Settings → Peekaboo → Location.'
    : 'Couldn’t find a place name here. Try again in a moment.';
}

// 18 or over (with a birthday saved): may type their own place. Under-18s pick from their area only.
export async function canTypePlace(): Promise<boolean> {
  return (await fetchLocationSettings().catch(() => null))?.canChoose === true;
}

// A typed place, tidied: one line, single spaces.
export function tidyPlace(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

// What's wrong with a typed place, or null when it can be used. The server checks a post's place the same way.
export function typedPlaceProblem(text: string): string | null {
  const place = tidyPlace(text);
  if (!place) return 'Type a place first.';
  if (place.length > PLACE_MOST) return `That's too long – keep it under ${PLACE_MOST} letters.`;
  if (place.includes('·')) return 'Please leave out the “·” dot.';
  if (!placeOk(place)) return 'That can’t be shown – no street addresses, schools, playgrounds or hospitals. Try the area instead.';
  return checkClean(place, 'name');
}
