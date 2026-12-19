import { StyleSheet, Text, View } from 'react-native';

import { PillButton } from '@/components/ui/PillButton';
import { SectionLabel } from '@/components/ui/SectionLabel';
import { joinedLine, usePlans } from '@/lib/plans';
import { pickedNames, pullUpPeople, usePullUps } from '@/lib/pullUp';
import { useTodaysPlans, type PlanItem } from '@/lib/todaysPlans';
import type { Plan, Profile, PullUp } from '@/lib/types';
import { colors, font, space } from '@/theme';
import { PlanCard } from './PlanCard';

// How much the words may grow with the phone's big-text setting.
const BIG_TEXT_LIMIT = 1.4;

// Who is in on one of YOUR plans, in words ("Sam and Alex are in"), or null when nobody is yet (the card already
// says "Nobody's in yet").
export function whoIsInWords(item: PlanItem, plans: readonly Plan[], pullUps: readonly PullUp[], me: string): string | null {
  if (!item.isMine || item.going <= 0) return null;
  if (item.kind === 'plan') {
    const plan = plans.find((one) => one.id === item.id);
    return plan ? joinedLine(plan, me) : null;
  }
  const pullUp = pullUps.find((one) => one.id === item.id);
  if (!pullUp) return null;
  const people = pullUpPeople(pullUp, me);
  const names = people.going.map((invitee) => invitee.person.display_name || invitee.person.username);
  if (names.length === 0) return null;
  const total = names.length + people.hiddenGoing;
  if (total === 1) return `${names[0]} is in`;
  // "Sam and Alex are in", or "Sam and 3 more are in" when some of them aren't your friends (no names then).
  return people.hiddenGoing > 0 ? `${names[0]} and ${total - 1} more are in` : `${pickedNames(names)} are in`;
}

// 📅 "Today's plans" on the Plans tab: your plans first, then your friends' plans and the plans you're invited to,
// soonest first (lib/todaysPlans.ts merges both kinds). "+ Make a plan" opens the sheet (hidden when this server
// can't make either kind). A friendly line when there are none.
// It has its own small part of the screen because the cards count down with the clock ('use no memo').
export function TodaysPlans({ me, myProfile, visible, onMake, onBlocked }: {
  me: string;
  myProfile: Profile | null;
  visible: boolean;
  onMake: () => void;
  onBlocked: () => void;
}) {
  'use no memo';
  const today = useTodaysPlans(me, visible);
  // The full plans, for "who is in" on your own (already loaded by useTodaysPlans – nothing more is asked).
  const plans = usePlans(me, false);
  const pullUps = usePullUps(me, false);
  const canMake = today.canMakeForAll || today.canMakeForPicked;

  // A server without plans at all: nothing to show here.
  if (today.checked && !today.available) return null;

  return (
    <View style={styles.wrap}>
      <SectionLabel title="Today's plans" />
      {canMake ? (
        <PillButton
          title="+ Make a plan"
          onPress={onMake}
          accessibilityLabel="Make a plan"
        />
      ) : null}
      {today.items.length === 0 ? (
        today.checked ? (
          <View style={styles.empty}>
            <Text style={styles.emptyEmoji} accessibilityElementsHidden importantForAccessibility="no">
              🗓️
            </Text>
            <Text style={styles.emptyText} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
              {canMake ? 'No plans yet today. Make one and see who\u2019s in!' : 'No plans yet today.'}
            </Text>
          </View>
        ) : null
      ) : (
        today.items.map((item) => (
          <PlanCard
            key={item.key}
            item={item}
            me={me}
            myProfile={myProfile}
            whoIsIn={whoIsInWords(item, plans.list, pullUps.list, me)}
            onBlocked={onBlocked}
          />
        ))
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: space.sm,
  },
  empty: {
    alignItems: 'center',
    gap: space.xs,
    paddingVertical: space.lg,
  },
  emptyEmoji: {
    fontSize: 32,
  },
  emptyText: {
    ...font.body,
    color: colors.textMuted,
    textAlign: 'center',
  },
});
