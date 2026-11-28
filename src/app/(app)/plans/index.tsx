import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { PlanCard } from '@/components/Plans';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useMe } from '@/lib/auth';
import { inviteFriends } from '@/lib/invite';
import { listenForPlans, markPlansSeen, PLANS_OPEN_MAX, refreshPlans, usePlans } from '@/lib/plans';
import { colors, font, radius, space } from '@/theme';

// The Plans board 📋: your plans and your friends' plans that aren't over yet (ones with a time first, the soonest
// first), and a card at the top to post a new one. Friends tap "I'm in" right on the board.
// It says when each plan starts ("in 25m") and drops plans that are over, which changes with the clock, so it has
// 'use no memo' (the React Compiler would otherwise keep its first drawing – tests/unit/compiler-hooks.test.mjs).
export default function PlansScreen() {
  'use no memo';
  const { userId, profile } = useMe();
  const plans = usePlans(userId);
  const [refreshing, setRefreshing] = useState(false);
  // The server hasn't answered yet for this account: asked once. 'failed': no answer (no signal).
  const [lookup, setLookup] = useState<'none' | 'done' | 'failed'>('none');
  const asking = useRef(false);

  // Live while it's open. Friends' plans you can see now are no longer "new" (the dot on Home's 📋), both when you
  // open the board and when you leave it (so plans that came in while you were here count as seen too).
  useFocusEffect(
    useCallback(() => {
      const stop = listenForPlans(userId);
      markPlansSeen(userId);
      return () => {
        stop();
        markPlansSeen(userId);
      };
    }, [userId]),
  );

  useEffect(() => {
    if (plans.checked || asking.current || lookup !== 'none' || !userId) return;
    asking.current = true;
    void refreshPlans(userId).then((answered) => {
      asking.current = false;
      setLookup(answered ? 'done' : 'failed');
    });
  }, [plans.checked, lookup, userId]);

  async function refresh() {
    setRefreshing(true);
    await refreshPlans(userId, true);
    setRefreshing(false);
  }

  if (plans.checked && !plans.available) {
    return (
      <View style={styles.fill}>
        <ScreenHeader title="Plans board 📋" />
        <EmptyState emoji="📋" title="Plans aren't here yet" message="Check back soon!" />
      </View>
    );
  }

  if (!plans.checked) {
    return (
      <View style={styles.fill}>
        <ScreenHeader title="Plans board 📋" />
        {lookup === 'failed' ? (
          <EmptyState emoji="📶" title="Couldn't load plans" message="Check your connection and try again.">
            <Button title="Try again" icon="refresh" onPress={() => setLookup('none')} />
          </EmptyState>
        ) : (
          <ActivityIndicator style={styles.loading} color={colors.accent} />
        )}
      </View>
    );
  }

  const full = plans.mine.length >= PLANS_OPEN_MAX;
  const empty = plans.mine.length === 0 && plans.friends.length === 0;

  function post() {
    if (full) {
      Alert.alert(`You have ${PLANS_OPEN_MAX} plans up`, 'Delete one first, or wait until one is over.');
      return;
    }
    router.push('/plans/new');
  }

  return (
    <View style={styles.fill}>
      <ScreenHeader title="Plans board 📋" />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} />}>
        <Pressable
          style={styles.prompt}
          onPress={post}
          accessibilityRole="button"
          accessibilityLabel={full ? `You have ${PLANS_OPEN_MAX} plans up. Open one to delete it.` : "What's the plan? Post a plan."}>
          <Text style={styles.promptEmoji}>💭</Text>
          <View style={styles.promptText}>
            <Text style={styles.promptTitle}>What&apos;s the plan?</Text>
            <Text style={styles.promptSubtitle}>
              {full
                ? `You have ${PLANS_OPEN_MAX} plans up – open one to delete it.`
                : "Gym at 6? Anyone down for food? Post it and see who's in."}
            </Text>
          </View>
          <View style={[styles.pill, full && styles.pillOff]}>
            <Text style={styles.pillText}>Post</Text>
          </View>
        </Pressable>

        {empty ? (
          // Nobody's plans at all: post one, or get more friends to see it.
          <EmptyState emoji="🦗" title="No plans right now" message="Post one, or invite friends so they see your plans!">
            <Button
              title="Invite friends"
              icon="paper-plane"
              variant="secondary"
              onPress={() => void inviteFriends(profile?.username)}
            />
          </EmptyState>
        ) : (
          <>
            {plans.mine.length > 0 ? (
              <View style={styles.section}>
                <Text style={styles.sectionTitle}>Your plans</Text>
                {plans.mine.map((plan) => (
                  <PlanCard key={plan.id} plan={plan} me={userId} />
                ))}
              </View>
            ) : null}
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>Friends&apos; plans</Text>
              {plans.friends.length > 0 ? (
                plans.friends.map((plan) => <PlanCard key={plan.id} plan={plan} me={userId} />)
              ) : (
                <Text style={styles.none}>Nothing from your friends yet – their plans show up here.</Text>
              )}
            </View>
          </>
        )}

        <Text style={styles.footnote}>
          Only your friends see plans. Each one disappears when its time has passed, or after 24 hours.
        </Text>
      </ScrollView>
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
  content: {
    padding: space.lg,
    gap: space.lg,
    paddingBottom: space.xxl,
  },
  prompt: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: space.lg,
  },
  promptEmoji: {
    fontSize: 32,
  },
  promptText: {
    flex: 1,
    gap: 2,
  },
  promptTitle: {
    ...font.heading,
  },
  promptSubtitle: {
    ...font.small,
  },
  // A small accent button, like a picked chip.
  pill: {
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.accent,
  },
  pillOff: {
    opacity: 0.5,
  },
  // The theme's own colour for words on the accent (dark on the gold and blue Peekaboo+ themes).
  pillText: {
    ...font.small,
    color: colors.onAccent,
    fontWeight: '800',
  },
  section: {
    gap: space.sm,
  },
  sectionTitle: {
    ...font.label,
    textTransform: 'uppercase',
    marginLeft: space.xs,
  },
  none: {
    ...font.small,
    marginLeft: space.xs,
  },
  footnote: {
    ...font.small,
    textAlign: 'center',
  },
});
