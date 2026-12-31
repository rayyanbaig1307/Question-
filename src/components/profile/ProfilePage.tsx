import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';

import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { FriendActions } from '@/components/FriendActions';
import { CoinChip } from '@/components/coins/CoinChip';
import { useCoinsHere } from '@/lib/coins';
import { ProfileCrown, ProfileRichPill } from '@/components/coins/ProfileRichBadge';
import { ProfileSendCoins } from '@/components/coins/ProfileSendCoins';
import { FollowButton } from '@/components/FollowButton';
import { HitUpButton } from '@/components/HitUpButton';
import { JournalCard } from '@/components/journal/JournalCard';
import { useOverlays } from '@/components/Overlays';
import { PlusBadge } from '@/components/PlusBadge';
import { PostGrid } from '@/components/PostGrid';
import { ProfilePhotoZoom, zoomBuzz } from '@/components/ProfilePhotoZoom';
import { BrandIconButton, RoundIconButton, ScreenHeader } from '@/components/ScreenHeader';
import { SocialPills } from '@/components/SocialPills';
import { SongCard } from '@/components/SongCard';
import { SoundButton } from '@/components/SoundButton';
import { ProfileEffect } from '@/components/shop/ProfileEffect';
import { StoryAvatar } from '@/components/StoryAvatar';
import { alwaysPrivate } from '@/lib/accountPrivacy';
import { useMe } from '@/lib/auth';
import { pinBestie, TOO_MANY_BESTIES, unpinBestie, useBesties } from '@/lib/besties';
import { friendlyError } from '@/lib/errors';
import {
  fetchFollowCounts,
  fetchFollowRelation,
  fetchProfileAbout,
  followersWord,
  youAskedThem,
  youFollowThem,
  type FollowCounts,
  type FollowRelation,
  type ProfileAbout,
} from '@/lib/follows';
import { recordProfileView } from '@/lib/insights';
import { useMyBirthday } from '@/lib/myBirthday';
import { fetchUserPosts } from '@/lib/posts';
import { useNewProfileScreenshots, useProfileScreenshots } from '@/lib/profileShots';
import { fetchProfile, fetchProfileStats, type ProfileStats } from '@/lib/profiles';
import { ProfileBackground, hasBackground } from '@/components/shop/ProfileBackground';
import { fetchWornOf, useMyShop } from '@/lib/shop';
import { fetchSocials, socialPills, type ProfileSocials } from '@/lib/socials';
import { profileSong, songOf, SONGS_ON } from '@/lib/songs';
import { pickSound, saveProfileSound, SOUND_PICKER_AVAILABLE, soundOf, soundProblem, uploadSound } from '@/lib/sounds';
import { fetchStoryRing } from '@/lib/stories';
import type { StoryBadge } from '@/lib/storyRings';
import type { Post, Profile } from '@/lib/types';
import { useSafetyActions } from '@/lib/useSafetyActions';
import { colors, font, pageBackground, radius, space } from '@/theme';

// How much the words may grow with the phone's big-text setting (the numbers and your name a little less).
const BIG_TEXT_LIMIT = 1.4;
const NUMBER_TEXT_LIMIT = 1.3;
// The narrowest an Edit profile / Friends / Keeps button may get (at normal text size). On a small phone, or with
// big text, the three don't fit side by side any more: then they go onto two lines instead of being cut off.
const ACTION_MIN_WIDTH = 100;

type Loaded = {
  // Whose profile this is (so a profile from a moment ago is never shown for someone else).
  id: string;
  profile: Profile | null;
  stats: ProfileStats;
  posts: Post[];
  relation: FollowRelation;
  // Followers and Following (null = this server has no followers yet: both show the number of friends).
  counts: FollowCounts | null;
  // The bio and song from the server's privacy rule (undefined = this server can't say yet: the profile's own).
  about: ProfileAbout | null | undefined;
  // Their story up right now that you can see (tap their picture to watch it); null if none.
  story: StoryBadge | null;
  // The first load failed (no signal?): there is nothing to show yet, so "Try again" is offered.
  failed?: boolean;
};

// ---------------------------------------------------------------------------
// A profile: the picture (with the story ring), the Posts, Followers and Following numbers, the name, @username, bio,
// social links, song, and a grid of posts.
// A PRIVATE account you don't follow (the owner, 8 Dec 2026): only the picture, name, @username, the Followers and
// Following numbers and the Follow / Requested button, with "This account is private". The server hides the rest
// too (posts, stories, link, and the bio and song through profile_about).
// It is used in two places, so they always look the same:
//   • someone's profile screen (app/(app)/profile/[id].tsx) – also your own when it's opened from somewhere else;
//   • the Me tab of the home screen (components/home/MePage.tsx) – your own, like the old app's profile.
// On your own profile: "Share profile" (right under your Snapchat / Instagram / TikTok), your song, Edit profile /
// Friends / Keeps, and 👀 Profile views. On someone else's: Follow and Hit up, or the row of small buttons for a
// friend (you follow each other), and the ••• menu.
// `active`: it is on screen right now. It loads each time this turns on (e.g. back from Edit profile, or after
// posting), and nothing is loaded before that.
// `tab`: it is the Me tab, not a screen of its own. Then there is no back button, the grid leaves `bottomSpace` at
// the bottom for the tab bar, "Take a photo" goes to the camera tab (`onCamera`), and the song stops when you leave.
// ---------------------------------------------------------------------------
export function ProfilePage({ id, active, tab }: {
  id: string;
  active: boolean;
  tab?: { bottomSpace: number; onCamera: () => void };
}) {
  const { userId, profile: myProfile } = useMe();
  const isMe = id === userId;
  // 🛍️ The coin shop profile effect and avatar this person wears (your own come from your own shop, so a change shows at once).
  const myShop = useMyShop();
  const [theirEffect, setTheirEffect] = useState<{ of: string; effect: string | null; avatar: string | null; background: string | null } | null>(null);
  useEffect(() => {
    if (isMe || !id) return;
    let onScreen = true;
    void fetchWornOf([id]).then((worn) => {
      if (onScreen) setTheirEffect({ of: id, effect: worn.get(id)?.profileEffect ?? null, avatar: worn.get(id)?.avatar ?? null, background: worn.get(id)?.background ?? null });
    });
    return () => {
      onScreen = false;
    };
  }, [id, isMe]);
  const effect = isMe ? myShop.profileEffect : theirEffect?.of === id ? theirEffect.effect : null;
  const shopAvatar = isMe ? myShop.avatar : theirEffect?.of === id ? theirEffect.avatar : null;
  // 🛍️ The graffiti wall behind the whole profile, if they wear one this app has the picture for.
  const wornBackground = isMe ? myShop.background : theirEffect?.of === id ? theirEffect.background : null;
  const background = hasBackground(wornBackground) ? wornBackground : null;
  // False when this server has no coins yet (then there is no coin chip in your top bar).
  const coinsHere = useCoinsHere();
  // 🔒 Your own profile: with no birthday saved, your account always counts as private (lib/accountPrivacy.ts).
  const myAlwaysPrivate = alwaysPrivate(useMyBirthday(isMe ? userId : null)) === true;
  const { showOptions, showToast } = useOverlays();
  const { report, confirmBlock } = useSafetyActions();
  const fontScale = useWindowDimensions().fontScale || 1;

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // 🔍 The profile picture shown big (tap or press and hold it).
  const [photoOpen, setPhotoOpen] = useState(false);
  const openPhoto = () => {
    zoomBuzz();
    setPhotoOpen(true);
  };

  // 🎵 On the Me tab: no sound from a hidden tab. Each time you leave it (another tab, or a screen opens on top),
  // the song card is swapped for a fresh copy of itself: the old one lets go of its player, so a playing preview
  // stops. The card stays in its place. `songTake` is the copy's number; `wasActive` is what `active` was last time.
  const [songTake, setSongTake] = useState(0);
  const [wasActive, setWasActive] = useState(active);
  if (active !== wasActive) {
    setWasActive(active);
    if (!active && tab) setSongTake((take) => take + 1);
  }

  // 👀 Profile views: opening someone else's profile counts as a visit (the server keeps at most one an hour).
  useEffect(() => {
    if (!isMe && id) recordProfileView(id);
  }, [id, isMe]);

  // Each load gets a number: an answer that comes in after a newer load started is left out.
  const asked = useRef(0);
  const load = useCallback(() => {
    const ticket = ++asked.current;
    return Promise.all([
      fetchProfile(id),
      fetchProfileStats(id),
      fetchUserPosts(id),
      isMe ? Promise.resolve<FollowRelation>({ kind: 'none' }) : fetchFollowRelation(userId, id),
      fetchStoryRing(userId, id).catch(() => null),
      // The numbers and the bio are extras: if they fail, the rest still shows.
      fetchFollowCounts(id).catch((error) => {
        console.warn('Could not load their followers', error);
        return null;
      }),
      fetchProfileAbout(id).catch((error) => {
        console.warn('Could not load their bio', error);
        return undefined;
      }),
    ]).then(
      ([profile, stats, posts, relation, story, counts, about]) => {
        if (ticket !== asked.current) return;
        setLoaded({
          id,
          profile,
          stats,
          posts,
          relation,
          counts,
          about,
          story: story && story.stories.length > 0 ? { allSeen: story.allSeen, closeFriends: story.closeFriends } : null,
        });
      },
      (error) => {
        console.warn('Could not load profile', error);
        if (ticket !== asked.current) return;
        // What is already on screen stays. With nothing yet, "Try again" is offered.
        setLoaded((previous) =>
          previous?.id === id
            ? previous
            : {
                id,
                profile: null,
                stats: { posts: 0, friends: 0 },
                posts: [],
                relation: { kind: 'none' },
                counts: null,
                about: undefined,
                story: null,
                failed: true,
              },
        );
      },
    );
  }, [id, isMe, userId]);

  // Load each time it comes into view (e.g. after posting or editing).
  useEffect(() => {
    if (active) void load();
  }, [active, load]);

  // 🔗 Their social links (Snapchat, Instagram, TikTok) and their one link. The server only sends the usernames to
  // their friends (and to themselves); the link is public, like the bio (not to anyone blocked). Loaded on its own, so it never holds the profile up.
  const [socialsFor, setSocialsFor] = useState<{ id: string; socials: ProfileSocials | null } | null>(null);
  useEffect(() => {
    if (!active || !id) return;
    let live = true;
    fetchSocials(id)
      .then((found) => {
        if (live) setSocialsFor({ id, socials: found });
      })
      .catch((error) => console.warn('Could not load their social links', error));
    return () => {
      live = false;
    };
  }, [active, id]);

  async function refresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  // Only what was loaded for the person shown right now (never someone else's from a moment ago).
  const data = loaded?.id === id ? loaded : null;
  const profile = data?.profile ?? null;
  const isFriend = data?.relation.kind === 'friends';
  // 🔒 A private account you don't follow (accepted) shows almost nothing (see the top of this file). The server's
  // answer (profile_about's "hidden") counts when it has one; else: private, and you don't follow them. (You may
  // follow them while they ask to follow you too – then it is open.)
  const about = data?.about;
  const locked =
    !!profile &&
    !isMe &&
    (about ? about.hidden : profile.is_private && !(data && youFollowThem(data.relation)));
  // The bio and song: from the server's rule when it has one, else from the profile. Nothing when locked.
  const bio = locked ? '' : about ? about.bio : (profile?.bio ?? '');
  const song = locked ? null : about ? songOf(about.song) : profileSong(profile);
  // 📸 A screenshot while someone else's profile is on screen tells them (one push per person; Peekaboo+ shows
  // them who). On your own profile: how many new screenshots of it wait in Profile views.
  useProfileScreenshots(userId, profile ? id : null, active && !isMe);
  const newShots = useNewProfileScreenshots(userId, active && isMe).fresh;
  // 🔊 Their own sound (lib/sounds.ts). The server only hands the file to people who may hear it.
  const sound = locked ? null : soundOf(profile);
  const [soundBusy, setSoundBusy] = useState(false);
  // Pick a sound file for your profile (it replaces the one before).
  async function addSound() {
    if (soundBusy) return;
    try {
      const file = await pickSound();
      if (!file) return;
      const problem = soundProblem(file);
      if (problem) {
        showToast(problem);
        return;
      }
      setSoundBusy(true);
      const path = await uploadSound(userId, file);
      await saveProfileSound(userId, path, sound);
      await load();
      showToast('Sound added 🔊');
    } catch (error) {
      showToast(error instanceof Error && error.message ? error.message : "That sound couldn't be added. Try again.");
    } finally {
      setSoundBusy(false);
    }
  }
  async function removeSound() {
    if (soundBusy) return;
    setSoundBusy(true);
    try {
      await saveProfileSound(userId, null, sound);
      await load();
      showToast('Sound removed');
    } catch {
      showToast("That didn't work. Try again.");
    } finally {
      setSoundBusy(false);
    }
  }
  // 💗 Your pinned besties (only you see them; not needed on your own profile).
  const besties = useBesties(userId, active && !isMe);
  // 🔗 Only for the person shown right now (never someone else's from a moment ago).
  const socials = socialsFor?.id === id && !locked ? socialsFor.socials : null;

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

  // Top bar: back (not on the Me tab), @username, and – only on your own profile – the settings gear.
  // Your own @username shows straight away, before the rest has loaded.
  const username = profile?.username ?? (isMe ? myProfile?.username : undefined);
  const header = (
    <ScreenHeader
      title={username ? `@${username}` : ''}
      showBack={!tab}
      background={background ? 'transparent' : tab ? pageBackground : undefined}
      rightWide={isMe && coinsHere}
      right={
        isMe && coinsHere ? (
          <View style={styles.headerRight}>
            {/* 🪙 How many coins you have; opens the coin store. */}
            <CoinChip active={active} />
            <BrandIconButton icon="settings-sharp" label="Settings" onPress={() => router.push('/settings')} />
          </View>
        ) : isMe ? (
          <BrandIconButton icon="settings-sharp" label="Settings" onPress={() => router.push('/settings')} />
        ) : profile ? (
          <RoundIconButton icon="ellipsis-horizontal" label="More" onPress={openMenu} />
        ) : null
      }
    />
  );

  if (!data) {
    return (
      <View style={[styles.fill, tab ? styles.tabFill : null]}>
        {header}
        <ActivityIndicator color={colors.accent} size="large" style={styles.loading} accessibilityLabel="Loading profile" />
      </View>
    );
  }

  if (!profile) {
    return (
      <View style={[styles.fill, tab ? styles.tabFill : null]}>
        {header}
        {data.failed ? (
          <EmptyState emoji="📶" title="Couldn't load this profile" message="Check your connection and try again.">
            <Button title="Try again" icon="refresh" loading={refreshing} onPress={refresh} />
          </EmptyState>
        ) : (
          <EmptyState emoji="🤷" title="This account isn't available" message="It may have been deleted." />
        )}
      </View>
    );
  }

  // A server without followers yet: friends follow each other, so both numbers are the number of friends.
  const counts = data.counts ?? { followers: data.stats.friends, following: data.stats.friends };
  // The lists open for yourself and your friends (the server's rule; others would get nothing).
  const canOpenLists = isMe || isFriend;
  const whose = isMe ? 'My' : `${profile.username}'s`;
  const openList = (list: 'followers' | 'following') =>
    router.push({ pathname: '/follows/[id]', params: { id: profile.id, list } });
  // Edit profile / Friends / Keeps: each at least this wide (wider with big text), sharing the row evenly.
  const actionStyle = [styles.action, { minWidth: ACTION_MIN_WIDTH * fontScale }];

  const profileHeader = (
    <View style={styles.header}>
      <View style={styles.topRow}>
        {/* A glowing ring = they have a story up: tap to watch it (on your own, you can delete from there).
            No story: tap the picture to see it big. Press and hold always shows it big. */}
        <View>
          {/* 🛍️ Their coin shop profile effect moves round the picture (nothing extra for everyone else). */}
          <ProfileEffect effect={effect} size={92}>
            <StoryAvatar
              person={profile}
              size={92}
              badge={locked ? null : data.story}
              shopAvatar={shopAvatar}
              onPress={openPhoto}
              onLongPress={openPhoto}
              label={`See ${isMe ? 'your' : `${profile.username}'s`} profile picture`}
            />
          </ProfileEffect>
          {/* 👑 Last week's number 1 on the rich list wears the gold crown (it draws nothing for everyone else). */}
          <ProfileCrown userId={profile.id} avatarSize={92} />
        </View>
        <View style={styles.stats}>
          {locked ? null : (
            <View style={styles.statButton}>
              <Stat number={data.stats.posts} label={data.stats.posts === 1 ? 'Post' : 'Posts'} />
            </View>
          )}
          <Pressable
            disabled={!canOpenLists}
            onPress={() => openList('followers')}
            accessibilityRole={canOpenLists ? 'button' : undefined}
            accessibilityLabel={`${whose} followers: ${counts.followers}`}
            style={styles.statButton}>
            <Stat number={counts.followers} label={followersWord(counts.followers)} />
          </Pressable>
          <Pressable
            disabled={!canOpenLists}
            onPress={() => openList('following')}
            accessibilityRole={canOpenLists ? 'button' : undefined}
            accessibilityLabel={`${isMe ? 'People I follow' : `People ${profile.username} follows`}: ${counts.following}`}
            style={styles.statButton}>
            <Stat number={counts.following} label="Following" />
          </Pressable>
        </View>
      </View>

      <View style={styles.names}>
        <Text style={styles.displayName} maxFontSizeMultiplier={NUMBER_TEXT_LIMIT} accessibilityRole="header">
          {profile.display_name || profile.username}
        </Text>
        <View style={styles.badges}>
          <Text style={styles.username} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
            @{profile.username}
          </Text>
          <PlusBadge userId={profile.id} />
          {/* 🔒 Their switch is on, or the server keeps it private for you (no birthday saved – it says so by hiding
              the bio), or it's your own account and you have no birthday saved. */}
          {profile.is_private || locked || (isMe && myAlwaysPrivate) ? (
            <Text style={styles.badge} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
              🔒 Private
            </Text>
          ) : null}
          {isFriend ? (
            <Text style={[styles.badge, styles.friendBadge]} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
              👯 Friends
            </Text>
          ) : data.relation.kind === 'follows_you' ? (
            <Text style={styles.badge} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
              Follows you
            </Text>
          ) : null}
          {/* 🪙 Coin show-off: last week's rich list place. In this same
              row, so a profile without them (most people, and every server without coins) has no empty gap. */}
          <ProfileRichPill userId={profile.id} />
        </View>
        {bio ? (
          <Text style={styles.bio} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
            {bio}
          </Text>
        ) : null}
        {/* 🔗 Their other apps (friends only) and their one link (public, like the bio). */}
        <SocialPills socials={socials} />
        {isMe && socials && !socials.shown && socialPills(socials).length > 0 ? (
          <Text style={styles.socialsHidden} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
            🙈 Your usernames are hidden from your friends (Settings → Privacy &amp; safety). Your link still shows.
          </Text>
        ) : null}
        {/* 💌 Your own profile: your QR invite card and ways to send it – right under your Snapchat / Instagram /
            TikTok (the owner, 8 Dec 2026). */}
        {isMe ? (
          <Button
            title="Share profile"
            icon="qr-code-outline"
            variant="secondary"
            small
            style={styles.share}
            accessibilityLabel="Share profile: your Peekaboo code and ways to send it"
            onPress={() => router.push('/invite-friends')}
          />
        ) : null}
        {song ? (
          <SongCard
            key={songTake}
            song={song}
            right={
              isMe ? (
                <Button
                  title="Change"
                  variant="secondary"
                  small
                  accessibilityLabel="Change your profile song"
                  onPress={() => router.push('/song')}
                />
              ) : undefined
            }
          />
        ) : isMe && SONGS_ON ? (
          <Button title="Add a profile song 🎵" variant="secondary" small onPress={() => router.push('/song')} />
        ) : null}
        {/* 🔊 Their own sound: plays only when you tap it. On your own profile: add one, or take it off. */}
        {sound ? (
          <View style={styles.soundRow}>
            <SoundButton key={songTake} path={sound} label="Profile sound" active={active} big fill={isMe} />
            {isMe ? (
              <Button title="Remove" variant="secondary" small loading={soundBusy} accessibilityLabel="Remove your profile sound" onPress={removeSound} />
            ) : null}
          </View>
        ) : isMe && SOUND_PICKER_AVAILABLE ? (
          <Button
            title="Add a profile sound"
            icon="volume-medium-outline"
            variant="secondary"
            small
            loading={soundBusy}
            onPress={addSound}
          />
        ) : null}
      </View>

      {isMe ? (
        <View style={styles.actions}>
          <Button
            title="Edit profile"
            icon="create-outline"
            variant="secondary"
            small
            style={actionStyle}
            onPress={() => router.push('/edit-profile')}
          />
          <Button
            title="Friends"
            icon="people"
            variant="secondary"
            small
            style={actionStyle}
            onPress={() => router.push('/friends')}
          />
          <Button title="Keeps" icon="albums" variant="secondary" small style={actionStyle} onPress={() => router.push('/keeps')} />
        </View>
      ) : null}
      {isMe ? (
        <Button
          title={newShots > 0 ? `👀 Profile views · 📸 ${newShots} new` : '👀 Profile views'}
          variant="secondary"
          small
          onPress={() => router.push('/profile-views')}
        />
      ) : data.relation.kind === 'friends' ? (
        // A friend (you follow each other): one tidy row of small buttons – Message, Bestie, Pull up, Friends.
        <>
          <FriendActions
            person={profile}
            linkId={data.relation.linkId}
            bestie={besties.available ? isBestie : undefined}
            onBestie={toggleBestie}
            onChanged={load}
          />
          {/* 🪙 Coins can be sent to people you follow who follow you back. */}
          <ProfileSendCoins person={profile} />
        </>
      ) : (
        // Not a friend (yet): follow them, or hit up 👋 (not on a private account you can't see yet).
        <View style={styles.personActions}>
          <FollowButton person={profile} relation={data.relation} onChanged={load} />
          {locked ? null : <HitUpButton person={profile} onConnected={load} />}
        </View>
      )}
      {/* 📓 Their journal: a little book to tap (someone else's only when they shared something with you). */}
      {locked ? null : (
        <JournalCard person={profile.id} name={profile.display_name || profile.username} isMe={isMe} active={active} />
      )}
    </View>
  );

  const empty = locked ? (
    <EmptyState
      emoji="🔒"
      title="This account is private"
      message={
        youAskedThem(data.relation)
          ? `Your follow request is waiting. Once @${profile.username} accepts, you'll see their posts and stories.`
          : 'Follow to see their posts and stories.'
      }
    />
  ) : isMe ? (
    <EmptyState
      emoji="🌵"
      title="Your grid is looking a little lonely"
      message={'Take a pic, then pick "Post to my profile" to fill it up.'}>
      <Button
        title="Take a photo"
        icon="camera"
        onPress={tab ? tab.onCamera : () => router.dismissTo({ pathname: '/', params: { page: 'camera' } })}
      />
    </EmptyState>
  ) : (
    <EmptyState emoji="🦥" title="Nothing here yet" message={`@${profile.username} hasn't posted anything. Poke them!`} />
  );

  return (
    <View style={[styles.fill, tab ? styles.tabFill : null]}>
      <ProfileBackground id={background} />
      {header}
      <PostGrid
        posts={locked ? [] : data.posts}
        header={profileHeader}
        empty={empty}
        refreshing={refreshing}
        onRefresh={refresh}
        bottomSpace={tab?.bottomSpace}
      />
      <ProfilePhotoZoom person={profile} visible={photoOpen} onClose={() => setPhotoOpen(false)} />
    </View>
  );
}

// One number with its word under it ("21" / "Posts"). A screen reader says it as one: "21 Posts".
function Stat({ number, label }: { number: number; label: string }) {
  return (
    <View style={styles.stat} accessible accessibilityLabel={`${number} ${label}`}>
      <Text style={styles.statNumber} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={NUMBER_TEXT_LIMIT}>
        {number}
      </Text>
      <Text style={styles.statLabel} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  // Your own top bar: the coin chip and the settings gear, side by side.
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  fill: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  // The Me tab: see-through on a Peekaboo+ theme with a moving picture behind, like the other tabs.
  tabFill: {
    backgroundColor: pageBackground,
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
  // The numbers share the room beside the picture evenly, with a little space between them (also on a 320-wide
  // phone with big text: each one shrinks its words to fit its own share).
  stats: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    gap: space.sm,
  },
  stat: {
    alignItems: 'center',
  },
  statButton: {
    flex: 1,
    minWidth: 0,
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
  // A little room between your social links and the button under them.
  // Your sound and Remove: one row, the same height, the sound taking the room that's left.
  soundRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  share: {
    marginTop: space.xs,
  },
  // Edit profile / Friends / Keeps: one row, or two when they don't fit (see ACTION_MIN_WIDTH).
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space.sm,
  },
  action: {
    flexGrow: 1,
    flexBasis: 0,
    paddingHorizontal: space.sm,
  },
  personActions: {
    gap: space.sm,
  },
});
