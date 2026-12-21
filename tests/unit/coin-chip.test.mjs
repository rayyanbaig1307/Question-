// 🪙 The small helpers behind the balance chip and the coin history (the end of src/lib/coins.ts): the short
// balance for the chip, the day of a history row, and the signed amount.
import { describe, expect, it } from 'vitest';
import { loadLibrary } from './libHarness.mjs';

// The real coins library, with stand-ins for the login and the App Store parts it doesn't need here.
const mocks = {
  './auth': { runAfterSignOut() {}, useMe: () => ({ userId: 'alice' }) },
  './plus': { CAN_BUY_COINS: false, buyCoinPack: async () => 'cancelled', getCoinPackPrices: async () => new Map() },
};
const load = (supabase = {}) => loadLibrary('coins', { supabase, mocks });
const coins = () => load();

describe('coinChipText: the balance in as few letters as possible', () => {
  it('leaves balances up to 9,999 as they are', () => {
    const { coinChipText } = coins();
    expect([0, 1, 999, 1250, 9999].map((n) => coinChipText(n))).toEqual(['0', '1', '999', '1,250', '9,999']);
  });

  it('shortens bigger balances, always cut down and never rounded up', () => {
    const { coinChipText } = coins();
    expect(coinChipText(10000)).toBe('10k');
    expect(coinChipText(12400)).toBe('12.4k');
    expect(coinChipText(12499)).toBe('12.4k');
    expect(coinChipText(19999)).toBe('19.9k');
    expect(coinChipText(999999)).toBe('999.9k');
    expect(coinChipText(1000000)).toBe('1M');
    expect(coinChipText(3250000)).toBe('3.2M');
  });

  it('shows a minus balance as it is', () => {
    const { coinChipText } = coins();
    expect(coinChipText(-50)).toBe('-50');
    expect(coinChipText(-12400)).toBe('-12.4k');
  });

  it('on a very narrow phone it is short already above 999', () => {
    const { coinChipText } = coins();
    expect(coinChipText(999, true)).toBe('999');
    expect(coinChipText(1000, true)).toBe('1k');
    expect(coinChipText(1250, true)).toBe('1.2k');
    expect(coinChipText(9999, true)).toBe('9.9k');
  });
});

describe('coinDayText: the day of a history row', () => {
  const now = new Date(2026, 11, 20, 15, 0, 0);
  const at = (year, month, day, hour = 12) => new Date(year, month, day, hour).toISOString();

  it('says Today and Yesterday by the phone\'s own days, not by 24 hours', () => {
    const { coinDayText } = coins();
    expect(coinDayText(at(2026, 11, 20, 0), now)).toBe('Today');
    expect(coinDayText(at(2026, 11, 19, 23), now)).toBe('Yesterday');
    expect(coinDayText(at(2026, 11, 18, 23), now)).toBe('18 Dec');
  });

  it('adds the year only for another year, and says nothing for a broken date', () => {
    const { coinDayText } = coins();
    expect(coinDayText(at(2026, 0, 3), now)).toBe('3 Jan');
    expect(coinDayText(at(2025, 11, 3), now)).toBe('3 Dec 2025');
    expect(coinDayText('not a date', now)).toBe('');
  });
});

describe('coinSignedText', () => {
  it('puts a plus on coins in and a minus on coins out', () => {
    const { coinSignedText } = coins();
    expect([550, 1200, -50, -1200, 0].map(coinSignedText)).toEqual(['+550', '+1,200', '-50', '-1,200', '0']);
  });
});

describe('fetchCoinNames: the names for "Sent to maya"', () => {
  function server(rows, { fails = false } = {}) {
    const asked = [];
    const supabase = {
      rpc: async () => ({ data: 0, error: null }),
      from: (table) => ({
        select: (columns) => ({
          in: async (column, ids) => {
            asked.push({ table, columns, column, ids });
            return fails ? { data: null, error: { message: 'no signal' } } : { data: rows, error: null };
          },
        }),
      }),
    };
    return { asked, supabase };
  }

  it('asks once for each person, and leaves out accounts that are gone', async () => {
    const { asked, supabase } = server([{ id: 'maya-id', username: 'maya' }]);
    const { fetchCoinNames } = load(supabase);
    const names = await fetchCoinNames(['maya-id', 'gone-id', 'maya-id']);
    expect(asked).toEqual([{ table: 'profiles', columns: 'id, username, display_name, avatar_path', column: 'id', ids: ['maya-id', 'gone-id'] }]);
    expect([...names]).toEqual([['maya-id', 'maya']]);
  });

  it('asks nothing for nobody, and never throws', async () => {
    const none = server([]);
    expect((await load(none.supabase).fetchCoinNames([])).size).toBe(0);
    expect(none.asked).toEqual([]);
    const broken = server([], { fails: true });
    expect((await load(broken.supabase).fetchCoinNames(['a'])).size).toBe(0);
  });
});

describe('refreshCoins on a server without coins', () => {
  it('asks once; after the server said it has no coins it is not asked again on every tab switch', async () => {
    let asks = 0;
    const { refreshCoins } = load({
      rpc: async (name) => {
        expect(name).toBe('my_coins');
        asks += 1;
        return { data: null, error: { code: 'PGRST202', message: 'Could not find the function' }, status: 404 };
      },
    });
    await refreshCoins('alice');
    expect(asks).toBe(1);
    await refreshCoins('alice');
    await refreshCoins('alice');
    expect(asks).toBe(1);
  });

  it('a server WITH coins is still asked every time (the balance can change)', async () => {
    let asks = 0;
    const { refreshCoins } = load({ rpc: async () => { asks += 1; return { data: 10, error: null, status: 200 }; } });
    await refreshCoins('alice');
    await refreshCoins('alice');
    expect(asks).toBe(2);
  });
});
