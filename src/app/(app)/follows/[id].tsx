import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { Bouncy } from '@/components/Bouncy';
import { EmptyState } from '@/components/EmptyState';
import { FollowButton } from '@/components/FollowButton';
import { useOverlays } from '@/components/Overlays';
import { PersonRow } from '@/components/PersonRow';
import { ScreenHeader } from '@/components/ScreenHeader';
import { useMe } from '@/lib/auth';
import { friendlyError } from '@/lib/errors';
import {
  fetchFollowList,
  fetchFollowState,
  relationInList,
  removeFollower,
  type FollowListCursor,
  type FollowListPerson,
  type FollowRelation,
  type FollowState,
} from '@/lib/follows';
import { usePlusFor } from '@/lib/plus';
import { fetchProfile } from '@/lib/profiles';
import type { Profile } from '@/lib/types';
import { colors, font, pill, radius, space } from '@/theme';

type Which = 'followers' | 'following';

// One list as loaded so far. `allowed` false: the server won't show it to you (only their friends can see it).
type Loaded = { person: string; which: Which; people: FollowListPerson[]; next: FollowListCursor | null; allowed: boolean };

const TABS: { key: Which; label: string }[] = [
  { key: 'followers', label: 'Followers' },
  { key: 'following', label: 'Following' },
];

// A pill is 36 high: this much extra touch room above and below makes it 44 for your finger.
const HIT_SLOP = { top: 4, bottom: 4 };

// Followers | Following 👥 (from the two numbers on a profile – components/profile/ProfilePage.tsx).
// `list` picks which one opens first; the two pills at the top switch between them.
// Each person has the Follow button (lib/follows.ts), except you. On your OWN followers list, "•••" next to someone
// lets you remove them as a follower (they aren't told; if you were friends, that ends too).
// Your own lists, and a friend's, can be seen. The server sends nothing for anyone else's: the screen says so.
export default function FollowLists() {
  const { id, list } = useLocalSearchParams<{ id: string; list?: string }>();
  const { userId, profile } = useMe();
  const { showOptions, showToast } = useOverlays();
  const [which, setWhich] = useState<Which>(list === 'following' ? 'following' : 'followers');
  const [person, setPerson] = useState<Profile | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  // Your own follows, for each row's button.
  const [mine, setMine] = useState<FollowState | null>(null);
  const isMine = id === userId;

  // Each load gets a number: an answer that comes in after a newer load started is left out.
  const asked = useRef(0);
  const loadFirst = useCallback(
    (list: Which) => {
      if (!id) return;
      const ticket = ++asked.current;
      setFailed(false);
      fetchFollowList(id, list)
        .then((page) => {
          if (ticket !== asked.current) return;
          setLoaded({ person: id, which: list, people: page?.people ?? [], next: page?.next ?? null, allowed: page !== null });
        })
        .catch((error) => {
          console.warn('Could not load the list', error);
          if (ticket === asked.current) setFailed(true);
        });
    },
    [id],
  );

  // Your own follows, with a number of their own: an older load that comes back late never replaces a newer one.
  const askedMine = useRef(0);
  const loadMine = useCallback(() => {
    const ticket = ++askedMine.current;
    fetchFollowState(userId)
      .then((state) => {
        if (ticket === askedMine.current) setMine(state);
      })
      .catch((error) => console.warn('Could not load who you follow', error));
  }, [userId]);

  useFocusEffect(
    useCallback(() => {
      if (!id) return;
      fetchProfile(id)
        .then(setPerson)
        .catch(() => {});
      loadMine();
      loadFirst(which);
    }, [id, which, loadFirst, loadMine]),
  );

  // Only what was loaded for this person and this list (never the other list from a moment ago).
  const shown = loaded && loaded.person === id && loaded.which === which ? loaded : null;
  // ⭐ Who has Peekaboo+ among the people on screen: one question for all of them (lib/plus.ts).
  usePlusFor((shown?.people ?? []).map((row) => row.person.id));

  function pick(next: Which) {
    if (next === which) return;
    Haptics.selectionAsync();
    setWhich(next);
  }

  // The next page, when you scroll near the end.
  function loadMore() {
    if (!shown?.next || loadingMore || !id) return;
    const ticket = asked.current;
    const list = which;
    setLoadingMore(true);
    fetchFollowList(id, list, shown.next)
      .then((page) => {
        if (ticket !== asked.current) return;
        setLoaded((current) =>
          current && current.person === id && current.which === list
            ? {
                ...current,
                people: [
                  ...current.people,
                  ...(page?.people ?? []).filter((row) => !current.people.some((had) => had.person.id === row.person.id)),
                ],
                next: page?.next ?? null,
              }
            : current,
        );
      })
      .catch((error) => console.warn('Could not load more', error))
      .finally(() => setLoadingMore(false));
  }

  // After a Follow / Remove: your own follows load again (and the list, when it is your own).
  const changed = () => {
    loadMine();
    if (isMine) loadFirst(which);
  };

  // A row's relation: from your follows and what the list says (on your own followers list, they follow you).
  // null until your follows are loaded: no buttons until then, so nothing can miss "you stop being friends".
  const relationWith = (row: FollowListPerson): FollowRelation | null =>
    mine ? relationInList(mine, userId, row, isMine && which === 'followers') : null;

  // "•••" on your own followers list: remove them, after asking.
  function openRemove(row: FollowListPerson) {
    const relation = relationWith(row);
    if (!relation) return;
    const follower = row.person;
    const friends = relation.kind === 'friends';
    // Your own account, as loaded for this screen (fresher), else as the app knows it.
    const mePrivate = (isMine && person ? person.is_private : profile?.is_private) === true;
    showOptions({
      title: `Remove @${follower.username}?`,
      message: removeFollowerWords(friends, mePrivate),
      options: [
        {
          label: 'Remove follower',
          destructive: true,
          onPress: async () => {
            try {
              await removeFollower(userId, follower.id, relation);
              showToast(`Removed @${follower.username} from your followers`);
              changed();
            } catch (error) {
              Alert.alert('Oops', friendlyError(error));
            }
          },
        },
      ],
    });
  }

  const name = person ? `@${person.username}` : '';
  const emptyWords =
    which === 'followers'
      ? { title: 'No followers yet', message: isMine ? 'When people follow you, they show up here.' : `Nobody follows ${name || 'them'} yet.` }
      : { title: 'Not following anyone yet', message: isMine ? 'People you follow show up here.' : `${name || 'They'} doesn't follow anyone yet.` };

  return (
    <View style={styles.fill}>
      <ScreenHeader title={name} />
      <View style={styles.tabs} accessibilityRole="tablist">
        {TABS.map((tab) => {
          const selected = tab.key === which;
          return (
            <Bouncy
              key={tab.key}
              style={[styles.pill, selected && styles.pillOn]}
              pressScale={0.94}
              hitSlop={HIT_SLOP}
              onPress={() => pick(tab.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              aria-selected={selected}
              accessibilityLabel={tab.label}>
              <Text style={[styles.pillText, selected && styles.pillTextOn]} numberOfLines={1} maxFontSizeMultiplier={1.3}>
                {tab.label}
              </Text>
            </Bouncy>
          );
        })}
      </View>
      {failed && !shown ? (
        <EmptyState emoji="📶" title="Couldn't load this list" message="Check your connection and try again." />
      ) : !shown ? (
        <ActivityIndicator color={colors.accent} size="large" style={styles.loading} accessibilityLabel="Loading" />
      ) : !shown.allowed ? (
        <EmptyState emoji="🔒" title="Only friends can see this" message={`Follow ${name || 'them'} and follow each other to see who they know.`} />
      ) : (
        <FlatList
          data={shown.people}
          keyExtractor={(row) => row.person.id}
          contentContainerStyle={styles.content}
          onEndReached={loadMore}
          onEndReachedThreshold={0.5}
          ListEmptyComponent={<EmptyState emoji="👥" title={emptyWords.title} message={emptyWords.message} />}
          ListFooterComponent={loadingMore ? <ActivityIndicator color={colors.accent} style={styles.more} /> : undefined}
          renderItem={({ item }) => {
            const relation = relationWith(item);
            return (
              <PersonRow
                person={item.person}
                right={
                  item.person.id === userId || !relation ? undefined : (
                    <View style={styles.right}>
                      <FollowButton person={item.person} relation={relation} onChanged={changed} small />
                      {isMine && which === 'followers' ? (
                        <Pressable
                          onPress={() => openRemove(item)}
                          hitSlop={6}
                          style={({ pressed }) => [styles.dots, pressed && styles.pressed]}
                          accessibilityRole="button"
                          accessibilityLabel={`More for @${item.person.username}: remove follower`}>
                          <Ionicons name="ellipsis-horizontal" size={20} color={colors.textMuted} />
                        </Pressable>
                      ) : null}
                    </View>
                  )
                }
              />
            );
          }}
        />
      )}
    </View>
  );
}

// What "Remove follower" says. A public account's "Everyone" posts can be seen by anyone logged in, so removing a
// follower only stops your stories there – say so, so nobody thinks their posts are hidden from that person now.
export function removeFollowerWords(friends: boolean, mePrivate: boolean): string {
  const start = friends
    ? "They won't be told. You follow each other, so you stop being friends too: no more chats or peeks."
    : "They won't be told.";
  if (mePrivate) return friends ? start : `${start} They won't see your posts and stories for followers any more.`;
  return `${start} They won't see your stories for followers any more. Your account is public, so anyone can still see your posts for Everyone – make your account private or block them to stop that.`;
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  // With very big text the pills go onto a second line instead of being cut off.
  tabs: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingBottom: space.md,
  },
  pill: {
    minHeight: 36,
    paddingHorizontal: space.lg,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.card,
  },
  pillOn: {
    backgroundColor: pill.bg,
  },
  pillText: {
    ...font.body,
    color: colors.textMuted,
    fontWeight: '700',
  },
  pillTextOn: {
    color: pill.text,
  },
  loading: {
    marginTop: space.xl,
  },
  content: {
    padding: space.lg,
    gap: space.sm,
  },
  more: {
    marginVertical: space.lg,
  },
  // At most a bit over half the row, so the name always keeps room (a small phone, or big text): the Follow
  // button then gets narrower instead (its title ends in "…").
  right: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    flexShrink: 1,
    maxWidth: '55%',
  },
  // 32 wide plus 6 all around: 44 points for your finger.
  dots: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.6,
  },
});
