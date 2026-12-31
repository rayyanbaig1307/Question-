import { Image } from 'expo-image';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BOOST_MAX_GROW, GoldButton } from '@/components/boost/BoostBits';
import { CoinIcon } from '@/components/coins/CoinArt';
import { GoldHeader } from '@/components/coins/GoldHeader';
import { useMe } from '@/lib/auth';
import {
  boostPost,
  boostPrice,
  coinErrorText,
  coinErrorWord,
  COINS_SMALL_PRINT,
  coinsWord,
  coinText,
  fetchBoostPrices,
  gold,
  needsMoreCoins,
  newCoinId,
  refreshCoins,
  useCoins,
  useCoinsHere,
  type BoostPrices,
} from '@/lib/coins';
import { useMediaUrl } from '@/lib/media';
import { fetchPost } from '@/lib/posts';
import type { PostWithAuthor } from '@/lib/types';
import { radius, space } from '@/theme';

// ---------------------------------------------------------------------------
// 🚀 Boost this post: pay coins so more PEOPLE see one of your own posts.
// You pick how many people (not how long). Each person counts once, and the boost stops by itself when that many
// people have seen it. Nothing is taken until you say yes on the "Are you sure?" step.
// ---------------------------------------------------------------------------

// The owner's three big choices (people). The prices are worked out from the server's settings, never typed here.
const CHOICES = [500, 2000, 10000] as const;
// The "Custom" stepper goes up and down by this many people (the server only takes whole hundreds).
const STEP = 100;
// Holding − or + down: after a short wait it keeps going by itself, and the longer you hold the bigger the jumps.
const HOLD_WAIT_MS = 350;
const HOLD_TICK_MS = 80;
// How big one jump is after holding for this long (milliseconds since the repeating started).
function holdStep(heldMs: number): number {
  if (heldMs < 1000) return STEP;
  if (heldMs < 2500) return STEP * 5;
  if (heldMs < 4500) return STEP * 10;
  return STEP * 50;
}

// "500", "2,000", "10,000"
const peopleText = (people: number) => coinText(people);

// Why the server said no, in plain words (with what to change, where that helps).
function problemText(error: unknown): string {
  const word = coinErrorWord(error);
  if (word === 'post_not_public') {
    return 'This post can’t be boosted. Only posts shared with Everyone, on an account that isn’t private, can be boosted. To fix it: turn off "Private account" in Settings, and pick a post you shared with Everyone.';
  }
  if (word === 'already_boosted') return 'This post is already being boosted. You can boost it again when that boost has finished.';
  if (word === 'not_enough_coins') return 'You don’t have enough coins for this boost.';
  return coinErrorText(error);
}

export default function BoostPostScreen() {
  const { postId } = useLocalSearchParams<{ postId: string }>();
  const { userId } = useMe();
  const insets = useSafeAreaInsets();
  const coinsHere = useCoinsHere();
  const balance = useCoins();

  // The post and the prices (undefined = still loading; 'failed' = could not be loaded).
  const [post, setPost] = useState<PostWithAuthor | null | undefined>(undefined);
  const [prices, setPrices] = useState<BoostPrices | null>(null);
  const [failed, setFailed] = useState(false);
  // Goes up by one for "Try again", so the loading below runs once more.
  const [tries, setTries] = useState(0);
  const load = () => {
    setFailed(false);
    setTries((count) => count + 1);
  };
  useEffect(() => {
    if (!coinsHere || !postId) return;
    let current = true;
    Promise.all([fetchPost(postId), fetchBoostPrices()])
      .then(([loadedPost, loadedPrices]) => {
        if (!current) return;
        setPost(loadedPost);
        setPrices(loadedPrices);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [coinsHere, postId, tries]);

  // How many people you picked, and whether the Custom stepper is open.
  const [people, setPeople] = useState<number>(CHOICES[0]);
  const [custom, setCustom] = useState(false);
  // The "Are you sure?" step: which boost you are about to pay for. Its id is made once, when the step opens, and
  // is used for every try of that same boost – so a second try can never take coins twice.
  const [asking, setAsking] = useState<{ people: number; price: number; boostId: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // For holding − or + down on Custom (the timers, and the newest number). Kept up here with the other hooks.
  const pickedNow = useRef(0);
  const hold = useRef<{ wait?: ReturnType<typeof setTimeout>; tick?: ReturnType<typeof setInterval>; ran: boolean }>({ ran: false });
  function stopHold() {
    clearTimeout(hold.current.wait);
    clearInterval(hold.current.tick);
    hold.current.wait = undefined;
    hold.current.tick = undefined;
  }
  useEffect(() => stopHold, []);
  useEffect(() => {
    if (busy) stopHold();
  }, [busy]);
  const sending = useRef(false);
  // newPrice: the price changed while you were deciding – the question now shows the new price.
  const [problem, setProblem] = useState<{ text: string; needsCoins: boolean; newPrice?: boolean } | null>(null);
  const [done, setDone] = useState<{ people: number } | null>(null);

  const thumb = useMediaUrl(post ? (post.media_type === 'video' ? (post.poster_path ?? null) : post.media_path) : null, { small: true });

  const getCoins = () => router.push('/coins');

  if (!coinsHere) {
    return (
      <View style={styles.page}>
        <GoldHeader title="Boost this post" />
        <Text style={styles.centerNote} maxFontSizeMultiplier={BOOST_MAX_GROW}>
          Boosts aren’t available yet.
        </Text>
      </View>
    );
  }

  if (done) {
    return (
      <View style={styles.page}>
        <GoldHeader title="Boost this post" />
        <View style={[styles.doneBox, { paddingBottom: insets.bottom + space.lg }]}>
          <Text style={styles.doneEmoji}>🚀</Text>
          <Text style={styles.doneTitle} maxFontSizeMultiplier={BOOST_MAX_GROW}>
            Your post is boosted!
          </Text>
          <Text style={styles.words} maxFontSizeMultiplier={BOOST_MAX_GROW}>
            It will be shown to {peopleText(done.people)} people who don’t follow you yet. You can watch how it’s going in My boosts.
          </Text>
          <GoldButton title="See my boosts" onPress={() => router.replace('/boosts')} />
          <GoldButton title="Done" quiet onPress={() => router.back()} />
        </View>
      </View>
    );
  }

  if (failed || post === null) {
    return (
      <View style={styles.page}>
        <GoldHeader title="Boost this post" />
        <View style={styles.doneBox}>
          <Text style={styles.centerNote} maxFontSizeMultiplier={BOOST_MAX_GROW}>
            {post === null ? 'This post isn’t there any more.' : 'Couldn’t load this. Check your internet and try again.'}
          </Text>
          {post === null ? null : <GoldButton title="Try again" onPress={load} />}
        </View>
      </View>
    );
  }

  if (post === undefined || !prices) {
    return (
      <View style={styles.page}>
        <GoldHeader title="Boost this post" />
        <ActivityIndicator color={gold.gold} style={styles.loading} />
      </View>
    );
  }

  // Things the app can already see would be refused (the server checks them again anyway).
  const notMine = post.user_id !== userId;
  const notForEveryone = (post.audience ?? 'everyone') !== 'everyone';
  const cantBoost = notMine
    ? 'You can only boost your own posts.'
    : notForEveryone
      ? 'This post isn’t shared with Everyone, so it can’t be boosted. Only posts for Everyone on an account that isn’t private can be boosted.'
      : null;

  // Keep the number inside what the server allows, in whole hundreds.
  const least = Math.max(STEP, Math.ceil(prices.min / STEP) * STEP);
  const most = Math.max(least, Math.floor(prices.max / STEP) * STEP);
  const picked = Math.min(most, Math.max(least, people));
  const price = boostPrice(picked, prices);
  const choices = CHOICES.filter((choice) => choice >= least && choice <= most);
  const short = balance !== null && balance < price ? price - balance : 0;

  function pick(next: number, viaCustom: boolean) {
    if (busy) return;
    Haptics.selectionAsync();
    setPeople(Math.min(most, Math.max(least, next)));
    setCustom(viaCustom);
    // A different number is a different boost: the "Are you sure?" step closes and is asked again (new id).
    setAsking(null);
    setProblem(null);
  }

  // Holding − or + down. `pickedNow` carries the number along while the timer runs, so it never works from an old one.
  function startHold(direction: 1 | -1) {
    stopHold();
    pickedNow.current = picked;
    hold.current.ran = false;
    hold.current.wait = setTimeout(() => {
      let ticks = 0;
      hold.current.ran = true;
      hold.current.tick = setInterval(() => {
        // How long the finger has been down is counted in ticks (not read from the clock), so it can't jump.
        const next = Math.min(most, Math.max(least, pickedNow.current + direction * holdStep(ticks++ * HOLD_TICK_MS)));
        if (next === pickedNow.current) return stopHold();
        pickedNow.current = next;
        pick(next, true);
      }, HOLD_TICK_MS);
    }, HOLD_WAIT_MS);
  }
  // A short tap moves one step. After a hold, letting go must not add one more step.
  function tapStep(direction: 1 | -1) {
    if (hold.current.ran) {
      hold.current.ran = false;
      return;
    }
    pick(picked + direction * STEP, true);
  }
  // Step 1: open the "Are you sure?" step (nothing is paid yet).
  function ask() {
    if (busy || cantBoost) return;
    setProblem(null);
    setAsking({ people: picked, price, boostId: newCoinId() });
  }

  // Step 2: you said yes – ask the server once. A second tap while it runs does nothing.
  async function confirm() {
    if (!asking || sending.current) return;
    sending.current = true;
    setBusy(true);
    setProblem(null);
    try {
      await boostPost(userId, post!.id, asking.people, asking.boostId, asking.price);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setAsking(null);
      setDone({ people: asking.people });
    } catch (error) {
      // Ask the server for the real balance: it was out of date ("not enough coins"), or there was no clear answer
      // (no internet…) and the coins may have left after all. A clear no from the server changed nothing.
      if (needsMoreCoins(error) || !coinErrorWord(error)) void refreshCoins(userId);
      if (coinErrorWord(error) === 'price_changed') {
        // The owner changed the price while you were deciding. Nothing was taken: show the new price and ask again.
        try {
          const fresh = await fetchBoostPrices();
          const newPrice = boostPrice(asking.people, fresh);
          setPrices(fresh);
          setAsking({ ...asking, price: newPrice });
          setProblem({ text: `The price just changed. It is now ${coinsWord(newPrice)}.`, needsCoins: false, newPrice: true });
        } catch {
          setProblem({ text: 'The price just changed. Check your internet and try again.', needsCoins: false });
        }
        return;
      }
      // The "Are you sure?" step stays open with the problem, so "Try again" uses the same boost id.
      setProblem({ text: problemText(error), needsCoins: needsMoreCoins(error) });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  function cancel() {
    if (busy) return;
    setAsking(null);
    setProblem(null);
  }

  return (
    <View style={styles.page}>
      <GoldHeader title="Boost this post" />
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.xl }]} keyboardShouldPersistTaps="handled">
        {/* The post, small, and your coins. */}
        <View style={styles.topRow}>
          <View style={styles.thumb}>
            {thumb ? <Image source={{ uri: thumb }} style={StyleSheet.absoluteFill} contentFit="cover" accessibilityLabel="Your post" /> : null}
          </View>
          <View style={styles.topText}>
            <Text style={styles.caption} numberOfLines={2} maxFontSizeMultiplier={BOOST_MAX_GROW}>
              {post.caption?.trim() ? post.caption.trim() : 'Your post'}
            </Text>
            <View style={styles.balance} accessible accessibilityLabel={balance === null ? 'Your coins are loading' : `You have ${coinsWord(balance)}`}>
              <CoinIcon size={18} />
              <Text style={styles.balanceText} maxFontSizeMultiplier={BOOST_MAX_GROW}>
                {balance === null ? '…' : coinText(balance)}
              </Text>
              <Text style={styles.balanceLabel} maxFontSizeMultiplier={BOOST_MAX_GROW}>
                your coins
              </Text>
            </View>
          </View>
        </View>

        {cantBoost ? (
          <Text style={styles.problem} maxFontSizeMultiplier={BOOST_MAX_GROW}>
            {cantBoost}
          </Text>
        ) : (
          <>
            <Text style={styles.heading} maxFontSizeMultiplier={BOOST_MAX_GROW}>
              How many people should see it?
            </Text>
            {choices.map((choice) => {
              const on = !custom && picked === choice;
              const cost = boostPrice(choice, prices);
              return (
                <Pressable
                  key={choice}
                  onPress={() => pick(choice, false)}
                  disabled={busy}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on, disabled: busy }}
                  accessibilityLabel={`${peopleText(choice)} people for ${coinsWord(cost)}`}
                  style={[styles.choice, on && styles.choiceOn]}>
                  <Text style={styles.choicePeople} maxFontSizeMultiplier={BOOST_MAX_GROW}>
                    {peopleText(choice)} people
                  </Text>
                  <View style={styles.choicePrice}>
                    <CoinIcon size={18} />
                    <Text style={styles.choiceCoins} maxFontSizeMultiplier={BOOST_MAX_GROW}>
                      {coinText(cost)}
                    </Text>
                  </View>
                </Pressable>
              );
            })}
            {/* Custom: your own number, in steps of 100. */}
            <View style={[styles.choice, styles.customBox, custom && styles.choiceOn]}>
              <Pressable
                onPress={() => pick(picked, true)}
                disabled={busy}
                accessibilityRole="radio"
                accessibilityState={{ selected: custom, disabled: busy }}
                accessibilityLabel="Custom: pick your own number of people"
                style={styles.customTop}>
                <Text style={styles.choicePeople} maxFontSizeMultiplier={BOOST_MAX_GROW}>
                  Custom
                </Text>
                {custom ? (
                  <View style={styles.choicePrice}>
                    <CoinIcon size={18} />
                    <Text style={styles.choiceCoins} maxFontSizeMultiplier={BOOST_MAX_GROW}>
                      {coinText(price)}
                    </Text>
                  </View>
                ) : null}
              </Pressable>
              {custom ? (
                <View style={styles.stepper}>
                  <Pressable
                    onPress={() => tapStep(-1)}
                    onPressIn={() => startHold(-1)}
                    onPressOut={stopHold}
                    disabled={busy || picked <= least}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel={`${STEP} fewer people`}
                    accessibilityHint="Hold to go faster"
                    accessibilityState={{ disabled: busy || picked <= least }}
                    style={[styles.stepButton, picked <= least && styles.stepOff]}>
                    <Text style={styles.stepSign}>−</Text>
                  </Pressable>
                  <Text style={styles.stepValue} maxFontSizeMultiplier={BOOST_MAX_GROW} accessibilityLiveRegion="polite">
                    {peopleText(picked)} people
                  </Text>
                  <Pressable
                    onPress={() => tapStep(1)}
                    onPressIn={() => startHold(1)}
                    onPressOut={stopHold}
                    disabled={busy || picked >= most}
                    hitSlop={6}
                    accessibilityRole="button"
                    accessibilityLabel={`${STEP} more people`}
                    accessibilityHint="Hold to go faster"
                    accessibilityState={{ disabled: busy || picked >= most }}
                    style={[styles.stepButton, picked >= most && styles.stepOff]}>
                    <Text style={styles.stepSign}>+</Text>
                  </Pressable>
                </View>
              ) : null}
            </View>

            <Text style={styles.words} maxFontSizeMultiplier={BOOST_MAX_GROW}>
              Your post is shown to people who don’t follow you yet, with a small Sponsored tag. It stops when {peopleText(picked)} people have seen it. Coins aren’t given back if you delete the post.
            </Text>

            {asking ? (
              // The "Are you sure?" step: exactly what you get and what it costs. Nothing was paid before this.
              <View style={styles.sure} accessibilityRole="alert">
                <Text style={styles.sureTitle} maxFontSizeMultiplier={BOOST_MAX_GROW}>
                  Are you sure?
                </Text>
                <Text style={styles.sureText} maxFontSizeMultiplier={BOOST_MAX_GROW}>
                  Boost to {peopleText(asking.people)} people for {coinsWord(asking.price)}?
                </Text>
                {problem ? (
                  <Text style={styles.problem} maxFontSizeMultiplier={BOOST_MAX_GROW}>
                    {problem.text}
                  </Text>
                ) : null}
                {/* Not enough coins: "Get coins" – and once you have enough, the same boost can be tried again. */}
                {problem?.needsCoins && !(balance !== null && balance >= asking.price) ? (
                  <GoldButton title="Get coins" onPress={getCoins} />
                ) : (
                  <GoldButton
                    title={problem && !problem.newPrice ? 'Try again' : `Yes, boost for ${coinsWord(asking.price)}`}
                    busy={busy}
                    onPress={confirm}
                  />
                )}
                <GoldButton title="Cancel" quiet disabled={busy} onPress={cancel} />
              </View>
            ) : short > 0 ? (
              <>
                <Text style={styles.problem} maxFontSizeMultiplier={BOOST_MAX_GROW}>
                  You need {coinsWord(short)} more for this boost.
                </Text>
                <GoldButton title="Get coins" onPress={getCoins} />
              </>
            ) : (
              <GoldButton
                title={`Boost to ${peopleText(picked)} people · ${coinsWord(price)}`}
                accessibilityLabel={`Boost to ${peopleText(picked)} people for ${coinsWord(price)}`}
                onPress={ask}
              />
            )}
          </>
        )}

        {/* The boosts you already paid for, and how they are going. */}
        <Pressable onPress={() => router.push('/boosts')} disabled={busy} hitSlop={8} accessibilityRole="link" accessibilityLabel="My boosts" style={styles.link}>
          <Text style={styles.linkText} maxFontSizeMultiplier={BOOST_MAX_GROW}>
            My boosts ›
          </Text>
        </Pressable>

        <Text style={styles.smallPrint} maxFontSizeMultiplier={BOOST_MAX_GROW}>
          {COINS_SMALL_PRINT}
        </Text>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  page: {
    flex: 1,
    backgroundColor: gold.bg,
  },
  content: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    gap: space.md,
  },
  loading: {
    marginTop: space.xxl,
  },
  centerNote: {
    color: gold.textMuted,
    fontSize: 15,
    textAlign: 'center',
    marginTop: space.xl,
    paddingHorizontal: space.lg,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: gold.border,
    backgroundColor: gold.card,
  },
  thumb: {
    width: 64,
    height: 80,
    borderRadius: radius.sm,
    backgroundColor: gold.border,
    overflow: 'hidden',
  },
  topText: {
    flex: 1,
    gap: space.sm,
  },
  caption: {
    color: gold.text,
    fontSize: 15,
    fontWeight: '600',
  },
  balance: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  balanceText: {
    color: gold.gold,
    fontSize: 16,
    fontWeight: '800',
  },
  balanceLabel: {
    color: gold.textMuted,
    fontSize: 13,
  },
  heading: {
    color: gold.text,
    fontSize: 17,
    fontWeight: '800',
    marginTop: space.sm,
  },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
    minHeight: 60,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: gold.border,
    backgroundColor: gold.card,
  },
  choiceOn: {
    borderColor: gold.gold,
    backgroundColor: gold.cardGold,
  },
  choicePeople: {
    flexShrink: 1,
    color: gold.text,
    fontSize: 18,
    fontWeight: '800',
  },
  choicePrice: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  choiceCoins: {
    color: gold.gold,
    fontSize: 17,
    fontWeight: '800',
  },
  customBox: {
    flexDirection: 'column',
    alignItems: 'stretch',
  },
  customTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 34,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.sm,
  },
  stepButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: gold.gold,
  },
  stepOff: {
    opacity: 0.35,
  },
  stepSign: {
    color: gold.onGold,
    fontSize: 24,
    fontWeight: '800',
    lineHeight: 28,
  },
  stepValue: {
    flex: 1,
    textAlign: 'center',
    color: gold.text,
    fontSize: 17,
    fontWeight: '700',
  },
  words: {
    color: gold.textMuted,
    fontSize: 14,
    lineHeight: 20,
  },
  sure: {
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: gold.gold,
    backgroundColor: gold.cardGold,
  },
  sureTitle: {
    color: gold.text,
    fontSize: 18,
    fontWeight: '800',
  },
  sureText: {
    color: gold.text,
    fontSize: 16,
  },
  problem: {
    color: gold.goldLight,
    fontSize: 14,
    lineHeight: 20,
  },
  link: {
    alignSelf: 'center',
    paddingVertical: space.sm,
  },
  linkText: {
    color: gold.gold,
    fontSize: 15,
    fontWeight: '700',
  },
  smallPrint: {
    color: gold.textMuted,
    fontSize: 12,
    lineHeight: 16,
    textAlign: 'center',
    marginTop: space.sm,
  },
  doneBox: {
    flex: 1,
    paddingHorizontal: space.lg,
    paddingTop: space.xl,
    gap: space.md,
  },
  doneEmoji: {
    fontSize: 56,
    textAlign: 'center',
  },
  doneTitle: {
    color: gold.text,
    fontSize: 22,
    fontWeight: '800',
    textAlign: 'center',
  },
});
