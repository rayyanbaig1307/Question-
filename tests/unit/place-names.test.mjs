// World map 🌍: the names of places (src/lib/placeNames.ts). The map's title ("Earth" → country → city), how often
// the phone's place lookup may be asked, and which spots a check-in 📍 may offer. The app and the database
// (private.check_in_place_ok in supabase/migrations/20270113000000_check_ins.sql) must agree on which names are
// fine as a spot – otherwise the app offers a place the server then quietly drops. Runs locally in PGlite; no live
// project.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLocalDatabase } from '../database/local-db.mjs';
import { loadLibrary } from './libHarness.mjs';

let db;
let names;
beforeAll(async () => {
  names = loadLibrary('placeNames');
  db = await createLocalDatabase();
});
afterAll(async () => { await db?.close(); });

const milton = { name: 'Kelso Beach', street: 'Kelso Rd', district: 'Old Milton', city: 'Milton', region: 'Ontario', country: 'Canada' };

describe('the map title', () => {
  it('is "Earth" zoomed all the way out, then the country, then the city', () => {
    expect([200, 120, 45, 44, 3, 2.9, 0.05].map(names.mapLevel)).toEqual(['earth', 'earth', 'earth', 'country', 'country', 'city', 'city']);
    expect(names.mapLevel(NaN)).toBe('earth');
    expect(names.titleFor('earth', milton, 'Milton')).toBe('Earth');
    expect(names.titleFor('country', milton, 'Earth')).toBe('Canada');
    expect(names.titleFor('city', milton, 'Canada')).toBe('Milton');
  });
  it('keeps the last name when the lookup fails or knows nothing', () => {
    expect(names.titleFor('city', null, 'Milton')).toBe('Milton');
    expect(names.titleFor('country', { city: 'Milton' }, 'Earth')).toBe('Earth');
    // No city: the region, then the country.
    expect(names.titleFor('city', { region: 'Ontario', country: 'Canada' }, 'Earth')).toBe('Ontario');
    expect(names.titleFor('city', { country: 'Canada' }, 'Earth')).toBe('Canada');
    expect(names.titleFor('city', {}, 'Canada')).toBe('Canada');
  });
  it('asks the place lookup at most once every 1.5 seconds', () => {
    expect(names.LOOKUP_GAP_MS).toBe(1500);
    expect(names.lookupWait(0, 10_000)).toBe(0);
    expect(names.lookupWait(10_000, 10_400)).toBe(1100);
    expect(names.lookupWait(10_000, 11_500)).toBe(0);
    expect(names.lookupWait(10_000, 99_000)).toBe(0);
  });
});

describe('check-in spots', () => {
  const dropped = ['123 Main St', '55 Ontario Street South', 'Unit 4, Derry Rd', 'Apt 12 Maple Towers', '#204', 'Milton District High School',
    'Sunny Day Care', 'Little Stars Daycare', 'Optimist Park Playground', 'Milton District Hospital', 'Walk-in Clinic',
    'École élémentaire Saint-Nicolas', 'Hôpital général', 'Kids Zone Preschool', 'at 9 Elm Rd tonight', 'SCHOOL of Rock', 'Emergency Room',
    'Women\'s Shelter', '7-Eleven', '', '   '];
  const kept = ['Rattlesnake Point', 'Milton Mall', 'Tim Hortons', 'Pearson Airport', 'Kelso Beach', 'The 6ix Café', 'Streetsville Pub',
    'Schooner Bar', 'Hospitality Lounge', 'Clinical Coffee', 'Medicine Hat Diner', 'Playa Cabana', 'Studio Fifty Four'];

  it('never an address, a school, a daycare, a playground or a hospital', () => {
    for (const place of dropped) expect([place, names.placeOk(place)]).toEqual([place, false]);
    for (const place of kept) expect([place, names.placeOk(place)]).toEqual([place, true]);
    expect(names.placeOk(null)).toBe(false);
  });

  it('the app and the database agree on every name', async () => {
    const all = [...dropped, ...kept, 'Parkway Mall', 'Rue Sainte-Catherine', '12 rue Sainte-Catherine', 'Suite 500', 'Nursery Garden Centre',
      'Day care', 'the play ground', 'Child Care Centre', 'Unit', 'Apartment 3B', 'Highway 401', 'Garderie Soleil', 'Clinique', 'Hospice Wellington'];
    const { rows } = await db.query('select p as place, private.check_in_place_ok(p) as ok from unnest($1::text[]) p', [all]);
    const different = rows.filter((row) => names.placeOk(row.place) !== row.ok).map((row) => [row.place, row.ok]);
    expect(different).toEqual([]);
  });

  it('adults get the phone\'s place, then the neighbourhood, then the city – "Just the area" is always there', () => {
    expect(names.spotChoices(milton, true)).toEqual([
      { place: 'Kelso Beach', area: 'Old Milton', city: 'Milton' },
      { place: null, area: 'Old Milton', city: 'Milton' },
      { place: null, area: 'Milton', city: 'Milton' },
    ]);
    expect(names.spotWords({ place: 'Kelso Beach', area: 'Old Milton' })).toBe('Kelso Beach · Old Milton');
    expect(names.spotWords({ place: null, area: 'Milton' })).toBe('Milton');
  });

  it('under 18: only areas, never a place name', () => {
    expect(names.spotChoices(milton, false)).toEqual([
      { place: null, area: 'Old Milton', city: 'Milton' },
      { place: null, area: 'Milton', city: 'Milton' },
    ]);
  });

  it('the phone\'s name is left out when it is an address, the street, the area again, or a school', () => {
    const only = (place) => names.spotChoices(place, true).map((spot) => spot.place);
    expect(only({ ...milton, name: '2259 Kelso Rd' })).toEqual([null, null]);
    expect(only({ ...milton, name: 'Kelso Rd' })).toEqual([null, null]);
    expect(only({ ...milton, name: 'milton' })).toEqual([null, null]);
    expect(only({ ...milton, name: 'Old Milton' })).toEqual([null, null]);
    expect(only({ ...milton, name: 'Ontario' })).toEqual([null, null]);
    expect(only({ ...milton, name: 'E. C. Drury High School' })).toEqual([null, null]);
    expect(only({ ...milton, name: 'x'.repeat(61) })).toEqual([null, null]);
    expect(only({ ...milton, name: '  Kelso   Beach ' })).toEqual(['Kelso Beach', null, null]);
  });

  it('no neighbourhood: one area. Nothing known about where you are: no choices at all', () => {
    expect(names.spotChoices({ name: 'Milton Mall', city: 'Milton' }, true)).toEqual([
      { place: 'Milton Mall', area: 'Milton', city: 'Milton' },
      { place: null, area: 'Milton', city: 'Milton' },
    ]);
    expect(names.spotChoices({ region: 'Ontario' }, false)).toEqual([{ place: null, area: 'Ontario', city: 'Ontario' }]);
    expect(names.spotChoices(null, true)).toEqual([]);
    expect(names.spotChoices({ name: 'Somewhere' }, true)).toEqual([]);
  });
});

// Posting a check-in (src/lib/checkIns.ts): what is sent to the server.
describe('posting a check-in', () => {
  const picked = { here: { latitude: 43.518312, longitude: -79.877421, choices: [] }, spot: { place: 'Kelso Beach', area: 'Milton', city: 'Milton' } };
  function load() {
    const sent = { uploads: [], rpcs: [] };
    const supabase = {
      storage: { from: (bucket) => ({ upload: async (path) => { sent.uploads.push([bucket, path]); return { error: null }; } }) },
      rpc: async (name, args) => { sent.rpcs.push([name, args]); return { data: { id: args.check_in }, error: null }; },
    };
    const lib = loadLibrary('checkIns', { supabase, mocks: { 'expo-location': {}, './media': { resizePhoto: async (uri) => uri } } });
    return { lib, sent };
  }

  it('on the map: the photo goes to the private check-ins store in your own folder, then one call with the phone\'s position', async () => {
    const { lib, sent } = load();
    const send = lib.newCheckInSend('alice', 'file:///p.jpg');
    await lib.postCheckIn('alice', send, picked, 'friends', true);
    expect(sent.uploads).toEqual([['check-ins', send.photoPath]]);
    expect(send.photoPath.startsWith('alice/')).toBe(true);
    const [[name, args]] = sent.rpcs;
    expect(name).toBe('post_check_in');
    expect(args).toMatchObject({ check_in: send.id, photo: send.photoPath, spot_place: 'Kelso Beach', spot_area: 'Milton', spot_city: 'Milton', lat: 43.518312, lng: -79.877421, shared_with: 'friends', expected_user_id: 'alice' });
  });

  it('hidden from the map: where the phone is isn\'t sent at all', async () => {
    const { lib, sent } = load();
    await lib.postCheckIn('alice', lib.newCheckInSend('alice', 'file:///p.jpg'), picked, 'close_friends', false);
    expect(sent.rpcs[0][1]).toMatchObject({ lat: null, lng: null, shared_with: 'close_friends' });
  });

  it('"Post" again after a lost answer uploads nothing twice and uses the same id', async () => {
    const { lib, sent } = load();
    const send = lib.newCheckInSend('alice', 'file:///p.jpg');
    await lib.postCheckIn('alice', send, picked, 'friends', true);
    await lib.postCheckIn('alice', send, picked, 'friends', true);
    expect(sent.uploads.length).toBe(1);
    expect(sent.rpcs.map(([, args]) => args.check_in)).toEqual([send.id, send.id]);
  });

  it('"23h left", "45m left", "ending"', () => {
    const { lib } = load();
    const now = Date.parse('2026-11-30T12:00:00Z');
    expect(lib.timeLeft('2026-12-01T11:59:00Z', now)).toBe('23h left');
    expect(lib.timeLeft('2026-11-30T12:45:30Z', now)).toBe('45m left');
    expect(lib.timeLeft('2026-11-30T12:00:20Z', now)).toBe('ending');
  });
});
