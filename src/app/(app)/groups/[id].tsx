import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import Animated, { ZoomIn } from 'react-native-reanimated';

import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { useOverlays } from '@/components/Overlays';
import { RoundIconButton, ScreenHeader } from '@/components/ScreenHeader';
import { StoryAvatar } from '@/components/StoryAvatar';
import { GroupPhotoButton } from '@/components/groups/GroupPhotoButton';
import { leaveOrDeleteOptions } from '@/components/groups/leaveOrDelete';
import { useMe } from '@/lib/auth';
import { DROPS_NEED_A_POST, postMedia, useDropStatus, useMyDrops } from '@/lib/drop';
import { friendlyError } from '@/lib/errors';
import { changeGroupPhoto, groupPhotoOptions } from '@/lib/groupPhoto';
import {
  counting,
  fetchGroup,
  fetchGroupDrops,
  memberName,
  nudge,
  removeFromGroup,
  stillToPost,
  waitingText,
  type GroupMember,
  type PeekGroup,
} from '@/lib/groups';
import { useMediaUrls } from '@/lib/media';
import type { Post } from '@/lib/types';
import { colors, font, gradients, radius, space } from '@/theme';

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

// One group: who has posted today's drop, a Nudge button for whoever hasn't, and everyone's drops. (They used to
// stay hidden until the whole group had posted; since 3 Dec 2026 nobody has to post to see – lib/drop.ts.)
export default function GroupScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { userId } = useMe();
  const { showOptions, showToast } = useOverlays();
  const { width } = useWindowDimensions();
  const drop = useDropStatus();

  const [group, setGroup] = useState<PeekGroup | null | undefined>(undefined);
  const [drops, setDrops] = useState<Post[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [nudged, setNudged] = useState<Set<string>>(new Set());
  const myDrops = useMyDrops(userId, group);
  // false once this screen is closed (a new group photo that finishes later then says nothing).
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  const load = useCallback(async () => {
    const loaded = await fetchGroup(id);
    const posts = loaded
      ? await fetchGroupDrops(loaded.members.map((member) => member.postId).filter((postId): postId is string => !!postId))
      : [];
    return { loaded, posts };
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      load()
        .then(({ loaded, posts }) => {
          if (cancelled) return;
          setGroup(loaded);
          setDrops(posts);
        })
        .catch(() => !cancelled && setGroup((current) => current ?? null));
      return () => {
        cancelled = true;
      };
    }, [load]),
  );

  async function refresh() {
    setRefreshing(true);
    try {
      const { loaded, posts } = await load();
      if (!open.current) return;
      setGroup(loaded);
      setDrops(posts);
    } catch {
      // keep what we have
    }
    if (open.current) setRefreshing(false);
  }

  const members = group ? counting(group) : [];
  const missing = group ? stillToPost(group) : [];
  const complete = !!group && missing.length === 0;
  const iPosted = members.some((member) => member.userId === userId && member.posted);
  const postsByUser = new Map(drops.map((post) => [post.user_id, post]));

  // Everyone's in: a happy buzz as the drops are revealed.
  useEffect(() => {
    if (complete) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  }, [complete]);

  const files = (post: Post) => postMedia(post, userId, myDrops);
  const urls = useMediaUrls(drops.map((post) => files(post).still).filter((path): path is string => !!path));

  async function sendNudge(member: GroupMember) {
    try {
      await nudge(id, member.userId);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      setNudged((current) => new Set(current).add(member.userId));
      showToast(`Nudged ${memberName(member, userId)} 👉`);
    } catch (error) {
      Alert.alert('Could not nudge', friendlyError(error));
    }
  }

  function confirm(title: string, message: string, action: string, run: () => Promise<void>) {
    Alert.alert(title, message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: action,
        style: 'destructive',
        onPress: async () => {
          try {
            await run();
          } catch (error) {
            Alert.alert('Something went wrong', friendlyError(error));
          }
        },
      },
    ]);
  }

  function openMenu() {
    if (!group) return;
    showOptions({
      options: [
        { label: 'Edit group (name, add friends)', onPress: () => router.push({ pathname: '/groups/new', params: { group: id } }) },
        // 🚪 Leave / 🗑️ Delete (who may delete: the person who made it, or whoever is the only one left).
        ...leaveOrDeleteOptions(group, userId, showToast),
      ],
    });
  }

  // 📷 Tap the group's picture: choose one – or, when it has one, choose another or remove it. Any member may (the
  // server's rule, set_group_photo – lib/groupPhoto.ts), and only members can open this screen.
  function photoMenu() {
    if (!group) return;
    const handlers = {
      showToast,
      stillHere: () => open.current,
      onChanged: () => {
        void refresh();
      },
    };
    if (!group.photo_path) {
      void changeGroupPhoto(userId, group.id, handlers);
      return;
    }
    showOptions({ title: group.name, options: groupPhotoOptions(userId, group, handlers) });
  }

  // The person who made the group can take people out of it (hold down on them).
  function memberMenu(member: GroupMember) {
    if (!group || group.created_by !== userId || member.userId === userId) return;
    const name = memberName(member, userId);
    showOptions({
      options: [
        {
          label: `Remove ${name} from the group`,
          destructive: true,
          onPress: () =>
            confirm(`Remove ${name}?`, `${name} won't be in ${group.name} any more.`, 'Remove', async () => {
              await removeFromGroup(id, member.userId);
              setGroup({ ...group, members: group.members.filter((m) => m.userId !== member.userId) });
            }),
        },
      ],
    });
  }

  if (group === undefined) {
    return (
      <View style={styles.fill}>
        <ScreenHeader title="Group" />
        <ActivityIndicator style={styles.loading} color={colors.accent} />
      </View>
    );
  }
  if (group === null) {
    return (
      <View style={styles.fill}>
        <ScreenHeader title="Group" />
        <EmptyState emoji="💨" title="This group is gone" message="It was deleted, or you're not in it any more." />
      </View>
    );
  }

  const tileWidth = (width - space.lg * 2 - space.md) / 2;
  const posted = members.length - missing.length;
  const canNudge = drop.kind !== 'waiting';

  return (
    <View style={styles.fill}>
      <ScreenHeader
        title={group.name}
        right={<RoundIconButton icon="ellipsis-horizontal" label="Group options" onPress={openMenu} />}
      />
      <Pressable
        style={styles.chatButton}
        onPress={() => router.push(`/groups/chat/${group.id}`)}
        accessibilityRole="button"
        accessibilityLabel="Open the group chat">
        <Text style={styles.chatButtonText}>💬 Group chat</Text>
      </Pressable>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} />}>
        {/* The group's photo: tap to add or change it (any member can). It scrolls away with the page, so small
            phones keep room for the rest. */}
        <GroupPhotoButton
          name={group.name}
          photoPath={group.photo_path}
          caption={group.photo_path ? 'Change photo' : 'Add a group photo'}
          label={group.photo_path ? 'Change the group photo' : 'Add a group photo'}
          onPress={photoMenu}
          size={72}
        />
        {/* Today's status: who we're waiting on, and how far along the group is. */}
        <LinearGradient colors={gradients.brand} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.status}>
          <Text style={styles.statusTitle}>{waitingText(group, userId)}</Text>
          <View style={styles.progress}>
            <View style={[styles.progressFill, { width: `${(posted / Math.max(1, members.length)) * 100}%` }]} />
          </View>
          <Text style={styles.statusText}>
            {complete
              ? "Today's drops are out – have a look!"
              : `${posted} of ${members.length} posted today.${DROPS_NEED_A_POST ? ' Drops stay hidden until everyone has.' : ''}`}
          </Text>
          {!iPosted ? (
            drop.kind === 'waiting' ? (
              <Text style={styles.statusHint}>⏰ Today&apos;s drop is at {clock(drop.at.toISOString())}</Text>
            ) : (
              <Button
                title="Post my drop"
                icon="camera"
                variant="secondary"
                onPress={() => router.push({ pathname: '/camera', params: { drop: '1' } })}
              />
            )
          ) : null}
        </LinearGradient>

        <Text style={styles.sectionTitle}>Today</Text>
        <View style={styles.members}>
          {group.members.map((member) => {
            const isMe = member.userId === userId;
            const name = isMe ? 'You' : memberName(member, userId);
            return (
              <Pressable
                key={member.userId}
                style={styles.member}
                onPress={() => router.push(`/profile/${member.userId}`)}
                onLongPress={() => memberMenu(member)}>
                <StoryAvatar
                  person={member.profile}
                  size={40}
                  onPress={() => router.push(`/profile/${member.userId}`)}
                  onLongPress={() => memberMenu(member)}
                />
                <View style={styles.memberText}>
                  <Text style={styles.memberName} numberOfLines={1}>
                    {name}
                  </Text>
                  <Text style={[styles.memberStatus, member.posted && styles.memberPosted]}>
                    {member.late
                      ? 'Joins in from tomorrow'
                      : member.posted && member.postedAt
                        ? `✅ Posted at ${clock(member.postedAt)}`
                        : '⏳ Not yet'}
                  </Text>
                </View>
                {!isMe && !member.posted && !member.late && canNudge ? (
                  nudged.has(member.userId) ? (
                    <Text style={styles.nudgedText}>Nudged 👋</Text>
                  ) : (
                    <Button title="Nudge" icon="hand-left" small onPress={() => sendNudge(member)} />
                  )
                ) : null}
              </Pressable>
            );
          })}
        </View>

        <Text style={styles.sectionTitle}>Today&apos;s drops</Text>
        <View style={styles.grid}>
          {members.map((member, index) => {
            const post = postsByUser.get(member.userId);
            const name = member.userId === userId ? 'You' : memberName(member, userId);
            const size = { width: tileWidth, height: tileWidth * 1.33 };
            if (!member.posted) {
              return (
                <View key={member.userId} style={[styles.tile, styles.emptyTile, size]}>
                  <Text style={styles.tileEmoji}>⏳</Text>
                  <Text style={styles.tileName} numberOfLines={1}>
                    {name}
                  </Text>
                </View>
              );
            }
            if (!post) {
              // They posted, but their posts are private to their friends.
              return (
                <View key={member.userId} style={[styles.tile, styles.emptyTile, size]}>
                  <Text style={styles.tileEmoji}>🔒</Text>
                  <Text style={styles.tileName} numberOfLines={1}>
                    {name} posted
                  </Text>
                </View>
              );
            }
            const media = files(post);
            const uri = media.still ? urls[media.still] : undefined;
            return (
              <Animated.View
                key={member.userId}
                entering={complete ? ZoomIn.delay(index * 120).springify().damping(12) : undefined}>
                <Pressable
                  style={[styles.tile, size]}
                  disabled={media.locked}
                  onPress={() => router.push(`/post/${post.id}`)}
                  accessibilityLabel={media.locked ? `${name}'s drop (hidden)` : `Open ${name}'s drop`}>
                  {uri ? (
                    <Image
                      source={{ uri, cacheKey: media.still ?? undefined }}
                      style={StyleSheet.absoluteFill}
                      contentFit="cover"
                      blurRadius={media.locked ? 25 : 0}
                    />
                  ) : null}
                  {media.locked ? (
                    <View style={styles.hidden}>
                      <Text style={styles.tileEmoji}>🙈</Text>
                    </View>
                  ) : post.media_type === 'video' ? (
                    <Text style={styles.play}>▶</Text>
                  ) : null}
                  <LinearGradient colors={['transparent', 'rgba(0,0,0,0.7)']} style={styles.tileShade} />
                  <Text style={[styles.tileName, styles.tileLabel]} numberOfLines={1}>
                    {name}
                  </Text>
                </Pressable>
              </Animated.View>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  chatButton: {
    marginHorizontal: space.lg,
    marginBottom: space.sm,
    paddingVertical: space.md,
    borderRadius: radius.pill,
    alignItems: 'center',
    backgroundColor: colors.card,
  },
  chatButtonText: {
    ...font.body,
    fontWeight: '900',
  },
  fill: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  loading: {
    marginTop: space.xxl,
  },
  content: {
    padding: space.lg,
    gap: space.lg,
    paddingBottom: space.xxl * 2,
  },
  status: {
    borderRadius: radius.lg,
    padding: space.lg,
    gap: space.md,
  },
  statusTitle: {
    ...font.heading,
    color: colors.white,
  },
  progress: {
    height: 10,
    borderRadius: 5,
    backgroundColor: 'rgba(255,255,255,0.3)',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 5,
    backgroundColor: colors.white,
  },
  statusText: {
    color: 'rgba(255,255,255,0.9)',
    fontSize: 14,
    fontWeight: '600',
  },
  statusHint: {
    color: colors.white,
    fontWeight: '800',
  },
  sectionTitle: {
    ...font.label,
    textTransform: 'uppercase',
    marginBottom: -space.sm,
  },
  members: {
    gap: space.sm,
  },
  member: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.card,
    padding: space.md,
    borderRadius: radius.md,
  },
  memberText: {
    flex: 1,
  },
  memberName: {
    ...font.body,
    fontWeight: '800',
  },
  memberStatus: {
    ...font.small,
  },
  memberPosted: {
    color: colors.green,
    fontWeight: '700',
  },
  nudgedText: {
    ...font.small,
    fontWeight: '800',
    color: colors.pink,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.md,
  },
  tile: {
    borderRadius: radius.lg,
    overflow: 'hidden',
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyTile: {
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: colors.border,
    gap: space.sm,
  },
  hidden: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.overlay,
  },
  tileEmoji: {
    fontSize: 36,
  },
  play: {
    color: colors.white,
    fontSize: 32,
  },
  tileShade: {
    ...StyleSheet.absoluteFill,
    top: '60%',
  },
  tileName: {
    ...font.small,
    color: colors.text,
    fontWeight: '800',
    paddingHorizontal: space.sm,
  },
  tileLabel: {
    position: 'absolute',
    left: space.sm,
    bottom: space.sm,
    color: colors.white,
  },
});
