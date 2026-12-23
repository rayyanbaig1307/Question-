import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Bouncy } from '@/components/Bouncy';
import { CoinIcon, CoinStack, Sparkle } from '@/components/coins/CoinArt';
import { GoldHeader } from '@/components/coins/GoldHeader';
import { StoreBadgeDrop } from '@/components/coins/StoreBadgeDrop';
import { useOverlays } from '@/components/Overlays';
import { useMe } from '@/lib/auth';
import {
  buyCoins,
  CAN_BUY_COINS,
  COINS_SMALL_PRINT,
  coinText,
  fetchCoinPacks,
  gold,
  refreshCoins,
  useCoins,
  useCoinsHere,
  type CoinPack,
} from '@/lib/coins';
import type { LegalPage } from '@/lib/legal';
import { COINS_WAITING_FOR_PARENT } from '@/lib/plus';
import { radius, space } from '@/theme';

// ---------------------------------------------------------------------------
// The coin store 🪙: what gold coins are, how many you have, and the four coin packs to buy.
// Tapping a pack opens Apple's own "Buy" sheet for THAT pack (Apple's sheet is the "are you sure?" step, so
// there is no second one here). The coins are added by the server a moment after paying, and the balance on
// this screen and on the chip updates by itself.
// Opened from the balance chip, and from every "Get coins" button.
// The look is the gold one (dark page, gold, white words) in every theme.
// ---------------------------------------------------------------------------

// The packs are named by their place in the list, smallest first.
const PACK_NAMES = ['Starter', 'Popular', 'Big', 'Best value'];
// The second pack is the one most people pick: it gets the gold border.
const POPULAR = 1;

const COMING_SOON = 'Coins are coming soon to this phone.';

// The rows under the packs. (The rich list and the boosts are their own screens.)
const MORE: { title: string; open: () => void }[] = [
  { title: '👑 Rich list', open: () => router.push('/rich-list') },
  { title: '🚀 My boosts', open: () => router.push('/boosts') },
  { title: 'Coin history', open: () => router.push('/coins/history') },
];

export default function CoinStoreScreen() {
  const { userId } = useMe();
  const here = useCoinsHere();
  const balance = useCoins();
  const insets = useSafeAreaInsets();
  const { showToast } = useOverlays();
  // undefined = still loading; null = couldn't load.
  const [packs, setPacks] = useState<CoinPack[] | null | undefined>(undefined);
  // The pack being bought right now (its product id). Nothing else can be tapped meanwhile.
  const [buying, setBuying] = useState<string | null>(null);
  // Stops a quick second tap before the screen has drawn the first one.
  const busy = useRef(false);
  // A line that stays above the packs (waiting for a parent).
  const [note, setNote] = useState<string | null>(null);
  // "Get coins" on the badge card: the packs are on this same page, further up, so the page rolls back to them.
  const page = useRef<ScrollViewInstance>(null);
  // How far down the page the packs start.
  const packsAt = useRef(0);
  const showPacks = () => {
    Haptics.selectionAsync();
    // (A little room is left above the "Coin packs" heading.)
    page.current?.scrollTo({ y: Math.max(0, packsAt.current - 12), animated: true });
  };

  // Ask for the packs (with the App Store's prices) and your balance when the screen opens.
  useEffect(() => {
    if (!here) return;
    fetchCoinPacks().then(setPacks, () => setPacks(null));
    void refreshCoins(userId);
  }, [here, userId]);
  const retry = () => {
    setPacks(undefined);
    fetchCoinPacks().then(setPacks, () => setPacks(null));
  };

  const buy = async (pack: CoinPack) => {
    if (busy.current || !userId) return;
    busy.current = true;
    setBuying(pack.productId);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    try {
      const result = await buyCoins(userId, pack.productId);
      if (result === 'bought') {
        setNote(null);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showToast('Coins on the way!');
      } else if (result === 'pending') {
        // Ask to Buy: the coins arrive by themselves once a parent says yes.
        setNote(COINS_WAITING_FOR_PARENT);
      }
      // 'cancelled': you closed Apple's sheet, so there's nothing to say.
    } catch (error) {
      // buyCoins' errors are already in plain words.
      const message = typeof error === 'object' && error !== null && 'message' in error ? String((error as { message: unknown }).message) : '';
      if (message === COINS_WAITING_FOR_PARENT) setNote(message);
      else showToast(message || "That didn't work. Please try again.");
    } finally {
      busy.current = false;
      setBuying(null);
    }
  };

  const openLegal = (doc: LegalPage) => router.push({ pathname: '/legal/[doc]', params: { doc } });

  // This server has no coins yet: nothing to sell.
  if (!here) {
    return (
      <View style={styles.fill}>
        <GoldHeader />
        <View style={styles.middle}>
          <CoinIcon size={72} />
          <Text style={styles.calm}>Coins aren&apos;t here yet. Check back soon.</Text>
        </View>
      </View>
    );
  }

  // One calm line when the packs can't be bought on this phone (Android, an older download, or the App Store
  // doesn't know the packs yet).
  // (Also when the server has no packs switched on at all, so the place is never just empty.)
  const soon = !CAN_BUY_COINS || (!!packs && (packs.length === 0 || packs.some((pack) => pack.price === null)));

  return (
    <View style={styles.fill}>
      <GoldHeader />
      <ScrollView ref={page} contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.xxl }]}>
        {/* The big coin with a few sparkles, the title and what coins are. */}
        <View style={styles.hero}>
          <View style={styles.bigCoin}>
            <CoinIcon size={132} />
            <Sparkle size={26} style={styles.sparkleTop} />
            <Sparkle size={20} style={styles.sparkleRight} />
            <Sparkle size={12} style={styles.sparkleLeft} />
          </View>
          <Text style={styles.title} accessibilityRole="header" maxFontSizeMultiplier={1.3}>
            Gold coins
          </Text>
          <Text style={styles.about}>
            Classic gold dollar coins. Buy them with real money and spend them inside Peekaboo to get seen and show off. Coins
            never turn back into cash.
          </Text>
        </View>

        {/* How many you have. */}
        <View
          style={styles.balance}
          accessible
          accessibilityLabel={balance === null ? 'Your coins: loading' : `Your coins: ${coinText(balance)}`}>
          <Text style={styles.balanceLabel}>Your coins</Text>
          <View style={styles.balanceRight}>
            <CoinIcon size={26} />
            <Text style={styles.balanceNumber} numberOfLines={1} maxFontSizeMultiplier={1.3}>
              {balance === null ? '…' : coinText(balance)}
            </Text>
          </View>
        </View>

        {/* The coin packs. */}
        <View
          style={styles.packsTop}
          onLayout={(event) => {
            packsAt.current = event.nativeEvent.layout.y;
          }}>
          <Text style={styles.heading} accessibilityRole="header" maxFontSizeMultiplier={1.3}>
            Coin packs
          </Text>
          {CAN_BUY_COINS ? <Text style={styles.paidBy}>Paid through Apple</Text> : null}
        </View>

        {note ? <Text style={styles.note}>{note}</Text> : null}

        {packs === undefined ? (
          <ActivityIndicator color={gold.gold} style={styles.loading} accessibilityLabel="Loading the coin packs" />
        ) : packs === null ? (
          <Bouncy accessibilityRole="button" accessibilityLabel="Couldn't load the coin packs. Retry" onPress={retry} style={styles.retry}>
            <Text style={styles.retryText}>Couldn&apos;t load · Retry</Text>
          </Bouncy>
        ) : (
          <>
            <View style={styles.grid}>
              {packs.map((pack, index) => (
                <PackCard
                  key={pack.productId}
                  pack={pack}
                  index={index}
                  buying={buying === pack.productId}
                  disabled={buying !== null}
                  onBuy={() => buy(pack)}
                />
              ))}
            </View>
            {soon ? <Text style={styles.soon}>{COMING_SOON}</Text> : null}
          </>
        )}

        {/* The limited badge. Its "Get coins" (not enough coins for the badge) shows the packs above. */}
        <StoreBadgeDrop onGetCoins={showPacks} />

        {/* More coin screens. */}
        <View style={styles.rows}>
          {MORE.map((row) => (
            <Bouncy
              key={row.title}
              accessibilityRole="button"
              accessibilityLabel={row.title}
              pressScale={0.97}
              onPress={() => {
                Haptics.selectionAsync();
                row.open();
              }}
              style={styles.row}>
              <Text style={styles.rowText} numberOfLines={1} maxFontSizeMultiplier={1.4}>
                {row.title}
              </Text>
              <Ionicons name="chevron-forward" size={18} color={gold.textMuted} />
            </Bouncy>
          ))}
        </View>

        {/* The small print, and the rules. */}
        <Text style={styles.smallPrint}>{COINS_SMALL_PRINT}</Text>
        <View style={styles.legalLinks}>
          <Text style={styles.legalLink} onPress={() => openLegal('terms')} accessibilityRole="link" maxFontSizeMultiplier={1.4}>
            Terms of Use
          </Text>
          <Text style={styles.legalDot}>·</Text>
          <Text style={styles.legalLink} onPress={() => openLegal('privacy')} accessibilityRole="link" maxFontSizeMultiplier={1.4}>
            Privacy Policy
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

// One coin pack: its name, the coin picture (more coins for a bigger pack), how many coins, the bonus and the
// App Store's price. Tapping it buys this pack.
function PackCard({ pack, index, buying, disabled, onBuy }: {
  pack: CoinPack;
  index: number;
  // This pack's Apple sheet is open.
  buying: boolean;
  // Some pack is being bought: no taps for now.
  disabled: boolean;
  onBuy: () => void;
}) {
  const name = PACK_NAMES[index] ?? '';
  const popular = index === POPULAR;
  // Can't be bought here: this phone has no store, or the App Store doesn't know this pack yet.
  const forSale = CAN_BUY_COINS && pack.price !== null;
  const label = [
    `${name ? `${name}: ` : ''}${coinText(pack.coins)} coins`,
    pack.bonus > 0 ? `${coinText(pack.bonus)} bonus coins inside` : null,
    forSale ? `${pack.price}. Buy` : 'Coming soon',
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <Bouncy
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !forSale || disabled, busy: buying }}
      disabled={!forSale || disabled}
      pressScale={0.96}
      onPress={onBuy}
      style={[styles.pack, popular && styles.packPopular, !forSale && styles.packOff]}>
      <Text style={styles.packName} numberOfLines={1} maxFontSizeMultiplier={1.2}>
        {name}
      </Text>
      {/* The bonus pill (an empty place of the same height when there is no bonus, so the cards line up). */}
      <View style={styles.bonusPlace}>
        {pack.bonus > 0 ? (
          <View style={[styles.bonus, popular && styles.bonusPopular]}>
            <Text style={[styles.bonusText, popular && styles.bonusTextPopular]} numberOfLines={1} maxFontSizeMultiplier={1.1}>
              +{coinText(pack.bonus)} bonus
            </Text>
          </View>
        ) : null}
      </View>
      {index === 0 ? <CoinIcon size={30} /> : <CoinStack count={index === 1 ? 2 : index === 2 ? 3 : 4} height={30} />}
      <Text style={styles.packCoins} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} maxFontSizeMultiplier={1.2}>
        {coinText(pack.coins)}
      </Text>
      <View style={styles.packBottom}>
        <Text style={styles.packWord} maxFontSizeMultiplier={1.2}>
          coins
        </Text>
        {buying ? (
          <ActivityIndicator color={gold.gold} size="small" />
        ) : (
          // A long price ("CA$27.99", "R$ 109,90") gets smaller letters on a narrow phone instead of being cut off.
          <Text
            style={[styles.packPrice, !forSale && styles.packPriceOff]}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.6}
            maxFontSizeMultiplier={1.2}>
            {forSale ? pack.price : 'Soon'}
          </Text>
        )}
      </View>
    </Bouncy>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: gold.bg,
  },
  content: {
    paddingHorizontal: space.lg,
    gap: space.lg,
  },
  middle: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.lg,
    padding: space.xl,
  },
  calm: {
    color: gold.textMuted,
    fontSize: 16,
    textAlign: 'center',
  },
  hero: {
    alignItems: 'center',
    gap: space.sm,
  },
  bigCoin: {
    width: 150,
    height: 140,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sparkleTop: {
    position: 'absolute',
    top: 4,
    left: 4,
  },
  sparkleRight: {
    position: 'absolute',
    right: 2,
    bottom: 14,
  },
  sparkleLeft: {
    position: 'absolute',
    left: 14,
    bottom: 22,
  },
  title: {
    color: gold.gold,
    fontSize: 36,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  about: {
    color: gold.textMuted,
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
  },
  balance: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: gold.border,
    backgroundColor: gold.card,
  },
  balanceLabel: {
    color: gold.textMuted,
    fontSize: 15,
    fontWeight: '600',
  },
  balanceRight: {
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  balanceNumber: {
    flexShrink: 1,
    color: gold.text,
    fontSize: 26,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  packsTop: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  heading: {
    color: gold.text,
    fontSize: 20,
    fontWeight: '800',
  },
  paidBy: {
    color: gold.textMuted,
    fontSize: 13,
  },
  note: {
    color: gold.goldLight,
    fontSize: 14,
    lineHeight: 20,
  },
  loading: {
    paddingVertical: space.xxl,
  },
  retry: {
    alignItems: 'center',
    padding: space.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: gold.border,
    backgroundColor: gold.card,
  },
  retryText: {
    color: gold.gold,
    fontSize: 15,
    fontWeight: '700',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: space.md,
  },
  // Two cards side by side, with a little room between them.
  pack: {
    width: '48%',
    gap: 6,
    padding: space.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: gold.border,
    backgroundColor: gold.card,
  },
  packPopular: {
    borderWidth: 1.5,
    borderColor: gold.gold,
    backgroundColor: gold.cardGold,
  },
  packOff: {
    opacity: 0.7,
  },
  packName: {
    color: gold.textMuted,
    fontSize: 13,
    fontWeight: '600',
  },
  bonusPlace: {
    minHeight: 22,
    alignItems: 'flex-start',
  },
  bonus: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(245,197,66,0.14)',
  },
  bonusPopular: {
    backgroundColor: gold.gold,
  },
  bonusText: {
    color: gold.gold,
    fontSize: 12,
    fontWeight: '700',
  },
  bonusTextPopular: {
    color: gold.onGold,
  },
  packCoins: {
    color: gold.text,
    fontSize: 28,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  packBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    minHeight: 22,
  },
  packWord: {
    color: gold.textMuted,
    fontSize: 14,
  },
  packPrice: {
    flex: 1,
    minWidth: 0,
    textAlign: 'right',
    color: gold.text,
    fontSize: 15,
    fontWeight: '800',
  },
  packPriceOff: {
    color: gold.textMuted,
    fontWeight: '600',
  },
  soon: {
    color: gold.textMuted,
    fontSize: 14,
    textAlign: 'center',
  },
  rows: {
    gap: space.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
    minHeight: 52,
    paddingHorizontal: space.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: gold.border,
    backgroundColor: gold.card,
  },
  rowText: {
    flex: 1,
    color: gold.text,
    fontSize: 16,
    fontWeight: '600',
  },
  smallPrint: {
    color: gold.textMuted,
    fontSize: 12,
    lineHeight: 17,
    textAlign: 'center',
  },
  legalLinks: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: space.sm,
  },
  legalLink: {
    color: gold.textMuted,
    fontSize: 12,
    textDecorationLine: 'underline',
  },
  legalDot: {
    color: gold.textMuted,
    fontSize: 12,
  },
});
