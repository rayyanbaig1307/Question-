import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router, useIsFocused } from 'expo-router';
import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, View, type TextInputInstance } from 'react-native';

import { EmptyState } from '@/components/EmptyState';
import { FriendButton } from '@/components/FriendButton';
import { OnlineDot } from '@/components/OnlineDot';
import { PlusStar } from '@/components/PlusStar';
import { usePlusFor } from '@/lib/plus';
import { useOverlays } from '@/components/Overlays';
import { PersonRow } from '@/components/PersonRow';
import { StoryAvatar } from '@/components/StoryAvatar';
import { BirthdayAskCard, BirthdaysToday } from '@/components/home/BirthdayCards';
import { OnlineNoticeCard } from '@/components/home/OnlineNoticeCard';
import { CircleButton } from '@/components/ui/CircleButton';
import { PillButton } from '@/components/ui/PillButton';
import { SearchPill } from '@/components/ui/SearchPill';
import { SectionLabel } from '@/components/ui/SectionLabel';
import { TabHeader } from '@/components/ui/TabHeader';
import { useMe } from '@/lib/auth';
import { localDay, refreshFriendsBirthdays, useFriendsBirthdays } from '@/lib/birthdays';
import { MAX_PINS, pinKeyForFriend, pinKeyForGroup, sortByPins, useChatPins } from '@/lib/chatPins';
import { clearChat, fetchChatPartners, fetchRecentMessages, isChatPhoto, subscribeToMyMessages, type Message } from '@/lib/chat';
import { fetchCloseFriendIds, setCloseFriend } from '@/lib/closeFriends';
import { friendlyError } from '@/lib/errors';
import { fetchFriends, fetchMyFriendLinks, relationFrom, searchUsers, type FriendLink } from '@/lib/friends';
import { fetchFriendSettings, saveFriendSettings, type FriendSettings } from '@/lib/friendSettings';
import { fetchGroupChats, subscribeToGroupChat, type GroupChatSummary } from '@/lib/groupChat';
import { subscribeToGroupGuesses } from '@/lib/groupGuess';
import { groupPhotoOptions } from '@/lib/groupPhoto';
import { fetchGroups, type PeekGroup } from '@/lib/groups';
import { inviteFriends } from '@/lib/invite';
import { refreshFriendsOnline, useFriendsOnline, type Presence } from '@/lib/online';
import { milestoneWords, onPeekMilestone, refreshPeekStreaks, streakLabel, streakSpoken, usePeekStreaks, type PeekStreak } from '@/lib/peekStreaks';
import { usePullUps } from '@/lib/pullUp';
import { timeAgo } from '@/lib/time';
import type { Profile } from '@/lib/types';
import { useSafetyActions } from '@/lib/useSafetyActions';
import { refreshStoryBadges, useStoryBadge } from '@/lib/storyRings';
import { colors, font, radius, space, pageBackground } from '@/theme';
import { GroupTiles } from './GroupTiles';
import { useTabBarSpace } from './HomeTabBar';

type ChatRow = {
  friend: Profile;
  last: Message | null;
  newSnaps: number;
  // How many of those new peeks are photos picked from Photos (they never disappear).
  newPhotos: number;
  newChats: number;
  // You have sent them something (a message, a peek, a voice note…) – ever. Only these friends are listed under CHATS.
  messaged: boolean;
  // Anything from them you haven't opened yet (of any kind – the same as the number on the Chat tab).
  unopened: number;
};

// The Chat page: a search box, your groups as a row of tiles, then your chats, most recent first. Hit ups, friend
// requests and activity live in the Inbox (the 🔔 bell at the top of Home); when something waits there, a row
// near the top of this list says so. Pull down to refresh.
// 💬 Your chats (the owner, 8 Dec 2026: "I should only have people in my DMs who I have messaged"): CHATS lists only
// friends YOU have sent something to (lib/chat.ts fetchChatPartners), and any chat you pinned (Peekaboo+). So
// nobody's message is ever missed, a friend you never wrote to who sent you something you haven't opened yet shows
// under NEW, above CHATS – only until you open it. The pencil at the top puts the cursor in the search box: the
// search finds ALL your friends, so a "new chat" is just finding that friend.
export function ChatPage({ visible, inboxCount, onRefreshInbox }: {
  visible: boolean;
  // New things waiting in your Inbox 🔔 (hit ups, friend requests, activity, pull ups): the number in the
  // "new in your Inbox" row.
  inboxCount: number;
  onRefreshInbox: () => void;
}) {
  const { userId, profile } = useMe();
  const { showOptions, showToast } = useOverlays();
  const { confirmBlock } = useSafetyActions();
  const tabSpace = useTabBarSpace();
  const [rows, setRows] = useState<ChatRow[] | null>(null);
  // ⭐ Who has Peekaboo+ among your chats: one question for all of them (lib/plus.ts).
  usePlusFor((rows ?? []).map((row) => row.friend.id));
  const [groups, setGroups] = useState<PeekGroup[]>([]);
  // Each group's chat: unread count and latest message.
  const [groupChats, setGroupChats] = useState<Map<string, GroupChatSummary>>(new Map());
  // Your per-friend options (pin, mute, hidden stories) and your close friends.
  const [settings, setSettings] = useState<Map<string, FriendSettings>>(new Map());
  const [closeFriends, setCloseFriends] = useState<Set<string>>(new Set());
  // The search bar: filters your chats and finds new people to add.
  const [query, setQuery] = useState('');
  // The text box inside the search bar, so the pencil at the top can put the cursor in it.
  const searchBox = useRef<TextInputInstance>(null);
  const [found, setFound] = useState<{ query: string; people: Profile[] } | null>(null);
  const [links, setLinks] = useState<FriendLink[]>([]);
  // Pull up 📍: the friend menu can start one (only once the server has it; loaded elsewhere).
  const pullUps = usePullUps(userId, false);
  // See who's online 🟢: a green dot on friends who have Peekaboo open, and a small grey "● 5m", "● 3h" or "● 1d"
  // next to the name of friends who were on in the last 2 days. Asked (and drawn again as the times count up) only
  // while this page is the one on screen; nothing at all until the server has it.
  const focused = useIsFocused();
  const online = useFriendsOnline(userId, visible && focused, { draw: visible && focused });
  // Friends' birthdays 🎂: friends who said yes to "Let friends know when it's my birthday" and whose birthday it is
  // today (on this phone's date). Nothing at all until the server has it.
  const birthdays = useFriendsBirthdays(userId, visible && focused);
  // Peek streaks ⚡: "⚡ 12" next to a friend you've swapped peeks with every day ("😴 12" on the last-chance day).
  // Nothing until the server has it.
  const streaks = usePeekStreaks(userId, visible && focused);
  // The one-time "friends can now see when you're on Peekaboo" card is up: the birthday card waits for another time
  // (only one of these cards at once).
  // A peek just came in or went out: ask for the streaks again straight away, so the ⚡ shows the moment you've both
  // sent one (not a minute later).
  const newestPeeks = (rows ?? []).map((row) => (row.last?.kind === 'snap' ? row.last.id : '')).join('|');
  useEffect(() => {
    if (visible && focused && newestPeeks.replace(/\|/g, '') !== '') void refreshPeekStreaks(userId, true);
  }, [visible, focused, newestPeeks, userId]);
  // ⚡ A streak just reached 7, 30, 100… days: a little "well done" (only while this page is the one on screen – in
  // an open chat, the chat says it).
  useEffect(() => {
    if (!(visible && focused)) return;
    return onPeekMilestone((friendId, days) => {
      const friend = rows?.find((row) => row.friend.id === friendId)?.friend;
      if (friend) showToast(milestoneWords(days, friend.display_name || friend.username));
    });
  }, [visible, focused, rows, showToast]);
  const [onlineNoticeUp, setOnlineNoticeUp] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // Your pinned chats (Peekaboo+ ⭐, up to 3), kept on this phone.
  const { pins, plus, toggle: togglePinned } = useChatPins();
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const trimmed = query.trim().replace(/^@/, '');
  const searching = trimmed.length > 0;
  // You tapped another tab while typing in the search box: the keyboard goes away with the page, so it can't
  // stay open over Home or Friends. (When another screen opens on top, the phone looks after the keyboard itself.)
  useEffect(() => {
    if (!visible && focused) searchBox.current?.blur();
  }, [visible, focused]);

  // Who you've ever sent something to, from the server (null = not known yet, or the server can't say). It is asked
  // when the page opens, on pull-to-refresh and after "Clear chat" – not on every message that comes in (that
  // question reads all your messages). In between, the newest messages add anyone you just wrote to.
  const partners = useRef<{ me: string; ids: Set<string> } | null>(null);
  const loadRows = useCallback(
    async (askServer: boolean) => {
      let known = partners.current?.me === userId ? partners.current.ids : null;
      const [rows] = await Promise.all([
        fetchRows(userId, () => known),
        askServer
          ? fetchChatPartners(userId).then(
              (ids) => {
                if (ids) partners.current = { me: userId, ids };
                known = ids ?? known;
              },
              // No signal for that one question: the last good answer is kept.
              (error) => console.warn('Could not load who you have messaged', error),
            )
          : null,
      ]);
      return rows();
    },
    [userId],
  );
  // `askServer`: ask again who you've messaged (see above). A message coming in doesn't need to.
  // Each load gets a number: one that finishes after a newer one started is left out (it may be from before a
  // change, like "Clear chat", or from before the server said who you messaged).
  const loads = useRef(0);
  const refresh = useCallback(
    (askServer = false) => {
      const ticket = ++loads.current;
      loadRows(askServer)
        .then((rows) => {
          if (ticket === loads.current) setRows(rows);
        })
        .catch((error) => {
          console.warn('Could not load chats', error);
          setRows((current) => current ?? []);
        });
    },
    [loadRows],
  );

  useEffect(() => {
    if (!visible) return;
    fetchGroups()
      .then(setGroups)
      .catch(() => {});
    const loadGroupChats = () =>
      fetchGroupChats()
        .then(setGroupChats)
        .catch(() => {});
    loadGroupChats();
    // A vote on a group dare proof changes a message's totals ('UPDATE'), not the Chat list.
    const stopGroupChats = subscribeToGroupChat(null, (change) => {
      if (change.event !== 'UPDATE') loadGroupChats();
    });
    // A group Guess Who 🕵️ was posted or deleted in one of your groups: its line and unread count change.
    const stopGroupGuesses = subscribeToGroupGuesses(null, loadGroupChats);
    fetchFriendSettings(userId)
      .then(setSettings)
      .catch(() => {});
    fetchCloseFriendIds(userId)
      .then(setCloseFriends)
      .catch(() => {});
    refresh(true);
    // Who has a new story (the rings on the pictures below).
    void refreshStoryBadges(userId);
    // Refresh instantly when a message arrives or gets opened.
    const stopMessages = subscribeToMyMessages(`chat-list-${userId}`, () => refresh());
    return () => {
      stopMessages();
      stopGroupChats();
      stopGroupGuesses();
    };
  }, [visible, userId, refresh]);

  // Look people up a moment after you stop typing (and know who you've already asked).
  useEffect(() => {
    if (!trimmed) return;
    // Only the answer for what is typed NOW counts: an older answer that arrives late is dropped, and a search
    // that failed stops the spinner instead of spinning forever.
    let current = true;
    const timer = setTimeout(() => {
      Promise.all([searchUsers(trimmed, userId), fetchMyFriendLinks(userId)])
        .then(([people, myLinks]) => {
          if (!current) return;
          setFound({ query: trimmed, people });
          setLinks(myLinks);
        })
        .catch((error) => {
          console.warn('Search failed', error);
          if (current) setFound({ query: trimmed, people: [] });
        });
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [trimmed, userId]);
  const reloadLinks = () => {
    fetchMyFriendLinks(userId)
      .then(setLinks)
      .catch(() => {});
    refresh();
  };

  // Pull down: fresh chats, groups, Inbox, who's online and whose birthday it is.
  async function pullToRefresh() {
    setRefreshing(true);
    onRefreshInbox();
    void refreshFriendsOnline(userId, true);
    void refreshFriendsBirthdays(userId, localDay(), true);
    void refreshPeekStreaks(userId, true);
    fetchGroups()
      .then(setGroups)
      .catch(() => {});
    fetchGroupChats()
      .then(setGroupChats)
      .catch(() => {});
    try {
      const ticket = ++loads.current;
      const rows = await loadRows(true);
      if (ticket === loads.current) setRows(rows);
    } catch {
      // Keep what's on screen.
    }
    setRefreshing(false);
  }

  // Every friend: pinned chats at the top, in the order you pinned them, then the most recent chats.
  const everyone = rows ? sortByPins(rows, (row) => pinKeyForFriend(row.friend.id), pins) : null;
  const isPinned = (row: ChatRow) => pins.includes(pinKeyForFriend(row.friend.id));
  // CHATS: only friends you have sent something to – and a chat you pinned always stays.
  const chats = (everyone ?? []).filter((row) => row.messaged || isPinned(row));
  // NEW: a friend you never wrote to who sent you something you haven't opened yet. Once you've opened it they leave
  // the list again (unless you reply). So the number on the Chat tab always matches something on this page.
  const newFromOthers = (everyone ?? []).filter((row) => !row.messaged && !isPinned(row) && row.unopened > 0);
  // While searching: ALL your friends whose name matches (also ones not in your chats, so you can start a chat with
  // anyone), and new people (not friends yet) below.
  const needle = trimmed.toLowerCase();
  const matching = (everyone ?? []).filter(
    (row) =>
      row.friend.username.toLowerCase().includes(needle) ||
      (row.friend.display_name ?? '').toLowerCase().includes(needle),
  );
  const friendIds = new Set((rows ?? []).map((row) => row.friend.id));
  const newPeople = found && found.query === trimmed ? found.people.filter((person) => !friendIds.has(person.id)) : null;
  const relationWith = (personId: string) =>
    relationFrom(links.find((link) => link.requester_id === personId || link.addressee_id === personId) ?? null, userId);

  // A pinned chat whose friend or group is gone (unfriended, left) doesn't use up one of the 3 places.
  const stillThere = (key: string) =>
    key.startsWith('group:')
      ? groups.length === 0 || groups.some((group) => pinKeyForGroup(group.id) === key)
      : (rows ?? []).some((row) => pinKeyForFriend(row.friend.id) === key);

  // "📌 Pin to top" / "Unpin" in a chat's hold-down menu. Pinning is Peekaboo+ ⭐ – without it, this shows
  // what Peekaboo+ is.
  function pinOption(key: string) {
    const isPinned = pins.includes(key);
    return {
      label: isPinned ? '📌 Unpin' : '📌 Pin to top',
      onPress: async () => {
        if (!plus) {
          router.push('/plus');
          return;
        }
        const result = await togglePinned(key, stillThere);
        if (!active.current) return;
        if (result === 'pinned') showToast('Pinned to the top 📌');
        else if (result === 'unpinned') showToast('Unpinned');
        else if (result === 'full') showToast(`You can pin up to ${MAX_PINS} chats. Unpin one first.`);
        else router.push('/plus');
      },
    };
  }

  // Hold down a group: pin it to the top, open its chat, or change its picture 📷 (any member may – lib/groupPhoto.ts;
  // the tiles only show groups you are in). The tiles load again after a new picture.
  function openGroupMenu(group: PeekGroup) {
    if (!active.current) return;
    showOptions({
      title: group.name,
      options: [
        pinOption(pinKeyForGroup(group.id)),
        { label: '💬 Open group chat', onPress: () => router.push(`/groups/chat/${group.id}`) },
        ...groupPhotoOptions(userId, group, {
          showToast,
          stillHere: () => active.current,
          onChanged: () => {
            fetchGroups()
              .then((loaded) => {
                if (active.current) setGroups(loaded);
              })
              .catch(() => {});
          },
        }),
      ],
    });
  }

  // Hold down a chat: options for that friend.
  function openFriendMenu(friend: Profile) {
    if (!active.current) return;
    const current = settings.get(friend.id);
    const name = friend.display_name || friend.username;
    const close = closeFriends.has(friend.id);
    const change = async (changes: Partial<Omit<FriendSettings, 'friend_id'>>, done: string) => {
      if (!active.current) return;
      try {
        const saved = await saveFriendSettings(userId, friend.id, changes);
        if (!active.current) return;
        setSettings((map) => new Map(map).set(friend.id, saved));
        // Hiding (or showing) their stories takes their ring away (or brings it back) straight away.
        if ('mute_stories' in changes) void refreshStoryBadges(userId, true);
        showToast(done);
      } catch (error) {
        Alert.alert('Could not save', friendlyError(error));
      }
    };
    showOptions({
      title: name,
      options: [
        pinOption(pinKeyForFriend(friend.id)),
        {
          label: current?.mute_messages ? '🔔 Unmute notifications' : '🔕 Mute notifications',
          onPress: () =>
            change(
              { mute_messages: !current?.mute_messages },
              current?.mute_messages ? `Notifications from ${name} are back on` : `${name} is muted – no notifications from them`,
            ),
        },
        {
          label: current?.mute_stories ? '👀 Show their stories again' : '🙈 Hide their stories',
          onPress: () =>
            change(
              { mute_stories: !current?.mute_stories },
              current?.mute_stories ? `${name}'s stories are back on Home` : `${name}'s stories won't show on Home`,
            ),
        },
        {
          label: close ? '⭐ Remove from close friends' : '⭐ Add to close friends',
          onPress: async () => {
            if (!active.current) return;
            try {
              await setCloseFriend(userId, friend.id, !close);
              if (!active.current) return;
              setCloseFriends((set) => {
                const next = new Set(set);
                if (close) next.delete(friend.id);
                else next.add(friend.id);
                return next;
              });
              showToast(close ? `${name} is no longer a close friend` : `${name} is a close friend now ⭐`);
            } catch (error) {
              Alert.alert('Could not save', friendlyError(error));
            }
          },
        },
        ...(pullUps.available
          ? [{ label: '📍 Pull up', onPress: () => router.push({ pathname: '/pull-up/new', params: { friends: friend.id } }) }]
          : []),
        { label: '👤 See profile', onPress: () => router.push(`/profile/${friend.id}`) },
        {
          label: '🧹 Clear chat',
          destructive: true,
          onPress: () =>
            Alert.alert(`Clear your chat with ${name}?`, `It's only cleared for you – ${name} still has it.`, [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Clear',
                style: 'destructive',
                onPress: async () => {
                  if (!active.current) return;
                  try {
                    await clearChat(friend.id);
                    if (!active.current) return;
                    showToast('Chat cleared 🧹');
                    refresh(true);
                  } catch (error) {
                    Alert.alert('Could not clear', friendlyError(error));
                  }
                },
              },
            ]),
        },
        { label: '🚫 Block', destructive: true, onPress: () => confirmBlock(friend, () => refresh()) },
      ],
    });
  }

  // One chat row (under CHATS, NEW, or in the search results).
  const renderRow = (row: ChatRow) => (
    <ChatRowView
      row={row}
      me={userId}
      pinned={isPinned(row)}
      muted={!!settings.get(row.friend.id)?.mute_messages}
      presence={online.get(row.friend.id) ?? null}
      birthday={birthdays.has(row.friend.id)}
      streak={streaks.get(row.friend.id) ?? null}
      onMenu={() => openFriendMenu(row.friend)}
    />
  );

  return (
    <View style={styles.fill}>
      <TabHeader
        title="Chat"
        right={<CircleButton icon="create-outline" label="New chat" onPress={() => searchBox.current?.focus()} />}
      />
      <SearchPill
        value={query}
        onChangeText={setQuery}
        placeholder="Search friends"
        label="Search friends"
        inputRef={searchBox}
        style={styles.search}
      />
      {rows === null ? (
        <ActivityIndicator color={colors.accent} style={styles.loading} />
      ) : (
        <FlatList
          data={searching ? matching : chats}
          keyExtractor={(row) => row.friend.id}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pullToRefresh} tintColor={colors.accent} />}
          contentContainerStyle={[styles.list, { paddingBottom: tabSpace + space.lg }]}
          ListHeaderComponent={
            searching ? (
              matching.length > 0 ? <SectionLabel title="CHATS" style={styles.section} /> : undefined
            ) : (
            <>
              {/* 🎂 Friends whose birthday it is today (only friends who said yes), then at most one one-time card: "friends
                  can now see when you're on Peekaboo" first, then "Let your friends know when it's your birthday?" (only
                  if you saved a birthday and haven't answered). */}
              <BirthdaysToday people={rows.filter((row) => birthdays.has(row.friend.id)).map((row) => row.friend)} />
              <OnlineNoticeCard me={userId} watch={visible && focused} onShowing={setOnlineNoticeUp} />
              {onlineNoticeUp ? null : <BirthdayAskCard me={userId} watch={visible && focused} />}
              {inboxCount > 0 ? (
                <Pressable
                  style={({ pressed }) => [styles.inboxRow, pressed && styles.inboxRowPressed]}
                  onPress={() => router.push('/inbox')}
                  accessibilityRole="button"
                  accessibilityLabel={`${inboxCount} new in your Inbox`}>
                  <Text style={styles.inboxEmoji}>🔔</Text>
                  <Text style={styles.inboxText}>
                    {inboxCount} new in your Inbox
                  </Text>
                  <Ionicons name="chevron-forward" size={18} color={colors.textMuted} />
                </Pressable>
              ) : null}
              {rows.length > 0 ? (
                <>
                  {/* Your groups: a row of tiles you slide sideways (the last tile makes a new group). */}
                  <SectionLabel
                    title="GROUPS"
                    action={{ label: '+ New', onPress: () => router.push('/groups/new'), accessibilityLabel: 'New group' }}
                    style={styles.section}
                  />
                  <GroupTiles groups={groups} chats={groupChats} pins={pins} onMenu={openGroupMenu} />
                  {/* Something you haven't opened yet from a friend you never wrote to (they're not under CHATS). */}
                  {newFromOthers.length > 0 ? (
                    <>
                      <SectionLabel title="NEW" style={styles.section} />
                      {newFromOthers.map((row) => (
                        <Fragment key={row.friend.id}>{renderRow(row)}</Fragment>
                      ))}
                    </>
                  ) : null}
                  <SectionLabel title="CHATS" style={styles.section} />
                </>
              ) : null}
            </>
            )
          }
          ListFooterComponent={
            searching ? (
              <View>
                <SectionLabel title="ADD FRIENDS" style={styles.section} />
                {newPeople === null ? (
                  <ActivityIndicator color={colors.accent} style={styles.searchLoading} />
                ) : newPeople.length === 0 ? (
                  <Text style={styles.searchEmpty}>Nobody new called @{trimmed}. Check the spelling, or invite them!</Text>
                ) : (
                  <View style={styles.people}>
                    {newPeople.map((person) => (
                      <PersonRow
                        key={person.id}
                        person={person}
                        right={<FriendButton person={person} relation={relationWith(person.id)} onChanged={reloadLinks} small />}
                      />
                    ))}
                  </View>
                )}
              </View>
            ) : undefined
          }
          ListEmptyComponent={
            searching ? undefined : rows.length === 0 ? (
            <EmptyState
              emoji="👀"
              title="It's quiet in here… too quiet"
              message="No friends yet. Invite your crew and start swapping peeks!">
              <PillButton title="Invite friends" icon="paper-plane" onPress={() => inviteFriends(profile?.username)} />
              <PillButton title="Find friends" icon="search" tone="soft" onPress={() => router.push('/friends')} />
            </EmptyState>
            ) : (
              // You have friends, but you haven't sent anyone anything yet.
              <Text style={styles.noChats}>{NO_CHATS_YET}</Text>
            )
          }
          renderItem={({ item }) => renderRow(item)}
        />
      )}
    </View>
  );
}

// Under CHATS when you haven't sent anyone anything yet.
export const NO_CHATS_YET = "No chats yet. Tap the pencil at the top, or search a friend's name, to start one.";

// Loads your friends and newest messages. `partners` is read once everything is in (it may be asked for at the same
// time): who you've ever sent something to, or null if the server has never said (an older server): then the list
// is worked out from your newest messages alone.
async function fetchRows(me: string, partners: () => Set<string> | null): Promise<() => ChatRow[]> {
  const [friends, messages] = await Promise.all([fetchFriends(me), fetchRecentMessages(me)]);
  return () => buildRows(me, friends, messages, partners());
}

// `partners`: everyone you have ever sent something to (null = the server can't say). Your newest messages always
// count too, so a chat you just started shows straight away.
function buildRows(me: string, friends: Profile[], messages: Message[], partners: Set<string> | null): ChatRow[] {
  const sentTo = new Set(partners ?? []);
  for (const m of messages) {
    // A screenshot notice is sent by the app itself, not by you (the server doesn't count it either).
    if (m.sender_id === me && m.kind !== 'screenshot') sentTo.add(m.recipient_id);
  }
  const rows = friends.map((friend) => {
    const withFriend = messages.filter((m) => m.sender_id === friend.id || m.recipient_id === friend.id);
    const unopened = withFriend.filter((m) => m.sender_id === friend.id && m.opened_at === null);
    return {
      friend,
      last: withFriend[0] ?? null,
      newSnaps: unopened.filter((m) => m.kind === 'snap').length,
      newPhotos: unopened.filter((m) => m.kind === 'snap' && isChatPhoto(m)).length,
      newChats: unopened.filter((m) => m.kind === 'text' || m.kind === 'voice' || m.kind === 'reaction' || m.kind === 'dare').length,
      messaged: sentTo.has(friend.id),
      unopened: unopened.length,
    };
  });
  // Most recent conversations first; friends you haven't talked to yet at the bottom.
  return rows.sort((a, b) => (b.last?.created_at ?? '').localeCompare(a.last?.created_at ?? ''));
}

function describe(row: ChatRow, me: string): {
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  label: string;
  bold: boolean;
} {
  const { last } = row;
  if (row.newSnaps > 0) {
    // Only photos picked from Photos are new: say so (they don't disappear like a peek).
    const onlyPhotos = row.newPhotos === row.newSnaps;
    // Pink in every theme, like the dot on the right of the row.
    return { icon: onlyPhotos ? 'image' : 'square', color: colors.pink, label: onlyPhotos ? 'New Photo' : 'New Peek', bold: true };
  }
  if (row.newChats > 0) return { icon: 'chatbubble', color: colors.blue, label: 'New Chat', bold: true };
  if (!last) return { icon: 'chatbubble-outline', color: colors.textFaint, label: 'Tap to chat', bold: false };
  if (last.kind === 'screenshot') {
    const theyDidIt = last.sender_id !== me;
    return {
      icon: 'camera',
      color: colors.purple,
      label: theyDidIt ? 'Took a screenshot! 📸' : 'You took a screenshot',
      bold: theyDidIt && !last.opened_at,
    };
  }
  if (last.kind === 'reaction') {
    const theyDidIt = last.sender_id !== me;
    return {
      icon: 'happy',
      color: colors.pink,
      label: theyDidIt ? `Reacted ${last.body} to your story` : `You reacted ${last.body}`,
      bold: theyDidIt && !last.opened_at,
    };
  }
  if (last.kind === 'dare') {
    const theyDidIt = last.sender_id !== me;
    return {
      icon: 'flag',
      color: colors.pink,
      label: theyDidIt ? 'Dared you 🎯' : 'You sent a dare',
      bold: theyDidIt && !last.opened_at,
    };
  }
  if (last.kind === 'sticker') {
    const theyDidIt = last.sender_id !== me;
    return {
      icon: 'happy',
      color: colors.yellow,
      label: theyDidIt ? 'Sent you a sticker ✨' : 'You sent a sticker',
      bold: theyDidIt && !last.opened_at,
    };
  }
  if (last.kind === 'voice') {
    return { icon: 'mic', color: colors.pink, label: last.sender_id === me ? 'You sent a voice note' : 'Voice note 🎤', bold: false };
  }
  const color = last.kind === 'snap' ? colors.accent : colors.blue;
  if (last.sender_id === me) {
    return { icon: last.opened_at ? 'paper-plane-outline' : 'paper-plane', color, label: last.opened_at ? 'Opened' : 'Delivered', bold: false };
  }
  return { icon: last.kind === 'snap' ? 'square-outline' : 'chatbubble-outline', color, label: 'Received', bold: false };
}

// How much the 🎂, the "3h" and the 📌 next to a name may grow with the phone's text size.
const BADGE_MAX_SCALE = 1.4;

function ChatRowView({ row, me, pinned, muted, presence, birthday, streak, onMenu }: {
  row: ChatRow;
  me: string;
  pinned: boolean;
  muted: boolean;
  // See who's online 🟢: they have Peekaboo open right now (a small green dot on their picture), or how long ago
  // they had it open (a small grey dot and "5m", "3h" or "1d" next to their name, up to 2 days). null: nothing.
  presence: Presence | null;
  // It's their birthday today (and they said friends may know): a 🎂 next to their name.
  birthday: boolean;
  // Your peek streak with them ⚡ (2 days or more), or null.
  streak: PeekStreak | null;
  onMenu: () => void;
}) {
  const status = describe(row, me);
  // Screen readers treat the row as one button, so their story is offered as an extra action on it.
  const story = useStoryBadge(me, row.friend.id);
  const name = row.friend.display_name || row.friend.username;
  const statusLine = `${status.label}${row.last ? ` · ${timeAgo(row.last.created_at)}` : ''}`;
  const online = presence?.online === true;
  // Something new from them that you haven't opened (a peek, a photo or a chat): a pink dot on the right.
  const hasNew = row.newSnaps + row.newPhotos + row.newChats > 0;
  // The green dot, the 🎂, the 📌 and the muted bell can't be heard (or are read out as "pushpin"), and a bare "3h"
  // makes no sense, so the row says them itself: "Online now" or "Active 3 hours ago" first (otherwise it reads the
  // row's words).
  const extras = [
    presence ? presence.spoken : null,
    birthday ? 'Birthday today' : null,
    streak ? streakSpoken(streak) : null,
    pinned ? 'Pinned' : null,
    muted ? 'Muted' : null,
  ].filter(Boolean);
  return (
    <Pressable
      onPress={() => router.push(`/chat/${row.friend.id}`)}
      accessibilityRole="button"
      accessibilityLabel={extras.length > 0 ? `${name}. ${extras.join('. ')}. ${statusLine}` : undefined}
      accessibilityActions={story ? [{ name: 'watchStory', label: 'Watch their story' }] : undefined}
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === 'watchStory') {
          router.push({ pathname: '/stories/[user]', params: { user: row.friend.id } });
        }
      }}
      onLongPress={() => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        onMenu();
      }}
      accessibilityHint="Hold for options"
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}>
      {/* With a story: a ring, and tapping the picture opens the story. Otherwise it opens the chat like the row. */}
      <View>
        <StoryAvatar
          person={row.friend}
          size={52}
          onPress={() => router.push(`/chat/${row.friend.id}`)}
          onLongPress={() => {
            Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            onMenu();
          }}
        />
        {online ? <OnlineDot size={52} /> : null}
      </View>
      <View style={styles.rowText}>
        <View style={styles.nameRow}>
          <Text style={[styles.name, styles.nameText]} numberOfLines={1}>
            {name}
          </Text>
          {/* The gold "⭐ Plus" badge, as on their profile (nothing for everyone else). */}
          <PlusStar userId={row.friend.id} name={name} />
          {/* The 🎂, the "3h" and the 📌 grow with big text only a little, so the name gives way first and they
              can never push the 📌 and the bell off. */}
          {birthday ? (
            <Text style={styles.cake} maxFontSizeMultiplier={BADGE_MAX_SCALE}>
              🎂
            </Text>
          ) : null}
          {/* Peek streak: "⚡ 12", or "😴 12" when today is the last chance. (Screen readers hear it from the row.) */}
          {streak ? (
            <Text
              style={styles.streak}
              numberOfLines={1}
              maxFontSizeMultiplier={BADGE_MAX_SCALE}
              accessibilityElementsHidden
              importantForAccessibility="no">
              {streakLabel(streak)}
            </Text>
          ) : null}
          {/* How long ago they were on: a small grey dot (the green dot, gone grey) and "3h" – so it doesn't look like
              the time of the last message on the line below. Quiet, and it never gets smaller (the name ends in "…"
              instead). Screen readers hear "Active 3 hours ago" from the row itself. */}
          {presence && !presence.online && presence.ago ? (
            <View style={styles.agoBox} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <View style={styles.agoDot} />
              <Text style={styles.ago} numberOfLines={1} maxFontSizeMultiplier={BADGE_MAX_SCALE}>
                {presence.ago}
              </Text>
            </View>
          ) : null}
          {pinned ? (
            <Text style={styles.pin} maxFontSizeMultiplier={BADGE_MAX_SCALE}>
              📌
            </Text>
          ) : null}
          {muted ? <Ionicons name="notifications-off" size={14} color={colors.textMuted} /> : null}
        </View>
        <View style={styles.status}>
          <Ionicons name={status.icon} size={14} color={status.color} />
          <Text style={[styles.statusText, status.bold && { color: status.color, fontWeight: '900' }]}>
            {statusLine}
          </Text>
        </View>
      </View>
      {/* Only for the eyes: the line under the name already says "New Peek" or "New Chat". */}
      {hasNew ? <View style={styles.newDot} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  inboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginHorizontal: space.lg,
    marginBottom: space.md,
    paddingHorizontal: space.md,
    paddingVertical: space.md,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
  },
  inboxRowPressed: {
    backgroundColor: colors.cardPressed,
  },
  inboxEmoji: {
    fontSize: 18,
  },
  inboxText: {
    ...font.body,
    fontWeight: '800',
    flex: 1,
  },
  // See-through on a Peekaboo+ theme with a moving picture behind (theme.ts pageBackground).
  fill: {
    flex: 1,
    backgroundColor: pageBackground,
  },
  loading: {
    marginTop: space.xxl,
  },
  list: {
    paddingBottom: space.xxl,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  rowPressed: {
    backgroundColor: colors.card,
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
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  nameText: {
    flexShrink: 1,
  },
  pin: {
    fontSize: 12,
  },
  // "● 3h" next to the name: never cut.
  agoBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    flexShrink: 0,
  },
  agoDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: colors.textFaint,
  },
  ago: {
    ...font.small,
    fontSize: 12,
    fontWeight: '700',
  },
  cake: {
    fontSize: 15,
  },
  // Peek streak ⚡ 12 (it never gets narrower: the name ends in "…" instead).
  streak: {
    flexShrink: 0,
    fontSize: 14,
    fontWeight: '800',
    color: colors.text,
  },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  // With big text a long line ("Reacted 😂 to your story · 3h") goes onto a second line instead of off the row.
  statusText: {
    ...font.small,
    flexShrink: 1,
  },
  // Something new in this chat: a pink dot on the right of the row.
  newDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.pink,
  },
  // The search box has no space at its sides by itself: the page gives it the same as the rows.
  search: {
    marginHorizontal: space.lg,
    marginBottom: space.sm,
  },
  searchLoading: {
    marginTop: space.md,
  },
  searchEmpty: {
    ...font.small,
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
  },
  people: {
    paddingHorizontal: space.lg,
    gap: space.sm,
  },
  // "No chats yet…" under CHATS.
  noChats: {
    ...font.small,
    paddingHorizontal: space.lg,
    paddingTop: space.xs,
  },
  // The small grey labels ("GROUPS", "NEW", "CHATS") line up with the rows under them.
  section: {
    marginHorizontal: space.lg,
    marginTop: space.sm,
  },
});
