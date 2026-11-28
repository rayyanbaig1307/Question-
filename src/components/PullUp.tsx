import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { useOverlays } from '@/components/Overlays';
import { useMe } from '@/lib/auth';
import { friendlyError } from '@/lib/errors';
import type { FriendLocation } from '@/lib/location';
import { answerPullUp, myAnswer, timeLine, usePullUps } from '@/lib/pullUp';
import type { Profile, PullUp, PullUpAnswer } from '@/lib/types';
import { colors, font, radius, space } from '@/theme';

// Pull up 📍: invite friends to a hangout (a short note, a place and a time), and they answer "I'm coming" or
// "Can't make it". The pieces other screens use:
// - PullUpButton: on a friend's profile ("Pull up"), and on the friends list and the web map ("Pull up with friends").
// - PullUpMapRow: the row in the friend map's bottom card (tap friends' bubbles to pick them, then "Pull up").
// - PullUpCard: a pull up in the Inbox, with the two answer buttons (or, on your own, who answered what).
// - usePullUpAnswer: the two answer buttons' tap, shared with the pull up's own screen.
// Everything stays hidden until the server has Pull up.
//
// The card says when it starts ("in 25m"), which changes with the clock and not with anything React can see, so it
// has 'use no memo' (otherwise the React Compiler keeps its first drawing – tests/unit/compiler-hooks.test.mjs).

const personName = (person: Profile | null | undefined, fallback = 'A friend') => person?.display_name || person?.username || fallback;

// A button that starts a pull up. With `person` (a friend's profile): "Pull up" with that friend ticked.
// Without: "Pull up with friends" (pick them on the next screen).
export function PullUpButton({ person }: { person?: Profile }) {
  const { userId } = useMe();
  const pull = usePullUps(userId);
  if (!pull.available) return null;
  if (person) {
    return (
      <Button
        title="Pull up"
        icon="location"
        onPress={() => router.push({ pathname: '/pull-up/new', params: { friends: person.id } })}
      />
    );
  }
  return <Button title="Pull up with friends" icon="location" variant="secondary" onPress={() => router.push('/pull-up/new')} />;
}

// Who's picked on the map: "Sam", "Sam and Alex", "Sam and 2 more" (short, so it fits next to the button).
export function pickedNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names[0]} and ${names.length - 1} more`;
}

// The row in the friend map's bottom card. Nobody picked yet: tap it to pick friends from your list. Friends picked
// (by tapping their bubbles): their names, and "Pull up (2)" opens the invite with them ticked. With one friend
// picked, "See profile" (its own line) opens their profile – tapping a bubble picks it instead while Pull up is here.
// Both ways the row is about the same height, so the card doesn't jump and the map doesn't zoom again.
export function PullUpMapRow({ picked, onGo, onProfile }: { picked: FriendLocation[]; onGo: () => void; onProfile: () => void }) {
  const { userId } = useMe();
  const pull = usePullUps(userId, false);
  if (!pull.available) return null;

  if (picked.length === 0) {
    return (
      <Pressable
        style={styles.row}
        onPress={() => router.push('/pull-up/new')}
        accessibilityRole="button"
        accessibilityLabel="Pull up. Invite friends to hang out.">
        <Text style={styles.emoji}>📍</Text>
        <View style={styles.text}>
          <Text style={styles.title} numberOfLines={1}>
            Pull up
          </Text>
          <Text style={styles.subtitle} numberOfLines={2}>
            Tap friends on the map to invite them, or pick from your list
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
      </Pressable>
    );
  }

  const names = picked.map((spot) => personName(spot.profile, 'Friend'));
  return (
    <View style={styles.row}>
      <Text style={styles.emoji}>📍</Text>
      <View style={styles.text}>
        <Text style={styles.title} numberOfLines={2}>
          {pickedNames(names)}
        </Text>
        {picked.length === 1 ? (
          <Pressable onPress={onProfile} hitSlop={8} accessibilityRole="link" accessibilityLabel={`See ${names[0]}'s profile`}>
            <Text style={styles.link}>See profile</Text>
          </Pressable>
        ) : null}
        <Text style={styles.subtitle} numberOfLines={2}>
          Tap again to take off
        </Text>
      </View>
      <Button small title={`Pull up (${picked.length})`} onPress={onGo} />
    </View>
  );
}

// The two answer buttons' tap (on the Inbox card and on the pull up's own screen): saves it, says so, and shows
// "Could not answer" with the reason when it didn't work. A quick double tap only answers once.
export function usePullUpAnswer(pullUp: PullUp | null) {
  const { userId } = useMe();
  const { showToast } = useOverlays();
  const [busy, setBusy] = useState<PullUpAnswer | null>(null);
  const working = useRef(false);

  async function answer(coming: boolean) {
    if (!pullUp || working.current) return;
    // Tapping the answer you already gave changes nothing.
    if (myAnswer(pullUp, userId) === (coming ? 'going' : 'cant')) return;
    working.current = true;
    setBusy(coming ? 'going' : 'cant');
    const name = personName(pullUp.sender, 'Your friend');
    try {
      await answerPullUp(userId, pullUp.id, coming);
      showToast(coming ? `✅ You're coming! ${name} will see it.` : `👍 Got it – ${name} will see you can't make it.`);
    } catch (error) {
      Alert.alert('Could not answer', friendlyError(error));
    } finally {
      working.current = false;
      setBusy(null);
    }
  }

  return { busy, answer };
}

// "I'm coming" and "Can't make it". The one you picked is filled in, with a ✓.
export function PullUpAnswerButtons({ current, busy, onAnswer }: {
  current: PullUpAnswer | null;
  busy: PullUpAnswer | null;
  onAnswer: (coming: boolean) => void;
}) {
  const going = current === 'going';
  const cant = current === 'cant';
  return (
    <View style={styles.buttons}>
      <Button
        title={going ? "✓ I'm coming" : "I'm coming"}
        icon={going ? undefined : 'checkmark-circle'}
        small
        variant={going ? 'primary' : 'secondary'}
        style={styles.button}
        loading={busy === 'going'}
        disabled={busy !== null}
        onPress={() => onAnswer(true)}
      />
      <Button
        title={cant ? "✓ Can't make it" : "Can't make it"}
        small
        variant={cant ? 'primary' : 'secondary'}
        style={styles.button}
        loading={busy === 'cant'}
        disabled={busy !== null}
        onPress={() => onAnswer(false)}
      />
    </View>
  );
}

// "3 coming · 1 can't make it · 2 haven't answered" ("1 hasn't answered"; parts that are 0 are left out), or "No
// answers yet".
export function answersSummary(pullUp: PullUp): string {
  const waiting = Math.max(0, pullUp.invited_count - pullUp.going_count - pullUp.cant_count);
  const parts: string[] = [];
  if (pullUp.going_count > 0) parts.push(`${pullUp.going_count} coming`);
  if (pullUp.cant_count > 0) parts.push(`${pullUp.cant_count} can't make it`);
  if (parts.length === 0) return pullUp.invited_count > 0 ? 'No answers yet' : 'Nobody left on this one';
  if (waiting > 0) parts.push(`${waiting} ${waiting === 1 ? "hasn't" : "haven't"} answered`);
  return parts.join(' · ');
}

// A pull up in the Inbox: who invited you (or "Your pull up"), when, the note and the place, and the answer buttons
// (or, on your own, who answered what). Tap the top part to open the pull up. The answer buttons sit outside that
// tap area, so screen readers (VoiceOver, TalkBack) can reach each of them.
export function PullUpCard({ pullUp, me }: { pullUp: PullUp; me: string }) {
  'use no memo';
  const { busy, answer } = usePullUpAnswer(pullUp);
  const mine = pullUp.sender_id === me;
  const name = personName(pullUp.sender);
  const current = myAnswer(pullUp, me);

  const when = timeLine(pullUp.starts_at);
  return (
    <View style={styles.card}>
      <Pressable
        style={styles.cardOpen}
        onPress={() => router.push(`/pull-up/${pullUp.id}`)}
        accessibilityRole="button"
        accessibilityLabel={`${mine ? 'Your pull up' : `${name} invited you to pull up`}: ${pullUp.note}, ${pullUp.place}, ${when}`}>
        <View style={styles.cardTop}>
          <Avatar path={pullUp.sender?.avatar_path} name={name} size={44} />
          <View style={styles.text}>
            <Text style={styles.cardName} numberOfLines={1}>
              {mine ? 'Your pull up' : `${name} invited you`}
            </Text>
            <Text style={styles.subtitle} numberOfLines={1}>
              {when}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
        </View>
        <Text style={styles.note}>{pullUp.note}</Text>
        <Text style={styles.place} numberOfLines={2}>
          📍 {pullUp.place}
        </Text>
        {mine ? <Text style={styles.summary}>{answersSummary(pullUp)}</Text> : null}
      </Pressable>
      {mine ? null : (
        <>
          <PullUpAnswerButtons current={current} busy={busy} onAnswer={answer} />
          {pullUp.going_count > 0 ? <Text style={styles.summary}>{`${pullUp.going_count} coming`}</Text> : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // The same card as Down now's row in the map card (and a person in a list).
  // The same height whether or not friends are picked (about two lines of words).
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.card,
    padding: space.md,
    borderRadius: radius.md,
    minHeight: 80,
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
  link: {
    ...font.small,
    color: colors.accent,
    fontWeight: '800',
  },
  // Like a hit up in the Inbox.
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: space.md,
    gap: space.sm,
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
    fontSize: 17,
    fontWeight: '800',
  },
  note: {
    ...font.body,
    fontWeight: '800',
  },
  place: {
    ...font.body,
    color: colors.textMuted,
  },
  summary: {
    ...font.small,
    fontWeight: '700',
  },
  buttons: {
    flexDirection: 'row',
    gap: space.sm,
  },
  button: {
    flex: 1,
  },
});
