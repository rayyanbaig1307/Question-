import Ionicons from '@expo/vector-icons/Ionicons';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { EmptyState } from '@/components/EmptyState';
import { FollowButton } from '@/components/FollowButton';
import { PersonRow } from '@/components/PersonRow';
import { PillButton } from '@/components/ui/PillButton';
import { SectionLabel } from '@/components/ui/SectionLabel';
import { useMe } from '@/lib/auth';
import { CONTACTS_AVAILABLE } from '@/lib/contacts';
import { fetchFriendSuggestions, suggestionWhy, type Suggestion } from '@/lib/friendSuggestions';
import { fetchFollowState, friendAsksIn, friendsIn, relationIn, type FollowState } from '@/lib/follows';
import { filterPeople, friendsChanged, searchUsers } from '@/lib/friends';
import { hiddenSuggestionIds, hideSuggestion } from '@/lib/hiddenSuggestions';
import { inviteFriends } from '@/lib/invite';
import { usePlusFor } from '@/lib/plus';
import { supabase } from '@/lib/supabase';
import type { Profile } from '@/lib/types';
import { colors, font, radius, space } from '@/theme';
import { FollowPill } from './FollowPill';
import { ImportContactsCard } from './ImportContactsCard';
import { InviteFriendsCard } from './InviteFriendsCard';
import { PersonLine } from './PersonLine';

// ➕ Quick Add (the owner, 8 Dec 2026: "allow me to see users that I have not added yet"): how many people the
// server is asked for (it never gives more than 100; a server without Quick Add yet: 30), and how many are shown
// at most. The server doesn't know who you hid with ✕ (that is kept on this phone), so it is asked for more than
// are shown: hiding people lets the next ones move up instead of leaving the list short. The people asking to
// follow you are shown once, as a request.
const QUICK_ADD_ASKED = 100;
const QUICK_ADD_SHOWN = 50;
// How much the page's own words may grow with the phone's big-text setting.
const BIG_TEXT_LIMIT = 1.4;

// Each visit gets its own channel name – two listeners on the same name break the realtime library (docs/HANDOFF.md).
let friendsListener = 0;

// 👯 Everything the old Friends tab had, as parts another page can use (18 Dec 2026: the tab is called Plans now and
// this sits at the bottom of it – components/home/PlansPage.tsx). It has no title, no search box and no scrolling
// of its own: the page around it owns those.
//   useFriendsSection(visible, query) – loads and listens (only while `visible`), and searches for `query`
//   <FriendsSearchResults />          – what the search found (shown instead of the page while you type)
//   <FriendsSection />                – Follow requests first, then "My friends", Import contacts, the invite card
//                                       and Quick Add
// Following each other makes you friends (lib/follows.ts). Quick Add: friends of your friends first, then everyone
// your age you don't follow yet – the server picks them (lib/friendSuggestions.ts).
// `visible`: the home screen is showing and this is the page you're on. Nothing is loaded or listened to
// while it isn't.
export function useFriendsSection(visible: boolean, query: string) {
  const { userId, profile } = useMe();
  // Your follows, friends and requests both ways (lib/follows.ts). null until the server has answered once.
  const [follow, setFollow] = useState<FollowState | null>(null);
  // ➕ Quick Add (from the server – lib/friendSuggestions.ts), and the ones you hid with ✕ on this phone.
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  // The first try for each is over (it worked or it failed): the spinner goes away.
  const [linksTried, setLinksTried] = useState(false);
  const [quickAddTried, setQuickAddTried] = useState(false);
  // What the server found for the words in the search box.
  const [results, setResults] = useState<{ query: string; people: Profile[] } | null>(null);

  // Each load gets a number, so an answer that comes in after a newer one is already on screen is left out (it may
  // be from before a change). A load that fails keeps what is on screen.
  const asked = useRef(0);
  const shown = useRef(0);
  const loadLinks = useCallback(() => {
    const ticket = ++asked.current;
    return fetchFollowState(userId)
      .then((state) => {
        if (ticket < shown.current) return;
        shown.current = ticket;
        setFollow(state);
      })
      .catch((error) => console.warn('Could not load friends', error))
      .finally(() => setLinksTried(true));
  }, [userId]);

  // Quick Add, and who you hid. Only the newest ask counts. The list is kept while you tap Follow, so a person you
  // just followed stays put (with "Following" or "Requested" on their button) until the next time it is loaded.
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

  // People who asked to follow you and got your answer on this page (yes or no), with the number of the newest Quick Add
  // ask at that moment. The list on screen may be from before your answer and still have them in it:
  // they stay out of it until a list asked for after your answer comes in (then the server decides again).
  // They also stay under Follow requests for the rest of this visit, so you can follow them back right there.
  const [answered, setAnswered] = useState<ReadonlyMap<string, { at: number; person: Profile }>>(new Map());

  // Your follows changed (you followed, accepted or declined someone here, or a live update says someone else did):
  // the next load asks the server again instead of reusing one that started before the change.
  const changed = useCallback(() => {
    friendsChanged();
    void loadLinks();
  }, [loadLinks]);

  // Load each time you come to this page, and listen for changes while you're on it (someone asks to follow you,
  // or accepts your request). Follows have a channel of their own, so a server without them yet can't stop the
  // friend updates.
  useEffect(() => {
    if (!visible) return;
    void loadLinks();
    void loadQuickAdd();
    const number = ++friendsListener;
    const channel = supabase
      .channel(`friends-page-${userId}-${number}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships' }, changed)
      .subscribe();
    const followsChannel = supabase
      .channel(`friends-page-follows-${userId}-${number}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'follows' }, changed)
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
      supabase.removeChannel(followsChannel);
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

  // Pulling the page down: your follows and Quick Add load again.
  const refresh = async () => {
    friendsChanged();
    await Promise.all([loadLinks(), loadQuickAdd()]);
  };

  // ✕ on a suggestion: gone from the list at once, and remembered on this phone (lib/hiddenSuggestions.ts).
  const hide = (personId: string) => {
    setHidden((current) => new Set(current).add(personId));
    void hideSuggestion(userId, personId);
  };

  const invite = () => inviteFriends(profile?.username);

  const relationWith = (personId: string) => relationIn(follow, userId, personId);
  // After a change with a person on this page (from their row or a search result): your follows load again. If
  // they had asked you, your answer is in, so they don't pop back up under Quick Add right away.
  const changedWith = (person: Profile) => {
    const relation = relationWith(person.id);
    const theyAskedYou = relation.kind === 'asked_you' || (relation.kind === 'follows_you' && relation.wantsFriends === true);
    return () => {
      if (theyAskedYou) setAnswered((current) => new Map(current).set(person.id, { at: askedQuickAdd.current, person }));
      changed();
    };
  };
  const answeredHere = (personId: string) => {
    const at = answered.get(personId)?.at;
    return at !== undefined && quickAddNumber <= at;
  };
  // The people asking to follow you and waiting for your answer, then people who follow you and also sent a friend
  // request from the older app ("Follow back" makes you friends).
  const asking = follow?.requests ?? [];
  const wantFriends = friendAsksIn(follow, userId).map((ask) => ask.person);
  const waitingIds = new Set([...asking.map((request) => request.person.id), ...wantFriends.map((person) => person.id)]);
  // The rows under "Follow requests": the ones waiting, then the ones you said yes to on this visit.
  const requestRows = [
    ...asking.map((request) => ({ person: request.person, note: 'Wants to follow you' })),
    ...wantFriends.map((person) => ({ person, note: 'Follows you · wants to be friends' })),
    ...[...answered.values()].flatMap(({ person }) => {
      if (waitingIds.has(person.id)) return [];
      const kind = relationWith(person.id).kind;
      if (kind === 'follows_you') return [{ person, note: 'Follows you now' }];
      if (kind === 'friends') return [{ person, note: "You're friends now" }];
      return [];
    }),
  ];
  const requestIds = new Set(requestRows.map((row) => row.person.id));
  // Everyone the server gave, minus the ones you hid. Someone who asked you is shown once, as a request – not a
  // second time under Quick Add.
  const quickAdd = suggestions
    .filter(
      (suggestion) =>
        !hidden.has(suggestion.person.id) && !requestIds.has(suggestion.person.id) && !answeredHere(suggestion.person.id),
    )
    .slice(0, QUICK_ADD_SHOWN);

  // The search: your own friends that match (by name or username) come first, then other people on Peekaboo
  // whose username starts with what you typed.
  const friends = friendsIn(follow, userId);
  const friendMatches = trimmed ? filterPeople(friends, trimmed) : [];
  const found = trimmed && results && results.query === trimmed ? results.people : null;
  const newPeople = (found ?? []).filter((person) => !friendMatches.some((friend) => friend.id === person.id));
  const searchRows = [...friendMatches, ...newPeople];

  // ⭐ Who has Peekaboo+ among everyone on this page: one question for all of them (lib/plus.ts).
  usePlusFor([
    ...requestIds,
    ...quickAdd.map((suggestion) => suggestion.person.id),
    ...searchRows.map((person) => person.id),
  ]);

  return {
    profile,
    // What is typed, tidied ('' = not searching).
    trimmed,
    searchRows,
    // null: the server hasn't answered for these words yet.
    found,
    loading: !linksTried || !quickAddTried,
    requestRows,
    quickAdd,
    relationWith,
    changedWith,
    hide,
    invite,
    refresh,
  };
}

export type FriendsSectionState = ReturnType<typeof useFriendsSection>;

// What the search found: your own friends that match first, then other people on Peekaboo.
export function FriendsSearchResults({ friends }: { friends: FriendsSectionState }) {
  const { trimmed, searchRows, found, relationWith, changedWith, invite } = friends;
  return (
    <>
      {searchRows.length > 0 ? (
        <View style={styles.rows}>
          <SectionLabel title="Results" />
          {searchRows.map((person) => (
            <PersonRow
              key={person.id}
              person={person}
              right={<FollowButton person={person} relation={relationWith(person.id)} onChanged={changedWith(person)} small />}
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
  );
}

// The friends part of the page. From the top: the people asking to follow you (so they are never under a long
// list), "My friends" (opens your friends list – the owner, 18 Dec 2026: the friends list belongs here again),
// Import contacts, the invite card, then Quick Add.
export function FriendsSection({ friends }: { friends: FriendsSectionState }) {
  const { profile, loading, requestRows, quickAdd, relationWith, changedWith, hide, invite } = friends;
  return (
    <>
      {requestRows.length > 0 ? (
        <View style={styles.rows}>
          {/* People asking to follow you (Accept / ✕), people who want to be friends (Follow back), then
              the ones you said yes to just now (Follow back, if you don't follow them yet). */}
          <SectionLabel title="Follow requests" />
          {requestRows.map(({ person, note }) => (
            <PersonLine
              key={person.id}
              person={person}
              note={note}
              right={<FollowPill person={person} relation={relationWith(person.id)} onChanged={changedWith(person)} />}
            />
          ))}
        </View>
      ) : null}
      {/* Your friends list (the same screen the Friends button on the Me tab opens). */}
      <Pressable
        onPress={() => {
          Haptics.selectionAsync();
          router.push('/friends');
        }}
        style={({ pressed }) => [styles.myFriends, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel="My friends"
        accessibilityHint="Opens your friends list">
        <Ionicons name="people-outline" size={22} color={colors.text} accessibilityElementsHidden importantForAccessibility="no" />
        <Text style={styles.myFriendsText} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
          My friends
        </Text>
        <Ionicons name="chevron-forward" size={20} color={colors.textMuted} accessibilityElementsHidden importantForAccessibility="no" />
      </Pressable>
      {/* 📇 Import contacts: your phone's contacts, each with Invite (a text with your username + the app link).
          Only on app builds that can read contacts. */}
      {CONTACTS_AVAILABLE ? <ImportContactsCard onPress={() => router.push('/contacts')} /> : null}
      {/* Invite friends: opens the share sheet straight away (your username + the App Store link). */}
      <InviteFriendsCard profile={profile} onPress={invite} />

      {loading ? (
        <ActivityIndicator color={colors.accent} style={styles.loading} />
      ) : requestRows.length === 0 && quickAdd.length === 0 ? (
        <View style={styles.nobody}>
          <Text style={styles.nobodyText} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
            Nobody new to follow right now. Tap 🔍 at the top to find people by username, or invite your friends.
          </Text>
          <PillButton title="Invite friends" tone="soft" icon="paper-plane" onPress={invite} />
        </View>
      ) : quickAdd.length > 0 ? (
        <View style={styles.rows}>
          <SectionLabel title="Quick Add" />
          {/* The people the server picked: friends of your friends, then everyone your age you don't follow
              yet ("On Peekaboo"). */}
          {quickAdd.map((suggestion) => (
            <PersonLine
              key={suggestion.person.id}
              person={suggestion.person}
              note={suggestionWhy(suggestion)}
              right={
                <FollowPill
                  person={suggestion.person}
                  relation={relationWith(suggestion.person.id)}
                  onChanged={changedWith(suggestion.person)}
                  onHide={() => hide(suggestion.person.id)}
                />
              }
            />
          ))}
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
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
  myFriends: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 56,
    paddingHorizontal: space.lg,
    borderRadius: radius.md,
    backgroundColor: colors.card,
  },
  myFriendsText: {
    ...font.body,
    flex: 1,
    fontWeight: '700',
  },
  pressed: {
    opacity: 0.7,
  },
});
