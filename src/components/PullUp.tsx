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
import { answerPullUp, myAnswer, pickedNames, placeLine, planError, timeLine, usePullUps } from '@/lib/pullUp';
import type { Profile, PullUp, PullUpAnswer } from '@/lib/types';
import { colors, font, radius, space } from '@/theme';

// Pull up 📍: invite friends to a hangout (a short note, a time and maybe a place), and they answer "I'm in" or
// "Can't". Since 18 Dec 2026 an invite is a plan for the friends you picked: it shows in "Today's plans" on the Plans
// tab, and everything a person can open from there says "plan". Only the way in keeps the name Pull up (the row on
// the friend map and its invite screen). The pieces other screens use:
// - PullUpButton: on the web map (a "Pull up" row). (A friend's profile has its own small "Pull up" button in
//   components/FriendActions.tsx.)
// - PullUpMapRow: the row in the friend map's bottom card (tap friends' bubbles to pick them, then "Pull up" – the
//   main way to invite friends).
// - PullUpCard: a pull up in the Inbox, with the two answer buttons (or, on your own, who answered what).
// - usePullUpAnswer: the two answer buttons' tap, shared with the pull up's own screen.
// Everything stays hidden until the server has Pull up.
//
// The card says when it starts ("in 25m"), which changes with the clock and not with anything React can see, so it
// has 'use no memo' (otherwise the React Compiler keeps its first drawing – tests/unit/compiler-hooks.test.mjs).

const personName = (person: Profile | null | undefined, fallback = 'A friend') => person?.display_name || person?.username || fallback;

// Starts a pull up. With `person` (a friend's profile): a "📍 Pull up" button (like "👋 Hit up") with that friend
// ticked. Without (the friends list and the web map): a "Pull up" row that says what it is, the same shape as the
// Down now and Plans board rows next to it (pick friends on the next screen).
export function PullUpButton() {
  const { userId } = useMe();
  const pull = usePullUps(userId);
  if (!pull.available) return null;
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
          Invite friends to hang out – a party, food, chilling
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
    </Pressable>
  );
}

// The row in the friend map's bottom card. Nobody picked yet: it says to tap friends on the map (or, with no friend on
// the map, to pick from a list), and tapping it opens the list. Friends picked (by tapping their bubbles): their names,
// and "Pull up (2)" opens the invite with them ticked. With one friend picked, "See profile" (its own line) opens
// their profile – tapping a bubble picks it instead while Pull up is here. Both ways the row is about the same
// height, so the card doesn't jump and the map doesn't zoom again.
export function PullUpMapRow({ picked, nobodyOnMap = false, onGo, onProfile }: {
  picked: FriendLocation[];
  nobodyOnMap?: boolean;
  onGo: () => void;
  onProfile: () => void;
}) {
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
            {nobodyOnMap ? 'Pick friends from your list' : 'Tap friends on the map, or pick from a list'}
          </Text>
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.textFaint} />
      </Pressable>
    );
  }

  // Who's picked on the map: "Sam", "Sam and Alex", "Sam and 2 more" (short, so it fits next to the button).
  const names = picked.map((spot) => personName(spot.profile, 'Friend'));
  return (
    <View style={styles.row}>
      <Text style={styles.emoji}>📍</Text>
      <View style={styles.text}>
        {/* Up to three lines: on a small phone "Jordan Lee and Priya" needs them all next to the button. */}
        <Text style={styles.title} numberOfLines={3}>
          {pickedNames(names)}
        </Text>
        {picked.length === 1 ? (
          <Pressable onPress={onProfile} hitSlop={8} accessibilityRole="link" accessibilityLabel={`See ${names[0]}'s profile`}>
            <Text style={styles.link}>See profile</Text>
          </Pressable>
        ) : null}
        {/* Up to three lines: next to the button on a small phone it needs them all ("Tap again / to leave / them out"). */}
        <Text style={styles.subtitle} numberOfLines={3}>
          Tap again to leave them out
        </Text>
      </View>
      <Button small title={`Pull up (${picked.length})`} onPress={onGo} />
    </View>
  );
}

// The two answer buttons' tap (on the Inbox card and on the pull up's own screen): saves it, says so, and shows
// "Could not answer" with the reason when it didn't work. A quick double tap only answers once.
// An invite is a plan for picked friends now (it shows in "Today's plans" too), so the words say "in" ("You're
// in!"), and a reason from the server that says "pull up" is said as "plan".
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
      showToast(coming ? `🙌 You're in! ${name} will see it.` : `👍 Got it – ${name} will see you can't.`);
    } catch (error) {
      Alert.alert('Could not answer', friendlyError(planError(error)));
    } finally {
      working.current = false;
      setBusy(null);
    }
  }

  return { busy, answer };
}

// "I'm in" and "Can't" (the same words as on the Plans tab). The one you picked is filled in, with a ✓. The others
// are outlined pills, so they look like buttons on the card (a plain card-coloured button would be just words there).
export function PullUpAnswerButtons({ current, busy, onAnswer }: {
  current: PullUpAnswer | null;
  busy: PullUpAnswer | null;
  onAnswer: (coming: boolean) => void;
}) {
  const going = current === 'going';
  const cant = current === 'cant';
  const yes = "I'm in";
  const no = "Can't";
  return (
    <View style={styles.buttons}>
      <Button
        title={going ? `✓ ${yes}` : yes}
        small
        variant={going ? 'primary' : 'secondary'}
        style={[styles.button, !going && styles.answerIdle]}
        loading={busy === 'going'}
        disabled={busy !== null}
        onPress={() => onAnswer(true)}
      />
      <Button
        title={cant ? `✓ ${no}` : no}
        small
        variant={cant ? 'primary' : 'secondary'}
        style={[styles.button, !cant && styles.answerIdle]}
        loading={busy === 'cant'}
        disabled={busy !== null}
        onPress={() => onAnswer(false)}
      />
    </View>
  );
}

// "3 in · 1 can't · 2 haven't answered" ("1 hasn't answered"; parts that are 0 are left out), or "No answers yet".
export function answersSummary(pullUp: PullUp): string {
  const waiting = Math.max(0, pullUp.invited_count - pullUp.going_count - pullUp.cant_count);
  const parts: string[] = [];
  if (pullUp.going_count > 0) parts.push(`${pullUp.going_count} in`);
  if (pullUp.cant_count > 0) parts.push(`${pullUp.cant_count} can't`);
  if (parts.length === 0) return pullUp.invited_count > 0 ? 'No answers yet' : 'Nobody left on this one';
  if (waiting > 0) parts.push(`${waiting} ${waiting === 1 ? "hasn't" : "haven't"} answered`);
  return parts.join(' · ');
}

// A plan for picked friends in the Inbox: who invited you (or "Your plan"), when, the note, the place (only when
// it has one), and the answer buttons
// (or, on your own, who answered what). Tap the top part to open the pull up. The answer buttons sit outside that
// tap area, so screen readers (VoiceOver, TalkBack) can reach each of them. `onAnswering` is told just before an
// answer is saved, in the same tap (the Inbox uses it to keep the card where it is).
export function PullUpCard({ pullUp, me, onAnswering }: { pullUp: PullUp; me: string; onAnswering?: () => void }) {
  'use no memo';
  const { busy, answer } = usePullUpAnswer(pullUp);
  const mine = pullUp.sender_id === me;
  const name = personName(pullUp.sender);
  const current = myAnswer(pullUp, me);

  const when = timeLine(pullUp.starts_at);
  // "📍 Park", or nothing at all when there is no place.
  const where = placeLine(pullUp.place);
  return (
    <View style={styles.card}>
      <Pressable
        style={styles.cardOpen}
        onPress={() => router.push(`/pull-up/${pullUp.id}`)}
        accessibilityRole="button"
        accessibilityLabel={`${mine ? 'Your plan' : `${name} invited you`}: ${pullUp.note}, ${where ? `${pullUp.place.trim()}, ` : ''}${when}`}>
        <View style={styles.cardTop}>
          <Avatar path={pullUp.sender?.avatar_path} name={name} size={44} />
          <View style={styles.text}>
            {/* Two lines, so a long name never hides "invited you". */}
            <Text style={styles.cardName} numberOfLines={2}>
              {mine ? 'Your plan' : `${name} invited you`}
            </Text>
            {/* Two lines, so the countdown ("in 25m") is never cut off on a small phone. */}
            <Text style={styles.subtitle} numberOfLines={2}>
              {when}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
        </View>
        <Text style={styles.note}>{pullUp.note}</Text>
        {where ? (
          <Text style={styles.place} numberOfLines={2}>
            {where}
          </Text>
        ) : null}
        {mine ? <Text style={styles.summary}>{answersSummary(pullUp)}</Text> : null}
      </Pressable>
      {mine ? null : (
        <>
          <PullUpAnswerButtons
            current={current}
            busy={busy}
            onAnswer={(coming) => {
              onAnswering?.();
              return answer(coming);
            }}
          />
          {pullUp.going_count > 0 ? <Text style={styles.summary}>{`${pullUp.going_count} in`}</Text> : null}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  // The same card as the Down now and Plans board rows on My friends (and a person in a list).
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
  // Not picked: an outlined pill (the same as a poll option and "✓ You're in" on a plan). Less room at the sides, so
  // "Can't make it" stays on one line on a small phone.
  answerIdle: {
    backgroundColor: colors.bg,
    borderWidth: 1.5,
    borderColor: colors.border,
    paddingHorizontal: space.md,
  },
});
