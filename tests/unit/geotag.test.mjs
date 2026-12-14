// 📍 Geotags (src/lib/geotag.ts, the owner 14 Dec 2026): which places you can pick for a post or a peek sticker.
// The phone and the server are stand-ins: the test says where "the phone" is and how old you are.
import { describe, expect, it } from 'vitest';

import { loadLibrary } from './libHarness.mjs';

function setup({ adult = true, here = { latitude: 1, longitude: 2, choices: [] }, settingsFail = false } = {}) {
  const asked = [];
  const lib = loadLibrary('geotag', {
    mocks: {
      './checkIns': { findHere: async (isAdult, ask) => { asked.push([isAdult, ask]); return here; } },
      './worldMap': { fetchLocationSettings: async () => { if (settingsFail) throw new Error('no signal'); return { canChoose: adult, roughArea: false }; } },
    },
  });
  return { lib, asked };
}
const spot = (place, area) => ({ place, area, city: area });

describe('the list', () => {
  const { lib } = setup();
  it('keeps one tidy line each, no repeats, nothing too long', () => {
    expect(lib.placeChoices(['Milton', ' Milton ', 'Kelso  Beach · Milton', 'x'.repeat(81), ''], true)).toEqual(['Milton', 'Kelso Beach · Milton']);
  });
  it('under 18: only the area, never a place name', () => {
    expect(lib.placeChoices(['Milton', 'Kelso Beach · Milton'], false)).toEqual(['Milton']);
  });
});

describe('finding places here', () => {
  it('an adult gets the area and the place, in the words shown on the post', async () => {
    const { lib, asked } = setup({ here: { latitude: 1, longitude: 2, choices: [spot(null, 'Milton'), spot('Kelso Beach', 'Milton')] } });
    expect(await lib.findPlacesHere()).toEqual({ kind: 'ready', places: ['Milton', 'Kelso Beach · Milton'] });
    expect(asked).toEqual([[true, true]]);
  });
  it('no signal for the age check: treated as under 18 (area only)', async () => {
    const { lib, asked } = setup({ settingsFail: true, here: { latitude: 1, longitude: 2, choices: [spot(null, 'Milton'), spot('Kelso Beach', 'Milton')] } });
    expect(await lib.findPlacesHere()).toEqual({ kind: 'ready', places: ['Milton'] });
    expect(asked[0][0]).toBe(false);
  });
  it('no permission, or no place name: says why in plain words', async () => {
    const denied = await setup({ here: null }).lib.findPlacesHere();
    expect(denied).toEqual({ kind: 'no-permission' });
    const { lib } = setup();
    expect(await lib.findPlacesHere()).toEqual({ kind: 'not-found' });
    expect(lib.placeProblem(denied)).toMatch(/Settings/);
    expect(lib.placeProblem({ kind: 'not-found' })).toMatch(/Try again/);
  });
});
