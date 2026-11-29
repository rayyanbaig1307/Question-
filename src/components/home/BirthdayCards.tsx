import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { useOverlays } from '@/components/Overlays';
import { SAY_HAPPY_BIRTHDAY, setBirthdaySharing, useBirthdaySharing } from '@/lib/birthdays';
import { friendlyError } from '@/lib/errors';
import type { Profile } from '@/lib/types';
import { colors, font, radius, space } from '@/theme';

// Friends' birthdays 🎂 on the Chat page (lib/birthdays.ts).

// The one-time card: "Let your friends know when it's your birthday?" Only for people who saved a birthday and haven't
// answered yet. "Yes, show it", "No thanks" and ✕ are all remembered on the server, so it never asks again (on any
// phone). ✕ is the same as "No thanks": your birthday stays hidden. `watch`: the Chat page is on screen.
export function BirthdayAskCard({ me, watch }: { me: string; watch: boolean }) {
  const status = useBirthdaySharing(me, watch);
  const { showToast } = useOverlays();
  // Answered on this phone just now: hidden straight away (for this account), before the server has answered.
  const [answeredFor, setAnsweredFor] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // A quick double tap saves once (the screen may not have been drawn again between the two taps).
  const busy = useRef(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);

  if (!status || status.asked || !status.hasBirthday || answeredFor === me) return null;

  async function answer(on: boolean) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setAnsweredFor(me);
    try {
      await setBirthdaySharing(me, on);
      if (!active.current) return;
      showToast(
        on
          ? '🎂 Done! On your birthday, your friends see 🎂 next to your name'
          : 'No problem – your birthday stays hidden. You can change this in Settings.',
      );
    } catch (error) {
      if (!active.current) return;
      // "Yes" didn't save: show the card again so you can try again. "No" didn't save: it stays hidden for now (and
      // your birthday stays hidden, as it is by default); the card may ask again next time.
      if (on) {
        setAnsweredFor(null);
        Alert.alert('Could not save', friendlyError(error));
      }
    } finally {
      busy.current = false;
      if (active.current) setSaving(false);
    }
  }

  return (
    <View style={styles.card}>
      <View style={styles.cardTop}>
        <Text style={styles.cardTitle}>🎂 Let your friends know when it&apos;s your birthday?</Text>
        <Pressable
          onPress={() => answer(false)}
          hitSlop={12}
          accessibilityRole="button"
          accessibilityLabel="No thanks, keep my birthday hidden">
          <Ionicons name="close" size={20} color={colors.textMuted} />
        </Pressable>
      </View>
      <Text style={styles.cardText}>
        On your birthday, your friends see 🎂 next to your name. They never see the year or your age.
      </Text>
      <View style={styles.cardButtons}>
        <Button title="Yes, show it" small onPress={() => answer(true)} disabled={saving} style={styles.cardButton} />
        {/* Its own outline, so it looks like a button on the card (not just words). */}
        <Button
          title="No thanks"
          small
          variant="secondary"
          onPress={() => answer(false)}
          disabled={saving}
          style={[styles.cardButton, styles.noThanks]}
        />
      </View>
    </View>
  );
}

// What the button next to each friend says (short, so the row stays one line even on a small phone or with big text).
export const SAY_HI = '🎉 Say hi';

// "🎂 Birthdays today": your friends whose birthday it is (on your phone's date), one short line each, so the chats
// still show below on a small phone. "🎉 Say hi" opens your chat with them with "Happy birthday! 🎂" typed in the box
// (you still tap send).
export function BirthdaysToday({ people }: { people: Profile[] }) {
  if (people.length === 0) return null;
  return (
    <View style={styles.today}>
      <Text style={styles.todayTitle}>🎂 Birthdays today</Text>
      {people.map((person) => {
        const name = person.display_name || person.username;
        return (
          <View key={person.id} style={styles.person}>
            <Pressable
              onPress={() => router.push(`/profile/${person.id}`)}
              accessibilityRole="button"
              accessibilityLabel={`${name}. Birthday today. Open profile`}>
              <Avatar path={person.avatar_path} name={name} size={36} />
            </Pressable>
            {/* A long name is cut off with "…", never the 🎂. */}
            <View style={styles.nameLine}>
              <Text style={styles.personName} numberOfLines={1}>
                {name}
              </Text>
              <Text style={styles.cake}>🎂</Text>
            </View>
            <Button
              title={SAY_HI}
              small
              variant="pink"
              accessibilityLabel={`Say happy birthday to ${name}`}
              style={styles.sayButton}
              onPress={() => router.push({ pathname: '/chat/[id]', params: { id: person.id, say: SAY_HAPPY_BIRTHDAY } })}
            />
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: space.lg,
    marginBottom: space.md,
    padding: space.md,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
    gap: space.sm,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
  },
  cardTitle: {
    ...font.body,
    fontWeight: '800',
    flex: 1,
  },
  cardText: {
    ...font.small,
  },
  cardButtons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  cardButton: {
    flexGrow: 1,
  },
  noThanks: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  today: {
    marginHorizontal: space.lg,
    marginBottom: space.md,
    padding: space.md,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
    gap: space.sm,
  },
  todayTitle: {
    ...font.label,
  },
  // One line: picture, name 🎂, button. With very big text on a small phone the name would shrink to a letter, so
  // then the button moves under it (on the right) instead.
  person: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: space.sm,
  },
  nameLine: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 100,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  personName: {
    ...font.body,
    fontWeight: '800',
    flexShrink: 1,
    minWidth: 0,
  },
  cake: {
    fontSize: 15,
  },
  sayButton: {
    paddingHorizontal: space.md,
  },
});
