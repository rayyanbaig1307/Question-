// Your first dare 😈 (src/lib/firstDare.ts, the owner 2 Dec 2026): once you have a friend and have never sent a dare,
// Home offers a ready-made one to send in one tap.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-02T12:00:00Z');
const person = (id) => ({ id, username: id, display_name: id });
const link = (id, requester, addressee, status, created) => ({ id, requester_id: requester, addressee_id: addressee, status, created_at: created, requester: person(requester), addressee: person(addressee) });

function setup({ links = [], dares = 0, linksFail = false, daresFail = false } = {}) {
  const memory = new Map();
  const calls = { counted: [] };
  const supabase = {
    from: (table) => ({
      select: (columns, options) => {
        const filters = [];
        const query = {
          eq: (column, value) => { filters.push([column, value]); return query; },
          then: (resolve) => { calls.counted.push([table, columns, options, filters]); resolve(daresFail ? { count: null, error: { message: 'no signal' } } : { count: dares, error: null }); },
        };
        return query;
      },
    }),
  };
  const lib = loadLibrary('firstDare', {
    supabase,
    mocks: {
      '@react-native-async-storage/async-storage': {
        getItem: async (key) => memory.get(key) ?? null,
        setItem: async (key, value) => { memory.set(key, value); },
      },
      './friends': {
        fetchMyFriendLinks: async () => { if (linksFail) throw new Error('no signal'); return links; },
        otherPerson: (l, me) => (l.requester_id === me ? l.addressee : l.requester),
      },
    },
  });
  return { lib, calls, memory };
}

describe('the ready-made dares', () => {
  const { lib } = setup();
  it('every one passes the same safety and word checks as a dare someone types, and fits in the box', () => {
    const clean = loadLibrary('cleanWords');
    const safety = loadLibrary('dareSafety');
    expect(lib.FIRST_DARE_IDEAS.length).toBeGreaterThanOrEqual(6);
    for (const idea of lib.FIRST_DARE_IDEAS) {
      expect(clean.checkClean(idea, 'content'), idea).toBe(null);
      expect(safety.checkDare(idea), idea).toBe(null);
      expect(idea.length, idea).toBeLessThanOrEqual(200);
    }
    expect(new Set(lib.FIRST_DARE_IDEAS).size).toBe(lib.FIRST_DARE_IDEAS.length);
  });
  it('"Another idea" goes round and round; everyone starts somewhere, and always at the same place', () => {
    const count = lib.FIRST_DARE_IDEAS.length;
    expect(lib.firstDareIdea(0)).toBe(lib.FIRST_DARE_IDEAS[0]);
    expect(lib.firstDareIdea(count)).toBe(lib.FIRST_DARE_IDEAS[0]);
    expect(lib.firstDareIdea(count + 2)).toBe(lib.FIRST_DARE_IDEAS[2]);
    expect(lib.firstDareIdea(-1)).toBe(lib.FIRST_DARE_IDEAS[count - 1]);
    const start = lib.startIndexFor('00000000-0000-4000-8000-000000000001');
    expect(start).toBe(lib.startIndexFor('00000000-0000-4000-8000-000000000001'));
    expect(start).toBeGreaterThanOrEqual(0);
    expect(start).toBeLessThan(count);
    expect(lib.startIndexFor('')).toBe(0);
  });
});

describe('who the card is for', () => {
  const friends = [
    link('l1', 'me', 'old', 'accepted', '2026-11-01T10:00:00Z'),
    link('l2', 'newest', 'me', 'accepted', '2026-12-01T10:00:00Z'),
    link('l3', 'me', 'asked', 'pending', '2026-12-02T10:00:00Z'),
  ];
  it('suggests your newest friend – never someone who hasn\'t accepted yet', async () => {
    const { lib, calls } = setup({ links: friends });
    expect(lib.friendToDare(friends, 'me').id).toBe('newest');
    expect((await lib.firstDareFriend('me', NOW)).id).toBe('newest');
    // It asks only about YOUR dares.
    const [table, , options, filters] = calls.counted[0];
    expect(table).toBe('messages');
    expect(options).toEqual({ count: 'exact', head: true });
    expect(filters).toEqual([['sender_id', 'me'], ['kind', 'dare']]);
  });
  it('no card with no friends yet (a request you sent is not a friend)', async () => {
    expect(await setup({ links: [] }).lib.firstDareFriend('me', NOW)).toBe(null);
    expect(await setup({ links: [friends[2]] }).lib.firstDareFriend('me', NOW)).toBe(null);
    expect(await setup({ links: friends }).lib.firstDareFriend('', NOW)).toBe(null);
  });
  it('no card once you have sent a dare – and the phone remembers, so it does not ask the server again', async () => {
    const { lib, calls } = setup({ links: friends, dares: 2 });
    expect(await lib.firstDareFriend('me', NOW)).toBe(null);
    expect(await lib.firstDareFriend('me', NOW)).toBe(null);
    expect(calls.counted.length).toBe(1);
    // Sending from the card marks it too.
    const sent = setup({ links: friends });
    sent.lib.markFirstDareDone('me');
    expect(await sent.lib.firstDareFriend('me', NOW)).toBe(null);
    expect(sent.calls.counted.length).toBe(0);
  });
  it('"Not now" hides it for a week, for that account only', async () => {
    const { lib } = setup({ links: friends });
    lib.hideFirstDare('me', NOW);
    expect(await lib.firstDareFriend('me', NOW + 6 * DAY)).toBe(null);
    expect((await lib.firstDareFriend('me', NOW + 7 * DAY + 1)).id).toBe('newest');
    expect(lib.HIDDEN_MS).toBe(7 * DAY);
  });
  it('anything that can\'t be loaded means no card (it never gets in the way)', async () => {
    expect(await setup({ linksFail: true }).lib.firstDareFriend('me', NOW)).toBe(null);
    expect(await setup({ links: friends, daresFail: true }).lib.firstDareFriend('me', NOW)).toBe(null);
  });
});

describe('how it is wired up', () => {
  const read = (path) => readFileSync(path, 'utf8');
  it('it sends the chat dare that works any time, not "today\'s dare" (which needs your own dare post first)', () => {
    const card = read('src/components/home/FirstDareCard.tsx');
    expect(card).toContain('await sendDareTo(me, [friend.id], dare);');
    expect(card).not.toMatch(/dare_nominations|dareFriends\(/);
    expect(card).toContain("checkClean(dare, 'content') ?? checkDare(dare)");
    // Dare a friend opens with the dare filled in.
    expect(read('src/app/(app)/dare-friend.tsx')).toContain("useState(() => (typeof written === 'string' ? written.slice(0, MAX_LENGTH) : ''))");
    // On Home: the requests banner, then the dare card, then the friends card.
    const home = read('src/components/home/HomePage.tsx');
    const order = ['<FriendRequestsBanner', '<FirstDareCard', '<FriendSuggestionsCard', '<StoryRow'].map((tag) => home.indexOf(tag));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});
