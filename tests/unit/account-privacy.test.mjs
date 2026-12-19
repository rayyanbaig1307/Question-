// 🔒 Who is private (src/lib/accountPrivacy.ts, the owner 19 Dec 2026: "Under 18 accounts are created private by
// default, and under-18 users can switch to public if they want"). The app's answer must match the server's
// private.acts_private (20270216000000_teens_private_by_default.sql): private = your own switch is on, OR no birthday
// is saved yet. Under 18 is no longer private by itself – the server turns a teen's switch on, and they may turn it off.
import { describe, expect, it } from 'vitest';

import { alwaysPrivate, alwaysPrivateWhy, countsAsPublic } from '@/lib/accountPrivacy';

describe('alwaysPrivate', () => {
  it('is true only with no birthday saved, unknown while loading', () => {
    expect(alwaysPrivate(null)).toBe(true);
    expect(alwaysPrivate('')).toBe(true);
    expect(alwaysPrivate('not a date')).toBe(true);
    expect(alwaysPrivate('2010-6-1')).toBe(true); // not a real saved date
    expect(alwaysPrivate(undefined)).toBe(null);
  });

  it('is false with any saved birthday – under 18 too: then your own switch decides', () => {
    expect(alwaysPrivate('2014-06-01')).toBe(false); // 12
    expect(alwaysPrivate('2010-06-01')).toBe(false); // 16
    expect(alwaysPrivate('2008-12-20')).toBe(false); // 18 tomorrow
    expect(alwaysPrivate('2008-12-19')).toBe(false);
    expect(alwaysPrivate('1990-01-01')).toBe(false);
  });
});

describe('countsAsPublic', () => {
  it('is true when your own switch is off and a birthday is saved, at any age', () => {
    expect(countsAsPublic(false, '1990-01-01')).toBe(true);
    // A teen who turned the switch off has a public account now.
    expect(countsAsPublic(false, '2012-01-01')).toBe(true);
    expect(countsAsPublic(false, '2008-12-20')).toBe(true);
  });

  it('is false with the switch on, with no birthday, or while anything is still loading', () => {
    expect(countsAsPublic(true, '1990-01-01')).toBe(false);
    expect(countsAsPublic(true, '2012-01-01')).toBe(false); // a teen with the switch on (how they start)
    expect(countsAsPublic(false, null)).toBe(false);
    expect(countsAsPublic(false, 'not a date')).toBe(false);
    // Never promise less privacy than the server gives.
    expect(countsAsPublic(false, undefined)).toBe(false);
    expect(countsAsPublic(undefined, '1990-01-01')).toBe(false);
    expect(countsAsPublic(null, '2012-01-01')).toBe(false);
  });
});

describe('alwaysPrivateWhy', () => {
  it('says in plain words that it stays on until you add your birthday', () => {
    expect(alwaysPrivateWhy(null)).toMatch(/^Always on until you add your birthday/);
    expect(alwaysPrivateWhy()).toMatch(/^Always on until you add your birthday/);
  });

  it('never says "under 18" any more (teens can choose now)', () => {
    for (const day of [null, undefined, '2012-01-01', '1990-01-01']) {
      expect(alwaysPrivateWhy(day)).not.toMatch(/under 18|when you're 18/i);
    }
  });
});
