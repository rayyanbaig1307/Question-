import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, FlatList, Linking, Pressable, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { HiddenPersonRow } from '@/components/HiddenPersonRow';
import { useOverlays } from '@/components/Overlays';
import { PersonRow } from '@/components/PersonRow';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useMe } from '@/lib/auth';
import {
  COINS_SMALL_PRINT,
  coinErrorText,
  coinErrorWord,
  coinsWord,
  fetchWhoViewedDays,
  gold,
  needsMoreCoins,
  refreshCoins,
  unlockProfileViews,
  useCoins,
  useCoinsHere,
} from '@/lib/coins';
import { fetchMyProfileViews, viewHintText, type ProfileViews, type ViewHint } from '@/lib/insights';
import { allowNotifications } from '@/lib/notificationAsk';
import { notificationAccess } from '@/lib/notifications';
import { refreshServerPlus, useServerPlus, useStorePlus } from '@/lib/plus';
import { markProfileScreenshotsSeen, refreshProfileScreenshots, useNewProfileScreenshots } from '@/lib/profileShots';
import { timeAgo } from '@/lib/time';
import { colors, font, radius, space } from '@/theme';

// 👀 Who viewed your profile in the last 30 days. Everyone sees how many; Peekaboo+ shows who.
// Without Peekaboo+ each viewer gives one small clue ("L•••• viewed you") – never who it is.
// The server decides who sees the names. Right after buying, the App Store knows a few seconds before the
// server does: then this screen says "Unlocking your Peekaboo+…" instead of asking you to buy it again.
//
// 🪙 Gold coins: without Peekaboo+ you can also pay coins ("🔒 See who · 50 coins") to see the names for a few
// days. The price comes from the server; there is always an "Are you sure?" step before any coins are taken.
// The coin card is hidden when this server has no coins, and Peekaboo+ members never see it.
//
// On top (the owner, 16 Dec 2026): "📸 N profile screenshots ›" (tap to see who took them, with Peekaboo+) with
// "N new" for the ones since you last looked, and – only while this phone isn't signed up for notifications – a
// row to turn them on, so you hear about the next screenshot.
export default function ProfileViewsScreen() {
  const { userId } = useMe();
  const { showToast } = useOverlays();
  // undefined = loading, null = couldn't load.
  const [views, setViews] = useState<ProfileViews | null | undefined>(undefined);
  const [refreshing, setRefreshing] = useState(false);
  const [focused, setFocused] = useState(false);
  // 📸 Screenshots of your profile: how many, and how many are new (lib/profileShots.ts).
  const shots = useNewProfileScreenshots(userId, focused);
  // 🔔 'ask' = the phone can still be asked, 'settings' = only the phone's Settings can turn them on,
  // null = notifications are on (or this app build has none): no row.
  const [bell, setBell] = useState<'ask' | 'settings' | null>(null);
  const [turningOn, setTurningOn] = useState(false);
  const storePlus = useStorePlus();
  const serverPlus = useServerPlus();
  // 🪙 The coin card: 'button' = the gold button, 'loading' = just tapped (reading the newest price),
  // 'confirm' = "Are you sure?", 'paying' = the server is asked, 'more' = not enough coins.
  const coinsHere = useCoinsHere();
  const balance = useCoins();
  const [coinStep, setCoinStep] = useState<CoinStep>('button');
  const [coinDays, setCoinDays] = useState(7);
  const [coinError, setCoinError] = useState<string | null>(null);
  // True while a coin request runs, so a double tap can never start two.
  const coinBusy = useRef(false);
  // False once this screen is closed, so an answer that comes late changes nothing.
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  // Loads the views when the screen opens, and again when your Plus changes (so the names show up as soon as
  // the server knows). While Plus is still unlocking, it also asks the server again.
  useFocusEffect(
    useCallback(() => {
      let current = true;
      if (storePlus && !serverPlus) refreshServerPlus();
      // Back from the coin store: "You don't have enough coins" may not be true any more, so show the gold
      // button again (with "You have N coins" under it).
      setCoinStep((step) => (step === 'more' ? 'button' : step));
      fetchMyProfileViews().then((loaded) => {
        if (current) setViews(loaded);
      });
      return () => {
        current = false;
      };
    }, [storePlus, serverPlus]),
  );

  // While the screen is open: the screenshots row is kept fresh and the bell row follows the phone (also when you
  // come back from the phone's Settings). Leaving counts the screenshots as seen.
  useFocusEffect(
    useCallback(() => {
      let current = true;
      setFocused(true);
      const check = () => {
        notificationAccess()
          .then((access) => {
            if (current) setBell(access === 'ask' ? 'ask' : access === 'blocked' ? 'settings' : null);
          })
          .catch(() => {});
      };
      check();
      const state = AppState.addEventListener('change', (next) => {
        if (next === 'active') check();
      });
      return () => {
        current = false;
        state.remove();
        setFocused(false);
        markProfileScreenshotsSeen(userId);
      };
    }, [userId]),
  );

  // Pull down to refresh.
  async function refresh() {
    setRefreshing(true);
    const [loaded] = await Promise.all([fetchMyProfileViews(), refreshServerPlus(), refreshProfileScreenshots(userId)]);
    setViews(loaded);
    setRefreshing(false);
  }

  // 🔔 "Turn on": the phone's own popup (or its Settings when it was already answered with no).
  async function turnOnNotifications() {
    if (turningOn) return;
    if (bell === 'settings') {
      Linking.openSettings().catch(() => {});
      return;
    }
    setTurningOn(true);
    const allowed = await allowNotifications(userId).catch(() => false);
    setTurningOn(false);
    if (allowed) {
      setBell(null);
      showToast("Notifications are on 🔔 We'll let you know");
    } else {
      const access = await notificationAccess().catch(() => 'none' as const);
      setBell(access === 'ask' ? 'ask' : access === 'blocked' ? 'settings' : null);
    }
  }

  // 🪙 Tapped "See who · 50 coins": reads the newest price and how many days it lasts, then asks "Are you sure?".
  // Nothing is paid here.
  async function askToUnlock() {
    if (coinBusy.current) return;
    coinBusy.current = true;
    setCoinError(null);
    setCoinStep('loading');
    const [days, fresh] = await Promise.all([fetchWhoViewedDays(), fetchMyProfileViews()]);
    coinBusy.current = false;
    if (!open.current) return;
    setCoinDays(days);
    if (fresh) setViews(fresh);
    // Things changed meanwhile (names already showing, or it isn't sold any more): nothing to ask.
    const nothingToBuy = !!fresh && (fresh.plus || fresh.unlocked || !fresh.sharing || fresh.unlockPrice == null);
    setCoinStep(nothingToBuy ? 'button' : 'confirm');
  }

  // 🪙 Said yes: pays the coins and loads the names.
  async function payToUnlock() {
    if (coinBusy.current || !userId) return;
    coinBusy.current = true;
    setCoinError(null);
    setCoinStep('paying');
    try {
      const paid = await unlockProfileViews(userId);
      const loaded = await fetchMyProfileViews();
      if (!open.current) return;
      if (loaded) setViews(loaded);
      // Paid, but the names couldn't be loaded just now: still show "Names unlocked until…" instead of the
      // gold button, so nobody thinks they have to pay again. Pulling down loads the names.
      else if (paid.until) setViews((old) => (old && !old.plus ? { ...old, unlocked: true, unlockedUntil: paid.until, viewers: [], hints: [] } : old));
      setCoinStep('button');
      showToast(loaded ? 'Names unlocked 👀' : 'Names unlocked 👀 Pull down to refresh');
    } catch (error) {
      // Ask the server for the real balance: it was out of date ("not enough coins"), or there was no clear answer
      // (no internet…) and the coins may have left after all.
      if (needsMoreCoins(error) || !coinErrorWord(error)) void refreshCoins(userId);
      if (!open.current) return;
      if (needsMoreCoins(error)) {
        setCoinStep('more');
      } else {
        setCoinError(coinErrorText(error));
        setCoinStep('button');
        // "Show me in Profile views" was turned off meanwhile: loading again shows the "turn it on in Settings" page.
        if (coinErrorWord(error) === 'sharing_off') {
          const loaded = await fetchMyProfileViews();
          if (loaded && open.current) setViews(loaded);
        }
      }
    } finally {
      coinBusy.current = false;
    }
  }

  let body;
  if (views === undefined) {
    body = <ActivityIndicator style={styles.loading} color={colors.accent} />;
  } else if (views === null) {
    body = <EmptyState emoji="🤔" title="Couldn't load your profile views" message="Please try again in a little while." />;
  } else if (!views.sharing) {
    body = (
      <EmptyState
        emoji="🙈"
        title="Profile views are off"
        message={'You turned off "Show me in Profile views", so your visits aren\'t shown to others – and you can\'t see who viewed you either. Turn it back on in Settings → Privacy.'}>
        <Button title="Open Settings" icon="settings-sharp" variant="secondary" onPress={() => router.push('/settings')} />
      </EmptyState>
    );
  } else if (views.people === 0) {
    body = <EmptyState emoji="👀" title="No profile views yet" message="When someone opens your profile, it shows up here." />;
  } else if (views.plus || views.unlocked) {
    body = (
      <FlatList
        data={views.viewers}
        keyExtractor={(viewer) => viewer.profile.id}
        contentContainerStyle={styles.list}
        refreshing={refreshing}
        onRefresh={refresh}
        ListHeaderComponent={
          <View>
            <Summary views={views} />
            {!views.plus && views.unlockedUntil ? (
              <Text style={styles.unlockedUntil} maxFontSizeMultiplier={1.4}>
                🪙 Names unlocked until {dayText(views.unlockedUntil)}
              </Text>
            ) : null}
          </View>
        }
        renderItem={({ item }) => (
          <PersonRow
            person={item.profile}
            right={
              <View style={styles.meta}>
                <Text style={styles.when}>{timeAgo(item.lastViewedAt)}</Text>
                {item.visits > 1 ? <Text style={styles.repeat}>👀 ×{item.visits}</Text> : null}
              </View>
            }
          />
        )}
      />
    );
  } else {
    // Free: the count, with the faces hidden. (The server doesn't send names without Peekaboo+.)
    // Each viewer gives one small clue. An older server sends no clues: then the rows are blank, as before.
    // Just bought it: the faces stay hidden until the server knows, with "Unlocking…" instead of the buy button.
    const rows: (ViewHint | null)[] =
      views.hints.length > 0 ? views.hints : Array.from({ length: Math.min(views.people, 8) }, () => null);
    const more = views.hints.length > 0 ? views.people - views.hints.length : 0;
    body = (
      <FlatList
        data={rows}
        keyExtractor={(_, index) => String(index)}
        contentContainerStyle={styles.list}
        refreshing={refreshing}
        onRefresh={refresh}
        ListHeaderComponent={<Summary views={views} />}
        renderItem={({ item }) => (item ? <HintRow hint={item} /> : <HiddenPersonRow />)}
        ListFooterComponent={
          <View>
            {more > 0 ? <Text style={styles.more}>…and {more} more</Text> : null}
            {storePlus ? (
              <View style={styles.upsell}>
                <Text style={styles.upsellText}>⏳ Unlocking your Peekaboo+…</Text>
                <Text style={styles.unlockingText}>This takes a few seconds. Pull down to refresh.</Text>
              </View>
            ) : (
              <View style={styles.upsell}>
                <Text style={styles.upsellText}>{"Find out who's been checking you out 👀"}</Text>
                <Button title="Unlock with Plus to see who ⭐" onPress={() => router.push('/plus')} />
              </View>
            )}
            {coinsHere && !storePlus && views.unlockPrice != null ? (
              <CoinUnlock
                price={views.unlockPrice}
                days={coinDays}
                step={coinStep}
                error={coinError}
                balance={balance}
                onAsk={askToUnlock}
                onYes={payToUnlock}
                onCancel={() => setCoinStep('button')}
              />
            ) : null}
          </View>
        }
      />
    );
  }

  return (
    <View style={styles.fill}>
      <ScreenHeader title="👀 Profile views" />
      {shots.total > 0 ? (
        <Pressable
          style={styles.shots}
          onPress={() => router.push({ pathname: '/screenshots/[id]', params: { id: 'profile' } })}
          accessibilityRole="button"
          accessibilityLabel="See who took screenshots of your profile">
          <Text style={[styles.shotsText, styles.grow]}>
            📸 {shots.total} profile {shots.total === 1 ? 'screenshot' : 'screenshots'}
          </Text>
          {shots.fresh > 0 ? <Text style={styles.shotsNew}>{shots.fresh} new</Text> : null}
          <Text style={styles.shotsText}>›</Text>
        </Pressable>
      ) : null}
      {bell ? (
        <Pressable
          style={styles.shots}
          onPress={turnOnNotifications}
          disabled={turningOn}
          accessibilityRole="button"
          accessibilityLabel={bell === 'ask' ? 'Turn on notifications' : 'Open Settings to turn on notifications'}>
          <Text style={styles.bellText}>
            {bell === 'ask'
              ? '🔔 Get told when someone screenshots your profile'
              : '🔔 Notifications are off for Peekaboo on this phone'}
          </Text>
          <Text style={styles.bellAction}>{bell === 'ask' ? 'Turn on' : 'Open Settings'}</Text>
        </Pressable>
      ) : null}
      {body}
    </View>
  );
}

// One viewer without Peekaboo+: the face stays hidden, with one small clue and how long ago.
function HintRow({ hint }: { hint: ViewHint }) {
  const words = viewHintText(hint);
  const ago = timeAgo(hint.lastViewedAt);
  const when = ago === 'now' ? 'just now' : `${ago} ago`;
  return (
    <View style={styles.hintRow} accessible accessibilityLabel={`${words}, ${when}`}>
      <View style={styles.hintFace}>
        <Text style={styles.hintEmoji}>🙈</Text>
      </View>
      <View style={styles.hintWords}>
        <Text style={styles.hintText} numberOfLines={2}>
          {words}
        </Text>
        <Text style={styles.when}>{when}</Text>
      </View>
    </View>
  );
}

type CoinStep = 'button' | 'loading' | 'confirm' | 'paying' | 'more';

// "27 Dec" – the day the coin unlock ends. On the last day: "8:30 pm today", so it's clear it ends today.
function dayText(iso: string): string {
  const day = new Date(iso);
  if (Number.isNaN(day.getTime())) return 'soon';
  if (day.toDateString() === new Date().toDateString()) {
    return `${day.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} today`;
  }
  return day.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

// 🪙 The gold card under the Peekaboo+ offer: "🔒 See who · 50 coins", then "Are you sure?" before anything is paid.
// Always in the gold look (dark card, gold button), whatever the app's theme.
function CoinUnlock({
  price,
  days,
  step,
  error,
  balance,
  onAsk,
  onYes,
  onCancel,
}: {
  price: number;
  days: number;
  step: CoinStep;
  error: string | null;
  balance: number | null;
  onAsk: () => void;
  onYes: () => void;
  onCancel: () => void;
}) {
  const cost = price > 0 ? coinsWord(price) : 'free';
  const forDays = `${days} ${days === 1 ? 'day' : 'days'}`;
  const busy = step === 'loading' || step === 'paying';
  const small = (
    <Text style={styles.coinSmall} maxFontSizeMultiplier={1.4}>
      {balance != null ? `You have ${coinsWord(balance)}. ` : ''}
      {COINS_SMALL_PRINT}
    </Text>
  );

  if (step === 'more') {
    return (
      <View style={styles.coinCard}>
        <Text style={styles.coinTitle} maxFontSizeMultiplier={1.4}>
          {"You don't have enough coins"}
        </Text>
        <Text style={styles.coinText} maxFontSizeMultiplier={1.4}>
          Seeing who viewed you costs {cost}.
        </Text>
        <GoldButton title="Get coins" onPress={() => router.push('/coins')} />
        <GoldButton title="Not now" plain onPress={onCancel} />
        {small}
      </View>
    );
  }

  if (step === 'confirm' || step === 'paying') {
    return (
      <View style={styles.coinCard}>
        <Text style={styles.coinTitle} maxFontSizeMultiplier={1.4}>
          Are you sure?
        </Text>
        <Text style={styles.coinText} maxFontSizeMultiplier={1.4}>
          See who viewed you for {forDays}? {price > 0 ? `This costs ${cost}.` : 'This is free right now.'}
        </Text>
        <GoldButton title={price > 0 ? `Yes, spend ${cost}` : 'Yes, show me'} busy={step === 'paying'} disabled={busy} onPress={onYes} />
        <GoldButton title="Cancel" plain disabled={busy} onPress={onCancel} />
        {small}
      </View>
    );
  }

  return (
    <View style={styles.coinCard}>
      <Text style={styles.coinTitle} maxFontSizeMultiplier={1.4}>
        Or see who with coins
      </Text>
      <Text style={styles.coinText} maxFontSizeMultiplier={1.4}>
        The names of everyone who viewed you, for {forDays}.
      </Text>
      <GoldButton
        title={`🔒 See who · ${cost}`}
        label={`See who viewed you for ${cost}`}
        busy={step === 'loading'}
        disabled={busy}
        onPress={onAsk}
      />
      {error ? (
        <Text style={styles.coinError} maxFontSizeMultiplier={1.4} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
      {small}
    </View>
  );
}

// A gold pill button (or, with `plain`, just gold words) for the coin card.
function GoldButton({
  title,
  label,
  plain,
  busy,
  disabled,
  onPress,
}: {
  title: string;
  label?: string;
  plain?: boolean;
  busy?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      style={({ pressed }) => [plain ? styles.goldPlain : styles.goldPill, (pressed || disabled) && styles.goldDim]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label ?? title}
      accessibilityState={{ disabled: !!disabled, busy: !!busy }}>
      {busy ? (
        <ActivityIndicator color={gold.onGold} />
      ) : (
        <Text style={plain ? styles.goldPlainText : styles.goldPillText} maxFontSizeMultiplier={1.3}>
          {title}
        </Text>
      )}
    </Pressable>
  );
}

function Summary({ views }: { views: ProfileViews }) {
  return (
    <View style={styles.summary}>
      <Text style={styles.summaryNumber}>{views.people}</Text>
      <Text style={styles.summaryText}>
        {views.people === 1 ? 'person' : 'people'} viewed your profile in the last 30 days
        {views.visits > views.people ? ` (${views.visits} visits)` : ''}
      </Text>
      <Text style={styles.private}>🔒 Only you can see this</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  loading: {
    marginTop: space.xxl,
  },
  // The "📸 N profile screenshots ›" row above the views.
  shots: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginHorizontal: space.lg,
    marginTop: space.sm,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
  },
  shotsText: {
    ...font.body,
    fontWeight: '800',
  },
  grow: {
    flex: 1,
  },
  // "2 new", next to the arrow.
  shotsNew: {
    ...font.small,
    color: colors.accent,
    fontWeight: '800',
  },
  bellText: {
    ...font.small,
    color: colors.text,
    flex: 1,
  },
  bellAction: {
    ...font.small,
    color: colors.accent,
    fontWeight: '800',
  },
  list: {
    padding: space.lg,
    gap: space.sm,
    flexGrow: 1,
  },
  summary: {
    alignItems: 'center',
    gap: space.xs,
    marginBottom: space.md,
  },
  summaryNumber: {
    ...font.heading,
    fontSize: 40,
  },
  summaryText: {
    ...font.body,
    textAlign: 'center',
  },
  private: {
    ...font.small,
    textAlign: 'center',
  },
  meta: {
    alignItems: 'flex-end',
    gap: 2,
  },
  when: {
    ...font.small,
  },
  repeat: {
    ...font.small,
    color: colors.text,
    fontWeight: '800',
  },
  hintRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.card,
    padding: space.md,
    borderRadius: radius.md,
  },
  hintFace: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hintEmoji: {
    fontSize: 22,
  },
  hintWords: {
    flex: 1,
    gap: 2,
  },
  hintText: {
    ...font.body,
    fontWeight: '800',
  },
  more: {
    ...font.small,
    textAlign: 'center',
    marginTop: space.sm,
  },
  upsell: {
    gap: space.md,
    marginTop: space.lg,
    alignItems: 'stretch',
  },
  upsellText: {
    ...font.body,
    fontWeight: '800',
    textAlign: 'center',
  },
  unlockingText: {
    ...font.small,
    textAlign: 'center',
  },
  // 🪙 "Names unlocked until 27 Dec": a small dark pill with gold words, above the list.
  unlockedUntil: {
    alignSelf: 'center',
    marginBottom: space.md,
    paddingVertical: space.xs,
    paddingHorizontal: space.md,
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: gold.bg,
    color: gold.gold,
    fontSize: 13,
    fontWeight: '800',
  },
  // 🪙 The gold card (the same in every theme).
  coinCard: {
    marginTop: space.lg,
    padding: space.lg,
    gap: space.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: gold.border,
    backgroundColor: gold.card,
  },
  coinTitle: {
    color: gold.text,
    fontSize: 17,
    fontWeight: '800',
  },
  coinText: {
    color: gold.textMuted,
    fontSize: 15,
    lineHeight: 20,
  },
  coinSmall: {
    color: gold.textMuted,
    fontSize: 12,
    lineHeight: 16,
  },
  coinError: {
    color: gold.goldLight,
    fontSize: 14,
    fontWeight: '700',
  },
  goldPill: {
    minHeight: 48,
    paddingVertical: space.md,
    paddingHorizontal: space.lg,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: gold.gold,
  },
  goldPillText: {
    color: gold.onGold,
    fontSize: 16,
    fontWeight: '800',
    textAlign: 'center',
  },
  goldPlain: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  goldPlainText: {
    color: gold.gold,
    fontSize: 15,
    fontWeight: '800',
  },
  goldDim: {
    opacity: 0.6,
  },
});
