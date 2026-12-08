import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/Button';
import { FollowButton } from '@/components/FollowButton';
import { PersonRow } from '@/components/PersonRow';
import { ScreenHeader } from '@/components/ScreenHeader';
import { TextField } from '@/components/TextField';
import { useMe } from '@/lib/auth';
import { fetchFollowState, followedCount, relationIn, type FollowState } from '@/lib/follows';
import {
  ADD_FRIENDS_GOAL,
  fetchFriendSuggestions,
  progressWords,
  suggestionWhy,
  type Suggestion,
} from '@/lib/friendSuggestions';
import { friendsChanged, searchUsers } from '@/lib/friends';
import { withoutHidden } from '@/lib/hiddenSuggestions';
import { inviteFriends } from '@/lib/invite';
import { usePlusFor } from '@/lib/plus';
import { supabase } from '@/lib/supabase';
import type { Profile } from '@/lib/types';
import { colors, font, radius, space } from '@/theme';

// Each visit gets its own channel name – two listeners on the same name break the realtime library (docs/HANDOFF.md).
let addFriendsListener = 0;

// Add your friends 👯 (the owner, 2 Dec 2026): Peekaboo only works with friends in it, so a new account lands here
// once, right after the birthday step (`first=1`), and the "Find your friends" card on Home opens it too.
// On it: search by username ("Who invited you?"), people asking to follow you, Quick Add (friends of your friends,
// then everyone your age you don't follow yet – lib/friendSuggestions.ts), and a big Invite friends button. It
// can always be skipped. Following each other makes you friends (lib/follows.ts).
export default function AddFriends() {
  const { userId, profile } = useMe();
  const insets = useSafeAreaInsets();
  const { first } = useLocalSearchParams<{ first?: string }>();
  const firstTime = first === '1';
  // Your follows, friends and requests both ways (lib/follows.ts). null until the server has answered once.
  const [follow, setFollow] = useState<FollowState | null>(null);
  // Quick Add: null while loading, [] when there are none (or this server has no suggestions yet).
  const [suggestions, setSuggestions] = useState<Suggestion[] | null>(null);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<{ query: string; people: Profile[] } | null>(null);

  // Each load gets a number, so an answer that comes in after a newer one is already on screen is left out.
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

  // Loaded when the screen opens (and again when you come back to it). The list is kept while you tap Follow, so a
  // person you just followed stays where they were and shows "Following", "Requested" or "Friends".
  useFocusEffect(
    useCallback(() => {
      let current = true;
      loadLinks();
      // People you hid with ✕ on the Friends tab stay hidden here too.
      fetchFriendSuggestions(userId)
        .then((list) => withoutHidden(userId, list))
        .then((list) => {
          if (current) setSuggestions(list ?? []);
        })
        .catch((error) => {
          console.warn('Could not load Quick Add', error);
          if (current) setSuggestions((before) => before ?? []);
        });
      const reload = () => {
        friendsChanged();
        loadLinks();
      };
      // Follows have a channel of their own, so a server without them yet can't stop the friend updates.
      const number = ++addFriendsListener;
      const channel = supabase
        .channel(`add-friends-${userId}-${number}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships' }, reload)
        .subscribe();
      const followsChannel = supabase
        .channel(`add-friends-follows-${userId}-${number}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'follows' }, reload)
        .subscribe();
      return () => {
        current = false;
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

  // People asking to follow you.
  const received = follow?.requests ?? [];
  const added = followedCount(follow, userId);
  const done = added >= ADD_FRIENDS_GOAL;
  const relationWith = (personId: string) => relationIn(follow, userId, personId);
  // People who already asked you are in "Follow requests", not also under "Quick Add".
  const askedMe = new Set(received.map((request) => request.person.id));
  const mayKnow = (suggestions ?? []).filter((suggestion) => !askedMe.has(suggestion.person.id));

  const searchResults = results && results.query === trimmed ? results.people : null;
  // ⭐ Who has Peekaboo+ among everyone on this screen: one question for all of them (lib/plus.ts).
  usePlusFor([
    ...askedMe,
    ...(searchResults ?? []).map((person) => person.id),
    ...mayKnow.map((suggestion) => suggestion.person.id),
  ]);
  const invite = () => inviteFriends(profile?.username);
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));
  const loading = follow === null || suggestions === null;

  return (
    <View style={styles.fill}>
      <ScreenHeader title="Add your friends" showBack={!firstTime} />
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={styles.intro}>
          <Text style={styles.title}>Peekaboo is better with friends 👯</Text>
          <Text style={styles.subtitle}>
            Follow {ADD_FRIENDS_GOAL} or more to get started. When they follow you back, you&apos;re friends!
          </Text>
          <Progress added={added} />
        </View>

        <TextField
          label="Who invited you?"
          prefix="@"
          value={query}
          onChangeText={setQuery}
          placeholder="Search their username"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
        />

        {trimmed ? (
          searchResults === null ? (
            <ActivityIndicator color={colors.accent} style={styles.loading} />
          ) : searchResults.length === 0 ? (
            <View style={styles.note}>
              <Text style={styles.noteText}>
                Nobody called @{trimmed}. Check the spelling – or they&apos;re not on Peekaboo yet. Invite them below!
              </Text>
            </View>
          ) : (
            <Section title="Results">
              {searchResults.map((person) => (
                <PersonRow
                  key={person.id}
                  person={person}
                  right={<FollowButton person={person} relation={relationWith(person.id)} onChanged={loadLinks} small />}
                />
              ))}
            </Section>
          )
        ) : loading ? (
          <ActivityIndicator color={colors.accent} style={styles.loading} />
        ) : (
          <>
            {received.length > 0 ? (
              <Section title={`Follow requests (${received.length})`}>
                {received.map(({ person }) => (
                  <PersonRow
                    key={person.id}
                    person={person}
                    note="Wants to follow you"
                    right={<FollowButton person={person} relation={relationWith(person.id)} onChanged={loadLinks} small />}
                  />
                ))}
              </Section>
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
            {received.length === 0 && mayKnow.length === 0 ? (
              <View style={styles.note}>
                <Text style={styles.noteText}>
                  Know someone on Peekaboo? Type their username above. Or send your friends an invite – they find you
                  with your username{profile?.username ? ` @${profile.username}` : ''}.
                </Text>
              </View>
            ) : null}
          </>
        )}
      </ScrollView>

      {/* Always in reach at the bottom: the big button, and a small way out. */}
      <View style={[styles.footer, { paddingBottom: insets.bottom + space.lg }]}>
        {done ? (
          <>
            <Button title="Let's go 🎉" onPress={close} />
            <Button title="Invite more friends" icon="paper-plane" variant="plain" onPress={invite} />
          </>
        ) : (
          <>
            <Button title="Invite friends" icon="paper-plane" onPress={invite} />
            <Button title={added > 0 ? 'Continue' : 'Skip for now'} variant="plain" onPress={close} />
          </>
        )}
      </View>
    </View>
  );
}

// "2 of 3 followed" with a dot for each one.
function Progress({ added }: { added: number }) {
  const filled = Math.min(added, ADD_FRIENDS_GOAL);
  return (
    <View style={styles.progress} accessible accessibilityLabel={progressWords(added)}>
      <View style={styles.dots}>
        {Array.from({ length: ADD_FRIENDS_GOAL }, (_, index) => (
          <View key={index} style={[styles.dot, index < filled && styles.dotOn]} />
        ))}
      </View>
      <Text style={styles.progressText}>{progressWords(added)}</Text>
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
  intro: {
    gap: space.sm,
  },
  title: {
    ...font.heading,
  },
  subtitle: {
    ...font.body,
    color: colors.textMuted,
  },
  progress: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: space.sm,
    marginTop: space.xs,
  },
  dots: {
    flexDirection: 'row',
    gap: space.xs,
  },
  dot: {
    width: 28,
    height: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.border,
  },
  dotOn: {
    backgroundColor: colors.accent,
  },
  progressText: {
    ...font.label,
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
  note: {
    padding: space.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    borderStyle: 'dashed',
  },
  noteText: {
    ...font.body,
    color: colors.textMuted,
    textAlign: 'center',
  },
  footer: {
    paddingHorizontal: space.lg,
    paddingTop: space.md,
    gap: space.xs,
    backgroundColor: colors.bg,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
  },
});
