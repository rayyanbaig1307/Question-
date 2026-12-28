import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BOOST_MAX_GROW, GoldButton } from '@/components/boost/BoostBits';
import { CoinIcon } from '@/components/coins/CoinArt';
import { GoldHeader } from '@/components/coins/GoldHeader';
import { useOverlays } from '@/components/Overlays';
import { CoinSticker } from '@/components/shop/CoinSticker';
import { MapIcon } from '@/components/shop/MapIcon';
import { MemeSticker } from '@/components/shop/MemeSticker';
import { ProfileEffect } from '@/components/shop/ProfileEffect';
import { BackgroundTile } from '@/components/shop/ProfileBackground';
import { ShopAvatar } from '@/components/shop/ShopAvatar';
import { useMe } from '@/lib/auth';
import { coinText, coinsWord, COINS_SMALL_PRINT, gold, useCoins } from '@/lib/coins';
import { buyShopItem, COIN_STICKER_PACKS, fetchShop, shopErrorText, shopErrorWord, wearShopItem, type MyShop, type ShopItem, type ShopKind, type WornKind } from '@/lib/shop';
import { radius, space } from '@/theme';

// ---------------------------------------------------------------------------
// The coin shop 🛍️ (24 Dec 2026): things to buy with gold coins – map icons, ragebait stickers (one at a time),
// avatars and profile effects (27 Dec 2026: the Googly moods pack is gone; the meme stickers in chats are free).
// Tap a thing to pick it; the bar at the bottom then says what happens: "Buy for 50 coins" (asked once more
// before any coins leave), "Wear" / "Take off" for things you own, or "Get coins" when you don't have enough.
// The prices and what you own come from the server (lib/shop.ts); nothing is bought on the phone alone.
// ---------------------------------------------------------------------------

const SECTIONS: { kind: ShopKind; title: string; about: string }[] = [
  { kind: 'map_icon', title: 'Map icons', about: 'A little icon on your bubble on the friend map. Your friends see it.' },
  { kind: 'sticker', title: 'Ragebait stickers', about: 'Moving stickers for winding your friends up in chats. You buy them one at a time.' },
  { kind: 'sticker_pack', title: 'Moving stickers', about: 'Stickers that move, for your chats.' },
  { kind: 'avatar', title: 'Avatars', about: 'A character to wear as your profile picture in place of your photo. Everyone who opens your profile sees it.' },
  { kind: 'profile_effect', title: 'Profile effects', about: 'Something moving round your profile picture. Everyone who opens your profile sees it.' },
  { kind: 'background', title: 'Profile backgrounds', about: 'A graffiti wall behind your whole profile. Everyone who opens your profile sees it.' },
];

// How one thing looks in the shop.
function ItemArt({ item, me }: { item: ShopItem; me: { name: string } }) {
  if (item.kind === 'map_icon') return <MapIcon id={item.id} size={52} moving />;
  if (item.kind === 'sticker') return <MemeSticker id={item.id} small />;
  if (item.kind === 'avatar') return <ShopAvatar id={item.id} size={60} />;
  if (item.kind === 'background') return <BackgroundTile id={item.id} width={54} height={76} />;
  if (item.kind === 'profile_effect') {
    return (
      <ProfileEffect effect={item.id} size={52}>
        <View style={styles.face}>
          <Text style={styles.faceLetter} allowFontScaling={false}>
            {(me.name[0] ?? '?').toUpperCase()}
          </Text>
        </View>
      </ProfileEffect>
    );
  }
  // A sticker pack shows its first sticker.
  const first = COIN_STICKER_PACKS.find((pack) => pack.item === item.id)?.stickers[0];
  return first ? <CoinSticker id={first.id} small /> : null;
}

export default function CoinShopScreen() {
  const { userId, profile } = useMe();
  const balance = useCoins();
  const insets = useSafeAreaInsets();
  const { showToast } = useOverlays();
  // undefined = loading, null = couldn't load (or no shop on this server).
  const [shop, setShop] = useState<{ items: ShopItem[]; mine: MyShop } | null | undefined>(undefined);
  const [picked, setPicked] = useState<string | null>(null);
  // The item the "Are you sure?" step is open for.
  const [asking, setAsking] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const working = useRef(false);

  const load = useCallback(async () => {
    const next = await fetchShop(userId);
    setShop(next);
    return next;
  }, [userId]);
  useEffect(() => {
    let onScreen = true;
    void fetchShop(userId).then((next) => {
      if (onScreen) setShop(next);
    });
    return () => {
      onScreen = false;
    };
  }, [userId]);

  const items = shop?.items ?? [];
  const mine = shop?.mine;
  const item = items.find((one) => one.id === picked) ?? null;
  const owned = !!item && !!mine?.owned.has(item.id);
  const wearing = !!item && (mine?.mapIcon === item.id || mine?.profileEffect === item.id || mine?.avatar === item.id || mine?.background === item.id);
  const short = item && !owned && balance !== null && balance < item.price ? item.price - balance : 0;

  function pick(id: string) {
    if (busy) return;
    Haptics.selectionAsync();
    setPicked(id);
    setAsking(null);
    setProblem(null);
  }

  // Runs one server step, once (a double tap is one step), and loads the shop again afterwards.
  async function run(step: () => Promise<void>, done: string) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setProblem(null);
    try {
      await step();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showToast(done);
    } catch (error) {
      setProblem(shopErrorText(error));
      // The price changed, or it's yours already: show the fresh shop.
      if (shopErrorWord(error)) void load();
    } finally {
      setAsking(null);
      await load();
      working.current = false;
      setBusy(false);
    }
  }

  const buy = (one: ShopItem) => run(() => buyShopItem(userId, one), `${one.name} is yours!`);
  const wear = (one: ShopItem, on: boolean) =>
    run(() => wearShopItem(userId, one.kind as WornKind, on ? one.id : null), on ? `You're wearing ${one.name}` : `${one.name} is off`);

  if (shop === undefined) {
    return (
      <View style={styles.fill}>
        <GoldHeader title="Shop" />
        <View style={styles.middle}>
          <ActivityIndicator color={gold.gold} accessibilityLabel="Loading the shop" />
        </View>
      </View>
    );
  }
  if (shop === null || items.length === 0) {
    return (
      <View style={styles.fill}>
        <GoldHeader title="Shop" />
        <View style={styles.middle}>
          <Text style={styles.calm}>The shop couldn&apos;t be loaded.</Text>
          <GoldButton title="Try again" quiet onPress={() => { setShop(undefined); void load(); }} />
        </View>
      </View>
    );
  }

  return (
    <View style={styles.fill}>
      <GoldHeader title="Shop" />
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: space.xl }]}>
        <View style={styles.balance}>
          <Text style={styles.balanceLabel}>Your coins</Text>
          <View style={styles.balanceRight}>
            <CoinIcon size={22} />
            <Text style={styles.balanceNumber} maxFontSizeMultiplier={1.3}>
              {balance === null ? '…' : coinText(balance)}
            </Text>
          </View>
        </View>

        {SECTIONS.map((section) => {
          const list = items.filter((one) => one.kind === section.kind);
          if (list.length === 0) return null;
          return (
            <View key={section.kind} style={styles.section}>
              <Text style={styles.heading} accessibilityRole="header" maxFontSizeMultiplier={1.3}>
                {section.title}
              </Text>
              <Text style={styles.about} maxFontSizeMultiplier={1.4}>
                {section.about}
              </Text>
              <View style={styles.grid}>
                {list.map((one) => {
                  const has = !!mine?.owned.has(one.id);
                  const on = mine?.mapIcon === one.id || mine?.profileEffect === one.id || mine?.avatar === one.id || mine?.background === one.id;
                  return (
                    <Pressable
                      key={one.id}
                      onPress={() => pick(one.id)}
                      disabled={busy}
                      accessibilityRole="button"
                      accessibilityState={{ selected: picked === one.id, disabled: busy }}
                      accessibilityLabel={`${one.name}, ${on ? 'you are wearing it' : has ? 'yours' : coinsWord(one.price)}`}
                      style={[styles.card, section.kind === 'sticker_pack' && styles.cardWide, picked === one.id && styles.cardPicked]}>
                      <View style={styles.art}>
                        <ItemArt item={one} me={{ name: profile?.display_name || profile?.username || '?' }} />
                      </View>
                      <Text style={styles.name} numberOfLines={1} maxFontSizeMultiplier={1.2}>
                        {one.name}
                      </Text>
                      {has ? (
                        <Text style={[styles.tag, on && styles.tagOn]} maxFontSizeMultiplier={1.2}>
                          {on ? 'Wearing ✓' : 'Yours ✓'}
                        </Text>
                      ) : (
                        <View style={styles.price}>
                          <CoinIcon size={14} />
                          <Text style={styles.priceText} maxFontSizeMultiplier={1.2}>
                            {coinText(one.price)}
                          </Text>
                        </View>
                      )}
                    </Pressable>
                  );
                })}
              </View>
              {/* The whole pack, so you see every sticker before you buy. */}
              {section.kind === 'sticker_pack'
                ? list.map((pack) => (
                    <View key={pack.id} style={styles.packRow}>
                      {(COIN_STICKER_PACKS.find((known) => known.item === pack.id)?.stickers ?? []).map((sticker) => (
                        <View key={sticker.id} style={styles.packCell}>
                          <CoinSticker id={sticker.id} small />
                        </View>
                      ))}
                    </View>
                  ))
                : null}
            </View>
          );
        })}
        <Text style={styles.smallPrint}>What you buy here is yours to keep in Peekaboo. {COINS_SMALL_PRINT}</Text>
      </ScrollView>

      {/* What happens with the thing you picked. */}
      {item ? (
        <View style={[styles.bar, { paddingBottom: insets.bottom + space.md }]}>
          {problem ? (
            <Text style={styles.problem} accessibilityLiveRegion="polite" maxFontSizeMultiplier={BOOST_MAX_GROW}>
              {problem}
            </Text>
          ) : null}
          {owned ? (
            item.kind === 'sticker_pack' || item.kind === 'sticker' ? (
              <Text style={styles.ownedWords} maxFontSizeMultiplier={BOOST_MAX_GROW}>
                {item.name} is yours. Open a chat and tap the sticker button to send {item.kind === 'sticker' ? 'it' : 'one'}.
              </Text>
            ) : (
              <GoldButton title={wearing ? `Take off ${item.name}` : `Wear ${item.name}`} quiet={wearing} busy={busy} onPress={() => wear(item, !wearing)} />
            )
          ) : short > 0 ? (
            <>
              <Text style={styles.ownedWords} maxFontSizeMultiplier={BOOST_MAX_GROW}>
                You need {coinsWord(short)} more for {item.name}.
              </Text>
              <GoldButton title="Get coins" onPress={() => router.push('/coins')} />
            </>
          ) : asking === item.id ? (
            <>
              <Text style={styles.ownedWords} maxFontSizeMultiplier={BOOST_MAX_GROW}>
                Buy {item.name} for {coinsWord(item.price)}? Coins aren&apos;t given back.
              </Text>
              <View style={styles.sure}>
                <View style={styles.sureButton}>
                  <GoldButton title="Cancel" quiet disabled={busy} onPress={() => setAsking(null)} />
                </View>
                <View style={styles.sureButton}>
                  <GoldButton title={`Yes, buy for ${coinsWord(item.price)}`} busy={busy} onPress={() => buy(item)} />
                </View>
              </View>
            </>
          ) : (
            <GoldButton
              title={`Buy ${item.name} for ${coinsWord(item.price)}`}
              disabled={busy || !item.active}
              onPress={() => {
                Haptics.selectionAsync();
                setProblem(null);
                setAsking(item.id);
              }}
            />
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, backgroundColor: gold.bg },
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.lg, padding: space.xl },
  calm: { color: gold.textMuted, fontSize: 16, textAlign: 'center' },
  content: { padding: space.lg, gap: space.xl },
  balance: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: gold.card,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: gold.border,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  balanceLabel: { color: gold.textMuted, fontSize: 15, fontWeight: '600' },
  balanceRight: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  balanceNumber: { color: gold.text, fontSize: 22, fontWeight: '900' },
  section: { gap: space.sm },
  heading: { color: gold.text, fontSize: 20, fontWeight: '900' },
  about: { color: gold.textMuted, fontSize: 14, lineHeight: 20 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.xs },
  card: {
    width: '31.5%',
    alignItems: 'center',
    gap: 6,
    backgroundColor: gold.card,
    borderRadius: radius.lg,
    borderWidth: 1.5,
    borderColor: gold.border,
    paddingVertical: space.md,
    paddingHorizontal: space.xs,
  },
  cardWide: { width: '100%' },
  cardPicked: { borderColor: gold.gold, backgroundColor: gold.cardGold },
  art: { height: 80, alignItems: 'center', justifyContent: 'center' },
  face: { width: 52, height: 52, borderRadius: 26, backgroundColor: '#9B5CFF', alignItems: 'center', justifyContent: 'center' },
  faceLetter: { color: '#FFFFFF', fontSize: 22, fontWeight: '900' },
  name: { color: gold.text, fontSize: 13, fontWeight: '700' },
  price: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  priceText: { color: gold.gold, fontSize: 13, fontWeight: '800' },
  tag: { color: gold.textMuted, fontSize: 12, fontWeight: '700' },
  tagOn: { color: gold.gold },
  packRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: space.xs, backgroundColor: gold.card, borderRadius: radius.lg, padding: space.sm },
  packCell: { width: '23%', alignItems: 'center' },
  smallPrint: { color: gold.textMuted, fontSize: 12, lineHeight: 17, textAlign: 'center' },
  bar: {
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    backgroundColor: gold.card,
    borderTopWidth: 1,
    borderTopColor: gold.border,
  },
  problem: { color: '#FF8A8A', fontSize: 14, fontWeight: '600', textAlign: 'center' },
  ownedWords: { color: gold.text, fontSize: 15, lineHeight: 21, textAlign: 'center' },
  sure: { flexDirection: 'row', gap: space.sm },
  sureButton: { flex: 1 },
});
