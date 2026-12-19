// "Update the app" for people still on an old App Store download (src/lib/updateNudge.ts, src/lib/appBuild.ts).
// The owner, 17 Dec 2026: "The new update is out but the updated icon and glimpse name isn't showing for existing
// users" – the icon and the name come with the App Store download (1.2.1, build 18), never with an update over the
// air, so the app has to ask people on older downloads to update.
import { describe, expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

const STORE = 'https://apps.apple.com/app/id6829561855';

// What the phone says about itself. `build`: its download number. `os`: 'ios' or 'android'. `channel`: the update
// channel the download listens on (undefined: it can't say).
function phone({ build = '15', os = 'ios', application = true, channel } = {}) {
  return {
    expo: {
      requireOptionalNativeModule: (name) => (name === 'ExpoApplication' && application ? { nativeBuildVersion: build } : name === 'ExpoAlternateAppIcons' ? {} : null),
    },
    'react-native': { Platform: { OS: os } },
    ...(channel === undefined ? {} : { 'expo-updates': { channel } }),
  };
}

// `saved`: what the phone remembers.
function setup({ build = '15', os = 'ios', saved = {}, application = true, storage = 'ok', channel } = {}) {
  const opened = [];
  const lib = loadLibrary('updateNudge', {
    mocks: {
      ...phone({ build, os, application, channel }),
      'react-native': { Platform: { OS: os }, Linking: { openURL: async (url) => { opened.push(url); } } },
      '@react-native-async-storage/async-storage': {
        __esModule: true,
        default: {
          getItem: async (key) => { if (storage === 'broken') throw new Error('no storage'); return saved[key] ?? null; },
          setItem: async (key, value) => { if (storage === 'broken') throw new Error('no storage'); saved[key] = value; },
        },
      },
    },
  });
  return { lib, opened, saved };
}

describe('who is asked to update', () => {
  it('every App Store download from before the rename, on iPhone', () => {
    const { lib } = setup();
    for (const build of ['10', '12', '15']) expect(lib.needsStoreUpdate('ios', build, 'production')).toBe(true);
    // The rule is about the number: anything below the first Glimpse download.
    for (const build of ['1', '13', '14']) expect(lib.needsStoreUpdate('ios', build)).toBe(true);
  });

  it('nobody who already has the eye icon and the name Glimpse (builds 16, 17, 18 and later)', () => {
    const { lib } = setup();
    for (const build of ['16', '17', '18', '19', '100']) expect(lib.needsStoreUpdate('ios', build)).toBe(false);
  });

  it('nobody on Android: there is no newer Android download to send them to', () => {
    const { lib } = setup();
    expect(lib.needsStoreUpdate('android', '15')).toBe(false);
    expect(lib.needsStoreUpdate('web', '15')).toBe(false);
  });

  it("a phone that can't say its download number is left alone", () => {
    const { lib } = setup();
    for (const build of [null, undefined, '', 'abc', '0', '-3']) expect(lib.needsStoreUpdate('ios', build)).toBe(false);
  });

  it('the answer for THIS phone is worked out once, from what the phone says', () => {
    expect(setup({ build: '15', os: 'ios' }).lib.NEEDS_STORE_UPDATE).toBe(true);
    expect(setup({ build: '18', os: 'ios' }).lib.NEEDS_STORE_UPDATE).toBe(false);
    expect(setup({ build: '15', os: 'android' }).lib.NEEDS_STORE_UPDATE).toBe(false);
    // Expo Go and very old downloads without the part that tells the number.
    expect(setup({ application: false }).lib.NEEDS_STORE_UPDATE).toBe(false);
  });

  it('App Store downloads only: a test download from TestFlight is never sent to the App Store', () => {
    const { lib } = setup();
    expect(lib.needsStoreUpdate('ios', '15', 'production')).toBe(true);
    // The owner's TestFlight downloads (testing) and the older ones (preview) get their updates in TestFlight.
    for (const channel of ['testing', 'preview', 'something-else']) expect(lib.needsStoreUpdate('ios', '13', channel)).toBe(false);
    // A download that can't say its channel is treated as an App Store one: better one card too many than none.
    expect(lib.needsStoreUpdate('ios', '15', null)).toBe(true);
    expect(lib.needsStoreUpdate('ios', '15', undefined)).toBe(true);
    // The channel never makes a new download old.
    expect(lib.needsStoreUpdate('ios', '18', 'production')).toBe(false);
    expect(lib.needsStoreUpdate('android', '15', 'production')).toBe(false);
  });

  it('for THIS phone the channel is read from the download too', () => {
    expect(setup({ build: '15', channel: 'production' }).lib.NEEDS_STORE_UPDATE).toBe(true);
    expect(setup({ build: '14', channel: 'testing' }).lib.NEEDS_STORE_UPDATE).toBe(false);
    expect(setup({ build: '6', channel: 'preview' }).lib.NEEDS_STORE_UPDATE).toBe(false);
    expect(setup({ build: '18', channel: 'production' }).lib.NEEDS_STORE_UPDATE).toBe(false);
  });

  it('the icon list and the update card agree on what an old download is', () => {
    // The real icon list (lib/appIcons.ts), loaded as on a phone with this download number.
    const icons = (build) => loadLibrary('appIcons', {
      rewrite: (source) => source.replace(/require\('(\.\.\/\.\.\/assets\/[^']+)'\)/g, "'$1'"),
      mocks: {
        ...phone({ build }),
        'expo-alternate-app-icons': { supportsAlternateIcons: true, getAppIconName: () => null, setAlternateAppIcon: async () => {} },
      },
    });
    for (const build of ['10', '12', '15', '16', '17', '18']) {
      // An old download has no separate "Peekaboo" icon to offer (the pink one IS its normal icon)…
      const offersPeekaboo = icons(build).APP_ICONS.some((icon) => icon.key === 'peekaboo');
      // …and that is exactly the download the card asks to update.
      expect(setup({ build, channel: 'production' }).lib.NEEDS_STORE_UPDATE, `build ${build}`).toBe(!offersPeekaboo);
    }
    const builds = loadLibrary('appBuild', { mocks: { expo: { requireOptionalNativeModule: () => null } } });
    expect(builds.FIRST_GLIMPSE_BUILD).toBe(16);
    expect(builds.nativeBuild()).toBe(null);
  });
});

describe('opening the App Store', () => {
  it("goes straight to Glimpse's page in the App Store app", async () => {
    const { lib, opened } = setup();
    await lib.openStore(STORE);
    expect(opened).toEqual(['itms-apps://apps.apple.com/app/id6829561855']);
  });

  it('uses the normal link when the App Store link can not be opened', async () => {
    const { lib } = setup();
    const tried = [];
    await lib.openStore(STORE, async (url) => { tried.push(url); if (url.startsWith('itms-apps:')) throw new Error('no'); });
    expect(tried).toEqual(['itms-apps://apps.apple.com/app/id6829561855', STORE]);
  });

  it('says so when nothing could be opened, so the card can tell the person what to do', async () => {
    const { lib } = setup();
    await expect(lib.openStore(STORE, async () => { throw new Error('blocked'); })).rejects.toThrow('blocked');
  });

  it('a link that is not https is tried once, as it is', () => {
    const { lib } = setup();
    expect(lib.storeLinks('itms-apps://apps.apple.com/app/id1')).toEqual(['itms-apps://apps.apple.com/app/id1']);
  });
});

describe('"Not now"', () => {
  const NOW = 1_800_000_000_000;

  it('puts the card away for three days, then it comes back', async () => {
    const { lib } = setup();
    expect(await lib.updateCardHidden(NOW)).toBe(false);
    await lib.restUpdateCard(NOW);
    expect(await lib.updateCardHidden(NOW + 1000)).toBe(true);
    expect(await lib.updateCardHidden(NOW + lib.UPDATE_CARD_REST_MS - 1)).toBe(true);
    expect(await lib.updateCardHidden(NOW + lib.UPDATE_CARD_REST_MS)).toBe(false);
    expect(lib.UPDATE_CARD_REST_MS).toBe(3 * 24 * 60 * 60 * 1000);
  });

  it("a remembered time that is nonsense, or years ahead (a wrong clock), doesn't hide the card", () => {
    const { lib } = setup();
    for (const saved of [null, undefined, '', 'soon', 'NaN', String(NOW - 1), String(NOW + lib.UPDATE_CARD_REST_MS + 1), String(NOW * 2)]) {
      expect(lib.updateCardResting(saved, NOW)).toBe(false);
    }
    expect(lib.updateCardResting(String(NOW + 60_000), NOW)).toBe(true);
  });

  it("a phone that can't remember things still shows the card, and \"Not now\" doesn't break", async () => {
    const { lib } = setup({ storage: 'broken' });
    await lib.restUpdateCard(NOW);
    expect(await lib.updateCardHidden(NOW)).toBe(false);
  });
});
