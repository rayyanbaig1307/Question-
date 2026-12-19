import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, Text, TextInput, View } from 'react-native';

import { Avatar } from '@/components/Avatar';
import { useOverlays } from '@/components/Overlays';
import { ScreenHeader } from '@/components/ScreenHeader';
import { PillButton } from '@/components/ui/PillButton';
import { useMe } from '@/lib/auth';
import { addToCommunity, fetchCommunityMembers, COMMUNITIES_SHOWN } from '@/lib/communities';
import { friendlyError } from '@/lib/errors';
import { fetchFriends } from '@/lib/friends';
import type { Profile } from '@/lib/types';
import { colors, font, keyboardAppearance, radius, space } from '@/theme';

// "Add people" (owner and mods): your friends who aren't in the community yet, each with an Add button.
// Only friends can be added (the server checks too); they can leave whenever they like.
function AddToCommunity() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { userId } = useMe();
  const { showToast } = useOverlays();
  const [friends, setFriends] = useState<Profile[] | null>(null);
  const [inIt, setInIt] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchFriends(userId), fetchCommunityMembers(id)])
      .then(([list, members]) => {
        if (cancelled) return;
        setFriends(list);
        setInIt(new Set(members.map((member) => member.user_id)));
      })
      .catch((error) => !cancelled && setProblem(friendlyError(error)));
    return () => {
      cancelled = true;
    };
  }, [id, userId]);

  const shown = useMemo(() => {
    const words = search.trim().toLowerCase();
    return (friends ?? []).filter(
      (friend) => !words || friend.username.toLowerCase().includes(words) || (friend.display_name ?? '').toLowerCase().includes(words),
    );
  }, [friends, search]);

  async function add(friend: Profile) {
    if (adding) return;
    setAdding(friend.id);
    try {
      await addToCommunity(userId, id, friend.id);
      setInIt((current) => new Set(current).add(friend.id));
      showToast(`${friend.display_name || friend.username} is in ✅`);
    } catch (error) {
      showToast(friendlyError(error));
    } finally {
      setAdding(null);
    }
  }

  return (
    <View style={styles.fill}>
      <ScreenHeader title="Add people" />
      {friends === null ? (
        problem ? <Text style={styles.note}>{problem}</Text> : <ActivityIndicator color={colors.accent} style={styles.loading} />
      ) : (
        <FlatList
          data={shown}
          keyExtractor={(friend) => friend.id}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            <View style={styles.top}>
              <Text style={styles.help}>Add your friends. They can leave whenever they like.</Text>
              <TextInput
                value={search}
                onChangeText={setSearch}
                placeholder="Search your friends"
                placeholderTextColor={colors.textFaint}
                keyboardAppearance={keyboardAppearance}
                autoCorrect={false}
                autoCapitalize="none"
                style={styles.search}
              />
            </View>
          }
          ListEmptyComponent={<Text style={styles.note}>{search.trim() ? 'No friends with that name.' : 'Add some friends first – then you can add them here.'}</Text>}
          renderItem={({ item }) => {
            const name = item.display_name || item.username;
            const already = inIt.has(item.id);
            return (
              <View style={styles.row}>
                <Avatar path={item.avatar_path ?? null} name={name} size={44} />
                <View style={styles.words}>
                  <Text style={styles.name} numberOfLines={1}>
                    {name}
                  </Text>
                  <Text style={styles.handle}>@{item.username}</Text>
                </View>
                <PillButton
                  title={already ? 'Added' : 'Add'}
                  small
                  tone={already ? 'soft' : 'solid'}
                  disabled={already}
                  loading={adding === item.id}
                  onPress={() => void add(item)}
                />
              </View>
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
    marginTop: space.xl,
  },
  note: {
    ...font.small,
    textAlign: 'center',
    padding: space.lg,
  },
  top: {
    padding: space.lg,
    gap: space.md,
  },
  help: {
    ...font.small,
  },
  search: {
    ...font.body,
    backgroundColor: colors.card,
    borderRadius: radius.pill,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
  },
  words: {
    flex: 1,
    minWidth: 0,
  },
  name: {
    ...font.body,
    fontWeight: '700',
  },
  handle: {
    ...font.small,
  },
});

// 👥 Communities are hidden for now (COMMUNITIES_SHOWN in lib/communities.ts). While they are, this screen is never
// drawn: an old link that still leads here goes back to Home instead. Nothing is deleted – one switch brings it back.
export default function AddToCommunityRoute() {
  useEffect(() => {
    if (!COMMUNITIES_SHOWN) router.dismissTo('/');
  }, []);
  return COMMUNITIES_SHOWN ? <AddToCommunity /> : null;
}
