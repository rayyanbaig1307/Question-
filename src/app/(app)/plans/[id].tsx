import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { useOverlays } from '@/components/Overlays';
import { openPlansTab, PlanJoinButton } from '@/components/Plans';
import { RoundIconButton, ScreenHeader } from '@/components/ScreenHeader';
import { useMe } from '@/lib/auth';
import { friendlyError } from '@/lib/errors';
import {
  deletePlan,
  findPlan,
  listenForPlans,
  placeLine,
  planGoneLine,
  planPeople,
  planTimeLine,
  refreshPlans,
  reportPlan,
  usePlans,
} from '@/lib/plans';
import type { Plan, Profile } from '@/lib/types';
import { useSafetyActions } from '@/lib/useSafetyActions';
import { colors, font, radius, space } from '@/theme';

const personName = (person: Profile | null | undefined) => person?.display_name || person?.username || 'A friend';

// One plan 📋: what it is, where (only when it has a place), when, how long it stays up, the "I'm in" button (on a
// friend's plan), and who's in. A plan that has started says so ("Started at 7:00 PM · happening now") and stays
// until 3 hours after its start.
// The person who posted it sees everyone who is in. A friend sees the names of other people who are in only if
// they're friends with them too – for everyone else just how many (the server decides who is sent).
// It says when it starts ("in 2h"), which changes with the clock, so it has 'use no memo' (the React Compiler would
// otherwise keep its first drawing – tests/unit/compiler-hooks.test.mjs).
export default function PlanScreen() {
  'use no memo';
  const { id } = useLocalSearchParams<{ id: string }>();
  const { userId } = useMe();
  const { showOptions, showToast } = useOverlays();
  const { report, confirmBlock } = useSafetyActions();
  const plans = usePlans(userId);
  const found = plans.list.find((item) => item.id === id) ?? null;
  // Deleting takes it out of the list straight away. While that's on its way (and after, while the screen goes back)
  // the last copy stays on screen, so it doesn't flash "This plan is over".
  const goingAway = plans.deleting.find((item) => item.id === id) ?? null;
  const [deleted, setDeleted] = useState<Plan | null>(null);
  if (goingAway && deleted?.id !== goingAway.id) setDeleted(goingAway);
  if (found && deleted) setDeleted(null);
  const plan = found ?? goingAway ?? deleted;
  const leaving = !found && plan !== null;
  const [refreshing, setRefreshing] = useState(false);
  // Not in the copy we have (just posted, opened from a notification, or gone): asked for once, by its id (so a long list
  // of friends' plans can't leave it out). 'done': the server answered (so it's over if it still isn't there);
  // 'failed': no answer (no signal).
  const [lookup, setLookup] = useState<'none' | 'done' | 'failed'>('none');
  const asking = useRef(false);

  // Live while it's open (people who are in show up by themselves).
  useFocusEffect(useCallback(() => listenForPlans(userId), [userId]));

  useEffect(() => {
    if (plan || asking.current || lookup !== 'none' || !userId || !id) return;
    asking.current = true;
    void findPlan(userId, id).then((answered) => {
      asking.current = false;
      setLookup(answered ? 'done' : 'failed');
    });
  }, [plan, lookup, userId, id]);

  async function refresh() {
    setRefreshing(true);
    await refreshPlans(userId, true);
    setRefreshing(false);
  }

  if (plans.checked && !plans.available) {
    return (
      <View style={styles.fill}>
        <ScreenHeader title="Plan 📋" />
        <EmptyState emoji="📋" title="Plans aren't here yet" message="Check back soon!" />
      </View>
    );
  }

  if (!plan) {
    return (
      <View style={styles.fill}>
        <ScreenHeader title="Plan 📋" />
        {lookup === 'done' ? (
          <EmptyState emoji="⌛" title="This plan is over" message="Its time has passed, or it was deleted.">
            {/* Back to the Plans tab, where today's plans are. */}
            <Button title="See other plans" icon="arrow-forward" onPress={() => openPlansTab()} />
          </EmptyState>
        ) : lookup === 'failed' ? (
          <EmptyState emoji="📶" title="Couldn't load this plan" message="Check your connection and try again.">
            <Button title="Try again" icon="refresh" onPress={() => setLookup('none')} />
          </EmptyState>
        ) : (
          <ActivityIndicator style={styles.loading} color={colors.accent} />
        )}
      </View>
    );
  }

  const current = plan;
  const mine = current.user_id === userId;
  const poster = current.poster;
  const name = personName(poster);
  const people = planPeople(current, userId);
  const total = Math.max(current.joined_count, people.named.length);
  // "📍 Park", or nothing at all when the plan has no place.
  const where = placeLine(current.place);

  function remove() {
    Alert.alert('Delete this plan?', 'It disappears for everyone straight away.', [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await deletePlan(userId, current.id);
            showToast('🗑️ Plan deleted');
            if (router.canGoBack()) router.back();
            else router.dismissTo('/');
          } catch (error) {
            Alert.alert('Could not delete it', friendlyError(error));
          }
        },
      },
    ]);
  }

  function openMenu() {
    if (leaving) return;
    if (mine) {
      showOptions({ title: 'Your plan', options: [{ label: '🗑️ Delete plan', destructive: true, onPress: remove }] });
      return;
    }
    if (!poster) return;
    showOptions({
      title: `@${poster.username}`,
      options: [
        { label: 'See profile', onPress: () => router.push(`/profile/${poster.id}`) },
        {
          label: 'Report',
          // The report keeps a copy of the plan and its time (src/lib/plans.ts).
          onPress: () =>
            report({
              user: poster,
              contentType: 'user',
              contentId: poster.id,
              onBlocked: () => router.back(),
              send: (reason) => reportPlan(userId, current, reason),
            }),
        },
        { label: 'Block', destructive: true, onPress: () => confirmBlock(poster) },
      ],
    });
  }

  return (
    <View style={styles.fill}>
      <ScreenHeader title="Plan 📋" right={<RoundIconButton icon="ellipsis-horizontal" label="More" onPress={openMenu} />} />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} />}>
        <View style={[styles.card, mine && styles.cardMine]}>
          <View style={styles.top}>
            <Avatar path={poster?.avatar_path} name={name} size={56} />
            <Text style={styles.from} numberOfLines={2}>
              {mine ? 'Your plan' : `${name}'s plan`}
            </Text>
          </View>
          <Text style={styles.note}>{current.note}</Text>
          {where ? <Text style={styles.detail}>{where}</Text> : null}
          <Text style={styles.detail}>{planTimeLine(current)}</Text>
          <Text style={styles.detail}>{planGoneLine(current)}</Text>
          {mine || leaving ? null : (
            <View style={styles.join}>
              <PlanJoinButton big plan={current} me={userId} />
            </View>
          )}
        </View>
        {/* Your own plan: deleting it is right here too (as well as in ⋯). */}
        {mine && !leaving ? <Button title="Delete plan" icon="trash-outline" variant="plain" onPress={remove} /> : null}

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{`Who's in (${total})`}</Text>
          {people.named.map((join) => {
            const isMe = join.user_id === userId;
            const who = isMe ? 'You' : personName(join.person);
            return (
              <Pressable
                key={join.id}
                style={styles.person}
                disabled={isMe}
                onPress={() => router.push(`/profile/${join.user_id}`)}
                accessibilityRole="button"
                accessibilityLabel={who}>
                <Avatar path={join.person.avatar_path} name={who} size={36} />
                <Text style={styles.personName} numberOfLines={1}>
                  {who}
                </Text>
              </Pressable>
            );
          })}
          {people.hidden > 0 ? (
            <View
              style={styles.person}
              accessible
              accessibilityLabel={`${people.hidden} more ${people.hidden === 1 ? 'person' : 'people'}`}>
              <View style={styles.more}>
                <Text style={styles.moreText}>👤</Text>
              </View>
              <Text style={styles.personName}>{`+ ${people.hidden} more`}</Text>
            </View>
          ) : null}
          {total === 0 ? <Text style={styles.none}>{mine ? "Nobody's in yet." : "Nobody's in yet – be the first!"}</Text> : null}
        </View>
        {/* Only when some names are hidden (it explains the "+ 2 more" row right above). */}
        {mine || people.hidden === 0 ? null : (
          <Text style={styles.footnote}>You only see the names of people who are your friends.</Text>
        )}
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
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: space.lg,
    gap: space.sm,
  },
  cardMine: {
    borderWidth: 2,
    borderColor: colors.accent,
  },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    marginBottom: space.xs,
  },
  from: {
    ...font.body,
    fontSize: 17,
    fontWeight: '800',
    flex: 1,
  },
  note: {
    ...font.heading,
  },
  detail: {
    ...font.body,
    color: colors.textMuted,
  },
  join: {
    marginTop: space.xs,
  },
  section: {
    gap: space.sm,
  },
  sectionTitle: {
    ...font.label,
  },
  person: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.card,
    borderRadius: radius.md,
    padding: space.sm,
  },
  personName: {
    ...font.body,
    fontWeight: '700',
    flex: 1,
  },
  more: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.border,
  },
  moreText: {
    ...font.small,
    color: colors.text,
    fontWeight: '800',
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
