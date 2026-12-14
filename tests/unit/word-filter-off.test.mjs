// 14 Dec 2026, the owner: "Don't put filters allow all written words to be typed and sent" → "Remove every filter".
// The app as it ships: WORD_FILTER_ON is false in src/lib/cleanWords.ts, so any words pass. Communities still
// refuse links and phone numbers. The filter's own tests load the app with the switch on (`wordFilter: true`).
import { describe, expect, it } from 'vitest';

import { loadLibrary } from './libHarness.mjs';

const SLUR = 'n1gg3r';

describe('the word filter is off', () => {
  it('lets every word through, and the switch is off', () => {
    const words = loadLibrary('cleanWords');
    expect(words.WORD_FILTER_ON).toBe(false);
    for (const where of ['username', 'content', 'name']) {
      expect(words.findBlockedWord(`you ${SLUR}`, where)).toBe(null);
      expect(words.findBlockedWord('fuckboy', where)).toBe(null);
    }
    // The filter itself still works when switched back on.
    expect(loadLibrary('cleanWords', { wordFilter: true }).findBlockedWord(`you ${SLUR}`, 'content')).not.toBe(null);
  });

  it('communities take any words, but not links or phone numbers', () => {
    const { checkCommunityText } = loadLibrary('communities', {
      mocks: { './media': {}, './worldMap': { fetchLocationSettings: async () => ({ canChoose: true }) } },
    });
    expect(checkCommunityText(`you ${SLUR}`)).toBe(null);
    expect(checkCommunityText('i will kill you at the gym lol')).toBe(null);
    expect(checkCommunityText('Hit 3 sets of 12 at 100kg')).toBe(null);
    for (const text of ['go to https://x.com', 'see www.example.com', 'add me snap.co', 'call 555 123 4567']) {
      expect(checkCommunityText(text), text).toMatch(/./);
    }
  });

  it('live comments take any words', () => {
    const { checkLiveComment } = loadLibrary('lives', {
      mocks: {
        './auth': { runAfterSignOut: () => () => {} },
        './liveAccess': { liveMaybeAvailable: () => true, subscribeLiveBroken: () => () => {} },
      },
    });
    expect(checkLiveComment(`you ${SLUR}`)).toBe(null);
    expect(checkLiveComment('i will kill you')).toBe(null);
    expect(checkLiveComment('')).toMatch(/./);
  });
});
