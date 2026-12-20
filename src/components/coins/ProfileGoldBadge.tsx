import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { GoldEyeMark } from '@/components/coins/GoldEyeMark';
import { useMe } from '@/lib/auth';
import { badgeText, fetchBadgesOf, gold, useCoinsHere, type OwnedBadge } from '@/lib/coins';

// Limited badges on a profile ("Gold Eye #7 of 100"): a small gold-outlined pill under the names.

// Badges almost never change, so each person's are remembered for 5 minutes (in memory only) instead of
// asking the server every time their profile opens. The key also holds who is LOOKING, so another account
// on the same phone never gets the first one's answers.
const REMEMBER_MS = 5 * 60 * 1000;
const remembered = new Map<string, { at: number; badges: OwnedBadge[] }>();
// Questions on their way to the server, so two places asking about the same person share one.
const asking = new Map<string, Promise<OwnedBadge[]>>();
const keyOf = (viewer: string, person: string) => `${viewer}:${person}`;
// Pills that are on a screen right now (also a hidden one, like the Me tab): told when to ask again.
const pillsOnScreen = new Set<(person: string) => void>();

// Forgets what is remembered about one person, for everyone looking. The store calls this for YOU right
// after you buy a badge, so your own profile shows it at once.
export function forgetBadgesOf(person: string) {
  const ending = `:${person}`;
  for (const key of [...remembered.keys()]) if (key.endsWith(ending)) remembered.delete(key);
  for (const key of [...asking.keys()]) if (key.endsWith(ending)) asking.delete(key);
  pillsOnScreen.forEach((tell) => tell(person));
}

function loadBadges(viewer: string, person: string): Promise<OwnedBadge[]> {
  const key = keyOf(viewer, person);
  const waiting = asking.get(key);
  if (waiting) return waiting;
  const question = fetchBadgesOf([person])
    .then((all) => all.filter((badge) => badge.userId === person))
    .catch(() => [] as OwnedBadge[])
    .then((badges) => {
      // Only keep the answer if nobody asked to forget this person meanwhile.
      if (asking.get(key) === question) {
        asking.delete(key);
        remembered.set(key, { at: Date.now(), badges });
      }
      return badges;
    });
  asking.set(key, question);
  return question;
}

const BIG_TEXT_LIMIT = 1.4;

export function ProfileBadgePills({ userId }: { userId: string }) {
  const { userId: me } = useMe();
  const coinsHere = useCoinsHere();
  const key = me ? keyOf(me, userId) : null;
  // What is shown, and whose it is (so a profile never shows the badges of the one before it).
  const [shown, setShown] = useState<{ key: string; badges: OwnedBadge[] } | null>(null);

  // Goes up by one when this person's badges were forgotten (you just bought one), so they are asked again.
  const [askAgain, setAskAgain] = useState(0);

  useEffect(() => {
    const tell = (person: string) => {
      if (person === userId) setAskAgain((count) => count + 1);
    };
    pillsOnScreen.add(tell);
    return () => {
      pillsOnScreen.delete(tell);
    };
  }, [userId]);

  useEffect(() => {
    if (!me || !coinsHere) return;
    const mine = keyOf(me, userId);
    // Still fresh: what is remembered is shown as it is (see below), nothing to ask.
    const known = remembered.get(mine);
    if (known && Date.now() - known.at < REMEMBER_MS) return;
    let onScreen = true;
    void loadBadges(me, userId).then((badges) => {
      if (onScreen) setShown({ key: mine, badges });
    });
    return () => {
      onScreen = false;
    };
  }, [me, userId, coinsHere, askAgain]);

  // The newest answer for this person, or else what is remembered about them (shown at once, no flicker).
  const known = key ? (shown && shown.key === key ? shown.badges : remembered.get(key)?.badges) : undefined;
  const badges = coinsHere && known ? known : [];
  if (badges.length === 0) return null;
  return (
    <>
      {badges.map((badge) => (
        <View
          key={`${badge.dropId}:${badge.number}`}
          style={styles.pill}
          accessible
          accessibilityRole="text"
          accessibilityLabel={`${badgeText(badge)}. A limited badge.`}
        >
          <GoldEyeMark size={9} />
          <Text style={styles.words} numberOfLines={1} maxFontSizeMultiplier={BIG_TEXT_LIMIT}>
            {badgeText(badge)}
          </Text>
        </View>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
    paddingVertical: 5,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: gold.gold,
    backgroundColor: gold.cardGold,
  },
  words: {
    flexShrink: 1,
    fontSize: 13,
    fontWeight: '700',
    color: gold.gold,
  },
});
