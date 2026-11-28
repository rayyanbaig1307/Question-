import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/Avatar';
import { StoryAvatar } from '@/components/StoryAvatar';
import { PlusBadge } from '@/components/PlusBadge';
import type { Profile } from '@/lib/types';
import { colors, font, radius, space } from '@/theme';

// One person in a list: picture, name, @username (tap → their profile), and a button on the right.
// The picture shows their story ring (tap → their story), unless `plain` (lists inside a sheet).
// `status`: a short green line under the @username, like "🟢 Down now · 45m left".
export function PersonRow({ person, right, plain = false, status }: {
  person: Profile;
  right?: ReactNode;
  plain?: boolean;
  status?: string;
}) {
  return (
    <View style={styles.row}>
      <Pressable
        style={styles.person}
        onPress={() => router.push(`/profile/${person.id}`)}
        // The label is all a screen reader hears here, so it says the status line too ("Down now · 44m left").
        accessibilityLabel={status ? `Open @${person.username}. ${status.replace(/^🟢\s*/, '')}` : `Open @${person.username}`}>
        {plain ? (
          <Avatar path={person.avatar_path} name={person.display_name || person.username} size={48} />
        ) : (
          <StoryAvatar person={person} size={48} />
        )}
        <View style={styles.names}>
          <View style={styles.nameLine}>
            <Text style={styles.name} numberOfLines={1}>
              {person.display_name || person.username}
            </Text>
            <PlusBadge userId={person.id} small />
          </View>
          <Text style={styles.username} numberOfLines={1}>
            @{person.username}
          </Text>
          {status ? (
            <Text style={styles.status} numberOfLines={1}>
              {status}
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
  username: {
    ...font.small,
  },
  status: {
    ...font.small,
    color: colors.greenText,
    fontWeight: '800',
  },
});
