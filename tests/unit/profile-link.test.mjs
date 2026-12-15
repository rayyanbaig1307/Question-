// 🔗 One link on your profile (src/lib/profileLink.ts, the owner 8 Dec 2026). Here: tidying and checking what
// someone types (the same list the database test uses, so the app and the server always agree), the short form on
// the button, what the server sends, and saving.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';
import { LINK_CASES, TOO_LONG, WORDS, WRONG } from './profile-link-cases.mjs';

function setup({ rpc } = {}) {
  const calls = { rpc: [], opened: [] };
  const supabase = { rpc: async (name, args) => { calls.rpc.push([name, args]); return rpc?.(name, args) ?? { data: null, error: null, status: 200 }; } };
  const mocks = { 'react-native': { Linking: { openURL: async (url) => { calls.opened.push(url); } } } };
  const lib = loadLibrary('profileLink', { wordFilter: true, supabase, mocks });
  return { lib, calls };
}

describe('tidying and checking a link (the same rules as the server)', () => {
  const { lib } = setup();
  it('the messages are the ones the server sends', () => {
    expect(lib.LINK_WRONG).toBe(WRONG);
    expect(lib.LINK_TOO_LONG).toBe(TOO_LONG);
    expect(lib.LINK_MAX).toBe(200);
  });
  for (const [typed, tidied, problem] of LINK_CASES) {
    it(`${JSON.stringify(typed)} → ${JSON.stringify(tidied)}: ${problem ?? 'fine'}`, () => {
      expect(lib.cleanLink(typed)).toBe(tidied);
      expect(lib.checkLink(tidied)).toBe(problem);
      // Only a link in the right shape may ever be opened (the word check is only for saving).
      expect(lib.safeLink(tidied)).toBe(tidied !== '' && (problem === null || problem === WORDS) ? tidied : null);
    });
  }
});

describe('the button on a profile', () => {
  const { lib, calls } = setup();
  it('the short form: no https://, no www., no / at the end, cut with … when long', () => {
    expect(lib.shortLink('https://example.com/shop')).toBe('example.com/shop');
    expect(lib.shortLink('https://www.example.com/')).toBe('example.com');
    expect(lib.shortLink('https://linktr.ee/ray_b?x=1')).toBe('linktr.ee/ray_b?x=1');
    const long = 'https://shop.example.com/collections/summer-2027/hoodies';
    expect(lib.shortLink(long)).toBe('shop.example.com/collections/su…');
    expect(lib.shortLink(long)).toHaveLength(lib.LINK_CHIP_MAX);
    // For screen readers: never cut.
    expect(lib.shortLink(long, null)).toBe('shop.example.com/collections/summer-2027/hoodies');
  });
  it('the web address said before opening', () => {
    expect(lib.linkHost('https://www.example.com/shop?x=1')).toBe('www.example.com');
    expect(lib.linkHost('https://linktr.ee')).toBe('linktr.ee');
    expect(lib.linkHost('https://example.com#top')).toBe('example.com');
  });
  it('a link the app may not open is dropped', () => {
    for (const bad of [null, undefined, 42, '', 'http://example.com', 'javascript:alert(1)', 'https://1.2.3.4', 'https://localhost', 'https://a:b@example.com']) {
      expect(lib.safeLink(bad), String(bad)).toBe(null);
    }
  });
  it('opening it hands it to the phone', async () => {
    await lib.openProfileLink('https://example.com/shop');
    expect(calls.opened).toEqual(['https://example.com/shop']);
  });
});

describe('saving', () => {
  it('sends the link for this account; empty takes it off', async () => {
    const { lib, calls } = setup({ rpc: (_name, args) => ({ data: { link: args.link || null, shown: true }, error: null }) });
    expect(await lib.saveMyLink('me', 'https://example.com/shop')).toBe('https://example.com/shop');
    expect(await lib.saveMyLink('me', null)).toBe(null);
    expect(calls.rpc).toEqual([
      ['save_my_link', { link: 'https://example.com/shop', expected_user_id: 'me' }],
      ['save_my_link', { link: '', expected_user_id: 'me' }],
    ]);
  });
  it('a refusal is passed on', async () => {
    const { lib } = setup({ rpc: () => ({ data: null, error: { code: 'P0001', message: WRONG } }) });
    await expect(lib.saveMyLink('me', 'https://example')).rejects.toMatchObject({ message: WRONG });
  });
});

describe('with the social links', () => {
  const socialsWith = (data) => {
    const supabase = { rpc: async () => ({ data, error: null, status: 200 }) };
    return loadLibrary('socials', { wordFilter: true, supabase, mocks: { 'react-native': { Linking: { openURL: async () => {} } } } });
  };
  it('the link arrives with the social links; one the app may not open is dropped', async () => {
    expect(await socialsWith({ snapchat: null, instagram: null, tiktok: null, link: 'https://example.com/shop', shown: true }).fetchSocials('ray'))
      .toEqual({ snapchat: null, instagram: null, tiktok: null, link: 'https://example.com/shop', shown: true });
    expect((await socialsWith({ snapchat: 'ray', link: 'javascript:alert(1)', shown: true }).fetchSocials('ray')).link).toBe(null);
    expect((await socialsWith({ snapchat: 'ray', link: null, shown: true }).socialsAvailable('me')).link).toBe(null);
  });
  it('a server without profile links (the old socials_of) sends no "link" at all – then Edit profile has no Link box', async () => {
    const mine = await socialsWith({ snapchat: 'ray', instagram: null, tiktok: null, shown: true }).socialsAvailable('me');
    expect('link' in mine).toBe(false);
  });
  it('the server and the app have the same rules written down', () => {
    const sql = readFileSync('supabase/migrations/20270131000000_profile_link.sql', 'utf8');
    const app = readFileSync('src/lib/profileLink.ts', 'utf8');
    const host = "^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]([a-z0-9-]{0,61}[a-z0-9])$";
    expect(sql).toContain(`host !~ '${host}'`);
    expect(app).toContain(`const HOST = /${host}/;`);
    expect(sql).toContain("host ~ '(^|[.])(localhost|local)$'");
    expect(app).toContain('const NOT_ON_THE_WEB = /(^|[.])(localhost|local)$/;');
    expect(sql).toContain("private.blocked_word(value, 'name')");
    expect(app).toContain("checkClean(value, 'name')");
    expect(sql).toContain(WRONG.replace("'", "''"));
    expect(sql).toContain(TOO_LONG);
    // No backslashes in the SQL (so nothing can change it on the way).
    expect(sql).not.toContain('\\');
  });
});
