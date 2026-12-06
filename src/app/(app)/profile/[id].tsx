import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { FriendActions } from '@/components/FriendActions';
import { FriendButton } from '@/components/FriendButton';
import { HitUpButton } from '@/components/HitUpButton';
import { useOverlays } from '@/components/Overlays';
import { PlusBadge } from '@/components/PlusBadge';
import { PostGrid } from '@/components/PostGrid';
import { ProfilePhotoZoom, zoomBuzz } from '@/components/ProfilePhotoZoom';
import { BrandIconButton, RoundIconButton, ScreenHeader } from '@/components/ScreenHeader';
import { SocialPills } from '@/components/SocialPills';
import { SongCard } from '@/components/SongCard';
import { StoryAvatar } from '@/components/StoryAvatar';
import { useMe } from '@/lib/auth';
import { pinBestie, TOO_MANY_BESTIES, unpinBestie, useBesties } from '@/lib/besties';
import { friendlyError } from '@/lib/errors';
import { fetchRelation, type Relation } from '@/lib/friends';
import { recordProfileView } from '@/lib/insights';
import { fetchUserPosts } from '@/lib/posts';
import { fetchProfile, fetchProfileStats, type ProfileStats } from '@/lib/profiles';
import { fetchSocials, socialPills, type ProfileSocials } from '@/lib/socials';
import { profileSong } from '@/lib/songs';
import { fetchStoryRing } from '@/lib/stories';
import type { StoryBadge } from '@/lib/storyRings';
import type { Post, Profile } from '@/lib/types';
import { useSafetyActions } from '@/lib/useSafetyActions';
import { colors, font, radius, space } from '@/theme';

type Loaded = {
  profile: Profile | null;
  stats: ProfileStats;
  posts: Post[];
  relation: Relation;
  // Their story up right now that you can see (tap their picture to watch it); null if none.
  story: StoryBadge | null;
};

export default function ProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { userId } = useMe();
  const isMe = id === userId;
  const { showOptions, showToast } = useOverlays();
  const { report, confirmBlock } = useSafetyActions();

  const [data, setData] = useState<Loaded | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // 🔍 The profile picture shown big (tap or press and hold it).
  const [photoOpen, setPhotoOpen] = useState(false);
  const openPhoto = () => {
    zoomBuzz();
    setPhotoOpen(true);
  };

  // 👀 Profile views: opening someone else's profile counts as a visit (the server keeps at most one an hour).
  useEffect(() => {
    if (!isMe && id) recordProfileView(id);
  }, [id, isMe]);

  const load = useCallback(async () => {
    try {
      const [profile, stats, posts, relation, story] = await Promise.all([
        fetchProfile(id),
        fetchProfileStats(id),
        fetchUserPosts(id),
        isMe ? Promise.resolve<Relation>({ kind: 'none' }) : fetchRelation(userId, id),
        fetchStoryRing(userId, id).catch(() => null),
      ]);
      setData({
        profile,
        stats,
        posts,
        relation,
        story: story && story.stories.length > 0 ? { allSeen: story.allSeen, closeFriends: story.closeFriends } : null,
      });
    } catch (error) {
      console.warn('Could not load profile', error);
      setData(
        (previous) =>
          previous ?? { profile: null, stats: { posts: 0, friends: 0 }, posts: [], relation: { kind: 'none' }, story: null },
      );
    }
  }, [id, isMe, userId]);

  // Reload every time this screen comes into view (e.g. after posting or editing).
  useFocusEffect(
    useCallback(() => {
      load();
    }, [load]),
  );

  // 🔗 Their social links (Snapchat, Instagram, TikTok). The server only sends them to their friends – and to
  // themselves – so for everyone else this stays empty. Loaded on its own, so it never holds the profile up.
  const [socialsFor, setSocialsFor] = useState<{ id: string; socials: ProfileSocials | null } | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (!id) return;
      let live = true;
      fetchSocials(id)
        .then((found) => {
          if (live) setSocialsFor({ id, socials: found });
        })
        .catch((error) => console.warn('Could not load their social links', error));
      return () => {
        live = false;
      };
    }, [id]),
  );

  async function refresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  const profile = data?.profile ?? null;
  const song = profileSong(profile);
  // 💗 Your pinned besties (only you see them).
  const besties = useBesties(userId);
  // 🔗 Only for the person this screen is showing right now (never someone else's from a moment ago).
  const socials = socialsFor?.id === id ? socialsFor.socials : null;

  // 💗 Pin or unpin them as a bestie (friends only; private – they are never told). From the small "Bestie" button
  // and from the ••• menu.
  const isBestie = !!profile && besties.ids.includes(profile.id);
  async function toggleBestie() {
    if (!profile) return;
    try {
      if (isBestie) {
        await unpinBestie(userId, profile.id);
        showToast('Unpinned');
      } else {
        await pinBestie(userId, profile.id);
        showToast('💗 Pinned – their newest post shows first on Home. Only you can see this.');
      }
    } catch (error) {
      const words = friendlyError(error);
      if (words.includes(TOO_MANY_BESTIES)) {
        Alert.alert('3 besties is the most', 'Unpin one first, then pin someone new.', [
          { text: 'Not now', style: 'cancel' },
          { text: 'My besties', onPress: () => router.push('/besties') },
        ]);
      } else {
        Alert.alert('Could not update', words);
      }
    }
  }

  function openMenu() {
    if (!profile) return;
    // Nothing about besties until the server has them.
    const bestieOption =
      besties.available && data?.relation.kind === 'friends'
        ? [{ label: isBestie ? '💔 Unpin bestie' : '💗 Pin as bestie', onPress: toggleBestie }]
        : [];
    showOptions({
      title: `@${profile.username}`,
      options: [
        ...bestieOption,
        {
          label: 'Report',
          onPress: () => report({ user: profile, contentType: 'user', contentId: profile.id }),
        },
        { label: 'Block', destructive: true, onPress: () => confirmBlock(profile) },
      ],
    });
  }

  // Top bar: back, @username, and – only on your own profile – the settings gear.
  const header = (
    <ScreenHeader
      title={profile ? `@${profile.username}` : ''}
      right={
        isMe ? (
          <BrandIconButton icon="settings-sharp" label="Settings" onPress={() => router.push('/settings')} />
        ) : profile ? (
          <RoundIconButton icon="ellipsis-horizontal" label="More" onPress={openMenu} />
        ) : null
      }
    />
  );

  if (!data) {
    return (
      <View style={styles.fill}>
        {header}
        <ActivityIndicator color={colors.accent} size="large" style={styles.loading} />
      </View>
    );
  }

  if (!profile) {
    return (
      <View style={styles.fill}>
        {header}
        <EmptyState emoji="🤷" title="This account isn't available" message="It may have been deleted." />
      </View>
    );
  }

  const isFriend = data.relation.kind === 'friends';
  const locked = !isMe && profile.is_private && !isFriend;

  const profileHeader = (
    <View style={styles.header}>
      <View style={styles.topRow}>
        {/* A glowing ring = they have a story up: tap to watch it (on your own, you can delete from there).
            No story: tap the picture to see it big. Press and hold always shows it big. */}
        <StoryAvatar
          person={profile}
          size={92}
          badge={data.story}
          onPress={openPhoto}
          onLongPress={openPhoto}
          label={`See ${isMe ? 'your' : `${profile.username}'s`} profile picture`}
        />
        <View style={styles.stats}>
          <Stat number={data.stats.posts} label={data.stats.posts === 1 ? 'Post' : 'Posts'} />
          <Pressable
            disabled={!isMe && !isFriend}
            onPress={() => router.push(isMe ? '/friends' : `/friends-of/${profile.id}`)}
            accessibilityLabel={isMe ? 'My friends' : `${profile.username}'s friends`}>
            <Stat number={data.stats.friends} label={data.stats.friends === 1 ? 'Friend' : 'Friends'} />
          </Pressable>
        </View>
      </View>

      <View style={styles.names}>
        <Text style={styles.displayName}>{profile.display_name || profile.username}</Text>
        <View style={styles.badges}>
          <Text style={styles.username}>@{profile.username}</Text>
          <PlusBadge userId={profile.id} />
          {profile.is_private ? <Text style={styles.badge}>🔒 Private</Text> : null}
          {isFriend ? <Text style={[styles.badge, styles.friendBadge]}>👯 Friends</Text> : null}
        </View>
        {profile.bio ? <Text style={styles.bio}>{profile.bio}</Text> : null}
        {/* 🔗 Their other apps – only sent to their friends (and to themselves). */}
        <SocialPills socials={socials} />
        {isMe && socials && !socials.shown && socialPills(socials).length > 0 ? (
          <Text style={styles.socialsHidden}>🙈 Hidden from your friends (Settings → Privacy &amp; safety)</Text>
        ) : null}
        {song ? (
          <SongCard
            song={song}
            right={isMe ? <Button title="Change" variant="secondary" small onPress={() => router.push('/song')} /> : undefined}
          />
        ) : isMe ? (
          <Button title="Add a profile song 🎵" variant="secondary" small onPress={() => router.push('/song')} />
        ) : null}
      </View>

      {isMe ? (
        <View style={styles.actions}>
          <Button
            title="Edit profile"
            icon="create-outline"
            variant="secondary"
            small
            style={styles.action}
            onPress={() => router.push('/edit-profile')}
          />
          <Button
            title="Friends"
            icon="people"
            variant="secondary"
            small
            style={styles.action}
            onPress={() => router.push('/friends')}
          />
          <Button title="Keeps" icon="albums" variant="secondary" small style={styles.action} onPress={() => router.push('/keeps')} />
        </View>
      ) : null}
      {isMe ? (
        <Button title="👀 Profile views" variant="secondary" small onPress={() => router.push('/profile-views')} />
      ) : data.relation.kind === 'friends' ? (
        // A friend: one tidy row of small buttons – Message, Bestie, Pull up, Friends.
        <FriendActions
          person={profile}
          linkId={data.relation.linkId}
          bestie={besties.available ? isBestie : undefined}
          onBestie={toggleBestie}
          onChanged={load}
        />
      ) : (
        // Not a friend (yet): add them, or hit up 👋.
        <View style={styles.personActions}>
          <FriendButton person={profile} relation={data.relation} onChanged={load} />
          <HitUpButton person={profile} onConnected={load} />
        </View>
      )}
    </View>
  );

  const empty = locked ? (
    <EmptyState
      emoji="🔒"
      title="This account is private"
      message={`Become friends with @${profile.username} to see their photos.`}
    />
  ) : isMe ? (
    <EmptyState
      emoji="🌵"
      title="Your grid is looking a little lonely"
      message={'Take a pic, then pick "Post to my profile" to fill it up.'}>
      <Button
        title="Take a photo"
        icon="camera"
        onPress={() => router.dismissTo({ pathname: '/', params: { page: 'camera' } })}
      />
    </EmptyState>
  ) : (
    <EmptyState emoji="🦥" title="Nothing here yet" message={`@${profile.username} hasn't posted anything. Poke them!`} />
  );

  return (
    <View style={styles.fill}>
      {header}
      <PostGrid
        posts={locked ? [] : data.posts}
        header={profileHeader}
        empty={empty}
        refreshing={refreshing}
        onRefresh={refresh}
      />
      <ProfilePhotoZoom person={profile} visible={photoOpen} onClose={() => setPhotoOpen(false)} />
    </View>
  );
}

function Stat({ number, label }: { number: number; label: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statNumber}>{number}</Text>
      <Text style={styles.statLabel}>{label}</Text>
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
  header: {
    padding: space.lg,
    gap: space.lg,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xl,
  },
  stats: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'space-around',
  },
  stat: {
    alignItems: 'center',
  },
  statNumber: {
    ...font.heading,
    fontSize: 22,
  },
  statLabel: {
    ...font.small,
  },
  names: {
    gap: space.xs,
  },
  displayName: {
    ...font.heading,
  },
  badges: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  username: {
    ...font.body,
    color: colors.textMuted,
    fontWeight: '700',
  },
  badge: {
    overflow: 'hidden',
    backgroundColor: colors.card,
    color: colors.text,
    fontSize: 12,
    fontWeight: '800',
    paddingHorizontal: space.sm,
    paddingVertical: 3,
    borderRadius: radius.pill,
  },
  friendBadge: {
    backgroundColor: colors.purple,
  },
  bio: {
    ...font.body,
    lineHeight: 22,
    marginTop: space.xs,
  },
  socialsHidden: {
    ...font.small,
  },
  actions: {
    flexDirection: 'row',
    gap: space.sm,
  },
  action: {
    flex: 1,
  },
  personActions: {
    gap: space.sm,
  },
});
