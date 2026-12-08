// The ✕ next to a person under "People you may know" on the Friends tab (src/lib/hiddenSuggestions.ts, 7 Dec 2026):
// it hides that person on this phone only. The list is kept per account in the phone's memory, as a plain list of
// ids with the newest last, and nothing is ever sent to the server.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

// A phone's memory. `broken`: reading and saving both fail (a full or locked phone).
function setup({ broken = false, saved = {} } = {}) {
  const memory = new Map(Object.entries(saved));
  const calls = { get: [], set: [] };
  const lib = loadLibrary('hiddenSuggestions', {
    // Any talk to the server from this file would be a mistake: it fails loudly.
    supabase: new Proxy({}, { get() { throw new Error('hiddenSuggestions must not talk to the server'); } }),
    mocks: {
      '@react-native-async-storage/async-storage': {
        getItem: async (key) => { calls.get.push(key); if (broken) throw new Error('memory is broken'); return memory.get(key) ?? null; },
        setItem: async (key, value) => { calls.set.push(key); if (broken) throw new Error('memory is full'); memory.set(key, value); },
      },
    },
  });
  return { lib, memory, calls };
}
const KEY = (me) => `peekaboo-hidden-suggestions:${me}`;

describe('hiding a person you may know', () => {
  it('nobody is hidden to start with', async () => {
    const { lib, calls } = setup();
    const hidden = await lib.hiddenSuggestionIds('alice');
    expect(hidden).toBeInstanceOf(Set);
    expect([...hidden]).toEqual([]);
    expect(calls.get).toEqual([KEY('alice')]);
  });

  it('a hidden person is remembered, as a plain list of ids with the newest last', async () => {
    const { lib, memory } = setup();
    await lib.hideSuggestion('alice', 'bob');
    await lib.hideSuggestion('alice', 'cara');
    expect([...(await lib.hiddenSuggestionIds('alice'))]).toEqual(['bob', 'cara']);
    expect(JSON.parse(memory.get(KEY('alice')))).toEqual(['bob', 'cara']);
    // Hiding someone a second time doesn't list them twice: they move to the end.
    await lib.hideSuggestion('alice', 'bob');
    expect(JSON.parse(memory.get(KEY('alice')))).toEqual(['cara', 'bob']);
  });

  it('is kept per account: another account on the same phone has its own list', async () => {
    const { lib, memory } = setup();
    await lib.hideSuggestion('alice', 'bob');
    await lib.hideSuggestion('zed', 'cara');
    expect([...(await lib.hiddenSuggestionIds('alice'))]).toEqual(['bob']);
    expect([...(await lib.hiddenSuggestionIds('zed'))]).toEqual(['cara']);
    expect([...(await lib.hiddenSuggestionIds('someone-else'))]).toEqual([]);
    expect([...memory.keys()].sort()).toEqual([KEY('alice'), KEY('zed')]);
  });

  it('two quick taps on ✕ are both kept (one save waits for the other)', async () => {
    const { lib } = setup();
    await Promise.all([lib.hideSuggestion('alice', 'bob'), lib.hideSuggestion('alice', 'cara'), lib.hideSuggestion('alice', 'dan')]);
    expect([...(await lib.hiddenSuggestionIds('alice'))]).toEqual(['bob', 'cara', 'dan']);
  });

  it('keeps the newest 200 only', async () => {
    const { lib, memory } = setup();
    expect(lib.HIDDEN_SUGGESTIONS_MAX).toBe(200);
    for (let n = 1; n <= 205; n++) await lib.hideSuggestion('alice', `person-${n}`);
    const kept = JSON.parse(memory.get(KEY('alice')));
    expect(kept).toHaveLength(200);
    expect(kept[0]).toBe('person-6');
    expect(kept[199]).toBe('person-205');
    const hidden = await lib.hiddenSuggestionIds('alice');
    expect(hidden.has('person-5')).toBe(false);
    expect(hidden.has('person-205')).toBe(true);
  });

  it('a broken phone memory never throws: nobody is hidden, and hiding just does nothing', async () => {
    const { lib } = setup({ broken: true });
    expect([...(await lib.hiddenSuggestionIds('alice'))]).toEqual([]);
    await expect(lib.hideSuggestion('alice', 'bob')).resolves.toBeUndefined();
    // …and a save that failed doesn't stop the next one from being tried.
    await expect(lib.hideSuggestion('alice', 'cara')).resolves.toBeUndefined();
  });

  it('something odd saved under the key counts as an empty list (and is replaced by the next ✕)', async () => {
    for (const odd of ['not json', '{"bob":true}', '"bob"', 'null', '42']) {
      const { lib, memory } = setup({ saved: { [KEY('alice')]: odd } });
      expect([...(await lib.hiddenSuggestionIds('alice'))], odd).toEqual([]);
      await lib.hideSuggestion('alice', 'bob');
      expect(JSON.parse(memory.get(KEY('alice'))), odd).toEqual(['bob']);
    }
    // A list with other things in it: only the ids (text) are used.
    const { lib } = setup({ saved: { [KEY('alice')]: JSON.stringify(['bob', 7, null, '', { id: 'x' }, 'cara']) } });
    expect([...(await lib.hiddenSuggestionIds('alice'))]).toEqual(['bob', 'cara']);
  });

  it('no account or no person: nothing is read or saved', async () => {
    const { lib, calls } = setup();
    expect([...(await lib.hiddenSuggestionIds(''))]).toEqual([]);
    await lib.hideSuggestion('', 'bob');
    await lib.hideSuggestion('alice', '');
    expect(calls).toEqual({ get: [], set: [] });
  });

  it('the file only uses the phone\'s memory: no server, no other part of the app', () => {
    const source = readFileSync('src/lib/hiddenSuggestions.ts', 'utf8');
    const imports = [...source.matchAll(/^import .* from '([^']+)';$/gm)].map((match) => match[1]);
    expect(imports).toEqual(['@react-native-async-storage/async-storage']);
    expect(source).not.toMatch(/supabase|fetch\(/);
  });
});

describe('lists of people you may know leave out the people you hid', () => {
  const list = (...ids) => ids.map((id) => ({ person: { id }, mutual: 1, reason: 'mutual' }));

  it('the hidden people are left out, the order of the rest is kept', async () => {
    const { lib } = setup();
    await lib.hideSuggestion('alice', 'cara');
    await lib.hideSuggestion('alice', 'zed');
    const shown = await lib.withoutHidden('alice', list('ben', 'cara', 'dan'));
    expect(shown.map((s) => s.person.id)).toEqual(['ben', 'dan']);
  });

  it('each account has its own hidden list', async () => {
    const { lib } = setup();
    await lib.hideSuggestion('alice', 'ben');
    expect((await lib.withoutHidden('bob', list('ben', 'dan'))).map((s) => s.person.id)).toEqual(['ben', 'dan']);
  });

  it('no suggestions from the server (null) stays null, and an empty list stays empty, without reading memory', async () => {
    const { lib, calls } = setup();
    expect(await lib.withoutHidden('alice', null)).toBe(null);
    expect(await lib.withoutHidden('alice', [])).toEqual([]);
    expect(calls.get).toEqual([]);
  });

  it('a broken memory shows everyone (the worst case is that someone shows up again)', async () => {
    const { lib } = setup({ broken: true });
    expect((await lib.withoutHidden('alice', list('ben', 'cara'))).map((s) => s.person.id)).toEqual(['ben', 'cara']);
  });

  it('every screen that asks for people you may know also leaves out the hidden ones', () => {
    // Every file under src that calls fetchFriendSuggestions (except the file that defines it).
    const files = readdirSync('src', { recursive: true })
      .map((name) => `src/${name}`)
      .filter((file) => /\.tsx?$/.test(file) && file !== 'src/lib/friendSuggestions.ts')
      .filter((file) => /fetchFriendSuggestions\(/.test(readFileSync(file, 'utf8')));
    expect(files.length).toBeGreaterThanOrEqual(5);
    for (const file of files) {
      expect(readFileSync(file, 'utf8'), file).toMatch(/withoutHidden\(|hiddenSuggestionIds\(/);
    }
  });
});
