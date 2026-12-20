// 🔒 Who is private (src/lib/accountPrivacy.ts, the owner 19 Dec 2026: "Under 18 accounts are created private by
// default, and under-18 users can switch to public if they want"). The app's answer must match the server's
// private.acts_private (20270216000000_teens_private_by_default.sql): private = your own switch is on, OR no birthday
// is saved yet. Under 18 is no longer private by itself – the server turns a teen's switch on, and they may turn it off.
import { describe, expect, it } from 'vitest';

import { alwaysPrivate, alwaysPrivateWhy, asksBeforePublic, countsAsPublic, isUnder18, TEEN_GO_PUBLIC } from '@/lib/accountPrivacy';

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

describe('isUnder18 (only for the "Make your account public?" ask)', () => {
  const today = new Date(2026, 11, 19); // 19 Dec 2026, the phone's own day
  it('counts whole years by the calendar day', () => {
    expect(isUnder18('2010-06-01', today)).toBe(true); // 16
    expect(isUnder18('2008-12-20', today)).toBe(true); // 18 tomorrow
    expect(isUnder18('2008-12-19', today)).toBe(false); // 18 today
    expect(isUnder18('2008-01-01', today)).toBe(false);
    expect(isUnder18('1990-01-01', today)).toBe(false);
  });
  it('no birthday or something that is not a date: no', () => {
    expect(isUnder18(null, today)).toBe(false);
    expect(isUnder18(undefined, today)).toBe(false);
    expect(isUnder18('', today)).toBe(false);
    expect(isUnder18('2010-6-1', today)).toBe(false);
  });
  it('the ask says who will see what, and that following still needs their OK', () => {
    expect(TEEN_GO_PUBLIC.title).toBe('Make your account public?');
    expect(TEEN_GO_PUBLIC.message).toMatch(/People still need your OK to follow you/);
    expect(TEEN_GO_PUBLIC.message).toMatch(/your bio, your link and your profile sound/);
    expect([TEEN_GO_PUBLIC.keep, TEEN_GO_PUBLIC.confirm]).toEqual(['Keep private', 'Make public']);
  });
});

describe('asksBeforePublic', () => {
  const today = new Date(2026, 11, 19);
  it('asks under 18, and while the birthday is not known yet (loading or could not load)', () => {
    expect(asksBeforePublic('2010-06-01', today)).toBe(true);
    expect(asksBeforePublic(undefined, today)).toBe(true);
  });
  it('does not ask an adult (no birthday saved: the switch is locked on anyway)', () => {
    expect(asksBeforePublic('1990-01-01', today)).toBe(false);
    expect(asksBeforePublic(null, today)).toBe(false);
  });
});
