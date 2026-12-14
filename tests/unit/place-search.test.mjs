// 📍 Places as you type (src/lib/placeSearch.ts): what is sent, and what is never offered.
import { describe, expect, it } from 'vitest';

import { loadLibrary } from './libHarness.mjs';

const lib = loadLibrary('placeSearch', {});
const feature = (properties) => ({ properties });

describe('what leaves the phone', () => {
  it('only the letters typed and where you are rounded to about 10 km', () => {
    const url = lib.searchUrl('Kel so', { latitude: 43.51234, longitude: -79.88321 });
    expect(url).toBe('https://photon.komoot.io/api/?q=Kel%20so&limit=30&lang=en&lat=43.5&lon=-79.9');
    expect(lib.searchUrl('T', null)).toBe('https://photon.komoot.io/api/?q=T&limit=30&lang=en');
  });
});

describe('the list', () => {
  it('a place shows with its town; a city shows on its own with where it is underneath', () => {
    const hits = lib.placeHits({
      features: [
        feature({ name: 'CN Tower', osm_key: 'tourism', osm_value: 'attraction', type: 'house', city: 'Toronto', state: 'Ontario', country: 'Canada' }),
        feature({ name: 'Kelso Beach', osm_key: 'leisure', osm_value: 'beach_resort', type: 'other', city: 'Milton', state: 'Ontario', country: 'Canada' }),
        feature({ name: 'Toronto', osm_key: 'place', osm_value: 'city', type: 'city', state: 'Ontario', country: 'Canada' }),
      ],
    });
    expect(JSON.parse(JSON.stringify(hits))).toEqual([
      { place: 'Kelso Beach · Milton', detail: 'Milton, Ontario, Canada' },
      { place: 'Toronto', detail: 'Ontario, Canada' },
    ]);
  });
  it('never addresses, streets, schools, daycares, playgrounds, hospitals or clinics – and no repeats', () => {
    const hits = lib.placeHits({
      features: [
        feature({ name: '12 Main Street', type: 'house', city: 'Milton' }),
        feature({ name: 'Main Street', osm_key: 'highway', osm_value: 'residential', type: 'street', city: 'Milton' }),
        feature({ name: 'Milton Public', osm_key: 'amenity', osm_value: 'school', type: 'other', city: 'Milton' }),
        feature({ name: 'Little Stars', osm_key: 'amenity', osm_value: 'kindergarten', type: 'other', city: 'Milton' }),
        feature({ name: 'Sunny Park', osm_key: 'leisure', osm_value: 'playground', type: 'other', city: 'Milton' }),
        feature({ name: 'Milton District', osm_key: 'amenity', osm_value: 'hospital', type: 'other', city: 'Milton' }),
        feature({ name: 'Walk-in', osm_key: 'amenity', osm_value: 'clinic', type: 'other', city: 'Milton' }),
        feature({ name: 'Oak High School', osm_key: 'building', osm_value: 'yes', type: 'other', city: 'Milton' }),
        feature({ name: 'Milton', osm_key: 'place', osm_value: 'town', type: 'city', country: 'Canada' }),
        feature({ name: 'Milton', osm_key: 'place', osm_value: 'town', type: 'city', country: 'Canada' }),
        feature({ name: '' }),
      ],
    });
    expect(hits.map((hit) => hit.place)).toEqual(['Milton']);
  });
  it('a strange answer gives an empty list, and never more than 15', () => {
    expect(lib.placeHits(null)).toEqual([]);
    expect(lib.placeHits({ features: 'nope' })).toEqual([]);
    const many = { features: Array.from({ length: 40 }, (_, i) => feature({ name: `Town ${i}`, type: 'city' })) };
    expect(lib.placeHits(many)).toHaveLength(15);
  });
});

describe('searching', () => {
  it('nothing typed: no search; no signal: an empty list', async () => {
    const asked = [];
    const offline = loadLibrary('placeSearch', { globals: { AbortController, setTimeout, clearTimeout, fetch: async (url) => { asked.push(url); throw new Error('offline'); } } });
    expect(await offline.searchPlaces('   ', null)).toEqual([]);
    expect(asked).toEqual([]);
    expect(await offline.searchPlaces('Tor', null)).toEqual([]);
    expect(asked).toHaveLength(1);
  });
  it('a good answer comes back as the list', async () => {
    const online = loadLibrary('placeSearch', {
      globals: { AbortController, setTimeout, clearTimeout, fetch: async () => ({ ok: true, json: async () => ({ features: [feature({ name: 'Toronto', type: 'city', country: 'Canada' })] }) }) },
    });
    expect((await online.searchPlaces('Tor', { latitude: 1, longitude: 2 })).map((hit) => hit.place)).toEqual(['Toronto']);
  });
});
