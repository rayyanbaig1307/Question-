// The ✕ on a tip card of the Me tab (src/lib/meCards.ts, 7 Dec 2026): "Add your Snap and Insta so friends can find
// you". Closing it hides it on this phone only, per account, and nothing is ever sent to the server.
import { describe, expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

// A phone's memory. `broken`: reading and saving both fail (a full or locked phone).
function setup({ broken = false, saved = {} } = {}) {
  const memory = new Map(Object.entries(saved));
  const calls = { get: [], set: [] };
  const lib = loadLibrary('meCards', {
    // Any talk to the server from this file would be a mistake: it fails loudly.
    supabase: new Proxy({}, { get() { throw new Error('meCards must not talk to the server'); } }),
    mocks: {
      '@react-native-async-storage/async-storage': {
        getItem: async (key) => { calls.get.push(key); if (broken) throw new Error('memory is broken'); return memory.get(key) ?? null; },
        setItem: async (key, value) => { calls.set.push([key, value]); if (broken) throw new Error('memory is full'); memory.set(key, value); },
      },
    },
  });
  return { lib, memory, calls };
}
const KEY = (me) => `peekaboo-me-card-hidden:socials:${me}`;

describe('closing a tip on the Me tab', () => {
  it('shows to start with', async () => {
    const { lib, calls } = setup();
    expect(await lib.meCardHidden('alice', 'socials')).toBe(false);
    expect(calls.get).toEqual([KEY('alice')]);
  });

  it('stays closed once you close it', async () => {
    const { lib, memory, calls } = setup();
    await lib.hideMeCard('alice', 'socials');
    expect(await lib.meCardHidden('alice', 'socials')).toBe(true);
    expect(memory.get(KEY('alice'))).toBe('1');
    expect(calls.set).toEqual([[KEY('alice'), '1']]);
    // Closing it again changes nothing.
    await lib.hideMeCard('alice', 'socials');
    expect(await lib.meCardHidden('alice', 'socials')).toBe(true);
  });

  it('is kept per account: another account on the same phone still sees its tip', async () => {
    const { lib, memory } = setup();
    await lib.hideMeCard('alice', 'socials');
    expect(await lib.meCardHidden('zed', 'socials')).toBe(false);
    expect([...memory.keys()]).toEqual([KEY('alice')]);
  });

  it('only "1" counts as closed (anything else in the memory shows the tip)', async () => {
    const { lib } = setup({ saved: { [KEY('alice')]: 'yes', [KEY('bob')]: '1' } });
    expect(await lib.meCardHidden('alice', 'socials')).toBe(false);
    expect(await lib.meCardHidden('bob', 'socials')).toBe(true);
  });

  it('no account: nothing is read or saved', async () => {
    const { lib, calls } = setup();
    expect(await lib.meCardHidden('', 'socials')).toBe(false);
    await lib.hideMeCard('', 'socials');
    expect(calls).toEqual({ get: [], set: [] });
  });

  it('a broken phone memory never throws: the tip just shows again', async () => {
    const { lib } = setup({ broken: true });
    await expect(lib.hideMeCard('alice', 'socials')).resolves.toBeUndefined();
    await expect(lib.meCardHidden('alice', 'socials')).resolves.toBe(false);
  });
});
