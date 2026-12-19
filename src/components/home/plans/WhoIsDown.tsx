import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/Avatar';
import { useOverlays } from '@/components/Overlays';
import { SectionLabel } from '@/components/ui/SectionLabel';
import { downTimeLeft, useDown } from '@/lib/downNow';
import { downPeople } from '@/lib/todaysPlans';
import type { Profile } from '@/lib/types';
import { useSafetyActions } from '@/lib/useSafetyActions';
import { colors, font, space } from '@/theme';

const nameOf = (person: Profile) => person.display_name || person.username;

// 🟢 "Who's down" – a sideways row of the friends who are down right now (the look of the story row on Home), the
// one with the most time left first. Tapping a face opens a small menu: Message, Invite to a plan, View profile,
// Report and Block. The whole part is hidden when nobody is down.
// `friends`: your friends list (the page loads it once and shares it); only friends in it are shown.
// `onInvite`: opens the "Make a plan" sheet with that friend picked. `onBlocked`: the page loads everything again.
// The time left counts down with the clock, so the React Compiler must not keep an old drawing ('use no memo').
export function WhoIsDown({ me, visible, friends, onInvite, onBlocked }: {
  me: string;
  visible: boolean;
  friends: readonly Profile[] | null;
  onInvite: (friend: Profile) => void;
  onBlocked: () => void;
}) {
  'use no memo';
  const down = useDown(me, visible);
  const { showOptions } = useOverlays();
  const { report, confirmBlock } = useSafetyActions();
  const people = downPeople(down.friends, friends);
  if (!down.available || people.length === 0) return null;

  function open(person: Profile) {
    Haptics.selectionAsync();
    showOptions({
      title: `${nameOf(person)} is down`,
      options: [
        { label: '💬 Message', onPress: () => router.push(`/chat/${person.id}`) },
        { label: '📋 Invite to a plan', onPress: () => onInvite(person) },
        { label: 'View profile', onPress: () => router.push(`/profile/${person.id}`) },
        // The same Report and Block as on a profile (lib/useSafetyActions.ts).
        { label: 'Report', onPress: () => report({ user: person, contentType: 'user', contentId: person.id, onBlocked }) },
        { label: 'Block', destructive: true, onPress: () => confirmBlock(person, onBlocked) },
      ],
    });
  }

  return (
    <View style={styles.wrap}>
      <SectionLabel title="Who's down" />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.strip} contentContainerStyle={styles.row}>
        {people.map(({ person, until }) => (
          <Pressable
            key={person.id}
            style={({ pressed }) => [styles.circle, pressed && styles.pressed]}
            onPress={() => open(person)}
            accessibilityRole="button"
            accessibilityLabel={`${nameOf(person)} is down, ${downTimeLeft(until)}`}
            accessibilityHint="Message them or invite them to a plan">
            <View style={styles.ring}>
              <View style={styles.ringGap}>
                <Avatar path={person.avatar_path} name={nameOf(person)} size={64} />
              </View>
            </View>
            <Text style={styles.name} numberOfLines={1}>
              {nameOf(person)}
            </Text>
            <Text style={styles.left} numberOfLines={1}>
              {downTimeLeft(until)}
            </Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const RING = 76;

const styles = StyleSheet.create({
  wrap: {
    gap: space.sm,
  },
  strip: {
    // The page has side padding; the row runs edge to edge so it can scroll under it.
    marginHorizontal: -space.lg,
  },
  row: {
    gap: space.lg,
    paddingHorizontal: space.lg,
    paddingVertical: space.xs,
  },
  circle: {
    width: RING,
    alignItems: 'center',
    gap: 2,
  },
  pressed: {
    opacity: 0.7,
  },
  // A green ring: this friend is down.
  ring: {
    width: RING,
    height: RING,
    borderRadius: RING / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.green,
    marginBottom: 4,
  },
  ringGap: {
    padding: 3,
    borderRadius: RING / 2,
    backgroundColor: colors.bg,
  },
  name: {
    ...font.small,
    color: colors.text,
    fontWeight: '700',
  },
  left: {
    ...font.small,
    fontSize: 11,
    color: colors.greenText,
  },
});
