// Social links on your profile (src/lib/socials.ts, the owner 6 Dec 2026): Snapchat, Instagram and TikTok usernames
// that only friends see. Here: tidying what someone types or pastes, the friendly checks, the links that open each
// app, and that nothing is shown when the server sends nothing.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

function setup({ rpc } = {}) {
  const calls = { rpc: [], opened: [] };
  const supabase = { rpc: async (name, args) => { calls.rpc.push([name, args]); return rpc?.(name, args) ?? { data: null, error: null, status: 200 }; } };
  const lib = loadLibrary('socials', { wordFilter: true,
    supabase,
    mocks: { 'react-native': { Linking: { openURL: async (url) => { calls.opened.push(url); } } } },
  });
  return { lib, calls };
}

describe('tidying what someone types', () => {
  const { lib } = setup();
  it('a leading "@" and spaces go', () => {
    expect(lib.cleanSocial('@ray.snap')).toBe('ray.snap');
    expect(lib.cleanSocial('  @@ray_b  ')).toBe('ray_b');
    expect(lib.cleanSocial('ray tok')).toBe('raytok');
    expect(lib.cleanSocial('')).toBe('');
  });
  it('a pasted link becomes just the username', () => {
    expect(lib.cleanSocial('https://www.snapchat.com/add/ray.snap')).toBe('ray.snap');
    expect(lib.cleanSocial('snapchat.com/add/ray.snap?share_id=abc&locale=en')).toBe('ray.snap');
    expect(lib.cleanSocial('https://instagram.com/ray_b')).toBe('ray_b');
    expect(lib.cleanSocial('https://www.instagram.com/ray_b/?hl=en')).toBe('ray_b');
    expect(lib.cleanSocial('http://m.tiktok.com/@ray-tok')).toBe('ray-tok');
    expect(lib.cleanSocial('https://www.tiktok.com/@ray_tok?lang=en#top')).toBe('ray_tok');
    expect(lib.cleanSocial('https://www.tiktok.com/@ray%5Ftok')).toBe('ray_tok');
    // A link with no name in it leaves nothing.
    expect(lib.cleanSocial('https://instagram.com/')).toBe('');
  });
  it('anything else is left for the check to explain', () => {
    expect(lib.cleanSocial('ray!')).toBe('ray!');
    expect(lib.cleanSocial('https://example.com/ray')).toBe('https://example.com/ray');
  });
});

describe('the friendly checks', () => {
  const { lib } = setup();
  it('empty is fine (every app is optional), and so are letters, numbers, dots, underscores and dashes', () => {
    for (const fine of ['', 'ray', 'Ray.Snap', 'ray_b', 'ray-tok', 'r', 'a'.repeat(30), '123']) expect(lib.checkSocial(fine), fine).toBe(null);
  });
  it('too long, or with anything else in it, says what to do', () => {
    expect(lib.checkSocial('a'.repeat(31))).toMatch(/too long/);
    for (const wrong of ['ray!', 'ray b', 'https://example.com/ray', 'rày', 'ray/b', 'ray@b']) {
      expect(lib.checkSocial(wrong), wrong).toMatch(/Just the username/);
    }
  });
  it('a swear word is refused like in an @username', () => {
    expect(lib.checkSocial('fuck.this')).not.toBe(null);
  });
});

describe('the buttons on a profile', () => {
  const { lib, calls } = setup();
  it('only the apps that are filled in show, in order, each with the right link', () => {
    const pills = lib.socialPills({ snapchat: 'ray.snap', instagram: null, tiktok: 'ray_tok' });
    expect(pills.map((pill) => [pill.key, pill.username, pill.url, pill.icon])).toEqual([
      ['snapchat', 'ray.snap', 'https://www.snapchat.com/add/ray.snap', 'logo-snapchat'],
      ['tiktok', 'ray_tok', 'https://www.tiktok.com/@ray_tok', 'logo-tiktok'],
    ]);
    expect(lib.socialPills({ snapchat: null, instagram: 'ray_b', tiktok: null })[0].url).toBe('https://instagram.com/ray_b');
    expect(lib.socialPills(null)).toEqual([]);
    expect(lib.socialPills({ snapchat: null, instagram: null, tiktok: null })).toEqual([]);
  });
  it('a tap opens the link (the phone opens the app if it is installed, the website if not)', async () => {
    await lib.openSocial('https://instagram.com/ray_b');
    expect(calls.opened).toEqual(['https://instagram.com/ray_b']);
  });
});

describe('what the server sends', () => {
  it('a friend\'s links arrive as they are; nothing sent means nothing shown', async () => {
    const friend = setup({ rpc: () => ({ data: { snapchat: 'ray.snap', instagram: null, tiktok: '', shown: true }, error: null, status: 200 }) });
    expect(await friend.lib.fetchSocials('ray')).toEqual({ snapchat: 'ray.snap', instagram: null, tiktok: null, shown: true });
    expect(friend.calls.rpc).toEqual([['socials_of', { person: 'ray' }]]);
    const stranger = setup({ rpc: () => ({ data: null, error: null, status: 200 }) });
    expect(await stranger.lib.fetchSocials('ray')).toBe(null);
  });
  it('a server without social links (or switched off by the owner) gives nothing; a real error is passed on', async () => {
    for (const answer of [
      { data: null, error: { code: 'PGRST202' }, status: 404 },
      { data: null, error: { code: '42883' }, status: 404 },
      { data: null, error: { code: '42501' }, status: 403 },
    ]) {
      const { lib } = setup({ rpc: () => answer });
      expect(await lib.fetchSocials('ray')).toBe(null);
      expect(await lib.socialsAvailable('me')).toBe(null);
    }
    const broken = setup({ rpc: () => ({ data: null, error: { code: '57014', message: 'timeout' }, status: 500 }) });
    await expect(broken.lib.fetchSocials('ray')).rejects.toMatchObject({ code: '57014' });
  });
  it('your own: with nothing saved yet the boxes are empty and the switch is on', async () => {
    const { lib } = setup({ rpc: () => ({ data: { snapchat: null, instagram: null, tiktok: null, shown: true }, error: null, status: 200 }) });
    expect(await lib.socialsAvailable('me')).toEqual({ snapchat: null, instagram: null, tiktok: null, shown: true });
  });
  it('saving sends the three usernames for this account, and the switch is saved on its own', async () => {
    const { lib, calls } = setup({ rpc: (name, args) => ({ data: name === 'save_my_socials' ? { snapchat: args.snapchat || null, instagram: null, tiktok: null, shown: true } : true, error: null }) });
    expect(await lib.saveMySocials('me', { snapchat: 'ray.snap', instagram: null, tiktok: null })).toEqual({ snapchat: 'ray.snap', instagram: null, tiktok: null, shown: true });
    await lib.setSocialsShown('me', false);
    expect(calls.rpc).toEqual([
      ['save_my_socials', { snapchat: 'ray.snap', instagram: '', tiktok: '', expected_user_id: 'me' }],
      ['set_socials_shown', { shown: false, expected_user_id: 'me' }],
    ]);
  });
});

describe('how it is wired up', () => {
  const read = (path) => readFileSync(path, 'utf8');
  it('the usernames are never columns of the profile (everyone can read profiles), and the app never reads the table', () => {
    const sql = read('supabase/migrations/20270122000000_profile_socials.sql');
    expect(sql).toContain('create table if not exists public.profile_socials');
    expect(sql).not.toMatch(/alter table public\.profiles/);
    expect(sql).toContain('using (user_id = (select auth.uid()));');
    expect(sql).toContain('not private.live_friends(person, me)');
    expect(sql).toContain('not found.show_to_friends');
    for (const path of ['src/lib/socials.ts', 'src/lib/profiles.ts', 'src/components/profile/ProfilePage.tsx']) {
      expect(read(path), path).not.toMatch(/from\('profile_socials'\)/);
    }
    // No backslashes (so the Supabase tool can't change anything on the way).
    expect(sql).not.toContain('\\');
  });
  it('the profile shows the pills under the bio, Edit profile has the boxes, Settings has the switch', () => {
    // (A profile and the Me tab are one page: components/profile/ProfilePage.tsx.) The bio, then the pills.
    expect(read('src/components/profile/ProfilePage.tsx')).toMatch(/\{bio\}\n\s*<\/Text>\n\s*\) : null\}\n[^\n]*\n\s*<SocialPills socials=\{socials\} \/>/);
    expect(read('src/app/(app)/edit-profile.tsx')).toContain('await saveMySocials(userId, socials);');
    expect(read('src/app/(app)/settings.tsx')).toContain('title="Show my socials to friends"');
  });
});
