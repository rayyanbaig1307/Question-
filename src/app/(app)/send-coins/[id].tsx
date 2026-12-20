import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Avatar } from '@/components/Avatar';
import { Bouncy } from '@/components/Bouncy';
import { CoinIcon } from '@/components/coins/CoinArt';
import { useMe } from '@/lib/auth';
import { allAmount, amountProblemText, checkAmount, pressAmountKey } from '@/lib/coinAmount';
import { coinErrorText, coinErrorWord, coinsWord, coinText, COINS_SMALL_PRINT, gold, needsMoreCoins, newCoinId, refreshCoins, sendCoins, useCoins, useCoinsHere } from '@/lib/coins';
import { fetchProfile } from '@/lib/profiles';
import { thinIcon } from '@/lib/thinIcon';
import type { Profile } from '@/lib/types';
import { radius, space } from '@/theme';

// ---------------------------------------------------------------------------
// Send coins 🪙 to a friend (opened from the "Send coins" button on their profile; the id in the address is
// the friend's).
//
// Three steps on one screen:
//   1. pick how many (number pad, or 10 / 50 / 100 / 500 / All),
//   2. "Send 100 coins to maya?" – nothing is sent before Send is tapped here,
//   3. "Sent! 🪙", then back to where you came from.
//
// The server does the real checks (enough coins, you follow each other, not blocked). Each send gets one id
// when step 2 opens; trying again after a problem uses the SAME id, so coins can never leave twice.
// ---------------------------------------------------------------------------

// The server's "no" answers that trying again can't change (so no "Try again" button for these).
const FINAL_NO = ['not_friends', 'blocked', 'not_yourself', 'no_such_person', 'not_allowed', 'bad_amount'];

const QUICK_PICKS = [10, 50, 100, 500] as const;
const PAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'back'] as const;
// Text here grows only a little with big phone text sizes, so the number pad always fits.
const MAX_GROW = 1.2;
// How long "Sent!" stays before the screen closes by itself.
const SENT_SHOWN_MS = 1400;

type Step = 'amount' | 'confirm' | 'sent';

export default function SendCoinsScreen() {
  const params = useLocalSearchParams<{ id: string | string[] }>();
  const receiverId = Array.isArray(params.id) ? params.id[0] : params.id;
  const { userId } = useMe();
  const coinsHere = useCoinsHere();
  const balance = useCoins();
  const insets = useSafeAreaInsets();

  // undefined = loading; null = no such person (or it couldn't be loaded).
  const [found, setFound] = useState<Profile | null | undefined>(undefined);
  const [amount, setAmount] = useState('');
  const [step, setStep] = useState<Step>('amount');
  // How many coins the "Are you sure?" step is asking about.
  const [asking, setAsking] = useState(0);
  const [busy, setBusy] = useState(false);
  // What the server said when a send didn't work.
  // `final` means trying again can't help. `balanceThen` is the balance the screen showed when the server said
  // "not enough coins", and `sawShort` turns true once the screen has shown a balance that really is too small.
  const [problem, setProblem] = useState<{ text: string; needsCoins: boolean; final: boolean; balanceThen: number | null; sawShort: boolean } | null>(null);

  // The one id of the send being confirmed, and how many coins it is for.
  const gift = useRef<{ id: string; coins: number } | null>(null);
  // Every amount that was tried on this screen, with its id. A try that seemed to fail may have gone through
  // after all (the answer got lost), so asking for the same amount again must use the same id – also after
  // looking at another amount in between.
  const triedIds = useRef(new Map<number, string>());
  // True while a request is on its way (set at once, so a double tap can't start two).
  const sending = useRef(false);
  const alive = useRef(true);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (closeTimer.current) clearTimeout(closeTimer.current);
    };
  }, []);

  // Looks the person up (the screen starts as "loading").
  const loadPerson = useCallback(() => {
    if (!receiverId) return;
    fetchProfile(receiverId)
      .then((found) => {
        if (alive.current) setFound(found);
      })
      .catch(() => {
        if (alive.current) setFound(null);
      });
  }, [receiverId]);
  useEffect(loadPerson, [loadPerson]);
  const retryPerson = () => {
    setFound(undefined);
    loadPerson();
  };
  const person = receiverId ? found : null;

  const name = person ? person.display_name || person.username : '';
  const check = checkAmount(amount, balance);
  const tooMany = check.problem === 'too_many';
  const hint = amountProblemText(check.problem, balance);

  const type = (key: string) => {
    Haptics.selectionAsync();
    setAmount((now) => pressAmountKey(now, key));
  };

  // Step 1 → step 2. A send gets its id here. Coming back to an amount that was already tried keeps that
  // try's id (it may have gone through after all); anything else is a new send with a new id.
  const openConfirm = () => {
    if (check.problem || check.coins === null || !person) return;
    gift.current = { id: triedIds.current.get(check.coins) ?? newCoinId(), coins: check.coins };
    setProblem(null);
    setAsking(check.coins);
    setStep('confirm');
  };

  const cancelConfirm = () => {
    if (busy) return;
    setProblem(null);
    setStep('amount');
  };

  // Back to where you came from (or home, if this screen was opened straight from a link).
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

  const send = async () => {
    const now = gift.current;
    if (sending.current || !now || !userId || !receiverId) return;
    sending.current = true;
    setBusy(true);
    setProblem(null);
    triedIds.current.set(now.coins, now.id);
    try {
      // true = coins moved; false = this same send had already gone through. Both mean it's done.
      await sendCoins(userId, receiverId, now.coins, now.id);
      gift.current = null;
      if (!alive.current) return;
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setStep('sent');
      closeTimer.current = setTimeout(() => {
        if (alive.current) close();
      }, SENT_SHOWN_MS);
    } catch (error) {
      const needsCoins = needsMoreCoins(error);
      // The balance on screen was out of date: ask the server for the real one.
      if (needsCoins) void refreshCoins(userId);
      if (alive.current) {
        setProblem({ text: coinErrorText(error), needsCoins, final: FINAL_NO.includes(coinErrorWord(error) ?? ''), balanceThen: balance, sawShort: false });
      }
    } finally {
      sending.current = false;
      if (alive.current) setBusy(false);
    }
  };

  const getCoins = () => router.push('/coins' as never);

  // "Not enough coins" stays until you have enough for this send (say, after buying some): then Send is back.
  // "Enough" only counts once the balance is a newer one than the server said no to: it has changed, or the
  // screen has shown the real, too small balance in between.
  const shortNow = !!problem?.needsCoins && !problem.sawShort && balance !== null && balance < asking;
  if (problem && shortNow) setProblem({ ...problem, sawShort: true });
  const stillShort = !!problem?.needsCoins && !(balance !== null && balance >= asking && (problem.sawShort || balance !== problem.balanceThen));

  let body;
  if (!coinsHere) {
    body = <Note title="Coins aren't here yet" text="Update the app and try again a little later." />;
  } else if (person === undefined) {
    body = (
      <View style={styles.center}>
        <ActivityIndicator color={gold.gold} accessibilityLabel="Loading" />
      </View>
    );
  } else if (person === null) {
    body = <Note title="Couldn't find this person" text="Check your internet and try again." action="Try again" onAction={retryPerson} />;
  } else if (step === 'sent') {
    body = (
      <View style={styles.center} accessibilityLiveRegion="polite">
        <CoinIcon size={96} />
        <Text style={styles.sentTitle} maxFontSizeMultiplier={MAX_GROW}>
          Sent! 🪙
        </Text>
        <Text style={styles.muted} maxFontSizeMultiplier={MAX_GROW}>
          {name} got your coins.
        </Text>
      </View>
    );
  } else if (step === 'confirm') {
    const coins = asking;
    body = (
      <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + space.xl }]} bounces={false}>
        <View style={styles.card}>
          <Avatar path={person.avatar_path} name={name} size={72} />
          <Text style={styles.confirmTitle} accessibilityRole="header" maxFontSizeMultiplier={MAX_GROW}>
            Send {coinsWord(coins)} to {name}?
          </Text>
          <Text style={styles.confirmText} maxFontSizeMultiplier={MAX_GROW}>
            Coins can’t be taken back once sent. Coins have no cash value.
          </Text>
          {balance !== null ? (
            <Text style={styles.muted} maxFontSizeMultiplier={MAX_GROW}>
              You have {coinsWord(balance)}.
            </Text>
          ) : null}
        </View>

        {problem ? (
          <Text style={styles.problem} accessibilityLiveRegion="polite" maxFontSizeMultiplier={MAX_GROW}>
            {problem.text}
          </Text>
        ) : null}

        {stillShort ? (
          <GoldButton title="Get coins" onPress={getCoins} disabled={busy} />
        ) : problem?.final ? null : (
          <GoldButton
            title={problem ? 'Try again' : 'Send'}
            label={problem ? `Try again: send ${coinsWord(coins)} to ${name}` : `Send ${coinsWord(coins)} to ${name}`}
            onPress={send}
            busy={busy}
          />
        )}
        <Bouncy
          accessibilityRole="button"
          accessibilityLabel={problem?.final ? 'OK' : 'Cancel'}
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={cancelConfirm}
          style={[styles.plainButton, busy && styles.faded]}>
          <Text style={styles.plainButtonText} maxFontSizeMultiplier={MAX_GROW}>
            {problem?.final ? 'OK' : 'Cancel'}
          </Text>
        </Bouncy>
        <Text style={styles.smallPrint} maxFontSizeMultiplier={MAX_GROW}>
          {COINS_SMALL_PRINT}
        </Text>
      </ScrollView>
    );
  } else {
    body = (
      <ScrollView contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + space.xl }]} bounces={false}>
        <View style={styles.who}>
          <Avatar path={person.avatar_path} name={name} size={64} />
          <Text style={styles.whoName} numberOfLines={1} maxFontSizeMultiplier={MAX_GROW}>
            To {name}
          </Text>
          <View style={styles.balanceChip} accessible accessibilityLabel={balance === null ? 'Loading your coins' : `You have ${coinsWord(balance)}`}>
            <CoinIcon size={18} />
            <Text style={styles.balanceText} maxFontSizeMultiplier={MAX_GROW}>
              {balance === null ? '…' : `You have ${coinText(balance)}`}
            </Text>
          </View>
        </View>

        <View
          style={styles.amountRow}
          accessible
          accessibilityLabel={check.coins === null ? 'No amount yet' : `Amount: ${coinsWord(check.coins)}`}
          accessibilityLiveRegion="polite">
          <CoinIcon size={36} />
          <Text style={[styles.amount, amount === '' && styles.amountEmpty]} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1}>
            {check.coins === null ? '0' : coinText(check.coins)}
          </Text>
        </View>
        <Text style={[styles.hint, !hint && styles.hidden]} maxFontSizeMultiplier={MAX_GROW}>
          {hint ?? ' '}
        </Text>

        <View style={styles.picks}>
          {QUICK_PICKS.map((pick) => (
            <Bouncy
              key={pick}
              accessibilityRole="button"
              accessibilityLabel={coinsWord(pick)}
              accessibilityState={{ selected: check.coins === pick }}
              onPress={() => setAmount(String(pick))}
              style={[styles.pick, check.coins === pick && styles.pickOn]}>
              <Text style={[styles.pickText, check.coins === pick && styles.pickTextOn]} maxFontSizeMultiplier={MAX_GROW}>
                {pick}
              </Text>
            </Bouncy>
          ))}
          <Bouncy
            accessibilityRole="button"
            accessibilityLabel="All your coins"
            accessibilityState={{ disabled: allAmount(balance) === '' }}
            disabled={allAmount(balance) === ''}
            onPress={() => setAmount(allAmount(balance))}
            style={[styles.pick, allAmount(balance) === '' && styles.faded]}>
            <Text style={styles.pickText} maxFontSizeMultiplier={MAX_GROW}>
              All
            </Text>
          </Bouncy>
        </View>

        <View style={styles.pad}>
          {PAD_KEYS.map((key, index) =>
            key === '' ? (
              <View key={`space-${index}`} style={styles.keySpace} />
            ) : (
              <Bouncy
                key={key}
                accessibilityRole="button"
                accessibilityLabel={key === 'back' ? 'Delete the last number' : key}
                pressScale={0.9}
                onPress={() => type(key)}
                style={styles.key}>
                {key === 'back' ? (
                  <Ionicons name={thinIcon('backspace')} size={26} color={gold.text} />
                ) : (
                  <Text style={styles.keyText} maxFontSizeMultiplier={1}>
                    {key}
                  </Text>
                )}
              </Bouncy>
            ),
          )}
        </View>

        {tooMany ? (
          // More than you have: the button doesn't send, it takes you to the store.
          <GoldButton title="Get coins" label="Not enough coins. Get coins" onPress={getCoins} />
        ) : (
          <GoldButton
            title="Send"
            label={check.problem || check.coins === null ? 'Send. Pick an amount first' : `Send ${coinsWord(check.coins)} to ${name}`}
            onPress={openConfirm}
            disabled={check.problem !== null}
          />
        )}
        <Text style={styles.smallPrint} maxFontSizeMultiplier={MAX_GROW}>
          {COINS_SMALL_PRINT}
        </Text>
      </ScrollView>
    );
  }

  return (
    <View style={styles.page}>
      <View style={[styles.header, { paddingTop: insets.top + space.sm }]}>
        <Bouncy
          accessibilityRole="button"
          accessibilityLabel="Go back"
          hitSlop={10}
          pressScale={0.85}
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          onPress={() => (step === 'confirm' ? cancelConfirm() : close())}
          style={styles.back}>
          <Ionicons name={thinIcon('chevron-back')} size={22} color={gold.text} />
        </Bouncy>
        <Text style={styles.title} accessibilityRole="header" numberOfLines={1} maxFontSizeMultiplier={MAX_GROW}>
          Send coins
        </Text>
        <View style={styles.back} />
      </View>
      {body}
    </View>
  );
}

// The big gold pill button.
function GoldButton({ title, label, onPress, disabled, busy }: {
  title: string;
  // What a screen reader says, when the title alone isn't enough.
  label?: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
}) {
  const off = !!(disabled || busy);
  return (
    <Bouncy
      accessibilityRole="button"
      accessibilityLabel={label ?? title}
      accessibilityState={{ disabled: off, busy: !!busy }}
      disabled={off}
      onPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        onPress();
      }}
      style={[styles.goldButton, disabled && styles.faded]}>
      {busy ? (
        <ActivityIndicator color={gold.onGold} />
      ) : (
        <Text style={styles.goldButtonText} maxFontSizeMultiplier={MAX_GROW}>
          {title}
        </Text>
      )}
    </Bouncy>
  );
}

// A short message in the middle of the page (no coins on this server, or the person can't be found).
function Note({ title, text, action, onAction }: { title: string; text: string; action?: string; onAction?: () => void }) {
  return (
    <View style={styles.center}>
      <Text style={styles.confirmTitle} maxFontSizeMultiplier={MAX_GROW}>
        {title}
      </Text>
      <Text style={styles.muted} maxFontSizeMultiplier={MAX_GROW}>
        {text}
      </Text>
      {action && onAction ? (
        <Bouncy accessibilityRole="button" accessibilityLabel={action} onPress={onAction} style={styles.plainButton}>
          <Text style={[styles.plainButtonText, { color: gold.gold }]} maxFontSizeMultiplier={MAX_GROW}>
            {action}
          </Text>
        </Bouncy>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: gold.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
    gap: space.sm,
  },
  back: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, textAlign: 'center', fontSize: 18, fontWeight: '700', color: gold.text },
  scroll: { flexGrow: 1, paddingHorizontal: space.lg, paddingTop: space.sm, gap: space.md },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: space.md },

  who: { alignItems: 'center', gap: space.sm },
  whoName: { fontSize: 20, fontWeight: '800', color: gold.gold, maxWidth: '100%' },
  balanceChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: space.md,
    paddingVertical: 6,
    borderRadius: radius.pill,
    backgroundColor: gold.card,
    borderWidth: 1,
    borderColor: gold.border,
  },
  balanceText: { fontSize: 14, fontWeight: '700', color: gold.text },

  amountRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, marginTop: space.sm },
  amount: { fontSize: 52, fontWeight: '800', color: gold.text, letterSpacing: -1, flexShrink: 1 },
  amountEmpty: { color: gold.textMuted },
  hint: { textAlign: 'center', fontSize: 14, fontWeight: '600', color: gold.goldLight, minHeight: 18 },
  hidden: { opacity: 0 },

  picks: { flexDirection: 'row', gap: 6 },
  pick: {
    flex: 1,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.pill,
    backgroundColor: gold.card,
    borderWidth: 1,
    borderColor: gold.border,
  },
  pickOn: { backgroundColor: gold.cardGold, borderColor: gold.gold },
  pickText: { fontSize: 15, fontWeight: '700', color: gold.text },
  pickTextOn: { color: gold.gold },

  pad: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 6, justifyContent: 'space-between' },
  key: { width: '32%', height: 50, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md, backgroundColor: gold.card },
  keySpace: { width: '32%', height: 50 },
  keyText: { fontSize: 24, fontWeight: '600', color: gold.text },

  goldButton: {
    minHeight: 56,
    borderRadius: radius.pill,
    backgroundColor: gold.gold,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.xl,
    marginTop: space.xs,
  },
  goldButtonText: { fontSize: 18, fontWeight: '800', color: gold.onGold },
  faded: { opacity: 0.45 },
  plainButton: { minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.xl },
  plainButtonText: { fontSize: 16, fontWeight: '700', color: gold.text },
  smallPrint: { textAlign: 'center', fontSize: 12, lineHeight: 16, color: gold.textMuted },

  card: {
    alignItems: 'center',
    gap: space.md,
    padding: space.xl,
    borderRadius: radius.lg,
    backgroundColor: gold.card,
    borderWidth: 1,
    borderColor: gold.border,
    marginTop: space.lg,
  },
  confirmTitle: { fontSize: 22, fontWeight: '800', color: gold.text, textAlign: 'center' },
  confirmText: { fontSize: 15, lineHeight: 21, color: gold.text, textAlign: 'center' },
  muted: { fontSize: 14, color: gold.textMuted, textAlign: 'center' },
  problem: { fontSize: 15, fontWeight: '600', color: gold.goldLight, textAlign: 'center' },
  sentTitle: { fontSize: 32, fontWeight: '800', color: gold.gold },
});
