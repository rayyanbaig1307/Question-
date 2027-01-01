import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import logoEyes from '../../../assets/images/logo-eyes.png';
import { Bouncy } from '@/components/Bouncy';
import { useOverlays } from '@/components/Overlays';
import { Wordmark } from '@/components/Wordmark';
import { useCoinsHere } from '@/lib/coins';
import { friendlyError } from '@/lib/errors';
import { useWarpLooksOn } from '@/lib/frameAccess';
import type { LegalPage } from '@/lib/legal';
import { LENS_LOOKS } from '@/lib/lensLooks';
import {
  buyPlus,
  getPlusPlans,
  type PlusPlan,
  type PlusPlanPrice,
  CAN_BUY_PLUS,
  getPlusPrice,
  openManageSubscription,
  restorePurchases,
  usePlus,
  useServerPlus,
  useStorePlus,
  WAITING_FOR_PARENT,
} from '@/lib/plus';
import { radius, space } from '@/theme';

// ---------------------------------------------------------------------------
// How each plan is named on the picker, and the word after the price ("$9.99/month").
// `coins` = the coins that come with each payment; the server gives them (public.plus_coin_plans in
// 20270302000000_plus_coins.sql – keep the numbers the same).
const PLAN_WORDS: Record<PlusPlan, { name: string; one: string; coins: number }> = {
  weekly: { name: 'Weekly', one: 'week', coins: 100 },
  monthly: { name: 'Monthly', one: 'month', coins: 500 },
  yearly: { name: 'Yearly', one: 'year', coins: 6000 },
};

// The Peekaboo+ ⭐ screen: what you get, the price, and the button to subscribe (iPhone only for now).
// Opened from Settings and from anything locked (themes, chat backgrounds, stickers).
// The header and what you get scroll; the Subscribe button, the price and the small print stay pinned to the
// bottom, so they're always in view.
// ---------------------------------------------------------------------------

// The same pink → purple as the app icon (the same in every theme).
const BRAND = ['#FE59A5', '#E469C7', '#8650DB'] as const;
const NAVY = '#2A1458';
// The pinned bottom part grows only a little with big phone text sizes, so it never covers the list.
const MAX_GROW = 1.1;

// The face filters line counts only the Peekaboo+ filters this phone really has (Soft Glow and Golden Hour are
// free for everyone, so they don't count). The 4 stretchy ones (Big Mouth, Tiny Face, Gigachin, Pixel Panic) are
// only on the newest downloads (lib/frameAccess.ts).
function faceFiltersLine(warpsOn: boolean): string {
  const count = LENS_LOOKS.filter((look) => look.plus && (warpsOn || !look.needsFrames)).length;
  return warpsOn
    ? `${count} live face filters (Big Mouth, Heart Eyes & more)`
    : `${count} live face filters (Heart Eyes, Crybaby, Aura & more)`;
}

// Everything you get with Peekaboo+.
const features = (warpsOn: boolean): { emoji: string; title: string; soon?: boolean }[] => [
  { emoji: '👀', title: 'Who viewed your profile' },
  { emoji: '🔁', title: 'Who rewatched your story' },
  { emoji: '📸', title: 'Who screenshotted your profile, story & posts' },
  { emoji: '🎨', title: 'App themes' },
  { emoji: '🌈', title: 'Moving chat backgrounds' },
  { emoji: '✨', title: '32 stickers' },
  { emoji: '📱', title: 'Custom app icons' },
  { emoji: '⏪', title: 'Drop rewind' },
  { emoji: '🕵️', title: 'Guess Who hint' },
  { emoji: '📌', title: 'Pin your top 3 chats' },
  { emoji: '🎬', title: '60-second videos' },
  { emoji: '🎭', title: faceFiltersLine(warpsOn) },
  { emoji: '⭐', title: 'Plus badge next to your name' },
];

// Apple said yes, but RevenueCat didn't switch Peekaboo+ on (yet).
const NOT_SWITCHED_ON = "Apple says you subscribed, but Peekaboo+ hasn't switched on yet. Wait a minute, then tap Restore purchases.";

// The Weekly | Monthly | Yearly picker. The owner wanted it sent to the live app on its own, after the journal
// (1 Jan 2027), so it has a switch.
const PLAN_PICKER_SHOWN: boolean = false;

export default function PlusScreen() {
  const plus = usePlus();
  // The App Store says you're paying, but the server hasn't heard yet (it usually takes a few seconds).
  const storePlus = useStorePlus();
  const serverPlus = useServerPlus();
  // True on downloads that have the 4 stretchy face filters.
  const warpsOn = useWarpLooksOn();
  const insets = useSafeAreaInsets();
  const { showToast } = useOverlays();
  // undefined = still loading; null = couldn't get it.
  const [price, setPrice] = useState<string | null | undefined>(CAN_BUY_PLUS ? undefined : null);
  const [busy, setBusy] = useState<'buy' | 'restore' | null>(null);
  // Weekly, monthly and yearly, as far as the App Store sells them here. With only one, no picker is shown.
  const [plans, setPlans] = useState<PlusPlanPrice[]>([]);
  const [picked, setPicked] = useState<PlusPlan>('monthly');
  // Coins are only on the builds that have the coin store.
  const coinsHere = useCoinsHere();
  const pickedPlan = plans.find((p) => p.plan === picked);
  // What the button and the small print say: the picked plan, or the monthly one when there is no picker.
  const shownPrice = pickedPlan?.price ?? price;
  const per = PLAN_WORDS[pickedPlan?.plan ?? 'monthly'];
  // A line that stays above the button (waiting for a parent, or Plus didn't switch on).
  const [note, setNote] = useState<string | null>(null);

  // Ask the App Store for the price (in the person's own money) when the screen opens.
  useEffect(() => {
    if (!CAN_BUY_PLUS) return;
    getPlusPrice().then(setPrice);
    getPlusPlans().then(setPlans);
  }, []);
  const retryPrice = () => {
    setPrice(undefined);
    getPlusPrice().then(setPrice);
    getPlusPlans().then(setPlans);
  };

  // The eyes bob up and down, like on the welcome screen.
  const bob = useSharedValue(0);
  useEffect(() => {
    bob.set(withRepeat(withSequence(withTiming(-10, { duration: 900 }), withTiming(0, { duration: 900 })), -1));
  }, [bob]);
  const eyesStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: bob.get() }, { rotate: `${bob.get() / 2}deg` }],
  }));

  const buy = async () => {
    if (busy) return;
    setBusy('buy');
    try {
      const result = await buyPlus(pickedPlan?.plan ?? 'monthly');
      if (result === 'bought') {
        // Only said when the App Store says Plus is really switched on.
        setNote(null);
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        showToast('Welcome to Peekaboo+ ⭐');
      } else if (result === 'pending') {
        // Ask to Buy: Plus switches on by itself once a parent says yes.
        setNote(WAITING_FOR_PARENT);
      } else if (result === 'not-active') {
        setNote(NOT_SWITCHED_ON);
      }
      // 'cancelled': you closed Apple's sheet, so there's nothing to say.
    } catch (error) {
      showToast(friendlyError(error));
    } finally {
      setBusy(null);
    }
  };

  const restore = async () => {
    if (busy) return;
    setBusy('restore');
    try {
      const result = await restorePurchases();
      if (result === 'restored') {
        setNote(null);
        showToast('Peekaboo+ is back ⭐');
      } else if (result === 'not-found') {
        showToast("We didn't find a Peekaboo+ subscription on this Apple Account.");
      }
      // 'cancelled': you closed Apple's sign-in, so there's nothing to say.
    } catch (error) {
      showToast(friendlyError(error));
    } finally {
      setBusy(null);
    }
  };

  const openLegal = (doc: LegalPage) => router.push({ pathname: '/legal/[doc]', params: { doc } });

  return (
    <LinearGradient colors={BRAND} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.fill}>
      <ScrollView
        style={styles.fill}
        contentContainerStyle={[styles.content, { paddingTop: insets.top + space.xxl, paddingBottom: space.lg }]}>
        {/* Top: the eyes, the name and a big "+". */}
        <View style={styles.hero}>
          <Animated.View style={eyesStyle}>
            <Image source={logoEyes} style={styles.eyes} contentFit="contain" accessibilityLabel="Peekaboo eyes" />
          </Animated.View>
          <View style={styles.logoLine}>
            <Wordmark height={40} onDark />
            <Text style={styles.plusSign}>+</Text>
          </View>
          <Text style={styles.title}>{plus ? "You're a member ⭐" : 'Unlock it all ⭐'}</Text>
          <Text style={styles.tagline}>
            {plus ? 'Thank you for supporting Peekaboo! Here is everything you get.' : 'See more, peek more, glow more.'}
          </Text>
          {plus && storePlus && !serverPlus ? (
            <Text style={styles.waitText}>A few extras, like who viewed your profile, can take a few seconds to switch on.</Text>
          ) : null}
        </View>

        {/* What you get. */}
        <View style={styles.card}>
          {features(warpsOn).map((feature) => (
            <View key={feature.title} style={styles.feature}>
              <Text style={styles.featureEmoji}>{feature.emoji}</Text>
              <Text style={styles.featureText}>{feature.title}</Text>
              {feature.soon ? <Text style={styles.soon}>soon</Text> : null}
              {plus && !feature.soon ? <Ionicons name="checkmark-circle" size={20} color="#FFFFFF" /> : null}
            </View>
          ))}
        </View>

      </ScrollView>

      {/* Pinned to the bottom: the button, the price and the small print – always in view. */}
      <View style={[styles.footer, { paddingBottom: insets.bottom + space.sm }]}>
        {note && !plus ? (
          <Text style={styles.note} maxFontSizeMultiplier={MAX_GROW}>
            {note}
          </Text>
        ) : null}
        {plus ? (
          Platform.OS === 'ios' ? (
            // Apple's own subscriptions sheet (or Apple's page when the sheet can't open).
            <BigButton title="Manage subscription" onPress={openManageSubscription} />
          ) : null
        ) : !CAN_BUY_PLUS ? (
          <View style={styles.soonBox}>
            <Text style={styles.soonTitle} maxFontSizeMultiplier={MAX_GROW}>Coming soon ⭐</Text>
            <Text style={styles.soonText} maxFontSizeMultiplier={MAX_GROW}>
              {Platform.OS === 'ios'
                ? "You'll be able to get it right here. Keep Peekaboo up to date!"
                : "It's coming to Android a bit later. Hang tight!"}
            </Text>
          </View>
        ) : shownPrice === null ? (
          <BigButton title="Couldn't load the price · Retry" onPress={retryPrice} />
        ) : (
          <>
            {PLAN_PICKER_SHOWN && plans.length > 1 ? (
              <View style={styles.plans}>
                {plans.map((p) => {
                  const on = p.plan === (pickedPlan?.plan ?? 'monthly');
                  return (
                    <Pressable
                      key={p.plan}
                      onPress={() => setPicked(p.plan)}
                      disabled={!!busy}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: on }}
                      accessibilityLabel={`${PLAN_WORDS[p.plan].name}, ${p.price} per ${PLAN_WORDS[p.plan].one}`}
                      style={[styles.plan, on && styles.planOn]}
                    >
                      <Text style={[styles.planName, on && styles.planTextOn]} maxFontSizeMultiplier={MAX_GROW}>
                        {PLAN_WORDS[p.plan].name}
                      </Text>
                      <Text style={[styles.planPrice, on && styles.planTextOn]} maxFontSizeMultiplier={MAX_GROW}>
                        {p.price}
                      </Text>
                      {coinsHere ? (
                        <Text style={[styles.planCoins, on && styles.planTextOn]} maxFontSizeMultiplier={MAX_GROW}>
                          + 🪙 {PLAN_WORDS[p.plan].coins.toLocaleString('en-US')}
                        </Text>
                      ) : null}
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
            <BigButton
              title={shownPrice ? `Subscribe · ${shownPrice}/${per.one}` : 'Subscribe'}
              loading={shownPrice === undefined || busy === 'buy'}
              onPress={buy}
            />
          </>
        )}

        {/* The small print Apple asks for. */}
        {CAN_BUY_PLUS && !plus ? (
          <Text style={styles.smallPrint} maxFontSizeMultiplier={MAX_GROW}>
            Peekaboo+ is {shownPrice ?? 'charged'} per {per.one}, and payment is charged to your Apple Account. It renews automatically every
            {' '}{per.one} until you cancel. Cancel anytime in Settings → your name → Subscriptions, at least 24 hours before it renews.
          </Text>
        ) : null}

        {/* Restore, Terms of Use and Privacy Policy (on one line when they fit). */}
        <View style={styles.legalLinks}>
          {CAN_BUY_PLUS && !plus ? (
            <>
              <Pressable
                onPress={restore}
                disabled={!!busy}
                hitSlop={10}
                accessibilityRole="button"
                style={({ pressed }) => pressed && styles.pressed}>
                {busy === 'restore' ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text style={styles.legalLink} maxFontSizeMultiplier={MAX_GROW}>Restore purchases</Text>
                )}
              </Pressable>
              <Text style={styles.legalDot} maxFontSizeMultiplier={MAX_GROW}>·</Text>
            </>
          ) : null}
          <Text style={styles.legalLink} onPress={() => openLegal('terms')} accessibilityRole="link" maxFontSizeMultiplier={MAX_GROW}>
            Terms of Use
          </Text>
          <Text style={styles.legalDot} maxFontSizeMultiplier={MAX_GROW}>·</Text>
          <Text style={styles.legalLink} onPress={() => openLegal('privacy')} accessibilityRole="link" maxFontSizeMultiplier={MAX_GROW}>
            Privacy Policy
          </Text>
        </View>
      </View>

      {/* Close, floating at the top. */}
      <Pressable
        onPress={() => router.back()}
        hitSlop={12}
        accessibilityRole="button"
        accessibilityLabel="Close"
        style={({ pressed }) => [styles.close, { top: insets.top + space.sm }, pressed && styles.pressed]}>
        <Ionicons name="close" size={24} color="#FFFFFF" />
      </Pressable>
    </LinearGradient>
  );
}

// The big white button with navy letters (stands out on the pink → purple background).
function BigButton({ title, onPress, loading = false }: { title: string; onPress: () => void; loading?: boolean }) {
  return (
    <Bouncy
      accessibilityRole="button"
      accessibilityLabel={title}
      disabled={loading}
      pressScale={0.95}
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        onPress();
      }}
      style={styles.bigButton}>
      {loading ? <ActivityIndicator color={NAVY} /> : <Text style={styles.bigButtonText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} maxFontSizeMultiplier={MAX_GROW}>
          {title}
        </Text>}
    </Bouncy>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
  },
  content: {
    paddingHorizontal: space.xl,
    gap: space.lg,
  },
  hero: {
    alignItems: 'center',
    gap: space.sm,
  },
  eyes: {
    width: 120,
    height: 96,
  },
  logoLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  plusSign: {
    color: '#FFE14D',
    fontSize: 44,
    fontWeight: '900',
    lineHeight: 48,
    textShadowColor: 'rgba(0,0,0,0.2)',
    textShadowOffset: { width: 0, height: 3 },
    textShadowRadius: 8,
  },
  title: {
    color: '#FFFFFF',
    fontSize: 30,
    fontWeight: '900',
    textAlign: 'center',
    letterSpacing: -0.5,
    marginTop: space.sm,
    textShadowColor: 'rgba(0,0,0,0.2)',
    textShadowOffset: { width: 0, height: 3 },
    textShadowRadius: 8,
  },
  tagline: {
    color: 'rgba(255,255,255,0.9)',
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  waitText: {
    color: 'rgba(255,255,255,0.85)',
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  note: {
    overflow: 'hidden',
    color: '#FFFFFF',
    backgroundColor: 'rgba(0,0,0,0.2)',
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    fontSize: 14,
    fontWeight: '700',
    textAlign: 'center',
  },
  card: {
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderColor: 'rgba(255,255,255,0.3)',
    borderWidth: 1,
    borderRadius: radius.lg,
    paddingVertical: space.sm,
    paddingHorizontal: space.lg,
  },
  feature: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.sm,
  },
  featureEmoji: {
    fontSize: 22,
    width: 30,
    textAlign: 'center',
  },
  featureText: {
    flex: 1,
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '800',
  },
  soon: {
    overflow: 'hidden',
    color: NAVY,
    backgroundColor: 'rgba(255,255,255,0.85)',
    fontSize: 11,
    fontWeight: '900',
    paddingHorizontal: space.sm,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  bigButton: {
    minHeight: 56,
    borderRadius: radius.pill,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.xl,
    shadowColor: '#000000',
    shadowOpacity: 0.25,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  bigButtonText: {
    color: NAVY,
    fontSize: 18,
    fontWeight: '900',
    textAlign: 'center',
  },
  soonBox: {
    backgroundColor: 'rgba(0,0,0,0.2)',
    borderRadius: radius.lg,
    padding: space.lg,
    alignItems: 'center',
    gap: space.xs,
  },
  soonTitle: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '900',
    textAlign: 'center',
  },
  soonText: {
    color: 'rgba(255,255,255,0.9)',
    fontSize: 15,
    fontWeight: '600',
    textAlign: 'center',
  },
  plans: {
    flexDirection: 'row',
    gap: space.sm,
  },
  plan: {
    flex: 1,
    alignItems: 'center',
    gap: 2,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.35)',
  },
  planOn: {
    backgroundColor: '#fff',
    borderColor: '#fff',
  },
  planName: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '800',
  },
  planPrice: {
    color: '#fff',
    fontSize: 15,
    fontWeight: '900',
  },
  planCoins: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
  },
  planTextOn: {
    color: '#2A1458',
  },
  footer: {
    gap: space.sm,
    paddingHorizontal: space.xl,
    paddingTop: space.md,
    backgroundColor: 'rgba(42,20,88,0.25)',
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
  },
  pressed: {
    opacity: 0.6,
  },
  smallPrint: {
    color: 'rgba(255,255,255,0.8)',
    fontSize: 11,
    fontWeight: '500',
    lineHeight: 15,
    textAlign: 'center',
  },
  legalLinks: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
  },
  legalLink: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
    textDecorationLine: 'underline',
  },
  legalDot: {
    color: 'rgba(255,255,255,0.7)',
    fontSize: 13,
  },
  close: {
    position: 'absolute',
    right: space.lg,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(0,0,0,0.25)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
