// Pin a bestie 💗 (src/lib/besties.ts, the owner 6 Dec 2026): up to 3 friends whose newest post shows first on Home,
// private to you. Here: the "besties first" order, and the list the phone keeps.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-06T12:00:00Z');
const post = (id, user, hoursAgo) => ({ id, user_id: user, created_at: new Date(NOW - hoursAgo * 60 * 60 * 1000).toISOString() });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup({ rows = [], error = null, status = 200, rpcError = null } = {}) {
  const memory = new Map();
  const calls = { rpc: [], selects: 0 };
  const supabase = {
    from: () => ({
      select: () => ({ eq: () => ({ order: async () => { calls.selects++; return { data: error ? null : rows.map((friend) => ({ friend })), error, status }; } }) }),
    }),
    rpc: async (name, args) => { calls.rpc.push([name, args]); return { data: 1, error: rpcError }; },
  };
  const lib = loadLibrary('besties', {
    supabase,
    mocks: {
      '@react-native-async-storage/async-storage': {
        getItem: async (key) => memory.get(key) ?? null,
        setItem: async (key, value) => { memory.set(key, value); },
      },
      react: { useEffect: (run) => { run(); }, useSyncExternalStore: (_watch, snapshot) => snapshot() },
    },
  });
  return { lib, calls, memory };
}

describe('besties first on Home', () => {
  const { lib } = setup();
  const feed = [post('a1', 'ann', 1), post('b1', 'bob', 2), post('c1', 'cara', 3), post('b2', 'bob', 5), post('d1', 'dan', 6), post('e1', 'eve', 30)];
  it('each bestie\'s newest post goes to the top, in the order you pinned them; everything else keeps its place', () => {
    const { list, top } = lib.bestiesFirst(feed, ['dan', 'bob'], NOW);
    expect(list.map((p) => p.id)).toEqual(['d1', 'b1', 'a1', 'c1', 'b2', 'e1']);
    expect([...top].sort()).toEqual(['b1', 'd1']);
  });
  it('only the newest post of a bestie moves; an older one of theirs stays where it was', () => {
    const { list, top } = lib.bestiesFirst(feed, ['bob'], NOW);
    expect(list.map((p) => p.id)).toEqual(['b1', 'a1', 'c1', 'b2', 'd1', 'e1']);
    expect(top.has('b2')).toBe(false);
  });
  it('a bestie with nothing in the feed, or whose newest post is more than 7 days old, changes nothing', () => {
    expect(lib.bestiesFirst(feed, ['zed'], NOW).list).toBe(feed);
    const old = [post('a1', 'ann', 1), post('o1', 'olive', 8 * 24)];
    expect(lib.bestiesFirst(old, ['olive'], NOW).list.map((p) => p.id)).toEqual(['a1', 'o1']);
    expect(lib.BESTIE_POST_DAYS).toBe(7);
    expect(Date.parse(lib.bestiePostsSince(NOW))).toBe(NOW - 7 * DAY);
  });
  it('no besties, or an empty feed: the list is handed back untouched', () => {
    expect(lib.bestiesFirst(feed, [], NOW).list).toBe(feed);
    expect(lib.bestiesFirst([], ['bob'], NOW).list).toEqual([]);
  });
});

describe('the list', () => {
  it('comes from the server in the order pinned, is kept on the phone, and every screen shares it', async () => {
    const { lib, memory, calls } = setup({ rows: ['bob', 'cara'] });
    await lib.refreshBesties('me');
    expect(lib.useBesties('me')).toEqual({ ids: ['bob', 'cara'], available: true });
    await settle();
    expect(JSON.parse(memory.get('peekaboo-besties:me'))).toEqual(['bob', 'cara']);
    // Fresh for a minute: another screen opening asks nothing.
    await lib.refreshBesties('me');
    expect(calls.selects).toBe(1);
    // Someone else's account never sees these.
    expect(lib.useBesties('other')).toEqual({ ids: [], available: false });
  });
  it('pinning and unpinning tell the server for this account, and every screen knows at once', async () => {
    const { lib, calls } = setup({ rows: ['bob'] });
    await lib.refreshBesties('me');
    await lib.pinBestie('me', 'cara');
    expect(lib.useBesties('me').ids).toEqual(['bob', 'cara']);
    await lib.unpinBestie('me', 'bob');
    expect(lib.useBesties('me').ids).toEqual(['cara']);
    expect(calls.rpc).toEqual([
      ['pin_bestie', { friend: 'cara', expected_user_id: 'me' }],
      ['unpin_bestie', { friend: 'bob', expected_user_id: 'me' }],
    ]);
  });
  it('a pin the server refuses (already 3) changes nothing on screen', async () => {
    const { lib } = setup({ rows: ['a', 'b', 'c'], rpcError: { message: 'You can pin up to 3 besties – unpin one first' } });
    await lib.refreshBesties('me');
    await expect(lib.pinBestie('me', 'd')).rejects.toMatchObject({ message: lib.TOO_MANY_BESTIES });
    expect(lib.useBesties('me').ids).toEqual(['a', 'b', 'c']);
    expect(lib.BESTIE_MAX).toBe(3);
  });
  it('a server without besties yet: no bestie option anywhere, and no error', async () => {
    for (const answer of [{ error: { code: 'PGRST205' }, status: 404 }, { error: { code: '42P01' }, status: 404 }, { error: { code: '42501' }, status: 403 }]) {
      const { lib } = setup(answer);
      expect(await lib.fetchBesties('me')).toBe(null);
      await lib.refreshBesties('me');
      expect(lib.useBesties('me')).toEqual({ ids: [], available: false });
    }
  });
});

describe('how it is wired up', () => {
  const read = (path) => readFileSync(path, 'utf8');
  it('private on the server: only your own pins can be read, nobody is told, and the pin goes with the friendship', () => {
    const sql = read('supabase/migrations/20270123000000_besties.sql');
    expect(sql).toContain('create policy "You can see your own besties" on public.besties for select to authenticated\n  using (owner = (select auth.uid()));');
    expect(sql).toContain('revoke all on table public.besties from public, anon, authenticated;');
    expect(sql).toContain('if have >= 3 then');
    expect(sql).toContain('create trigger friendships_unpin_besties after delete on public.friendships');
    expect(sql).not.toMatch(/send_push|insert into public\.activity|supabase_realtime/);
    expect(sql).not.toContain('\\');
  });
  it('Home puts besties first with the label, the profile menu pins, and Settings has the Besties screen', () => {
    const home = read('src/components/home/HomePage.tsx');
    expect(home).toContain('const ordered = bestiesFirst(posts ?? [], besties.ids);');
    // (Home's Friends pill shows this list; the Besties pill shows only your besties' posts, without the label.)
    // (Since boosts 🚀: the Friends list is the besties-first list with the sponsored posts put in their spots.)
    expect(home).toContain('const mixed = mixSponsored(ordered.list, sponsored);');
    expect(home).toContain('const showing = onBesties ? bestieList : mixed.list;');
    expect(home).toContain('data={showing}');
    expect(home).toContain('bestie={!onBesties && ordered.top.has(item.id)}');
    expect(read('src/components/FeedCard.tsx')).toContain('{bestie ? <Text style={styles.bestieTag}>💗 Bestie</Text> : null}');
    const profile = read('src/components/profile/ProfilePage.tsx');
    expect(profile).toContain("label: isBestie ? '💔 Unpin bestie' : '💗 Pin as bestie'");
    expect(profile).toContain("besties.available && data?.relation.kind === 'friends'");
    expect(read('src/app/(app)/settings.tsx')).toContain("onPress={() => router.push('/besties')}");
  });
});
