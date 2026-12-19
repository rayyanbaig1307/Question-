// 🔒 Under 18 (or no birthday saved) = always private (src/lib/accountPrivacy.ts, the owner 19 Dec 2026). The app's
// answer must match the server's private.acts_private / private.age_group (20270215000000_teens_always_private.sql).
import { describe, expect, it } from 'vitest';

import { alwaysPrivate, alwaysPrivateWhy, countsAsPublic } from '@/lib/accountPrivacy';

const NOW = new Date('2026-12-19T12:00:00Z');

describe('alwaysPrivate', () => {
  it('is true under 18 and with no birthday, false from the 18th birthday, unknown while loading', () => {
    expect(alwaysPrivate('2010-06-01', NOW)).toBe(true);
    expect(alwaysPrivate('2008-12-20', NOW)).toBe(true); // 18 tomorrow
    expect(alwaysPrivate('2008-12-19', NOW)).toBe(false); // 18 today
    expect(alwaysPrivate('1990-01-01', NOW)).toBe(false);
    expect(alwaysPrivate(null, NOW)).toBe(true);
    expect(alwaysPrivate('', NOW)).toBe(true);
    expect(alwaysPrivate('not a date', NOW)).toBe(true);
    expect(alwaysPrivate(undefined, NOW)).toBe(null);
  });

  it('works the 18th birthday out the way the server does (the date in UTC)', () => {
    // 23:30 on 18 Dec in New York is already 19 Dec in UTC: the server says 18 today.
    expect(alwaysPrivate('2008-12-19', new Date('2026-12-19T04:30:00Z'))).toBe(false);
    expect(alwaysPrivate('2008-12-19', new Date('2026-12-18T23:59:59Z'))).toBe(true);
  });
});

describe('countsAsPublic', () => {
  it('is only true for an adult whose own switch is off', () => {
    expect(countsAsPublic(false, '1990-01-01', NOW)).toBe(true);
    expect(countsAsPublic(true, '1990-01-01', NOW)).toBe(false);
    expect(countsAsPublic(false, '2012-01-01', NOW)).toBe(false);
    expect(countsAsPublic(false, null, NOW)).toBe(false);
    // While the birthday is still loading: never promise less privacy than the server gives.
    expect(countsAsPublic(false, undefined, NOW)).toBe(false);
    expect(countsAsPublic(undefined, '1990-01-01', NOW)).toBe(false);
  });
});

describe('alwaysPrivateWhy', () => {
  it('says why in plain words', () => {
    expect(alwaysPrivateWhy('2012-01-01')).toMatch(/^Always on for everyone under 18/);
    expect(alwaysPrivateWhy(null)).toMatch(/^Always on until you add your birthday/);
  });
});
