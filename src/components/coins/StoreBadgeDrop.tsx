import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { Sparkle } from '@/components/coins/CoinArt';
import { GoldEyeMark } from '@/components/coins/GoldEyeMark';
import { forgetBadgesOf } from '@/components/coins/ProfileGoldBadge';
import { useMe } from '@/lib/auth';
import {
  COINS_SMALL_PRINT,
  badgeText,
  buyBadge,
  coinErrorText,
  coinErrorWord,
  coinText,
  coinsWord,
  fetchBadgeDrop,
  gold,
  needsMoreCoins,
  refreshCoins,
  useCoins,
  useCoinsHere,
  type BadgeDrop,
} from '@/lib/coins';

// The limited badge card in the coin store ("Gold Eye · 37 of 100 left").
//
// Nothing here is luck: the buyer always gets the NEXT number in order, and the card says which number that
// is before any coins are spent. The server does the selling (one badge per person, never more than the
// total) – this card only asks and shows the answer.
//
// Shows nothing at all while it loads, when the badge isn't for sale, or on a server without coins.
//
// `onGetCoins`: what "Get coins" does. The store screen (the only place this card is shown) passes "roll the
// page back to the coin packs"; left out, it opens the store (/coins).

const BIG_TEXT_LIMIT = 1.3;

type Step = 'look' | 'sure' | 'buying';

export function StoreBadgeDrop({ onGetCoins }: { onGetCoins?: () => void } = {}) {
  const { userId: me } = useMe();
  // A card of its own for each account, so nothing of one account is ever left on screen for the next.
  return me ? <BadgeDropCard key={me} me={me} onGetCoins={onGetCoins} /> : null;
}

function BadgeDropCard({ me, onGetCoins }: { me: string; onGetCoins?: () => void }) {
  const coinsHere = useCoinsHere();
  const balance = useCoins();
  // undefined = still loading; null = can't be shown.
  const [drop, setDrop] = useState<BadgeDrop | null | undefined>(undefined);
  const [step, setStep] = useState<Step>('look');
  // The badge you just bought (for the "You got…" moment).
  const [won, setWon] = useState<{ name: string; number: number; total: number } | null>(null);
  // `coinsThen`: your coins when the server said "not enough" (left out = some other problem). "Get coins" stays
  // until your coins change.
  const [problem, setProblem] = useState<{ text: string; coinsThen: number | null | undefined } | null>(null);
  // True from the tap on "Buy" until the server has answered, so a double tap can never buy twice.
  const buying = useRef(false);
  const onScreen = useRef(true);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    const next = await fetchBadgeDrop();
    // A failed ask never takes away a card that is already showing.
    if (onScreen.current) setDrop((before) => next ?? before ?? null);
  }, []);

  useEffect(() => {
    if (coinsHere) void load();
  }, [coinsHere, load]);

  if (!coinsHere || !drop) return null;
  // An answer without its numbers (an older or half-made server): show nothing, never "undefined of undefined".
  if (!drop.name || ![drop.total, drop.sold, drop.left, drop.price].every((n) => Number.isFinite(n))) return null;

  const getCoins = () => {
    if (onGetCoins) onGetCoins();
    else router.dismissTo('/coins');
  };

  const price = coinsWord(drop.price);

  // ---- You have one (just bought, or from before). ----
  const mine = won ?? (drop.mine !== null ? { name: drop.name, number: drop.mine, total: drop.total } : null);
  if (mine) {
    return (
      <View style={[styles.card, styles.cardGold]}>
        <View style={styles.top}>
          <GoldEyeMark medal size={64} />
          <View style={styles.words}>
            <View style={styles.titleRow}>
              {won ? <Sparkle size={20} /> : null}
              <Text style={styles.title} accessibilityRole="header" maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
                {won ? `You got ${badgeText(mine)}` : `You own ${badgeText(mine)}`}
              </Text>
            </View>
            <Text style={styles.muted} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
              {won ? 'It’s on your profile now, forever.' : 'It shows on your profile, forever.'}
            </Text>
          </View>
        </View>
      </View>
    );
  }

  // ---- Not for sale (switched off, or not started yet). ----
  if (!drop.active) return null;

  const header = (
    <View style={styles.top}>
      <GoldEyeMark medal size={64} />
      <View style={styles.words}>
        <Text style={styles.title} accessibilityRole="header" maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          {drop.name}
        </Text>
        <Text style={styles.limited} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          Limited: only {drop.total}, ever
        </Text>
      </View>
    </View>
  );

  // ---- Sold out. ----
  if (drop.left <= 0) {
    return (
      <View style={styles.card}>
        {header}
        <Text style={styles.soldOut} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          Sold out. Gone forever.
        </Text>
      </View>
    );
  }

  // ---- For sale. ----
  const next = { name: drop.name, number: drop.sold + 1, total: drop.total };
  const short = balance !== null && balance < drop.price ? drop.price - balance : 0;

  const needCoins = short > 0 || (problem !== null && problem.coinsThen !== undefined && problem.coinsThen === balance);

  const buy = async () => {
    if (buying.current) return;
    buying.current = true;
    setStep('buying');
    setProblem(null);
    try {
      const got = await buyBadge(me, drop.id);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      // (An answer without a number: the card is loaded again below and then says "You own…" itself.)
      if (onScreen.current && got.name && Number.isFinite(got.number) && Number.isFinite(got.total)) setWon(got);
    } catch (error) {
      // (For "you already have it" and "sold out" the card is loaded again below and then says so itself.)
      const tooFew = needsMoreCoins(error);
      if (onScreen.current) setProblem({ text: coinErrorText(error), coinsThen: tooFew ? balance : undefined });
      // The server knows best how many coins you have: ask again, so the card shows the true number. Also when
      // there was no clear answer (no internet…): the badge may have been bought after all.
      if (tooFew || !coinErrorWord(error)) void refreshCoins(me).catch(() => {});
    } finally {
      // Your own profile should show the new badge at once. (Also after a problem: the answer can get lost
      // on the way back although the badge was bought.)
      forgetBadgesOf(me);
      // Either way the numbers have changed (or may have): show the newest.
      await load();
      buying.current = false;
      if (onScreen.current) setStep('look');
    }
  };

  return (
    <View style={styles.card}>
      {header}

      <View style={styles.facts}>
        <Text style={styles.left} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          {drop.left} of {drop.total} left
        </Text>
        <Text style={styles.price} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          {price}
        </Text>
      </View>

      <Text style={styles.youGet} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
        You’ll get {badgeText(next)}
      </Text>
      <Text style={styles.muted} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
        Numbers go in order, no luck. If someone buys at the same moment, yours may be a number or two higher.
      </Text>

      {problem ? (
        <Text style={styles.problem} accessibilityRole="alert" maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          {problem.text}
        </Text>
      ) : null}

      {step === 'look' ? (
        needCoins ? (
          <>
            {short > 0 ? (
              <Text style={styles.muted} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
                You need {coinText(short)} more {short === 1 ? 'coin' : 'coins'}.
              </Text>
            ) : null}
            <GoldButton label="Get coins" onPress={getCoins} />
          </>
        ) : (
          <GoldButton
            label={`Get it · ${price}`}
            onPress={() => {
              setProblem(null);
              setStep('sure');
              // Ask for the newest number while the question is on screen.
              void load();
            }}
          />
        )
      ) : (
        <View style={styles.sure}>
          <Text style={styles.sureTitle} accessibilityRole="header" maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
            Are you sure?
          </Text>
          <Text style={styles.sureWords} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
            Buy {badgeText(next)} for {price}? It shows on your profile forever.
          </Text>
          <View style={styles.sureButtons}>
            <Pressable
              style={[styles.cancel, step === 'buying' && styles.faded]}
              onPress={() => setStep('look')}
              disabled={step === 'buying'}
              accessibilityRole="button"
              accessibilityLabel="Cancel"
              accessibilityState={{ disabled: step === 'buying' }}
            >
              <Text style={styles.cancelWords} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
                Cancel
              </Text>
            </Pressable>
            <GoldButton label={`Buy · ${price}`} onPress={buy} busy={step === 'buying'} style={styles.sureBuy} />
          </View>
        </View>
      )}

      <Text style={styles.smallPrint} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
        {COINS_SMALL_PRINT}
      </Text>
    </View>
  );
}

// The gold pill button of the coin screens.
function GoldButton({ label, onPress, busy = false, style }: { label: string; onPress: () => void; busy?: boolean; style?: object }) {
  return (
    <Pressable
      style={({ pressed }) => [styles.button, style, (pressed || busy) && styles.faded]}
      onPress={onPress}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: busy, busy }}
    >
      {busy ? (
        <ActivityIndicator color={gold.onGold} />
      ) : (
        <Text style={styles.buttonWords} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: gold.card,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: gold.border,
    padding: 16,
    gap: 10,
  },
  cardGold: {
    backgroundColor: gold.cardGold,
    borderColor: gold.gold,
  },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  words: {
    flex: 1,
    gap: 2,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  title: {
    flexShrink: 1,
    fontSize: 20,
    fontWeight: '800',
    color: gold.text,
  },
  limited: {
    fontSize: 14,
    fontWeight: '600',
    color: gold.gold,
  },
  facts: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  left: {
    fontSize: 22,
    fontWeight: '800',
    color: gold.text,
  },
  price: {
    fontSize: 16,
    fontWeight: '700',
    color: gold.gold,
  },
  youGet: {
    fontSize: 15,
    fontWeight: '700',
    color: gold.text,
  },
  muted: {
    fontSize: 13,
    color: gold.textMuted,
  },
  soldOut: {
    fontSize: 16,
    fontWeight: '700',
    color: gold.textMuted,
  },
  problem: {
    fontSize: 14,
    fontWeight: '600',
    color: gold.goldLight,
  },
  button: {
    minHeight: 50,
    borderRadius: 999,
    backgroundColor: gold.gold,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  buttonWords: {
    fontSize: 16,
    fontWeight: '800',
    color: gold.onGold,
  },
  faded: {
    opacity: 0.6,
  },
  sure: {
    backgroundColor: gold.cardGold,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: gold.gold,
    padding: 14,
    gap: 8,
  },
  sureTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: gold.text,
  },
  sureWords: {
    fontSize: 15,
    color: gold.text,
  },
  sureButtons: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
  },
  // Wider than Cancel and with less padding, so "Buy · 500 coins" fits on a small phone.
  sureBuy: {
    flex: 1.6,
    paddingHorizontal: 10,
  },
  cancel: {
    flex: 1,
    minHeight: 50,
    borderRadius: 999,
    backgroundColor: gold.border,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 10,
  },
  cancelWords: {
    fontSize: 16,
    fontWeight: '700',
    color: gold.text,
  },
  smallPrint: {
    fontSize: 12,
    color: gold.textMuted,
  },
});
