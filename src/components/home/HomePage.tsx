import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ListViewToken,
  type ScrollViewInstance,
  useWindowDimensions,
} from 'react-native';

import { Button } from '@/components/Button';
import { DownNowButton } from '@/components/DownNow';
import { EmptyState } from '@/components/EmptyState';
import { FeedCard } from '@/components/FeedCard';
import { useOverlays } from '@/components/Overlays';
import { PlansHomeButton } from '@/components/Plans';
import { CoinChip } from '@/components/coins/CoinChip';
import { CircleButton } from '@/components/ui/CircleButton';
import { TabHeader } from '@/components/ui/TabHeader';
import { CommunitiesPage } from '@/components/communities/CommunitiesPage';
import { FriendMapView } from '@/app/(app)/map';
import { JournalDesk } from '@/components/journal/JournalDesk';
import { useMe } from '@/lib/auth';
import { PLANS_TAB_SHOWN } from '@/lib/homeTabs';
import { COMMUNITIES_SHOWN } from '@/lib/communities';
import { DROPS_NEED_A_POST, fetchMyDrops, NO_DROPS, postMedia, useDropKeyOpen, useMyDropPosts, useWithMyNewDrop, type MyDrops } from '@/lib/drop';
import { friendlyError } from '@/lib/errors';
import { fetchNextSponsored, useCoins, useCoinsHere } from '@/lib/coins';
import { fetchDiscover, fetchFeedPostById, fetchNewestPostsOf, fetchPostStats, setLiked, type DiscoverCursor, type DiscoverPost } from '@/lib/feed';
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
import { mixSponsored, nextSponsoredPlace, sponsoredSlotDue } from '@/lib/sponsoredSlots';
import { usePlusFor } from '@/lib/plus';
import { BESTIE_MAX, bestiePostsSince, bestiesFirst, useBesties } from '@/lib/besties';
import { deletePost, onPostEdited } from '@/lib/posts';
import { fetchStoryRings } from '@/lib/stories';
import { setStoryRings, storyRingsTicket } from '@/lib/storyRings';
import { useKeepPost } from '@/lib/useKeepPost';
import { useSafetyActions } from '@/lib/useSafetyActions';
import { colors, font, space, pageBackground } from '@/theme';
import { DropLiveCard } from './DropLiveCard';
import { FeedPills, type FeedTab } from './FeedPills';
import { HomeSwitch, VIEWS, type HomeView } from './HomeSwitch';
import { useTabBarSpace } from './HomeTabBar';
import { FriendRequestsBanner } from './FriendRequestsBanner';
import { FriendSuggestionsCard } from './FriendSuggestionsCard';
import { PlansBar } from './PlansBar';
import { UpdateCard } from './UpdateCard';
import { StoryRow, type Rings } from './StoryRow';

// How long Home waits for a drop you just sent before loading again anyway.
const DROP_WAIT_MS = 3000;
// The Besties pill shows your besties' newest posts, however old they are (the server gives the newest ones).
const FROM_THE_START = new Date(0).toISOString();

// Home: the logo with the 📋 Plans, 🙋 Down now and 🔔 Inbox buttons, the Friends | Besties pills, then one
// list – the getting-started cards, the story circles, the thin Plans bar ("3 friends are down · 2 plans today"),
// the "Today's drop is live" card and the posts.
// Friends = the posts of your friends, the people you follow (and yours) first, then everyone else's public posts.
// Besties = only posts by the friends you pinned as besties.
// `toTop`: a number that goes up each time the Home tab is tapped while Home is already showing – the feed then
// scrolls back to the top.
// `inboxCount`: how many new things wait in the Inbox 🔔 (for the bell at the top of Home).
// `onPlans`: opens the Plans tab (the clipboard at the top and the thin Plans bar use it).
export function HomePage({ visible, onCamera, onPlans, toTop = 0, inboxCount = 0 }: {
  visible: boolean;
  onCamera: () => void;
  onPlans: () => void;
  toTop?: number;
  inboxCount?: number;
}) {
  const list = useRef<FlatList<DiscoverPost>>(null);
  const lastToTop = useRef(toTop);
  useEffect(() => {
    if (toTop === lastToTop.current) return;
    lastToTop.current = toTop;
    list.current?.scrollToOffset({ offset: 0, animated: true });
  }, [toTop]);
  const { userId, profile } = useMe();
  const { showOptions, showToast } = useOverlays();
  const keepOption = useKeepPost();
  const { report, confirmBlock } = useSafetyActions();
  const tabSpace = useTabBarSpace();
  const [rings, setRings] = useState<Rings | null>(null);
  const [posts, setPosts] = useState<DiscoverPost[] | null>(null);
  const [next, setNext] = useState<DiscoverCursor | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // 👥 The top switch: Friends (the feed – what Home opens on, the owner 29 Dec), Pull up (the friend
  // map, the second page), then Communities. The three sit side by side: tap a word or swipe sideways (on the map a sideways swipe moves the map,
  // so from there you tap). Communities is only built once it is first opened; the feed stays loaded, so switching
  // back keeps your place.
  // 📓 Journal (your own notebook, the owner 31 Dec) sits between Friends and Pull up. Like the map it is only built
  // once it is first opened, and while you are on it a sideways swipe turns its pages, so you leave by tapping a word.
  const [view, setView] = useState<HomeView>('friends');
  const [journalOpened, setJournalOpened] = useState(false);
  const [communitiesOpened, setCommunitiesOpened] = useState(false);
  const pager = useRef<ScrollViewInstance>(null);
  const screenWidth = useWindowDimensions().width;
  const [measuredWidth, setPageWidth] = useState(0);
  const pageWidth = measuredWidth || screenWidth;
  const pickView = useCallback(
    (next: HomeView, slide: boolean) => {
      setView(next);
      if (next === 'communities') setCommunitiesOpened(true);
      if (next === 'journal') setJournalOpened(true);
      if (slide) pager.current?.scrollTo({ x: viewIndex(next) * pageWidth, animated: true });
    },
    [pageWidth],
  );
  // Only the posts on screen play (not while the map or Communities is showing).
  const feedShown = visible && view === 'friends';
  // The pill you're on: Friends (the usual feed) or Besties (only your besties' posts).
  const [tab, setTab] = useState<FeedTab>('friends');
  // Your besties' own posts, for the Besties pill (null = not asked for yet). They are only loaded once you tap
  // that pill – never before, so nothing extra is downloaded for people who don't use it.
  const [bestiePosts, setBestiePosts] = useState<DiscoverPost[] | null>(null);
  const [bestiesFailed, setBestiesFailed] = useState(false);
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
  // 🚀 Sponsored posts (boosts): what the server gave for each sponsored spot so far, in order – a post, or null
  // when there was nothing (that spot is then left out). See lib/sponsoredSlots.ts.
  const coinsHere = useCoinsHere();
  // (Asking for your balance is how the app finds out whether this server has coins at all.)
  useCoins();
  const [sponsored, setSponsored] = useState<(DiscoverPost | null)[]>([]);
  // How far down the Friends list you have got (the place of the lowest post that has been on screen).
  const [deepest, setDeepest] = useState(-1);
  // Only one question at a time; `sponsoredRound` goes up on pull-down, so an old answer is dropped.
  const askingSponsored = useRef(false);
  const sponsoredRound = useRef(0);
  const onBestiesNow = useRef(false);
  // A sponsored post whose answer came after you pulled down to refresh: the server has already counted you for
  // it, so it is kept and shown in the next sponsored spot you reach (without asking again).
  const carriedSponsored = useRef<DiscoverPost | null>(null);
  // The place in the Friends list of the highest post on screen right now (-1 = none yet). A sponsored post whose
  // answer comes after you have already scrolled past its spot is not put in above you (that would push what you
  // are looking at down): it is kept and shown in the next spot further down instead.
  const topShown = useRef(-1);

  // 💬 A comment you wrote that finished sending after you closed the comments (a slow signal): the number on its post
  // catches up. Only while Home is on screen (coming back to Home loads everything again anyway) and only for posts
  // Home shows (under either pill). An older answer never replaces a newer one: each post remembers its newest ask,
  // and a feed load that started before a fresh number was asked for keeps that fresh number.
  const shownIds = useRef(new Set<string>());
  useEffect(() => {
    shownIds.current = new Set([...(posts ?? []), ...(bestiePosts ?? []), ...sponsored.filter((post) => post !== null)].map((post) => post.id));
  }, [posts, bestiePosts, sponsored]);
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
          // (The same post can be in both lists.)
          const withCount = (current: DiscoverPost[] | null) =>
            current?.map((p) => (p.id === postId ? { ...p, commentCount: stats.commentCount } : p)) ?? null;
          setPosts(withCount);
          setBestiePosts(withCount);
          setSponsored((current) => current.map((p) => (p?.id === postId ? { ...p, commentCount: stats.commentCount } : p)));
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

  // 💗 The Besties pill: only posts by your pinned besties, newest first. (The pills only show when this server has
  // besties; without them Home is always the usual feed.) The posts are asked for when you tap the pill, each time
  // you come back to Home on it, when you pin or unpin someone, and on pull-down. The server only gives posts you
  // may see. `current()` says whether this load still counts.
  const onBesties = besties.available && tab === 'besties';
  useEffect(() => {
    onBestiesNow.current = onBesties;
  });
  const loadBestiePosts = useCallback(
    (people: readonly string[], current: () => boolean) => {
      if (people.length === 0) return Promise.resolve();
      const startedAt = Date.now();
      return fetchNewestPostsOf(userId, people, FROM_THE_START)
        .then((found) => {
          if (!current()) return;
          setBestiePosts(keepFreshCounts(found, startedAt));
          setBestiesFailed(false);
        })
        .catch((error) => {
          console.warn("Could not load your besties' posts", error);
          if (current()) setBestiesFailed(true);
        });
    },
    [userId],
  );
  useEffect(() => {
    if (!visible || !onBesties || !bestieKey) return;
    let cancelled = false;
    void loadBestiePosts(bestieKey.split(','), () => !cancelled);
    return () => {
      cancelled = true;
    };
  }, [visible, onBesties, bestieKey, loadBestiePosts]);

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

  // Pull down: everything on Home again – and your besties' posts too, when that is the pill you're on.
  async function refresh() {
    setRefreshing(true);
    // 🚀 The sponsored spots start over too (a post you were already shown isn't given again).
    sponsoredRound.current += 1;
    setSponsored([]);
    setDeepest(-1);
    topShown.current = -1;
    await Promise.all([loadAll(() => true), onBesties ? loadBestiePosts(besties.ids, () => true) : null]);
    setRefreshing(false);
  }

  async function loadMore() {
    // (The Besties pill has no more pages: it shows your besties' newest posts.)
    if (onBesties || !posts || !next || loadingMore) return;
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

  // A change to a post, or posts taken away, shows under both pills (the same post can be in both lists).
  const updatePost = (id: string, change: (post: DiscoverPost) => DiscoverPost) => {
    const apply = (current: DiscoverPost[] | null) => current?.map((post) => (post.id === id ? change(post) : post)) ?? null;
    setPosts(apply);
    setBestiePosts(apply);
    setSponsored((current) => current.map((post) => (post?.id === id ? change(post) : post)));
  };
  // ✏️ One of your posts was edited (caption or place): show the change straight away.
  useEffect(
    () =>
      onPostEdited((id, change) => {
        const apply = (current: DiscoverPost[] | null) => current?.map((post) => (post.id === id ? { ...post, ...change } : post)) ?? null;
        setPosts(apply);
        setBestiePosts(apply);
      }),
    [],
  );

  const removePosts = (gone: (post: DiscoverPost) => boolean) => {
    const apply = (current: DiscoverPost[] | null) => current?.filter((post) => !gone(post)) ?? null;
    setPosts(apply);
    setBestiePosts(apply);
    // (A sponsored post that goes leaves its spot empty: the spot isn't asked for again.)
    setSponsored((current) => current.map((post) => (post && gone(post) ? null : post)));
  };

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
          // ✏️ Change the caption or the place after it's posted.
          { label: 'Edit post', onPress: () => router.push({ pathname: '/post-compose', params: { post: post.id } }) },
          // 🚀 Pay coins so more people see it (only posts for Everyone, and only where the server has coins).
          ...(coinsHere && (post.audience ?? 'everyone') === 'everyone'
            ? [{ label: '🚀 Boost', onPress: () => router.push(`/boost/${post.id}`) }]
            : []),
          keepOption(post.id),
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
                      removePosts((p) => p.id === post.id);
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
          keepOption(post.id),
          { label: 'Report post', onPress: () => report({ user: author, contentType: 'post', contentId: post.id }) },
          {
            label: `Block @${author.username}`,
            destructive: true,
            // Their posts disappear from your feed straight away.
            onPress: () => confirmBlock(author, () => removePosts((p) => p.user_id === author.id)),
          },
        ],
      });
    }
  }

  // Locked drops only get their tiny blurry preview; videos also need the video and its text/sticker layer.
  // (The pictures of both lists are looked up together, so nothing blinks when you change pill.)
  const media = (post: DiscoverPost) => postMedia(post, userId, myDrops);
  const urls = useMediaUrls([
    ...new Set(
      [...(posts ?? []), ...(bestiePosts ?? []), ...sponsored.filter((post) => post !== null)]
        .flatMap((post) => {
          const files = media(post);
          return [files.still, files.video, files.overlay];
        })
        .filter((path): path is string => !!path),
    ),
  ]);

  // The video most in view plays; the others wait.
  const [inView, setInView] = useState<string | null>(null);
  // Every post that's on screen right now (for Who Peeked).
  const [onScreen, setOnScreen] = useState<string[]>([]);
  // 🎵 The post whose song plays right now.
  const [songInView, setSongInView] = useState<string | null>(null);
  const onViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: ListViewToken[] }) => {
    // 🚀 How far down the Friends list you have got (for the sponsored spots; the Besties pill has none).
    if (!onBestiesNow.current) {
      const lowest = Math.max(-1, ...viewableItems.map((entry) => entry.index ?? -1));
      setDeepest((current) => Math.max(current, lowest));
      if (viewableItems.length > 0) topShown.current = Math.min(...viewableItems.map((entry) => entry.index ?? lowest));
    }
    // (A post with several photos and videos counts when any of them is a video.)
    const firstVideo = viewableItems.find((entry) => postHasVideo(entry.item as DiscoverPost | undefined));
    setInView((firstVideo?.item as DiscoverPost | undefined)?.id ?? null);
    setOnScreen(viewableItems.map((entry) => (entry.item as DiscoverPost).id));
    // 🎵 The first post on screen that has a song plays it (one song at a time).
    const firstSong = viewableItems.find((entry) => entry.item && songOf(entry.item as DiscoverPost));
    setSongInView((firstSong?.item as DiscoverPost | undefined)?.id ?? null);
  }, []);

  // Who Peeked: tell the database when a friend's drop is on your screen – and whether you can actually see
  // it (unlocked). Under either pill.
  useEffect(() => {
    for (const post of [...(posts ?? []), ...(bestiePosts ?? [])]) {
      if (!visible || post.drop_day === null || post.user_id === userId || !onScreen.includes(post.id)) continue;
      const { locked } = postMedia(post, userId, myDrops);
      noteDropSeen(post.id, !locked);
    }
  }, [visible, onScreen, posts, bestiePosts, myDrops, dropKey, userId]);

  // 💗 Besties first: each pinned bestie's newest post (from the last 7 days) goes to the top, in the order you
  // pinned them, with a "💗 Bestie" label (lib/besties.ts). Everything else keeps its place.
  const ordered = bestiesFirst(posts ?? [], besties.ids);
  // The Besties pill: only posts by people who are your besties right now (someone you just unpinned goes at once).
  const bestieList = (bestiePosts ?? []).filter((post) => besties.ids.includes(post.user_id));
  // 🚀 The Friends list with the sponsored posts in their spots (after every 4 posts).
  const mixed = mixSponsored(ordered.list, sponsored);
  // The posts in the list right now.
  const showing = onBesties ? bestieList : mixed.list;
  // Where "More from everyone" goes: before the first post from everyone else (a sponsored post doesn't count).
  const dividerBefore = new Set(
    mixed.normal.filter((post, index) => post.fromEveryone && (index === 0 || !mixed.normal[index - 1]?.fromEveryone)).map((post) => post.id),
  );

  // 🚀 Asking for a sponsored post counts as one person having seen it. So it is only asked for when you have
  // scrolled right up to its spot on the Friends list, one at a time, and once per spot – never ahead of time.
  const normalPosts = ordered.list;
  useEffect(() => {
    if (!coinsHere || !feedShown || onBesties || askingSponsored.current) return;
    if (!sponsoredSlotDue(normalPosts, sponsored, deepest)) return;
    const spot = sponsored.length;
    // Where it goes in the list.
    const place = nextSponsoredPlace(normalPosts, sponsored) ?? Infinity;
    const round = sponsoredRound.current;
    askingSponsored.current = true;
    const onList = [...normalPosts, ...sponsored.filter((post) => post !== null)].map((post) => post.id);
    const carried = carriedSponsored.current;
    carriedSponsored.current = null;
    const question = carried
      ? Promise.resolve(carried)
      : fetchNextSponsored(onList)
          // The server only says which post: it is loaded like any other post (author, likes, comments). The
          // server has counted you by now, so a failed load is tried once more before giving up.
          .then((found) =>
            found ? fetchFeedPostById(userId, found.postId).catch(() => fetchFeedPostById(userId, found.postId)) : null,
          )
          .catch(() => null);
    question.then((post) => {
      askingSponsored.current = false;
      // (Pulled down to refresh meanwhile: this answer was for the old list. It is kept for the next spot.)
      if (round !== sponsoredRound.current) {
        if (post) carriedSponsored.current = post;
        return;
      }
      // You have scrolled past this spot meanwhile (it is at or above the highest post on screen): putting it in
      // would push everything you are looking at down. The spot is left out, and the post is kept for the next
      // spot below you (without asking the server again).
      if (post && place <= topShown.current) {
        carriedSponsored.current = post;
        setSponsored((current) => (current.length === spot ? [...current, null] : current));
        return;
      }
      setSponsored((current) => (current.length === spot ? [...current, post] : current));
    });
  });

  // ⭐ Who has Peekaboo+ among the people in the feed: one question for all of them (lib/plus.ts).
  usePlusFor([...(posts ?? []), ...(bestiePosts ?? []), ...sponsored.filter((post) => post !== null)].map((post) => post.user_id));

  const loading = posts === null || rings === null;
  // Nothing at all yet (no friends' stories, no posts): one friendly message instead of two empty sections.
  const nothingYet = !loading && rings.friends.length === 0 && posts.length === 0 && lives.length === 0;
  const invite = () => inviteFriends(profile?.username);

  // Tapping a pill: the other list starts at its top.
  function pickTab(picked: FeedTab) {
    if (picked === tab) return;
    setTab(picked);
    list.current?.scrollToOffset({ offset: 0, animated: false });
  }
  // "Try again" after your besties' posts could not be loaded: the spinner shows while it asks once more.
  function tryBestiesAgain() {
    setBestiesFailed(false);
    setBestiePosts(null);
    void loadBestiePosts(besties.ids, () => true);
  }

  // What the list says when it has no posts to show.
  const empty = loading ? (
    <ActivityIndicator color={colors.accent} style={styles.loading} />
  ) : onBesties ? (
    besties.ids.length === 0 ? (
      <EmptyState
        emoji="💗"
        title="No besties yet"
        message={`Pin up to ${BESTIE_MAX} friends as your besties and their posts show up here. Only you can see who they are.`}>
        <Button title="Pick my besties" icon="heart" onPress={() => router.push('/besties')} />
      </EmptyState>
    ) : bestiesFailed ? (
      // The last try got no answer: say so, instead of "nothing yet" (which may not be true).
      <EmptyState emoji="📡" title="Couldn't load your besties' posts" message="Check your internet and try again.">
        <Button title="Try again" onPress={tryBestiesAgain} />
      </EmptyState>
    ) : bestiePosts !== null ? (
      <EmptyState emoji="🌱" title="Nothing from your besties yet" message="When one of your besties posts, it shows up here.">
        <Button title="See friends' posts" variant="secondary" onPress={() => pickTab('friends')} />
      </EmptyState>
    ) : (
      <ActivityIndicator color={colors.accent} style={styles.loading} />
    )
  ) : nothingYet ? (
    <EmptyState
      emoji="👋"
      title="Welcome to Peekaboo!"
      message="Your friends' stories and posts will show up here. Take a photo to start, or invite some friends!">
      <Button title="Take a photo" icon="camera" onPress={onCamera} />
      <Button title="Invite friends" icon="paper-plane" variant="secondary" onPress={invite} />
    </EmptyState>
  ) : (
    <EmptyState emoji="🔭" title="No posts yet" message="Posts from your friends, people you follow and everyone on Peekaboo land here.">
      <Button title="Take a photo" icon="camera" onPress={onCamera} />
    </EmptyState>
  );

  return (
    <View style={styles.fill}>
      <TabHeader
        logo
        right={
          <>
            {/* 🪙 How many coins you have; opens the coin store. */}
            <CoinChip active={visible} />
            {/* 📋 Plans and 🙋 Down now: each one only shows once the server has it. The clipboard opens the Plans tab. */}
            <PlansHomeButton visible={visible} onOpen={onPlans} />
            <DownNowButton visible={visible} />
            {/* 🔔 The Inbox, with a pink dot when something new waits there. */}
            <CircleButton
              icon="notifications-outline"
              label={inboxCount > 0 ? `Inbox, ${inboxCount} new` : 'Inbox'}
              dot={inboxCount > 0}
              onPress={() => router.push('/inbox')}
            />
          </>
        }
      />
      <HomeSwitch value={view} onChange={(next) => pickView(next, true)} />
      <ScrollView
        ref={pager}
        horizontal
        pagingEnabled
        bounces={false}
        showsHorizontalScrollIndicator={false}
        // On the map a sideways swipe moves the map, not the page.
        scrollEnabled={view !== 'pullup' && view !== 'journal'}
        keyboardShouldPersistTaps="handled"
        style={styles.fill}
        onLayout={(event) => {
          const width = Math.round(event.nativeEvent.layout.width);
          if (width > 0 && width !== pageWidth) {
            setPageWidth(width);
            pager.current?.scrollTo({ x: viewIndex(view) * width, animated: false });
          }
        }}
        onMomentumScrollEnd={(event) => {
          const next = VIEWS[Math.round(event.nativeEvent.contentOffset.x / pageWidth)]?.key;
          if (next && next !== view) {
            Haptics.selectionAsync();
            pickView(next, false);
          }
        }}>
        <View style={[styles.fill, { width: pageWidth }]}>
          {/* Friends | Besties – only when this server has besties. */}
          {besties.available ? <FeedPills value={tab} onChange={pickTab} /> : null}
          <FlatList
            ref={list}
            data={showing}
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
                {/* 👀 An old App Store download (pink icon, old name): "update the app" (nothing at all otherwise). */}
                <UpdateCard watch={visible} />
                {/* 👯 Fewer than 3 friends: people you may know, and a way to add more (nothing at all otherwise). */}
                <FriendSuggestionsCard me={userId} watch={visible} />
                {loading || nothingYet ? null : <StoryRow rings={rings} toGuess={toGuess} lives={lives} onCamera={onCamera} />}
                {/* 📅 "3 friends are down · 2 plans today ›" opens the Plans tab (nothing at all when there is nothing
                    to say). It shows even when the story row doesn't. Not while the Plans tab is off (lib/homeTabs.ts). */}
                {PLANS_TAB_SHOWN ? <PlansBar me={userId} watch={visible} onOpen={onPlans} /> : null}
                {/* 👀 Today's drop has gone off and you haven't posted yours (nothing at all otherwise). */}
                {loading ? null : <DropLiveCard me={userId} watch={visible} />}
              </View>
            }
            ListEmptyComponent={empty}
            ListFooterComponent={
              onBesties ? (
                bestieList.length > 0 ? (
                  <Text style={styles.end}>That&apos;s the latest from your besties 💗</Text>
                ) : undefined
              ) : loadingMore ? (
                <ActivityIndicator color={colors.accent} />
              ) : posts && posts.length > 0 && !next ? (
                <Text style={styles.end}>You&apos;re all caught up 🌱</Text>
              ) : undefined
            }
            renderItem={({ item, index }) => (
              <>
                {/* A little divider where the posts of your friends and the people you follow end, and everyone else's
                    begin. */}
                {(onBesties ? item.fromEveryone && (index === 0 || !showing[index - 1]?.fromEveryone) : dividerBefore.has(item.id)) ? (
                  <Text style={styles.divider}>✨ More from everyone on Peekaboo</Text>
                ) : null}
                <FeedCard
                  post={item}
                  url={urls[media(item).still ?? '']}
                  videoUrl={urls[media(item).video ?? '']}
                  overlayUrl={urls[media(item).overlay ?? '']}
                  active={feedShown && inView === item.id}
                  songOn={feedShown && songInView === item.id}
                  lock={media(item).lock}
                  onLike={(liked) => like(item, liked)}
                  onMenu={() => openMenu(item)}
                  // (No "💗 Bestie" label under the Besties pill: every post there is a bestie's.)
                  bestie={!onBesties && ordered.top.has(item.id)}
                  // 🚀 A boosted post: a small "Sponsored" tag next to the time.
                  sponsored={!onBesties && mixed.sponsored.has(item.id)}
                />
              </>
            )}
          />
        </View>
        {/* 📍 Pull up (the friend map) is the middle page: on it a sideways swipe moves the map, so you tap a word to leave. */}
        <View style={[styles.fill, { width: pageWidth }]}>
          {journalOpened ? <JournalDesk person={userId} embedded active={visible && view === 'journal'} bottomSpace={tabSpace} /> : null}
        </View>
        <View style={[styles.fill, { width: pageWidth }]}>
          <FriendMapView embedded active={visible && view === 'pullup'} bottomSpace={tabSpace} />
        </View>
        {COMMUNITIES_SHOWN ? (
          <View style={[styles.fill, { width: pageWidth }]}>
            {communitiesOpened ? <CommunitiesPage me={userId} visible={visible && view === 'communities'} /> : null}
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

const viewIndex = (view: HomeView) => Math.max(0, VIEWS.findIndex((item) => item.key === view));

const styles = StyleSheet.create({
  hidden: {
    display: 'none',
  },
  // See-through on a Peekaboo+ theme with a moving picture behind (theme.ts pageBackground).
  fill: {
    flex: 1,
    backgroundColor: pageBackground,
  },
  content: {
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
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
