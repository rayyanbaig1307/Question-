import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { loadLibrary } from './libHarness.mjs';

// Your Peekaboo code (src/lib/profileCode.ts): the words inside the QR code on your invite card, and reading
// a username back out of a scanned code. What a camera reads can be anything, so the reading is strict.
const code = loadLibrary('profileCode');
const LINK = 'https://apps.apple.com/app/id6829561855';

describe('the words in a Peekaboo code', () => {
  it('has no imports at all', () => {
    const source = readFileSync('src/lib/profileCode.ts', 'utf8');
    expect(source).not.toMatch(/^\s*import\s/m);
    expect(source).not.toMatch(/\brequire\(/);
  });

  it('uses the very same App Store link as every invite (src/lib/invite.ts)', () => {
    const invite = readFileSync('src/lib/invite.ts', 'utf8');
    const appStore = invite.match(/export const APP_STORE_LINK = '([^']+)';/)?.[1];
    expect(appStore).toBe(LINK);
    expect(code.PROFILE_CODE_LINK).toBe(appStore);
  });

  it('is the App Store link, then #@ and your username', () => {
    expect(code.profileCodeText('alice')).toBe(`${LINK}#@alice`);
    expect(code.profileCodeText('ray.the_1st')).toBe(`${LINK}#@ray.the_1st`);
    // A phone's own camera opens the part before "#": Peekaboo's App Store page.
    expect(code.profileCodeText('alice').split('#')[0]).toBe(LINK);
  });

  it('tidies the username: spaces around it, an @ in front and capitals', () => {
    expect(code.profileCodeText('  @Alice ')).toBe(`${LINK}#@alice`);
    expect(code.profileCodeText('@@SAM_1')).toBe(`${LINK}#@sam_1`);
  });

  it('gives no code when there is no username to put in it', () => {
    for (const none of [null, undefined, '', '   ', '@', 'two words', 'näme', 'a/b', 'a#b', 'x'.repeat(31), 42, {}, []]) {
      expect(code.profileCodeText(none), String(none)).toBeNull();
    }
  });
});

describe('reading a scanned code', () => {
  it('finds the username in a code Peekaboo made (there and back again)', () => {
    for (const name of ['abc', 'alice', 'ray.the_1st', 'a', '0', '_._', 'x'.repeat(20), 'x'.repeat(30)]) {
      expect(code.usernameFromCode(code.profileCodeText(name)), name).toBe(name);
    }
  });

  it('is fine with spaces or a line break around the code, and makes capitals in the username small', () => {
    expect(code.usernameFromCode(`  ${LINK}#@alice \n`)).toBe('alice');
    expect(code.usernameFromCode(`${LINK}#@ALICE`)).toBe('alice');
    expect(code.usernameFromCode(`${LINK}#@Ray.The_1st`)).toBe('ray.the_1st');
  });

  it('refuses every other link: other sites, other apps, other spellings of the link', () => {
    const others = [
      'https://apps.apple.com/app/id1234567890#@alice', // another app
      'https://apps.apple.com/app/id68295618555#@alice', // one digit more
      'https://apps.apple.com/us/app/id6829561855#@alice',
      'https://apps.apple.com/app/peekaboo/id6829561855#@alice',
      'http://apps.apple.com/app/id6829561855#@alice', // not https
      'HTTPS://APPS.APPLE.COM/APP/ID6829561855#@alice',
      'https://APPS.apple.com/app/id6829561855#@alice',
      'https://apps.apple.com.evil.example/app/id6829561855#@alice',
      'https://evil.example/app/id6829561855#@alice',
      'https://evil.example/?next=https://apps.apple.com/app/id6829561855#@alice',
      'https://user@apps.apple.com/app/id6829561855#@alice',
      'https://apps.apple.com:443/app/id6829561855#@alice',
      'https://apps.apple.com/app/id6829561855/#@alice',
      'https://apps.apple.com/app/id6829561855?x=1#@alice',
      'https://apps.apple.com/app/id6829561855@alice',
      'https://apps.apple.com/app/id6829561855#alice',
      'https://apps.apple.com/app/id6829561855#@',
      'https://apps.apple.com/app/id6829561855',
      'apps.apple.com/app/id6829561855#@alice',
      'peekaboo://profile/alice',
      'https://peekaboo-4gz.pages.dev/invite?c=BCDFGHJKLM', // an old invite link is not a profile code
      '@alice',
      'alice',
      '',
    ];
    for (const text of others) expect(code.usernameFromCode(text), text).toBeNull();
  });

  it('refuses extra words before, after or inside the code', () => {
    const extra = [
      `x${LINK}#@alice`,
      `Scan me: ${LINK}#@alice`,
      `${LINK}#@alice and more`,
      `${LINK}#@alice\n${LINK}#@bob`,
      `${LINK}#@alice#@bob`,
      `${LINK}#@alice?x=1`,
      `${LINK}#@alice/`,
      `${LINK}#@alice/../bob`,
      `${LINK}#@ alice`,
      `${LINK}#@al ice`,
      `${LINK}#@@alice`,
      `${LINK}# @alice`,
    ];
    for (const text of extra) expect(code.usernameFromCode(text), text).toBeNull();
  });

  it('refuses usernames that are too long or have other letters in them', () => {
    const bad = [
      'x'.repeat(31), // too long
      'x'.repeat(300),
      'al-ice',
      'al+ice',
      'al%20ice',
      'alice%00',
      'alice<script>',
      "alice'--",
      'älice',
      'аlice', // a Cyrillic "а" that looks like "a"
      'Kim', // the Kelvin sign: it turns into a plain "k" when made small
      'ali​ce', // a letter nobody can see
      'alice\u0000',
      '😀',
    ];
    for (const name of bad) expect(code.usernameFromCode(`${LINK}#@${name}`), name).toBeNull();
  });

  it('refuses anything that is not text, without throwing', () => {
    for (const odd of [null, undefined, 42, true, {}, [], [`${LINK}#@alice`], { data: `${LINK}#@alice` }, () => 'x']) {
      expect(code.usernameFromCode(odd)).toBeNull();
    }
  });
});
