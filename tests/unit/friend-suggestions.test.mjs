// Add your friends 👯 (src/lib/friendSuggestions.ts, the owner 2 Dec 2026): who is asked to add friends, how the
// count works, and how the people to add (Quick Add ➕, 8 Dec 2026) are loaded from the server.
import { describe, expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-02T12:00:00Z');

// A phone's memory, and a server that answers what the test says.
function setup({ rpc, profiles = [], links = [], linksFail = false } = {}) {
  const memory = new Map();
  const calls = { rpc: [], profiles: [] };
  const supabase = {
    rpc: async (name, args) => { calls.rpc.push([name, args]); return rpc ?? { data: [], error: null, status: 200 }; },
    from: (table) => ({
      select: () => ({ in: async (column, ids) => { calls.profiles.push([table, column, [...ids]]); return { data: profiles, error: null }; } }),
    }),
  };
  const lib = loadLibrary('friendSuggestions', {
    supabase,
    mocks: {
      '@react-native-async-storage/async-storage': {
        getItem: async (key) => memory.get(key) ?? null,
        setItem: async (key, value) => { memory.set(key, value); },
      },
      './friends': { fetchMyFriendLinks: async () => { if (linksFail) throw new Error('no signal'); return links; } },
    },
  });
  return { lib, calls, memory };
}
const person = (id) => ({ id, username: id, display_name: id });

describe('the words and the counting', () => {
  const { lib } = setup();
  it('says why someone is suggested', () => {
    expect(lib.suggestionWhy({ mutual: 3, reason: 'mutual' })).toBe('3 friends in common');
    expect(lib.suggestionWhy({ mutual: 1, reason: 'mutual' })).toBe('1 friend in common');
    expect(lib.suggestionWhy({ mutual: 0, reason: 'invite' })).toBe('From an invite link');
    expect(lib.suggestionWhy({ mutual: 2, reason: 'invite' })).toBe('2 friends in common');
    expect(lib.suggestionWhy({ mutual: 0, reason: 'mutual' })).toBe('You may know them');
  });
  it('Quick Add: someone your age with no friends in common is "On Peekaboo" – never "friends in common"', () => {
    expect(lib.suggestionWhy({ mutual: 0, reason: 'new' })).toBe('On Peekaboo');
    expect(lib.suggestionWhy({ mutual: 0, reason: 'new' })).not.toMatch(/in common|may know|invite/);
    // Friends in common always win (the server never sends that, but the words stay true).
    expect(lib.suggestionWhy({ mutual: 2, reason: 'new' })).toBe('2 friends in common');
  });
  it('counts friends and the requests you sent – not requests waiting for your answer', () => {
    const links = [
      { status: 'accepted', requester_id: 'bob' },
      { status: 'accepted', requester_id: 'me' },
      { status: 'pending', requester_id: 'me' },
      { status: 'pending', requester_id: 'eve' },
    ];
    expect(lib.addedCount(links, 'me')).toBe(3);
    expect(lib.friendCount(links)).toBe(2);
    expect(lib.ADD_FRIENDS_GOAL).toBe(3);
    expect(lib.progressWords(0)).toBe('0 of 3 followed');
    expect(lib.progressWords(2)).toBe('2 of 3 followed');
    expect(lib.progressWords(3)).toBe('3 followed 🎉');
    expect(lib.progressWords(7)).toBe('7 followed 🎉');
  });
  it('a new account is one made in the last 7 days; an unknown date is not new', () => {
    expect(lib.accountIsNew(new Date(NOW - 2 * DAY).toISOString(), NOW)).toBe(true);
    expect(lib.accountIsNew(new Date(NOW - 7 * DAY).toISOString(), NOW)).toBe(true);
    expect(lib.accountIsNew(new Date(NOW - 8 * DAY).toISOString(), NOW)).toBe(false);
    expect(lib.accountIsNew(null, NOW)).toBe(false);
    expect(lib.accountIsNew(undefined, NOW)).toBe(false);
    expect(lib.accountIsNew('not a date', NOW)).toBe(false);
    // A phone clock that is a little off still counts; one that is weeks off does not.
    expect(lib.accountIsNew(new Date(NOW + DAY).toISOString(), NOW)).toBe(true);
    expect(lib.accountIsNew(new Date(NOW + 30 * DAY).toISOString(), NOW)).toBe(false);
  });
});

describe('the one-time Add your friends step', () => {
  const made = new Date(NOW - DAY).toISOString();
  it('opens for a new account with fewer than 3 added, and not again once it was shown on this phone', async () => {
    const { lib } = setup({ links: [{ status: 'accepted', requester_id: 'bob' }] });
    expect(await lib.needsAddFriendsStep('me', made, NOW)).toBe(true);
    lib.markAddFriendsStepShown('me');
    expect(await lib.needsAddFriendsStep('me', made, NOW)).toBe(false);
    // Another account on the same phone is asked on its own.
    expect(await lib.needsAddFriendsStep('other', made, NOW)).toBe(true);
  });
  it('never opens for an older account, one that already added 3, or when the friends list could not be loaded', async () => {
    const few = setup({ links: [] });
    expect(await few.lib.needsAddFriendsStep('me', new Date(NOW - 30 * DAY).toISOString(), NOW)).toBe(false);
    expect(await few.lib.needsAddFriendsStep('me', null, NOW)).toBe(false);
    expect(await few.lib.needsAddFriendsStep('', made, NOW)).toBe(false);
    const three = setup({ links: [{ status: 'accepted', requester_id: 'a' }, { status: 'pending', requester_id: 'me' }, { status: 'accepted', requester_id: 'me' }] });
    expect(await three.lib.needsAddFriendsStep('me', made, NOW)).toBe(false);
    const offline = setup({ linksFail: true });
    expect(await offline.lib.needsAddFriendsStep('me', made, NOW)).toBe(false);
  });
});

describe('the Home card\'s "Not now"', () => {
  it('hides it for 3 days, for that account only', async () => {
    const { lib } = setup();
    expect(await lib.friendsCardHidden('me', NOW)).toBe(false);
    lib.hideFriendsCard('me', NOW);
    expect(await lib.friendsCardHidden('me', NOW + DAY)).toBe(true);
    expect(await lib.friendsCardHidden('me', NOW + 3 * DAY + 1)).toBe(false);
    expect(await lib.friendsCardHidden('other', NOW + DAY)).toBe(false);
    // A phone clock that jumped far back doesn't keep it hidden for good.
    expect(await lib.friendsCardHidden('me', NOW - 30 * DAY)).toBe(false);
  });
});

describe('people you may know from the server', () => {
  it('asks for this account, loads the profiles the normal way and keeps the server\'s order', async () => {
    const { lib, calls } = setup({
      rpc: { data: [{ id: 'bob', mutual: 3, reason: 'mutual' }, { id: 'gone', mutual: 2, reason: 'mutual' }, { id: 'cara', mutual: 0, reason: 'invite' }, { id: 'me', mutual: 1 }, { nope: true }], error: null, status: 200 },
      // The profiles come back in another order, without the account that can't be seen.
      profiles: [person('cara'), person('me'), person('bob')],
    });
    const list = await lib.fetchFriendSuggestions('me', 5);
    expect(calls.rpc).toEqual([['friend_suggestions', { expected_user_id: 'me', how_many: 5 }]]);
    expect(calls.profiles).toEqual([['profiles', 'id', ['bob', 'gone', 'cara', 'me']]]);
    expect(list.map((row) => [row.person.id, row.mutual, row.reason])).toEqual([['bob', 3, 'mutual'], ['cara', 0, 'invite']]);
  });
  it('Quick Add: people with the reason "new" keep it (with "On Peekaboo"); a reason the app does not know counts as friends in common', async () => {
    const { lib, calls } = setup({
      rpc: {
        data: [
          { id: 'bob', mutual: 2, reason: 'mutual' },
          { id: 'dee', mutual: 0, reason: 'new' },
          { id: 'eli', mutual: 0, reason: 'something-later' },
          { id: 'fox', mutual: 1 },
        ],
        error: null,
        status: 200,
      },
      profiles: [person('dee'), person('bob'), person('eli'), person('fox')],
    });
    const list = await lib.fetchFriendSuggestions('me', 50);
    expect(calls.rpc).toEqual([['friend_suggestions', { expected_user_id: 'me', how_many: 50 }]]);
    expect(list.map((row) => [row.person.id, row.mutual, row.reason, lib.suggestionWhy(row)])).toEqual([
      ['bob', 2, 'mutual', '2 friends in common'],
      ['dee', 0, 'new', 'On Peekaboo'],
      ['eli', 0, 'mutual', 'You may know them'],
      ['fox', 1, 'mutual', '1 friend in common'],
    ]);
  });
  it('nobody to suggest: an empty list, and the profiles are not even asked for', async () => {
    const { lib, calls } = setup({ rpc: { data: [], error: null, status: 200 } });
    expect(await lib.fetchFriendSuggestions('me')).toEqual([]);
    expect(calls.rpc[0][1]).toEqual({ expected_user_id: 'me', how_many: 20 });
    expect(calls.profiles).toEqual([]);
  });
  it('a server without it (or switched off by the owner) gives null; a real error is passed on', async () => {
    for (const rpc of [
      { data: null, error: { code: 'PGRST202' }, status: 404 },
      { data: null, error: { code: '42883' }, status: 404 },
      { data: null, error: { code: '42501' }, status: 403 },
    ]) {
      expect(await setup({ rpc }).lib.fetchFriendSuggestions('me')).toBe(null);
    }
    await expect(setup({ rpc: { data: null, error: { code: '57014', message: 'timeout' }, status: 500 } }).lib.fetchFriendSuggestions('me')).rejects.toMatchObject({ code: '57014' });
  });
});
