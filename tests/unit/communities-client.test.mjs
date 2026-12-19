// Communities 👥 (src/lib/communities.ts, the owner 12 Dec 2026): the checks the app makes before it asks the
// server, the safe search words, what a server without communities looks like, and that every action sends the
// names the server's functions expect (supabase/migrations/20270206000000_communities.sql).
import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { loadLibrary } from './libHarness.mjs';

const MIGRATION = readFileSync('supabase/migrations/20270206000000_communities.sql', 'utf8');

// A server that writes down what it was asked and answers what the test says.
function setup({ answer = { data: [], error: null, status: 200 }, rpcAnswer = { data: null, error: null, status: 200 }, adult = true } = {}) {
  const asked = [];
  const rpc = [];
  const query = (table) => {
    const steps = [['from', table]];
    const chain = new Proxy(
      {},
      {
        get(_, step) {
          if (step === 'then') return (done, fail) => Promise.resolve(answer).then(done, fail);
          return (...args) => {
            steps.push([step, ...args]);
            return chain;
          };
        },
      },
    );
    asked.push(steps);
    return chain;
  };
  const supabase = {
    from: query,
    rpc: async (name, args) => {
      rpc.push([name, args]);
      return rpcAnswer;
    },
  };
  const uploads = [];
  const mocks = {
    './media': {
      PHOTO_WIDTH: 1440,
      resizePhoto: async (uri, width) => `${uri}@${width}`,
      uploadAvatar: async (me, uri) => { uploads.push([me, uri]); return `${me}/new.jpg`; },
    },
    './worldMap': { fetchLocationSettings: async () => ({ canChoose: adult }) },
  };
  return { lib: loadLibrary('communities', { wordFilter: true, supabase, mocks }), asked, rpc, uploads };
}

describe('topics', () => {
  const { lib } = setup();
  it('the app and the server have the same topics, in the same order', () => {
    const server = MIGRATION.match(/function private\.community_topics\(\)[\s\S]*?array\[([\s\S]*?)\]/)[1]
      .split(',')
      .map((word) => word.trim().replace(/'/g, ''));
    expect(lib.COMMUNITY_TOPICS.map((t) => t.key)).toEqual(server);
  });
  it('shows a plain word for each topic, and "Other" for one it doesn’t know', () => {
    expect(lib.topicLabel('gaming')).toBe('Gaming');
    expect(lib.topicLabel('something-new')).toBe('Other');
  });
  it('the limits match the server', () => {
    expect(lib.POST_MAX).toBe(280);
    expect(MIGRATION).toContain('char_length(body) <= 280');
    expect(MIGRATION).toContain("'^[a-z0-9_]{3,30}$'");
    expect(lib.HANDLE_RULE.source).toBe('^[a-z0-9_]{3,30}$');
  });
});

describe('words', () => {
  const { lib } = setup();
  it('lets normal posts through', () => {
    expect(lib.checkCommunityText('Anyone beaten the last boss yet?')).toBeNull();
    expect(lib.checkCommunityText('   ')).toBeNull();
  });
  it('stops what the server stops, with a reason in plain words', () => {
    expect(lib.checkCommunityText('Send nudes')).toEqual(expect.any(String));
    expect(lib.checkCommunityText('Send nudes')).not.toMatch(/dare/i);
  });
  it('tidies an @handle', () => {
    expect(lib.tidyHandle('  @Dark_Souls ')).toBe('dark_souls');
    expect(lib.tidyHandle('@@ads')).toBe('ads');
  });
  it('makes search words safe: only letters, numbers and _ reach the server', () => {
    expect(lib.searchPattern('dark souls')).toBe('*dark*souls*');
    expect(lib.searchPattern('@crypto')).toBe('*crypto*');
    expect(lib.searchPattern('a,b),handle.eq.x')).toBe('*a*b*handle*eq*x*');
    expect(lib.searchPattern('  ,() ')).toBeNull();
    expect(lib.searchPattern('café')).toBe('*café*');
  });
  it('knows a server without communities yet', () => {
    expect(lib.noCommunitiesHere({ code: 'PGRST205' })).toBe(true);
    expect(lib.noCommunitiesHere({ code: '42P01' })).toBe(true);
    expect(lib.noCommunitiesHere({ code: '42501' })).toBe(false);
    expect(lib.noCommunitiesHere(null)).toBe(false);
  });
});

describe('reading', () => {
  it('finding: one topic and a safe search, biggest first', async () => {
    const { lib, asked } = setup({ answer: { data: [{ id: 'c1' }], error: null, status: 200 } });
    expect(await lib.fetchCommunities({ topic: 'gaming', search: 'dark,souls' })).toEqual([{ id: 'c1' }]);
    const steps = asked[0];
    expect(steps).toContainEqual(['eq', 'topic', 'gaming']);
    expect(steps).toContainEqual(['or', 'name.ilike.*dark*souls*,handle.ilike.*dark*souls*']);
    expect(steps).toContainEqual(['order', 'member_count', { ascending: false }]);
  });
  it('a server without communities gives null (the app says "coming soon"), other errors are thrown', async () => {
    expect(await setup({ answer: { data: null, error: { code: 'PGRST205' }, status: 404 } }).lib.fetchCommunities()).toBeNull();
    expect(await setup({ answer: { data: null, error: { code: 'PGRST205' }, status: 404 } }).lib.fetchMyCommunities('me')).toBeNull();
    await expect(setup({ answer: { data: null, error: { code: '500', message: 'down' }, status: 500 } }).lib.fetchCommunities()).rejects.toBeTruthy();
  });
  it('posts: only top-level posts; Newest pages back by time, Top sorts by likes', async () => {
    const { lib, asked } = setup({ answer: { data: [{ id: 'p1', author: [{ id: 'u1' }] }], error: null, status: 200 } });
    const posts = await lib.fetchCommunityPosts('c1', 'new', '2026-12-12T10:00:00Z');
    expect(posts[0].author).toEqual({ id: 'u1' });
    expect(asked[0]).toContainEqual(['is', 'reply_to', null]);
    expect(asked[0]).toContainEqual(['lt', 'created_at', '2026-12-12T10:00:00Z']);
    await lib.fetchCommunityPosts('c1', 'top');
    expect(asked[1]).toContainEqual(['order', 'like_count', { ascending: false }]);
  });
  it('members: owner first, then mods, then everyone else', async () => {
    const data = [
      { user_id: 'a', role: 'member', person: null },
      { user_id: 'b', role: 'mod', person: null },
      { user_id: 'c', role: 'owner', person: [{ id: 'c' }] },
    ];
    const members = await setup({ answer: { data, error: null, status: 200 } }).lib.fetchCommunityMembers('c1');
    expect(members.map((m) => m.role)).toEqual(['owner', 'mod', 'member']);
    expect(members[0].person).toEqual({ id: 'c' });
  });
  it('no likes asked for = no trip to the server', async () => {
    const { lib, asked } = setup();
    expect([...(await lib.fetchMyCommunityLikes('me', []))]).toEqual([]);
    expect(asked).toHaveLength(0);
  });
});

describe('doing things', () => {
  it('sends exactly the names the server functions take', async () => {
    const { lib, rpc } = setup();
    await lib.createCommunity('me', { name: ' Dark Souls ', handle: '@Dark_Souls', description: ' Git gud ', topic: 'gaming' });
    await lib.updateCommunity('me', 'c1', { name: 'DS', description: '', topic: 'gaming' });
    await lib.deleteCommunity('me', 'c1');
    await lib.joinCommunity('me', 'c1');
    await lib.leaveCommunity('me', 'c1');
    await lib.setCommunityRole('me', 'c1', 'p', 'mod');
    await lib.removeFromCommunity('me', 'c1', 'p');
    await lib.postInCommunity('me', 'c1', '  hello  ', 'p0');
    await lib.deleteCommunityPost('me', 'p1');
    await lib.likeCommunityPost('me', 'p1', true);
    await lib.reportCommunityPost('me', 'p1', 'spam');
    expect(rpc[0]).toEqual(['create_community', { name: 'Dark Souls', handle: 'dark_souls', description: 'Git gud', topic: 'gaming', expected_user_id: 'me' }]);
    expect(rpc[7]).toEqual(['post_in_community', { community: 'c1', body: 'hello', reply_to: 'p0', expected_user_id: 'me' }]);
    for (const [name, args] of rpc) {
      const signature = MIGRATION.match(new RegExp(`create or replace function public\\.${name}\\(([^)]*)\\)`));
      expect(signature, name).not.toBeNull();
      const params = signature[1].split(',').map((part) => part.trim().split(' ')[0]);
      expect(Object.keys(args).sort(), name).toEqual(params.sort());
    }
  });
  it('a refused action is thrown, so the screen can say why', async () => {
    const { lib } = setup({ rpcAnswer: { data: null, error: { code: 'P0001', message: 'Slow down' }, status: 400 } });
    await expect(lib.joinCommunity('me', 'c1')).rejects.toBeTruthy();
  });
});

describe('photos, pictures and adding people (14 Dec)', () => {
  it('a post with a photo makes it smaller, uploads it, then sends its name', async () => {
    const { lib, rpc, uploads } = setup();
    await lib.postInCommunity('me', 'c1', ' Leg day ', 'r1', 'file:///gym.jpg');
    expect(uploads).toEqual([['me', 'file:///gym.jpg@1440']]);
    expect(rpc.at(-1)).toEqual(['post_in_community', { community: 'c1', body: 'Leg day', reply_to: 'r1', photo: 'me/new.jpg', expected_user_id: 'me' }]);
  });
  it('words only: no upload, and the first version of the call', async () => {
    const { lib, rpc, uploads } = setup();
    await lib.postInCommunity('me', 'c1', 'hi');
    expect(uploads).toEqual([]);
    expect(rpc.at(-1)).toEqual(['post_in_community', { community: 'c1', body: 'hi', reply_to: null, expected_user_id: 'me' }]);
  });
  it('the community picture, removing it, and adding a friend', async () => {
    const { lib, rpc } = setup();
    await lib.setCommunityPhoto('me', 'c1', 'file:///logo.jpg');
    expect(rpc.at(-1)).toEqual(['set_community_photo', { community: 'c1', photo: 'me/new.jpg', expected_user_id: 'me' }]);
    await lib.setCommunityPhoto('me', 'c1', null);
    expect(rpc.at(-1)).toEqual(['set_community_photo', { community: 'c1', photo: null, expected_user_id: 'me' }]);
    await lib.addToCommunity('me', 'c1', 'sam');
    expect(rpc.at(-1)).toEqual(['add_to_community', { community: 'c1', person: 'sam', expected_user_id: 'me' }]);
  });
  it('photos are for 18 and over', async () => {
    expect(await setup({ adult: true }).lib.canPostCommunityPhotos()).toBe(true);
    expect(await setup({ adult: false }).lib.canPostCommunityPhotos()).toBe(false);
  });
});

// Hidden 18 Dec 2026 (the owner, with the Plans tab), shown again 19 Dec (Pull up | Friends | Communities on Home).
describe('the switch', () => {
  it('COMMUNITIES_SHOWN is on, written the way the other switches are (one line to hide it again)', () => {
    const { lib } = setup();
    expect(lib.COMMUNITIES_SHOWN).toBe(true);
    expect(readFileSync('src/lib/communities.ts', 'utf8')).toContain('export const COMMUNITIES_SHOWN: boolean = true;');
  });

  it('the library itself still works while hidden (the code stays, so switching back on is safe)', () => {
    const { lib } = setup();
    expect(lib.COMMUNITY_TOPICS.length).toBeGreaterThan(0);
    expect(lib.topicLabel('gaming')).toBe('Gaming');
  });
});
