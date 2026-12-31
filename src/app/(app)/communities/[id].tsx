import Ionicons from '@expo/vector-icons/Ionicons';
import { RICH_LIST_SHOWN } from '@/lib/richList';
import * as Haptics from 'expo-haptics';
import * as ImagePicker from 'expo-image-picker';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CommunityPicture } from '@/components/communities/CommunityPicture';
import { CommunityPostCard } from '@/components/communities/CommunityPostCard';
import { usePostActions } from '@/components/communities/usePostActions';
import { EmptyState } from '@/components/EmptyState';
import { useOverlays } from '@/components/Overlays';
import { RoundIconButton, ScreenHeader } from '@/components/ScreenHeader';
import { PillButton } from '@/components/ui/PillButton';
import { useMe } from '@/lib/auth';
import { useCoinsHere } from '@/lib/coins';
import {
  deleteCommunity,
  fetchCommunity,
  fetchCommunityPosts,
  fetchMyCommunityLikes,
  joinCommunity,
  leaveCommunity,
  setCommunityPhoto,
  topicLabel,
  type Community,
  type CommunityPost,
  type CommunityRole,
  COMMUNITIES_SHOWN,
} from '@/lib/communities';
import { friendlyError } from '@/lib/errors';
import { colors, font, space } from '@/theme';

type Sort = 'new' | 'top';

// A community's page: its name, @handle, topic, description and members, a Join / Joined button, then its posts
// (Newest or Top) like a timeline. Members get a round + button to post. The ••• menu has Members, and for the owner
// and mods Add people, Moderators, Change picture and Edit; Delete (owner) or Leave.
// The owner and mods can also tap the community's picture to change it.
function CommunityScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { userId } = useMe();
  const { showOptions, showToast } = useOverlays();
  const insets = useSafeAreaInsets();
  // 👑 The rich list row is only there when this server has coins.
  const coinsHere = useCoinsHere();
  const [community, setCommunity] = useState<Community | null | undefined>(undefined);
  const [role, setRole] = useState<CommunityRole | null>(null);
  const [sort, setSort] = useState<Sort>('new');
  const [posts, setPosts] = useState<CommunityPost[] | null>(null);
  const [liked, setLikedSet] = useState<Set<string>>(new Set());
  const [more, setMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [joining, setJoining] = useState(false);
  // A new picture being saved (shown straight away).
  const [newPicture, setNewPicture] = useState<string | null>(null);
  // Only the newest load's answer is used (switching Newest/Top quickly sends two).
  const asked = useRef(0);

  const load = useCallback(
    async (which: Sort) => {
      const ask = ++asked.current;
      try {
        const [found, list] = await Promise.all([fetchCommunity(id, userId), fetchCommunityPosts(id, which)]);
        if (ask !== asked.current) return;
        setCommunity(found.community);
        setRole(found.role);
        setPosts(list);
        setMore(which === 'new' && list.length >= 30);
        setProblem(null);
        const likes = await fetchMyCommunityLikes(userId, list.map((p) => p.id));
        if (ask === asked.current) setLikedSet(likes);
      } catch (error) {
        if (ask === asked.current) setProblem(friendlyError(error));
      }
    },
    [id, userId],
  );

  // Loads when the page opens and each time you come back to it (after posting, for example).
  useFocusEffect(
    useCallback(() => {
      void load(sort);
    }, [load, sort]),
  );

  async function loadMore() {
    if (!more || loadingMore || sort !== 'new' || !posts?.length) return;
    setLoadingMore(true);
    try {
      const next = await fetchCommunityPosts(id, 'new', posts[posts.length - 1].created_at);
      setPosts((current) => [...(current ?? []), ...next.filter((p) => !current?.some((c) => c.id === p.id))]);
      setMore(next.length >= 30);
      const likes = await fetchMyCommunityLikes(userId, next.map((p) => p.id));
      setLikedSet((current) => new Set([...current, ...likes]));
    } catch (error) {
      showToast(friendlyError(error));
    } finally {
      setLoadingMore(false);
    }
  }

  const actions = usePostActions({
    me: userId,
    role,
    update: (postId, change) => setPosts((current) => current?.map((p) => (p.id === postId ? change(p) : p)) ?? null),
    removed: (postId) => setPosts((current) => current?.filter((p) => p.id !== postId) ?? null),
    setLiked: (postId, on) =>
      setLikedSet((current) => {
        const next = new Set(current);
        if (on) next.add(postId);
        else next.delete(postId);
        return next;
      }),
  });

  async function join() {
    if (!community) return;
    setJoining(true);
    try {
      await joinCommunity(userId, community.id);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setRole('member');
      setCommunity({ ...community, member_count: community.member_count + 1 });
    } catch (error) {
      showToast(friendlyError(error));
    } finally {
      setJoining(false);
    }
  }

  function leave() {
    if (!community) return;
    showOptions({
      title: `Leave ${community.name}?`,
      options: [
        {
          label: 'Leave',
          destructive: true,
          onPress: () => {
            leaveCommunity(userId, community.id)
              .then(() => {
                setRole(null);
                setCommunity({ ...community, member_count: Math.max(0, community.member_count - 1) });
                showToast('You left');
              })
              .catch((error) => showToast(friendlyError(error)));
          },
        },
      ],
    });
  }

  function remove() {
    if (!community) return;
    showOptions({
      title: `Delete ${community.name}?`,
      message: 'Every post in it goes too. This can’t be undone.',
      options: [
        {
          label: 'Delete community',
          destructive: true,
          onPress: () => {
            deleteCommunity(userId, community.id)
              .then(() => {
                showToast('Community deleted');
                router.back();
              })
              .catch((error) => showToast(friendlyError(error)));
          },
        },
      ],
    });
  }

  const leads = role === 'owner' || role === 'mod';

  async function savePicture(localUri: string | null) {
    if (!community) return;
    setNewPicture(localUri);
    try {
      await setCommunityPhoto(userId, community.id, localUri);
      showToast(localUri ? 'New community picture 📷' : 'Picture removed');
      await load(sort);
    } catch (error) {
      Alert.alert('Could not change the picture', friendlyError(error));
    } finally {
      setNewPicture(null);
    }
  }

  async function pickPicture() {
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.9 });
    if (!result.canceled && result.assets[0]) await savePicture(result.assets[0].uri);
  }

  function pictureMenu() {
    if (!community || !leads) return;
    showOptions({
      title: 'Community picture',
      options: [
        { label: community.photo_path ? 'Change picture' : 'Add a picture', onPress: () => void pickPicture() },
        ...(community.photo_path ? [{ label: 'Remove picture', destructive: true, onPress: () => void savePicture(null) }] : []),
      ],
    });
  }

  function menu() {
    if (!community) return;
    showOptions({
      options: [
        { label: 'Members', onPress: () => router.push(`/communities/members/${community.id}`) },
        ...(leads
          ? [
              { label: 'Add people', onPress: () => router.push(`/communities/add/${community.id}`) },
              { label: 'Moderators', onPress: () => router.push({ pathname: '/communities/members/[id]', params: { id: community.id, mods: '1' } }) },
              { label: community.photo_path ? 'Change picture' : 'Add a picture', onPress: pictureMenu },
            ]
          : []),
        ...(leads ? [{ label: 'Edit community', onPress: () => router.push({ pathname: '/communities/new', params: { edit: community.id } }) }] : []),
        ...(role && role !== 'owner' ? [{ label: 'Leave community', destructive: true, onPress: leave }] : []),
        ...(role === 'owner' ? [{ label: 'Delete community', destructive: true, onPress: remove }] : []),
      ],
    });
  }

  if (community === null) {
    return (
      <View style={styles.fill}>
        <ScreenHeader title="Community" />
        <EmptyState emoji="💨" title="This community is gone" message="It was deleted." />
      </View>
    );
  }

  const header = community ? (
    <View>
      <View style={styles.info}>
        <View style={styles.titleRow}>
          <Pressable
            onPress={pictureMenu}
            disabled={!leads}
            accessibilityRole={leads ? 'button' : 'image'}
            accessibilityLabel={leads ? 'Change the community picture' : `${community.name}'s picture`}>
            <CommunityPicture name={community.name} path={community.photo_path} localUri={newPicture} size={56} />
            {leads ? (
              <View style={styles.cameraBadge}>
                <Ionicons name="camera" size={12} color={colors.onAccent} />
              </View>
            ) : null}
          </Pressable>
          <View style={styles.titleWords}>
            <Text style={styles.name} accessibilityRole="header">
              {community.name}
            </Text>
            <Text style={styles.meta}>
              @{community.handle} · {topicLabel(community.topic)}
            </Text>
          </View>
        </View>
        {community.description ? <Text style={styles.about}>{community.description}</Text> : null}
        <Pressable onPress={() => router.push(`/communities/members/${community.id}`)} accessibilityRole="button">
          <Text style={styles.meta}>
            <Text style={styles.strong}>{community.member_count}</Text> {community.member_count === 1 ? 'member' : 'members'}
            {role === 'owner' ? ' · You own it' : role === 'mod' ? ' · You’re a mod' : ''}
          </Text>
        </Pressable>
        {role ? null : <PillButton title="Join" onPress={join} loading={joining} style={styles.join} />}
        {/* 👑 Who gave away the most coins this week, among this community's members. */}
        {coinsHere && RICH_LIST_SHOWN ? (
          <Pressable
            onPress={() => router.push({ pathname: '/rich-list', params: { community: community.id } })}
            style={({ pressed }) => [styles.richList, pressed && styles.composePressed]}
            accessibilityRole="button"
            accessibilityLabel="Rich list of this community">
            <Text style={styles.richListText}>👑 Rich list</Text>
            <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
          </Pressable>
        ) : null}
      </View>
      <View style={styles.sorts} accessibilityRole="tablist">
        {(['new', 'top'] as const).map((key) => {
          const on = key === sort;
          return (
            <Pressable
              key={key}
              style={styles.sort}
              onPress={() => {
                if (on) return;
                Haptics.selectionAsync();
                setSort(key);
                setPosts(null);
              }}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}>
              <Text style={[styles.sortText, on && styles.sortTextOn]}>{key === 'new' ? 'Newest' : 'Top'}</Text>
              <View style={[styles.sortLine, on && styles.sortLineOn]} />
            </Pressable>
          );
        })}
      </View>
    </View>
  ) : undefined;

  return (
    <View style={styles.fill}>
      <ScreenHeader title={community?.name ?? ''} right={community ? <RoundIconButton icon="ellipsis-horizontal" label="Community options" onPress={menu} /> : undefined} />
      {community === undefined ? (
        problem ? (
          <EmptyState emoji="📶" title="Couldn’t load this" message={problem}>
            <PillButton title="Try again" onPress={() => void load(sort)} />
          </EmptyState>
        ) : (
          <ActivityIndicator color={colors.accent} style={styles.loading} />
        )
      ) : (
        <FlatList
          data={posts ?? []}
          keyExtractor={(post) => post.id}
          ListHeaderComponent={header}
          contentContainerStyle={{ paddingBottom: insets.bottom + space.xxl * 3 }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={async () => {
                setRefreshing(true);
                await load(sort);
                setRefreshing(false);
              }}
              tintColor={colors.accent}
            />
          }
          onEndReached={loadMore}
          onEndReachedThreshold={0.5}
          ListEmptyComponent={
            posts === null ? (
              <ActivityIndicator color={colors.accent} style={styles.loading} />
            ) : (
              <Text style={styles.empty}>{role ? 'No posts yet. Say hello!' : 'No posts yet. Join to post the first one.'}</Text>
            )
          }
          ListFooterComponent={loadingMore ? <ActivityIndicator color={colors.accent} style={styles.loading} /> : undefined}
          renderItem={({ item }) => (
            <CommunityPostCard
              post={item}
              liked={liked.has(item.id)}
              onOpen={() => router.push(`/communities/post/${item.id}`)}
              onLike={(on) => actions.like(item, on)}
              onMenu={() => actions.menu(item)}
              onPerson={() => actions.person(item)}
            />
          )}
        />
      )}
      {community && role ? (
        <Pressable
          onPress={() => router.push({ pathname: '/communities/compose', params: { community: community.id } })}
          style={({ pressed }) => [styles.compose, { bottom: insets.bottom + space.xl }, pressed && styles.composePressed]}
          accessibilityRole="button"
          accessibilityLabel="Write a post">
          <Ionicons name="add" size={28} color={colors.onAccent} />
        </Pressable>
      ) : null}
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
  info: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    paddingBottom: space.lg,
    gap: space.md,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  cameraBadge: {
    position: 'absolute',
    right: -4,
    bottom: -4,
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.accent,
    borderWidth: 2,
    borderColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  titleWords: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  name: {
    ...font.title,
    fontSize: 22,
  },
  meta: {
    ...font.body,
    color: colors.textMuted,
  },
  strong: {
    fontWeight: '700',
    color: colors.text,
  },
  about: {
    ...font.body,
    lineHeight: 21,
  },
  join: {
    alignSelf: 'flex-start',
    minWidth: 120,
  },
  richList: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.md,
    paddingVertical: space.md,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  richListText: {
    ...font.body,
    fontWeight: '600',
  },
  sorts: {
    flexDirection: 'row',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  sort: {
    flex: 1,
    alignItems: 'center',
    paddingTop: space.md,
  },
  sortText: {
    fontSize: 15,
    color: colors.textMuted,
    fontWeight: '500',
  },
  sortTextOn: {
    color: colors.text,
    fontWeight: '700',
  },
  sortLine: {
    marginTop: space.md,
    height: 4,
    width: 48,
    borderRadius: 2,
  },
  sortLineOn: {
    backgroundColor: colors.accent,
  },
  empty: {
    ...font.small,
    textAlign: 'center',
    padding: space.xl,
  },
  compose: {
    position: 'absolute',
    right: space.lg,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: colors.black,
    shadowOpacity: 0.3,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  composePressed: {
    opacity: 0.85,
  },
});

// 👥 Communities are hidden for now (COMMUNITIES_SHOWN in lib/communities.ts). While they are, this screen is never
// drawn: an old link that still leads here goes back to Home instead. Nothing is deleted – one switch brings it back.
export default function CommunityScreenRoute() {
  useEffect(() => {
    if (!COMMUNITIES_SHOWN) router.dismissTo('/');
  }, []);
  return COMMUNITIES_SHOWN ? <CommunityScreen /> : null;
}
