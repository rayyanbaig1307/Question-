import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { FollowButton } from '@/components/FollowButton';
import { useOverlays } from '@/components/Overlays';
import { PersonRow } from '@/components/PersonRow';
import { PullUpCard } from '@/components/PullUp';
import { ScreenHeader } from '@/components/ScreenHeader';
import { describeActivity, useActivity, type ActivityItem } from '@/lib/activity';
import { useMe } from '@/lib/auth';
import { friendlyError } from '@/lib/errors';
import { fetchFollowState, friendAsksIn, relationIn, type FollowState } from '@/lib/follows';
import { friendsChanged } from '@/lib/friends';
import { respondToHitUp, useHitUps, type HitUp } from '@/lib/hitups';
import { clearDeliveredNotifications } from '@/lib/notifications';
import { markProfileScreenshotsSeen, refreshProfileScreenshots, useNewProfileScreenshots } from '@/lib/profileShots';
import { listenForPullUps, myAnswer, refreshPullUps, usePullUps } from '@/lib/pullUp';
import { supabase } from '@/lib/supabase';
import { timeAgo } from '@/lib/time';
import type { Profile, PullUp } from '@/lib/types';
import { useSafetyActions } from '@/lib/useSafetyActions';
import { colors, font, radius, space } from '@/theme';

let inboxListener = 0;

// Your Inbox 🔔 (the bell at the top of Chat), like Instagram's notifications page:
// pull ups 📍 (yours, and friends' invites – the ones you haven't answered first), hit ups and follow requests
// waiting for an answer, then your activity – who liked, commented, became your friend…
// It updates live while open; pull down to refresh too. "Clear" empties the activity list. Leaving marks
// everything as seen.
export default function Inbox() {
  const { userId } = useMe();
  const [focused, setFocused] = useState(false);
  const { hitUps, reload: reloadHitUps } = useHitUps(userId, focused);
  const activity = useActivity(userId, focused);
  // Pull ups 📍 (nothing at all until the server has them).
  const pull = usePullUps(userId, focused);
  const { markSeen, reload: reloadActivity } = activity;
  // 📸 New screenshots of your profile since you last looked (lib/profileShots.ts). One row; it never says who.
  const newShots = useNewProfileScreenshots(userId, focused).fresh;
  // Your follows, with the people asking to follow you (lib/follows.ts). null until the server has answered once.
  const [follow, setFollow] = useState<FollowState | null>(null);
  const requests = follow?.requests ?? null;
  // People whose follow request you answered on this visit: they stay, so you can follow them back right there.
  const [answered, setAnswered] = useState<ReadonlyMap<string, Profile>>(() => new Map());
  const [refreshing, setRefreshing] = useState(false);
  // Pull ups you answered on this visit stay where they are (otherwise the card would jump down the moment you tap,
  // and the next invite's buttons would slide under your finger). The next visit sorts them as usual.
  const [keepPlace, setKeepPlace] = useState<Set<string>>(() => new Set());

  // Each load gets a number, so an answer that comes in after a newer one is already on screen is left out (it may
  // be from before a change).
  const asked = useRef(0);
  const shown = useRef(0);
  const loadRequests = useCallback(() => {
    const ticket = ++asked.current;
    return fetchFollowState(userId)
      .then((state) => {
        if (ticket < shown.current) return;
        shown.current = ticket;
        setFollow(state);
      })
      .catch(() => setFollow((current) => current ?? { follows: false, links: [], rows: [], requests: [], waiting: [] }));
  }, [userId]);

  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      setKeepPlace(new Set());
      setAnswered(new Map());
      loadRequests();
      // Opening the Inbox clears Peekaboo's notifications off your lock screen and the number on the app icon.
      clearDeliveredNotifications();
      // Live while it's open: a like, comment, hit up or follow request shows up straight away.
      // (Several changes close together → one reload.) Each visit gets its own channel name – two listeners
      // on the same name crash the realtime library (see docs/HANDOFF.md).
      let timer: ReturnType<typeof setTimeout> | null = null;
      const soon = () => {
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => {
          reloadActivity();
          reloadHitUps();
          loadRequests();
        }, 600);
      };
      const channel = supabase.channel(`inbox-${userId}-${++inboxListener}`);
      for (const table of ['likes', 'comments', 'comment_likes', 'hit_ups']) {
        channel.on('postgres_changes', { event: '*', schema: 'public', table }, soon);
      }
      // A friend or follow request came in or changed: a load of your friends that started before it may not have it,
      // so the reload asks the server again (it never reuses that older load).
      channel.on('postgres_changes', { event: '*', schema: 'public', table: 'friendships' }, () => {
        friendsChanged();
        soon();
      });
      channel.subscribe();
      // Follows on a channel of their own (so a server without them yet can't stop the updates above).
      const followsChannel = supabase
        .channel(`inbox-follows-${userId}-${inboxListener}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'follows' }, () => {
          friendsChanged();
          soon();
        })
        .subscribe();
      // Pull ups listen on a channel of their own (so a server without them can't stop the updates above).
      const stopPullUps = listenForPullUps(userId);
      return () => {
        if (timer) clearTimeout(timer);
        stopPullUps();
        supabase.removeChannel(channel);
        supabase.removeChannel(followsChannel);
        setFocused(false);
        markSeen();
        markProfileScreenshotsSeen(userId);
      };
    }, [loadRequests, markSeen, reloadActivity, reloadHitUps, userId]),
  );

  async function refresh() {
    setRefreshing(true);
    reloadHitUps();
    reloadActivity();
    await Promise.all([loadRequests(), refreshPullUps(userId, true), refreshProfileScreenshots(userId)]);
    setRefreshing(false);
  }

  // Pull ups you still have to answer first, then by when they start. One you just answered here keeps its place.
  const owed = (pullUp: PullUp) =>
    keepPlace.has(pullUp.id) || (pullUp.sender_id !== userId && myAnswer(pullUp, userId) === 'waiting') ? 0 : 1;
  const pullUps = [...pull.list].sort((a, b) => owed(a) - owed(b) || Date.parse(a.starts_at) - Date.parse(b.starts_at));
  // Follow requests waiting for you, then people who follow you and sent an old friend request ("Follow back" makes
  // you friends), then the ones you answered on this visit ("Follow back" if you don't follow them yet).
  const friendAsks = friendAsksIn(follow, userId);
  const waitingIds = new Set([...(requests ?? []), ...friendAsks].map((request) => request.person.id));
  const requestRows = [
    ...(requests ?? []).map((request) => ({ person: request.person, note: 'Wants to follow you' })),
    ...friendAsks.map((ask) => ({ person: ask.person, note: 'Follows you · wants to be friends' })),
    ...[...answered.values()].flatMap((person) => {
      if (waitingIds.has(person.id)) return [];
      const kind = relationIn(follow, userId, person.id).kind;
      if (kind === 'follows_you') return [{ person, note: 'Follows you now' }];
      if (kind === 'friends') return [{ person, note: "You're friends now" }];
      return [];
    }),
  ];
  const nothing =
    pullUps.length === 0 && hitUps.length === 0 && requestRows.length === 0 && activity.items.length === 0 && newShots === 0;

  return (
    <View style={styles.fill}>
      <ScreenHeader title="Inbox 🔔" />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.accent} />}>
        {nothing && requests !== null ? (
          <EmptyState
            emoji="📭"
            title="All caught up!"
            message={
              pull.available
                ? 'Likes, comments, follow requests, hit ups and pull ups show up here.'
                : 'Likes, comments, follow requests and hit ups show up here.'
            }
          />
        ) : null}

        {pullUps.length > 0 ? (
          <Section title="Pull ups 📍">
            {pullUps.map((pullUp) => (
              <PullUpCard
                key={pullUp.id}
                pullUp={pullUp}
                me={userId}
                onAnswering={() => setKeepPlace((current) => new Set(current).add(pullUp.id))}
              />
            ))}
          </Section>
        ) : null}

        {hitUps.length > 0 ? (
          <Section title="Hit ups 👋">
            {hitUps.map((hitUp) => (
              <HitUpRow key={hitUp.id} hitUp={hitUp} onDone={reloadHitUps} />
            ))}
          </Section>
        ) : null}

        {requestRows.length > 0 ? (
          <Section title="Follow requests 💌">
            {requestRows.map(({ person, note }) => (
              <View key={person.id} style={styles.request}>
                <PersonRow
                  person={person}
                  note={note}
                  right={
                    <FollowButton
                      person={person}
                      relation={relationIn(follow, userId, person.id)}
                      onChanged={() => {
                        setAnswered((current) => new Map(current).set(person.id, person));
                        void loadRequests();
                      }}
                      small
                    />
                  }
                />
              </View>
            ))}
          </Section>
        ) : null}

        {newShots > 0 ? (
          <Section title="Screenshots 📸">
            <Pressable
              style={styles.activity}
              onPress={() => router.push({ pathname: '/screenshots/[id]', params: { id: 'profile' } })}
              accessibilityRole="button"
              accessibilityLabel="See who took screenshots of your profile">
              <View style={styles.shotsIcon}>
                <Text style={styles.shotsEmoji}>📸</Text>
              </View>
              <Text style={styles.activityText} numberOfLines={2}>
                <Text style={styles.name}>Someone screenshotted your profile</Text>
                <Text style={styles.statusText}> · {newShots} new</Text>
              </Text>
              <View style={styles.activityDot} />
              <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
            </Pressable>
          </Section>
        ) : null}

        {activity.items.length > 0 ? (
          <Section
            title="Activity"
            action={
              <Pressable onPress={activity.clear} hitSlop={10} accessibilityRole="button" accessibilityLabel="Clear activity">
                <Text style={styles.clear}>Clear</Text>
              </Pressable>
            }>
            {activity.items.map((item) => (
              <ActivityRow key={`${item.kind}-${item.actor_id}-${item.at}`} item={item} isNew={activity.seenAt !== null && item.at > activity.seenAt} />
            ))}
          </Section>
        ) : null}
      </ScrollView>
    </View>
  );
}

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <View style={styles.sectionHeader}>
        <Text style={styles.sectionTitle}>{title}</Text>
        {action}
      </View>
      {children}
    </View>
  );
}

// One thing that happened: who, what, when. Likes and comments open the post; friend things open the profile.
function ActivityRow({ item, isNew }: { item: ActivityItem; isNew: boolean }) {
  const name = item.actor_name || `@${item.actor_username}`;
  return (
    <Pressable
      style={styles.activity}
      onPress={() => router.push(item.post_id ? `/post/${item.post_id}` : `/profile/${item.actor_id}`)}
      accessibilityRole="button">
      <Avatar path={item.actor_avatar} name={name} size={40} />
      <Text style={styles.activityText} numberOfLines={2}>
        <Text style={styles.name}>{name}</Text> {describeActivity(item)}
        <Text style={styles.statusText}> · {timeAgo(item.at)}</Text>
      </Text>
      {isNew ? <View style={styles.activityDot} /> : null}
      <Ionicons name="chevron-forward" size={16} color={colors.textFaint} />
    </Pressable>
  );
}

// Someone hit you up: Hit back (friends + the chat opens with their message) or Ignore (they're never told).
function HitUpRow({ hitUp, onDone }: { hitUp: HitUp; onDone: () => void }) {
  const { showOptions, showToast } = useOverlays();
  const { report, confirmBlock } = useSafetyActions();
  const [busy, setBusy] = useState<'back' | 'ignore' | null>(null);
  const responding = useRef(false);
  const sender = hitUp.sender;
  const name = sender.display_name || sender.username;

  async function respond(hitBack: boolean) {
    if (responding.current) return;
    responding.current = true;
    setBusy(hitBack ? 'back' : 'ignore');
    try {
      await respondToHitUp(hitUp.id, hitBack);
      onDone();
      if (hitBack) {
        showToast(`You and ${name} can chat now 🎉`);
        router.push(`/chat/${sender.id}`);
      } else {
        showToast("Ignored – they won't be told");
      }
    } catch (error) {
      Alert.alert('Oops', friendlyError(error));
      onDone();
    } finally {
      responding.current = false;
      setBusy(null);
    }
  }

  function openMenu() {
    showOptions({
      title: `@${sender.username}`,
      options: [
        { label: 'See profile', onPress: () => router.push(`/profile/${sender.id}`) },
        { label: 'Report', onPress: () => report({ user: sender, contentType: 'user', contentId: sender.id, onBlocked: onDone }) },
        { label: 'Block', destructive: true, onPress: () => confirmBlock(sender, onDone) },
      ],
    });
  }

  return (
    <View style={styles.hitUp}>
      <View style={styles.hitUpTop}>
        <Pressable onPress={() => router.push(`/profile/${sender.id}`)} accessibilityLabel={`See ${name}'s profile`}>
          <Avatar path={sender.avatar_path} name={name} size={48} />
        </Pressable>
        <View style={styles.rowText}>
          <Text style={styles.name} numberOfLines={1}>
            {name}
          </Text>
          <Text style={styles.statusText}>
            @{sender.username} · {timeAgo(hitUp.created_at)}
          </Text>
        </View>
        <Pressable onPress={openMenu} hitSlop={10} accessibilityLabel="Report or block">
          <Ionicons name="ellipsis-horizontal" size={22} color={colors.textMuted} />
        </Pressable>
      </View>
      <Text style={styles.hitUpMessage}>{hitUp.message ? `“${hitUp.message}”` : '👋 Hit you up'}</Text>
      <View style={styles.hitUpButtons}>
        <Button
          title="Hit back"
          icon="hand-right"
          small
          style={styles.hitUpButton}
          loading={busy === 'back'}
          disabled={busy !== null}
          onPress={() => respond(true)}
        />
        <Button
          title="Ignore"
          variant="secondary"
          small
          style={styles.hitUpButton}
          loading={busy === 'ignore'}
          disabled={busy !== null}
          onPress={() => respond(false)}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  content: {
    padding: space.lg,
    gap: space.lg,
    paddingBottom: space.xxl,
  },
  section: {
    gap: space.sm,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionTitle: {
    ...font.label,
  },
  clear: {
    ...font.small,
    color: colors.accent,
    fontWeight: '800',
  },
  rowText: {
    flex: 1,
    gap: 3,
  },
  name: {
    ...font.body,
    fontSize: 17,
    fontWeight: '800',
  },
  statusText: {
    ...font.small,
  },
  hitUp: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: space.md,
    gap: space.sm,
  },
  hitUpTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  hitUpMessage: {
    ...font.body,
    fontWeight: '700',
  },
  hitUpButtons: {
    flexDirection: 'row',
    gap: space.sm,
  },
  hitUpButton: {
    flex: 1,
  },
  activity: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    padding: space.sm,
  },
  activityText: {
    ...font.body,
    flex: 1,
  },
  activityDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.accent,
  },
  // The round 📸 where a person's photo would be.
  shotsIcon: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.bg,
  },
  shotsEmoji: {
    fontSize: 20,
  },
  request: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    paddingHorizontal: space.md,
  },
});
