import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, RefreshControl, StyleSheet, Text, View, type ListViewToken } from 'react-native';

import { Button } from '@/components/Button';
import { DownNowButton } from '@/components/DownNow';
import { EmptyState } from '@/components/EmptyState';
import { FeedCard } from '@/components/FeedCard';
import { useOverlays } from '@/components/Overlays';
import { PlansHomeButton } from '@/components/Plans';
import { useMe } from '@/lib/auth';
import { DROPS_NEED_A_POST, fetchMyDrops, NO_DROPS, postMedia, useDropKeyOpen, useMyDropPosts, useWithMyNewDrop, type MyDrops } from '@/lib/drop';
import { friendlyError } from '@/lib/errors';
import { fetchDiscover, fetchNewestPostsOf, fetchPostStats, setLiked, type DiscoverCursor, type DiscoverPost } from '@/lib/feed';
import { countUnguessed } from '@/lib/guess';
import { inviteFriends } from '@/lib/invite';
import { liveMaybeAvailable } from '@/lib/liveAccess';
import { fetchFriendsLiveNow, type FriendLive } from '@/lib/lives';
import { onNotificationArrived } from '@/lib/notifications';
import { onOutboxDone, useDropSending } from '@/lib/outbox';
import { noteDropSeen } from '@/lib/peeks';
import { useMediaUrls } from '@/lib/media';
import { postHasVideo } from '@/lib/postItems';
import { songOf } from '@/lib/songs';
import { usePlusFor } from '@/lib/plus';
import { bestiePostsSince, bestiesFirst, useBesties } from '@/lib/besties';
import { deletePost } from '@/lib/posts';
import { fetchStoryRings } from '@/lib/stories';
import { setStoryRings, storyRingsTicket } from '@/lib/storyRings';
import { useSafetyActions } from '@/lib/useSafetyActions';
import { colors, font, space, pageBackground } from '@/theme';
import { useTabBarSpace } from './HomeTabBar';
import { FirstDareCard } from './FirstDareCard';
import { FriendRequestsBanner } from './FriendRequestsBanner';
import { FriendSuggestionsCard } from './FriendSuggestionsCard';
import { PageHeader } from './PageHeader';
import { StoryRow, type Rings } from './StoryRow';

// How long Home waits for a drop you just sent before loading again anyway.
const DROP_WAIT_MS = 3000;

// Home, like Instagram: story circles along the top, then the feed – your friends' posts (and yours) first,
// then everyone else's public posts.
// `toTop`: a number that goes up each time the Home tab is tapped while Home is already showing – the feed then
// scrolls back to the top.
export function HomePage({ visible, onCamera, toTop = 0 }: { visible: boolean; onCamera: () => void; toTop?: number }) {
  const list = useRef<FlatList<DiscoverPost>>(null);
  const lastToTop = useRef(toTop);
  useEffect(() => {
    if (toTop === lastToTop.current) return;
    lastToTop.current = toTop;
    list.current?.scrollToOffset({ offset: 0, animated: true });
  }, [toTop]);
  const { userId, profile } = useMe();
  const { showOptions, showToast } = useOverlays();
  const { report, confirmBlock } = useSafetyActions();
  const tabSpace = useTabBarSpace();
  const [rings, setRings] = useState<Rings | null>(null);
  const [posts, setPosts] = useState<DiscoverPost[] | null>(null);
  const [next, setNext] = useState<DiscoverCursor | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // Your own drops: posting one opens every drop until the next day's drop goes off ("give a peek to get a peek").
  // The drop you just posted counts the moment it's saved, before Home has loaded your drops again.
  const [loadedDrops, setMyDrops] = useState<MyDrops | null>(null);
  const myDrops = useWithMyNewDrop(userId, loadedDrops);
  // Is your latest drop still the current one? (Redraws Home whenever drops lock again.)
  const dropKey = useDropKeyOpen(myDrops);
  // How many Guess Who posts you can still guess (a number on the Guess Who circle).
  const [toGuess, setToGuess] = useState(0);
  // Friends who are live right now 🔴 (only on downloads that can open a live).
  const [lives, setLives] = useState<FriendLive[]>([]);

  // 💬 A comment you wrote that finished sending after you closed the comments (a slow signal): the number on its post
  // catches up. Only while Home is on screen (coming back to Home loads everything again anyway) and only for posts
  // Home shows. An older answer never replaces a newer one: each post remembers its newest ask, and a feed load that
  // started before a fresh number was asked for keeps that fresh number.
  const shownIds = useRef(new Set<string>());
  useEffect(() => {
    shownIds.current = new Set((posts ?? []).map((post) => post.id));
  }, [posts]);
  const latestAsk = useRef(new Map<string, number>());
  const askCount = useRef(0);
  const freshComments = useRef(new Map<string, { count: number; askedAt: number }>());
  useEffect(() => {
    if (!visible) return;
    return onOutboxDone((job) => {
      if (job.owner !== userId || job.state !== 'sent' || job.what.kind !== 'comment') return;
      const postId = job.what.postId;
      if (!shownIds.current.has(postId)) return;
      const ask = ++askCount.current;
      const askedAt = Date.now();
      latestAsk.current.set(postId, ask);
      fetchPostStats(userId, postId)
        .then((stats) => {
          if (!stats || latestAsk.current.get(postId) !== ask) return;
          freshComments.current.set(postId, { count: stats.commentCount, askedAt });
          setPosts((current) => current?.map((p) => (p.id === postId ? { ...p, commentCount: stats.commentCount } : p)) ?? null);
        })
        .catch(() => {});
    });
  }, [visible, userId]);
  // A page of posts from a load that started at `startedAt`: a comment number asked for then or later is newer.
  const keepFreshCounts = (page: DiscoverPost[], startedAt: number) =>
    page.map((post) => {
      const fresh = freshComments.current.get(post.id);
      return fresh && fresh.askedAt >= startedAt ? { ...post, commentCount: fresh.count } : post;
    });

  // 💗 Your pinned besties (lib/besties.ts). Their newest post is put first below. A bestie whose newest post isn't
  // among the posts that just arrived (it is older than the first page) is asked for on its own and added, so
  // "besties first" doesn't depend on how busy the feed is.
  const besties = useBesties(userId, visible);
  const bestieIds = useRef<readonly string[]>(besties.ids);
  const bestieKey = besties.ids.join(',');
  useEffect(() => {
    bestieIds.current = besties.ids;
  });
  const addBestiePosts = useCallback(
    (have: DiscoverPost[]) => {
      const missing = bestieIds.current.filter((id) => !have.some((post) => post.user_id === id));
      if (missing.length === 0) return;
      fetchNewestPostsOf(userId, missing, bestiePostsSince())
        .then((found) => {
          if (found.length === 0) return;
          setPosts((current) => (current ? [...current, ...found.filter((post) => !current.some((p) => p.id === post.id))] : current));
        })
        .catch((error) => console.warn("Could not load your besties' posts", error));
    },
    [userId],
  );
  // You pinned someone while Home was already loaded: their newest post is fetched if it isn't here yet.
  const postsLoaded = posts !== null;
  const postsRef = useRef<DiscoverPost[] | null>(posts);
  useEffect(() => {
    postsRef.current = posts;
  });
  useEffect(() => {
    if (postsLoaded && bestieKey && postsRef.current) addBestiePosts(postsRef.current);
  }, [bestieKey, postsLoaded, addBestiePosts]);

  // Loads everything on Home. Each part shows the moment it arrives: the posts never wait for the stories, your
  // drops, the Guess Who number or the lives (before, the slowest of them held up all the others). `current()` says
  // whether this load still counts (Home may have been left meanwhile). Resolves once every part is done.
  const loadAll = useCallback(
    (current: () => boolean) => {
      const ticket = storyRingsTicket();
      const startedAt = Date.now();
      const stories = fetchStoryRings(userId)
        .then((loaded) => {
          // The same list gives the rings on profile pictures everywhere else.
          setStoryRings(userId, loaded, ticket);
          return loaded;
        })
        .catch((error) => {
          console.warn('Could not load stories', error);
          return { mine: null, friends: [] } as Rings;
        })
        .then((loaded) => {
          if (current()) setRings(loaded);
        });
      const feed = fetchDiscover(userId)
        .then((page) => {
          if (!current()) return;
          setPosts(keepFreshCounts(page.posts, startedAt));
          setNext(page.next);
          addBestiePosts(page.posts);
        })
        .catch((error) => {
          console.warn('Could not load Home', error);
          if (current()) setPosts((shown) => shown ?? []);
        });
      const drops = fetchMyDrops(userId)
        .catch(() => NO_DROPS)
        .then((loaded) => {
          if (current()) setMyDrops(loaded);
        });
      const guess = countUnguessed()
        .catch(() => 0)
        .then((count) => {
          if (current()) setToGuess(count);
        });
      const live = liveMaybeAvailable()
        ? fetchFriendsLiveNow()
            .catch(() => [] as FriendLive[])
            .then((loaded) => {
              if (current()) setLives(loaded);
            })
        : Promise.resolve();
      return Promise.all([stories, feed, drops, guess, live]).then(() => {});
    },
    [userId, addBestiePosts],
  );

  // Friends who are live: checked again every 30 seconds while Home is on screen, and when a "… is live"
  // notification comes in.
  const refreshLives = useCallback(() => {
    if (!liveMaybeAvailable()) return;
    fetchFriendsLiveNow()
      .then(setLives)
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (!visible || !liveMaybeAvailable()) return;
    const timer = setInterval(refreshLives, 30_000);
    const stop = onNotificationArrived('live', refreshLives);
    return () => {
      clearInterval(timer);
      stop();
    };
  }, [visible, refreshLives]);

  // Your drop is still on its way (you just sent it from "Send to…"): Home waits for it before loading again – at
  // most 3 seconds – so its loading (posts, stories, pictures) doesn't slow your drop down on a weak signal. The
  // server stamps On time / Late when your drop is saved, so every second counts.
  const dropSending = useDropSending(userId);
  const [waitedFor, setWaitedFor] = useState<string | null>(null);
  useEffect(() => {
    if (!dropSending) return;
    const timer = setTimeout(() => setWaitedFor(dropSending), DROP_WAIT_MS);
    return () => clearTimeout(timer);
  }, [dropSending]);
  const waitingForDrop = !!dropSending && waitedFor !== dropSending;

  // Fresh stories and posts every time you come to this page – and again when your drop has just been saved (so
  // your own drop shows in the feed; your friends' drops already unlocked the moment it was saved).
  const dropPosts = useMyDropPosts();
  useEffect(() => {
    if (!visible || waitingForDrop) return;
    let cancelled = false;
    void loadAll(() => !cancelled);
    return () => {
      cancelled = true;
    };
  }, [visible, waitingForDrop, loadAll, dropPosts]);

  // You just posted your drop: celebrate – every drop is unlocking (friends' and everyone's, old ones too).
  const hadKey = useRef<boolean | null>(null);
  useEffect(() => {
    if (!myDrops) return;
    if (hadKey.current === false && dropKey) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      // (Nothing is locked any more unless DROPS_NEED_A_POST, so it only says the drop is up.)
      showToast(DROPS_NEED_A_POST ? '🔓 All drops unlocked!' : '🎉 Your drop is up!');
    }
    hadKey.current = dropKey;
  }, [myDrops, dropKey, showToast]);

  async function refresh() {
    setRefreshing(true);
    await loadAll(() => true);
    setRefreshing(false);
  }

  async function loadMore() {
    if (!posts || !next || loadingMore) return;
    setLoadingMore(true);
    try {
      const startedAt = Date.now();
      const page = await fetchDiscover(userId, next);
      const fresh = keepFreshCounts(page.posts, startedAt);
      // Add to the list as it is NOW: a like or a delete done while this was loading stays as it is.
      setPosts((current) => {
        const shown = current ?? posts;
        return [...shown, ...fresh.filter((post) => !shown.some((p) => p.id === post.id))];
      });
      setNext(page.next);
    } catch (error) {
      console.warn('Could not load more posts', error);
    } finally {
      setLoadingMore(false);
    }
  }

  const updatePost = (id: string, change: (post: DiscoverPost) => DiscoverPost) =>
    setPosts((current) => current?.map((post) => (post.id === id ? change(post) : post)) ?? null);

  async function like(post: DiscoverPost, liked: boolean) {
    const flip = (p: DiscoverPost, on: boolean): DiscoverPost => ({
      ...p,
      likedByMe: on,
      likeCount: Math.max(0, p.likeCount + (on ? 1 : -1)),
    });
    updatePost(post.id, (p) => flip(p, liked)); // show it straight away
    try {
      await setLiked(userId, post.id, liked);
    } catch {
      updatePost(post.id, (p) => flip(p, !liked)); // undo if it didn't work
    }
  }

  function openMenu(post: DiscoverPost) {
    const author = post.author;
    if (post.user_id === userId) {
      showOptions({
        options: [
          { label: 'Open full screen', onPress: () => router.push(`/post/${post.id}`) },
          {
            label: 'Delete post',
            destructive: true,
            onPress: () =>
              Alert.alert('Delete this post?', 'It will be gone from your profile for good.', [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Delete',
                  style: 'destructive',
                  onPress: async () => {
                    try {
                      await deletePost(post);
                      setPosts((current) => current?.filter((p) => p.id !== post.id) ?? null);
                      showToast('Post deleted 🗑️');
                    } catch (error) {
                      Alert.alert('Could not delete', friendlyError(error));
                    }
                  },
                },
              ]),
          },
        ],
      });
    } else if (author) {
      showOptions({
        options: [
          { label: 'Open full screen', onPress: () => router.push(`/post/${post.id}`) },
          { label: 'Report post', onPress: () => report({ user: author, contentType: 'post', contentId: post.id }) },
          {
            label: `Block @${author.username}`,
            destructive: true,
            // Their posts disappear from your feed straight away.
            onPress: () =>
              confirmBlock(author, () => setPosts((current) => current?.filter((p) => p.user_id !== author.id) ?? null)),
          },
        ],
      });
    }
  }

  // Locked drops only get their tiny blurry preview; videos also need the video and its text/sticker layer.
  const media = (post: DiscoverPost) => postMedia(post, userId, myDrops);
  const urls = useMediaUrls(
    (posts ?? [])
      .flatMap((post) => {
        const files = media(post);
        return [files.still, files.video, files.overlay];
      })
      .filter((path): path is string => !!path),
  );

  // The video most in view plays; the others wait.
  const [inView, setInView] = useState<string | null>(null);
  // Every post that's on screen right now (for Who Peeked).
  const [onScreen, setOnScreen] = useState<string[]>([]);
  // 🎵 The post whose song plays right now.
  const [songInView, setSongInView] = useState<string | null>(null);
  const onViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: ListViewToken[] }) => {
    // (A post with several photos and videos counts when any of them is a video.)
    const firstVideo = viewableItems.find((entry) => postHasVideo(entry.item as DiscoverPost | undefined));
    setInView((firstVideo?.item as DiscoverPost | undefined)?.id ?? null);
    setOnScreen(viewableItems.map((entry) => (entry.item as DiscoverPost).id));
    // 🎵 The first post on screen that has a song plays it (one song at a time).
    const firstSong = viewableItems.find((entry) => entry.item && songOf(entry.item as DiscoverPost));
    setSongInView((firstSong?.item as DiscoverPost | undefined)?.id ?? null);
  }, []);

  // Who Peeked: tell the database when a friend's drop is on your screen – and whether you can actually see
  // it (unlocked).
  useEffect(() => {
    for (const post of posts ?? []) {
      if (!visible || post.drop_day === null || post.user_id === userId || !onScreen.includes(post.id)) continue;
      const { locked } = postMedia(post, userId, myDrops);
      noteDropSeen(post.id, !locked);
    }
  }, [visible, onScreen, posts, myDrops, dropKey, userId]);

  // 💗 Besties first: each pinned bestie's newest post (from the last 7 days) goes to the top, in the order you
  // pinned them, with a "💗 Bestie" label (lib/besties.ts). Everything else keeps its place.
  const ordered = bestiesFirst(posts ?? [], besties.ids);

  // ⭐ Who has Peekaboo+ among the people in the feed: one question for all of them (lib/plus.ts).
  usePlusFor((posts ?? []).map((post) => post.user_id));

  const loading = posts === null || rings === null;
  // Nothing at all yet (no friends' stories, no posts): one friendly message instead of two empty sections.
  const nothingYet = !loading && rings.friends.length === 0 && posts.length === 0 && lives.length === 0;
  const invite = () => inviteFriends(profile?.username);

  return (
    <View style={styles.fill}>
      <PageHeader logo left={<PlansHomeButton visible={visible} />} right={<DownNowButton visible={visible} />} />
      <FlatList
        ref={list}
        data={ordered.list}
        keyExtractor={(post) => post.id}
        contentContainerStyle={[styles.content, { paddingBottom: tabSpace + space.lg }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} />}
        onEndReached={loadMore}
        onEndReachedThreshold={0.6}
        onViewableItemsChanged={onViewableItemsChanged}
        viewabilityConfig={{ itemVisiblePercentThreshold: 60 }}
        ListHeaderComponent={
          <View style={styles.top}>
            {/* 👀 Friend requests waiting for your answer (nothing at all when there are none). */}
            <FriendRequestsBanner me={userId} watch={visible} />
            {/* 😈 You have a friend but never sent a dare: one tap sends your first one (nothing at all otherwise). */}
            <FirstDareCard me={userId} watch={visible} />
            {/* 👯 Fewer than 3 friends: people you may know, and a way to add more (nothing at all otherwise). */}
            <FriendSuggestionsCard me={userId} watch={visible} />
            {loading || nothingYet ? null : <StoryRow rings={rings} toGuess={toGuess} lives={lives} onCamera={onCamera} />}
          </View>
        }
        ListEmptyComponent={
          loading ? (
            <ActivityIndicator color={colors.accent} style={styles.loading} />
          ) : nothingYet ? (
            <EmptyState
              emoji="👋"
              title="Welcome to Peekaboo!"
              message="Your friends' stories and posts will show up here. Take a photo to start, or invite some friends!">
              <Button title="Take a photo" icon="camera" onPress={onCamera} />
              <Button title="Invite friends" icon="paper-plane" variant="secondary" onPress={invite} />
            </EmptyState>
          ) : (
            <EmptyState emoji="🔭" title="No posts yet" message="Posts from your friends and everyone on Peekaboo land here.">
              <Button title="Take a photo" icon="camera" onPress={onCamera} />
            </EmptyState>
          )
        }
        ListFooterComponent={
          loadingMore ? (
            <ActivityIndicator color={colors.accent} />
          ) : posts && posts.length > 0 && !next ? (
            <Text style={styles.end}>You&apos;re all caught up 🌱</Text>
          ) : undefined
        }
        renderItem={({ item, index }) => (
          <>
            {/* A little divider where your friends' posts end and everyone else's begin. */}
            {item.fromEveryone && (index === 0 || !ordered.list[index - 1]?.fromEveryone) ? (
              <Text style={styles.divider}>✨ More from everyone on Peekaboo</Text>
            ) : null}
            <FeedCard
              post={item}
              url={urls[media(item).still ?? '']}
              videoUrl={urls[media(item).video ?? '']}
              overlayUrl={urls[media(item).overlay ?? '']}
              active={visible && inView === item.id}
              songOn={visible && songInView === item.id}
              lock={media(item).lock}
              onLike={(liked) => like(item, liked)}
              onMenu={() => openMenu(item)}
              // Only friends rate dares (🔥 😬 💀) – not your own.
              canVote={item.user_id !== userId && !item.fromEveryone}
              canDareBack={item.user_id !== userId && !item.fromEveryone}
              bestie={ordered.top.has(item.id)}
            />
          </>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // See-through on a Peekaboo+ theme with a moving picture behind (theme.ts pageBackground).
  fill: {
    flex: 1,
    backgroundColor: pageBackground,
  },
  content: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    flexGrow: 1,
  },
  top: {
    gap: space.lg,
    marginBottom: space.lg,
  },
  loading: {
    marginTop: space.xl,
  },
  divider: {
    ...font.label,
    textTransform: 'uppercase',
    textAlign: 'center',
    marginBottom: space.lg,
  },
  end: {
    ...font.small,
    textAlign: 'center',
    marginVertical: space.lg,
  },
});
