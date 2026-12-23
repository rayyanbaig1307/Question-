import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Button } from '@/components/Button';
import { FollowButton } from '@/components/FollowButton';
import { PersonRow } from '@/components/PersonRow';
import {
  ADD_FRIENDS_GOAL,
  fetchFriendSuggestions,
  friendCount,
  friendsCardHidden,
  hideFriendsCard,
  suggestionWhy,
  type Suggestion,
} from '@/lib/friendSuggestions';
import { fetchFollowState, relationIn, type FollowState } from '@/lib/follows';
import { withoutHidden } from '@/lib/hiddenSuggestions';
import { usePlusFor } from '@/lib/plus';
import { useStartupDone } from '@/lib/startup';
import { colors, font, radius, space } from '@/theme';

// How many people the card shows (the rest are one tap away on Add your friends).
const SHOWN = 3;
// Asked for on top, in case you hid some of them with ✕ on the Friends tab (only SHOWN are drawn).
const SPARE = 20;
// Coming back to Home asks the server again only if what the card has is older than this.
const FRESH_FOR_MS = 60_000;

// "Find your friends" 👯 at the top of Home, for anyone with fewer than 3 friends (the owner, 2 Dec 2026): up to 3
// people to follow (the first 3 of Quick Add) with a Follow button each, and a button to the Add your friends screen.
// (Friends = people who follow each other.)
// "Not now" hides it for 3 days. With 3 friends or more it is never shown. `watch`: Home is on screen.
export function FriendSuggestionsCard({ me, watch }: { me: string; watch: boolean }) {
  // Nothing here is urgent: it waits until Home's own posts and stories have had their turn (lib/startup.ts).
  const later = useStartupDone();
  const [state, setState] = useState<{ me: string; follow: FollowState; suggestions: Suggestion[] } | null>(null);
  const loadedAt = useRef(0);
  const asked = useRef(0);

  const load = useCallback(
    (force: boolean) => {
      if (!me) return;
      if (!force && Date.now() - loadedAt.current < FRESH_FOR_MS) return;
      const ticket = ++asked.current;
      (async () => {
        if (await friendsCardHidden(me)) return null;
        const follow = await fetchFollowState(me);
        // 3 friends or more: no card, and no need to ask for suggestions.
        if (friendCount(follow.links) >= ADD_FRIENDS_GOAL) return null;
        // People you hid with ✕ on the Friends tab stay hidden here too.
        const suggestions = (await withoutHidden(me, await fetchFriendSuggestions(me, SHOWN + SPARE).catch(() => null))) ?? [];
        return { me, follow, suggestions };
      })()
        .then((next) => {
          if (ticket !== asked.current) return;
          loadedAt.current = Date.now();
          setState(next);
        })
        .catch((error) => console.warn('Could not load the Find your friends card', error));
    },
    [me],
  );

  useEffect(() => {
    if (watch && later) load(false);
  }, [watch, later, load]);

  // ⭐ Who has Peekaboo+ among the people on the card: one question for all of them (lib/plus.ts).
  usePlusFor((state?.suggestions ?? []).map((suggestion) => suggestion.person.id));

  if (!state || state.me !== me) return null;

  const friends = friendCount(state.follow.links);
  const relationWith = (personId: string) => relationIn(state.follow, me, personId);
  const hide = () => {
    hideFriendsCard(me);
    asked.current++;
    setState(null);
  };

  return (
    <View style={styles.card}>
      <Text style={styles.title}>👯 Find your friends</Text>
      <Text style={styles.message}>
        {friends === 0
          ? "No friends here yet. Follow people you know – when they follow you back, you're friends!"
          : `You have ${friends} ${friends === 1 ? 'friend' : 'friends'} here. Follow a few more – it's better together!`}
      </Text>
      {state.suggestions.slice(0, SHOWN).map((suggestion) => (
        <PersonRow
          key={suggestion.person.id}
          person={suggestion.person}
          note={suggestionWhy(suggestion)}
          plain
          right={
            <FollowButton
              person={suggestion.person}
              relation={relationWith(suggestion.person.id)}
              onChanged={() => load(true)}
              small
            />
          }
        />
      ))}
      <View style={styles.buttons}>
        <Button title="Find friends" icon="person-add" small onPress={() => router.push('/add-friends')} style={styles.grow} />
        <Button title="Not now" variant="plain" small onPress={hide} accessibilityLabel="Not now. Hide this for 3 days" />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: space.lg,
    gap: space.sm,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
  },
  title: {
    ...font.body,
    fontWeight: '800',
  },
  message: {
    ...font.body,
    color: colors.textMuted,
  },
  buttons: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: space.sm,
    marginTop: space.xs,
  },
  grow: {
    flexGrow: 1,
  },
});
