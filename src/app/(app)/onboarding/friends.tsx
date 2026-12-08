import { router, useIsFocused } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FriendButton } from '@/components/FriendButton';
import { FriendPill } from '@/components/home/friends/FriendPill';
import { PersonLine } from '@/components/home/friends/PersonLine';
import { BubbleWall, type WallPerson } from '@/components/onboarding/BubbleWall';
import { useFriendChanges } from '@/components/onboarding/useFriendChanges';
import { PersonRow } from '@/components/PersonRow';
import { PillButton } from '@/components/ui/PillButton';
import { SearchPill } from '@/components/ui/SearchPill';
import { SectionLabel } from '@/components/ui/SectionLabel';
import { useMe } from '@/lib/auth';
import { fetchFriendSuggestions, suggestionWhy, type Suggestion } from '@/lib/friendSuggestions';
import { fetchMyFriendLinks, friendsChanged, relationFrom, searchUsers, type FriendLink } from '@/lib/friends';
import { hiddenSuggestionIds } from '@/lib/hiddenSuggestions';
import { usePlusFor } from '@/lib/plus';
import type { Profile } from '@/lib/types';
import { colors, font, space } from '@/theme';

// A phone shorter than this gets 2 rows of bubbles instead of 3, so the title and the list start higher up.
const SHORT_PHONE = 700;

// Find your friends 👯 – the first step for a new account, right after the birthday question (the home
// screen opens it once; it can always be skipped).
// On it: a wall of bubbles, the people who already added you, Quick Add (people your age to add with one tap –
// the server picks them: lib/friendSuggestions.ts), and a search box for a friend's username. Peekaboo never
// reads your contacts.
// "Skip" and "Next" both go on to your invite card (/invite-friends).
export default function FindYourFriends() {
  const { userId } = useMe();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const focused = useIsFocused();
  const [links, setLinks] = useState<FriendLink[] | null>(null);
  // Quick Add: null while loading, [] when there are none (or this server has no suggestions yet).
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<{ query: string; people: Profile[] } | null>(null);

  // Each load gets a number, so an answer that comes in after a newer one is already on screen is left out.
  const asked = useRef(0);
  const shown = useRef(0);
  // The number of the list on screen. The Add / Accept buttons use it to know when the list is newer than the
  // server's answer to a tap (components/home/friends/FriendPill.tsx).
  const [linksNumber, setLinksNumber] = useState(0);
  // Loads your friends again and gives back the number that list will have.
  const loadLinks = useCallback(() => {
    const ticket = ++asked.current;
    fetchMyFriendLinks(userId)
      .then((list) => {
        if (ticket < shown.current) return;
        shown.current = ticket;
        setLinks(list);
        setLinksNumber(ticket);
      })
      .catch((error) => {
        console.warn('Could not load friends', error);
        setLinks((current) => current ?? []);
      });
    return ticket;
  }, [userId]);

  // Your friends load when the screen shows (and again when you come back to it).
  useEffect(() => {
    if (focused) loadLinks();
  }, [focused, loadLinks]);

  // Live: someone adds you, accepts your request, says no or unfriends you while the screen is open. Your friends
  // load again, so every button shows the truth (never "Requested" for someone who is already your friend).
  // A load that started before the change may not have it, so it is not reused.
  const changed = useCallback(() => {
    friendsChanged();
    loadLinks();
  }, [loadLinks]);
  useFriendChanges(userId, focused, changed);

  // Quick Add is loaded when the screen opens (and again when you come back to it). The list is kept while you
  // tap Add, so a person you just added stays where they were and shows "Requested".
  // Someone you hid with ✕ on the Friends tab stays hidden here too (lib/hiddenSuggestions.ts, this phone only).
  useEffect(() => {
    if (!focused) return;
    let current = true;
    Promise.all([fetchFriendSuggestions(userId), hiddenSuggestionIds(userId)])
      .then(([list, hidden]) => {
        if (current) setSuggestions((list ?? []).filter((suggestion) => !hidden.has(suggestion.person.id)));
      })
      .catch((error) => {
        console.warn('Could not load Quick Add', error);
        if (current) setSuggestions((before) => before ?? []);
      });
    return () => {
      current = false;
    };
  }, [focused, userId]);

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
  const received = all.filter((link) => link.status === 'pending' && link.addressee_id === userId && link.requester);
  const relationWith = (personId: string) =>
    relationFrom(all.find((link) => link.requester_id === personId || link.addressee_id === personId) ?? null, userId);
  // Someone who added you is shown once, with "Added you" – not a second time under Quick Add.
  const askedMe = new Set(received.map((link) => link.requester_id));
  const mayKnow = (suggestions ?? []).filter((suggestion) => !askedMe.has(suggestion.person.id));

  const searchResults = results && results.query === trimmed ? results.people : null;
  // ⭐ Who has Peekaboo+ among everyone on this screen: one question for all of them (lib/plus.ts).
  usePlusFor([
    ...received.map((link) => link.requester_id),
    ...(searchResults ?? []).map((person) => person.id),
    ...mayKnow.map((suggestion) => suggestion.person.id),
  ]);

  // The bubbles show the same real people as the list under them (the ones who added you first).
  const wallPeople: WallPerson[] = [
    ...received.map((link) => link.requester).filter((person): person is Profile => person !== null),
    ...mayKnow.map((suggestion) => suggestion.person),
  ];

  // Skip and Next both go on to your invite card. It takes this screen's place, so "back" from there is Home.
  const next = () => router.replace({ pathname: '/invite-friends', params: { first: '1' } });
  const loading = links === null || suggestions === null;
  const searching = trimmed !== '';

  return (
    <View style={styles.fill}>
      <View style={[styles.top, { paddingTop: insets.top + space.sm }]}>
        <PillButton title="Skip" tone="soft" small onPress={next} accessibilityHint="Goes on without adding anyone" />
      </View>

      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.lg }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        automaticallyAdjustKeyboardInsets>
        {/* While you search, the top part steps aside so the people you find are right under the box. */}
        {searching ? null : (
          <View style={styles.intro}>
            <BubbleWall people={wallPeople} width={width - space.lg * 2} rows={height < SHORT_PHONE ? 2 : 3} />
            <Text style={styles.title} accessibilityRole="header" maxFontSizeMultiplier={1.3}>
              Find your friends on Peekaboo
            </Text>
            <Text style={styles.subtitle} maxFontSizeMultiplier={1.5}>
              Add the people you know. Your peeks, dares and stories are for them.
            </Text>
          </View>
        )}

        <SearchPill value={query} onChangeText={setQuery} placeholder="Search by username" label="Search by username" />

        {searching ? (
          searchResults === null ? (
            <ActivityIndicator color={colors.accent} style={styles.loading} />
          ) : searchResults.length === 0 ? (
            <Text style={styles.note} maxFontSizeMultiplier={1.5}>
              Nobody called @{trimmed}. Check the spelling – or they&apos;re not on Peekaboo yet. You can invite
              them on the next step.
            </Text>
          ) : (
            <View style={styles.section}>
              <SectionLabel title="Results" />
              {searchResults.map((person) => (
                <PersonRow
                  key={person.id}
                  person={person}
                  right={<FriendButton person={person} relation={relationWith(person.id)} onChanged={loadLinks} small />}
                />
              ))}
            </View>
          )
        ) : loading ? (
          <ActivityIndicator color={colors.accent} style={styles.loading} />
        ) : received.length === 0 && mayKnow.length === 0 ? (
          <Text style={styles.note} maxFontSizeMultiplier={1.5}>
            Nobody to show yet. Search for a friend&apos;s username, or tap Next to invite your friends.
          </Text>
        ) : (
          <View style={styles.section}>
            <SectionLabel title="Quick Add" />
            {/* First the people who added you, then the people the server picked (friends of your friends, then
                everyone your age). The same rows as the Friends tab: the name gets shorter first, so it still
                shows on a small phone. */}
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
                      onChanged={loadLinks}
                      listNumber={linksNumber}
                    />
                  }
                />
              ) : null,
            )}
            {mayKnow.map((suggestion) => (
              <PersonLine
                key={suggestion.person.id}
                person={suggestion.person}
                note={suggestionWhy(suggestion)}
                right={
                  <FriendPill
                    person={suggestion.person}
                    relation={relationWith(suggestion.person.id)}
                    onChanged={loadLinks}
                    listNumber={linksNumber}
                  />
                }
              />
            ))}
          </View>
        )}

        {/* At the bottom of the screen when the list is short; after the list when it is long. */}
        <View style={styles.footer}>
          <PillButton title="Next" onPress={next} />
          <Text style={styles.promise} accessibilityLabel="Peekaboo never reads your contacts" maxFontSizeMultiplier={1.5}>
            🔒 Peekaboo never reads your contacts
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  // "Skip" stays at the top right while the rest scrolls.
  top: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingHorizontal: space.lg,
    paddingBottom: space.sm,
  },
  // flexGrow: on a tall phone the content fills the screen, so the Next button sits at the bottom.
  content: {
    flexGrow: 1,
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    gap: space.lg,
  },
  intro: {
    gap: space.md,
  },
  title: {
    ...font.title,
    textAlign: 'center',
    marginTop: space.md,
  },
  subtitle: {
    ...font.body,
    color: colors.textMuted,
    textAlign: 'center',
  },
  loading: {
    marginTop: space.lg,
  },
  section: {
    gap: space.sm,
  },
  note: {
    ...font.body,
    color: colors.textMuted,
    textAlign: 'center',
    paddingVertical: space.md,
  },
  // marginTop 'auto' pushes it down to the bottom when there is room left over.
  footer: {
    marginTop: 'auto',
    paddingTop: space.md,
    gap: space.md,
  },
  promise: {
    ...font.small,
    textAlign: 'center',
  },
});
