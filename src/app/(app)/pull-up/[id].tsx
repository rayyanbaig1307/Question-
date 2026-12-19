import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { useOverlays } from '@/components/Overlays';
import { PullUpAnswerButtons, usePullUpAnswer } from '@/components/PullUp';
import { RoundIconButton, ScreenHeader } from '@/components/ScreenHeader';
import { useMe } from '@/lib/auth';
import { friendlyError } from '@/lib/errors';
import {
  cancelPullUp,
  listenForPullUps,
  myAnswer,
  placeLine,
  planError,
  pullUpPeople,
  refreshPullUps,
  reportPullUp,
  timeLine,
  usePullUps,
} from '@/lib/pullUp';
import { timeAgo } from '@/lib/time';
import type { Profile, PullUp, PullUpInvitee } from '@/lib/types';
import { useSafetyActions } from '@/lib/useSafetyActions';
import { colors, font, radius, space } from '@/theme';

const personName = (person: Profile | null | undefined) => person?.display_name || person?.username || 'A friend';

// One plan for picked friends 📋 (saved as a pull up – the address is still /pull-up/<id>, which notifications
// open): the note, the place (only when it has one) and the time, the answer buttons (if you're invited), and who's
// in. It is opened from the Plans tab too, so every word people see here says "plan", never "pull up".
// The sender sees everyone's answers. An invited friend sees the names of the other invited people only if they're
// friends with them too – for everyone else just how many (the server decides who is sent).
// It says when it starts ("in 2h"), which changes with the clock, so it has 'use no memo' (the React Compiler would
// otherwise keep its first drawing – tests/unit/compiler-hooks.test.mjs).
export default function PullUpScreen() {
  'use no memo';
  const { id } = useLocalSearchParams<{ id: string }>();
  const { userId } = useMe();
  const { showOptions, showToast } = useOverlays();
  const { report, confirmBlock } = useSafetyActions();
  const pull = usePullUps(userId);
  const found = pull.list.find((item) => item.id === id) ?? null;
  // Calling it off takes it out of the list straight away. While that's on its way (and after, while the screen goes
  // back) the last copy stays on screen, so it doesn't flash "This plan is over".
  const goingAway = pull.callingOff.find((item) => item.id === id) ?? null;
  const [calledOff, setCalledOff] = useState<PullUp | null>(null);
  if (goingAway && calledOff?.id !== goingAway.id) setCalledOff(goingAway);
  if (found && calledOff) setCalledOff(null);
  const pullUp = found ?? goingAway ?? calledOff;
  const leaving = !found && pullUp !== null;
  const { busy, answer } = usePullUpAnswer(found);
  const [refreshing, setRefreshing] = useState(false);
  // Not in the copy we have (just sent, opened from a notification, or gone): asked for once. 'done': the server
  // answered (so it's over if it still isn't there); 'failed': no answer (no signal).
  const [lookup, setLookup] = useState<'none' | 'done' | 'failed'>('none');
  const asking = useRef(false);

  // Live while it's open (answers come in by themselves).
  useFocusEffect(useCallback(() => listenForPullUps(userId), [userId]));

  useEffect(() => {
    if (pullUp || asking.current || lookup !== 'none' || !userId || !id) return;
    asking.current = true;
    void refreshPullUps(userId, true).then((answered) => {
      asking.current = false;
      setLookup(answered ? 'done' : 'failed');
    });
  }, [pullUp, lookup, userId, id]);

  async function refresh() {
    setRefreshing(true);
    await refreshPullUps(userId, true);
    setRefreshing(false);
  }

  if (pull.checked && !pull.available) {
    return (
      <View style={styles.fill}>
        <ScreenHeader title="Plan 📋" />
        <EmptyState emoji="📋" title="Plans aren't here yet" message="Check back soon!" />
      </View>
    );
  }

  if (!pullUp) {
    return (
      <View style={styles.fill}>
        <ScreenHeader title="Plan 📋" />
        {lookup === 'done' ? (
          <EmptyState emoji="⌛" title="This plan is over" message="It ended or was called off." />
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

  const current = pullUp;
  const mine = current.sender_id === userId;
  const sender = current.sender;
  const name = personName(sender);
  const people = pullUpPeople(current, userId);
  const waitingTotal = Math.max(0, current.invited_count - current.going_count - current.cant_count);
  // "📍 Park", or nothing at all when the plan has no place.
  const where = placeLine(current.place);

  function callOff() {
    Alert.alert('Call off this plan?', "Everyone you invited stops seeing it. Friends who said they're in get a notification.", [
      { text: 'Keep it', style: 'cancel' },
      {
        text: 'Call it off',
        style: 'destructive',
        onPress: async () => {
          try {
            await cancelPullUp(userId, current.id);
            showToast('❌ Plan called off');
            if (router.canGoBack()) router.back();
            else router.dismissTo('/');
          } catch (error) {
            // The server's own words can say "pull up": said as "plan" here.
            Alert.alert('Could not call it off', friendlyError(planError(error)));
          }
        },
      },
    ]);
  }

  function openMenu() {
    if (leaving) return;
    if (mine) {
      showOptions({ title: 'Your plan', options: [{ label: '❌ Call it off', destructive: true, onPress: callOff }] });
      return;
    }
    if (!sender) return;
    showOptions({
      title: `@${sender.username}`,
      options: [
        { label: 'See profile', onPress: () => router.push(`/profile/${sender.id}`) },
        {
          label: 'Report',
          // The report keeps a copy of the note, place and time (src/lib/pullUp.ts).
          onPress: () =>
            report({
              user: sender,
              contentType: 'user',
              contentId: sender.id,
              onBlocked: () => router.back(),
              send: (reason) =>
                reportPullUp(userId, current, reason).catch((error) => {
                  throw planError(error);
                }),
            }),
        },
        { label: 'Block', destructive: true, onPress: () => confirmBlock(sender) },
      ],
    });
  }

  return (
    <View style={styles.fill}>
      <ScreenHeader title="Plan 📋" right={<RoundIconButton icon="ellipsis-horizontal" label="More" onPress={openMenu} />} />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} />}>
        <View style={styles.card}>
          <View style={styles.top}>
            <Avatar path={sender?.avatar_path} name={name} size={56} />
            <Text style={styles.from} numberOfLines={2}>
              {mine ? 'Your plan' : `${name} invited you`}
            </Text>
          </View>
          <Text style={styles.note}>{current.note}</Text>
          {/* The place, only when there is one (never a lone 📍). */}
          {where ? <Text style={styles.detail}>{where}</Text> : null}
          <Text style={styles.detail}>🕘 {timeLine(current.starts_at)}</Text>
          {mine || leaving ? null : <PullUpAnswerButtons current={myAnswer(current, userId)} busy={busy} onAnswer={answer} />}
        </View>

        {current.invited_count === 0 ? <Text style={styles.footnote}>Nobody is invited to this one any more.</Text> : null}
        <Section title="In" total={current.going_count} people={people.going} hidden={people.hiddenGoing} me={userId} showTimes={mine} />
        <Section title="Can't" total={current.cant_count} people={people.cant} hidden={people.hiddenCant} me={userId} showTimes={mine} />
        <Section title="Haven't answered" total={waitingTotal} people={people.waiting} hidden={people.hiddenWaiting} me={userId} showTimes={false} />
        {/* Only when some names are hidden (it explains the "+ 2 more" rows). */}
        {mine || people.hiddenGoing + people.hiddenCant + people.hiddenWaiting === 0 ? null : (
          <Text style={styles.footnote}>You only see the names of people who are your friends.</Text>
        )}
      </ScrollView>
    </View>
  );
}

// "In (3)": the people you can see by name, then "+ 2 more" for the ones you can't.
function Section({ title, total, people, hidden, me, showTimes }: {
  title: string;
  total: number;
  people: (PullUpInvitee & { person: Profile })[];
  hidden: number;
  me: string;
  showTimes: boolean;
}) {
  if (total === 0 && people.length === 0) return null;
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{`${title} (${Math.max(total, people.length)})`}</Text>
      {people.map((invitee) => {
        const isMe = invitee.user_id === me;
        const name = isMe ? 'You' : personName(invitee.person);
        // "20m ago" (a bare "20m" here could read like "in 20 minutes").
        const ago = invitee.answered_at ? timeAgo(invitee.answered_at) : null;
        return (
          <Pressable
            key={invitee.id}
            style={styles.person}
            disabled={isMe}
            onPress={() => router.push(`/profile/${invitee.user_id}`)}
            accessibilityRole="button"
            accessibilityLabel={name}>
            <Avatar path={invitee.person.avatar_path} name={name} size={36} />
            <Text style={styles.personName} numberOfLines={1}>
              {name}
            </Text>
            {showTimes && ago ? <Text style={styles.personTime}>{ago === 'now' ? 'just now' : `${ago} ago`}</Text> : null}
          </Pressable>
        );
      })}
      {hidden > 0 ? (
        <View style={styles.person} accessible accessibilityLabel={`${hidden} more ${hidden === 1 ? 'person' : 'people'}`}>
          <View style={styles.more}>
            <Text style={styles.moreText}>👤</Text>
          </View>
          <Text style={styles.personName}>{`+ ${hidden} more`}</Text>
        </View>
      ) : null}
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
  personTime: {
    ...font.small,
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
  footnote: {
    ...font.small,
    textAlign: 'center',
  },
});
