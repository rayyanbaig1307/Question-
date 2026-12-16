// App icons on builds from before the rename to Glimpse (src/lib/appIcons.ts): those builds have the pink icon as
// their normal one and no extra "Peekaboo" icon, so the list must not offer it there.
import { expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

const load = (build) =>
  loadLibrary('appIcons', {
    // The small pictures are files; here each is just its own file name.
    rewrite: (source) => source.replace(/require\('(\.\.\/\.\.\/assets\/[^']+)'\)/g, "'$1'"),
    mocks: {
      expo: { requireOptionalNativeModule: (name) => (name === 'ExpoApplication' ? { nativeBuildVersion: build } : null) },
      'react-native': { Platform: { OS: 'ios' } },
    },
  });

it('knows which builds are from before Glimpse', () => {
  const icons = load('18');
  expect(icons.isBuildBeforeGlimpse('15')).toBe(true);
  expect(icons.isBuildBeforeGlimpse('10')).toBe(true);
  expect(icons.isBuildBeforeGlimpse('16')).toBe(false);
  expect(icons.isBuildBeforeGlimpse('18')).toBe(false);
  expect(icons.isBuildBeforeGlimpse(null)).toBe(false);
  expect(icons.isBuildBeforeGlimpse('abc')).toBe(false);
});

it('a Glimpse build offers Classic (the eye) and the old pink Peekaboo icon', () => {
  const icons = load('18').APP_ICONS;
  expect(icons.map((icon) => icon.key).slice(0, 2)).toEqual(['classic', 'peekaboo']);
  expect(icons.find((icon) => icon.key === 'peekaboo').name).toBe('Peekaboo');
});

it('an older build has no Peekaboo choice, and Classic shows the pink picture it really is', () => {
  const now = load('18').APP_ICONS;
  const old = load('15').APP_ICONS;
  expect(old.some((icon) => icon.key === 'peekaboo')).toBe(false);
  expect(old).toHaveLength(now.length - 1);
  expect(old[0].key).toBe('classic');
  expect(old[0].name).toBe(null);
  expect(old[0].preview).toBe(now.find((icon) => icon.key === 'peekaboo').preview);
});
