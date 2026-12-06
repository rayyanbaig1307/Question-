import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useMe } from '@/lib/auth';
import { BESTIE_MAX, pinBestie, TOO_MANY_BESTIES, unpinBestie, useBesties } from '@/lib/besties';
import { friendlyError } from '@/lib/errors';
import { fetchFriends } from '@/lib/friends';
import { inviteFriends } from '@/lib/invite';
import type { Profile } from '@/lib/types';
import { colors, font, radius, space } from '@/theme';

// Besties 💗 (Settings → Besties): pin up to 3 friends – tap the heart next to a friend. Their newest post shows
// first on Home. Only you see this list, and they are never told.
export default function Besties() {
  const { userId, profile } = useMe();
  const besties = useBesties(userId);
  const [friends, setFriends] = useState<Profile[] | null>(null);
  const updating = useRef(new Set<string>());
  const [pending, setPending] = useState<Set<string>>(new Set());

  useEffect(() => {
    fetchFriends(userId)
      .then(setFriends)
      .catch(() => setFriends([]));
  }, [userId]);

  const pinned = new Set(besties.ids);
  // Your besties first (in the order you pinned them), then everyone else.
  const order = (friend: Profile) => (pinned.has(friend.id) ? besties.ids.indexOf(friend.id) : BESTIE_MAX);
  const list = [...(friends ?? [])].sort((a, b) => order(a) - order(b));

  async function toggle(friend: Profile) {
    if (updating.current.has(friend.id)) return;
    const on = !pinned.has(friend.id);
    if (on && pinned.size >= BESTIE_MAX) {
      Alert.alert('3 besties is the most', 'Unpin one first, then pin someone new.');
      return;
    }
    updating.current.add(friend.id);
    setPending(new Set(updating.current));
    Haptics.selectionAsync();
    try {
      if (on) await pinBestie(userId, friend.id);
      else await unpinBestie(userId, friend.id);
    } catch (error) {
      const words = friendlyError(error);
      Alert.alert(words.includes(TOO_MANY_BESTIES) ? '3 besties is the most' : 'Could not update', words);
    } finally {
      updating.current.delete(friend.id);
      setPending(new Set(updating.current));
    }
  }

  return (
    <View style={styles.fill}>
      <ScreenHeader title="Besties 💗" />
      {friends === null ? (
        <ActivityIndicator style={styles.loading} color={colors.accent} />
      ) : (
        <FlatList
          data={list}
          keyExtractor={(friend) => friend.id}
          contentContainerStyle={styles.content}
          ListHeaderComponent={
            friends.length > 0 ? (
              <Text style={styles.explain}>
                {pinned.size} of {BESTIE_MAX} pinned · Your besties&apos; newest post shows first on Home. Only you see this
                list – they are never told.
              </Text>
            ) : undefined
          }
          ListEmptyComponent={
            <EmptyState emoji="💗" title="No friends yet" message="Add some friends first, then pin your besties here.">
              <Button title="Invite friends" icon="paper-plane" onPress={() => inviteFriends(profile?.username)} />
            </EmptyState>
          }
          renderItem={({ item }) => {
            const on = pinned.has(item.id);
            const name = item.display_name || item.username;
            return (
              <Pressable
                style={[styles.row, on && styles.rowOn]}
                onPress={() => toggle(item)}
                disabled={pending.has(item.id)}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on, disabled: pending.has(item.id) }}
                accessibilityLabel={`${name}, bestie`}>
                <Avatar path={item.avatar_path} name={name} size={44} />
                <View style={styles.names}>
                  <Text style={styles.name} numberOfLines={1}>
                    {name}
                  </Text>
                  <Text style={styles.username} numberOfLines={1}>
                    @{item.username}
                  </Text>
                </View>
                <Ionicons name={on ? 'heart' : 'heart-outline'} size={26} color={on ? colors.pink : colors.textFaint} />
              </Pressable>
            );
          }}
        />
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
    marginTop: space.xxl,
  },
  content: {
    padding: space.lg,
    gap: space.sm,
    flexGrow: 1,
  },
  explain: {
    ...font.small,
    marginBottom: space.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.card,
    padding: space.md,
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  rowOn: {
    borderColor: colors.pink,
  },
  names: {
    flex: 1,
  },
  name: {
    ...font.body,
    fontWeight: '800',
  },
  username: {
    ...font.small,
  },
});
