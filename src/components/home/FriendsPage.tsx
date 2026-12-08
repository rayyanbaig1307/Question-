import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';

import { EmptyState } from '@/components/EmptyState';
import { FriendButton } from '@/components/FriendButton';
import { PersonRow } from '@/components/PersonRow';
import { CircleButton } from '@/components/ui/CircleButton';
import { PillButton } from '@/components/ui/PillButton';
import { SearchPill } from '@/components/ui/SearchPill';
import { SectionLabel } from '@/components/ui/SectionLabel';
import { TabHeader } from '@/components/ui/TabHeader';
import { useMe } from '@/lib/auth';
import { refreshBesties, useBesties } from '@/lib/besties';
import { fetchFriendSuggestions, friendCount, suggestionWhy, type Suggestion } from '@/lib/friendSuggestions';
import { fetchMyFriendLinks, filterPeople, friendsChanged, otherPerson, relationFrom, searchUsers, type FriendLink } from '@/lib/friends';
import { hiddenSuggestionIds, hideSuggestion } from '@/lib/hiddenSuggestions';
import { inviteFriends } from '@/lib/invite';
import { usePlusFor } from '@/lib/plus';
import { supabase } from '@/lib/supabase';
import type { Profile } from '@/lib/types';
import { colors, font, pageBackground, space } from '@/theme';
import { FriendPill } from './friends/FriendPill';
import { InviteFriendsCard } from './friends/InviteFriendsCard';
import { LinkRow } from './friends/LinkRow';
import { PersonLine } from './friends/PersonLine';
import { useTabBarSpace } from './HomeTabBar';

// ➕ Quick Add (the owner, 8 Dec 2026: "allow me to see users that I have not added yet"): how many people the
// server is asked for. It never gives more than 50 (a server without Quick Add yet: 30). All of them are shown,
// minus the ones you hid with ✕ and the people who already added you (they are shown once, as a request).
const QUICK_ADD_ASKED = 50;
// How much the page's own words may grow with the phone's big-text setting.
const BIG_TEXT_LIMIT = 1.4;

// Each visit gets its own channel name – two listeners on the same name break the realtime library (docs/HANDOFF.md).
let friendsListener = 0;

// The Friends tab: search for people, invite friends, open your friends list and your besties, answer the
// people who added you, and add people with one tap (Quick Add: friends of your friends first, then everyone
// your age you haven't added yet – the server picks them, lib/friendSuggestions.ts).
// `visible`: the home screen is showing and this is the page you're on. Nothing is loaded or listened to
// while it isn't.
export function FriendsPage({ visible }: { visible: boolean }) {
  const { userId, profile } = useMe();
  const tabSpace = useTabBarSpace();
  // 💗 Besties: the row only shows once the server has besties.
  const besties = useBesties(userId, visible);
  // Every friend, request you sent and request you got. null until the server has answered once.
  const [links, setLinks] = useState<FriendLink[] | null>(null);
  // ➕ Quick Add (from the server – lib/friendSuggestions.ts), and the ones you hid with ✕ on this phone.
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  // The first try for each is over (it worked or it failed): the spinner goes away.
  const [linksTried, setLinksTried] = useState(false);
  const [quickAddTried, setQuickAddTried] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // The search box, and what the server found for it.
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<{ query: string; people: Profile[] } | null>(null);

  // Each load gets a number, so an answer that comes in after a newer one is already on screen is left out (it may
  // be from before a change). A load that fails keeps what is on screen.
  const asked = useRef(0);
  const shown = useRef(0);
  // The number of the list on screen. A button that shows the server's answer to "Add" uses it to know when the
  // list is newer than that answer (components/home/friends/FriendPill.tsx).
  const [linksNumber, setLinksNumber] = useState(0);
  const loadLinks = useCallback(() => {
    const ticket = ++asked.current;
    return fetchMyFriendLinks(userId)
      .then((list) => {
        if (ticket < shown.current) return;
        shown.current = ticket;
        setLinks(list);
        setLinksNumber(ticket);
      })
      .catch((error) => console.warn('Could not load friends', error))
      .finally(() => setLinksTried(true));
  }, [userId]);

  // Quick Add, and who you hid. Only the newest ask counts. The list is kept while you tap Add, so a person you
  // just added stays put (with "Requested" on their button) until the next time it is loaded.
  const askedQuickAdd = useRef(0);
  // The number of the Quick Add list on screen (see `answered` below).
  const [quickAddNumber, setQuickAddNumber] = useState(0);
  const loadQuickAdd = useCallback(() => {
    const ticket = ++askedQuickAdd.current;
    return Promise.all([fetchFriendSuggestions(userId, QUICK_ADD_ASKED), hiddenSuggestionIds(userId)])
      .then(([list, saved]) => {
        if (ticket !== askedQuickAdd.current) return;
        // null = this server has no suggestions (yet): nobody to show, and nothing is wrong.
        setSuggestions(list ?? []);
        setQuickAddNumber(ticket);
        setHidden((current) => new Set([...current, ...saved]));
      })
      .catch((error) => console.warn('Could not load Quick Add', error))
      .finally(() => setQuickAddTried(true));
  }, [userId]);

  // People who added you and got your answer on this page (yes or no), with the number of the newest Quick Add
  // ask at that moment. The list on screen may be from before your answer and still have them in it:
  // they stay out of it until a list asked for after your answer comes in (then the server decides again).
  const [answered, setAnswered] = useState<ReadonlyMap<string, number>>(new Map());

  // Your friends changed (you added, accepted or declined someone here, or a live update says someone else did):
  // the next load asks the server again instead of reusing one that started before the change. Gives back the
  // number of that load.
  const changed = useCallback(() => {
    friendsChanged();
    void loadLinks();
    return asked.current;
  }, [loadLinks]);

  // Load each time you come to this page, and listen for friend changes while you're on it (someone adds you,
  // or accepts your request).
  useEffect(() => {
    if (!visible) return;
    void loadLinks();
    void loadQuickAdd();
    const channel = supabase
      .channel(`friends-page-${userId}-${++friendsListener}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships' }, changed)
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [visible, userId, loadLinks, loadQuickAdd, changed]);

  // Search a moment after you stop typing.
  const trimmed = query.trim().replace(/^@/, '');
  useEffect(() => {
    if (!visible || !trimmed) return;
    // Only the answer for what is typed NOW counts: an older answer that arrives late is dropped, and a search
    // that failed stops the spinner (it shows as "nobody found") instead of spinning forever.
    let current = true;
    const timer = setTimeout(() => {
      searchUsers(trimmed, userId)
        .then((people) => current && setResults({ query: trimmed, people }))
        .catch((error) => {
          console.warn('Search failed', error);
          if (current) setResults({ query: trimmed, people: [] });
        });
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [trimmed, userId, visible]);

  const pullToRefresh = async () => {
    setRefreshing(true);
    friendsChanged();
    await Promise.all([loadLinks(), loadQuickAdd(), refreshBesties(userId, true)]);
    setRefreshing(false);
  };

  // ✕ on a suggestion: gone from the list at once, and remembered on this phone (lib/hiddenSuggestions.ts).
  const hide = (personId: string) => {
    setHidden((current) => new Set(current).add(personId));
    void hideSuggestion(userId, personId);
  };

  const invite = () => inviteFriends(profile?.username);

  const all = links ?? [];
  const relationWith = (personId: string) =>
    relationFrom(all.find((link) => link.requester_id === personId || link.addressee_id === personId) ?? null, userId);
  // After a change with a person on this page (from their row or a search result): your friends load again. If
  // they had added you, your answer is in, so they don't pop back up under Quick Add right away.
  const changedWith = (personId: string) => {
    const theyAddedYou = relationWith(personId).kind === 'received';
    return () => {
      if (theyAddedYou) setAnswered((current) => new Map(current).set(personId, askedQuickAdd.current));
      return changed();
    };
  };
  const answeredHere = (personId: string) => {
    const at = answered.get(personId);
    return at !== undefined && quickAddNumber <= at;
  };
  // The people who added you and are waiting for your answer.
  const received = all.filter((link) => link.status === 'pending' && link.addressee_id === userId && link.requester);
  // Everyone the server gave, minus the ones you hid. Someone who added you is shown once, as a request – not a
  // second time under Quick Add.
  const quickAdd = suggestions.filter(
    (suggestion) =>
      !hidden.has(suggestion.person.id) &&
      !received.some((link) => link.requester_id === suggestion.person.id) &&
      !answeredHere(suggestion.person.id),
  );

  // The search: your own friends that match (by name or username) come first, then other people on Peekaboo
  // whose username starts with what you typed.
  const friends = all
    .filter((link) => link.status === 'accepted')
    .map((link) => otherPerson(link, userId))
    .filter((person): person is Profile => person !== null)
    .sort((a, b) => (a.display_name || a.username).localeCompare(b.display_name || b.username));
  const friendMatches = trimmed ? filterPeople(friends, trimmed) : [];
  const found = trimmed && results && results.query === trimmed ? results.people : null;
  const newPeople = (found ?? []).filter((person) => !friendMatches.some((friend) => friend.id === person.id));
  const searchRows = [...friendMatches, ...newPeople];

  // ⭐ Who has Peekaboo+ among everyone on this page: one question for all of them (lib/plus.ts).
  usePlusFor([
    ...received.map((link) => link.requester_id),
    ...quickAdd.map((suggestion) => suggestion.person.id),
    ...searchRows.map((person) => person.id),
  ]);

  return (
    <View style={styles.fill}>
      <TabHeader
        title="Friends"
        right={<CircleButton icon="qr-code-outline" label="Scan a code" onPress={() => router.push('/scan')} />}
      />
      <SearchPill
        value={query}
        onChangeText={setQuery}
        placeholder="Add or search friends"
        label="Add or search friends"
        style={styles.search}
      />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: tabSpace + space.lg }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pullToRefresh} tintColor={colors.accent} />}>
        {trimmed ? (
          <>
            {searchRows.length > 0 ? (
              <View style={styles.rows}>
                <SectionLabel title="Results" />
                {searchRows.map((person) => (
                  <PersonRow
                    key={person.id}
                    person={person}
                    right={<FriendButton person={person} relation={relationWith(person.id)} onChanged={changedWith(person.id)} small />}
                  />
                ))}
              </View>
            ) : null}
            {found === null ? (
              <ActivityIndicator color={colors.accent} style={styles.loading} />
            ) : searchRows.length === 0 ? (
              <EmptyState
                emoji="🕵️"
                title={`Nobody called @${trimmed}…`}
                message="Check the spelling – or maybe they're not on Peekaboo yet. Send them an invite!">
                <PillButton title="Invite friends" icon="paper-plane" onPress={invite} />
              </EmptyState>
            ) : null}
          </>
        ) : (
          <>
            {/* Invite friends: opens the share sheet straight away (your username + the App Store link). */}
            <InviteFriendsCard profile={profile} onPress={invite} />
            {/* No Down now, Pull up or Plans rows here (the owner, 28 Nov: "there's already a place for it"). */}
            <LinkRow
              icon="people"
              title="My friends"
              count={links === null ? undefined : friendCount(links)}
              label={links === null ? 'My friends' : `My friends, ${friendsInWords(friendCount(links))}`}
              onPress={() => router.push('/friends')}
            />
            {besties.available ? (
              <LinkRow icon="heart" title="Besties 💗" label="Besties" onPress={() => router.push('/besties')} />
            ) : null}

            {!linksTried || !quickAddTried ? (
              <ActivityIndicator color={colors.accent} style={styles.loading} />
            ) : received.length === 0 && quickAdd.length === 0 ? (
              <View style={styles.nobody}>
                <Text style={styles.nobodyText} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
                  Nobody new to add right now. Search for a username above, or invite your friends.
                </Text>
                <PillButton title="Invite friends" tone="soft" icon="paper-plane" onPress={invite} />
              </View>
            ) : (
              <View style={styles.rows}>
                <SectionLabel title="Quick Add" />
                {/* First the people who added you, then the people the server picked: friends of your friends,
                    then everyone your age you haven't added yet ("On Peekaboo"). */}
                {received.map((link) =>
                  link.requester ? (
                    <PersonLine
                      key={link.id}
                      person={link.requester}
                      note="Added you"
                      right={
                        <FriendPill
                          person={link.requester}
                          relation={relationFrom(link, userId)}
                          onChanged={changedWith(link.requester_id)}
                          listNumber={linksNumber}
                        />
                      }
                    />
                  ) : null,
                )}
                {quickAdd.map((suggestion) => (
                  <PersonLine
                    key={suggestion.person.id}
                    person={suggestion.person}
                    note={suggestionWhy(suggestion)}
                    right={
                      <FriendPill
                        person={suggestion.person}
                        relation={relationWith(suggestion.person.id)}
                        onChanged={changedWith(suggestion.person.id)}
                        listNumber={linksNumber}
                        onHide={() => hide(suggestion.person.id)}
                      />
                    }
                  />
                ))}
              </View>
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}

// "1 friend", "12 friends" – for screen readers.
function friendsInWords(count: number): string {
  return `${count} ${count === 1 ? 'friend' : 'friends'}`;
}

const styles = StyleSheet.create({
  // See-through on a Peekaboo+ theme with a moving picture behind (theme.ts pageBackground).
  fill: {
    flex: 1,
    backgroundColor: pageBackground,
  },
  search: {
    marginHorizontal: space.lg,
    marginBottom: space.md,
  },
  content: {
    paddingHorizontal: space.lg,
    gap: space.md,
  },
  rows: {
    gap: space.sm,
  },
  loading: {
    marginTop: space.xl,
  },
  nobody: {
    gap: space.lg,
    paddingTop: space.lg,
  },
  nobodyText: {
    ...font.body,
    color: colors.textMuted,
    textAlign: 'center',
  },
});
