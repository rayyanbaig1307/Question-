import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/Avatar';
import { useOverlays } from '@/components/Overlays';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useMe } from '@/lib/auth';
import {
  fetchCommunity,
  fetchCommunityMembers,
  removeFromCommunity,
  setCommunityRole,
  type CommunityMember,
  type CommunityRole,
  COMMUNITIES_SHOWN,
} from '@/lib/communities';
import { friendlyError } from '@/lib/errors';
import { colors, font, space } from '@/theme';

const ROLE_WORD: Record<CommunityRole, string> = { owner: 'Owner', mod: 'Mod', member: '' };

// The people in a community: the owner, the mods, then everyone else. Tapping someone opens their profile; the
// owner and mods also get Make mod / Remove mod / Make owner / Remove from community (what they're allowed).
// `mods=1` (••• → Moderators): titled "Moderators", with a line saying how to make someone a mod.
// The owner and mods also get an "Add people" button at the top.
function CommunityMembers() {
  const { id, mods } = useLocalSearchParams<{ id: string; mods?: string }>();
  const { userId } = useMe();
  const { showOptions, showToast } = useOverlays();
  const [members, setMembers] = useState<CommunityMember[] | null>(null);
  const [mine, setMine] = useState<CommunityRole | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [list, found] = await Promise.all([fetchCommunityMembers(id), fetchCommunity(id, userId)]);
      setMembers(list);
      setMine(found.role);
    } catch (error) {
      setProblem(friendlyError(error));
    }
  }, [id, userId]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const act = (work: Promise<void>, done: string) =>
    work
      .then(() => {
        showToast(done);
        void load();
      })
      .catch((error) => showToast(friendlyError(error)));

  function open(member: CommunityMember) {
    const name = member.person?.display_name || member.person?.username || 'them';
    const profile = { label: 'View profile', onPress: () => router.push(`/profile/${member.user_id}`) };
    if (member.user_id === userId || !mine || mine === 'member') {
      router.push(`/profile/${member.user_id}`);
      return;
    }
    const options = [profile];
    if (mine === 'owner') {
      if (member.role === 'member') options.push({ label: 'Make mod', onPress: () => void act(setCommunityRole(userId, id, member.user_id, 'mod'), `${name} is a mod now`) });
      if (member.role === 'mod') options.push({ label: 'Remove as mod', onPress: () => void act(setCommunityRole(userId, id, member.user_id, 'member'), `${name} is a member now`) });
      options.push({
        label: 'Make owner',
        onPress: () =>
          showOptions({
            title: `Make ${name} the owner?`,
            message: 'You become a mod. Only they can give it back.',
            options: [{ label: 'Make owner', onPress: () => void act(setCommunityRole(userId, id, member.user_id, 'owner'), `${name} owns it now`) }],
          }),
      });
    }
    const canRemove = member.role !== 'owner' && (mine === 'owner' || member.role === 'member');
    showOptions({
      title: name,
      options: [
        ...options,
        ...(canRemove
          ? [{
              label: 'Remove from community',
              destructive: true,
              onPress: () =>
                showOptions({
                  title: `Remove ${name}?`,
                  message: 'They can’t join again.',
                  options: [{ label: 'Remove', destructive: true, onPress: () => void act(removeFromCommunity(userId, id, member.user_id), 'Removed') }],
                }),
            }]
          : []),
      ],
    });
  }

  return (
    <View style={styles.fill}>
      <ScreenHeader title={mods === '1' ? 'Moderators' : 'Members'} />
      {members === null ? (
        problem ? <Text style={styles.note}>{problem}</Text> : <ActivityIndicator color={colors.accent} style={styles.loading} />
      ) : (
        <FlatList
          data={members}
          keyExtractor={(m) => m.user_id}
          ListHeaderComponent={
            mine === 'owner' || mine === 'mod' ? (
              <View style={styles.top}>
                <Text style={styles.help}>
                  {mine === 'owner'
                    ? 'Tap someone to make them a mod. Mods can remove posts and people, add people and change the picture.'
                    : 'Tap someone to remove them. Only the owner can make mods.'}
                </Text>
                <Pressable
                  onPress={() => router.push(`/communities/add/${id}`)}
                  style={({ pressed }) => [styles.addRow, pressed && styles.pressed]}
                  accessibilityRole="button">
                  <Text style={styles.addText}>＋ Add people</Text>
                </Pressable>
              </View>
            ) : undefined
          }
          renderItem={({ item }) => {
            const name = item.person?.display_name || item.person?.username || 'Someone';
            return (
              <Pressable onPress={() => open(item)} style={({ pressed }) => [styles.row, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`${name} ${ROLE_WORD[item.role]}`}>
                <Avatar path={item.person?.avatar_path ?? null} name={name} size={44} />
                <View style={styles.words}>
                  <Text style={styles.name} numberOfLines={1}>
                    {name}
                    {item.user_id === userId ? ' (you)' : ''}
                  </Text>
                  {item.person ? <Text style={styles.handle}>@{item.person.username}</Text> : null}
                </View>
                {ROLE_WORD[item.role] ? <Text style={styles.role}>{ROLE_WORD[item.role]}</Text> : null}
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
    marginTop: space.xl,
  },
  note: {
    ...font.small,
    textAlign: 'center',
    padding: space.lg,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  pressed: {
    backgroundColor: colors.cardPressed,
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
  role: {
    ...font.small,
    fontWeight: '600',
  },
  top: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    gap: space.sm,
  },
  help: {
    ...font.small,
  },
  addRow: {
    paddingVertical: space.md,
  },
  addText: {
    ...font.body,
    fontWeight: '700',
  },
});

// 👥 Communities are hidden for now (COMMUNITIES_SHOWN in lib/communities.ts). While they are, this screen is never
// drawn: an old link that still leads here goes back to Home instead. Nothing is deleted – one switch brings it back.
export default function CommunityMembersRoute() {
  useEffect(() => {
    if (!COMMUNITIES_SHOWN) router.dismissTo('/');
  }, []);
  return COMMUNITIES_SHOWN ? <CommunityMembers /> : null;
}
