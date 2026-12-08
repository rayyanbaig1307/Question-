// ⭐ The little gold star next to a Plus user's name, everywhere (the owner, 6 Dec 2026). The rules here:
// - a screen looks up everyone on it in ONE question to the server, not one per name (lib/plus.ts primePlus / usePlusFor);
// - when someone's Plus runs out, the star goes away at that moment, everywhere;
// - the star is small, the "⭐ Plus" pill stays on the profile page only, and every screen the owner listed has it.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

const settle = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

// A pretend server with public.plus_members rows (user id → when it runs out), remembering every question asked.
function setup({ members = {}, signedIn = 'me', fails = false } = {}) {
  const asked = [];
  const redraws = [];
  const supabase = {
    from: (table) => {
      let ids = [];
      const query = {
        select: () => query,
        in: (_column, list) => { ids = [...list]; return query; },
        gt: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data: null, error: null }),
        then: (resolve) => {
          asked.push({ table, ids });
          if (fails) return resolve({ data: null, error: { message: 'no signal' } });
          const now = Date.now();
          resolve({
            data: ids.filter((id) => members[id] && Date.parse(members[id]) > now).map((id) => ({ user_id: id, expires_at: members[id] })),
            error: null,
          });
        },
      };
      return query;
    },
  };
  const effects = [];
  const lib = loadLibrary('plus', {
    supabase,
    mocks: {
      'expo-constants': { __esModule: true, default: { executionEnvironment: 'standalone' }, ExecutionEnvironment: { StoreClient: 'store-client' } },
      'react-native': { Platform: { OS: 'android' }, NativeModules: {}, TurboModuleRegistry: { get: () => null }, Linking: { openURL: async () => {} } },
      './auth': { useMe: () => ({ userId: signedIn }), runAfterSignOut: () => () => {} },
      // Just enough React to call the hooks outside a screen: effects run at once, redraws are counted.
      react: {
        useEffect: (run) => { effects.push(run()); },
        useState: (value) => [value, (next) => { redraws.push(next); }],
        useSyncExternalStore: (_watch, snapshot) => snapshot(),
      },
    },
  });
  return { lib, asked, redraws };
}
const inAnHour = () => new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();

describe('one question for a whole screen of people', () => {
  it('a screen hands its people over once: one question, with every id once – and the stars know the answer', async () => {
    const { lib, asked } = setup({ members: { bob: inAnHour(), dan: inAnHour() } });
    lib.primePlus(['bob', 'cara', 'dan', 'bob', null, undefined, '', 'cara']);
    await settle();
    expect(asked).toEqual([{ table: 'plus_members', ids: ['bob', 'cara', 'dan'] }]);
    expect(['bob', 'cara', 'dan'].map((id) => lib.hasPlus(id))).toEqual([true, false, true]);
  });

  it('the same people again (another screen, a refresh) ask nothing for 10 minutes; only someone new is asked about', async () => {
    const { lib, asked } = setup({ members: { bob: inAnHour(), eve: inAnHour() } });
    lib.primePlus(['bob', 'cara']);
    await settle();
    lib.primePlus(['bob', 'cara']);
    lib.primePlus(['cara', 'eve']);
    await settle();
    expect(asked.map((question) => question.ids)).toEqual([['bob', 'cara'], ['eve']]);
    expect(lib.hasPlus('eve')).toBe(true);
  });

  it('an empty list (or one with only empty ids) asks nothing at all', async () => {
    const { lib, asked } = setup();
    lib.primePlus([]);
    lib.primePlus([null, undefined, '']);
    await settle(120);
    expect(asked).toEqual([]);
  });

  it('each star on a list that was handed over asks nothing more', async () => {
    const { lib, asked } = setup({ members: { bob: inAnHour() } });
    lib.primePlus(['bob', 'cara', 'dan']);
    await settle();
    // Three rows draw their star (usePersonPlus): no new question, and no empty one a moment later either.
    expect(lib.usePersonPlus('bob')).toBe(true);
    expect(lib.usePersonPlus('cara')).toBe(false);
    expect(lib.usePersonPlus('dan')).toBe(false);
    await settle(120);
    expect(asked.length).toBe(1);
  });

  it('stars with no list handed over still share one question (they wait a moment for each other)', async () => {
    const { lib, asked } = setup({ members: { bob: inAnHour() } });
    lib.usePersonPlus('bob');
    lib.usePersonPlus('cara');
    lib.usePersonPlus('dan');
    await settle(120);
    expect(asked.map((question) => [...question.ids].sort())).toEqual([['bob', 'cara', 'dan']]);
  });

  it('the screen hook (usePlusFor) asks once for its list, whatever order or repeats it is given in', async () => {
    const { lib, asked } = setup({ members: { bob: inAnHour() } });
    lib.usePlusFor(['dan', 'bob', undefined, 'bob', 'cara']);
    lib.usePlusFor(['cara', 'bob', 'dan']);
    await settle();
    expect(asked.map((question) => question.ids)).toEqual([['bob', 'cara', 'dan']]);
    lib.usePlusFor([]);
    await settle();
    expect(asked.length).toBe(1);
  });

  it('no signal: nobody gets a star by mistake', async () => {
    const { lib } = setup({ members: { bob: inAnHour() }, fails: true });
    lib.primePlus(['bob']);
    await settle();
    expect(lib.hasPlus('bob')).toBe(false);
  });
});

describe('when Plus runs out the star goes away, everywhere', () => {
  it('at the moment it ends – without asking the server again – and every star on screen is told', async () => {
    const soon = new Date(Date.now() + 150).toISOString();
    const { lib, asked, redraws } = setup({ members: { bob: soon } });
    lib.primePlus(['bob']);
    await settle();
    expect(lib.hasPlus('bob')).toBe(true);
    // Two screens show Bob's star.
    expect(lib.usePersonPlus('bob')).toBe(true);
    expect(lib.usePersonPlus('bob')).toBe(true);
    const before = redraws.length;
    await settle(300);
    expect(lib.hasPlus('bob')).toBe(false);
    expect(lib.usePersonPlus('bob')).toBe(false);
    expect(redraws.length - before).toBeGreaterThanOrEqual(2);
    expect(asked.length).toBe(1);
  });

  it('a Plus that had already run out when asked never shows', async () => {
    const { lib } = setup({ members: { bob: new Date(Date.now() - 60_000).toISOString() } });
    lib.primePlus(['bob']);
    await settle();
    expect(lib.hasPlus('bob')).toBe(false);
  });
});

describe('where the star is, and what it looks like', () => {
  const read = (path) => readFileSync(path, 'utf8');
  it('every place the owner listed shows the star, and hands its people over in one go', () => {
    const screens = {
      'src/components/FeedCard.tsx': 'the feed (post headers)',
      'src/app/(app)/post/[id].tsx': 'an open post',
      'src/app/(app)/comments/[postId].tsx': 'comments',
      'src/components/home/ChatPage.tsx': 'the chat list',
      'src/app/(app)/chat/[id].tsx': 'the top of a 1-on-1 chat',
      'src/app/(app)/groups/chat/[id].tsx': 'group chat messages',
      'src/app/(app)/peekers/[postId].tsx': 'Who peeked',
      'src/components/PersonRow.tsx': 'friends lists and search results',
      'src/app/(app)/map.tsx': 'the friend map',
    };
    for (const [path, what] of Object.entries(screens)) expect(read(path), what).toContain('<PlusStar ');
    const lists = [
      'src/components/home/HomePage.tsx', 'src/app/(app)/comments/[postId].tsx', 'src/components/home/ChatPage.tsx',
      'src/app/(app)/groups/chat/[id].tsx', 'src/app/(app)/peekers/[postId].tsx', 'src/app/(app)/friends.tsx',
      'src/app/(app)/add-friends.tsx', 'src/app/(app)/friends-of/[id].tsx', 'src/components/home/FriendSuggestionsCard.tsx',
      'src/app/(app)/map.tsx',
    ];
    for (const path of lists) expect(read(path), path).toContain('usePlusFor(');
  });

  it('the big "⭐ Plus" badge is on the profile page only; everywhere else shows the same gold pill, smaller (the owner, 6 Dec)', () => {
    // A profile and the Me tab (your own profile) are one page since 8 Dec 2026: components/profile/ProfilePage.tsx.
    const users = ['src/components/profile/ProfilePage.tsx'];
    const withPill = [];
    const walk = (dir) => {
      for (const entry of require('node:fs').readdirSync(dir, { withFileTypes: true })) {
        const path = `${dir}/${entry.name}`;
        if (entry.isDirectory()) walk(path);
        else if (/\.tsx$/.test(entry.name) && path !== 'src/components/PlusBadge.tsx' && /<PlusBadge\b/.test(read(path))) withPill.push(path);
      }
    };
    walk('src');
    expect(withPill).toEqual(users);
    const star = read('src/components/PlusStar.tsx');
    // Never a bare star any more: always the gold "⭐ Plus" pill, and a tap opens the sheet that leads to Peekaboo+.
    expect(star).toContain('<PlusPill');
    expect(star).not.toContain('PLUS_GOLD');
    expect(star).toContain("onPress: () => router.push('/plus')");
    expect(star).toContain('Get Peekaboo+ ⭐');
    // On a map pin the star takes no tap (a tap there belongs to the pin).
    expect(read('src/app/(app)/map.tsx')).toMatch(/<PlusStar [^>]*plain/);
  });
});
