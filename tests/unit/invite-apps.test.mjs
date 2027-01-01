import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { loadLibrary } from './libHarness.mjs';

// The round buttons under your invite card (src/lib/inviteApps.ts): Copy link, Instagram, WhatsApp, Snapchat,
// Messages. Loaded with the REAL invite words (lib/invite.ts) and the REAL copy helper (lib/copyText.ts); only
// the phone itself is a stand-in: its clipboard, its share sheet and "open this link in another app".

const APP_STORE = 'https://apps.apple.com/app/id6829561855';
const ALICE_WORDS = `Add me on Peekaboo 👀 My username is @alice – type it at "Who invited you?" when you sign up\n${APP_STORE}`;
const NO_NAME_WORDS = `Come hang out with me on Peekaboo 👀\n${APP_STORE}`;

// `os`: the phone. `installed(link)`: false = that app is not on the phone (opening it fails).
// `clipboard`: false = this phone can't copy in one tap. `shareFails`: the share sheet itself breaks.
function load({ os = 'ios', installed = () => true, clipboard = true, shareFails = false, openThrowsNow = false } = {}) {
  const log = [];
  const waits = [];
  const mocks = {
    'react-native': {
      Platform: { OS: os },
      Linking: {
        // (No canOpenURL here on purpose: the app must not ask first – it needs a list in the app's settings.)
        openURL: (link) => {
          log.push(['open', link]);
          if (openThrowsNow) throw new Error('No app for this link');
          return installed(link) ? Promise.resolve(true) : Promise.reject(new Error('No app for this link'));
        },
      },
      Share: {
        sharedAction: 'sharedAction',
        dismissedAction: 'dismissedAction',
        share: async (content) => {
          log.push(['share', content]);
          if (shareFails) throw new Error('The share sheet broke');
          return { action: 'sharedAction' };
        },
      },
      TurboModuleRegistry: {
        get: (name) => (name === 'Clipboard' && clipboard ? { setString: (text) => log.push(['copy', text]) } : null),
      },
    },
    '@react-native-async-storage/async-storage': { __esModule: true, default: { getItem: async () => null, setItem: async () => {}, removeItem: async () => {} } },
    './auth': { runAfterSignOut() {} },
  };
  const lib = loadLibrary('inviteApps', {
    mocks,
    globals: {
      // The short wait before the other app opens happens at once here, and is written down.
      setTimeout: (callback, ms) => { waits.push(ms); log.push(['wait', ms]); callback(); return 0; },
      console: { ...console, warn() {} },
    },
  });
  return { lib, log, waits };
}
const kinds = (log) => log.map(([kind]) => kind);
const bodyOf = (link) => decodeURIComponent(link.slice(link.indexOf('=') + 1));

describe('Copy link', () => {
  it('puts your invite words on the clipboard: your username, then the App Store link last', async () => {
    const { lib, log } = load();
    expect(await lib.copyInviteLink('alice')).toBe('copied');
    expect(log).toEqual([['copy', ALICE_WORDS]]);
    expect(ALICE_WORDS.split('\n').at(-1)).toBe(APP_STORE);
  });

  it('works without a username', async () => {
    const { lib, log } = load();
    expect(await lib.copyInviteLink(null)).toBe('copied');
    expect(log).toEqual([['copy', NO_NAME_WORDS]]);
  });

  it("opens the share sheet (it has Copy in it) on a phone that can't copy in one tap", async () => {
    const { lib, log } = load({ clipboard: false });
    expect(await lib.copyInviteLink('alice')).toBe('shared');
    expect(log).toEqual([['share', { message: ALICE_WORDS }]]);
  });
});

describe('Messages', () => {
  it('opens a new message with the invite words in it – "&body=" on an iPhone, "?body=" on Android', async () => {
    const iphone = load({ os: 'ios' });
    expect(await iphone.lib.inviteByMessages('alice')).toBe('opened');
    expect(iphone.log).toEqual([['open', `sms:&body=${encodeURIComponent(ALICE_WORDS)}`]]);

    const android = load({ os: 'android' });
    expect(await android.lib.inviteByMessages('alice')).toBe('opened');
    expect(android.log).toEqual([['open', `sms:?body=${encodeURIComponent(ALICE_WORDS)}`]]);

    // The words that arrive are exactly the invite, line break and emoji included.
    expect(bodyOf(iphone.log[0][1])).toBe(ALICE_WORDS);
    expect(bodyOf(android.log[0][1])).toBe(ALICE_WORDS);
    // Nothing in the link but safe letters: no raw space, line break, "#" or a second "&".
    for (const link of [iphone.log[0][1], android.log[0][1]]) expect(link.slice('sms:?body='.length)).toMatch(/^[A-Za-z0-9%._~!*'()-]+$/);
  });

  it('nobody is picked for you: the link has no phone number in it', () => {
    const { lib } = load();
    expect(lib.messagesLink('hi', 'ios')).toBe('sms:&body=hi');
    expect(lib.messagesLink('hi', 'android')).toBe('sms:?body=hi');
    expect(lib.messagesLink('hi', 'web')).toBe('sms:?body=hi');
  });

  it('opens the normal share sheet with the same words when Messages cannot be opened', async () => {
    const { lib, log } = load({ installed: () => false });
    expect(await lib.inviteByMessages('alice')).toBe('shared');
    expect(kinds(log)).toEqual(['open', 'share']);
    expect(log[1][1]).toEqual({ message: ALICE_WORDS });
  });
});

describe('WhatsApp', () => {
  it('opens WhatsApp with the invite words in it', async () => {
    for (const os of ['ios', 'android']) {
      const { lib, log } = load({ os });
      expect(await lib.inviteByWhatsApp('alice')).toBe('opened');
      expect(log).toEqual([['open', `whatsapp://send?text=${encodeURIComponent(ALICE_WORDS)}`]]);
      expect(bodyOf(log[0][1])).toBe(ALICE_WORDS);
    }
  });

  it('opens the normal share sheet when WhatsApp is not on the phone', async () => {
    const { lib, log } = load({ installed: (link) => !link.startsWith('whatsapp:') });
    expect(await lib.inviteByWhatsApp('alice')).toBe('shared');
    expect(kinds(log)).toEqual(['open', 'share']);
    expect(log[1][1]).toEqual({ message: ALICE_WORDS });
  });
});

describe('Instagram and Snapchat', () => {
  const apps = [
    ['inviteByInstagram', 'instagram://'],
    ['inviteBySnapchat', 'snapchat://'],
  ];

  it.each(apps)('%s: copies the words first, tells the screen, waits a moment, then opens the app', async (name, link) => {
    const { lib, log, waits } = load();
    const result = await lib[name]('alice', () => log.push(['note']));
    expect(result).toBe('opened');
    expect(log).toEqual([['copy', ALICE_WORDS], ['note'], ['wait', lib.READ_TOAST_MS], ['open', link]]);
    // Long enough to read "Copied. Paste it in …", short enough not to feel stuck.
    expect(waits).toEqual([lib.READ_TOAST_MS]);
    expect(lib.READ_TOAST_MS).toBeGreaterThanOrEqual(400);
    expect(lib.READ_TOAST_MS).toBeLessThanOrEqual(1200);
  });

  it.each(apps)('%s: the app only opens – nothing from the invite is put in the link', async (name, link) => {
    const { lib, log } = load();
    await lib[name]('alice');
    expect(log.at(-1)).toEqual(['open', link]);
  });

  it.each(apps)('%s: opens the normal share sheet when the app is not on the phone (the words stay copied)', async (name) => {
    const { lib, log } = load({ installed: () => false });
    expect(await lib[name]('alice', () => log.push(['note']))).toBe('shared');
    expect(kinds(log)).toEqual(['copy', 'note', 'wait', 'open', 'share']);
    expect(log.at(-1)[1]).toEqual({ message: ALICE_WORDS });
  });

  it.each(apps)("%s: on a phone that can't copy, only the share sheet shows – the app is not opened", async (name) => {
    const { lib, log } = load({ clipboard: false });
    expect(await lib[name]('alice', () => log.push(['note']))).toBe('shared');
    expect(log).toEqual([['share', { message: ALICE_WORDS }]]);
  });

  it.each(apps)('%s: a problem in the screen\'s note does not stop the app from opening', async (name, link) => {
    const { lib, log } = load();
    expect(await lib[name]('alice', () => { throw new Error('toast broke'); })).toBe('opened');
    expect(log.at(-1)).toEqual(['open', link]);
  });
});

describe('every button', () => {
  const all = ['copyInviteLink', 'inviteByMessages', 'inviteByWhatsApp', 'inviteByInstagram', 'inviteBySnapchat'];

  it('never throws, whatever the phone does', async () => {
    for (const options of [
      { installed: () => false, shareFails: true },
      { openThrowsNow: true },
      { openThrowsNow: true, shareFails: true },
      { clipboard: false, shareFails: true },
      { clipboard: false, installed: () => false, shareFails: true },
    ]) {
      for (const name of all) {
        const { lib } = load(options);
        const result = await lib[name]('alice');
        expect(['copied', 'opened', 'shared', 'nothing'], `${name} ${JSON.stringify(Object.keys(options))}`).toContain(result);
      }
    }
  });

  it('sends the same words as every other invite in the app, and nothing else', async () => {
    // Everything that leaves the phone, for every button, on a phone where every app is missing.
    for (const name of all) {
      const { lib, log } = load({ installed: () => false });
      await lib[name]('alice');
      for (const [kind, value] of log) {
        if (kind === 'copy') expect(value, name).toBe(ALICE_WORDS);
        if (kind === 'share') expect(value, name).toEqual({ message: ALICE_WORDS });
        if (kind === 'open' && value.includes('=')) expect(bodyOf(value), name).toBe(ALICE_WORDS);
      }
    }
  });

  it('never asks the phone "can you open this?" first (that needs a list in the app\'s settings)', () => {
    const source = readFileSync('src/lib/inviteApps.ts', 'utf8');
    expect(source).not.toMatch(/canOpenURL/);
    // Linking comes from React Native, like everywhere else in the app.
    expect(source).toMatch(/import \{ Linking, Platform \} from 'react-native';/);
    expect(source).not.toMatch(/expo-linking/);
  });
});
