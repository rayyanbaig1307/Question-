// The small map on the Plans tab (MapPreviewCard.tsx and its web twin) AND the Friend Map's first zoom
// (src/app/(app)/map.tsx): where the map is centred and how far it is zoomed.
// Plain code with no imports, so the cards, the Friend Map and the tests all use the same rules.
//
// The owner (18 Dec 2026): "zoomed to my city … not the whole Earth". So the map is ALWAYS city-sized, never a fit
// of everyone (friends in two countries would make that a continent):
//   1. my own saved spot (only there while I share my location),
//   2. else where the phone is – only if Peekaboo may already use the location (lib/worldMap.ts whereAmI never asks),
//   3. else the friend who has the most other friends close by (the biggest group), the newest spot on a tie.
// With none of these there is nobody on the map: the card says so instead of drawing a map.

export type MapSpot = { user_id: string; latitude: number; longitude: number; updated_at: string; rough?: boolean };
export type MapCentre = { latitude: number; longitude: number; from: 'mine' | 'phone' | 'friends' };

// About a city across (roughly 13 km from top to bottom).
export const CITY_DELTA = 0.12;
// Friends closer than this count as "close by" when picking the biggest group.
export const NEARBY_KM = 50;

// The friends who share their spot (never me).
export function friendSpots<T extends MapSpot>(spots: readonly T[] | null | undefined, me: string): T[] {
  return (spots ?? []).filter((spot) => spot.user_id !== me && Number.isFinite(spot.latitude) && Number.isFinite(spot.longitude));
}

// Distance between two spots in km (good enough for "close by").
export function kmBetween(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLon = (b.longitude - a.longitude) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Where the small map is centred (see the top of this file), or null when there is nothing to show.
export function previewCentre(
  spots: readonly MapSpot[] | null | undefined,
  me: string,
  phone: { latitude: number; longitude: number } | null,
): MapCentre | null {
  const mine = (spots ?? []).find((spot) => spot.user_id === me);
  if (mine) return { latitude: mine.latitude, longitude: mine.longitude, from: 'mine' };
  if (phone && Number.isFinite(phone.latitude) && Number.isFinite(phone.longitude)) {
    return { latitude: phone.latitude, longitude: phone.longitude, from: 'phone' };
  }
  const friends = friendSpots(spots, me);
  if (friends.length === 0) return null;
  let best = friends[0];
  let bestCount = -1;
  for (const spot of friends) {
    const count = friends.filter((other) => kmBetween(spot, other) <= NEARBY_KM).length;
    const newer = Date.parse(spot.updated_at) > Date.parse(best.updated_at);
    if (count > bestCount || (count === bestCount && newer)) {
      best = spot;
      bestCount = count;
    }
  }
  return { latitude: best.latitude, longitude: best.longitude, from: 'friends' };
}

// 🏙️ The Friend Map (map.tsx) opens on about a city around the centre: this many degrees each way (about 25 km
// across). Two corners of that box are fitted above the card at the bottom, so the centre is in the middle of the
// map you can see.
export const MY_AREA_HALF = 0.12;
export function areaAround(spot: { latitude: number; longitude: number }): { latitude: number; longitude: number }[] {
  return [
    { latitude: spot.latitude + MY_AREA_HALF, longitude: spot.longitude - MY_AREA_HALF },
    { latitude: spot.latitude - MY_AREA_HALF, longitude: spot.longitude + MY_AREA_HALF },
  ];
}

// With nobody at all (no spot of mine, no phone position, no friends on the map), the Friend Map still shows a
// city – never the whole Earth (the owner, 19 Dec 2026). London is just a well-known city to look at until there is
// someone to show; it says nothing about where you are.
export const NEUTRAL_CITY = { latitude: 51.5074, longitude: -0.1278 };
export const NEUTRAL_REGION = {
  latitude: NEUTRAL_CITY.latitude,
  longitude: NEUTRAL_CITY.longitude,
  latitudeDelta: MY_AREA_HALF * 2,
  longitudeDelta: MY_AREA_HALF * 2,
};

// The map's region: always city-sized around the centre.
export function previewRegion(centre: { latitude: number; longitude: number }) {
  return { latitude: centre.latitude, longitude: centre.longitude, latitudeDelta: CITY_DELTA, longitudeDelta: CITY_DELTA };
}

// "1 friend on the map" / "4 friends on the map"
export function onMapWords(count: number): string {
  return count === 1 ? '1 friend on the map' : `${count} friends on the map`;
}
