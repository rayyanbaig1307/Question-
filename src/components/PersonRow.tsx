import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/Avatar';
import { OnlineDot } from '@/components/OnlineDot';
import { StoryAvatar } from '@/components/StoryAvatar';
import { PlusStar } from '@/components/PlusStar';
import type { Profile } from '@/lib/types';
import { colors, font, radius, space } from '@/theme';

// One person in a list: picture, name, @username (tap → their profile), and a button on the right.
// The picture shows their story ring (tap → their story), unless `plain` (lists inside a sheet).
// `status`: a short green line under the @username, like "🟢 Down now · 45m left".
// `online`: a small green dot on the picture – they have Peekaboo open right now (lib/online.ts).
// `note`: a short quiet line under the @username, like "3 friends in common" (people you may know).
// `birthday`: a 🎂 next to the name – it's their birthday today, and they said friends may know (lib/birthdays.ts).
export function PersonRow({ person, right, plain = false, status, note, online = false, birthday = false }: {
  person: Profile;
  right?: ReactNode;
  plain?: boolean;
  status?: string;
  note?: string;
  online?: boolean;
  birthday?: boolean;
}) {
  // The label is all a screen reader hears here, so it says the status line too ("Down now · 44m left"), and
  // "Online now" for the green dot and "Birthday today" for the 🎂.
  const said = [
    `Open @${person.username}`,
    online ? 'Online now' : null,
    birthday ? 'Birthday today' : null,
    status ? status.replace(/^🟢\s*/, '') : null,
    note ?? null,
  ];
  return (
    <View style={styles.row}>
      <Pressable
        style={styles.person}
        onPress={() => router.push(`/profile/${person.id}`)}
        accessibilityLabel={said.filter(Boolean).join('. ')}>
        <View>
          {plain ? (
            <Avatar path={person.avatar_path} name={person.display_name || person.username} size={48} />
          ) : (
            <StoryAvatar person={person} size={48} />
          )}
          {online ? <OnlineDot size={48} edge={colors.card} /> : null}
        </View>
        <View style={styles.names}>
          <View style={styles.nameLine}>
            <Text style={styles.name} numberOfLines={1}>
              {person.display_name || person.username}
            </Text>
            {birthday ? <Text style={styles.cake}>🎂</Text> : null}
            <PlusStar userId={person.id} name={person.display_name || person.username} />
          </View>
          <Text style={styles.username} numberOfLines={1}>
            @{person.username}
          </Text>
          {status ? (
            <Text style={styles.status} numberOfLines={1}>
              {status}
            </Text>
          ) : null}
          {note ? (
            <Text style={styles.note} numberOfLines={1}>
              {note}
            </Text>
          ) : null}
        </View>
      </Pressable>
      {right}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.card,
    padding: space.md,
    borderRadius: radius.md,
  },
  person: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  names: {
    flex: 1,
  },
  nameLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
  },
  name: {
    ...font.body,
    fontWeight: '800',
    flexShrink: 1,
  },
  cake: {
    fontSize: 15,
  },
  username: {
    ...font.small,
  },
  status: {
    ...font.small,
    color: colors.greenText,
    fontWeight: '800',
  },
  note: {
    ...font.small,
    fontWeight: '700',
  },
});
