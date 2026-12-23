import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';

import { EmptyState } from '@/components/EmptyState';
import { FollowButton } from '@/components/FollowButton';
import { PersonRow } from '@/components/PersonRow';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useMe } from '@/lib/auth';
import { fetchFollowState, relationIn, type FollowState } from '@/lib/follows';
import { fetchFriendsOf } from '@/lib/friends';
import { usePlusFor } from '@/lib/plus';
import { fetchProfile } from '@/lib/profiles';
import type { Profile } from '@/lib/types';
import { colors, space } from '@/theme';

// A friend's friends list (older links; profiles now open their Followers / Following lists – follows/[id].tsx).
// Each row has a Follow button, so you can follow their friends too. Only friends can see it.
export default function FriendsOf() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { userId } = useMe();
  const [person, setPerson] = useState<Profile | null>(null);
  const [friends, setFriends] = useState<Profile[] | null>(null);
  const [follow, setFollow] = useState<FollowState | null>(null);
  // ⭐ Who has Peekaboo+ among their friends: one question for all of them (lib/plus.ts).
  usePlusFor((friends ?? []).map((friend) => friend.id));

  const load = useCallback(() => {
    if (!id) return;
    fetchProfile(id)
      .then(setPerson)
      .catch(() => {});
    Promise.all([fetchFriendsOf(id), fetchFollowState(userId)])
      .then(([people, mine]) => {
        setFriends(people);
        setFollow(mine);
      })
      .catch((error) => {
        console.warn('Could not load their friends', error);
        setFriends((current) => current ?? []);
      });
  }, [id, userId]);

  useFocusEffect(load);

  const relationWith = (personId: string) => relationIn(follow, userId, personId);
  const name = person ? person.display_name || `@${person.username}` : '';

  return (
    <View style={styles.fill}>
      <ScreenHeader title={person ? `${name}'s friends` : 'Friends'} />
      {friends === null ? (
        <ActivityIndicator color={colors.accent} style={styles.loading} />
      ) : friends.length === 0 ? (
        <EmptyState emoji="🫥" title="No friends to show" message={`${name || 'They'} has no friends here yet – or you need to be friends first.`} />
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          {friends.map((friend) => (
            <PersonRow
              key={friend.id}
              person={friend}
              right={friend.id === userId ? undefined : <FollowButton person={friend} relation={relationWith(friend.id)} onChanged={load} small />}
            />
          ))}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  loading: {
    marginTop: space.xl,
  },
  content: {
    padding: space.lg,
    gap: space.sm,
  },
});
