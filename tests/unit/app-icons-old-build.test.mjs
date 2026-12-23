// App icons on the three kinds of download (src/lib/appIcons.ts, src/lib/appBuild.ts):
// - Peekaboo downloads (build 15 and older, and every build after 18): the pink icon is the normal one, and there is
//   no extra "Peekaboo" icon, so the list must not offer it there;
// - the Glimpse downloads (builds 16–18): the normal icon is the eye, and the pink one is the extra icon "Peekaboo".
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

it('knows which builds are the Glimpse downloads', () => {
  const icons = load('18');
  for (const build of ['16', '17', '18']) expect(icons.isGlimpseBuild(build)).toBe(true);
  for (const build of ['10', '15', '19', '20', '100']) expect(icons.isGlimpseBuild(build)).toBe(false);
  for (const build of [null, undefined, '', 'abc', '0', '-3']) expect(icons.isGlimpseBuild(build)).toBe(false);
});

it('a Glimpse build offers Classic (the eye) and the pink Peekaboo icon', () => {
  for (const build of ['16', '17', '18']) {
    const icons = load(build).APP_ICONS;
    expect(icons.map((icon) => icon.key).slice(0, 2)).toEqual(['classic', 'peekaboo']);
    expect(icons[0].preview).toBe('../../assets/icons/preview/glimpse.png');
    expect(icons.find((icon) => icon.key === 'peekaboo').name).toBe('Peekaboo');
    expect(icons.find((icon) => icon.key === 'peekaboo').preview).toBe('../../assets/icons/preview/classic.png');
  }
});

it('a Peekaboo build (old or new) has no Peekaboo choice, and Classic shows the pink picture it really is', () => {
  const glimpse = load('18').APP_ICONS;
  for (const build of ['10', '15', '19', '25', null]) {
    const icons = load(build).APP_ICONS;
    expect(icons.some((icon) => icon.key === 'peekaboo'), `build ${build}`).toBe(false);
    expect(icons).toHaveLength(glimpse.length - 1);
    expect(icons[0].key).toBe('classic');
    expect(icons[0].name).toBe(null);
    expect(icons[0].preview).toBe('../../assets/icons/preview/classic.png');
  }
});

it('every other icon is the same on every download', () => {
  const rest = (build) => load(build).APP_ICONS.filter((icon) => icon.key !== 'classic' && icon.key !== 'peekaboo');
  expect(rest('15')).toEqual(rest('18'));
  expect(rest('19')).toEqual(rest('18'));
});
