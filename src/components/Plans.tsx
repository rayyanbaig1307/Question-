import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { useOverlays } from '@/components/Overlays';
import { useMe } from '@/lib/auth';
import { friendlyError } from '@/lib/errors';
import { PLANS_TAB_SHOWN } from '@/lib/homeTabs';
import { isIn, joinedLine, joinPlan, placeLine, planPeople, planTimeLine, refreshPlans, usePlans } from '@/lib/plans';
import { useStartupDone } from '@/lib/startup';
import type { Plan, Profile } from '@/lib/types';
import { colors, font, radius, space } from '@/theme';

// Plans 📋: make a quick plan ("gym at 6", "anyone down for food?"), and friends tap "I'm in". Since 18 Dec 2026 the
// plans live on the Plans tab (the second tab of the home screen); the old Plans board screen sends people there.
// The pieces other screens use:
// - PlansHomeButton: the 📋 at the top of Home (a dot when friends posted plans you haven't seen yet). It opens the
//   Plans tab.
// - PlansRow: the "Plans" row on the web map. It opens the Plans tab too.
// - PlanCard: a plan as a card, with the "I'm in" button.
// - PlanJoinButton and usePlanJoin: the "I'm in" button and its tap, shared with the plan's own screen.
// Everything stays hidden until the server has Plans.
//
// The Home button, the row and the card change with the clock ("in 25m", plans that are over drop off) and not with
// anything React can see, so they have 'use no memo' (otherwise the React Compiler keeps their first drawing –
// tests/unit/compiler-hooks.test.mjs).

// While Home is on screen and the server hasn't answered yet (no signal when the app opened), ask again this often…
const RETRY_MS = 30_000;
// … and once it has, load again this often while Home stays on screen, so the dot shows a friend's new plan that came
// without a notification (after their first 3 of the day, or with "New plans" off).
const HOME_REFRESH_MS = 60_000;

const personName = (person: Profile | null | undefined, fallback = 'A friend') => person?.display_name || person?.username || fallback;

// Opens the Plans tab from a screen that sits on top of the home screen (or from a link): back to the home screen,
// on its Plans page. While the Plans tab is switched off (PLANS_TAB_SHOWN in lib/homeTabs.ts) it opens the Plans
// screen (/plans) instead:
// - from the home screen itself (`fromHome` – Home's 📋, the map on the Pull up tab): on top of it;
// - from any other screen: back to the Plans screen if it is already open underneath (the map or a plan opened from
//   it), otherwise in that screen's place – so going plans → map → 📋 → map … never piles up screens.
export function openPlansTab({ fromHome = false }: { fromHome?: boolean } = {}) {
  if (!PLANS_TAB_SHOWN) {
    if (fromHome) router.push('/plans');
    else router.dismissTo('/plans');
    return;
  }
  router.dismissTo({ pathname: '/', params: { page: 'plans' } });
}

// The clipboard at the top of Home: opens the Plans tab (`onOpen`, from the home screen – without it, the same
// through the address). A ring and a dot when friends posted plans since you last
// looked (that you're not in). It loads once the app has finished opening (so it never slows the start), then again
// each time Home comes back on screen, each time you come back to the app (at most every 30 seconds), when a Plans
// notification arrives, and every minute while Home stays on screen. `visible`: Home is the page on screen.
export function PlansHomeButton({ visible = true, onOpen = openPlansTab }: { visible?: boolean; onOpen?: () => void }) {
  'use no memo';
  const ready = useStartupDone();
  const { userId } = useMe();
  const looking = ready && visible && !!userId;
  const plans = usePlans(userId, looking);

  // While Home is on screen: no answer at all yet, try again every 30 seconds (the button appears once it answers);
  // once the server has Plans, load again every minute (only while Home is on screen, never on other pages). Nothing
  // more while the server doesn't have Plans.
  const every = !plans.checked ? RETRY_MS : plans.available ? HOME_REFRESH_MS : 0;
  useEffect(() => {
    if (!looking || !every) return;
    const timer = setInterval(() => void refreshPlans(userId), every);
    return () => clearInterval(timer);
  }, [looking, every, userId]);

  if (!plans.available) return null;
  const fresh = plans.fresh;
  return (
    <Pressable
      onPress={() => {
        Haptics.selectionAsync();
        onOpen();
      }}
      style={[styles.homeButton, fresh > 0 && styles.homeButtonNew]}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={fresh > 0 ? `Plans, ${fresh} new from friends` : 'Plans'}>
      {/* Doesn't grow with the phone's text size, so it always fits in the round button. */}
      <Text style={styles.homeEmoji} allowFontScaling={false}>
        📋
      </Text>
      {fresh > 0 ? <View style={styles.dot} /> : null}
    </Pressable>
  );
}

// The "Plans" row on the web map: how many plans friends have up, and a tap opens the Plans tab. `fromHome`: the map
// is on Home's Pull up tab (see openPlansTab).
export function PlansRow({ fromHome = false }: { fromHome?: boolean } = {}) {
  'use no memo';
  const { userId } = useMe();
  const plans = usePlans(userId);
  if (!plans.available) return null;
  const count = plans.friends.length;
  const subtitle =
    count > 0
      ? `${count} ${count === 1 ? 'plan' : 'plans'} from friends right now`
      : 'Make a plan, like “gym at 6” or “anyone down for food?”';
  return (
    <Pressable style={styles.row} onPress={() => openPlansTab({ fromHome })} accessibilityRole="button" accessibilityLabel={`Plans. ${subtitle}`}>
      <Text style={styles.emoji}>📋</Text>
      <View style={styles.text}>
        <Text style={styles.title} numberOfLines={1}>
          Plans
        </Text>
        <Text style={styles.subtitle} numberOfLines={2}>
          {subtitle}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
    </Pressable>
  );
}

// The "I'm in" button's tap (on the board and on the plan's own screen): saves it, says so, and shows "Could not join
// the plan" (or "Could not leave the plan") with the reason when it didn't work. A quick double tap only counts once.
export function usePlanJoin(plan: Plan | null) {
  const { userId, profile } = useMe();
  const { showToast } = useOverlays();
  const [busy, setBusy] = useState(false);
  const working = useRef(false);

  async function toggle() {
    if (!plan || working.current || plan.user_id === userId) return;
    working.current = true;
    setBusy(true);
    Haptics.selectionAsync();
    const joining = !isIn(plan, userId);
    const name = personName(plan.poster, 'Your friend');
    try {
      await joinPlan(userId, plan.id, joining, profile ?? null);
      showToast(joining ? `🙌 You're in! ${name} will see it.` : "👋 You're out of this plan.");
    } catch (error) {
      Alert.alert(joining ? 'Could not join the plan' : 'Could not leave the plan', friendlyError(error));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  return { busy, toggle };
}

// "🙌 I'm in", or "✓ You're in" once you are (tap it again to take it back). Nothing on your own plan.
// Like the Add / ✓ Friends button: the thing to do is filled in, and "✓ You're in" is a quiet outlined pill (it still
// looks like a button on the card). `big`: the full-width button on the plan's own screen.
export function PlanJoinButton({ plan, me, big = false }: { plan: Plan; me: string; big?: boolean }) {
  const { busy, toggle } = usePlanJoin(plan);
  if (plan.user_id === me) return null;
  const joined = isIn(plan, me);
  return (
    <Button
      small={!big}
      title={joined ? "✓ You're in" : "🙌 I'm in"}
      variant={joined ? 'secondary' : 'primary'}
      style={[joined && styles.joinedButton, big && styles.bigButton]}
      loading={busy}
      disabled={busy}
      onPress={toggle}
    />
  );
}

// A plan as a card: who made it (or "Your plan"), when, the plan itself, the place (only when it has one), who's in,
// and the "I'm in" button.
// Tap the top part to open the plan. The button sits outside that tap area, so screen readers (VoiceOver, TalkBack)
// can reach it.
export function PlanCard({ plan, me }: { plan: Plan; me: string }) {
  'use no memo';
  const mine = plan.user_id === me;
  const name = personName(plan.poster);
  const owner = mine ? 'Your plan' : name;
  const when = planTimeLine(plan);
  const where = placeLine(plan.place);
  const joined = joinedLine(plan, me);
  const faces = planPeople(plan, me).named.slice(0, 3);

  return (
    <View style={[styles.card, mine && styles.cardMine]}>
      <Pressable
        style={styles.cardOpen}
        onPress={() => router.push(`/plans/${plan.id}`)}
        accessibilityRole="button"
        accessibilityLabel={`${owner}: ${plan.note}, ${where ? `${where}, ` : ''}${when}, ${joined}`}>
        <View style={styles.cardTop}>
          <Avatar path={plan.poster?.avatar_path} name={name} size={44} />
          <View style={styles.text}>
            <Text style={styles.cardName} numberOfLines={1}>
              {owner}
            </Text>
            {/* Two lines, so the countdown ("in 2h") is never cut off on a small phone. */}
            <Text style={styles.subtitle} numberOfLines={2}>
              {when}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
        </View>
        <Text style={styles.note}>{plan.note}</Text>
        {/* The place, only when the plan has one (never a lone 📍). */}
        {where ? (
          <Text style={styles.place} numberOfLines={2}>
            {where}
          </Text>
        ) : null}
      </Pressable>
      <View style={styles.cardBottom}>
        {faces.length > 0 ? (
          <View style={styles.faces}>
            {faces.map((join, index) => (
              <View key={join.id} style={[styles.face, index > 0 && styles.faceOverlap]}>
                <Avatar path={join.person.avatar_path} name={join.user_id === me ? 'You' : personName(join.person)} size={24} />
              </View>
            ))}
          </View>
        ) : null}
        <Text style={styles.joined} numberOfLines={2}>
          {joined}
        </Text>
        <PlanJoinButton plan={plan} me={me} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Like the 🔔 Inbox bell and the 🙋 Down now button.
  homeButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
  },
  // Something new: a ring, and a dot like the bell's number.
  homeButtonNew: {
    borderWidth: 2,
    borderColor: colors.accent,
  },
  homeEmoji: {
    fontSize: 20,
  },
  dot: {
    position: 'absolute',
    top: -3,
    right: -3,
    width: 14,
    height: 14,
    borderRadius: 7,
    backgroundColor: colors.accent,
    borderWidth: 2,
    borderColor: colors.bg,
  },
  // The same card as Pull up's row (and a person in a list).
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.card,
    padding: space.md,
    borderRadius: radius.md,
  },
  emoji: {
    fontSize: 28,
  },
  text: {
    flex: 1,
    gap: 2,
  },
  title: {
    ...font.body,
    fontWeight: '800',
  },
  subtitle: {
    ...font.small,
  },
  // Like a pull up in the Inbox.
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: space.md,
    gap: space.sm,
  },
  // Your own plans have an accent border, so they're easy to tell apart.
  cardMine: {
    borderWidth: 2,
    borderColor: colors.accent,
  },
  cardOpen: {
    gap: space.sm,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  cardName: {
    ...font.body,
    fontWeight: '800',
  },
  note: {
    ...font.body,
    fontSize: 18,
    fontWeight: '800',
  },
  place: {
    ...font.body,
    color: colors.textMuted,
  },
  cardBottom: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 36,
  },
  faces: {
    flexDirection: 'row',
  },
  // A thin ring in the card's colour, so the little pictures stand apart where they overlap.
  face: {
    borderRadius: 14,
    borderWidth: 2,
    borderColor: colors.card,
  },
  faceOverlap: {
    marginLeft: -10,
  },
  joined: {
    ...font.small,
    fontWeight: '700',
    flex: 1,
  },
  // The same outlined pill as a poll option (and Pull up's answer buttons).
  joinedButton: {
    backgroundColor: colors.bg,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  bigButton: {
    alignSelf: 'stretch',
  },
});
