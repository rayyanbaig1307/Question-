import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { CrownIcon } from '@/components/coins/CoinArt';
import { fetchRichBadges, gold, useCoinsHere } from '@/lib/coins';
import { RICH_LIST_SHOWN } from '@/lib/richList';

// The rich list on a profile 👑: the gold crown above the photo of last week's number 1, and a small pill for
// last week's top 10. Both pieces share ONE answer from the server per person, so a profile asks at most once.

// Really big phone text makes the pill only a little bigger, so it stays on one line.
const BIG_TEXT_LIMIT = 1.3;
// An answer is kept this long (the badges only change once a week).
const KEEP_MS = 5 * 60 * 1000;

// Someone's place on last week's board: a number from 1 to 10, or null = not in the top 10.
type Place = number | null;
type Saved = { at: number; asking: Promise<Place> };
const saved = new Map<string, Saved>();

// Last week's place of one person. Asks the server only when there is no fresh answer yet; two pieces asking at
// the same moment share the same question.
function richPlaceOf(userId: string): Saved {
  const have = saved.get(userId);
  if (have && Date.now() - have.at < KEEP_MS) return have;
  const entry: Saved = {
    at: Date.now(),
    asking: fetchRichBadges([userId]).then((winners) => {
      const rank = winners.get(userId)?.rank;
      return typeof rank === 'number' && rank >= 1 && rank <= 10 ? rank : null;
    }),
  };
  saved.set(userId, entry);
  // Don't let the list grow for ever on a long visit.
  if (saved.size > 300) saved.delete(saved.keys().next().value as string);
  return entry;
}

// For tests: forget every saved answer.
export function forgetRichBadges() {
  saved.clear();
}

// null while loading, when they aren't in the top 10, when this server has no coins, and while the rich list
// is switched off (lib/richList.ts – then the server isn't asked either).
function useRichPlace(userId: string): Place {
  const here = useCoinsHere() && RICH_LIST_SHOWN;
  const [found, setFound] = useState<{ userId: string; place: Place } | null>(null);
  useEffect(() => {
    if (!here || !userId) return;
    let stopped = false;
    // (A saved answer comes back straight away, without asking the server again.)
    void richPlaceOf(userId).asking.then((place) => {
      if (!stopped) setFound({ userId, place });
    });
    return () => {
      stopped = true;
    };
  }, [here, userId]);
  return here && found?.userId === userId ? found.place : null;
}

// The gold crown, sitting on top of the profile photo. Only last week's number 1 wears it.
export function ProfileCrown({ userId, avatarSize }: { userId: string; avatarSize: number }) {
  const place = useRichPlace(userId);
  if (place !== 1) return null;
  const width = Math.round(avatarSize * 0.5);
  // The crown picture is about two thirds as tall as it is wide; its bottom edge overlaps the photo a little.
  const height = Math.round(width * (336 / 512));
  return (
    <View pointerEvents="none" style={{ position: 'absolute', left: Math.round((avatarSize - width) / 2), top: -Math.round(height * 0.72) }}>
      <CrownIcon width={width} />
    </View>
  );
}

// "👑 #1 last week" for number 1, "Top 10 last week · #4" for numbers 2 to 10. A tap opens the rich list.
export function ProfileRichPill({ userId }: { userId: string }) {
  const place = useRichPlace(userId);
  if (place === null) return null;
  const words = place === 1 ? '👑 #1 last week' : `Top 10 last week · #${place}`;
  return (
    <Pressable
      onPress={() => router.push('/rich-list')}
      style={({ pressed }) => [styles.pill, place === 1 ? styles.first : styles.topTen, pressed && styles.pressed]}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={`${place === 1 ? 'Number 1 on the rich list last week' : `Number ${place} on the rich list last week`}. Open the rich list`}>
      <Text style={[styles.words, place === 1 ? styles.firstWords : styles.topTenWords]} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
        {words}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  // Number 1: a solid gold pill, like the mockup.
  first: {
    backgroundColor: gold.gold,
    borderColor: gold.gold,
  },
  // Numbers 2–10: dark with a gold edge.
  topTen: {
    backgroundColor: gold.cardGold,
    borderColor: gold.gold,
  },
  pressed: {
    opacity: 0.8,
  },
  words: {
    fontSize: 13,
    fontWeight: '700',
  },
  firstWords: {
    color: gold.onGold,
  },
  topTenWords: {
    color: gold.gold,
  },
});
