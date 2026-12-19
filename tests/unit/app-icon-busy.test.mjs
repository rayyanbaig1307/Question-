// Changing the app icon when the iPhone says "Resource temporarily unavailable" (src/lib/appIcons.ts): the phone is
// still busy with the icon, so the app asks again a moment later instead of showing an error at once
// (the owner, 16 Dec 2026: "How come it doesn't let me change to peekaboo logo").
import { expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

const BUSY = "The operation couldn’t be completed. Resource temporarily unavailable";

// `answers`: what the iPhone says to each try, in order: 'ok', or the words of an error.
function setup(answers) {
  const asked = [];
  const waits = [];
  const lib = loadLibrary('appIcons', {
    rewrite: (source) => source.replace(/require\('(\.\.\/\.\.\/assets\/[^']+)'\)/g, "'$1'"),
    mocks: {
      expo: { requireOptionalNativeModule: (name) => (name === 'ExpoApplication' ? { nativeBuildVersion: '18' } : {}) },
      'react-native': { Platform: { OS: 'ios' } },
      'expo-alternate-app-icons': {
        supportsAlternateIcons: true,
        getAppIconName: () => null,
        setAlternateAppIcon: async (name) => {
          asked.push(name);
          const answer = answers[asked.length - 1] ?? 'ok';
          if (answer !== 'ok') throw new Error(answer);
        },
      },
    },
  });
  const set = (key) => lib.setAppIcon(key, async (ms) => { waits.push(ms); });
  return { lib, asked, waits, set };
}

it('works first time: asked once, no waiting', async () => {
  const { asked, waits, set } = setup(['ok']);
  await set('peekaboo');
  expect(asked).toEqual(['Peekaboo']);
  expect(waits).toEqual([]);
});

it('the iPhone is busy once: it waits a moment, asks again, and the icon changes', async () => {
  const { lib, asked, waits, set } = setup([BUSY, 'ok']);
  await set('peekaboo');
  expect(asked).toEqual(['Peekaboo', 'Peekaboo']);
  expect(waits).toEqual([lib.ICON_BUSY_WAIT_MS]);
});

it('still busy after every try: it gives up with words that say what to do', async () => {
  const { lib, asked, set } = setup([BUSY, BUSY, BUSY, BUSY]);
  await expect(set('midnight')).rejects.toThrow(lib.ICON_STILL_BUSY);
  expect(asked.length).toBe(lib.ICON_BUSY_TRIES);
  // A stuck iPhone only lets go after a restart (iOS 26.1+), so the words must say that – not "wait and try again".
  expect(lib.ICON_STILL_BUSY).toMatch(/off and on again/);
  expect(lib.ICON_STILL_BUSY).not.toMatch(/wait/i);
});

it('any other answer from the iPhone is not asked again', async () => {
  const { asked, waits, set } = setup(['The requested operation is not supported']);
  await expect(set('peekaboo')).rejects.toThrow('not supported');
  expect(asked.length).toBe(1);
  expect(waits).toEqual([]);
});

it('going back to Classic asks the iPhone for its normal icon', async () => {
  const { asked, set } = setup(['ok']);
  await set('classic');
  expect(asked).toEqual([null]);
});
