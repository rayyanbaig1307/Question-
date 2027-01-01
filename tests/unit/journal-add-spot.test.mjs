// Where the "+ add something" box was dragged: kept on the phone, and anything odd that was saved is ignored.
import { describe, expect, it, vi } from 'vitest';

const store = new Map();
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: async (key) => store.get(key) ?? null, setItem: async (key, value) => void store.set(key, value) },
}));
const { loadAddSpot, saveAddSpot } = await import('../../src/lib/journalAddSpot.ts');

describe('the place of the add box', () => {
  it('is remembered for each person on its own', async () => {
    await saveAddSpot('maya', { x: 0.25, y: 0.8 });
    expect(await loadAddSpot('maya')).toEqual({ x: 0.25, y: 0.8 });
    expect(await loadAddSpot('sam')).toBeNull();
  });
  it('stays on the page, and nonsense is ignored', async () => {
    store.set('journal-add-spot:a', JSON.stringify({ x: 7, y: -3 }));
    expect(await loadAddSpot('a')).toEqual({ x: 1, y: 0 });
    store.set('journal-add-spot:b', '{"x":"left"}');
    expect(await loadAddSpot('b')).toBeNull();
    store.set('journal-add-spot:c', 'not json');
    expect(await loadAddSpot('c')).toBeNull();
  });
});
