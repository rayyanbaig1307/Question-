import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { useOverlays } from '@/components/Overlays';
import { PlusPill } from '@/components/PlusBadge';
import { useMe } from '@/lib/auth';
import { usePersonPlus, usePlus } from '@/lib/plus';

// Gold, the same in every theme (like the "⭐ Plus" pill on profiles), so it always reads as the Plus star.
export const PLUS_GOLD = '#FFB300';

// ⭐ The little gold star next to the name of someone who has Peekaboo+ – everywhere a name shows: the feed,
// comments, chats, "Who peeked", friends lists, search results and the friend map (the owner, 6 Dec 2026).
// Shows nothing at all for everyone else, and goes away by itself when their Plus runs out.
//
// It is small on purpose so it never crowds the name. The full "⭐ Plus" pill (components/PlusBadge.tsx) stays on the
// profile page only.
//
// Tapping the star on SOMEONE ELSE's name opens a small sheet about Peekaboo+ with a button to get it. On your own
// name it does nothing (you know).
//
// It asks nothing of the server by itself for a whole list: the screen hands its people over once (primePlus in
// lib/plus.ts) and every star reads from that one answer.
//
// `name`: who it is, for the sheet's words ("Sam has Peekaboo+"). `size`: the star's size (the text next to it is
// usually 14–17). `onDark`: on a photo or the map, where a thin dark edge keeps the gold readable.
// `inline`: the star sits INSIDE a line of text (a comment: "Sam ⭐ nice one!") – then it is a piece of text itself,
// with a space after it.
// `plain`: just the star, no tap (on a map pin, where a tap belongs to the pin).
// `badge`: the gold "⭐ Plus" pill from the profile instead of the star – in chats (the chat's top bar and the chat
// list), where the owner wanted the same badge as on the profile (6 Dec 2026). The tap works the same.
export function PlusStar({ userId, name, size = 14, onDark = false, inline = false, plain = false, badge = false }: {
  userId: string | null | undefined;
  name?: string | null;
  size?: number;
  onDark?: boolean;
  inline?: boolean;
  plain?: boolean;
  badge?: boolean;
}) {
  const plus = usePersonPlus(userId);
  const iHavePlus = usePlus();
  const { userId: me } = useMe();
  const { showOptions } = useOverlays();
  if (!plus || !userId) return null;

  const mine = userId === me;
  const who = name?.trim() || 'They';
  const spoken = mine ? 'You have Peekaboo+' : `${who} has Peekaboo+`;
  const star = badge ? (
    <PlusPill small />
  ) : (
    <Ionicons name="star" size={size} color={PLUS_GOLD} style={onDark ? styles.onDark : undefined} />
  );
  // Your own star, or one that isn't for tapping: just the star.
  if (mine || plain) {
    if (inline) {
      return (
        <>
          <Ionicons name="star" size={size} color={PLUS_GOLD} accessibilityLabel={spoken} />{' '}
        </>
      );
    }
    return (
      <View style={styles.star} accessible accessibilityLabel={spoken}>
        {star}
      </View>
    );
  }

  const open = () =>
    showOptions({
      title: iHavePlus ? `⭐ ${who} has Peekaboo+ too` : `⭐ ${who} has Peekaboo+`,
      message: iHavePlus
        ? 'You both have the gold star next to your name.'
        : 'Get the gold star next to your name too – plus who viewed your profile, app themes, 48 stickers and more.',
      options: [{ label: iHavePlus ? 'See my Peekaboo+' : 'Get Peekaboo+ ⭐', onPress: () => router.push('/plus') }],
    });

  // Inside a line of text the star is text too, and takes the tap itself.
  if (inline) {
    return (
      <>
        <Ionicons
          name="star"
          size={size}
          color={PLUS_GOLD}
          onPress={open}
          suppressHighlighting
          accessibilityRole="button"
          accessibilityLabel={spoken}
        />{' '}
      </>
    );
  }

  return (
    <Pressable
      onPress={open}
      hitSlop={10}
      style={styles.star}
      accessibilityRole="button"
      accessibilityLabel={spoken}
      accessibilityHint={iHavePlus ? undefined : 'Opens how to get Peekaboo+'}>
      {star}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  star: {
    alignSelf: 'center',
    flexShrink: 0,
  },
  // A soft dark edge, for stars drawn over photos and the map.
  onDark: {
    textShadowColor: 'rgba(0,0,0,0.55)',
    textShadowRadius: 3,
  },
});
