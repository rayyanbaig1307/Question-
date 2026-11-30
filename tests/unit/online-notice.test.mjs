import { expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

// The one-time card about See who's online 🟢 (src/lib/onlineNotice.ts), with a stand-in phone storage and a stand-in
// "Show when I'm online" answer. 30 Nov: friends now also see how long ago you were on (up to 2 days), so the card
// shows once more to people who tapped "Got it" on the first card (29 Nov, only the green dot). The card's words are
// in tests/frontend/online.test.cjs.

function setup({ stored = {}, show = true } = {}) {
  const storage = new Map(Object.entries(stored));
  const AsyncStorage = {
    getItem: async (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: async (key, value) => { storage.set(key, value); },
  };
  const asked = [];
  const online = { WAIT_WHEN_MISSING_MS: 10 * 60_000, fetchShowOnline: async () => { asked.push(true); return show; } };
  const lib = loadLibrary('onlineNotice', {
    mocks: { '@react-native-async-storage/async-storage': { __esModule: true, default: AsyncStorage }, './online': online },
  });
  return { lib, storage, asked };
}
const flush = async () => { for (let n = 0; n < 5; n++) await new Promise((resolve) => setImmediate(resolve)); };

it('never saw a card: the first card, once (after "Got it" it never shows again on this phone)', async () => {
  const { lib, storage } = setup();
  expect(await lib.needsOnlineNotice('me')).toBe('first');
  lib.markOnlineNoticeSeen('me');
  await flush();
  expect(storage.get('peekaboo-online-notice-2:me')).toBe('yes');
  expect(await lib.needsOnlineNotice('me')).toBe(null);
});

it('tapped "Got it" on the first card (only the green dot): the card once more, about "how long ago"', async () => {
  const { lib, storage } = setup({ stored: { 'peekaboo-online-notice:me': 'yes' } });
  expect(await lib.needsOnlineNotice('me')).toBe('again');
  lib.markOnlineNoticeSeen('me');
  await flush();
  expect(storage.get('peekaboo-online-notice-2:me')).toBe('yes');
  expect(await lib.needsOnlineNotice('me')).toBe(null);
  // Another account on the same phone has its own.
  expect(await lib.needsOnlineNotice('you')).toBe('first');
});

it('already saw the new card: nothing, without asking the server', async () => {
  const { lib, asked } = setup({ stored: { 'peekaboo-online-notice:me': 'yes', 'peekaboo-online-notice-2:me': 'yes' } });
  expect(await lib.needsOnlineNotice('me')).toBe(null);
  expect(asked).toEqual([]);
});

it('switch already off: nothing to tell (and it is remembered); before the server has it: nothing, asked again later', async () => {
  const off = setup({ stored: { 'peekaboo-online-notice:me': 'yes' }, show: false });
  expect(await off.lib.needsOnlineNotice('me')).toBe(null);
  await flush();
  expect(off.storage.get('peekaboo-online-notice-2:me')).toBe('yes');
  const missing = setup({ show: null });
  expect(await missing.lib.needsOnlineNotice('me')).toBe(null);
  expect(missing.storage.has('peekaboo-online-notice-2:me')).toBe(false);
  expect(await missing.lib.needsOnlineNotice('')).toBe(null);
});
