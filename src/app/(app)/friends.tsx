import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { FollowButton } from '@/components/FollowButton';
import { PersonRow } from '@/components/PersonRow';
import { ScreenHeader } from '@/components/ScreenHeader';
import { TextField } from '@/components/TextField';
import { useMe } from '@/lib/auth';
import { useFriendsBirthdays } from '@/lib/birthdays';
import { downLabel, listenForDownNow, useDownNow } from '@/lib/downNow';
import { fetchFriendSuggestions, suggestionWhy, type Suggestion } from '@/lib/friendSuggestions';
import { fetchFollowState, friendAsksIn, relationIn, type FollowState } from '@/lib/follows';
import { friendsChanged, otherPerson, searchUsers, type FriendLink } from '@/lib/friends';
import { withoutHidden } from '@/lib/hiddenSuggestions';
import { inviteFriends } from '@/lib/invite';
import { useFriendsOnline, watchFriendsOnline } from '@/lib/online';
import { usePlusFor } from '@/lib/plus';
import { supabase } from '@/lib/supabase';
import type { Profile } from '@/lib/types';
import { colors, font, space } from '@/theme';

// How many people "Quick Add" shows here (the Friends tab has the long list).
const MAY_KNOW_SHOWN = 5;
// Asked for on top, in case you hid some of them with ✕ on the Friends tab.
const MAY_KNOW_SPARE = 20;

// Each visit gets its own channel name – two listeners on the same name break the realtime library (docs/HANDOFF.md).
let friendsListener = 0;

// Find people by username, answer follow requests, and see your friends (people you follow who follow you back).
export default function Friends() {
  const { userId, profile } = useMe();
  // Your follows, friends and requests both ways (lib/follows.ts). null until the server has answered once.
  const [follow, setFollow] = useState<FollowState | null>(null);
  const links = follow?.links ?? null;
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<{ query: string; people: Profile[] } | null>(null);
  // ➕ Quick Add: friends of your friends, then people your age you haven't added yet (nothing at all until the
  // server has it – lib/friendSuggestions.ts).
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  // Down now 🟢: which friends are free to hang out right now (nothing at all until the server has it).
  const down = useDownNow(userId);
  // See who's online 🟢: a green dot on friends who have Peekaboo open (nothing at all until the server has it).
  const online = useFriendsOnline(userId);
  // Friends' birthdays 🎂: a 🎂 next to friends whose birthday it is today (only friends who said yes; nothing at all
  // until the server has it). Asked while this screen is on screen (`focused` is set by the focus effect below).
  const [focused, setFocused] = useState(false);
  const birthdays = useFriendsBirthdays(userId, focused);

  // Each load gets a number, so an answer that comes in after a newer one is already on screen is left out (it may
  // be from before a change).
  const asked = useRef(0);
  const shown = useRef(0);
  const loadLinks = useCallback(() => {
    const ticket = ++asked.current;
    fetchFollowState(userId)
      .then((state) => {
        if (ticket < shown.current) return;
        shown.current = ticket;
        setFollow(state);
      })
      .catch((error) => {
        console.warn('Could not load friends', error);
        setFollow((current) => current ?? { follows: false, links: [], rows: [], requests: [], waiting: [] });
      });
  }, [userId]);

  // Load when the screen opens, and again whenever a request arrives or changes. (That reload asks the server again:
  // it never reuses a load that started before the change.) Down now listens on a channel of its own.
  useFocusEffect(
    useCallback(() => {
      loadLinks();
      setFocused(true);
      // Asked each time the screen opens. The list is kept while you tap Add, so a person you just added stays put.
      let wanted = true;
      // People you hid with ✕ on the Friends tab stay hidden here too.
      // More than are shown are asked for, so the people you hid leave room for the next ones.
      fetchFriendSuggestions(userId, MAY_KNOW_SHOWN + MAY_KNOW_SPARE)
        .then((list) => withoutHidden(userId, list))
        .then((list) => list?.slice(0, MAY_KNOW_SHOWN) ?? null)
        .then((list) => {
          if (wanted) setSuggestions(list ?? []);
        })
        .catch((error) => console.warn('Could not load Quick Add', error));
      const stopDown = listenForDownNow(userId);
      // Who's online: asked now and every minute while this screen is open.
      const stopOnline = watchFriendsOnline(userId);
      const reload = () => {
        friendsChanged();
        loadLinks();
      };
      // Follows have a channel of their own, so a server without them yet can't stop the friend updates.
      const number = ++friendsListener;
      const channel = supabase
        .channel(`friends-screen-${userId}-${number}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships' }, reload)
        .subscribe();
      const followsChannel = supabase
        .channel(`friends-screen-follows-${userId}-${number}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'follows' }, reload)
        .subscribe();
      return () => {
        wanted = false;
        setFocused(false);
        stopDown();
        stopOnline();
        supabase.removeChannel(channel);
        supabase.removeChannel(followsChannel);
      };
    }, [loadLinks, userId]),
  );

  // Search a moment after you stop typing.
  const trimmed = query.trim().replace(/^@/, '');
  useEffect(() => {
    if (!trimmed) return;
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
  }, [trimmed, userId]);

  const all = links ?? [];
  // People asking to follow you (then people who follow you and sent an old friend request: "Follow back" makes
  // you friends), and the people you asked who haven't answered yet.
  const friendAsks = friendAsksIn(follow, userId);
  const received = [
    ...(follow?.requests ?? []).map((request) => ({ ...request, note: undefined as string | undefined })),
    ...friendAsks.map((ask) => ({ ...ask, note: 'Follows you · wants to be friends' })),
  ];
  const sent = follow?.waiting ?? [];
  const friends = all.filter((link) => link.status === 'accepted');
  // Friends who are down now go first (each keeps its place otherwise).
  const isDown = (link: FriendLink) => down.friends.has(otherPerson(link, userId)?.id ?? '');
  const downFriends = friends.filter(isDown);
  const otherFriends = friends.filter((link) => !isDown(link));

  const relationWith = (personId: string) => relationIn(follow, userId, personId);

  // `withStatus`: show "🟢 Down now · 45m left" under a friend who is down (only in My friends). Friends who have
  // Peekaboo open get the green dot on their picture (only accepted friends – the server never says it for others).
  const renderLink = (link: FriendLink, withStatus = false) => {
    const person = otherPerson(link, userId);
    if (!person) return null;
    const until = withStatus ? down.friends.get(person.id) : undefined;
    return (
      <PersonRow
        key={link.id}
        person={person}
        status={until ? downLabel(until) : undefined}
        online={link.status === 'accepted' && online.get(person.id)?.online === true}
        birthday={link.status === 'accepted' && birthdays.has(person.id)}
        right={<FollowButton person={person} relation={relationWith(person.id)} onChanged={loadLinks} small />}
      />
    );
  };

  // Someone who asked to follow you, or whom you asked. No green dot: only friends get one.
  const renderPerson = (person: Profile, note?: string) => (
    <PersonRow
      key={person.id}
      person={person}
      note={note}
      online={false}
      right={<FollowButton person={person} relation={relationWith(person.id)} onChanged={loadLinks} small />}
    />
  );

  // Someone you're already linked with (you follow them or asked to, or they asked you) is in one of the lists
  // below, not also under Quick Add.
  const mayKnow = suggestions.filter((suggestion) => relationWith(suggestion.person.id).kind === 'none');
  const searchResults = results && results.query === trimmed ? results.people : null;
  // ⭐ Who has Peekaboo+ among everyone on this screen (friends, requests, search results, Quick Add):
  // one question for all of them (lib/plus.ts).
  usePlusFor([
    ...all.map((link) => otherPerson(link, userId)?.id),
    ...received.map((request) => request.person.id),
    ...sent.map((request) => request.person.id),
    ...(searchResults ?? []).map((person) => person.id),
    ...suggestions.map((suggestion) => suggestion.person.id),
  ]);
  const invite = () => inviteFriends(profile?.username);

  return (
    <View style={styles.fill}>
      <ScreenHeader title="Friends" />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <TextField
          label="Find friends"
          prefix="@"
          value={query}
          onChangeText={setQuery}
          placeholder="Search by username"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
        />

        {trimmed ? (
          searchResults === null ? (
            <ActivityIndicator color={colors.accent} style={styles.loading} />
          ) : searchResults.length === 0 ? (
            <EmptyState
              emoji="🕵️"
              title={`Nobody called @${trimmed}…`}
              message="Check the spelling – or maybe they're not on Peekaboo yet. Send them an invite!">
              <Button title="Invite friends" icon="paper-plane" onPress={invite} />
            </EmptyState>
          ) : (
            <Section title="Results">
              {searchResults.map((person) => (
                <PersonRow
                  key={person.id}
                  person={person}
                  right={
                    <FollowButton person={person} relation={relationWith(person.id)} onChanged={loadLinks} small />
                  }
                />
              ))}
            </Section>
          )
        ) : links === null ? (
          <ActivityIndicator color={colors.accent} style={styles.loading} />
        ) : all.length === 0 && received.length === 0 && sent.length === 0 && mayKnow.length === 0 ? (
          <EmptyState
            emoji="🫥"
            title="No friends yet?! Let's fix that."
            message="Search for a username above and follow people. When they follow you back, you're friends!">
            <Button title="Invite friends" icon="paper-plane" onPress={invite} />
          </EmptyState>
        ) : (
          <>
            {/* No Down now, Pull up or Plans rows here (the owner, 28 Nov: "there's already a place for it" – the 🙋
                and 📋 at the top of Home, and the friend map). Friends who are down still come first in the list. */}
            {/* Invite friends: opens the share sheet straight away (your username + the App Store link). */}
            <Button title="Invite friends" icon="paper-plane" onPress={invite} />
            {received.length > 0 ? (
              <Section title={`Follow requests (${received.length})`}>{received.map((request) => renderPerson(request.person, request.note))}</Section>
            ) : null}
            {mayKnow.length > 0 ? (
              <Section title="Quick Add">
                {mayKnow.map((suggestion) => (
                  <PersonRow
                    key={suggestion.person.id}
                    person={suggestion.person}
                    note={suggestionWhy(suggestion)}
                    right={
                      <FollowButton
                        person={suggestion.person}
                        relation={relationWith(suggestion.person.id)}
                        onChanged={loadLinks}
                        small
                      />
                    }
                  />
                ))}
              </Section>
            ) : null}
            {friends.length > 0 ? (
              <Section title={`My friends (${friends.length})`}>
                {downFriends.map((link) => renderLink(link, true))}
                {otherFriends.map((link) => renderLink(link))}
              </Section>
            ) : null}
            {sent.length > 0 ? <Section title="Waiting for them">{sent.map((request) => renderPerson(request.person))}</Section> : null}
          </>
        )}
      </ScrollView>
    </View>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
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
    gap: space.xl,
  },
  loading: {
    marginTop: space.xl,
  },
  section: {
    gap: space.sm,
  },
  sectionTitle: {
    ...font.label,
    textTransform: 'uppercase',
    marginLeft: space.xs,
  },
});
