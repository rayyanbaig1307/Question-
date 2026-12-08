import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { EmptyState } from '@/components/EmptyState';
import { PlusBadge } from '@/components/PlusBadge';
import { PostTile } from '@/components/PostGrid';
import { ProfilePhotoZoom, zoomBuzz } from '@/components/ProfilePhotoZoom';
import { SocialPills } from '@/components/SocialPills';
import { SongCard } from '@/components/SongCard';
import { StoryAvatar } from '@/components/StoryAvatar';
import { CircleButton } from '@/components/ui/CircleButton';
import { PillButton } from '@/components/ui/PillButton';
import { TabHeader } from '@/components/ui/TabHeader';
import { useMe } from '@/lib/auth';
import { isDropLocked, visiblePath } from '@/lib/drop';
import { fetchMyProfileViews, type ProfileViews } from '@/lib/insights';
import { fetchKeeps, type Keep } from '@/lib/keeps';
import { useMediaUrls } from '@/lib/media';
import { hideMeCard, meCardHidden } from '@/lib/meCards';
import { fetchUserPosts } from '@/lib/posts';
import { fetchProfileStats, type ProfileStats } from '@/lib/profiles';
import { socialPills, socialsAvailable, type ProfileSocials } from '@/lib/socials';
import { profileSong } from '@/lib/songs';
import { fetchStoryRing } from '@/lib/stories';
import type { StoryBadge } from '@/lib/storyRings';
import type { Post } from '@/lib/types';
import { colors, font, pageBackground, space } from '@/theme';
import { useTabBarSpace } from './HomeTabBar';
import { GridTabs, type GridTab } from './me/GridTabs';
import { KeepTile } from './me/KeepTile';
import { countWords, MeStat } from './me/MeStat';
import { SocialsCard } from './me/SocialsCard';

// The space between the squares of the grid.
const GAP = 2;
// How much the page's own words may grow with the phone's big-text setting.
const BIG_TEXT_LIMIT = 1.4;

// One square of the grid: a post (Posts tab) or a keep (Keeps tab).
type Tile = { kind: 'post'; post: Post } | { kind: 'keep'; keep: Keep };

// ---------------------------------------------------------------------------
// The Me tab: your own profile.
// At the top: Add friends and Settings. Then your picture (with your story ring), your numbers (posts, friends,
// and profile views when you share them), your name, @username and bio, "Share profile" and Edit, your social
// links (or a tip to add them), your profile song, and a grid of your Posts or your Keeps.
// `visible`: the home screen is showing and this is the page you're on. Nothing loads, and no song plays,
// while it isn't. `onCamera`: goes to the camera tab ("Take a photo" when your grid is empty).
// Friends' profiles (and the old way to open your own) stay on profile/[id].tsx.
// ---------------------------------------------------------------------------
export function MePage({ visible, onCamera }: { visible: boolean; onCamera: () => void }) {
  const { userId, profile, refreshProfile } = useMe();
  const tabSpace = useTabBarSpace();
  const { width } = useWindowDimensions();
  const size = (width - GAP * 2) / 3;

  // Each is null until the server has answered once. A load that fails keeps what is already on screen.
  const [stats, setStats] = useState<ProfileStats | null>(null);
  const [views, setViews] = useState<ProfileViews | null>(null);
  const [posts, setPosts] = useState<Post[] | null>(null);
  const [postsFailed, setPostsFailed] = useState(false);
  const [keeps, setKeeps] = useState<Keep[] | null>(null);
  const [keepsFailed, setKeepsFailed] = useState(false);
  // Your story that is up right now (your picture gets a ring – tap it to watch); null if none.
  const [story, setStory] = useState<StoryBadge | null>(null);
  // Your social links. null = not loaded, or this server has no social links (then there's no tip either).
  const [socials, setSocials] = useState<ProfileSocials | null>(null);
  // Did you close the "Add your Snap and Insta" tip on this phone? null = not known yet (the tip waits).
  const [tipClosed, setTipClosed] = useState<boolean | null>(null);
  // Posts or Keeps under your profile. Remembered while the page stays open.
  const [tab, setTab] = useState<GridTab>('posts');
  const [refreshing, setRefreshing] = useState(false);
  // 🔍 Your profile picture shown big (tap or press and hold it).
  const [photoOpen, setPhotoOpen] = useState(false);
  // 🎵 No sound from a hidden page. Each time you leave this page (another tab, or a screen opens on top), the song
  // card is swapped for a fresh copy of itself: the old one lets go of its player, so a playing preview stops.
  // The card stays in its place. `songTake` is the copy's number; `wasVisible` is what `visible` was last time.
  const [songTake, setSongTake] = useState(0);
  const [wasVisible, setWasVisible] = useState(visible);
  if (visible !== wasVisible) {
    setWasVisible(visible);
    if (!visible) setSongTake((take) => take + 1);
  }

  // Each load gets a number: an answer that comes in after a newer load started is left out.
  const asked = useRef(0);
  const loadPage = useCallback(() => {
    const ticket = ++asked.current;
    const newest = () => ticket === asked.current;
    return Promise.all([
      fetchProfileStats(userId)
        .then((found) => newest() && setStats(found))
        .catch((error) => console.warn('Could not load your numbers', error)),
      // Never throws: null = can't be loaded right now (the number on screen stays as it was).
      fetchMyProfileViews().then((found) => {
        if (newest() && found) setViews(found);
      }),
      fetchUserPosts(userId)
        .then((found) => {
          if (!newest()) return;
          setPosts(found);
          setPostsFailed(false);
        })
        .catch((error) => {
          console.warn('Could not load your posts', error);
          if (newest()) setPostsFailed(true);
        }),
      fetchStoryRing(userId, userId)
        .then((ring) => {
          if (newest()) setStory(ring && ring.stories.length > 0 ? { allSeen: ring.allSeen, closeFriends: ring.closeFriends } : null);
        })
        .catch(() => {}),
      socialsAvailable(userId)
        .then((found) => newest() && setSocials(found))
        .catch((error) => console.warn('Could not load your social links', error)),
      meCardHidden(userId, 'socials').then((closed) => newest() && setTipClosed(closed)),
    ]);
  }, [userId]);

  // Your keeps are only loaded when the Keeps tab is open.
  const askedKeeps = useRef(0);
  const loadKeeps = useCallback(() => {
    const ticket = ++askedKeeps.current;
    return fetchKeeps(userId)
      .then((found) => {
        if (ticket !== askedKeeps.current) return;
        setKeeps(found);
        setKeepsFailed(false);
      })
      .catch((error) => {
        console.warn('Could not load your keeps', error);
        if (ticket === askedKeeps.current) setKeepsFailed(true);
      });
  }, [userId]);

  // Load each time you come to this page (e.g. back from Edit profile, or after posting).
  useEffect(() => {
    if (!visible) return;
    void loadPage();
  }, [visible, loadPage]);

  useEffect(() => {
    if (!visible || tab !== 'keeps') return;
    void loadKeeps();
  }, [visible, tab, loadKeeps]);

  // Pull down: everything again, your name and bio too.
  const pullToRefresh = async () => {
    setRefreshing(true);
    await Promise.all([loadPage(), tab === 'keeps' ? loadKeeps() : null, refreshProfile()]);
    setRefreshing(false);
  };

  const closeTip = () => {
    setTipClosed(true);
    void hideMeCard(userId, 'socials');
  };

  // The pictures for the squares. Your own posts are never locked (that is only for friends' drops).
  const postUrls = useMediaUrls(
    (posts ?? []).map((post) => visiblePath(post, userId, null)).filter((path): path is string => !!path),
  );
  const keepUrls = useMediaUrls((keeps ?? []).map((keep) => keep.poster_path ?? keep.media_path));
  const tiles = useMemo<Tile[]>(
    () =>
      tab === 'posts'
        ? (posts ?? []).map((post) => ({ kind: 'post', post }))
        : (keeps ?? []).map((keep) => ({ kind: 'keep', keep })),
    [tab, posts, keeps],
  );

  const header = (
    <TabHeader
      title="Me"
      right={
        <>
          <CircleButton icon="person-add-outline" label="Add friends" onPress={() => router.push('/add-friends')} />
          <CircleButton icon="settings-outline" label="Settings" onPress={() => router.push('/settings')} />
        </>
      }
    />
  );

  // Your profile can be missing for a moment while it loads.
  if (!profile) {
    return (
      <View style={styles.fill}>
        {header}
        <ActivityIndicator color={colors.accent} size="large" style={styles.spinner} accessibilityLabel="Loading your profile" />
      </View>
    );
  }

  const name = profile.display_name || profile.username;
  const song = profileSong(profile);
  const pills = socialPills(socials);
  // 👀 Only when it loaded and you share your profile views (otherwise you can't see yours either).
  const showViews = views !== null && views.sharing;
  const openPhoto = () => {
    zoomBuzz();
    setPhotoOpen(true);
  };

  const top = (
    <View>
      <View style={styles.profile}>
        <View style={styles.topRow}>
          {/* A ring = your story is up: tap to watch it. No story: tap to see your picture big. Press and hold
              always shows it big. */}
          <StoryAvatar
            person={profile}
            size={92}
            badge={story}
            onPress={openPhoto}
            onLongPress={openPhoto}
            label="See your profile picture"
          />
          {/* The word under each number fits it: "1 Post", "21 Posts" (and "Posts" while it loads). */}
          <View style={styles.stats}>
            <MeStat
              value={stats?.posts ?? null}
              word={stats?.posts === 1 ? 'Post' : 'Posts'}
              spoken={countWords(stats?.posts ?? null, 'post', 'posts')}
            />
            <MeStat
              value={stats?.friends ?? null}
              word={stats?.friends === 1 ? 'Friend' : 'Friends'}
              spoken={countWords(stats?.friends ?? null, 'friend', 'friends')}
              hint="Opens your friends"
              onPress={() => router.push('/friends')}
            />
            {showViews ? (
              <MeStat
                value={views.visits}
                word={views.visits === 1 ? 'View' : 'Views'}
                spoken={`${countWords(views.visits, 'profile view', 'profile views')} in the last 30 days`}
                hint="Opens your profile views"
                onPress={() => router.push('/profile-views')}
              />
            ) : null}
          </View>
        </View>

        <View style={styles.names}>
          <View style={styles.nameRow}>
            <Text style={styles.name} numberOfLines={2} maxFontSizeMultiplier={1.3} accessibilityRole="header">
              {name}
            </Text>
            {/* ⭐ Only when you really have Peekaboo+. */}
            <PlusBadge userId={userId} />
          </View>
          <Text style={styles.username} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
            @{profile.username}
            {profile.is_private ? ' · 🔒 Private' : ''}
          </Text>
          {profile.bio ? (
            <Text style={styles.bio} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
              {profile.bio}
            </Text>
          ) : null}
        </View>

        <View style={styles.buttons}>
          <PillButton
            title="Share profile"
            onPress={() => router.push('/invite-friends')}
            accessibilityHint="Shows your Peekaboo code and ways to send it"
            style={styles.share}
          />
          <CircleButton icon="create-outline" label="Edit profile" size={48} onPress={() => router.push('/edit-profile')} />
        </View>

        {/* 🔗 Your other apps. The server only shows them to your friends (and to you). */}
        <SocialPills socials={socials} />
        {socials && !socials.shown && pills.length > 0 ? (
          <Text style={styles.note} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
            {'🙈 Hidden from your friends (Settings → Privacy & safety)'}
          </Text>
        ) : null}
        {socials && pills.length === 0 && tipClosed === false ? (
          <SocialsCard onAdd={() => router.push('/edit-profile')} onHide={closeTip} />
        ) : null}

        {/* 🎵 Your profile song. Its preview only plays while you're on this page (see `songTake` above). */}
        {song ? (
          <SongCard
            key={songTake}
            song={song}
            right={
              <PillButton
                title="Change"
                tone="soft"
                small
                onPress={() => router.push('/song')}
                accessibilityLabel="Change your profile song"
                style={styles.change}
              />
            }
          />
        ) : (
          <PillButton title="Add a profile song 🎵" tone="soft" onPress={() => router.push('/song')} />
        )}
      </View>

      <GridTabs tab={tab} onChange={setTab} />
      {tab === 'keeps' && keeps && keeps.length > 0 ? (
        <Text style={styles.keepsHint} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          Only you can see these. Tap one to save it to Photos or post it.
        </Text>
      ) : (
        <View style={styles.gridTop} />
      )}
    </View>
  );

  const list = tab === 'posts' ? posts : keeps;
  const failed = tab === 'posts' ? postsFailed : keepsFailed;
  const empty =
    list === null ? (
      failed ? (
        <Text style={styles.problem} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          {tab === 'posts' ? "Couldn't load your posts." : "Couldn't load your keeps."} Pull down to try again.
        </Text>
      ) : (
        <ActivityIndicator color={colors.accent} style={styles.spinner} />
      )
    ) : tab === 'posts' ? (
      <EmptyState
        emoji="🌵"
        title="Your grid is looking a little lonely"
        message={'Take a pic, then pick "Post to my profile" to fill it up.'}>
        <PillButton title="Take a photo" icon="camera" onPress={onCamera} />
      </EmptyState>
    ) : (
      <EmptyState
        emoji="📦"
        title="Nothing kept yet"
        message="In the editor, tap the ⬇️ button to keep a photo or video with all its stickers and filters. Only you can see your keeps."
      />
    );

  return (
    <View style={styles.fill}>
      {header}
      <FlatList
        data={tiles}
        keyExtractor={(tile) => (tile.kind === 'post' ? `post-${tile.post.id}` : `keep-${tile.keep.id}`)}
        numColumns={3}
        columnWrapperStyle={styles.row}
        ListHeaderComponent={top}
        ListEmptyComponent={empty}
        contentContainerStyle={{ paddingBottom: tabSpace + space.lg }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pullToRefresh} tintColor={colors.accent} />}
        renderItem={({ item }) =>
          item.kind === 'post' ? (
            <PostTile
              item={item.post}
              size={size}
              uri={postUrls[visiblePath(item.post, userId, null) ?? '']}
              locked={isDropLocked(item.post, userId, null)}
            />
          ) : (
            <KeepTile keep={item.keep} size={size} uri={keepUrls[item.keep.poster_path ?? item.keep.media_path]} />
          )
        }
      />
      <ProfilePhotoZoom person={profile} visible={photoOpen} onClose={() => setPhotoOpen(false)} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: pageBackground,
  },
  spinner: {
    marginTop: space.xxl,
  },
  profile: {
    paddingHorizontal: space.lg,
    paddingBottom: space.lg,
    gap: space.lg,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
  },
  // The numbers share the room beside the picture (also on a 320-wide phone).
  stats: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
  },
  names: {
    gap: space.xs,
  },
  // The Plus badge goes onto the next line when a long name needs the room.
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  name: {
    ...font.title,
    fontSize: 26,
    flexShrink: 1,
  },
  username: {
    ...font.body,
    color: colors.textMuted,
    fontWeight: '600',
  },
  bio: {
    ...font.body,
    lineHeight: 22,
  },
  buttons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  share: {
    flex: 1,
  },
  note: {
    ...font.small,
  },
  // A thin edge, so the button shows on the song card (both are in the card color).
  change: {
    borderWidth: 1,
    borderColor: colors.border,
  },
  gridTop: {
    height: GAP,
  },
  keepsHint: {
    ...font.small,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
  },
  row: {
    gap: GAP,
    marginBottom: GAP,
  },
  problem: {
    ...font.body,
    color: colors.textMuted,
    textAlign: 'center',
    paddingHorizontal: space.xl,
    paddingVertical: space.xxl,
  },
});
