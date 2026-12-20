import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useEffect } from 'react';
import { AppState, StyleSheet, Text, useWindowDimensions } from 'react-native';

import { Bouncy } from '@/components/Bouncy';
import { useMe } from '@/lib/auth';
import { coinChipText, coinsWord, gold, refreshCoins, useCoins, useCoinsHere } from '@/lib/coins';
import { CoinIcon } from './CoinArt';

// ---------------------------------------------------------------------------
// The balance chip 🪙 at the top of Home, Friends, Chat and Me: a small dark pill with a coin and how many coins
// you have. Tapping it opens the coin store.
// It is small on purpose, so the round buttons next to it stay on the screen: a big balance is shortened
// (12,400 shows as "12.4k"), and on a very narrow phone (320 wide) the chip is a little tighter and shortens
// already above 999 ("1.2k"). The logo or title on the left gives up its room first (see TabHeader).
// `active`: the page it sits on is the one on screen. The balance is asked for again each time that happens, and
// when you come back to the app.
// Hidden when this server has no coins yet.
// ---------------------------------------------------------------------------
export function CoinChip({ active = true }: { active?: boolean }) {
  const { userId } = useMe();
  const here = useCoinsHere();
  const balance = useCoins();
  // A very narrow phone: a tighter chip.
  const tight = useWindowDimensions().width < 360;

  useEffect(() => {
    if (!active || !userId) return;
    void refreshCoins(userId);
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshCoins(userId);
    });
    return () => listener.remove();
  }, [active, userId]);

  if (!here) return null;

  return (
    <Bouncy
      accessibilityRole="button"
      accessibilityLabel={balance === null ? 'Your coins. Open the coin store' : `${coinsWord(balance)}. Open the coin store`}
      pressScale={0.9}
      hitSlop={6}
      onPress={() => {
        Haptics.selectionAsync();
        router.push('/coins');
      }}
      style={[styles.chip, tight && styles.tight]}>
      <CoinIcon size={tight ? 16 : 18} />
      <Text style={styles.number} numberOfLines={1} maxFontSizeMultiplier={1.15}>
        {balance === null ? '…' : coinChipText(balance, tight)}
      </Text>
    </Bouncy>
  );
}

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 36,
    paddingLeft: 8,
    paddingRight: 11,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: gold.border,
    backgroundColor: gold.card,
  },
  tight: {
    gap: 4,
    paddingLeft: 6,
    paddingRight: 9,
  },
  number: {
    color: gold.text,
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
});
